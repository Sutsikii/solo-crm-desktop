//! Synchronisation avec Paperless-ngx (homelab, réseau local).
//!
//! Chaque facture, avoir ou devis émis est envoyé à Paperless en PDF (Factur-X
//! pour les factures et avoirs), avec le client en correspondant, le type de
//! document, les étiquettes « Solo CRM » et l'année, et les champs
//! personnalisés « Numéro » et « Montant HT ». Un document supprimé dans l'app
//! est supprimé dans Paperless (il part dans sa corbeille), et un document
//! modifié après émission (« Modifier quand même ») y est remplacé.
//!
//! Le PDF est rendu par l'interface (react-pdf) : le moteur ci-dessous dit
//! quels documents sont à rendre (`paperless_pending`), reçoit le PDF
//! (`paperless_submit`), le range dans la file d'attente `<données>/paperless/`
//! puis l'envoie depuis un fil de fond. Paperless injoignable : le PDF reste
//! en file et l'envoi est retenté plus tard, de plus en plus espacé.
//!
//! La table `paperless_sync` garde le lien document ↔ Paperless, sans clé
//! étrangère : c'est elle qui permet de retrouver, après coup, ce qui a été
//! supprimé dans l'app (suppression, contact supprimé, restauration d'une
//! sauvegarde, serveur MCP…). Au-delà de `AUTO_DELETE_LIMIT` suppressions d'un
//! coup (ex. restauration d'une vieille sauvegarde), on attend une confirmation
//! dans Paramètres > Paperless.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Condvar, Mutex};
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use tauri::{Emitter, Manager, State};

use crate::db::*;
use crate::mail::env;

pub const URL_KEY: &str = "PAPERLESS_URL";
pub const TOKEN_KEY: &str = "PAPERLESS_TOKEN";
/// Événement envoyé à l'interface quand des PDF sont à rendre.
pub const RENDER_EVENT: &str = "paperless://render";
const QUEUE_DIR: &str = "paperless";
/// Au-delà, les suppressions attendent une confirmation (Paramètres > Paperless).
const AUTO_DELETE_LIMIT: usize = 5;
/// Intervalle entre deux passes quand rien ne presse.
const IDLE: Duration = Duration::from_secs(60);
/// Intervalle quand Paperless traite un document qu'on vient d'envoyer.
const BUSY: Duration = Duration::from_secs(4);
const TAG_APP: &str = "Solo CRM";
const FIELD_NUMBER: &str = "Numéro";
const FIELD_AMOUNT: &str = "Montant HT";

// ── Réglages ────────────────────────────────────────────────────────────────

/// URL saisie → base sans « / » final ni « /api ». Vide = synchro désactivée.
pub fn normalize_url(raw: &str) -> R<String> {
    let mut url = raw.trim().trim_end_matches('/').to_string();
    if url.is_empty() {
        return Ok(url);
    }
    if !url.contains("://") {
        url = format!("http://{url}");
    }
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Paperless : l'adresse doit commencer par http:// ou https://".into());
    }
    if let Some(stripped) = url.strip_suffix("/api") {
        url = stripped.to_string();
    }
    reqwest::Url::parse(&url).map_err(|e| format!("Paperless : adresse invalide ({e})"))?;
    Ok(url)
}

pub(crate) fn configured() -> Option<(String, String)> {
    let url = normalize_url(&env(URL_KEY)?).ok().filter(|u| !u.is_empty())?;
    Some((url, env(TOKEN_KEY)?))
}

// ── Réveil du fil de fond ───────────────────────────────────────────────────

static WAKE: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

/// Demande une passe de synchro tout de suite (document émis, modifié, supprimé…).
pub fn nudge() {
    let (flag, cv) = &WAKE;
    if let Ok(mut f) = flag.lock() {
        *f = true;
        cv.notify_all();
    }
}

fn wait(timeout: Duration) {
    let (flag, cv) = &WAKE;
    let Ok(guard) = flag.lock() else { return std::thread::sleep(timeout) };
    let (mut guard, _) = cv.wait_timeout_while(guard, timeout, |woken| !*woken).unwrap_or_else(|e| e.into_inner());
    *guard = false;
}

/// État affiché dans les Paramètres.
#[derive(Default)]
struct Status {
    last_run: Option<String>,
    last_error: Option<String>,
    held_deletions: usize,
    confirm_deletions: bool,
}

static STATUS: Mutex<Status> = Mutex::new(Status {
    last_run: None,
    last_error: None,
    held_deletions: 0,
    confirm_deletions: false,
});

fn status() -> std::sync::MutexGuard<'static, Status> {
    STATUS.lock().unwrap_or_else(|e| e.into_inner())
}

// ── Documents de l'app ──────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Kind {
    Invoice,
    Quote,
    /// Ancienne version d'un document remplacé, à supprimer de Paperless.
    Stale,
}

impl Kind {
    fn as_str(self) -> &'static str {
        match self {
            Kind::Invoice => "INVOICE",
            Kind::Quote => "QUOTE",
            Kind::Stale => "STALE",
        }
    }
    fn parse(s: &str) -> Option<Kind> {
        match s {
            "INVOICE" => Some(Kind::Invoice),
            "QUOTE" => Some(Kind::Quote),
            "STALE" => Some(Kind::Stale),
            _ => None,
        }
    }
}

