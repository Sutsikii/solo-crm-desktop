// Rendu Markdown des réponses de l'assistant. Le texte peut reprendre des
// contenus de tiers (e-mails, notes) : tout HTML brut est échappé, les images
// ne sont pas chargées et seuls les liens internes, http(s) et mailto sont gardés.
// Les clics sur les liens sont gérés par desktop-bridge (navigation interne ou
// navigateur par défaut).
import { useMemo } from "react"
import { Marked } from "marked"

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")

const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text)
    },
    image({ text }) {
      return escapeHtml(text)
    },
    link({ href, tokens }) {
      const inner = this.parser.parseInline(tokens)
      const ok = /^(\/(?!\/)|https?:\/\/|mailto:)/i.test(href)
      return ok ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner
    },
  },
})

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => md.parse(text, { async: false }) as string, [text])
  return <div className="assistant-md" dangerouslySetInnerHTML={{ __html: html }} />
}
