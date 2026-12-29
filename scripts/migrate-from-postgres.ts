/**
 * Migration de l'app web (Postgres + MinIO) vers l'application de bureau (SQLite + dossier local).
 *
 *   npm run migrate:postgres -- [--env ../crm/.env] [--data-dir <dossier>] [--force]
 *
 * - lit toutes les tables Postgres (DATABASE_URL du .env de l'app web) ;
 * - écrit crm.db dans le dossier de données de l'application (même schéma que
 *   src-tauri/migrations/001_init.sql) ;
 * - copie les documents des contacts depuis MinIO vers files/<clé> ;
 * - reporte la configuration Gmail et Discord du .env dans crm.env.
 *
 * L'application doit être fermée pendant la migration. Une base existante n'est
 * remplacée qu'avec --force (elle est alors sauvegardée en crm.db.bak).
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { DatabaseSync, type SQLInputValue } from "node:sqlite"
import { parseArgs } from "node:util"
import dotenv from "dotenv"
import pg from "pg"
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3"

const root = path.resolve(import.meta.dirname, "..")

const { values: args } = parseArgs({
  options: {
    env: { type: "string", default: path.resolve(root, "../crm/.env") },
    "data-dir": { type: "string" },
    force: { type: "boolean", default: false },
  },
})

function defaultDataDir() {
  if (process.env.CRM_DATA_DIR) return process.env.CRM_DATA_DIR
  const id = "com.sutsiki.crm"
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData/Roaming"), id)
  if (process.platform === "darwin") return path.join(os.homedir(), "Library/Application Support", id)
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local/share"), id)
}

const env = dotenv.parse(fs.readFileSync(args.env!))
const dataDir = args["data-dir"] ?? defaultDataDir()
const dbPath = path.join(dataDir, "crm.db")

if (!env.DATABASE_URL) throw new Error(`DATABASE_URL absent de ${args.env}`)
if (fs.existsSync(dbPath)) {
  if (!args.force) {
    console.error(`${dbPath} existe déjà. Relancer avec --force pour le remplacer (une copie .bak est gardée).`)
    process.exit(1)
  }
  for (const ext of ["", "-wal", "-shm"]) {
    if (fs.existsSync(dbPath + ext)) fs.renameSync(dbPath + ext, `${dbPath}.bak${ext}`)
  }
}
fs.mkdirSync(path.join(dataDir, "files"), { recursive: true })

// ── Lecture Postgres ────────────────────────────────────────────────────────

// Les colonnes « timestamp without time zone » de Prisma sont en UTC.
pg.types.setTypeParser(1114, (s) => new Date(s.replace(" ", "T") + "Z").toISOString())
pg.types.setTypeParser(1184, (s) => new Date(s).toISOString())
pg.types.setTypeParser(1700, (s) => Number(s)) // numeric → nombre (REAL côté SQLite)

const client = new pg.Client({ connectionString: env.DATABASE_URL })
await client.connect()

// Ordre des dépendances (clés étrangères).
const TABLES = [
  "user",
  "verification",
  "session",
  "account",
  "company_settings",
  "fiscal_settings",
  "contact",
  "product",
  "contact_event",
  "contact_document",
  "task",
  "quote",
  "quote_line",
  "invoice",
  "invoice_line",
  "specification",
  "email_log",
  "received_email",
  "calendar_reminder",
  "revenue_entry",
]

// ── Écriture SQLite ─────────────────────────────────────────────────────────

const db = new DatabaseSync(dbPath)
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
db.exec(fs.readFileSync(path.join(root, "src-tauri/migrations/001_init.sql"), "utf8"))
db.exec("PRAGMA user_version = 1;")

function toSqlite(v: unknown): SQLInputValue {
  if (v === null || v === undefined) return null
  if (typeof v === "boolean") return v ? 1 : 0
  if (v instanceof Date) return v.toISOString()
  if (typeof v === "object") return JSON.stringify(v) // jsonb, text[]
  return v as SQLInputValue
}

const counts: Record<string, number> = {}
db.exec("BEGIN")
try {
  for (const table of TABLES) {
    const columns = new Set(
      (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((c) => c.name),
    )
    const { rows } = await client.query(`SELECT * FROM "${table}" ORDER BY ctid`)
    const skipped = new Set<string>()
    for (const row of rows) {
      const keys = Object.keys(row).filter((k) => (columns.has(k) ? true : (skipped.add(k), false)))
      db.prepare(
        `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`,
      ).run(...keys.map((k) => toSqlite(row[k])))
    }
    counts[table] = rows.length
    if (skipped.size) console.warn(`  ${table} : colonnes ignorées (${[...skipped].join(", ")})`)
  }
  db.exec("COMMIT")
} catch (e) {
  db.exec("ROLLBACK")
  throw e
}
await client.end()
console.log("Base importée :", counts)

// ── Documents (MinIO → files/) ──────────────────────────────────────────────

const docs = db.prepare(`SELECT key, name FROM contact_document`).all() as { key: string; name: string }[]
if (docs.length > 0) {
  const s3 = new S3Client({
    endpoint: env.MINIO_ENDPOINT,
    region: env.MINIO_REGION || "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId: env.MINIO_ACCESS_KEY, secretAccessKey: env.MINIO_SECRET_KEY },
  })
  let copied = 0
  for (const doc of docs) {
    try {
      const res = await s3.send(new GetObjectCommand({ Bucket: env.MINIO_BUCKET, Key: doc.key }))
      const target = path.join(dataDir, "files", ...doc.key.split("/"))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, await res.Body!.transformToByteArray())
      copied++
    } catch (e) {
      console.error(`  Document « ${doc.name} » (${doc.key}) non copié : ${e instanceof Error ? e.message : e}`)
    }
  }
  console.log(`Documents copiés : ${copied}/${docs.length}`)
} else {
  console.log("Aucun document à copier.")
}

// ── Configuration (crm.env) ─────────────────────────────────────────────────

const KEYS = [
  "GMAIL_USER",
  "GMAIL_APP_PASSWORD",
  "GMAIL_FROM_NAME",
  "GMAIL_DAILY_LIMIT",
  "DISCORD_BUG_WEBHOOK_URL",
  "NEXT_PUBLIC_GITHUB_REPO",
]
const envPath = path.join(dataDir, "crm.env")
// Même modèle que celui créé par l'application au premier lancement (src-tauri/src/lib.rs).
const TEMPLATE = `# Configuration de Solo CRM (application de bureau).
# Ce fichier est lu au démarrage : redémarrer l'application après modification.

# Compte du CRM utilisé par l'application (facultatif : par défaut le premier administrateur)
CRM_USER_EMAIL=

# Gmail SMTP/IMAP (envoi des factures/devis, synchro des e-mails reçus).
# Mot de passe d'application Google : myaccount.google.com/apppasswords
GMAIL_USER=
GMAIL_APP_PASSWORD=
GMAIL_FROM_NAME=
# GMAIL_DAILY_LIMIT=500
# Synchro des e-mails reçus, en minutes (0 = désactivée)
# MAIL_SYNC_INTERVAL_MINUTES=10

# Signalements (menu du compte > Signaler un bug)
DISCORD_BUG_WEBHOOK_URL=
NEXT_PUBLIC_GITHUB_REPO=
`
let config = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : TEMPLATE
const quote = (v: string) => (/[\s#"']/.test(v) ? JSON.stringify(v) : v)
const reported: string[] = []
for (const key of KEYS) {
  const value = env[key]
  if (!value) continue
  const line = `${key}=${quote(value)}`
  const re = new RegExp(`^#?\\s*${key}=.*$`, "m")
  config = re.test(config) ? config.replace(re, line) : `${config.trimEnd()}\n${line}\n`
  reported.push(key)
}
fs.writeFileSync(envPath, config)
console.log(`Configuration reportée dans ${envPath} : ${reported.join(", ") || "rien"}`)
console.log(`\nTerminé : ${dbPath}`)
