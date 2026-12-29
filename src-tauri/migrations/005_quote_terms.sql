-- Devis complets : mentions légales (validité, TVA, conditions de paiement,
-- délai d'exécution, conditions particulières), dates du cycle de vie
-- (envoi, acceptation, refus), relances et statut « Expiré ». Paramètres par
-- défaut des devis dans les paramètres de l'entreprise.

ALTER TABLE "quote" ADD COLUMN "validUntil" TEXT;
ALTER TABLE "quote" ADD COLUMN "vatMention" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "quote" ADD COLUMN "paymentTerms" TEXT;
ALTER TABLE "quote" ADD COLUMN "executionDelay" TEXT;
ALTER TABLE "quote" ADD COLUMN "notes" TEXT;
ALTER TABLE "quote" ADD COLUMN "sentAt" TEXT;
ALTER TABLE "quote" ADD COLUMN "acceptedAt" TEXT;
ALTER TABLE "quote" ADD COLUMN "rejectedAt" TEXT;
ALTER TABLE "quote" ADD COLUMN "reminderCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "quote" ADD COLUMN "lastReminderAt" TEXT;

ALTER TABLE "company_settings" ADD COLUMN "quoteValidityDays" REAL;
ALTER TABLE "company_settings" ADD COLUMN "quotePaymentTerms" TEXT;

-- Les brouillons reçoivent une validité de 30 jours (à partir de leur date
-- d'émission, au plus tôt aujourd'hui). Les devis déjà envoyés n'en avaient
-- pas sur leur PDF : ils restent sans date de validité et n'expirent pas.
UPDATE "quote"
SET "validUntil" = max(date(substr("issuedAt", 1, 10), '+30 days'), date('now', '+30 days')) || 'T00:00:00.000Z'
WHERE "status" = 'DRAFT';

-- Franchise en base de TVA : mention cochée quand l'entreprise n'a pas de numéro de TVA.
UPDATE "quote"
SET "vatMention" = CASE WHEN EXISTS (
  SELECT 1 FROM "company_settings" c WHERE c."userId" = "quote"."userId" AND coalesce(c."vatNumber", '') != ''
) THEN 0 ELSE 1 END;

