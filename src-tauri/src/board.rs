//! Tableau d'idées (page Idées) : cartes rangées en colonnes et rattachées, au
//! besoin, à un projet perso ou client. Distinct des tâches (tasks.rs), qui sont
//! des choses à faire pour un contact.

use rusqlite::{params, Connection};
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

const DEFAULT_COLUMNS: &[(&str, bool)] = &[("Idées en attente", false), ("À faire", false), ("En cours", false), ("Fait", true)];
/// Mêmes noms que PROJECT_COLORS dans src/lib/board.ts (comparés par un test).
const COLORS: &[&str] = &["blue", "teal", "green", "amber", "orange", "red", "pink", "violet"];
const PRIORITIES: &[&str] = &["LOW", "NORMAL", "HIGH"];
const CHECKLIST_LIMIT: usize = 100;

// ── Lecture des champs ──────────────────────────────────────────────────────

fn parse_text(data: &Value, key: &str, max: usize, missing: &str) -> R<String> {
    let text = non_empty(data, key).map(|t| t.trim().to_string()).unwrap_or_default();
    if text.is_empty() {
        return Err(missing.into());
    }
    if text.chars().count() > max {
        return Err(format!("Texte trop long ({max} caractères au plus)"));
    }
    Ok(text)
}

fn parse_title(data: &Value) -> R<String> {
    parse_text(data, "title", 200, "Le titre de la carte est requis")
}

/// Liste à cocher : lignes vides ignorées, stockée en JSON.
fn parse_checklist(data: &Value) -> R<String> {
    let empty = Vec::new();
    let list = data.get("checklist").and_then(|v| v.as_array()).unwrap_or(&empty);
    let mut items = Vec::new();
    for item in list {
        if non_empty(item, "text").is_none_or(|t| t.trim().is_empty()) {
            continue;
        }
        let text = parse_text(item, "text", 300, "")?;
        items.push(json!({ "text": text, "done": item.get("done").and_then(|d| d.as_bool()).unwrap_or(false) }));
    }
    if items.len() > CHECKLIST_LIMIT {
        return Err(format!("La liste à cocher est limitée à {CHECKLIST_LIMIT} lignes"));
    }
    Ok(Value::Array(items).to_string())
}

/// Projet choisi pour une carte (vide : sans projet), vérifié.
fn parse_project(conn: &Connection, uid: &str, data: &Value) -> R<Option<String>> {
    match non_empty(data, "projectId") {
        Some(id) => {
            owned(conn, uid, "board_project", &id)?;
            Ok(Some(id))
        }
        None => Ok(None),
    }
}

/// Élément du tableau appartenant à l'utilisateur.
fn owned(conn: &Connection, uid: &str, table: &str, id: &str) -> R<Obj> {
    row(conn, &format!("SELECT * FROM \"{table}\" WHERE id = ? AND userId = ?"), [id, uid])?.ok_or_else(|| {
        match table {
            "board_project" => "Projet introuvable",
            "board_column" => "Colonne introuvable",
            _ => "Carte introuvable",
        }
        .to_string()
    })
}

// ── Ordre ───────────────────────────────────────────────────────────────────

fn card_ids(conn: &Connection, column_id: &str) -> R<Vec<String>> {
    let list = rows(conn, "SELECT id FROM board_card WHERE columnId = ? ORDER BY position, rowid", [column_id])?;
    Ok(list.iter().filter_map(|c| get_str(c, "id")).collect())
}

fn column_ids(conn: &Connection, uid: &str) -> R<Vec<String>> {
    let list = rows(conn, "SELECT id FROM board_column WHERE userId = ? ORDER BY position, rowid", [uid])?;
    Ok(list.iter().filter_map(|c| get_str(c, "id")).collect())
}

/// Numérote de 0 à n les lignes de `table`, dans l'ordre donné.
fn renumber(conn: &Connection, table: &str, ids: &[String]) -> R<()> {
    for (i, id) in ids.iter().enumerate() {
        exec(conn, &format!("UPDATE \"{table}\" SET position = ?1 WHERE id = ?2"), params![i as i64, id])?;
    }
    Ok(())
}

