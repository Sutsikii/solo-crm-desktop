//! Dépenses professionnelles et registre des achats : récapitulatif annuel et
//! chronologique des achats (date et mode de règlement, fournisseur, nature,
//! montant, référence du justificatif). Obligatoire pour la vente de
//! marchandises et l'hébergement, utile à tous (service-public.fr F23266).
//!
//! Les dépenses n'entrent ni dans le chiffre d'affaires ni dans les cotisations :
//! en micro-entreprise, elles ne sont pas déductibles.

use std::path::{Component, Path, PathBuf};

use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::ipc::{Request, Response};
use tauri::State;

use crate::billing::parse_payment_method;
use crate::db::*;
use crate::specs::{read_upload, safe_extension, Upload};

/// Catégories (libellés dans src/lib/expenses.ts).
const CATEGORIES: &[&str] = &[
    "GOODS", "SUBCONTRACTING", "SOFTWARE", "EQUIPMENT", "SUPPLIES", "TELECOM", "TRAVEL", "MEALS", "ADVERTISING", "TRAINING",
    "INSURANCE", "BANK", "PREMISES", "OTHER",
];

const COLUMNS: &str = "id, paidAt, supplier, label, category, amount, paymentMethod, reference, documentName, documentType";

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ExpenseInput {
    /// Date de règlement (« AAAA-MM-JJ »).
    pub paid_at: String,
    pub supplier: String,
    /// Nature de l'achat (ex. « Abonnement hébergement »).
    pub label: String,
    /// Absent ou "" = OTHER.
    pub category: Option<String>,
    /// Montant payé, TTC ; négatif pour un remboursement.
    pub amount: f64,
    /// TRANSFER, CHECK… ; absent ou "" = non renseigné.
    pub payment_method: Option<String>,
    /// N° de la facture ou du ticket.
    pub reference: Option<String>,
}

struct Clean {
    paid_at: String,
    supplier: String,
    label: String,
    category: String,
    amount: f64,
    payment_method: Option<String>,
    reference: Option<String>,
}

fn clean(input: &ExpenseInput) -> R<Clean> {
    let paid_at = parse_date(&input.paid_at).map_err(|_| format!("Date de règlement invalide : « {} »", input.paid_at))?;
    let supplier = input.supplier.trim().to_string();
    if supplier.is_empty() {
        return Err("Le fournisseur est obligatoire".into());
    }
    let label = input.label.trim().to_string();
    if label.is_empty() {
        return Err("La nature de l'achat est obligatoire".into());
    }
    if !input.amount.is_finite() || round2(input.amount) == 0.0 {
        return Err("Le montant doit être différent de zéro".into());
    }
    let category = input.category.as_deref().filter(|c| !c.is_empty()).unwrap_or("OTHER");
    if !CATEGORIES.contains(&category) {
        return Err("Catégorie de dépense inconnue".into());
    }
    Ok(Clean {
        paid_at,
        supplier,
        label,
        category: category.to_string(),
        amount: round2(input.amount),
        payment_method: parse_payment_method(&input.payment_method)?.flatten(),
        reference: input.reference.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(String::from),
    })
}

/// Ajoute une ou plusieurs dépenses (saisie ou import CSV), toutes ou aucune.
/// Renvoie leurs identifiants, dans l'ordre reçu.
#[tauri::command(async)]
pub fn add_expenses(state: State<'_, AppState>, entries: Vec<ExpenseInput>) -> R<Vec<String>> {
    let mut conn = lock(&state)?;
    add(&mut conn, &entries)
}

fn add(conn: &mut Connection, entries: &[ExpenseInput]) -> R<Vec<String>> {
    let uid = user_id(conn)?;
    let cleaned = entries
        .iter()
        .enumerate()
        .map(|(i, e)| clean(e).map_err(|err| if entries.len() > 1 { format!("Ligne {} : {err}", i + 1) } else { err }))
        .collect::<R<Vec<_>>>()?;
    let tx = conn.transaction().s()?;
    let ts = now();
    let mut ids = Vec::with_capacity(cleaned.len());
    for c in &cleaned {
        let id = new_id();
        exec(
            &tx,
            "INSERT INTO expense (id, paidAt, supplier, label, category, amount, paymentMethod, reference, userId, createdAt, updatedAt)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            params![id, c.paid_at, c.supplier, c.label, c.category, c.amount, c.payment_method, c.reference, uid, ts],
        )?;
        ids.push(id);
    }
    tx.commit().s()?;
    Ok(ids)
}

