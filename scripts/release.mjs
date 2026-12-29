// Publie une version de Solo CRM : build signé, puis release GitHub publique
// (github.com/Sutsikii/solo-crm) avec l'installeur et latest.json, que lit la
// mise à jour automatique de l'app.
//
// Usage : npm run release -- "Notes de version (facultatif)"
// Avant : monter la version dans src-tauri/tauri.conf.json, Cargo.toml et package.json.
//
// Clé de signature : %USERPROFILE%\.tauri\solo-crm.key (ou TAURI_SIGNING_PRIVATE_KEY_PATH),
// ou son contenu directement dans TAURI_SIGNING_PRIVATE_KEY (cas de la GitHub Action).
// Ne jamais la publier ; la perdre empêche toute mise à jour des installations existantes.
import { execSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const RELEASE_REPO = "Sutsikii/solo-crm"
const root = path.resolve(import.meta.dirname, "..")
const run = (cmd, opts = {}) => execSync(cmd, { cwd: root, stdio: "inherit", ...opts })
const out = (cmd) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim()

const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"))
const version = conf.version
const tag = `v${version}`
const notes = process.argv[2] || `Solo CRM ${version}`

if (out("git status --porcelain")) {
  console.error("Des modifications ne sont pas commitées : commitez avant de publier.")
  process.exit(1)
}
if (out(`gh release list --repo ${RELEASE_REPO} --json tagName --jq ".[].tagName"`).split("\n").includes(tag)) {
  console.error(`${tag} est déjà publiée : montez la version d'abord.`)
  process.exit(1)
}

const keyPath = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || path.join(os.homedir(), ".tauri", "solo-crm.key")
const env = {
  ...process.env,
  TAURI_SIGNING_PRIVATE_KEY: process.env.TAURI_SIGNING_PRIVATE_KEY || fs.readFileSync(keyPath, "utf8"),
  TAURI_SIGNING_PRIVATE_KEY_PASSWORD: process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
}

console.log(`\n▶ Build signé de Solo CRM ${version}\n`)
run("npx tauri build", { env })

const nsis = path.join(root, "src-tauri/target/release/bundle/nsis")
const setup = path.join(nsis, `${conf.productName}_${version}_x64-setup.exe`)
const signature = fs.readFileSync(`${setup}.sig`, "utf8").trim()

// Nom sans espace, pour une URL de téléchargement stable.
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "solo-crm-release-"))
const assetName = `Solo-CRM_${version}_x64-setup.exe`
fs.copyFileSync(setup, path.join(staging, assetName))
const latest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature,
      url: `https://github.com/${RELEASE_REPO}/releases/download/${tag}/${assetName}`,
    },
  },
}
fs.writeFileSync(path.join(staging, "latest.json"), JSON.stringify(latest, null, 2))
fs.writeFileSync(path.join(staging, "notes.md"), notes)

console.log(`\n▶ Publication ${tag} sur ${RELEASE_REPO}\n`)
run(
  `gh release create ${tag} --repo ${RELEASE_REPO} --title "Solo CRM ${version}" --notes-file notes.md "${assetName}" latest.json`,
  { cwd: staging }
)

// Repère la version publiée dans le repo du code.
run(`git tag ${tag}`)
run(`git push origin ${tag}`)
fs.rmSync(staging, { recursive: true, force: true })
console.log(`\n✔ Solo CRM ${version} publiée : https://github.com/${RELEASE_REPO}/releases/tag/${tag}`)