/// Exécute `f` dans une transaction : tout ou rien.
fn atomic<T>(conn: &Connection, f: impl FnOnce(&Connection) -> R<T>) -> R<T> {
    let tx = conn.unchecked_transaction().s()?;
    let out = f(&tx)?;
    tx.commit().s()?;
    Ok(out)
}

// ── Lecture du tableau ──────────────────────────────────────────────────────

fn ensure_columns(conn: &Connection, uid: &str) -> R<()> {
    if !column_ids(conn, uid)?.is_empty() {
        return Ok(());
    }
    atomic(conn, |tx| {
        for (i, (name, done)) in DEFAULT_COLUMNS.iter().enumerate() {
            exec(
                tx,
                "INSERT INTO board_column (id, name, position, isDone, userId, createdAt, updatedAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![new_id(), name, i as i64, done, uid, now()],
            )?;
        }
        Ok(())
    })
}

const PROJECT_SQL: &str = "SELECT p.*, c.type AS contactType, c.firstName, c.lastName, c.company, c.email
     FROM board_project p LEFT JOIN contact c ON c.id = p.contactId";

fn serialize_project(p: &Obj) -> Value {
    let contact_id = get_str(p, "contactId");
    json!({
        "id": p["id"],
        "name": p["name"],
        "color": p["color"],
        "kind": p["kind"],
        "contactId": contact_id,
        "contactName": contact_id.is_some().then(|| contact_name(p)),
        "archived": get_str(p, "archivedAt").is_some(),
    })
}

fn serialize_card(c: &Obj) -> Value {
    json!({
        "id": c["id"],
        "title": c["title"],
        "description": c["description"],
        "priority": c["priority"],
        "dueDate": c["dueDate"],
        "checklist": c["checklist"],
        "columnId": c["columnId"],
        "projectId": c["projectId"],
        "archivedAt": c["archivedAt"],
        "createdAt": c["createdAt"],
    })
}

/// Tout le tableau, archives comprises. Les cartes d'une colonne sont dans l'ordre choisi.
fn board(conn: &Connection, uid: &str) -> R<Value> {
    ensure_columns(conn, uid)?;
    let columns: Vec<Value> = rows(conn, "SELECT * FROM board_column WHERE userId = ? ORDER BY position, rowid", [uid])?
        .iter()
        .map(|c| json!({ "id": c["id"], "name": c["name"], "isDone": c["isDone"] }))
        .collect();
    let projects: Vec<Value> =
        rows(conn, &format!("{PROJECT_SQL} WHERE p.userId = ? ORDER BY p.createdAt, p.rowid"), [uid])?.iter().map(serialize_project).collect();
    let cards: Vec<Value> =
        rows(conn, "SELECT * FROM board_card WHERE userId = ? ORDER BY position, rowid", [uid])?.iter().map(serialize_card).collect();
    Ok(json!({ "columns": columns, "projects": projects, "cards": cards }))
}

/// Fiche contact : ses projets en cours, chacun avec ses cartes non archivées.
fn contact_projects(conn: &Connection, uid: &str, contact_id: &str) -> R<Vec<Value>> {
    let projects = rows(
        conn,
        &format!("{PROJECT_SQL} WHERE p.userId = ?1 AND p.contactId = ?2 AND p.archivedAt IS NULL ORDER BY p.createdAt, p.rowid"),
        [uid, contact_id],
    )?;
    let mut out = Vec::new();
    for p in &projects {
        let cards = rows(
            conn,
            "SELECT k.*, l.name AS columnName, l.isDone FROM board_card k JOIN board_column l ON l.id = k.columnId
             WHERE k.projectId = ? AND k.archivedAt IS NULL ORDER BY l.position, k.position, k.rowid",
            [get_str(p, "id").unwrap_or_default()],
        )?;
        let mut v = serialize_project(p);
        v["cards"] = cards
            .iter()
            .map(|c| {
                let mut card = serialize_card(c);
                card["columnName"] = c["columnName"].clone();
                card["isDone"] = c["isDone"].clone();
                card
            })
            .collect();
        out.push(v);
    }
    Ok(out)
}

