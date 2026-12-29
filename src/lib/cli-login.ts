// Connexion de Claude Code depuis l'application, sans passer par un terminal.
// Le backend (assistant/cli.rs) lance `claude auth login` en arrière-plan : le
// navigateur s'ouvre sur la page d'Anthropic et la connexion se termine seule.
// Si la page affiche un code à la place, on le colle dans l'app.
import { useSyncExternalStore } from "react"
import { listen } from "@tauri-apps/api/event"
import { cancelCliLogin, loginCli, sendCliLoginCode } from "@/app/actions/assistant"
import { logError } from "@/lib/log"

/** Événement du backend (cli::LOGIN_EVENT). */
const LOGIN_EVENT = "assistant-cli-login"

/** Texte de l'erreur de conversation quand la connexion a expiré (cli::NOT_LOGGED_IN). */
export const NOT_LOGGED_IN = "n'est plus connecté à ton compte Claude"

export type CliLoginState =
  | { phase: "idle" }
  | { phase: "waiting"; url: string | null; sendingCode: boolean; error: string | null }
  | { phase: "done" }
  | { phase: "error"; error: string }

type LoginEvent = { kind: "url"; url: string } | { kind: "done"; ok: boolean; error?: string }

let state: CliLoginState = { phase: "idle" }
const listeners = new Set<() => void>()
const doneCallbacks = new Set<() => void>()

function set(next: CliLoginState) {
  state = next
  listeners.forEach((l) => l())
}

let listening: Promise<unknown> | null = null
function ensureListening() {
  listening ??= listen<LoginEvent>(LOGIN_EVENT, ({ payload }) => {
    if (state.phase !== "waiting") return
    if (payload.kind === "url") {
      set({ ...state, url: payload.url })
    } else if (payload.ok) {
      set({ phase: "done" })
      doneCallbacks.forEach((cb) => cb())
    } else {
      set({ phase: "error", error: payload.error ?? "La connexion n'a pas abouti." })
    }
  }).catch((e) => {
    listening = null
    logError("cli-login", e)
  })
  return listening
}

/** Lance la connexion (ou la relance). */
export async function startCliLogin() {
  await ensureListening()
  set({ phase: "waiting", url: null, sendingCode: false, error: null })
  try {
    await loginCli()
  } catch (e) {
    set({ phase: "error", error: e instanceof Error ? e.message : String(e) })
  }
}

export async function submitCliLoginCode(code: string) {
  if (state.phase !== "waiting") return
  set({ ...state, sendingCode: true, error: null })
  try {
    await sendCliLoginCode(code)
  } catch (e) {
    if (state.phase === "waiting") set({ ...state, sendingCode: false, error: e instanceof Error ? e.message : String(e) })
  }
}

export async function abortCliLogin() {
  set({ phase: "idle" })
  await cancelCliLogin().catch((e) => logError("cli-login", e))
}

export function resetCliLogin() {
  if (state.phase !== "waiting") set({ phase: "idle" })
}

/** Appelé à chaque connexion réussie (rafraîchir l'état, renvoyer le message…). */
export function onCliLoggedIn(cb: () => void) {
  doneCallbacks.add(cb)
  return () => void doneCallbacks.delete(cb)
}

export function useCliLogin() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state
  )
}
