// Configuration de l'application (crm.env + coffre du système), src-tauri/src/config.rs.
import { call, mutate } from "@/lib/data"

export type ConfigKey =
  | "GMAIL_USER"
  | "GMAIL_FROM_NAME"
  | "GMAIL_DAILY_LIMIT"
  | "MAIL_SYNC_INTERVAL_MINUTES"
  | "CRM_BACKUP_DIR"
  | "ASSISTANT_MODEL"
  | "ASSISTANT_MODE"
  | "ASSISTANT_CLI_MODEL"
  | "CLAUDE_CLI_PATH"
  | "ASSISTANT_AGY_MODEL"
  | "AGY_CLI_PATH"
  | "PAPERLESS_URL"

export type AppConfig = {
  values: Record<ConfigKey, string>
  gmailPasswordSet: boolean
  anthropicKeySet: boolean
  paperlessTokenSet: boolean
  dataDir: string
  configPath: string
  backupDir: string
}

export async function getAppConfig() {
  return call<AppConfig>("get_app_config")
}

export async function saveAppConfig(input: {
  values?: Partial<Record<ConfigKey, string>>
  gmailPassword?: string
  clearGmailPassword?: boolean
  anthropicApiKey?: string
  clearAnthropicApiKey?: boolean
  paperlessToken?: string
  clearPaperlessToken?: boolean
}) {
  await mutate("save_app_config", { input: { ...input, values: input.values ?? {} } })
}

export async function openDataDir() {
  await call("open_data_dir")
}

/** E-mail de test envoyé à l'adresse Gmail configurée, pour valider les identifiants. */
export async function sendGmailTest(to: string) {
  return call<string>("send_test_email", {
    adminOnly: false,
    input: {
      kind: "TEST",
      to,
      subject: "Test d'envoi — Solo CRM",
      html: `<p>Ceci est un e-mail de test envoyé depuis Solo CRM le ${new Date().toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p><p>Si vous recevez ce message, la configuration Gmail fonctionne.</p>`,
    },
  })
}
