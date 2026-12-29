//! Numérotation des factures et avoirs : unique, continue et chronologique
//! (article 242 nonies A de l'annexe II du CGI).
//!
//! - Un brouillon porte un numéro provisoire « BROUILLON-XXXXXXXX » : il peut
//!   être supprimé sans laisser de trou dans la série.
//! - Le numéro définitif est attribué à l'émission (passage hors brouillon) :
//!   FAC-AAAA-NNNN pour les factures, AV-AAAA-NNNN pour les avoirs, AAAA étant
//!   l'année de la date d'émission. La séquence repart à 1 chaque année.
//! - La date d'émission ne peut pas précéder celle de la dernière pièce de la
//!   série : l'ordre des numéros suit l'ordre des dates.
//! - Un numéro définitif ne change plus (triggers SQLite, migration 3) et la
//!   pièce ne peut plus repasser en brouillon ni être supprimée.
//!
//! Mêmes règles côté TypeScript : src/lib/invoice-numbering.ts.

use rusqlite::{params, Connection, TransactionBehavior};

use crate::db::*;

pub const PROVISIONAL_PREFIX: &str = "BROUILLON-";

/// Numéro provisoire d'un brouillon, dérivé de son identifiant (unique).
pub fn provisional_number(id: &str) -> String {
    // Les identifiants commencent par « c » ; les caractères suivants sont aléatoires.
    let body: String = id.chars().skip(1).take(8).collect();
    format!("{PROVISIONAL_PREFIX}{}", body.to_uppercase())
}

pub fn is_provisional(number: &str) -> bool {
    number.to_uppercase().starts_with(PROVISIONAL_PREFIX)
}

/// Préfixe de la série : « FAC-2026- » ou « AV-2026- » (avoirs).
pub fn series_prefix(kind: &str, year: i32) -> String {
    let p = if kind == "CREDIT_NOTE" { "AV" } else { "FAC" };
    format!("{p}-{year:04}-")
}

/// Rang dans la série si `number` en fait partie (« FAC-2026-0012 » → 12).
pub fn sequence_in(number: &str, prefix: &str) -> Option<i64> {
    let rest = number.strip_prefix(prefix)?;
    if rest.is_empty() || !rest.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    rest.parse().ok()
}

pub fn format_number(prefix: &str, seq: i64) -> String {
    format!("{prefix}{seq:04}")
}

/// Année d'une date ISO (« 2026-12-15T00:00:00.000Z » → 2026).
fn year_of(day: &str) -> R<i32> {
    day.get(..4).and_then(|y| y.parse().ok()).ok_or_else(|| "Date d'émission invalide".to_string())
}

fn day_of(iso: &str) -> String {
    iso.chars().take(10).collect()
}

fn fr_date(day: &str) -> String {
    match (day.get(..4), day.get(5..7), day.get(8..10)) {
        (Some(y), Some(m), Some(d)) => format!("{d}/{m}/{y}"),
        _ => day.to_string(),
    }
}

/// Pièces numérotées de la série (numéro, rang, jour d'émission), hors `except_id`.
fn series_members(conn: &Connection, user_id: &str, prefix: &str, except_id: &str) -> R<Vec<(String, i64, String)>> {
    let list = rows(
        conn,
        "SELECT number, issuedAt FROM invoice WHERE userId = ?1 AND id != ?2 AND substr(number, 1, length(?3)) = ?3",
        params![user_id, except_id, prefix],
    )?;
    Ok(list
        .iter()
        .filter_map(|r| {
            let number = get_str(r, "number")?;
            let seq = sequence_in(&number, prefix)?;
            Some((number, seq, day_of(&get_str(r, "issuedAt").unwrap_or_default())))
        })
        .collect())
}

