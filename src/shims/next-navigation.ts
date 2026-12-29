// Remplace `next/navigation` pour les composants repris de l'app web.
// `router.refresh()` recharge les données de la page courante, comme un
// rafraîchissement des Server Components.
import { useMemo } from "react"
import { useLocation, useNavigate, useSearchParams as useRouterSearchParams } from "react-router"
import { invalidate } from "@/lib/data"

export function useRouter() {
  const navigate = useNavigate()
  return useMemo(
    () => ({
      push: (href: string) => navigate(href),
      replace: (href: string) => navigate(href, { replace: true }),
      back: () => navigate(-1),
      forward: () => navigate(1),
      refresh: () => invalidate(),
      prefetch: (href: string) => void href,
    }),
    [navigate]
  )
}

export function usePathname() {
  return useLocation().pathname
}

export function useSearchParams() {
  return useRouterSearchParams()[0]
}

export class NotFoundError extends Error {
  constructor() {
    super("NEXT_NOT_FOUND")
  }
}

export function notFound(): never {
  throw new NotFoundError()
}
