//! Synchro Gmail (lib/gmail-inbox.ts) : la boîte est lue en IMAP, en lecture
//! seule (EXAMINE + BODY.PEEK : les mails restent non lus), dans « Tous les
//! messages », qui contient aussi les mails envoyés.
//! - Reçus : mails d'un contact (adresse exacte, ou même domaine hors webmails
//!   grand public) → received_email.
//! - Envoyés : mails écrits directement dans Gmail à un contact (To/Cc/Cci) →
//!   email_log (kind GMAIL). Ceux envoyés par le CRM y sont déjà : on les
//!   reconnaît à leur Message-ID (ou, pour les anciens, objet + heure proche).

use std::collections::HashSet;

use mail_parser::{MessageParser, MimeHeaders};
use rusqlite::params;

use crate::db::*;
use crate::mail::env;

// Webmails grand public : un domaine partagé par des millions de personnes ne
// désigne pas un client, on n'y rattache que l'adresse exacte du contact.
const GENERIC_DOMAINS: &[&str] = &[
    "gmail.com", "googlemail.com",
    "outlook.com", "outlook.fr", "hotmail.com", "hotmail.fr", "live.com", "live.fr", "msn.com",
    "yahoo.com", "yahoo.fr", "ymail.com",
    "icloud.com", "me.com", "mac.com",
    "orange.fr", "wanadoo.fr", "free.fr", "sfr.fr", "neuf.fr", "laposte.net", "bbox.fr",
    "aol.com", "gmx.fr", "gmx.com", "gmx.net", "protonmail.com", "proton.me", "pm.me",
];

// Taille max d'une requête Gmail (X-GM-RAW) : on découpe les filtres par paquets.
const QUERY_CHUNK: usize = 25;

#[derive(Clone)]
struct ContactRef {
    id: String,
    user_id: String,
    email: String,
}

pub struct InboxSyncResult {
    pub scanned: i64,
    pub imported: i64,
}

fn domain_of(email: &str) -> &str {
    email.rfind('@').map(|i| &email[i + 1..]).unwrap_or(email)
}

fn is_generic(domain: &str) -> bool {
    GENERIC_DOMAINS.contains(&domain)
}

/// Contacts à qui rattacher un mail de `from`, par utilisateur : l'adresse exacte
/// prime ; à défaut, tous les contacts du même domaine (hors webmails).
fn match_contacts(from: &str, contacts: &[ContactRef]) -> Vec<ContactRef> {
    let domain = domain_of(from);
    let mut by_user: Vec<(String, Vec<ContactRef>, Vec<ContactRef>)> = Vec::new();
    for c in contacts {
        let exact = c.email == from;
        let same_domain = !is_generic(domain) && domain_of(&c.email) == domain;
        if !exact && !same_domain {
            continue;
        }
        let idx = match by_user.iter().position(|(u, _, _)| *u == c.user_id) {
            Some(i) => i,
            None => {
                by_user.push((c.user_id.clone(), vec![], vec![]));
                by_user.len() - 1
            }
        };
        if exact {
            by_user[idx].1.push(c.clone());
        } else {
            by_user[idx].2.push(c.clone());
        }
    }
    by_user
        .into_iter()
        .flat_map(|(_, exact, domain)| if exact.is_empty() { domain } else { exact })
        .collect()
}

/// Termes Gmail couvrant tous les contacts (domaine entier ou adresse exacte),
/// pour chaque opérateur (`from`, `to`, `cc`…), regroupés par paquets.
fn build_queries(contacts: &[ContactRef], ops: &[&str], prefix: &str, lookback_days: i64) -> Vec<String> {
    let mut terms: Vec<String> = Vec::new();
    for c in contacts {
        let domain = domain_of(&c.email);
        let target = if is_generic(domain) { c.email.clone() } else { format!("@{domain}") };
        for op in ops {
            let term = format!("{op}:{target}");
            if !terms.contains(&term) {
                terms.push(term);
            }
        }
    }
    terms
        .chunks(QUERY_CHUNK)
        .map(|chunk| format!("{prefix}{{{}}} newer_than:{lookback_days}d", chunk.join(" ")))
        .collect()
}

