//! Devis et factures (app/actions/invoices.ts, app/actions/quotes.ts).
//! Numéros : devis par client (DEV-CLIENT-NNN, ci-dessous), factures et avoirs
//! en séries annuelles attribuées à l'émission (numbering.rs).

use rusqlite::{params, Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;
use unicode_normalization::UnicodeNormalization;

use crate::db::*;
use crate::numbering::{ensure_numbering, provisional_number};
use crate::vat;

// ── Numérotation des devis : DEV-CODE-NNN ──────────────────────────────────────────

const CODE_MAX_LENGTH: usize = 12;

pub fn slugify_contact_code(value: &str) -> String {
    let stripped: String = value.nfd().filter(|c| !('\u{0300}'..='\u{036f}').contains(c)).collect();
    stripped
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        .take(CODE_MAX_LENGTH)
        .collect()
}

fn ensure_contact_code(conn: &Connection, contact: &Obj, user_id: &str) -> R<String> {
    if let Some(code) = get_str(contact, "code").filter(|c| !c.is_empty()) {
        return Ok(code);
    }
    let source = ["company", "lastName", "firstName"]
        .iter()
        .find_map(|k| get_str(contact, k).filter(|s| !s.is_empty()))
        .unwrap_or_default();
    let mut base = slugify_contact_code(&source);
    if base.is_empty() {
        base = "CLIENT".into();
    }
    let mut code = base.clone();
    let mut i = 2;
    while row(conn, "SELECT id FROM contact WHERE userId = ? AND code = ?", [user_id, &code])?.is_some() {
        code = format!("{base}{i}");
        i += 1;
    }
    exec(
        conn,
        "UPDATE contact SET code = ? WHERE id = ?",
        [&code, &get_str(contact, "id").unwrap_or_default()],
    )?;
    Ok(code)
}

/// `parseInt` : chiffres de tête, 0 à défaut.
fn leading_int(s: &str) -> i64 {
    let digits: String = s.trim_start().chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().unwrap_or(0)
}

/// Prochain numéro de devis du contact : max(séquence)+1. Appelé dans une
/// transaction IMMEDIATE (verrou d'écriture SQLite) : pas de doublon possible.
pub fn next_quote_number(conn: &Connection, contact_id: &str, user_id: &str) -> R<String> {
    let prefix = "DEV";
    let contact = row(
        conn,
        "SELECT id, code, company, lastName, firstName FROM contact WHERE id = ? AND userId = ?",
        [contact_id, user_id],
    )?
    .ok_or("Contact introuvable")?;
    let code = ensure_contact_code(conn, &contact, user_id)?;
    let start = format!("{prefix}-{code}-");
    let existing = rows(
        conn,
        "SELECT number FROM quote WHERE userId = ?1 AND substr(number, 1, length(?2)) = ?2",
        params![user_id, start],
    )?;
    let last = existing
        .iter()
        .filter_map(|d| get_str(d, "number"))
        .map(|n| leading_int(n.get(start.len()..).unwrap_or("")))
        .max()
        .unwrap_or(0);
    Ok(format!("{start}{:03}", last + 1))
}

// ── Entrées ─────────────────────────────────────────────────────────────────

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineInput {
    pub product_id: Option<String>,
    pub label: String,
    pub unit_price: f64,
    /// Quantité, décimale possible (0,5 jour) : arrondie à 2 décimales.
    pub quantity: f64,
    /// Taux de TVA en % (documents avec TVA française) ; absent = taux par défaut.
    pub vat_rate: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceInput {
    pub title: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub status: String,
    pub issued_at: Option<String>,
    pub lines: Vec<LineInput>,
    pub paid_at: Option<String>,
    pub due_date: Option<String>,
    pub quote_id: Option<String>,
    pub vat_mention: Option<bool>,
    /// Régime de TVA (vat.rs) ; absent = proposé selon le client à la création,
    /// inchangé à la modification.
    pub vat_treatment: Option<String>,
    /// Modification volontaire d'une facture émise (bouton « Modifier quand même »).
    pub force: Option<bool>,
    /// Nature de l'opération : GOODS, SERVICES ou MIXED ; "" = celle des
    /// paramètres fiscaux ; absent = inchangée.
    pub operation_nature: Option<String>,
    /// Adresse de livraison (si différente de celle du client) ; absente = inchangée.
    pub delivery: Option<DeliveryInput>,
    /// Mode de règlement (livre des recettes) : voir PAYMENT_METHODS ; "" = non
    /// renseigné ; absent = inchangé. Effacé quand la facture n'est plus payée.
    pub payment_method: Option<String>,
}

/// Modes de règlement du livre des recettes (libellés dans src/lib/payment-methods.ts).
pub(crate) const PAYMENT_METHODS: &[&str] = &["TRANSFER", "CHECK", "CARD", "CASH", "DIRECT_DEBIT", "ONLINE", "OTHER"];

/// None = inchangé, Some(None) = non renseigné, Some(Some(m)) = mode connu.
pub(crate) fn parse_payment_method(v: &Option<String>) -> R<Option<Option<String>>> {
    match v.as_deref() {
        None => Ok(None),
        Some("") => Ok(Some(None)),
        Some(m) if PAYMENT_METHODS.contains(&m) => Ok(Some(Some(m.to_string()))),
        Some(_) => Err("Mode de règlement inconnu".into()),
    }
}

#[derive(Deserialize, Default, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryInput {
    pub address: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    pub country: Option<String>,
}

impl DeliveryInput {
    pub(crate) fn normalized(&self) -> R<[Option<String>; 4]> {
        let country = non_empty_opt(&self.country.as_ref().map(|c| c.trim().to_uppercase()));
        if let Some(c) = &country {
            if c.len() != 2 || !c.chars().all(|c| c.is_ascii_uppercase()) {
                return Err("Pays de livraison : code à 2 lettres (FR, BE…)".into());
            }
        }
        let t = |v: &Option<String>| non_empty_opt(&v.as_ref().map(|s| s.trim().to_string()));
        let out = [t(&self.address), t(&self.postal_code), t(&self.city), country];
        if out.iter().any(|v| v.is_some()) && (out[0].is_none() || out[2].is_none()) {
            return Err("Adresse de livraison incomplète : indiquez au moins la rue et la ville".into());
        }
        Ok(out)
    }

    fn of(invoice: &Obj) -> [Option<String>; 4] {
        ["deliveryAddress", "deliveryPostalCode", "deliveryCity", "deliveryCountry"].map(|k| get_str(invoice, k))
    }
}

pub(crate) fn parse_operation_nature(v: &Option<String>) -> R<Option<Option<String>>> {
    match v.as_deref() {
        None => Ok(None),
        Some("") => Ok(Some(None)),
        Some(n @ ("GOODS" | "SERVICES" | "MIXED")) => Ok(Some(Some(n.to_string()))),
        Some(_) => Err("Nature d'opération inconnue".into()),
    }
}

pub(crate) fn opt_date(v: &Option<String>) -> R<Option<String>> {
    match v.as_deref().filter(|s| !s.is_empty()) {
        Some(s) => parse_date(s).map(Some),
        None => Ok(None),
    }
}

pub(crate) fn non_empty_opt(v: &Option<String>) -> Option<String> {
    v.as_deref().filter(|s| !s.is_empty()).map(String::from)
}

pub(crate) fn insert_lines(
    conn: &Connection,
    table: &str,
    fk: &str,
    parent_id: &str,
    lines: &[LineInput],
    treatment: Option<&str>,
    default_rate: f64,
) -> R<()> {
    for l in lines {
        insert_line(conn, table, fk, parent_id, l, vat::line_rate(treatment, l.vat_rate, default_rate)?)?;
    }
    Ok(())
}

pub(crate) fn insert_line(conn: &Connection, table: &str, fk: &str, parent_id: &str, l: &LineInput, rate: Option<f64>) -> R<()> {
    exec(
        conn,
        &format!(
            "INSERT INTO {table} (id, label, unitPrice, quantity, productId, {fk}, createdAt, vatRate) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)"
        ),
        params![new_id(), l.label, round2(l.unit_price), round2(l.quantity), non_empty_opt(&l.product_id), parent_id, now(), rate],
    )?;
    Ok(())
}

// ── Factures ────────────────────────────────────────────────────────────────

/// Avoir : numéro et date de la facture d'origine (mention et XML Factur-X).
pub(crate) fn attach_credited(conn: &Connection, list: &mut [Obj]) -> R<()> {
    attach_one(conn, list, "creditedInvoice", "invoice", "creditedInvoiceId", "number, issuedAt")
}

pub(crate) const CONTACT_BRIEF: &str = "id, firstName, lastName, company";
pub(crate) const CONTACT_FULL: &str =
    "id, type, firstName, lastName, company, email, phone, address, postalCode, city, country, siren, vatNumber";

#[tauri::command(async)]
pub fn get_all_invoices(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    refresh_overdue(&conn)?;
    let mut list = rows(&conn, "SELECT * FROM invoice WHERE userId = ? ORDER BY createdAt DESC", [uid])?;
    attach_children(&conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    attach_credited(&conn, &mut list)?;
    attach_one(&conn, &mut list, "contact", "contact", "contactId", CONTACT_BRIEF)?;
    Ok(list)
}

#[tauri::command(async)]
pub fn get_contact_invoices(state: State<'_, AppState>, contact_id: String) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    refresh_overdue(&conn)?;
    let mut list = rows(
        &conn,
        "SELECT * FROM invoice WHERE contactId = ? AND userId = ? ORDER BY createdAt DESC",
        [contact_id, uid],
    )?;
    attach_children(&conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    attach_credited(&conn, &mut list)?;
    Ok(list)
}

#[tauri::command(async)]
pub fn get_invoice_for_viewer(state: State<'_, AppState>, invoice_id: String) -> R<Option<Value>> {
    let conn = lock(&state)?;
    let user = current_user(&conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    refresh_overdue(&conn)?;
    let Some(inv) = row(&conn, "SELECT * FROM invoice WHERE id = ? AND userId = ?", [&invoice_id, &uid])? else {
        return Ok(None);
    };
    let mut list = vec![inv];
    attach_children(&conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    attach_credited(&conn, &mut list)?;
    attach_one(&conn, &mut list, "contact", "contact", "contactId", CONTACT_FULL)?;
    Ok(Some(json!({ "invoice": list.remove(0), "issuer": issuer(&conn, &user)? })))
}

#[tauri::command(async)]
pub fn create_invoice(state: State<'_, AppState>, contact_id: String, data: InvoiceInput) -> R<()> {
    insert_invoice(&mut *lock(&state)?, &contact_id, data)?;
    crate::paperless::nudge();
    Ok(())
}

/// Date de paiement à enregistrer : elle va avec le statut « Payée », car le livre
/// des recettes et le suivi fiscal comptent toute facture qui en porte une. Sans
/// date saisie, on garde celle déjà connue, sinon le jour même.
fn payment_date(data: &InvoiceInput, saved: Option<String>) -> R<Option<String>> {
    if data.status != "PAID" {
        return Ok(None);
    }
    Ok(Some(opt_date(&data.paid_at)?.or(saved).unwrap_or_else(today_iso)))
}

fn insert_invoice(conn: &mut Connection, contact_id: &str, data: InvoiceInput) -> R<String> {
    let uid = user_id(conn)?;
    if row(conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [contact_id, &uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    let paid_at = payment_date(&data, None)?;
    let payment_method = if paid_at.is_some() { parse_payment_method(&data.payment_method)?.flatten() } else { None };
    let ts = now();
    let issued_at = opt_date(&data.issued_at)?.unwrap_or_else(today_iso);
    let company = vat::Company::load(conn, &uid)?;
    let nature = parse_operation_nature(&data.operation_nature)?.flatten();
    let treatment = vat::resolve(conn, &company, contact_id, data.vat_treatment.as_deref(), nature.as_deref(), &issued_at)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let id = new_id();
    let number = provisional_number(&id);
    exec(
        &tx,
        "INSERT INTO invoice (id, number, title, type, status, vatMention, issuedAt, paidAt, dueDate, quoteId, contactId, userId, createdAt, updatedAt, paymentMethod, vatTreatment)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14, ?15)",
        params![
            id,
            number,
            non_empty_opt(&data.title),
            data.kind.clone().filter(|k| k != "CREDIT_NOTE").unwrap_or_else(|| "STANDARD".into()),
            data.status,
            treatment == vat::FRANCHISE,
            issued_at,
            paid_at,
            opt_date(&data.due_date)?,
            data.quote_id,
            contact_id,
            uid,
            ts,
            payment_method,
            treatment
        ],
    )?;
    insert_lines(&tx, "invoice_line", "invoiceId", &id, &data.lines, Some(treatment), company.default_rate)?;
    write_einvoicing_fields(&tx, &id, &data)?;
    ensure_numbering(&tx, &uid, &id)?;
    tx.commit().s()?;
    Ok(id)
}

/// Nature d'opération et adresse de livraison, quand le formulaire les envoie.
fn write_einvoicing_fields(conn: &Connection, id: &str, data: &InvoiceInput) -> R<()> {
    if let Some(nature) = parse_operation_nature(&data.operation_nature)? {
        exec(conn, "UPDATE invoice SET operationNature = ?1 WHERE id = ?2", params![nature, id])?;
    }
    if let Some(d) = &data.delivery {
        let [a, p, c, k] = d.normalized()?;
        exec(
            conn,
            "UPDATE invoice SET deliveryAddress = ?1, deliveryPostalCode = ?2, deliveryCity = ?3, deliveryCountry = ?4 WHERE id = ?5",
            params![a, p, c, k, id],
        )?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn update_invoice(state: State<'_, AppState>, id: String, data: InvoiceInput) -> R<()> {
    let mut conn = lock(&state)?;
    apply_invoice_update(&mut conn, &id, data)?;
    crate::paperless::nudge();
    Ok(())
}

fn apply_invoice_update(conn: &mut Connection, id: &str, data: InvoiceInput) -> R<()> {
    let uid = user_id(conn)?;
    let Some(current) = row(conn, "SELECT * FROM invoice WHERE id = ? AND userId = ?", [id, &uid])? else {
        return Err("Facture introuvable".into());
    };
    let mut list = vec![current];
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    let current = list.remove(0);
    check_issued_invoice_edit(&current, &data)?;
    if data.status == "PAID" && get_str(&current, "status").as_deref() != Some("PAID") {
        check_payable(conn, id)?;
    }

    // Date de paiement : une facture payée garde la sienne quand le formulaire
    // n'en envoie pas (l'éditeur), sinon elle était effacée à chaque enregistrement.
    let paid_at = payment_date(&data, get_str(&current, "paidAt"))?;
    // Mode de règlement : gardé tant que la facture reste payée, effacé sinon.
    let payment_method = match (&paid_at, parse_payment_method(&data.payment_method)?) {
        (None, _) => None,
        (Some(_), Some(m)) => m,
        (Some(_), None) => get_str(&current, "paymentMethod"),
    };
    let (treatment, vat_mention) = updated_vat(&current, data.vat_treatment.as_deref(), data.vat_mention)?;
    let company = vat::Company::load(conn, &uid)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    exec(
        &tx,
        // Type absent (page facture) : inchangé. Un avoir le reste, et on ne
        // transforme pas une facture en avoir (il passe par create_credit_note).
        "UPDATE invoice SET title = ?1,
         type = CASE WHEN type = 'CREDIT_NOTE' OR ?2 = 'CREDIT_NOTE' THEN type ELSE COALESCE(?2, type) END,
         status = ?3, vatMention = ?4, issuedAt = COALESCE(?5, issuedAt),
         paidAt = ?6, dueDate = ?7, updatedAt = ?8, paymentMethod = ?10, vatTreatment = ?11 WHERE id = ?9",
        params![
            non_empty_opt(&data.title),
            data.kind.clone(),
            data.status,
            vat_mention,
            opt_date(&data.issued_at)?,
            paid_at,
            opt_date(&data.due_date)?,
            now(),
            id,
            payment_method,
            treatment
        ],
    )?;
    exec(&tx, "DELETE FROM invoice_line WHERE invoiceId = ?", [id])?;
    insert_lines(&tx, "invoice_line", "invoiceId", id, &data.lines, treatment.as_deref(), company.default_rate)?;
    write_einvoicing_fields(&tx, id, &data)?;
    ensure_numbering(&tx, &uid, id)?;
    tx.commit().s()
}

/// Régime de TVA et mention de franchise après modification. Un document sans
/// régime (antérieur) le reste tant qu'on n'en choisit pas un.
pub(crate) fn updated_vat(current: &Obj, chosen: Option<&str>, mention: Option<bool>) -> R<(Option<String>, bool)> {
    let treatment = match chosen.filter(|t| !t.is_empty()) {
        Some(t) => Some(vat::parse(t)?.to_string()),
        None => get_str(current, "vatTreatment"),
    };
    let mention = match &treatment {
        Some(t) => t == vat::FRANCHISE,
        None => mention.unwrap_or_else(|| current.get("vatMention").is_some_and(truthy)),
    };
    Ok((treatment, mention))
}

/// Lignes comparables d'un document : libellé, prix, quantité, produit, taux de TVA.
pub(crate) type LineKey = (String, f64, f64, Option<String>, Option<f64>);

pub(crate) fn saved_line_keys(doc: &Obj) -> Vec<LineKey> {
    let lines = doc.get("lines").and_then(|l| l.as_array());
    lines
        .into_iter()
        .flatten()
        .map(|l| {
            (
                l["label"].as_str().unwrap_or_default().to_string(),
                round2(l["unitPrice"].as_f64().unwrap_or(0.0)),
                round2(l["quantity"].as_f64().unwrap_or(0.0)),
                l["productId"].as_str().filter(|s| !s.is_empty()).map(String::from),
                l["vatRate"].as_f64(),
            )
        })
        .collect()
}

/// Lignes saisies ; un taux absent du formulaire vaut celui de la ligne enregistrée.
pub(crate) fn input_line_keys(lines: &[LineInput], treatment: Option<&str>, saved: &[LineKey]) -> Vec<LineKey> {
    let taxed = treatment == Some(vat::DOMESTIC);
    lines
        .iter()
        .enumerate()
        .map(|(i, l)| {
            let rate = if taxed { l.vat_rate.or_else(|| saved.get(i).and_then(|s| s.4)) } else { None };
            (l.label.clone(), round2(l.unit_price), round2(l.quantity), non_empty_opt(&l.product_id), rate)
        })
        .collect()
}

/// Une facture émise (hors brouillon) est verrouillée : sans `force`, seul son
/// statut de règlement peut changer (envoyée, en retard, payée, annulée). Une
/// facture payée, ou tout changement de contenu, exige la modification forcée,
/// que l'interface ne propose qu'après un avertissement.
fn check_issued_invoice_edit(current: &Obj, data: &InvoiceInput) -> R<()> {
    let status = get_str(current, "status").unwrap_or_default();
    if status == "DRAFT" {
        return Ok(());
    }
    // Même en modification forcée : une pièce émise est numérotée, elle ne redevient pas brouillon.
    if data.status == "DRAFT" {
        return Err("Une facture émise ne peut pas repasser en brouillon : créez un avoir pour l'annuler.".into());
    }
    if data.force == Some(true) {
        return Ok(());
    }
    const LOCKED: &str = "Facture émise : verrouillée. Utilisez « Modifier quand même » ou créez un avoir.";
    if status == "PAID" && data.status != "PAID" {
        return Err(LOCKED.into());
    }
    let day = |v: Option<String>| v.map(|d| d.chars().take(10).collect::<String>());
    let same_title = non_empty_opt(&data.title) == get_str(current, "title").filter(|t| !t.is_empty());
    let same_type = data.kind.is_none() || data.kind == get_str(current, "type");
    let (treatment, mention) = updated_vat(current, data.vat_treatment.as_deref(), data.vat_mention)?;
    let same_vat = treatment.or_else(|| mention.then(|| vat::FRANCHISE.into())) == vat::treatment_of(current);
    let same_issued = data.issued_at.as_deref().filter(|s| !s.is_empty()).is_none()
        || day(opt_date(&data.issued_at)?) == day(get_str(current, "issuedAt"));
    let same_due = day(opt_date(&data.due_date)?) == day(get_str(current, "dueDate"));
    let old_lines = saved_line_keys(current);
    let new_lines = input_line_keys(&data.lines, vat::treatment_of(current).as_deref(), &old_lines);
    let same_nature = match parse_operation_nature(&data.operation_nature)? {
        None => true,
        Some(n) => n == get_str(current, "operationNature"),
    };
    let same_delivery = match &data.delivery {
        None => true,
        Some(d) => d.normalized()? == DeliveryInput::of(current),
    };
    if !(same_title && same_type && same_vat && same_issued && same_due && same_nature && same_delivery && old_lines == new_lines) {
        return Err(LOCKED.into());
    }
    Ok(())
}

pub(crate) fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().unwrap_or(0.0) != 0.0,
        _ => false,
    }
}

/// SQL : somme HT (négative ou nulle) des avoirs émis sur la facture de la ligne en cours.
const CREDITS_SQL: &str = "(SELECT COALESCE(SUM(ROUND(l.unitPrice * l.quantity, 2)), 0)
    FROM invoice c JOIN invoice_line l ON l.invoiceId = c.id
    WHERE c.creditedInvoiceId = invoice.id AND c.type = 'CREDIT_NOTE' AND c.status NOT IN ('DRAFT', 'CANCELLED'))";

/// SQL : avoir qui solde une facture annulée, donc jamais encaissée. Il n'y a
/// rien à rembourser : il ne compte pas dans les montants en attente.
pub(crate) const SETTLED_CREDIT_SQL: &str = "(type = 'CREDIT_NOTE' AND EXISTS (
    SELECT 1 FROM invoice s WHERE s.id = invoice.creditedInvoiceId AND s.status = 'CANCELLED'))";

/// Avoirs émis sur une facture, avec leurs lignes.
pub(crate) fn credit_notes(conn: &Connection, id: &str) -> R<Vec<Obj>> {
    let mut list = rows(
        conn,
        "SELECT id FROM invoice WHERE creditedInvoiceId = ? AND type = 'CREDIT_NOTE' AND status NOT IN ('DRAFT', 'CANCELLED')",
        [id],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    Ok(list)
}

/// Montant TTC (positif) des avoirs émis sur une facture.
pub(crate) fn credited_total(conn: &Connection, id: &str) -> R<f64> {
    let credits: f64 = credit_notes(conn, id)?.iter().map(|c| vat::gross_total(c.get("lines"))).sum();
    Ok(round2(-credits).max(0.0))
}

/// Factures impayées entièrement couvertes par des avoirs émis : « Annulée ».
fn cancel_credited(conn: &Connection) -> R<()> {
    exec(
        conn,
        &format!(
            "UPDATE invoice SET status = 'CANCELLED', updatedAt = ?1
             WHERE status IN ('SENT', 'OVERDUE') AND type != 'CREDIT_NOTE' AND {CREDITS_SQL} < 0
               AND (SELECT COALESCE(SUM(ROUND(unitPrice * quantity, 2)), 0) FROM invoice_line WHERE invoiceId = invoice.id)
                   + {CREDITS_SQL} < 0.005"
        ),
        [now()],
    )?;
    Ok(())
}

/// Refuse l'encaissement d'une facture annulée, et le « remboursement » d'un
/// avoir dont la facture n'a jamais été encaissée (chiffre d'affaires faussé).
fn check_payable(conn: &Connection, id: &str) -> R<()> {
    cancel_credited(conn)?;
    let inv = row(conn, &format!("SELECT status, {SETTLED_CREDIT_SQL} AS settled FROM invoice WHERE id = ?"), [id])?
        .ok_or("Facture introuvable")?;
    if get_str(&inv, "status").as_deref() == Some("CANCELLED") {
        return Err("Facture annulée : elle ne peut pas être marquée payée. Remettez-la d'abord en « Envoyée ».".into());
    }
    if get_f64(&inv, "settled") != 0.0 {
        return Err("Cet avoir annule une facture qui n'a pas été encaissée : il n'y a rien à rembourser.".into());
    }
    Ok(())
}

/// Statuts qui dépendent de la date et des avoirs : factures soldées par avoir
/// → « Annulée », échéance passée → « En retard ». Appelé avant chaque lecture
/// des factures, la date du jour est locale.
pub fn refresh_overdue(conn: &Connection) -> R<()> {
    cancel_credited(conn)?;
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    exec(
        conn,
        "UPDATE invoice SET status = 'OVERDUE', updatedAt = ?1
         WHERE status = 'SENT' AND type != 'CREDIT_NOTE' AND dueDate IS NOT NULL AND substr(dueDate, 1, 10) < ?2",
        params![now(), today],
    )?;
    Ok(())
}

/// Factures à encaisser (envoyées ou en retard, hors avoirs), les plus en
/// retard d'abord : carte « À encaisser » du tableau de bord.
#[tauri::command(async)]
pub fn get_receivables(state: State<'_, AppState>) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    receivables(&conn, &uid)
}

fn receivables(conn: &Connection, uid: &str) -> R<Vec<Value>> {
    refresh_overdue(conn)?;
    let mut list = rows(
        conn,
        "SELECT * FROM invoice WHERE userId = ? AND status IN ('SENT', 'OVERDUE') AND type != 'CREDIT_NOTE'",
        [uid],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    attach_one(conn, &mut list, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    // Avoir partiel : seul le reste dû est à encaisser.
    for inv in list.iter_mut() {
        let credited = credited_total(conn, &get_str(inv, "id").unwrap_or_default())?;
        inv.insert("credited".into(), json!(credited));
    }
    let today = chrono::Local::now().date_naive();
    let mut out: Vec<Value> = list
        .iter()
        .map(|inv| {
            let due = get_str(inv, "dueDate");
            let days_late = due
                .as_deref()
                .and_then(|d| chrono::NaiveDate::parse_from_str(d.get(..10).unwrap_or(d), "%Y-%m-%d").ok())
                .map(|d| (today - d).num_days())
                .unwrap_or(0)
                .max(0);
            let contact = inv.get("contact").and_then(|c| c.as_object());
            json!({
                "id": inv["id"],
                "number": inv["number"],
                "title": inv["title"],
                "status": inv["status"],
                "issuedAt": inv["issuedAt"],
                "dueDate": inv["dueDate"],
                "contactId": inv["contactId"],
                "contactName": contact.map(contact_name).unwrap_or_else(|| "Contact".into()),
                "hasEmail": contact.and_then(|c| get_str(c, "email")).is_some_and(|e| !e.is_empty()),
                "total": round2(vat::gross_total(inv.get("lines")) - get_f64(inv, "credited")),
                "credited": inv["credited"],
                "daysLate": days_late,
                "reminderCount": inv.get("reminderCount").and_then(|v| v.as_i64()).unwrap_or(0),
                "lastReminderAt": inv["lastReminderAt"],
            })
        })
        .collect();
    out.sort_by(|a, b| {
        b["daysLate"].as_i64().cmp(&a["daysLate"].as_i64()).then_with(|| {
            a["dueDate"].as_str().unwrap_or("9999").cmp(b["dueDate"].as_str().unwrap_or("9999"))
        })
    });
    Ok(out)
}

/// Source d'une duplication : la facture avec ses lignes (le plan — titre,
/// libellés, dates — est calculé côté interface par lib/invoice-duplicate.ts).
#[tauri::command(async)]
pub fn get_invoice_with_lines(state: State<'_, AppState>, id: String) -> R<Option<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    let Some(inv) = row(&conn, "SELECT * FROM invoice WHERE id = ? AND userId = ?", [&id, &uid])? else {
        return Ok(None);
    };
    let mut list = vec![inv];
    attach_children(&conn, &mut list, "lines", "invoice_line", "invoiceId", "createdAt, rowid")?;
    Ok(Some(list.remove(0)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicatePlan {
    pub title: Option<String>,
    pub labels: Vec<String>,
    pub issued_at: String,
    pub due_date: Option<String>,
}

#[tauri::command(async)]
pub fn create_invoice_duplicate(state: State<'_, AppState>, id: String, plan: DuplicatePlan) -> R<Value> {
    let mut conn = lock(&state)?;
    duplicate_invoice(&mut conn, &id, plan)
}

fn duplicate_invoice(conn: &mut Connection, id: &str, plan: DuplicatePlan) -> R<Value> {
    let uid = user_id(conn)?;
    let source = row(conn, "SELECT * FROM invoice WHERE id = ? AND userId = ?", [id, &uid])?
        .ok_or("Facture introuvable")?;
    let lines = rows(
        conn,
        "SELECT * FROM invoice_line WHERE invoiceId = ? ORDER BY createdAt, rowid",
        [id],
    )?;
    let contact_id = get_str(&source, "contactId").unwrap_or_default();
    let issued_at = parse_date(&plan.issued_at)?;
    let company = vat::Company::load(conn, &uid)?;
    let treatment = vat::carry(conn, &company, &source, &issued_at)?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let new_id_ = new_id();
    let number = provisional_number(&new_id_);
    let ts = now();
    exec(
        &tx,
        // Sans lien vers le devis : la copie facture une autre période, elle ne
        // doit être ni déduite du solde ni comptée comme facturation du devis.
        "INSERT INTO invoice (id, number, title, type, status, vatMention, issuedAt, dueDate, paidAt, quoteId, contactId, userId, createdAt, updatedAt, vatTreatment)
         VALUES (?1, ?2, ?3, ?4, 'DRAFT', ?5, ?6, ?7, NULL, NULL, ?8, ?9, ?10, ?10, ?11)",
        params![
            new_id_,
            number,
            plan.title,
            get_str(&source, "type"),
            treatment == vat::FRANCHISE,
            issued_at,
            opt_date(&plan.due_date)?,
            contact_id,
            uid,
            ts,
            treatment
        ],
    )?;
    for (i, l) in lines.iter().enumerate() {
        let rate = vat::line_rate(Some(treatment), l["vatRate"].as_f64(), company.default_rate)?;
        exec(
            &tx,
            "INSERT INTO invoice_line (id, label, unitPrice, quantity, productId, invoiceId, createdAt, vatRate) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                new_id(),
                plan.labels.get(i).cloned().unwrap_or_else(|| get_str(l, "label").unwrap_or_default()),
                get_f64(l, "unitPrice"),
                round2(l.get("quantity").and_then(|v| v.as_f64()).unwrap_or(1.0)),
                get_str(l, "productId"),
                new_id_,
                ts,
                rate
            ],
        )?;
    }
    copy_einvoicing_fields(&tx, &source, &new_id_)?;
    tx.commit().s()?;
    Ok(json!({ "id": new_id_, "number": number, "contactId": contact_id }))
}

/// Données nécessaires à l'aperçu et à l'envoi d'une facture ou d'un devis par
/// e-mail : la pièce, ses lignes, le contact complet et l'émetteur.
#[tauri::command(async)]
pub fn get_document_email_data(state: State<'_, AppState>, kind: String, id: String) -> R<Value> {
    let conn = lock(&state)?;
    let user = current_user(&conn)?;
    let uid = get_str(&user, "id").unwrap_or_default();
    if kind != "invoice" {
        crate::quotes::refresh_expired_quotes(&conn)?;
    }
    let (table, lines_table, fk, missing) = if kind == "invoice" {
        ("invoice", "invoice_line", "invoiceId", "Facture introuvable")
    } else {
        ("quote", "quote_line", "quoteId", "Devis introuvable")
    };
    let mut doc = row(&conn, &format!("SELECT * FROM {table} WHERE id = ? AND userId = ?"), [&id, &uid])?
        .ok_or(missing)?;
    // Un brouillon est émis à l'envoi : l'aperçu et le PDF portent déjà son numéro définitif.
    if kind == "invoice" && crate::numbering::awaits_number(&doc) {
        doc.insert("number".into(), json!(crate::numbering::upcoming_number(&conn, &uid, &id)?));
    }
    if kind == "invoice" {
        doc.insert("credited".into(), json!(credited_total(&conn, &id)?));
    }
    let mut list = vec![doc];
    attach_children(&conn, &mut list, "lines", lines_table, fk, "createdAt, rowid")?;
    if kind == "invoice" {
        attach_credited(&conn, &mut list)?;
    }
    attach_one(&conn, &mut list, "contact", "contact", "contactId", "*")?;
    let doc = list.remove(0);
    let has_email = doc
        .get("contact")
        .and_then(|c| c.get("email"))
        .and_then(|e| e.as_str())
        .is_some_and(|e| !e.is_empty());
    if !has_email {
        return Err("Le contact n'a pas d'adresse e-mail".into());
    }
    Ok(json!({ "doc": doc, "issuer": issuer(&conn, &user)? }))
}

/// Encaissement : date (défaut aujourd'hui) et mode de règlement (absent ou
/// "" = non renseigné, complétable depuis le livre des recettes).
#[tauri::command(async)]
pub fn mark_invoice_paid(
    state: State<'_, AppState>,
    id: String,
    paid_at: Option<String>,
    payment_method: Option<String>,
) -> R<()> {
    let mut conn = lock(&state)?;
    mark_paid(&mut conn, &id, paid_at, payment_method)?;
    crate::paperless::nudge();
    Ok(())
}

fn mark_paid(conn: &mut Connection, id: &str, paid_at: Option<String>, payment_method: Option<String>) -> R<()> {
    let uid = user_id(conn)?;
    if row(conn, "SELECT id FROM invoice WHERE id = ? AND userId = ?", [id, &uid])?.is_none() {
        return Err("Facture introuvable".into());
    }
    check_payable(conn, id)?;
    let method = parse_payment_method(&payment_method)?.flatten();
    let date = opt_date(&paid_at)?.unwrap_or_else(today_iso);
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    exec(
        &tx,
        "UPDATE invoice SET paidAt = ?1, paymentMethod = ?2, status = 'PAID', updatedAt = ?3 WHERE id = ?4",
        params![date, method, now(), id],
    )?;
    ensure_numbering(&tx, &uid, id)?;
    tx.commit().s()
}

/// Correction d'un encaissement déjà saisi : date et/ou mode de règlement
/// (absent = inchangé, "" = non renseigné). Autorisé même sur une facture
/// verrouillée : ce ne sont pas des mentions de la facture.
#[tauri::command(async)]
pub fn update_invoice_payment(
    state: State<'_, AppState>,
    id: String,
    paid_at: Option<String>,
    payment_method: Option<String>,
) -> R<()> {
    let conn = lock(&state)?;
    update_payment(&conn, &id, paid_at, payment_method)
}

fn update_payment(conn: &Connection, id: &str, paid_at: Option<String>, payment_method: Option<String>) -> R<()> {
    let uid = user_id(conn)?;
    let inv = row(conn, "SELECT status, paidAt, paymentMethod FROM invoice WHERE id = ? AND userId = ?", [id, &uid])?
        .ok_or("Facture introuvable")?;
    if get_str(&inv, "status").as_deref() != Some("PAID") && get_str(&inv, "paidAt").is_none() {
        return Err("La facture n'est pas payée".into());
    }
    let date = opt_date(&paid_at)?.or_else(|| get_str(&inv, "paidAt"));
    let method = match parse_payment_method(&payment_method)? {
        Some(m) => m,
        None => get_str(&inv, "paymentMethod"),
    };
    exec(
        conn,
        "UPDATE invoice SET paidAt = ?1, paymentMethod = ?2, updatedAt = ?3 WHERE id = ?4",
        params![date, method, now(), id],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn set_invoice_status(state: State<'_, AppState>, id: String, status: String) -> R<()> {
    let mut conn = lock(&state)?;
    change_invoice_status(&mut conn, &id, &status)?;
    crate::paperless::nudge();
    Ok(())
}

/// Changement de statut seul (menus des listes) : l'émission attribue le numéro définitif.
fn change_invoice_status(conn: &mut Connection, id: &str, status: &str) -> R<()> {
    let uid = user_id(conn)?;
    let inv = row(conn, "SELECT paidAt, status FROM invoice WHERE id = ? AND userId = ?", [id, &uid])?
        .ok_or("Facture introuvable")?;
    if status == "PAID" && get_str(&inv, "status").as_deref() != Some("PAID") {
        check_payable(conn, id)?;
    }
    let paid_at = if status == "PAID" {
        Some(get_str(&inv, "paidAt").unwrap_or_else(today_iso))
    } else {
        None
    };
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    if get_str(&inv, "status").as_deref() != Some("DRAFT") && status == "DRAFT" {
        return Err("Une facture numérotée ne peut pas repasser en brouillon : créez un avoir pour l'annuler.".into());
    }
    // Une facture qui n'est plus payée perd aussi son mode de règlement.
    exec(
        &tx,
        "UPDATE invoice SET status = ?1, paidAt = ?2, updatedAt = ?3,
         paymentMethod = CASE WHEN ?2 IS NULL THEN NULL ELSE paymentMethod END WHERE id = ?4",
        params![status, paid_at, now(), id],
    )?;
    ensure_numbering(&tx, &uid, id)?;
    tx.commit().s()
}

#[tauri::command(async)]
pub fn get_revenue_summary(state: State<'_, AppState>) -> R<Value> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    revenue_summary(&conn, &uid)
}

/// Encaissé HT (hors acomptes), acomptes encaissés HT, et montant TTC en attente
/// (envoyées ou en retard).
fn revenue_summary(conn: &Connection, uid: &str) -> R<Value> {
    refresh_overdue(conn)?;
    let mut list = rows(
        conn,
        &format!("SELECT id, type, status FROM invoice WHERE userId = ? AND NOT {SETTLED_CREDIT_SQL}"),
        [uid],
    )?;
    attach_children(conn, &mut list, "lines", "invoice_line", "invoiceId", "rowid")?;
    let (mut paid, mut deposit_only, mut pending) = (0.0, 0.0, 0.0);
    for inv in &list {
        let total = lines_total(inv.get("lines"));
        match get_str(inv, "status").as_deref() {
            Some("PAID") => {
                if get_str(inv, "type").as_deref() == Some("DEPOSIT") {
                    deposit_only += total
                } else {
                    paid += total
                }
            }
            Some("SENT") | Some("OVERDUE") => pending += vat::gross_total(inv.get("lines")),
            _ => {}
        }
    }
    Ok(json!({ "paid": paid, "depositOnly": deposit_only, "pending": pending }))
}

#[tauri::command(async)]
pub fn delete_invoice(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    delete_draft_invoice(&conn, &id)
}

/// Seuls les brouillons se suppriment : une facture émise s'annule par un avoir.
fn delete_draft_invoice(conn: &Connection, id: &str) -> R<()> {
    let uid = user_id(conn)?;
    let inv = row(conn, "SELECT status FROM invoice WHERE id = ? AND userId = ?", [id, &uid])?
        .ok_or("Facture introuvable")?;
    if get_str(&inv, "status").as_deref() != Some("DRAFT") {
        return Err("Une facture émise ne peut pas être supprimée : créez un avoir pour l'annuler.".into());
    }
    exec(conn, "DELETE FROM invoice WHERE id = ?", [id])?;
    Ok(())
}

/// Avoir sur une facture émise : nouveau brouillon (série AV) pour le même
/// contact, mêmes lignes en montants négatifs, qui référence la facture d'origine.
#[tauri::command(async)]
pub fn create_credit_note(state: State<'_, AppState>, id: String) -> R<Value> {
    let mut conn = lock(&state)?;
    credit_note(&mut conn, &id)
}

fn credit_note(conn: &mut Connection, id: &str) -> R<Value> {
    let uid = user_id(conn)?;
    let source = row(conn, "SELECT * FROM invoice WHERE id = ? AND userId = ?", [id, &uid])?
        .ok_or("Facture introuvable")?;
    match get_str(&source, "type").as_deref() {
        Some("CREDIT_NOTE") => return Err("Impossible de créer un avoir sur un avoir".into()),
        _ if get_str(&source, "status").as_deref() == Some("DRAFT") => {
            return Err("Un brouillon se supprime ou se modifie : pas besoin d'avoir".into())
        }
        _ => {}
    }
    let lines = rows(conn, "SELECT * FROM invoice_line WHERE invoiceId = ? ORDER BY createdAt, rowid", [id])?;
    let contact_id = get_str(&source, "contactId").unwrap_or_default();
    let source_number = get_str(&source, "number").unwrap_or_default();
    let title = match get_str(&source, "title").filter(|t| !t.is_empty()) {
        Some(t) => format!("Avoir sur la facture {source_number} — {t}"),
        None => format!("Avoir sur la facture {source_number}"),
    };

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let new_id_ = new_id();
    let number = provisional_number(&new_id_);
    let ts = now();
    exec(
        &tx,
        "INSERT INTO invoice (id, number, title, type, status, vatMention, issuedAt, paidAt, dueDate, quoteId, contactId, userId, createdAt, updatedAt, vatTreatment)
         VALUES (?1, ?2, ?3, 'CREDIT_NOTE', 'DRAFT', ?4, ?5, NULL, NULL, ?6, ?7, ?8, ?9, ?9, ?10)",
        params![
            new_id_,
            number,
            title,
            source.get("vatMention").and_then(|v| v.as_bool()).unwrap_or(false),
            today_iso(),
            get_str(&source, "quoteId"),
            contact_id,
            uid,
            ts,
            get_str(&source, "vatTreatment")
        ],
    )?;
    for l in &lines {
        // Mêmes taux que la facture : l'avoir annule exactement sa TVA.
        let rate = l["vatRate"].as_f64();
        exec(
            &tx,
            "INSERT INTO invoice_line (id, label, unitPrice, quantity, productId, invoiceId, createdAt, vatRate) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                new_id(),
                get_str(l, "label").unwrap_or_default(),
                -get_f64(l, "unitPrice").abs(),
                round2(l.get("quantity").and_then(|v| v.as_f64()).unwrap_or(1.0)),
                get_str(l, "productId"),
                new_id_,
                ts,
                rate
            ],
        )?;
    }
    copy_einvoicing_fields(&tx, &source, &new_id_)?;
    exec(&tx, "UPDATE invoice SET creditedInvoiceId = ?1 WHERE id = ?2", params![id, new_id_])?;
    tx.commit().s()?;
    Ok(json!({ "id": new_id_, "number": number, "contactId": contact_id }))
}

fn copy_einvoicing_fields(conn: &Connection, source: &Obj, target: &str) -> R<()> {
    let [a, p, c, k] = DeliveryInput::of(source);
    exec(
        conn,
        "UPDATE invoice SET operationNature = ?1, deliveryAddress = ?2, deliveryPostalCode = ?3, deliveryCity = ?4, deliveryCountry = ?5 WHERE id = ?6",
        params![get_str(source, "operationNature"), a, p, c, k, target],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug() {
        assert_eq!(slugify_contact_code("Société Générale d'Électricité"), "SOCIETEGENER");
        assert_eq!(slugify_contact_code("Embry"), "EMBRY");
        assert_eq!(leading_int("007"), 7);
        assert_eq!(leading_int("12abc"), 12);
        assert_eq!(leading_int("x"), 0);
    }

    #[test]
    fn convert_quote_creates_linked_draft_invoice() {
        let dir = std::env::temp_dir().join(format!("crm-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::db::open(&dir.join("crm.db")).unwrap();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO quote (id, number, title, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('q1', 'DEV-1', 'Site web', 'SENT', ?2, 'c1', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(&conn, "INSERT INTO quote_line (id, label, unitPrice, quantity, quoteId, createdAt) VALUES ('l1', 'Design', 500, 2, 'q1', ?1), ('l2', 'Dev', 450, 5, 'q1', ?1)", [&ts]).unwrap();

        let res = crate::quotes::convert_quote(&mut conn, "q1", &crate::quotes::ConvertInput::full()).unwrap();
        let inv_id = res["id"].as_str().unwrap();
        let inv = row(&conn, "SELECT * FROM invoice WHERE id = ?", [inv_id]).unwrap().unwrap();
        assert_eq!(get_str(&inv, "status").as_deref(), Some("DRAFT"));
        assert_eq!(get_str(&inv, "quoteId").as_deref(), Some("q1"));
        assert_eq!(get_str(&inv, "title").as_deref(), Some("Site web"));
        assert!(get_str(&inv, "number").unwrap().starts_with("BROUILLON-"), "numéro provisoire");
        // Dates par défaut : jour local à minuit UTC, pas l'instant UTC (la veille juste après minuit).
        assert_eq!(get_str(&inv, "issuedAt"), Some(today_iso()));
        let lines = rows(&conn, "SELECT label, unitPrice, quantity FROM invoice_line WHERE invoiceId = ? ORDER BY rowid", [inv_id]).unwrap();
        assert_eq!(lines.len(), 2);
        assert_eq!(get_str(&lines[0], "label").as_deref(), Some("Design"));
        assert_eq!(get_f64(&lines[1], "unitPrice"), 450.0);
        let q = row(&conn, "SELECT status FROM quote WHERE id = 'q1'", []).unwrap().unwrap();
        assert_eq!(get_str(&q, "status").as_deref(), Some("ACCEPTED"));
        assert!(crate::quotes::convert_quote(&mut conn, "nope", &crate::quotes::ConvertInput::full()).is_err());

        // Brouillon : supprimable, pas d'avoir.
        assert!(credit_note(&mut conn, inv_id).is_err());
        change_invoice_status(&mut conn, inv_id, "SENT").unwrap();
        let inv = row(&conn, "SELECT * FROM invoice WHERE id = ?", [inv_id]).unwrap().unwrap();
        assert!(get_str(&inv, "number").unwrap().starts_with("FAC-"), "numéro définitif à l'émission");
        // Émise : non supprimable, avoir possible.
        assert!(delete_draft_invoice(&conn, inv_id).unwrap_err().contains("avoir"));
        let av = credit_note(&mut conn, inv_id).unwrap();
        let av_id = av["id"].as_str().unwrap();
        assert!(av["number"].as_str().unwrap().starts_with("BROUILLON-"));
        let avoir = row(&conn, "SELECT * FROM invoice WHERE id = ?", [av_id]).unwrap().unwrap();
        assert_eq!(get_str(&avoir, "type").as_deref(), Some("CREDIT_NOTE"));
        assert_eq!(get_str(&avoir, "issuedAt"), Some(today_iso()));
        assert_eq!(get_str(&avoir, "status").as_deref(), Some("DRAFT"));
        assert!(get_str(&avoir, "title").unwrap().contains(get_str(&inv, "number").unwrap().as_str()));
        let total: f64 = conn
            .query_row("SELECT SUM(unitPrice * quantity) FROM invoice_line WHERE invoiceId = ?", [av_id], |r| r.get(0))
            .unwrap();
        assert_eq!(total, -(500.0 * 2.0 + 450.0 * 5.0));
        assert!(credit_note(&mut conn, av_id).is_err(), "pas d'avoir sur un avoir");
        delete_draft_invoice(&conn, av_id).unwrap();
        mark_paid(&mut conn, inv_id, None, None).unwrap();
        let paid = row(&conn, "SELECT paidAt FROM invoice WHERE id = ?", [inv_id]).unwrap().unwrap();
        assert_eq!(get_str(&paid, "paidAt"), Some(today_iso()));

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }
    fn input(status: &str, title: &str, lines: &[(&str, f64, f64)]) -> InvoiceInput {
        InvoiceInput {
            title: Some(title.into()),
            kind: None,
            status: status.into(),
            issued_at: None,
            lines: lines
                .iter()
                .map(|(l, p, q)| LineInput { product_id: None, label: (*l).into(), unit_price: *p, quantity: *q, vat_rate: None })
                .collect(),
            paid_at: None,
            due_date: None,
            quote_id: None,
            vat_mention: Some(true),
            vat_treatment: None,
            force: None,
            operation_nature: None,
            delivery: None,
            payment_method: None,
        }
    }

    #[test]
    fn payment_date_follows_the_paid_status() {
        let (_db, mut conn, _uid) = setup();
        let paid = |conn: &Connection, id: &str| get_str(&row(conn, "SELECT paidAt FROM invoice WHERE id = ?", [id]).unwrap().unwrap(), "paidAt");
        let lines = [("Dev", 450.0, 2.0)];

        // Créée « Payée » sans date : encaissée le jour même, sinon elle manquerait au livre des recettes.
        let id = insert_invoice(&mut conn, "c1", input("PAID", "T", &lines)).unwrap();
        assert_eq!(paid(&conn, &id), Some(today_iso()));

        // Une date de paiement sans le statut « Payée » n'est pas un encaissement.
        let mut data = input("SENT", "T", &lines);
        data.paid_at = Some("2026-03-20".into());
        let id = insert_invoice(&mut conn, "c1", data).unwrap();
        assert_eq!(paid(&conn, &id), None);

        // Passée « Payée » depuis l'éditeur, qui n'envoie pas de date : le jour local.
        apply_invoice_update(&mut conn, &id, input("PAID", "T", &lines)).unwrap();
        assert_eq!(paid(&conn, &id), Some(today_iso()));
    }

    #[test]
    fn payment_method_follows_the_payment() {
        let (_db, mut conn, uid) = setup();
        let id = create(&mut conn, &uid, "c1", "SENT", "2026-03-01");
        let get = |conn: &Connection| {
            let inv = row(conn, "SELECT status, paidAt, paymentMethod FROM invoice WHERE id = ?", [&id]).unwrap().unwrap();
            (get_str(&inv, "status"), get_str(&inv, "paidAt"), get_str(&inv, "paymentMethod"))
        };
        assert!(mark_paid(&mut conn, &id, None, Some("BITCOIN".into())).is_err(), "mode inconnu refusé");
        mark_paid(&mut conn, &id, Some("2026-03-20".into()), Some("CHECK".into())).unwrap();
        assert_eq!(get(&conn), (Some("PAID".into()), Some("2026-03-20T00:00:00.000Z".into()), Some("CHECK".into())));

        // Correction : le mode seul, puis la date seule.
        update_payment(&conn, &id, None, Some("TRANSFER".into())).unwrap();
        update_payment(&conn, &id, Some("2026-03-21".into()), None).unwrap();
        assert_eq!(get(&conn).1.as_deref(), Some("2026-03-21T00:00:00.000Z"));
        assert_eq!(get(&conn).2.as_deref(), Some("TRANSFER"));
        // "" = non renseigné.
        update_payment(&conn, &id, None, Some("".into())).unwrap();
        assert_eq!(get(&conn).2, None);
        update_payment(&conn, &id, None, Some("CASH".into())).unwrap();

        // L'éditeur sans mode garde celui saisi ; avec un mode, le remplace.
        let lines = [("Dev", 450.0, 2.0)];
        apply_invoice_update(&mut conn, &id, input("PAID", "T", &lines)).unwrap();
        assert_eq!(get(&conn).2.as_deref(), Some("CASH"));
        let mut card = input("PAID", "T", &lines);
        card.payment_method = Some("CARD".into());
        apply_invoice_update(&mut conn, &id, card).unwrap();
        assert_eq!(get(&conn).2.as_deref(), Some("CARD"));

        // Plus payée : date et mode effacés.
        let mut sent = input("SENT", "T", &lines);
        sent.force = Some(true);
        apply_invoice_update(&mut conn, &id, sent).unwrap();
        assert_eq!(get(&conn), (Some("SENT".into()), None, None));
        assert!(update_payment(&conn, &id, None, Some("CASH".into())).is_err(), "pas d'encaissement à corriger");

        mark_paid(&mut conn, &id, None, None).unwrap();
        assert_eq!(get(&conn).2, None, "sans mode : non renseigné");
        update_payment(&conn, &id, None, Some("CHECK".into())).unwrap();
        change_invoice_status(&mut conn, &id, "PAID").unwrap();
        assert_eq!(get(&conn).2.as_deref(), Some("CHECK"), "déjà payée : mode gardé");
        change_invoice_status(&mut conn, &id, "OVERDUE").unwrap();
        assert_eq!(get(&conn), (Some("OVERDUE".into()), None, None));
    }

    #[test]
    fn einvoicing_fields_are_saved_locked_and_carried_to_credit_notes() {
        let (_db, mut conn, uid) = setup();
        let id = create(&mut conn, &uid, "c1", "DRAFT", "2026-03-01");
        let lines = [("Dev", 450.0, 1.0)];
        let mut draft = input("DRAFT", "Site", &lines);
        draft.operation_nature = Some("MIXED".into());
        draft.delivery = Some(DeliveryInput { address: Some(" 1 quai Ouest ".into()), postal_code: Some("33000".into()), city: Some("Bordeaux".into()), country: Some("fr".into()) });
        apply_invoice_update(&mut conn, &id, draft).unwrap();
        // Livraison incomplète refusée.
        let mut bad = input("DRAFT", "Site", &lines);
        bad.delivery = Some(DeliveryInput { postal_code: Some("33000".into()), ..Default::default() });
        assert!(apply_invoice_update(&mut conn, &id, bad).unwrap_err().contains("incomplète"));
        // Champs absents : inchangés.
        apply_invoice_update(&mut conn, &id, input("SENT", "Site", &lines)).unwrap();
        let inv = row(&conn, "SELECT * FROM invoice WHERE id = ?", [&id]).unwrap().unwrap();
        assert_eq!(get_str(&inv, "operationNature").as_deref(), Some("MIXED"));
        assert_eq!(get_str(&inv, "deliveryAddress").as_deref(), Some("1 quai Ouest"));
        assert_eq!(get_str(&inv, "deliveryCountry").as_deref(), Some("FR"));
        // Émise : changer la nature exige la modification forcée.
        let mut nature = input("SENT", "Site", &lines);
        nature.operation_nature = Some("SERVICES".into());
        assert!(apply_invoice_update(&mut conn, &id, nature).unwrap_err().contains("verrouillée"));
        let mut same = input("SENT", "Site", &lines);
        same.operation_nature = Some("MIXED".into());
        apply_invoice_update(&mut conn, &id, same).unwrap();
        // Avoir : relié à la facture d'origine, mêmes nature et livraison.
        let av = credit_note(&mut conn, &id).unwrap();
        let av = row(&conn, "SELECT * FROM invoice WHERE id = ?", [av["id"].as_str().unwrap()]).unwrap().unwrap();
        assert_eq!(get_str(&av, "creditedInvoiceId").as_deref(), Some(id.as_str()));
        assert_eq!(get_str(&av, "operationNature").as_deref(), Some("MIXED"));
        assert_eq!(get_str(&av, "deliveryCity").as_deref(), Some("Bordeaux"));
    }

    #[test]
    fn issued_invoice_is_locked_and_overdue_is_automatic() {
        let dir = std::env::temp_dir().join(format!("crm-test-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut conn = crate::db::open(&dir.join("crm.db")).unwrap();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        exec(
            &conn,
            "INSERT INTO invoice (id, number, title, status, vatMention, issuedAt, dueDate, contactId, userId, createdAt, updatedAt)
             VALUES ('i1', 'FAC-ACME-001', 'Site', 'DRAFT', 1, '2026-11-01T10:00:00.000Z', '2026-11-15T00:00:00.000Z', 'c1', ?1, ?2, ?2)",
            params![uid, ts],
        )
        .unwrap();
        // Une quantité décimale (une demi-journée) : arrondie à 2 décimales,
        // puis reconnue identique quand la facture émise est réenregistrée.
        let lines = [("Dev", 450.0, 2.0), ("Réunion", 450.0, 0.5)];

        // Brouillon : tout est modifiable.
        apply_invoice_update(&mut conn, "i1", input("DRAFT", "Site", &[("Dev", 450.0, 2.0), ("Réunion", 450.0, 0.499)])).unwrap();
        let qty: f64 = conn.query_row("SELECT quantity FROM invoice_line WHERE label = 'Réunion'", [], |r| r.get(0)).unwrap();
        assert_eq!(qty, 0.5);
        apply_invoice_update(&mut conn, "i1", input("DRAFT", "Site", &lines)).unwrap();
        // Brouillon restauré d'une ancienne sauvegarde : il reçoit un numéro provisoire.
        let n = get_str(&row(&conn, "SELECT number FROM invoice WHERE id = 'i1'", []).unwrap().unwrap(), "number").unwrap();
        assert!(n.starts_with("BROUILLON-"), "{n}");
        let mut due = input("SENT", "Site", &lines);
        due.due_date = Some("2026-11-15".into());
        apply_invoice_update(&mut conn, "i1", due).unwrap();

        // Échéance passée : bascule automatique « En retard ».
        refresh_overdue(&conn).unwrap();
        let st = |c: &Connection| get_str(&row(c, "SELECT status FROM invoice WHERE id = 'i1'", []).unwrap().unwrap(), "status");
        assert_eq!(st(&conn).as_deref(), Some("OVERDUE"));

        // Émise : contenu verrouillé, statut de règlement libre.
        let mut changed = input("OVERDUE", "Site", &[("Dev", 500.0, 2.0)]);
        changed.due_date = Some("2026-11-15".into());
        assert!(apply_invoice_update(&mut conn, "i1", changed).unwrap_err().contains("verrouillée"));
        let mut back = input("DRAFT", "Site", &lines);
        back.due_date = Some("2026-11-15".into());
        assert!(apply_invoice_update(&mut conn, "i1", back).is_err());
        let mut paid = input("PAID", "Site", &lines);
        paid.due_date = Some("2026-11-15".into());
        paid.paid_at = Some("2026-12-01".into());
        apply_invoice_update(&mut conn, "i1", paid).unwrap();

        // Payée : la date de paiement survit à un enregistrement qui ne l'envoie pas…
        let mut again = input("PAID", "Site", &lines);
        again.due_date = Some("2026-11-15".into());
        apply_invoice_update(&mut conn, "i1", again).unwrap();
        let inv = row(&conn, "SELECT paidAt FROM invoice WHERE id = 'i1'", []).unwrap().unwrap();
        assert_eq!(get_str(&inv, "paidAt").as_deref(), Some("2026-12-01T00:00:00.000Z"));
        // … et le statut ne change plus sans modification forcée.
        let mut unpaid = input("SENT", "Site", &lines);
        unpaid.due_date = Some("2026-11-15".into());
        assert!(apply_invoice_update(&mut conn, "i1", unpaid).is_err());
        let mut forced = input("SENT", "Site corrigé", &[("Dev", 500.0, 2.0)]);
        forced.force = Some(true);
        apply_invoice_update(&mut conn, "i1", forced).unwrap();
        let inv = row(&conn, "SELECT status, paidAt, title FROM invoice WHERE id = 'i1'", []).unwrap().unwrap();
        assert_eq!(get_str(&inv, "status").as_deref(), Some("SENT"));
        assert_eq!(get_str(&inv, "paidAt"), None);
        assert_eq!(get_str(&inv, "title").as_deref(), Some("Site corrigé"));

        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }

    // ── Numérotation des factures ──────────────────────────────────────────

    fn setup() -> (crate::db::TestDb, Connection, String) {
        let (db, conn) = crate::db::TestDb::new();
        let uid = user_id(&conn).unwrap();
        let ts = now();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, ?2, ?2), ('c2', 'Globex', ?1, ?2, ?2)", params![uid, ts]).unwrap();
        (db, conn, uid)
    }

    /// Crée une facture (brouillon par défaut) via le même chemin que la commande.
    fn create(conn: &mut Connection, uid: &str, contact: &str, status: &str, issued: &str) -> String {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).unwrap();
        let id = new_id();
        let ts = now();
        exec(
            &tx,
            "INSERT INTO invoice (id, number, title, type, status, vatMention, issuedAt, contactId, userId, createdAt, updatedAt)
             VALUES (?1, ?2, 'T', 'STANDARD', ?3, 1, ?4, ?5, ?6, ?7, ?7)",
            params![id, provisional_number(&id), status, parse_date(issued).unwrap(), contact, uid, ts],
        )
        .unwrap();
        insert_lines(&tx, "invoice_line", "invoiceId", &id, &[LineInput { product_id: None, label: "Dev".into(), unit_price: 450.0, quantity: 2.0, vat_rate: None }], None, 20.0).unwrap();
        ensure_numbering(&tx, uid, &id).unwrap();
        tx.commit().unwrap();
        id
    }

    fn number(conn: &Connection, id: &str) -> String {
        get_str(&row(conn, "SELECT number FROM invoice WHERE id = ?", [id]).unwrap().unwrap(), "number").unwrap()
    }

    fn issue(conn: &mut Connection, id: &str, issued: &str) -> R<()> {
        let mut data = input("SENT", "T", &[("Dev", 450.0, 2.0)]);
        data.issued_at = Some(issued.into());
        apply_invoice_update(conn, id, data)
    }

    #[test]
    fn numbering_is_unique_continuous_and_shared_by_all_clients() {
        let (_db, mut conn, uid) = setup();
        let a = create(&mut conn, &uid, "c1", "DRAFT", "2026-03-01");
        let b = create(&mut conn, &uid, "c2", "DRAFT", "2026-03-02");
        let c = create(&mut conn, &uid, "c1", "DRAFT", "2026-03-03");
        assert!(number(&conn, &a).starts_with("BROUILLON-"));
        assert_ne!(number(&conn, &a), number(&conn, &b));

        // Un brouillon supprimé ne laisse pas de trou : rien n'avait été consommé.
        delete_draft_invoice(&conn, &b).unwrap();
        issue(&mut conn, &a, "2026-03-01").unwrap();
        issue(&mut conn, &c, "2026-03-03").unwrap();
        assert_eq!(number(&conn, &a), "FAC-2026-0001");
        assert_eq!(number(&conn, &c), "FAC-2026-0002", "une seule série pour tous les clients");

        // Créée directement émise : numéro définitif immédiat.
        let d = create(&mut conn, &uid, "c2", "SENT", "2026-03-04");
        assert_eq!(number(&conn, &d), "FAC-2026-0003");

        // Réenregistrer une facture émise ne change pas son numéro.
        let mut same = input("PAID", "T", &[("Dev", 450.0, 2.0)]);
        same.issued_at = Some("2026-03-01".into());
        apply_invoice_update(&mut conn, &a, same).unwrap();
        assert_eq!(number(&conn, &a), "FAC-2026-0001");

        // Les numéros définitifs sont uniques en base.
        let dup = exec(&conn, "INSERT INTO invoice (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('x', 'FAC-2026-0001', 'SENT', '2026-03-05', 'c1', ?1, '2026', '2026')", [&uid]);
        assert!(dup.is_err());
    }

    #[test]
    fn numbering_follows_issue_dates() {
        let (_db, mut conn, uid) = setup();
        create(&mut conn, &uid, "c1", "SENT", "2026-05-10");
        let late = create(&mut conn, &uid, "c1", "DRAFT", "2026-05-01");
        // Émettre avec une date antérieure à la dernière facture : refusé, rien n'est écrit.
        let err = issue(&mut conn, &late, "2026-05-01").unwrap_err();
        assert!(err.contains("FAC-2026-0001") && err.contains("10/05/2026"), "{err}");
        let st = get_str(&row(&conn, "SELECT status FROM invoice WHERE id = ?", [&late]).unwrap().unwrap(), "status");
        assert_eq!(st.as_deref(), Some("DRAFT"));
        assert!(number(&conn, &late).starts_with("BROUILLON-"));
        // Même jour : accepté.
        issue(&mut conn, &late, "2026-05-10").unwrap();
        assert_eq!(number(&conn, &late), "FAC-2026-0002");
        // Changement de statut depuis la liste : même contrôle.
        let other = create(&mut conn, &uid, "c2", "DRAFT", "2026-05-02");
        assert!(change_invoice_status(&mut conn, &other, "SENT").is_err());
    }

    #[test]
    fn numbering_restarts_each_year_and_credit_notes_have_their_own_series() {
        let (_db, mut conn, uid) = setup();
        let a = create(&mut conn, &uid, "c1", "SENT", "2026-12-30");
        let b = create(&mut conn, &uid, "c1", "SENT", "2027-01-02");
        assert_eq!(number(&conn, &a), "FAC-2026-0001");
        assert_eq!(number(&conn, &b), "FAC-2027-0001");

        let av = credit_note(&mut conn, &a).unwrap();
        let av_id = av["id"].as_str().unwrap().to_string();
        let mut data = input("SENT", "Avoir", &[("Dev", -450.0, 2.0)]);
        data.issued_at = Some("2027-01-03".into());
        apply_invoice_update(&mut conn, &av_id, data).unwrap();
        assert_eq!(number(&conn, &av_id), "AV-2027-0001");
        // L'avoir n'a pas consommé de numéro de facture.
        let c = create(&mut conn, &uid, "c2", "SENT", "2027-01-04");
        assert_eq!(number(&conn, &c), "FAC-2027-0002");
    }

    #[test]
    fn numbered_invoice_is_frozen() {
        let (_db, mut conn, uid) = setup();
        let a = create(&mut conn, &uid, "c1", "SENT", "2026-06-01");
        let b = create(&mut conn, &uid, "c1", "SENT", "2026-06-10");
        let c = create(&mut conn, &uid, "c1", "SENT", "2026-06-20");

        // Pas de retour en brouillon, même en modification forcée, ni de suppression.
        let mut back = input("DRAFT", "T", &[("Dev", 450.0, 2.0)]);
        back.force = Some(true);
        assert!(apply_invoice_update(&mut conn, &b, back).unwrap_err().contains("brouillon"));
        assert!(change_invoice_status(&mut conn, &b, "DRAFT").is_err());
        assert!(delete_draft_invoice(&conn, &b).is_err());

        // Modification forcée de la date : elle doit rester entre ses voisines et dans l'année.
        let forced = |issued: &str| {
            let mut d = input("SENT", "T", &[("Dev", 450.0, 2.0)]);
            d.issued_at = Some(issued.into());
            d.force = Some(true);
            d
        };
        assert!(apply_invoice_update(&mut conn, &b, forced("2026-06-25")).is_err());
        assert!(apply_invoice_update(&mut conn, &b, forced("2026-05-25")).is_err());
        assert!(apply_invoice_update(&mut conn, &c, forced("2027-01-05")).is_err());
        apply_invoice_update(&mut conn, &b, forced("2026-06-15")).unwrap();
        assert_eq!(number(&conn, &b), "FAC-2026-0002");

        // Garde-fous en base : numéro figé, pas de retour en brouillon.
        assert!(exec(&conn, "UPDATE invoice SET number = 'FAC-2026-0099' WHERE id = ?", [&a]).is_err());
        assert!(exec(&conn, "UPDATE invoice SET status = 'DRAFT' WHERE id = ?", [&a]).is_err());
        // Un contact avec des factures émises ne peut pas emporter ses factures.
        let issued: i64 = conn.query_row("SELECT COUNT(*) FROM invoice WHERE contactId = 'c1' AND status != 'DRAFT'", [], |r| r.get(0)).unwrap();
        assert_eq!(issued, 3);
    }

    #[test]
    fn quote_numbers_stay_per_client() {
        let (_db, conn, uid) = setup();
        assert_eq!(next_quote_number(&conn, "c1", &uid).unwrap(), "DEV-ACME-001");
        exec(&conn, "INSERT INTO quote (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('q1', 'DEV-ACME-001', 'DRAFT', '2026', 'c1', ?1, '2026', '2026')", [&uid]).unwrap();
        assert_eq!(next_quote_number(&conn, "c1", &uid).unwrap(), "DEV-ACME-002");
        assert_eq!(next_quote_number(&conn, "c2", &uid).unwrap(), "DEV-GLOBEX-001");
        assert!(next_quote_number(&conn, "nope", &uid).is_err());
    }

    #[test]
    fn revenue_and_receivables_ignore_drafts_and_credit_notes() {
        let (_db, mut conn, uid) = setup();
        let paid = create(&mut conn, &uid, "c1", "SENT", "2026-01-10");
        change_invoice_status(&mut conn, &paid, "PAID").unwrap();
        let paid_at = get_str(&row(&conn, "SELECT paidAt FROM invoice WHERE id = ?", [&paid]).unwrap().unwrap(), "paidAt");
        assert!(paid_at.is_some(), "PAID renseigne la date de paiement");
        let deposit = create(&mut conn, &uid, "c1", "SENT", "2026-01-11");
        exec(&conn, "UPDATE invoice SET type = 'DEPOSIT', status = 'PAID' WHERE id = ?", [&deposit]).unwrap();
        let pending = create(&mut conn, &uid, "c2", "SENT", "2026-01-12");
        exec(&conn, "UPDATE invoice SET dueDate = '2026-02-12T00:00:00.000Z' WHERE id = ?", [&pending]).unwrap();
        create(&mut conn, &uid, "c1", "DRAFT", "2026-01-13");
        let av = credit_note(&mut conn, &paid).unwrap();
        exec(&conn, "UPDATE invoice SET status = 'SENT', issuedAt = '2026-01-14T00:00:00.000Z' WHERE id = ?", [av["id"].as_str().unwrap()]).unwrap();

        let sum = revenue_summary(&conn, &uid).unwrap();
        assert_eq!(sum["paid"], 900.0);
        assert_eq!(sum["depositOnly"], 900.0);
        // L'avoir envoyé compte en négatif dans « en attente », le brouillon pas du tout.
        assert_eq!(sum["pending"], 0.0);

        // À encaisser : la facture en retard (échéance passée), pas l'avoir ni le brouillon.
        let list = receivables(&conn, &uid).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["id"], pending.as_str());
        assert_eq!(list[0]["status"], "OVERDUE");
        assert_eq!(list[0]["total"], 900.0);
        assert!(list[0]["daysLate"].as_i64().unwrap() > 0);
        assert_eq!(list[0]["contactName"], "Globex");
    }


    fn status(conn: &Connection, id: &str) -> String {
        get_str(&row(conn, "SELECT status FROM invoice WHERE id = ?", [id]).unwrap().unwrap(), "status").unwrap()
    }

    /// Avoir émis sur `source`, de `amount` euros (lignes remplacées par une seule).
    fn issue_credit(conn: &mut Connection, source: &str, amount: f64, issued: &str) -> String {
        let av = credit_note(conn, source).unwrap()["id"].as_str().unwrap().to_string();
        let mut data = input("SENT", "Avoir", &[("Avoir", -amount, 1.0)]);
        data.issued_at = Some(issued.into());
        apply_invoice_update(conn, &av, data).unwrap();
        av
    }

    #[test]
    fn unpaid_invoice_fully_credited_is_cancelled() {
        let (_db, mut conn, uid) = setup();
        let inv = create(&mut conn, &uid, "c1", "SENT", "2026-01-10");
        exec(&conn, "UPDATE invoice SET dueDate = '2026-02-10T00:00:00.000Z' WHERE id = ?", [&inv]).unwrap();

        // Avoir encore en brouillon : sans effet.
        let draft = credit_note(&mut conn, &inv).unwrap()["id"].as_str().unwrap().to_string();
        assert_eq!(receivables(&conn, &uid).unwrap().len(), 1);
        delete_draft_invoice(&conn, &draft).unwrap();

        // Avoir partiel : il reste 600 € à encaisser.
        issue_credit(&mut conn, &inv, 300.0, "2026-01-11");
        let list = receivables(&conn, &uid).unwrap();
        assert_eq!((list[0]["total"].as_f64(), list[0]["credited"].as_f64()), (Some(600.0), Some(300.0)));
        assert_eq!(status(&conn, &inv), "OVERDUE");
        assert_eq!(revenue_summary(&conn, &uid).unwrap()["pending"], 600.0);

        // Le reste est annulé à son tour : plus rien à encaisser ni à relancer.
        let last = issue_credit(&mut conn, &inv, 600.0, "2026-01-12");
        assert!(receivables(&conn, &uid).unwrap().is_empty());
        assert_eq!(status(&conn, &inv), "CANCELLED");
        assert_eq!(revenue_summary(&conn, &uid).unwrap(), json!({ "paid": 0.0, "depositOnly": 0.0, "pending": 0.0 }));

        // Ni la facture annulée ni ses avoirs ne passent en « Payée ».
        for id in [&inv, &last] {
            assert!(mark_paid(&mut conn, id, None, None).is_err());
            assert!(change_invoice_status(&mut conn, id, "PAID").is_err());
        }
        let mut paid = input("PAID", "T", &[("Dev", 450.0, 2.0)]);
        paid.due_date = Some("2026-02-10".into());
        assert!(apply_invoice_update(&mut conn, &inv, paid).unwrap_err().contains("annulée"));
    }

    #[test]
    fn paid_invoice_keeps_its_status_and_its_credit_can_be_refunded() {
        let (_db, mut conn, uid) = setup();
        let inv = create(&mut conn, &uid, "c1", "SENT", "2026-01-10");
        mark_paid(&mut conn, &inv, Some("2026-01-15".into()), None).unwrap();
        let av = issue_credit(&mut conn, &inv, 900.0, "2026-01-20");
        refresh_overdue(&conn).unwrap();
        assert_eq!(status(&conn, &inv), "PAID");
        // À rembourser, puis remboursé.
        assert_eq!(revenue_summary(&conn, &uid).unwrap()["pending"], -900.0);
        mark_paid(&mut conn, &av, None, None).unwrap();
        assert_eq!(revenue_summary(&conn, &uid).unwrap()["paid"], 0.0);
    }

    #[test]
    fn cancelled_invoice_must_be_reopened_before_payment() {
        let (_db, mut conn, uid) = setup();
        let inv = create(&mut conn, &uid, "c1", "SENT", "2026-01-10");
        change_invoice_status(&mut conn, &inv, "CANCELLED").unwrap();
        assert!(mark_paid(&mut conn, &inv, None, None).unwrap_err().contains("annulée"));
        change_invoice_status(&mut conn, &inv, "SENT").unwrap();
        mark_paid(&mut conn, &inv, None, None).unwrap();
        assert_eq!(status(&conn, &inv), "PAID");
    }

    #[test]
    fn quote_balance_ignores_credited_deposits_and_duplicates() {
        use crate::quotes::{convert_quote, ConvertInput};
        let (_db, mut conn, uid) = setup();
        exec(&conn, "INSERT INTO quote (id, number, title, status, issuedAt, contactId, userId, createdAt, updatedAt) VALUES ('q1', 'DEV-ACME-001', 'Site', 'SENT', '2026-01-01', 'c1', ?1, '2026', '2026')", [&uid]).unwrap();
        exec(&conn, "INSERT INTO quote_line (id, label, unitPrice, quantity, quoteId, createdAt) VALUES ('l1', 'Site', 1000, 1, 'q1', '2026')", []).unwrap();
        let convert = |conn: &mut Connection, mode: &str, percent: Option<f64>| {
            convert_quote(conn, "q1", &ConvertInput { mode: Some(mode.into()), percent, force: None })
                .map(|v| v["id"].as_str().unwrap().to_string())
        };
        let total = |conn: &Connection, id: &str| -> f64 {
            conn.query_row("SELECT SUM(unitPrice * quantity) FROM invoice_line WHERE invoiceId = ?", [id], |r| r.get(0)).unwrap()
        };
        let far = "2030-01-01";
        let first = convert(&mut conn, "DEPOSIT", Some(30.0)).unwrap();
        mark_paid(&mut conn, &first, None, None).unwrap();
        // Copie de l'acompte pour un autre mois : étrangère au devis.
        let copy = duplicate_invoice(&mut conn, &first, DuplicatePlan { title: None, labels: vec![], issued_at: far.into(), due_date: None }).unwrap();
        assert_eq!(total(&conn, copy["id"].as_str().unwrap()), 300.0);

        // Avoir partiel de 100 € : 200 € d'acompte restent déduits.
        issue_credit(&mut conn, &first, 100.0, far);
        let balance = convert(&mut conn, "BALANCE", None).unwrap();
        assert_eq!(total(&conn, &balance), 800.0);
        let label: String = conn.query_row("SELECT label FROM invoice_line WHERE invoiceId = ? AND unitPrice < 0", [&balance], |r| r.get(0)).unwrap();
        assert!(label.ends_with("(avoir déduit)"), "{label}");
        delete_draft_invoice(&conn, &balance).unwrap();

        // Acompte entièrement annulé, même payé : tout le devis est à refacturer.
        issue_credit(&mut conn, &first, 200.0, far);
        let balance = convert(&mut conn, "BALANCE", None).unwrap();
        assert_eq!(total(&conn, &balance), 1000.0);
        delete_draft_invoice(&conn, &balance).unwrap();
        let full = convert(&mut conn, "FULL", None).unwrap();
        assert_eq!(total(&conn, &full), 1000.0);

        // Facture complète émise puis annulée par avoir : le devis se refacture sans forcer.
        assert!(convert(&mut conn, "FULL", None).unwrap_err().contains("déjà été facturé"));
        exec(&conn, "UPDATE invoice SET issuedAt = '2030-01-01T00:00:00.000Z' WHERE id = ?", [&full]).unwrap();
        change_invoice_status(&mut conn, &full, "SENT").unwrap();
        issue_credit(&mut conn, &full, 1000.0, far);
        convert(&mut conn, "FULL", None).unwrap();
    }

    // ── TVA ──

    fn vat_company(conn: &Connection, uid: &str, since: Option<&str>, number: Option<&str>) {
        exec(conn, "DELETE FROM company_settings", []).unwrap();
        exec(
            conn,
            "INSERT INTO company_settings (id, vatSince, vatNumber, userId, createdAt, updatedAt) VALUES ('cs', ?1, ?2, ?3, '2026', '2026')",
            params![since, number, uid],
        )
        .unwrap();
    }

    fn vat_of(conn: &Connection, id: &str) -> (Option<String>, bool, Vec<Option<f64>>) {
        let inv = row(conn, "SELECT vatTreatment, vatMention FROM invoice WHERE id = ?", [id]).unwrap().unwrap();
        let lines = rows(conn, "SELECT vatRate FROM invoice_line WHERE invoiceId = ? ORDER BY rowid", [id]).unwrap();
        (get_str(&inv, "vatTreatment"), truthy(&inv["vatMention"]), lines.iter().map(|l| l["vatRate"].as_f64()).collect())
    }

    #[test]
    fn invoices_stay_in_franchise_until_vat_is_enabled() {
        let (_db, mut conn, uid) = setup();
        let lines = [("Dev", 100.0, 2.0)];
        let franchise = (Some("FRANCHISE".to_string()), true, vec![None]);
        vat_company(&conn, &uid, None, Some("FR12345678901"));
        let id = insert_invoice(&mut conn, "c1", input("DRAFT", "A", &lines)).unwrap();
        assert_eq!(vat_of(&conn, &id), franchise, "un n° de TVA seul ne change rien");

        vat_company(&conn, &uid, Some("2027-01-01"), Some("FR12345678901"));
        let dated = |d: &str| InvoiceInput { issued_at: Some(d.into()), ..input("DRAFT", "A", &lines) };
        let before = insert_invoice(&mut conn, "c1", dated("2026-12-31")).unwrap();
        assert_eq!(vat_of(&conn, &before), franchise);
        let after = insert_invoice(&mut conn, "c1", dated("2027-01-01")).unwrap();
        assert_eq!(vat_of(&conn, &after), (Some("DOMESTIC".into()), false, vec![Some(20.0)]));

        // Copie d'une facture en franchise après le passage à la TVA : TVA ajoutée.
        let plan = DuplicatePlan { title: None, labels: vec![], issued_at: "2027-02-01".into(), due_date: None };
        let copy = duplicate_invoice(&mut conn, &before, plan).unwrap();
        assert_eq!(vat_of(&conn, copy["id"].as_str().unwrap()), (Some("DOMESTIC".into()), false, vec![Some(20.0)]));
    }

    #[test]
    fn reverse_charge_needs_both_vat_numbers_to_be_issued() {
        let (_db, mut conn, uid) = setup();
        exec(&conn, "UPDATE contact SET type = 'COMPANY', country = 'BE', vatNumber = 'BE0123456789' WHERE id = 'c1'", []).unwrap();
        let id = insert_invoice(&mut conn, "c1", input("DRAFT", "A", &[("Dev", 100.0, 1.0)])).unwrap();
        assert_eq!(vat_of(&conn, &id), (Some("REVERSE_CHARGE".into()), false, vec![None]));

        let err = issue(&mut conn, &id, "2026-12-20").unwrap_err();
        assert!(err.contains("votre n° de TVA"), "{err}");
        vat_company(&conn, &uid, None, Some("FR12345678901"));
        exec(&conn, "UPDATE contact SET vatNumber = NULL WHERE id = 'c1'", []).unwrap();
        let err = issue(&mut conn, &id, "2026-12-20").unwrap_err();
        assert!(err.contains("TVA du client"), "{err}");
        exec(&conn, "UPDATE contact SET vatNumber = 'BE0123456789' WHERE id = 'c1'", []).unwrap();
        issue(&mut conn, &id, "2026-12-20").unwrap();
    }

    #[test]
    fn vat_is_due_locked_and_reversed_by_credit_notes() {
        let (_db, mut conn, uid) = setup();
        vat_company(&conn, &uid, Some("2026-01-01"), Some("FR12345678901"));
        let taxed = |a: f64, b: f64| {
            let mut data = input("SENT", "A", &[("Dev", 100.0, 2.0), ("Livre", 33.33, 1.0)]);
            data.issued_at = Some("2026-12-01".into());
            data.lines[0].vat_rate = Some(a);
            data.lines[1].vat_rate = Some(b);
            data
        };
        assert!(insert_invoice(&mut conn, "c1", taxed(19.6, 5.5)).is_err(), "taux inconnu");
        let id = insert_invoice(&mut conn, "c1", taxed(20.0, 5.5)).unwrap();
        let due = receivables(&conn, &uid).unwrap();
        assert_eq!(due[0]["total"], 275.16, "233,33 HT + 40 + 1,83");
        // Facture émise : ni le taux ni le régime ne changent sans modification forcée.
        apply_invoice_update(&mut conn, &id, taxed(20.0, 5.5)).unwrap();
        assert!(apply_invoice_update(&mut conn, &id, taxed(10.0, 5.5)).is_err());
        let franchise = InvoiceInput { vat_treatment: Some("FRANCHISE".into()), ..taxed(20.0, 5.5) };
        assert!(apply_invoice_update(&mut conn, &id, franchise).is_err());

        let note = credit_note(&mut conn, &id).unwrap();
        let note = note["id"].as_str().unwrap();
        assert_eq!(vat_of(&conn, note), (Some("DOMESTIC".into()), false, vec![Some(20.0), Some(5.5)]));
        change_invoice_status(&mut conn, note, "SENT").unwrap();
        assert_eq!(credited_total(&conn, &id).unwrap(), 275.16);
        assert!(receivables(&conn, &uid).unwrap().is_empty());
    }

    #[test]
    fn older_documents_keep_their_mention() {
        let (_db, mut conn, uid) = setup();
        let id = create(&mut conn, &uid, "c1", "DRAFT", "2026-03-01");
        exec(&conn, "UPDATE invoice SET vatTreatment = NULL, vatMention = 0 WHERE id = ?", [&id]).unwrap();
        vat_company(&conn, &uid, Some("2026-01-01"), None);
        let data = InvoiceInput { vat_mention: None, ..input("DRAFT", "A", &[("Dev", 100.0, 1.0)]) };
        apply_invoice_update(&mut conn, &id, data).unwrap();
        assert_eq!(vat_of(&conn, &id), (None, false, vec![None]));
    }
}
