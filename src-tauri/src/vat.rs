//! TVA des factures et devis : régime du document (franchise, TVA française,
//! autoliquidation UE, exportation…), taux et montants.
//!
//! La franchise en base reste le régime par défaut : l'entreprise ne facture la
//! TVA qu'à partir de la date `vatSince` de ses paramètres. Règles suivies
//! (impots.gouv.fr, BOFiP, vérifiées le 21/12/2026) :
//! - services à un professionnel étranger : imposables chez le client (art.
//!   259, 1° du CGI), donc « Autoliquidation » dans l'UE et hors champ ailleurs,
//!   même en franchise ;
//! - biens vendus en franchise : toujours sous la franchise, y compris vers
//!   l'UE (l'exonération 262 ter I exclut les franchisés, BOI-TVA-CHAMP-30-20-10) ;
//! - particuliers étrangers : TVA française (ou franchise), sauf exceptions ;
//! - client UE sans n° de TVA : rien ne prouve qu'il est assujetti, il est donc
//!   facturé comme un particulier (art. 18 du règlement UE 282/2011).
//!
//! Le taux n'est enregistré sur une ligne que si le document est en DOMESTIC :
//! les lignes suffisent donc à calculer la TVA.

use std::sync::LazyLock;

use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;

pub const FRANCHISE: &str = "FRANCHISE";
pub const DOMESTIC: &str = "DOMESTIC";
pub const REVERSE_CHARGE: &str = "REVERSE_CHARGE";
pub const INTRA_EU_GOODS: &str = "INTRA_EU_GOODS";
pub const EXPORT: &str = "EXPORT";
pub const OUTSIDE_SCOPE: &str = "OUTSIDE_SCOPE";
const TREATMENTS: &[&str] = &[FRANCHISE, DOMESTIC, REVERSE_CHARGE, INTRA_EU_GOODS, EXPORT, OUTSIDE_SCOPE];

const DEFAULT_RATE: f64 = 20.0;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Rules {
    rates: Vec<f64>,
    eu_countries: Vec<String>,
    domestic_countries: Vec<String>,
    overseas_departments: Vec<String>,
}

static RULES: LazyLock<Rules> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../src/shared/vat-rules.json")).expect("vat-rules.json"));

fn listed(list: &[String], country: &str) -> bool {
    list.iter().any(|c| c == country)
}

// ── Montants ────────────────────────────────────────────────────────────────

/// TVA d'une base HT : calcul en centimes entiers, arrondi symétrique (un avoir
/// annule exactement sa facture). Même règle dans src/lib/vat.ts.
fn vat_of(base: f64, rate: f64) -> f64 {
    let cents = (base * 100.0).round();
    let tenths = (rate * 10.0).round();
    (cents * tenths / 1000.0).round() / 100.0
}

/// Total des lignes par taux (taux décroissants) : (taux, base HT, TVA).
pub fn breakdown(lines: Option<&Value>) -> Vec<(f64, f64, f64)> {
    let mut bases: Vec<(f64, f64)> = Vec::new();
    for l in lines.and_then(|l| l.as_array()).into_iter().flatten() {
        let rate = l["vatRate"].as_f64().unwrap_or(0.0);
        let ht = round2(l["unitPrice"].as_f64().unwrap_or(0.0) * l["quantity"].as_f64().unwrap_or(0.0));
        match bases.iter_mut().find(|(r, _)| *r == rate) {
            Some(b) => b.1 += ht,
            None => bases.push((rate, ht)),
        }
    }
    bases.sort_by(|a, b| b.0.total_cmp(&a.0));
    bases.into_iter().map(|(r, b)| (r, round2(b), vat_of(b, r))).collect()
}

/// TVA totale du document (0 hors TVA française).
pub fn vat_total(lines: Option<&Value>) -> f64 {
    round2(breakdown(lines).iter().map(|b| b.2).sum())
}

/// Montant à payer par le client (TTC ; égal au HT quand il n'y a pas de TVA).
pub fn gross_total(lines: Option<&Value>) -> f64 {
    round2(lines_total(lines) + vat_total(lines))
}

