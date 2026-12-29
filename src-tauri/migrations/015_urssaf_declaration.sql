-- Déclarations URSSAF faites (declarations.rs) : une ligne par période marquée
-- comme déclarée ; pas de ligne = pas marquée. revenue et amount gardent ce qui a
-- été déclaré, pour repérer un chiffre d'affaires modifié après coup.
CREATE TABLE IF NOT EXISTS "urssaf_declaration" (
  "id" TEXT PRIMARY KEY NOT NULL,
  -- MONTHLY ou QUARTERLY (comme fiscal_settings.declarationFrequency)
  "frequency" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  -- Mois (1-12) ou trimestre (1-4)
  "period" INTEGER NOT NULL,
  "declaredAt" TEXT NOT NULL,
  -- Chiffre d'affaires déclaré et montant total payé à l'Urssaf
  "revenue" REAL NOT NULL,
  "amount" REAL NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "urssaf_declaration_period_key" ON "urssaf_declaration"("userId", "frequency", "year", "period");
