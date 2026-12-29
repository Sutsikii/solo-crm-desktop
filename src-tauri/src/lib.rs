mod admin;
mod assistant;
mod backup;
mod billing;
mod board;
mod config;
mod secrets;
mod contacts;
mod db;
mod declarations;
mod inbox;
mod mail;
mod misc;
mod numbering;
mod paperless;
mod paperless_search;
mod quotes;
mod receipts;
mod expenses;
mod recurring;
mod sirene;
mod specs;
mod tasks;
mod urssaf;
mod vat;

use std::sync::Mutex;

use tauri::Manager;

/// Modèle du fichier de configuration créé au premier lancement.
const ENV_TEMPLATE: &str = "# Configuration de Solo CRM (application de bureau).
# Ce fichier est lu au démarrage : redémarrer l'application après modification.

# Compte du CRM utilisé par l'application (facultatif : par défaut le premier administrateur)
CRM_USER_EMAIL=

# Gmail SMTP/IMAP (envoi des factures/devis, synchro des e-mails reçus).
# Mot de passe d'application Google : myaccount.google.com/apppasswords
# Au lancement suivant, le mot de passe est déplacé dans le coffre
# du système et effacé de ce fichier.
GMAIL_USER=
GMAIL_APP_PASSWORD=
GMAIL_FROM_NAME=
# GMAIL_DAILY_LIMIT=500
# Synchro des e-mails reçus, en minutes (0 = désactivée)
# MAIL_SYNC_INTERVAL_MINUTES=10

# Sauvegarde quotidienne de la base (30 conservées). Par défaut :
# OneDrive\\Solo CRM\\Sauvegardes (Windows), sinon le sous-dossier backups.
# CRM_BACKUP_DIR=

# Assistant Claude (Paramètres > Assistant). La clé API est rangée dans le
# coffre du système, comme le mot de passe Gmail.
ANTHROPIC_API_KEY=
# ASSISTANT_MODEL=claude-opus-5-5
# Mode : claude-code (abonnement Claude via Claude Code installé), antigravity
# (Gemini via la CLI Antigravity de Google installée) ou api
# ASSISTANT_MODE=claude-code

# Paperless-ngx (Paramètres > Paperless) : adresse sur le réseau local, ex.
# http://192.168.1.50:8000. Le jeton d'API est rangé dans le coffre du système.
# PAPERLESS_URL=
PAPERLESS_TOKEN=
";

/// Charge `crm.env` du dossier de données (sans écraser l'environnement existant).
fn load_config(dir: &std::path::Path) {
    let path = dir.join("crm.env");
    if !path.exists() {
        let _ = std::fs::write(&path, ENV_TEMPLATE);
    }
    let _ = dotenvy::from_path(&path);
    secrets::load(&path);
}

/// Mode serveur MCP (`--mcp-server <dossier>`), lancé par Claude Code pour
/// l'assistant en mode abonnement. Renvoie `Some(code de sortie)` si l'exécutable
/// a été lancé dans ce mode, `None` sinon (lancement normal de l'application).
pub fn run_mcp_server_from_args() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != assistant::mcp::FLAG {
        return None;
    }
    let dir = args.next()?;
    Some(assistant::mcp::serve(std::path::PathBuf::from(dir)))
}

/// Coupe le remplissage automatique de WebView2 (Windows). Sinon il propose,
/// dans n'importe quel champ dont la note d'activité, des valeurs déjà saisies
/// ailleurs (prénom, nom…) et Entrée remplace le texte tapé par la suggestion.
#[cfg(windows)]
fn disable_autofill(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings4;
        use windows::core::Interface;
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let Ok(settings) = core.Settings() else { return };
        if let Ok(settings) = settings.cast::<ICoreWebView2Settings4>() {
            let _ = settings.SetIsGeneralAutofillEnabled(false);
            let _ = settings.SetIsPasswordAutosaveEnabled(false);
        }
    });
}

#[cfg(not(windows))]
fn disable_autofill(_window: &tauri::WebviewWindow) {}