/// Taux enregistré sur une ligne : aucun hors TVA française, sinon un taux légal.
pub fn line_rate(treatment: Option<&str>, rate: Option<f64>, default: f64) -> R<Option<f64>> {
    if treatment != Some(DOMESTIC) {
        return Ok(None);
    }
    check_rate(rate.unwrap_or(default)).map(Some)
}

pub fn check_rate(rate: f64) -> R<f64> {
    if RULES.rates.contains(&rate) {
        Ok(rate)
    } else {
        Err(format!("Taux de TVA inconnu : {rate} %"))
    }
}

// ── Régime ──────────────────────────────────────────────────────────────────

/// Situation TVA de l'entreprise.
pub struct Company {
    since: Option<String>,
    pub default_rate: f64,
    vat_number: Option<String>,
    /// Nature des opérations par défaut (type d'activité des paramètres fiscaux).
    nature: &'static str,
}

impl Company {
    pub fn load(conn: &Connection, uid: &str) -> R<Self> {
        let c = row(conn, "SELECT vatSince, defaultVatRate, vatNumber FROM company_settings WHERE userId = ?", [uid])?
            .unwrap_or_default();
        let activity = row(conn, "SELECT activityType FROM fiscal_settings WHERE userId = ?", [uid])?
            .and_then(|f| get_str(&f, "activityType"));
        Ok(Self {
            since: get_str(&c, "vatSince").filter(|s| !s.trim().is_empty()),
            default_rate: c.get("defaultVatRate").and_then(|v| v.as_f64()).filter(|r| RULES.rates.contains(r)).unwrap_or(DEFAULT_RATE),
            vat_number: get_str(&c, "vatNumber").filter(|s| !s.trim().is_empty()),
            nature: if activity.as_deref() == Some("SALES") { "GOODS" } else { "SERVICES" },
        })
    }

    /// Un document émis ce jour-là est-il soumis à la TVA ?
    fn charges_vat(&self, issued_at: &str) -> bool {
        let day = |s: &str| s.chars().take(10).collect::<String>();
        self.since.as_deref().is_some_and(|s| day(issued_at) >= day(s))
    }
}

/// Régime proposé pour un client, et ce qu'il faut vérifier.
pub struct Suggestion {
    pub treatment: &'static str,
    pub notes: Vec<String>,
}

/// N° de TVA mis en forme : majuscules, sans espaces ni ponctuation.
pub fn normalize_vat_number(raw: &str) -> String {
    raw.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase()
}

/// Préfixe du n° de TVA d'un pays (la Grèce utilise EL).
fn vat_prefix(country: &str) -> &str {
    if country == "GR" { "EL" } else { country }
}

/// Vérifie la forme du n° de TVA d'un client, et son préfixe dans l'UE.
pub fn check_vat_number(number: &str, country: Option<&str>) -> R<()> {
    let country = country.unwrap_or("FR");
    if !listed(&RULES.eu_countries, country) && country != "FR" {
        return Ok(()); // Hors UE : formats libres (CHE-123.456.789 TVA…).
    }
    let prefix = vat_prefix(country);
    if !number.starts_with(prefix) || !(8..=14).contains(&number.len()) {
        return Err(format!("Le n° de TVA d'un client de ce pays ({country}) commence par {prefix}, suivi de 6 à 12 caractères"));
    }
    Ok(())
}

fn is_business(contact: &Obj) -> bool {
    get_str(contact, "type").as_deref() == Some("COMPANY")
}

