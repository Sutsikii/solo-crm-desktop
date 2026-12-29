//! Actions proposées par l'assistant, faites seulement après validation.
//!
//! L'assistant reste en lecture seule : l'outil `propose_actions` vérifie et
//! met en forme ce qu'il propose (rappel dans le calendrier, tâche, note,
//! statut d'un contact, tâche faite) et l'affiche dans une carte avec
//! « Valider » / « Refuser ». Rien n'est écrit à ce moment-là. Seul le clic de
//! l'utilisateur appelle `assistant_apply_actions`, qui revérifie chaque
//! action et les écrit toutes ensemble (tout ou rien) dans la base.

use rusqlite::{params, Connection, TransactionBehavior};
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

pub const TOOL: &str = "propose_actions";
/// Nombre maximal d'actions dans une même proposition.
const MAX_ACTIONS: usize = 20;
const STATUSES: [&str; 4] = ["LEAD", "PROSPECT", "CLIENT", "INACTIVE"];

pub fn definition() -> Value {
    json!({
        "name": TOOL,
        "description": "Propose à l'utilisateur des modifications du CRM, qu'il valide ou refuse d'un clic dans une carte affichée dans la conversation. Rien n'est fait avant sa validation : ne dis jamais que c'est fait, invite-le à valider la carte. Sa décision t'arrive avec son message suivant, dans <decisions_actions>. Types : reminder (rappel dans le calendrier : title, date, description facultative), task (tâche sur un contact : contact_id, title, due_date et description facultatives), note (note sur la fiche d'un contact : contact_id, content), contact_status (changer le statut d'un contact : contact_id, status), task_done (marquer une tâche faite : task_id). Regroupe dans un seul appel les actions d'une même demande (ex. un rappel par échéance). 20 actions au plus.",
        "input_schema": {
            "type": "object",
            "properties": {
                "title": { "type": "string", "description": "Titre court de la carte, ex. « Rappels URSSAF 2027 »" },
                "actions": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "type": { "type": "string", "enum": ["reminder", "task", "note", "contact_status", "task_done"] },
                            "title": { "type": "string", "description": "Titre du rappel ou de la tâche (200 caractères au plus)" },
                            "date": { "type": "string", "description": "Jour du rappel, AAAA-MM-JJ" },
                            "due_date": { "type": "string", "description": "Échéance de la tâche, AAAA-MM-JJ" },
                            "description": { "type": "string" },
                            "contact_id": { "type": "string" },
                            "content": { "type": "string", "description": "Texte de la note" },
                            "status": { "type": "string", "enum": STATUSES },
                            "task_id": { "type": "string" }
                        },
                        "required": ["type"]
                    }
                }
            },
            "required": ["actions"]
        }
    })
}

fn field(a: &Value, key: &str) -> Option<String> {
    a.get(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
}

fn required(a: &Value, key: &str, what: &str) -> R<String> {
    field(a, key).ok_or_else(|| format!("{what} manquant"))
}

fn short(s: String, max: usize, what: &str) -> R<String> {
    if s.chars().count() > max {
        return Err(format!("{what} trop long ({max} caractères au plus)"));
    }
    Ok(s)
}

/// Jour AAAA-MM-JJ valide.
fn day(value: &str) -> R<String> {
    let d = value.get(..10).unwrap_or(value);
    chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| format!("Date invalide : {value} (attendu AAAA-MM-JJ)"))?;
    Ok(d.to_string())
}

fn contact(conn: &Connection, uid: &str, id: &str) -> R<Obj> {
    row(conn, "SELECT * FROM contact WHERE id = ? AND userId = ?", [id, uid])?.ok_or_else(|| format!("Contact introuvable : {id}"))
}

