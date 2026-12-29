// Connexion de Claude Code depuis l'application (voir src/lib/cli-login.ts) :
// bouton + suivi (navigateur ouvert, lien de secours, code à coller).
import { useEffect, useState } from "react"
import { CheckCircle2, Loader2, LogIn, RotateCcw } from "lucide-react"
import { openUrl } from "@tauri-apps/plugin-opener"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { abortCliLogin, onCliLoggedIn, startCliLogin, submitCliLoginCode, useCliLogin } from "@/lib/cli-login"
import { invalidate } from "@/lib/data"
import { cn } from "@/lib/utils"

type ButtonProps = { label?: string; variant?: "default" | "outline"; className?: string }

/** Lance (ou relance) la connexion. */
export function ClaudeLoginButton({ label = "Se connecter", variant = "default", className }: ButtonProps) {
  const login = useCliLogin()
  const waiting = login.phase === "waiting"
  return (
    <Button type="button" size="sm" variant={variant} className={className} onClick={() => void startCliLogin()} disabled={waiting}>
      {waiting ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <LogIn className="size-3.5 mr-1.5" />}
      {waiting ? "En attente…" : label}
    </Button>
  )
}

/** Où en est la connexion. Rien tant qu'elle n'est pas lancée. */
export function ClaudeLoginProgress({ className, onDone }: { className?: string; onDone?: () => void }) {
  const login = useCliLogin()
  const [code, setCode] = useState("")

  useEffect(
    () =>
      onCliLoggedIn(() => {
        invalidate()
        onDone?.()
      }),
    [onDone]
  )
  useEffect(() => {
    if (login.phase !== "waiting") setCode("")
  }, [login.phase])

  if (login.phase === "idle") return null
  if (login.phase === "done") {
    return (
      <p className={cn("flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400", className)}>
        <CheckCircle2 className="size-4" /> Claude Code est connecté.
      </p>
    )
  }
  if (login.phase === "error") {
    return (
      <div className={cn("flex flex-wrap items-center gap-2 text-sm text-destructive", className)}>
        <span className="flex-1">{login.error}</span>
        <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => void startCliLogin()}>
          <RotateCcw className="size-3.5 mr-1" /> Réessayer
        </Button>
      </div>
    )
  }

  return (
    <div className={cn("space-y-2 rounded-lg border bg-muted/40 p-3 text-sm text-foreground", className)}>
      <p>Termine la connexion dans le navigateur qui vient de s&apos;ouvrir : Solo CRM détecte la fin tout seul.</p>
      {login.url && (
        <>
          <p className="text-xs text-muted-foreground">
            Le navigateur ne s&apos;est pas ouvert ?{" "}
            <a href={login.url} className="underline" onClick={(e) => { e.preventDefault(); void openUrl(login.url!) }}>
              Ouvrir la page de connexion
            </a>
            , puis colle ici le code qu&apos;elle affiche.
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (code.trim()) void submitCliLoginCode(code)
            }}
          >
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code de connexion" className="h-8" autoComplete="off" spellCheck={false} />
            <Button type="submit" size="sm" className="h-8" disabled={!code.trim() || login.sendingCode}>
              {login.sendingCode ? <Loader2 className="size-3.5 animate-spin" /> : "Valider"}
            </Button>
          </form>
        </>
      )}
      {login.error && <p className="text-xs text-destructive">{login.error}</p>}
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => void abortCliLogin()}>
        Annuler
      </Button>
    </div>
  )
}
