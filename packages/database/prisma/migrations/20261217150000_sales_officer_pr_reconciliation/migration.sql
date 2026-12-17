-- ============================================================================
-- SHEHSWAR ONE360 — Additive Non-Destructive Migration
-- Independent Sales Officer Payment & PR Reconciliation Ledger
-- Zero changes to existing financial, dealer, inventory, or accounting tables.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS "sales_officer_reconciliation_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "salesOfficerId" UUID NOT NULL,
    "salesOfficerName" VARCHAR(200) NOT NULL,
    "entryType" VARCHAR(30) NOT NULL,
    "entryDate" TIMESTAMPTZ(6) NOT NULL,
    "prIssueDate" TIMESTAMPTZ(6),
    "paymentMethod" VARCHAR(30),
    "bankAccountId" UUID,
    "bankName" VARCHAR(150),
    "dealerId" UUID,
    "dealerName" VARCHAR(200),
    "prNumber" VARCHAR(80),
    "referenceNumber" VARCHAR(120),
    "receivedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "prAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "runningBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "remarks" TEXT,
    "sourceType" VARCHAR(50) NOT NULL DEFAULT 'MANUAL',
    "sourceFinancialTransactionId" UUID,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "deletedAt" TIMESTAMPTZ(6),
    "deletedById" VARCHAR(100),
    "createdById" VARCHAR(100),
    "updatedById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_officer_reconciliation_entries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "sales_officer_reconciliation_audits" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "salesOfficerId" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "previousValues" JSONB,
    "newValues" JSONB,
    "reason" TEXT,
    "actorId" VARCHAR(100),
    "actorName" VARCHAR(150),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_officer_reconciliation_audits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sales_officer_reconciliation_audits_entryId_fkey"
      FOREIGN KEY ("entryId") REFERENCES "sales_officer_reconciliation_entries"("id")
      ON DELETE CASCADE ON UPDATE CASCADE
);

-- Lookup indexes
CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_organizationId_companyId_idx"
  ON "sales_officer_reconciliation_entries"("organizationId", "companyId");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_salesOfficerId_entryDate_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "salesOfficerId", "entryDate");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_entryType_isDeleted_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "entryType", "isDeleted");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_dealerId_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "dealerId");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_prNumber_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "prNumber");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_sourceFinancialTransactionId_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "sourceFinancialTransactionId");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_audits_entryId_createdAt_idx"
  ON "sales_officer_reconciliation_audits"("entryId", "createdAt");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_audits_companyId_salesOfficerId_createdAt_idx"
  ON "sales_officer_reconciliation_audits"("companyId", "salesOfficerId", "createdAt");

-- Partial unique guards for strict duplicate protection among active records
CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_pr_number"
  ON "sales_officer_reconciliation_entries" ("companyId", UPPER(TRIM("prNumber")))
  WHERE "entryType" = 'PR' AND "prNumber" IS NOT NULL AND TRIM("prNumber") <> '' AND "isDeleted" = false;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_source_ft"
  ON "sales_officer_reconciliation_entries" ("companyId", "sourceFinancialTransactionId")
  WHERE "sourceFinancialTransactionId" IS NOT NULL AND "isDeleted" = false;

CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_payment_ref"
  ON "sales_officer_reconciliation_entries" ("companyId", "salesOfficerId", COALESCE("paymentMethod", ''), UPPER(TRIM("referenceNumber")))
  WHERE "entryType" = 'PAYMENT' AND "referenceNumber" IS NOT NULL AND TRIM("referenceNumber") <> '' AND "isDeleted" = false;

COMMIT;
