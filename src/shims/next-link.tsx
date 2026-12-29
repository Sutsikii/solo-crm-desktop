// Remplace `next/link` : même API (`href`), navigation React Router.
import type { ComponentProps } from "react"
import { Link as RouterLink } from "react-router"

type LinkProps = Omit<ComponentProps<typeof RouterLink>, "to"> & {
  href: string
  prefetch?: boolean | null
  scroll?: boolean
  shallow?: boolean
  passHref?: boolean
  legacyBehavior?: boolean
}

export default function Link({ href, prefetch, scroll, shallow, passHref, legacyBehavior, ...props }: LinkProps) {
  void prefetch
  void scroll
  void shallow
  void passHref
  void legacyBehavior
  return <RouterLink to={href} {...props} />
}