/// FNV-1a 64 bits : empreinte stable d'une version à l'autre de Rust (contrairement à DefaultHasher).
fn fnv(text: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in text.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn day(o: &Obj, key: &str) -> Value {
    get_str(o, key).map(|d| Value::String(d.chars().take(10).collect())).unwrap_or(Value::Null)
}

fn lines_of(o: &Obj) -> Value {
    let lines = o.get("lines").and_then(|l| l.as_array()).cloned().unwrap_or_default();
    Value::Array(
        lines
            .iter()
            .map(|l| {
                let mut key = vec![
                    l["label"].clone(),
                    json!(round2(l["unitPrice"].as_f64().unwrap_or(0.0))),
                    json!(round2(l["quantity"].as_f64().unwrap_or(0.0))),
                ];
                // Ajouté seulement s'il existe : les documents déjà envoyés gardent leur empreinte.
                key.extend(l["vatRate"].as_f64().map(|r| json!(r)));
                Value::Array(key)
            })
            .collect(),
    )
}

/// Empreinte du contenu imprimé : change quand le document est modifié, pas
/// quand son statut de règlement change (payée, en retard, accepté…).
fn fingerprint(kind: Kind, o: &Obj) -> String {
    let g = |k: &str| o.get(k).cloned().unwrap_or(Value::Null);
    let mut content = match kind {
        Kind::Invoice => json!([
            g("number"),
            g("type"),
            g("title"),
            day(o, "issuedAt"),
            day(o, "dueDate"),
            o.get("vatMention").map(crate::billing::truthy),
            g("operationNature"),
            g("deliveryAddress"),
            g("deliveryPostalCode"),
            g("deliveryCity"),
            g("deliveryCountry"),
            g("creditedInvoiceId"),
            lines_of(o)
        ]),
        _ => json!([
            g("number"),
            g("title"),
            day(o, "issuedAt"),
            g("dailyRate"),
            day(o, "validUntil"),
            o.get("vatMention").map(crate::billing::truthy),
            g("paymentTerms"),
            g("executionDelay"),
            g("notes"),
            lines_of(o)
        ]),
    };
    // Idem pour le régime de TVA : la franchise est déjà dans vatMention.
    if let (Some(t), Some(list)) = (get_str(o, "vatTreatment").filter(|t| t != crate::vat::FRANCHISE), content.as_array_mut()) {
        list.push(json!(t));
    }
    fnv(&content.to_string())
}

/// Factures et avoirs émis (tout sauf brouillon), devis sortis du brouillon.
fn eligible(conn: &Connection, uid: &str) -> R<Vec<(Kind, Obj)>> {
    let mut invoices = rows(conn, "SELECT * FROM invoice WHERE userId = ? AND status != 'DRAFT' ORDER BY issuedAt, createdAt", [uid])?;
    attach_children(conn, &mut invoices, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    let mut quotes = rows(conn, "SELECT * FROM quote WHERE userId = ? AND status != 'DRAFT' ORDER BY issuedAt, createdAt", [uid])?;
    attach_children(conn, &mut quotes, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    Ok(invoices.into_iter().map(|o| (Kind::Invoice, o)).chain(quotes.into_iter().map(|o| (Kind::Quote, o))).collect())
}

#[derive(Debug, Clone)]
struct SyncRow {
    kind: Kind,
    source_id: String,
    number: String,
    fingerprint: Option<String>,
    paperless_id: Option<i64>,
    pending: Option<String>,
    task_id: Option<String>,
    attempts: i64,
    next_attempt_at: Option<String>,
}

fn sync_rows(conn: &Connection, filter: &str) -> R<Vec<SyncRow>> {
    let sql = format!(
        "SELECT kind, sourceId, number, fingerprint, paperlessId, pendingFingerprint, taskId, attempts, nextAttemptAt
         FROM paperless_sync {filter} ORDER BY updatedAt"
    );
    let mut stmt = conn.prepare(&sql).s()?;
    let list = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                SyncRow {
                    kind: Kind::Invoice,
                    source_id: r.get(1)?,
                    number: r.get(2)?,
                    fingerprint: r.get(3)?,
                    paperless_id: r.get(4)?,
                    pending: r.get(5)?,
                    task_id: r.get(6)?,
                    attempts: r.get(7)?,
                    next_attempt_at: r.get(8)?,
                },
            ))
        })
        .s()?
        .collect::<rusqlite::Result<Vec<_>>>()
        .s()?;
    Ok(list
        .into_iter()
        .filter_map(|(k, mut row)| {
            row.kind = Kind::parse(&k)?;
            Some(row)
        })
        .collect())
}

fn queue_dir(dir: &std::path::Path) -> PathBuf {
    dir.join(QUEUE_DIR)
}

fn queue_file(dir: &std::path::Path, kind: Kind, id: &str) -> PathBuf {
    // Les ids sont des UUID ; on filtre quand même tout ce qui sortirait du dossier.
    let safe: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    queue_dir(dir).join(format!("{}-{safe}.pdf", kind.as_str().to_lowercase()))
}

/// Ce qu'il reste à faire : documents à (re)rendre et lignes devenues orphelines.
#[derive(Debug, Default)]
struct Plan {
    renders: Vec<(Kind, Obj, String)>,
    orphans: Vec<SyncRow>,
}

fn plan(conn: &Connection, uid: &str, dir: &std::path::Path) -> R<Plan> {
    let known: HashMap<(Kind, String), SyncRow> =
        sync_rows(conn, "")?.into_iter().map(|r| ((r.kind, r.source_id.clone()), r)).collect();
    let mut renders = Vec::new();
    for (kind, o) in eligible(conn, uid)? {
        let id = get_str(&o, "id").unwrap_or_default();
        let fp = fingerprint(kind, &o);
        let up_to_date = match known.get(&(kind, id.clone())) {
            None => false,
            // Paperless traite une version : on attend la fin avant d'en envoyer une autre.
            Some(r) if r.task_id.is_some() => true,
            Some(r) => match &r.pending {
                Some(p) => p == &fp && queue_file(dir, kind, &id).exists(),
                None => r.fingerprint.as_deref() == Some(fp.as_str()) && r.paperless_id.is_some(),
            },
        };
        if !up_to_date {
            renders.push((kind, o, fp));
        }
    }
    // Lignes dont le document n'existe plus dans l'app (quel que soit le compte).
    let mut existing: HashSet<(Kind, String)> = HashSet::new();
    for (kind, table) in [(Kind::Invoice, "invoice"), (Kind::Quote, "quote")] {
        let sql = format!("SELECT id FROM \"{table}\" WHERE id IN (SELECT sourceId FROM paperless_sync WHERE kind = ?)");
        let mut stmt = conn.prepare(&sql).s()?;
        let ids = stmt.query_map([kind.as_str()], |r| r.get::<_, String>(0)).s()?;
        for id in ids {
            existing.insert((kind, id.s()?));
        }
    }
    let orphans = known.into_values().filter(|r| !existing.contains(&(r.kind, r.source_id.clone()))).collect();
    Ok(Plan { renders, orphans })
}