// ── Cartes ──────────────────────────────────────────────────────────────────

/// Nouvelle carte, en haut de la colonne.
fn insert_card(conn: &Connection, uid: &str, column_id: &str, data: &Value) -> R<String> {
    owned(conn, uid, "board_column", column_id)?;
    let title = parse_title(data)?;
    let project = parse_project(conn, uid, data)?;
    atomic(conn, |tx| {
        let id = new_id();
        let mut ids = card_ids(tx, column_id)?;
        exec(
            tx,
            "INSERT INTO board_card (id, title, position, columnId, projectId, userId, createdAt, updatedAt) VALUES (?1, ?2, 0, ?3, ?4, ?5, ?6, ?6)",
            params![id, title, column_id, project, uid, now()],
        )?;
        ids.insert(0, id.clone());
        renumber(tx, "board_card", &ids)?;
        Ok(id)
    })
}

fn edit_card(conn: &Connection, uid: &str, id: &str, data: &Value) -> R<()> {
    owned(conn, uid, "board_card", id)?;
    let title = parse_title(data)?;
    let project = parse_project(conn, uid, data)?;
    let priority = non_empty(data, "priority").unwrap_or_else(|| "NORMAL".into());
    if !PRIORITIES.contains(&priority.as_str()) {
        return Err("Priorité inconnue".into());
    }
    let due = non_empty(data, "dueDate").map(|d| parse_date(&d)).transpose()?;
    exec(
        conn,
        "UPDATE board_card SET title = ?1, description = ?2, projectId = ?3, priority = ?4, dueDate = ?5, checklist = ?6, updatedAt = ?7 WHERE id = ?8",
        params![title, non_empty(data, "description"), project, priority, due, parse_checklist(data)?, now(), id],
    )?;
    Ok(())
}

/// Place la carte dans la colonne, juste avant `before` (None : à la fin).
fn move_card(conn: &Connection, uid: &str, id: &str, column_id: &str, before: Option<&str>) -> R<()> {
    owned(conn, uid, "board_card", id)?;
    owned(conn, uid, "board_column", column_id)?;
    if before == Some(id) {
        return Ok(());
    }
    atomic(conn, |tx| {
        let mut ids = card_ids(tx, column_id)?;
        ids.retain(|c| c != id);
        let at = match before {
            Some(b) => ids.iter().position(|c| c == b).ok_or("Le tableau a changé, réessayez")?,
            None => ids.len(),
        };
        ids.insert(at, id.to_string());
        exec(tx, "UPDATE board_card SET columnId = ?1, updatedAt = ?2 WHERE id = ?3", params![column_id, now(), id])?;
        renumber(tx, "board_card", &ids)
    })
}

fn set_archived(conn: &Connection, uid: &str, table: &str, id: &str, archived: bool) -> R<()> {
    owned(conn, uid, table, id)?;
    let ts = now();
    exec(
        conn,
        &format!("UPDATE \"{table}\" SET archivedAt = ?1, updatedAt = ?2 WHERE id = ?3"),
        params![archived.then_some(&ts), ts, id],
    )?;
    Ok(())
}

/// Une carte partie, ou un projet : ses cartes passent alors « Sans projet » (clé étrangère).
fn delete_item(conn: &Connection, uid: &str, table: &str, id: &str) -> R<()> {
    owned(conn, uid, table, id)?;
    exec(conn, &format!("DELETE FROM \"{table}\" WHERE id = ?"), [id])?;
    Ok(())
}

// ── Colonnes ────────────────────────────────────────────────────────────────