pub fn suggest(company: &Company, contact: &Obj, nature: Option<&str>, issued_at: &str) -> Suggestion {
    let country = get_str(contact, "country").filter(|c| !c.is_empty()).unwrap_or_else(|| "FR".into());
    let pro = is_business(contact);
    let has_number = get_str(contact, "vatNumber").is_some_and(|n| !n.is_empty());
    let nature = nature.filter(|n| !n.is_empty()).unwrap_or(company.nature);
    let taxed = company.charges_vat(issued_at);
    let home = if taxed { DOMESTIC } else { FRANCHISE };
    let mut notes: Vec<String> = Vec::new();

    if listed(&RULES.domestic_countries, &country) {
        return Suggestion { treatment: home, notes };
    }
    if listed(&RULES.overseas_departments, &country) {
        if taxed && nature == "GOODS" {
            notes.push("Biens expédiés vers l'outre-mer : l'envoi est traité comme une exportation, choisissez « Exportation hors UE ».".into());
        } else if taxed && pro {
            notes.push("Service pour un professionnel d'outre-mer : taux de 8,5 % en Guadeloupe, Martinique et à La Réunion ; pas de TVA en Guyane et à Mayotte.".into());
        }
        return Suggestion { treatment: home, notes };
    }
    let eu = listed(&RULES.eu_countries, &country);
    if nature == "MIXED" {
        if pro {
            notes.push("Biens et services pour un client étranger : les règles diffèrent, faites deux factures.".into());
        }
        return Suggestion { treatment: home, notes };
    }
    if !pro {
        if eu && nature == "GOODS" {
            notes.push("Ventes à des particuliers de l'UE : au-delà de 10 000 € par an, la TVA est due dans le pays du client (guichet unique).".into());
        } else if eu {
            notes.push("Services en ligne vendus à des particuliers de l'UE (abonnements, téléchargements) : au-delà de 10 000 € par an, la TVA est due dans le pays du client (guichet unique).".into());
        } else if taxed && nature == "SERVICES" {
            notes.push("Conseil, publicité, licences ou services en ligne pour un particulier hors UE : choisissez « Service hors de France ».".into());
        }
        let treatment = if taxed && !eu && nature == "GOODS" { EXPORT } else { home };
        return Suggestion { treatment, notes };
    }
    if nature == "GOODS" {
        // En franchise, la livraison reste couverte par la franchise.
        if !taxed {
            return Suggestion { treatment: FRANCHISE, notes };
        }
        if !eu {
            notes.push("Exportation : gardez la preuve de sortie de l'UE (déclaration en douane).".into());
            return Suggestion { treatment: EXPORT, notes };
        }
        if !has_number {
            notes.push("Sans n° de TVA du client, la vente ne peut pas être exonérée : ajoutez-le dans la fiche contact.".into());
            return Suggestion { treatment: DOMESTIC, notes };
        }
        notes.push("Livraison dans l'UE : gardez la preuve du transport et déposez l'état récapitulatif TVA en douane.".into());
        return Suggestion { treatment: INTRA_EU_GOODS, notes };
    }
    if !eu {
        return Suggestion { treatment: OUTSIDE_SCOPE, notes };
    }
    if !has_number {
        notes.push("Client professionnel de l'UE sans n° de TVA : ajoutez-le dans la fiche contact pour passer en autoliquidation.".into());
        return Suggestion { treatment: home, notes };
    }
    if company.vat_number.is_none() {
        notes.push("Il vous faut un n° de TVA intracommunautaire, même en franchise : demandez-le à votre service des impôts, puis ajoutez-le dans Paramètres > Entreprise.".into());
    }
    notes.push("À déclarer en douane (déclaration européenne de services) dans les 10 premiers jours ouvrables du mois suivant.".into());
    Suggestion { treatment: REVERSE_CHARGE, notes }
}

fn contact_of(conn: &Connection, contact_id: &str) -> R<Obj> {
    row(conn, "SELECT type, country, vatNumber FROM contact WHERE id = ?", [contact_id])?.ok_or_else(|| "Contact introuvable".into())
}

/// Régime du document à la création : celui choisi, sinon celui proposé.
pub fn resolve(
    conn: &Connection,
    company: &Company,
    contact_id: &str,
    chosen: Option<&str>,
    nature: Option<&str>,
    issued_at: &str,
) -> R<&'static str> {
    match chosen.filter(|t| !t.is_empty()) {
        Some(t) => parse(t),
        None => Ok(suggest(company, &contact_of(conn, contact_id)?, nature, issued_at).treatment),
    }
}

