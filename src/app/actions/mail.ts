// E-mails : envoi Gmail SMTP, journal, brouillons, e-mails reçus
// (src-tauri/src/mail.rs). Le HTML est rendu ici avec les gabarits React Email.
import { call, mutate, invalidate } from "@/lib/data"
const customMail = () => import("@/lib/custom-mail") // rendu des e-mails chargé à la demande
import type { EmailKind, EmailStatus } from "@/lib/enums"

// Adresse vide : le backend envoie le test à l'adresse du compte.
const TEST_RECIPIENT = ""

export type EmailLog = {
  id: string
  kind: EmailKind
  to: string
  subject: string
  html: string
  body: string | null
  status: EmailStatus
  error: string | null
  contactId: string | null
  userId: string
  createdAt: string
}

export type ReceivedEmail = {
  id: string
  messageId: string
  threadId: string | null
  fromName: string | null
  fromEmail: string
  to: string
  subject: string
  attachments: string[]
  receivedAt: string
  contactId: string
  userId: string
  createdAt: string
  snippet: string | null
}

export function getMailSender() {
  return call<{ name: string; email: string }>("get_mail_sender")
}

export async function sendTestEmail() {
  try {
    return await call<string>("send_test_email", {
      adminOnly: true,
      input: {
        kind: "TEST",
        to: TEST_RECIPIENT,
        subject: "Test d'envoi — Solo CRM",
        html: `<p>Ceci est un e-mail de test envoyé depuis le CRM le ${new Date().toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p><p>Si vous recevez ce message, l'envoi via Gmail SMTP fonctionne correctement.</p>`,
      },
    })
  } finally {
    invalidate()
  }
}

/** HTML exact du mail tel qu'il sera envoyé, pour l'aperçu en direct. */
export async function previewCustomEmail(draft: { subject: string; body: string }) {
  const subject = draft.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 200)
  const body = draft.body.trim().slice(0, 5000) || "Le message apparaîtra ici…"
  const from = await getMailSender()
  return { html: await (await customMail()).renderCustomMailHtml(subject, body, from.name), from }
}

/** Envoie le message en cours de rédaction à l'utilisateur lui-même, pour vérifier le rendu réel. */
export async function sendTestCustomEmail(draft: { subject: string; body: string }) {
  const { subject, body, html } = await (await customMail()).resolveCustomMail(draft, (await getMailSender()).name)
  // Journalisé en TEST sans contact : n'apparaît pas dans l'historique du client.
  return call<string>("send_test_email", {
    adminOnly: false,
    input: { kind: "TEST", to: "", subject: `[Test] ${subject}`, html, body },
  })
}

/** Enregistre (ou met à jour) un brouillon : objet et message peuvent être incomplets. */
export async function saveEmailDraft(contactId: string, draft: { subject: string; body: string }, draftId?: string) {
  const subject = draft.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 200)
  const body = draft.body.trim().slice(0, 5000)
  // Contrôle du contact (et de son adresse) avant le rendu, comme l'app web.
  await call("get_contact_recipient", { contactId })
  if (!subject && !body) throw new Error("Le brouillon est vide")
  await mutate("save_email_draft", {
    contactId,
    subject,
    body,
    html: await (await customMail()).renderCustomMailHtml(subject, body, (await getMailSender()).name),
    draftId: draftId ?? null,
  })
}

export async function deleteEmailDraft(contactId: string, draftId: string) {
  await mutate("delete_email_draft", { contactId, draftId })
}

export async function sendCustomEmail(contactId: string, draft: { subject: string; body: string }, draftId?: string) {
  const to = await call<string>("get_contact_recipient", { contactId })
  const { subject, body, html } = await (await customMail()).resolveCustomMail(draft, (await getMailSender()).name)
  try {
    // Journalise l'envoi (SENT ou FAILED), ou bascule le brouillon en SENT.
    await call("send_custom_email", {
      contactId,
      input: { kind: "CUSTOM", to, subject, html, body, draftLogId: draftId ?? null },
    })
  } finally {
    invalidate()
  }
}

export async function getEmailQuota() {
  return call<{ sentLast24h: number; limit: number }>("get_email_quota")
}

export async function getEmailLogs() {
  return call<EmailLog[]>("get_email_logs")
}

export async function getContactReceivedEmails(contactId: string) {
  return call<ReceivedEmail[]>("get_contact_received_emails", { contactId })
}

/** Derniers e-mails reçus, tous contacts confondus (page Mails). */
export async function getAllReceivedEmails() {
  return call<(ReceivedEmail & { contact: { id: string; name: string } })[]>("get_all_received_emails")
}

/** HTML affichable d'un e-mail reçu (texte brut échappé à défaut de HTML). */
export async function getReceivedEmailHtml(id: string) {
  return call<string>("get_received_email_html", { id })
}

/** Relance la synchro Gmail pour ce contact, sur un an d'historique. */
export async function syncContactInbox(contactId: string) {
  return mutate<number>("sync_contact_inbox", { contactId })
}

export async function getContactEmails(contactId: string) {
  return call<EmailLog[]>("get_contact_emails", { contactId })
}