/// Métadonnées Paperless d'un document de l'app (None s'il n'existe plus).
#[derive(Debug, Clone, PartialEq)]
pub struct Meta {
    pub title: String,
    pub file_name: String,
    pub created: String,
    pub year: String,
    pub doc_type: &'static str,
    pub client: String,
    pub number: String,
    pub amount: f64,
}

fn metadata(conn: &Connection, kind: Kind, id: &str) -> R<Option<Meta>> {
    let table = match kind {
        Kind::Invoice => "invoice",
        Kind::Quote => "quote",
        Kind::Stale => return Ok(None),
    };
    let Some(o) = row(conn, &format!("SELECT * FROM \"{table}\" WHERE id = ?"), [id])? else {
        return Ok(None);
    };
    let mut list = vec![o];
    let line_table = format!("{table}_line");
    let fk = format!("{table}Id");
    attach_children(conn, &mut list, "lines", &line_table, &fk, "createdAt, rowid")?;
    let o = list.remove(0);
    let contact = row(conn, "SELECT * FROM contact WHERE id = ?", [get_str(&o, "contactId").unwrap_or_default()])?.unwrap_or_default();
    let number = get_str(&o, "number").unwrap_or_default();
    let doc_type = match (kind, get_str(&o, "type").as_deref()) {
        (Kind::Quote, _) => "Devis",
        (_, Some("CREDIT_NOTE")) => "Avoir",
        (_, Some("DEPOSIT")) => "Facture d'acompte",
        _ => "Facture",
    };
    let created: String = get_str(&o, "issuedAt").unwrap_or_else(now).chars().take(10).collect();
    let client = contact_name(&contact);
    Ok(Some(Meta {
        title: format!("{doc_type} {number} — {client}"),
        file_name: format!("{}.pdf", number.replace(['/', '\\'], "-")),
        year: created.chars().take(4).collect(),
        created,
        doc_type,
        client,
        amount: crate::vat::gross_total(o.get("lines")),
        number,
    }))
}

// ── Client Paperless ────────────────────────────────────────────────────────

pub struct Api {
    pub(crate) base: String,
    token: String,
    pub(crate) http: reqwest::blocking::Client,
    /// Ids des étiquettes, correspondants, types et champs déjà résolus.
    cache: Mutex<HashMap<String, i64>>,
}

#[derive(Debug, PartialEq)]
pub(crate) enum TaskState {
    Pending,
    Done(i64),
    Failed(String),
}

/// « It is a duplicate of Facture … (#123) » : Paperless a déjà ce PDF, on reprend son id.
fn duplicate_of(message: &str) -> Option<i64> {
    if !message.to_lowercase().contains("duplicate") {
        return None;
    }
    let start = message.rfind("(#")? + 2;
    message[start..].chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().ok()
}

pub(crate) fn as_id(v: &Value) -> Option<i64> {
    v.as_i64().or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
}

/// Tâche Paperless → état. Deux formats : jusqu'à la 2.x (`status` en
/// majuscules, `related_document`, message dans `result`) et depuis la 3.x
/// (minuscules, `related_document_ids`, `result_data`).
fn parse_task(t: &Value) -> TaskState {
    let document = as_id(&t["related_document"])
        .or_else(|| t["related_document_ids"].as_array().and_then(|ids| ids.first()).and_then(as_id))
        .or_else(|| as_id(&t["result_data"]["document_id"]));
    let message = t["result"]
        .as_str()
        .or_else(|| t["result_data"]["error_message"].as_str())
        .unwrap_or("échec du traitement")
        .to_string();
    match t["status"].as_str().unwrap_or_default().to_uppercase().as_str() {
        "SUCCESS" => match document.or_else(|| duplicate_of(&message)) {
            Some(id) => TaskState::Done(id),
            None => TaskState::Failed(format!("traitement terminé sans document ({message})")),
        },
        // Paperless 2.x refuse les doublons : on reprend le document existant.
        "FAILURE" | "REVOKED" => match duplicate_of(&message) {
            Some(id) => TaskState::Done(id),
            None => TaskState::Failed(message),
        },
        _ => TaskState::Pending,
    }
}

pub(crate) fn http_error(res: reqwest::blocking::Response) -> String {
    let code = res.status();
    let body: String = res.text().unwrap_or_default().chars().take(300).collect();
    match code.as_u16() {
        401 | 403 => "Paperless : jeton d'API refusé (vérifiez-le dans Paramètres > Paperless)".into(),
        _ => format!("Paperless : erreur {code} {body}"),
    }
}