/// Garantit les règles de numérotation d'une facture après création ou
/// modification. À appeler dans la transaction qui l'a écrite :
/// - brouillon : numéro provisoire (un brouillon restauré d'une ancienne
///   sauvegarde peut encore porter un numéro de l'ancien format) ;
/// - émise avec un numéro provisoire : attribue le numéro définitif suivant ;
/// - émise avec un numéro définitif : vérifie que sa date reste à sa place.
///
/// Renvoie le numéro (éventuellement nouveau) de la facture.
pub fn ensure_numbering(conn: &Connection, user_id: &str, id: &str) -> R<String> {
    let inv = row(
        conn,
        "SELECT number, type, status, issuedAt FROM invoice WHERE id = ? AND userId = ?",
        [id, user_id],
    )?
    .ok_or("Facture introuvable")?;
    let number = get_str(&inv, "number").unwrap_or_default();
    let status = get_str(&inv, "status").unwrap_or_default();
    let kind = get_str(&inv, "type").unwrap_or_default();
    let day = day_of(&get_str(&inv, "issuedAt").unwrap_or_default());
    let label = if kind == "CREDIT_NOTE" { "avoir" } else { "facture" };

    if status == "DRAFT" {
        if is_provisional(&number) {
            return Ok(number);
        }
        let provisional = provisional_number(id);
        exec(conn, "UPDATE invoice SET number = ?1 WHERE id = ?2", params![provisional, id])?;
        return Ok(provisional);
    }
    if is_provisional(&number) {
        crate::vat::check_issuable(conn, user_id, id)?;
        let prefix = series_prefix(&kind, year_of(&day)?);
        // Ordre chronologique : pas d'émission antérieure à la dernière pièce
        // émise de la même catégorie (factures ou avoirs), toutes années confondues.
        let base = if kind == "CREDIT_NOTE" { "AV-" } else { "FAC-" };
        let latest = rows(
            conn,
            "SELECT number, issuedAt FROM invoice WHERE userId = ?1 AND id != ?2 AND substr(number, 1, length(?3)) = ?3",
            params![user_id, id, base],
        )?
        .iter()
        .filter_map(|r| {
            let n = get_str(r, "number")?;
            // Seules les séries annuelles comptent (pas les anciens numéros par client).
            let year = n.get(base.len()..base.len() + 4)?.parse::<i32>().ok()?;
            sequence_in(&n, &series_prefix(&kind, year))?;
            Some((day_of(&get_str(r, "issuedAt").unwrap_or_default()), n))
        })
        .max();
        if let Some((last_day, last_number)) = latest {
            if day < last_day {
                return Err(format!(
                    "Numérotation chronologique : la {label} {last_number} est datée du {}. \
                     Choisissez une date d'émission à partir de ce jour.",
                    fr_date(&last_day)
                ));
            }
        }
        let next = series_members(conn, user_id, &prefix, id)?.iter().map(|m| m.1).max().unwrap_or(0) + 1;
        let definitive = format_number(&prefix, next);
        exec(conn, "UPDATE invoice SET number = ?1 WHERE id = ?2", params![definitive, id])?;
        return Ok(definitive);
    }

    // Numéro définitif (ou ancien numéro par client). Le retour en brouillon est
    // refusé par l'appelant (il connaît le statut précédent) et par un trigger.
    // Série annuelle : la date doit rester dans l'année du numéro et entre ses voisines.
    let base = if kind == "CREDIT_NOTE" { "AV-" } else { "FAC-" };
    let Some(year) = number.get(base.len()..base.len() + 4).and_then(|y| y.parse::<i32>().ok()) else {
        return Ok(number);
    };
    let prefix = series_prefix(&kind, year);
    let Some(seq) = sequence_in(&number, &prefix) else {
        return Ok(number);
    };
    if year_of(&day)? != year {
        return Err(format!("La {label} {number} appartient à la série {year} : sa date d'émission doit rester en {year}."));
    }
    for (other, other_seq, other_day) in series_members(conn, user_id, &prefix, id)? {
        if (other_seq < seq && other_day > day) || (other_seq > seq && other_day < day) {
            return Err(format!(
                "Numérotation chronologique : la {label} {other} est datée du {}. \
                 La date d'émission de {number} doit respecter l'ordre des numéros.",
                fr_date(&other_day)
            ));
        }
    }
    Ok(number)
}

/// Vrai si la pièce attend encore son numéro définitif : brouillon, ou facture
/// passée « Envoyée » par une ancienne version sans être numérotée.
pub fn awaits_number(invoice: &Obj) -> bool {
    get_str(invoice, "status").as_deref() == Some("DRAFT") || is_provisional(&get_str(invoice, "number").unwrap_or_default())
}

/// Émet la pièce dans la transaction en cours : un brouillon passe « Envoyée »
/// (les autres statuts restent) et le numéro définitif est attribué.
fn issue(conn: &Connection, user_id: &str, id: &str) -> R<String> {
    ensure_numbering(conn, user_id, id)?;
    exec(
        conn,
        "UPDATE invoice SET status = 'SENT', updatedAt = ?1 WHERE id = ?2 AND userId = ?3 AND status = 'DRAFT'",
        params![now(), id, user_id],
    )?;
    ensure_numbering(conn, user_id, id)
}

/// Numéro que la pièce recevrait si elle était émise maintenant (rien n'est
/// écrit) : l'aperçu, le PDF et l'e-mail portent ainsi le numéro définitif.
pub fn upcoming_number(conn: &Connection, user_id: &str, id: &str) -> R<String> {
    let tx = conn.unchecked_transaction().s()?;
    let number = issue(&tx, user_id, id)?;
    tx.rollback().s()?;
    Ok(number)
}

