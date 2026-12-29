-- Tâches par contact : date à laquelle la tâche a été cochée (affichée dans la
-- fiche contact, « Faite le … ») et index sur l'échéance pour le tableau de bord.

ALTER TABLE "task" ADD COLUMN "completedAt" TEXT;
UPDATE "task" SET "completedAt" = "updatedAt" WHERE "status" = 'DONE';
CREATE INDEX IF NOT EXISTS "task_userId_status_dueDate_idx" ON "task"("userId", "status", "dueDate");
