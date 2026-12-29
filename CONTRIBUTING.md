# Contribuer à Solo CRM

Merci de votre intérêt. Le projet est tenu par une seule personne : pour un changement
important, ouvrez d'abord une issue afin d'en discuter.

## Signaler un bug

Ouvrez une issue avec la version de l'application (Paramètres > Mises à jour), les étapes
pour reproduire et ce que vous attendiez. **Retirez les noms, montants et coordonnées de
vos clients** des captures et des journaux.

## Proposer un changement

1. Installez le projet en suivant le [README](README.md).
2. Avant d'envoyer, lancez les vérifications :

   ```sh
   npm run typecheck
   npm run lint
   npm test
   cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
   ```

3. Ouvrez une pull request vers `main`. Les mêmes tests y tournent automatiquement.

À savoir :

- L'interface, les commentaires et les messages sont en français.
- N'utilisez que des données inventées dans les tests et les captures.
- Ne modifiez jamais une migration publiée : ajoutez-en une à la fin
  (voir [docs/developpement.md](docs/developpement.md)).
- Une règle fiscale doit citer sa source officielle dans la pull request.

En contribuant, vous acceptez que votre code soit publié sous la licence du projet,
[AGPL-3.0](LICENSE).
