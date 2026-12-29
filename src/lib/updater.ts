// Mises à jour de l'application (plugin updater de Tauri) : les versions sont
// publiées sur github.com/Sutsikii/solo-crm (latest.json). Partagé entre la
// notification en bas de l'écran et la page Paramètres > Mises à jour.
import { useState } from "react"
import { check, type Update } from "@tauri-apps/plugin-updater"
import { relaunch } from "@tauri-apps/plugin-process"

const AUTO_CHECK_KEY = "solo-crm.update-auto-check"

/** Vérification automatique au démarrage puis toutes les 6 h (activée par défaut). */
export function getAutoCheck() {
  return localStorage.getItem(AUTO_CHECK_KEY) !== "false"
}

export function setAutoCheck(enabled: boolean) {
  localStorage.setItem(AUTO_CHECK_KEY, String(enabled))
}

export { check as checkForUpdate }
export type { Update }

/** Télécharge et installe la mise à jour, puis redémarre l'app. */
export function useUpdateInstaller() {
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function install(update: Update) {
    setError(null)
    setProgress(0)
    let total = 0
    let received = 0
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0
        if (event.event === "Progress") {
          received += event.data.chunkLength
          if (total) setProgress(Math.round((received / total) * 100))
        }
      })
      await relaunch()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setProgress(null)
    }
  }

  return { install, progress, error }
}
