-- Schéma SQLite du CRM : reprise 1:1 du schéma Prisma (prisma/schema.prisma de
-- l'app web). Mêmes noms de tables et de colonnes (camelCase), pour que la
-- sauvegarde JSON (admin > Base de données) reste compatible dans les deux sens.
--
-- Conventions : identifiants TEXT, dates en TEXT ISO-8601 UTC
-- (« 2026-12-14T10:00:00.000Z », triables comme du texte), montants en REAL
-- arrondis au centime, booléens en INTEGER 0/1, JSON en TEXT.

CREATE TABLE IF NOT EXISTS "user" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER NOT NULL DEFAULT 0,
  "image" TEXT,
  "role" TEXT NOT NULL DEFAULT 'USER',
  "plan" TEXT NOT NULL DEFAULT 'FREE',
  "stripeCustomerId" TEXT,
  "stripeSubscriptionId" TEXT,
  "subscriptionStatus" TEXT,
  "billingInterval" TEXT,
  "currentPeriodEnd" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "verification" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "createdAt" TEXT,
  "updatedAt" TEXT
);

CREATE TABLE IF NOT EXISTS "session" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "account" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TEXT,
  "refreshTokenExpiresAt" TEXT,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "company_settings" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT,
  "legalForm" TEXT,
  "siret" TEXT,
  "vatNumber" TEXT,
  "address" TEXT,
  "postalCode" TEXT,
  "city" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "website" TEXT,
  "defaultDepositRate" REAL,
  "iban" TEXT,
  "bic" TEXT,
  "bankName" TEXT,
  "userId" TEXT NOT NULL UNIQUE REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "fiscal_settings" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "declarationFrequency" TEXT NOT NULL DEFAULT 'MONTHLY',
  "cotisationRate" REAL NOT NULL,
  "activityType" TEXT NOT NULL DEFAULT 'SERVICES',
  "userId" TEXT NOT NULL UNIQUE REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "contact" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "type" TEXT NOT NULL DEFAULT 'INDIVIDUAL',
  "firstName" TEXT,
  "lastName" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "company" TEXT,
  "address" TEXT,
  "notes" TEXT,
  "status" TEXT NOT NULL DEFAULT 'LEAD',
  "code" TEXT,
  "siren" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  UNIQUE ("userId", "code")
);
CREATE INDEX IF NOT EXISTS "contact_userId_idx" ON "contact"("userId");

CREATE TABLE IF NOT EXISTS "product" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "price" REAL NOT NULL,
  "billingType" TEXT NOT NULL DEFAULT 'ONE_TIME',
  "recurringInterval" TEXT,
  "depositEnabled" INTEGER NOT NULL DEFAULT 0,
  "depositType" TEXT,
  "depositValue" REAL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "product_userId_idx" ON "product"("userId");

CREATE TABLE IF NOT EXISTS "contact_event" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "type" TEXT NOT NULL,
  "content" TEXT,
  "fromStatus" TEXT,
  "toStatus" TEXT,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "contact_event_contactId_idx" ON "contact_event"("contactId");

CREATE TABLE IF NOT EXISTS "contact_document" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "contentType" TEXT NOT NULL,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "contact_document_contactId_idx" ON "contact_document"("contactId");

CREATE TABLE IF NOT EXISTS "task" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "status" TEXT NOT NULL DEFAULT 'TODO',
  "dueDate" TEXT,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "task_contactId_idx" ON "task"("contactId");
CREATE INDEX IF NOT EXISTS "task_userId_idx" ON "task"("userId");

CREATE TABLE IF NOT EXISTS "quote" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "number" TEXT NOT NULL,
  "title" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "issuedAt" TEXT NOT NULL,
  "dailyRate" REAL,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_contactId_idx" ON "quote"("contactId");
CREATE INDEX IF NOT EXISTS "quote_userId_idx" ON "quote"("userId");

CREATE TABLE IF NOT EXISTS "quote_line" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "label" TEXT NOT NULL,
  "unitPrice" REAL NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "productId" TEXT REFERENCES "product"("id") ON DELETE SET NULL,
  "quoteId" TEXT NOT NULL REFERENCES "quote"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "quote_line_quoteId_idx" ON "quote_line"("quoteId");

