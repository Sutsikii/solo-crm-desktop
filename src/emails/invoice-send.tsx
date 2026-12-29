import { Heading, Text } from "@react-email/components"
import { EmailLayout } from "./_layout"
import { BodyParagraphs } from "./_body"

interface InvoiceSendProps {
  issuerName: string
  /** Nom de l'expéditeur des mails ; à défaut, celui de l'émetteur. */
  sender?: string
  invoiceNumber: string
  /** « Facture » (défaut) ou « Avoir ». */
  docLabel?: string
  body: string
}

export function InvoiceSendTemplate({ issuerName, sender, invoiceNumber, docLabel = "Facture", body }: InvoiceSendProps) {
  return (
    <EmailLayout preview={`${docLabel} ${invoiceNumber} de ${issuerName}`} sender={sender || issuerName}>
      <Heading style={heading}>{docLabel} {invoiceNumber}</Heading>
      <BodyParagraphs body={body} />
      <Text style={hint}>{issuerName}</Text>
    </EmailLayout>
  )
}

const heading = {
  fontSize: "22px",
  fontWeight: "700",
  color: "#0a0a0a",
  margin: "0 0 16px",
}

const hint = {
  fontSize: "13px",
  color: "#9ca3af",
  lineHeight: "1.5",
  margin: "0",
}