fn bytes_str<T: AsRef<[u8]> + ?Sized>(b: Option<&T>) -> Option<String> {
    b.map(|b| String::from_utf8_lossy(b.as_ref()).into_owned())
}

/// Adresses d'un champ d'enveloppe IMAP (From, To, Cc…), en minuscules.
macro_rules! addresses {
    ($list:expr) => {
        $list
            .iter()
            .flatten()
            .filter_map(|a| match (bytes_str(a.mailbox), bytes_str(a.host)) {
                (Some(m), Some(h)) => Some(format!("{m}@{h}").to_lowercase()),
                _ => None,
            })
            .collect::<Vec<String>>()
    };
}

/// Message-ID sans chevrons ni espaces, pour comparer avec celui du journal d'envoi.
fn bare_message_id(id: &str) -> String {
    id.trim().trim_start_matches('<').trim_end_matches('>').trim().to_string()
}

fn uid_search(session: &mut Session, queries: Vec<String>) -> R<HashSet<u32>> {
    let mut uids = HashSet::new();
    for raw in queries {
        let escaped = raw.replace('\\', "\\\\").replace('"', "\\\"");
        uids.extend(session.uid_search(format!("X-GM-RAW \"{escaped}\"")).s()?);
    }
    Ok(uids)
}

type Session = imap::Session<native_tls::TlsStream<std::net::TcpStream>>;

struct Candidate {
    uid: u32,
    /// Expéditeur (reçu) ou destinataires (envoyé), pour le journal.
    counterpart: String,
    message_id: String,
    subject: String,
    targets: Vec<ContactRef>,
}

struct Parsed {
    subject: String,
    from_name: Option<String>,
    to: String,
    text: Option<String>,
    html: Option<String>,
    attachments: Vec<String>,
    date: String,
}

