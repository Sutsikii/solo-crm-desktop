# Solo CRM

CRM de bureau pour indépendants et micro-entrepreneurs français : contacts, devis,
factures, suivi URSSAF et e-mails, dans une seule application
pour Windows, macOS et Linux. Les données
restent sur votre ordinateur, dans une base SQLite.

![Tableau de bord de Solo CRM](docs/images/tableau-de-bord.png)

## Fonctionnalités

- **Contacts** : entreprises et particuliers, historique, notes, tâches et cahiers des charges.
- **Devis et factures** : acomptes, soldes, avoirs, relances, factures récurrentes,
  numérotation chronologique, PDF Factur-X (EN 16931, PDF/A-3).
- **Fiscalité de la micro-entreprise** : cotisations URSSAF estimées, échéances,
  plafonds et seuils de TVA, livre des recettes, registre des achats.
- **TVA** : franchise, TVA française, clients de l'Union européenne et hors UE.
- **E-mails** : envoi et synchronisation avec un compte Gmail.
- **Assistant** : Claude (abonnement ou clé API) ou Gemini, relié aux données du CRM. Facultatif.
- **Paperless-ngx** : archivage automatique des factures et devis. Facultatif.
- **Idées** : un tableau à colonnes pour les projets perso et client.

| Livre des recettes | Idées |
| --- | --- |
| ![Livre des recettes](docs/images/livre-des-recettes.png) | ![Tableau d'idées](docs/images/idees.png) |

> Les calculs fiscaux sont des estimations. Vérifiez vos montants avant de déclarer.

## Installer

Téléchargez le fichier de votre système depuis la
[dernière version](https://github.com/Sutsikii/solo-crm/releases/latest).
L'application propose ensuite elle-même ses mises à jour.

| Système | Fichier |
| --- | --- |
| Windows 10 et 11 | `Solo-CRM_x.y.z_x64-setup.exe` |
| macOS 12 ou plus récent (Apple Silicon et Intel) | `Solo-CRM_x.y.z_universal.dmg` |
| Ubuntu 22.04, Debian 12 ou plus récents | `Solo-CRM_x.y.z_amd64.deb` |
| Fedora, openSUSE | `Solo-CRM_x.y.z_x86_64.rpm` |
| Autres Linux (x86_64) | `Solo-CRM_x.y.z_amd64.AppImage`, à rendre exécutable |

**macOS** : l'application n'est pas validée par Apple (il faut un compte développeur
payant), donc macOS bloque sa première ouverture. Glissez-la dans Applications, essayez
de l'ouvrir, puis allez dans Réglages Système > Confidentialité et sécurité et cliquez
sur « Ouvrir quand même ». Après une mise à jour, macOS peut redemander l'accès au
Trousseau.

**Linux** : les mots de passe demandent un trousseau actif (GNOME Keyring, KWallet ou
KeePassXC).

## Vos données

Tout est enregistré sur votre ordinateur, avec une copie de sauvegarde quotidienne :

- Windows : `%APPDATA%\com.sutsiki.crm`
- macOS : `~/Library/Application Support/com.sutsiki.crm`
- Linux : `~/.local/share/com.sutsiki.crm`

Les mots de passe et clés API sont rangés dans le coffre du système : Gestionnaire
d'identifiants Windows, Trousseau macOS ou trousseau Linux. L'application n'envoie des données qu'aux services que vous
configurez : Gmail, l'assistant, Paperless-ngx.

## Compiler depuis les sources

Prérequis : Node 22 ou plus et Rust stable, plus selon le système :

- Windows : WebView2 (fourni avec Windows 11) ;
- macOS : `xcode-select --install` ;
- Debian et Ubuntu : `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libsoup-3.0-dev libdbus-1-dev patchelf`.

```sh
npm install
npm run app:dev           # application en développement
npm run app:build:local   # installeur dans src-tauri/target/release/bundle/
```

`npm run app:build` fait la même chose en signant le paquet de mise à jour ; il
échoue sans la clé de signature du projet.

Une version compilée ainsi cherche toujours ses mises à jour sur le dépôt officiel.
Si vous distribuez une version modifiée, changez l'adresse et la clé publique dans
`src-tauri/tauri.conf.json`.

L'interface est en React et TypeScript (`src/`), le reste en Rust avec Tauri 2
(`src-tauri/`). Les détails sont dans [docs/developpement.md](docs/developpement.md).

## Contribuer

Les signalements de bugs et les pull requests sont bienvenus : voir
[CONTRIBUTING.md](CONTRIBUTING.md). Pour une faille de sécurité, suivez
[SECURITY.md](SECURITY.md).

## Licence

Copyright (C) 2026 Sutsiki

Solo CRM est un logiciel libre sous licence [GNU AGPL v3](LICENSE) (`AGPL-3.0-only`).
Vous pouvez l'utiliser, le modifier et le redistribuer ; une version modifiée que vous
distribuez, ou que vous proposez en ligne, doit rester sous la même licence avec son
code source. Le logiciel est fourni sans aucune garantie.

La police Liberation Sans (`src/assets/fonts/`) est sous licence
[SIL OFL 1.1](src/assets/fonts/OFL-LiberationSans.txt).
