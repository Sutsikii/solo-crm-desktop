// Assistant : src-tauri/src/assistant/ (API Messages, Claude Code ou Antigravity).
import { call, mutate } from "@/lib/data"

/** Message au format de l'API Messages (contenu opaque, renvoyé tel quel). */
export type ApiMessage = { role: "user" | "assistant"; content: unknown }

export type AssistantMode = "claude-code" | "antigravity" | "api"

/** Nom du modèle affiché dans l'interface selon le mode. */
export function assistantName(mode: AssistantMode | null | undefined) {
  return mode === "antigravity" ? "Gemini" : "Claude"
}

export type CliStatus = {
  installed: boolean
  loggedIn: boolean
  path?: string
  version?: string
  authMethod?: string | null
  account?: string | null
  subscription?: string | null
}

export type AgyStatus = { installed: boolean; loggedIn: boolean; path?: string; version?: string }

export type AssistantStatus = { mode: AssistantMode; configured: boolean; model?: string; cli?: CliStatus; agy?: AgyStatus }

export async function getAssistantStatus() {
  return call<AssistantStatus>("assistant_status")
}

export async function assistantChat(turn: string, messages: ApiMessage[]) {
  return call<{ messages: ApiMessage[]; stopReason: string }>("assistant_chat", { turn, messages })
}

/** Mode abonnement : un message passé à Claude Code (session reprise si fournie). */
export async function assistantChatCli(turn: string, prompt: string, sessionId: string | null) {
  return call<{ sessionId: string | null; stopReason: string }>("assistant_chat_cli", { turn, prompt, sessionId })
}

export async function getCliStatus() {
  return call<CliStatus>("assistant_cli_status")
}

/** Lance l'installeur officiel de Claude Code (fenêtre PowerShell). */
export async function installCli() {
  await call("assistant_cli_install")
}

/** Lance la connexion officielle de Claude Code sans terminal (suivi dans src/lib/cli-login.ts). */
export async function loginCli() {
  await call("assistant_cli_login")
}

/** Code donné par la page de connexion de secours. */
export async function sendCliLoginCode(code: string) {
  await call("assistant_cli_login_code", { code })
}

export async function cancelCliLogin() {
  await call("assistant_cli_login_cancel")
}

/** Mode Antigravity : un message passé à la CLI agy (conversation reprise si fournie). */
export async function assistantChatAgy(turn: string, prompt: string, sessionId: string | null) {
  return call<{ sessionId: string | null; stopReason: string }>("assistant_chat_agy", { turn, prompt, sessionId })
}

export async function getAgyStatus() {
  return call<AgyStatus>("assistant_agy_status")
}

/** Lance l'installeur officiel de la CLI Antigravity (fenêtre PowerShell). */
export async function installAgy() {
  await call("assistant_agy_install")
}

/** Ouvre la connexion officielle d'Antigravity (compte Google, navigateur). */
export async function loginAgy() {
  await call("assistant_agy_login")
}

export const CLI_MODELS = [
  { id: "", label: "Celui de Claude Code", hint: "Modèle par défaut de ton abonnement" },
  { id: "opus", label: "Opus", hint: "Le plus capable" },
  { id: "sonnet", label: "Sonnet", hint: "Plus rapide, consomme moins de quota" },
  { id: "haiku", label: "Haiku", hint: "Très rapide" },
] as const

export async function cancelAssistant() {
  await call("assistant_cancel")
}

/** Vérifie une clé API (ou celle enregistrée si `key` est vide). Renvoie le nom du modèle. */
export async function testAssistantKey(key?: string) {
  return call<string>("assistant_test_key", { key: key?.trim() || null })
}

/** Modèles proposés dans les paramètres (le premier est celui par défaut). */
export const ASSISTANT_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", hint: "Le plus capable (par défaut)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", hint: "Rapide, environ deux fois moins cher" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", hint: "Très rapide et économique" },
] as const

/** Action proposée par l'assistant (outil propose_actions), déjà vérifiée par le backend. */
export type ProposedAction = {
  type: "reminder" | "task" | "note" | "contact_status" | "task_done"
  title?: string | null
  date?: string | null
  dueDate?: string | null
  description?: string | null
  content?: string | null
  contactId?: string | null
  contactName?: string | null
  status?: string | null
  fromStatus?: string | null
  taskId?: string | null
  /** Rappel identique déjà présent dans le calendrier. */
  duplicate?: boolean
}

/** Fait les actions validées par l'utilisateur (toutes ou aucune). */
export async function applyAssistantActions(actions: ProposedAction[]) {
  return mutate<number>("assistant_apply_actions", { actions })
}
