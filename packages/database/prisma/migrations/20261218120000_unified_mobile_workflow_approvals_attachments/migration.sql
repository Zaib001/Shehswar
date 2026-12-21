-- ============================================================================
-- SHEHSWAR ONE360 — Additive Non-Destructive Migration
-- Unified Web & Mobile Two-Stage Sales Order Approval, PR Approval & Attachments
-- Zero destructive changes; preserves all existing orders, PRs, ledgers & stock.
-- ============================================================================

BEGIN;

-- 1. Sales Orders: Two-stage approval audit metadata (nullable, backward-compatible)
ALTER TABLE "sales_orders"
  ADD COLUMN IF NOT EXISTS "rm_approved_by_id" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "rm_approved_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "admin_approved_by_id" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "admin_approved_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "rejected_by_id" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "approval_stage" VARCHAR(40) DEFAULT 'PENDING_RM';

-- 2. Sales Order Approval History (immutable chronological trail)
CREATE TABLE IF NOT EXISTS "sales_order_approval_history" (
  "id" UUID NOT NULL,
  "sales_order_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "stage" VARCHAR(40) NOT NULL,
  "action" VARCHAR(40) NOT NULL,
  "from_status" VARCHAR(50),
  "to_status" VARCHAR(50) NOT NULL,
  "actor_id" VARCHAR(100),
  "actor_name" VARCHAR(150),
  "actor_role" VARCHAR(80),
  "remarks" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "sales_order_approval_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_order_approval_history_sales_order_id_fkey"
    FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "sales_order_approval_history_sales_order_id_created_at_idx"
  ON "sales_order_approval_history"("sales_order_id", "created_at");

CREATE INDEX IF NOT EXISTS "sales_order_approval_history_company_id_created_at_idx"
  ON "sales_order_approval_history"("company_id", "created_at");

-- 3. Provisional Receipts: Scheme association, approval/rejection audit & source channel
ALTER TABLE "provisional_receipts"
  ADD COLUMN IF NOT EXISTS "scheme_id" UUID,
  ADD COLUMN IF NOT EXISTS "scheme_name" VARCHAR(150),
  ADD COLUMN IF NOT EXISTS "submitted_from" VARCHAR(30) DEFAULT 'WEB',
  ADD COLUMN IF NOT EXISTS "approved_by_id" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "rejected_by_id" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "rejected_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "rejection_reason" TEXT;

-- 4. Persistent Document Attachments (PR pictures, supporting evidence, SO docs)
CREATE TABLE IF NOT EXISTS "document_attachments" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "company_id" UUID NOT NULL,
  "entity_type" VARCHAR(50) NOT NULL,
  "entity_id" UUID,
  "provisional_receipt_id" UUID,
  "file_name" VARCHAR(255) NOT NULL,
  "stored_name" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(120) NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "storage_path" TEXT NOT NULL,
  "uploaded_by_id" VARCHAR(100),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "document_attachments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "document_attachments_provisional_receipt_id_fkey"
    FOREIGN KEY ("provisional_receipt_id") REFERENCES "provisional_receipts"("id")
    ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "document_attachments_company_id_entity_type_entity_id_idx"
  ON "document_attachments"("company_id", "entity_type", "entity_id");

CREATE INDEX IF NOT EXISTS "document_attachments_provisional_receipt_id_idx"
  ON "document_attachments"("provisional_receipt_id");

COMMIT;