/// Crée (à droite) ou modifie une colonne.
fn save_column(conn: &Connection, uid: &str, id: Option<&str>, data: &Value) -> R<String> {
    let name = parse_text(data, "name", 60, "Le nom de la colonne est requis")?;
    let done = data.get("isDone").and_then(|d| d.as_bool()).unwrap_or(false);
    if let Some(id) = id {
        owned(conn, uid, "board_column", id)?;
        exec(conn, "UPDATE board_column SET name = ?1, isDone = ?2, updatedAt = ?3 WHERE id = ?4", params![name, done, now(), id])?;
        return Ok(id.to_string());
    }
    let id = new_id();
    exec(
        conn,
        "INSERT INTO board_column (id, name, position, isDone, userId, createdAt, updatedAt)
         VALUES (?1, ?2, (SELECT COALESCE(MAX(position), -1) + 1 FROM board_column WHERE userId = ?4), ?3, ?4, ?5, ?5)",
        params![id, name, done, uid, now()],
    )?;
    Ok(id)
}

fn reorder_columns(conn: &Connection, uid: &str, ids: &[String]) -> R<()> {
    let (mut wanted, mut known) = (ids.to_vec(), column_ids(conn, uid)?);
    wanted.sort();
    known.sort();
    if wanted != known {
        return Err("Le tableau a changé, réessayez".into());
    }
    atomic(conn, |tx| renumber(tx, "board_column", ids))
}

/// Supprime une colonne. Ses cartes, archivées comprises, vont à la fin de `move_to`.
fn remove_column(conn: &Connection, uid: &str, id: &str, move_to: Option<&str>) -> R<()> {
    owned(conn, uid, "board_column", id)?;
    if column_ids(conn, uid)?.len() <= 1 {
        return Err("Le tableau garde au moins une colonne".into());
    }
    let cards = card_ids(conn, id)?;
    let target = match move_to {
        Some(t) if t != id => {
            owned(conn, uid, "board_column", t)?;
            Some(t)
        }
        _ if cards.is_empty() => None,
        _ => return Err("Cette colonne contient des cartes : choisissez où les déplacer".into()),
    };
    atomic(conn, |tx| {
        if let Some(target) = target {
            let mut ids = card_ids(tx, target)?;
            ids.extend(cards);
            exec(tx, "UPDATE board_card SET columnId = ?1, updatedAt = ?2 WHERE columnId = ?3", params![target, now(), id])?;
            renumber(tx, "board_card", &ids)?;
        }
        exec(tx, "DELETE FROM board_column WHERE id = ?", [id])?;
        renumber(tx, "board_column", &column_ids(tx, uid)?)
    })
}

// ── Projets ─────────────────────────────────────────────────────────────────

fn save_project(conn: &Connection, uid: &str, id: Option<&str>, data: &Value) -> R<String> {
    let name = parse_text(data, "name", 80, "Le nom du projet est requis")?;
    let color = non_empty(data, "color").unwrap_or_else(|| COLORS[0].into());
    if !COLORS.contains(&color.as_str()) {
        return Err("Couleur inconnue".into());
    }
    let kind = non_empty(data, "kind").unwrap_or_default();
    let contact = match kind.as_str() {
        "PERSONAL" => None,
        "CLIENT" => {
            let contact = non_empty(data, "contactId").ok_or("Choisissez le client de ce projet")?;
            if row(conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [contact.as_str(), uid])?.is_none() {
                return Err("Contact introuvable".into());
            }
            Some(contact)
        }
        _ => return Err("Type de projet inconnu".into()),
    };
    let ts = now();
    if let Some(id) = id {
        owned(conn, uid, "board_project", id)?;
        exec(
            conn,
            "UPDATE board_project SET name = ?1, color = ?2, kind = ?3, contactId = ?4, updatedAt = ?5 WHERE id = ?6",
            params![name, color, kind, contact, ts, id],
        )?;
        return Ok(id.to_string());
    }
    let id = new_id();
    exec(
        conn,
        "INSERT INTO board_project (id, name, color, kind, contactId, userId, createdAt, updatedAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
        params![id, name, color, kind, contact, uid, ts],
    )?;
    Ok(id)
}

// ── Commandes ───────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn get_board(state: State<'_, AppState>) -> R<Value> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    board(&conn, &uid)
}