/// Émet la pièce et l'envoie d'un seul tenant : `send` s'exécute dans la
/// transaction, un échec d'envoi annule tout (la pièce reste un brouillon et ne
/// consomme pas de numéro). `expected` est le numéro imprimé sur le PDF joint :
/// s'il n'est plus le bon, rien ne part.
pub fn issue_and_send<T>(
    conn: &mut Connection,
    user_id: &str,
    id: &str,
    expected: Option<&str>,
    send: impl FnOnce() -> R<T>,
) -> R<(String, R<T>)> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).s()?;
    let number = issue(&tx, user_id, id)?;
    if expected != Some(number.as_str()) {
        return Err(format!("Le prochain numéro de facture est maintenant {number} : rouvrez l'aperçu avant d'envoyer."));
    }
    let sent = send();
    if sent.is_ok() {
        tx.commit().s()?;
    } else {
        tx.rollback().s()?;
    }
    Ok((number, sent))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats() {
        assert_eq!(provisional_number("cabc123xyz9999"), "BROUILLON-ABC123XY");
        assert!(is_provisional("BROUILLON-ABC"));
        assert!(is_provisional("brouillon-abc"));
        assert!(!is_provisional("FAC-2026-0001"));
        assert_eq!(series_prefix("STANDARD", 2026), "FAC-2026-");
        assert_eq!(series_prefix("DEPOSIT", 2027), "FAC-2027-");
        assert_eq!(series_prefix("CREDIT_NOTE", 2026), "AV-2026-");
        assert_eq!(format_number("FAC-2026-", 7), "FAC-2026-0007");
        assert_eq!(format_number("FAC-2026-", 12345), "FAC-2026-12345");
        assert_eq!(sequence_in("FAC-2026-0012", "FAC-2026-"), Some(12));
        assert_eq!(sequence_in("FAC-2026-12a", "FAC-2026-"), None);
        assert_eq!(sequence_in("FAC-ACME-001", "FAC-2026-"), None);
        assert_eq!(sequence_in("FAC-2026-", "FAC-2026-"), None);
        assert_eq!(fr_date("2026-12-15"), "15/12/2026");
    }

    fn draft(conn: &Connection, uid: &str, id: &str, day: &str) {
        exec(
            conn,
            "INSERT OR IGNORE INTO contact (id, company, userId, createdAt, updatedAt) VALUES ('c1', 'Acme', ?1, '2026', '2026')",
            [uid],
        )
        .unwrap();
        exec(
            conn,
            "INSERT INTO invoice (id, number, status, issuedAt, contactId, userId, createdAt, updatedAt)
             VALUES (?1, ?2, 'DRAFT', ?3, 'c1', ?4, '2026', '2026')",
            params![id, provisional_number(id), parse_date(day).unwrap(), uid],
        )
        .unwrap();
    }

    fn state(conn: &Connection, id: &str) -> (String, String) {
        let r = row(conn, "SELECT number, status FROM invoice WHERE id = ?", [id]).unwrap().unwrap();
        (get_str(&r, "number").unwrap(), get_str(&r, "status").unwrap())
    }

    #[test]
    fn emailing_a_draft_gives_it_the_number_printed_on_the_pdf() {
        let (_db, mut conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        draft(&conn, &uid, "caaaaaaaa1", "2026-03-01");
        let before = state(&conn, "caaaaaaaa1");

        // L'aperçu annonce le numéro sans rien écrire.
        assert_eq!(upcoming_number(&conn, &uid, "caaaaaaaa1").unwrap(), "FAC-2026-0001");
        assert_eq!(state(&conn, "caaaaaaaa1"), before);

        // Envoi échoué : toujours brouillon, numéro non consommé.
        let (_, sent) = issue_and_send(&mut conn, &uid, "caaaaaaaa1", Some("FAC-2026-0001"), || Err::<(), _>("SMTP".into())).unwrap();
        assert_eq!(sent, Err("SMTP".into()));
        assert_eq!(state(&conn, "caaaaaaaa1"), before);

        // PDF périmé (numéro provisoire ou déjà pris) : rien ne part.
        for expected in [None, Some("BROUILLON-AAAAAAAA"), Some("FAC-2026-0002")] {
            let r = issue_and_send(&mut conn, &uid, "caaaaaaaa1", expected, || -> R<()> { panic!("ne doit pas être envoyé") });
            assert!(r.unwrap_err().contains("FAC-2026-0001"));
        }
        assert_eq!(state(&conn, "caaaaaaaa1"), before);

        let (number, sent) = issue_and_send(&mut conn, &uid, "caaaaaaaa1", Some("FAC-2026-0001"), || Ok(())).unwrap();
        assert!(sent.is_ok());
        assert_eq!(number, "FAC-2026-0001");
        assert_eq!(state(&conn, "caaaaaaaa1"), ("FAC-2026-0001".into(), "SENT".into()));
    }

    #[test]
    fn invoice_sent_without_number_by_an_older_version_is_numbered_on_resend() {
        let (_db, mut conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        draft(&conn, &uid, "cbbbbbbbb1", "2026-03-01");
        exec(&conn, "UPDATE invoice SET status = 'OVERDUE' WHERE id = 'cbbbbbbbb1'", []).unwrap();
        assert!(awaits_number(&row(&conn, "SELECT * FROM invoice", []).unwrap().unwrap()));
        issue_and_send(&mut conn, &uid, "cbbbbbbbb1", Some("FAC-2026-0001"), || Ok(())).unwrap().1.unwrap();
        assert_eq!(state(&conn, "cbbbbbbbb1"), ("FAC-2026-0001".into(), "OVERDUE".into()));
        assert!(!awaits_number(&row(&conn, "SELECT * FROM invoice", []).unwrap().unwrap()));
    }
}
