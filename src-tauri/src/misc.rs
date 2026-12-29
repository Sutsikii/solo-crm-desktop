//! Catalogue, paramètres, suivi fiscal, calendrier, recherche et fil d'activité
//! (app/actions/{products,settings,fiscal,calendar,search,activity}.ts).

use rusqlite::params;
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

// ── Catalogue ───────────────────────────────────────────────────────────────

struct ProductFields {
    name: String,
    description: Option<String>,
    price: f64,
    billing_type: String,
    recurring_interval: Option<String>,
    deposit_enabled: bool,
    deposit_type: Option<String>,
    deposit_value: Option<f64>,
}

/// `parseFloat` : nombre en tête de chaîne, NaN (None) sinon.
fn parse_float(s: Option<&str>) -> Option<f64> {
    let s = s?.trim_start();
    let mut end = 0;
    let mut seen_dot = false;
    let mut seen_exp = false;
    let bytes = s.as_bytes();
    while end < bytes.len() {
        let c = bytes[end] as char;
        let ok = c.is_ascii_digit()
            || ((c == '-' || c == '+') && (end == 0 || matches!(bytes[end - 1] as char, 'e' | 'E')))
            || (c == '.' && !seen_dot && !seen_exp)
            || ((c == 'e' || c == 'E') && !seen_exp && end > 0);
        if !ok {
            break;
        }
        if c == '.' {
            seen_dot = true;
        }
        if c == 'e' || c == 'E' {
            seen_exp = true;
        }
        end += 1;
    }
    let mut candidate = &s[..end];
    while !candidate.is_empty() {
        if let Ok(v) = candidate.parse::<f64>() {
            return Some(v);
        }
        candidate = &candidate[..candidate.len() - 1];
    }
    None
}

fn parse_product_fields(form: &Value) -> R<ProductFields> {
    let get = |k: &str| form.get(k).and_then(|v| v.as_str());
    let name = get("name").map(str::trim).unwrap_or("").to_string();
    if name.is_empty() {
        return Err("Le nom est requis".into());
    }
    let description = get("description").map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    let price = parse_float(get("price")).ok_or("Le prix est requis")?;
    let billing_type = get("billingType").filter(|s| !s.is_empty()).unwrap_or("ONE_TIME").to_string();
    let recurring_interval = (billing_type == "RECURRING")
        .then(|| get("recurringInterval").filter(|s| !s.is_empty()).unwrap_or("MONTHLY").to_string());
    let deposit_enabled = get("depositEnabled") == Some("on");
    let deposit_type = (deposit_enabled && billing_type == "ONE_TIME")
        .then(|| get("depositType").filter(|s| !s.is_empty()).unwrap_or("FIXED").to_string());
    let deposit_value = if deposit_enabled { parse_float(get("depositValue")) } else { None };
    Ok(ProductFields {
        name,
        description,
        price,
        billing_type,
        recurring_interval,
        deposit_enabled,
        deposit_type,
        deposit_value,
    })
}

#[tauri::command(async)]
pub fn get_all_products(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    rows(&conn, "SELECT * FROM product WHERE userId = ? ORDER BY createdAt DESC", [uid])
}

