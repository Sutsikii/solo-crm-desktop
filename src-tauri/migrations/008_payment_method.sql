-- Livre des recettes : mode de règlement de chaque encaissement (TRANSFER,
-- CHECK, CARD, CASH, DIRECT_DEBIT, ONLINE ou OTHER). NULL = non renseigné :
-- c'est le cas des factures déjà payées avant cette version, à compléter
-- depuis le livre des recettes.
ALTER TABLE "invoice" ADD COLUMN "paymentMethod" TEXT;
CREATE INDEX IF NOT EXISTS "invoice_paidAt_idx" ON "invoice"("userId", "paidAt");
