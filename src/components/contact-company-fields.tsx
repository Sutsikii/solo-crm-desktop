// Champs de la fiche contact exigés par la facture électronique : SIREN (avec
// remplissage depuis l'annuaire des entreprises), n° de TVA et adresse découpée. Les
// champs sont non contrôlés (lus par FormData) : le remplissage écrit dans le
// formulaire qui les contient.

import { useRef, useState } from "react"
import { openUrl } from "@tauri-apps/plugin-opener"
import { lookupSiren } from "@/app/actions/contacts"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { countryOptions } from "@/lib/countries"
import { ExternalLink, Loader2, Search } from "lucide-react"

const VIES_URL = "https://ec.europa.eu/taxation_customs/vies/"
const COUNTRIES = countryOptions()

type Address = { address?: string | null; postalCode?: string | null; city?: string | null; country?: string | null }

function setField(form: HTMLFormElement | null, name: string, value: string | null | undefined) {
  const el = form?.elements.namedItem(name)
  if ((el instanceof HTMLInputElement || el instanceof HTMLSelectElement) && value) el.value = value
}

export function SirenField({ defaultValue }: { defaultValue?: string | null }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)

  async function fill() {
    const siren = inputRef.current?.value ?? ""
    if (!siren.trim()) return
    setLoading(true)
    setMessage(null)
    try {
      const found = await lookupSiren(siren)
      if (!found) {
        setMessage({ text: "SIREN introuvable dans l'annuaire des entreprises.", error: true })
        return
      }
      const form = inputRef.current?.form ?? null
      setField(form, "company", found.company)
      setField(form, "address", found.address)
      setField(form, "postalCode", found.postalCode)
      setField(form, "city", found.city)
      setField(form, "country", found.country)
      setMessage(
        found.active
          ? { text: `Rempli depuis l'annuaire : ${found.company ?? found.siren}.` }
          : { text: "Attention : cette entreprise est fermée (cessation d'activité).", error: true }
      )
    } catch (err) {
      setMessage({ text: err instanceof Error ? err.message : String(err), error: true })
    } finally {
      setLoading(false)
    }
  }

  return (
    <Field>
      <FieldLabel htmlFor="siren">SIREN</FieldLabel>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id="siren"
          name="siren"
          inputMode="numeric"
          defaultValue={defaultValue ?? ""}
          placeholder="9 chiffres, obligatoire sur les factures"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              fill()
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={fill} disabled={loading}>
          {loading ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
          Remplir
        </Button>
      </div>
      {message && (
        <p className={`text-xs ${message.error ? "text-destructive" : "text-muted-foreground"}`}>{message.text}</p>
      )}
    </Field>
  )
}

export function VatNumberField({ defaultValue }: { defaultValue?: string | null }) {
  return (
    <Field>
      <FieldLabel htmlFor="vatNumber">N° de TVA intracommunautaire</FieldLabel>
      <div className="flex gap-2">
        <Input
          id="vatNumber"
          name="vatNumber"
          defaultValue={defaultValue ?? ""}
          placeholder="Obligatoire pour un professionnel de l'UE"
          autoComplete="off"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 shrink-0"
          title="Vérifier le numéro sur VIES, le service de la Commission européenne"
          onClick={() => void openUrl(VIES_URL)}
        >
          <ExternalLink className="size-4" />
          Vérifier
        </Button>
      </div>
    </Field>
  )
}

export function AddressFields({ defaults = {} }: { defaults?: Address }) {
  const country = (defaults.country || "FR").toUpperCase()
  return (
    <>
      <Field>
        <FieldLabel htmlFor="address">Adresse</FieldLabel>
        <Input id="address" name="address" defaultValue={defaults.address ?? ""} placeholder="N° et rue" />
      </Field>
      <div className="grid grid-cols-[6rem_1fr_9rem] gap-2">
        <Field>
          <FieldLabel htmlFor="postalCode">Code postal</FieldLabel>
          <Input id="postalCode" name="postalCode" defaultValue={defaults.postalCode ?? ""} />
        </Field>
        <Field>
          <FieldLabel htmlFor="city">Ville</FieldLabel>
          <Input id="city" name="city" defaultValue={defaults.city ?? ""} />
        </Field>
        <Field>
          <FieldLabel htmlFor="country">Pays</FieldLabel>
          <select
            id="country"
            name="country"
            defaultValue={country}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {!COUNTRIES.some((c) => c.code === country) && <option value={country}>{country}</option>}
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </>
  )
}
