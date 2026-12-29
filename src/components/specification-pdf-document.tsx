import type { ReactNode } from "react"
import { Document, Font, Link, Page, Text, View, StyleSheet } from "@react-pdf/renderer"
import { marked, type Token, type Tokens } from "marked"
import type { PDFContactInfo, PDFIssuerInfo } from "./quote-pdf-document"

export type PDFSpecificationData = {
  title: string
  markdown: string
  updatedAt: string
  quoteNumber: string | null
  invoiceNumber: string | null
}

// Pas de césure automatique (« Respon-sive ») : les mots passent entiers à la ligne.
Font.registerHyphenationCallback((word) => [word])

function IssuerDetail({ value }: { value?: string | null }) {
  if (!value) return null
  return <Text style={styles.issuerDetail}>{value}</Text>
}

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "long" }).format(new Date(iso))
}

const styles = StyleSheet.create({
  page: {
    fontFamily: "Helvetica",
    fontSize: 10,
    paddingTop: 48,
    paddingBottom: 64,
    paddingHorizontal: 48,
    color: "#111827",
    backgroundColor: "#ffffff",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 32,
  },
  issuerName: {
    fontSize: 15,
    fontFamily: "Helvetica-Bold",
    marginBottom: 3,
    color: "#111827",
  },
  issuerDetail: {
    fontSize: 9,
    color: "#6B7280",
    lineHeight: 1.3,
  },
  docLabel: {
    fontSize: 16,
    fontFamily: "Helvetica-Bold",
    color: "#111827",
    textAlign: "right",
    letterSpacing: 2,
  },
  docMeta: {
    fontSize: 9,
    color: "#6B7280",
    textAlign: "right",
    marginTop: 2,
  },
  docRef: {
    fontSize: 10,
    fontFamily: "Helvetica-Bold",
    textAlign: "right",
    marginTop: 4,
  },
  divider: {
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    marginBottom: 24,
  },
  sectionLabel: {
    fontSize: 7.5,
    fontFamily: "Helvetica-Bold",
    letterSpacing: 1,
    color: "#9CA3AF",
    marginBottom: 5,
  },
  clientName: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    marginBottom: 2,
    color: "#111827",
  },
  clientDetail: {
    fontSize: 9,
    color: "#6B7280",
    marginBottom: 1,
  },
  title: {
    fontSize: 22,
    fontFamily: "Helvetica-Bold",
    color: "#111827",
    marginTop: 28,
    marginBottom: 18,
    lineHeight: 1.2,
  },
  h1: { fontSize: 16, fontFamily: "Helvetica-Bold", marginTop: 18, marginBottom: 8, lineHeight: 1.25 },
  h2: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    marginTop: 16,
    marginBottom: 7,
    paddingBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
    lineHeight: 1.25,
  },
  h3: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 12, marginBottom: 5, lineHeight: 1.25 },
  paragraph: { marginBottom: 8, color: "#374151", lineHeight: 1.3 },
  bold: { fontFamily: "Helvetica-Bold" },
  italic: { fontFamily: "Helvetica-Oblique" },
  strike: { textDecoration: "line-through" },
  code: { fontFamily: "Courier", fontSize: 9, backgroundColor: "#F3F4F6" },
  link: { color: "#2563EB", textDecoration: "underline" },
  list: { marginBottom: 8 },
  listItem: { flexDirection: "row", marginBottom: 2 },
  bullet: { width: 16, color: "#6B7280" },
  checkbox: {
    width: 8,
    height: 8,
    marginTop: 3,
    marginRight: 8,
    borderWidth: 1,
    borderColor: "#6B7280",
    borderRadius: 1.5,
  },
  checkboxChecked: { backgroundColor: "#111827", borderColor: "#111827" },
  listBody: { flex: 1, color: "#374151", lineHeight: 1.3 },
  blockquote: {
    borderLeftWidth: 2,
    borderLeftColor: "#D1D5DB",
    paddingLeft: 10,
    marginBottom: 8,
    color: "#6B7280",
  },
  codeBlock: {
    fontFamily: "Courier",
    fontSize: 8.5,
    backgroundColor: "#F3F4F6",
    padding: 8,
    borderRadius: 3,
    marginBottom: 8,
  },
  hr: { borderBottomWidth: 1, borderBottomColor: "#E5E7EB", marginVertical: 10 },
  plan: { marginTop: 4, marginBottom: 10, marginHorizontal: -4 },
  planRow: { flexDirection: "row", marginBottom: 8 },
  planCard: {
    flex: 1,
    marginHorizontal: 4,
    padding: 9,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    borderTopWidth: 3,
    borderTopColor: "#111827",
    borderRadius: 4,
    backgroundColor: "#F9FAFB",
  },
  planCardEmpty: { flex: 1, marginHorizontal: 4 },
  planCardTitle: { fontSize: 10, fontFamily: "Helvetica-Bold", color: "#111827", marginBottom: 5 },
  planCardItem: { fontSize: 8.5, color: "#4B5563", lineHeight: 1.3, marginBottom: 2 },
  table: { marginBottom: 10, borderTopWidth: 1, borderTopColor: "#E5E7EB" },
  tableRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: "#E5E7EB" },
  tableHeaderRow: { backgroundColor: "#F3F4F6" },
  tableCell: { flex: 1, paddingVertical: 5, paddingHorizontal: 7, fontSize: 9, color: "#374151" },
  tableHeaderCell: { fontFamily: "Helvetica-Bold", color: "#111827" },
  footer: {
    position: "absolute",
    bottom: 28,
    left: 48,
    right: 48,
    borderTopWidth: 1,
    borderTopColor: "#E5E7EB",
    paddingTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  footerText: {
    fontSize: 8,
    color: "#9CA3AF",
  },
})

