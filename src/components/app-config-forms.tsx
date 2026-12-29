import { useCallback, useEffect, useRef, useState } from "react"
import { CheckCircle2, Download, FolderOpen, KeyRound, Loader2, LogIn, Orbit, RefreshCw, Send, ShieldCheck, Sparkles, Trash2 } from "lucide-react"
import { openUrl } from "@tauri-apps/plugin-opener"
import { getAppConfig, openDataDir, saveAppConfig, sendGmailTest, type AppConfig, type ConfigKey } from "@/app/actions/config"
import { PLATFORM, VAULT_NAME } from "@/lib/platform"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  ASSISTANT_MODELS,
  CLI_MODELS,
  getAgyStatus,
  getCliStatus,
  installAgy,
  installCli,
  loginAgy,
  loginCli,
  testAssistantKey,
  type AgyStatus,
  type CliStatus,
} from "@/app/actions/assistant"
import {
  getPaperlessStatus,
  resolvePaperlessDeletions,
  syncPaperlessNow,
  testPaperless,
  type PaperlessStatus,
} from "@/app/actions/paperless"
import { renderPendingForPaperless } from "@/lib/paperless-sync"
import { ClaudeLoginButton, ClaudeLoginProgress } from "@/components/assistant/claude-login"
import { resetCliLogin } from "@/lib/cli-login"

type Values = AppConfig["values"]

function errorMessage(e: unknown) {
  return e instanceof Error ? e.message : String(e)
}

/** Bouton « Enregistrer » commun aux formulaires de configuration. */
function SaveButton({ saving, saved }: { saving: boolean; saved: boolean }) {
  return (
    <Button type="submit" disabled={saving}>
      {saving ? (
        <Loader2 className="size-3.5 mr-1.5 animate-spin" />
      ) : saved ? (
        <CheckCircle2 className="size-3.5 mr-1.5 text-green-500" />
      ) : null}
      {saving ? "Enregistrement…" : saved ? "Enregistré" : "Enregistrer"}
    </Button>
  )
}

function useConfigForm(config: AppConfig, keys: ConfigKey[]) {
  const [values, setValues] = useState<Values>(config.values)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function set(key: ConfigKey, value: string) {
    setValues((prev) => ({ ...prev, [key]: value }))
  }

  async function save(extra?: Parameters<typeof saveAppConfig>[0]) {
    setSaving(true)
    setSaved(false)
    setError(null)
    try {
      await saveAppConfig({ ...extra, values: { ...Object.fromEntries(keys.map((k) => [k, values[k] ?? ""])), ...extra?.values } })
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setSaving(false)
    }
  }

  return { values, set, save, saving, saved, error }
}

// ── Messagerie (Gmail) ──────────────────────────────────────────────────────

