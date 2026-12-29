import { EmailLayout } from "./_layout"
import { BodyParagraphs } from "./_body"

interface CustomSendProps {
  subject: string
  body: string
  sender?: string
}

export function CustomSendTemplate({ subject, body, sender }: CustomSendProps) {
  return (
    <EmailLayout preview={subject || "Nouveau message"} sender={sender}>
      <BodyParagraphs body={body} />
    </EmailLayout>
  )
}
