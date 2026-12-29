-- Livre des recettes : encaissements saisis à la main, hors factures du CRM
-- (ex. recettes des années précédant l'utilisation de Solo CRM, dont les
-- factures ont été faites ailleurs). Ils comptent comme les factures payées
-- dans le livre des recettes, le suivi fiscal et l'historique annuel.
CREATE TABLE IF NOT EXISTS "external_receipt" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "paidAt" TEXT NOT NULL,
  "client" TEXT,
  "label" TEXT NOT NULL,
  "amount" REAL NOT NULL,
  "paymentMethod" TEXT,
  "reference" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "external_receipt_paidAt_idx" ON "external_receipt"("userId", "paidAt");
