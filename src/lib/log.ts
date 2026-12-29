// Journal de l'application (fichier solo-crm.log, voir src-tauri/src/lib.rs).
// Hors Tauri (tests, navigateur), on se rabat sur la console.
import { error as logToFile, info as infoToFile } from "@tauri-apps/plugin-log"

function describe(err: unknown) {
  if (err instanceof Error) return err.stack || `${err.name}: ${err.message}`
  return typeof err === "string" ? err : JSON.stringify(err)
}

export function logError(context: string, err: unknown) {
  const message = `[${context}] ${describe(err)}`
  console.error(message)
  if ("__TAURI_INTERNALS__" in window) logToFile(message).catch(() => {})
}

/** Trace de démarrage : moteur d'affichage utilisé. Attendue par scripts/smoke-test.sh. */
export function logStartup() {
  if ("__TAURI_INTERNALS__" in window) infoToFile(`[ui] interface affichée (${navigator.userAgent})`).catch(() => {})
}

/** Enregistre les erreurs non interceptées de l'interface. */
export function installErrorLogging() {
  window.addEventListener("error", (e) => logError("ui", e.error ?? e.message))
  window.addEventListener("unhandledrejection", (e) => logError("ui", e.reason))
}
