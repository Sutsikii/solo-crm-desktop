// Fichiers d'une release : installeurs de chaque système et latest.json, que lit la
// mise à jour automatique de l'app. Appelé par installers.yml et release.yml.
//
// Usage :
//   node scripts/release-assets.mjs collect <dossier bundle> <sortie>
//     copie les installeurs (et leurs signatures .sig) sous un nom sans espace ;
//   node scripts/release-assets.mjs manifest <artefacts> <sortie> <notes.md>
//     rassemble les installeurs des trois systèmes et écrit latest.json.
//     Échoue s'il manque un système ou une signature.
import fs from "node:fs"
import path from "node:path"

const RELEASE_REPO = "Sutsikii/solo-crm"
const root = path.resolve(import.meta.dirname, "..")
const { version } = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"))

// `platforms` : clés cherchées par le plugin updater, d'abord <système>-<archi>-<format>,
// puis <système>-<archi>. Sans la clé du format, un .deb se mettrait à jour avec l'AppImage.
const ASSETS = [
  { match: /^nsis\/.*-setup\.exe$/, name: `Solo-CRM_${version}_x64-setup.exe`, platforms: ["windows-x86_64"] },
  { match: /^dmg\/.*\.dmg$/, name: `Solo-CRM_${version}_universal.dmg`, platforms: [] },
  { match: /^macos\/.*\.app\.tar\.gz$/, name: `Solo-CRM_${version}_universal.app.tar.gz`, platforms: ["darwin-aarch64", "darwin-x86_64"] },
  { match: /^deb\/.*\.deb$/, name: `Solo-CRM_${version}_amd64.deb`, platforms: ["linux-x86_64-deb"] },
  { match: /^rpm\/.*\.rpm$/, name: `Solo-CRM_${version}_x86_64.rpm`, platforms: ["linux-x86_64-rpm"] },
  { match: /^appimage\/.*\.AppImage$/, name: `Solo-CRM_${version}_amd64.AppImage`, platforms: ["linux-x86_64-appimage", "linux-x86_64"] },
]

function collect(bundles, output) {
  fs.mkdirSync(output, { recursive: true })
  let count = 0
  for (const dir of fs.readdirSync(bundles)) {
    if (!fs.statSync(path.join(bundles, dir)).isDirectory()) continue
    for (const file of fs.readdirSync(path.join(bundles, dir))) {
      const asset = ASSETS.find((a) => a.match.test(`${dir}/${file}`))
      // Le dossier peut contenir d'anciennes versions (cache de compilation).
      if (!asset || (!file.includes(version) && dir !== "macos")) continue
      const source = path.join(bundles, dir, file)
      fs.copyFileSync(source, path.join(output, asset.name))
      if (fs.existsSync(`${source}.sig`)) fs.copyFileSync(`${source}.sig`, path.join(output, `${asset.name}.sig`))
      console.log(asset.name)
      count += 1
    }
  }
  if (!count) throw new Error(`Aucun installeur ${version} dans ${bundles}`)
}

function manifest(artifacts, output, notesFile) {
  fs.mkdirSync(output, { recursive: true })
  const files = fs.readdirSync(artifacts, { recursive: true }).map(String)
  const find = (name) => {
    const file = files.find((f) => path.basename(f) === name)
    if (!file) throw new Error(`Fichier manquant : ${name}`)
    return path.join(artifacts, file)
  }
  const platforms = {}
  for (const asset of ASSETS) {
    fs.copyFileSync(find(asset.name), path.join(output, asset.name))
    if (!asset.platforms.length) continue
    const signature = fs.readFileSync(find(`${asset.name}.sig`), "utf8").trim()
    if (!signature) throw new Error(`Signature vide : ${asset.name}`)
    const url = `https://github.com/${RELEASE_REPO}/releases/download/v${version}/${asset.name}`
    for (const platform of asset.platforms) platforms[platform] = { signature, url }
  }
  const latest = { version, notes: fs.readFileSync(notesFile, "utf8").trim(), pub_date: new Date().toISOString(), platforms }
  fs.writeFileSync(path.join(output, "latest.json"), JSON.stringify(latest, null, 2))
  console.log(JSON.stringify(Object.keys(platforms)))
}

const [command, ...args] = process.argv.slice(2)
if (command === "collect" && args.length === 2) collect(...args)
else if (command === "manifest" && args.length === 3) manifest(...args)
else {
  console.error("Usage : release-assets.mjs collect <bundle> <sortie> | manifest <artefacts> <sortie> <notes.md>")
  process.exit(1)
}
