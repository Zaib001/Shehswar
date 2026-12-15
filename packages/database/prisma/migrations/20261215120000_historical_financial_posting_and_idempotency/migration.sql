-- ============================================================================
-- SHEHSWAR ONE360 ERP
-- Non-Destructive Migration: Historical Financial Posting, Split Financial /
-- Inventory Posting States, Reversal Audit & DB Idempotency Protection
-- ============================================================================

BEGIN;

-- 1. Extend dealer_ledger_entries
ALTER TABLE "dealer_ledger_entries"
  ADD COLUMN IF NOT EXISTS "postingMode" VARCHAR(50),
  ADD COLUMN IF NOT EXISTS "migrationRef" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "isReversed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "reversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "reversedEntryId" UUID;

-- 2. Extend journal_entries
ALTER TABLE "journal_entries"
  ADD COLUMN IF NOT EXISTS "postingMode" VARCHAR(50),
  ADD COLUMN IF NOT EXISTS "migrationRef" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "isReversal" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "isReversed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "reversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "reversedEntryId" UUID;

-- 3. Extend sales_invoices with independent Financial & Inventory posting status + audit metadata
ALTER TABLE "sales_invoices"
  ADD COLUMN IF NOT EXISTS "financialPostedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "financialPostedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "financialPostingStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "financialReversalReason" TEXT,
  ADD COLUMN IF NOT EXISTS "financialReversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "financialReversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "inventoryPostedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "inventoryPostedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "inventoryPostingStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "inventoryReversalReason" TEXT,
  ADD COLUMN IF NOT EXISTS "inventoryReversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "inventoryReversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "migrationRef" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "postingAuditNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "postingInconsistent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "postingMode" VARCHAR(50);

-- 4. Extend sales_returns with independent Financial & Inventory posting status + audit metadata
ALTER TABLE "sales_returns"
  ADD COLUMN IF NOT EXISTS "createdById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "financialPostedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "financialPostedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "financialPostingStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "financialReversalReason" TEXT,
  ADD COLUMN IF NOT EXISTS "financialReversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "financialReversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "inventoryPostedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "inventoryPostedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "inventoryPostingStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "inventoryReversalReason" TEXT,
  ADD COLUMN IF NOT EXISTS "inventoryReversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "inventoryReversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "migrationRef" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "postingAuditNotes" TEXT,
  ADD COLUMN IF NOT EXISTS "postingInconsistent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "postingMode" VARCHAR(50);

-- 5. Extend stock_ledger_entries for soft-reversal linking
ALTER TABLE "stock_ledger_entries"
  ADD COLUMN IF NOT EXISTS "isReversed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "reversedAt" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "reversedById" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "reversedEntryId" UUID;

-- 6. Create DocumentPostingAudit table for immutable posting/reversal audit history
CREATE TABLE IF NOT EXISTS "document_posting_audits" (
  "id" UUID NOT NULL,
  "organizationId" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "documentType" VARCHAR(50) NOT NULL,
  "documentId" UUID NOT NULL,
  "documentNumber" VARCHAR(100) NOT NULL,
  "action" VARCHAR(60) NOT NULL,
  "postingMode" VARCHAR(50) NOT NULL DEFAULT 'NORMAL',
  "previousPostingStatus" VARCHAR(50),
  "newPostingStatus" VARCHAR(50),
  "previousFinancialStatus" VARCHAR(50),
  "newFinancialStatus" VARCHAR(50),
  "previousInventoryStatus" VARCHAR(50),
  "newInventoryStatus" VARCHAR(50),
  "actorId" VARCHAR(100),
  "actorEmail" VARCHAR(255),
  "migrationRef" VARCHAR(150),
  "reason" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "document_posting_audits_pkey" PRIMARY KEY ("id")
);

-- 7. Standard Performance & Lookup Indexes
CREATE INDEX IF NOT EXISTS "document_posting_audits_organizationId_companyId_idx" ON "document_posting_audits"("organizationId", "companyId");
CREATE INDEX IF NOT EXISTS "document_posting_audits_documentType_documentId_createdAt_idx" ON "document_posting_audits"("documentType", "documentId", "createdAt");
CREATE INDEX IF NOT EXISTS "document_posting_audits_migrationRef_idx" ON "document_posting_audits"("migrationRef");

