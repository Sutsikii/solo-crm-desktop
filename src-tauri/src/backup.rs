//! Sauvegarde automatique de la base : une copie par jour (au démarrage, puis
//! toutes les 6 h si l'app reste ouverte), les 30 dernières sont conservées.
//! Les documents des contacts (files/) sont recopiés à côté au fil de l'eau.
//! Chaque copie se restaure depuis l'app (restore_backup), après sauvegarde de
//! la base en cours : une restauration se défait en restaurant cette copie-là.
//!
//! Dossier : CRM_BACKUP_DIR (crm.env), sinon OneDrive\Solo CRM\Sauvegardes,
//! sinon <dossier de données>\backups.

use std::path::{Path, PathBuf};
use std::time::Duration;

use chrono::Local;
use serde_json::{json, Value};
use tauri::{Manager, State};

use crate::db::*;
use crate::mail::env;

const KEEP: usize = 30;

pub fn backup_dir(data_dir: &Path) -> PathBuf {
    if let Some(dir) = env("CRM_BACKUP_DIR") {
        return PathBuf::from(dir);
    }
    if let Some(onedrive) = env("OneDrive").map(PathBuf::from).filter(|p| p.is_dir()) {
        let dir = onedrive.join("Solo CRM");
        // Ancien nom de l'app : on déplace le dossier existant une fois.
        let legacy = onedrive.join("Next CRM");
        if !dir.exists() && legacy.is_dir() {
            let _ = std::fs::rename(&legacy, &dir);
        }
        return dir.join("Sauvegardes");
    }
    data_dir.join("backups")
}

/// Sauvegardes existantes, la plus récente en premier.
fn list_backups(dir: &Path) -> Vec<PathBuf> {
    let mut list: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|it| {
            it.filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| {
                    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    name.starts_with("crm-") && name.ends_with(".db")
                })
                .collect()
        })
        .unwrap_or_default();
    // crm-AAAA-MM-JJ[-HHMMSS] : l'ordre alphabétique est chronologique, sans
    // l'extension (« . » passe après « - » : la copie du matin semblait la dernière).
    list.sort_by_key(|p| p.file_stem().map(|n| n.to_os_string()));
    list.reverse();
    list
}

/// Copie récursive des fichiers absents de la destination (les clés de
/// documents sont uniques et jamais réécrites).
fn mirror_files(from: &Path, to: &Path) -> std::io::Result<()> {
    if !from.is_dir() {
        return Ok(());
    }
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            mirror_files(&entry.path(), &target)?;
        } else if !target.exists() {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// Fait la sauvegarde du jour si elle n'existe pas encore (ou toujours si
/// `force`). Renvoie le chemin créé, ou None si rien n'était à faire.
pub fn run_backup(state: &AppState, force: bool) -> R<Option<PathBuf>> {
    let dir = backup_dir(&state.dir);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Dossier de sauvegarde {} : {e}", dir.display()))?;
    let now = Local::now();
    let today = format!("crm-{}", now.format("%Y-%m-%d"));
    if !force && list_backups(&dir).iter().any(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with(&today))) {
        return Ok(None);
    }
    let name = if force { format!("{today}-{}.db", now.format("%H%M%S")) } else { format!("{today}.db") };
    let target = dir.join(&name);
    let tmp = dir.join(format!("{name}.tmp"));
    let _ = std::fs::remove_file(&tmp);
    {
        // VACUUM INTO : copie cohérente et compacte, même avec le journal WAL.
        let conn = lock(state)?;
        conn.execute("VACUUM INTO ?1", [tmp.to_string_lossy()]).s()?;
    }
    std::fs::rename(&tmp, &target).s()?;

    for old in list_backups(&dir).into_iter().skip(KEEP) {
        let _ = std::fs::remove_file(old);
    }
    if let Err(e) = mirror_files(&state.files_dir(), &dir.join("files")) {
        log::warn!("[backup] copie des documents incomplète : {e}");
    }
    Ok(Some(target))
}