pub fn parse(treatment: &str) -> R<&'static str> {
    TREATMENTS.iter().find(|t| **t == treatment).copied().ok_or_else(|| format!("Régime de TVA inconnu : {treatment}"))
}

/// Régime d'un document existant (None : antérieur et sans mention).
pub fn treatment_of(doc: &Obj) -> Option<String> {
    get_str(doc, "vatTreatment").or_else(|| {
        doc.get("vatMention").is_some_and(crate::billing::truthy).then(|| FRANCHISE.to_string())
    })
}

/// Régime d'un document tiré d'un autre (copie, facture d'un devis) : un choix
/// fait à la main est gardé, le régime habituel est recalculé à la nouvelle date
/// (passage à la TVA, n° de TVA ajouté depuis…).
pub fn carry(conn: &Connection, company: &Company, source: &Obj, issued_at: &str) -> R<&'static str> {
    let contact = contact_of(conn, &get_str(source, "contactId").unwrap_or_default())?;
    let nature = get_str(source, "operationNature");
    let usual = |date: &str| suggest(company, &contact, nature.as_deref(), date).treatment;
    match treatment_of(source).as_deref() {
        Some(t) if t != FRANCHISE && t != usual(&get_str(source, "issuedAt").unwrap_or_default()) => parse(t),
        _ => Ok(usual(issued_at)),
    }
}

/// Mentions sans lesquelles la facture ne peut pas être émise : sans les deux
/// n° de TVA, l'autoliquidation et l'exonération intracommunautaire ne tiennent pas.
pub fn check_issuable(conn: &Connection, uid: &str, invoice_id: &str) -> R<()> {
    let inv = row(conn, "SELECT vatTreatment, contactId FROM invoice WHERE id = ?", [invoice_id])?.ok_or("Facture introuvable")?;
    let label = match get_str(&inv, "vatTreatment").as_deref() {
        Some(REVERSE_CHARGE) => "en autoliquidation",
        Some(INTRA_EU_GOODS) => "exonérée pour l'UE",
        _ => return Ok(()),
    };
    let contact = contact_of(conn, &get_str(&inv, "contactId").unwrap_or_default())?;
    if get_str(&contact, "vatNumber").is_none_or(|n| n.is_empty()) {
        return Err(format!("Facture {label} : le n° de TVA du client est obligatoire. Ajoutez-le dans sa fiche contact."));
    }
    if Company::load(conn, uid)?.vat_number.is_none() {
        return Err(format!("Facture {label} : votre n° de TVA intracommunautaire est obligatoire. Ajoutez-le dans Paramètres > Entreprise."));
    }
    Ok(())
}

