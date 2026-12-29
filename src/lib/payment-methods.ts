// Modes de règlement du livre des recettes (liste côté Rust : billing.rs, PAYMENT_METHODS).
import type { PaymentMethod } from "@/lib/enums"

export const PAYMENT_METHODS: { value: PaymentMethod; label: string }[] = [
  { value: "TRANSFER", label: "Virement" },
  { value: "CHECK", label: "Chèque" },
  { value: "CARD", label: "Carte bancaire" },
  { value: "CASH", label: "Espèces" },
  { value: "DIRECT_DEBIT", label: "Prélèvement" },
  { value: "ONLINE", label: "Paiement en ligne" },
  { value: "OTHER", label: "Autre" },
]

export const UNKNOWN_PAYMENT_METHOD_LABEL = "Non renseigné"

export function paymentMethodLabel(method: string | null | undefined): string {
  return PAYMENT_METHODS.find((m) => m.value === method)?.label ?? UNKNOWN_PAYMENT_METHOD_LABEL
}

const LAST_METHOD_KEY = "solo-crm:last-payment-method"

/** Dernier mode choisi, proposé par défaut au prochain encaissement. */
export function lastPaymentMethod(): PaymentMethod {
  try {
    const v = localStorage.getItem(LAST_METHOD_KEY)
    if (PAYMENT_METHODS.some((m) => m.value === v)) return v as PaymentMethod
  } catch {
    // stockage indisponible
  }
  return "TRANSFER"
}

export function rememberPaymentMethod(method: PaymentMethod) {
  try {
    localStorage.setItem(LAST_METHOD_KEY, method)
  } catch {
    // stockage indisponible
  }
}
