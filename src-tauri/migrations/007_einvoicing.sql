-- Facture électronique (réforme 2026-2027) : données structurées exigées dans
-- le XML Factur-X (profil EN 16931) et nouvelles mentions obligatoires.

-- Adresse du client découpée : le XML exige au moins le pays, et les plateformes
-- agréées attendent code postal et ville. « address » garde la rue.
ALTER TABLE "contact" ADD COLUMN "postalCode" TEXT;
ALTER TABLE "contact" ADD COLUMN "city" TEXT;
ALTER TABLE "contact" ADD COLUMN "country" TEXT;

-- Nature de l'opération (biens, services ou mixte) : NULL = déduite du type
-- d'activité des paramètres fiscaux.
ALTER TABLE "invoice" ADD COLUMN "operationNature" TEXT;
-- Adresse de livraison, seulement quand elle diffère de l'adresse du client.
ALTER TABLE "invoice" ADD COLUMN "deliveryAddress" TEXT;
ALTER TABLE "invoice" ADD COLUMN "deliveryPostalCode" TEXT;
ALTER TABLE "invoice" ADD COLUMN "deliveryCity" TEXT;
ALTER TABLE "invoice" ADD COLUMN "deliveryCountry" TEXT;
-- Avoir : facture d'origine (référence obligatoire dans le XML).
ALTER TABLE "invoice" ADD COLUMN "creditedInvoiceId" TEXT REFERENCES "invoice"("id") ON DELETE SET NULL;

-- Avoirs existants : la facture d'origine est dans le titre (« Avoir sur la facture FAC-… »).
UPDATE "invoice" SET "creditedInvoiceId" = (
  SELECT s."id" FROM "invoice" s
  WHERE s."userId" = "invoice"."userId" AND s."type" != 'CREDIT_NOTE'
    AND ("invoice"."title" = 'Avoir sur la facture ' || s."number"
         OR "invoice"."title" LIKE 'Avoir sur la facture ' || s."number" || ' —%')
)
WHERE "type" = 'CREDIT_NOTE';
