//! Configuration modifiable depuis la page Paramètres : les réglages de
//! crm.env (Gmail, synchro, sauvegardes, signalements) et le mot de passe
//! d'application Gmail, rangé dans le coffre du système.
//!
//! Les changements sont écrits dans crm.env et appliqués tout de suite à
//! l'environnement du processus : le reste de l'app relit les variables à
//! chaque usage, aucun redémarrage n'est nécessaire.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::db::*;
use crate::mail::env;
use crate::secrets;

/// Variables de crm.env modifiables depuis l'interface (hors secrets).
const EDITABLE_KEYS: &[&str] = &[
    "GMAIL_USER",
    "GMAIL_FROM_NAME",
    "GMAIL_DAILY_LIMIT",
    "MAIL_SYNC_INTERVAL_MINUTES",
    "CRM_BACKUP_DIR",
    crate::assistant::MODEL_KEY,
    crate::assistant::MODE_KEY,
    crate::assistant::cli::CLI_MODEL_KEY,
    crate::assistant::cli::CLI_PATH_KEY,
    crate::assistant::agy::AGY_MODEL_KEY,
    crate::assistant::agy::AGY_PATH_KEY,
    crate::paperless::URL_KEY,
];

const GMAIL_PASSWORD: &str = "GMAIL_APP_PASSWORD";
const ANTHROPIC_KEY: &str = crate::assistant::API_KEY;
const PAPERLESS_TOKEN: &str = crate::paperless::TOKEN_KEY;

fn config_path(state: &AppState) -> std::path::PathBuf {
    state.dir.join("crm.env")
}

/// Valeur telle que l'écrit dotenvy : entre guillemets si nécessaire.
fn quote(value: &str) -> String {
    if value.is_empty() {
        return String::new();
    }
    let plain = value.chars().all(|c| c.is_ascii_alphanumeric() || "@._-:/+,".contains(c));
    if plain {
        value.to_string()
    } else {
        format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
    }
}

/// Remplace la ligne `KEY=…` (ou `# KEY=…` en commentaire) de crm.env, sinon
/// l'ajoute à la fin. Les autres lignes et commentaires sont conservés.
pub fn set_in_file(path: &Path, key: &str, value: &str) -> std::io::Result<()> {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let prefix = format!("{key}=");
    let line = format!("{key}={}", quote(value));
    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
    let active = lines.iter().position(|l| l.trim_start().starts_with(&prefix));
    let commented = || {
        lines.iter().position(|l| {
            let t = l.trim_start();
            t.starts_with('#') && t.trim_start_matches('#').trim_start().starts_with(&prefix)
        })
    };
    match active.or_else(commented) {
        Some(i) => lines[i] = line,
        None => lines.push(line),
    }
    let mut joined = lines.join("\n");
    joined.push('\n');
    std::fs::write(path, joined)
}

