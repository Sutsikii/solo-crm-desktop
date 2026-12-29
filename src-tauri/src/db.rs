//! Accès SQLite : ouverture, migrations et petits utilitaires partagés par les
//! commandes (lignes → JSON, dates ISO, identifiants, utilisateur courant).

use std::fmt::Display;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, SecondsFormat, Utc};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OptionalExtension, Params, Row};
use serde_json::{json, Map, Value};

pub type Obj = Map<String, Value>;
pub type R<T> = Result<T, String>;


/// Colonnes stockées en INTEGER 0/1 mais exposées en booléen (comme Prisma).
const BOOL_COLS: &[&str] = &["emailVerified", "vatMention", "vatOnDebits", "depositEnabled", "isPaid", "paused", "isDone"];
/// Colonnes stockées en TEXT JSON mais exposées comme valeurs JSON.
const JSON_COLS: &[&str] = &["attachments", "content", "checklist"];

pub struct AppState {
    pub db: Mutex<Connection>,
    pub dir: PathBuf,
    /// Une seule synchro de la boîte mail à la fois (cron + bouton).
    pub inbox_lock: Mutex<()>,
}

impl AppState {
    pub fn files_dir(&self) -> PathBuf {
        self.dir.join("files")
    }
}

/// Convertit n'importe quelle erreur en message (renvoyé tel quel à l'interface).
pub trait S<T> {
    fn s(self) -> R<T>;
}
impl<T, E: Display> S<T> for Result<T, E> {
    fn s(self) -> R<T> {
        self.map_err(|e| e.to_string())
    }
}

pub fn open(path: &Path) -> R<Connection> {
    let conn = Connection::open(path).s()?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 5000;",
    )
    .s()?;
    migrate(&conn, path.parent())?;
    Ok(conn)
}

// ── Migrations ──────────────────────────────────────────────────────────────
//
// Le numéro de schéma est stocké dans `PRAGMA user_version`. Chaque migration
// fait passer la base de la version N-1 à N, dans une transaction (avec la mise
// à jour de user_version) : une erreur laisse la base dans son état précédent.
// Avant de migrer une base existante, une copie est faite à côté
// (crm-avant-migration-vN.db).
//
// Pour faire évoluer le schéma : ajouter une entrée à la fin de MIGRATIONS (ne
// jamais modifier une migration déjà publiée), et un test dans ce fichier.

enum Step {
    Sql(&'static str),
    Rust(fn(&Connection) -> R<()>),
}

struct Migration {
    version: i64,
    name: &'static str,
    step: Step,
}

const MIGRATIONS: &[Migration] = &[
    Migration { version: 1, name: "schéma initial", step: Step::Sql(include_str!("../migrations/001_init.sql")) },
    Migration { version: 2, name: "colonnes ajoutées après la 0.1", step: Step::Rust(m002_added_columns) },
    Migration { version: 3, name: "numérotation des factures", step: Step::Sql(include_str!("../migrations/003_invoice_numbering.sql")) },
    Migration { version: 4, name: "quantités décimales", step: Step::Sql(include_str!("../migrations/004_decimal_quantity.sql")) },
    Migration { version: 5, name: "devis complets", step: Step::Sql(include_str!("../migrations/005_quote_terms.sql")) },
    Migration { version: 6, name: "tâches par contact", step: Step::Sql(include_str!("../migrations/006_task_completion.sql")) },
    Migration { version: 7, name: "facture électronique", step: Step::Rust(m007_einvoicing) },
    Migration { version: 8, name: "mode de règlement", step: Step::Sql(include_str!("../migrations/008_payment_method.sql")) },
    Migration { version: 9, name: "recettes hors CRM", step: Step::Sql(include_str!("../migrations/009_external_receipt.sql")) },
    Migration { version: 10, name: "options de déclaration URSSAF", step: Step::Sql(include_str!("../migrations/010_fiscal_options.sql")) },
    Migration { version: 11, name: "synchronisation Paperless", step: Step::Sql(include_str!("../migrations/011_paperless_sync.sql")) },
    Migration { version: 12, name: "dépenses", step: Step::Sql(include_str!("../migrations/012_expense.sql")) },
    Migration { version: 13, name: "factures récurrentes", step: Step::Sql(include_str!("../migrations/013_recurring_invoice.sql")) },
    Migration { version: 14, name: "clients étrangers et TVA", step: Step::Sql(include_str!("../migrations/014_vat.sql")) },
    Migration { version: 15, name: "déclarations URSSAF faites", step: Step::Sql(include_str!("../migrations/015_urssaf_declaration.sql")) },
    Migration { version: 16, name: "tableau d'idées", step: Step::Sql(include_str!("../migrations/016_board.sql")) },
];

pub fn latest_version() -> i64 {
    MIGRATIONS.last().map(|m| m.version).unwrap_or(0)
}

pub fn schema_version(conn: &Connection) -> R<i64> {
    conn.query_row("PRAGMA user_version", [], |r| r.get(0)).s()
}

/// Applique les migrations manquantes. `backup_dir` : où copier la base avant
/// de migrer (None : pas de copie, ex. base en mémoire).
pub fn migrate(conn: &Connection, backup_dir: Option<&Path>) -> R<()> {
    let current = schema_version(conn)?;
    let latest = latest_version();
    if current > latest {
        return Err(format!(
            "Cette base a été créée par une version plus récente de Solo CRM (schéma {current}, \
             cette version connaît le schéma {latest}). Mettez l'application à jour."
        ));
    }
    if current == latest {
        return Ok(());
    }
    if current > 0 {
        if let Some(dir) = backup_dir {
            let target = dir.join(format!("crm-avant-migration-v{latest}.db"));
            if !target.exists() {
                conn.execute("VACUUM INTO ?1", [target.to_string_lossy()])
                    .map_err(|e| format!("Copie de la base avant migration impossible : {e}"))?;
            }
        }
    }
    for m in MIGRATIONS.iter().filter(|m| m.version > current) {
        let apply = || -> R<()> {
            let tx = conn.unchecked_transaction().s()?;
            match m.step {
                Step::Sql(sql) => tx.execute_batch(sql).s()?,
                Step::Rust(f) => f(&tx)?,
            }
            tx.execute_batch(&format!("PRAGMA user_version = {};", m.version)).s()?;
            tx.commit().s()
        };
        apply().map_err(|e| format!("Migration {} ({}) : {e}", m.version, m.name))?;
    }
    Ok(())
}

fn table_exists(conn: &Connection, table: &str) -> R<bool> {
    let n: i64 = conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", [table], |r| r.get(0))
        .s()?;
    Ok(n > 0)
}

fn has_column(conn: &Connection, table: &str, column: &str) -> R<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info(\"{table}\")")).s()?;
    let names = stmt.query_map([], |r| r.get::<_, String>(1)).s()?.collect::<Result<Vec<_>, _>>().s()?;
    Ok(names.iter().any(|n| n == column))
}

