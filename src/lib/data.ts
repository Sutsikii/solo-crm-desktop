// Pont entre l'interface et le backend Rust (commandes Tauri).
//
// - `call()` invoque une commande et transforme le message d'erreur renvoyé par
//   Rust en `Error`, comme une server action qui lève une exception.
// - `invalidate()` joue le rôle de `revalidatePath` / `router.refresh()` : les
//   pages abonnées via `usePageData()` rechargent leurs données, sans perdre
//   l'état local des composants.
import { useEffect, useState, useSyncExternalStore } from "react"
import { invoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core"

export async function call<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  try {
    return await invoke<T>(command, args, options)
  } catch (err) {
    throw err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err))
  }
}

/** Invoque une commande qui modifie des données, puis rafraîchit la page courante. */
export async function mutate<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const result = await call<T>(command, args, options)
  invalidate()
  return result
}

let version = 0
const listeners = new Set<() => void>()

export function invalidate() {
  version++
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDataVersion() {
  return useSyncExternalStore(subscribe, () => version)
}

type PageState<T> = { key: string; data: T } | { key: string; error: unknown } | null

/**
 * Charge les données d'une page (l'équivalent d'un Server Component async).
 * Renvoie `undefined` tant que le premier chargement n'est pas terminé ; lors
 * d'un rafraîchissement les anciennes données restent affichées.
 */
export function usePageData<T>(load: () => Promise<T>, deps: unknown[]): T | undefined {
  const v = useDataVersion()
  const key = JSON.stringify(deps)
  const [state, setState] = useState<PageState<T>>(null)

  useEffect(() => {
    let cancelled = false
    load().then(
      (data) => !cancelled && setState({ key, data }),
      (error) => !cancelled && setState({ key, error })
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, v])

  if (!state || state.key !== key) return undefined
  if ("error" in state) throw state.error
  return state.data
}

/** Encode une valeur pour un en-tête IPC (ASCII uniquement). */
export function headerValue(value: string) {
  return encodeURIComponent(value)
}

export function toBase64(bytes: Uint8Array) {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}