#[tauri::command(async)]
pub fn update_expense(state: State<'_, AppState>, id: String, data: ExpenseInput) -> R<()> {
    let conn = lock(&state)?;
    update(&conn, &id, &data)
}

fn update(conn: &Connection, id: &str, data: &ExpenseInput) -> R<()> {
    let uid = user_id(conn)?;
    let c = clean(data)?;
    let n = exec(
        conn,
        "UPDATE expense SET paidAt = ?1, supplier = ?2, label = ?3, category = ?4, amount = ?5, paymentMethod = ?6, reference = ?7, updatedAt = ?8
         WHERE id = ?9 AND userId = ?10",
        params![c.paid_at, c.supplier, c.label, c.category, c.amount, c.payment_method, c.reference, now(), id, uid],
    )?;
    if n == 0 {
        return Err(NOT_FOUND.into());
    }
    Ok(())
}

const NOT_FOUND: &str = "Dépense introuvable";

#[tauri::command(async)]
pub fn delete_expense(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    delete(&conn, &state.files_dir(), &id)
}

fn delete(conn: &Connection, files: &Path, id: &str) -> R<()> {
    let key = document_key(conn, id)?;
    exec(conn, "DELETE FROM expense WHERE id = ?", [id])?;
    remove_file(files, key);
    Ok(())
}

// ── Registre ────────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn get_expense_book(state: State<'_, AppState>, year: i32) -> R<Value> {
    let conn = lock(&state)?;
    expense_book(&conn, year)
}