fn fetch_parsed(session: &mut Session, uid: u32, fallback_subject: &str) -> R<Option<Parsed>> {
    let fetched = session.uid_fetch(uid.to_string(), "BODY.PEEK[]").s()?;
    let Some(source) = fetched.iter().next().and_then(|f| f.body()).map(|b| b.to_vec()) else { return Ok(None) };
    let Some(parsed) = MessageParser::default().parse(&source[..]) else { return Ok(None) };
    let list = |addrs: Option<&mail_parser::Address>| -> Vec<String> {
        addrs
            .map(|to| {
                to.iter()
                    .map(|a| match (a.name(), a.address()) {
                        (Some(n), Some(e)) if !n.is_empty() => format!("\"{n}\" <{e}>"),
                        (_, Some(e)) => e.to_string(),
                        (Some(n), None) => n.to_string(),
                        _ => String::new(),
                    })
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default()
    };
    let mut to = list(parsed.to());
    to.extend(list(parsed.cc()));
    Ok(Some(Parsed {
        subject: parsed.subject().map(String::from).unwrap_or_else(|| fallback_subject.to_string()).chars().take(500).collect(),
        from_name: parsed.from().and_then(|f| f.first()).and_then(|a| a.name()).filter(|n| !n.is_empty()).map(String::from),
        to: to.join(", "),
        text: parsed.body_text(0).map(|t| t.into_owned()),
        html: parsed.body_html(0).map(|h| h.into_owned()),
        attachments: parsed.attachments().map(|a| a.attachment_name().unwrap_or("pièce jointe").to_string()).collect(),
        date: parsed
            .date()
            .and_then(|d| chrono::DateTime::parse_from_rfc3339(&d.to_rfc3339()).ok())
            .map(|d| iso(d.with_timezone(&chrono::Utc)))
            .unwrap_or_else(now),
    }))
}

fn subject_label(subject: &str) -> &str {
    if subject.is_empty() { "(sans objet)" } else { subject }
}

/// Mails reçus des contacts → received_email.
fn sync_received(
    state: &AppState,
    session: &mut Session,
    me: &str,
    contacts: &[ContactRef],
    lookback_days: i64,
) -> R<InboxSyncResult> {
    let uids = uid_search(session, build_queries(contacts, &["from"], "", lookback_days))?;
    if uids.is_empty() {
        return Ok(InboxSyncResult { scanned: 0, imported: 0 });
    }

    // Enveloppes seulement (léger) pour trier avant de télécharger le contenu.
    let mut sorted: Vec<u32> = uids.into_iter().collect();
    sorted.sort_unstable();
    let set = sorted.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
    let envelopes = session.uid_fetch(&set, "(UID ENVELOPE)").s()?;
    let scanned = envelopes.len() as i64;

    let mut candidates: Vec<Candidate> = Vec::new();
    for msg in envelopes.iter() {
        let Some(uid) = msg.uid else { continue };
        let Some(env) = msg.envelope() else { continue };
        let Some(from) = addresses!(env.from).into_iter().next() else { continue };
        if from == me {
            continue;
        }
        let message_id = bytes_str(env.message_id).filter(|m| !m.is_empty()).unwrap_or_else(|| format!("gm-{uid}"));
        let targets = match_contacts(&from, contacts);
        if targets.is_empty() {
            continue;
        }
        let subject = bytes_str(env.subject).unwrap_or_default();
        candidates.push(Candidate { uid, counterpart: from, message_id, subject, targets });
    }

    let known: HashSet<String> = {
        let conn = lock(state)?;
        let mut keys = HashSet::new();
        for c in &candidates {
            for r in rows(&conn, "SELECT contactId FROM received_email WHERE messageId = ?", [&c.message_id])? {
                keys.insert(format!("{}:{}", get_str(&r, "contactId").unwrap_or_default(), c.message_id));
            }
        }
        keys
    };

    let mut imported = 0;
    for cand in candidates {
        let missing: Vec<&ContactRef> =
            cand.targets.iter().filter(|t| !known.contains(&format!("{}:{}", t.id, cand.message_id))).collect();
        if missing.is_empty() {
            continue;
        }
        let Some(mail) = fetch_parsed(session, cand.uid, &cand.subject)? else { continue };
        let attachments_json = serde_json::to_string(&mail.attachments).s()?;
        let event = format!("E-mail « {} » reçu de {}", subject_label(&mail.subject), cand.counterpart);

        let mut conn = lock(state)?;
        for contact in missing {
            let tx = conn.transaction().s()?;
            exec(
                &tx,
                "INSERT OR IGNORE INTO received_email (id, messageId, threadId, fromName, fromEmail, \"to\", subject, text, html, attachments, receivedAt, contactId, userId, createdAt)
                 VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    new_id(), cand.message_id, mail.from_name, cand.counterpart, mail.to, mail.subject, mail.text, mail.html,
                    attachments_json, mail.date, contact.id, contact.user_id, now()
                ],
            )?;
            exec(
                &tx,
                "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'EMAIL_RECEIVED', ?2, ?3, ?4, ?5)",
                params![new_id(), event, contact.id, contact.user_id, mail.date],
            )?;
            tx.commit().s()?;
            imported += 1;
        }
    }
    Ok(InboxSyncResult { scanned, imported })
}

/// Un mail envoyé par le CRM avant l'enregistrement des Message-ID : même
/// contact, même objet, envoyé à quelques minutes près. On lui attribue alors
/// le Message-ID pour ne plus avoir à le rechercher.
fn claim_legacy_log(conn: &rusqlite::Connection, contact_id: &str, subject: &str, date: &str, message_id: &str) -> R<bool> {
    let Ok(at) = chrono::DateTime::parse_from_rfc3339(date) else { return Ok(false) };
    let window = chrono::Duration::minutes(15);
    let (from, to) = (iso((at - window).with_timezone(&chrono::Utc)), iso((at + window).with_timezone(&chrono::Utc)));
    let found = row(
        conn,
        "SELECT id FROM email_log WHERE contactId = ? AND status = 'SENT' AND kind != 'GMAIL' AND messageId IS NULL
         AND subject = ? AND createdAt >= ? AND createdAt <= ? ORDER BY createdAt LIMIT 1",
        [contact_id, subject, from.as_str(), to.as_str()],
    )?;
    let Some(found) = found else { return Ok(false) };
    exec(conn, "UPDATE email_log SET messageId = ?1 WHERE id = ?2", params![message_id, get_str(&found, "id")])?;
    Ok(true)
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// Mails envoyés directement depuis Gmail à des contacts → email_log (kind GMAIL).
fn sync_sent(
    state: &AppState,
    session: &mut Session,
    me: &str,
    contacts: &[ContactRef],
    lookback_days: i64,
) -> R<InboxSyncResult> {
    let prefix = format!("from:{me} ");
    let uids = uid_search(session, build_queries(contacts, &["to", "cc", "bcc"], &prefix, lookback_days))?;
    if uids.is_empty() {
        return Ok(InboxSyncResult { scanned: 0, imported: 0 });
    }

    let mut sorted: Vec<u32> = uids.into_iter().collect();
    sorted.sort_unstable();
    let set = sorted.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",");
    let envelopes = session.uid_fetch(&set, "(UID ENVELOPE)").s()?;
    let scanned = envelopes.len() as i64;

    let mut candidates: Vec<Candidate> = Vec::new();
    for msg in envelopes.iter() {
        let Some(uid) = msg.uid else { continue };
        let Some(env) = msg.envelope() else { continue };
        if addresses!(env.from).first().map(String::as_str) != Some(me) {
            continue;
        }
        let mut recipients = addresses!(env.to);
        recipients.extend(addresses!(env.cc));
        recipients.extend(addresses!(env.bcc));
        let mut seen = HashSet::new();
        recipients.retain(|r| r != me && seen.insert(r.clone()));
        let mut targets: Vec<ContactRef> = Vec::new();
        for r in &recipients {
            for c in match_contacts(r, contacts) {
                if !targets.iter().any(|t| t.id == c.id) {
                    targets.push(c);
                }
            }
        }
        if targets.is_empty() {
            continue;
        }
        let message_id = bytes_str(env.message_id)
            .map(|m| bare_message_id(&m))
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| format!("gm-{uid}"));
        let subject = bytes_str(env.subject).unwrap_or_default();
        candidates.push(Candidate { uid, counterpart: recipients.join(", "), message_id, subject, targets });
    }

    let known: HashSet<String> = {
        let conn = lock(state)?;
        let mut keys = HashSet::new();
        for c in &candidates {
            for r in rows(&conn, "SELECT contactId FROM email_log WHERE messageId = ?", [&c.message_id])? {
                keys.insert(format!("{}:{}", get_str(&r, "contactId").unwrap_or_default(), c.message_id));
            }
        }
        keys
    };

    let mut imported = 0;
    for cand in candidates {
        let missing: Vec<&ContactRef> =
            cand.targets.iter().filter(|t| !known.contains(&format!("{}:{}", t.id, cand.message_id))).collect();
        if missing.is_empty() {
            continue;
        }
        let Some(mail) = fetch_parsed(session, cand.uid, &cand.subject)? else { continue };
        let html = mail
            .html
            .clone()
            .filter(|h| !h.trim().is_empty())
            .unwrap_or_else(|| {
                format!(
                    "<pre style=\"white-space:pre-wrap;font-family:sans-serif\">{}</pre>",
                    escape_html(mail.text.as_deref().unwrap_or(""))
                )
            });
        let to = if mail.to.is_empty() { cand.counterpart.clone() } else { mail.to.clone() };
        let event = format!("E-mail « {} » envoyé à {} depuis Gmail", subject_label(&mail.subject), cand.counterpart);

        let mut conn = lock(state)?;
        for contact in missing {
            if claim_legacy_log(&conn, &contact.id, &mail.subject, &mail.date, &cand.message_id)? {
                continue;
            }
            let tx = conn.transaction().s()?;
            exec(
                &tx,
                "INSERT INTO email_log (id, kind, \"to\", subject, html, body, status, messageId, contactId, userId, createdAt)
                 VALUES (?1, 'GMAIL', ?2, ?3, ?4, ?5, 'SENT', ?6, ?7, ?8, ?9)",
                params![new_id(), to, mail.subject, html, mail.text, cand.message_id, contact.id, contact.user_id, mail.date],
            )?;
            exec(
                &tx,
                "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'EMAIL_SENT', ?2, ?3, ?4, ?5)",
                params![new_id(), event, contact.id, contact.user_id, mail.date],
            )?;
            tx.commit().s()?;
            imported += 1;
        }
    }
    Ok(InboxSyncResult { scanned, imported })
}

