//! Devis (app/actions/quotes.ts) : mentions légales (validité, TVA, conditions
//! de paiement, délai d'exécution), cycle de vie Brouillon → Envoyé → Accepté /
//! Refusé / Expiré, verrouillage après envoi, duplication, conversion en
//! facture (complète, acompte, solde) et suivi des devis en attente.
//! Numéros : DEV-CLIENT-NNN (billing::next_quote_number).

use chrono::{Duration, NaiveDate};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::billing::{
    credit_notes, input_line_keys, insert_lines, next_quote_number, non_empty_opt, opt_date, saved_line_keys, updated_vat, LineInput,
    LineKey, CONTACT_BRIEF, CONTACT_FULL,
};
use crate::db::*;
use crate::numbering::provisional_number;
use crate::vat;

/// Validité par défaut d'un devis, sans réglage dans les paramètres de l'entreprise.
pub const DEFAULT_VALIDITY_DAYS: i64 = 30;
pub const DEFAULT_PAYMENT_TERMS: &str = "Paiement à réception de la facture, par virement bancaire.";
const STATUSES: [&str; 5] = ["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteInput {
    pub title: Option<String>,
    pub status: String,
    pub issued_at: Option<String>,
    pub daily_rate: Option<f64>,
    pub lines: Vec<LineInput>,
    /// Champs absents (None) : inchangés à la modification, valeurs par défaut à la création.
    pub valid_until: Option<String>,
    pub vat_mention: Option<bool>,
    /// Régime de TVA (vat.rs) ; absent = proposé selon le client.
    pub vat_treatment: Option<String>,
    pub payment_terms: Option<String>,
    pub execution_delay: Option<String>,
    pub notes: Option<String>,
    /// Date de signature du client, au passage en « Accepté ».
    pub accepted_at: Option<String>,
    /// Modification volontaire d'un devis envoyé (bouton « Modifier quand même »).
    pub force: Option<bool>,
}

// ── Valeurs par défaut ──────────────────────────────────────────────────────

pub struct QuoteDefaults {
    pub validity_days: i64,
    pub payment_terms: String,
    pub deposit_rate: Option<f64>,
}

pub fn quote_defaults(conn: &Connection, uid: &str) -> R<QuoteDefaults> {
    let c = row(conn, "SELECT * FROM company_settings WHERE userId = ?", [uid])?.unwrap_or_default();
    let days = c.get("quoteValidityDays").and_then(|v| v.as_f64()).filter(|d| *d >= 1.0);
    Ok(QuoteDefaults {
        validity_days: days.map(|d| d.round() as i64).unwrap_or(DEFAULT_VALIDITY_DAYS),
        payment_terms: get_str(&c, "quotePaymentTerms")
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_PAYMENT_TERMS.into()),
        deposit_rate: c.get("defaultDepositRate").and_then(|v| v.as_f64()).filter(|r| *r > 0.0),
    })
}