CREATE TABLE IF NOT EXISTS "invoice" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "number" TEXT NOT NULL,
  "title" TEXT,
  "type" TEXT NOT NULL DEFAULT 'STANDARD',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "issuedAt" TEXT NOT NULL,
  "dueDate" TEXT,
  "paidAt" TEXT,
  "vatMention" INTEGER NOT NULL DEFAULT 0,
  "reminderCount" INTEGER DEFAULT 0,
  "lastReminderAt" TEXT,
  "quoteId" TEXT REFERENCES "quote"("id") ON DELETE SET NULL,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  UNIQUE ("number", "userId")
);
CREATE INDEX IF NOT EXISTS "invoice_contactId_idx" ON "invoice"("contactId");
CREATE INDEX IF NOT EXISTS "invoice_userId_idx" ON "invoice"("userId");
CREATE INDEX IF NOT EXISTS "invoice_quoteId_idx" ON "invoice"("quoteId");

CREATE TABLE IF NOT EXISTS "invoice_line" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "label" TEXT NOT NULL,
  "unitPrice" REAL NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 1,
  "productId" TEXT REFERENCES "product"("id") ON DELETE SET NULL,
  "invoiceId" TEXT NOT NULL REFERENCES "invoice"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "invoice_line_invoiceId_idx" ON "invoice_line"("invoiceId");

CREATE TABLE IF NOT EXISTS "specification" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  "content" TEXT,
  "markdown" TEXT NOT NULL DEFAULT '',
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "quoteId" TEXT REFERENCES "quote"("id") ON DELETE SET NULL,
  "invoiceId" TEXT REFERENCES "invoice"("id") ON DELETE SET NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "specification_contactId_idx" ON "specification"("contactId");
CREATE INDEX IF NOT EXISTS "specification_quoteId_idx" ON "specification"("quoteId");
CREATE INDEX IF NOT EXISTS "specification_invoiceId_idx" ON "specification"("invoiceId");
CREATE INDEX IF NOT EXISTS "specification_userId_idx" ON "specification"("userId");

CREATE TABLE IF NOT EXISTS "email_log" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "kind" TEXT NOT NULL,
  "to" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "html" TEXT NOT NULL,
  "body" TEXT,
  "status" TEXT NOT NULL,
  "error" TEXT,
  "messageId" TEXT,
  "contactId" TEXT REFERENCES "contact"("id") ON DELETE SET NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "email_log_userId_idx" ON "email_log"("userId");
CREATE INDEX IF NOT EXISTS "email_log_contactId_idx" ON "email_log"("contactId");

CREATE TABLE IF NOT EXISTS "received_email" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "messageId" TEXT NOT NULL,
  "threadId" TEXT,
  "fromName" TEXT,
  "fromEmail" TEXT NOT NULL,
  "to" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "text" TEXT,
  "html" TEXT,
  "attachments" TEXT NOT NULL DEFAULT '[]',
  "receivedAt" TEXT NOT NULL,
  "contactId" TEXT NOT NULL REFERENCES "contact"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  UNIQUE ("contactId", "messageId")
);
CREATE INDEX IF NOT EXISTS "received_email_userId_idx" ON "received_email"("userId");
CREATE INDEX IF NOT EXISTS "received_email_messageId_idx" ON "received_email"("messageId");

CREATE TABLE IF NOT EXISTS "calendar_reminder" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "date" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "calendar_reminder_userId_idx" ON "calendar_reminder"("userId");

CREATE TABLE IF NOT EXISTS "revenue_entry" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "activityDate" TEXT NOT NULL,
  "paymentDate" TEXT,
  "description" TEXT,
  "amount" REAL NOT NULL,
  "isPaid" INTEGER NOT NULL DEFAULT 0,
  "contactId" TEXT REFERENCES "contact"("id") ON DELETE SET NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "revenue_entry_userId_idx" ON "revenue_entry"("userId");
