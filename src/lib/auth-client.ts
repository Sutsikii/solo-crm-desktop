// Application de bureau mono-utilisateur : pas de connexion. La « session » est
// le compte du CRM choisi par le backend (CRM_USER_EMAIL, sinon l'administrateur).
import { useEffect, useState } from "react"
import { call } from "@/lib/data"

export type SessionUser = {
  id: string
  name: string
  email: string
  image: string | null
  role: "ADMIN" | "USER"
}

type Session = { user: SessionUser }

let cached: Promise<Session> | null = null

export function getSession() {
  cached ??= call<Session>("get_session").catch((err) => {
    cached = null
    throw err
  })
  return cached
}

export function useSession() {
  const [data, setData] = useState<Session | null>(null)
  useEffect(() => {
    let alive = true
    getSession().then((s) => alive && setData(s), () => alive && setData(null))
    return () => {
      alive = false
    }
  }, [])
  return { data, isPending: data === null }
}
