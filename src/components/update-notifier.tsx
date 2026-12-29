import { useEffect, useState } from "react"
import { checkForUpdate, getAutoCheck, useUpdateInstaller, type Update } from "@/lib/updater"
import { Download, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"

/**
 * Vérifie au démarrage (puis toutes les 6 h) si une nouvelle version est publiée
 * sur github.com/Sutsikii/solo-crm et propose de l'installer. Désactivable dans
 * Paramètres > Mises à jour.
 */
export function UpdateNotifier() {
  const [update, setUpdate] = useState<Update | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const { install, progress, error } = useUpdateInstaller()

  useEffect(() => {
    let cancelled = false
    const run = () => {
      if (!getAutoCheck()) return
      checkForUpdate()
        .then((u) => {
          if (!cancelled && u) setUpdate(u)
        })
        // Hors ligne, en dev ou sans publication : rien à signaler.
        .catch(() => {})
    }
    const first = setTimeout(run, 10_000)
    const timer = setInterval(run, 6 * 3600_000)
    return () => {
      cancelled = true
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [])

  function handleInstall() {
    if (update) void install(update)
  }

  if (!update || dismissed) return null

  return (
    <div className="fixed bottom-4 right-4 z-50 w-80 rounded-xl border bg-background p-4 shadow-lg">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Solo CRM {update.version} est disponible</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Vous utilisez la version {update.currentVersion}. L&apos;app redémarre après l&apos;installation.
          </p>
        </div>
        {progress === null && (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setDismissed(true)}
            title="Plus tard"
          >
            <X className="size-4" />
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      <Button size="sm" className="mt-3 w-full" onClick={handleInstall} disabled={progress !== null}>
        {progress !== null ? (
          <>
            <Loader2 className="size-3.5 mr-1.5 animate-spin" />
            Téléchargement… {progress}%
          </>
        ) : (
          <>
            <Download className="size-3.5 mr-1.5" />
            Installer la mise à jour
          </>
        )}
      </Button>
    </div>
  )
}
