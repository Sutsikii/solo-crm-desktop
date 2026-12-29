//! Secrets dans le coffre du système plutôt qu'en clair dans crm.env :
//! Gestionnaire d'identifiants Windows, Trousseau macOS, ou Secret Service sous
//! Linux (GNOME Keyring, KWallet, KeePassXC). Au démarrage : une valeur saisie dans crm.env est rangée dans le
//! coffre puis effacée du fichier ; sinon elle est relue depuis le coffre. Le
//! reste de l'app continue de lire la variable d'environnement.

use std::path::Path;

const SERVICE: &str = "Solo CRM";
/// Nom du coffre dans les messages.
pub const VAULT: &str = if cfg!(windows) {
    "Gestionnaire d'identifiants Windows"
} else if cfg!(target_os = "macos") {
    "Trousseau macOS"
} else {
    "trousseau du système"
};
/// Ancien nom de l'app : ses entrées sont reprises puis supprimées.
const LEGACY_SERVICE: &str = "Next CRM";
/// Variables protégées.
const SECRET_KEYS: &[&str] = &["GMAIL_APP_PASSWORD", "ANTHROPIC_API_KEY", crate::paperless::TOKEN_KEY];

fn entry(key: &str) -> keyring::Result<keyring::Entry> {
    keyring::Entry::new(SERVICE, key)
}

fn store(key: &str, value: &str) -> keyring::Result<()> {
    let e = entry(key)?;
    e.set_password(value)?;
    // Relecture : on n'efface le fichier que si le coffre a bien la valeur.
    if e.get_password()? != value {
        return Err(keyring::Error::NoEntry);
    }
    Ok(())
}

/// Enregistre un secret saisi dans l'interface (page Paramètres).
pub fn save(key: &str, value: &str) -> keyring::Result<()> {
    store(key, value)
}

/// Lit un secret du coffre sans rien migrer (processus annexe : serveur MCP).
pub fn read(key: &str) -> Option<String> {
    entry(key).and_then(|e| e.get_password()).ok().filter(|v| !v.trim().is_empty())
}

/// Supprime un secret du coffre (sans erreur s'il n'y était pas).
pub fn delete(key: &str) -> keyring::Result<()> {
    match entry(key)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e),
    }
}

/// Remplace `KEY=valeur` par `KEY=` (précédé d'une note) dans crm.env.
fn blank_in_file(path: &Path, key: &str) -> std::io::Result<()> {
    let text = std::fs::read_to_string(path)?;
    let prefix = format!("{key}=");
    let note = format!("# {key} : stocké dans le {VAULT} (« {SERVICE} »). Saisir ici une nouvelle valeur pour la remplacer.");
    let mut out = Vec::new();
    for line in text.lines() {
        if line.trim_start().starts_with(&prefix) {
            if out.last() != Some(&note) {
                out.push(note.clone());
            }
            out.push(prefix.clone());
        } else {
            out.push(line.to_string());
        }
    }
    let mut joined = out.join("\n");
    joined.push('\n');
    std::fs::write(path, joined)
}

/// À appeler après le chargement de crm.env, avant tout autre thread.
pub fn load(config_path: &Path) {
    for key in SECRET_KEYS {
        let from_file = std::env::var(key).ok().filter(|v| !v.trim().is_empty());
        match from_file {
            Some(value) => match store(key, &value) {
                Ok(()) => {
                    if let Err(e) = blank_in_file(config_path, key) {
                        log::warn!("[secrets] {key} rangé dans le coffre mais crm.env non nettoyé : {e}");
                    }
                }
                Err(e) => log::warn!("[secrets] {key} : {VAULT} indisponible ({e}), valeur laissée dans crm.env"),
            },
            None => match entry(key).and_then(|e| e.get_password()) {
                Ok(value) => std::env::set_var(key, value),
                Err(keyring::Error::NoEntry) => {
                    let legacy = keyring::Entry::new(LEGACY_SERVICE, key);
                    if let Ok(value) = legacy.as_ref().map_err(|_| ()).and_then(|e| e.get_password().map_err(|_| ())) {
                        if store(key, &value).is_ok() {
                            let _ = legacy.and_then(|e| e.delete_credential());
                        }
                        std::env::set_var(key, value);
                    }
                }
                Err(e) => log::error!("[secrets] {key} : lecture du coffre impossible ({e})"),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blank_keeps_other_lines() {
        let path = std::env::temp_dir().join(format!("crm-env-test-{}.env", crate::db::new_id()));
        std::fs::write(&path, "GMAIL_USER=moi@exemple.fr\nGMAIL_APP_PASSWORD=abcd efgh\nGMAIL_FROM_NAME=\"X\"\n").unwrap();
        blank_in_file(&path, "GMAIL_APP_PASSWORD").unwrap();
        blank_in_file(&path, "GMAIL_APP_PASSWORD").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("GMAIL_USER=moi@exemple.fr"));
        assert!(text.contains("GMAIL_FROM_NAME=\"X\""));
        assert!(!text.contains("abcd"));
        assert_eq!(text.matches(VAULT).count(), 1);
        assert!(text.lines().any(|l| l == "GMAIL_APP_PASSWORD="));
        let _ = std::fs::remove_file(path);
    }

    /// Nécessite un coffre système ouvert : absent des conteneurs Linux. La CI le
    /// lance sous macOS, et sous Linux avec GNOME Keyring. Lancer avec `cargo test -- --ignored`.
    #[test]
    #[ignore = "nécessite un coffre système"]
    fn keyring_roundtrip() {
        let key = format!("TEST_{}", crate::db::new_id());
        save(&key, "secret-value").unwrap();
        // Une nouvelle entrée relit la valeur : le coffre l'a vraiment gardée.
        assert_eq!(read(&key).as_deref(), Some("secret-value"));
        delete(&key).unwrap();
        assert_eq!(read(&key), None);
    }
}
