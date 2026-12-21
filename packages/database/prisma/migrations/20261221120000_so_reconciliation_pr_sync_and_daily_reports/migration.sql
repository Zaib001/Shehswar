-- ============================================================================
-- SHEHSWAR ONE360 — Additive Non-Destructive Migration
-- Automatic Provisional Receipt -> Sales Officer Reconciliation Synchronization
-- & Daily Reconciliation Reporting Metadata
-- Zero destructive changes; preserves all existing PRs, ledgers & stock.
-- ============================================================================

BEGIN;

-- 1. Extend sales_officer_reconciliation_entries with permanent PR link,
--    scheme snapshot, PR status, dealer shop name & geo hierarchy attribution
ALTER TABLE "sales_officer_reconciliation_entries"
  ADD COLUMN IF NOT EXISTS "dealer_shop_name" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "scheme_id" UUID,
  ADD COLUMN IF NOT EXISTS "scheme_name" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "region_id" UUID,
  ADD COLUMN IF NOT EXISTS "zone_id" UUID,
  ADD COLUMN IF NOT EXISTS "territory_id" UUID,
  ADD COLUMN IF NOT EXISTS "pr_status" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "source_provisional_receipt_id" UUID,
  ADD COLUMN IF NOT EXISTS "reconciliation_match_status" VARCHAR(40);

-- 2. Lookup & Filter Indexes
CREATE INDEX IF NOT EXISTS "provisional_receipts_companyId_scheme_id_idx"
  ON "provisional_receipts"("companyId", "scheme_id");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_pr_status_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "pr_status");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_source_pr_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "source_provisional_receipt_id");

CREATE INDEX IF NOT EXISTS "sales_officer_reconciliation_entries_companyId_geo_idx"
  ON "sales_officer_reconciliation_entries"("companyId", "region_id", "zone_id", "territory_id");

-- 3. Partial Unique Guard: One active reconciliation entry per Provisional Receipt ID
CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_source_pr"
  ON "sales_officer_reconciliation_entries" ("companyId", "source_provisional_receipt_id")
  WHERE "source_provisional_receipt_id" IS NOT NULL AND "isDeleted" = false;

COMMIT;
