import { useEffect, useRef } from "react"
import type { Block } from "@blocknote/core"
import { fr } from "@blocknote/core/locales"
import { useCreateBlockNote } from "@blocknote/react"
import { BlockNoteView } from "@blocknote/shadcn"
import "@blocknote/shadcn/style.css"
import { useResolvedTheme } from "@/lib/theme"

export type RichTextChange = {
  content: Block[]
  markdown: string
}

/**
 * Éditeur de blocs façon Notion (BlockNote) : menu « / », poignées de
 * glisser-déposer, barre de mise en forme au survol de la sélection.
 * `initialContent` (blocs) est prioritaire ; à défaut le Markdown est converti
 * en blocs au montage (contenu écrit par le MCP, par exemple).
 */
export function RichTextEditor({
  initialContent,
  initialMarkdown,
  onChange,
  editable = true,
}: {
  initialContent: Block[] | null
  initialMarkdown?: string
  onChange?: (change: RichTextChange) => void
  editable?: boolean
}) {
  const theme = useResolvedTheme()
  const editor = useCreateBlockNote({
    dictionary: fr,
    initialContent: initialContent?.length ? initialContent : undefined,
  })

  // La conversion Markdown → blocs ne doit pas être prise pour une modification.
  const importing = useRef(false)

  useEffect(() => {
    if (initialContent?.length || !initialMarkdown?.trim()) return
    importing.current = true
    editor.replaceBlocks(editor.document, editor.tryParseMarkdownToBlocks(initialMarkdown))
    importing.current = false
    // Conversion unique au montage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor])

  return (
    <BlockNoteView
      editor={editor}
      editable={editable}
      theme={theme}
      className="rich-text-editor"
      onChange={() => {
        if (importing.current || !onChange) return
        onChange({
          content: editor.document,
          markdown: editor.blocksToMarkdownLossy(editor.document),
        })
      }}
    />
  )
}
