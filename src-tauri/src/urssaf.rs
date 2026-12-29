//! Échéances de déclaration URSSAF du micro-entrepreneur (même règle que
//! src/lib/urssaf-deadlines.ts) : fin du mois suivant la période, reportée au
//! jour ouvré suivant si elle tombe un week-end ou un jour férié, sauf
//! exception annoncée par l'Urssaf. Taux de cotisations, CFP, versement
//! libératoire et seuils micro/TVA.
//!
//! Les valeurs viennent de src/shared/fiscal-rules.json, le même fichier que
//! l'interface : c'est le seul endroit à modifier lors d'une revalorisation.

use std::collections::HashMap;
use std::sync::OnceLock;

use chrono::{Datelike, Duration, NaiveDate, Weekday};
use serde::Deserialize;

#[derive(Deserialize)]
struct Step {
    from: NaiveDate,
    rate: f64,
}

#[derive(Deserialize)]
struct Cfp {
    from: NaiveDate,
    sales: f64,
    services: f64,
    artisan: f64,
    liberal: f64,
}

#[derive(Deserialize)]
struct Vl {
    sales: f64,
    services: f64,
    liberal: f64,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct Thresholds {
    pub plafond: f64,
    pub tva: f64,
    pub tva_majore: f64,
}

#[derive(Deserialize)]
#[allow(non_snake_case)]
struct Period {
    from: i32,
    to: i32,
    SERVICES: Thresholds,
    SALES: Thresholds,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rules {
    cotisation_rates: HashMap<String, Vec<Step>>,
    cfp: Cfp,
    versement_liberatoire: Vl,
    micro_thresholds: Vec<Period>,
    urssaf_no_postpone: Vec<NaiveDate>,
    urssaf_tracked_from: NaiveDate,
}

fn rules() -> &'static Rules {
    static RULES: OnceLock<Rules> = OnceLock::new();
    RULES.get_or_init(|| {
        serde_json::from_str(include_str!("../../src/shared/fiscal-rules.json")).expect("src/shared/fiscal-rules.json invalide")
    })
}

fn easter_sunday(year: i32) -> NaiveDate {
    let a = year % 19;
    let b = year / 100;
    let c = year % 100;
    let d = b / 4;
    let e = b % 4;
    let f = (b + 8) / 25;
    let g = (b - f + 1) / 3;
    let h = (19 * a + b - d - g + 15) % 30;
    let i = c / 4;
    let k = c % 4;
    let l = (32 + 2 * e + 2 * i - h - k) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let month = (h + l - 7 * m + 114) / 31;
    let day = (h + l - 7 * m + 114) % 31 + 1;
    NaiveDate::from_ymd_opt(year, month as u32, day as u32).unwrap()
}

fn is_holiday(d: NaiveDate) -> bool {
    let fixed = [(1, 1), (5, 1), (5, 8), (7, 14), (8, 15), (11, 1), (11, 11), (12, 25)];
    if fixed.contains(&(d.month(), d.day())) {
        return true;
    }
    let easter = easter_sunday(d.year());
    [1, 39, 50].iter().any(|n| easter + Duration::days(*n) == d)
}

fn is_business_day(d: NaiveDate) -> bool {
    !matches!(d.weekday(), Weekday::Sat | Weekday::Sun) && !is_holiday(d)
}

/// Échéance de la période qui se termine avec le mois `last_month` (1-12) de `year`.
pub fn deadline(year: i32, last_month: u32) -> NaiveDate {
    let (y, m) = if last_month >= 11 { (year + 1, last_month - 10) } else { (year, last_month + 2) };
    let legal = NaiveDate::from_ymd_opt(y, m, 1).unwrap() - Duration::days(1);
    if rules().urssaf_no_postpone.contains(&legal) {
        return legal;
    }
    let mut d = legal;
    while !is_business_day(d) {
        d += Duration::days(1);
    }
    d
}

/// L'app ne sait si une déclaration est faite que depuis cette date : une échéance
/// antérieure non marquée n'est pas considérée comme en retard.
pub fn is_tracked(deadline: NaiveDate) -> bool {
    deadline >= rules().urssaf_tracked_from
}

/// Taux de cotisations (en %) en vigueur à la date d'encaissement `d`.
/// Une activité inconnue est traitée comme des prestations de services BIC.
pub fn cotisation_rate(activity: &str, d: NaiveDate) -> f64 {
    let rates = &rules().cotisation_rates;
    let steps = rates.get(activity).or_else(|| rates.get("SERVICES")).expect("taux SERVICES manquants");
    steps.iter().rfind(|s| s.from <= d).unwrap_or(&steps[0]).rate
}

/// Contribution à la formation professionnelle (en %), prélevée depuis 2011 :
/// 0,1 % commerçant, 0,3 % artisan, 0,2 % libéral.
pub fn cfp_rate(activity: &str, artisan: bool, d: NaiveDate) -> f64 {
    let cfp = &rules().cfp;
    if d < cfp.from {
        return 0.0;
    }
    match activity {
        "LIBERAL" | "LIBERAL_CIPAV" => cfp.liberal,
        "SALES" => cfp.sales,
        // Prestations de services BIC (et activité inconnue, traitée comme telle).
        _ if artisan => cfp.artisan,
        _ => cfp.services,
    }
}

/// Versement libératoire de l'impôt sur le revenu (en %), sur option.
pub fn vl_rate(activity: &str, opted: bool) -> f64 {
    let vl = &rules().versement_liberatoire;
    match (opted, activity) {
        (false, _) => 0.0,
        (true, "SALES") => vl.sales,
        (true, "LIBERAL" | "LIBERAL_CIPAV") => vl.liberal,
        (true, _) => vl.services,
    }
}

/// Montants d'une déclaration : (cotisations, CFP, versement libératoire), chacun
/// arrondi à l'euro comme le fait l'Urssaf.
pub fn declaration(activity: &str, artisan: bool, vl: bool, entries: &[(NaiveDate, f64)]) -> (f64, f64, f64) {
    let (mut c, mut f, mut v) = (0.0, 0.0, 0.0);
    for (d, a) in entries {
        c += a * cotisation_rate(activity, *d) / 100.0;
        f += a * cfp_rate(activity, artisan, *d) / 100.0;
        v += a * vl_rate(activity, vl) / 100.0;
    }
    (c.round(), f.round(), v.round())
}

/// Plafond micro et seuils de TVA de l'année ; `exact` vaut false quand l'année
/// sort des périodes connues (on prend alors la période la plus proche).
pub fn thresholds(year: i32, activity: &str) -> (Thresholds, bool) {
    let periods = &rules().micro_thresholds;
    let pick = |p: &Period| if activity == "SALES" { p.SALES } else { p.SERVICES };
    if let Some(p) = periods.iter().find(|p| year >= p.from && year <= p.to) {
        return (pick(p), true);
    }
    let latest = periods.iter().max_by_key(|p| p.to).expect("seuils manquants");
    let earliest = periods.iter().min_by_key(|p| p.from).expect("seuils manquants");
    (pick(if year > latest.to { latest } else { earliest }), false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ymd(y: i32, m: u32, d: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, d).unwrap()
    }

    #[test]
    fn echeances() {
        assert_eq!(easter_sunday(2026), ymd(2026, 4, 5));
        assert_eq!(deadline(2026, 1), ymd(2026, 3, 2)); // samedi 28/02 → lundi
        assert_eq!(deadline(2026, 3), ymd(2026, 4, 30));
        assert_eq!(deadline(2026, 9), ymd(2026, 10, 31)); // exception Urssaf
        assert_eq!(deadline(2026, 11), ymd(2026, 12, 31));
        assert_eq!(deadline(2026, 12), ymd(2027, 2, 1)); // dimanche 31/01 → lundi
        assert_eq!(deadline(2020, 4), ymd(2020, 6, 2)); // dimanche puis Pentecôte
    }

    #[test]
    fn taux_par_date() {
        assert_eq!(cotisation_rate("LIBERAL", ymd(2023, 5, 10)), 21.1);
        assert_eq!(cotisation_rate("LIBERAL", ymd(2024, 6, 30)), 21.1);
        assert_eq!(cotisation_rate("LIBERAL", ymd(2024, 7, 1)), 23.1);
        assert_eq!(cotisation_rate("LIBERAL", ymd(2025, 3, 1)), 24.6);
        assert_eq!(cotisation_rate("LIBERAL", ymd(2026, 12, 18)), 25.6);
        assert_eq!(cotisation_rate("LIBERAL_CIPAV", ymd(2026, 1, 1)), 23.2);
        assert_eq!(cotisation_rate("SERVICES", ymd(2026, 1, 1)), 21.2);
        assert_eq!(cotisation_rate("INCONNU", ymd(2026, 1, 1)), 21.2);
        assert_eq!(cotisation_rate("SALES", ymd(2022, 9, 30)), 12.8);
        assert_eq!(cotisation_rate("SERVICES", ymd(2016, 5, 1)), 23.1);
        assert_eq!(cotisation_rate("SERVICES", ymd(2017, 4, 1)), 22.7);
        assert_eq!(cotisation_rate("LIBERAL", ymd(2021, 7, 1)), 22.0);
        assert_eq!(cotisation_rate("LIBERAL_CIPAV", ymd(2021, 7, 1)), 22.2);
    }

    #[test]
    fn declaration_t3_2026() {
        // Arrondis de l'Urssaf : 150 € en BIC services avec versement libératoire.
        assert_eq!(declaration("SERVICES", false, true, &[(ymd(2026, 8, 12), 150.0)]), (32.0, 0.0, 3.0));
        assert_eq!(cfp_rate("SERVICES", true, ymd(2026, 1, 1)), 0.3);
        assert_eq!(cfp_rate("LIBERAL", false, ymd(2026, 1, 1)), 0.2);
        assert_eq!(cfp_rate("SALES", true, ymd(2026, 1, 1)), 0.1);
        assert_eq!(cfp_rate("SERVICES", false, ymd(2010, 1, 1)), 0.0);
        assert_eq!(vl_rate("LIBERAL", true), 2.2);
    }

    #[test]
    fn seuils() {
        assert_eq!(thresholds(2026, "SERVICES").0.plafond, 83_600.0);
        assert_eq!(thresholds(2026, "LIBERAL").0.tva_majore, 41_250.0);
        assert_eq!(thresholds(2024, "SALES").0.tva, 91_900.0);
        let (t, exact) = thresholds(2030, "SERVICES");
        assert!(!exact);
        assert_eq!(t.plafond, 83_600.0);
        assert!(!thresholds(2020, "SALES").1);
        assert_eq!(thresholds(2020, "SALES").0.plafond, 188_700.0);
    }
}
