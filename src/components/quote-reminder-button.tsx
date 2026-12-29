import { useState } from "react"
import { BellRing, CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmailPreviewDialog, type EmailPreview } from "@/components/email-preview-dialog"
import { previewQuoteReminder, sendQuoteReminder } from "@/app/actions/quotes"
import type { EmailDraft } from "@/lib/email-draft"
import { QUOTE_REMINDER_LABELS } from "@/lib/quote-terms"

/** Bouton « Relancer » d'un devis envoyé : aperçu modifiable du mail, devis joint. */
export function QuoteReminderButton({
  quoteId,
  reminderCount,
  hasEmail,
  onSent,
  size = "sm",
  variant = "outline",
}: {
  quoteId: string
  reminderCount: number
  hasEmail: boolean
  onSent?: () => void
  size?: "sm" | "default"
  variant?: "outline" | "default" | "ghost"
}) {
  const [preview, setPreview] = useState<EmailPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const label = QUOTE_REMINDER_LABELS[Math.min(reminderCount, 1)]

  async function open() {
    setLoading(true)
    setError(null)
    try {
      setPreview(await previewQuoteReminder(quoteId))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  async function confirm(draft: Required<EmailDraft>) {
    setSending(true)
    setError(null)
    try {
      await sendQuoteReminder(quoteId, draft)
      setPreview(null)
      setSent(true)
      onSent?.()
      setTimeout(() => setSent(false), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Échec de l'envoi")
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        size={size}
        variant={variant}
        onClick={open}
        disabled={loading || sending || !hasEmail}
        title={!hasEmail ? "Le contact n'a pas d'adresse e-mail" : error ?? undefined}
      >
        {loading ? (
          <Loader2 className="size-3.5 mr-1.5 animate-spin" />
        ) : sent ? (
          <CheckCircle2 className="size-3.5 mr-1.5 text-green-500" />
        ) : (
          <BellRing className="size-3.5 mr-1.5" />
        )}
        {sent ? "Relance envoyée" : label}
      </Button>
      {error && !preview && <span className="text-xs text-destructive">{error}</span>}
      <EmailPreviewDialog
        preview={preview}
        sending={sending}
        error={error}
        onRefresh={(draft) => previewQuoteReminder(quoteId, draft)}
        onConfirm={confirm}
        onClose={() => setPreview(null)}
      />
    </>
  )
}
