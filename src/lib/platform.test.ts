import { describe, expect, it } from "vitest"
import { platformOf, shortcutLabel } from "@/lib/platform"

describe("système", () => {
  it("reconnaît les trois moteurs d'affichage", () => {
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Edg/140.0.0.0")).toBe("windows")
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe("macos")
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15")).toBe("linux")
  })

  it("affiche les raccourcis du système", () => {
    expect(shortcutLabel("K", "windows")).toBe("Ctrl+K")
    expect(shortcutLabel("K", "macos")).toBe("⌘K")
  })
})
