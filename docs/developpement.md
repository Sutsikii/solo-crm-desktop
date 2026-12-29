# Développement

Notes techniques de Solo CRM : tests, données, migrations, numérotation, publication.
Pour installer et lancer le projet, voir le [README](../README.md).

Solo CRM est le portage en application de bureau d'une application web Next.js
privée, d'où quelques mentions de « l'app web » (`../crm`) ci-dessous et dans le code.

## Publier une version

Le code est dans ce dépôt (`Sutsikii/solo-crm-desktop`) ; les installeurs sont
publiés sur un dépôt séparé, [`Sutsikii/solo-crm`](https://github.com/Sutsikii/solo-crm/releases),
d'où l'app installée se met à jour toute seule.

Chaque fusion sur `main` lance la GitHub Action `Release`
(`.github/workflows/release.yml`), une fois les tests réussis. Elle :

1. incrémente la version (patch) et commite le changement sur `main` ;
2. construit les installeurs signés Windows, macOS et Linux, puis installe et lance
   chacun (`installers.yml`, `scripts/smoke-test.sh`) ;
3. publie la release : installeurs et `latest.json` (`scripts/release-assets.mjs`),
   avec comme notes la liste des commits depuis la version précédente.

Si un système échoue, rien n'est publié. Relancer les jobs en échec suffit : la version
reste la même. Pour sauter à une version mineure ou majeure, la monter à la main dans la
PR (`src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json`) : elle est gardée
telle quelle. On peut aussi lancer l'action à la main (onglet Actions > Release > Run workflow).

Secrets nécessaires (Settings > Secrets and variables > Actions) :
`TAURI_SIGNING_PRIVATE_KEY` (contenu du fichier de clé),
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (s'il y en a un) et `RELEASE_TOKEN`
(jeton GitHub avec *Contents* en écriture sur `Sutsikii/solo-crm`).

La clé de signature est hors dépôt : `%USERPROFILE%\.tauri\solo-crm.key`. La perdre
empêche toute mise à jour des installations existantes : la sauvegarder.

Ne pas publier à la main depuis un seul système : `latest.json` perdrait les autres, et
leurs installations ne trouveraient plus de mise à jour.

### macOS

L'app est signée « ad hoc » (`signingIdentity: "-"` dans `tauri.macos.conf.json`), sans
compte Apple : macOS demande une confirmation à la première ouverture, et peut redemander
l'accès au Trousseau après une mise à jour, car la signature change à chaque version. Un
compte Apple Developer (certificat *Developer ID* et notarisation) supprime les deux :
voir la [documentation de Tauri](https://v2.tauri.app/distribute/sign/macos/).

## Tests

```
npm test                       # Vitest : src/**/*.test.ts
cd src-tauri && cargo test     # Rust : migrations, numérotation, factures…
```

Lancés automatiquement sur chaque pull request (`.github/workflows/tests.yml`) ;
la publication s'arrête si `npm test` échoue. `keyring_roundtrip` (coffre du
système) est ignoré par défaut : `cargo test -- --ignored keyring_roundtrip`. La CI le
lance sous macOS et Linux.

## Sauvegardes

Copie quotidienne de `crm.db` (et des documents) dans `OneDrive\Solo CRM\Sauvegardes`
sous Windows, sinon dans `backups/` à côté de la base (ou `CRM_BACKUP_DIR`), 30 conservées.
Le mot de passe Gmail est rangé dans le coffre du système (entrée « Solo CRM »), pas dans `crm.env`.

## Données

Tout est local, dans le dossier de données de l'application
(voir le [README](../README.md#vos-données), ou `CRM_DATA_DIR` s'il est défini) :

| Fichier    | Contenu                                                          |
| ---------- | ---------------------------------------------------------------- |
| `crm.db`   | Base SQLite (même tables et colonnes que le schéma Prisma)       |
| `files/`   | Documents des contacts, justificatifs des dépenses (`expenses/`) |
| `crm.env`  | Configuration : Gmail, webhooks Discord, compte utilisé          |

Pas de connexion : l'application s'ouvre sur le compte `CRM_USER_EMAIL`, sinon le
premier administrateur.

### Migrations du schéma

Le numéro de schéma est dans `PRAGMA user_version`. À l'ouverture,
`src-tauri/src/db.rs` applique dans l'ordre les migrations manquantes de la liste
`MIGRATIONS` (fichiers `src-tauri/migrations/NNN_*.sql` ou fonction Rust), chacune
dans une transaction : une erreur laisse la base intacte. Avant de migrer une base
existante, une copie est faite à côté (`crm-avant-migration-vN.db`). Une base créée
par une version plus récente de l'app est refusée.

Pour changer le schéma : ajouter une migration à la fin de la liste (ne jamais
modifier une migration publiée) et un test dans `db.rs`.

### Numérotation des factures

Brouillon : numéro provisoire `BROUILLON-XXXXXXXX` (supprimable sans laisser de
trou). À l'émission, numéro définitif dans une série annuelle unique, tous clients
confondus : `FAC-2026-0001`, `FAC-2026-0002`… et `AV-2026-0001` pour les avoirs.
La date d'émission ne peut pas précéder celle de la dernière pièce, le numéro ne
change plus et la facture ne redevient pas brouillon (contrôles dans
`numbering.rs` et triggers SQLite). Les devis gardent une série par client
(`DEV-CLIENT-001`).

### Factures récurrentes

Un modèle (client, lignes, fréquence) donne un brouillon à chaque échéance, jamais
envoyé automatiquement. L'interface déclenche la préparation (au lancement, au
retour sur la fenêtre, toutes les 30 minutes) et fait avancer les mois cités dans
les textes (`src/lib/recurring-runner.ts`) ; `recurring.rs` crée le brouillon et
passe à l'échéance suivante dans la même transaction, donc sans doublon. Les
échéances manquées application fermée sont rattrapées, celles d'une pause non.

### Tableau d'idées

Page Idées (`src/pages/board.tsx`, `src-tauri/src/board.rs`) : des cartes rangées
en colonnes, rattachées ou non à un projet perso ou client. Les quatre colonnes de
départ sont créées à la première ouverture. Supprimer un projet laisse ses cartes
« Sans projet » ; supprimer une colonne déplace d'abord ses cartes, archivées
comprises. Ctrl+M note une idée depuis n'importe quelle page, dans la première
colonne (`src/components/board/quick-idea.tsx`). Les tâches par contact (`tasks.rs`) restent à part.

### Reprendre les données de l'app web

- **Depuis la base en service** (Postgres + MinIO de Docker), application fermée :

  ```sh
  npm run migrate:postgres                 # lit ../crm/.env
  npm run migrate:postgres -- --force      # remplace une base existante (copie .bak gardée)
  ```

  Copie toutes les tables, les documents MinIO et la configuration Gmail/Discord dans `crm.env`.

- **Depuis une sauvegarde JSON** : Administration › Base de données › Importer
  (les fichiers de l'app web s'importent ; l'inverse n'est plus vrai depuis le
  format 3, qui ajoute les recettes hors CRM et les champs de facture électronique ;
  le format 4 ajoute les dépenses, sans leurs justificatifs ; le format 8 ajoute le tableau d'idées).

### Restaurer une sauvegarde

Administration › Base de données › Sauvegarde automatique › Restaurer… : choisir
une des copies quotidiennes. La base en cours est sauvegardée juste avant.

## Correspondances avec l'app web

| App web (Next.js)                         | Application de bureau                                   |
| ----------------------------------------- | ------------------------------------------------------- |
| Server actions `app/actions/*`            | Commandes Rust `src-tauri/src/*.rs`, appelées par `src/app/actions/*` (mêmes signatures) |
| Pages serveur `app/(main)/…/page.tsx`     | `src/pages/*` (mêmes rendus, données via `usePageData`) |
| `next/link`, `next/navigation`, `next/dynamic` | Adaptateurs `src/shims/*` (React Router)           |
| Routes `/api/...` (import/export, PDF, upload, signalements) | `src/lib/desktop-bridge.tsx` |
| Téléchargements du navigateur             | Boîte « Enregistrer sous » native                      |
| PDF, Factur-X, gabarits React Email       | Rendus dans l'interface, comme avant                    |
| Gmail SMTP (nodemailer), IMAP (imapflow)  | `lettre` et `imap` en Rust (synchro toutes les 10 min) |
| Prisma + Postgres                         | `rusqlite` (`src-tauri/migrations/001_init.sql`)        |
| MinIO                                     | Dossier `files/`                                        |
| better-auth (connexion)                   | Aucune : application mono-utilisateur                   |

## Serveur MCP

`mcp/server.ts` expose les mêmes outils que la version web, sur `crm.db`
(`.mcp.json` le déclare pour Claude Code). L'application peut rester ouverte.

```sh
npm run mcp
```