// ── Markdown → react-pdf ─────────────────────────────────────────────────────

function renderInline(tokens: Token[] | undefined, keyPrefix = "i"): ReactNode[] {
  if (!tokens) return []
  return tokens.map((token, i) => {
    const key = `${keyPrefix}-${i}`
    switch (token.type) {
      case "strong":
        return (
          <Text key={key} style={styles.bold}>
            {renderInline(token.tokens, key)}
          </Text>
        )
      case "em":
        return (
          <Text key={key} style={styles.italic}>
            {renderInline(token.tokens, key)}
          </Text>
        )
      case "del":
        return (
          <Text key={key} style={styles.strike}>
            {renderInline(token.tokens, key)}
          </Text>
        )
      case "codespan":
        return (
          <Text key={key} style={styles.code}>
            {decode(token.text)}
          </Text>
        )
      case "link":
        return (
          <Link key={key} src={token.href} style={styles.link}>
            {renderInline(token.tokens, key)}
          </Link>
        )
      case "br":
        return <Text key={key}>{"\n"}</Text>
      case "text":
        return "tokens" in token && token.tokens?.length ? (
          <Text key={key}>{renderInline(token.tokens, key)}</Text>
        ) : (
          <Text key={key}>{decode(token.text)}</Text>
        )
      default:
        return "text" in token ? <Text key={key}>{decode(String(token.text))}</Text> : null
    }
  })
}

/** marked échappe les entités HTML dans le texte brut. */
function decode(text: string) {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
}

function renderList(list: Tokens.List, key: string): ReactNode {
  const start = typeof list.start === "number" ? list.start : 1
  return (
    <View key={key} style={styles.list}>
      {list.items.map((item, i) => {
        const itemKey = `${key}-${i}`
        // Le contenu d'un élément : texte en ligne puis éventuelles sous-listes.
        const inline = item.tokens.filter((t) => t.type !== "list" && t.type !== "checkbox")
        const nested = item.tokens.filter((t): t is Tokens.List => t.type === "list")
        return (
          <View key={itemKey} wrap={false}>
            <View style={styles.listItem}>
              {item.task ? (
                <View style={item.checked ? [styles.checkbox, styles.checkboxChecked] : styles.checkbox} />
              ) : (
                <Text style={styles.bullet}>{list.ordered ? `${start + i}.` : "•"}</Text>
              )}
              <Text style={styles.listBody}>
                {inline.map((t, j) =>
                  "tokens" in t && t.tokens ? (
                    <Text key={j}>{renderInline(t.tokens, `${itemKey}-${j}`)}</Text>
                  ) : (
                    <Text key={j}>{"text" in t ? decode(String(t.text)) : ""}</Text>
                  )
                )}
              </Text>
            </View>
            {nested.length > 0 && (
              <View style={{ marginLeft: 16 }}>{nested.map((n, j) => renderList(n, `${itemKey}-n${j}`))}</View>
            )}
          </View>
        )
      })}
    </View>
  )
}

// ── Plan du site ─────────────────────────────────────────────────────────────

/**
 * Sous un titre « Plan du site », la première liste devient un schéma : un bloc
 * par élément de premier niveau, ses sous-éléments à l'intérieur, trois blocs par
 * rangée. Dans l'éditeur, cela reste une simple liste imbriquée.
 */
const SITE_PLAN_HEADING = /plan du site/i
const SITE_PLAN_COLUMNS = 3
const sitePlanLists = new WeakSet<Token>()

function markSitePlans(tokens: Token[]) {
  let waiting = false
  for (const token of tokens) {
    if (token.type === "heading") waiting = SITE_PLAN_HEADING.test(token.text)
    else if (waiting && token.type === "list") {
      sitePlanLists.add(token)
      waiting = false
    }
  }
}

