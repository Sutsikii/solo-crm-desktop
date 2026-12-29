//! Tâches par contact : à faire / faite, avec échéance facultative. Affichées
//! dans la fiche contact (onglet Tâches), sur le tableau de bord, dans le
//! calendrier et dans la recherche Ctrl+K.

use chrono::NaiveDate;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

/// Jour (AAAA-MM-JJ) d'une échéance stockée en ISO.
fn due_day(due: Option<&str>) -> Option<NaiveDate> {
    let d = due?;
    NaiveDate::parse_from_str(d.get(..10)?, "%Y-%m-%d").ok()
}

/// État d'une tâche ouverte par rapport à `today` : en retard, aujourd'hui,
/// à venir ou sans échéance. Une tâche faite est « done ».
pub(crate) fn due_state(status: &str, due: Option<&str>, today: NaiveDate) -> &'static str {
    if status == "DONE" {
        return "done";
    }
    match due_day(due) {
        None => "none",
        Some(d) if d < today => "overdue",
        Some(d) if d == today => "today",
        Some(_) => "upcoming",
    }
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

fn parse_due(data: &Value) -> R<Option<String>> {
    match non_empty(data, "dueDate") {
        Some(d) => Ok(Some(parse_date(&d)?)),
        None => Ok(None),
    }
}

fn parse_title(data: &Value) -> R<String> {
    let title = non_empty(data, "title").map(|t| t.trim().to_string()).unwrap_or_default();
    if title.is_empty() {
        return Err("Le titre de la tâche est requis".into());
    }
    if title.chars().count() > 200 {
        return Err("Le titre est trop long (200 caractères au plus)".into());
    }
    Ok(title)
}

fn serialize(t: &Obj, today: NaiveDate) -> Value {
    let status = get_str(t, "status").unwrap_or_else(|| "TODO".into());
    let due = get_str(t, "dueDate");
    let mut v = json!({
        "id": t["id"],
        "title": t["title"],
        "description": t.get("description").cloned().unwrap_or(Value::Null),
        "status": status,
        "done": status == "DONE",
        "dueDate": due,
        "dueState": due_state(&status, due.as_deref(), today),
        "completedAt": t.get("completedAt").cloned().unwrap_or(Value::Null),
        "contactId": t["contactId"],
        "createdAt": t["createdAt"],
    });
    if t.contains_key("firstName") || t.contains_key("company") {
        v["contactName"] = Value::String(contact_name(t));
    }
    v
}

/// Ordre d'affichage : tâches ouvertes par échéance (sans échéance à la fin),
/// puis tâches faites, les plus récentes d'abord.
const ORDER: &str = "CASE WHEN t.status = 'DONE' THEN 1 ELSE 0 END,
     CASE WHEN t.status = 'DONE' THEN NULL ELSE COALESCE(substr(t.dueDate, 1, 10), '9999') END,
     CASE WHEN t.status = 'DONE' THEN COALESCE(t.completedAt, t.updatedAt) END DESC,
     t.createdAt";

pub(crate) fn contact_tasks(conn: &Connection, uid: &str, contact_id: &str) -> R<Vec<Value>> {
    let today = today();
    Ok(rows(
        conn,
        &format!("SELECT t.* FROM task t WHERE t.contactId = ? AND t.userId = ? ORDER BY {ORDER}"),
        [contact_id, uid],
    )?
    .iter()
    .map(|t| serialize(t, today))
    .collect())
}

/// Tâches ouvertes de tous les contacts, en retard d'abord, avec le nom du contact.
pub(crate) fn open_tasks(conn: &Connection, uid: &str) -> R<Vec<Value>> {
    let today = today();
    Ok(rows(
        conn,
        &format!(
            "SELECT t.*, c.type AS contactType, c.firstName, c.lastName, c.company
             FROM task t JOIN contact c ON c.id = t.contactId
             WHERE t.userId = ? AND t.status != 'DONE' ORDER BY {ORDER}"
        ),
        [uid],
    )?
    .iter()
    .map(|t| serialize(t, today))
    .collect())
}

fn owned_task(conn: &Connection, uid: &str, id: &str) -> R<Obj> {
    row(conn, "SELECT * FROM task WHERE id = ? AND userId = ?", [id, uid])?.ok_or_else(|| "Tâche introuvable".to_string())
}

