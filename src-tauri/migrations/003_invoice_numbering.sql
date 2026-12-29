-- Numérotation des factures : numéro provisoire pour les brouillons, numéro
-- définitif (FAC-AAAA-NNNN / AV-AAAA-NNNN) attribué à l'émission, puis figé.
-- Voir src/numbering.rs.

-- Les brouillons existants n'ont jamais été émis : ils reçoivent un numéro
-- provisoire, ce qui libère leur ancien numéro et évite tout trou à leur suppression.
UPDATE "invoice"
SET "number" = 'BROUILLON-' || upper(substr("id", 2, 8))
WHERE "status" = 'DRAFT' AND "number" NOT LIKE 'BROUILLON-%';

-- Un numéro définitif ne change plus (hors brouillon : un brouillon restauré
-- d'une ancienne sauvegarde reçoit son numéro provisoire à l'enregistrement).
CREATE TRIGGER IF NOT EXISTS "invoice_number_frozen"
BEFORE UPDATE OF "number" ON "invoice"
WHEN OLD."status" != 'DRAFT' AND OLD."number" NOT LIKE 'BROUILLON-%' AND NEW."number" IS NOT OLD."number"
BEGIN
  SELECT RAISE(ABORT, 'Numéro de facture définitif : il ne peut plus être modifié');
END;

-- Une facture émise ne repasse pas en brouillon.
CREATE TRIGGER IF NOT EXISTS "invoice_no_back_to_draft"
BEFORE UPDATE OF "status" ON "invoice"
WHEN NEW."status" = 'DRAFT' AND OLD."status" != 'DRAFT'
BEGIN
  SELECT RAISE(ABORT, 'Une facture émise ne peut pas repasser en brouillon');
END;
