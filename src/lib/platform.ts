// Système sur lequel tourne l'app : noms du coffre et des raccourcis affichés.
export type Platform = "windows" | "macos" | "linux"

export function platformOf(userAgent: string): Platform {
  if (/Mac OS X|Macintosh/.test(userAgent)) return "macos"
  if (/Windows/.test(userAgent)) return "windows"
  return "linux"
}

export const PLATFORM: Platform = platformOf(typeof navigator === "undefined" ? "Windows" : navigator.userAgent)

const VAULTS: Record<Platform, string> = {
  windows: "le Gestionnaire d'identifiants Windows",
  macos: "le Trousseau macOS",
  linux: "le trousseau du système",
}

/** Coffre où sont rangés mots de passe et clés (src-tauri/src/secrets.rs), avec l'article. */
export const VAULT_NAME = VAULTS[PLATFORM]

/** Libellé d'un raccourci : « Ctrl+K », ou « ⌘K » sur Mac. */
export function shortcutLabel(key: string, platform: Platform = PLATFORM) {
  return platform === "macos" ? `⌘${key}` : `Ctrl+${key}`
}