/// Vérifie une action et la remet au format affiché (et rejoué à la validation).
/// Les clés sont celles de l'interface : camelCase, noms résolus.
pub fn normalize(conn: &Connection, uid: &str, a: &Value) -> R<Value> {
    let kind = a["type"].as_str().unwrap_or("");
    match kind {
        "reminder" => {
            let title = short(required(a, "title", "Titre du rappel")?, 200, "Titre du rappel")?;
            let date = day(&required(a, "date", "Date du rappel")?)?;
            let description = field(a, "description").map(|d| short(d, 1000, "Description")).transpose()?;
            let duplicate = row(
                conn,
                "SELECT id FROM calendar_reminder WHERE userId = ?1 AND title = ?2 AND substr(date, 1, 10) = ?3",
                params![uid, title, date],
            )?
            .is_some();
            Ok(json!({ "type": kind, "title": title, "date": date, "description": description, "duplicate": duplicate }))
        }
        "task" => {
            let contact_id = required(a, "contact_id", "Contact de la tâche")?;
            let c = contact(conn, uid, &contact_id)?;
            let title = short(required(a, "title", "Titre de la tâche")?, 200, "Titre de la tâche")?;
            let due = field(a, "due_date").or_else(|| field(a, "dueDate")).map(|d| day(&d)).transpose()?;
            let description = field(a, "description").map(|d| short(d, 2000, "Description")).transpose()?;
            Ok(json!({ "type": kind, "contactId": contact_id, "contactName": contact_name(&c), "title": title, "dueDate": due, "description": description }))
        }
        "note" => {
            let contact_id = required(a, "contact_id", "Contact de la note")?;
            let c = contact(conn, uid, &contact_id)?;
            let content = short(required(a, "content", "Texte de la note")?, 5000, "Texte de la note")?;
            Ok(json!({ "type": kind, "contactId": contact_id, "contactName": contact_name(&c), "content": content }))
        }
        "contact_status" => {
            let contact_id = required(a, "contact_id", "Contact")?;
            let c = contact(conn, uid, &contact_id)?;
            let status = required(a, "status", "Nouveau statut")?;
            if !STATUSES.contains(&status.as_str()) {
                return Err(format!("Statut inconnu : {status}"));
            }
            let from = get_str(&c, "status").unwrap_or_default();
            if from == status {
                return Err(format!("{} a déjà ce statut", contact_name(&c)));
            }
            Ok(json!({ "type": kind, "contactId": contact_id, "contactName": contact_name(&c), "status": status, "fromStatus": from }))
        }
        "task_done" => {
            let task_id = required(a, "task_id", "Tâche")?;
            let t = row(
                conn,
                "SELECT t.*, c.firstName, c.lastName, c.company FROM task t JOIN contact c ON c.id = t.contactId WHERE t.id = ? AND t.userId = ?",
                [&task_id, uid],
            )?
            .ok_or_else(|| format!("Tâche introuvable : {task_id}"))?;
            if get_str(&t, "status").as_deref() == Some("DONE") {
                return Err("Cette tâche est déjà faite".into());
            }
            Ok(json!({ "type": kind, "taskId": task_id, "title": t["title"], "contactId": t["contactId"], "contactName": contact_name(&t) }))
        }
        "" => Err("Type d'action manquant".into()),
        other => Err(format!("Type d'action non pris en charge : {other}")),
    }
}

/// Outil `propose_actions` : vérifie tout, n'écrit rien, renvoie la carte.
pub fn propose(conn: &Connection, uid: &str, input: &Value) -> R<(Value, Value)> {
    let list = input["actions"].as_array().filter(|l| !l.is_empty()).ok_or("Aucune action proposée")?;
    if list.len() > MAX_ACTIONS {
        return Err(format!("{MAX_ACTIONS} actions au plus par proposition"));
    }
    let mut actions = Vec::new();
    for (i, a) in list.iter().enumerate() {
        actions.push(normalize(conn, uid, a).map_err(|e| format!("Action {} : {e}", i + 1))?);
    }
    let duplicates = actions.iter().filter(|a| a["duplicate"] == true).count();
    let title = field(input, "title").map(|t| t.chars().take(120).collect::<String>());
    let widget = json!({ "type": "actions", "proposalId": new_id(), "title": title, "actions": actions });
    let mut result = json!({
        "affiché": true,
        "statut": "en attente de validation : rien n'est encore fait",
        "actions": actions.len(),
    });
    if duplicates > 0 {
        result["doublons"] = json!(format!("{duplicates} rappel(s) existent déjà à la même date (décochés dans la carte)"));
    }
    Ok((result, widget))
}

