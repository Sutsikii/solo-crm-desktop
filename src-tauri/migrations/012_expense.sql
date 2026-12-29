-- Dépenses professionnelles (registre des achats) : une ligne par règlement,
-- à sa date de paiement. amount = montant payé, TTC (négatif pour un
-- remboursement du fournisseur). Le justificatif (facture, ticket) est un
-- fichier du dossier files/, sous la clé documentKey.
CREATE TABLE IF NOT EXISTS "expense" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "paidAt" TEXT NOT NULL,
  "supplier" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'OTHER',
  "amount" REAL NOT NULL,
  "paymentMethod" TEXT,
  "reference" TEXT,
  "documentKey" TEXT,
  "documentName" TEXT,
  "documentType" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "expense_paidAt_idx" ON "expense"("userId", "paidAt");