/** Compte Gmail utilisé pour envoyer les devis/factures et synchroniser les e-mails reçus. */
export function MailSettingsForm({ config }: { config: AppConfig }) {
  const form = useConfigForm(config, ["GMAIL_USER", "GMAIL_FROM_NAME", "GMAIL_DAILY_LIMIT", "MAIL_SYNC_INTERVAL_MINUTES"])
  const [password, setPassword] = useState("")
  const [passwordSet, setPasswordSet] = useState(config.gmailPasswordSet)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const { values, set } = form

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (await form.save({ gmailPassword: password })) {
      if (password.trim()) setPasswordSet(true)
      setPassword("")
    }
  }

  async function handleClearPassword() {
    if (await form.save({ clearGmailPassword: true })) {
      setPasswordSet(false)
      setPassword("")
    }
  }

  async function handleTest() {
    setTesting(true)
    setTestResult(null)
    try {
      const to = await sendGmailTest(values.GMAIL_USER.trim())
      setTestResult({ ok: true, text: `E-mail de test envoyé à ${to || values.GMAIL_USER}.` })
    } catch (e) {
      setTestResult({ ok: false, text: errorMessage(e) })
    } finally {
      setTesting(false)
    }
  }

  const ready = values.GMAIL_USER.trim() !== "" && passwordSet

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-lg">
      <Field>
        <FieldLabel htmlFor="gmail-user">Adresse Gmail</FieldLabel>
        <Input
          id="gmail-user"
          type="email"
          value={values.GMAIL_USER}
          onChange={(e) => set("GMAIL_USER", e.target.value)}
          placeholder="vous@gmail.com"
        />
      </Field>

      <Field>
        <FieldLabel htmlFor="gmail-password">Mot de passe d&apos;application</FieldLabel>
        <div className="flex gap-2">
          <Input
            id="gmail-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={passwordSet ? "•••• enregistré — saisir pour remplacer" : "xxxx xxxx xxxx xxxx"}
          />
          {passwordSet && (
            <Button type="button" variant="outline" size="icon" onClick={handleClearPassword} title="Supprimer le mot de passe">
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
        <FieldDescription>
          <KeyRound className="inline size-3.5 mr-1 -mt-0.5" />
          Rangé dans {VAULT_NAME}, jamais en clair. À créer sur{" "}
          <a href="https://myaccount.google.com/apppasswords" onClick={(e) => { e.preventDefault(); void openUrl("https://myaccount.google.com/apppasswords") }}>
            myaccount.google.com/apppasswords
          </a>{" "}
          (validation en deux étapes requise).
        </FieldDescription>
      </Field>

      <Field>
        <FieldLabel htmlFor="gmail-from">Nom de l&apos;expéditeur</FieldLabel>
        <Input
          id="gmail-from"
          value={values.GMAIL_FROM_NAME}
          onChange={(e) => set("GMAIL_FROM_NAME", e.target.value)}
          placeholder="Votre entreprise"
        />
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel htmlFor="gmail-limit">Limite d&apos;envois par jour</FieldLabel>
          <Input
            id="gmail-limit"
            type="number"
            min="1"
            value={values.GMAIL_DAILY_LIMIT}
            onChange={(e) => set("GMAIL_DAILY_LIMIT", e.target.value)}
            placeholder="500"
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="mail-sync">Synchro des e-mails reçus (min)</FieldLabel>
          <Input
            id="mail-sync"
            type="number"
            min="0"
            value={values.MAIL_SYNC_INTERVAL_MINUTES}
            onChange={(e) => set("MAIL_SYNC_INTERVAL_MINUTES", e.target.value)}
            placeholder="10 (0 = désactivée)"
          />
        </Field>
      </div>

      {form.error && <p className="text-sm text-destructive">{form.error}</p>}
      {testResult && (
        <p className={`text-sm ${testResult.ok ? "text-emerald-600 dark:text-emerald-500" : "text-destructive"}`}>
          {testResult.text}
        </p>
      )}

      <div className="flex gap-2">
        <SaveButton saving={form.saving} saved={form.saved} />
        <Button type="button" variant="outline" onClick={handleTest} disabled={!ready || testing}>
          {testing ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <Send className="size-3.5 mr-1.5" />}
          Envoyer un e-mail de test
        </Button>
      </div>
    </form>
  )
}

// ── Assistant Claude ────────────────────────────────────────────────────────

const CONSOLE_KEYS_URL = "https://console.anthropic.com/settings/keys"
const CLAUDE_CODE_DOC_URL = "https://code.claude.com/docs/en/setup"
const ANTIGRAVITY_DOC_URL = "https://antigravity.google/docs/cli/reference/"

/** Les deux outils en ligne de commande pilotés par l'assistant. */
const CLI_TOOLS = {
  claude: {
    name: "Claude Code",
    account: "ton compte Claude",
    getStatus: getCliStatus as () => Promise<CliStatus | AgyStatus>,
    install: installCli,
    login: loginCli,
    docUrl: CLAUDE_CODE_DOC_URL,
    note: (
      <>
        Nécessite un abonnement Claude Pro, Max ou supérieur (l&apos;offre gratuite n&apos;inclut pas Claude Code). La connexion se fait
        sur le site d&apos;Anthropic : Solo CRM ne voit jamais ton mot de passe. Les échanges consomment le quota de ton abonnement.
      </>
    ),
  },
  agy: {
    name: "Antigravity",
    account: "ton compte Google",
    getStatus: getAgyStatus as () => Promise<CliStatus | AgyStatus>,
    install: installAgy,
    login: loginAgy,
    docUrl: ANTIGRAVITY_DOC_URL,
    note: (
      <>
        La CLI Antigravity de Google fait tourner Gemini avec ton compte Google : un compte personnel gratuit suffit (quotas limités),
        Google AI Pro ou Ultra en donne davantage. La connexion se fait sur le site de Google : Solo CRM ne voit jamais ton mot de passe.
      </>
    ),
  },
} as const

