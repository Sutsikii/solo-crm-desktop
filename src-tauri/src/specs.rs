//! Cahiers des charges et documents des contacts
//! (app/actions/specifications.ts, app/actions/documents.ts, route d'upload).

use std::path::{Component, Path, PathBuf};

use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::ipc::{Request, Response};
use tauri::State;

use crate::db::*;

// ── Cahiers des charges ─────────────────────────────────────────────────────

fn list_item(conn: &Connection, s: &Obj) -> R<Value> {
    let link = |table: &str, key: &str| -> R<Value> {
        Ok(match get_str(s, key) {
            Some(id) => row(conn, &format!("SELECT id, number FROM {table} WHERE id = ?"), [id])?
                .map(Value::Object)
                .unwrap_or(Value::Null),
            None => Value::Null,
        })
    };
    Ok(json!({
        "id": s["id"],
        "title": s["title"],
        "quote": link("quote", "quoteId")?,
        "invoice": link("invoice", "invoiceId")?,
        "createdAt": s["createdAt"],
        "updatedAt": s["updatedAt"],
    }))
}

fn check_links(conn: &Connection, user_id: &str, contact_id: &str, data: &Value) -> R<()> {
    if let Some(q) = data.get("quoteId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if row(conn, "SELECT id FROM quote WHERE id = ? AND userId = ? AND contactId = ?", [q, user_id, contact_id])?.is_none() {
            return Err("Devis introuvable pour ce contact".into());
        }
    }
    if let Some(i) = data.get("invoiceId").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        if row(conn, "SELECT id FROM invoice WHERE id = ? AND userId = ? AND contactId = ?", [i, user_id, contact_id])?.is_none() {
            return Err("Facture introuvable pour ce contact".into());
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn get_contact_specifications(state: State<'_, AppState>, contact_id: String) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let specs = rows(
        &conn,
        "SELECT id, title, quoteId, invoiceId, createdAt, updatedAt FROM specification
         WHERE contactId = ? AND userId = ? ORDER BY updatedAt DESC",
        [contact_id, uid],
    )?;
    specs.iter().map(|s| list_item(&conn, s)).collect()
}

#[tauri::command(async)]
pub fn get_linked_specifications(state: State<'_, AppState>, link: Value) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let (col, id) = if let Some(q) = link.get("quoteId").and_then(|v| v.as_str()) {
        ("quoteId", q.to_string())
    } else if let Some(i) = link.get("invoiceId").and_then(|v| v.as_str()) {
        ("invoiceId", i.to_string())
    } else {
        return Ok(vec![]);
    };
    let specs = rows(
        &conn,
        &format!(
            "SELECT id, title, quoteId, invoiceId, createdAt, updatedAt FROM specification
             WHERE {col} = ? AND userId = ? ORDER BY updatedAt DESC"
        ),
        [id, uid],
    )?;
    specs.iter().map(|s| list_item(&conn, s)).collect()
}

#[tauri::command(async)]
pub fn get_specification_for_editor(state: State<'_, AppState>, id: String) -> R<Option<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let Some(mut spec) = row(&conn, "SELECT * FROM specification WHERE id = ? AND userId = ?", [&id, &uid])? else {
        return Ok(None);
    };
    let contact_id = get_str(&spec, "contactId").unwrap_or_default();
    let mut contact = row(&conn, "SELECT id, firstName, lastName, company FROM contact WHERE id = ?", [&contact_id])?
        .unwrap_or_default();
    let quotes = rows(&conn, "SELECT id, number, title FROM quote WHERE contactId = ? ORDER BY createdAt DESC", [&contact_id])?;
    let invoices =
        rows(&conn, "SELECT id, number, title FROM invoice WHERE contactId = ? ORDER BY createdAt DESC", [&contact_id])?;
    contact.insert("quotes".into(), Value::Array(quotes.into_iter().map(Value::Object).collect()));
    contact.insert("invoices".into(), Value::Array(invoices.into_iter().map(Value::Object).collect()));
    spec.insert("contact".into(), Value::Object(contact));
    Ok(Some(spec))
}

#[tauri::command(async)]
pub fn create_specification(state: State<'_, AppState>, contact_id: String, data: Option<Value>) -> R<Value> {
    let data = data.unwrap_or(json!({}));
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [&contact_id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    check_links(&conn, &uid, &contact_id, &data)?;
    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Cahier des charges")
        .to_string();
    let pick = |k: &str| data.get(k).and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
    let id = new_id();
    let ts = now();
    exec(
        &conn,
        "INSERT INTO specification (id, title, content, markdown, contactId, quoteId, invoiceId, userId, createdAt, updatedAt)
         VALUES (?1, ?2, NULL, '', ?3, ?4, ?5, ?6, ?7, ?7)",
        params![id, title, contact_id, pick("quoteId"), pick("invoiceId"), uid, ts],
    )?;
    Ok(json!({ "id": id }))
}

#[tauri::command(async)]
pub fn update_specification_content(state: State<'_, AppState>, id: String, data: Value) -> R<Value> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM specification WHERE id = ? AND userId = ?", [&id, &uid])?.is_none() {
        return Err("Cahier des charges introuvable".into());
    }
    let content = match data.get("content") {
        Some(Value::Null) | None => None,
        Some(v) => Some(v.to_string()),
    };
    let markdown = data.get("markdown").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let ts = now();
    exec(
        &conn,
        "UPDATE specification SET content = ?1, markdown = ?2, updatedAt = ?3 WHERE id = ?4",
        params![content, markdown, ts, id],
    )?;
    Ok(json!({ "updatedAt": ts }))
}

