// Sauvegarde automatique de la base : commandes Rust (src-tauri/src/backup.rs).
import { call } from "@/lib/data"

export type Backup = { name: string; date: string | null; size: number | null }

export type BackupInfo = {
  dir: string
  count: number
  keep: number
  last: Backup | null
  /** Toutes les sauvegardes, la plus récente en premier. */
  backups: Backup[]
}

export async function getBackupInfo() {
  return call<BackupInfo>("get_backup_info")
}

export async function backupNow() {
  return call<BackupInfo>("backup_now")
}

/** Remplace la base par cette sauvegarde (la base actuelle est sauvegardée d'abord). */
export async function restoreBackup(name: string) {
  await call("restore_backup", { name })
}

export async function openBackupDir() {
  await call("open_backup_dir")
}

export async function openLogDir() {
  await call("open_log_dir")
}
