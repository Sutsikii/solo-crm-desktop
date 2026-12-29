-- Suivi fiscal : options de la déclaration URSSAF.
-- versementLiberatoire : option pour le versement libératoire de l'impôt sur
-- le revenu (1 % vente, 1,7 % services BIC, 2,2 % BNC), payé avec les cotisations.
-- artisan : activité artisanale (CFP à 0,3 % au lieu de 0,1 % pour un commerçant).
ALTER TABLE "fiscal_settings" ADD COLUMN "versementLiberatoire" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "fiscal_settings" ADD COLUMN "artisan" INTEGER NOT NULL DEFAULT 0;
