-- Quantités décimales (0,5 jour, 1,5 heure) sur les lignes de devis et de
-- factures. SQLite ne sait pas changer le type d'une colonne : chaque table
-- est recréée avec "quantity" REAL, puis les lignes sont recopiées telles
-- quelles (les entiers existants deviennent 1.0, 2.0…). Aucune autre table
-- ne référence ces lignes, et aucun déclencheur ne porte dessus.

CREATE TABLE "quote_line_new" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "label" TEXT NOT NULL,
  "unitPrice" REAL NOT NULL,
  "quantity" REAL NOT NULL DEFAULT 1,
  "productId" TEXT REFERENCES "product"("id") ON DELETE SET NULL,
  "quoteId" TEXT NOT NULL REFERENCES "quote"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
INSERT INTO "quote_line_new" ("rowid", "id", "label", "unitPrice", "quantity", "productId", "quoteId", "createdAt")
SELECT "rowid", "id", "label", "unitPrice", CAST("quantity" AS REAL), "productId", "quoteId", "createdAt" FROM "quote_line";
DROP TABLE "quote_line";
ALTER TABLE "quote_line_new" RENAME TO "quote_line";
CREATE INDEX IF NOT EXISTS "quote_line_quoteId_idx" ON "quote_line"("quoteId");

CREATE TABLE "invoice_line_new" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "label" TEXT NOT NULL,
  "unitPrice" REAL NOT NULL,
  "quantity" REAL NOT NULL DEFAULT 1,
  "productId" TEXT REFERENCES "product"("id") ON DELETE SET NULL,
  "invoiceId" TEXT NOT NULL REFERENCES "invoice"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
INSERT INTO "invoice_line_new" ("rowid", "id", "label", "unitPrice", "quantity", "productId", "invoiceId", "createdAt")
SELECT "rowid", "id", "label", "unitPrice", CAST("quantity" AS REAL), "productId", "invoiceId", "createdAt" FROM "invoice_line";
DROP TABLE "invoice_line";
ALTER TABLE "invoice_line_new" RENAME TO "invoice_line";
CREATE INDEX IF NOT EXISTS "invoice_line_invoiceId_idx" ON "invoice_line"("invoiceId");
