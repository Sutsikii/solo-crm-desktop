//! Factures récurrentes : un modèle (client, lignes, intervalle) dont un
//! brouillon est préparé à chaque échéance. Rien n'est envoyé ni numéroté ici :
//! la facture est relue puis émise à la main, comme tout brouillon.
//!
//! La préparation est lancée par l'interface (src/lib/recurring-runner.ts), qui
//! réécrit les mois cités dans les textes avec la même règle que « Dupliquer »
//! (lib/invoice-duplicate.ts). Le garde-fou contre les doublons est ici : créer
//! le brouillon et avancer `nextDate` se font dans une même transaction, et
//! seulement si l'échéance demandée est toujours la prochaine.

use chrono::{Datelike, Duration, Months, NaiveDate};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::billing::{insert_line, insert_lines, non_empty_opt, opt_date, parse_operation_nature, DeliveryInput, LineInput};
use crate::db::*;
use crate::numbering::provisional_number;
use crate::vat;

/// Une première facture peut être antidatée d'un mois au plus : au-delà, c'est
/// presque sûrement une faute de frappe, qui préparerait une rafale de brouillons.
const MAX_BACKDATE_DAYS: i64 = 31;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecurringInput {
    pub contact_id: String,
    pub title: String,
    pub interval: String,
    pub next_date: String,
    pub end_date: Option<String>,
    pub payment_days: Option<i64>,
    /// Régime choisi à la main ; vide = régime habituel du client, recalculé à chaque facture.
    pub vat_treatment: Option<String>,
    pub operation_nature: Option<String>,
    pub delivery: Option<DeliveryInput>,
    pub lines: Vec<LineInput>,
}

fn interval_months(interval: &str) -> R<u32> {
    match interval {
        "MONTHLY" => Ok(1),
        "QUARTERLY" => Ok(3),
        "SEMIANNUAL" => Ok(6),
        "ANNUAL" => Ok(12),
        _ => Err("Fréquence inconnue".into()),
    }
}

fn today() -> NaiveDate {
    chrono::Local::now().date_naive()
}

fn day_of(iso: &str) -> R<NaiveDate> {
    iso.get(..10)
        .and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok())
        .ok_or_else(|| "Date invalide".to_string())
}

fn to_iso(d: NaiveDate) -> R<String> {
    parse_date(&d.format("%Y-%m-%d").to_string())
}

/// Échéance suivante, le jour voulu étant ramené au dernier jour des mois courts.
fn following(date: NaiveDate, interval: &str, day_of_month: u32) -> R<NaiveDate> {
    let first = date.with_day(1).and_then(|d| d.checked_add_months(Months::new(interval_months(interval).ok()?)));
    let first = first.ok_or("Date invalide")?;
    Ok((1..=day_of_month.clamp(1, 31)).rev().find_map(|d| first.with_day(d)).unwrap_or(first))
}

struct Schedule {
    interval: String,
    next: NaiveDate,
    end: Option<NaiveDate>,
    day: u32,
}

fn schedule(r: &Obj) -> R<Schedule> {
    Ok(Schedule {
        interval: get_str(r, "interval").unwrap_or_default(),
        next: day_of(&get_str(r, "nextDate").unwrap_or_default())?,
        end: get_str(r, "endDate").map(|d| day_of(&d)).transpose()?,
        day: get_f64(r, "dayOfMonth") as u32,
    })
}

impl Schedule {
    fn ended(&self) -> bool {
        self.end.is_some_and(|e| self.next > e)
    }
}

fn is_paused(r: &Obj) -> bool {
    r.get("paused").and_then(|v| v.as_bool()).unwrap_or(false)
}

fn owned(conn: &Connection, uid: &str, id: &str) -> R<Obj> {
    row(conn, "SELECT * FROM recurring_invoice WHERE id = ? AND userId = ?", [id, uid])?
        .ok_or_else(|| "Facture récurrente introuvable".to_string())
}

// ── Lecture ─────────────────────────────────────────────────────────────────