#[tauri::command(async)]
pub fn get_contact_projects(state: State<'_, AppState>, contact_id: String) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    contact_projects(&conn, &uid, &contact_id)
}

#[tauri::command(async)]
pub fn create_board_card(state: State<'_, AppState>, column_id: String, data: Value) -> R<String> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    insert_card(&conn, &uid, &column_id, &data)
}

#[tauri::command(async)]
pub fn update_board_card(state: State<'_, AppState>, id: String, data: Value) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    edit_card(&conn, &uid, &id, &data)
}

#[tauri::command(async)]
pub fn move_board_card(state: State<'_, AppState>, id: String, column_id: String, before_id: Option<String>) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    move_card(&conn, &uid, &id, &column_id, before_id.as_deref())
}

#[tauri::command(async)]
pub fn set_board_card_archived(state: State<'_, AppState>, id: String, archived: bool) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    set_archived(&conn, &uid, "board_card", &id, archived)
}

#[tauri::command(async)]
pub fn delete_board_card(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    delete_item(&conn, &uid, "board_card", &id)
}

#[tauri::command(async)]
pub fn save_board_column(state: State<'_, AppState>, id: Option<String>, data: Value) -> R<String> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    save_column(&conn, &uid, id.as_deref(), &data)
}

#[tauri::command(async)]
pub fn reorder_board_columns(state: State<'_, AppState>, ids: Vec<String>) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    reorder_columns(&conn, &uid, &ids)
}

#[tauri::command(async)]
pub fn delete_board_column(state: State<'_, AppState>, id: String, move_to: Option<String>) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    remove_column(&conn, &uid, &id, move_to.as_deref())
}

#[tauri::command(async)]
pub fn save_board_project(state: State<'_, AppState>, id: Option<String>, data: Value) -> R<String> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    save_project(&conn, &uid, id.as_deref(), &data)
}

#[tauri::command(async)]
pub fn set_board_project_archived(state: State<'_, AppState>, id: String, archived: bool) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    set_archived(&conn, &uid, "board_project", &id, archived)
}