/// Migration 2 : colonnes ajoutées au fil des versions 0.1/0.2, autrefois
/// vérifiées à chaque ouverture. Idempotente : les bases de schéma 1 en ont déjà
/// une partie, et 001_init.sql (CREATE TABLE IF NOT EXISTS) ne complète pas une
/// table existante.
fn m002_added_columns(conn: &Connection) -> R<()> {
    let add = |table: &str, column: &str, ddl: &str| -> R<()> {
        if table_exists(conn, table)? && !has_column(conn, table, column)? {
            conn.execute_batch(&format!("ALTER TABLE \"{table}\" ADD COLUMN {ddl};")).s()?;
        }
        Ok(())
    };
    // Message-ID des e-mails envoyés : évite de réimporter depuis Gmail un mail envoyé par le CRM.
    add("email_log", "messageId", "\"messageId\" TEXT")?;
    if table_exists(conn, "email_log")? {
        conn.execute_batch("CREATE INDEX IF NOT EXISTS \"email_log_messageId_idx\" ON \"email_log\"(\"messageId\");").s()?;
    }
    // SIREN du client professionnel : mention obligatoire sur les factures depuis le 1er septembre 2026.
    add("contact", "siren", "\"siren\" TEXT")?;
    // Relances d'impayés : nombre de relances envoyées et date de la dernière.
    add("invoice", "reminderCount", "\"reminderCount\" INTEGER DEFAULT 0")?;
    add("invoice", "lastReminderAt", "\"lastReminderAt\" TEXT")?;
    Ok(())
}

/// Migration 7 : colonnes de la facture électronique, puis découpage des
/// adresses client saisies d'un bloc (« 12 rue X, 75001 Paris ») en rue, code
/// postal et ville. Une adresse qu'on ne sait pas lire reste telle quelle.
fn m007_einvoicing(conn: &Connection) -> R<()> {
    conn.execute_batch(include_str!("../migrations/007_einvoicing.sql")).s()?;
    let mut stmt = conn.prepare("SELECT id, address FROM contact WHERE address IS NOT NULL AND postalCode IS NULL").s()?;
    let list = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .s()?
        .collect::<Result<Vec<_>, _>>()
        .s()?;
    for (id, address) in list {
        if let Some(a) = split_french_address(&address) {
            conn.execute(
                "UPDATE contact SET address = ?1, postalCode = ?2, city = ?3, country = ?4 WHERE id = ?5",
                rusqlite::params![a.street, a.postal_code, a.city, a.country, id],
            )
            .s()?;
        }
    }
    Ok(())
}

#[derive(Debug, PartialEq)]
pub struct SplitAddress {
    pub street: Option<String>,
    pub postal_code: String,
    pub city: String,
    pub country: Option<String>,
}

/// « 12 rue X\n75001 Paris », « 12 rue X, 75001 PARIS, France » → rue, code
/// postal, ville (et FR si « France » est écrit). Le dernier groupe de 5 chiffres
/// suivi d'un nom de ville sert de code postal.
pub fn split_french_address(raw: &str) -> Option<SplitAddress> {
    let flat = raw.replace(['\r', '\n'], ", ");
    let tokens: Vec<&str> = flat.split_whitespace().collect();
    let is_postal = |t: &str| {
        let t = t.trim_end_matches(',');
        t.len() == 5 && t.chars().all(|c| c.is_ascii_digit())
    };
    let i = (0..tokens.len().saturating_sub(1)).rev().find(|&i| is_postal(tokens[i]))?;
    let mut rest: Vec<&str> = tokens[i + 1..].to_vec();
    let mut country = None;
    let joined = rest.join(" ");
    let lower = joined.trim_end_matches(['.', ',']).to_lowercase();
    if lower.ends_with("france") {
        country = Some("FR".to_string());
        rest = rest[..rest.len() - 1].to_vec();
    }
    let city = rest.join(" ").trim_matches(|c: char| c == ',' || c.is_whitespace()).to_string();
    if city.is_empty() || city.chars().any(|c| c.is_ascii_digit()) {
        return None;
    }
    let street = tokens[..i].join(" ").trim_matches(|c: char| c == ',' || c.is_whitespace()).to_string();
    Some(SplitAddress {
        street: Some(street).filter(|s| !s.is_empty()),
        postal_code: tokens[i].trim_end_matches(',').to_string(),
        city,
        country,
    })
}