function itemLabel(item: Tokens.ListItem, key: string): ReactNode {
  return item.tokens
    .filter((t) => t.type !== "list")
    .map((t, j) =>
      "tokens" in t && t.tokens ? (
        <Text key={j}>{renderInline(t.tokens, `${key}-${j}`)}</Text>
      ) : (
        <Text key={j}>{"text" in t ? decode(String(t.text)) : ""}</Text>
      )
    )
}

function itemChildren(item: Tokens.ListItem): Tokens.ListItem[] {
  return item.tokens.filter((t): t is Tokens.List => t.type === "list").flatMap((l) => l.items)
}

function chunk<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size))
}

function sitePlanHeight(list: Tokens.List) {
  return chunk(list.items, SITE_PLAN_COLUMNS).reduce(
    (h, row) => h + Math.max(...row.map((item) => itemChildren(item).reduce((s, c) => s + lines(c.text, 34) * 11, 0))) + 40,
    16
  )
}

function renderSitePlan(list: Tokens.List, key: string): ReactNode {
  return (
    <View key={key} style={styles.plan}>
      {chunk(list.items, SITE_PLAN_COLUMNS).map((row, r) => (
        <View key={r} style={styles.planRow}>
          {Array.from({ length: SITE_PLAN_COLUMNS }, (_, c) => {
            const item = row[c]
            if (!item) return <View key={c} style={styles.planCardEmpty} />
            const cardKey = `${key}-${r}-${c}`
            const children = itemChildren(item)
            return (
              <View key={c} style={styles.planCard}>
                <Text style={styles.planCardTitle}>{itemLabel(item, cardKey)}</Text>
                {children.map((child, k) => (
                  <Text key={k} style={styles.planCardItem}>
                    {itemLabel(child, `${cardKey}-${k}`)}
                  </Text>
                ))}
              </View>
            )
          })}
        </View>
      ))}
    </View>
  )
}

// ── Sections insécables ──────────────────────────────────────────────────────

/** Hauteur utile d'une page A4 (842 pt) moins marges, en-tête et pied. */
const SECTION_MAX_HEIGHT = 520
/** Caractères par ligne, environ, en Helvetica 10 sur la largeur du texte. */
const CHARS_PER_LINE = 95
const LINE_HEIGHT = 13

function lines(text: string, width = CHARS_PER_LINE) {
  return Math.max(1, Math.ceil(text.length / width))
}

/** Estimation grossière de la hauteur d'un bloc, pour décider s'il peut rester d'un seul tenant. */
function estimateHeight(token: Token): number {
  switch (token.type) {
    case "heading":
      return 32
    case "paragraph":
      return lines(token.text) * LINE_HEIGHT + 8
    case "list":
      if (sitePlanLists.has(token)) return sitePlanHeight(token as Tokens.List)
      return (token as Tokens.List).items.reduce(
        (h, item) => h + lines(item.text, CHARS_PER_LINE - 5) * LINE_HEIGHT + 3,
        8
      )
    case "table":
      return ((token as Tokens.Table).rows.length + 1) * 22 + 10
    case "code":
      return token.text.split("\n").length * 11 + 24
    case "space":
    case "html":
      return 0
    default:
      return "text" in token ? lines(String(token.text)) * LINE_HEIGHT + 8 : 20
  }
}

/**
 * Découpe le document en sections : un titre et les blocs qui le suivent jusqu'au
 * titre suivant. Un titre directement suivi d'un autre (« Périmètre » puis
 * « En-tête ») reste dans la même section, pour ne jamais finir seul en bas de page.
 */
function groupSections(tokens: Token[]): Token[][] {
  const sections: Token[][] = []
  let current: Token[] = []
  for (const token of tokens) {
    const onlyHeadings = current.every((t) => t.type === "heading" || t.type === "space")
    if (token.type === "heading" && current.length > 0 && !onlyHeadings) {
      sections.push(current)
      current = []
    }
    current.push(token)
  }
  if (current.length > 0) sections.push(current)
  return sections
}

/**
 * Rendu par sections : une section qui tient sur une page n'est jamais coupée
 * (elle passe entière à la page suivante). Une section plus longue peut se couper,
 * mais son titre reste collé au premier bloc.
 */
function renderSections(tokens: Token[]): ReactNode[] {
  return groupSections(tokens).map((section, i) => {
    const key = `s-${i}`
    const height = section.reduce((h, t) => h + estimateHeight(t), 0)
    if (height <= SECTION_MAX_HEIGHT) {
      return (
        <View key={key} wrap={false}>
          {renderBlocks(section, key)}
        </View>
      )
    }
    const firstContent = section.findIndex((t) => t.type !== "heading" && t.type !== "space")
    const head = firstContent === -1 ? section : section.slice(0, firstContent + 1)
    return (
      <View key={key}>
        <View wrap={false}>{renderBlocks(head, `${key}-h`)}</View>
        {renderBlocks(section.slice(head.length), `${key}-b`)}
      </View>
    )
  })
}

