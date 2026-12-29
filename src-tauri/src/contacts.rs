//! Contacts (app/actions/contacts.ts).

use rusqlite::{params, TransactionBehavior};
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

struct ContactFields {
    kind: String,
    first_name: Option<String>,
    last_name: Option<String>,
    email: Option<String>,
    phone: Option<String>,
    company: Option<String>,
    address: Option<String>,
    postal_code: Option<String>,
    city: Option<String>,
    /// Code pays ISO à 2 lettres (FR par défaut, laissé vide).
    country: Option<String>,
    siren: Option<String>,
    vat_number: Option<String>,
}

/// Clé de Luhn du SIREN (et du SIRET) : détecte une faute de frappe.
/// Exception connue : les SIRET de La Poste (SIREN 356000000) suivent une autre règle.
pub fn luhn_ok(digits: &str) -> bool {
    if digits.starts_with("356000000") {
        return true;
    }
    let sum: u32 = digits
        .chars()
        .rev()
        .enumerate()
        .map(|(i, c)| {
            let d = c.to_digit(10).unwrap_or(0);
            if i % 2 == 1 {
                let x = d * 2;
                if x > 9 { x - 9 } else { x }
            } else {
                d
            }
        })
        .sum();
    sum.is_multiple_of(10)
}

fn parse_country(form: &Value) -> R<Option<String>> {
    let Some(raw) = non_empty(form, "country") else { return Ok(None) };
    let c = raw.trim().to_uppercase();
    if c.len() != 2 || !c.chars().all(|c| c.is_ascii_uppercase()) {
        return Err("Le pays doit être un code à 2 lettres (FR, BE, CH…)".into());
    }
    Ok(Some(c))
}

/// SIREN (9 chiffres) ou SIRET (14 chiffres) du client professionnel, espaces retirés.
fn parse_siren(form: &Value) -> R<Option<String>> {
    let Some(raw) = non_empty(form, "siren") else { return Ok(None) };
    let digits: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    if digits.is_empty() {
        return Ok(None);
    }
    if !digits.chars().all(|c| c.is_ascii_digit()) || !(digits.len() == 9 || digits.len() == 14) {
        return Err("Le SIREN doit compter 9 chiffres (ou 14 pour un SIRET)".into());
    }
    if !luhn_ok(&digits[..9]) || (digits.len() == 14 && !luhn_ok(&digits)) {
        return Err("Ce SIREN n'existe pas (clé de contrôle invalide) : vérifiez les chiffres".into());
    }
    Ok(Some(digits))
}

fn parse_contact_fields(form: &Value) -> R<ContactFields> {
    let kind = non_empty(form, "type").unwrap_or_else(|| "INDIVIDUAL".into());
    let first_name = non_empty(form, "firstName");
    let last_name = non_empty(form, "lastName");
    let email = non_empty(form, "email");
    let phone = non_empty(form, "phone");
    let company = non_empty(form, "company");
    let address = non_empty(form, "address");
    let postal_code = non_empty(form, "postalCode");
    let city = non_empty(form, "city");
    let country = parse_country(form)?;

    if email.is_none() {
        return Err("L'e-mail est requis".into());
    }
    if kind == "INDIVIDUAL" {
        if first_name.is_none() || last_name.is_none() {
            return Err("Le prénom et le nom sont requis".into());
        }
        return Ok(ContactFields { kind, first_name, last_name, email, phone, company: None, address, postal_code, city, country, siren: None, vat_number: None });
    }
    if company.is_none() {
        return Err("Le nom de l'entreprise est requis".into());
    }
    let siren = parse_siren(form)?;
    let vat_number = non_empty(form, "vatNumber").map(|n| crate::vat::normalize_vat_number(&n)).filter(|n| !n.is_empty());
    if let Some(n) = &vat_number {
        crate::vat::check_vat_number(n, country.as_deref())?;
    }
    Ok(ContactFields { kind, first_name, last_name, email, phone, company, address, postal_code, city, country, siren, vat_number })
}

