//! Compte courant, sauvegarde JSON complète (lib/db-snapshot.ts), données de
//! l'export ZIP et enregistrement de fichiers.

use rusqlite::types::Value as SqlValue;
use rusqlite::TransactionBehavior;
use serde_json::{json, Map, Value};
use tauri::ipc::Request;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::db::*;

// ── Compte courant ──────────────────────────────────────────────────────────

/// Équivalent de `useSession()` : l'app de bureau est toujours « connectée ».
#[tauri::command(async)]
pub fn get_session(state: State<'_, AppState>) -> R<Value> {
    let conn = lock(&state)?;
    let mut user = current_user(&conn)?;
    // Identité affichée dans la barre latérale : celle des Paramètres > Entreprise.
    let me = issuer(&conn, &user)?;
    user.insert("name".into(), me["name"].clone());
    user.insert("email".into(), me["email"].clone());
    Ok(json!({ "user": user }))
}

// ── Sauvegarde JSON ─────────────────────────────────────────────────────────

// v2 ajoute emailLog, receivedEmail et specification ; v3 ajoute les recettes
// hors CRM et toutes les colonnes des migrations 7 à 10 ; v4 ajoute les
// dépenses ; v5 les factures récurrentes ; v6 la TVA (régimes, taux, n° des
// clients) ; v7 les
// déclarations URSSAF faites ; v8 le tableau d'idées. Un fichier plus ancien s'importe encore : ce qu'il ne contient pas reste vide.
const SNAPSHOT_VERSION: i64 = 8;
const SUPPORTED_VERSIONS: &[i64] = &[1, 2, 3, 4, 5, 6, 7, 8];
const SNAPSHOT_APP: &str = "next-crm";

#[derive(Clone, Copy, PartialEq)]
enum K {
    /// Texte ou date ISO
    T,
    /// Entier
    I,
    /// Décimal (exporté en chaîne, comme Prisma)
    D,
    /// Booléen
    B,
    /// JSON (tableau ou objet)
    J,
}
use K::*;

type Table = (&'static str, &'static str, &'static [(&'static str, K)]);