/// Ouvre un dossier dans le gestionnaire de fichiers du système.
pub(crate) fn open_folder(dir: &std::path::Path) -> db::R<()> {
    #[cfg(windows)]
    std::process::Command::new("explorer").arg(dir).spawn().map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    tauri_plugin_opener::open_path(dir, None::<&str>).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Pilote NVIDIA propriétaire sous Linux : WebKitGTK peut afficher une fenêtre
    // vide avec son rendu DMA-BUF. Réglable en définissant soi-même la variable.
    #[cfg(target_os = "linux")]
    if std::path::Path::new("/proc/driver/nvidia/version").exists() && std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    tauri::Builder::default()
        // Une seule instance : relancer l'application ramène la fenêtre déjà
        // ouverte au premier plan au lieu d'ouvrir une deuxième copie (deux
        // instances écriraient en même temps dans la même base SQLite).
        // Doit rester le premier plugin enregistré.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        // Journal : fichier solo-crm.log dans le dossier de journaux du système
        // (5 fichiers de 2 Mo au plus), plus la console en développement.
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(5))
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // CRM_DATA_DIR permet de pointer vers un autre dossier (tests, plusieurs bases).
            let dir = match std::env::var("CRM_DATA_DIR") {
                Ok(d) if !d.trim().is_empty() => std::path::PathBuf::from(d),
                _ => app.path().app_data_dir()?,
            };
            std::fs::create_dir_all(dir.join("files"))?;
            load_config(&dir);
            let conn = db::open(&dir.join("crm.db")).map_err(|e| format!("Base de données : {e}"))?;
            let _ = billing::refresh_overdue(&conn);
            let _ = quotes::refresh_expired_quotes(&conn);
            app.manage(db::AppState { db: Mutex::new(conn), dir, inbox_lock: Mutex::new(()) });
            inbox::start_background_sync(app.handle().clone());
            backup::start_auto_backup(app.handle().clone());
            paperless::start_worker(app.handle().clone());
            if let Some(window) = app.get_webview_window("main") {
                disable_autofill(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // Compte, sauvegardes, fichiers, signalements
            admin::get_session,
            admin::is_admin,
            admin::db_export,
            admin::db_import,
            admin::get_export_data,
            admin::save_file,
            // TVA
            vat::suggest_vat,
            // Contacts
            contacts::create_contact,
            contacts::get_recent_contacts,
            contacts::get_contact_by_id,
            contacts::load_more_contact_events,
            contacts::get_all_contacts,
            contacts::update_contact,
            contacts::add_contact_note,
            contacts::delete_contact_event,
            contacts::delete_contact,
            sirene::lookup_siren,
            // Factures et devis
            billing::get_all_invoices,
            billing::get_contact_invoices,
            billing::get_invoice_for_viewer,
            billing::create_invoice,
            billing::update_invoice,
            billing::get_invoice_with_lines,
            billing::create_invoice_duplicate,
            billing::get_document_email_data,
            billing::mark_invoice_paid,
            billing::update_invoice_payment,
            billing::set_invoice_status,
            billing::get_revenue_summary,
            billing::get_receivables,
            billing::delete_invoice,
            recurring::get_recurring_invoices,
            recurring::get_recurring_drafts,
            recurring::get_due_recurring_invoices,
            recurring::save_recurring_invoice,
            recurring::set_recurring_invoice_paused,
            recurring::delete_recurring_invoice,
            recurring::create_recurring_draft,
            quotes::get_all_quotes,
            quotes::get_contact_quotes,
            quotes::get_quote_for_viewer,
            quotes::create_quote,
            quotes::update_quote,
            quotes::delete_quote,
            quotes::convert_quote_to_invoice,
            quotes::set_quote_status,
            quotes::duplicate_quote,
            quotes::get_pending_quotes,
            billing::create_credit_note,
            backup::get_backup_info,
            backup::backup_now,
            backup::restore_backup,
            backup::open_backup_dir,
            backup::open_log_dir,
            // Configuration (page Paramètres)
            config::get_app_config,
            config::save_app_config,
            config::open_data_dir,
            paperless::paperless_pending,
            paperless::paperless_submit,
            paperless::paperless_report_error,
            paperless::paperless_status,
            paperless::paperless_test,
            paperless::paperless_sync_now,
            paperless::paperless_resolve_deletions,
            paperless_search::paperless_enabled,
            paperless_search::paperless_facets,
            paperless_search::paperless_search,
            paperless_search::paperless_thumbnail,
            paperless_search::paperless_file,
            paperless_search::paperless_upload,
            paperless_search::paperless_task_status,
            paperless_search::paperless_document,
            paperless_search::paperless_delete,
            // Assistant Claude
            assistant::assistant_chat,
            assistant::assistant_cancel,
            assistant::assistant_test_key,
            assistant::assistant_status,
            assistant::actions::assistant_apply_actions,
            assistant::cli::assistant_chat_cli,
            assistant::cli::assistant_cli_status,
            assistant::cli::assistant_cli_install,
            assistant::cli::assistant_cli_login,
            assistant::cli::assistant_cli_login_code,
            assistant::cli::assistant_cli_login_cancel,
            assistant::agy::assistant_chat_agy,
            assistant::agy::assistant_agy_status,
            assistant::agy::assistant_agy_install,
            assistant::agy::assistant_agy_login,
            // Catalogue, paramètres, fiscal, calendrier, recherche, activité
            misc::get_all_products,
            misc::create_product,
            misc::update_product,
            misc::delete_product,
            misc::get_company_settings,
            misc::upsert_company_settings,
            misc::get_fiscal_settings,
            misc::upsert_fiscal_settings,
            misc::get_paid_invoice_entries,
            declarations::get_urssaf_declarations,
            declarations::save_urssaf_declaration,
            declarations::delete_urssaf_declaration,
            receipts::get_receipts_book,
            receipts::add_external_receipts,
            receipts::update_external_receipt,
            receipts::delete_external_receipt,
            // Dépenses (registre des achats)
            expenses::get_expense_book,
            expenses::add_expenses,
            expenses::update_expense,
            expenses::delete_expense,
            expenses::attach_expense_document,
            expenses::read_expense_document,
            expenses::remove_expense_document,
            misc::get_available_years,
            misc::get_yearly_totals,
            misc::get_calendar_events,
            misc::create_reminder,
            misc::delete_reminder,
            misc::global_search,
            misc::get_recent_activity,
            tasks::get_contact_tasks,
            tasks::get_open_tasks,
            tasks::create_task,
            tasks::update_task,
            tasks::set_task_done,
            tasks::delete_task,
            // Tableau d'idées
            board::get_board,
            board::get_contact_projects,
            board::create_board_card,
            board::update_board_card,
            board::move_board_card,
            board::set_board_card_archived,
            board::delete_board_card,
            board::save_board_column,
            board::reorder_board_columns,
            board::delete_board_column,
            board::save_board_project,
            board::set_board_project_archived,
            board::delete_board_project,
            // Cahiers des charges et documents
            specs::get_contact_specifications,
            specs::get_linked_specifications,
            specs::get_specification_for_editor,
            specs::create_specification,
            specs::update_specification_content,
            specs::update_specification_details,
            specs::delete_specification,
            specs::get_specification_pdf_data,
            specs::get_contact_documents,
            specs::get_document_for_viewer,
            specs::read_document,
            specs::upload_document,
            specs::delete_contact_document,
            // E-mails
            mail::get_mail_sender,
            mail::send_test_email,
            mail::send_document_email,
            mail::get_contact_recipient,
            mail::save_email_draft,
            mail::delete_email_draft,
            mail::send_custom_email,
            mail::get_email_quota,
            mail::get_email_logs,
            mail::get_contact_emails,
            mail::get_contact_received_emails,
            mail::get_all_received_emails,
            mail::get_received_email_html,
            mail::sync_contact_inbox,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Solo CRM");
}