fn list(conn: &Connection, uid: &str) -> R<Vec<Obj>> {
    let mut items = rows(conn, "SELECT * FROM recurring_invoice WHERE userId = ? ORDER BY nextDate, createdAt", [uid])?;
    attach_children(conn, &mut items, "lines", "recurring_invoice_line", "recurringInvoiceId", "createdAt, rowid")?;
    attach_one(conn, &mut items, "contact", "contact", "contactId", "id, firstName, lastName, company, email")?;
    for r in items.iter_mut() {
        let id = get_str(r, "id").unwrap_or_default();
        let state = if schedule(r)?.ended() {
            "ENDED"
        } else if is_paused(r) {
            "PAUSED"
        } else {
            "ACTIVE"
        };
        let name = r.get("contact").and_then(|c| c.as_object()).map(contact_name).unwrap_or_else(|| "Contact".into());
        let last = row(
            conn,
            "SELECT id, number, status, issuedAt FROM invoice WHERE recurringInvoiceId = ? ORDER BY createdAt DESC, rowid DESC LIMIT 1",
            [&id],
        )?;
        let total = round2(lines_total(r.get("lines")));
        r.insert("state".into(), json!(state));
        r.insert("contactName".into(), json!(name));
        r.insert("total".into(), json!(total));
        r.insert("lastInvoice".into(), last.map(Value::Object).unwrap_or(Value::Null));
    }
    let rank = |r: &Obj| match r["state"].as_str() {
        Some("ACTIVE") => 0,
        Some("PAUSED") => 1,
        _ => 2,
    };
    items.sort_by_key(rank);
    Ok(items)
}

#[tauri::command(async)]
pub fn get_recurring_invoices(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    list(&conn, &uid)
}

/// Brouillons préparés et pas encore envoyés (carte du tableau de bord).
#[tauri::command(async)]
pub fn get_recurring_drafts(state: State<'_, AppState>) -> R<Vec<Value>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    drafts(&conn, &uid)
}

fn drafts(conn: &Connection, uid: &str) -> R<Vec<Value>> {
    let mut items = rows(
        conn,
        "SELECT * FROM invoice WHERE userId = ? AND status = 'DRAFT' AND recurringInvoiceId IS NOT NULL ORDER BY createdAt, rowid",
        [uid],
    )?;
    attach_children(conn, &mut items, "lines", "invoice_line", "invoiceId", "rowid")?;
    attach_one(conn, &mut items, "contact", "contact", "contactId", "id, firstName, lastName, company")?;
    Ok(items
        .iter()
        .map(|i| {
            json!({
                "id": i["id"],
                "title": i["title"],
                "issuedAt": i["issuedAt"],
                "contactId": i["contactId"],
                "contactName": i.get("contact").and_then(|c| c.as_object()).map(contact_name).unwrap_or_else(|| "Contact".into()),
                "total": round2(lines_total(i.get("lines"))),
            })
        })
        .collect())
}

/// Modèles dont une échéance est arrivée, avec leurs lignes.
#[tauri::command(async)]
pub fn get_due_recurring_invoices(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    due(&conn, &uid, today())
}

fn due(conn: &Connection, uid: &str, today: NaiveDate) -> R<Vec<Obj>> {
    let mut items = rows(
        conn,
        "SELECT * FROM recurring_invoice WHERE userId = ?1 AND paused = 0 AND substr(nextDate, 1, 10) <= ?2
         AND (endDate IS NULL OR substr(nextDate, 1, 10) <= substr(endDate, 1, 10)) ORDER BY nextDate, createdAt",
        params![uid, today.format("%Y-%m-%d").to_string()],
    )?;
    attach_children(conn, &mut items, "lines", "recurring_invoice_line", "recurringInvoiceId", "createdAt, rowid")?;
    Ok(items)
}

// ── Écriture ────────────────────────────────────────────────────────────────

#[tauri::command(async)]
pub fn save_recurring_invoice(state: State<'_, AppState>, id: Option<String>, data: RecurringInput) -> R<String> {
    let mut conn = lock(&state)?;
    let uid = user_id(&conn)?;
    save(&mut conn, &uid, id.as_deref(), &data, today())
}