#[tauri::command(async)]
pub fn create_contact(state: State<'_, AppState>, form: Value) -> R<()> {
    let mut conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let f = parse_contact_fields(&form)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let id = new_id();
    let ts = now();
    exec(
        &tx,
        "INSERT INTO contact (id, type, firstName, lastName, email, phone, company, address, postalCode, city, country, siren, status, userId, createdAt, updatedAt, vatNumber)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'LEAD', ?13, ?14, ?14, ?15)",
        params![id, f.kind, f.first_name, f.last_name, f.email, f.phone, f.company, f.address, f.postal_code, f.city, f.country, f.siren, uid, ts, f.vat_number],
    )?;
    exec(
        &tx,
        "INSERT INTO contact_event (id, type, contactId, userId, createdAt) VALUES (?1, 'CREATED', ?2, ?3, ?4)",
        params![new_id(), id, uid, ts],
    )?;
    tx.commit().s()
}

#[tauri::command(async)]
pub fn get_recent_contacts(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    rows(&conn, "SELECT * FROM contact WHERE userId = ? ORDER BY createdAt DESC LIMIT 5", [uid])
}

fn serialize_events(conn: &rusqlite::Connection, events: Vec<Obj>) -> R<Vec<Value>> {
    let mut out = Vec::new();
    for e in events.into_iter().take(5) {
        let user_name: String = conn
            .query_row(
                "SELECT name FROM \"user\" WHERE id = ?",
                [get_str(&e, "userId").unwrap_or_default()],
                |r| r.get(0),
            )
            .unwrap_or_default();
        out.push(json!({
            "id": e.get("id"),
            "type": e.get("type"),
            "content": e.get("content").cloned().unwrap_or(Value::Null),
            "fromStatus": e.get("fromStatus").cloned().unwrap_or(Value::Null),
            "toStatus": e.get("toStatus").cloned().unwrap_or(Value::Null),
            "createdAt": e.get("createdAt"),
            "userName": user_name,
        }));
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn get_contact_by_id(state: State<'_, AppState>, id: String) -> R<Option<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let Some(mut contact) = row(&conn, "SELECT * FROM contact WHERE id = ? AND userId = ?", [&id, &uid])? else {
        return Ok(None);
    };
    let events = rows(
        &conn,
        "SELECT * FROM contact_event WHERE contactId = ? ORDER BY createdAt DESC LIMIT 6",
        [&id],
    )?;
    let has_more = events.len() == 6;
    contact.insert("events".into(), Value::Array(serialize_events(&conn, events)?));
    contact.insert("hasMoreEvents".into(), Value::Bool(has_more));
    Ok(Some(contact))
}

#[tauri::command(async)]
pub fn load_more_contact_events(state: State<'_, AppState>, contact_id: String, skip: i64) -> R<Value> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [&contact_id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    let events = rows(
        &conn,
        "SELECT * FROM contact_event WHERE contactId = ? ORDER BY createdAt DESC LIMIT 6 OFFSET ?",
        params![contact_id, skip],
    )?;
    let has_more = events.len() == 6;
    Ok(json!({ "events": serialize_events(&conn, events)?, "hasMore": has_more }))
}

#[tauri::command(async)]
pub fn get_all_contacts(state: State<'_, AppState>, kind: Option<String>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    match kind {
        Some(k) => rows(
            &conn,
            "SELECT * FROM contact WHERE userId = ? AND type = ? ORDER BY createdAt DESC",
            [uid, k],
        ),
        None => rows(&conn, "SELECT * FROM contact WHERE userId = ? ORDER BY createdAt DESC", [uid]),
    }
}

