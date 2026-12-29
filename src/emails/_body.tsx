import { Text } from "@react-email/components"

/** Rend un texte libre : ligne vide = nouveau paragraphe, retour à la ligne simple = <br>. */
export function BodyParagraphs({ body }: { body: string }) {
  const paragraphs = body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)

  return (
    <>
      {paragraphs.map((p, i) => (
        <Text key={i} style={text}>
          {p.split("\n").map((line, j) => (
            <span key={j}>
              {j > 0 && <br />}
              {line}
            </span>
          ))}
        </Text>
      ))}
    </>
  )
}

const text = {
  fontSize: "15px",
  color: "#374151",
  lineHeight: "1.6",
  margin: "0 0 16px",
}