impl Api {
    pub fn new(base: &str, token: &str) -> R<Api> {
        let http = reqwest::blocking::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(60))
            .user_agent("solo-crm")
            .build()
            .s()?;
        Ok(Api { base: base.to_string(), token: token.to_string(), http, cache: Mutex::new(HashMap::new()) })
    }

    pub(crate) fn url(&self, path: &str) -> String {
        format!("{}/api/{}", self.base, path.trim_start_matches('/'))
    }

    pub(crate) fn send(&self, req: reqwest::blocking::RequestBuilder) -> R<reqwest::blocking::Response> {
        req.header("Authorization", format!("Token {}", self.token))
            .header("Accept", "application/json")
            .send()
            .map_err(|e| {
                if e.is_connect() || e.is_timeout() {
                    format!("Paperless injoignable ({}) : nouvel essai plus tard", self.base)
                } else {
                    format!("Paperless : {e}")
                }
            })
    }

    pub(crate) fn json(&self, req: reqwest::blocking::RequestBuilder) -> R<Value> {
        let res = self.send(req)?;
        if !res.status().is_success() {
            return Err(http_error(res));
        }
        res.json().map_err(|e| format!("Paperless : réponse illisible ({e})"))
    }

    /// Nombre de documents : vérifie l'adresse et le jeton.
    pub fn check(&self) -> R<Value> {
        let res = self.send(self.http.get(self.url("documents/")).query(&[("page_size", "1")]))?;
        let version = res.headers().get("x-version").and_then(|v| v.to_str().ok()).map(String::from);
        if !res.status().is_success() {
            return Err(http_error(res));
        }
        let body: Value = res.json().map_err(|_| "Ce serveur ne répond pas comme Paperless-ngx (vérifiez l'adresse et le port)".to_string())?;
        Ok(json!({ "documents": body["count"], "version": version }))
    }

    /// Id de l'objet nommé `name` (étiquette, correspondant…), créé s'il n'existe pas.
    fn find_or_create(&self, endpoint: &str, name: &str, extra: Value) -> R<i64> {
        let key = format!("{endpoint}/{}", name.to_lowercase());
        if let Some(id) = self.cache.lock().unwrap_or_else(|e| e.into_inner()).get(&key) {
            return Ok(*id);
        }
        let found = self.json(
            self.http.get(self.url(&format!("{endpoint}/"))).query(&[("name__iexact", name), ("page_size", "100")]),
        )?;
        let existing = found["results"]
            .as_array()
            .and_then(|list| list.iter().find(|o| o["name"].as_str().map(|n| n.to_lowercase()) == Some(name.to_lowercase())))
            .and_then(|o| as_id(&o["id"]));
        let id = match existing {
            Some(id) => id,
            None => {
                let mut body = json!({ "name": name });
                if let (Some(b), Some(e)) = (body.as_object_mut(), extra.as_object()) {
                    b.extend(e.clone());
                }
                let created = self.json(self.http.post(self.url(&format!("{endpoint}/"))).json(&body))?;
                as_id(&created["id"]).ok_or("Paperless : id manquant à la création")?
            }
        };
        self.cache.lock().unwrap_or_else(|e| e.into_inner()).insert(key, id);
        Ok(id)
    }

    /// Classement sans détection automatique : Paperless ne doit pas poser ces
    /// étiquettes ou ce correspondant sur d'autres documents.
    fn manual(&self, endpoint: &str, name: &str) -> R<i64> {
        self.find_or_create(endpoint, name, json!({ "matching_algorithm": 0 }))
    }

    fn forget_cache(&self) {
        self.cache.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    /// Envoie le PDF ; renvoie l'id de la tâche de traitement Paperless.
    fn upload(&self, pdf: Vec<u8>, meta: &Meta) -> R<String> {
        let correspondent = self.manual("correspondents", &meta.client)?;
        let doc_type = self.manual("document_types", meta.doc_type)?;
        let tags = [self.manual("tags", TAG_APP)?, self.manual("tags", &meta.year)?];
        let part = reqwest::blocking::multipart::Part::bytes(pdf).file_name(meta.file_name.clone()).mime_str("application/pdf").s()?;
        let mut form = reqwest::blocking::multipart::Form::new()
            .part("document", part)
            .text("title", meta.title.clone())
            .text("created", meta.created.clone())
            .text("correspondent", correspondent.to_string())
            .text("document_type", doc_type.to_string());
        for t in tags {
            form = form.text("tags", t.to_string());
        }
        let res = self.send(self.http.post(self.url("documents/post_document/")).multipart(form))?;
        if res.status().as_u16() == 400 {
            // Étiquette ou correspondant supprimé dans Paperless depuis : on les résoudra à nouveau.
            self.forget_cache();
        }
        if !res.status().is_success() {
            return Err(http_error(res));
        }
        let body: Value = res.json().map_err(|e| format!("Paperless : réponse illisible ({e})"))?;
        // Selon la version : la chaîne de l'id seule, ou un objet.
        body.as_str()
            .map(String::from)
            .or_else(|| body["task_id"].as_str().map(String::from))
            .ok_or_else(|| format!("Paperless : id de tâche absent ({body})"))
    }

    pub(crate) fn task(&self, task_id: &str) -> R<TaskState> {
        let body = self.json(self.http.get(self.url("tasks/")).query(&[("task_id", task_id)]))?;
        let list = body.as_array().or_else(|| body["results"].as_array()).cloned().unwrap_or_default();
        Ok(list.first().map(parse_task).unwrap_or(TaskState::Pending))
    }

    /// Supprime un document (corbeille de Paperless). Déjà absent : rien à faire.
    pub fn delete(&self, id: i64) -> R<()> {
        let res = self.send(self.http.delete(self.url(&format!("documents/{id}/"))))?;
        if res.status().is_success() || res.status().as_u16() == 404 {
            Ok(())
        } else {
            Err(http_error(res))
        }
    }

    fn set_fields(&self, id: i64, meta: &Meta) -> R<()> {
        let number = self.find_or_create("custom_fields", FIELD_NUMBER, json!({ "data_type": "string" }))?;
        let amount = self.find_or_create("custom_fields", FIELD_AMOUNT, json!({ "data_type": "monetary" }))?;
        let body = json!({ "custom_fields": [
            { "field": number, "value": meta.number },
            { "field": amount, "value": format!("EUR{:.2}", meta.amount) },
        ] });
        self.json(self.http.patch(self.url(&format!("documents/{id}/"))).json(&body)).map(|_| ())
    }
}

// ── Passe de synchro ────────────────────────────────────────────────────────

/// Délai avant le prochain essai : 1, 2, 5, 15, 30 puis 60 minutes.
fn backoff(attempts: i64) -> chrono::Duration {
    let minutes = [1, 2, 5, 15, 30, 60];
    chrono::Duration::minutes(minutes[(attempts.max(1) as usize - 1).min(minutes.len() - 1)])
}

fn record_failure(conn: &Connection, r: &SyncRow, error: &str) -> R<()> {
    let attempts = r.attempts + 1;
    let next = iso(chrono::Utc::now() + backoff(attempts));
    exec(
        conn,
        "UPDATE paperless_sync SET attempts = ?1, nextAttemptAt = ?2, lastError = ?3, updatedAt = ?4 WHERE kind = ?5 AND sourceId = ?6",
        params![attempts, next, error, now(), r.kind.as_str(), r.source_id],
    )?;
    Ok(())
}

fn due(r: &SyncRow) -> bool {
    match r.next_attempt_at.as_deref().and_then(parse_iso) {
        Some(t) => t <= chrono::Utc::now(),
        None => true,
    }
}

/// Résultat d'une passe : Paperless traite-t-il encore un document ?
#[derive(Debug, Default, PartialEq)]
pub struct Outcome {
    pub busy: bool,
    pub renders: usize,
    pub held: usize,
}