pub(crate) fn insert_task(conn: &Connection, uid: &str, contact_id: &str, data: &Value) -> R<String> {
    if row(conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [contact_id, uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    let title = parse_title(data)?;
    let description = non_empty(data, "description");
    let due = parse_due(data)?;
    let id = new_id();
    let ts = now();
    exec(
        conn,
        "INSERT INTO task (id, title, description, status, dueDate, contactId, userId, createdAt, updatedAt)
         VALUES (?1, ?2, ?3, 'TODO', ?4, ?5, ?6, ?7, ?7)",
        params![id, title, description, due, contact_id, uid, ts],
    )?;
    Ok(id)
}

pub(crate) fn set_done(conn: &Connection, uid: &str, id: &str, done: bool) -> R<()> {
    owned_task(conn, uid, id)?;
    let ts = now();
    if done {
        exec(conn, "UPDATE task SET status = 'DONE', completedAt = ?1, updatedAt = ?1 WHERE id = ?2", params![ts, id])?;
    } else {
        exec(conn, "UPDATE task SET status = 'TODO', completedAt = NULL, updatedAt = ?1 WHERE id = ?2", params![ts, id])?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn get_contact_tasks(state: State<'_, AppState>, contact_id: String) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    contact_tasks(&conn, &uid, &contact_id)
}

#[tauri::command(async)]
pub fn get_open_tasks(state: State<'_, AppState>) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    open_tasks(&conn, &uid)
}

#[tauri::command(async)]
pub fn create_task(state: State<'_, AppState>, contact_id: String, data: Value) -> R<String> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    insert_task(&conn, &uid, &contact_id, &data)
}

#[tauri::command(async)]
pub fn update_task(state: State<'_, AppState>, id: String, data: Value) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    owned_task(&conn, &uid, &id)?;
    let title = parse_title(&data)?;
    let description = non_empty(&data, "description");
    let due = parse_due(&data)?;
    exec(
        &conn,
        "UPDATE task SET title = ?1, description = ?2, dueDate = ?3, updatedAt = ?4 WHERE id = ?5",
        params![title, description, due, now(), id],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn set_task_done(state: State<'_, AppState>, id: String, done: bool) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    set_done(&conn, &uid, &id, done)
}

#[tauri::command(async)]
pub fn delete_task(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if exec(&conn, "DELETE FROM task WHERE id = ? AND userId = ?", [&id, &uid])? == 0 {
        return Err("Tâche introuvable".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    #[test]
    fn due_states() {
        let today = d("2026-12-16");
        assert_eq!(due_state("TODO", Some("2026-12-15T00:00:00.000Z"), today), "overdue");
        assert_eq!(due_state("TODO", Some("2026-12-16T00:00:00.000Z"), today), "today");
        assert_eq!(due_state("IN_PROGRESS", Some("2026-12-17T00:00:00.000Z"), today), "upcoming");
        assert_eq!(due_state("TODO", None, today), "none");
        assert_eq!(due_state("TODO", Some("n'importe quoi"), today), "none");
        assert_eq!(due_state("DONE", Some("2020-01-01T00:00:00.000Z"), today), "done", "une tâche faite n'est jamais en retard");
    }

    fn seed() -> (TestDb, Connection, String) {
        let (db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, type, company, userId, createdAt, updatedAt) VALUES ('c1', 'COMPANY', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO contact (id, firstName, lastName, userId, createdAt, updatedAt) VALUES ('c2', 'Jeanne', 'Martin', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        (db, conn, uid)
    }

    fn titles(list: &[Value]) -> Vec<&str> {
        list.iter().map(|t| t["title"].as_str().unwrap()).collect()
    }

    #[test]
    fn create_check_and_list_tasks() {
        let (_db, conn, uid) = seed();
        let yesterday = (today() - chrono::Duration::days(1)).format("%Y-%m-%d").to_string();
        let tomorrow = (today() + chrono::Duration::days(1)).format("%Y-%m-%d").to_string();

        insert_task(&conn, &uid, "c1", &json!({ "title": "Sans date" })).unwrap();
        let later = insert_task(&conn, &uid, "c1", &json!({ "title": "Relancer", "dueDate": tomorrow })).unwrap();
        let late = insert_task(&conn, &uid, "c1", &json!({ "title": "  Envoyer le devis  ", "dueDate": yesterday, "description": "v2" })).unwrap();
        insert_task(&conn, &uid, "c2", &json!({ "title": "Appeler Jeanne", "dueDate": yesterday })).unwrap();

        // Validation.
        assert!(insert_task(&conn, &uid, "c1", &json!({ "title": "   " })).unwrap_err().contains("titre"));
        assert!(insert_task(&conn, &uid, "inconnu", &json!({ "title": "X" })).unwrap_err().contains("Contact"));
        assert!(insert_task(&conn, &uid, "c1", &json!({ "title": "X", "dueDate": "demain" })).is_err());

        // Fiche contact : par échéance, sans échéance à la fin.
        let list = contact_tasks(&conn, &uid, "c1").unwrap();
        assert_eq!(titles(&list), ["Envoyer le devis", "Relancer", "Sans date"]);
        assert_eq!(list[0]["dueState"], "overdue");
        assert_eq!(list[0]["description"], "v2");
        assert_eq!(list[1]["dueState"], "upcoming");
        assert_eq!(list[2]["dueState"], "none");

        // Cocher : passe en bas, avec sa date ; décocher l'annule.
        set_done(&conn, &uid, &late, true).unwrap();
        let list = contact_tasks(&conn, &uid, "c1").unwrap();
        assert_eq!(titles(&list), ["Relancer", "Sans date", "Envoyer le devis"]);
        assert_eq!(list[2]["done"], true);
        assert_eq!(list[2]["dueState"], "done");
        assert!(list[2]["completedAt"].is_string());
        set_done(&conn, &uid, &late, false).unwrap();
        let list = contact_tasks(&conn, &uid, "c1").unwrap();
        assert_eq!(list[0]["title"], "Envoyer le devis");
        assert!(list[0]["completedAt"].is_null());

        // Tableau de bord : tâches ouvertes de tous les contacts, retards d'abord.
        set_done(&conn, &uid, &later, true).unwrap();
        let open = open_tasks(&conn, &uid).unwrap();
        assert_eq!(open.len(), 3);
        assert_eq!(open[0]["dueState"], "overdue");
        assert_eq!(open[1]["dueState"], "overdue");
        assert_eq!(open[2]["title"], "Sans date");
        let names: Vec<&str> = open.iter().map(|t| t["contactName"].as_str().unwrap()).collect();
        assert!(names.contains(&"Acme") && names.contains(&"Jeanne Martin"), "{names:?}");

        // Suppression du contact : ses tâches partent avec lui.
        exec(&conn, "DELETE FROM contact WHERE id = 'c2'", []).unwrap();
        assert_eq!(open_tasks(&conn, &uid).unwrap().len(), 2);
        assert!(set_done(&conn, &uid, "inconnue", true).is_err());
    }
}