#[tauri::command(async)]
pub fn update_specification_details(state: State<'_, AppState>, id: String, data: Value) -> R<Value> {
    let mut conn = lock(&state)?;
    // Toutes les modifications ou aucune.
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).s()?;
    let uid = user_id(&tx)?;
    let spec = row(&tx, "SELECT * FROM specification WHERE id = ? AND userId = ?", [&id, &uid])?
        .ok_or("Cahier des charges introuvable")?;
    check_links(&tx, &uid, &get_str(&spec, "contactId").unwrap_or_default(), &data)?;
    let ts = now();
    if let Some(t) = data.get("title").and_then(|v| v.as_str()) {
        let title = if t.trim().is_empty() { "Cahier des charges".to_string() } else { t.trim().to_string() };
        exec(&tx, "UPDATE specification SET title = ? WHERE id = ?", [&title, &id])?;
    }
    for key in ["quoteId", "invoiceId"] {
        if let Some(v) = data.get(key) {
            let value = v.as_str().filter(|s| !s.is_empty()).map(String::from);
            exec(&tx, &format!("UPDATE specification SET \"{key}\" = ? WHERE id = ?"), params![value, id])?;
        }
    }
    exec(&tx, "UPDATE specification SET updatedAt = ? WHERE id = ?", [&ts, &id])?;
    tx.commit().s()?;
    Ok(json!({ "updatedAt": ts }))
}

#[tauri::command(async)]
pub fn delete_specification(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if exec(&conn, "DELETE FROM specification WHERE id = ? AND userId = ?", [&id, &uid])? == 0 {
        return Err("Cahier des charges introuvable".into());
    }
    Ok(())
}

/// Données du PDF d'un cahier des charges (rendu côté interface, comme les factures).
#[tauri::command(async)]
pub fn get_specification_pdf_data(state: State<'_, AppState>, id: String) -> R<Option<Value>> {
    let conn = lock(&state)?;
    let user = current_user(&conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    let Some(spec) = row(&conn, "SELECT * FROM specification WHERE id = ? AND userId = ?", [&id, &uid])? else {
        return Ok(None);
    };
    let contact = row(&conn, "SELECT * FROM contact WHERE id = ?", [get_str(&spec, "contactId").unwrap_or_default()])?
        .unwrap_or_default();
    let number = |table: &str, key: &str| -> R<Value> {
        Ok(match get_str(&spec, key) {
            Some(i) => conn
                .query_row(&format!("SELECT number FROM {table} WHERE id = ?"), [i], |r| r.get::<_, String>(0))
                .map(Value::String)
                .unwrap_or(Value::Null),
            None => Value::Null,
        })
    };
    Ok(Some(json!({
        "spec": spec,
        "quoteNumber": number("quote", "quoteId")?,
        "invoiceNumber": number("invoice", "invoiceId")?,
        "contact": contact,
        "issuer": issuer(&conn, &user)?,
    })))
}

// ── Documents ───────────────────────────────────────────────────────────────

const MAX_SIZE: usize = 10 * 1024 * 1024;
const ALLOWED_TYPES: &[&str] = &["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"];

fn doc_item(d: &Obj) -> Value {
    json!({ "id": d["id"], "name": d["name"], "size": d["size"], "contentType": d["contentType"], "createdAt": d["createdAt"] })
}

#[tauri::command(async)]
pub fn get_contact_documents(state: State<'_, AppState>, contact_id: String) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let docs = rows(
        &conn,
        "SELECT * FROM contact_document WHERE contactId = ? AND userId = ? ORDER BY createdAt DESC",
        [contact_id, uid],
    )?;
    Ok(docs.iter().map(doc_item).collect())
}

#[tauri::command(async)]
pub fn get_document_for_viewer(state: State<'_, AppState>, document_id: String) -> R<Option<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let Some(d) = row(&conn, "SELECT * FROM contact_document WHERE id = ? AND userId = ?", [&document_id, &uid])? else {
        return Ok(None);
    };
    let contact = row(
        &conn,
        "SELECT id, firstName, lastName, company FROM contact WHERE id = ?",
        [get_str(&d, "contactId").unwrap_or_default()],
    )?;
    Ok(Some(json!({ "id": d["id"], "name": d["name"], "contentType": d["contentType"], "contact": contact })))
}