#[tauri::command(async)]
pub fn create_product(state: State<'_, AppState>, form: Value) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let f = parse_product_fields(&form)?;
    let ts = now();
    exec(
        &conn,
        "INSERT INTO product (id, name, description, price, billingType, recurringInterval, depositEnabled, depositType, depositValue, userId, createdAt, updatedAt)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)",
        params![
            new_id(),
            f.name,
            f.description,
            round2(f.price),
            f.billing_type,
            f.recurring_interval,
            f.deposit_enabled,
            f.deposit_type,
            f.deposit_value.map(round2),
            uid,
            ts
        ],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn update_product(state: State<'_, AppState>, id: String, form: Value) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM product WHERE id = ? AND userId = ?", [&id, &uid])?.is_none() {
        return Err("Produit introuvable".into());
    }
    let f = parse_product_fields(&form)?;
    exec(
        &conn,
        "UPDATE product SET name = ?1, description = ?2, price = ?3, billingType = ?4, recurringInterval = ?5,
         depositEnabled = ?6, depositType = ?7, depositValue = ?8, updatedAt = ?9 WHERE id = ?10",
        params![
            f.name,
            f.description,
            round2(f.price),
            f.billing_type,
            f.recurring_interval,
            f.deposit_enabled,
            f.deposit_type,
            f.deposit_value.map(round2),
            now(),
            id
        ],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn delete_product(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if exec(&conn, "DELETE FROM product WHERE id = ? AND userId = ?", [&id, &uid])? == 0 {
        return Err("Produit introuvable".into());
    }
    Ok(())
}

// ── Paramètres de l'entreprise ──────────────────────────────────────────────

const COMPANY_FIELDS: &[&str] = &[
    "name", "legalForm", "siret", "vatNumber", "address", "postalCode", "city", "phone", "email", "website",
    "defaultDepositRate", "iban", "bic", "bankName", "quoteValidityDays", "quotePaymentTerms",
    "vatSince", "defaultVatRate", "vatOnDebits",
];

#[tauri::command(async)]
pub fn get_company_settings(state: State<'_, AppState>) -> R<Option<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    row(&conn, "SELECT * FROM company_settings WHERE userId = ?", [uid])
}

/// Upsert façon Prisma : seules les clés présentes (non `undefined`) sont écrites.
#[tauri::command(async)]
pub fn upsert_company_settings(state: State<'_, AppState>, data: Value) -> R<()> {
    let mut conn = lock(&state)?;
    // Toutes les modifications ou aucune.
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).s()?;
    let uid = user_id(&tx)?;
    let ts = now();
    if row(&tx, "SELECT id FROM company_settings WHERE userId = ?", [&uid])?.is_none() {
        exec(
            &tx,
            "INSERT INTO company_settings (id, userId, createdAt, updatedAt) VALUES (?1, ?2, ?3, ?3)",
            params![new_id(), uid, ts],
        )?;
    }
    for field in COMPANY_FIELDS {
        let Some(v) = data.get(*field) else { continue };
        let value: rusqlite::types::Value = match v {
            Value::Null => rusqlite::types::Value::Null,
            Value::Number(n) => rusqlite::types::Value::Real(round2(n.as_f64().unwrap_or(0.0))),
            Value::Bool(b) => rusqlite::types::Value::Integer(*b as i64),
            Value::String(s) if *field == "vatNumber" => rusqlite::types::Value::Text(crate::vat::normalize_vat_number(s)),
            Value::String(s) => rusqlite::types::Value::Text(s.clone()),
            other => rusqlite::types::Value::Text(other.to_string()),
        };
        exec(
            &tx,
            &format!("UPDATE company_settings SET \"{field}\" = ?1, updatedAt = ?2 WHERE userId = ?3"),
            params![value, ts, uid],
        )?;
    }
    tx.commit().s()
}

// ── Suivi fiscal ────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn get_fiscal_settings(state: State<'_, AppState>) -> R<Option<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    row(&conn, "SELECT * FROM fiscal_settings WHERE userId = ?", [uid])
}

#[tauri::command(async)]
pub fn upsert_fiscal_settings(state: State<'_, AppState>, data: Value) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let freq = data.get("declarationFrequency").and_then(|v| v.as_str()).unwrap_or("MONTHLY");
    let rate = data.get("cotisationRate").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let activity = data.get("activityType").and_then(|v| v.as_str()).unwrap_or("SERVICES");
    let flag = |k: &str| data.get(k).and_then(|v| v.as_bool()).unwrap_or(false) as i64;
    let ts = now();
    exec(
        &conn,
        "INSERT INTO fiscal_settings (id, declarationFrequency, cotisationRate, activityType, versementLiberatoire, artisan, userId, createdAt, updatedAt)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(userId) DO UPDATE SET declarationFrequency = excluded.declarationFrequency,
           cotisationRate = excluded.cotisationRate, activityType = excluded.activityType,
           versementLiberatoire = excluded.versementLiberatoire, artisan = excluded.artisan, updatedAt = excluded.updatedAt",
        params![new_id(), freq, round2(rate), activity, flag("versementLiberatoire"), flag("artisan"), uid, ts],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn get_paid_invoice_entries(state: State<'_, AppState>, year: i32) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let start = format!("{year:04}-01-01T00:00:00.000Z");
    let end = format!("{:04}-01-01T00:00:00.000Z", year + 1);
    let mut list = rows(
        &conn,
        "SELECT * FROM invoice WHERE userId = ? AND paidAt IS NOT NULL AND paidAt >= ? AND paidAt < ? ORDER BY paidAt ASC",
        [&uid, &start, &end],
    )?;
    attach_children(&conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    attach_one(&conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company")?;
    let externals = crate::receipts::external_receipts(&conn, &uid, &start, &end)?;
    let mut entries: Vec<Value> = list
        .iter()
        .map(|inv| {
            let total = lines_total(inv.get("lines"));
            let contact = inv.get("contact").and_then(|c| c.as_object());
            let contact_name = contact.map(|c| {
                let first = get_str(c, "firstName").filter(|s| !s.is_empty());
                let last = get_str(c, "lastName").filter(|s| !s.is_empty());
                match (first, last) {
                    (Some(f), Some(l)) => Value::String(format!("{f} {l}")),
                    _ => c.get("company").cloned().unwrap_or(Value::Null),
                }
            });
            let number = get_str(inv, "number").unwrap_or_default();
            let description = match get_str(inv, "title").filter(|t| !t.is_empty()) {
                Some(t) => format!("{number} – {t}"),
                None => number.clone(),
            };
            json!({
                "id": inv["id"],
                "activityDate": inv["paidAt"],
                "amount": js_number_string(total),
                "description": description,
                "invoiceNumber": number,
                "invoiceType": inv["type"],
                "contactId": inv["contactId"],
                "contactName": contact_name.unwrap_or(Value::Null),
            })
        })
        .collect();
    // Recettes hors CRM (livre des recettes) : comptées comme des factures payées.
    for r in &externals {
        let reference = get_str(r, "reference").unwrap_or_default();
        let label = get_str(r, "label").unwrap_or_default();
        entries.push(json!({
            "id": r["id"],
            "activityDate": r["paidAt"],
            "amount": js_number_string(r["amount"].as_f64().unwrap_or(0.0)),
            "description": if reference.is_empty() { label } else { format!("{reference} – {label}") },
            "invoiceNumber": reference,
            "invoiceType": crate::receipts::EXTERNAL_TYPE,
            "contactId": Value::Null,
            "contactName": r.get("client").cloned().unwrap_or(Value::Null),
        }));
    }
    entries.sort_by(|a, b| a["activityDate"].as_str().unwrap_or("").cmp(b["activityDate"].as_str().unwrap_or("")));
    Ok(entries)
}

/// `total.toString()` d'un nombre JavaScript.
fn js_number_string(x: f64) -> String {
    if x.fract() == 0.0 && x.abs() < 1e21 {
        format!("{}", x as i64)
    } else {
        format!("{x}")
    }
}

#[tauri::command(async)]
pub fn get_available_years(state: State<'_, AppState>) -> R<Vec<i32>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let mut years: Vec<i32> = rows(
        &conn,
        "SELECT paidAt FROM invoice WHERE userId = ?1 AND paidAt IS NOT NULL
         UNION ALL SELECT paidAt FROM external_receipt WHERE userId = ?1",
        [uid],
    )?
        .iter()
        .filter_map(|r| get_str(r, "paidAt"))
        .filter_map(|d| parse_iso(&d))
        .map(|d| chrono::Datelike::year(&d))
        .collect();
    years.push(chrono::Datelike::year(&chrono::Local::now()));
    years.sort_unstable_by(|a, b| b.cmp(a));
    years.dedup();
    Ok(years)
}

/// Historique annuel : CA encaissé et nombre de factures payées par année
/// (année de `paidAt`, comme `get_paid_invoice_entries`). L'année en cours est
/// toujours présente, même sans encaissement. Tri décroissant.
#[tauri::command(async)]
pub fn get_yearly_totals(state: State<'_, AppState>) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let mut list = rows(&conn, "SELECT id, paidAt FROM invoice WHERE userId = ? AND paidAt IS NOT NULL", [&uid])?;
    attach_children(&conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    let mut by_year: std::collections::BTreeMap<i32, (f64, u32)> = std::collections::BTreeMap::new();
    by_year.insert(chrono::Datelike::year(&chrono::Local::now()), (0.0, 0));
    for inv in &list {
        let Some(date) = get_str(inv, "paidAt").and_then(|d| parse_iso(&d)) else { continue };
        let entry = by_year.entry(chrono::Datelike::year(&date)).or_insert((0.0, 0));
        entry.0 += lines_total(inv.get("lines"));
        entry.1 += 1;
    }
    // Recettes hors CRM : une recette compte comme une facture payée.
    for r in rows(&conn, "SELECT paidAt, amount FROM external_receipt WHERE userId = ?", [&uid])? {
        let Some(date) = get_str(&r, "paidAt").and_then(|d| parse_iso(&d)) else { continue };
        let entry = by_year.entry(chrono::Datelike::year(&date)).or_insert((0.0, 0));
        entry.0 += r["amount"].as_f64().unwrap_or(0.0);
        entry.1 += 1;
    }
    Ok(by_year
        .into_iter()
        .rev()
        .map(|(year, (total, count))| json!({ "year": year, "total": total, "count": count }))
        .collect())
}

// ── Calendrier ──────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn get_calendar_events(state: State<'_, AppState>) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let mut invoices = rows(&conn, "SELECT * FROM invoice WHERE userId = ?", [&uid])?;
    attach_one(&conn, &mut invoices, "contact", "contact", "contactId", "id, firstName, lastName, company")?;
    let reminders = rows(&conn, "SELECT * FROM calendar_reminder WHERE userId = ? ORDER BY date ASC", [&uid])?;

    let mut events = Vec::new();
    for inv in &invoices {
        let name = inv.get("contact").and_then(|c| c.as_object()).map(contact_name).unwrap_or_else(|| "Contact".into());
        let number = get_str(inv, "number").unwrap_or_default();
        let label = match get_str(inv, "title").filter(|t| !t.is_empty()) {
            Some(t) => format!("{number} — {t}"),
            None => number,
        };
        let id = get_str(inv, "id").unwrap_or_default();
        let href = format!("/dashboard/contacts/{}/invoices/{id}", get_str(inv, "contactId").unwrap_or_default());
        let paid_at = get_str(inv, "paidAt");
        if let Some(paid) = &paid_at {
            let kind = if get_str(inv, "type").as_deref() == Some("DEPOSIT") { "deposit" } else { "payment" };
            events.push(json!({ "id": format!("paid-{id}"), "type": kind, "title": format!("Paiement · {label}"), "subtitle": name, "date": paid, "href": href }));
        }
        if let (Some(due), None) = (get_str(inv, "dueDate"), &paid_at) {
            events.push(json!({ "id": format!("due-{id}"), "type": "deadline", "title": format!("Échéance · {label}"), "subtitle": name, "date": due, "href": href }));
        }
    }
    // Tâches ouvertes avec une échéance, sur le jour de l'échéance.
    for t in crate::tasks::open_tasks(&conn, &uid)? {
        let Some(due) = t["dueDate"].as_str() else { continue };
        events.push(json!({
            "id": format!("task-{}", t["id"].as_str().unwrap_or_default()),
            "type": "task",
            "title": format!("Tâche · {}", t["title"].as_str().unwrap_or_default()),
            "subtitle": t["contactName"],
            "date": due,
            "href": format!("/dashboard/contacts/{}?tab=taches", t["contactId"].as_str().unwrap_or_default()),
        }));
    }
    for r in &reminders {
        let mut ev = json!({
            "id": format!("reminder-{}", get_str(r, "id").unwrap_or_default()),
            "type": "reminder",
            "title": r["title"],
            "date": r["date"],
            "reminderId": r["id"],
        });
        if let Some(d) = get_str(r, "description") {
            ev["subtitle"] = Value::String(d);
        }
        events.push(ev);
    }
    Ok(events)
}

#[tauri::command(async)]
pub fn create_reminder(state: State<'_, AppState>, data: Value) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let title = data.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let description = data.get("description").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
    let date = parse_date(data.get("date").and_then(|v| v.as_str()).unwrap_or(""))?;
    let ts = now();
    exec(
        &conn,
        "INSERT INTO calendar_reminder (id, title, description, date, userId, createdAt, updatedAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![new_id(), title, description, date, uid, ts],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn delete_reminder(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if exec(&conn, "DELETE FROM calendar_reminder WHERE id = ? AND userId = ?", [&id, &uid])? == 0 {
        return Err("Rappel introuvable".into());
    }
    Ok(())
}

// ── Recherche globale ───────────────────────────────────────────────────────

/// Nombre maximal de résultats par catégorie.
const SEARCH_LIMIT: usize = 5;

/// Minuscules sans accents, pour comparer « payee » à « Payée ».
fn fold(s: &str) -> String {
    s.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => 'a',
            'ç' => 'c',
            'è' | 'é' | 'ê' | 'ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' => 'i',
            'ñ' => 'n',
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' => 'u',
            'ý' | 'ÿ' => 'y',
            '\u{a0}' | '\u{202f}' => ' ',
            c => c,
        })
        .collect()
}

/// Découpe la requête en mots (tous doivent correspondre). Les espaces entre
/// chiffres et le signe € sont retirés : « 1 200 € » donne « 1200 ».
fn search_tokens(query: &str) -> Vec<String> {
    let chars: Vec<char> = fold(query).chars().filter(|c| *c != '€').collect();
    let mut cleaned = String::new();
    for (i, c) in chars.iter().enumerate() {
        if c.is_whitespace() {
            let prev_digit = cleaned.chars().last().is_some_and(|p| p.is_ascii_digit());
            let next_digit = chars[i + 1..].iter().find(|n| !n.is_whitespace()).is_some_and(|n| n.is_ascii_digit());
            if prev_digit && next_digit {
                continue;
            }
        }
        cleaned.push(*c);
    }
    cleaned.split_whitespace().map(str::to_string).collect()
}

/// Un mot désigne-t-il ce montant ? « 1200 », « 1200,5 » ou « 1200.50 » pour
/// 1 200,50 € (comparaison sur le début du montant, au centime près).
fn amount_matches(amount: f64, token: &str) -> bool {
    let t = token.replace(',', ".");
    let numeric = t.chars().any(|c| c.is_ascii_digit())
        && t.chars().all(|c| c.is_ascii_digit() || c == '.')
        && t.matches('.').count() <= 1;
    numeric && format!("{:.2}", amount.abs()).starts_with(&t)
}

/// Tous les mots se trouvent dans l'un des champs (ou désignent le montant).
fn doc_matches(fields: &[Option<String>], amount: Option<f64>, tokens: &[String]) -> bool {
    let text = fold(&fields.iter().flatten().map(String::as_str).collect::<Vec<_>>().join("\n"));
    tokens
        .iter()
        .all(|t| text.contains(t.as_str()) || amount.is_some_and(|a| amount_matches(a, t)))
}

fn invoice_status_words(status: &str) -> &'static str {
    match status {
        "DRAFT" => "brouillon",
        "SENT" => "envoyee emise",
        "PAID" => "payee reglee encaissee",
        "OVERDUE" => "en retard",
        "CANCELLED" => "annulee",
        _ => "",
    }
}

fn invoice_type_words(kind: &str) -> &'static str {
    match kind {
        "CREDIT_NOTE" => "avoir",
        "DEPOSIT" => "acompte",
        _ => "facture",
    }
}

