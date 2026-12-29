-- Tableau d'idées (board.rs) : projets perso ou client, colonnes et cartes.
-- Les colonnes de départ sont créées à la première ouverture du tableau.
CREATE TABLE IF NOT EXISTS "board_project" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  -- Nom de couleur (COLORS dans board.rs, PROJECT_COLORS dans src/lib/board.ts)
  "color" TEXT NOT NULL,
  -- PERSONAL ou CLIENT (relié à une fiche contact)
  "kind" TEXT NOT NULL,
  -- Contact supprimé : le projet et ses cartes restent
  "contactId" TEXT REFERENCES "contact"("id") ON DELETE SET NULL,
  "archivedAt" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "board_project_contactId_idx" ON "board_project"("contactId");

CREATE TABLE IF NOT EXISTS "board_column" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  -- Cartes terminées : une date passée n'y est plus « en retard »
  "isDone" INTEGER NOT NULL DEFAULT 0,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "board_card" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  -- LOW, NORMAL ou HIGH
  "priority" TEXT NOT NULL DEFAULT 'NORMAL',
  "dueDate" TEXT,
  -- JSON : [{ "text": "…", "done": false }]
  "checklist" TEXT NOT NULL DEFAULT '[]',
  "position" INTEGER NOT NULL,
  "archivedAt" TEXT,
  "columnId" TEXT NOT NULL REFERENCES "board_column"("id"),
  "projectId" TEXT REFERENCES "board_project"("id") ON DELETE SET NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "board_card_columnId_idx" ON "board_card"("columnId", "position");
CREATE INDEX IF NOT EXISTS "board_card_projectId_idx" ON "board_card"("projectId");
