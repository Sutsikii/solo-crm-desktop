/** `separator` : « ; » pour un tableur français quand les montants ont une virgule décimale. */
export function downloadCsv(
  filename: string,
  rows: (string | number | null | undefined)[][],
  separator: "," | ";" = ","
): void {
  const content = rows
    .map((row) =>
      row
        .map((cell) => {
          const str = String(cell ?? "")
          return str.includes(separator) || str.includes('"') || str.includes("\n")
            ? `"${str.replace(/"/g, '""')}"`
            : str
        })
        .join(separator)
    )
    .join("\n")

  const blob = new Blob(["\uFEFF" + content], { type: "text/csv;charset=utf-8;" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

export function formatDateForCsv(iso: string | null | undefined): string {
  if (!iso) return ""
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short" }).format(new Date(iso))
}
