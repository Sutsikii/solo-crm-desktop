-- Synchronisation avec Paperless-ngx (paperless.rs) : une ligne par facture,
-- avoir ou devis envoyé à Paperless (ou en attente d'envoi). Pas de clé
-- étrangère vers invoice/quote : la ligne doit survivre à la suppression du
-- document dans l'app, c'est elle qui permet de le supprimer dans Paperless.
-- kind = INVOICE, QUOTE, ou STALE (ancienne version d'un document remplacé,
-- restée dans Paperless parce que sa suppression a échoué : sourceId = son id).
CREATE TABLE IF NOT EXISTS "paperless_sync" (
  "kind" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  -- Empreinte du contenu du document présent dans Paperless.
  "fingerprint" TEXT,
  "paperlessId" INTEGER,
  -- PDF en file d'attente (fichier paperless/<kind>-<sourceId>.pdf) et son empreinte.
  "pendingFingerprint" TEXT,
  -- Tâche de traitement Paperless en cours pour ce PDF.
  "taskId" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TEXT,
  "lastError" TEXT,
  "updatedAt" TEXT NOT NULL,
  PRIMARY KEY ("kind", "sourceId")
);
