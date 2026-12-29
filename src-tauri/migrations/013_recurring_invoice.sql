-- Factures récurrentes (recurring.rs) : modèle répété à intervalle régulier.
-- À chaque échéance (nextDate), un brouillon est préparé, jamais envoyé seul.
CREATE TABLE IF NOT EXISTS "recurring_invoice" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  -- MONTHLY, QUARTERLY, SEMIANNUAL ou ANNUAL (comme product.recurringInterval)
  "interval" TEXT NOT NULL,
  -- Prochaine facture à préparer.
  "nextDate" TEXT NOT NULL,
  -- Jour voulu (1-31) : le 31 devient le 28 février, puis redevient le 31 mars.
  "dayOfMonth" INTEGER NOT NULL,
  -- Échéance pour laquelle le titre et les libellés sont écrits : les mois
  -- qu'ils citent sont décalés de l'écart avec l'échéance facturée.
  "textDate" TEXT NOT NULL,
  -- Dernier jour possible (inclus) ; vide = sans fin.
  "endDate" TEXT,
  "paused" INTEGER NOT NULL DEFAULT 0,
  -- Délai de paiement en jours ; vide = sans échéance.
  "paymentDays" INTEGER,
  "vatMention" INTEGER NOT NULL DEFAULT 0,
  "operationNature" TEXT,
  "deliveryAddress" TEXT,
  "deliveryPostalCode" TEXT,
  "deliveryCity" TEXT,
  "deliveryCountry" TEXT,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "recurring_invoice_nextDate_idx" ON "recurring_invoice"("userId", "nextDate");
CREATE INDEX IF NOT EXISTS "recurring_invoice_contactId_idx" ON "recurring_invoice"("contactId");

CREATE TABLE IF NOT EXISTS "recurring_invoice_line" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "label" TEXT NOT NULL,
  "unitPrice" REAL NOT NULL,
  "quantity" REAL NOT NULL DEFAULT 1,
  "productId" TEXT REFERENCES "product"("id") ON DELETE SET NULL,
  "recurringInvoiceId" TEXT NOT NULL REFERENCES "recurring_invoice"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "recurring_invoice_line_parent_idx" ON "recurring_invoice_line"("recurringInvoiceId");

-- Modèle dont vient une facture (les factures restent si le modèle est supprimé).
ALTER TABLE "invoice" ADD COLUMN "recurringInvoiceId" TEXT REFERENCES "recurring_invoice"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "invoice_recurringInvoiceId_idx" ON "invoice"("recurringInvoiceId");