fn quote_status_words(status: &str) -> &'static str {
    match status {
        "DRAFT" => "brouillon",
        "SENT" => "envoye",
        "ACCEPTED" => "accepte signe",
        "REJECTED" => "refuse",
        "EXPIRED" => "expire",
        _ => "",
    }
}

/// Nom affiché d'un contact (société, sinon prénom + nom).
fn contact_display_name(c: &Obj) -> String {
    let company = get_str(c, "company").filter(|s| !s.is_empty());
    if get_str(c, "type").as_deref() == Some("COMPANY") {
        if let Some(name) = company {
            return name;
        }
    }
    let parts: Vec<String> = ["firstName", "lastName"]
        .iter()
        .filter_map(|k| get_str(c, k).filter(|s| !s.is_empty()))
        .collect();
    if parts.is_empty() { company.unwrap_or_else(|| "—".into()) } else { parts.join(" ") }
}

/// Recherche contacts, factures, devis, tâches, cartes du tableau d'idées et produits (logique de `global_search`).
pub(crate) fn search(conn: &rusqlite::Connection, uid: &str, query: &str) -> R<Vec<Value>> {
    let q = query.trim();
    if q.chars().count() < 2 {
        return Ok(vec![]);
    }
    let tokens = search_tokens(q);
    if tokens.is_empty() {
        return Ok(vec![]);
    }
    let mut out = Vec::new();

    for c in rows(conn, "SELECT * FROM contact WHERE userId = ? ORDER BY rowid", [uid])? {
        let fields = ["firstName", "lastName", "email", "company"].map(|k| get_str(&c, k));
        if !doc_matches(&fields, None, &tokens) {
            continue;
        }
        out.push(json!({
            "id": c["id"], "type": "contact", "title": contact_display_name(&c),
            "subtitle": get_str(&c, "email").unwrap_or_default(),
            "url": format!("/dashboard/contacts/{}", get_str(&c, "id").unwrap_or_default()),
        }));
        if out.len() >= SEARCH_LIMIT {
            break;
        }
    }

    // Montant = somme des lignes (négatif pour un avoir), comme les tableaux.
    const DOC_COLS: &str = "c.type AS contactType, c.company, c.firstName, c.lastName";
    let invoices = rows(
        conn,
        &format!(
            "SELECT i.id, i.number, i.title, i.status, i.type, i.contactId, {DOC_COLS},
                    (SELECT COALESCE(SUM(ROUND(l.unitPrice * l.quantity, 2)), 0) FROM invoice_line l WHERE l.invoiceId = i.id) AS total
             FROM invoice i JOIN contact c ON c.id = i.contactId
             WHERE i.userId = ? ORDER BY i.issuedAt DESC, i.rowid DESC"
        ),
        [uid],
    )?;
    let mut n = 0;
    for x in invoices {
        let mut contact = x.clone();
        contact.insert("type".into(), x.get("contactType").cloned().unwrap_or(Value::Null));
        let client = contact_display_name(&contact);
        let status = get_str(&x, "status").unwrap_or_default();
        let kind = get_str(&x, "type").unwrap_or_default();
        let total = get_f64(&x, "total");
        let fields = [
            get_str(&x, "number"),
            get_str(&x, "title"),
            Some(client.clone()),
            get_str(&x, "company"),
            Some(invoice_status_words(&status).into()),
            Some(invoice_type_words(&kind).into()),
        ];
        if !doc_matches(&fields, Some(total), &tokens) {
            continue;
        }
        out.push(json!({
            "id": x["id"], "type": "invoice", "title": x["number"],
            "subtitle": get_str(&x, "title").unwrap_or_default(),
            "client": client, "amount": total, "status": status, "kind": kind,
            "url": format!("/dashboard/contacts/{}/invoices/{}", get_str(&x, "contactId").unwrap_or_default(), get_str(&x, "id").unwrap_or_default()),
        }));
        n += 1;
        if n >= SEARCH_LIMIT {
            break;
        }
    }

    let quotes = rows(
        conn,
        &format!(
            "SELECT q.id, q.number, q.title, q.status, q.contactId, {DOC_COLS},
                    (SELECT COALESCE(SUM(ROUND(l.unitPrice * l.quantity, 2)), 0) FROM quote_line l WHERE l.quoteId = q.id) AS total
             FROM quote q JOIN contact c ON c.id = q.contactId
             WHERE q.userId = ? ORDER BY q.issuedAt DESC, q.rowid DESC"
        ),
        [uid],
    )?;
    let mut n = 0;
    for x in quotes {
        let mut contact = x.clone();
        contact.insert("type".into(), x.get("contactType").cloned().unwrap_or(Value::Null));
        let client = contact_display_name(&contact);
        let status = get_str(&x, "status").unwrap_or_default();
        let total = get_f64(&x, "total");
        let fields = [
            get_str(&x, "number"),
            get_str(&x, "title"),
            Some(client.clone()),
            get_str(&x, "company"),
            Some(quote_status_words(&status).into()),
            Some("devis".into()),
        ];
        if !doc_matches(&fields, Some(total), &tokens) {
            continue;
        }
        out.push(json!({
            "id": x["id"], "type": "quote", "title": x["number"],
            "subtitle": get_str(&x, "title").unwrap_or_default(),
            "client": client, "amount": total, "status": status,
            "url": format!("/dashboard/contacts/{}/quotes/{}", get_str(&x, "contactId").unwrap_or_default(), get_str(&x, "id").unwrap_or_default()),
        }));
        n += 1;
        if n >= SEARCH_LIMIT {
            break;
        }
    }

    // Tâches (ouvertes d'abord) : titre, description, contact, « à faire » / « faite ».
    let tasks = rows(
        conn,
        "SELECT t.id, t.title, t.description, t.status, t.dueDate, t.contactId, c.type AS contactType, c.company, c.firstName, c.lastName
         FROM task t JOIN contact c ON c.id = t.contactId
         WHERE t.userId = ? ORDER BY CASE WHEN t.status = 'DONE' THEN 1 ELSE 0 END, COALESCE(t.dueDate, '9999'), t.rowid",
        [uid],
    )?;
    let mut n = 0;
    for x in tasks {
        let mut contact = x.clone();
        contact.insert("type".into(), x.get("contactType").cloned().unwrap_or(Value::Null));
        let client = contact_display_name(&contact);
        let status = get_str(&x, "status").unwrap_or_default();
        let fields = [
            get_str(&x, "title"),
            get_str(&x, "description"),
            Some(client.clone()),
            get_str(&x, "company"),
            Some(if status == "DONE" { "tâche faite terminée" } else { "tâche à faire" }.into()),
        ];
        if !doc_matches(&fields, None, &tokens) {
            continue;
        }
        out.push(json!({
            "id": x["id"], "type": "task", "title": x["title"],
            "subtitle": client, "client": client, "status": status,
            "dueDate": x.get("dueDate").cloned().unwrap_or(Value::Null),
            "url": format!("/dashboard/contacts/{}?tab=taches", get_str(&x, "contactId").unwrap_or_default()),
        }));
        n += 1;
        if n >= SEARCH_LIMIT {
            break;
        }
    }

    // Cartes du tableau d'idées (archivées à la fin) : titre, description, liste à cocher, projet, client.
    let cards = rows(
        conn,
        "SELECT k.id, k.title, k.description, k.checklist, l.name AS columnName, p.name AS projectName, p.contactId,
                k.archivedAt IS NOT NULL OR p.archivedAt IS NOT NULL AS hidden,
                c.type, c.company, c.firstName, c.lastName
         FROM board_card k JOIN board_column l ON l.id = k.columnId
         LEFT JOIN board_project p ON p.id = k.projectId LEFT JOIN contact c ON c.id = p.contactId
         WHERE k.userId = ? ORDER BY hidden, l.position, k.position",
        [uid],
    )?;
    let mut n = 0;
    for x in cards {
        let project = get_str(&x, "projectName");
        let checklist = x["checklist"].as_array().map(|l| l.iter().filter_map(|i| i["text"].as_str()).collect::<Vec<_>>().join("\n"));
        let fields = [
            get_str(&x, "title"),
            get_str(&x, "description"),
            checklist,
            project.clone(),
            get_str(&x, "contactId").map(|_| contact_display_name(&x)),
            Some("idée carte".into()),
        ];
        if !doc_matches(&fields, None, &tokens) {
            continue;
        }
        let column = get_str(&x, "columnName").unwrap_or_default();
        out.push(json!({
            "id": x["id"], "type": "card", "title": x["title"],
            "subtitle": project.map(|p| format!("{p} · {column}")).unwrap_or(column),
            "status": if get_f64(&x, "hidden") != 0.0 { "ARCHIVED" } else { "ACTIVE" },
            "url": format!("/dashboard/idees?carte={}", get_str(&x, "id").unwrap_or_default()),
        }));
        n += 1;
        if n >= SEARCH_LIMIT {
            break;
        }
    }

    let mut n = 0;
    for p in rows(conn, "SELECT * FROM product WHERE userId = ? ORDER BY rowid", [uid])? {
        if !doc_matches(&[get_str(&p, "name")], None, &tokens) {
            continue;
        }
        out.push(json!({
            "id": p["id"], "type": "product", "title": p["name"],
            "subtitle": format!("{:.2} €", get_f64(&p, "price")),
            "url": "/dashboard/catalog",
        }));
        n += 1;
        if n >= SEARCH_LIMIT {
            break;
        }
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn global_search(state: State<'_, AppState>, query: String) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    search(&conn, &uid, &query)
}

// ── Fil d'activité ──────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn get_recent_activity(state: State<'_, AppState>, limit: Option<i64>) -> R<Vec<Value>> {
    let limit = limit.unwrap_or(10);
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    const C: &str = "firstName, lastName, company";

    let mut events = rows(
        &conn,
        "SELECT * FROM contact_event WHERE userId = ? ORDER BY createdAt DESC LIMIT ?",
        params![uid, limit],
    )?;
    attach_one(&conn, &mut events, "contact", "contact", "contactId", C)?;
    let mut quotes = rows(&conn, "SELECT * FROM quote WHERE userId = ? ORDER BY createdAt DESC LIMIT ?", params![uid, limit])?;
    attach_one(&conn, &mut quotes, "contact", "contact", "contactId", C)?;
    attach_children(&conn, &mut quotes, "lines", "quote_line", "quoteId", "rowid")?;
    let mut invoices =
        rows(&conn, "SELECT * FROM invoice WHERE userId = ? ORDER BY createdAt DESC LIMIT ?", params![uid, limit])?;
    attach_one(&conn, &mut invoices, "contact", "contact", "contactId", C)?;
    attach_children(&conn, &mut invoices, "lines", "invoice_line", "invoiceId", "rowid")?;
    let mut paid = rows(
        &conn,
        "SELECT * FROM invoice WHERE userId = ? AND status = 'PAID' AND paidAt IS NOT NULL ORDER BY paidAt DESC LIMIT ?",
        params![uid, limit],
    )?;
    attach_one(&conn, &mut paid, "contact", "contact", "contactId", C)?;
    attach_children(&conn, &mut paid, "lines", "invoice_line", "invoiceId", "rowid")?;

    let name_of = |o: &Obj| o.get("contact").and_then(|c| c.as_object()).map(contact_name).unwrap_or_else(|| "Contact".into());
    let detail_of = |o: &Obj| {
        let number = get_str(o, "number").unwrap_or_default();
        match get_str(o, "title").filter(|t| !t.is_empty()) {
            Some(t) => format!("{number} · {t}"),
            None => number,
        }
    };

    let mut items: Vec<Value> = Vec::new();
    for e in &events {
        let kind = match get_str(e, "type").as_deref() {
            Some("CREATED") => "CONTACT_CREATED".to_string(),
            Some(k) => k.to_string(),
            None => "NOTE".into(),
        };
        items.push(json!({
            "id": format!("event-{}", get_str(e, "id").unwrap_or_default()),
            "eventId": e.get("id").cloned().unwrap_or(Value::Null),
            "kind": kind, "at": e["createdAt"], "contactName": name_of(e),
            "detail": e.get("content").cloned().unwrap_or(Value::Null), "amount": Value::Null,
            "fromStatus": e.get("fromStatus").cloned().unwrap_or(Value::Null),
            "toStatus": e.get("toStatus").cloned().unwrap_or(Value::Null),
            "href": format!("/dashboard/contacts/{}", get_str(e, "contactId").unwrap_or_default()),
        }));
    }
    for q in &quotes {
        items.push(json!({
            "id": format!("quote-{}", get_str(q, "id").unwrap_or_default()),
            "kind": "QUOTE_CREATED", "at": q["createdAt"], "contactName": name_of(q),
            "detail": detail_of(q), "amount": lines_total(q.get("lines")),
            "fromStatus": Value::Null, "toStatus": Value::Null,
            "href": format!("/dashboard/contacts/{}/quotes/{}", get_str(q, "contactId").unwrap_or_default(), get_str(q, "id").unwrap_or_default()),
        }));
    }
    for (prefix, kind, at_key, list) in [("invoice", "INVOICE_CREATED", "createdAt", &invoices), ("paid", "INVOICE_PAID", "paidAt", &paid)] {
        for inv in list.iter() {
            items.push(json!({
                "id": format!("{prefix}-{}", get_str(inv, "id").unwrap_or_default()),
                "kind": kind, "at": inv[at_key], "contactName": name_of(inv),
                "detail": detail_of(inv), "amount": lines_total(inv.get("lines")),
                "fromStatus": Value::Null, "toStatus": Value::Null,
                "href": format!("/dashboard/contacts/{}/invoices/{}", get_str(inv, "contactId").unwrap_or_default(), get_str(inv, "id").unwrap_or_default()),
            }));
        }
    }
    items.sort_by(|a, b| {
        let (x, y) = (a["at"].as_str().unwrap_or(""), b["at"].as_str().unwrap_or(""));
        y.cmp(x)
    });
    items.truncate(limit as usize);
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_float_like_js() {
        assert_eq!(parse_float(Some("12.5")), Some(12.5));
        assert_eq!(parse_float(Some("12.5€")), Some(12.5));
        assert_eq!(parse_float(Some("abc")), None);
        assert_eq!(parse_float(Some("")), None);
        assert_eq!(parse_float(None), None);
        assert_eq!(js_number_string(1200.0), "1200");
        assert_eq!(js_number_string(12.5), "12.5");
    }

    #[test]
    fn search_tokens_and_amounts() {
        assert_eq!(search_tokens("  Acme   Payée "), vec!["acme", "payee"]);
        assert_eq!(search_tokens("1 200,50 €"), vec!["1200,50"]);
        assert_eq!(search_tokens("acme 1\u{202f}200"), vec!["acme", "1200"]);
        assert!(amount_matches(1200.5, "1200"));
        assert!(amount_matches(1200.5, "1200,5"));
        assert!(amount_matches(1200.5, "1200.50"));
        assert!(amount_matches(-450.0, "450"), "avoir : montant absolu");
        assert!(!amount_matches(1200.5, "1201"));
        assert!(!amount_matches(1200.5, "acme"));
        assert!(!amount_matches(1200.5, "1.2.0"));
    }

    fn seed_search_db() -> (crate::db::TestDb, rusqlite::Connection, String) {
        let (db, conn) = crate::db::TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, type, company, userId, createdAt, updatedAt) VALUES ('c1', 'COMPANY', 'Société Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO contact (id, firstName, lastName, email, userId, createdAt, updatedAt) VALUES ('c2', 'Jeanne', 'Martin', 'jeanne@exemple.fr', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO invoice (id, number, title, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('i1', 'FAC-2026-0001', 'Refonte du site', 'PAID', '2026-03-01', 'c1', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO invoice (id, number, title, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('i2', 'FAC-2026-0002', 'Maintenance', 'OVERDUE', '2026-04-01', 'c2', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES ('l1', 'Design', 600, 2, 'i1', ?1), ('l2', 'Support', 350.5, 1, 'i2', ?1)", [&ts]).unwrap();
        exec(&conn, "INSERT INTO quote (id, number, title, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('q1', 'DEV-ACME-001', 'Application mobile', 'ACCEPTED', '2026-02-01', 'c1', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO quote_line (id, label, unitPrice, quantity, quoteId, createdAt) VALUES ('ql1', 'Dev', 450, 10, 'q1', ?1)", [&ts]).unwrap();
        (db, conn, uid)
    }

    fn ids(res: &[Value], kind: &str) -> Vec<String> {
        res.iter()
            .filter(|r| r["type"] == kind)
            .map(|r| r["id"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn global_search_finds_invoices_and_quotes() {
        let (_db, conn, uid) = seed_search_db();
        let s = |q: &str| search(&conn, &uid, q).unwrap();

        // Numéro, avec ouverture directe de la facture.
        let res = s("fac-2026-0002");
        assert_eq!(ids(&res, "invoice"), vec!["i2"]);
        let inv = res.iter().find(|r| r["type"] == "invoice").unwrap();
        assert_eq!(inv["url"], "/dashboard/contacts/c2/invoices/i2");
        assert_eq!(inv["client"], "Jeanne Martin");
        assert_eq!(inv["amount"], 350.5);
        assert_eq!(inv["status"], "OVERDUE");

        // Client (sans accents), plus récentes d'abord, devis compris.
        let res = s("societe acme");
        assert_eq!(ids(&res, "contact"), vec!["c1"]);
        assert_eq!(ids(&res, "invoice"), vec!["i1"]);
        assert_eq!(ids(&res, "quote"), vec!["q1"]);
        assert_eq!(ids(&s("martin"), "invoice"), vec!["i2"]);

        // Montant (format français), statut, et combinaison des deux.
        assert_eq!(ids(&s("1 200 €"), "invoice"), vec!["i1"]);
        assert_eq!(ids(&s("350,5"), "invoice"), vec!["i2"]);
        assert_eq!(ids(&s("4500"), "quote"), vec!["q1"]);
        assert_eq!(ids(&s("payée"), "invoice"), vec!["i1"]);
        assert_eq!(ids(&s("en retard"), "invoice"), vec!["i2"]);
        assert_eq!(ids(&s("acme payee"), "invoice"), vec!["i1"]);
        assert!(ids(&s("acme retard"), "invoice").is_empty());
        assert_eq!(ids(&s("accepté"), "quote"), vec!["q1"]);

        // Tâches : titre ou contact, ouvertes d'abord, ouverture de l'onglet Tâches.
        exec(&conn, "INSERT INTO task (id, title, status, contactId, userId, createdAt, updatedAt) VALUES ('t1', 'Rappeler pour la maquette', 'TODO', 'c2', ?1, '2026-01-01', '2026-01-01'), ('t2', 'Rappeler Acme', 'DONE', 'c1', ?1, '2026-01-01', '2026-01-01')", [&uid]).unwrap();
        assert_eq!(ids(&s("rappeler"), "task"), vec!["t1", "t2"]);
        assert_eq!(ids(&s("maquette"), "task"), vec!["t1"]);
        assert_eq!(ids(&s("rappeler faite"), "task"), vec!["t2"]);
        let res = s("jeanne rappeler");
        let task = res.iter().find(|r| r["type"] == "task").unwrap();
        assert_eq!(task["url"], "/dashboard/contacts/c2?tab=taches");
        assert_eq!(task["client"], "Jeanne Martin");

        // Cartes du tableau d'idées : titre, liste à cocher, projet ou client, archivées à la fin.
        conn.execute_batch(&format!(
            "INSERT INTO board_project (id, name, color, kind, contactId, userId, createdAt, updatedAt) VALUES ('p1', 'Boutique', 'teal', 'CLIENT', 'c1', '{uid}', 'x', 'x');
             INSERT INTO board_column (id, name, position, userId, createdAt, updatedAt) VALUES ('k1', 'En cours', 0, '{uid}', 'x', 'x');
             INSERT INTO board_card (id, title, checklist, position, archivedAt, columnId, projectId, userId, createdAt, updatedAt) VALUES
               ('b1', 'Ancien tunnel', '[]', 0, 'x', 'k1', 'p1', '{uid}', 'x', 'x'),
               ('b2', 'Nouveau tunnel', '[{{\"text\":\"Stripe\",\"done\":false}}]', 1, NULL, 'k1', 'p1', '{uid}', 'x', 'x'),
               ('b3', 'Podcast', '[]', 2, NULL, 'k1', NULL, '{uid}', 'x', 'x');"
        ))
        .unwrap();
        assert_eq!(ids(&s("tunnel"), "card"), vec!["b2", "b1"]);
        assert_eq!(ids(&s("stripe"), "card"), vec!["b2"]);
        assert_eq!(ids(&s("acme nouveau"), "card"), vec!["b2"]);
        let res = s("podcast");
        let card = res.iter().find(|r| r["type"] == "card").unwrap();
        assert_eq!((card["subtitle"].as_str(), card["status"].as_str()), (Some("En cours"), Some("ACTIVE")));
        assert_eq!(card["url"], "/dashboard/idees?carte=b3");

        // Titre de la facture, et requête trop courte.
        assert_eq!(ids(&s("refonte"), "invoice"), vec!["i1"]);
        assert!(s("a").is_empty());
        assert!(s("   ").is_empty());
    }
}
