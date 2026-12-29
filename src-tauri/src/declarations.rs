//! Déclarations URSSAF marquées comme faites (app/actions/urssaf.ts). L'app ne
//! déclare rien elle-même : l'utilisateur note ici ce qu'il a déclaré sur le
//! site de l'Urssaf, pour que l'échéance cesse d'être affichée comme à faire.

use chrono::NaiveDate;
use rusqlite::{params, Connection};
use serde::Deserialize;
use tauri::State;

use crate::db::*;

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeclarationInput {
    /// MONTHLY ou QUARTERLY.
    pub frequency: String,
    pub year: i32,
    /// Mois (1-12) ou trimestre (1-4).
    pub period: u32,
    /// Date de la déclaration (« AAAA-MM-JJ »).
    pub declared_at: String,
    /// Chiffre d'affaires déclaré.
    pub revenue: f64,
    /// Total payé à l'Urssaf.
    pub amount: f64,
}

/// Premier jour où la période peut être déclarée (lendemain de sa fin), ou une erreur si la période n'existe pas.
fn first_day_to_declare(frequency: &str, year: i32, period: u32) -> R<NaiveDate> {
    let last_month = match frequency {
        "MONTHLY" if (1..=12).contains(&period) => period,
        "QUARTERLY" if (1..=4).contains(&period) => period * 3,
        _ => return Err("Période de déclaration inconnue".into()),
    };
    let (y, m) = if last_month == 12 { (year + 1, 1) } else { (year, last_month + 1) };
    NaiveDate::from_ymd_opt(y, m, 1).ok_or_else(|| "Année invalide".into())
}

pub(crate) fn list(conn: &Connection, uid: &str) -> R<Vec<Obj>> {
    rows(
        conn,
        "SELECT id, frequency, year, period, declaredAt, revenue, amount FROM urssaf_declaration WHERE userId = ? ORDER BY year, period",
        [uid],
    )
}

fn save(conn: &Connection, input: &DeclarationInput, today: NaiveDate) -> R<()> {
    let uid = user_id(conn)?;
    let opens = first_day_to_declare(&input.frequency, input.year, input.period)?;
    let declared = NaiveDate::parse_from_str(input.declared_at.trim(), "%Y-%m-%d")
        .map_err(|_| format!("Date de déclaration invalide : « {} »", input.declared_at))?;
    if declared < opens {
        return Err("La déclaration ne peut pas être antérieure à la fin de la période".into());
    }
    if declared > today {
        return Err("La date de déclaration est dans le futur".into());
    }
    if [input.revenue, input.amount].iter().any(|v| !v.is_finite() || *v < 0.0) {
        return Err("Les montants déclarés doivent être positifs ou nuls".into());
    }
    exec(
        conn,
        "INSERT INTO urssaf_declaration (id, frequency, year, period, declaredAt, revenue, amount, userId, createdAt, updatedAt)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
         ON CONFLICT(userId, frequency, year, period) DO UPDATE SET declaredAt = excluded.declaredAt,
           revenue = excluded.revenue, amount = excluded.amount, updatedAt = excluded.updatedAt",
        params![new_id(), input.frequency, input.year, input.period, declared.to_string(), round2(input.revenue), round2(input.amount), uid, now()],
    )?;
    Ok(())
}

#[tauri::command(async)]
pub fn get_urssaf_declarations(state: State<'_, AppState>) -> R<Vec<Obj>> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    list(&conn, &uid)
}

/// Marque une période comme déclarée, ou corrige ce qui avait été noté.
#[tauri::command(async)]
pub fn save_urssaf_declaration(state: State<'_, AppState>, data: DeclarationInput) -> R<()> {
    let conn = lock(&state)?;
    save(&conn, &data, chrono::Local::now().date_naive())
}

/// La période redevient à déclarer.
#[tauri::command(async)]
pub fn delete_urssaf_declaration(state: State<'_, AppState>, id: String) -> R<()> {
    let conn = lock(&state)?;
    let uid = user_id(&conn)?;
    exec(&conn, "DELETE FROM urssaf_declaration WHERE id = ? AND userId = ?", [&id, &uid])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(frequency: &str, year: i32, period: u32, declared_at: &str, revenue: f64) -> DeclarationInput {
        DeclarationInput { frequency: frequency.into(), year, period, declared_at: declared_at.into(), revenue, amount: 35.0 }
    }

    #[test]
    fn a_period_is_declared_once_and_can_be_corrected() {
        let (_db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let today = NaiveDate::from_ymd_opt(2027, 1, 20).unwrap();
        save(&conn, &input("QUARTERLY", 2026, 4, "2027-01-05", 150.0), today).unwrap();
        save(&conn, &input("QUARTERLY", 2026, 4, "2027-01-06", 850.0), today).unwrap();
        // Même numéro, mais c'est le mois d'avril : une autre période.
        save(&conn, &input("MONTHLY", 2026, 4, "2026-05-02", 10.0), today).unwrap();
        let all = list(&conn, &uid).unwrap();
        assert_eq!(all.len(), 2);
        let t4 = all.iter().find(|d| d["frequency"] == "QUARTERLY").unwrap();
        assert_eq!((&t4["declaredAt"], &t4["revenue"]), (&json!("2027-01-06"), &json!(850.0)));
    }

    #[test]
    fn invalid_declarations_are_refused() {
        let (_db, conn) = TestDb::new();
        let uid = user_id(&conn).unwrap();
        let today = NaiveDate::from_ymd_opt(2027, 1, 20).unwrap();
        for bad in [
            input("QUARTERLY", 2026, 5, "2027-01-05", 1.0),
            input("MONTHLY", 2026, 0, "2027-01-05", 1.0),
            input("YEARLY", 2026, 1, "2027-01-05", 1.0),
            input("QUARTERLY", 2026, 4, "2026-12-31", 1.0), // période pas finie
            input("QUARTERLY", 2026, 4, "2027-01-21", 1.0), // futur
            input("QUARTERLY", 2026, 4, "05/01/2027", 1.0),
            input("QUARTERLY", 2026, 4, "2027-01-05", -1.0),
        ] {
            assert!(save(&conn, &bad, today).is_err(), "{bad:?}");
        }
        assert!(list(&conn, &uid).unwrap().is_empty());
    }
}
