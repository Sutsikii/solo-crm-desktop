import { useEffect, useState } from "react"
import { getVersion } from "@tauri-apps/api/app"
import { openUrl } from "@tauri-apps/plugin-opener"
import { CheckCircle2, Download, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { checkForUpdate, getAutoCheck, setAutoCheck, useUpdateInstaller, type Update } from "@/lib/updater"

const SOURCE_URL = "https://github.com/Sutsikii/solo-crm-desktop"

type Status =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "upToDate"; at: Date }
  | { kind: "available"; update: Update }
  | { kind: "error"; message: string }

/** Date de publication de latest.json (« 2026-12-15T11:31:00Z » ou « 2026-12-15 11:31:00.0 +00:00:00 »). */
function formatDate(raw?: string) {
  const d = raw ? new Date(`${raw.slice(0, 10)}T12:00:00`) : null
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString("fr-FR", { dateStyle: "long" }) : null
}

/** Version installée, recherche et installation des mises à jour. */
export function UpdateSettings() {
  const [version, setVersion] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>({ kind: "idle" })
  const [autoCheck, setAutoCheckState] = useState(getAutoCheck)
  const { install, progress, error } = useUpdateInstaller()

  useEffect(() => {
    getVersion().then(setVersion, () => setVersion(null))
  }, [])

  async function handleCheck() {
    setStatus({ kind: "checking" })
    try {
      const update = await checkForUpdate()
      setStatus(update ? { kind: "available", update } : { kind: "upToDate", at: new Date() })
    } catch (e) {
      setStatus({ kind: "error", message: e instanceof Error ? e.message : String(e) })
    }
  }

  function toggleAutoCheck(enabled: boolean) {
    setAutoCheck(enabled)
    setAutoCheckState(enabled)
  }

  const installing = progress !== null

  return (
    <div className="space-y-6 max-w-lg">
      <div className="border rounded-lg p-5 flex flex-col gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Version installée</p>
          <p className="text-2xl font-light tracking-tight">{version ? `Solo CRM ${version}` : "—"}</p>
        </div>

        {status.kind === "upToDate" && (
          <p className="text-sm flex items-center gap-1.5 text-emerald-600 dark:text-emerald-500">
            <CheckCircle2 className="size-4" />
            Vous avez la dernière version (vérifié à{" "}
            {status.at.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}).
          </p>
        )}
        {status.kind === "error" && (
          <p className="text-sm text-destructive">Vérification impossible : {status.message}</p>
        )}
        {status.kind === "available" && (
          <div className="rounded-md bg-muted p-3 text-sm space-y-1">
            <p className="font-medium">Solo CRM {status.update.version} est disponible</p>
            {formatDate(status.update.date) && (
              <p className="text-muted-foreground">Publiée le {formatDate(status.update.date)}</p>
            )}
            {status.update.body && <p className="whitespace-pre-line">{status.update.body}</p>}
            <p className="text-muted-foreground">L&apos;app redémarre après l&apos;installation.</p>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex gap-2">
          {status.kind === "available" ? (
            <Button onClick={() => void install(status.update)} disabled={installing}>
              {installing ? (
                <>
                  <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                  Téléchargement… {progress}%
                </>
              ) : (
                <>
                  <Download className="size-3.5 mr-1.5" />
                  Installer et redémarrer
                </>
              )}
            </Button>
          ) : (
            <Button variant="outline" onClick={handleCheck} disabled={status.kind === "checking"}>
              {status.kind === "checking" ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5 mr-1.5" />
              )}
              Rechercher une mise à jour
            </Button>
          )}
        </div>
      </div>

      <label className="flex items-start gap-3 text-sm cursor-pointer">
        <input
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={autoCheck}
          onChange={(e) => toggleAutoCheck(e.target.checked)}
        />
        <span>
          Vérifier automatiquement
          <span className="block text-muted-foreground">
            Au démarrage puis toutes les 6 heures ; une notification propose l&apos;installation.
          </span>
        </span>
      </label>

      <p className="text-sm text-muted-foreground">
        Logiciel libre sous licence AGPL-3.0, fourni sans garantie.{" "}
        <a
          href={SOURCE_URL}
          className="underline underline-offset-4 hover:text-foreground"
          onClick={(e) => { e.preventDefault(); void openUrl(SOURCE_URL) }}
        >
          Code source
        </a>
      </p>
    </div>
  )
}