fn expense_book(conn: &Connection, year: i32) -> R<Value> {
    let user = current_user(conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    let start = format!("{year:04}-01-01");
    let end = format!("{:04}-01-01", year + 1);
    let entries = rows(
        conn,
        &format!("SELECT {COLUMNS} FROM expense WHERE userId = ? AND paidAt >= ? AND paidAt < ? ORDER BY paidAt ASC, rowid ASC"),
        [&uid, &start, &end],
    )?;
    let mut years: Vec<i32> = rows(conn, "SELECT DISTINCT substr(paidAt, 1, 4) AS y FROM expense WHERE userId = ?", [&uid])?
        .iter()
        .filter_map(|r| get_str(r, "y")?.parse().ok())
        .collect();
    years.push(chrono::Datelike::year(&chrono::Local::now()));
    years.sort_unstable_by(|a, b| b.cmp(a));
    years.dedup();
    // Dernière dépense de chaque fournisseur (SQLite prend les autres colonnes sur
    // la ligne du MAX) : préremplit la saisie suivante chez lui.
    let suppliers = rows(
        conn,
        "SELECT supplier, label, category, paymentMethod, MAX(paidAt || createdAt) AS last FROM expense
         WHERE userId = ? GROUP BY supplier ORDER BY supplier COLLATE NOCASE",
        [&uid],
    )?;
    let receipts = crate::receipts::receipts_book(conn, year)?;
    // fold depuis 0.0 : sum() d'une liste vide vaut -0.0, affiché « -0,00 € ».
    let receipts_total = receipts["entries"].as_array().into_iter().flatten().filter_map(|e| e["amount"].as_f64()).fold(0.0, |a, b| a + b);
    Ok(json!({
        "year": year,
        "years": years,
        "entries": entries,
        "suppliers": suppliers,
        "receiptsTotal": round2(receipts_total),
        "issuer": issuer(conn, &user)?,
    }))
}

// ── Justificatif ────────────────────────────────────────────────────────────

/// Clé du justificatif de la dépense, None si elle n'en a pas.
fn document_key(conn: &Connection, id: &str) -> R<Option<String>> {
    let uid = user_id(conn)?;
    let e = row(conn, "SELECT documentKey FROM expense WHERE id = ? AND userId = ?", [id, &uid])?.ok_or(NOT_FOUND)?;
    Ok(get_str(&e, "documentKey"))
}

/// Chemin d'une clé (relatif simple : une base importée ne peut pas désigner un
/// fichier hors du dossier des documents).
fn document_path(files: &Path, key: &str) -> Option<PathBuf> {
    let rel = Path::new(key);
    rel.components().all(|c| matches!(c, Component::Normal(_))).then(|| files.join(rel))
}

fn remove_file(files: &Path, key: Option<String>) {
    if let Some(path) = key.and_then(|k| document_path(files, &k)) {
        if let Err(e) = std::fs::remove_file(&path) {
            log::warn!("[dépenses] justificatif non supprimé ({}) : {e}", path.display());
        }
    }
}

/// Joint (ou remplace) le justificatif : corps = fichier, en-têtes x-expense-id,
/// x-file-name et x-content-type.
#[tauri::command(async)]
pub fn attach_expense_document(state: State<'_, AppState>, request: Request<'_>) -> R<()> {
    let id = crate::specs::header(&request, "x-expense-id");
    let upload = read_upload(&request)?;
    let conn = lock(&state)?;
    attach(&conn, &state.files_dir(), &id, &upload)
}

fn attach(conn: &Connection, files: &Path, id: &str, upload: &Upload) -> R<()> {
    let previous = document_key(conn, id)?;
    // Nouvelle clé à chaque fois : la sauvegarde ne recopie pas une clé déjà connue.
    let key = format!("expenses/{}.{}", uuid::Uuid::new_v4(), safe_extension(&upload.name));
    let path = files.join(&key);
    std::fs::create_dir_all(files.join("expenses")).s()?;
    std::fs::write(&path, upload.bytes).s()?;
    let saved = exec(
        conn,
        "UPDATE expense SET documentKey = ?1, documentName = ?2, documentType = ?3, updatedAt = ?4 WHERE id = ?5",
        params![key, upload.name, upload.content_type, now(), id],
    );
    if let Err(e) = saved {
        let _ = std::fs::remove_file(&path);
        return Err(e);
    }
    remove_file(files, previous);
    Ok(())
}

#[tauri::command(async)]
pub fn read_expense_document(state: State<'_, AppState>, id: String) -> R<Response> {
    let key = document_key(&*lock(&state)?, &id)?.ok_or("Cette dépense n'a pas de justificatif")?;
    let path = document_path(&state.files_dir(), &key).ok_or("Justificatif introuvable")?;
    let bytes = std::fs::read(path).map_err(|e| format!("Fichier illisible ({key}) : {e}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
pub fn remove_expense_document(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    detach(&conn, &state.files_dir(), &id)
}

fn detach(conn: &Connection, files: &Path, id: &str) -> R<()> {
    let key = document_key(conn, id)?;
    exec(
        conn,
        "UPDATE expense SET documentKey = NULL, documentName = NULL, documentType = NULL, updatedAt = ?1 WHERE id = ?2",
        params![now(), id],
    )?;
    remove_file(files, key);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input(paid_at: &str, supplier: &str, amount: f64) -> ExpenseInput {
        ExpenseInput {
            paid_at: paid_at.into(),
            supplier: supplier.into(),
            label: "Hébergement".into(),
            category: Some("SOFTWARE".into()),
            amount,
            payment_method: Some("CARD".into()),
            reference: None,
        }
    }

    #[test]
    fn book_lists_the_year_in_order_beside_receipts() {
        let (_db, mut conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let mut late = input("2026-11-02", " OVH ", 12.346);
        late.label = "Domaine".into();
        late.payment_method = Some("".into());
        late.category = None;
        late.reference = Some(" FR123 ".into());
        add(&mut conn, &[late, input("2026-01-05", "OVH", 30.0), input("2025-12-31", "Fnac", 99.0), input("2027-01-01", "Fnac", 1.0)]).unwrap();
        exec(&conn, "INSERT INTO external_receipt (id, paidAt, label, amount, userId, createdAt, updatedAt) VALUES ('r', '2026-03-01', 'Prestation', 700, ?1, 'x', 'x')", [&uid]).unwrap();

        let book = expense_book(&conn, 2026).unwrap();
        let e = book["entries"].as_array().unwrap();
        assert_eq!(e.len(), 2);
        assert_eq!((e[0]["paidAt"].as_str(), e[0]["category"].as_str()), (Some("2026-01-05T00:00:00.000Z"), Some("SOFTWARE")));
        assert_eq!((&e[1]["supplier"], &e[1]["amount"], &e[1]["reference"]), (&json!("OVH"), &json!(12.35), &json!("FR123")));
        assert_eq!((&e[1]["category"], &e[1]["paymentMethod"]), (&json!("OTHER"), &Value::Null));
        assert_eq!(book["receiptsTotal"], json!(700.0));
        for y in [2025, 2026, 2027] {
            assert!(book["years"].as_array().unwrap().contains(&json!(y)), "{y}");
        }
        // Le fournisseur est proposé avec sa dernière dépense.
        let suppliers = book["suppliers"].as_array().unwrap();
        assert_eq!(suppliers.len(), 2);
        assert_eq!((&suppliers[1]["supplier"], &suppliers[1]["label"]), (&json!("OVH"), &json!("Domaine")));

        let empty = expense_book(&conn, 2020).unwrap()["receiptsTotal"].as_f64().unwrap();
        assert!(empty == 0.0 && empty.is_sign_positive());

        // Les dépenses ne touchent pas aux recettes.
        assert_eq!(crate::receipts::receipts_book(&conn, 2026).unwrap()["entries"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn entries_are_validated_all_or_nothing() {
        let (_db, mut conn) = TestDb::new();
        let err = add(&mut conn, &[input("2026-01-05", "OVH", 30.0), input("05/01/2026", "OVH", 30.0)]).unwrap_err();
        assert!(err.starts_with("Ligne 2"), "{err}");
        assert!(add(&mut conn, &[input("2026-01-05", " ", 30.0)]).is_err());
        assert!(add(&mut conn, &[input("2026-01-05", "OVH", 0.001)]).is_err());
        let bad = |f: fn(&mut ExpenseInput)| {
            let mut i = input("2026-01-05", "OVH", 30.0);
            f(&mut i);
            i
        };
        assert!(add(&mut conn, &[bad(|i| i.label = "".into())]).is_err());
        assert!(add(&mut conn, &[bad(|i| i.category = Some("YACHT".into()))]).is_err());
        assert!(add(&mut conn, &[bad(|i| i.payment_method = Some("BITCOIN".into()))]).is_err());
        assert_eq!(row(&conn, "SELECT COUNT(*) AS n FROM expense", []).unwrap().unwrap()["n"], json!(0));

        // Remboursement : montant négatif accepté.
        let ids = add(&mut conn, &[input("2026-01-05", "OVH", -30.0)]).unwrap();
        update(&conn, &ids[0], &input("2026-01-06", "Scaleway", 5.0)).unwrap();
        assert_eq!(expense_book(&conn, 2026).unwrap()["entries"][0]["supplier"], json!("Scaleway"));
        assert!(update(&conn, "nope", &input("2026-01-06", "OVH", 5.0)).is_err());
    }

    #[test]
    fn document_is_replaced_then_removed_with_the_expense() {
        let (db, mut conn) = TestDb::new();
        let files = db.dir.join("files");
        let id = add(&mut conn, &[input("2026-01-05", "OVH", 30.0)]).unwrap().remove(0);
        let count = || std::fs::read_dir(files.join("expenses")).unwrap().count();
        let up = |name: &str| Upload { name: name.into(), content_type: "application/pdf".into(), bytes: b"%PDF" };

        attach(&conn, &files, &id, &up("facture.pdf")).unwrap();
        let first = document_key(&conn, &id).unwrap().unwrap();
        assert_eq!(expense_book(&conn, 2026).unwrap()["entries"][0]["documentName"], json!("facture.pdf"));
        attach(&conn, &files, &id, &up("bonne-facture.PDF")).unwrap();
        assert_ne!(document_key(&conn, &id).unwrap().unwrap(), first);
        assert_eq!(count(), 1, "l'ancien fichier est supprimé");
        assert!(attach(&conn, &files, "nope", &up("x.pdf")).is_err());
        assert_eq!(count(), 1);

        detach(&conn, &files, &id).unwrap();
        assert_eq!((count(), document_key(&conn, &id).unwrap()), (0, None));

        attach(&conn, &files, &id, &up("facture.pdf")).unwrap();
        delete(&conn, &files, &id).unwrap();
        assert_eq!(count(), 0);
        assert!(delete(&conn, &files, &id).is_err());
    }

    #[test]
    fn document_key_stays_in_files_dir() {
        let files = Path::new("/data/files");
        assert!(document_path(files, "expenses/a.pdf").is_some());
        assert!(document_path(files, "../crm.db").is_none());
        assert!(document_path(files, "/etc/passwd").is_none());
    }
}
