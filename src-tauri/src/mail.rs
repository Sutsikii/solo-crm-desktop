//! E-mails : envoi via Gmail SMTP (lib/gmail.ts), journal, brouillons et
//! e-mails reçus (app/actions/mail.ts). Le HTML des messages est rendu côté
//! interface avec les mêmes gabarits React Email que l'app web.

use base64::Engine;
use lettre::message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Message, SmtpTransport, Transport};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

pub fn env(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.trim().is_empty())
}

pub fn gmail_daily_limit() -> i64 {
    env("GMAIL_DAILY_LIMIT").and_then(|v| v.parse().ok()).filter(|v| *v > 0).unwrap_or(500)
}

/// Expéditeur affiché au destinataire (utilisé à l'envoi et dans l'aperçu).
#[tauri::command(async)]
pub fn get_mail_sender() -> Value {
    json!({
        "name": env("GMAIL_FROM_NAME").unwrap_or_default(),
        "email": std::env::var("GMAIL_USER").unwrap_or_default(),
    })
}

/// Envoie le message et renvoie son Message-ID (sans chevrons), gardé dans le
/// journal pour ne pas réimporter ce mail depuis le dossier « Envoyés » de Gmail.
fn smtp_send(to: &str, subject: &str, html: &str, attachment: Option<(&str, Vec<u8>)>) -> R<String> {
    let (Some(user), Some(pass)) = (env("GMAIL_USER"), env("GMAIL_APP_PASSWORD")) else {
        return Err("Messagerie non configurée : ajoutez votre adresse Gmail et son mot de passe d'application dans Paramètres > Messagerie.".into());
    };
    let from = Mailbox::new(env("GMAIL_FROM_NAME"), user.parse().s()?);
    let domain = user.rsplit('@').next().unwrap_or("localhost").to_string();
    let message_id = format!("{}@{domain}", new_id());
    let builder = Message::builder()
        .from(from)
        .to(to.parse().s()?)
        .subject(subject)
        .message_id(Some(format!("<{message_id}>")));
    let html_part = SinglePart::builder().header(ContentType::TEXT_HTML).body(html.to_string());
    let message = match attachment {
        Some((filename, content)) => builder.multipart(
            MultiPart::mixed()
                .singlepart(html_part)
                .singlepart(Attachment::new(filename.to_string()).body(content, ContentType::parse("application/pdf").s()?)),
        ),
        None => builder.singlepart(html_part),
    }
    .s()?;
    let transport = SmtpTransport::relay("smtp.gmail.com").s()?.credentials(Credentials::new(user, pass)).build();
    transport.send(&message).s()?;
    Ok(message_id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttachmentInput {
    pub filename: String,
    /// Contenu en base64.
    pub content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendInput {
    pub kind: String,
    pub to: String,
    pub subject: String,
    pub html: String,
    pub body: Option<String>,
    pub contact_id: Option<String>,
    pub draft_log_id: Option<String>,
    pub attachment: Option<AttachmentInput>,
    /// Facture ou avoir : numéro imprimé sur le PDF joint (vérifié à l'émission).
    pub number: Option<String>,
}

/// `sendMailWithAttachment` : envoie puis journalise (SENT/FAILED), ou bascule
/// le brouillon en SENT s'il s'agit de l'envoi d'un brouillon.
pub fn send_and_log(state: &AppState, user_id: &str, input: &SendInput) -> R<()> {
    let result = deliver(input);
    log_send(&*lock(state)?, user_id, input, result)
}

fn deliver(input: &SendInput) -> R<String> {
    let attachment = match &input.attachment {
        Some(a) => Some((
            a.filename.as_str(),
            base64::engine::general_purpose::STANDARD.decode(&a.content).s()?,
        )),
        None => None,
    };
    smtp_send(&input.to, &input.subject, &input.html, attachment)
}

fn log_send(conn: &rusqlite::Connection, user_id: &str, input: &SendInput, result: R<String>) -> R<()> {
    match result {
        Ok(message_id) => {
            if let Some(draft) = &input.draft_log_id {
                exec(
                    conn,
                    "UPDATE email_log SET \"to\" = ?1, subject = ?2, html = ?3, body = ?4, status = 'SENT', error = NULL, createdAt = ?5, messageId = ?6
                     WHERE id = ?7 AND userId = ?8 AND status = 'DRAFT'",
                    params![input.to, input.subject, input.html, input.body, now(), message_id, draft, user_id],
                )?;
                return Ok(());
            }
            exec(
                conn,
                "INSERT INTO email_log (id, kind, \"to\", subject, html, body, status, messageId, contactId, userId, createdAt)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'SENT', ?7, ?8, ?9, ?10)",
                params![new_id(), input.kind, input.to, input.subject, input.html, input.body, message_id, input.contact_id, user_id, now()],
            )?;
            Ok(())
        }
        Err(err) => {
            if let Some(draft) = &input.draft_log_id {
                // le brouillon reste un brouillon : on note l'erreur pour pouvoir réessayer
                exec(
                    conn,
                    "UPDATE email_log SET error = ?1 WHERE id = ?2 AND userId = ?3 AND status = 'DRAFT'",
                    params![err, draft, user_id],
                )?;
                return Err(err);
            }
            exec(
                conn,
                "INSERT INTO email_log (id, kind, \"to\", subject, html, body, status, error, contactId, userId, createdAt)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'FAILED', ?7, ?8, ?9, ?10)",
                params![new_id(), input.kind, input.to, input.subject, input.html, input.body, err, input.contact_id, user_id, now()],
            )?;
            Err(err)
        }
    }
}

fn check_admin(conn: &rusqlite::Connection) -> R<String> {
    let user = current_user(conn)?;
    if get_str(&user, "role").as_deref() != Some("ADMIN") {
        return Err("Accès réservé aux administrateurs".into());
    }
    Ok(get_str(&user, "id").unwrap_or_default())
}

/// E-mail de test (admin) ou envoi d'essai à soi-même (`[Test] …`).
#[tauri::command(async)]
pub fn send_test_email(state: State<'_, AppState>, input: SendInput, admin_only: bool) -> R<String> {
    let user = {
        let conn = lock(&state)?;
        if admin_only {
            check_admin(&conn)?;
        }
        current_user(&conn)?
    };
    let uid = get_str(&user, "id").unwrap_or_default();
    let mut input = input;
    if input.to.is_empty() {
        input.to = get_str(&user, "email").unwrap_or_default();
    }
    input.kind = "TEST".into();
    input.contact_id = None;
    send_and_log(&state, &uid, &input)?;
    Ok(input.to)
}

/// Envoi d'une facture ou d'un devis : e-mail + PDF Factur-X, puis BROUILLON →
/// ENVOYÉ et événement EMAIL_SENT sur le contact. `reminder` : relance d'une
/// facture impayée (statut inchangé, compteur de relances incrémenté).
/// Une facture qui n'a pas encore de numéro définitif est émise en même temps
/// qu'elle part (numbering::issue_and_send).
#[tauri::command(async)]
pub fn send_document_email(
    state: State<'_, AppState>,
    doc_kind: String,
    id: String,
    input: SendInput,
    reminder: Option<bool>,
) -> R<()> {
    let is_invoice = doc_kind == "invoice";
    let reminder = reminder == Some(true);
    let (uid, contact_id, mut number, email, reminder_no, to_issue) = {
        let conn = lock(&state)?;
        let uid = user_id(&conn)?;
        if is_invoice {
            crate::billing::refresh_overdue(&conn)?;
        } else {
            crate::quotes::refresh_expired_quotes(&conn)?;
        }
        let table = if is_invoice { "invoice" } else { "quote" };
        let doc = row(&conn, &format!("SELECT * FROM {table} WHERE id = ? AND userId = ?"), [&id, &uid])?
            .ok_or(if is_invoice { "Facture introuvable" } else { "Devis introuvable" })?;
        if reminder && is_invoice && !matches!(get_str(&doc, "status").as_deref(), Some("SENT") | Some("OVERDUE")) {
            return Err("Seule une facture envoyée et non payée peut être relancée".into());
        }
        if reminder && !is_invoice && get_str(&doc, "status").as_deref() != Some("SENT") {
            return Err("Seul un devis envoyé, en attente de réponse, peut être relancé".into());
        }
        let contact_id = get_str(&doc, "contactId").unwrap_or_default();
        let email: String = conn
            .query_row("SELECT email FROM contact WHERE id = ?", [&contact_id], |r| r.get::<_, Option<String>>(0))
            .s()?
            .filter(|e| !e.is_empty())
            .ok_or("Le contact n'a pas d'adresse e-mail")?;
        let reminder_no = doc.get("reminderCount").and_then(|v| v.as_i64()).unwrap_or(0) + 1;
        (uid, contact_id, get_str(&doc, "number").unwrap_or_default(), email, reminder_no, is_invoice && crate::numbering::awaits_number(&doc))
    };
    let mut input = input;
    input.kind = if reminder {
        "REMINDER".into()
    } else if is_invoice {
        "INVOICE".into()
    } else {
        "QUOTE".into()
    };
    input.contact_id = Some(contact_id.clone());
    if to_issue {
        // La base reste verrouillée pendant l'envoi : le numéro ne peut pas être pris entre-temps.
        let mut conn = lock(&state)?;
        let (issued, sent) =
            crate::numbering::issue_and_send(&mut conn, &uid, &id, input.number.as_deref(), || deliver(&input))?;
        log_send(&conn, &uid, &input, sent)?;
        number = issued;
        crate::paperless::nudge();
    } else {
        send_and_log(&state, &uid, &input)?;
    }

    let conn = lock(&state)?;
    let ts = now();
    let table = if is_invoice { "invoice" } else { "quote" };
    let content = if reminder {
        exec(
            &conn,
            &format!("UPDATE {table} SET reminderCount = ?1, lastReminderAt = ?2, updatedAt = ?2 WHERE id = ?3"),
            params![reminder_no, ts, id],
        )?;
        if is_invoice {
            format!("Relance n°{reminder_no} de la facture {number} envoyée par e-mail à {email}")
        } else {
            format!("Relance n°{reminder_no} du devis {number} envoyée par e-mail à {email}")
        }
    } else {
        if !is_invoice {
            exec(
                &conn,
                "UPDATE quote SET status = 'SENT', sentAt = COALESCE(sentAt, ?1), updatedAt = ?1 WHERE id = ?2 AND status = 'DRAFT'",
                params![ts, id],
            )?;
        }
        if is_invoice {
            format!("Facture {number} envoyée par e-mail à {email}")
        } else {
            format!("Devis {number} envoyé par e-mail à {email}")
        }
    };
    exec(
        &conn,
        "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'EMAIL_SENT', ?2, ?3, ?4, ?5)",
        params![new_id(), content, contact_id, uid, ts],
    )?;
    Ok(())
}

fn owned_contact(conn: &rusqlite::Connection, contact_id: &str) -> R<(String, String)> {
    let uid = user_id(conn)?;
    let c = row(conn, "SELECT id, email FROM contact WHERE id = ? AND userId = ?", [contact_id, &uid])?
        .ok_or("Contact introuvable")?;
    let email = get_str(&c, "email").filter(|e| !e.is_empty()).ok_or("Le contact n'a pas d'adresse e-mail")?;
    Ok((uid, email))
}

/// Adresse du contact (destinataire d'un message libre), après contrôle.
#[tauri::command(async)]
pub fn get_contact_recipient(state: State<'_, AppState>, contact_id: String) -> R<String> {
    let conn = lock(&state)?;
    Ok(owned_contact(&conn, &contact_id)?.1)
}

#[tauri::command(async)]
pub fn save_email_draft(
    state: State<'_, AppState>,
    contact_id: String,
    subject: String,
    body: String,
    html: String,
    draft_id: Option<String>,
) -> R<()> {
    let conn = lock(&state)?;
    let (uid, email) = owned_contact(&conn, &contact_id)?;
    if subject.is_empty() && body.is_empty() {
        return Err("Le brouillon est vide".into());
    }
    match draft_id {
        Some(draft) => {
            let n = exec(
                &conn,
                "UPDATE email_log SET \"to\" = ?1, subject = ?2, body = ?3, html = ?4
                 WHERE id = ?5 AND userId = ?6 AND contactId = ?7 AND status = 'DRAFT'",
                params![email, subject, body, html, draft, uid, contact_id],
            )?;
            if n == 0 {
                return Err("Brouillon introuvable".into());
            }
        }
        None => {
            exec(
                &conn,
                "INSERT INTO email_log (id, kind, \"to\", subject, html, body, status, contactId, userId, createdAt)
                 VALUES (?1, 'CUSTOM', ?2, ?3, ?4, ?5, 'DRAFT', ?6, ?7, ?8)",
                params![new_id(), email, subject, html, body, contact_id, uid, now()],
            )?;
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn delete_email_draft(state: State<'_, AppState>, contact_id: String, draft_id: String) -> R<()> {
    let conn = lock(&state)?;
    let (uid, _) = owned_contact(&conn, &contact_id)?;
    exec(
        &conn,
        "DELETE FROM email_log WHERE id = ? AND userId = ? AND contactId = ? AND status = 'DRAFT'",
        [&draft_id, &uid, &contact_id],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn send_custom_email(state: State<'_, AppState>, contact_id: String, input: SendInput) -> R<()> {
    let (uid, email) = {
        let conn = lock(&state)?;
        owned_contact(&conn, &contact_id)?
    };
    let mut input = input;
    input.kind = "CUSTOM".into();
    input.to = email.clone();
    input.contact_id = Some(contact_id.clone());
    send_and_log(&state, &uid, &input)?;
    let conn = lock(&state)?;
    exec(
        &conn,
        "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'EMAIL_SENT', ?2, ?3, ?4, ?5)",
        params![new_id(), format!("E-mail « {} » envoyé à {email}", input.subject), contact_id, uid, now()],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn get_email_quota(state: State<'_, AppState>) -> R<Value> {
    let conn = lock(&state)?;
    check_admin(&conn)?;
    let since = iso(chrono::Utc::now() - chrono::Duration::hours(24));
    let sent: i64 = conn
        .query_row("SELECT COUNT(*) FROM email_log WHERE status = 'SENT' AND createdAt >= ?", [since], |r| r.get(0))
        .s()?;
    Ok(json!({ "sentLast24h": sent, "limit": gmail_daily_limit() }))
}

#[tauri::command(async)]
pub fn get_email_logs(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let logs = rows(&conn, "SELECT * FROM email_log WHERE userId = ? ORDER BY createdAt DESC LIMIT 100", [uid])?;
    // Un mail envoyé depuis Gmail à plusieurs contacts est journalisé une fois par contact
    let mut seen = std::collections::HashSet::new();
    Ok(logs
        .into_iter()
        .filter(|l| get_str(l, "messageId").is_none_or(|m| seen.insert(m)))
        .collect())
}

#[tauri::command(async)]
pub fn get_contact_emails(state: State<'_, AppState>, contact_id: String) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    rows(
        &conn,
        "SELECT * FROM email_log WHERE contactId = ? AND userId = ? ORDER BY createdAt DESC",
        [contact_id, uid],
    )
}

fn snippet(text: Option<String>) -> Value {
    match text {
        Some(t) => {
            let collapsed = t.split_whitespace().collect::<Vec<_>>().join(" ");
            Value::String(collapsed.chars().take(200).collect())
        }
        None => Value::Null,
    }
}

const RECEIVED_COLS: &str =
    "id, messageId, threadId, fromName, fromEmail, \"to\", subject, text, attachments, receivedAt, contactId, userId, createdAt";

#[tauri::command(async)]
pub fn get_contact_received_emails(state: State<'_, AppState>, contact_id: String) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let mails = rows(
        &conn,
        &format!("SELECT {RECEIVED_COLS} FROM received_email WHERE contactId = ? AND userId = ? ORDER BY receivedAt DESC"),
        [contact_id, uid],
    )?;
    Ok(mails
        .into_iter()
        .map(|mut m| {
            let text = m.remove("text").and_then(|v| v.as_str().map(String::from));
            m.insert("snippet".into(), snippet(text));
            m
        })
        .collect())
}

#[tauri::command(async)]
pub fn get_all_received_emails(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let mails = rows(
        &conn,
        &format!("SELECT {RECEIVED_COLS} FROM received_email WHERE userId = ? ORDER BY receivedAt DESC LIMIT 300"),
        [uid],
    )?;
    // Un mail d'un domaine partagé est importé une fois par contact : on ne l'affiche qu'une fois
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for mut m in mails {
        if !seen.insert(get_str(&m, "messageId").unwrap_or_default()) {
            continue;
        }
        let text = m.remove("text").and_then(|v| v.as_str().map(String::from));
        m.insert("snippet".into(), snippet(text));
        let contact = row(
            &conn,
            "SELECT id, firstName, lastName, company FROM contact WHERE id = ?",
            [get_str(&m, "contactId").unwrap_or_default()],
        )?
        .unwrap_or_default();
        let person: Vec<String> = ["firstName", "lastName"]
            .iter()
            .filter_map(|k| get_str(&contact, k).filter(|s| !s.is_empty()))
            .collect();
        let name = if !person.is_empty() {
            person.join(" ")
        } else {
            get_str(&contact, "company").filter(|s| !s.is_empty()).unwrap_or_else(|| "Contact".into())
        };
        m.insert("contact".into(), json!({ "id": contact.get("id"), "name": name }));
        out.push(m);
    }
    Ok(out)
}

#[tauri::command(async)]
pub fn get_received_email_html(state: State<'_, AppState>, id: String) -> R<String> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let m = row(&conn, "SELECT html, text FROM received_email WHERE id = ? AND userId = ?", [&id, &uid])?
        .ok_or("E-mail introuvable")?;
    if let Some(html) = get_str(&m, "html").filter(|h| !h.is_empty()) {
        return Ok(html);
    }
    let escaped = get_str(&m, "text").unwrap_or_default().replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    Ok(format!("<pre style=\"white-space:pre-wrap;font-family:sans-serif\">{escaped}</pre>"))
}

/// Relance la synchro Gmail (reçus et envoyés) pour ce contact, sur un an d'historique.
#[tauri::command(async)]
pub fn sync_contact_inbox(state: State<'_, AppState>, contact_id: String) -> R<i64> {
    {
        let conn = lock(&state)?;
        owned_contact(&conn, &contact_id)?;
    }
    let result = crate::inbox::run_inbox_sync(&state, 365, Some(vec![contact_id]))?;
    Ok(result.imported)
}
