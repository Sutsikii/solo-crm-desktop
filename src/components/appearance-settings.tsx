import { Monitor, Moon, Sun } from "lucide-react"
import { PALETTES, type Palette } from "@/lib/palettes"
import { setPalette, setThemePreference, usePalette, useThemePreference, type ThemePreference } from "@/lib/theme"
import { cn } from "@/lib/utils"

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Clair", icon: Sun },
  { value: "dark", label: "Sombre", icon: Moon },
  { value: "system", label: "Comme le système", icon: Monitor },
]

/** Petite fenêtre de l'application dans une palette, en clair ou en sombre. */
function PaletteMock({ palette, dark }: { palette: Palette; dark?: boolean }) {
  return (
    <span
      data-palette={palette}
      className={cn("bg-sidebar absolute inset-0 flex", dark && "dark [clip-path:inset(0_0_0_50%)]")}
    >
      <span className="flex w-1/4 flex-col gap-1.5 p-2">
        <span className="bg-primary size-2.5 rounded-[3px]" />
        <span className="bg-sidebar-foreground/40 h-1 rounded-full" />
        <span className="bg-sidebar-foreground/40 h-1 w-2/3 rounded-full" />
      </span>
      <span className="bg-background my-1.5 mr-1.5 flex flex-1 flex-col gap-1.5 rounded-md border p-2">
        <span className="bg-foreground/80 h-1.5 w-1/3 rounded-full" />
        <span className="bg-card flex flex-1 items-end justify-between rounded-[5px] border p-1.5">
          <span className="bg-tag border-tag-border h-2.5 w-1/4 rounded-full border" />
          <span className="bg-primary h-2.5 w-1/4 rounded-[3px]" />
        </span>
      </span>
    </span>
  )
}

/** Choix du mode (clair, sombre) et de la palette, appliqués immédiatement. */
export function AppearanceSettings() {
  const current = useThemePreference()
  const palette = usePalette()

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">Mode</h3>
        <div className="grid max-w-lg grid-cols-3 gap-3" role="radiogroup" aria-label="Mode">
          {OPTIONS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={current === value}
              onClick={() => setThemePreference(value)}
              className={cn(
                "flex flex-col items-center gap-2 rounded-lg border p-4 text-sm transition-colors hover:bg-accent",
                current === value && "border-primary bg-primary/5 dark:bg-primary/10"
              )}
            >
              <Icon className="size-5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <div>
          <h3 className="text-sm font-medium">Couleurs</h3>
          <p className="text-muted-foreground mt-1 text-sm">Chaque palette existe en clair et en sombre.</p>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3" role="radiogroup" aria-label="Couleurs">
          {PALETTES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={palette === value}
              onClick={() => setPalette(value)}
              className="group flex flex-col gap-2 rounded-lg text-left text-sm outline-none"
            >
              <span
                aria-hidden
                className={cn(
                  "group-focus-visible:ring-ring/50 relative block h-24 w-full overflow-hidden rounded-lg border transition-shadow group-focus-visible:ring-[3px]",
                  palette === value ? "border-primary ring-primary ring-1" : "group-hover:border-input"
                )}
              >
                <PaletteMock palette={value} />
                <PaletteMock palette={value} dark />
              </span>
              <span className={cn("px-0.5", palette === value ? "font-medium" : "text-muted-foreground")}>{label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