#[tauri::command(async)]
pub fn update_contact(state: State<'_, AppState>, id: String, form: Value) -> R<()> {
    let mut conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let contact = row(&conn, "SELECT * FROM contact WHERE id = ?", [&id])?;
    let Some(contact) = contact.filter(|c| get_str(c, "userId").as_deref() == Some(uid.as_str())) else {
        return Err("Contact introuvable".into());
    };
    let f = parse_contact_fields(&form)?;
    let previous = get_str(&contact, "status").unwrap_or_default();
    let status = form.get("status").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| previous.clone());

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let ts = now();
    exec(
        &tx,
        "UPDATE contact SET type = ?1, firstName = ?2, lastName = ?3, email = ?4, phone = ?5, company = ?6,
         address = ?7, postalCode = ?8, city = ?9, country = ?10, siren = ?11, status = ?12, updatedAt = ?13, vatNumber = ?15 WHERE id = ?14",
        params![f.kind, f.first_name, f.last_name, f.email, f.phone, f.company, f.address, f.postal_code, f.city, f.country, f.siren, status, ts, id, f.vat_number],
    )?;
    if status != previous {
        exec(
            &tx,
            "INSERT INTO contact_event (id, type, fromStatus, toStatus, contactId, userId, createdAt)
             VALUES (?1, 'STATUS_CHANGE', ?2, ?3, ?4, ?5, ?6)",
            params![new_id(), previous, status, id, uid, ts],
        )?;
    }
    tx.commit().s()
}

#[tauri::command(async)]
pub fn add_contact_note(state: State<'_, AppState>, contact_id: String, content: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [&contact_id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    exec(
        &conn,
        "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'NOTE', ?2, ?3, ?4, ?5)",
        params![new_id(), content, contact_id, uid, now()],
    )?;
    Ok(())
}

/// Supprime un événement de la frise d'un contact (note, e-mail, changement de statut),
/// par exemple une note saisie par erreur. L'événement de création reste.
#[tauri::command(async)]
pub fn delete_contact_event(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let Some(event) = row(&conn, "SELECT type FROM contact_event WHERE id = ? AND userId = ?", [&id, &uid])? else {
        return Err("Activité introuvable".into());
    };
    if get_str(&event, "type").as_deref() == Some("CREATED") {
        return Err("L'événement de création du contact ne peut pas être supprimé".into());
    }
    exec(&conn, "DELETE FROM contact_event WHERE id = ? AND userId = ?", params![id, uid])?;
    Ok(())
}

#[tauri::command(async)]
pub fn delete_contact(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [&id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    // Ses factures partiraient avec lui (cascade) : interdit dès qu'une facture a été émise.
    let issued: i64 = conn
        .query_row("SELECT COUNT(*) FROM invoice WHERE contactId = ? AND status != 'DRAFT'", [&id], |r| r.get(0))
        .s()?;
    if issued > 0 {
        return Err(format!(
            "Ce contact a {issued} facture{s} émise{s} : il ne peut pas être supprimé (conservation légale des factures).",
            s = if issued > 1 { "s" } else { "" }
        ));
    }
    // Les fichiers des documents du contact sont supprimés avec lui.
    let keys: Vec<String> = rows(&conn, "SELECT key FROM contact_document WHERE contactId = ?", [&id])?
        .iter()
        .filter_map(|d| get_str(d, "key"))
        .collect();
    exec(&conn, "DELETE FROM contact WHERE id = ?", [&id])?;
    // Ses devis envoyés à Paperless y sont supprimés aussi.
    crate::paperless::nudge();
    let files = state.files_dir();
    for path in keys.iter().filter_map(|key| crate::specs::document_path(&files, key)) {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn siren_check_digit() {
        assert!(luhn_ok("443061841"));
        assert!(luhn_ok("44306184100047"));
        assert!(!luhn_ok("443061842"));
        let form = |siren: &str| json!({ "type": "COMPANY", "company": "Acme", "email": "a@b.fr", "siren": siren, "country": "fr" });
        let f = parse_contact_fields(&form("443 061 841")).unwrap();
        assert_eq!(f.siren.as_deref(), Some("443061841"));
        assert_eq!(f.country.as_deref(), Some("FR"));
        assert!(parse_contact_fields(&form("443061842")).err().unwrap().contains("clé de contrôle"));
    }
}
