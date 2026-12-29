//! Livre des recettes (app/actions/receipts.ts) : registre chronologique des
//! encaissements exigé des micro-entrepreneurs (service-public.fr F23266) :
//! date d'encaissement, client, nature (n° de facture et libellé), montant et
//! mode de règlement. Mêmes encaissements que le suivi fiscal (factures dont
//! la date de paiement tombe dans l'année) ; un avoir remboursé y figure en
//! négatif à sa date de remboursement.
//!
//! S'y ajoutent les recettes hors CRM (table external_receipt, migration 9) :
//! encaissements saisis à la main, typiquement ceux des années précédant
//! l'utilisation de Solo CRM, dont les factures ont été faites ailleurs.

use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::billing::{attach_credited, parse_payment_method};
use crate::db::*;

/// Type des recettes hors CRM dans le livre et le suivi fiscal.
pub const EXTERNAL_TYPE: &str = "EXTERNAL";

/// Recettes hors CRM de l'utilisateur dont la date d'encaissement est dans [start, end).
pub(crate) fn external_receipts(conn: &Connection, uid: &str, start: &str, end: &str) -> R<Vec<Obj>> {
    rows(
        conn,
        "SELECT id, paidAt, client, label, amount, paymentMethod, reference FROM external_receipt
         WHERE userId = ? AND paidAt >= ? AND paidAt < ? ORDER BY paidAt ASC, rowid ASC",
        [uid, start, end],
    )
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ExternalReceiptInput {
    /// Date d'encaissement (« AAAA-MM-JJ »).
    pub paid_at: String,
    pub client: Option<String>,
    /// Nature de la recette (ex. « Prestation »).
    pub label: String,
    pub amount: f64,
    /// TRANSFER, CHECK… ; absent ou "" = non renseigné.
    pub payment_method: Option<String>,
    /// N° de la facture faite hors CRM, s'il est connu.
    pub reference: Option<String>,
}

struct CleanInput {
    paid_at: String,
    client: Option<String>,
    label: String,
    amount: f64,
    payment_method: Option<String>,
    reference: Option<String>,
}

fn trimmed(v: &Option<String>) -> Option<String> {
    v.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

fn clean(input: &ExternalReceiptInput) -> R<CleanInput> {
    let paid_at = parse_date(&input.paid_at).map_err(|_| format!("Date d'encaissement invalide : « {} »", input.paid_at))?;
    let label = input.label.trim().to_string();
    if label.is_empty() {
        return Err("La nature de la recette est obligatoire".into());
    }
    if !input.amount.is_finite() || round2(input.amount) == 0.0 {
        return Err("Le montant doit être différent de zéro".into());
    }
    Ok(CleanInput {
        paid_at,
        client: trimmed(&input.client),
        label,
        amount: round2(input.amount),
        payment_method: parse_payment_method(&input.payment_method)?.flatten(),
        reference: trimmed(&input.reference),
    })
}

/// Ajoute une ou plusieurs recettes hors CRM (saisie ou import CSV), toutes ou
/// aucune. Renvoie le nombre de lignes ajoutées.
#[tauri::command(async)]
pub fn add_external_receipts(state: State<'_, AppState>, entries: Vec<ExternalReceiptInput>) -> R<usize> {
    let mut conn = lock(&state)?;
    add_external(&mut conn, &entries)
}

pub(crate) fn add_external(conn: &mut Connection, entries: &[ExternalReceiptInput]) -> R<usize> {
    let uid = user_id(conn)?;
    let cleaned = entries
        .iter()
        .enumerate()
        .map(|(i, e)| clean(e).map_err(|err| if entries.len() > 1 { format!("Ligne {} : {err}", i + 1) } else { err }))
        .collect::<R<Vec<_>>>()?;
    let tx = conn.transaction().s()?;
    let ts = now();
    for c in &cleaned {
        exec(
            &tx,
            "INSERT INTO external_receipt (id, paidAt, client, label, amount, paymentMethod, reference, userId, createdAt, updatedAt)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
            params![new_id(), c.paid_at, c.client, c.label, c.amount, c.payment_method, c.reference, uid, ts],
        )?;
    }
    tx.commit().s()?;
    Ok(cleaned.len())
}

#[tauri::command(async)]
pub fn update_external_receipt(state: State<'_, AppState>, id: String, data: ExternalReceiptInput) -> R<()> {
    let conn = lock(&state)?;
    update_external(&conn, &id, &data)
}

pub(crate) fn update_external(conn: &Connection, id: &str, data: &ExternalReceiptInput) -> R<()> {
    let uid = user_id(conn)?;
    let c = clean(data)?;
    let n = exec(
        conn,
        "UPDATE external_receipt SET paidAt = ?1, client = ?2, label = ?3, amount = ?4, paymentMethod = ?5, reference = ?6, updatedAt = ?7
         WHERE id = ?8 AND userId = ?9",
        params![c.paid_at, c.client, c.label, c.amount, c.payment_method, c.reference, now(), id, uid],
    )?;
    if n == 0 {
        return Err("Recette introuvable".into());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn delete_external_receipt(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    exec(&conn, "DELETE FROM external_receipt WHERE id = ? AND userId = ?", [&id, &uid])?;
    Ok(())
}

#[tauri::command(async)]
pub fn get_receipts_book(state: State<'_, AppState>, year: i32) -> R<Value> {
    let conn = lock(&state)?;
    receipts_book(&conn, year)
}

pub(crate) fn receipts_book(conn: &Connection, year: i32) -> R<Value> {
    let user = current_user(conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    let start = format!("{year:04}-01-01");
    let end = format!("{:04}-01-01", year + 1);
    let mut list = rows(
        conn,
        "SELECT id, number, title, type, status, paidAt, paymentMethod, contactId, creditedInvoiceId FROM invoice
         WHERE userId = ? AND paidAt IS NOT NULL AND paidAt >= ? AND paidAt < ?
         ORDER BY paidAt ASC, number ASC",
        [&uid, &start, &end],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company")?;
    attach_credited(conn, &mut list)?;
    let mut entries: Vec<Value> = list
        .iter()
        .map(|inv| {
            let client = inv.get("contact").and_then(|c| c.as_object()).map(contact_name);
            json!({
                "id": inv["id"],
                "paidAt": inv["paidAt"],
                "number": inv["number"],
                "type": inv["type"],
                "title": inv["title"],
                "contactId": inv["contactId"],
                "client": client,
                "amount": round2(lines_total(inv.get("lines"))),
                "vat": crate::vat::vat_total(inv.get("lines")),
                "paymentMethod": inv["paymentMethod"],
                "creditedNumber": inv.get("creditedInvoice").and_then(|c| c.get("number")).cloned().unwrap_or(Value::Null),
                "external": false,
            })
        })
        .collect();
    for r in external_receipts(conn, &uid, &start, &end)? {
        entries.push(json!({
            "id": r["id"],
            "paidAt": r["paidAt"],
            "number": r.get("reference").cloned().unwrap_or(Value::Null),
            "type": EXTERNAL_TYPE,
            "title": r["label"],
            "contactId": Value::Null,
            "client": r.get("client").cloned().unwrap_or(Value::Null),
            "amount": r["amount"],
            "vat": 0.0,
            "paymentMethod": r.get("paymentMethod").cloned().unwrap_or(Value::Null),
            "creditedNumber": Value::Null,
            "external": true,
        }));
    }
    // Jour d'encaissement, puis numéro (les recettes hors CRM sans numéro en dernier).
    let day = |e: &Value| e["paidAt"].as_str().unwrap_or("").chars().take(10).collect::<String>();
    let num = |e: &Value| e["number"].as_str().map(String::from).unwrap_or_else(|| "\u{10FFFF}".into());
    entries.sort_by(|a, b| day(a).cmp(&day(b)).then_with(|| num(a).cmp(&num(b))));
    Ok(json!({ "year": year, "entries": entries, "issuer": issuer(conn, &user)? }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    #[test]
    fn book_lists_receipts_of_the_year_in_order_with_credit_notes_negative() {
        let (_db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO contact (id, firstName, lastName, userId, createdAt, updatedAt) VALUES ('c2', 'Léa', 'Martin', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        let add = |id: &str, number: &str, kind: &str, status: &str, contact: &str, paid: Option<&str>, method: Option<&str>, price: f64| {
            exec(
                &conn,
                "INSERT INTO invoice (id, number, title, type, status, issuedAt, paidAt, paymentMethod, contactId, userId, createdAt, updatedAt)
                 VALUES (?1, ?2, 'Site', ?3, ?4, '2026-01-01T00:00:00.000Z', ?5, ?6, ?7, ?8, ?9, ?9)",
                params![id, number, kind, status, paid, method, contact, uid, ts],
            )
            .unwrap();
            exec(
                &conn,
                "INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES (?1, 'Dev', ?2, 2, ?3, ?4)",
                params![new_id(), price, id, ts],
            )
            .unwrap();
        };
        add("i2", "FAC-2026-0002", "STANDARD", "PAID", "c2", Some("2026-05-02T00:00:00.000Z"), None, 100.0);
        add("i1", "FAC-2026-0001", "DEPOSIT", "PAID", "c1", Some("2026-02-10T00:00:00.000Z"), Some("TRANSFER"), 450.0);
        add("a1", "AV-2026-0001", "CREDIT_NOTE", "PAID", "c2", Some("2026-06-01T00:00:00.000Z"), Some("CHECK"), -100.0);
        exec(&conn, "UPDATE invoice SET creditedInvoiceId = 'i2' WHERE id = 'a1'", []).unwrap();
        add("i3", "FAC-2026-0003", "STANDARD", "SENT", "c1", None, None, 999.0);
        add("old", "FAC-2025-0009", "STANDARD", "PAID", "c1", Some("2025-12-31T00:00:00.000Z"), Some("CASH"), 50.0);
        add("next", "FAC-2026-0004", "STANDARD", "PAID", "c1", Some("2027-01-01T00:00:00.000Z"), Some("CASH"), 50.0);

        let book = receipts_book(&conn, 2026).unwrap();
        let entries = book["entries"].as_array().unwrap();
        let numbers: Vec<&str> = entries.iter().map(|e| e["number"].as_str().unwrap()).collect();
        assert_eq!(numbers, ["FAC-2026-0001", "FAC-2026-0002", "AV-2026-0001"]);
        assert_eq!(entries[0]["client"], json!("Acme"));
        assert_eq!(entries[0]["amount"], json!(900.0));
        assert_eq!(entries[0]["paymentMethod"], json!("TRANSFER"));
        assert_eq!(entries[1]["client"], json!("Léa Martin"));
        assert_eq!(entries[1]["paymentMethod"], Value::Null);
        assert_eq!(entries[2]["amount"], json!(-200.0));
        assert_eq!(entries[2]["creditedNumber"], json!("FAC-2026-0002"));
        assert!(book["issuer"].is_object());
        assert_eq!(receipts_book(&conn, 2025).unwrap()["entries"].as_array().unwrap().len(), 1);
    }

    fn input(paid_at: &str, client: Option<&str>, label: &str, amount: f64, method: Option<&str>) -> ExternalReceiptInput {
        ExternalReceiptInput {
            paid_at: paid_at.into(),
            client: client.map(String::from),
            label: label.into(),
            amount,
            payment_method: method.map(String::from),
            reference: None,
        }
    }

    #[test]
    fn external_receipts_join_the_book_of_their_year() {
        let (_db, mut conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(
            &conn,
            "INSERT INTO invoice (id, number, title, type, status, issuedAt, paidAt, contactId, userId, createdAt, updatedAt)
             VALUES ('i1', 'FAC-2024-0001', 'Site', 'STANDARD', 'PAID', '2024-03-01T00:00:00.000Z', '2024-03-10T00:00:00.000Z', 'c1', ?1, ?2, ?2)",
            params![uid, ts],
        )
        .unwrap();
        exec(&conn, "INSERT INTO invoice_line (id, label, unitPrice, quantity, invoiceId, createdAt) VALUES ('l1', 'Dev', 100, 1, 'i1', ?1)", [&ts]).unwrap();

        let n = add_external(
            &mut conn,
            &[
                input("2024-07-16", Some("NWS"), "Prestation", 350.0, None),
                input("2024-01-29", Some(" NWS "), "Prestation", 700.0, Some("TRANSFER")),
                input("2023-12-22", Some("NWS"), "Prestation", 700.0, Some("")),
            ],
        )
        .unwrap();
        assert_eq!(n, 3);

        let book = receipts_book(&conn, 2024).unwrap();
        let entries = book["entries"].as_array().unwrap();
        let days: Vec<&str> = entries.iter().map(|e| &e["paidAt"].as_str().unwrap()[..10]).collect();
        assert_eq!(days, ["2024-01-29", "2024-03-10", "2024-07-16"]);
        assert_eq!(entries[0]["type"], json!("EXTERNAL"));
        assert_eq!(entries[0]["external"], json!(true));
        assert_eq!(entries[0]["client"], json!("NWS"));
        assert_eq!(entries[0]["amount"], json!(700.0));
        assert_eq!(entries[0]["paymentMethod"], json!("TRANSFER"));
        assert_eq!(entries[0]["number"], Value::Null);
        assert_eq!(entries[1]["external"], json!(false));
        assert_eq!(receipts_book(&conn, 2023).unwrap()["entries"].as_array().unwrap().len(), 1);

        // Modification puis suppression.
        let id = entries[2]["id"].as_str().unwrap().to_string();
        let mut changed = input("2024-07-17", None, "Formation", 400.0, Some("CHECK"));
        changed.reference = Some("F-12".into());
        update_external(&conn, &id, &changed).unwrap();
        let e = row(&conn, "SELECT paidAt, client, label, amount, paymentMethod, reference FROM external_receipt WHERE id = ?", [&id]).unwrap().unwrap();
        assert_eq!(e["paidAt"], json!("2024-07-17T00:00:00.000Z"));
        assert_eq!(e["client"], Value::Null);
        assert_eq!(e["amount"], json!(400.0));
        assert_eq!(e["reference"], json!("F-12"));
        assert!(update_external(&conn, "nope", &changed).is_err());
    }

    #[test]
    fn external_receipts_are_validated_all_or_nothing() {
        let (_db, mut conn) = TestDb::new();
        let err = add_external(
            &mut conn,
            &[input("2024-01-29", None, "Prestation", 700.0, None), input("29/01/2024", None, "Prestation", 700.0, None)],
        )
        .unwrap_err();
        assert!(err.starts_with("Ligne 2"), "{err}");
        assert!(add_external(&mut conn, &[input("2024-01-29", None, "  ", 700.0, None)]).is_err());
        assert!(add_external(&mut conn, &[input("2024-01-29", None, "Prestation", 0.0, None)]).is_err());
        assert!(add_external(&mut conn, &[input("2024-01-29", None, "Prestation", 10.0, Some("BITCOIN"))]).is_err());
        assert_eq!(row(&conn, "SELECT COUNT(*) AS n FROM external_receipt", []).unwrap().unwrap()["n"], json!(0));
    }
}