/// Toutes les tables dans l'ordre des dépendances : parents avant enfants. L'export
/// lit dans cet ordre, l'import insère dans cet ordre et efface dans l'ordre inverse.
/// Toute colonne ajoutée par une migration doit l'être ici aussi (vérifié par le
/// test `snapshot_covers_the_whole_schema`).
const TABLES: &[Table] = &[
    ("user", "user", &[("id", T), ("name", T), ("email", T), ("emailVerified", B), ("image", T), ("role", T), ("plan", T), ("stripeCustomerId", T), ("stripeSubscriptionId", T), ("subscriptionStatus", T), ("billingInterval", T), ("currentPeriodEnd", T), ("createdAt", T), ("updatedAt", T)]),
    ("verification", "verification", &[("id", T), ("identifier", T), ("value", T), ("expiresAt", T), ("createdAt", T), ("updatedAt", T)]),
    ("session", "session", &[("id", T), ("expiresAt", T), ("token", T), ("ipAddress", T), ("userAgent", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("account", "account", &[("id", T), ("accountId", T), ("providerId", T), ("userId", T), ("accessToken", T), ("refreshToken", T), ("idToken", T), ("accessTokenExpiresAt", T), ("refreshTokenExpiresAt", T), ("scope", T), ("password", T), ("createdAt", T), ("updatedAt", T)]),
    ("companySettings", "company_settings", &[("id", T), ("name", T), ("legalForm", T), ("siret", T), ("vatNumber", T), ("address", T), ("postalCode", T), ("city", T), ("phone", T), ("email", T), ("website", T), ("defaultDepositRate", D), ("iban", T), ("bic", T), ("bankName", T), ("quoteValidityDays", D), ("quotePaymentTerms", T), ("vatSince", T), ("defaultVatRate", D), ("vatOnDebits", B), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("fiscalSettings", "fiscal_settings", &[("id", T), ("declarationFrequency", T), ("cotisationRate", D), ("activityType", T), ("versementLiberatoire", B), ("artisan", B), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("contact", "contact", &[("id", T), ("type", T), ("firstName", T), ("lastName", T), ("email", T), ("phone", T), ("company", T), ("address", T), ("postalCode", T), ("city", T), ("country", T), ("notes", T), ("status", T), ("code", T), ("siren", T), ("vatNumber", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("product", "product", &[("id", T), ("name", T), ("description", T), ("price", D), ("billingType", T), ("recurringInterval", T), ("depositEnabled", B), ("depositType", T), ("depositValue", D), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("contactEvent", "contact_event", &[("id", T), ("type", T), ("content", T), ("fromStatus", T), ("toStatus", T), ("contactId", T), ("userId", T), ("createdAt", T)]),
    ("contactDocument", "contact_document", &[("id", T), ("name", T), ("key", T), ("size", I), ("contentType", T), ("contactId", T), ("userId", T), ("createdAt", T)]),
    ("task", "task", &[("id", T), ("title", T), ("description", T), ("status", T), ("dueDate", T), ("completedAt", T), ("contactId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("quote", "quote", &[("id", T), ("number", T), ("title", T), ("status", T), ("issuedAt", T), ("dailyRate", D), ("validUntil", T), ("vatMention", B), ("vatTreatment", T), ("paymentTerms", T), ("executionDelay", T), ("notes", T), ("sentAt", T), ("acceptedAt", T), ("rejectedAt", T), ("reminderCount", I), ("lastReminderAt", T), ("contactId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("quoteLine", "quote_line", &[("id", T), ("label", T), ("unitPrice", D), ("quantity", D), ("vatRate", D), ("productId", T), ("quoteId", T), ("createdAt", T)]),
    ("recurringInvoice", "recurring_invoice", &[("id", T), ("title", T), ("interval", T), ("nextDate", T), ("dayOfMonth", I), ("textDate", T), ("endDate", T), ("paused", B), ("paymentDays", I), ("vatMention", B), ("vatTreatment", T), ("operationNature", T), ("deliveryAddress", T), ("deliveryPostalCode", T), ("deliveryCity", T), ("deliveryCountry", T), ("contactId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("recurringInvoiceLine", "recurring_invoice_line", &[("id", T), ("label", T), ("unitPrice", D), ("quantity", D), ("vatRate", D), ("productId", T), ("recurringInvoiceId", T), ("createdAt", T)]),
    ("invoice", "invoice", &[("id", T), ("number", T), ("title", T), ("type", T), ("status", T), ("issuedAt", T), ("dueDate", T), ("paidAt", T), ("vatMention", B), ("vatTreatment", T), ("reminderCount", I), ("lastReminderAt", T), ("paymentMethod", T), ("operationNature", T), ("deliveryAddress", T), ("deliveryPostalCode", T), ("deliveryCity", T), ("deliveryCountry", T), ("creditedInvoiceId", T), ("recurringInvoiceId", T), ("quoteId", T), ("contactId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("invoiceLine", "invoice_line", &[("id", T), ("label", T), ("unitPrice", D), ("quantity", D), ("vatRate", D), ("productId", T), ("invoiceId", T), ("createdAt", T)]),
    ("specification", "specification", &[("id", T), ("title", T), ("content", J), ("markdown", T), ("contactId", T), ("quoteId", T), ("invoiceId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("emailLog", "email_log", &[("id", T), ("kind", T), ("to", T), ("subject", T), ("html", T), ("body", T), ("status", T), ("error", T), ("messageId", T), ("contactId", T), ("userId", T), ("createdAt", T)]),
    ("receivedEmail", "received_email", &[("id", T), ("messageId", T), ("threadId", T), ("fromName", T), ("fromEmail", T), ("to", T), ("subject", T), ("text", T), ("html", T), ("attachments", J), ("receivedAt", T), ("contactId", T), ("userId", T), ("createdAt", T)]),
    ("calendarReminder", "calendar_reminder", &[("id", T), ("title", T), ("description", T), ("date", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("revenueEntry", "revenue_entry", &[("id", T), ("activityDate", T), ("paymentDate", T), ("description", T), ("amount", D), ("isPaid", B), ("contactId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("externalReceipt", "external_receipt", &[("id", T), ("paidAt", T), ("client", T), ("label", T), ("amount", D), ("paymentMethod", T), ("reference", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("expense", "expense", &[("id", T), ("paidAt", T), ("supplier", T), ("label", T), ("category", T), ("amount", D), ("paymentMethod", T), ("reference", T), ("documentKey", T), ("documentName", T), ("documentType", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("urssafDeclaration", "urssaf_declaration", &[("id", T), ("frequency", T), ("year", I), ("period", I), ("declaredAt", T), ("revenue", D), ("amount", D), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("boardProject", "board_project", &[("id", T), ("name", T), ("color", T), ("kind", T), ("contactId", T), ("archivedAt", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("boardColumn", "board_column", &[("id", T), ("name", T), ("position", I), ("isDone", B), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
    ("boardCard", "board_card", &[("id", T), ("title", T), ("description", T), ("priority", T), ("dueDate", T), ("checklist", J), ("position", I), ("archivedAt", T), ("columnId", T), ("projectId", T), ("userId", T), ("createdAt", T), ("updatedAt", T)]),
];

// Tables ajoutées après la v1 (et version qui les a ajoutées) : facultatives
// dans les sauvegardes plus anciennes.
const ADDED_LATER: &[(&str, i64)] = &[("specification", 2), ("emailLog", 2), ("receivedEmail", 2), ("externalReceipt", 3), ("expense", 4), ("recurringInvoice", 5), ("recurringInvoiceLine", 5), ("urssafDeclaration", 7), ("boardProject", 8), ("boardColumn", 8), ("boardCard", 8)];

fn export_value(kind: K, v: SqlValue) -> Value {
    match (kind, v) {
        (_, SqlValue::Null) => Value::Null,
        (D, SqlValue::Real(f)) => Value::String(dec_str(f)),
        (D, SqlValue::Integer(i)) => Value::String(i.to_string()),
        (B, SqlValue::Integer(i)) => Value::Bool(i != 0),
        (J, SqlValue::Text(s)) => serde_json::from_str(&s).unwrap_or(Value::Null),
        (_, SqlValue::Integer(i)) => json!(i),
        (_, SqlValue::Real(f)) => json!(f),
        (_, SqlValue::Text(s)) => Value::String(s),
        (_, SqlValue::Blob(_)) => Value::Null,
    }
}

pub fn build_snapshot(conn: &rusqlite::Connection) -> R<Value> {
    let mut tables = Map::new();
    for (key, table, cols) in TABLES {
        let names: Vec<String> = cols.iter().map(|(c, _)| format!("\"{c}\"")).collect();
        let mut stmt = conn.prepare(&format!("SELECT {} FROM \"{table}\" ORDER BY rowid", names.join(", "))).s()?;
        let list = stmt
            .query_map([], |r| {
                let mut obj = Map::new();
                for (i, (c, k)) in cols.iter().enumerate() {
                    obj.insert((*c).to_string(), export_value(*k, r.get::<_, SqlValue>(i)?));
                }
                Ok(Value::Object(obj))
            })
            .s()?
            .collect::<Result<Vec<_>, _>>()
            .s()?;
        tables.insert((*key).to_string(), Value::Array(list));
    }
    Ok(json!({ "version": SNAPSHOT_VERSION, "app": SNAPSHOT_APP, "exportedAt": now(), "tables": tables }))
}

fn import_value(kind: K, v: &Value) -> R<SqlValue> {
    Ok(match (kind, v) {
        (_, Value::Null) => SqlValue::Null,
        (D, Value::String(s)) => SqlValue::Real(round2(s.trim().parse::<f64>().map_err(|_| format!("Décimal invalide : {s}"))?)),
        (D, Value::Number(n)) => SqlValue::Real(round2(n.as_f64().unwrap_or(0.0))),
        (B, Value::Bool(b)) => SqlValue::Integer(*b as i64),
        (B, Value::Number(n)) => SqlValue::Integer((n.as_f64().unwrap_or(0.0) != 0.0) as i64),
        (J, other) => SqlValue::Text(other.to_string()),
        (I, Value::Number(n)) => SqlValue::Integer(n.as_i64().unwrap_or(0)),
        (T, Value::String(s)) => SqlValue::Text(s.clone()),
        (_, other) => return Err(format!("Valeur inattendue : {other}")),
    })
}

/// Remplace atomiquement toute la base par la sauvegarde : tout est effacé puis
/// rechargé dans une seule transaction (une erreur laisse les données intactes).
pub fn restore_snapshot(conn: &mut rusqlite::Connection, raw: &Value) -> R<Value> {
    let root = raw.as_object().ok_or("Fichier invalide : objet attendu")?;
    let version = root.get("version").and_then(|v| v.as_i64());
    let version = match version {
        Some(v) if SUPPORTED_VERSIONS.contains(&v) => v,
        _ => {
            return Err(format!(
                "Version incompatible (attendu {})",
                SUPPORTED_VERSIONS.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(" ou ")
            ))
        }
    };
    let tables = root.get("tables").and_then(|t| t.as_object()).ok_or("Fichier invalide : 'tables' manquant")?;
    let empty = Vec::new();
    for (key, _, _) in TABLES {
        let present = tables.get(*key).map(|t| t.is_array()).unwrap_or(false);
        let optional =
            ADDED_LATER.iter().any(|(k, added)| k == key && version < *added) && tables.get(*key).is_none();
        if !present && !optional {
            return Err(format!("Fichier invalide : table '{key}' manquante"));
        }
    }

    let run = |conn: &mut rusqlite::Connection| -> R<Value> {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
        // Un avoir peut précéder sa facture d'origine dans le fichier : liens vérifiés à la fin.
        tx.execute_batch("PRAGMA defer_foreign_keys = ON;").s()?;
        for (_, table, _) in TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM \"{table}\""), []).s()?;
        }
        let mut counts = Map::new();
        for (key, table, cols) in TABLES {
            let list = tables.get(*key).and_then(|t| t.as_array()).unwrap_or(&empty);
            for (i, item) in list.iter().enumerate() {
                let obj = item.as_object().ok_or_else(|| format!("{key}[{i}] : objet attendu"))?;
                let mut names = Vec::new();
                let mut values = Vec::new();
                for (c, k) in cols.iter() {
                    if let Some(v) = obj.get(*c) {
                        names.push(format!("\"{c}\""));
                        values.push(import_value(*k, v).map_err(|e| format!("{key}.{c} : {e}"))?);
                    }
                }
                let placeholders = vec!["?"; names.len()].join(", ");
                tx.execute(
                    &format!("INSERT INTO \"{table}\" ({}) VALUES ({placeholders})", names.join(", ")),
                    rusqlite::params_from_iter(values.iter()),
                )
                .map_err(|e| format!("{key}[{i}] : {e}"))?;
            }
            counts.insert((*key).to_string(), json!(list.len()));
        }
        tx.commit().s()?;
        Ok(Value::Object(counts))
    };
    run(conn).map_err(|e| format!("Import échoué, base inchangée : {e}"))
}

fn check_admin(conn: &rusqlite::Connection) -> R<()> {
    let user = current_user(conn)?;
    if get_str(&user, "role").as_deref() != Some("ADMIN") {
        return Err("Accès réservé aux administrateurs".into());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn is_admin(state: State<'_, AppState>) -> R<bool> {
    let conn = lock(&state)?;
    Ok(check_admin(&conn).is_ok())
}

#[tauri::command(async)]
pub fn db_export(state: State<'_, AppState>) -> R<String> {
    let conn = lock(&state)?;
    check_admin(&conn)?;
    serde_json::to_string(&build_snapshot(&conn)?).s()
}

#[tauri::command(async)]
pub fn db_import(state: State<'_, AppState>, json_text: String) -> R<Value> {
    check_admin(&*lock(&state)?)?;
    let raw: Value = serde_json::from_str(&json_text).map_err(|_| "JSON illisible".to_string())?;
    // L'import remplace tout : copie de la base actuelle d'abord, restaurable depuis la même page.
    crate::backup::run_backup(&state, true).map_err(|e| format!("Import annulé, copie de la base actuelle impossible : {e}"))?;
    let mut conn = lock(&state)?;
    let counts = restore_snapshot(&mut conn, &raw)?;
    // Paperless suit la base restaurée (suppressions en masse : confirmation demandée).
    crate::paperless::nudge();
    Ok(json!({ "ok": true, "counts": counts }))
}

/// Tout ce qu'il faut pour l'export ZIP (PDF générés côté interface).
#[tauri::command(async)]
pub fn get_export_data(state: State<'_, AppState>) -> R<Value> {
    let conn = lock(&state)?;
    check_admin(&conn)?;
    let user = current_user(&conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();

    let mut contacts = rows(&conn, "SELECT * FROM contact WHERE userId = ? ORDER BY createdAt ASC", [&uid])?;
    for c in contacts.iter_mut() {
        let cid = get_str(c, "id").unwrap_or_default();
        let mut invoices = rows(&conn, "SELECT * FROM invoice WHERE contactId = ? ORDER BY issuedAt ASC", [&cid])?;
        attach_children(&conn, &mut invoices, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
        crate::billing::attach_credited(&conn, &mut invoices)?;
        let mut quotes = rows(&conn, "SELECT * FROM quote WHERE contactId = ? ORDER BY issuedAt ASC", [&cid])?;
        attach_children(&conn, &mut quotes, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
        let documents = rows(&conn, "SELECT * FROM contact_document WHERE contactId = ? ORDER BY rowid", [&cid])?;
        let email_logs = rows(&conn, "SELECT * FROM email_log WHERE contactId = ? ORDER BY createdAt ASC", [&cid])?;
        let mut specs = rows(&conn, "SELECT * FROM specification WHERE contactId = ? ORDER BY createdAt ASC", [&cid])?;
        attach_one(&conn, &mut specs, "quote", "quote", "quoteId", "number")?;
        attach_one(&conn, &mut specs, "invoice", "invoice", "invoiceId", "number")?;
        let arr = |v: Vec<Obj>| Value::Array(v.into_iter().map(Value::Object).collect());
        c.insert("invoices".into(), arr(invoices));
        c.insert("quotes".into(), arr(quotes));
        c.insert("documents".into(), arr(documents));
        c.insert("emailLogs".into(), arr(email_logs));
        c.insert("specifications".into(), arr(specs));
    }
    let expenses = rows(&conn, "SELECT * FROM expense WHERE userId = ? ORDER BY paidAt ASC, rowid ASC", [&uid])?;
    // emails.json reprend la forme Prisma : dates ISO, champs tels quels.
    let email_logs = rows(&conn, "SELECT * FROM email_log WHERE userId = ? ORDER BY createdAt ASC", [&uid])?;
    Ok(json!({
        "user": user,
        "issuer": issuer(&conn, &user)?,
        "contacts": contacts,
        "expenses": expenses,
        "emailLogs": email_logs,
        "snapshot": build_snapshot(&conn)?,
    }))
}

// ── Fichiers ────────────────────────────────────────────────────────────────

/// « Téléchargement » : boîte de dialogue Enregistrer sous, puis écriture du
/// fichier. Le corps de la requête est le contenu, le nom est dans un en-tête.
#[tauri::command(async)]
pub fn save_file(app: AppHandle, request: Request<'_>) -> R<bool> {
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .unwrap_or_else(|| "fichier".into());
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Contenu manquant".into());
    };
    let mut dialog = app.dialog().file().set_file_name(&name);
    if let Some(ext) = name.rsplit_once('.').map(|(_, e)| e.to_string()) {
        dialog = dialog.add_filter(ext.to_uppercase(), &[ext.as_str()]);
    }
    let Some(path) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    let path = path.into_path().s()?;
    std::fs::write(path, bytes).s()?;
    Ok(true)
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(b) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Tables volontairement absentes de la sauvegarde JSON : l'état de la
    /// synchro Paperless décrit le serveur, pas les données.
    const NOT_EXPORTED: &[&str] = &["paperless_sync"];

    fn names(conn: &rusqlite::Connection, sql: &str) -> Vec<String> {
        let mut stmt = conn.prepare(sql).unwrap();
        let mut list: Vec<String> = stmt.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        list.sort();
        list
    }

    #[test]
    fn snapshot_covers_the_whole_schema() {
        let (_db, conn) = TestDb::new();
        for table in names(&conn, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'") {
            if NOT_EXPORTED.contains(&table.as_str()) {
                continue;
            }
            let exported = TABLES.iter().find(|t| t.1 == table).unwrap_or_else(|| panic!("table {table} absente de TABLES"));
            let mut columns: Vec<String> = exported.2.iter().map(|c| c.0.to_string()).collect();
            columns.sort();
            assert_eq!(columns, names(&conn, &format!("SELECT name FROM pragma_table_info('{table}')")), "colonnes de {table}");
        }
    }

    fn seed(conn: &rusqlite::Connection) {
        let uid = user_id(conn).unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO fiscal_settings (id, cotisationRate, versementLiberatoire, artisan, userId, createdAt, updatedAt) VALUES ('f', 21.2, 1, 1, '{uid}', 'x', 'x');
             INSERT INTO contact (id, company, address, postalCode, city, country, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', '1 rue A', '75001', 'Paris', 'FR', '{uid}', 'x', 'x');
             INSERT INTO invoice (id, number, type, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('av', 'AV-2026-0001', 'CREDIT_NOTE', 'SENT', '2026-03-02', 'c1', '{uid}', 'x', 'x');
             INSERT INTO invoice (id, number, status, issuedAt, paidAt, paymentMethod, operationNature, deliveryAddress, deliveryPostalCode, deliveryCity, deliveryCountry, contactId, userId, createdAt, updatedAt)
               VALUES ('i1', 'FAC-2026-0001', 'PAID', '2026-03-01', '2026-03-05', 'CHECK', 'MIXED', '2 quai B', '33000', 'Bordeaux', 'FR', 'c1', '{uid}', 'x', 'x');
             UPDATE invoice SET creditedInvoiceId = 'i1' WHERE id = 'av';
             INSERT INTO recurring_invoice (id, title, interval, nextDate, dayOfMonth, textDate, paused, paymentDays, contactId, userId, createdAt, updatedAt) VALUES ('r1', 'Maintenance', 'MONTHLY', '2026-04-01', 1, '2026-03-01', 1, 30, 'c1', '{uid}', 'x', 'x');
             INSERT INTO recurring_invoice_line (id, label, unitPrice, quantity, recurringInvoiceId, createdAt) VALUES ('rl1', 'Forfait', 99.9, 1.5, 'r1', 'x');
             UPDATE invoice SET recurringInvoiceId = 'r1' WHERE id = 'i1';
             INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES ('l1', 'Dev', 450.55, 0.5, 'i1', 'x');
             INSERT INTO external_receipt (id, paidAt, client, label, amount, paymentMethod, reference, userId, createdAt, updatedAt) VALUES ('e1', '2025-01-01', 'Bob', 'Ancienne', 120.5, 'CASH', 'R1', '{uid}', 'x', 'x');
             INSERT INTO expense (id, paidAt, supplier, label, category, amount, paymentMethod, reference, documentKey, documentName, documentType, userId, createdAt, updatedAt) VALUES ('d1', '2026-01-05', 'OVH', 'Domaine', 'SOFTWARE', 12.35, 'CARD', 'F1', 'expenses/a.pdf', 'a.pdf', 'application/pdf', '{uid}', 'x', 'x');
             INSERT INTO urssaf_declaration (id, frequency, year, period, declaredAt, revenue, amount, userId, createdAt, updatedAt) VALUES ('u1', 'QUARTERLY', 2026, 3, '2026-10-12', 150, 35, '{uid}', 'x', 'x');
             INSERT INTO board_project (id, name, color, kind, contactId, archivedAt, userId, createdAt, updatedAt) VALUES ('p1', 'Refonte', 'teal', 'CLIENT', 'c1', 'x', '{uid}', 'x', 'x');
             INSERT INTO board_column (id, name, position, isDone, userId, createdAt, updatedAt) VALUES ('k1', 'Fait', 3, 1, '{uid}', 'x', 'x');
             INSERT INTO board_card (id, title, description, priority, dueDate, checklist, position, archivedAt, columnId, projectId, userId, createdAt, updatedAt)
               VALUES ('b1', 'Maquette', 'v1', 'HIGH', '2027-01-15', '[{{\"text\":\"Logo\",\"done\":true}}]', 2, 'x', 'k1', 'p1', '{uid}', 'x', 'x');"
        ))
        .unwrap();
    }

    #[test]
    fn export_then_import_loses_nothing() {
        let (_a, source) = TestDb::new();
        seed(&source);
        let mut snapshot = build_snapshot(&source).unwrap();
        let (_b, mut target) = TestDb::new();
        user_id(&target).unwrap();
        restore_snapshot(&mut target, &snapshot).unwrap();
        assert_eq!(build_snapshot(&target).unwrap()["tables"], snapshot["tables"]);

        // Fichier v7 : importé, sans le tableau d'idées.
        snapshot["version"] = json!(7);
        for table in ["boardProject", "boardColumn", "boardCard"] {
            snapshot["tables"].as_object_mut().unwrap().remove(table);
        }
        restore_snapshot(&mut target, &snapshot).unwrap();
        assert_eq!(build_snapshot(&target).unwrap()["tables"]["boardCard"], json!([]));

        // Fichier v6 : importé, sans les déclarations URSSAF.
        snapshot["version"] = json!(6);
        snapshot["tables"].as_object_mut().unwrap().remove("urssafDeclaration");
        restore_snapshot(&mut target, &snapshot).unwrap();
        assert_eq!(build_snapshot(&target).unwrap()["tables"]["urssafDeclaration"], json!([]));

        // Fichier v3 : importé, sans les dépenses.
        snapshot["version"] = json!(3);
        snapshot["tables"].as_object_mut().unwrap().remove("expense");
        restore_snapshot(&mut target, &snapshot).unwrap();
        assert_eq!(build_snapshot(&target).unwrap()["tables"]["expense"], json!([]));

        // Fichier v2 : importé, sans les recettes hors CRM.
        snapshot["version"] = json!(2);
        snapshot["tables"].as_object_mut().unwrap().remove("externalReceipt");
        restore_snapshot(&mut target, &snapshot).unwrap();
        assert_eq!(build_snapshot(&target).unwrap()["tables"]["externalReceipt"], json!([]));

        // Un fichier v3 sans cette table est incomplet : refusé, base inchangée.
        snapshot["version"] = json!(3);
        assert!(restore_snapshot(&mut target, &snapshot).unwrap_err().contains("externalReceipt"));

        // Lien cassé : tout est annulé.
        let before = build_snapshot(&target).unwrap()["tables"].clone();
        snapshot["version"] = json!(2);
        snapshot["tables"]["invoice"][0]["creditedInvoiceId"] = json!("absente");
        assert!(restore_snapshot(&mut target, &snapshot).is_err());
        assert_eq!(build_snapshot(&target).unwrap()["tables"], before);
    }
}
