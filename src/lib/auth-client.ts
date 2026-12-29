// Application de bureau mono-utilisateur : pas de connexion. La « session » est
// le compte du CRM choisi par le backend (CRM_USER_EMAIL, sinon l'administrateur).
import { useEffect, useState } from "react"
import { call, useDataVersion } from "@/lib/data"

export type SessionUser = {
  id: string
  name: string
  /** Vide tant que rien n'est renseigné dans Paramètres > Entreprise. */
  email: string | null
  image: string | null
  role: "ADMIN" | "USER"
}

type Session = { user: SessionUser }

export function useSession() {
  const [data, setData] = useState<Session | null>(null)
  // Relu après une modification : le nom affiché suit Paramètres > Entreprise.
  const version = useDataVersion()
  useEffect(() => {
    let alive = true
    call<Session>("get_session").then((s) => alive && setData(s), () => alive && setData(null))
    return () => {
      alive = false
    }
  }, [version])
  return { data, isPending: data === null }
}