fn save(conn: &mut Connection, uid: &str, id: Option<&str>, data: &RecurringInput, today: NaiveDate) -> R<String> {
    let current = id.map(|id| owned(conn, uid, id)).transpose()?;
    if row(conn, "SELECT id FROM contact WHERE id = ? AND userId = ?", [data.contact_id.as_str(), uid])?.is_none() {
        return Err("Contact introuvable".into());
    }
    let title = data.title.trim();
    if title.is_empty() {
        return Err("L'objet de la facture est requis".into());
    }
    interval_months(&data.interval)?;
    if data.lines.is_empty() {
        return Err("Ajoutez au moins une ligne".into());
    }
    if data.payment_days.is_some_and(|d| !(0..=365).contains(&d)) {
        return Err("Délai de paiement : entre 0 et 365 jours".into());
    }
    let next_iso = parse_date(&data.next_date)?;
    let next = day_of(&next_iso)?;
    let end_iso = opt_date(&data.end_date)?;
    if let Some(end) = &end_iso {
        if day_of(end)? < next {
            return Err("La date de fin est avant la prochaine facture".into());
        }
    }
    // En pause, la date peut être ancienne : la reprise saute les échéances passées.
    let paused = current.as_ref().is_some_and(is_paused);
    if !paused && next < today - Duration::days(MAX_BACKDATE_DAYS) {
        return Err("La prochaine facture ne peut pas dater de plus d'un mois".into());
    }
    // Date inchangée : garde le jour voulu (le 28 février d'une série du 31 reste une série du 31).
    let day = match &current {
        Some(c) if schedule(c)?.next == next => get_f64(c, "dayOfMonth") as u32,
        _ => next.day(),
    };
    let nature = parse_operation_nature(&data.operation_nature)?.flatten();
    let treatment = data.vat_treatment.as_deref().filter(|t| !t.is_empty()).map(vat::parse).transpose()?;
    let [address, postal_code, city, country] = data.delivery.clone().unwrap_or_default().normalized()?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let ts = now();
    let rid = id.map(String::from).unwrap_or_else(new_id);
    if current.is_none() {
        exec(
            &tx,
            "INSERT INTO recurring_invoice (id, title, interval, nextDate, dayOfMonth, textDate, contactId, userId, createdAt, updatedAt)
             VALUES (?1, ?2, ?3, ?4, ?5, ?4, ?6, ?7, ?8, ?8)",
            params![rid, title, data.interval, next_iso, day, data.contact_id, uid, ts],
        )?;
    }
    exec(
        &tx,
        "UPDATE recurring_invoice SET title = ?1, interval = ?2, nextDate = ?3, dayOfMonth = ?4, textDate = ?3, endDate = ?5,
         paymentDays = ?6, vatMention = ?7, operationNature = ?8, deliveryAddress = ?9, deliveryPostalCode = ?10,
         deliveryCity = ?11, deliveryCountry = ?12, contactId = ?13, updatedAt = ?14, vatTreatment = ?16 WHERE id = ?15",
        params![
            title, data.interval, next_iso, day, end_iso, data.payment_days, treatment.is_none_or(|t| t == vat::FRANCHISE), nature, address, postal_code, city,
            country, data.contact_id, ts, rid, treatment
        ],
    )?;
    exec(&tx, "DELETE FROM recurring_invoice_line WHERE recurringInvoiceId = ?", [&rid])?;
    for l in &data.lines {
        // Taux choisi gardé même hors TVA : il servira si l'entreprise passe à la TVA.
        insert_line(&tx, "recurring_invoice_line", "recurringInvoiceId", &rid, l, l.vat_rate.map(vat::check_rate).transpose()?)?;
    }
    tx.commit().s()?;
    Ok(rid)
}

#[tauri::command(async)]
pub fn set_recurring_invoice_paused(state: State<'_, AppState>, id: String, paused: bool) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    set_paused(&conn, &uid, &id, paused, today())
}