function ModeCard({ active, onClick, icon, title, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded-xl border p-3.5 text-left transition-colors ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50"}`}
    >
      <div className="flex items-center gap-2 text-sm font-medium">
        {icon}
        {title}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{children}</p>
    </button>
  )
}

/** Claude Code ou Antigravity : installé ? connecté ? avec boutons pour l'installer et se connecter. */
function CliSetup({ tool: toolId }: { tool: keyof typeof CLI_TOOLS }) {
  const tool = CLI_TOOLS[toolId]
  const [status, setStatus] = useState<(CliStatus & AgyStatus) | null>(null)
  const [busy, setBusy] = useState<"install" | "login" | "check" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const polling = useRef<ReturnType<typeof setInterval> | null>(null)

  async function refresh() {
    try {
      const s = (await tool.getStatus()) as CliStatus & AgyStatus
      setStatus(s)
      return s
    } catch (e) {
      setError(errorMessage(e))
      return null
    }
  }

  useEffect(() => {
    void refresh()
    return () => {
      if (polling.current) clearInterval(polling.current)
    }
    // Premier chargement seulement.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Après l'installation ou la connexion (fenêtre externe), on vérifie régulièrement. */
  function watch(done: (s: CliStatus & AgyStatus) => boolean) {
    if (polling.current) clearInterval(polling.current)
    const started = Date.now()
    polling.current = setInterval(async () => {
      const s = await refresh()
      if ((s && done(s)) || Date.now() - started > 5 * 60_000) {
        if (polling.current) clearInterval(polling.current)
        polling.current = null
        setBusy(null)
      }
    }, 3000)
  }

  async function run(kind: "install" | "login") {
    setBusy(kind)
    setError(null)
    try {
      if (kind === "install") {
        await tool.install()
        watch((s) => s.installed)
      } else {
        await tool.login()
        watch((s) => s.loggedIn)
      }
    } catch (e) {
      setError(errorMessage(e))
      setBusy(null)
    }
  }

  const claudeLoggedIn = useCallback(() => {
    resetCliLogin()
    void refresh()
    // refresh ne dépend que de l'outil, fixe pour ce composant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function check() {
    setBusy("check")
    await refresh()
    setBusy(null)
  }

  const row = (ok: boolean, label: React.ReactNode, action?: React.ReactNode) => (
    <div className="flex items-center gap-3 py-2.5">
      {ok ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" /> : <span className="size-4 shrink-0 rounded-full border-2 border-muted-foreground/40" />}
      <div className="flex-1 text-sm">{label}</div>
      {action}
    </div>
  )

  return (
    <div className="space-y-2">
      <div className="divide-y rounded-xl border px-3.5">
        {status === null ? (
          <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Recherche de {tool.name}…
          </div>
        ) : (
          <>
            {row(
              status.installed,
              status.installed ? (
                <>{tool.name} installé <span className="text-muted-foreground">{status.version?.replace(/\s*\(Claude Code\)\s*$/, "")}</span></>
              ) : (
                <>{tool.name} n&apos;est pas installé sur cet ordinateur</>
              ),
              !status.installed && (
                <Button type="button" size="sm" onClick={() => void run("install")} disabled={busy !== null}>
                  {busy === "install" ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <Download className="size-3.5 mr-1.5" />}
                  {busy === "install" ? "Installation…" : "Installer"}
                </Button>
              )
            )}
            {row(
              status.loggedIn,
              status.loggedIn ? (
                <>
                  Connecté{status.account ? <> à <span className="font-medium">{status.account}</span></> : null}
                  {toolId === "claude" && status.authMethod && status.authMethod !== "claude.ai" && (
                    <span className="block text-xs text-amber-600 dark:text-amber-400">
                      Connexion de type « {status.authMethod} » : pour utiliser l&apos;abonnement, reconnecte-toi avec ton compte Claude.
                    </span>
                  )}
                </>
              ) : (
                <>Pas encore connecté à {tool.account}</>
              ),
              status.installed && toolId === "claude" ? (
                <ClaudeLoginButton label={status.loggedIn ? "Changer de compte" : "Se connecter"} variant={status.loggedIn ? "outline" : "default"} />
              ) : status.installed && (
                <Button type="button" size="sm" variant={status.loggedIn ? "outline" : "default"} onClick={() => void run("login")} disabled={busy !== null}>
                  {busy === "login" ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <LogIn className="size-3.5 mr-1.5" />}
                  {busy === "login" ? "En attente…" : status.loggedIn ? "Changer de compte" : "Se connecter"}
                </Button>
              )
            )}
          </>
        )}
      </div>
      <div className="flex items-center gap-3">
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => void check()} disabled={busy !== null}>
          <RefreshCw className={`size-3.5 mr-1 ${busy === "check" ? "animate-spin" : ""}`} />
          Vérifier
        </Button>
        {busy === "install" && <span className="text-xs text-muted-foreground">{PLATFORM === "windows" ? "Une fenêtre PowerShell installe" : "Installation de"} {tool.name} (1 à 2 minutes).</span>}
        {busy === "login" && <span className="text-xs text-muted-foreground">Termine la connexion dans le navigateur qui s&apos;est ouvert.</span>}
      </div>
      {toolId === "claude" && <ClaudeLoginProgress onDone={claudeLoggedIn} />}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <FieldDescription>
        {tool.note}{" "}
        <a href={tool.docUrl} onClick={(e) => { e.preventDefault(); void openUrl(tool.docUrl) }}>
          Installation manuelle
        </a>
      </FieldDescription>
    </div>
  )
}

type AssistantModeId = "claude-code" | "antigravity" | "api"

/** Mode de l'assistant (abonnement Claude via Claude Code, Gemini via Antigravity, ou clé API) et ses réglages. */
export function AssistantSettingsForm({ config }: { config: AppConfig }) {
  const form = useConfigForm(config, ["ASSISTANT_MODE", "ASSISTANT_MODEL", "ASSISTANT_CLI_MODEL", "ASSISTANT_AGY_MODEL"])
  const [key, setKey] = useState("")
  const [keySet, setKeySet] = useState(config.anthropicKeySet)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const mode = form.values.ASSISTANT_MODE || (config.anthropicKeySet ? "api" : "claude-code")
  const model = form.values.ASSISTANT_MODEL || ASSISTANT_MODELS[0].id

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (await form.save({ anthropicApiKey: key, values: { ASSISTANT_MODE: mode } })) {
      if (key.trim()) setKeySet(true)
      setKey("")
    }
  }

  /** Le mode choisi s'applique tout de suite. */
  function chooseMode(m: AssistantModeId) {
    form.set("ASSISTANT_MODE", m)
    void form.save({ values: { ASSISTANT_MODE: m } })
  }

  async function handleClear() {
    if (await form.save({ clearAnthropicApiKey: true, values: { ASSISTANT_MODE: mode } })) {
      setKeySet(false)
      setKey("")
      setTestResult(null)
    }
  }

  async function handleTest() {
    setTesting(true)
    setTestResult(null)
    try {
      const name = await testAssistantKey(key)
      setTestResult({ ok: true, text: `Clé valide : ${name} est disponible.` })
    } catch (e) {
      setTestResult({ ok: false, text: errorMessage(e) })
    } finally {
      setTesting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-lg">
      <Field>
        <FieldLabel>Quelle IA fait tourner l&apos;assistant</FieldLabel>
        <div className="grid grid-cols-3 gap-2">
          <ModeCard active={mode === "claude-code"} onClick={() => chooseMode("claude-code")} icon={<Sparkles className="size-4" />} title="Abonnement Claude">
            Claude via Claude Code, compris dans ton abonnement Pro ou Max.
          </ModeCard>
          <ModeCard active={mode === "antigravity"} onClick={() => chooseMode("antigravity")} icon={<Orbit className="size-4" />} title="Gemini">
            Gemini via la CLI Antigravity de Google, avec ton compte Google.
          </ModeCard>
          <ModeCard active={mode === "api"} onClick={() => chooseMode("api")} icon={<KeyRound className="size-4" />} title="Clé API Claude">
            API d&apos;Anthropic, facturée à l&apos;usage sur un compte API.
          </ModeCard>
        </div>
      </Field>

      {mode === "antigravity" ? (
        <>
          <CliSetup tool="agy" />
          <Field>
            <FieldLabel htmlFor="assistant-agy-model">Modèle</FieldLabel>
            <Input
              id="assistant-agy-model"
              value={form.values.ASSISTANT_AGY_MODEL ?? ""}
              onChange={(e) => form.set("ASSISTANT_AGY_MODEL", e.target.value)}
              placeholder="Par défaut : celui d’Antigravity"
            />
            <FieldDescription>Facultatif. La liste s&apos;obtient avec la commande « agy models ».</FieldDescription>
          </Field>
        </>
      ) : mode === "claude-code" ? (
        <>
          <CliSetup tool="claude" />
          <Field>
            <FieldLabel htmlFor="assistant-cli-model">Modèle</FieldLabel>
            <Select value={form.values.ASSISTANT_CLI_MODEL || "default"} onValueChange={(v) => form.set("ASSISTANT_CLI_MODEL", v === "default" ? "" : v)}>
              <SelectTrigger id="assistant-cli-model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLI_MODELS.map((m) => (
                  <SelectItem key={m.id || "default"} value={m.id || "default"}>
                    {m.label} <span className="text-muted-foreground">— {m.hint}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </>
      ) : (
        <>
          <Field>
            <FieldLabel htmlFor="anthropic-key">Clé API Claude</FieldLabel>
            <div className="flex gap-2">
              <Input
                id="anthropic-key"
                type="password"
                autoComplete="off"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={keySet ? "•••• enregistrée — saisir pour remplacer" : "sk-ant-api03-…"}
              />
              {keySet && (
                <Button type="button" variant="outline" size="icon" onClick={handleClear} title="Supprimer la clé">
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
            <FieldDescription>
              <KeyRound className="inline size-3.5 mr-1 -mt-0.5" />
              Rangée dans {VAULT_NAME}, jamais en clair. À créer sur{" "}
              <a href={CONSOLE_KEYS_URL} onClick={(e) => { e.preventDefault(); void openUrl(CONSOLE_KEYS_URL) }}>
                console.anthropic.com
              </a>{" "}
              (compte API avec crédit, facturé en plus de l&apos;abonnement claude.ai).
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="assistant-model">Modèle</FieldLabel>
            <Select value={model} onValueChange={(v) => form.set("ASSISTANT_MODEL", v === ASSISTANT_MODELS[0].id ? "" : v)}>
              <SelectTrigger id="assistant-model" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ASSISTANT_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label} <span className="text-muted-foreground">— {m.hint}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </>
      )}

      <FieldDescription>
        <ShieldCheck className="inline size-3.5 mr-1 -mt-0.5" />
        Dans tous les modes, l&apos;assistant lit tes données pour répondre mais ne peut rien modifier, supprimer ni envoyer.
      </FieldDescription>

      {form.error && <p className="text-sm text-destructive">{form.error}</p>}
      {testResult && (
        <p className={`text-sm ${testResult.ok ? "text-emerald-600 dark:text-emerald-500" : "text-destructive"}`}>
          {testResult.text}
        </p>
      )}

      <div className="flex gap-2">
        <SaveButton saving={form.saving} saved={form.saved} />
        {mode === "api" && (
          <Button type="button" variant="outline" onClick={handleTest} disabled={(!keySet && !key.trim()) || testing}>
            {testing ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <CheckCircle2 className="size-3.5 mr-1.5" />}
            Tester la clé
          </Button>
        )}
      </div>
    </form>
  )
}

// ── Avancé ──────────────────────────────────────────────────────────────────

/** Dossier de sauvegarde, emplacement des données. */
export function AdvancedSettingsForm({ config: initialConfig }: { config: AppConfig }) {
  const [config, setConfig] = useState(initialConfig)
  const form = useConfigForm(config, ["CRM_BACKUP_DIR"])
  const { values, set } = form

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (await form.save()) setConfig(await getAppConfig())
  }

  return (
    <div className="space-y-8 max-w-lg">
      <form onSubmit={handleSubmit} className="space-y-5">
        <Field>
          <FieldLabel htmlFor="backup-dir">Dossier des sauvegardes</FieldLabel>
          <Input
            id="backup-dir"
            value={values.CRM_BACKUP_DIR}
            onChange={(e) => set("CRM_BACKUP_DIR", e.target.value)}
            placeholder={PLATFORM === "windows" ? "Par défaut : OneDrive\\Solo CRM\\Sauvegardes" : "Par défaut : à côté des données de l'application"}
          />
          <FieldDescription>
            Utilisé actuellement : <span className="font-mono text-xs break-all">{config.backupDir}</span>
          </FieldDescription>
        </Field>

        {form.error && <p className="text-sm text-destructive">{form.error}</p>}
        <SaveButton saving={form.saving} saved={form.saved} />
      </form>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">Données de l&apos;application</h3>
        <p className="text-sm text-muted-foreground">
          Base, documents des contacts et fichier de configuration :
          <span className="block font-mono text-xs break-all mt-1">{config.dataDir}</span>
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => void openDataDir()}>
          <FolderOpen className="size-3.5 mr-1.5" />
          Ouvrir le dossier
        </Button>
      </div>
    </div>
  )
}

// ── Paperless-ngx ───────────────────────────────────────────────────────────

function plural(n: number, one: string, many: string) {
  return `${n} ${n > 1 ? many : one}`
}

/** Adresse et jeton de Paperless-ngx, état de la synchro des factures, avoirs et devis. */
export function PaperlessSettingsForm({ config }: { config: AppConfig }) {
  const form = useConfigForm(config, ["PAPERLESS_URL"])
  const [token, setToken] = useState("")
  const [tokenSet, setTokenSet] = useState(config.paperlessTokenSet)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [status, setStatus] = useState<PaperlessStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const { values, set } = form

  useEffect(() => {
    let alive = true
    const refresh = () => getPaperlessStatus().then((s) => alive && setStatus(s), () => {})
    refresh()
    const timer = setInterval(refresh, 4000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (await form.save({ paperlessToken: token })) {
      if (token.trim()) setTokenSet(true)
      setToken("")
      void renderPendingForPaperless()
    }
  }

  async function handleClearToken() {
    if (await form.save({ clearPaperlessToken: true })) {
      setTokenSet(false)
      setToken("")
    }
  }

  async function handleTest() {
    setTesting(true)
    setTestResult(null)
    try {
      const r = await testPaperless(values.PAPERLESS_URL, token.trim())
      setTestResult({
        ok: true,
        text: `Connexion réussie${r.version ? ` (Paperless-ngx ${r.version})` : ""} : ${plural(r.documents ?? 0, "document", "documents")} dans Paperless.`,
      })
    } catch (e) {
      setTestResult({ ok: false, text: errorMessage(e) })
    } finally {
      setTesting(false)
    }
  }

  async function act(fn: () => Promise<void>) {
    setBusy(true)
    try {
      await fn()
      setStatus(await getPaperlessStatus())
    } finally {
      setBusy(false)
    }
  }

  const ready = values.PAPERLESS_URL.trim() !== "" && (tokenSet || token.trim() !== "")

  return (
    <div className="space-y-8 max-w-lg">
      <form onSubmit={handleSubmit} className="space-y-5">
        <Field>
          <FieldLabel htmlFor="paperless-url">Adresse de Paperless</FieldLabel>
          <Input
            id="paperless-url"
            value={values.PAPERLESS_URL}
            onChange={(e) => set("PAPERLESS_URL", e.target.value)}
            placeholder="http://192.168.1.50:8000"
          />
          <FieldDescription>Laisser vide pour désactiver la synchronisation.</FieldDescription>
        </Field>

        <Field>
          <FieldLabel htmlFor="paperless-token">Jeton d&apos;API</FieldLabel>
          <div className="flex gap-2">
            <Input
              id="paperless-token"
              type="password"
              autoComplete="new-password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={tokenSet ? "•••• enregistré — saisir pour remplacer" : "Jeton de votre profil Paperless"}
            />
            {tokenSet && (
              <Button type="button" variant="outline" size="icon" onClick={handleClearToken} title="Supprimer le jeton">
                <Trash2 className="size-4" />
              </Button>
            )}
          </div>
          <FieldDescription>
            <KeyRound className="inline size-3.5 mr-1 -mt-0.5" />
            Rangé dans {VAULT_NAME}, jamais en clair. Dans Paperless : menu du profil
            (en haut à droite) &gt; Mon profil &gt; Jeton d&apos;API.
          </FieldDescription>
        </Field>

        {form.error && <p className="text-sm text-destructive">{form.error}</p>}
        {testResult && (
          <p className={`text-sm ${testResult.ok ? "text-emerald-600 dark:text-emerald-500" : "text-destructive"}`}>
            {testResult.text}
          </p>
        )}

        <div className="flex gap-2">
          <SaveButton saving={form.saving} saved={form.saved} />
          <Button type="button" variant="outline" onClick={handleTest} disabled={!ready || testing}>
            {testing ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <ShieldCheck className="size-3.5 mr-1.5" />}
            Tester la connexion
          </Button>
        </div>
      </form>

      <div className="space-y-2 text-sm text-muted-foreground">
        <h3 className="text-sm font-medium text-foreground">Ce qui est synchronisé</h3>
        <p>
          Chaque facture et avoir émis (PDF Factur-X) et chaque devis envoyé part dans Paperless, avec le client en
          correspondant, le type de document, les étiquettes « Solo CRM » et l&apos;année, et les champs « Numéro » et
          « Montant HT ». Un document modifié après émission y est remplacé ; un document supprimé dans Solo CRM y est
          supprimé aussi (il reste dans la corbeille de Paperless).
        </p>
        <p>Paperless injoignable : les PDF attendent dans la file et partent dès qu&apos;il répond.</p>
      </div>

      {status?.configured && (
        <div className="space-y-3">
          <h3 className="text-sm font-medium">État</h3>
          <p className="text-sm">
            {plural(status.synced, "document synchronisé", "documents synchronisés")}
            {status.queued > 0 && <> · {plural(status.queued, "en attente d'envoi", "en attente d'envoi")}</>}
            {status.toRender > 0 && <> · {plural(status.toRender, "PDF à générer", "PDF à générer")}</>}
          </p>
          {status.lastRun && (
            <p className="text-xs text-muted-foreground">
              Dernier passage : {new Date(status.lastRun).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" })}
            </p>
          )}
          {(status.lastError || status.errors.length > 0) && (
            <ul className="text-sm text-destructive space-y-1">
              {[status.lastError, ...status.errors]
                .filter((e, i, all): e is string => !!e && all.indexOf(e) === i)
                .map((e) => (
                  <li key={e}>{e}</li>
                ))}
            </ul>
          )}
          {status.heldDeletions > 0 && (
            <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 space-y-2">
              <p className="text-sm">
                {plural(status.heldDeletions, "document a disparu", "documents ont disparu")} de Solo CRM d&apos;un coup
                (restauration d&apos;une sauvegarde ?). Les supprimer aussi dans Paperless ?
              </p>
              <div className="flex gap-2">
                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => act(() => resolvePaperlessDeletions(true))}>
                  Supprimer dans Paperless
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => act(() => resolvePaperlessDeletions(false))}>
                  Les garder dans Paperless
                </Button>
              </div>
            </div>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await syncPaperlessNow()
                void renderPendingForPaperless()
              })
            }
          >
            <RefreshCw className="size-3.5 mr-1.5" />
            Synchroniser maintenant
          </Button>
        </div>
      )}
    </div>
  )
}