/// Parcourt la boîte Gmail et importe les mails échangés avec les contacts
/// (reçus et envoyés). `contact_ids` restreint la synchro à certains contacts.
fn sync_inbox(state: &AppState, lookback_days: i64, contact_ids: Option<Vec<String>>) -> R<InboxSyncResult> {
    let (Some(user), Some(pass)) = (env("GMAIL_USER"), env("GMAIL_APP_PASSWORD")) else {
        return Err("Messagerie non configurée : ajoutez votre adresse Gmail et son mot de passe d'application dans Paramètres > Messagerie.".into());
    };
    let me = user.trim().to_lowercase();

    let contacts: Vec<ContactRef> = {
        let conn = lock(state)?;
        rows(&conn, "SELECT id, userId, email FROM contact WHERE email IS NOT NULL", [])?
            .into_iter()
            .filter(|c| match &contact_ids {
                Some(ids) => ids.contains(&get_str(c, "id").unwrap_or_default()),
                None => true,
            })
            .map(|c| ContactRef {
                id: get_str(&c, "id").unwrap_or_default(),
                user_id: get_str(&c, "userId").unwrap_or_default(),
                email: get_str(&c, "email").unwrap_or_default().trim().to_lowercase(),
            })
            .filter(|c| c.email.contains('@') && c.email != me)
            .collect()
    };
    if contacts.is_empty() {
        return Ok(InboxSyncResult { scanned: 0, imported: 0 });
    }

    let tls = native_tls::TlsConnector::builder().build().s()?;
    let client = imap::connect(("imap.gmail.com", 993), "imap.gmail.com", &tls).s()?;
    let mut session = client.login(&user, &pass).map_err(|(e, _)| e.to_string())?;

    let result = (|| -> R<InboxSyncResult> {
        // "Tous les messages" (nom localisé, repéré par l'attribut \All) couvre boîte
        // de réception, archives et envoyés, hors spam/corbeille.
        let names = session.list(None, Some("*")).s()?;
        let all_mail = names
            .iter()
            .find(|n| {
                n.attributes()
                    .iter()
                    .any(|a| matches!(a, imap::types::NameAttribute::Custom(s) if s.eq_ignore_ascii_case("\\All")))
            })
            .map(|n| n.name().to_string())
            .unwrap_or_else(|| "INBOX".into());
        session.examine(&all_mail).s()?;

        let received = sync_received(state, &mut session, &me, &contacts, lookback_days)?;
        let sent = sync_sent(state, &mut session, &me, &contacts, lookback_days)?;
        Ok(InboxSyncResult { scanned: received.scanned + sent.scanned, imported: received.imported + sent.imported })
    })();

    let _ = session.logout();
    result
}

