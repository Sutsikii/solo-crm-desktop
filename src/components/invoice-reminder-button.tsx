import { useState } from "react"
import { BellRing, CheckCircle2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { EmailPreviewDialog, type EmailPreview } from "@/components/email-preview-dialog"
import { previewInvoiceReminder, sendInvoiceReminder } from "@/app/actions/invoices"
import type { EmailDraft } from "@/lib/email-draft"

const LABELS = ["Relancer", "2e relance", "Mise en demeure"] as const

/** Bouton « Relancer » : aperçu modifiable du mail de relance, facture jointe. */
export function InvoiceReminderButton({
  invoiceId,
  reminderCount,
  hasEmail,
  size = "sm",
  variant = "outline",
}: {
  invoiceId: string
  reminderCount: number
  hasEmail: boolean
  size?: "sm" | "default"
  variant?: "outline" | "default" | "ghost"
}) {
  const [preview, setPreview] = useState<EmailPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const label = LABELS[Math.min(reminderCount, 2)]

  async function open() {
    setLoading(true)
    setError(null)
    try {
      setPreview(await previewInvoiceReminder(invoiceId))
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
      await sendInvoiceReminder(invoiceId, draft)
      setPreview(null)
      setSent(true)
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
        onRefresh={(draft) => previewInvoiceReminder(invoiceId, draft)}
        onConfirm={confirm}
        onClose={() => setPreview(null)}
      />
    </>
  )
}