/// Date (ISO, minuit UTC) `days` jours après le jour de `iso`.
pub fn add_days(iso: &str, days: i64) -> R<String> {
    let day = NaiveDate::parse_from_str(iso.get(..10).unwrap_or(iso), "%Y-%m-%d").map_err(|_| format!("Date invalide : {iso}"))?;
    parse_date(&(day + Duration::days(days)).format("%Y-%m-%d").to_string())
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

fn day_of(iso: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(iso.get(..10).unwrap_or(iso), "%Y-%m-%d").ok()
}

fn fr_date(iso: &str) -> String {
    day_of(iso).map(|d| d.format("%d/%m/%Y").to_string()).unwrap_or_default()
}

/// « 30 », « 33,5 » : pourcentage sans zéros inutiles, virgule décimale.
fn fr_number(x: f64) -> String {
    format!("{}", round2(x)).replace('.', ",")
}

// ── Expiration ──────────────────────────────────────────────────────────────

/// Devis envoyés dont la date de validité est passée : basculés « Expiré ».
/// Appelé avant chaque lecture des devis, la date du jour est locale.
pub fn refresh_expired_quotes(conn: &Connection) -> R<()> {
    let today = today().format("%Y-%m-%d").to_string();
    exec(
        conn,
        "UPDATE quote SET status = 'EXPIRED', updatedAt = ?1
         WHERE status = 'SENT' AND validUntil IS NOT NULL AND substr(validUntil, 1, 10) < ?2",
        params![now(), today],
    )?;
    Ok(())
}

// ── Lecture ─────────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn get_all_quotes(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    refresh_expired_quotes(&conn)?;
    let mut list = rows(&conn, "SELECT * FROM quote WHERE userId = ? ORDER BY createdAt DESC", [uid])?;
    attach_children(&conn, &mut list, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    attach_one(&conn, &mut list, "contact", "contact", "contactId", CONTACT_BRIEF)?;
    Ok(list)
}

#[tauri::command(async)]
pub fn get_contact_quotes(state: State<'_, AppState>, contact_id: String) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    refresh_expired_quotes(&conn)?;
    let mut list = rows(
        &conn,
        "SELECT * FROM quote WHERE contactId = ? AND userId = ? ORDER BY createdAt DESC",
        [contact_id, uid],
    )?;
    attach_children(&conn, &mut list, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    Ok(list)
}

#[tauri::command(async)]
pub fn get_quote_for_viewer(state: State<'_, AppState>, quote_id: String) -> R<Option<Value>> {
    let conn = lock(&state)?;
    let user = current_user(&conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    refresh_expired_quotes(&conn)?;
    let Some(q) = row(&conn, "SELECT * FROM quote WHERE id = ? AND userId = ?", [&quote_id, &uid])? else {
        return Ok(None);
    };
    let mut list = vec![q];
    attach_children(&conn, &mut list, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    attach_one(&conn, &mut list, "contact", "contact", "contactId", CONTACT_FULL)?;
    let defaults = quote_defaults(&conn, &uid)?;
    Ok(Some(json!({
        "quote": list.remove(0),
        "issuer": issuer(&conn, &user)?,
        "invoices": linked_invoices(&conn, &quote_id, &uid)?,
        "defaults": {
            "validityDays": defaults.validity_days,
            "paymentTerms": defaults.payment_terms,
            "depositRate": defaults.deposit_rate,
        },
    })))
}

/// Factures issues du devis (hors avoirs et factures annulées), avec leur total
/// HT net des avoirs émis (`byRate` : le même par taux de TVA). Une facture
/// entièrement couverte par un avoir ne compte plus : son montant est de nouveau à facturer.
fn linked_invoices(conn: &Connection, quote_id: &str, uid: &str) -> R<Vec<Value>> {
    let mut list = rows(
        conn,
        "SELECT id, number, type, status, issuedAt FROM invoice
         WHERE quoteId = ? AND userId = ? AND type != 'CREDIT_NOTE' AND status != 'CANCELLED'
         ORDER BY createdAt, rowid",
        [quote_id, uid],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    let mut out = Vec::new();
    for inv in &list {
        let notes = credit_notes(conn, &get_str(inv, "id").unwrap_or_default())?;
        let credited = round2(-notes.iter().map(|c| lines_total(c.get("lines"))).sum::<f64>()).max(0.0);
        let total = round2(lines_total(inv.get("lines")) - credited);
        let mut by_rate: Vec<(f64, f64)> = Vec::new();
        for doc in std::iter::once(inv).chain(&notes) {
            for (rate, base, _) in vat::breakdown(doc.get("lines")) {
                match by_rate.iter_mut().find(|b| b.0 == rate) {
                    Some(b) => b.1 = round2(b.1 + base),
                    None => by_rate.push((rate, base)),
                }
            }
        }
        if credited > 0.0 && total < 0.005 {
            continue;
        }
        out.push(json!({
            "id": inv["id"], "number": inv["number"], "type": inv["type"],
            "status": inv["status"], "issuedAt": inv["issuedAt"],
            "total": total, "credited": credited, "byRate": by_rate,
        }));
    }
    Ok(out)
}

// ── Création et modification ────────────────────────────────────────────────

fn normalize_lines(data: &mut QuoteInput) -> Option<f64> {
    // Au TJM, le prix unitaire de chaque ligne est le TJM.
    let daily_rate = data.daily_rate.filter(|r| *r > 0.0);
    if let Some(rate) = daily_rate {
        for l in data.lines.iter_mut() {
            l.unit_price = rate;
        }
    }
    daily_rate.map(round2)
}

fn check_status(status: &str) -> R<()> {
    if STATUSES.contains(&status) {
        Ok(())
    } else {
        Err(format!("Statut de devis inconnu : {status}"))
    }
}

#[tauri::command(async)]
pub fn create_quote(state: State<'_, AppState>, contact_id: String, data: QuoteInput) -> R<Value> {
    let mut conn = lock(&state)?;
    let created = insert_quote(&mut conn, &contact_id, data)?;
    crate::paperless::nudge();
    Ok(created)
}

pub fn insert_quote(conn: &mut Connection, contact_id: &str, mut data: QuoteInput) -> R<Value> {
    let uid = user_id(conn)?;
    if row(conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [contact_id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    check_status(&data.status)?;
    let defaults = quote_defaults(conn, &uid)?;
    let daily_rate = normalize_lines(&mut data);
    let ts = now();
    let issued_at = opt_date(&data.issued_at)?.unwrap_or_else(today_iso);
    let valid_until = match opt_date(&data.valid_until)? {
        Some(d) => d,
        None => add_days(&issued_at, defaults.validity_days)?,
    };
    let payment_terms = match &data.payment_terms {
        Some(t) => non_empty_opt(&Some(t.trim().to_string())),
        None => Some(defaults.payment_terms.clone()),
    };
    let company = vat::Company::load(conn, &uid)?;
    let treatment = vat::resolve(conn, &company, contact_id, data.vat_treatment.as_deref(), None, &issued_at)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let number = next_quote_number(&tx, contact_id, &uid)?;
    let id = new_id();
    let (sent_at, accepted_at, rejected_at) = status_dates(None, &data.status, data.accepted_at.as_deref())?;
    exec(
        &tx,
        "INSERT INTO quote (id, number, title, status, issuedAt, dailyRate, validUntil, vatMention, paymentTerms,
           executionDelay, notes, sentAt, acceptedAt, rejectedAt, contactId, userId, createdAt, updatedAt, vatTreatment)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17, ?18)",
        params![
            id,
            number,
            non_empty_opt(&data.title),
            data.status,
            issued_at,
            daily_rate,
            valid_until,
            treatment == vat::FRANCHISE,
            payment_terms,
            non_empty_opt(&data.execution_delay),
            non_empty_opt(&data.notes),
            sent_at,
            accepted_at,
            rejected_at,
            contact_id,
            uid,
            ts,
            treatment
        ],
    )?;
    insert_lines(&tx, "quote_line", "quoteId", &id, &data.lines, Some(treatment), company.default_rate)?;
    tx.commit().s()?;
    Ok(json!({ "id": id, "number": number, "contactId": contact_id }))
}

/// Dates du cycle de vie après passage au statut `status` : envoi (posée une
/// fois), acceptation (date de signature) et refus (effacées hors de ces statuts).
fn status_dates(
    current: Option<&Obj>,
    status: &str,
    signed_at: Option<&str>,
) -> R<(Option<String>, Option<String>, Option<String>)> {
    let cur = |k: &str| current.and_then(|c| get_str(c, k));
    let sent = match cur("sentAt") {
        Some(d) => Some(d),
        None if status != "DRAFT" => Some(now()),
        None => None,
    };
    let accepted = if status == "ACCEPTED" {
        match signed_at.filter(|s| !s.is_empty()) {
            Some(d) => Some(parse_date(d)?),
            None => Some(cur("acceptedAt").unwrap_or_else(today_iso)),
        }
    } else {
        None
    };
    let rejected = if status == "REJECTED" { Some(cur("rejectedAt").unwrap_or_else(today_iso)) } else { None };
    Ok((sent, accepted, rejected))
}

/// Trace dans l'historique du contact quand un devis est accepté ou refusé.
fn log_status_change(conn: &Connection, quote: &Obj, status: &str, accepted_at: Option<&str>) -> R<()> {
    let from = get_str(quote, "status").unwrap_or_default();
    if from == status {
        return Ok(());
    }
    let number = get_str(quote, "number").unwrap_or_default();
    let content = match status {
        "ACCEPTED" => match accepted_at {
            Some(d) => format!("Devis {number} accepté (bon pour accord du {})", fr_date(d)),
            None => format!("Devis {number} accepté"),
        },
        "REJECTED" => format!("Devis {number} refusé"),
        _ => return Ok(()),
    };
    exec(
        conn,
        "INSERT INTO contact_event (id, type, content, contactId, userId, createdAt) VALUES (?1, 'QUOTE_STATUS', ?2, ?3, ?4, ?5)",
        params![
            new_id(),
            content,
            get_str(quote, "contactId").unwrap_or_default(),
            get_str(quote, "userId").unwrap_or_default(),
            now()
        ],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn update_quote(state: State<'_, AppState>, id: String, data: QuoteInput) -> R<()> {
    let mut conn = lock(&state)?;
    apply_quote_update(&mut conn, &id, data)?;
    crate::paperless::nudge();
    Ok(())
}

pub fn apply_quote_update(conn: &mut Connection, id: &str, mut data: QuoteInput) -> R<()> {
    let uid = user_id(conn)?;
    let Some(current) = row(conn, "SELECT * FROM quote WHERE id = ? AND userId = ?", [id, &uid])? else {
        return Err("Devis introuvable".into());
    };
    check_status(&data.status)?;
    let mut list = vec![current];
    attach_children(conn, &mut list, "lines", "quote_line", "quoteId", "createdAt, rowid")?;
    let current = list.remove(0);
    let daily_rate = normalize_lines(&mut data);
    check_sent_quote_edit(&current, &data, daily_rate)?;

    // Champs absents : valeur actuelle conservée.
    let text = |v: &Option<String>, key: &str| -> Option<String> {
        match v {
            Some(s) => non_empty_opt(&Some(s.trim().to_string())),
            None => get_str(&current, key),
        }
    };
    let valid_until = match &data.valid_until {
        Some(s) if !s.is_empty() => Some(parse_date(s)?),
        Some(_) => None,
        None => get_str(&current, "validUntil"),
    };
    let (treatment, vat_mention) = updated_vat(&current, data.vat_treatment.as_deref(), data.vat_mention)?;
    let company = vat::Company::load(conn, &uid)?;
    let (sent_at, accepted_at, rejected_at) = status_dates(Some(&current), &data.status, data.accepted_at.as_deref())?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    exec(
        &tx,
        "UPDATE quote SET title = ?1, status = ?2, issuedAt = COALESCE(?3, issuedAt), dailyRate = ?4,
           validUntil = ?5, vatMention = ?6, paymentTerms = ?7, executionDelay = ?8, notes = ?9,
           sentAt = ?10, acceptedAt = ?11, rejectedAt = ?12, updatedAt = ?13, vatTreatment = ?15
         WHERE id = ?14",
        params![
            non_empty_opt(&data.title),
            data.status,
            opt_date(&data.issued_at)?,
            daily_rate,
            valid_until,
            vat_mention,
            text(&data.payment_terms, "paymentTerms"),
            text(&data.execution_delay, "executionDelay"),
            text(&data.notes, "notes"),
            sent_at,
            accepted_at,
            rejected_at,
            now(),
            id,
            treatment
        ],
    )?;
    exec(&tx, "DELETE FROM quote_line WHERE quoteId = ?", [id])?;
    insert_lines(&tx, "quote_line", "quoteId", id, &data.lines, treatment.as_deref(), company.default_rate)?;
    log_status_change(&tx, &current, &data.status, accepted_at.as_deref())?;
    tx.commit().s()
}

pub const LOCKED: &str =
    "Devis envoyé : verrouillé. Utilisez « Modifier quand même » ou dupliquez-le en nouveau devis.";

/// Un devis envoyé (hors brouillon) est l'offre que le client a reçue : sans
/// `force`, seul son statut peut changer (accepté, refusé, expiré…), et il ne
/// redevient pas brouillon. Tout changement de contenu exige la modification
/// forcée, que l'interface ne propose qu'après un avertissement.
fn check_sent_quote_edit(current: &Obj, data: &QuoteInput, daily_rate: Option<f64>) -> R<()> {
    if get_str(current, "status").as_deref() == Some("DRAFT") || data.force == Some(true) {
        return Ok(());
    }
    if data.status == "DRAFT" {
        return Err(LOCKED.into());
    }
    let day = |v: Option<String>| v.map(|d| d.chars().take(10).collect::<String>());
    let same_text = |v: &Option<String>, key: &str| match v {
        None => true,
        Some(s) => non_empty_opt(&Some(s.trim().to_string())) == get_str(current, key).filter(|t| !t.is_empty()),
    };
    let same_title = non_empty_opt(&data.title) == get_str(current, "title").filter(|t| !t.is_empty());
    let same_issued = data.issued_at.as_deref().filter(|s| !s.is_empty()).is_none()
        || day(opt_date(&data.issued_at)?) == day(get_str(current, "issuedAt"));
    let same_validity = data.valid_until.is_none() || day(opt_date(&data.valid_until)?) == day(get_str(current, "validUntil"));
    let (treatment, mention) = updated_vat(current, data.vat_treatment.as_deref(), data.vat_mention)?;
    let same_vat = treatment.or_else(|| mention.then(|| vat::FRANCHISE.into())) == vat::treatment_of(current);
    let same_rate = daily_rate == current.get("dailyRate").and_then(|v| v.as_f64()).map(round2);
    // Le produit du catalogue n'est pas imprimé sur le devis : il peut changer.
    let printed = |lines: Vec<LineKey>| lines.into_iter().map(|l| (l.0, l.1, l.2, l.4)).collect::<Vec<_>>();
    let saved = saved_line_keys(current);
    let new_lines = printed(input_line_keys(&data.lines, vat::treatment_of(current).as_deref(), &saved));
    let old_lines = printed(saved);
    let unchanged = same_title
        && same_issued
        && same_validity
        && same_vat
        && same_rate
        && same_text(&data.payment_terms, "paymentTerms")
        && same_text(&data.execution_delay, "executionDelay")
        && same_text(&data.notes, "notes")
        && old_lines == new_lines;
    if !unchanged {
        return Err(LOCKED.into());
    }
    Ok(())
}

/// Changement de statut seul (menus des listes, « Marquer accepté / refusé »).
#[tauri::command(async)]
pub fn set_quote_status(state: State<'_, AppState>, id: String, status: String, accepted_at: Option<String>) -> R<()> {
    let conn = lock(&state)?;
    change_quote_status(&conn, &id, &status, accepted_at.as_deref())?;
    crate::paperless::nudge();
    Ok(())
}

pub fn change_quote_status(conn: &Connection, id: &str, status: &str, accepted_at: Option<&str>) -> R<()> {
    check_status(status)?;
    let uid = user_id(conn)?;
    let current = row(conn, "SELECT * FROM quote WHERE id = ? AND userId = ?", [id, &uid])?.ok_or("Devis introuvable")?;
    if status == "DRAFT" && get_str(&current, "status").as_deref() != Some("DRAFT") {
        return Err(LOCKED.into());
    }
    let (sent, accepted, rejected) = status_dates(Some(&current), status, accepted_at)?;
    exec(
        conn,
        "UPDATE quote SET status = ?1, sentAt = ?2, acceptedAt = ?3, rejectedAt = ?4, updatedAt = ?5 WHERE id = ?6",
        params![status, sent, accepted, rejected, now(), id],
    )?;
    log_status_change(conn, &current, status, accepted.as_deref())
}

/// Nouveau devis brouillon (numéro suivant) avec le même contenu : nouvelle
/// version d'un devis envoyé, refusé ou expiré. Émis aujourd'hui, validité par défaut.
#[tauri::command(async)]
pub fn duplicate_quote(state: State<'_, AppState>, id: String) -> R<Value> {
    let mut conn = lock(&state)?;
    duplicate(&mut conn, &id)
}

pub fn duplicate(conn: &mut Connection, id: &str) -> R<Value> {
    let uid = user_id(conn)?;
    let source = row(conn, "SELECT * FROM quote WHERE id = ? AND userId = ?", [id, &uid])?.ok_or("Devis introuvable")?;
    let lines = rows(conn, "SELECT * FROM quote_line WHERE quoteId = ? ORDER BY createdAt, rowid", [id])?;
    let contact_id = get_str(&source, "contactId").unwrap_or_default();
    let company = vat::Company::load(conn, &uid)?;
    let data = QuoteInput {
        title: get_str(&source, "title"),
        status: "DRAFT".into(),
        issued_at: None,
        daily_rate: source.get("dailyRate").and_then(|v| v.as_f64()),
        lines: lines
            .iter()
            .map(|l| LineInput {
                product_id: get_str(l, "productId"),
                label: get_str(l, "label").unwrap_or_default(),
                unit_price: get_f64(l, "unitPrice"),
                quantity: l.get("quantity").and_then(|v| v.as_f64()).unwrap_or(1.0),
                vat_rate: l["vatRate"].as_f64(),
            })
            .collect(),
        valid_until: None,
        vat_mention: None,
        vat_treatment: Some(vat::carry(conn, &company, &source, &today_iso())?.into()),
        payment_terms: Some(get_str(&source, "paymentTerms").unwrap_or_default()),
        execution_delay: get_str(&source, "executionDelay"),
        notes: get_str(&source, "notes"),
        accepted_at: None,
        force: None,
    };
    insert_quote(conn, &contact_id, data)
}

// ── Conversion en facture ───────────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertInput {
    /// FULL (facture complète, défaut), DEPOSIT (acompte) ou BALANCE (solde).
    pub mode: Option<String>,
    /// Pourcentage du devis facturé en acompte.
    pub percent: Option<f64>,
    /// Facturer quand même un devis déjà facturé (après avertissement).
    pub force: Option<bool>,
}

impl ConvertInput {
    pub fn full() -> Self {
        Self { mode: None, percent: None, force: None }
    }
}

/// Convertit un devis en facture brouillon (numéro provisoire, FAC à l'émission)
/// liée au devis (quoteId), émise aujourd'hui, avec la mention TVA du devis :
/// - FULL : mêmes titre et lignes ;
/// - DEPOSIT : une ligne « Acompte de X % » sur le total du devis ;
/// - BALANCE : les lignes du devis moins les acomptes déjà facturés.
/// Le devis passe en « Accepté ». Un devis déjà facturé n'est refacturé qu'avec `force`.
#[tauri::command(async)]
pub fn convert_quote_to_invoice(state: State<'_, AppState>, id: String, options: Option<ConvertInput>) -> R<Value> {
    let mut conn = lock(&state)?;
    let invoice = convert_quote(&mut conn, &id, &options.unwrap_or_else(ConvertInput::full))?;
    crate::paperless::nudge();
    Ok(invoice)
}

/// Répartit un montant HT entre les taux de TVA du devis, au prorata des bases ;
/// le dernier taux reçoit l'écart d'arrondi.
fn prorata(amount: f64, bases: &[(Option<f64>, f64)]) -> Vec<(Option<f64>, f64)> {
    let total: f64 = bases.iter().map(|b| b.1).sum();
    let mut left = amount;
    let mut out = Vec::new();
    for (i, (rate, base)) in bases.iter().enumerate() {
        let share = if i + 1 == bases.len() { round2(left) } else { round2(amount * base / total) };
        left -= share;
        out.push((*rate, share));
    }
    out
}

pub fn convert_quote(conn: &mut Connection, id: &str, opts: &ConvertInput) -> R<Value> {
    let uid = user_id(conn)?;
    let quote = row(conn, "SELECT * FROM quote WHERE id = ? AND userId = ?", [id, &uid])?.ok_or("Devis introuvable")?;
    let lines = rows(conn, "SELECT * FROM quote_line WHERE quoteId = ? ORDER BY createdAt, rowid", [id])?;
    if lines.is_empty() {
        return Err("Le devis n'a aucune ligne à facturer".into());
    }
    let contact_id = get_str(&quote, "contactId").unwrap_or_default();
    let quote_number = get_str(&quote, "number").unwrap_or_default();
    let title = get_str(&quote, "title").filter(|t| !t.is_empty());
    let mode = opts.mode.as_deref().unwrap_or("FULL");
    let force = opts.force == Some(true);

    let invoices = linked_invoices(conn, id, &uid)?;
    let deposits: Vec<&Value> = invoices.iter().filter(|i| i["type"] == "DEPOSIT").collect();
    let finals: Vec<&Value> = invoices.iter().filter(|i| i["type"] != "DEPOSIT").collect();
    if !force {
        if let Some(f) = finals.first() {
            return Err(format!(
                "Ce devis a déjà été facturé ({}). Confirmez pour créer une autre facture.",
                f["number"].as_str().unwrap_or_default()
            ));
        }
        if mode == "FULL" && !deposits.is_empty() {
            return Err("Des acomptes ont déjà été facturés sur ce devis : créez plutôt la facture de solde.".into());
        }
    }
    let quote_total = round2(lines_total(Some(&Value::Array(lines.iter().cloned().map(Value::Object).collect()))));
    let deposits_total: f64 = deposits.iter().map(|d| d["total"].as_f64().unwrap_or(0.0)).sum();

    let company = vat::Company::load(conn, &uid)?;
    let treatment = vat::carry(conn, &company, &quote, &today_iso())?;
    let line_rate = |rate: Option<f64>| vat::line_rate(Some(treatment), rate, company.default_rate);
    // Base HT du devis pour chaque taux de TVA de la facture.
    let mut bases: Vec<(Option<f64>, f64)> = Vec::new();
    for l in &lines {
        let rate = line_rate(l["vatRate"].as_f64())?;
        let base = lines_total(Some(&json!([l])));
        match bases.iter_mut().find(|b| b.0 == rate) {
            Some(b) => b.1 += base,
            None => bases.push((rate, base)),
        }
    }

    // (type, titre, lignes : libellé, prix, quantité, produit, taux de TVA)
    let mut new_lines: Vec<LineKey> = Vec::new();
    let (kind, invoice_title) = match mode {
        "FULL" | "BALANCE" => {
            for l in &lines {
                new_lines.push((
                    get_str(l, "label").unwrap_or_default(),
                    get_f64(l, "unitPrice"),
                    round2(l.get("quantity").and_then(|v| v.as_f64()).unwrap_or(1.0)),
                    get_str(l, "productId"),
                    line_rate(l["vatRate"].as_f64())?,
                ));
            }
            if mode == "BALANCE" {
                for d in &deposits {
                    let mut label = format!(
                        "Acompte déjà facturé : facture {} du {}",
                        d["number"].as_str().unwrap_or_default(),
                        fr_date(d["issuedAt"].as_str().unwrap_or_default())
                    );
                    if d["credited"].as_f64().unwrap_or(0.0) > 0.0 {
                        label.push_str(" (avoir déduit)");
                    }
                    // La TVA de l'acompte est déduite aux taux où elle a été facturée. Un acompte
                    // facturé sans TVA (franchise) réduit la base restant à taxer, au prorata.
                    for part in d["byRate"].as_array().into_iter().flatten() {
                        let (rate, amount) = (part[0].as_f64().unwrap_or(0.0), part[1].as_f64().unwrap_or(0.0));
                        let shares = if rate > 0.0 { vec![(line_rate(Some(rate))?, amount)] } else { prorata(amount, &bases) };
                        for (rate, share) in shares.into_iter().filter(|s| s.1 != 0.0) {
                            new_lines.push((label.clone(), -share, 1.0, None, rate));
                        }
                    }
                }
                let t = match &title {
                    Some(t) => format!("Solde — {t}"),
                    None => format!("Solde du devis {quote_number}"),
                };
                ("BALANCE", Some(t))
            } else {
                ("STANDARD", title.clone())
            }
        }
        "DEPOSIT" => {
            let pct = opts.percent.filter(|p| *p > 0.0 && *p <= 100.0).ok_or("Pourcentage d'acompte invalide (entre 0 et 100)")?;
            let amount = round2(quote_total * pct / 100.0);
            if !force && deposits_total + amount > quote_total + 0.005 {
                return Err(format!(
                    "Les acomptes dépasseraient le total du devis ({} € déjà facturés sur {} €).",
                    fr_number(deposits_total),
                    fr_number(quote_total)
                ));
            }
            let mut label = format!("Acompte de {} % sur le devis {quote_number}", fr_number(pct));
            if let Some(t) = &title {
                label.push_str(&format!(" — {t}"));
            }
            // Devis à plusieurs taux de TVA : l'acompte est réparti au prorata.
            let shares = prorata(amount, &bases);
            let several = shares.len() > 1;
            for (rate, share) in shares {
                let label = match rate.filter(|_| several) {
                    Some(r) => format!("{label} (part à {} %)", fr_number(r)),
                    None => label.clone(),
                };
                new_lines.push((label, share, 1.0, None, rate));
            }
            let t = match &title {
                Some(t) => format!("Acompte — {t}"),
                None => format!("Acompte sur le devis {quote_number}"),
            };
            ("DEPOSIT", Some(t))
        }
        other => return Err(format!("Mode de conversion inconnu : {other}")),
    };

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let invoice_id = new_id();
    let number = provisional_number(&invoice_id);
    let ts = now();
    exec(
        &tx,
        "INSERT INTO invoice (id, number, title, type, status, vatMention, issuedAt, paidAt, dueDate, quoteId, contactId, userId, createdAt, updatedAt, vatTreatment)
         VALUES (?1, ?2, ?3, ?4, 'DRAFT', ?5, ?6, NULL, NULL, ?7, ?8, ?9, ?10, ?10, ?11)",
        params![
            invoice_id,
            number,
            invoice_title,
            kind,
            treatment == vat::FRANCHISE,
            today_iso(),
            id,
            contact_id,
            uid,
            ts,
            treatment
        ],
    )?;
    for (label, price, qty, product, rate) in &new_lines {
        exec(
            &tx,
            "INSERT INTO invoice_line (id, label, unitPrice, quantity, productId, invoiceId, createdAt, vatRate) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![new_id(), label, round2(*price), qty, product, invoice_id, ts, rate],
        )?;
    }
    if get_str(&quote, "status").as_deref() != Some("ACCEPTED") {
        let (sent, accepted, _) = status_dates(Some(&quote), "ACCEPTED", None)?;
        exec(
            &tx,
            "UPDATE quote SET status = 'ACCEPTED', sentAt = ?1, acceptedAt = ?2, rejectedAt = NULL, updatedAt = ?3 WHERE id = ?4",
            params![sent, accepted, ts, id],
        )?;
        log_status_change(&tx, &quote, "ACCEPTED", None)?;
    }
    tx.commit().s()?;
    Ok(json!({ "id": invoice_id, "number": number, "contactId": contact_id }))
}

#[tauri::command(async)]
pub fn delete_quote(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    if exec(&conn, "DELETE FROM quote WHERE id = ? AND userId = ?", [&id, &uid])? == 0 {
        return Err("Devis introuvable".into());
    }
    // Devis déjà envoyé à Paperless : il y est supprimé aussi.
    crate::paperless::nudge();
    Ok(())
}

// ── Devis en attente de réponse ─────────────────────────────────────────────

/// Devis envoyés sans réponse, ceux qui expirent le plus tôt d'abord : carte
/// « Devis en attente » du tableau de bord.
#[tauri::command(async)]
pub fn get_pending_quotes(state: State<'_, AppState>) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    pending_quotes(&conn, &uid)
}

pub fn pending_quotes(conn: &Connection, uid: &str) -> R<Vec<Value>> {
    refresh_expired_quotes(conn)?;
    let mut list = rows(conn, "SELECT * FROM quote WHERE userId = ? AND status = 'SENT'", [uid])?;
    attach_children(conn, &mut list, "lines", "quote_line", "quoteId", "rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    let today = today();
    let mut out: Vec<Value> = list
        .iter()
        .map(|q| {
            let days_left = get_str(q, "validUntil").as_deref().and_then(day_of).map(|d| (d - today).num_days());
            let contact = q.get("contact").and_then(|c| c.as_object());
            json!({
                "id": q["id"],
                "number": q["number"],
                "title": q["title"],
                "issuedAt": q["issuedAt"],
                "sentAt": q["sentAt"],
                "validUntil": q["validUntil"],
                "daysLeft": days_left,
                "contactId": q["contactId"],
                "contactName": contact.map(contact_name).unwrap_or_else(|| "Contact".into()),
                "hasEmail": contact.and_then(|c| get_str(c, "email")).is_some_and(|e| !e.is_empty()),
                "total": round2(lines_total(q.get("lines"))),
                "reminderCount": q.get("reminderCount").and_then(|v| v.as_i64()).unwrap_or(0),
                "lastReminderAt": q["lastReminderAt"],
            })
        })
        .collect();
    out.sort_by_key(|q| q["daysLeft"].as_i64().unwrap_or(i64::MAX));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (TestDb, Connection, String) {
        let (db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        (db, conn, uid)
    }

    fn input(status: &str, lines: &[(&str, f64, f64)]) -> QuoteInput {
        QuoteInput {
            title: Some("Site web".into()),
            status: status.into(),
            issued_at: None,
            daily_rate: None,
            lines: lines
                .iter()
                .map(|(l, p, q)| LineInput { product_id: None, label: (*l).into(), unit_price: *p, quantity: *q, vat_rate: None })
                .collect(),
            valid_until: None,
            vat_mention: None,
            vat_treatment: None,
            payment_terms: None,
            execution_delay: None,
            notes: None,
            accepted_at: None,
            force: None,
        }
    }

    fn create(conn: &mut Connection, data: QuoteInput) -> String {
        insert_quote(conn, "c1", data).unwrap()["id"].as_str().unwrap().to_string()
    }

    fn quote(conn: &Connection, id: &str) -> Obj {
        row(conn, "SELECT * FROM quote WHERE id = ?", [id]).unwrap().unwrap()
    }

    #[test]
    fn new_quote_gets_legal_defaults() {
        let (_db, mut conn, uid) = setup();
        let mut data = input("DRAFT", &[("Design", 500.0, 2.0)]);
        data.issued_at = Some("2026-12-01".into());
        let id = create(&mut conn, data);
        let q = quote(&conn, &id);
        assert_eq!(get_str(&q, "number").as_deref(), Some("DEV-ACME-001"));
        assert_eq!(get_str(&q, "validUntil").as_deref(), Some("2026-12-31T00:00:00.000Z"), "30 jours par défaut");
        assert_eq!(q["vatMention"], json!(true), "franchise de TVA par défaut");
        assert_eq!(get_str(&q, "paymentTerms").as_deref(), Some(DEFAULT_PAYMENT_TERMS));
        assert!(get_str(&q, "sentAt").is_none());

        // Réglages de l'entreprise : validité, conditions, numéro de TVA.
        exec(&conn, "INSERT INTO company_settings (id, vatNumber, quoteValidityDays, quotePaymentTerms, userId, createdAt, updatedAt) VALUES ('cs', 'FR123', 15, '30 % à la commande', ?1, '2026', '2026')", [&uid]).unwrap();
        let mut data = input("DRAFT", &[("Design", 500.0, 2.0)]);
        data.issued_at = Some("2026-12-01".into());
        let id = create(&mut conn, data);
        let q = quote(&conn, &id);
        assert_eq!(get_str(&q, "number").as_deref(), Some("DEV-ACME-002"));
        assert_eq!(get_str(&q, "validUntil").as_deref(), Some("2026-12-16T00:00:00.000Z"));
        assert_eq!(q["vatMention"], json!(true), "un n° de TVA ne fait pas sortir de la franchise");
        assert_eq!(get_str(&q, "paymentTerms").as_deref(), Some("30 % à la commande"));
    }

    #[test]
    fn sent_quote_expires_after_validity_date() {
        let (_db, mut conn, uid) = setup();
        let expired = create(&mut conn, input("SENT", &[("Dev", 450.0, 2.0)]));
        exec(&conn, "UPDATE quote SET validUntil = '2020-01-31T00:00:00.000Z' WHERE id = ?", [&expired]).unwrap();
        let today_valid = create(&mut conn, input("SENT", &[("Dev", 450.0, 2.0)]));
        let today = parse_date(&super::today().format("%Y-%m-%d").to_string()).unwrap();
        exec(&conn, "UPDATE quote SET validUntil = ?1 WHERE id = ?2", params![today, today_valid]).unwrap();
        let draft = create(&mut conn, input("DRAFT", &[("Dev", 450.0, 2.0)]));
        exec(&conn, "UPDATE quote SET validUntil = '2020-01-31T00:00:00.000Z' WHERE id = ?", [&draft]).unwrap();
        let no_validity = create(&mut conn, input("SENT", &[("Dev", 450.0, 2.0)]));
        exec(&conn, "UPDATE quote SET validUntil = NULL WHERE id = ?", [&no_validity]).unwrap();

        let pending = pending_quotes(&conn, &uid).unwrap();
        assert_eq!(get_str(&quote(&conn, &expired), "status").as_deref(), Some("EXPIRED"));
        assert_eq!(get_str(&quote(&conn, &today_valid), "status").as_deref(), Some("SENT"), "valable jusqu'au jour inclus");
        assert_eq!(get_str(&quote(&conn, &draft), "status").as_deref(), Some("DRAFT"), "un brouillon n'expire pas");
        assert_eq!(get_str(&quote(&conn, &no_validity), "status").as_deref(), Some("SENT"));
        // En attente : le devis qui expire aujourd'hui d'abord, puis celui sans date.
        assert_eq!(pending.len(), 2);
        assert_eq!(pending[0]["id"], today_valid.as_str());
        assert_eq!(pending[0]["daysLeft"], 0);
        assert_eq!(pending[0]["total"], 900.0);
        assert_eq!(pending[0]["contactName"], "Acme");
        assert_eq!(pending[1]["daysLeft"], Value::Null);
    }

    #[test]
    fn sent_quote_is_locked_but_status_can_change() {
        let (_db, mut conn, _uid) = setup();
        let id = create(&mut conn, input("DRAFT", &[("Design", 500.0, 2.0)]));
        // Brouillon : modifiable librement.
        apply_quote_update(&mut conn, &id, input("DRAFT", &[("Design", 600.0, 2.0)])).unwrap();
        change_quote_status(&conn, &id, "SENT", None).unwrap();
        let q = quote(&conn, &id);
        assert!(get_str(&q, "sentAt").is_some(), "date d'envoi posée");

        let err = apply_quote_update(&mut conn, &id, input("SENT", &[("Design", 700.0, 2.0)])).unwrap_err();
        assert_eq!(err, LOCKED);
        let mut changed_terms = input("SENT", &[("Design", 600.0, 2.0)]);
        changed_terms.payment_terms = Some("Autre".into());
        assert!(apply_quote_update(&mut conn, &id, changed_terms).is_err());
        assert!(apply_quote_update(&mut conn, &id, input("DRAFT", &[("Design", 600.0, 2.0)])).is_err());
        assert!(change_quote_status(&conn, &id, "DRAFT", None).is_err());

        // Statut seul : accepté avec la date de signature, trace dans l'historique.
        let mut accept = input("ACCEPTED", &[("Design", 600.0, 2.0)]);
        accept.accepted_at = Some("2026-12-10".into());
        apply_quote_update(&mut conn, &id, accept).unwrap();
        let q = quote(&conn, &id);
        assert_eq!(get_str(&q, "acceptedAt").as_deref(), Some("2026-12-10T00:00:00.000Z"));
        // (lu sans `rows` : la colonne « content » y est décodée comme du JSON)
        let events: Vec<(String, String)> = conn
            .prepare("SELECT type, content FROM contact_event WHERE contactId = 'c1'")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].0, "QUOTE_STATUS");
        assert!(events[0].1.contains("bon pour accord du 10/12/2026"), "{}", events[0].1);

        change_quote_status(&conn, &id, "REJECTED", None).unwrap();
        let q = quote(&conn, &id);
        assert!(get_str(&q, "acceptedAt").is_none());
        assert!(get_str(&q, "rejectedAt").is_some());
        assert!(change_quote_status(&conn, &id, "UNKNOWN", None).is_err());

        // Modification forcée : contenu modifiable, et retour en brouillon possible.
        let mut forced = input("DRAFT", &[("Design", 700.0, 2.0)]);
        forced.force = Some(true);
        apply_quote_update(&mut conn, &id, forced).unwrap();
        let q = quote(&conn, &id);
        assert_eq!(get_str(&q, "status").as_deref(), Some("DRAFT"));
        assert!(get_str(&q, "rejectedAt").is_none());
    }

    #[test]
    fn duplicate_creates_a_new_draft_with_same_content() {
        let (_db, mut conn, _uid) = setup();
        let mut data = input("SENT", &[("Design", 500.0, 2.0), ("Dev", 450.0, 1.5)]);
        data.vat_treatment = Some("OUTSIDE_SCOPE".into());
        data.execution_delay = Some("Livraison sous 4 semaines".into());
        data.notes = Some("Frais de déplacement inclus".into());
        data.payment_terms = Some("50 % à la commande".into());
        let id = create(&mut conn, data);
        change_quote_status(&conn, &id, "REJECTED", None).unwrap();

        let dup = duplicate(&mut conn, &id).unwrap();
        let new_id = dup["id"].as_str().unwrap();
        assert_eq!(dup["number"], "DEV-ACME-002");
        let q = quote(&conn, new_id);
        assert_eq!(get_str(&q, "status").as_deref(), Some("DRAFT"));
        assert_eq!(get_str(&q, "vatTreatment").as_deref(), Some("OUTSIDE_SCOPE"), "régime choisi à la main gardé");
        assert_eq!(q["vatMention"], json!(false));
        assert_eq!(get_str(&q, "executionDelay").as_deref(), Some("Livraison sous 4 semaines"));
        assert_eq!(get_str(&q, "notes").as_deref(), Some("Frais de déplacement inclus"));
        assert_eq!(get_str(&q, "paymentTerms").as_deref(), Some("50 % à la commande"));
        assert!(get_str(&q, "validUntil").is_some());
        let lines = rows(&conn, "SELECT label, quantity FROM quote_line WHERE quoteId = ? ORDER BY rowid", [new_id]).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(get_f64(&lines[1], "quantity"), 1.5);
        assert_eq!(get_str(&quote(&conn, &id), "status").as_deref(), Some("REJECTED"), "l'original est inchangé");
    }

    fn invoice_lines(conn: &Connection, id: &str) -> Vec<(String, f64, f64)> {
        rows(conn, "SELECT label, unitPrice, quantity FROM invoice_line WHERE invoiceId = ? ORDER BY rowid", [id])
            .unwrap()
            .iter()
            .map(|l| (get_str(l, "label").unwrap(), get_f64(l, "unitPrice"), get_f64(l, "quantity")))
            .collect()
    }

    #[test]
    fn deposit_then_balance_invoices() {
        let (_db, mut conn, _uid) = setup();
        let id = create(&mut conn, input("SENT", &[("Design", 500.0, 2.0), ("Dev", 450.0, 5.0)])); // 3 250 €
        let deposit = |pct: f64, force: bool| ConvertInput { mode: Some("DEPOSIT".into()), percent: Some(pct), force: Some(force) };

        let dep = convert_quote(&mut conn, &id, &deposit(30.0, false)).unwrap();
        let dep_id = dep["id"].as_str().unwrap();
        let inv = row(&conn, "SELECT * FROM invoice WHERE id = ?", [dep_id]).unwrap().unwrap();
        assert_eq!(get_str(&inv, "type").as_deref(), Some("DEPOSIT"));
        assert_eq!(get_str(&inv, "quoteId").as_deref(), Some(id.as_str()));
        assert_eq!(get_str(&inv, "title").as_deref(), Some("Acompte — Site web"));
        assert_eq!(inv["vatMention"], json!(true), "mention TVA reprise du devis");
        assert_eq!(
            invoice_lines(&conn, dep_id),
            [("Acompte de 30 % sur le devis DEV-ACME-001 — Site web".to_string(), 975.0, 1.0)]
        );
        let q = quote(&conn, &id);
        assert_eq!(get_str(&q, "status").as_deref(), Some("ACCEPTED"));
        assert_eq!(get_str(&q, "acceptedAt"), Some(today_iso()));
        assert_eq!(get_str(&q, "issuedAt"), Some(today_iso()));

        // Acomptes plafonnés au total ; facture complète refusée une fois un acompte facturé.
        assert!(convert_quote(&mut conn, &id, &deposit(80.0, false)).unwrap_err().contains("dépasseraient"));
        assert!(convert_quote(&mut conn, &id, &deposit(0.0, false)).is_err());
        assert!(convert_quote(&mut conn, &id, &ConvertInput::full()).unwrap_err().contains("solde"));

        // Un acompte annulé ne compte plus.
        let cancelled = convert_quote(&mut conn, &id, &deposit(10.0, false)).unwrap();
        exec(&conn, "UPDATE invoice SET status = 'CANCELLED' WHERE id = ?", [cancelled["id"].as_str().unwrap()]).unwrap();

        let bal = convert_quote(&mut conn, &id, &ConvertInput { mode: Some("BALANCE".into()), percent: None, force: None }).unwrap();
        let bal_id = bal["id"].as_str().unwrap();
        let inv = row(&conn, "SELECT * FROM invoice WHERE id = ?", [bal_id]).unwrap().unwrap();
        assert_eq!(get_str(&inv, "type").as_deref(), Some("BALANCE"));
        assert_eq!(get_str(&inv, "title").as_deref(), Some("Solde — Site web"));
        let lines = invoice_lines(&conn, bal_id);
        assert_eq!(lines.len(), 3);
        assert!(lines[2].0.starts_with("Acompte déjà facturé : facture BROUILLON-"));
        assert_eq!(lines[2].1, -975.0);
        let total: f64 = lines.iter().map(|(_, p, q)| p * q).sum();
        assert_eq!(total, 2275.0);

        // Déjà soldé : nouvelle facture seulement avec confirmation.
        let err = convert_quote(&mut conn, &id, &ConvertInput::full()).unwrap_err();
        assert!(err.contains("déjà été facturé"), "{err}");
        let forced = ConvertInput { mode: None, percent: None, force: Some(true) };
        assert!(convert_quote(&mut conn, &id, &forced).is_ok());

        let linked = linked_invoices(&conn, &id, &user_id(&conn).unwrap()).unwrap();
        assert_eq!(linked.len(), 3, "acompte, solde et facture forcée ; pas l'acompte annulé");
        // Une seule trace d'acceptation dans l'historique.
        let events: i64 = conn.query_row("SELECT COUNT(*) FROM contact_event WHERE type = 'QUOTE_STATUS'", [], |r| r.get(0)).unwrap();
        assert_eq!(events, 1);
    }

    #[test]
    fn deposits_split_vat_by_rate_and_balance_matches_the_quote() {
        let (_db, mut conn, uid) = setup();
        exec(&conn, "INSERT INTO company_settings (id, vatSince, userId, createdAt, updatedAt) VALUES ('cs', '2020-01-01', ?1, '2026', '2026')", [&uid]).unwrap();
        let mut data = input("SENT", &[("Dev", 1000.0, 1.0), ("Livre", 333.33, 1.0)]);
        data.lines[1].vat_rate = Some(5.5);
        let id = create(&mut conn, data);
        let lines_of = |conn: &Connection, v: &Value| {
            let lines = rows(conn, "SELECT unitPrice, quantity, vatRate FROM invoice_line WHERE invoiceId = ? ORDER BY rowid", [v["id"].as_str().unwrap()]).unwrap();
            Value::Array(lines.into_iter().map(Value::Object).collect())
        };
        let deposit = convert_quote(&mut conn, &id, &ConvertInput { mode: Some("DEPOSIT".into()), percent: Some(30.0), force: None }).unwrap();
        let deposit_lines = lines_of(&conn, &deposit);
        assert_eq!(vat::breakdown(Some(&deposit_lines)), vec![(20.0, 300.0, 60.0), (5.5, 100.0, 5.5)]);
        // Acompte facturé avant le passage à la TVA : il réduit la base au prorata des taux.
        let old = convert_quote(&mut conn, &id, &ConvertInput { mode: Some("DEPOSIT".into()), percent: Some(10.0), force: None }).unwrap();
        exec(&conn, "UPDATE invoice_line SET vatRate = NULL WHERE invoiceId = ?", [old["id"].as_str().unwrap()]).unwrap();

        let balance = convert_quote(&mut conn, &id, &ConvertInput { mode: Some("BALANCE".into()), percent: None, force: None }).unwrap();
        let balance_lines = lines_of(&conn, &balance);
        assert_eq!(vat::breakdown(Some(&balance_lines)), vec![(20.0, 600.0, 120.0), (5.5, 200.0, 11.0)]);
    }

    #[test]
    fn empty_quote_cannot_be_converted() {
        let (_db, mut conn, _uid) = setup();
        let id = create(&mut conn, input("DRAFT", &[]));
        assert!(convert_quote(&mut conn, &id, &ConvertInput::full()).unwrap_err().contains("aucune ligne"));
    }

    #[test]
    fn helpers() {
        assert_eq!(add_days("2026-12-16T14:00:00.000Z", 30).unwrap(), "2027-01-15T00:00:00.000Z");
        assert_eq!(fr_number(30.0), "30");
        assert_eq!(fr_number(33.5), "33,5");
        assert_eq!(fr_date("2026-03-05T00:00:00.000Z"), "05/03/2026");
    }
}