/// Une passe complète : suivi des tâches, envois, suppressions. Le verrou de la
/// base n'est jamais gardé pendant un appel réseau.
pub fn run_cycle(state: &AppState, api: &Api, confirm_deletions: bool) -> R<Outcome> {
    let mut out = Outcome::default();
    let dir = state.dir.clone();

    // 1. Documents que Paperless est en train de traiter.
    let processing = sync_rows(&*lock(state)?, "WHERE taskId IS NOT NULL")?;
    for r in processing {
        let task_id = r.task_id.clone().unwrap_or_default();
        match api.task(&task_id)? {
            TaskState::Pending => out.busy = true,
            TaskState::Failed(msg) => {
                let conn = lock(state)?;
                exec(&conn, "UPDATE paperless_sync SET taskId = NULL WHERE kind = ?1 AND sourceId = ?2", params![r.kind.as_str(), r.source_id])?;
                record_failure(&conn, &r, &format!("Paperless a refusé {} : {msg}", r.number))?;
                log::warn!("[paperless] {} refusé : {msg}", r.number);
            }
            TaskState::Done(new_id) => {
                let meta = {
                    let conn = lock(state)?;
                    exec(
                        &conn,
                        "UPDATE paperless_sync SET paperlessId = ?1, fingerprint = pendingFingerprint, pendingFingerprint = NULL,
                         taskId = NULL, attempts = 0, nextAttemptAt = NULL, lastError = NULL, updatedAt = ?2
                         WHERE kind = ?3 AND sourceId = ?4",
                        params![new_id, now(), r.kind.as_str(), r.source_id],
                    )?;
                    let _ = std::fs::remove_file(queue_file(&dir, r.kind, &r.source_id));
                    metadata(&conn, r.kind, &r.source_id)?
                };
                if let Some(meta) = &meta {
                    if let Err(e) = api.set_fields(new_id, meta) {
                        log::warn!("[paperless] champs personnalisés de {} : {e}", r.number);
                    }
                }
                // Nouvelle version d'un document modifié : l'ancienne part à la corbeille.
                if let Some(old) = r.paperless_id.filter(|old| *old != new_id) {
                    if let Err(e) = api.delete(old) {
                        log::warn!("[paperless] ancienne version de {} (#{old}) : {e}", r.number);
                        let conn = lock(state)?;
                        exec(
                            &conn,
                            "INSERT OR REPLACE INTO paperless_sync (kind, sourceId, number, paperlessId, updatedAt) VALUES ('STALE', ?1, ?2, ?3, ?4)",
                            params![old.to_string(), r.number, old, now()],
                        )?;
                    }
                }
                log::info!("[paperless] {} envoyé (document #{new_id})", r.number);
            }
        }
    }

    // 2. PDF en file d'attente.
    let queued = sync_rows(&*lock(state)?, "WHERE pendingFingerprint IS NOT NULL AND taskId IS NULL")?;
    for r in queued.into_iter().filter(due) {
        let file = queue_file(&dir, r.kind, &r.source_id);
        let meta = metadata(&*lock(state)?, r.kind, &r.source_id)?;
        let Some(meta) = meta else { continue }; // supprimé entre-temps : étape 3.
        let Ok(pdf) = std::fs::read(&file) else {
            // Fichier perdu : l'interface le rendra à nouveau.
            let conn = lock(state)?;
            exec(&conn, "UPDATE paperless_sync SET pendingFingerprint = NULL WHERE kind = ?1 AND sourceId = ?2", params![r.kind.as_str(), r.source_id])?;
            continue;
        };
        match api.upload(pdf, &meta) {
            Ok(task) => {
                out.busy = true;
                let conn = lock(state)?;
                exec(
                    &conn,
                    "UPDATE paperless_sync SET taskId = ?1, updatedAt = ?2 WHERE kind = ?3 AND sourceId = ?4",
                    params![task, now(), r.kind.as_str(), r.source_id],
                )?;
            }
            Err(e) => {
                record_failure(&*lock(state)?, &r, &e)?;
                // Serveur injoignable : inutile d'essayer les suivants maintenant.
                if e.starts_with("Paperless injoignable") {
                    return Err(e);
                }
            }
        }
    }

    // 3. Documents supprimés dans l'app.
    let (orphans, renders) = {
        let conn = lock(state)?;
        let uid = user_id(&conn)?;
        let p = plan(&conn, &uid, &dir)?;
        (p.orphans, p.renders.len())
    };
    out.renders = renders;
    let in_paperless = |r: &SyncRow| r.kind != Kind::Stale && (r.paperless_id.is_some() || r.task_id.is_some());
    let bulk = orphans.iter().filter(|r| in_paperless(r)).count();
    let hold = bulk > AUTO_DELETE_LIMIT && !confirm_deletions;
    for r in orphans {
        if hold && in_paperless(&r) {
            out.held += 1;
            continue;
        }
        if r.task_id.is_some() {
            // Envoi en cours de traitement : on supprimera dès qu'on aura l'id.
            out.busy = true;
            continue;
        }
        if let Some(id) = r.paperless_id {
            if !due(&r) {
                continue;
            }
            if let Err(e) = api.delete(id) {
                record_failure(&*lock(state)?, &r, &format!("Suppression de {} dans Paperless : {e}", r.number))?;
                if e.starts_with("Paperless injoignable") {
                    return Err(e);
                }
                continue;
            }
            log::info!("[paperless] {} supprimé (document #{id})", r.number);
        }
        let conn = lock(state)?;
        exec(&conn, "DELETE FROM paperless_sync WHERE kind = ?1 AND sourceId = ?2", params![r.kind.as_str(), r.source_id])?;
        let _ = std::fs::remove_file(queue_file(&dir, r.kind, &r.source_id));
    }
    Ok(out)
}

