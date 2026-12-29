import { useState } from "react"
import { useRouter } from "next/navigation"
import { Mail, Loader2, CheckCircle2, TriangleAlert, Gauge } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import {
  MailViewer,
  receivedToItem,
  sentToItem,
  type SerializedEmailLog,
  type SerializedReceivedEmail,
} from "@/components/mail-viewer"
import { getReceivedEmailHtml, sendTestEmail } from "@/app/actions/mail"

export function AdminMailTools({
  logs,
  received,
  quota,
}: {
  logs: SerializedEmailLog[]
  received: SerializedReceivedEmail[]
  quota: { sentLast24h: number; limit: number }
}) {
  const router = useRouter()
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)

  const quotaRatio = Math.min(quota.sentLast24h / quota.limit, 1)
  const quotaPercent = Math.round(quotaRatio * 100)
  const level = quotaRatio >= 0.9 ? "high" : quotaRatio >= 0.7 ? "mid" : "low"
  const quotaColor = {
    low: { icon: "text-emerald-600 dark:text-emerald-500", bar: "bg-emerald-500" },
    mid: { icon: "text-amber-600 dark:text-amber-500", bar: "bg-amber-500" },
    high: { icon: "text-destructive", bar: "bg-destructive" },
  }[level]

  async function handleSendTest() {
    setSending(true)
    setResult(null)
    try {
      const to = await sendTestEmail()
      setResult({ ok: true, message: `Envoyé à ${to}` })
      router.refresh()
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : "Échec" })
    } finally {
      setSending(false)
    }
  }

  // Page pleine hauteur sans défilement : une seule ligne (boîte, quota, test) au-dessus
  // du visionneur, qui prend toute la place restante.
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <h1 className="text-lg font-semibold">Mails</h1>
          <Badge variant="secondary">{received.length + logs.length}</Badge>
        </div>

        <div className="ml-auto flex items-center gap-3">
          {result && (
            <span
              className={`text-sm flex items-center gap-1.5 ${
                result.ok ? "text-emerald-600 dark:text-emerald-500" : "text-destructive"
              }`}
            >
              {result.ok ? (
                <CheckCircle2 className="size-4 shrink-0" />
              ) : (
                <TriangleAlert className="size-4 shrink-0" />
              )}
              {result.message}
            </span>
          )}
          <div
            className="flex items-center gap-2 text-sm"
            title="E-mails envoyés sur les dernières 24 heures, sur la limite d'envoi Gmail"
          >
            <Gauge className={`size-4 shrink-0 ${quotaColor.icon}`} />
            <span className="tabular-nums">
              <span className="font-medium">{quota.sentLast24h}</span>
              <span className="text-muted-foreground"> / {quota.limit} · 24 h</span>
            </span>
            <div className="bg-muted hidden h-1.5 w-20 overflow-hidden rounded-full sm:block">
              <div
                className={`h-full rounded-full transition-all ${quotaColor.bar}`}
                style={{ width: `${Math.max(quotaPercent, quota.sentLast24h > 0 ? 2 : 0)}%` }}
              />
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={handleSendTest} disabled={sending}>
            {sending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Mail className="size-3.5" />
            )}
            {sending ? "Envoi…" : "Tester"}
          </Button>
        </div>
      </div>

      <MailViewer
        items={[...received.map(receivedToItem), ...logs.map(sentToItem)]}
        loadHtml={getReceivedEmailHtml}
        defaultFilter="in"
        emptyLabel="Aucun e-mail."
        className="h-auto min-h-[320px] flex-1"
      />
    </div>
  )
}