/// Écrit une action déjà normalisée (dans une transaction ouverte).
fn apply(conn: &Connection, uid: &str, a: &Value) -> R<()> {
    let ts = now();
    match a["type"].as_str().unwrap_or("") {
        "reminder" => {
            let date = parse_date(a["date"].as_str().unwrap_or(""))?;
            exec(
                conn,
                "INSERT INTO calendar_reminder (id, title, description, date, userId, createdAt, updatedAt) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![new_id(), a["title"].as_str(), a["description"].as_str(), date, uid, ts],
            )?;
        }
        "task" => {
            let data = json!({ "title": a["title"], "description": a["description"], "dueDate": a["dueDate"] });
            crate::tasks::insert_task(conn, uid, a["contactId"].as_str().unwrap_or(""), &data)?;
        }
        "note" => {
            exec(
                conn,
                "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'NOTE', ?2, ?3, ?4, ?5)",
                params![new_id(), a["content"].as_str(), a["contactId"].as_str(), uid, ts],
            )?;
        }
        "contact_status" => {
            let id = a["contactId"].as_str().unwrap_or("");
            exec(conn, "UPDATE contact SET status = ?1, updatedAt = ?2 WHERE id = ?3 AND userId = ?4", params![a["status"].as_str(), ts, id, uid])?;
            exec(
                conn,
                "INSERT INTO contact_event (id, type, fromStatus, toStatus, contactId, userId, createdAt) VALUES (?1, 'STATUS_CHANGE', ?2, ?3, ?4, ?5, ?6)",
                params![new_id(), a["fromStatus"].as_str(), a["status"].as_str(), id, uid, ts],
            )?;
        }
        "task_done" => crate::tasks::set_done(conn, uid, a["taskId"].as_str().unwrap_or(""), true)?,
        _ => return Err("Action inconnue".into()),
    }
    Ok(())
}

/// Revérifie puis écrit les actions validées, toutes ou aucune.
pub(crate) fn apply_all(conn: &mut Connection, actions: &[Value]) -> R<usize> {
    let uid = user_id(conn)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    for (i, a) in actions.iter().enumerate() {
        // Les données ont pu changer depuis la proposition : on revérifie à partir
        // des valeurs affichées (clés de l'interface remises au format de l'outil).
        let input = json!({
            "type": a["type"], "title": a["title"], "date": a["date"], "due_date": a["dueDate"],
            "description": a["description"], "contact_id": a["contactId"], "content": a["content"],
            "status": a["status"], "task_id": a["taskId"],
        });
        let checked = normalize(&tx, &uid, &input).map_err(|e| format!("Action {} : {e}", i + 1))?;
        apply(&tx, &uid, &checked).map_err(|e| format!("Action {} : {e}", i + 1))?;
    }
    tx.commit().s()?;
    Ok(actions.len())
}

