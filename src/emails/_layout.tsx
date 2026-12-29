import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components"

interface EmailLayoutProps {
  preview: string
  /** Nom affiché en tête et en pied de mail (nom de l'expéditeur) ; rien si vide. */
  sender?: string
  children: React.ReactNode
}

export function EmailLayout({ preview, sender, children }: EmailLayoutProps) {
  return (
    <Html>
      <Head />
      <Preview>{preview}</Preview>
      <Body style={body}>
        <Container style={container}>
          {sender && (
            <Section style={logoSection}>
              <Text style={logoText}>⬛ {sender}</Text>
            </Section>
          )}
          <Section style={content}>
            {children}
          </Section>
          {sender && (
            <>
              <Hr style={hr} />
              <Section style={footer}>
                <Text style={footerText}>{`${sender} · Tous droits réservés`}</Text>
              </Section>
            </>
          )}
        </Container>
      </Body>
    </Html>
  )
}

const body = {
  backgroundColor: "#f6f9fc",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
}

const container = {
  backgroundColor: "#ffffff",
  margin: "40px auto",
  padding: "0",
  borderRadius: "8px",
  maxWidth: "560px",
  boxShadow: "0 1px 3px rgba(0,0,0,0.08)",
}

const logoSection = {
  padding: "24px 40px 0",
}

const logoText = {
  fontSize: "18px",
  fontWeight: "700",
  color: "#0a0a0a",
  margin: "0",
}

const content = {
  padding: "32px 40px",
}

const hr = {
  borderColor: "#e5e7eb",
  margin: "0 40px",
}

const footer = {
  padding: "24px 40px",
}

const footerText = {
  fontSize: "12px",
  color: "#9ca3af",
  margin: "4px 0",
  lineHeight: "1.5",
}