#[tauri::command(async)]
pub fn delete_board_project(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    delete_item(&conn, &uid, "board_project", &id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seed() -> (TestDb, Connection, String, Vec<String>) {
        let (db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, type, company, userId, createdAt, updatedAt) VALUES ('c1', 'COMPANY', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        board(&conn, &uid).unwrap();
        let columns = column_ids(&conn, &uid).unwrap();
        (db, conn, uid, columns)
    }

    fn add(conn: &Connection, uid: &str, column: &str, title: &str) -> String {
        insert_card(conn, uid, column, &json!({ "title": title })).unwrap()
    }

    fn titles(conn: &Connection, column: &str) -> Vec<String> {
        rows(conn, "SELECT title FROM board_card WHERE columnId = ? ORDER BY position", [column])
            .unwrap()
            .iter()
            .map(|c| get_str(c, "title").unwrap())
            .collect()
    }

    fn column_names(conn: &Connection, uid: &str) -> Vec<String> {
        board(conn, uid).unwrap()["columns"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn colors_match_the_interface() {
        let ts = include_str!("../../src/lib/board.ts");
        let block = ts.split("PROJECT_COLORS = {").nth(1).unwrap().split("\n}").next().unwrap();
        let names: Vec<&str> = block.lines().filter_map(|l| l.trim().split_once(": {").map(|(k, _)| k)).collect();
        assert_eq!(names, COLORS);
    }

    #[test]
    fn default_columns_are_created_once() {
        let (_db, conn, uid, _) = seed();
        assert_eq!(column_names(&conn, &uid), ["Idées en attente", "À faire", "En cours", "Fait"]);
        let b = board(&conn, &uid).unwrap();
        assert_eq!(b["columns"].as_array().unwrap().len(), 4);
        assert_eq!(b["columns"][0]["isDone"], false);
        assert_eq!(b["columns"][3]["isDone"], true);
    }

    #[test]
    fn cards_move_within_and_between_columns() {
        let (_db, conn, uid, cols) = seed();
        let c = add(&conn, &uid, &cols[0], "C");
        let b = add(&conn, &uid, &cols[0], "B");
        let a = add(&conn, &uid, &cols[0], "A");
        assert_eq!(titles(&conn, &cols[0]), ["A", "B", "C"], "une nouvelle carte va en haut");

        move_card(&conn, &uid, &a, &cols[0], Some(&c)).unwrap();
        assert_eq!(titles(&conn, &cols[0]), ["B", "A", "C"]);
        move_card(&conn, &uid, &b, &cols[0], None).unwrap();
        assert_eq!(titles(&conn, &cols[0]), ["A", "C", "B"]);
        move_card(&conn, &uid, &a, &cols[0], Some(&a)).unwrap();
        assert_eq!(titles(&conn, &cols[0]), ["A", "C", "B"], "déposée sur elle-même");

        move_card(&conn, &uid, &c, &cols[1], None).unwrap();
        move_card(&conn, &uid, &b, &cols[1], Some(&c)).unwrap();
        assert_eq!(titles(&conn, &cols[0]), ["A"]);
        assert_eq!(titles(&conn, &cols[1]), ["B", "C"]);

        // Repère absent de la colonne ou colonne inconnue : rien ne bouge.
        assert!(move_card(&conn, &uid, &c, &cols[2], Some(&a)).is_err());
        assert!(move_card(&conn, &uid, &c, "inconnue", None).is_err());
        assert_eq!(titles(&conn, &cols[1]), ["B", "C"]);
    }

    #[test]
    fn card_fields_are_checked_and_saved() {
        let (_db, conn, uid, cols) = seed();
        assert!(insert_card(&conn, &uid, &cols[0], &json!({ "title": "  " })).unwrap_err().contains("titre"));
        let id = add(&conn, &uid, &cols[0], "  Appli mobile ");
        edit_card(
            &conn,
            &uid,
            &id,
            &json!({ "title": "Appli", "description": "v1", "priority": "HIGH", "dueDate": "2027-01-15",
                     "checklist": [{ "text": " Maquette ", "done": true }, { "text": "  " }, { "text": "Code" }] }),
        )
        .unwrap();
        let card = board(&conn, &uid).unwrap()["cards"][0].clone();
        assert_eq!(card["title"], "Appli");
        assert_eq!(card["priority"], "HIGH");
        assert_eq!(card["dueDate"], "2027-01-15T00:00:00.000Z");
        assert_eq!(card["checklist"], json!([{ "text": "Maquette", "done": true }, { "text": "Code", "done": false }]));
        assert!(edit_card(&conn, &uid, &id, &json!({ "title": "X", "priority": "URGENT" })).is_err());
        assert!(edit_card(&conn, &uid, &id, &json!({ "title": "X", "projectId": "inconnu" })).unwrap_err().contains("Projet"));

        set_archived(&conn, &uid, "board_card", &id, true).unwrap();
        assert!(board(&conn, &uid).unwrap()["cards"][0]["archivedAt"].is_string());
        set_archived(&conn, &uid, "board_card", &id, false).unwrap();
        assert!(board(&conn, &uid).unwrap()["cards"][0]["archivedAt"].is_null());
        delete_item(&conn, &uid, "board_card", &id).unwrap();
        assert_eq!(board(&conn, &uid).unwrap()["cards"], json!([]));
        assert!(delete_item(&conn, &uid, "board_card", &id).unwrap_err().contains("Carte"));
    }

    #[test]
    fn deleting_a_column_moves_its_cards() {
        let (_db, conn, uid, cols) = seed();
        add(&conn, &uid, &cols[1], "Déjà là");
        let archived = add(&conn, &uid, &cols[0], "Archivée");
        add(&conn, &uid, &cols[0], "Active");
        set_archived(&conn, &uid, "board_card", &archived, true).unwrap();

        assert!(remove_column(&conn, &uid, &cols[0], None).unwrap_err().contains("déplacer"));
        assert!(remove_column(&conn, &uid, &cols[0], Some(&cols[0])).is_err());
        assert_eq!(titles(&conn, &cols[0]).len(), 2);

        remove_column(&conn, &uid, &cols[0], Some(&cols[1])).unwrap();
        assert_eq!(titles(&conn, &cols[1]), ["Déjà là", "Active", "Archivée"]);
        assert_eq!(column_names(&conn, &uid), ["À faire", "En cours", "Fait"]);

        // Colonnes vides : pas de destination à donner, mais il en reste toujours une.
        remove_column(&conn, &uid, &cols[2], None).unwrap();
        remove_column(&conn, &uid, &cols[3], None).unwrap();
        assert!(remove_column(&conn, &uid, &cols[1], None).unwrap_err().contains("au moins une"));
    }

    #[test]
    fn columns_are_added_renamed_and_reordered() {
        let (_db, conn, uid, cols) = seed();
        let new = save_column(&conn, &uid, None, &json!({ "name": "À tester" })).unwrap();
        save_column(&conn, &uid, Some(&cols[0]), &json!({ "name": "Boîte à idées" })).unwrap();
        assert!(save_column(&conn, &uid, None, &json!({ "name": "" })).is_err());
        assert_eq!(column_names(&conn, &uid), ["Boîte à idées", "À faire", "En cours", "Fait", "À tester"]);
        let order = [&cols[0], &cols[1], &cols[2], &new, &cols[3]].map(|s| s.to_string());
        reorder_columns(&conn, &uid, &order).unwrap();
        assert_eq!(column_names(&conn, &uid), ["Boîte à idées", "À faire", "En cours", "À tester", "Fait"]);
        assert!(reorder_columns(&conn, &uid, &order[1..]).is_err());
    }

    #[test]
    fn projects_keep_their_cards_when_deleted() {
        let (_db, conn, uid, cols) = seed();
        let client = json!({ "name": "Refonte", "color": "teal", "kind": "CLIENT", "contactId": "c1" });
        assert!(save_project(&conn, &uid, None, &json!({ "name": "X", "kind": "CLIENT" })).unwrap_err().contains("client"));
        assert!(save_project(&conn, &uid, None, &json!({ "name": "X", "kind": "PERSONAL", "color": "fluo" })).is_err());
        let p = save_project(&conn, &uid, None, &client).unwrap();
        // Un projet perso n'a pas de contact, même si l'interface en envoie un.
        let perso = save_project(&conn, &uid, None, &json!({ "name": "Blog", "kind": "PERSONAL", "contactId": "c1" })).unwrap();
        let card = insert_card(&conn, &uid, &cols[0], &json!({ "title": "Maquette", "projectId": p })).unwrap();

        let list = contact_projects(&conn, &uid, "c1").unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["contactName"], "Acme");
        assert_eq!(list[0]["cards"][0]["title"], "Maquette");
        assert_eq!(list[0]["cards"][0]["columnName"], "Idées en attente");

        set_archived(&conn, &uid, "board_project", &p, true).unwrap();
        assert!(contact_projects(&conn, &uid, "c1").unwrap().is_empty());
        set_archived(&conn, &uid, "board_project", &p, false).unwrap();

        // Contact supprimé : le projet et ses cartes restent.
        exec(&conn, "DELETE FROM contact WHERE id = 'c1'", []).unwrap();
        let b = board(&conn, &uid).unwrap();
        assert_eq!(b["projects"][0]["contactId"], Value::Null);
        assert_eq!(b["projects"][0]["contactName"], Value::Null);
        assert_eq!(b["cards"][0]["projectId"], json!(p));

        delete_item(&conn, &uid, "board_project", &p).unwrap();
        let b = board(&conn, &uid).unwrap();
        assert_eq!(b["cards"][0]["id"], json!(card));
        assert_eq!(b["cards"][0]["projectId"], Value::Null);
        assert_eq!(b["projects"][0]["id"], json!(perso));
    }
}