pub fn start_auto_backup(handle: tauri::AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(5));
        loop {
            let state = handle.state::<AppState>();
            match run_backup(&state, false) {
                Ok(Some(p)) => log::info!("[backup] {}", p.display()),
                Ok(None) => {}
                Err(e) => log::error!("[backup] échec : {e}"),
            }
            std::thread::sleep(Duration::from_secs(6 * 3600));
        }
    });
}

fn describe(p: &PathBuf) -> Value {
    let meta = std::fs::metadata(p).ok();
    let modified = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .map(|t| iso(chrono::DateTime::<chrono::Utc>::from(t)));
    json!({
        "name": p.file_name().and_then(|n| n.to_str()),
        "date": modified,
        "size": meta.map(|m| m.len()),
    })
}

fn info(state: &AppState) -> Value {
    let dir = backup_dir(&state.dir);
    let list = list_backups(&dir);
    json!({
        "dir": dir.to_string_lossy(),
        "count": list.len(),
        "keep": KEEP,
        "last": list.first().map(describe),
        "backups": list.iter().map(describe).collect::<Vec<_>>(),
    })
}

// ── Restauration ────────────────────────────────────────────────────────────

/// Remplace toute la base par la sauvegarde `name` (l'une de celles de la liste).
/// Tout est préparé et vérifié sur une copie de travail : une sauvegarde
/// illisible ou trop récente laisse la base actuelle intacte.
pub fn restore(state: &AppState, name: &str) -> R<()> {
    let dir = backup_dir(&state.dir);
    let source = list_backups(&dir)
        .into_iter()
        .find(|p| p.file_name().and_then(|n| n.to_str()) == Some(name))
        .ok_or("Sauvegarde introuvable")?;
    // Pas de synchro de la boîte mail pendant le remplacement.
    let _inbox = state.inbox_lock.lock().unwrap_or_else(|p| p.into_inner());
    let work = state.dir.join("restauration");
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).s()?;
    let result = restore_from(state, &source, &work, &dir);
    let _ = std::fs::remove_dir_all(&work);
    result
}

fn restore_from(state: &AppState, source: &Path, work: &Path, dir: &Path) -> R<()> {
    // Copiée avant la sauvegarde de sécurité : la rotation pourrait supprimer l'original.
    let copy = work.join("crm.db");
    std::fs::copy(source, &copy).map_err(|e| format!("Lecture de la sauvegarde impossible : {e}"))?;
    check_backup(&copy)?;
    // Amène une ancienne sauvegarde au schéma de cette version.
    let restored = open(&copy)?;
    run_backup(state, true).map_err(|e| format!("Restauration annulée, copie de la base actuelle impossible : {e}"))?;

    let mut live = lock(state)?;
    // L'état de la synchro Paperless décrit ce qui est sur le serveur aujourd'hui, pas au jour de la sauvegarde.
    let live_path = live.path().ok_or("Base actuelle introuvable")?.to_string();
    restored.execute("ATTACH DATABASE ?1 AS actuelle", [live_path]).s()?;
    restored
        .execute_batch(
            "BEGIN;
             DELETE FROM main.paperless_sync;
             INSERT INTO main.paperless_sync SELECT * FROM actuelle.paperless_sync;
             COMMIT;
             DETACH DATABASE actuelle;",
        )
        .s()?;
    // Remplacement en une transaction SQLite : interrompu, il est annulé.
    rusqlite::backup::Backup::new(&restored, &mut live)
        .s()?
        .run_to_completion(1000, Duration::from_millis(20), None)
        .map_err(|e| format!("Restauration échouée, base inchangée : {e}"))?;
    if let Err(e) = restore_documents(&live, &dir.join("files"), &state.files_dir()) {
        log::warn!("[backup] documents non restaurés : {e}");
    }
    Ok(())
}