// ── Valeurs ────────────────────────────────────────────────────────────────

/// Date courante au format de `Date.toISOString()` (UTC, millisecondes).
pub fn now() -> String {
    iso(Utc::now())
}

/// Jour courant de l'utilisateur (fuseau local), au format des dates sans heure :
/// minuit UTC. À utiliser pour une date d'émission, de paiement, de signature…
/// `now()` y donnerait la veille entre minuit et 1 h (2 h en été) à Paris.
pub fn today_iso() -> String {
    day_iso(Local::now().date_naive())
}

/// « 2026-12-22 » → « 2026-12-22T00:00:00.000Z ».
fn day_iso(day: NaiveDate) -> String {
    iso(day.and_time(chrono::NaiveTime::MIN).and_utc())
}

pub fn iso(d: DateTime<Utc>) -> String {
    d.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Équivalent de `new Date(value).toISOString()` côté serveur (fuseau UTC) :
/// « 2026-12-14 » → minuit UTC, une date-heure sans fuseau est lue en UTC.
pub fn parse_date(value: &str) -> R<String> {
    let v = value.trim();
    if let Ok(d) = DateTime::parse_from_rfc3339(v) {
        return Ok(iso(d.with_timezone(&Utc)));
    }
    if let Ok(d) = NaiveDate::parse_from_str(v, "%Y-%m-%d") {
        return Ok(iso(d.and_hms_opt(0, 0, 0).unwrap().and_utc()));
    }
    for fmt in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M", "%Y-%m-%d %H:%M:%S"] {
        if let Ok(d) = NaiveDateTime::parse_from_str(v, fmt) {
            return Ok(iso(d.and_utc()));
        }
    }
    Err("Date invalide".into())
}

pub fn parse_iso(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value).ok().map(|d| d.with_timezone(&Utc))
}

/// Identifiant façon cuid (25 caractères, préfixe « c »).
pub fn new_id() -> String {
    const ALPHABET: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let ts = Utc::now().timestamp_millis() as u128;
    let rnd = uuid::Uuid::new_v4().as_u128();
    let mut n = (ts << 80) ^ rnd;
    let mut out = String::from("c");
    for _ in 0..24 {
        out.push(ALPHABET[(n % 36) as usize] as char);
        n /= 36;
    }
    out
}

pub fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

/// Montant tel que `Decimal.toString()` de Prisma : « 1200 », « 12.5 ».
pub fn dec_str(x: f64) -> String {
    format!("{}", round2(x))
}

// ── Lignes → JSON ───────────────────────────────────────────────────────────

fn cell(name: &str, v: ValueRef) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => {
            if BOOL_COLS.contains(&name) {
                Value::Bool(i != 0)
            } else {
                json!(i)
            }
        }
        ValueRef::Real(f) => json!(f),
        ValueRef::Text(t) => {
            let s = String::from_utf8_lossy(t).into_owned();
            if JSON_COLS.contains(&name) {
                // « content » est aussi le texte des événements de contact (notes,
                // e-mails, devis) : seul un objet ou un tableau JSON est décodé.
                match serde_json::from_str::<Value>(&s) {
                    Ok(v @ (Value::Object(_) | Value::Array(_))) => v,
                    _ => Value::String(s),
                }
            } else {
                Value::String(s)
            }
        }
        ValueRef::Blob(b) => json!(b),
    }
}

pub fn row_to_obj(row: &Row) -> rusqlite::Result<Obj> {
    let stmt = row.as_ref();
    let mut obj = Map::new();
    for i in 0..stmt.column_count() {
        let name = stmt.column_name(i)?.to_string();
        let v = cell(&name, row.get_ref(i)?);
        obj.insert(name, v);
    }
    Ok(obj)
}

pub fn rows<P: Params>(conn: &Connection, sql: &str, params: P) -> R<Vec<Obj>> {
    let mut stmt = conn.prepare(sql).s()?;
    let mapped = stmt.query_map(params, row_to_obj).s()?;
    mapped.collect::<Result<Vec<_>, _>>().s()
}

pub fn row<P: Params>(conn: &Connection, sql: &str, params: P) -> R<Option<Obj>> {
    conn.query_row(sql, params, row_to_obj).optional().s()
}

pub fn exec<P: Params>(conn: &Connection, sql: &str, params: P) -> R<usize> {
    conn.execute(sql, params).s()
}

pub fn get_str(o: &Obj, key: &str) -> Option<String> {
    o.get(key).and_then(|v| v.as_str()).map(String::from)
}

pub fn get_f64(o: &Obj, key: &str) -> f64 {
    o.get(key).and_then(|v| v.as_f64()).unwrap_or(0.0)
}

/// Rattache à chaque parent la liste de ses enfants (`include: { lines: true }`).
pub fn attach_children(
    conn: &Connection,
    parents: &mut [Obj],
    field: &str,
    table: &str,
    fk: &str,
    order: &str,
) -> R<()> {
    if parents.is_empty() {
        return Ok(());
    }
    let ids: Vec<String> = parents.iter().filter_map(|p| get_str(p, "id")).collect();
    let placeholders = vec!["?"; ids.len()].join(",");
    let sql = format!("SELECT * FROM \"{table}\" WHERE \"{fk}\" IN ({placeholders}) ORDER BY {order}");
    let children = rows(conn, &sql, rusqlite::params_from_iter(ids.iter()))?;
    for p in parents.iter_mut() {
        let id = get_str(p, "id").unwrap_or_default();
        let mine: Vec<Value> = children
            .iter()
            .filter(|c| c.get(fk).and_then(|v| v.as_str()) == Some(id.as_str()))
            .cloned()
            .map(Value::Object)
            .collect();
        p.insert(field.to_string(), Value::Array(mine));
    }
    Ok(())
}