#[tauri::command(async)]
pub fn get_app_config(state: State<'_, AppState>) -> R<Value> {
    let values: HashMap<&str, String> =
        EDITABLE_KEYS.iter().map(|k| (*k, std::env::var(k).unwrap_or_default())).collect();
    Ok(json!({
        "values": values,
        "gmailPasswordSet": env(GMAIL_PASSWORD).is_some(),
        "anthropicKeySet": env(ANTHROPIC_KEY).is_some(),
        "paperlessTokenSet": env(PAPERLESS_TOKEN).is_some(),
        "dataDir": state.dir.to_string_lossy(),
        "configPath": config_path(&state).to_string_lossy(),
        "backupDir": crate::backup::backup_dir(&state.dir).to_string_lossy(),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigInput {
    /// Seules les clés présentes sont modifiées ; une valeur vide efface le réglage.
    #[serde(default)]
    pub values: HashMap<String, String>,
    /// Nouveau mot de passe d'application Gmail (absent ou vide : inchangé).
    pub gmail_password: Option<String>,
    /// Supprime le mot de passe Gmail enregistré.
    #[serde(default)]
    pub clear_gmail_password: bool,
    /// Nouvelle clé API Claude (absente ou vide : inchangée).
    pub anthropic_api_key: Option<String>,
    /// Supprime la clé API Claude enregistrée.
    #[serde(default)]
    pub clear_anthropic_api_key: bool,
    /// Nouveau jeton d'API Paperless (absent ou vide : inchangé).
    pub paperless_token: Option<String>,
    /// Supprime le jeton Paperless enregistré.
    #[serde(default)]
    pub clear_paperless_token: bool,
}

fn vault_error(e: keyring::Error) -> String {
    let hint = if cfg!(target_os = "linux") { " (GNOME Keyring, KWallet ou KeePassXC doit être actif et déverrouillé)" } else { "" };
    format!("{} inaccessible{hint} : {e}", secrets::VAULT)
}

/// Enregistre ou efface un secret : coffre du système + environnement, jamais en clair dans crm.env.
fn apply_secret(path: &Path, key: &str, value: Option<&str>, clear: bool) -> R<()> {
    if clear {
        secrets::delete(key).map_err(vault_error)?;
        std::env::remove_var(key);
    } else if let Some(v) = value.map(str::trim).filter(|v| !v.is_empty()) {
        if v.contains(['\n', '\r']) {
            return Err(format!("{key} : une seule ligne attendue"));
        }
        secrets::save(key, v).map_err(vault_error)?;
        std::env::set_var(key, v);
        set_in_file(path, key, "").s()?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn save_app_config(handle: tauri::AppHandle, state: State<'_, AppState>, input: ConfigInput) -> R<()> {
    let path = config_path(&state);
    for (key, value) in &input.values {
        if !EDITABLE_KEYS.contains(&key.as_str()) {
            return Err(format!("Réglage inconnu : {key}"));
        }
        let normalized;
        let value = if key == crate::paperless::URL_KEY {
            normalized = crate::paperless::normalize_url(value)?;
            normalized.as_str()
        } else {
            value.trim()
        };
        if value.contains(['\n', '\r']) {
            return Err(format!("{key} : une seule ligne attendue"));
        }
        set_in_file(&path, key, value).s()?;
        if value.is_empty() {
            std::env::remove_var(key);
        } else {
            std::env::set_var(key, value);
        }
    }

    apply_secret(&path, GMAIL_PASSWORD, input.gmail_password.as_deref(), input.clear_gmail_password)?;
    apply_secret(&path, ANTHROPIC_KEY, input.anthropic_api_key.as_deref(), input.clear_anthropic_api_key)?;
    apply_secret(&path, PAPERLESS_TOKEN, input.paperless_token.as_deref(), input.clear_paperless_token)?;

    // Identifiants ajoutés après le lancement : la synchro démarre maintenant.
    crate::inbox::start_background_sync(handle);
    crate::paperless::nudge();
    Ok(())
}

/// Ouvre le dossier de données (crm.db, crm.env, files/) dans le gestionnaire de fichiers.
#[tauri::command(async)]
pub fn open_data_dir(state: State<'_, AppState>) -> R<()> {
    crate::open_folder(&state.dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_in_file_replaces_uncomments_or_appends() {
        let path = std::env::temp_dir().join(format!("crm-config-test-{}.env", crate::db::new_id()));
        std::fs::write(&path, "# Commentaire\nGMAIL_USER=old@exemple.fr\n# GMAIL_DAILY_LIMIT=500\n").unwrap();
        set_in_file(&path, "GMAIL_USER", "new@exemple.fr").unwrap();
        set_in_file(&path, "GMAIL_DAILY_LIMIT", "300").unwrap();
        set_in_file(&path, "GMAIL_FROM_NAME", "Ma \"Boîte\"").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert_eq!(
            text,
            "# Commentaire\nGMAIL_USER=new@exemple.fr\nGMAIL_DAILY_LIMIT=300\nGMAIL_FROM_NAME=\"Ma \\\"Boîte\\\"\"\n"
        );
        // Relu à l'identique par dotenvy.
        let parsed: HashMap<String, String> = dotenvy::from_path_iter(&path).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(parsed["GMAIL_FROM_NAME"], "Ma \"Boîte\"");
        let _ = std::fs::remove_file(path);
    }
}