/// Clic sur « Valider » dans la carte : seules les actions cochées arrivent ici.
#[tauri::command(async)]
pub fn assistant_apply_actions(state: State<'_, AppState>, actions: Vec<Value>) -> R<usize> {
    if actions.is_empty() || actions.len() > MAX_ACTIONS {
        return Err("Aucune action à faire".into());
    }
    let mut conn = lock(&state)?;
    apply_all(&mut conn, &actions)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (TestDb, Connection, String, String) {
        let (db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let cid = new_id();
        exec(
            &conn,
            "INSERT INTO contact (id, type, firstName, lastName, status, userId, createdAt, updatedAt) VALUES (?1, 'INDIVIDUAL', 'Jean', 'Dupont', 'PROSPECT', ?2, ?3, ?3)",
            params![cid, uid, now()],
        )
        .unwrap();
        (db, conn, uid, cid)
    }

    fn count(conn: &Connection, sql: &str) -> i64 {
        conn.query_row(sql, [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn propose_writes_nothing_and_flags_duplicates() {
        let (_db, conn, uid, _) = setup();
        exec(
            &conn,
            "INSERT INTO calendar_reminder (id, title, date, userId, createdAt, updatedAt) VALUES ('r1', 'URSSAF T4 2026', '2027-02-01T00:00:00.000Z', ?1, ?2, ?2)",
            params![uid, now()],
        )
        .unwrap();
        let input = json!({ "title": "Rappels URSSAF", "actions": [
            { "type": "reminder", "title": "URSSAF T4 2026", "date": "2027-02-01" },
            { "type": "reminder", "title": "URSSAF T1 2027", "date": "2027-04-30", "description": "Déclarer et payer" },
        ]});
        let (result, widget) = propose(&conn, &uid, &input).unwrap();
        assert_eq!(widget["type"], "actions");
        assert_eq!(widget["actions"][0]["duplicate"], true);
        assert_eq!(widget["actions"][1]["duplicate"], false);
        assert!(result["doublons"].is_string());
        let n: i64 = conn.query_row("SELECT COUNT(*) FROM calendar_reminder", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn propose_rejects_bad_input() {
        let (_db, conn, uid, _) = setup();
        assert!(propose(&conn, &uid, &json!({ "actions": [] })).is_err());
        let bad_date = propose(&conn, &uid, &json!({ "actions": [{ "type": "reminder", "title": "x", "date": "1er février" }] }));
        assert!(bad_date.unwrap_err().starts_with("Action 1 : Date invalide"));
        assert!(propose(&conn, &uid, &json!({ "actions": [{ "type": "note", "contact_id": "nope", "content": "x" }] })).is_err());
        assert!(propose(&conn, &uid, &json!({ "actions": [{ "type": "delete_invoice" }] })).is_err());
    }

    #[test]
    fn apply_writes_everything_or_nothing() {
        let (_db, mut conn, uid, cid) = setup();
        let (_, widget) = propose(
            &conn,
            &uid,
            &json!({ "actions": [
                { "type": "reminder", "title": "URSSAF T1 2027", "date": "2027-04-30" },
                { "type": "task", "contact_id": cid, "title": "Relancer le devis", "due_date": "2027-01-10" },
                { "type": "note", "contact_id": cid, "content": "Préfère être appelé le matin" },
                { "type": "contact_status", "contact_id": cid, "status": "CLIENT" },
            ]}),
        )
        .unwrap();
        let actions = widget["actions"].as_array().unwrap().clone();
        assert_eq!(actions[1]["contactName"], "Jean Dupont");

        // Une action devenue invalide annule tout le lot.
        let mut broken = actions.clone();
        broken.push(json!({ "type": "task_done", "taskId": "inconnue" }));
        assert!(apply_all(&mut conn, &broken).is_err());
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM calendar_reminder"), 0);

        assert_eq!(apply_all(&mut conn, &actions).unwrap(), 4);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM calendar_reminder WHERE date = '2027-04-30T00:00:00.000Z'"), 1);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM task WHERE title = 'Relancer le devis' AND status = 'TODO'"), 1);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM contact_event WHERE type = 'NOTE'"), 1);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM contact WHERE status = 'CLIENT'"), 1);
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM contact_event WHERE type = 'STATUS_CHANGE' AND fromStatus = 'PROSPECT'"), 1);

        let task: String = conn.query_row("SELECT id FROM task", [], |r| r.get(0)).unwrap();
        let (_, w) = propose(&conn, &uid, &json!({ "actions": [{ "type": "task_done", "task_id": task }] })).unwrap();
        assert_eq!(w["actions"][0]["title"], "Relancer le devis");
        apply_all(&mut conn, w["actions"].as_array().unwrap()).unwrap();
        assert_eq!(count(&conn, "SELECT COUNT(*) FROM task WHERE status = 'DONE'"), 1);
    }
}