/// Fil de fond : une passe par minute, ou tout de suite après `nudge()`.
pub fn start_worker(handle: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut api: Option<((String, String), Api)> = None;
        // Laisse l'interface démarrer avant la première passe.
        std::thread::sleep(Duration::from_secs(10));
        loop {
            let mut next = IDLE;
            if let Some(cfg) = configured() {
                if api.as_ref().map(|(c, _)| c != &cfg).unwrap_or(true) {
                    api = Api::new(&cfg.0, &cfg.1).ok().map(|a| (cfg.clone(), a));
                }
                if let Some((_, client)) = &api {
                    let confirm = status().confirm_deletions;
                    let state = handle.state::<AppState>();
                    let result = run_cycle(&state, client, confirm);
                    let mut s = status();
                    s.last_run = Some(now());
                    match result {
                        Ok(out) => {
                            s.last_error = None;
                            s.held_deletions = out.held;
                            if out.held == 0 {
                                s.confirm_deletions = false;
                            }
                            if out.busy {
                                next = BUSY;
                            }
                            if out.renders > 0 {
                                let _ = handle.emit(RENDER_EVENT, out.renders);
                            }
                        }
                        Err(e) => {
                            log::warn!("[paperless] {e}");
                            s.last_error = Some(e);
                        }
                    }
                }
            }
            wait(next);
        }
    });
}

// ── Commandes ───────────────────────────────────────────────────────────────

/// Documents dont le PDF est à rendre par l'interface, avec ce qu'il faut pour le rendre.
#[tauri::command(async)]
pub fn paperless_pending(state: State<'_, AppState>, limit: Option<usize>) -> R<Value> {
    if configured().is_none() {
        return Ok(json!({ "items": [], "remaining": 0 }));
    }
    let conn = lock(&state)?;
    let user = current_user(&conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    let p = plan(&conn, &uid, &state.dir)?;
    let total = p.renders.len();
    let mut items = Vec::new();
    for (kind, o, fp) in p.renders.into_iter().take(limit.unwrap_or(5)) {
        let mut list = vec![o];
        if kind == Kind::Invoice {
            crate::billing::attach_credited(&conn, &mut list)?;
        }
        attach_one(&conn, &mut list, "contact", "contact", "contactId", crate::billing::CONTACT_FULL)?;
        let doc = list.remove(0);
        items.push(json!({ "kind": kind.as_str(), "id": doc.get("id"), "fingerprint": fp, "document": doc }));
    }
    let remaining = total - items.len();
    Ok(json!({ "items": items, "remaining": remaining, "issuer": issuer(&conn, &user)? }))
}

fn header(request: &tauri::ipc::Request<'_>, name: &str) -> R<String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(String::from)
        .ok_or_else(|| format!("En-tête {name} manquant"))
}

/// Range le PDF rendu par l'interface dans la file d'attente. Renvoie false si
/// le document a changé pendant le rendu (il sera rendu à nouveau).
#[tauri::command(async)]
pub fn paperless_submit(state: State<'_, AppState>, request: tauri::ipc::Request<'_>) -> R<bool> {
    let kind = Kind::parse(&header(&request, "x-kind")?).filter(|k| *k != Kind::Stale).ok_or("Type de document inconnu")?;
    let id = header(&request, "x-id")?;
    let fp = header(&request, "x-fingerprint")?;
    let tauri::ipc::InvokeBody::Raw(pdf) = request.body() else {
        return Err("PDF manquant".into());
    };
    if !pdf.starts_with(b"%PDF") {
        return Err("Le fichier reçu n'est pas un PDF".into());
    }
    let accepted = submit(&state, kind, &id, &fp, pdf)?;
    if accepted {
        nudge();
    }
    Ok(accepted)
}

fn submit(state: &AppState, kind: Kind, id: &str, fp: &str, pdf: &[u8]) -> R<bool> {
    let conn = lock(state)?;
    let uid = user_id(&conn)?;
    let current = eligible(&conn, &uid)?
        .into_iter()
        .find(|(k, o)| *k == kind && get_str(o, "id").as_deref() == Some(id))
        .map(|(k, o)| (fingerprint(k, &o), get_str(&o, "number").unwrap_or_default()));
    let Some((current_fp, number)) = current else { return Ok(false) };
    if current_fp != fp {
        return Ok(false);
    }
    let busy: Option<String> = conn
        .query_row("SELECT taskId FROM paperless_sync WHERE kind = ?1 AND sourceId = ?2", params![kind.as_str(), id], |r| r.get(0))
        .optional()
        .s()?
        .flatten();
    if busy.is_some() {
        return Ok(false);
    }
    std::fs::create_dir_all(queue_dir(&state.dir)).s()?;
    let file = queue_file(&state.dir, kind, id);
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, pdf).s()?;
    std::fs::rename(&tmp, &file).s()?;
    exec(
        &conn,
        "INSERT INTO paperless_sync (kind, sourceId, number, pendingFingerprint, updatedAt) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (kind, sourceId) DO UPDATE SET number = excluded.number, pendingFingerprint = excluded.pendingFingerprint,
           attempts = 0, nextAttemptAt = NULL, lastError = NULL, updatedAt = excluded.updatedAt",
        params![kind.as_str(), id, number, fp, now()],
    )?;
    Ok(true)
}

/// Échec du rendu côté interface : affiché dans les Paramètres.
#[tauri::command(async)]
pub fn paperless_report_error(number: String, error: String) -> R<()> {
    log::warn!("[paperless] rendu du PDF {number} : {error}");
    status().last_error = Some(format!("PDF {number} : {error}"));
    Ok(())
}

#[tauri::command(async)]
pub fn paperless_status(state: State<'_, AppState>) -> R<Value> {
    let conn = lock(&state)?;
    let count = |filter: &str| -> R<i64> {
        conn.query_row(&format!("SELECT COUNT(*) FROM paperless_sync WHERE kind != 'STALE' AND {filter}"), [], |r| r.get(0)).s()
    };
    let synced = count("paperlessId IS NOT NULL AND pendingFingerprint IS NULL")?;
    let queued = count("pendingFingerprint IS NOT NULL")?;
    let errors: Vec<String> = rows(&conn, "SELECT lastError FROM paperless_sync WHERE lastError IS NOT NULL ORDER BY updatedAt DESC LIMIT 3", [])?
        .iter()
        .filter_map(|r| get_str(r, "lastError"))
        .collect();
    let renders = if configured().is_some() { plan(&conn, &user_id(&conn)?, &state.dir)?.renders.len() } else { 0 };
    let s = status();
    Ok(json!({
        "configured": configured().is_some(),
        "synced": synced,
        "queued": queued,
        "toRender": renders,
        "errors": errors,
        "heldDeletions": s.held_deletions,
        "lastRun": s.last_run,
        "lastError": s.last_error,
    }))
}

