-- Clients étrangers et facturation avec TVA (vat.rs).

-- N° de TVA intracommunautaire du client : obligatoire pour l'autoliquidation
-- et les livraisons intracommunautaires.
ALTER TABLE "contact" ADD COLUMN "vatNumber" TEXT;

-- Date à partir de laquelle l'entreprise facture la TVA (« AAAA-MM-JJ »).
-- NULL = franchise en base, le régime par défaut.
ALTER TABLE "company_settings" ADD COLUMN "vatSince" TEXT;
-- Taux proposé sur les nouvelles lignes (20 % si vide).
ALTER TABLE "company_settings" ADD COLUMN "defaultVatRate" REAL;
-- Option pour le paiement de la TVA d'après les débits (mention obligatoire).
ALTER TABLE "company_settings" ADD COLUMN "vatOnDebits" INTEGER NOT NULL DEFAULT 0;

-- Régime de TVA du document : FRANCHISE, DOMESTIC, REVERSE_CHARGE,
-- INTRA_EU_GOODS, EXPORT ou OUTSIDE_SCOPE. NULL = document antérieur à cette
-- version, dont "vatMention" dit s'il porte la mention de franchise.
ALTER TABLE "invoice" ADD COLUMN "vatTreatment" TEXT;
ALTER TABLE "quote" ADD COLUMN "vatTreatment" TEXT;
-- Taux de la ligne, seulement quand le document est en DOMESTIC.
ALTER TABLE "invoice_line" ADD COLUMN "vatRate" REAL;
ALTER TABLE "quote_line" ADD COLUMN "vatRate" REAL;

-- Factures récurrentes : régime choisi à la main, NULL = régime habituel du
-- client recalculé à chaque facture. Taux de la ligne, NULL = taux par défaut.
ALTER TABLE "recurring_invoice" ADD COLUMN "vatTreatment" TEXT;
ALTER TABLE "recurring_invoice_line" ADD COLUMN "vatRate" REAL;