/// Un seul passage à la fois (cron + bouton) : un second appel attend le premier.
pub fn run_inbox_sync(state: &AppState, lookback_days: i64, contact_ids: Option<Vec<String>>) -> R<InboxSyncResult> {
    let _guard = state.inbox_lock.lock().unwrap_or_else(|p| p.into_inner());
    sync_inbox(state, lookback_days, contact_ids)
}

/// Synchro périodique (instrumentation.ts) : 90 jours au démarrage pour
/// rattraper l'historique, puis 3 jours toutes les MAIL_SYNC_INTERVAL_MINUTES.
/// Rappelée après l'enregistrement des identifiants dans les Paramètres : elle
/// ne démarre qu'une fois, et relit l'intervalle à chaque tour.
pub fn start_background_sync(handle: tauri::AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    use tauri::Manager;
    static STARTED: AtomicBool = AtomicBool::new(false);

    let configured = || env("GMAIL_USER").is_some() && env("GMAIL_APP_PASSWORD").is_some();
    let interval = || env("MAIL_SYNC_INTERVAL_MINUTES").and_then(|v| v.parse::<u64>().ok()).unwrap_or(10);
    if !configured() || interval() == 0 || STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let run = |days: i64| {
            if !configured() {
                return;
            }
            let state = handle.state::<AppState>();
            match run_inbox_sync(&state, days, None) {
                Ok(r) if r.imported > 0 => {
                    log::info!("[mail-sync] {} e-mail(s) importé(s) sur {} analysé(s)", r.imported, r.scanned)
                }
                Ok(_) => {}
                Err(e) => log::error!("[mail-sync] échec : {e}"),
            }
        };
        std::thread::sleep(std::time::Duration::from_secs(30));
        run(90);
        loop {
            // 0 = synchro suspendue : on revérifie le réglage toutes les minutes.
            let minutes = interval();
            std::thread::sleep(std::time::Duration::from_secs(minutes.max(1) * 60));
            if minutes > 0 && interval() > 0 {
                run(3);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contact(id: &str, email: &str) -> ContactRef {
        ContactRef { id: id.into(), user_id: "u1".into(), email: email.into() }
    }

    #[test]
    fn sent_queries_cover_recipients() {
        let contacts = [contact("c1", "jean@dupont.fr"), contact("c2", "marie@gmail.com")];
        let q = build_queries(&contacts, &["to", "cc"], "from:moi@gmail.com ", 7);
        assert_eq!(
            q,
            vec!["from:moi@gmail.com {to:@dupont.fr cc:@dupont.fr to:marie@gmail.com cc:marie@gmail.com} newer_than:7d"]
        );
    }

    #[test]
    fn message_id_without_brackets() {
        assert_eq!(bare_message_id(" <abc@x.fr> "), "abc@x.fr");
    }

    #[test]
    fn legacy_crm_mail_is_claimed_not_duplicated() {
        let dir = std::env::temp_dir().join(format!("crm-inbox-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let conn = open(&dir.join("crm.db")).unwrap();
        exec(&conn, "INSERT INTO user (id, name, email, createdAt, updatedAt) VALUES ('u1','Moi','moi@x.fr','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')", []).unwrap();
        exec(&conn, "INSERT INTO contact (id, firstName, email, userId, createdAt, updatedAt) VALUES ('c1','Jean','jean@dupont.fr','u1','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')", []).unwrap();
        exec(&conn, "INSERT INTO email_log (id, kind, \"to\", subject, html, status, contactId, userId, createdAt) VALUES ('l1','CUSTOM','jean@dupont.fr','Devis','<p>x</p>','SENT','c1','u1','2026-12-10T10:00:00.000Z')", []).unwrap();

        // Objet différent ou trop loin dans le temps : pas le même mail
        assert!(!claim_legacy_log(&conn, "c1", "Autre", "2026-12-10T10:01:00.000Z", "m1").unwrap());
        assert!(!claim_legacy_log(&conn, "c1", "Devis", "2026-12-10T12:00:00.000Z", "m1").unwrap());
        // Même objet, une minute après : c'est le mail du CRM, il reçoit le Message-ID
        assert!(claim_legacy_log(&conn, "c1", "Devis", "2026-12-10T10:01:00.000Z", "m1").unwrap());
        let r = row(&conn, "SELECT messageId FROM email_log WHERE id = 'l1'", []).unwrap().unwrap();
        assert_eq!(get_str(&r, "messageId").as_deref(), Some("m1"));
        // Déjà attribué : n'est plus repris
        assert!(!claim_legacy_log(&conn, "c1", "Devis", "2026-12-10T10:01:00.000Z", "m2").unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
