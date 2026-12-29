// Choisit la version à publier et l'écrit partout où elle apparaît.
//
// Usage : node scripts/bump-version.mjs [tags déjà publiés, séparés par des espaces]
//
// Part de la version de src-tauri/tauri.conf.json : si elle n'est pas encore
// publiée, on la garde (ce qui permet de monter à la main en 0.3.0, par exemple) ;
// sinon on incrémente le patch jusqu'à trouver une version libre.
// Met à jour tauri.conf.json, Cargo.toml, Cargo.lock, package.json et
// package-lock.json, puis affiche la version retenue sur la sortie standard.
import fs from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const file = (p) => path.join(root, p)
const published = new Set(process.argv.slice(2).join(" ").split(/\s+/).filter(Boolean))

const confPath = file("src-tauri/tauri.conf.json")
const current = JSON.parse(fs.readFileSync(confPath, "utf8")).version
let [major, minor, patch] = current.split(".").map(Number)
let version = current
while (published.has(`v${version}`)) {
  patch += 1
  version = `${major}.${minor}.${patch}`
}

if (version !== current) {
  const replace = (p, from, to) => {
    const text = fs.readFileSync(file(p), "utf8")
    const next = text.replace(from, to)
    if (next === text) throw new Error(`Version introuvable dans ${p}`)
    fs.writeFileSync(file(p), next)
  }
  const q = current.replaceAll(".", "\\.")
  replace("src-tauri/tauri.conf.json", new RegExp(`("version": ")${q}"`), `$1${version}"`)
  replace("src-tauri/Cargo.toml", new RegExp(`^(version = ")${q}"`, "m"), `$1${version}"`)
  replace("src-tauri/Cargo.lock", new RegExp(`(name = "solo-crm"\\r?\\nversion = ")${q}"`), `$1${version}"`)
  replace("package.json", new RegExp(`("version": ")${q}"`), `$1${version}"`)
  // Deux occurrences dans package-lock.json : la racine et packages[""].
  replace("package-lock.json", new RegExp(`("name": "solo-crm",\\r?\\n\\s*"version": ")${q}"`, "g"), `$1${version}"`)
}

console.log(version)