CREATE INDEX IF NOT EXISTS "dealer_ledger_entries_dealerId_entryDate_createdAt_id_idx" ON "dealer_ledger_entries"("dealerId", "entryDate", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "dealer_ledger_entries_migrationRef_idx" ON "dealer_ledger_entries"("migrationRef");
CREATE INDEX IF NOT EXISTS "dealer_ledger_entries_isReversed_idx" ON "dealer_ledger_entries"("isReversed");

CREATE INDEX IF NOT EXISTS "journal_entries_companyId_sourceType_sourceId_idx" ON "journal_entries"("companyId", "sourceType", "sourceId");
CREATE INDEX IF NOT EXISTS "journal_entries_migrationRef_idx" ON "journal_entries"("migrationRef");

CREATE INDEX IF NOT EXISTS "sales_invoices_companyId_financialPostingStatus_idx" ON "sales_invoices"("companyId", "financialPostingStatus");
CREATE INDEX IF NOT EXISTS "sales_invoices_companyId_inventoryPostingStatus_idx" ON "sales_invoices"("companyId", "inventoryPostingStatus");
CREATE INDEX IF NOT EXISTS "sales_invoices_migrationRef_idx" ON "sales_invoices"("migrationRef");

CREATE INDEX IF NOT EXISTS "sales_returns_companyId_financialPostingStatus_idx" ON "sales_returns"("companyId", "financialPostingStatus");
CREATE INDEX IF NOT EXISTS "sales_returns_companyId_inventoryPostingStatus_idx" ON "sales_returns"("companyId", "inventoryPostingStatus");
CREATE INDEX IF NOT EXISTS "sales_returns_migrationRef_idx" ON "sales_returns"("migrationRef");

CREATE INDEX IF NOT EXISTS "stock_ledger_entries_companyId_referenceId_transactionType__idx" ON "stock_ledger_entries"("companyId", "referenceId", "transactionType", "isReversed");

-- 8. Non-Destructive Legacy Reconciliation against ACTUAL ledger, journal, and stock records
--    (Never assumes legacy postingStatus = 'POSTED' implies complete underlying records,
--     and never fabricates missing transactions; flags inconsistencies for review.)
DO $$
DECLARE
  rec RECORD;
  v_has_ledger BOOLEAN;
  v_has_journal BOOLEAN;
  v_has_stock BOOLEAN;
  v_is_ic BOOLEAN;
  v_fin_status VARCHAR(50);
  v_inv_status VARCHAR(50);
  v_inconsistent BOOLEAN;
  v_notes TEXT;
  v_mode VARCHAR(50);
BEGIN
  -- Reconcile Sales Invoices
  FOR rec IN
    SELECT * FROM "sales_invoices"
  LOOP
    v_is_ic := COALESCE(rec."notes", '') LIKE '%[INTERCOMPANY_TRANSFER]%';
    v_has_ledger := EXISTS (
      SELECT 1 FROM "dealer_ledger_entries" dle
      WHERE dle."salesInvoiceId" = rec."id" AND dle."isReversed" = false
    );
    v_has_journal := EXISTS (
      SELECT 1 FROM "journal_entries" je
      WHERE je."sourceId" = rec."id"
        AND je."sourceType" IN ('SALES_INVOICE')
        AND je."isReversed" = false
        AND je."isReversal" = false
        AND je."status" = 'POSTED'
    );
    v_has_stock := EXISTS (
      SELECT 1 FROM "stock_ledger_entries" sle
      WHERE (sle."salesInvoiceId" = rec."id" OR sle."referenceId" = rec."id"::text)
        AND sle."transactionType" = 'SALE'
        AND sle."isReversed" = false
    );

    v_fin_status := 'PENDING';
    v_inv_status := 'PENDING';
    v_inconsistent := false;
    v_notes := NULL;
    v_mode := rec."postingMode";

    IF v_has_ledger OR v_has_journal THEN
      v_fin_status := 'POSTED';
      IF v_mode IS NULL THEN v_mode := 'NORMAL'; END IF;
    END IF;

    IF v_has_stock THEN
      v_inv_status := 'POSTED';
      IF v_mode IS NULL THEN v_mode := 'NORMAL'; END IF;
    END IF;

    IF rec."isDeliveryChallan" = true THEN
      -- Delivery challans are non-financial by design
      IF rec."postingStatus" = 'POSTED' AND v_mode IS NULL THEN
        v_mode := 'NORMAL';
      END IF;
    ELSIF v_is_ic THEN
      -- Intercompany transfer invoices primarily move stock & link child purchase invoices
      IF rec."postingStatus" = 'POSTED' AND NOT v_has_stock THEN
        v_inconsistent := true;
        v_notes := 'Legacy POSTED intercompany invoice lacks SALE stock ledger movement.';
      END IF;
    ELSE
      IF rec."postingStatus" = 'POSTED' THEN
        IF NOT v_has_ledger AND NOT v_has_journal THEN
          v_inconsistent := true;
          v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED invoice lacks active dealer ledger and journal entries.';
        ELSIF NOT v_has_ledger THEN
          v_inconsistent := true;
          v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED invoice has journal entry but lacks active dealer ledger entry.';
        ELSIF NOT v_has_journal THEN
          v_inconsistent := true;
          v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED invoice has dealer ledger entry but lacks GL journal entry.';
        END IF;

        IF NOT v_has_stock THEN
          v_inconsistent := true;
          v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED invoice lacks active stock ledger SALE movement.';
        END IF;
      ELSIF rec."postingStatus" = 'DRAFT' THEN
        IF v_has_ledger OR v_has_journal OR v_has_stock THEN
          v_inconsistent := true;
          v_notes := 'Legacy DRAFT invoice already has underlying ledger, journal, or stock movements.';
        END IF;
      END IF;
    END IF;

    UPDATE "sales_invoices"
    SET
      "financialPostingStatus" = v_fin_status,
      "inventoryPostingStatus" = v_inv_status,
      "financialPostedAt" = CASE WHEN v_fin_status = 'POSTED' THEN COALESCE("financialPostedAt", "postedAt", "updatedAt") ELSE "financialPostedAt" END,
      "inventoryPostedAt" = CASE WHEN v_inv_status = 'POSTED' THEN COALESCE("inventoryPostedAt", "postedAt", "updatedAt") ELSE "inventoryPostedAt" END,
      "postingMode" = COALESCE(v_mode, "postingMode"),
      "postingInconsistent" = v_inconsistent,
      "postingAuditNotes" = v_notes
    WHERE "id" = rec."id";

    IF v_inconsistent THEN
      INSERT INTO "document_posting_audits" (
        "id", "organizationId", "companyId", "documentType", "documentId", "documentNumber",
        "action", "postingMode", "previousPostingStatus", "newPostingStatus",
        "previousFinancialStatus", "newFinancialStatus", "previousInventoryStatus", "newInventoryStatus",
        "actorId", "reason", "createdAt"
      ) VALUES (
        gen_random_uuid(), rec."organizationId", rec."companyId", 'SALES_INVOICE', rec."id", rec."invoiceNumber",
        'RECONCILIATION_FLAG', COALESCE(v_mode, 'NORMAL'), rec."postingStatus", rec."postingStatus",
        'PENDING', v_fin_status, 'PENDING', v_inv_status,
        'SYSTEM_MIGRATION', v_notes, CURRENT_TIMESTAMP
      );
    END IF;
  END LOOP;

  -- Reconcile Sales Returns
  FOR rec IN
    SELECT * FROM "sales_returns"
  LOOP
    v_has_ledger := EXISTS (
      SELECT 1 FROM "dealer_ledger_entries" dle
      WHERE dle."salesReturnId" = rec."id" AND dle."isReversed" = false
    );
    v_has_journal := EXISTS (
      SELECT 1 FROM "journal_entries" je
      WHERE je."sourceId" = rec."id"
        AND je."sourceType" IN ('SALES_RETURN')
        AND je."isReversed" = false
        AND je."isReversal" = false
        AND je."status" = 'POSTED'
    );
    v_has_stock := EXISTS (
      SELECT 1 FROM "stock_ledger_entries" sle
      WHERE (sle."salesReturnId" = rec."id" OR sle."referenceId" = rec."id"::text)
        AND sle."transactionType" = 'SALES_RETURN'
        AND sle."isReversed" = false
    );

    v_fin_status := 'PENDING';
    v_inv_status := 'PENDING';
    v_inconsistent := false;
    v_notes := NULL;
    v_mode := rec."postingMode";

    IF v_has_ledger OR v_has_journal THEN
      v_fin_status := 'POSTED';
      IF v_mode IS NULL THEN v_mode := 'NORMAL'; END IF;
    END IF;

    IF v_has_stock THEN
      v_inv_status := 'POSTED';
      IF v_mode IS NULL THEN v_mode := 'NORMAL'; END IF;
    END IF;

    IF rec."postingStatus" = 'POSTED' THEN
      IF NOT v_has_ledger AND NOT v_has_journal THEN
        v_inconsistent := true;
        v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED sales return lacks active dealer ledger credit and journal entries.';
      ELSIF v_has_ledger AND NOT v_has_journal THEN
        v_inconsistent := true;
        v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED sales return has dealer ledger credit without GL journal entry.';
      ELSIF NOT v_has_ledger AND v_has_journal THEN
        v_inconsistent := true;
        v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED sales return has GL journal entry without dealer ledger credit.';
      END IF;

      IF NOT v_has_stock THEN
        v_inconsistent := true;
        v_notes := COALESCE(v_notes || ' ', '') || 'Legacy POSTED sales return lacks active stock ledger SALES_RETURN movement.';
      END IF;
    ELSIF rec."postingStatus" = 'DRAFT' THEN
      IF v_has_ledger OR v_has_journal OR v_has_stock THEN
        v_inconsistent := true;
        v_notes := 'Legacy DRAFT sales return already has underlying ledger, journal, or stock movements.';
      END IF;
    END IF;

    UPDATE "sales_returns"
    SET
      "financialPostingStatus" = v_fin_status,
      "inventoryPostingStatus" = v_inv_status,
      "financialPostedAt" = CASE WHEN v_fin_status = 'POSTED' THEN COALESCE("financialPostedAt", "postedAt", "updatedAt") ELSE "financialPostedAt" END,
      "inventoryPostedAt" = CASE WHEN v_inv_status = 'POSTED' THEN COALESCE("inventoryPostedAt", "postedAt", "updatedAt") ELSE "inventoryPostedAt" END,
      "postingMode" = COALESCE(v_mode, "postingMode"),
      "postingInconsistent" = v_inconsistent,
      "postingAuditNotes" = v_notes
    WHERE "id" = rec."id";

    IF v_inconsistent THEN
      INSERT INTO "document_posting_audits" (
        "id", "organizationId", "companyId", "documentType", "documentId", "documentNumber",
        "action", "postingMode", "previousPostingStatus", "newPostingStatus",
        "previousFinancialStatus", "newFinancialStatus", "previousInventoryStatus", "newInventoryStatus",
        "actorId", "reason", "createdAt"
      ) VALUES (
        gen_random_uuid(), rec."organizationId", rec."companyId", 'SALES_RETURN', rec."id", rec."voucherNumber",
        'RECONCILIATION_FLAG', COALESCE(v_mode, 'NORMAL'), rec."postingStatus", rec."postingStatus",
        'PENDING', v_fin_status, 'PENDING', v_inv_status,
        'SYSTEM_MIGRATION', v_notes, CURRENT_TIMESTAMP
      );
    END IF;
  END LOOP;
END $$;

-- 9. Blocking Partial Unique Indexes for Duplicate Posting Protection
--    Inspects existing records first; preserves all existing records and raises
--    a blocking exception (rolling back the transaction) if duplicates exist.
DO $$
DECLARE
  v_dup_inv    INT := 0;
  v_dup_ret    INT := 0;
  v_dup_pmt    INT := 0;
  v_dup_je     INT := 0;
  v_sample_inv TEXT := '';
  v_sample_ret TEXT := '';
  v_sample_pmt TEXT := '';
  v_sample_je  TEXT := '';
BEGIN
  SELECT COUNT(*), COALESCE(STRING_AGG(sub."salesInvoiceId"::text || ' (cnt=' || sub.cnt || ')', ', '), '')
  INTO v_dup_inv, v_sample_inv
  FROM (
    SELECT "companyId", "salesInvoiceId", COUNT(*) AS cnt
    FROM "dealer_ledger_entries"
    WHERE "salesInvoiceId" IS NOT NULL AND "entryType" = 'SALE_INVOICE' AND "isReversed" = false
    GROUP BY "companyId", "salesInvoiceId" HAVING COUNT(*) > 1
    LIMIT 10
  ) sub;

  IF v_dup_inv = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_dealer_ledger_active_sale_invoice"
      ON "dealer_ledger_entries" ("companyId", "salesInvoiceId")
      WHERE "salesInvoiceId" IS NOT NULL AND "entryType" = 'SALE_INVOICE' AND "isReversed" = false;
  ELSE
    RAISE EXCEPTION 'BLOCKING IDEMPOTENCY ERROR: Cannot create unique index uq_dealer_ledger_active_sale_invoice because % duplicate active SALE_INVOICE group(s) exist in dealer_ledger_entries (sample keys: %). All existing records are preserved; resolve duplicates manually before retrying.',
      v_dup_inv, v_sample_inv;
  END IF;

  SELECT COUNT(*), COALESCE(STRING_AGG(sub."salesReturnId"::text || ' (cnt=' || sub.cnt || ')', ', '), '')
  INTO v_dup_ret, v_sample_ret
  FROM (
    SELECT "companyId", "salesReturnId", COUNT(*) AS cnt
    FROM "dealer_ledger_entries"
    WHERE "salesReturnId" IS NOT NULL AND "entryType" = 'SALES_RETURN' AND "isReversed" = false
    GROUP BY "companyId", "salesReturnId" HAVING COUNT(*) > 1
    LIMIT 10
  ) sub;

  IF v_dup_ret = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_dealer_ledger_active_sales_return"
      ON "dealer_ledger_entries" ("companyId", "salesReturnId")
      WHERE "salesReturnId" IS NOT NULL AND "entryType" = 'SALES_RETURN' AND "isReversed" = false;
  ELSE
    RAISE EXCEPTION 'BLOCKING IDEMPOTENCY ERROR: Cannot create unique index uq_dealer_ledger_active_sales_return because % duplicate active SALES_RETURN group(s) exist in dealer_ledger_entries (sample keys: %). All existing records are preserved; resolve duplicates manually before retrying.',
      v_dup_ret, v_sample_ret;
  END IF;

  SELECT COUNT(*), COALESCE(STRING_AGG(sub."dealerPaymentId"::text || ' (cnt=' || sub.cnt || ')', ', '), '')
  INTO v_dup_pmt, v_sample_pmt
  FROM (
    SELECT "companyId", "dealerPaymentId", COUNT(*) AS cnt
    FROM "dealer_ledger_entries"
    WHERE "dealerPaymentId" IS NOT NULL AND "entryType" = 'PAYMENT_RECEIPT' AND "isReversed" = false
    GROUP BY "companyId", "dealerPaymentId" HAVING COUNT(*) > 1
    LIMIT 10
  ) sub;

  IF v_dup_pmt = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_dealer_ledger_active_payment"
      ON "dealer_ledger_entries" ("companyId", "dealerPaymentId")
      WHERE "dealerPaymentId" IS NOT NULL AND "entryType" = 'PAYMENT_RECEIPT' AND "isReversed" = false;
  ELSE
    RAISE EXCEPTION 'BLOCKING IDEMPOTENCY ERROR: Cannot create unique index uq_dealer_ledger_active_payment because % duplicate active PAYMENT_RECEIPT group(s) exist in dealer_ledger_entries (sample keys: %). All existing records are preserved; resolve duplicates manually before retrying.',
      v_dup_pmt, v_sample_pmt;
  END IF;

  SELECT COUNT(*), COALESCE(STRING_AGG(sub."sourceType" || ':' || sub."sourceId"::text || ' (cnt=' || sub.cnt || ')', ', '), '')
  INTO v_dup_je, v_sample_je
  FROM (
    SELECT "companyId", "sourceType", "sourceId", COUNT(*) AS cnt
    FROM "journal_entries"
    WHERE "sourceId" IS NOT NULL
      AND "sourceType" IN ('SALES_INVOICE', 'SALES_RETURN', 'PURCHASE_INVOICE', 'VENDOR_PAYMENT', 'DEALER_PAYMENT', 'PAYMENT_RECEIPT')
      AND "isReversed" = false
      AND "isReversal" = false
      AND "status" = 'POSTED'
      AND COALESCE("referenceNumber", '') NOT LIKE 'REV-%'
    GROUP BY "companyId", "sourceType", "sourceId" HAVING COUNT(*) > 1
    LIMIT 10
  ) sub;

  IF v_dup_je = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_journal_entry_active_source"
      ON "journal_entries" ("companyId", "sourceType", "sourceId")
      WHERE "sourceId" IS NOT NULL
        AND "sourceType" IN ('SALES_INVOICE', 'SALES_RETURN', 'PURCHASE_INVOICE', 'VENDOR_PAYMENT', 'DEALER_PAYMENT', 'PAYMENT_RECEIPT')
        AND "isReversed" = false
        AND "isReversal" = false
        AND "status" = 'POSTED'
        AND COALESCE("referenceNumber", '') NOT LIKE 'REV-%';
  ELSE
    RAISE EXCEPTION 'BLOCKING IDEMPOTENCY ERROR: Cannot create unique index uq_journal_entry_active_source because % duplicate active journal group(s) exist in journal_entries (sample keys: %). All existing records are preserved; resolve duplicates manually before retrying.',
      v_dup_je, v_sample_je;
  END IF;
END $$;

COMMIT;
