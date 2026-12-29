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
 * Bandeau d'un devis envoyé (hors brouillon) : c'est l'offre que le client a
 * reçue, son contenu est verrouillé. La voie normale pour changer l'offre est
 * de la dupliquer en nouveau devis ; « Modifier quand même » la déverrouille
 * après un avertissement, pour rattraper une erreur de saisie.
 */
export function QuoteLockNotice({
  status,
  unlocked,
  onUnlock,
  onRelock,
  className = "",
}: {
  /** Statut enregistré du devis (pas celui en cours de saisie). */
  status: string
  unlocked: boolean
  onUnlock: () => void
  onRelock: () => void
  className?: string
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  if (status === "DRAFT") return null
  const accepted = status === "ACCEPTED"

  if (unlocked) {
    return (
      <div
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 ${className}`}
      >
        <p className="flex items-center gap-2 text-sm">
          <LockOpen className="size-4 shrink-0 text-destructive" />
          Modification d&apos;un devis envoyé : enregistre seulement pour corriger une erreur.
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
          {accepted
            ? "Devis accepté : son contenu est verrouillé. Pour une nouvelle offre, dupliquez-le."
            : "Devis envoyé : son contenu est verrouillé, seul le statut change. Pour changer l'offre, dupliquez-le en nouveau devis."}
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
              Modifier un devis envoyé ?
            </DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>
                  Votre client a déjà reçu ce devis : c&apos;est cette version qui vous engage
                  {accepted ? ", et il l'a acceptée" : ""}. Si vous changez le prix ou le contenu, envoyez-lui
                  plutôt un nouveau devis (bouton « Dupliquer ») pour garder une trace claire de chaque offre.
                </p>
                <p>À n&apos;utiliser que pour corriger une erreur de saisie.</p>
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