/// Pause ou reprise. À la reprise, les échéances passées pendant la pause sont
/// sautées : seule la prochaine à partir d'aujourd'hui sera préparée.
fn set_paused(conn: &Connection, uid: &str, id: &str, paused: bool, today: NaiveDate) -> R<()> {
    let current = owned(conn, uid, id)?;
    let s = schedule(&current)?;
    let mut next = s.next;
    if !paused && is_paused(&current) {
        while next < today {
            next = following(next, &s.interval, s.day)?;
        }
    }
    exec(
        conn,
        "UPDATE recurring_invoice SET paused = ?1, nextDate = ?2, updatedAt = ?3 WHERE id = ?4",
        params![paused, to_iso(next)?, now(), id],
    )?;
    Ok(())
}

/// Supprime le modèle ; les factures déjà préparées restent.
#[tauri::command(async)]
pub fn delete_recurring_invoice(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    owned(&conn, &uid, &id)?;
    exec(&conn, "DELETE FROM recurring_invoice WHERE id = ?", [&id])?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OccurrencePlan {
    /// Échéance pour laquelle les textes ont été écrits (`nextDate` lu par l'interface).
    pub date: String,
    /// Version du modèle lue (`updatedAt`) : une modification entre-temps annule la préparation.
    pub updated_at: String,
    pub title: String,
    pub labels: Vec<String>,
}

/// Prépare le brouillon d'une échéance et passe à la suivante. `false` si
/// l'échéance n'est plus à préparer (déjà faite, modèle modifié ou en pause).
#[tauri::command(async)]
pub fn create_recurring_draft(state: State<'_, AppState>, id: String, plan: OccurrencePlan) -> R<bool> {
    let mut conn = lock(&state)?;
    let uid = user_id(&conn)?;
    create_draft(&mut conn, &uid, &id, &plan, today())
}

fn create_draft(conn: &mut Connection, uid: &str, id: &str, plan: &OccurrencePlan, today: NaiveDate) -> R<bool> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let Some(r) = due(&tx, uid, today)?.into_iter().find(|r| get_str(r, "id").as_deref() == Some(id)) else {
        return Ok(false);
    };
    if get_str(&r, "nextDate").as_deref() != Some(&plan.date) || get_str(&r, "updatedAt").as_deref() != Some(&plan.updated_at) {
        return Ok(false);
    }
    let s = schedule(&r)?;
    let ts = now();
    let invoice_id = new_id();
    // Datée du jour de préparation, pas de l'échéance : une facture ne s'antidate
    // pas, et la numérotation chronologique refuserait une date dépassée.
    let due_date = r.get("paymentDays").and_then(|v| v.as_i64()).map(|d| to_iso(today + Duration::days(d))).transpose()?;
    let issued_at = to_iso(today)?;
    let company = vat::Company::load(&tx, uid)?;
    let contact_id = get_str(&r, "contactId").unwrap_or_default();
    let (chosen, nature) = (get_str(&r, "vatTreatment"), get_str(&r, "operationNature"));
    let treatment = vat::resolve(&tx, &company, &contact_id, chosen.as_deref(), nature.as_deref(), &issued_at)?;
    exec(
        &tx,
        "INSERT INTO invoice (id, number, title, type, status, vatMention, vatTreatment, issuedAt, dueDate, operationNature, deliveryAddress,
           deliveryPostalCode, deliveryCity, deliveryCountry, recurringInvoiceId, contactId, userId, createdAt, updatedAt)
         SELECT ?1, ?2, ?3, 'STANDARD', 'DRAFT', ?8, ?9, ?4, ?5, operationNature, deliveryAddress,
           deliveryPostalCode, deliveryCity, deliveryCountry, id, contactId, userId, ?6, ?6
         FROM recurring_invoice WHERE id = ?7",
        params![
            invoice_id,
            provisional_number(&invoice_id),
            non_empty_opt(&Some(plan.title.clone())),
            issued_at,
            due_date,
            ts,
            id,
            treatment == vat::FRANCHISE,
            treatment
        ],
    )?;
    let lines: Vec<LineInput> = r["lines"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, l)| LineInput {
            product_id: l["productId"].as_str().map(String::from),
            label: plan.labels.get(i).cloned().unwrap_or_else(|| l["label"].as_str().unwrap_or_default().to_string()),
            unit_price: l["unitPrice"].as_f64().unwrap_or(0.0),
            quantity: l["quantity"].as_f64().unwrap_or(1.0),
            vat_rate: l["vatRate"].as_f64(),
        })
        .collect();
    insert_lines(&tx, "invoice_line", "invoiceId", &invoice_id, &lines, Some(treatment), company.default_rate)?;
    exec(
        &tx,
        "UPDATE recurring_invoice SET nextDate = ?1 WHERE id = ?2",
        params![to_iso(following(s.next, &s.interval, s.day)?)?, id],
    )?;
    tx.commit().s()?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap()
    }

    fn setup() -> (TestDb, Connection, String) {
        let (db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        exec(&conn, "INSERT INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, 'x', 'x')", [&uid]).unwrap();
        (db, conn, uid)
    }

    fn input(next: &str) -> RecurringInput {
        RecurringInput {
            contact_id: "c1".into(),
            title: "Maintenance janvier 2027".into(),
            interval: "MONTHLY".into(),
            next_date: next.into(),
            end_date: None,
            payment_days: Some(30),
            vat_treatment: None,
            operation_nature: Some("SERVICES".into()),
            delivery: None,
            lines: vec![
                LineInput { product_id: None, label: "Forfait janvier".into(), unit_price: 300.0, quantity: 1.0, vat_rate: None },
                LineInput { product_id: None, label: "Support".into(), unit_price: 80.0, quantity: 0.5, vat_rate: Some(10.0) },
            ],
        }
    }

    fn plan(conn: &Connection, uid: &str, id: &str) -> OccurrencePlan {
        let r = owned(conn, uid, id).unwrap();
        OccurrencePlan {
            date: get_str(&r, "nextDate").unwrap(),
            updated_at: get_str(&r, "updatedAt").unwrap(),
            title: "Maintenance".into(),
            labels: vec!["Forfait".into()],
        }
    }

    fn next(conn: &Connection, uid: &str, id: &str) -> String {
        get_str(&owned(conn, uid, id).unwrap(), "nextDate").unwrap()[..10].to_string()
    }

    fn invoices(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM invoice", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn following_dates_keep_the_wanted_day() {
        assert_eq!(following(d("2027-01-31"), "MONTHLY", 31).unwrap(), d("2027-02-28"));
        assert_eq!(following(d("2027-02-28"), "MONTHLY", 31).unwrap(), d("2027-03-31"));
        assert_eq!(following(d("2027-12-01"), "MONTHLY", 1).unwrap(), d("2028-01-01"));
        assert_eq!(following(d("2027-11-30"), "QUARTERLY", 30).unwrap(), d("2028-02-29"));
        assert_eq!(following(d("2027-08-15"), "SEMIANNUAL", 15).unwrap(), d("2028-02-15"));
        assert_eq!(following(d("2028-02-29"), "ANNUAL", 29).unwrap(), d("2029-02-28"));
        assert!(following(d("2027-01-01"), "WEEKLY", 1).is_err());
    }

    #[test]
    fn draft_is_prepared_once_per_occurrence() {
        let (_db, mut conn, uid) = setup();
        let id = save(&mut conn, &uid, None, &input("2027-01-01"), d("2026-12-21")).unwrap();
        let p = plan(&conn, &uid, &id);
        assert!(due(&conn, &uid, d("2026-12-31")).unwrap().is_empty());
        assert!(!create_draft(&mut conn, &uid, &id, &p, d("2026-12-31")).unwrap(), "pas avant l'échéance");

        // App ouverte le 4 : datée du 4, échéance à 30 jours.
        let day = d("2027-01-04");
        assert!(create_draft(&mut conn, &uid, &id, &p, day).unwrap());
        assert!(!create_draft(&mut conn, &uid, &id, &p, day).unwrap(), "pas de doublon");
        assert_eq!(invoices(&conn), 1);
        assert_eq!(next(&conn, &uid, &id), "2027-02-01");

        let inv = row(&conn, "SELECT * FROM invoice", []).unwrap().unwrap();
        assert_eq!(get_str(&inv, "status").as_deref(), Some("DRAFT"));
        assert!(get_str(&inv, "number").unwrap().starts_with("BROUILLON-"), "aucun numéro consommé");
        assert_eq!(get_str(&inv, "title").as_deref(), Some("Maintenance"));
        assert_eq!(get_str(&inv, "issuedAt").as_deref(), Some("2027-01-04T00:00:00.000Z"));
        assert_eq!(get_str(&inv, "dueDate").as_deref(), Some("2027-02-03T00:00:00.000Z"));
        assert_eq!(get_str(&inv, "operationNature").as_deref(), Some("SERVICES"));
        assert_eq!(inv["vatMention"], true);
        let lines = rows(&conn, "SELECT label, unitPrice, quantity FROM invoice_line ORDER BY rowid", []).unwrap();
        assert_eq!(get_str(&lines[0], "label").as_deref(), Some("Forfait"));
        assert_eq!(get_str(&lines[1], "label").as_deref(), Some("Support"), "libellé du modèle à défaut");
        assert_eq!(get_f64(&lines[1], "quantity"), 0.5);

        let prepared = drafts(&conn, &uid).unwrap();
        assert_eq!(prepared.len(), 1);
        assert_eq!(prepared[0]["total"], 340.0);
        assert_eq!(list(&conn, &uid).unwrap()[0]["lastInvoice"]["status"], "DRAFT");

        // Brouillon supprimé : il ne revient pas. Modèle supprimé : les factures restent.
        exec(&conn, "DELETE FROM invoice", []).unwrap();
        assert!(due(&conn, &uid, day).unwrap().is_empty());
        let p = plan(&conn, &uid, &id);
        assert!(create_draft(&mut conn, &uid, &id, &p, d("2027-02-01")).unwrap());
        exec(&conn, "DELETE FROM recurring_invoice", []).unwrap();
        assert_eq!(invoices(&conn), 1);
    }

    #[test]
    fn vat_follows_the_client_and_the_date_unless_chosen() {
        let (_db, mut conn, uid) = setup();
        exec(&conn, "INSERT INTO company_settings (id, userId, vatSince, createdAt, updatedAt) VALUES ('s', ?1, '2027-02-01', 'x', 'x')", [&uid])
            .unwrap();
        exec(&conn, "UPDATE contact SET type = 'COMPANY'", []).unwrap();
        let id = save(&mut conn, &uid, None, &input("2027-01-01"), d("2026-12-21")).unwrap();
        let prepare = |conn: &mut Connection, day: &str| {
            let p = plan(conn, &uid, &id);
            assert!(create_draft(conn, &uid, &id, &p, d(day)).unwrap());
            let inv = row(conn, "SELECT id, vatTreatment, vatMention FROM invoice ORDER BY rowid DESC LIMIT 1", []).unwrap().unwrap();
            let lines = rows(conn, "SELECT vatRate FROM invoice_line WHERE invoiceId = ? ORDER BY rowid", [get_str(&inv, "id").unwrap()]).unwrap();
            let rates: Vec<Option<f64>> = lines.iter().map(|l| l["vatRate"].as_f64()).collect();
            (get_str(&inv, "vatTreatment").unwrap(), inv["vatMention"] == true, rates)
        };
        assert_eq!(prepare(&mut conn, "2027-01-01"), (vat::FRANCHISE.into(), true, vec![None, None]));
        // Passage à la TVA : taux par défaut, ou celui de la ligne.
        assert_eq!(prepare(&mut conn, "2027-02-01"), (vat::DOMESTIC.into(), false, vec![Some(20.0), Some(10.0)]));
        exec(&conn, "UPDATE contact SET country = 'BE', vatNumber = 'BE0123456789'", []).unwrap();
        assert_eq!(prepare(&mut conn, "2027-03-01"), (vat::REVERSE_CHARGE.into(), false, vec![None, None]));

        let mut data = input("2027-04-01");
        data.vat_treatment = Some(vat::OUTSIDE_SCOPE.into());
        save(&mut conn, &uid, Some(&id), &data, d("2027-03-02")).unwrap();
        assert_eq!(prepare(&mut conn, "2027-04-01").0, vat::OUTSIDE_SCOPE, "choix gardé");
        data.vat_treatment = Some("AUTRE".into());
        assert!(save(&mut conn, &uid, Some(&id), &data, d("2027-04-02")).is_err());
    }

    #[test]
    fn missed_occurrences_are_caught_up_and_the_end_date_is_respected() {
        let (_db, mut conn, uid) = setup();
        let mut data = input("2027-01-31");
        data.end_date = Some("2027-03-31".into());
        let id = save(&mut conn, &uid, None, &data, d("2027-01-15")).unwrap();
        let today = d("2027-06-10");
        let mut dates = Vec::new();
        while !due(&conn, &uid, today).unwrap().is_empty() {
            dates.push(next(&conn, &uid, &id));
            let p = plan(&conn, &uid, &id);
            assert!(create_draft(&mut conn, &uid, &id, &p, today).unwrap());
        }
        assert_eq!(dates, ["2027-01-31", "2027-02-28", "2027-03-31"]);
        assert_eq!(list(&conn, &uid).unwrap()[0]["state"], "ENDED");
    }

    #[test]
    fn resuming_skips_the_paused_period() {
        let (_db, mut conn, uid) = setup();
        let id = save(&mut conn, &uid, None, &input("2027-01-10"), d("2027-01-01")).unwrap();
        set_paused(&conn, &uid, &id, true, d("2027-01-02")).unwrap();
        assert!(due(&conn, &uid, d("2027-04-10")).unwrap().is_empty());
        set_paused(&conn, &uid, &id, false, d("2027-04-11")).unwrap();
        assert_eq!(next(&conn, &uid, &id), "2027-05-10");
        // Reprendre un modèle déjà actif ne saute rien.
        set_paused(&conn, &uid, &id, false, d("2027-06-01")).unwrap();
        assert_eq!(next(&conn, &uid, &id), "2027-05-10");
    }

    #[test]
    fn editing_checks_input_and_cancels_a_stale_plan() {
        let (_db, mut conn, uid) = setup();
        let today = d("2027-02-01");
        let id = save(&mut conn, &uid, None, &input("2027-01-31"), d("2027-01-15")).unwrap();
        let p = plan(&conn, &uid, &id);
        assert!(create_draft(&mut conn, &uid, &id, &p, today).unwrap());

        // Date inchangée (28 février) : la série reste au 31.
        save(&mut conn, &uid, Some(&id), &input("2027-02-28"), today).unwrap();
        let p = plan(&conn, &uid, &id);
        assert!(create_draft(&mut conn, &uid, &id, &p, d("2027-02-28")).unwrap());
        assert_eq!(next(&conn, &uid, &id), "2027-03-31");

        // Modèle modifié pendant la préparation : rien n'est créé avec les anciens textes.
        let p = plan(&conn, &uid, &id);
        exec(&conn, "UPDATE recurring_invoice SET updatedAt = 'plus tard'", []).unwrap();
        assert!(!create_draft(&mut conn, &uid, &id, &p, d("2027-04-01")).unwrap());

        let err = |change: fn(&mut RecurringInput), conn: &mut Connection| {
            let mut data = input("2027-02-10");
            change(&mut data);
            save(conn, &uid, None, &data, today).unwrap_err()
        };
        assert!(err(|i| i.next_date = "2026-02-01".into(), &mut conn).contains("un mois"));
        assert!(err(|i| i.end_date = Some("2027-02-09".into()), &mut conn).contains("fin"));
        assert!(err(|i| i.lines.clear(), &mut conn).contains("ligne"));
        assert!(err(|i| i.title = "  ".into(), &mut conn).contains("objet"));
        assert!(err(|i| i.interval = "WEEKLY".into(), &mut conn).contains("Fréquence"));
        assert!(err(|i| i.payment_days = Some(-1), &mut conn).contains("Délai"));
        assert!(err(|i| i.contact_id = "x".into(), &mut conn).contains("Contact"));
    }
}
