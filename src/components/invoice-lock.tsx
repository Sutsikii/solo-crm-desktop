import { useState } from "react"
import { AlertTriangle, Lock, LockOpen } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * Bandeau d'une facture émise (hors brouillon) : son contenu est verrouillé, la
 * correction normale passe par un avoir. « Modifier quand même » la déverrouille
 * après un avertissement, pour rattraper une erreur de saisie.
 */
export function InvoiceLockNotice({
  status,
  unlocked,
  onUnlock,
  onRelock,
  className = "",
}: {
  /** Statut enregistré de la facture (pas celui en cours de saisie). */
  status: string
  unlocked: boolean
  onUnlock: () => void
  onRelock: () => void
  className?: string
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  if (status === "DRAFT") return null
  const paid = status === "PAID"

  if (unlocked) {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 ${className}`}
      >
        <p className="flex items-center gap-2 text-sm">
          <LockOpen className="size-4 shrink-0 text-destructive" />
          Modification d&apos;une facture émise : enregistre seulement pour corriger une erreur.
        </p>
        <Button type="button" size="sm" variant="outline" onClick={onRelock}>
          <Lock className="size-3.5 mr-1.5" />
          Annuler et reverrouiller
        </Button>
      </div>
    )
  }

  return (
    <>
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 ${className}`}
      >
        <p className="flex items-center gap-2 text-sm">
          <Lock className="size-4 shrink-0 text-amber-600" />
          {paid
            ? "Facture payée : elle est verrouillée. Pour la corriger, créez un avoir."
            : "Facture émise : son contenu est verrouillé, seul le statut de règlement change. Pour la corriger, créez un avoir."}
        </p>
        <Button type="button" size="sm" variant="outline" onClick={() => setConfirmOpen(true)}>
          <LockOpen className="size-3.5 mr-1.5" />
          Modifier quand même
        </Button>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-amber-600" />
              Modifier une facture émise ?
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>
                  Une facture émise ne doit plus être modifiée : la loi impose de la corriger par un avoir,
                  puis d&apos;émettre une nouvelle facture si besoin. La modifier directement peut poser
                  problème en cas de contrôle, car votre client a déjà reçu l&apos;ancienne version.
                </p>
                {paid && (
                  <p>
                    Elle est marquée <strong>payée</strong> : son montant compte déjà dans votre chiffre
                    d&apos;affaires et vos déclarations URSSAF.
                  </p>
                )}
                <p>
                  À n&apos;utiliser que pour rattraper une erreur de saisie, par exemple une facture marquée
                  payée alors qu&apos;elle ne l&apos;est pas.
                </p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              Annuler
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmOpen(false)
                onUnlock()
              }}
            >
              Je comprends, modifier
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