/// Le fichier est une base Solo CRM en bon état.
fn check_backup(path: &Path) -> R<()> {
    const DAMAGED: &str = "Cette sauvegarde est illisible ou endommagée : la base actuelle n'a pas été modifiée.";
    let conn = rusqlite::Connection::open(path).s()?;
    let status: String = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0)).map_err(|_| DAMAGED.to_string())?;
    let tables: i64 = conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name IN ('user', 'contact', 'invoice')", [], |r| r.get(0))
        .map_err(|_| DAMAGED.to_string())?;
    if status != "ok" || tables != 3 {
        return Err(DAMAGED.into());
    }
    Ok(())
}

/// Recopie les documents de la base restaurée supprimés depuis du dossier de l'app.
fn restore_documents(conn: &rusqlite::Connection, from: &Path, to: &Path) -> R<()> {
    for doc in rows(conn, "SELECT key FROM contact_document UNION ALL SELECT documentKey FROM expense WHERE documentKey IS NOT NULL", [])? {
        let key = PathBuf::from(get_str(&doc, "key").unwrap_or_default());
        // Clé = chemin relatif simple : rien ne sort du dossier des documents.
        if !key.components().all(|c| matches!(c, std::path::Component::Normal(_))) {
            continue;
        }
        let (source, target) = (from.join(&key), to.join(&key));
        if source.is_file() && !target.exists() {
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).s()?;
            }
            std::fs::copy(&source, &target).s()?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn restore_backup(state: State<'_, AppState>, name: String) -> R<()> {
    restore(&state, &name)?;
    log::info!("[backup] base restaurée depuis {name}");
    crate::paperless::nudge();
    Ok(())
}

#[tauri::command(async)]
pub fn get_backup_info(state: State<'_, AppState>) -> R<Value> {
    Ok(info(&state))
}

#[tauri::command(async)]
pub fn backup_now(state: State<'_, AppState>) -> R<Value> {
    run_backup(&state, true)?;
    Ok(info(&state))
}

#[tauri::command(async)]
pub fn open_backup_dir(state: State<'_, AppState>) -> R<()> {
    let dir = backup_dir(&state.dir);
    std::fs::create_dir_all(&dir).s()?;
    std::process::Command::new("explorer").arg(&dir).spawn().s()?;
    Ok(())
}

/// Ouvre le dossier du journal de l'application dans l'explorateur.
#[tauri::command(async)]
pub fn open_log_dir(app: tauri::AppHandle) -> R<()> {
    let dir = app.path().app_log_dir().s()?;
    std::fs::create_dir_all(&dir).s()?;
    std::process::Command::new("explorer").arg(&dir).spawn().s()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Un seul test : CRM_BACKUP_DIR est commun à tout le processus.
    #[test]
    fn daily_backup_restore_then_rotation() {
        let root = std::env::temp_dir().join(format!("crm-backup-test-{}", new_id()));
        let data = root.join("data");
        std::fs::create_dir_all(data.join("files").join("c1")).unwrap();
        std::fs::write(data.join("files").join("c1").join("doc.pdf"), b"pdf").unwrap();
        let ticket = data.join("files").join("expenses").join("t.pdf");
        std::fs::create_dir_all(ticket.parent().unwrap()).unwrap();
        std::fs::write(&ticket, b"pdf").unwrap();
        let backups = root.join("backups");
        std::env::set_var("CRM_BACKUP_DIR", &backups);
        let conn = open(&data.join("crm.db")).unwrap();
        user_id(&conn).unwrap();
        let state = AppState { db: std::sync::Mutex::new(conn), dir: data.clone(), inbox_lock: std::sync::Mutex::new(()) };

        let first = run_backup(&state, false).unwrap().expect("sauvegarde du jour");
        assert!(first.exists());
        assert!(run_backup(&state, false).unwrap().is_none(), "une seule par jour");
        assert!(backups.join("files").join("c1").join("doc.pdf").exists());

        // La copie est une base valide qui contient l'utilisateur.
        let copy = rusqlite::Connection::open(&first).unwrap();
        let n: i64 = copy.query_row("SELECT COUNT(*) FROM \"user\"", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
        drop(copy);

        // Restauration : les données et les documents reviennent, l'état Paperless actuel est gardé.
        let day = first.file_name().unwrap().to_str().unwrap().to_string();
        {
            let conn = lock(&state).unwrap();
            let uid = user_id(&conn).unwrap();
            conn.execute_batch(&format!(
                "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', '{uid}', 'x', 'x');
                 INSERT INTO contact_document (id, name, key, size, contentType, contactId, userId, createdAt) VALUES ('d1', 'doc', 'c1/doc.pdf', 3, 'application/pdf', 'c1', '{uid}', 'x');
                 INSERT INTO expense (id, paidAt, supplier, label, amount, documentKey, userId, createdAt, updatedAt) VALUES ('e1', 'x', 'OVH', 'Domaine', 10, 'expenses/t.pdf', '{uid}', 'x', 'x');"
            ))
            .unwrap();
        }
        let count = |sql: &str| lock(&state).unwrap().query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
        let with_contact = run_backup(&state, true).unwrap().unwrap();
        assert_eq!(list_backups(&backups)[0], with_contact, "la plus récente d'abord");
        std::fs::rename(&with_contact, backups.join("crm-2026-01-02.db")).unwrap();
        lock(&state)
            .unwrap()
            .execute_batch(
                "DELETE FROM contact;
                 INSERT INTO paperless_sync (kind, sourceId, number, updatedAt) VALUES ('INVOICE', 'i1', 'FAC-2026-0001', 'x');",
            )
            .unwrap();
        std::fs::remove_file(data.join("files").join("c1").join("doc.pdf")).unwrap();
        std::fs::remove_file(&ticket).unwrap();
        let backups_before = list_backups(&backups).len();
        restore(&state, "crm-2026-01-02.db").unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM contact"), 1);
        assert_eq!(count("SELECT COUNT(*) FROM paperless_sync"), 1);
        assert_eq!(count("PRAGMA user_version"), latest_version());
        assert_eq!(count("PRAGMA foreign_keys"), 1);
        assert!(data.join("files").join("c1").join("doc.pdf").exists());
        assert!(ticket.exists(), "justificatif de dépense restauré");
        assert!(!data.join("restauration").exists());
        assert_eq!(list_backups(&backups).len(), backups_before + 1, "base remplacée sauvegardée d'abord");
        // La base restaurée reste utilisable, et relisible après réouverture.
        lock(&state).unwrap().execute("UPDATE contact SET company = 'Acme 2'", []).unwrap();
        let reopened = open(&data.join("crm.db")).unwrap();
        assert_eq!(reopened.query_row("SELECT company FROM contact", [], |r| r.get::<_, String>(0)).unwrap(), "Acme 2");
        drop(reopened);

        // Copie abîmée, base étrangère, version plus récente, nom hors liste : refusées, rien ne change.
        std::fs::write(backups.join("crm-2026-01-03.db"), b"pas une base").unwrap();
        rusqlite::Connection::open(backups.join("crm-2026-01-04.db")).unwrap().execute_batch("CREATE TABLE t (a);").unwrap();
        std::fs::copy(&first, backups.join("crm-2026-01-05.db")).unwrap();
        rusqlite::Connection::open(backups.join("crm-2026-01-05.db")).unwrap().execute_batch("PRAGMA user_version = 999;").unwrap();
        for bad in ["crm-2026-01-03.db", "crm-2026-01-04.db", "crm-2026-01-05.db", "../data/crm.db"] {
            assert!(restore(&state, bad).is_err(), "{bad}");
        }
        assert_eq!(count("SELECT COUNT(*) FROM contact"), 1);
        assert!(day.starts_with("crm-"));
        restore(&state, &day).unwrap();
        assert_eq!(count("SELECT COUNT(*) FROM contact"), 0);

        for i in 0..35 {
            std::fs::write(backups.join(format!("crm-2000-01-{:02}.db", i + 1)), b"x").unwrap();
        }
        run_backup(&state, true).unwrap();
        assert_eq!(list_backups(&backups).len(), KEEP);
        assert!(first.exists(), "les plus récentes sont gardées");
        drop(state);
        let _ = std::fs::remove_dir_all(&root);
    }
}