/// Teste une adresse et un jeton (le jeton enregistré si aucun n'est saisi).
#[tauri::command(async)]
pub fn paperless_test(url: String, token: Option<String>) -> R<Value> {
    let base = normalize_url(&url)?;
    if base.is_empty() {
        return Err("Saisissez l'adresse de Paperless".into());
    }
    let token = token.map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).or_else(|| env(TOKEN_KEY)).ok_or("Saisissez le jeton d'API de Paperless")?;
    Api::new(&base, &token)?.check()
}

/// Relance tout de suite les envois en attente (sans attendre le délai entre deux essais).
#[tauri::command(async)]
pub fn paperless_sync_now(state: State<'_, AppState>) -> R<()> {
    exec(&*lock(&state)?, "UPDATE paperless_sync SET nextAttemptAt = NULL", [])?;
    nudge();
    Ok(())
}

/// Suppressions en masse retenues : `delete` = les faire dans Paperless,
/// sinon on oublie ces documents (ils restent dans Paperless).
#[tauri::command(async)]
pub fn paperless_resolve_deletions(state: State<'_, AppState>, delete: bool) -> R<()> {
    if delete {
        status().confirm_deletions = true;
    } else {
        let conn = lock(&state)?;
        let uid = user_id(&conn)?;
        for r in plan(&conn, &uid, &state.dir)?.orphans {
            exec(&conn, "DELETE FROM paperless_sync WHERE kind = ?1 AND sourceId = ?2", params![r.kind.as_str(), r.source_id])?;
            let _ = std::fs::remove_file(queue_file(&state.dir, r.kind, &r.source_id));
        }
        status().held_deletions = 0;
    }
    nudge();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed(conn: &Connection) -> String {
        let uid = user_id(conn).unwrap();
        let ts = now();
        exec(
            conn,
            "INSERT INTO contact (id, type, status, firstName, lastName, company, email, userId, createdAt, updatedAt)
             VALUES ('c1', 'COMPANY', 'CLIENT', NULL, NULL, 'Acme', 'a@b.fr', ?1, ?2, ?2)",
            params![uid, ts],
        )
        .unwrap();
        for (id, number, status) in [("i1", "FAC-2026-0001", "SENT"), ("i2", "BROUILLON-1", "DRAFT")] {
            exec(
                conn,
                "INSERT INTO invoice (id, number, type, status, issuedAt, contactId, userId, createdAt, updatedAt)
                 VALUES (?1, ?2, 'STANDARD', ?3, '2026-03-04T10:00:00.000Z', 'c1', ?4, ?5, ?5)",
                params![id, number, status, uid, ts],
            )
            .unwrap();
            exec(
                conn,
                "INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES (?1, 'Dev', 400, 2.5, ?2, ?3)",
                params![format!("l-{id}"), id, ts],
            )
            .unwrap();
        }
        exec(
            conn,
            "INSERT INTO quote (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt)
             VALUES ('q1', 'DEV-ACME-001', 'SENT', '2026-02-01T10:00:00.000Z', 'c1', ?1, ?2, ?2)",
            params![uid, ts],
        )
        .unwrap();
        uid
    }

    fn state(db: &TestDb, conn: Connection) -> AppState {
        AppState { db: Mutex::new(conn), dir: db.dir.clone(), inbox_lock: Mutex::new(()) }
    }

    #[test]
    fn urls_are_normalized() {
        assert_eq!(normalize_url(" 192.168.1.50:8000/ ").unwrap(), "http://192.168.1.50:8000");
        assert_eq!(normalize_url("https://paperless.lan/api/").unwrap(), "https://paperless.lan");
        assert_eq!(normalize_url("").unwrap(), "");
        assert!(normalize_url("ftp://x").is_err());
    }

    #[test]
    fn duplicates_reuse_the_existing_document() {
        assert_eq!(duplicate_of("Not consuming FAC.pdf: It is a duplicate of Facture FAC (#42)."), Some(42));
        assert_eq!(duplicate_of("FAC.pdf: Not consuming FAC.pdf: It is a duplicate of x (#7)"), Some(7));
        assert_eq!(duplicate_of("Some other error (#3)"), None);
    }

    #[test]
    fn tasks_of_both_paperless_generations() {
        let v2 = json!({ "status": "SUCCESS", "related_document": "12", "result": "Success. New document id 12 created" });
        assert_eq!(parse_task(&v2), TaskState::Done(12));
        let v3 = json!({ "status": "success", "result_data": { "document_id": 5 }, "related_document_ids": [5] });
        assert_eq!(parse_task(&v3), TaskState::Done(5));
        let dup = json!({ "status": "FAILURE", "result": "x.pdf: Not consuming x.pdf: It is a duplicate of y (#9)." });
        assert_eq!(parse_task(&dup), TaskState::Done(9));
        let failed = json!({ "status": "failure", "result_data": { "error_message": "bad.pdf: InputFileError" }, "related_document_ids": [] });
        assert_eq!(parse_task(&failed), TaskState::Failed("bad.pdf: InputFileError".into()));
        assert_eq!(parse_task(&json!({ "status": "started" })), TaskState::Pending);
    }

    #[test]
    fn backoff_grows_then_caps() {
        assert_eq!(backoff(1).num_minutes(), 1);
        assert_eq!(backoff(3).num_minutes(), 5);
        assert_eq!(backoff(40).num_minutes(), 60);
    }

    #[test]
    fn plan_lists_issued_documents_and_ignores_status_changes() {
        let (db, conn) = TestDb::new();
        let uid = seed(&conn);
        let p = plan(&conn, &uid, &db.dir).unwrap();
        let ids: Vec<String> = p.renders.iter().map(|(_, o, _)| get_str(o, "id").unwrap()).collect();
        assert_eq!(ids, vec!["i1", "q1"], "brouillons exclus");
        assert!(p.orphans.is_empty());

        let st = state(&db, conn);
        let fp = p.renders[0].2.clone();
        assert!(!submit(&st, Kind::Invoice, "i1", "autre", b"%PDF-1.7").unwrap(), "empreinte périmée refusée");
        assert!(submit(&st, Kind::Invoice, "i1", &fp, b"%PDF-1.7").unwrap());
        assert!(queue_file(&st.dir, Kind::Invoice, "i1").exists());
        let conn = lock(&st).unwrap();
        let p = plan(&conn, &uid, &st.dir).unwrap();
        assert_eq!(p.renders.len(), 1, "seul le devis reste à rendre");

        // Payée : pas de nouvel envoi. Contenu modifié : nouvel envoi.
        exec(&conn, "UPDATE invoice SET status = 'PAID', paidAt = '2026-03-10T00:00:00.000Z' WHERE id = 'i1'", []).unwrap();
        assert_eq!(plan(&conn, &uid, &st.dir).unwrap().renders.len(), 1);
        exec(&conn, "UPDATE invoice_line SET unitPrice = 450 WHERE invoiceId = 'i1'", []).unwrap();
        assert_eq!(plan(&conn, &uid, &st.dir).unwrap().renders.len(), 2);
    }

    #[test]
    fn deleted_documents_become_orphans() {
        let (db, conn) = TestDb::new();
        let uid = seed(&conn);
        exec(
            &conn,
            "INSERT INTO paperless_sync (kind, sourceId, number, fingerprint, paperlessId, updatedAt) VALUES ('QUOTE', 'q1', 'DEV-ACME-001', 'x', 12, ?1)",
            [now()],
        )
        .unwrap();
        assert!(plan(&conn, &uid, &db.dir).unwrap().orphans.is_empty());
        exec(&conn, "DELETE FROM quote WHERE id = 'q1'", []).unwrap();
        let orphans = plan(&conn, &uid, &db.dir).unwrap().orphans;
        assert_eq!(orphans.len(), 1);
        assert_eq!(orphans[0].paperless_id, Some(12));
    }

    #[test]
    fn metadata_for_paperless() {
        let (_db, conn) = TestDb::new();
        seed(&conn);
        let m = metadata(&conn, Kind::Invoice, "i1").unwrap().unwrap();
        assert_eq!(m.title, "Facture FAC-2026-0001 — Acme");
        assert_eq!((m.created.as_str(), m.year.as_str(), m.doc_type), ("2026-03-04", "2026", "Facture"));
        assert_eq!(m.amount, 1000.0);
        assert_eq!(metadata(&conn, Kind::Quote, "q1").unwrap().unwrap().doc_type, "Devis");
        assert!(metadata(&conn, Kind::Quote, "absent").unwrap().is_none());
    }

    /// Essai de bout en bout contre un vrai Paperless-ngx :
    /// PAPERLESS_TEST_URL=http://localhost:8000 PAPERLESS_TEST_TOKEN=… cargo test paperless -- --ignored
    #[test]
    #[ignore]
    fn end_to_end_against_paperless() {
        let (Ok(url), Ok(token)) = (std::env::var("PAPERLESS_TEST_URL"), std::env::var("PAPERLESS_TEST_TOKEN")) else {
            panic!("PAPERLESS_TEST_URL et PAPERLESS_TEST_TOKEN requis");
        };
        let pdf = std::fs::read(std::env::var("PAPERLESS_TEST_PDF").expect("PAPERLESS_TEST_PDF requis")).unwrap();
        let api = Api::new(&normalize_url(&url).unwrap(), &token).unwrap();
        api.check().unwrap();
        let (db, conn) = TestDb::new();
        let uid = seed(&conn);
        let st = state(&db, conn);
        let run = |confirm: bool| {
            for _ in 0..60 {
                let out = run_cycle(&st, &api, confirm).unwrap();
                if !out.busy {
                    return out;
                }
                std::thread::sleep(Duration::from_secs(2));
            }
            panic!("Paperless n'a pas fini de traiter le document");
        };
        let synced_id = |kind: &str, id: &str| -> Option<i64> {
            lock(&st)
                .unwrap()
                .query_row("SELECT paperlessId FROM paperless_sync WHERE kind = ?1 AND sourceId = ?2", [kind, id], |r| r.get(0))
                .optional()
                .unwrap()
                .flatten()
        };

        // Envoi.
        let fp = { plan(&lock(&st).unwrap(), &uid, &st.dir).unwrap().renders[0].2.clone() };
        assert!(submit(&st, Kind::Invoice, "i1", &fp, &pdf).unwrap());
        run(false);
        let first = synced_id("INVOICE", "i1").expect("document créé dans Paperless");
        let doc = api.json(api.http.get(api.url(&format!("documents/{first}/")))).unwrap();
        assert_eq!(doc["title"], "Facture FAC-2026-0001 — Acme");
        assert_eq!(doc["tags"].as_array().unwrap().len(), 2);
        assert_eq!(doc["custom_fields"].as_array().unwrap().len(), 2);

        // Modification forcée : remplacement, l'ancienne version part à la corbeille.
        exec(&lock(&st).unwrap(), "UPDATE invoice_line SET unitPrice = 450 WHERE invoiceId = 'i1'", []).unwrap();
        let fp = {
            let conn = lock(&st).unwrap();
            let p = plan(&conn, &uid, &st.dir).unwrap();
            p.renders.iter().find(|(k, ..)| *k == Kind::Invoice).unwrap().2.clone()
        };
        let mut other = pdf.clone();
        other.extend_from_slice(b"\n% version 2\n");
        assert!(submit(&st, Kind::Invoice, "i1", &fp, &other).unwrap());
        run(false);
        let second = synced_id("INVOICE", "i1").unwrap();
        assert_ne!(first, second);
        let gone = api.send(api.http.get(api.url(&format!("documents/{first}/")))).unwrap();
        assert_eq!(gone.status().as_u16(), 404, "ancienne version supprimée");

        // Suppression dans l'app → suppression dans Paperless.
        exec(&lock(&st).unwrap(), "DELETE FROM invoice WHERE id = 'i1'", []).unwrap();
        run(false);
        assert!(synced_id("INVOICE", "i1").is_none());
        let gone = api.send(api.http.get(api.url(&format!("documents/{second}/")))).unwrap();
        assert_eq!(gone.status().as_u16(), 404, "document supprimé dans Paperless");
    }
}
