import { useState } from "react"

/** Lance une action du tableau en gardant son état : en cours, message d'erreur. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  /** Renvoie true si l'action a réussi. */
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true)
    setError("")
    try {
      await action()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, run }
}