/// Régime proposé pour un document en cours de saisie.
#[tauri::command(async)]
pub fn suggest_vat(state: State<'_, AppState>, contact_id: String, nature: Option<String>, issued_at: String) -> R<Value> {
    let conn = lock(&state)?;
    let company = Company::load(&conn, &user_id(&conn)?)?;
    let contact = contact_of(&conn, &contact_id)?;
    let s = suggest(&company, &contact, nature.as_deref(), &issued_at);
    Ok(json!({ "treatment": s.treatment, "notes": s.notes, "business": is_business(&contact), "defaultRate": company.default_rate }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn company(since: Option<&str>) -> Company {
        Company { since: since.map(String::from), default_rate: 20.0, vat_number: Some("FR12345678901".into()), nature: "SERVICES" }
    }

    fn contact(kind: &str, country: &str, vat: &str) -> Obj {
        json!({ "type": kind, "country": country, "vatNumber": vat }).as_object().unwrap().clone()
    }

    #[test]
    fn amounts_round_per_rate_and_mirror_on_credit_notes() {
        let lines = |sign: f64| {
            json!([
                { "unitPrice": 10.25 * sign, "quantity": 1, "vatRate": 10.0 },
                { "unitPrice": 100.0 * sign, "quantity": 2, "vatRate": 20.0 },
                { "unitPrice": 33.33 * sign, "quantity": 1, "vatRate": 5.5 },
            ])
        };
        let l = lines(1.0);
        assert_eq!(breakdown(Some(&l)), vec![(20.0, 200.0, 40.0), (10.0, 10.25, 1.03), (5.5, 33.33, 1.83)]);
        assert_eq!(gross_total(Some(&l)), 286.44);
        assert_eq!(gross_total(Some(&lines(-1.0))), -286.44);
        let plain = json!([{ "unitPrice": 450.0, "quantity": 0.5, "vatRate": null }]);
        assert_eq!((vat_total(Some(&plain)), gross_total(Some(&plain))), (0.0, 225.0));
    }

    #[test]
    fn franchise_is_the_default() {
        let c = company(None);
        let t = |k: &str, country: &str, vat: &str, n: &str| suggest(&c, &contact(k, country, vat), Some(n), "2027-03-01").treatment;
        assert_eq!(t("COMPANY", "", "", "SERVICES"), FRANCHISE);
        assert_eq!(t("COMPANY", "BE", "BE0123456789", "SERVICES"), REVERSE_CHARGE);
        assert_eq!(t("COMPANY", "BE", "", "SERVICES"), FRANCHISE);
        assert_eq!(t("COMPANY", "CH", "", "SERVICES"), OUTSIDE_SCOPE);
        assert_eq!(t("COMPANY", "BE", "BE0123456789", "GOODS"), FRANCHISE, "262 ter exclut les franchisés");
        assert_eq!(t("COMPANY", "US", "", "GOODS"), FRANCHISE);
        assert_eq!(t("INDIVIDUAL", "BE", "", "SERVICES"), FRANCHISE);
        assert_eq!(t("INDIVIDUAL", "US", "", "SERVICES"), FRANCHISE);
    }

    #[test]
    fn vat_applies_from_its_start_date() {
        let c = company(Some("2027-01-01"));
        let t = |k: &str, country: &str, vat: &str, n: &str, d: &str| suggest(&c, &contact(k, country, vat), Some(n), d).treatment;
        assert_eq!(t("COMPANY", "FR", "", "SERVICES", "2026-12-31T00:00:00.000Z"), FRANCHISE);
        assert_eq!(t("COMPANY", "FR", "", "SERVICES", "2027-01-01T00:00:00.000Z"), DOMESTIC);
        assert_eq!(t("COMPANY", "MC", "", "SERVICES", "2027-01-01"), DOMESTIC);
        assert_eq!(t("COMPANY", "DE", "DE123456789", "SERVICES", "2027-02-01"), REVERSE_CHARGE);
        assert_eq!(t("COMPANY", "DE", "DE123456789", "GOODS", "2027-02-01"), INTRA_EU_GOODS);
        assert_eq!(t("COMPANY", "DE", "", "GOODS", "2027-02-01"), DOMESTIC);
        assert_eq!(t("COMPANY", "GB", "", "GOODS", "2027-02-01"), EXPORT);
        assert_eq!(t("COMPANY", "DE", "DE123456789", "MIXED", "2027-02-01"), DOMESTIC);
        assert_eq!(t("INDIVIDUAL", "DE", "", "SERVICES", "2027-02-01"), DOMESTIC);
        assert_eq!(t("INDIVIDUAL", "US", "", "GOODS", "2027-02-01"), EXPORT);
    }

    #[test]
    fn vat_numbers() {
        assert_eq!(normalize_vat_number(" be 0123.456.789 "), "BE0123456789");
        assert!(check_vat_number("BE0123456789", Some("BE")).is_ok());
        assert!(check_vat_number("EL123456789", Some("GR")).is_ok());
        assert!(check_vat_number("0123456789", Some("BE")).is_err());
        assert!(check_vat_number("DE123456789", Some("BE")).is_err());
        assert!(check_vat_number("CHE123456789TVA", Some("CH")).is_ok());
        assert_eq!(line_rate(Some(FRANCHISE), Some(20.0), 20.0), Ok(None));
        assert_eq!(line_rate(Some(DOMESTIC), None, 10.0), Ok(Some(10.0)));
        assert!(line_rate(Some(DOMESTIC), Some(19.0), 20.0).is_err());
    }
}