/// Contenu brut d'un document (affichage, export ZIP).
#[tauri::command(async)]
pub fn read_document(state: State<'_, AppState>, document_id: String) -> R<Response> {
    let key = {
        let conn = lock(&state)?;
        let uid = user_id(&conn)?;
        let d = row(&conn, "SELECT key FROM contact_document WHERE id = ? AND userId = ?", [&document_id, &uid])?
            .ok_or("Document introuvable")?;
        get_str(&d, "key").unwrap_or_default()
    };
    let path = document_path(&state.files_dir(), &key).ok_or("Document introuvable")?;
    let bytes = std::fs::read(path).map_err(|e| format!("Fichier illisible ({key}) : {e}"))?;
    Ok(Response::new(bytes))
}

/// Chemin d'une clé dans le dossier des documents (nom relatif simple uniquement).
pub(crate) fn document_path(files: &Path, key: &str) -> Option<PathBuf> {
    let rel = Path::new(key);
    let simple = !key.is_empty() && rel.components().all(|c| matches!(c, Component::Normal(_)));
    simple.then(|| files.join(rel))
}

/// Extension du fichier envoyé, réduite à des lettres et chiffres : le nom
/// vient de l'utilisateur et ne doit pas pouvoir sortir du dossier des fichiers.
pub(crate) fn safe_extension(name: &str) -> String {
    let ext: String = name.rsplit_once('.').map(|(_, e)| e).unwrap_or("").chars().filter(char::is_ascii_alphanumeric).take(10).collect();
    if ext.is_empty() { "bin".into() } else { ext.to_ascii_lowercase() }
}

/// En-tête IPC encodé côté interface (headerValue), vide s'il est absent.
pub(crate) fn header(request: &Request<'_>, key: &str) -> String {
    request.headers().get(key).and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_default()
}

pub(crate) struct Upload<'a> {
    pub name: String,
    pub content_type: String,
    pub bytes: &'a [u8],
}

/// Fichier envoyé par l'interface : le corps de la requête est le contenu, le
/// nom et le type sont dans les en-têtes. Type et taille sont vérifiés.
pub(crate) fn read_upload<'a>(request: &'a Request<'_>) -> R<Upload<'a>> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Fichier manquant".into());
    };
    let content_type = header(request, "x-content-type");
    if !ALLOWED_TYPES.contains(&content_type.as_str()) {
        return Err("Type de fichier non autorisé (PDF, JPEG, PNG, GIF, WEBP)".into());
    }
    if bytes.len() > MAX_SIZE {
        return Err("Le fichier dépasse la taille maximale de 10 Mo".into());
    }
    Ok(Upload { name: header(request, "x-file-name"), content_type, bytes })
}

#[tauri::command(async)]
pub fn upload_document(state: State<'_, AppState>, request: Request<'_>) -> R<Value> {
    let contact_id = header(&request, "x-contact-id");
    let Upload { name, content_type, bytes } = read_upload(&request)?;

    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if row(&conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [&contact_id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    let ext = safe_extension(&name);
    let key = format!("contacts/{contact_id}/{}.{ext}", uuid::Uuid::new_v4());
    let path = state.files_dir().join(&key);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).s()?;
    }
    std::fs::write(&path, bytes).s()?;

    let id = new_id();
    let ts = now();
    exec(
        &conn,
        "INSERT INTO contact_document (id, name, key, size, contentType, contactId, userId, createdAt)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, name, key, bytes.len() as i64, content_type, contact_id, uid, ts],
    )?;
    Ok(json!({ "id": id, "name": name, "size": bytes.len(), "contentType": content_type, "createdAt": ts }))
}

#[tauri::command(async)]
pub fn delete_contact_document(state: State<'_, AppState>, document_id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let d = row(&conn, "SELECT key FROM contact_document WHERE id = ? AND userId = ?", [&document_id, &uid])?
        .ok_or("Document introuvable")?;
    if let Some(path) = get_str(&d, "key").and_then(|key| document_path(&state.files_dir(), &key)) {
        let _ = std::fs::remove_file(path);
    }
    exec(&conn, "DELETE FROM contact_document WHERE id = ?", [&document_id])?;
    Ok(())
}

/// Les en-têtes IPC sont en ASCII : le nom du fichier est encodé côté interface.
pub(crate) fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 3 <= bytes.len() {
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
    use super::safe_extension;

    #[test]
    fn extension_cannot_escape_files_dir() {
        assert_eq!(safe_extension("devis.PDF"), "pdf");
        assert_eq!(safe_extension("photo.jpeg"), "jpeg");
        assert_eq!(safe_extension("x./../../evil"), "evil");
        assert_eq!(safe_extension("x.\\..\\a b"), "ab");
        assert_eq!(safe_extension("sans-extension"), "bin");
        assert_eq!(safe_extension("x./"), "bin");
    }
}