/// Rattache à chaque objet un sous-objet `field` lu dans `table` via la clé `fk`.
pub fn attach_one(
    conn: &Connection,
    items: &mut [Obj],
    field: &str,
    table: &str,
    fk: &str,
    columns: &str,
) -> R<()> {
    for it in items.iter_mut() {
        let v = match get_str(it, fk) {
            Some(id) => row(conn, &format!("SELECT {columns} FROM \"{table}\" WHERE id = ?"), [id])?
                .map(Value::Object)
                .unwrap_or(Value::Null),
            None => Value::Null,
        };
        it.insert(field.to_string(), v);
    }
    Ok(())
}

/// Total HT.
pub fn lines_total(lines: Option<&Value>) -> f64 {
    lines
        .and_then(|l| l.as_array())
        .map(|arr| {
            arr.iter()
                .map(|l| {
                    // Chaque ligne est arrondie au centime (quantités décimales),
                    // comme sur le PDF et dans le XML Factur-X.
                    round2(
                        l.get("unitPrice").and_then(|v| v.as_f64()).unwrap_or(0.0)
                            * l.get("quantity").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    )
                })
                .sum()
        })
        .unwrap_or(0.0)
}

// ── Utilisateur courant ─────────────────────────────────────────────────────

/// Compte créé dans une base vide : valeurs provisoires, jamais montrées ni imprimées.
const DEFAULT_NAME: &str = "Utilisateur";
const DEFAULT_EMAIL: &str = "moi@localhost";

/// Compte utilisé par l'application de bureau (mono-utilisateur, sans connexion) :
/// CRM_USER_EMAIL s'il est défini, sinon le premier administrateur, sinon le
/// premier compte. Une base vide reçoit un compte administrateur par défaut.
pub fn current_user(conn: &Connection) -> R<Obj> {
    const COLS: &str = "id, name, email, image, role";
    if let Ok(email) = std::env::var("CRM_USER_EMAIL") {
        if !email.trim().is_empty() {
            if let Some(u) = row(conn, &format!("SELECT {COLS} FROM \"user\" WHERE email = ?"), [email.trim()])? {
                return Ok(u);
            }
        }
    }
    if let Some(u) = row(
        conn,
        &format!("SELECT {COLS} FROM \"user\" ORDER BY CASE role WHEN 'ADMIN' THEN 0 ELSE 1 END, createdAt LIMIT 1"),
        [],
    )? {
        return Ok(u);
    }
    let id = new_id();
    let ts = now();
    let email = std::env::var("CRM_USER_EMAIL")
        .ok()
        .filter(|e| !e.trim().is_empty())
        .or_else(|| std::env::var("GMAIL_USER").ok().filter(|e| !e.trim().is_empty()))
        .unwrap_or_else(|| DEFAULT_EMAIL.into());
    exec(
        conn,
        "INSERT INTO \"user\" (id, name, email, emailVerified, role, plan, createdAt, updatedAt)
         VALUES (?1, ?2, ?3, 1, 'ADMIN', 'FREE', ?4, ?4)",
        rusqlite::params![id, DEFAULT_NAME, email, ts],
    )?;
    row(conn, &format!("SELECT {COLS} FROM \"user\" WHERE id = ?"), [id])?.ok_or_else(|| "Non autorisé".into())
}

pub fn user_id(conn: &Connection) -> R<String> {
    Ok(get_str(&current_user(conn)?, "id").unwrap_or_default())
}

/// `(value as string) || null` : chaîne vide ou absente → None (sans trim).
pub fn non_empty(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(|x| x.as_str()).filter(|s| !s.is_empty()).map(String::from)
}

pub fn lock(state: &AppState) -> R<std::sync::MutexGuard<'_, Connection>> {
    // Une commande qui a paniqué en tenant le verrou ne doit pas rendre la base
    // inaccessible jusqu'au redémarrage : SQLite reste cohérent (les écritures
    // non validées sont annulées), on reprend donc la connexion.
    Ok(state.db.lock().unwrap_or_else(|poisoned| {
        log::warn!("[db] verrou récupéré après une panique");
        state.db.clear_poison();
        poisoned.into_inner()
    }))
}

/// Coordonnées de l'émetteur (paramètres de l'entreprise, à défaut le compte).
pub fn issuer(conn: &Connection, user: &Obj) -> R<Value> {
    let uid = get_str(user, "id").unwrap_or_default();
    let c = row(conn, "SELECT * FROM company_settings WHERE userId = ?", [&uid])?.unwrap_or_default();
    // Nature des opérations (mention obligatoire) : déduite du type d'activité des paramètres fiscaux.
    let activity = row(conn, "SELECT activityType FROM fiscal_settings WHERE userId = ?", [&uid])?
        .and_then(|f| get_str(&f, "activityType"));
    let pick = |k: &str| -> Value { c.get(k).cloned().filter(|v| !v.is_null()).unwrap_or(Value::Null) };
    // Le nom est toujours un texte pour les PDF ; vide, l'app demande de le renseigner.
    let empty = |k: &str| if k == "name" { Value::String(String::new()) } else { Value::Null };
    let or_user = |k: &str| -> Value {
        match c.get(k).and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            Some(s) => Value::String(s.into()),
            None => get_str(user, k).filter(|v| v != DEFAULT_NAME && v != DEFAULT_EMAIL).map_or(empty(k), Value::String),
        }
    };
    Ok(json!({
        "name": or_user("name"),
        "email": or_user("email"),
        "legalForm": pick("legalForm"),
        "siret": pick("siret"),
        "vatNumber": pick("vatNumber"),
        "vatOnDebits": pick("vatOnDebits"),
        "address": pick("address"),
        "postalCode": pick("postalCode"),
        "city": pick("city"),
        "phone": pick("phone"),
        "website": pick("website"),
        "iban": pick("iban"),
        "bic": pick("bic"),
        "bankName": pick("bankName"),
        "activityType": activity,
    }))
}

