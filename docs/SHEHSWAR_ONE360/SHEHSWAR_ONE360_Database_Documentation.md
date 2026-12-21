# SHEHSWAR ONE360 — Complete Database Documentation

> **Reference Commit:** `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`  
> **Schema Source:** `packages/database/prisma/schema.prisma`  
> **Inventory:** **127 Prisma Models (PostgreSQL Tables)** · **1 Enum** · **4 Versioned SQL Migrations**  
> **Database Engine:** PostgreSQL 16+ (`shehswar_one360`) managed via Prisma ORM `5.20.0`

---

## Table of Contents

1. [Database Architecture & Design Standards](#1-database-architecture--design-standards)
2. [Domain Entity-Relationship Diagrams](#2-domain-entity-relationship-diagrams)
   - [2.1 Platform, Auth, RBAC & Multi-Company Hierarchy](#21-platform-auth-rbac--multi-company-hierarchy)
   - [2.2 Market Hierarchy, Dealers & Credit Control](#22-market-hierarchy-dealers--credit-control)
   - [2.3 Products, Costing, Warehouses, Batches & Inventory](#23-products-costing-warehouses-batches--inventory)
   - [2.4 Sales Orders, Approvals, Invoices, Returns & Dealer Ledger](#24-sales-orders-approvals-invoices-returns--dealer-ledger)
   - [2.5 Finance, GL, Provisional Receipts, Attachments & SO Reconciliation](#25-finance-gl-provisional-receipts-attachments--so-reconciliation)
   - [2.6 Procurement & Vendor Lifecycle](#26-procurement--vendor-lifecycle)
3. [Financial Data Dependencies & Idempotency Partial Unique Indexes](#3-financial-data-dependencies--idempotency-partial-unique-indexes)
4. [Complete Migration History](#4-complete-migration-history)
5. [Data Integrity & Preservation Rules](#5-data-integrity--preservation-rules)
6. [Database Enums](#6-database-enums)
7. [Complete Model & Table Catalog (All 127 Tables)](#7-complete-model--table-catalog-all-127-tables)
   - [1. Platform, Auth, RBAC, Governance & Attachments (24 tables)](#1-platform-auth-rbac-governance-attachments)
   - [2. Geographical Market Hierarchy, Dealers, Credit, Employees & Fleet (18 tables)](#2-geographical-market-hierarchy-dealers-credit-employees-fleet)
   - [3. Master Data, Costing, Production, Warehouses, Stock & Intercompany (26 tables)](#3-master-data-costing-production-warehouses-stock-intercompany)
   - [4. Commercial Pricing, Schemes & Rate Lists (7 tables)](#4-commercial-pricing-schemes-rate-lists)
   - [5. Sales Orders, Approvals, Invoices, Returns & Dealer Ledger (8 tables)](#5-sales-orders-approvals-invoices-returns-dealer-ledger)
   - [6. Finance, GL, Provisional Receipts, Expenses & SO Reconciliation (15 tables)](#6-finance-gl-provisional-receipts-expenses-so-reconciliation)
   - [7. Procurement, Vendors, Purchasing & GRN (19 tables)](#7-procurement-vendors-purchasing-grn)
   - [8. Supporting & Auxiliary Operational Tables (10 tables)](#8-supporting-auxiliary-operational-tables)

---

## 1. Database Architecture & Design Standards

- **Primary Keys:** UUID (`@db.Uuid`), generated via time-ordered **UUIDv7** in application services for B-Tree index locality and deterministic tie-breaking.
- **Monetary & Quantity Precision:** Exact fixed-point PostgreSQL numerics (`DECIMAL(18,2)` for currency, `DECIMAL(18,4)` for stock/unit rates) — zero floating-point drift.
- **Multi-Company Partitioning:** Every operational table stores `organizationId` and `companyId` with composite indexes (`(companyId, ...)`), enforcing strict company isolation.
- **Timestamps:** Timezone-aware `TIMESTAMPTZ(6)` (`createdAt`, `updatedAt`, `deletedAt`, posting timestamps).
- **Soft Deletes & Soft Reversals:** Master records use `deletedAt` / `isActive`; posted ledger, journal, and stock entries use immutable soft-reversal links (`isReversed`, `reversedAt`, `reversedById`, `reversedEntryId`) rather than physical row deletion.

---

## 2. Domain Entity-Relationship Diagrams

### 2.1 Platform, Auth, RBAC & Multi-Company Hierarchy

```mermaid
erDiagram
    PlatformTenant ||--o{ Organization : owns
    Organization ||--o{ Company : contains
    Company ||--o{ Company : parent_of
    Company ||--o{ Plant : operates
    Company ||--o{ Branch : operates
    Company ||--o{ Department : has
    Company ||--o{ User : employs
    User ||--o{ UserSession : holds
    User ||--o{ UserRole : assigned
    Role ||--o{ UserRole : granted_to
    Role ||--o{ RolePermission : includes
    Permission ||--o{ RolePermission : defines
    Company ||--o{ AuditLog : records
    Company ||--o{ DocumentSequence : sequences
```

### 2.2 Market Hierarchy, Dealers & Credit Control

```mermaid
erDiagram
    Company ||--o{ Region : defines
    Region ||--o{ Zone : contains
    Zone ||--o{ Territory : contains
    Territory ||--o{ Dealer : covers
    User ||--o{ UserMarketAssignment : scoped_by
    User ||--o{ SalesOfficerDealerAssignment : manages
    Dealer ||--o{ SalesOfficerDealerAssignment : assigned_to
    Company ||--o{ CreditLimit : enforces
    SalesOrder ||--o{ CreditOverrideRequest : requests
    Company ||--o{ SalesTarget : tracks
```

### 2.3 Products, Costing, Warehouses, Batches & Inventory

```mermaid
erDiagram
    Company ||--o{ Warehouse : owns
    Warehouse ||--o{ WarehouseLocation : contains
    Warehouse ||--o{ WarehouseStock : tracks
    FinishedProduct ||--o{ FormulaBom : formulated_by
    FormulaBom ||--o{ FormulaBomItem : requires
    FinishedProduct ||--o{ FinishedProductBatch : produced_in
    Warehouse ||--o{ StockLedgerEntry : logs
    FinishedProduct ||--o{ RateListItem : priced_in
    RateList ||--o{ RateListVersion : versioned_as
    RateListVersion ||--o{ RateListItem : contains
    PricingScheme ||--o{ RateList : links
```

### 2.4 Sales Orders, Approvals, Invoices, Returns & Dealer Ledger

```mermaid
erDiagram
    Dealer ||--o{ SalesOrder : places
    SalesOrder ||--o{ SalesOrderItem : contains
    SalesOrder ||--o{ SalesOrderApprovalHistory : audited_by
    SalesOrder ||--o{ SalesInvoice : converts_to
    SalesInvoice ||--o{ SalesInvoiceItem : lines
    Dealer ||--o{ SalesReturn : submits
    SalesReturn ||--o{ SalesReturnItem : lines
    Dealer ||--o{ DealerLedgerEntry : posts_to
    SalesInvoice ||--o{ DealerLedgerEntry : debits
    SalesReturn ||--o{ DealerLedgerEntry : credits
    DealerPayment ||--o{ DealerLedgerEntry : credits
```

### 2.5 Finance, GL, Provisional Receipts, Attachments & SO Reconciliation

```mermaid
erDiagram
    Company ||--o{ Account : chart_of_accounts
    Company ||--o{ JournalEntry : posts
    JournalEntry ||--o{ JournalLine : balances
    Account ||--o{ JournalLine : booked_to
    Dealer ||--o{ ProvisionalReceipt : submits
    ProvisionalReceipt ||--o{ ProvisionalReceiptProduct : lines
    ProvisionalReceipt ||--o{ ProvisionalReceiptAllocation : allocates
    ProvisionalReceipt ||--o{ DocumentAttachment : supported_by
    Company ||--o{ SalesOfficerReconciliationEntry : tracks_independently
    SalesOfficerReconciliationEntry ||--o{ SalesOfficerReconciliationAudit : audited_by
```

### 2.6 Procurement & Vendor Lifecycle

```mermaid
erDiagram
    Company ||--o{ Vendor : registers
    Company ||--o{ PurchaseRequisition : initiates
    PurchaseRequisition ||--o{ Rfq : solicits
    Rfq ||--o{ Quotation : receives
    Vendor ||--o{ PurchaseOrder : fulfills
    PurchaseOrder ||--o{ GoodsReceipt : delivers_to
    Vendor ||--o{ PurchaseInvoice : bills
    Vendor ||--o{ VendorLedgerEntry : tracks
    Vendor ||--o{ VendorPayment : paid_via
```

---

## 3. Financial Data Dependencies & Idempotency Partial Unique Indexes

PostgreSQL partial unique indexes created by the additive migrations enforce financial and reconciliation idempotency at the database engine level (blocking duplicates while permitting reversed or soft-deleted history):

| Partial Unique Index | Table | Columns | Active Filter Predicate | Protection Guarantee |
| :--- | :--- | :--- | :--- | :--- |
| `uq_dealer_ledger_active_sale_invoice` | `dealer_ledger_entries` | `("companyId", "salesInvoiceId")` | `salesInvoiceId IS NOT NULL AND entryType = 'SALE_INVOICE' AND isReversed = false` | Prevents posting the same Sales Invoice twice into a Dealer Ledger |
| `uq_dealer_ledger_active_sales_return` | `dealer_ledger_entries` | `("companyId", "salesReturnId")` | `salesReturnId IS NOT NULL AND entryType = 'SALES_RETURN' AND isReversed = false` | Prevents crediting the same Sales Return twice |
| `uq_dealer_ledger_active_payment` | `dealer_ledger_entries` | `("companyId", "dealerPaymentId")` | `dealerPaymentId IS NOT NULL AND entryType = 'PAYMENT_RECEIPT' AND isReversed = false` | Prevents posting the same Dealer Payment twice |
| `uq_journal_entry_active_source` | `journal_entries` | `("companyId", "sourceType", "sourceId")` | `sourceId IS NOT NULL AND sourceType IN (...) AND isReversed = false AND isReversal = false AND status = 'POSTED' AND referenceNumber NOT LIKE 'REV-%'` | Prevents duplicate active GL Journal Entries for the same financial source document |
| `uq_so_recon_active_pr_number` | `sales_officer_reconciliation_entries` | `("companyId", UPPER(TRIM("prNumber")))` | `entryType = 'PR' AND prNumber IS NOT NULL AND TRIM(prNumber) <> '' AND isDeleted = false` | Prevents duplicate active PR numbers in SO Reconciliation |
| `uq_so_recon_active_source_ft` | `sales_officer_reconciliation_entries` | `("companyId", "sourceFinancialTransactionId")` | `sourceFinancialTransactionId IS NOT NULL AND isDeleted = false` | Prevents mirroring the same Cash/Bank Officer Remittance voucher twice |
| `uq_so_recon_active_payment_ref` | `sales_officer_reconciliation_entries` | `("companyId", "salesOfficerId", COALESCE("paymentMethod",''), UPPER(TRIM("referenceNumber")))` | `entryType = 'PAYMENT' AND referenceNumber IS NOT NULL AND TRIM(referenceNumber) <> '' AND isDeleted = false` | Prevents duplicate payment reference numbers per Sales Officer |

---

## 4. Complete Migration History

All migrations reside in `packages/database/prisma/migrations/` and are applied exclusively via `prisma migrate deploy` (never `prisma db push` on production):

| # | Migration Folder | Scope & Summary | Transactional & Safety Design |
| :--- | :--- | :--- | :--- |
| 1 | `20260101000000_baseline` | Complete initial ERP schema baseline (122 core tables, enums, FKs, indexes) | Verified 100% (all tables, columns, enums) by `deploy-migrate-gate.cjs` before marking applied on legacy DBs |
| 2 | `20261215120000_historical_financial_posting_and_idempotency` | Independent `financialPostingStatus` & `inventoryPostingStatus` on `sales_invoices` & `sales_returns`; soft-reversal columns on ledger/journal/stock; `document_posting_audits`; non-destructive legacy reconciliation; 4 blocking partial unique idempotency indexes | Wrapped in `BEGIN; ... COMMIT;`; raises blocking exception on duplicate data rather than silently skipping index creation |
| 3 | `20261217150000_sales_officer_pr_reconciliation` | Adds isolated `sales_officer_reconciliation_entries` and `sales_officer_reconciliation_audits` tables + 3 partial unique indexes | Wrapped in `BEGIN; ... COMMIT;`; zero changes to any existing ERP financial table |
| 4 | `20261218120000_unified_mobile_workflow_approvals_attachments` | Adds two-stage approval metadata columns on `sales_orders`, `sales_order_approval_history` table, scheme/approval/rejection/channel columns on `provisional_receipts`, and `document_attachments` table | Wrapped in `BEGIN; ... COMMIT;`; strictly additive nullable columns with safe defaults; zero destructive DDL |

---

## 5. Data Integrity & Preservation Rules

- **Non-Destructive Additive Evolution:** All production migrations strictly add nullable columns, default-backed flags, new tables, or guarded indexes—never dropping columns or truncating historical rows.
- **Immutable Financial History:** Historical posting CLI (`scripts/shehswar-agv-historical-financial-posting.cjs`) preserves original transaction dates, never alters `WarehouseStock` or `FinishedProductBatch`, and never executes automatically during deployment.
- **Independent Reconciliation Isolation:** `sales_officer_reconciliation_entries` has zero foreign keys mutating `dealer_ledger_entries`, `journal_entries`, or `bank_accounts`, guaranteeing Excel-equivalent operational reconciliation cannot corrupt official accounting.
- **Double-Entry Balance Enforcement:** Every posted `JournalEntry` must satisfy `Σ Debit = Σ Credit` across its `JournalLine` rows inside an atomic Prisma transaction.

---

## 6. Database Enums

### `PricingPhase`

Values: `CASH`, `SEASONAL`, `ADVANCE_BOOKING`, `VD`, `NET_RATE`

---

## 7. Complete Model & Table Catalog (All 127 Tables)

### 1. Platform, Auth, RBAC, Governance & Attachments

*Tables in domain: 24*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PlatformTenant` | `platform_tenants` | `id` | `id` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `isActive` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)), `deletedAt` (Timestamptz(6)) **[7]** | — | UQ: `code` |
| `Organization` | `organizations` | `id` | `id` (Uuid), `tenantId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `legalName` (VarChar(200)), `taxId` (VarChar(50)), `strnId` (VarChar(50)), `logoUrl` (VarChar(500)) *(+12 more)* **[20]** | `tenantId -> PlatformTenant.id` | UQ: `code`; IDX: `[tenantId]` |
| `Company` | `companies` | `id` | `id` (Uuid), `organizationId` (Uuid), `parentCompanyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `legalName` (VarChar(200)), `companyType` (VarChar(50)), `isParent` (Boolean) *(+14 more)* **[22]** | `organizationId -> Organization.id`; `parentCompanyId -> Company.id` | UQ: `[organizationId, code]`; IDX: `[organizationId]`, `[parentCompanyId]` |
| `Plant` | `plants` | `id` | `id` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `location` (VarChar(255)), `address` (Text), `managerName` (VarChar(100)), `isActive` (Boolean) *(+2 more)* **[10]** | `companyId -> Company.id` | UQ: `[companyId, code]`; IDX: `[companyId]` |
| `Branch` | `branches` | `id` | `id` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `address` (VarChar(255)), `city` (VarChar(100)), `regionName` (VarChar(100)), `managerName` (VarChar(100)) *(+3 more)* **[11]** | `companyId -> Company.id` | UQ: `[companyId, code]`; IDX: `[companyId]` |
| `Department` | `departments` | `id` | `id` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `managerName` (VarChar(100)), `isActive` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[8]** | `companyId -> Company.id` | UQ: `[companyId, code]`; IDX: `[companyId]` |
| `User` | `users` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `employeeId` (Uuid), `email` (VarChar(255)), `passwordHash` (VarChar(255)), `firstName` (VarChar(100)), `lastName` (VarChar(100)) *(+11 more)* **[19]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `employeeId -> Employee.id` | UQ: `email`; IDX: `[organizationId]`, `[companyId]`, `[email]` |
| `Role` | `roles` | `id` | `id` (Uuid), `organizationId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `description` (VarChar(255)), `isSystem` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[8]** | `organizationId -> Organization.id` | UQ: `[organizationId, code]`; IDX: `[organizationId]` |
| `Permission` | `permissions` | `id` | `id` (Uuid), `resource` (VarChar(100)), `action` (VarChar(100)), `code` (VarChar(150)), `description` (VarChar(255)), `isSensitive` (Boolean), `createdAt` (Timestamptz(6)) **[7]** | — | UQ: `code`; IDX: `[resource, action]` |
| `RolePermission` | `role_permissions` | `id` | `id` (Uuid), `roleId` (Uuid), `permissionId` (Uuid), `createdAt` (Timestamptz(6)) **[4]** | `roleId -> Role.id`; `permissionId -> Permission.id` | UQ: `[roleId, permissionId]`; IDX: `[roleId]`, `[permissionId]` |
| `UserRole` | `user_roles` | `id` | `id` (Uuid), `userId` (Uuid), `roleId` (Uuid), `companyId` (Uuid), `plantId` (Uuid), `branchId` (Uuid), `createdAt` (Timestamptz(6)) **[7]** | `userId -> User.id`; `roleId -> Role.id`; `companyId -> Company.id`; `plantId -> Plant.id`; `branchId -> Branch.id` | UQ: `[userId, roleId]`; IDX: `[userId]`, `[roleId]`, `[companyId]` |
| `UserSession` | `user_sessions` | `id` | `id` (Uuid), `userId` (Uuid), `tokenHash` (VarChar(255)), `userAgent` (VarChar(500)), `ipAddress` (VarChar(50)), `isRevoked` (Boolean), `lastActiveAt` (Timestamptz(6)), `expiresAt` (Timestamptz(6)) *(+1 more)* **[9]** | `userId -> User.id` | UQ: `tokenHash`; IDX: `[userId]`, `[tokenHash]`, `[expiresAt]` |
| `AuditLog` | `audit_logs` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `actorId` (Uuid), `actorEmail` (VarChar(255)), `resource` (VarChar(100)), `resourceId` (VarChar(100)), `action` (VarChar(100)) *(+8 more)* **[16]** | — | IDX: `[organizationId, createdAt]`, `[companyId, createdAt]`, `[resource, resourceId]`, `[actorId, createdAt]` (+1) |
| `IdempotencyRecord` | `idempotency_records` | `id` | `id` (Uuid), `key` (VarChar(255)), `organizationId` (Uuid), `userId` (Uuid), `endpoint` (VarChar(255)), `requestHash` (VarChar(64)), `status` (VarChar(50)), `responseStatus` (Int?) *(+4 more)* **[12]** | — | UQ: `[organizationId, key]`; IDX: `[expiresAt]` |
| `DocumentSequence` | `document_sequences` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `documentType` (VarChar(50)), `fiscalYear` (Integer), `prefix` (VarChar(20)), `currentNumber` (BigInt), `updatedAt` (Timestamptz(6)) **[8]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, documentType, fiscalYear]`; IDX: `[organizationId]` |
| `SystemSetting` | `system_settings` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `scope` (VarChar(50)), `scopeId` (Uuid), `key` (VarChar(100)), `value` (Json), `isEncrypted` (Boolean) *(+2 more)* **[10]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[scope, key, scopeId]`; IDX: `[key]` |
| `FeatureFlag` | `feature_flags` | `id` | `id` (Uuid), `key` (VarChar(100)), `name` (VarChar(150)), `description` (VarChar(255)), `isEnabledGlobally` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[7]** | — | UQ: `key` |
| `FeatureFlagOverride` | `feature_flag_overrides` | `id` | `id` (Uuid), `flagId` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `isEnabled` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[7]** | `flagId -> FeatureFlag.id` | UQ: `[flagId, organizationId, companyId]`; IDX: `[flagId]` |
| `ApprovalRequest` | `approval_requests` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `documentType` (VarChar(50)), `documentId` (VarChar(100)), `status` (VarChar(50)), `currentLevel` (Int), `totalLevels` (Int) *(+3 more)* **[11]** | — | UQ: `[documentType, documentId]`; IDX: `[organizationId, status]`, `[companyId]` |
| `NotificationTemplate` | `notification_templates` | `id` | `id` (Uuid), `code` (VarChar(100)), `channel` (VarChar(50)), `subject` (VarChar(255)), `bodyTemplate` (Text), `isActive` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[8]** | — | UQ: `code` |
| `NotificationQueueItem` | `notification_queue_items` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `recipientId` (Uuid), `channel` (VarChar(50)), `title` (VarChar(255)), `body` (Text), `payload` (Json?) *(+5 more)* **[13]** | — | IDX: `[status, createdAt]`, `[recipientId]` |
| `UserNotification` | `user_notifications` | `id` | `id` (Uuid), `userId` (Uuid), `title` (VarChar(255)), `body` (Text), `linkUrl` (VarChar(500)), `category` (VarChar(50)), `priority` (VarChar(50)), `isRead` (Boolean) *(+2 more)* **[10]** | `userId -> User.id` | IDX: `[userId, isRead, createdAt]` |
| `UserMarketAssignment` | `user_market_assignments` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `userId` (Uuid), `employeeId` (Uuid), `regionId` (Uuid), `zoneId` (Uuid), `territoryId` (Uuid) *(+7 more)* **[15]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `userId -> User.id`; `employeeId -> Employee.id`; `regionId -> Region.id`; `zoneId -> Zone.id` *(+1)* | IDX: `[organizationId]`, `[companyId]`, `[userId]`, `[employeeId]` (+4) |
| `DocumentAttachment` | `document_attachments` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `entityType` (VarChar(50)), `entityId` (Uuid), `provisionalReceiptId` (Uuid), `fileName` (VarChar(255)), `storedName` (VarChar(255)) *(+5 more)* **[13]** | `provisionalReceiptId -> ProvisionalReceipt.id` | IDX: `[companyId, entityType, entityId]`, `[provisionalReceiptId]` |

### 2. Geographical Market Hierarchy, Dealers, Credit, Employees & Fleet

*Tables in domain: 18*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Region` | `regions` | `id` | `id` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `managerId` (Uuid), `isActive` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[8]** | `companyId -> Company.id`; `managerId -> User.id` | UQ: `[companyId, code]`; IDX: `[companyId]`, `[managerId]` |
| `Zone` | `zones` | `id` | `id` (Uuid), `regionId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `managerId` (Uuid), `isActive` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[8]** | `regionId -> Region.id`; `managerId -> User.id` | UQ: `[regionId, code]`; IDX: `[regionId]`, `[managerId]` |
| `Territory` | `territories` | `id` | `id` (Uuid), `zoneId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `managerId` (Uuid), `isActive` (Boolean), `createdAt` (Timestamptz(6)), `updatedAt` (Timestamptz(6)) **[8]** | `zoneId -> Zone.id`; `managerId -> User.id` | UQ: `[zoneId, code]`; IDX: `[zoneId]`, `[managerId]` |
| `Employee` | `employees` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `departmentId` (Uuid), `plantId` (Uuid), `branchId` (Uuid), `employeeCode` (VarChar(50)), `firstName` (VarChar(100)) *(+17 more)* **[25]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `departmentId -> Department.id`; `plantId -> Plant.id`; `branchId -> Branch.id`; `managerId -> Employee.id` | UQ: `[companyId, employeeCode]`; IDX: `[organizationId]`, `[companyId]` |
| `Dealer` | `dealers` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `territoryId` (Uuid), `assignedFieldOfficerId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `businessName` (VarChar(200)) *(+14 more)* **[22]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `territoryId -> Territory.id`; `assignedFieldOfficerId -> User.id` | UQ: `[companyId, code]`; IDX: `[organizationId]`, `[companyId]`, `[territoryId]`, `[assignedFieldOfficerId]` |
| `SalesOfficerDealerAssignment` | `sales_officer_dealer_assignments` | `id` | `id` (Uuid), `userId` (Uuid), `dealerId` (Uuid), `assignedAt` (Timestamptz(6)) **[4]** | `userId -> User.id`; `dealerId -> Dealer.id` | UQ: `[userId, dealerId]`; IDX: `[userId]`, `[dealerId]` |
| `DealerAssignmentHistory` | `dealer_assignment_history` | `id` | `id` (Uuid), `dealerId` (Uuid), `salesOfficerId` (Uuid), `territoryId` (Uuid), `effectiveFrom` (Timestamptz(6)), `effectiveTo` (Timestamptz(6)), `assignedById` (VarChar(100)), `notes` (Text) *(+1 more)* **[9]** | `dealerId -> Dealer.id`; `salesOfficerId -> User.id`; `territoryId -> Territory.id` | IDX: `[dealerId]`, `[salesOfficerId]`, `[territoryId]`, `[effectiveFrom, effectiveTo]` |
| `DealerPaymentReceipt` | `dealer_payment_receipts` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `receiptNumber` (VarChar(50)), `dealerId` (Uuid), `salesOfficerId` (Uuid), `paymentType` (VarChar(50)), `amount` (Decimal(18, 2)) *(+9 more)* **[17]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `dealerId -> Dealer.id`; `salesOfficerId -> User.id` | UQ: `[companyId, receiptNumber]`; IDX: `[organizationId]`, `[companyId]`, `[dealerId]` |
| `DealerLedgerEntry` | `dealer_ledger_entries` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `dealerId` (Uuid), `entryType` (VarChar(50)), `referenceId` (VarChar(100)), `voucherNumber` (VarChar(100)), `description` (Text) *(+18 more)* **[26]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `dealerId -> Dealer.id`; `salesInvoiceId -> SalesInvoice.id`; `dealerPaymentId -> DealerPaymentReceipt.id`; `salesReturnId -> SalesReturn.id` | IDX: `[organizationId]`, `[companyId]`, `[dealerId]`, `[dealerId, entryDate, createdAt, id]` (+4) |
| `CreditLimit` | `credit_limits` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `level` (VarChar(50)), `entityId` (VarChar(100)), `creditLimit` (Decimal(18, 2)), `maxCreditPercentage` (Decimal(5, 2)), `creditControlMode` (VarChar(50)) *(+9 more)* **[17]** | `organizationId -> Organization.id`; `companyId -> Company.id` | IDX: `[organizationId]`, `[companyId, level, entityId, status]` |
| `CreditOverrideRequest` | `credit_override_requests` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `salesOrderId` (Uuid), `level` (VarChar(50)), `entityId` (VarChar(100)), `entityName` (VarChar(200)), `currentLimit` (Decimal(18, 2)) *(+17 more)* **[25]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `salesOrderId -> SalesOrder.id` | IDX: `[organizationId]`, `[companyId, status]`, `[salesOrderId]` |
| `SalesTarget` | `sales_targets` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `level` (VarChar(50)), `entityId` (VarChar(100)), `periodYear` (Int), `periodMonth` (Int), `targetAmount` (Decimal(18, 2)) *(+7 more)* **[15]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, level, entityId, periodYear, periodMonth]`; IDX: `[organizationId]`, `[companyId, periodYear, periodMonth]` |
| `Vehicle` | `vehicles` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `vehicleNumber` (VarChar(50)), `companyName` (VarChar(200)), `vehicleModel` (VarChar(100)), `registrationYear` (Int), `engineNumber` (VarChar(100)) *(+8 more)* **[16]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `currentEmployeeId -> Employee.id` | UQ: `[companyId, vehicleNumber]`; IDX: `[organizationId]`, `[companyId]`, `[currentEmployeeId]`, `[status]` |
| `VehicleAssignment` | `vehicle_assignments` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `vehicleId` (Uuid), `employeeId` (Uuid), `assignedById` (VarChar(100)), `assignmentDate` (Timestamptz(6)), `returnDate` (Timestamptz(6)) *(+6 more)* **[14]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `vehicleId -> Vehicle.id`; `employeeId -> Employee.id` | IDX: `[organizationId]`, `[companyId]`, `[vehicleId]`, `[employeeId]` (+1) |
| `VehicleExpense` | `vehicle_expenses` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `vehicleId` (Uuid), `employeeId` (Uuid), `voucherNumber` (VarChar(50)), `expenseType` (VarChar(50)), `expenseDate` (Timestamptz(6)) *(+18 more)* **[26]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `vehicleId -> Vehicle.id`; `employeeId -> Employee.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId]`, `[vehicleId]`, `[employeeId]` (+1) |
| `EmployeeSalaryPayment` | `employee_salary_payments` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `employeeId` (Uuid), `voucherNumber` (VarChar(50)), `salaryMonth` (VarChar(20)), `paymentDate` (Timestamptz(6)), `grossSalary` (Decimal(18, 2)) *(+12 more)* **[20]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `employeeId -> Employee.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId]`, `[employeeId]`, `[companyId, salaryMonth]` |
| `EmployeeCostPolicy` | `employee_cost_policies` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `employeeId` (Uuid), `roleScope` (VarChar(50)), `maximumCostPercentage` (Decimal(5, 2)), `nearLimitThresholdPercent` (Decimal(5, 2)), `blockingAction` (VarChar(50)) *(+7 more)* **[15]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `employeeId -> Employee.id` | IDX: `[organizationId]`, `[companyId, roleScope, status]`, `[companyId, employeeId]` |
| `EmployeeExpenseAudit` | `employee_expense_audits` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `employeeId` (Uuid), `expenseType` (VarChar(50)), `expenseId` (Uuid), `voucherNumber` (VarChar(50)), `currentSales` (Decimal(18, 2)) *(+11 more)* **[19]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `employeeId -> Employee.id` | IDX: `[organizationId]`, `[companyId, employeeId]`, `[decision]` |

### 3. Master Data, Costing, Production, Warehouses, Stock & Intercompany

*Tables in domain: 26*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Warehouse` | `warehouses` | `id` | `id` (Uuid), `companyId` (Uuid), `plantId` (Uuid), `branchId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `type` (VarChar(50)), `location` (VarChar(255)) *(+5 more)* **[13]** | `companyId -> Company.id`; `plantId -> Plant.id`; `branchId -> Branch.id` | UQ: `[companyId, code]`; IDX: `[companyId]`, `[plantId]`, `[branchId]` |
| `UnitOfMeasure` | `units_of_measure` | `id` | `id` (Uuid), `organizationId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `category` (VarChar(50)), `symbol` (VarChar(20)), `decimalPlaces` (Int), `isBaseUnit` (Boolean) *(+3 more)* **[11]** | — | UQ: `[organizationId, code]`; IDX: `[organizationId]` |
| `UomConversion` | `uom_conversions` | `id` | `id` (Uuid), `organizationId` (Uuid), `fromUomId` (Uuid), `toUomId` (Uuid), `conversionFactor` (Decimal(18, 8)), `rawMaterialId` (Uuid), `packingMaterialId` (Uuid), `finishedProductId` (Uuid) *(+5 more)* **[13]** | `fromUomId -> UnitOfMeasure.id`; `toUomId -> UnitOfMeasure.id` | IDX: `[fromUomId, toUomId]`, `[organizationId]` |
| `MaterialCategory` | `material_categories` | `id` | `id` (Uuid), `organizationId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `description` (Text), `categoryType` (VarChar(50)), `status` (VarChar(50)), `createdAt` (Timestamptz(6)) *(+1 more)* **[9]** | `organizationId -> Organization.id` | UQ: `[organizationId, code]`; IDX: `[organizationId]` |
| `RawMaterial` | `raw_materials` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `categoryId` (Uuid), `baseUomId` (Uuid), `purchaseUomId` (Uuid), `materialCode` (VarChar(100)), `materialName` (VarChar(255)) *(+24 more)* **[32]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `categoryId -> MaterialCategory.id`; `baseUomId -> UnitOfMeasure.id`; `purchaseUomId -> UnitOfMeasure.id` | UQ: `[companyId, materialCode]`; IDX: `[organizationId]`, `[companyId]`, `[categoryId]` |
| `PackingMaterial` | `packing_materials` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `categoryId` (Uuid), `baseUomId` (Uuid), `purchaseUomId` (Uuid), `materialCode` (VarChar(100)), `materialName` (VarChar(255)) *(+15 more)* **[23]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `categoryId -> MaterialCategory.id`; `baseUomId -> UnitOfMeasure.id`; `purchaseUomId -> UnitOfMeasure.id` | UQ: `[companyId, materialCode]`; IDX: `[organizationId]`, `[companyId]` |
| `ProductCategory` | `product_categories` | `id` | `id` (Uuid), `organizationId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `description` (Text), `taxClassification` (VarChar(100)), `taxRate` (Decimal(5, 2)), `status` (VarChar(50)) *(+2 more)* **[10]** | — | UQ: `[organizationId, code]`; IDX: `[organizationId]` |
| `PackSize` | `pack_sizes` | `id` | `id` (Uuid), `organizationId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `quantity` (Decimal(18, 4)), `uomId` (Uuid), `status` (VarChar(50)), `createdAt` (Timestamptz(6)) *(+1 more)* **[9]** | `uomId -> UnitOfMeasure.id` | UQ: `[organizationId, code]`; IDX: `[organizationId]` |
| `FinishedProduct` | `finished_products` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `categoryId` (Uuid), `packSizeId` (Uuid), `baseUomId` (Uuid), `salesUomId` (Uuid), `productCode` (VarChar(100)) *(+29 more)* **[37]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `categoryId -> ProductCategory.id`; `packSizeId -> PackSize.id`; `packagingMaterialId -> PackingMaterial.id`; `baseUomId -> UnitOfMeasure.id` *(+1)* | UQ: `[companyId, productCode]`; IDX: `[organizationId]`, `[companyId]`, `[packagingMaterialId]` |
| `ProductCosting` | `product_costings` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `finishedProductId` (Uuid), `version` (Int), `batchOutputQuantity` (Decimal(18, 4)), `packSize` (Decimal(18, 4)), `packSizeUnit` (VarChar(50)) *(+13 more)* **[21]** | `finishedProductId -> FinishedProduct.id` | UQ: `[companyId, finishedProductId, version]`; IDX: `[finishedProductId]`, `[companyId, status]` |
| `ProductCostingMaterialLine` | `product_costing_material_lines` | `id` | `id` (Uuid), `costingId` (Uuid), `rawMaterialId` (Uuid), `quantity` (Decimal(18, 4)), `unitCost` (Decimal(18, 4)), `totalCost` (Decimal(18, 2)), `uomName` (VarChar(50)) **[7]** | `costingId -> ProductCosting.id`; `rawMaterialId -> RawMaterial.id` | IDX: `[costingId]`, `[rawMaterialId]` |
| `ProductCostingPackagingLine` | `product_costing_packaging_lines` | `id` | `id` (Uuid), `costingId` (Uuid), `packingMaterialId` (Uuid), `quantity` (Decimal(18, 4)), `unitCost` (Decimal(18, 4)), `totalCost` (Decimal(18, 2)), `uomName` (VarChar(50)) **[7]** | `costingId -> ProductCosting.id`; `packingMaterialId -> PackingMaterial.id` | IDX: `[costingId]`, `[packingMaterialId]` |
| `WarehouseLocation` | `warehouse_locations` | `id` | `id` (Uuid), `warehouseId` (Uuid), `parentLocationId` (Uuid), `locationCode` (VarChar(50)), `locationName` (VarChar(200)), `locationType` (VarChar(50)), `capacity` (Decimal(18, 4)), `capacityUom` (VarChar(20)) *(+4 more)* **[12]** | `warehouseId -> Warehouse.id`; `parentLocationId -> WarehouseLocation.id` | UQ: `[warehouseId, locationCode]`; IDX: `[warehouseId]`, `[parentLocationId]` |
| `ProductionLine` | `production_lines` | `id` | `id` (Uuid), `companyId` (Uuid), `plantId` (Uuid), `lineCode` (VarChar(50)), `lineName` (VarChar(200)), `capacity` (Decimal(18, 4)), `capacityUomId` (Uuid), `productCompatibility` (Text) *(+3 more)* **[11]** | `companyId -> Company.id`; `plantId -> Plant.id`; `capacityUomId -> UnitOfMeasure.id` | UQ: `[companyId, lineCode]`; IDX: `[companyId]` |
| `Shift` | `shifts` | `id` | `id` (Uuid), `companyId` (Uuid), `plantId` (Uuid), `shiftCode` (VarChar(50)), `shiftName` (VarChar(100)), `startTime` (VarChar(10)), `endTime` (VarChar(10)), `status` (VarChar(50)) *(+2 more)* **[10]** | `companyId -> Company.id`; `plantId -> Plant.id` | UQ: `[companyId, shiftCode]`; IDX: `[companyId]` |
| `QcSpecification` | `qc_specifications` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `code` (VarChar(100)), `name` (VarChar(255)), `appliesToType` (VarChar(50)), `rawMaterialId` (Uuid), `finishedProductId` (Uuid) *(+7 more)* **[15]** | `rawMaterialId -> RawMaterial.id`; `finishedProductId -> FinishedProduct.id` | UQ: `[companyId, code, version]`; IDX: `[organizationId]`, `[companyId]` |
| `FormulaBom` | `formula_boms` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `finishedProductId` (Uuid), `formulaCode` (VarChar(100)), `version` (Int), `standardBatchSize` (Decimal(18, 4)), `batchSizeUomId` (Uuid) *(+9 more)* **[17]** | `finishedProductId -> FinishedProduct.id`; `batchSizeUomId -> UnitOfMeasure.id` | UQ: `[companyId, formulaCode, version]`; IDX: `[organizationId]`, `[companyId]` |
| `FormulaBomComponent` | `formula_bom_components` | `id` | `id` (Uuid), `formulaId` (Uuid), `componentType` (VarChar(50)), `rawMaterialId` (Uuid), `packingMaterialId` (Uuid), `quantity` (Decimal(18, 6)), `uomId` (Uuid), `expectedWastagePercent` (Decimal(5, 2)) *(+3 more)* **[11]** | `formulaId -> FormulaBom.id`; `rawMaterialId -> RawMaterial.id`; `packingMaterialId -> PackingMaterial.id`; `uomId -> UnitOfMeasure.id` | IDX: `[formulaId]` |
| `PaymentTerm` | `payment_terms` | `id` | `id` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `days` (Int), `paymentType` (VarChar(50)), `description` (Text), `status` (VarChar(50)) *(+2 more)* **[10]** | `companyId -> Company.id` | UQ: `[companyId, code]`; IDX: `[companyId]` |
| `TaxCategory` | `tax_categories` | `id` | `id` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `rate` (Decimal(5, 2)), `effectiveFrom` (Date), `effectiveTo` (Date), `description` (Text) *(+3 more)* **[11]** | `companyId -> Company.id` | UQ: `[companyId, code, effectiveFrom]`; IDX: `[companyId]` |
| `IntercompanyPricingRule` | `intercompany_pricing_rules` | `id` | `id` (Uuid), `organizationId` (Uuid), `sourceCompanyId` (Uuid), `targetCompanyId` (Uuid), `finishedProductId` (Uuid), `productCategoryId` (Uuid), `pricingMethod` (VarChar(50)), `markupPercent` (Decimal(5, 2)) *(+11 more)* **[19]** | `sourceCompanyId -> Company.id`; `targetCompanyId -> Company.id`; `finishedProductId -> FinishedProduct.id` | IDX: `[organizationId]`, `[sourceCompanyId, targetCompanyId]` |
| `ReasonCode` | `reason_codes` | `id` | `id` (Uuid), `organizationId` (Uuid), `category` (VarChar(50)), `code` (VarChar(50)), `name` (VarChar(200)), `description` (Text), `isActive` (Boolean), `createdAt` (Timestamptz(6)) *(+1 more)* **[9]** | — | UQ: `[organizationId, category, code]`; IDX: `[organizationId, category]` |
| `WarehouseStock` | `warehouse_stocks` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `warehouseId` (Uuid), `itemType` (VarChar(50)), `rawMaterialId` (Uuid), `packingMaterialId` (Uuid), `finishedProductId` (Uuid) *(+3 more)* **[11]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `warehouseId -> Warehouse.id`; `rawMaterialId -> RawMaterial.id`; `packingMaterialId -> PackingMaterial.id`; `finishedProductId -> FinishedProduct.id` | UQ: `[warehouseId, itemType, rawMaterialId, packingMaterialId, finishedProductId]`; IDX: `[organizationId]`, `[companyId]`, `[warehouseId]` |
| `StockLedgerEntry` | `stock_ledger_entries` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `warehouseId` (Uuid), `transactionType` (VarChar(50)), `referenceId` (VarChar(100)), `referenceNumber` (VarChar(100)), `itemType` (VarChar(50)) *(+16 more)* **[24]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `warehouseId -> Warehouse.id`; `purchaseInvoiceId -> PurchaseInvoice.id`; `purchaseReturnId -> PurchaseReturn.id`; `salesInvoiceId -> SalesInvoice.id` *(+1)* | IDX: `[organizationId]`, `[companyId]`, `[warehouseId]`, `[referenceId]` (+1) |
| `GatePass` | `gate_passes` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `gatePassNumber` (VarChar(50)), `passType` (VarChar(50)), `vehicleNo` (VarChar(50)), `driverName` (VarChar(100)), `driverPhone` (VarChar(50)) *(+10 more)* **[18]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `vendorId -> Vendor.id`; `dealerId -> Dealer.id`; `purchaseInvoiceId -> PurchaseInvoice.id`; `salesInvoiceId -> SalesInvoice.id` | UQ: `[companyId, gatePassNumber]`; IDX: `[organizationId]`, `[companyId]` |
| `GatePassItem` | `gate_pass_items` | `id` | `id` (Uuid), `gatePassId` (Uuid), `description` (VarChar(255)), `quantity` (Decimal(18, 4)), `uom` (VarChar(50)), `notes` (Text) **[6]** | `gatePassId -> GatePass.id` | IDX: `[gatePassId]` |

### 4. Commercial Pricing, Schemes & Rate Lists

*Tables in domain: 7*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PricingAuthorityLimit` | `pricing_authority_limits` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `roleCode` (VarChar(50)), `maxDiscountPct` (Decimal(8, 2)), `canSetNetRate` (Boolean), `canApplySpecialRate` (Boolean), `canApproveOwnOverride` (Boolean) *(+6 more)* **[14]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, roleCode]`; IDX: `[organizationId]`, `[companyId]` |
| `SchemeType` | `scheme_types` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `defaultShortCode` (VarChar(50)), `description` (Text), `status` (VarChar(50)) *(+4 more)* **[12]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[organizationId, code]`; IDX: `[organizationId]`, `[companyId]` |
| `SchemePaymentType` | `scheme_payment_types` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(100)), `description` (Text), `status` (VarChar(50)), `isPredefined` (Boolean) *(+3 more)* **[11]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[organizationId, code]`; IDX: `[organizationId]`, `[companyId]` |
| `RateList` | `rate_lists` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `description` (Text), `category` (VarChar(100)), `currency` (VarChar(10)) *(+12 more)* **[20]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `schemeId -> PricingScheme.id` | UQ: `[companyId, code]`; IDX: `[organizationId]`, `[companyId]`, `[schemeId]`, `[category]` (+1) |
| `RateListVersion` | `rate_list_versions` | `id` | `id` (Uuid), `rateListId` (Uuid), `versionNumber` (Int), `effectiveFrom` (Timestamptz(6)), `effectiveTo` (Timestamptz(6)), `status` (VarChar(50)), `notes` (Text), `createdById` (VarChar(100)) *(+5 more)* **[13]** | `rateListId -> RateList.id` | UQ: `[rateListId, versionNumber]`; IDX: `[rateListId]`, `[status, effectiveFrom, effectiveTo]` |
| `RateListItem` | `rate_list_items` | `id` | `id` (Uuid), `rateListVersionId` (Uuid), `finishedProductId` (Uuid), `packSizeId` (Uuid), `baseRate` (Decimal(18, 4)), `unit` (VarChar(50)), `discountType` (VarChar(50)), `discountValue` (Decimal(18, 4)) *(+12 more)* **[20]** | `rateListVersionId -> RateListVersion.id`; `finishedProductId -> FinishedProduct.id`; `packSizeId -> PackSize.id` | IDX: `[rateListVersionId]`, `[finishedProductId]`, `[packSizeId]` |
| `PricingScheme` | `pricing_schemes` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `schemeTypeId` (Uuid), `schemeTypeCode` (VarChar(50)), `code` (VarChar(50)), `shortCode` (VarChar(50)), `name` (VarChar(200)) *(+34 more)* **[42]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `schemeTypeId -> SchemeType.id`; `baseRateListId -> RateList.id` | UQ: `[companyId, code]`; IDX: `[organizationId]`, `[companyId]`, `[schemeTypeId]`, `[schemeType]` (+1) |

### 5. Sales Orders, Approvals, Invoices, Returns & Dealer Ledger

*Tables in domain: 8*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SalesOrder` | `sales_orders` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `orderNumber` (VarChar(50)), `dealerId` (Uuid), `salesOfficerId` (Uuid), `warehouseId` (Uuid), `rateListId` (Uuid) *(+33 more)* **[41]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `dealerId -> Dealer.id`; `salesOfficerId -> User.id`; `warehouseId -> Warehouse.id`; `rateListId -> RateList.id` *(+7)* | UQ: `[companyId, orderNumber]`; IDX: `[organizationId]`, `[companyId, status]`, `[dealerId]`, `[salesOfficerId]` (+7) |
| `SalesOrderItem` | `sales_order_items` | `id` | `id` (Uuid), `salesOrderId` (Uuid), `finishedProductId` (Uuid), `rateListId` (Uuid), `rateListVersionId` (Uuid), `schemeId` (Uuid), `batchId` (Uuid), `batchNumber` (VarChar(100)) *(+11 more)* **[19]** | `salesOrderId -> SalesOrder.id`; `finishedProductId -> FinishedProduct.id`; `batchId -> ProductBatch.id`; `rateListId -> RateList.id`; `rateListVersionId -> RateListVersion.id`; `schemeId -> PricingScheme.id` | IDX: `[salesOrderId]`, `[finishedProductId]`, `[rateListId]`, `[schemeId]` |
| `SalesInvoice` | `sales_invoices` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `invoiceNumber` (VarChar(50)), `salesOrderId` (Uuid), `dealerId` (Uuid), `warehouseId` (Uuid), `invoiceDate` (Timestamptz(6)) *(+39 more)* **[47]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `salesOrderId -> SalesOrder.id`; `dealerId -> Dealer.id`; `warehouseId -> Warehouse.id`; `salesOfficerId -> User.id` *(+5)* | UQ: `[companyId, invoiceNumber]`; IDX: `[organizationId]`, `[companyId, postingStatus]`, `[companyId, financialPostingStatus]`, `[companyId, inventoryPostingStatus]` (+9) |
| `SalesInvoiceItem` | `sales_invoice_items` | `id` | `id` (Uuid), `salesInvoiceId` (Uuid), `finishedProductId` (Uuid), `batchId` (Uuid), `batchNumber` (VarChar(100)), `productName` (VarChar(255)), `packing` (VarChar(100)), `quantity` (Decimal(18, 4)) *(+5 more)* **[13]** | `salesInvoiceId -> SalesInvoice.id`; `finishedProductId -> FinishedProduct.id`; `batchId -> ProductBatch.id` | IDX: `[salesInvoiceId]`, `[finishedProductId]`, `[batchId]` |
| `SalesReturn` | `sales_returns` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `voucherNumber` (VarChar(50)), `salesInvoiceId` (Uuid), `dealerId` (Uuid), `warehouseId` (Uuid), `returnDate` (Timestamptz(6)) *(+23 more)* **[31]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `salesInvoiceId -> SalesInvoice.id`; `dealerId -> Dealer.id`; `warehouseId -> Warehouse.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId]`, `[companyId, financialPostingStatus]`, `[companyId, inventoryPostingStatus]` (+1) |
| `SalesReturnItem` | `sales_return_items` | `id` | `id` (Uuid), `salesReturnId` (Uuid), `finishedProductId` (Uuid), `productName` (VarChar(255)), `quantity` (Decimal(18, 4)), `rate` (Decimal(18, 4)), `netAmount` (Decimal(18, 4)) **[7]** | `salesReturnId -> SalesReturn.id`; `finishedProductId -> FinishedProduct.id` | IDX: `[salesReturnId]` |
| `DocumentPostingAudit` | `document_posting_audits` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `documentType` (VarChar(50)), `documentId` (Uuid), `documentNumber` (VarChar(100)), `action` (VarChar(60)), `postingMode` (VarChar(50)) *(+12 more)* **[20]** | — | IDX: `[organizationId, companyId]`, `[documentType, documentId, createdAt]`, `[migrationRef]` |
| `SalesOrderApprovalHistory` | `sales_order_approval_history` | `id` | `id` (Uuid), `salesOrderId` (Uuid), `companyId` (Uuid), `stage` (VarChar(40)), `action` (VarChar(40)), `fromStatus` (VarChar(50)), `toStatus` (VarChar(50)), `actorId` (VarChar(100)) *(+4 more)* **[12]** | `salesOrderId -> SalesOrder.id` | IDX: `[salesOrderId, createdAt]`, `[companyId, createdAt]` |

### 6. Finance, GL, Provisional Receipts, Expenses & SO Reconciliation

*Tables in domain: 15*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Account` | `accounts` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `accountCode` (VarChar(50)), `accountName` (VarChar(200)), `accountType` (VarChar(50)), `category` (VarChar(100)), `currency` (VarChar(10)) *(+6 more)* **[14]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[organizationId, accountCode]`; IDX: `[organizationId, accountType]`, `[companyId]` |
| `JournalEntry` | `journal_entries` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `entryNumber` (VarChar(50)), `entryDate` (Timestamptz(6)), `sourceType` (VarChar(50)), `sourceId` (Uuid), `referenceNumber` (VarChar(100)) *(+15 more)* **[23]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, entryNumber]`; IDX: `[organizationId]`, `[companyId, entryDate]`, `[companyId, sourceType, sourceId]`, `[sourceType, sourceId]` (+1) |
| `JournalEntryLine` | `journal_entry_lines` | `id` | `id` (Uuid), `journalEntryId` (Uuid), `accountId` (Uuid), `debit` (Decimal(18, 4)), `credit` (Decimal(18, 4)), `description` (Text), `dealerId` (Uuid), `vendorId` (Uuid) *(+5 more)* **[13]** | `journalEntryId -> JournalEntry.id`; `accountId -> Account.id` | IDX: `[journalEntryId]`, `[accountId]`, `[dealerId]`, `[vendorId]` (+1) |
| `ExpenseEntry` | `expense_entries` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `voucherNumber` (VarChar(50)), `expenseDate` (Timestamptz(6)), `expenseAccountId` (Uuid), `paymentAccountId` (Uuid), `paymentMethod` (VarChar(50)) *(+19 more)* **[27]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `expenseAccountId -> Account.id`; `paymentAccountId -> Account.id`; `employeeId -> Employee.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId, expenseDate]`, `[category]`, `[employeeId]` |
| `FinancialTransaction` | `financial_transactions` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `voucherNumber` (VarChar(50)), `transactionType` (VarChar(50)), `transactionDate` (Timestamptz(6)), `partyType` (VarChar(50)), `partyId` (VarChar(100)) *(+23 more)* **[31]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `accountId -> Account.id`; `contraAccountId -> Account.id`; `bankAccountId -> BankAccount.id`; `expenseHeadId -> ExpenseHead.id` *(+2)* | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId, transactionDate]`, `[transactionType]`, `[expenseHeadId]` (+3) |
| `ProvisionalReceipt` | `provisional_receipts` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `prNumber` (VarChar(50)), `receiptDate` (Timestamptz(6)), `issueDate` (Timestamptz(6)), `name` (VarChar(150)), `receivedFrom` (VarChar(200)) *(+36 more)* **[44]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `partyDealerId -> Dealer.id`; `regionId -> Region.id`; `territoryId -> Territory.id`; `bankAccountId -> BankAccount.id` | UQ: `[companyId, prNumber]`; IDX: `[organizationId]`, `[companyId, receiptDate]`, `[status]`, `[allocationStatus]` |
| `ProvisionalReceiptProduct` | `provisional_receipt_products` | `id` | `id` (Uuid), `provisionalReceiptId` (Uuid), `srNo` (Int), `finishedProductId` (Uuid), `productName` (VarChar(200)), `packSize` (VarChar(100)), `quantity` (Decimal(18, 4)), `policyRate` (Decimal(18, 4)) *(+2 more)* **[10]** | `provisionalReceiptId -> ProvisionalReceipt.id`; `finishedProductId -> FinishedProduct.id` | IDX: `[provisionalReceiptId]` |
| `ProvisionalReceiptAllocation` | `provisional_receipt_allocations` | `id` | `id` (Uuid), `provisionalReceiptId` (Uuid), `dealerId` (Uuid), `partyCode` (VarChar(50)), `dealerName` (VarChar(200)), `regionId` (Uuid), `territoryId` (Uuid), `allocatedAmount` (Decimal(18, 2)) *(+6 more)* **[14]** | `provisionalReceiptId -> ProvisionalReceipt.id`; `dealerId -> Dealer.id` | IDX: `[provisionalReceiptId]`, `[dealerId]` |
| `ExpenseCategoryPolicy` | `expense_category_policies` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `categoryKey` (VarChar(100)), `categoryName` (VarChar(200)), `isEmployeeCost` (Boolean), `isAssetExpense` (Boolean), `description` (Text) *(+4 more)* **[12]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, categoryKey]`; IDX: `[organizationId]`, `[companyId, isEmployeeCost]` |
| `BankAccount` | `bank_accounts` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `bankName` (VarChar(100)), `accountTitle` (VarChar(200)), `accountNumber` (VarChar(100)), `branchName` (VarChar(150)), `branchCode` (VarChar(50)) *(+10 more)* **[18]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, accountNumber]`; IDX: `[organizationId]`, `[companyId, bankName]` |
| `ExpenseHead` | `expense_heads` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(150)), `mainDivision` (VarChar(50)), `description` (Text), `isActive` (Boolean) *(+3 more)* **[11]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, code]`; IDX: `[organizationId]`, `[companyId, mainDivision]`, `[companyId, isActive]` |
| `ExpenseSubCategory` | `expense_sub_categories` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `expenseHeadId` (Uuid), `code` (VarChar(50)), `name` (VarChar(150)), `description` (Text), `isActive` (Boolean) *(+2 more)* **[10]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `expenseHeadId -> ExpenseHead.id` | UQ: `[companyId, code]`; IDX: `[organizationId]`, `[expenseHeadId]`, `[companyId, isActive]` |
| `ExpenseItem` | `expense_items` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `expenseHeadId` (Uuid), `subCategoryId` (Uuid), `code` (VarChar(50)), `name` (VarChar(150)), `description` (Text) *(+3 more)* **[11]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `expenseHeadId -> ExpenseHead.id`; `subCategoryId -> ExpenseSubCategory.id` | UQ: `[companyId, code]`; IDX: `[organizationId]`, `[expenseHeadId]`, `[subCategoryId]`, `[companyId, isActive]` |
| `SalesOfficerReconciliationEntry` | `sales_officer_reconciliation_entries` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `salesOfficerId` (Uuid), `salesOfficerName` (VarChar(200)), `entryType` (VarChar(30)), `entryDate` (Timestamptz(6)), `prIssueDate` (Timestamptz(6)) *(+20 more)* **[28]** | — | IDX: `[organizationId, companyId]`, `[companyId, salesOfficerId, entryDate]`, `[companyId, entryType, isDeleted]`, `[companyId, dealerId]` (+2) |
| `SalesOfficerReconciliationAudit` | `sales_officer_reconciliation_audits` | `id` | `id` (Uuid), `entryId` (Uuid), `companyId` (Uuid), `salesOfficerId` (Uuid), `action` (VarChar(40)), `previousValues` (Json?), `newValues` (Json?), `reason` (Text) *(+3 more)* **[11]** | `entryId -> SalesOfficerReconciliationEntry.id` | IDX: `[entryId, createdAt]`, `[companyId, salesOfficerId, createdAt]` |

### 7. Procurement, Vendors, Purchasing & GRN

*Tables in domain: 19*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `Vendor` | `vendors` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `code` (VarChar(50)), `name` (VarChar(200)), `legalName` (VarChar(200)), `vendorType` (VarChar(50)), `category` (VarChar(100)) *(+22 more)* **[30]** | `organizationId -> Organization.id`; `companyId -> Company.id` | UQ: `[companyId, code]`; IDX: `[organizationId, status]`, `[companyId, vendorType]` |
| `VendorDocument` | `vendor_documents` | `id` | `id` (Uuid), `vendorId` (Uuid), `documentType` (VarChar(50)), `title` (VarChar(200)), `fileName` (VarChar(255)), `fileUrl` (VarChar(500)), `fileSize` (BigInt?), `expiryDate` (Date) *(+3 more)* **[11]** | `vendorId -> Vendor.id` | IDX: `[vendorId]` |
| `PurchaseRequisition` | `purchase_requisitions` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `departmentId` (Uuid), `prNumber` (VarChar(50)), `requestedById` (Uuid), `requestedByName` (VarChar(150)), `requiredDate` (Date) *(+11 more)* **[19]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `departmentId -> Department.id` | UQ: `[companyId, prNumber]`; IDX: `[organizationId, status]`, `[companyId, requiredDate]` |
| `PurchaseRequisitionItem` | `purchase_requisition_items` | `id` | `id` (Uuid), `prId` (Uuid), `materialId` (Uuid), `materialType` (VarChar(50)), `uomId` (Uuid), `materialCodeSnapshot` (VarChar(100)), `materialNameSnapshot` (VarChar(255)), `uomCodeSnapshot` (VarChar(50)) *(+11 more)* **[19]** | `prId -> PurchaseRequisition.id` | IDX: `[prId]`, `[materialId]` |
| `RfqVendor` | `rfq_vendors` | `id` | `id` (Uuid), `rfqId` (Uuid), `vendorId` (Uuid), `invitedAt` (Timestamptz(6)), `status` (VarChar(50)), `notes` (Text) **[6]** | `rfqId -> RequestForQuotation.id`; `vendorId -> Vendor.id` | UQ: `[rfqId, vendorId]`; IDX: `[vendorId]` |
| `VendorQuotation` | `vendor_quotations` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `rfqId` (Uuid), `vendorId` (Uuid), `quotationNumber` (VarChar(100)), `currency` (VarChar(10)), `subtotal` (Decimal(18, 2)) *(+15 more)* **[23]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `rfqId -> RequestForQuotation.id`; `vendorId -> Vendor.id` | UQ: `[rfqId, vendorId, quotationNumber]`; IDX: `[organizationId, status]`, `[vendorId]` |
| `VendorQuotationItem` | `vendor_quotation_items` | `id` | `id` (Uuid), `quotationId` (Uuid), `itemName` (VarChar(200)), `quantity` (Decimal(18, 4)), `unit` (VarChar(50)), `unitPrice` (Decimal(18, 2)), `taxRate` (Decimal(5, 2)), `discountRate` (Decimal(5, 2)) *(+2 more)* **[10]** | `quotationId -> VendorQuotation.id` | IDX: `[quotationId]` |
| `PurchaseOrder` | `purchase_orders` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `departmentId` (Uuid), `vendorId` (Uuid), `warehouseId` (Uuid), `prId` (Uuid), `rfqId` (Uuid) *(+19 more)* **[27]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `departmentId -> Department.id`; `vendorId -> Vendor.id`; `warehouseId -> Warehouse.id`; `prId -> PurchaseRequisition.id` *(+1)* | UQ: `[companyId, poNumber]`; IDX: `[organizationId, status]`, `[vendorId]`, `[companyId, createdAt]`, `[companyId, orderDate]` |
| `PurchaseOrderItem` | `purchase_order_items` | `id` | `id` (Uuid), `poId` (Uuid), `materialId` (Uuid), `materialType` (VarChar(50)), `uomId` (Uuid), `taxCategoryId` (Uuid), `materialCodeSnapshot` (VarChar(100)), `materialNameSnapshot` (VarChar(255)) *(+17 more)* **[25]** | `poId -> PurchaseOrder.id` | IDX: `[poId]`, `[materialId]` |
| `GoodsReceiptNote` | `goods_receipt_notes` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `poId` (Uuid), `vendorId` (Uuid), `warehouseId` (Uuid), `grnNumber` (VarChar(50)), `receivedDate` (Date) *(+12 more)* **[20]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `poId -> PurchaseOrder.id`; `vendorId -> Vendor.id`; `warehouseId -> Warehouse.id` | UQ: `[companyId, grnNumber]`; IDX: `[organizationId, status]`, `[poId]`, `[vendorId]` |
| `GoodsReceiptNoteItem` | `goods_receipt_note_items` | `id` | `id` (Uuid), `grnId` (Uuid), `poItemId` (Uuid), `materialId` (Uuid), `materialType` (VarChar(50)), `uomId` (Uuid), `materialCodeSnapshot` (VarChar(100)), `materialNameSnapshot` (VarChar(255)) *(+13 more)* **[21]** | `grnId -> GoodsReceiptNote.id`; `poItemId -> PurchaseOrderItem.id` | IDX: `[grnId]`, `[materialId]` |
| `VendorPerformance` | `vendor_performances` | `id` | `id` (Uuid), `vendorId` (Uuid), `companyId` (Uuid), `totalOrders` (Int), `completedOrders` (Int), `onTimeDeliveryRate` (Decimal(5, 2)), `rejectionRate` (Decimal(5, 2)), `averageLeadDays` (Decimal(5, 1)) *(+5 more)* **[13]** | `vendorId -> Vendor.id`; `companyId -> Company.id` | UQ: `[vendorId, companyId]`; IDX: `[companyId, overallRating]` |
| `PurchaseInvoice` | `purchase_invoices` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `voucherNumber` (VarChar(50)), `date` (Timestamptz(6)), `receivedOn` (Timestamptz(6)), `reference` (VarChar(100)), `vendorInvoiceNo` (VarChar(100)) *(+18 more)* **[26]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `vendorId -> Vendor.id`; `warehouseId -> Warehouse.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId, postingStatus]`, `[vendorId]`, `[warehouseId]` |
| `PurchaseInvoiceItem` | `purchase_invoice_items` | `id` | `id` (Uuid), `purchaseInvoiceId` (Uuid), `materialType` (VarChar(50)), `rawMaterialId` (Uuid), `packingMaterialId` (Uuid), `finishedProductId` (Uuid), `itemName` (VarChar(255)), `packing` (VarChar(100)) *(+9 more)* **[17]** | `purchaseInvoiceId -> PurchaseInvoice.id`; `rawMaterialId -> RawMaterial.id`; `packingMaterialId -> PackingMaterial.id`; `finishedProductId -> FinishedProduct.id` | IDX: `[purchaseInvoiceId]`, `[rawMaterialId]`, `[packingMaterialId]`, `[finishedProductId]` |
| `PurchaseDocumentAttachment` | `purchase_document_attachments` | `id` | `id` (Uuid), `purchaseInvoiceId` (Uuid), `documentType` (VarChar(50)), `documentNumber` (VarChar(100)), `fileName` (VarChar(255)), `fileUrl` (VarChar(500)), `fileSizeBytes` (BigInt?), `mimeType` (VarChar(100)) *(+2 more)* **[10]** | `purchaseInvoiceId -> PurchaseInvoice.id` | IDX: `[purchaseInvoiceId]` |
| `PurchaseReturn` | `purchase_returns` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `voucherNumber` (VarChar(50)), `purchaseInvoiceId` (Uuid), `date` (Timestamptz(6)), `vendorId` (Uuid), `warehouseId` (Uuid) *(+9 more)* **[17]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `purchaseInvoiceId -> PurchaseInvoice.id`; `vendorId -> Vendor.id`; `warehouseId -> Warehouse.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId]` |
| `PurchaseReturnItem` | `purchase_return_items` | `id` | `id` (Uuid), `purchaseReturnId` (Uuid), `materialType` (VarChar(50)), `rawMaterialId` (Uuid), `packingMaterialId` (Uuid), `finishedProductId` (Uuid), `itemName` (VarChar(255)), `quantity` (Decimal(18, 4)) *(+2 more)* **[10]** | `purchaseReturnId -> PurchaseReturn.id`; `rawMaterialId -> RawMaterial.id`; `packingMaterialId -> PackingMaterial.id`; `finishedProductId -> FinishedProduct.id` | IDX: `[purchaseReturnId]` |
| `VendorPayment` | `vendor_payments` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `voucherNumber` (VarChar(50)), `vendorId` (Uuid), `paymentType` (VarChar(50)), `amount` (Decimal(18, 2)), `paymentDate` (Timestamptz(6)) *(+6 more)* **[14]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `vendorId -> Vendor.id` | UQ: `[companyId, voucherNumber]`; IDX: `[organizationId]`, `[companyId]`, `[vendorId]` |
| `VendorLedgerEntry` | `vendor_ledger_entries` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `vendorId` (Uuid), `entryType` (VarChar(50)), `referenceId` (VarChar(100)), `voucherNumber` (VarChar(100)), `description` (Text) *(+11 more)* **[19]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `vendorId -> Vendor.id`; `purchaseInvoiceId -> PurchaseInvoice.id`; `vendorPaymentId -> VendorPayment.id`; `purchaseReturnId -> PurchaseReturn.id` | IDX: `[organizationId]`, `[companyId]`, `[vendorId]`, `[sourceId]` (+1) |

### 8. Supporting & Auxiliary Operational Tables

*Tables in domain: 10*

| Model | PostgreSQL Table (`@@map`) | PK | Key Columns (Count) | Foreign Keys / Relations | Unique Constraints & Indexes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `PasswordResetToken` | `password_reset_tokens` | `id` | `id` (Uuid), `userId` (Uuid), `tokenHash` (VarChar(255)), `isUsed` (Boolean), `expiresAt` (Timestamptz(6)), `createdAt` (Timestamptz(6)) **[6]** | `userId -> User.id` | UQ: `tokenHash`; IDX: `[userId]`, `[tokenHash]` |
| `DomainEventOutbox` | `domain_event_outbox` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `actorId` (Uuid), `eventName` (VarChar(150)), `eventVersion` (Int), `aggregateType` (VarChar(100)), `aggregateId` (VarChar(100)) *(+10 more)* **[18]** | — | IDX: `[status, nextRetryAt, createdAt]`, `[organizationId]`, `[correlationId]` |
| `FileMetadata` | `file_metadata` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `provider` (VarChar(50)), `storageKey` (VarChar(500)), `bucket` (VarChar(100)), `originalFileName` (VarChar(255)), `mimeType` (VarChar(100)) *(+8 more)* **[16]** | — | UQ: `storageKey`; IDX: `[organizationId, entityType, entityId]`, `[companyId]`, `[uploadedById]` |
| `ApprovalRule` | `approval_rules` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `documentType` (VarChar(50)), `minAmount` (Decimal(18, 2)), `maxAmount` (Decimal(18, 2)), `ruleConfig` (Json), `isActive` (Boolean) *(+2 more)* **[10]** | `organizationId -> Organization.id` | IDX: `[organizationId, documentType]` |
| `ApprovalHistory` | `approval_history` | `id` | `id` (Uuid), `requestId` (Uuid), `actorId` (Uuid), `action` (VarChar(50)), `level` (Int), `comments` (Text), `createdAt` (Timestamptz(6)) **[7]** | `requestId -> ApprovalRequest.id` | IDX: `[requestId]` |
| `RequestForQuotation` | `request_for_quotations` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `rfqNumber` (VarChar(50)), `prId` (Uuid), `title` (VarChar(200)), `issueDate` (Date), `deadline` (Date) *(+5 more)* **[13]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `prId -> PurchaseRequisition.id` | UQ: `[companyId, rfqNumber]`; IDX: `[organizationId, status]` |
| `ProductBatch` | `product_batches` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `finishedProductId` (Uuid), `batchNumber` (VarChar(100)), `manufacturingDate` (Date), `expiryDate` (Date), `initialQuantity` (Decimal(18, 4)) *(+7 more)* **[15]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `finishedProductId -> FinishedProduct.id` | UQ: `[finishedProductId, batchNumber]`; IDX: `[organizationId]`, `[companyId]`, `[finishedProductId]`, `[batchNumber]` (+1) |
| `QcParameter` | `qc_parameters` | `id` | `id` (Uuid), `specificationId` (Uuid), `parameterName` (VarChar(200)), `minimumValue` (Decimal(18, 6)), `maximumValue` (Decimal(18, 6)), `targetValue` (Decimal(18, 6)), `uom` (VarChar(50)), `testMethod` (VarChar(200)) *(+3 more)* **[11]** | `specificationId -> QcSpecification.id` | IDX: `[specificationId]` |
| `DocumentExtractionRecord` | `document_extractions` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `documentType` (VarChar(50)), `fileName` (VarChar(255)), `fileUrl` (VarChar(500)), `extractedData` (Json), `matchedEntityId` (VarChar(100)) *(+2 more)* **[10]** | `organizationId -> Organization.id`; `companyId -> Company.id` | IDX: `[organizationId]`, `[companyId]` |
| `ProductRateList` | `product_rate_lists` | `id` | `id` (Uuid), `organizationId` (Uuid), `companyId` (Uuid), `finishedProductId` (Uuid), `baseRate` (Decimal(18, 4)), `cashDiscountPercent` (Decimal(8, 2)), `minAllowedRate` (Decimal(18, 4)), `effectiveDate` (Timestamptz(6)) *(+3 more)* **[11]** | `organizationId -> Organization.id`; `companyId -> Company.id`; `finishedProductId -> FinishedProduct.id` | UQ: `[companyId, finishedProductId, phase]`; IDX: `[organizationId]`, `[companyId]`, `[finishedProductId]` |
