//! Annuaire des entreprises (API publique « Recherche d'entreprises » de l'État,
//! gratuite et sans clé) : remplit la fiche d'un client professionnel à partir
//! de son SIREN (raison sociale, adresse du siège).

use serde_json::{json, Value};

use crate::contacts::luhn_ok;
use crate::db::R;

const API: &str = "https://recherche-entreprises.api.gouv.fr/search";

fn clean_siren(raw: &str) -> R<String> {
    let digits: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    if !digits.chars().all(|c| c.is_ascii_digit()) || !(digits.len() == 9 || digits.len() == 14) {
        return Err("Le SIREN doit compter 9 chiffres (ou 14 pour un SIRET)".into());
    }
    let siren = digits[..9].to_string();
    if !luhn_ok(&siren) {
        return Err("Ce SIREN n'existe pas (clé de contrôle invalide) : vérifiez les chiffres".into());
    }
    Ok(siren)
}

/// Réponse de l'API → champs de la fiche contact. `None` si le SIREN est inconnu.
pub fn parse_response(siren: &str, body: &Value) -> Option<Value> {
    let hit = body["results"].as_array()?.iter().find(|r| r["siren"].as_str() == Some(siren))?;
    let siege = &hit["siege"];
    let s = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(String::from);
    let street = [&siege["numero_voie"], &siege["indice_repetition"], &siege["type_voie"], &siege["libelle_voie"]]
        .iter()
        .filter_map(|v| s(v))
        .collect::<Vec<_>>()
        .join(" ");
    let street = match s(&siege["complement_adresse"]) {
        Some(c) if street.is_empty() => c,
        Some(c) => format!("{c}, {street}"),
        None => street,
    };
    let foreign = s(&siege["code_pays_etranger"]).is_some();
    Some(json!({
        "siren": siren,
        "company": s(&hit["nom_raison_sociale"]).or_else(|| s(&hit["nom_complet"])),
        "address": Some(street).filter(|s| !s.is_empty()),
        "postalCode": if foreign { None } else { s(&siege["code_postal"]) },
        "city": if foreign { s(&siege["libelle_commune_etranger"]) } else { s(&siege["libelle_commune"]) },
        // Pays étranger : l'API donne un code INSEE, pas un code ISO ; on laisse saisir.
        "country": if foreign { Value::Null } else { json!("FR") },
        "active": hit["etat_administratif"].as_str() != Some("C"),
    }))
}

#[tauri::command(async)]
pub fn lookup_siren(siren: String) -> R<Option<Value>> {
    let siren = clean_siren(&siren)?;
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent("solo-crm")
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .get(API)
        .query(&[("q", siren.as_str()), ("per_page", "5")])
        .send()
        .map_err(|_| "Annuaire des entreprises injoignable : vérifiez la connexion".to_string())?;
    if !res.status().is_success() {
        return Err(format!("Annuaire des entreprises : erreur {}", res.status().as_u16()));
    }
    let body: Value = res.json().map_err(|e| e.to_string())?;
    Ok(parse_response(&siren, &body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sirene_response_fills_contact() {
        let body = json!({ "results": [{
            "siren": "443061841", "nom_complet": "GOOGLE FRANCE", "nom_raison_sociale": "GOOGLE FRANCE",
            "etat_administratif": "A",
            "siege": { "numero_voie": "8", "indice_repetition": null, "type_voie": "RUE", "libelle_voie": "DE LONDRES",
                       "complement_adresse": null, "code_postal": "75009", "libelle_commune": "PARIS", "code_pays_etranger": null }
        }]});
        let c = parse_response("443061841", &body).unwrap();
        assert_eq!(c["company"], "GOOGLE FRANCE");
        assert_eq!(c["address"], "8 RUE DE LONDRES");
        assert_eq!(c["postalCode"], "75009");
        assert_eq!(c["city"], "PARIS");
        assert_eq!(c["country"], "FR");
        assert_eq!(c["active"], true);
        assert!(parse_response("552100554", &body).is_none());
        assert_eq!(clean_siren("443 061 841 00047").unwrap(), "443061841");
        assert!(clean_siren("443061842").is_err());
    }
}