function renderBlocks(tokens: Token[], keyPrefix = "b"): ReactNode[] {
  return tokens.map((token, i) => {
    const key = `${keyPrefix}-${i}`
    switch (token.type) {
      case "heading": {
        const style = token.depth === 1 ? styles.h1 : token.depth === 2 ? styles.h2 : styles.h3
        return (
          <Text key={key} style={style} minPresenceAhead={40}>
            {renderInline(token.tokens, key)}
          </Text>
        )
      }
      case "paragraph":
        return (
          <Text key={key} style={styles.paragraph}>
            {renderInline(token.tokens, key)}
          </Text>
        )
      case "list":
        return sitePlanLists.has(token)
          ? renderSitePlan(token as Tokens.List, key)
          : renderList(token as Tokens.List, key)
      case "table": {
        const table = token as Tokens.Table
        return (
          <View key={key} style={styles.table}>
            <View style={[styles.tableRow, styles.tableHeaderRow]} wrap={false}>
              {table.header.map((cell, j) => (
                <Text key={j} style={[styles.tableCell, styles.tableHeaderCell]}>
                  {renderInline(cell.tokens, `${key}-h${j}`)}
                </Text>
              ))}
            </View>
            {table.rows.map((row, r) => (
              <View key={r} style={styles.tableRow} wrap={false}>
                {row.map((cell, j) => (
                  <Text key={j} style={styles.tableCell}>
                    {renderInline(cell.tokens, `${key}-${r}-${j}`)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        )
      }
      case "blockquote":
        return (
          <View key={key} style={styles.blockquote}>
            {renderBlocks((token as Tokens.Blockquote).tokens, key)}
          </View>
        )
      case "code":
        return (
          <Text key={key} style={styles.codeBlock}>
            {/* Espaces de début de ligne insécables : react-pdf les supprime sinon (indentation perdue). */}
            {token.text.replace(/^ +/gm, (spaces: string) => " ".repeat(spaces.length))}
          </Text>
        )
      case "hr":
        return <View key={key} style={styles.hr} />
      case "space":
      case "html":
        return null
      default:
        return "text" in token ? (
          <Text key={key} style={styles.paragraph}>
            {decode(String(token.text))}
          </Text>
        ) : null
    }
  })
}

export function SpecificationPDFDocument({
  spec,
  contact,
  issuer,
}: {
  spec: PDFSpecificationData
  contact: PDFContactInfo
  issuer: PDFIssuerInfo
}) {
  const person = [contact.firstName, contact.lastName].filter(Boolean).join(" ")
  const contactName = contact.company || person
  const tokens = marked.lexer(spec.markdown, { gfm: true })
  markSitePlans(tokens)

  return (
    <Document title={spec.title} author={issuer.name}>
      <Page size="A4" style={styles.page}>
        {/* Footer (déclaré en premier : répété sur chaque page) */}
        <View style={styles.footer} fixed>
          <Text style={styles.footerText}>
            {issuer.name} · {spec.title}
          </Text>
          <Text
            style={styles.footerText}
            render={({ pageNumber, totalPages }) => `Page ${pageNumber} / ${totalPages}`}
          />
        </View>

        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.issuerName}>{issuer.name}</Text>
            <IssuerDetail value={issuer.legalForm} />
            <IssuerDetail value={issuer.address} />
            <IssuerDetail value={issuer.phone} />
            <IssuerDetail value={issuer.email} />
            <IssuerDetail value={issuer.website} />
            <IssuerDetail value={issuer.siret ? `SIRET : ${issuer.siret}` : null} />
          </View>
          <View>
            <Text style={styles.docLabel}>CAHIER DES CHARGES</Text>
            {spec.quoteNumber ? <Text style={styles.docRef}>Devis {spec.quoteNumber}</Text> : null}
            {spec.invoiceNumber ? <Text style={styles.docRef}>Facture {spec.invoiceNumber}</Text> : null}
            <Text style={styles.docMeta}>Mis à jour le {formatDate(spec.updatedAt)}</Text>
          </View>
        </View>

        <View style={styles.divider} />

        {/* Client */}
        <View>
          <Text style={styles.sectionLabel}>CLIENT</Text>
          {contactName ? <Text style={styles.clientName}>{contactName}</Text> : null}
          {contact.company && person ? <Text style={styles.clientDetail}>{person}</Text> : null}
          {contact.email ? <Text style={styles.clientDetail}>{contact.email}</Text> : null}
          {contact.phone ? <Text style={styles.clientDetail}>{contact.phone}</Text> : null}
          {contact.address ? <Text style={styles.clientDetail}>{contact.address}</Text> : null}
        </View>

        <Text style={styles.title}>{spec.title}</Text>

        {renderSections(tokens)}

      </Page>
    </Document>
  )
}