pub fn contact_name(c: &Obj) -> String {
    if let Some(company) = get_str(c, "company").filter(|s| !s.is_empty()) {
        return company;
    }
    let parts: Vec<String> = ["firstName", "lastName"]
        .iter()
        .filter_map(|k| get_str(c, k).filter(|s| !s.is_empty()))
        .collect();
    if parts.is_empty() {
        "Contact".into()
    } else {
        parts.join(" ")
    }
}

/// Base de test vide, migrée, dans un dossier temporaire (supprimé par `TestDb::drop`).
#[cfg(test)]
pub struct TestDb {
    pub dir: PathBuf,
}

#[cfg(test)]
impl TestDb {
    pub fn new() -> (Self, Connection) {
        let dir = std::env::temp_dir().join(format!("crm-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open(&dir.join("crm.db")).unwrap();
        (Self { dir }, conn)
    }
}

#[cfg(test)]
impl Drop for TestDb {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("crm-migration-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn triggers(conn: &Connection) -> Vec<String> {
        let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").unwrap();
        stmt.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap()
    }

    #[test]
    fn json_columns_keep_plain_text() {
        let conn = Connection::open_in_memory().unwrap();
        let read = |v: &str| conn.query_row("SELECT ?1 AS content", [v], row_to_obj).unwrap()["content"].clone();
        assert_eq!(read("Devis DEV-ACME-001 accepté"), json!("Devis DEV-ACME-001 accepté"));
        assert_eq!(read("42"), json!("42"));
        assert_eq!(read(r#"{"type":"doc"}"#), json!({ "type": "doc" }));
        assert_eq!(read("[1, 2]"), json!([1, 2]));
    }

    #[test]
    fn today_is_the_local_day_at_utc_midnight() {
        assert_eq!(day_iso(NaiveDate::from_ymd_opt(2026, 12, 22).unwrap()), "2026-12-22T00:00:00.000Z");
        let before = Local::now().format("%Y-%m-%d").to_string();
        let today = today_iso();
        let after = Local::now().format("%Y-%m-%d").to_string();
        assert!([before, after].contains(&today[..10].to_string()));
        assert_eq!(&today[10..], "T00:00:00.000Z");
    }

    #[test]
    fn migrations_are_numbered_in_order() {
        for (i, m) in MIGRATIONS.iter().enumerate() {
            assert_eq!(m.version, i as i64 + 1, "migration « {} »", m.name);
        }
    }

    #[test]
    fn new_database_is_at_latest_version() {
        let dir = temp_dir();
        let conn = open(&dir.join("crm.db")).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        for (table, column) in [("email_log", "messageId"), ("contact", "siren"), ("invoice", "reminderCount"), ("invoice", "lastReminderAt")] {
            assert!(has_column(&conn, table, column).unwrap(), "{table}.{column}");
        }
        assert_eq!(triggers(&conn), ["invoice_no_back_to_draft", "invoice_number_frozen"]);
        // Base neuve : pas de copie « avant migration ».
        assert!(!dir.join(format!("crm-avant-migration-v{}.db", latest_version())).exists());
        // Réouverture : rien à faire, rien ne casse.
        drop(conn);
        let conn = open(&dir.join("crm.db")).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Base telle qu'installée par une version 0.1 (schéma 1, sans les colonnes
    /// ajoutées depuis), avec des factures numérotées par client.
    #[test]
    fn version_1_database_is_upgraded_without_data_loss() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(include_str!("../migrations/001_init.sql")).unwrap();
            conn.execute_batch(
                "ALTER TABLE email_log DROP COLUMN messageId;
                 ALTER TABLE contact DROP COLUMN siren;
                 ALTER TABLE invoice DROP COLUMN reminderCount;
                 ALTER TABLE invoice DROP COLUMN lastReminderAt;
                 INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1', 'Moi', 'moi@x.fr', '2026-01-01', '2026-01-01');
                 INSERT INTO contact (id, company, code, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', 'ACME', 'u1', '2026-01-01', '2026-01-01');
                 INSERT INTO invoice (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES
                   ('ci1aaaaaaaa', 'FAC-ACME-001', 'PAID', '2026-03-01T00:00:00.000Z', 'c1', 'u1', '2026-03-01', '2026-03-01'),
                   ('ci2bbbbbbbb', 'FAC-ACME-002', 'DRAFT', '2026-04-01T00:00:00.000Z', 'c1', 'u1', '2026-04-01', '2026-04-01');
                 PRAGMA user_version = 1;",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        assert!(has_column(&conn, "invoice", "reminderCount").unwrap());
        assert!(has_column(&conn, "contact", "siren").unwrap());
        assert!(has_column(&conn, "email_log", "messageId").unwrap());
        let number = |id: &str| -> String {
            conn.query_row("SELECT number FROM invoice WHERE id = ?", [id], |r| r.get(0)).unwrap()
        };
        // La facture émise garde son numéro, le brouillon passe en numéro provisoire.
        assert_eq!(number("ci1aaaaaaaa"), "FAC-ACME-001");
        assert_eq!(number("ci2bbbbbbbb"), "BROUILLON-I2BBBBBB");
        // Une copie de la base d'origine est faite avant de migrer.
        let backup = dir.join(format!("crm-avant-migration-v{}.db", latest_version()));
        let old = Connection::open(&backup).unwrap();
        assert_eq!(schema_version(&old).unwrap(), 1);
        let n: i64 = old.query_row("SELECT COUNT(*) FROM invoice", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
        drop((conn, old));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Base de schéma 1 qui avait déjà reçu les colonnes (versions 0.2.x) : la migration 2 est idempotente.
    #[test]
    fn version_1_database_with_columns_is_upgraded() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(include_str!("../migrations/001_init.sql")).unwrap();
            conn.execute_batch("CREATE INDEX email_log_messageId_idx ON email_log(messageId); PRAGMA user_version = 1;").unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Migration 5 : mentions des devis. Les brouillons reçoivent une validité
    /// (30 jours, au plus tôt à partir d'aujourd'hui), les devis déjà envoyés
    /// n'en ont pas (ils n'expirent pas) ; la mention TVA suit le numéro de TVA.
    #[test]
    fn version_4_database_gets_quote_terms() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(include_str!("../migrations/001_init.sql")).unwrap();
            m002_added_columns(&conn).unwrap();
            conn.execute_batch(include_str!("../migrations/003_invoice_numbering.sql")).unwrap();
            conn.execute_batch(include_str!("../migrations/004_decimal_quantity.sql")).unwrap();
            conn.execute_batch(
                "INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1', 'Moi', 'moi@x.fr', '2026-01-01', '2026-01-01'), ('u2', 'Autre', 'a@x.fr', '2026-01-01', '2026-01-01');
                 INSERT INTO company_settings (id, vatNumber, userId, createdAt, updatedAt) VALUES ('cs2', 'FR12345678901', 'u2', '2026-01-01', '2026-01-01');
                 INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', 'u1', '2026-01-01', '2026-01-01'), ('c2', 'Globex', 'u2', '2026-01-01', '2026-01-01');
                 INSERT INTO quote (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES
                   ('old', 'DEV-ACME-001', 'DRAFT', '2026-01-01T00:00:00.000Z', 'c1', 'u1', '2026-01-01', '2026-01-01'),
                   ('future', 'DEV-ACME-002', 'DRAFT', '2999-01-01T00:00:00.000Z', 'c1', 'u1', '2026-01-01', '2026-01-01'),
                   ('sent', 'DEV-ACME-003', 'SENT', '2026-01-01T00:00:00.000Z', 'c1', 'u1', '2026-01-01', '2026-01-01'),
                   ('vat', 'DEV-GLOBEX-001', 'SENT', '2026-01-01T00:00:00.000Z', 'c2', 'u2', '2026-01-01', '2026-01-01');
                 PRAGMA user_version = 4;",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        let get = |id: &str| -> (Option<String>, i64, i64) {
            conn.query_row("SELECT validUntil, vatMention, reminderCount FROM quote WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
        };
        let in_30_days = (chrono::Local::now().date_naive() + chrono::Duration::days(30)).format("%Y-%m-%d").to_string();
        let today_utc_30 = (Utc::now().date_naive() + chrono::Duration::days(30)).format("%Y-%m-%d").to_string();
        let old = get("old").0.unwrap();
        assert!(old.starts_with(&in_30_days) || old.starts_with(&today_utc_30), "{old}");
        assert_eq!(get("future").0.as_deref(), Some("2999-01-31T00:00:00.000Z"));
        assert_eq!(get("sent"), (None, 1, 0));
        assert_eq!(get("vat").1, 0, "numéro de TVA : pas de mention 293 B");
        assert!(has_column(&conn, "company_settings", "quoteValidityDays").unwrap());
        assert!(has_column(&conn, "company_settings", "quotePaymentTerms").unwrap());
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Migration 4 : les quantités entières d'une base de schéma 3 passent en
    /// REAL sans perte ni changement d'ordre, et une quantité décimale tient.
    #[test]
    fn version_3_database_gets_decimal_quantities() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(include_str!("../migrations/001_init.sql")).unwrap();
            m002_added_columns(&conn).unwrap();
            conn.execute_batch(include_str!("../migrations/003_invoice_numbering.sql")).unwrap();
            conn.execute_batch(
                "INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1', 'Moi', 'moi@x.fr', '2026-01-01', '2026-01-01');
                 INSERT INTO contact (id, company, code, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', 'ACME', 'u1', '2026-01-01', '2026-01-01');
                 INSERT INTO quote (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('q1', 'DEV-ACME-001', 'DRAFT', '2026-01-01', 'c1', 'u1', '2026-01-01', '2026-01-01');
                 INSERT INTO quote_line (id, label, unitPrice, quantity, quoteId, createdAt) VALUES ('zz', 'Design', 500, 3, 'q1', '2026-01-01'), ('aa', 'Dev', 450, 2, 'q1', '2026-01-01');
                 INSERT INTO invoice (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('i1', 'FAC-2026-0001', 'PAID', '2026-03-01T00:00:00.000Z', 'c1', 'u1', '2026-03-01', '2026-03-01');
                 INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES ('l1', 'Site', 1200, 1, 'i1', '2026-03-01');
                 PRAGMA user_version = 3;",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        let quote_lines: Vec<(String, f64, String)> = conn
            .prepare("SELECT label, quantity, typeof(quantity) FROM quote_line ORDER BY rowid")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(quote_lines, [("Design".into(), 3.0, "real".into()), ("Dev".into(), 2.0, "real".into())]);
        let qty: f64 = conn.query_row("SELECT quantity FROM invoice_line WHERE id = 'l1'", [], |r| r.get(0)).unwrap();
        assert_eq!(qty, 1.0);
        // Les index, les clés étrangères et les déclencheurs sont toujours là.
        let idx: i64 = conn
            .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name IN ('quote_line_quoteId_idx', 'invoice_line_invoiceId_idx')", [], |r| r.get(0))
            .unwrap();
        assert_eq!(idx, 2);
        assert_eq!(triggers(&conn), ["invoice_no_back_to_draft", "invoice_number_frozen"]);
        conn.execute("UPDATE quote_line SET quantity = 0.5 WHERE id = 'aa'", []).unwrap();
        let half: f64 = conn.query_row("SELECT quantity FROM quote_line WHERE id = 'aa'", [], |r| r.get(0)).unwrap();
        assert_eq!(half, 0.5);
        conn.execute("DELETE FROM quote WHERE id = 'q1'", []).unwrap();
        let left: i64 = conn.query_row("SELECT COUNT(*) FROM quote_line", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 0, "suppression en cascade conservée");
        assert!(conn.execute("INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES ('x', 'X', 1, 1, 'inconnue', '')", []).is_err());
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Migration 6 : les tâches déjà faites d'une base de schéma 5 reçoivent
    /// leur date de fin (celle de leur dernière modification), les autres non.
    #[test]
    fn version_5_database_gets_task_completion() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(include_str!("../migrations/001_init.sql")).unwrap();
            m002_added_columns(&conn).unwrap();
            for sql in [
                include_str!("../migrations/003_invoice_numbering.sql"),
                include_str!("../migrations/004_decimal_quantity.sql"),
                include_str!("../migrations/005_quote_terms.sql"),
            ] {
                conn.execute_batch(sql).unwrap();
            }
            conn.execute_batch(
                "INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1', 'Moi', 'moi@x.fr', '2026-01-01', '2026-01-01');
                 INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', 'u1', '2026-01-01', '2026-01-01');
                 INSERT INTO task (id, title, status, contactId, userId, createdAt, updatedAt) VALUES
                   ('done', 'Envoyer le devis', 'DONE', 'c1', 'u1', '2026-01-01', '2026-02-03T10:00:00.000Z'),
                   ('todo', 'Rappeler', 'TODO', 'c1', 'u1', '2026-01-01', '2026-02-04T10:00:00.000Z');
                 PRAGMA user_version = 5;",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        let completed = |id: &str| -> Option<String> {
            conn.query_row("SELECT completedAt FROM task WHERE id = ?", [id], |r| r.get(0)).unwrap()
        };
        assert_eq!(completed("done").as_deref(), Some("2026-02-03T10:00:00.000Z"));
        assert_eq!(completed("todo"), None);
        drop(conn);
        assert!(dir.join(format!("crm-avant-migration-v{}.db", latest_version())).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn newer_database_is_refused() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        Connection::open(&path).unwrap().execute_batch(&format!("PRAGMA user_version = {};", latest_version() + 1)).unwrap();
        let err = open(&path).unwrap_err();
        assert!(err.contains("version plus récente"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn failed_migration_leaves_database_unchanged() {
        let conn = Connection::open_in_memory().unwrap();
        // Schéma 2 avec une table invoice incompatible : la migration 3 échoue.
        conn.execute_batch("CREATE TABLE invoice (id TEXT); PRAGMA user_version = 2;").unwrap();
        let err = migrate(&conn, None).unwrap_err();
        assert!(err.starts_with("Migration 3"), "{err}");
        assert_eq!(schema_version(&conn).unwrap(), 2);
        assert!(triggers(&conn).is_empty());
    }

    #[test]
    fn helpers() {
        assert_eq!(round2(10.0 / 3.0), 3.33);
        assert_eq!(dec_str(1200.0), "1200");
        assert_eq!(dec_str(12.5), "12.5");
        assert_eq!(parse_date("2026-12-14").unwrap(), "2026-12-14T00:00:00.000Z");
        assert_eq!(parse_date("2026-12-14T10:30").unwrap(), "2026-12-14T10:30:00.000Z");
        assert_eq!(parse_date("2026-12-14T10:30:00+01:00").unwrap(), "2026-12-14T09:30:00.000Z");
        assert!(parse_date("14/12/2026").is_err());
        let id = new_id();
        assert_eq!(id.len(), 25);
        assert!(id.starts_with('c'));
        let lines = serde_json::json!([{ "unitPrice": 450.0, "quantity": 2 }, { "unitPrice": 99.99, "quantity": 3 }]);
        assert_eq!(round2(lines_total(Some(&lines))), 1199.97);
        // Quantités décimales : chaque ligne est arrondie au centime avant la somme.
        let lines = serde_json::json!([{ "unitPrice": 450.0, "quantity": 0.5 }, { "unitPrice": 333.33, "quantity": 0.25 }, { "unitPrice": 333.33, "quantity": 0.25 }]);
        assert_eq!(lines_total(Some(&lines)), 225.0 + 83.33 + 83.33);
        assert_eq!(lines_total(None), 0.0);
    }

    #[test]
    fn french_addresses_are_split() {
        let a = split_french_address("12 rue de la Paix\n75002 Paris").unwrap();
        assert_eq!(a, SplitAddress { street: Some("12 rue de la Paix".into()), postal_code: "75002".into(), city: "Paris".into(), country: None });
        let a = split_french_address("3, avenue Foch, 69006 LYON, France").unwrap();
        assert_eq!((a.street.as_deref(), a.postal_code.as_str(), a.city.as_str(), a.country.as_deref()), (Some("3, avenue Foch"), "69006", "LYON", Some("FR")));
        let a = split_french_address("13100 Aix-en-Provence").unwrap();
        assert_eq!((a.street, a.city.as_str()), (None, "Aix-en-Provence"));
        assert!(split_french_address("Chez Paul").is_none());
        assert!(split_french_address("12 rue X 75002").is_none());
    }

    /// Base au schéma 6 : la migration 7 découpe les adresses et relie les avoirs
    /// à leur facture d'origine.
    #[test]
    fn version_6_database_gets_einvoicing_columns() {
        let conn = Connection::open_in_memory().unwrap();
        for m in MIGRATIONS.iter().filter(|m| m.version <= 6) {
            match m.step {
                Step::Sql(sql) => conn.execute_batch(sql).unwrap(),
                Step::Rust(f) => f(&conn).unwrap(),
            }
        }
        conn.execute_batch(
            "PRAGMA user_version = 6;
             INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1', 'Moi', 'moi@x.fr', '2026-01-01', '2026-01-01');
             INSERT INTO contact (id, company, address, userId, createdAt, updatedAt) VALUES
               ('c1', 'Acme', '12 rue de la Paix, 75002 Paris', 'u1', '2026-01-01', '2026-01-01'),
               ('c2', 'Bob', 'Lieu-dit Le Moulin', 'u1', '2026-01-01', '2026-01-01');
             INSERT INTO invoice (id, number, title, type, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES
               ('i1', 'FAC-2026-0001', NULL, 'STANDARD', 'SENT', '2026-03-01', 'c1', 'u1', '2026-03-01', '2026-03-01'),
               ('i10', 'FAC-2026-0010', NULL, 'STANDARD', 'SENT', '2026-03-02', 'c1', 'u1', '2026-03-02', '2026-03-02'),
               ('a1', 'AV-2026-0001', 'Avoir sur la facture FAC-2026-0001 — Site', 'CREDIT_NOTE', 'SENT', '2026-03-03', 'c1', 'u1', '2026-03-03', '2026-03-03');",
        )
        .unwrap();
        migrate(&conn, None).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        let c1 = row(&conn, "SELECT * FROM contact WHERE id = 'c1'", []).unwrap().unwrap();
        assert_eq!(get_str(&c1, "address").as_deref(), Some("12 rue de la Paix"));
        assert_eq!(get_str(&c1, "postalCode").as_deref(), Some("75002"));
        assert_eq!(get_str(&c1, "city").as_deref(), Some("Paris"));
        let c2 = row(&conn, "SELECT * FROM contact WHERE id = 'c2'", []).unwrap().unwrap();
        assert_eq!(get_str(&c2, "address").as_deref(), Some("Lieu-dit Le Moulin"));
        assert_eq!(get_str(&c2, "postalCode"), None);
        let a1 = row(&conn, "SELECT creditedInvoiceId FROM invoice WHERE id = 'a1'", []).unwrap().unwrap();
        assert_eq!(get_str(&a1, "creditedInvoiceId").as_deref(), Some("i1"));
    }

    /// Base au schéma 7 (v0.2.20) : la migration 8 ajoute le mode de règlement,
    /// vide (« non renseigné ») pour les factures déjà payées, et copie la base avant.
    #[test]
    fn version_7_database_gets_payment_method() {
        let dir = temp_dir();
        let path = dir.join("crm.db");
        {
            let conn = Connection::open(&path).unwrap();
            for m in MIGRATIONS.iter().filter(|m| m.version <= 7) {
                match m.step {
                    Step::Sql(sql) => conn.execute_batch(sql).unwrap(),
                    Step::Rust(f) => f(&conn).unwrap(),
                }
            }
            conn.execute_batch(
                "PRAGMA user_version = 7;
                 INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1', 'Moi', 'moi@x.fr', '2026-01-01', '2026-01-01');
                 INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', 'u1', '2026-01-01', '2026-01-01');
                 INSERT INTO invoice (id, number, status, issuedAt, paidAt, contactId, userId, createdAt, updatedAt) VALUES
                   ('i1', 'FAC-2026-0001', 'PAID', '2026-03-01', '2026-03-15T00:00:00.000Z', 'c1', 'u1', '2026-03-01', '2026-03-01');",
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        assert_eq!(schema_version(&conn).unwrap(), latest_version());
        assert!(has_column(&conn, "invoice", "paymentMethod").unwrap());
        let i1 = row(&conn, "SELECT paidAt, paymentMethod FROM invoice WHERE id = 'i1'", []).unwrap().unwrap();
        assert_eq!(get_str(&i1, "paidAt").as_deref(), Some("2026-03-15T00:00:00.000Z"));
        assert_eq!(get_str(&i1, "paymentMethod"), None);
        let backup = Connection::open(dir.join(format!("crm-avant-migration-v{}.db", latest_version()))).unwrap();
        assert_eq!(schema_version(&backup).unwrap(), 7);
        drop((conn, backup));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
