# SHEHSWAR ONE360 — Technical Architecture & Financial Rules Documentation

> **Reference Commit:** `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7` (branch `main`)  
> **Monorepo Orchestrator:** Turborepo `^2.1.2` + npm Workspaces (`npm@11.9.0`, Node `>=20.0.0`)  
> **Backend:** NestJS `10.4.4` (Express, TypeScript `5.6.2`, Prisma `5.20.0`, `decimal.js 10.4.3`)  
> **Frontend:** Next.js `14.2.14` (App Router, React `18.3.1`, TypeScript `5.6.2`)

---

## Table of Contents

1. [Monorepo & Workspace Architecture](#1-monorepo--workspace-architecture)
2. [Backend Application Architecture (NestJS)](#2-backend-application-architecture-nestjs)
   - [2.1 Bootstrap & Global HTTP Pipeline](#21-bootstrap--global-http-pipeline)
   - [2.2 Module Dependency Graph](#22-module-dependency-graph)
   - [2.3 Standard Response & Error Contracts](#23-standard-response--error-contracts)
   - [2.4 Transaction & Idempotency Layer](#24-transaction--idempotency-layer)
3. [Unified Web & Mobile Frontend Architecture (Next.js)](#3-unified-web--mobile-frontend-architecture-nextjs)
   - [3.1 Shared Frontend ERP Hook Layer](#31-shared-frontend-erp-hook-layer)
   - [3.2 Presentation Layers (Desktop vs Mobile)](#32-presentation-layers-desktop-vs-mobile)
   - [3.3 Display Code Sanitization & Historical Remark Formatting](#33-display-code-sanitization--historical-remark-formatting)
   - [3.4 Export & Direct Print Engine (PDF / Excel / Print)](#34-export--direct-print-engine-pdf--excel--print)
4. [Core Algorithms & Subsystems](#4-core-algorithms--subsystems)
   - [4.1 Multi-Keyword Typo-Tolerant Fuzzy Dealer Search](#41-multi-keyword-typo-tolerant-fuzzy-dealer-search)
   - [4.2 Persistent Attachment Storage & Security](#42-persistent-attachment-storage--security)
   - [4.3 OCR Hardening](#43-ocr-hardening)
5. [Financial Rules and Implemented Formulas](#5-financial-rules-and-implemented-formulas)
   - [5.1 Precision & Rounding Standards](#51-precision--rounding-standards)
   - [5.2 Authoritative Net Sales & Financial Year Boundaries](#52-authoritative-net-sales--financial-year-boundaries)
   - [5.3 Authoritative Dealer Collection Classification](#53-authoritative-dealer-collection-classification)
   - [5.4 Official Dealer Ledger Running Balance & Closing Receivable](#54-official-dealer-ledger-running-balance--closing-receivable)
   - [5.5 Commercial Scheme & Rate List Pricing Resolution](#55-commercial-scheme--rate-list-pricing-resolution)
   - [5.6 Sales Return Commission Deduction](#56-sales-return-commission-deduction)
   - [5.7 5-Tier Hierarchical Credit Control & Available Credit](#57-5-tier-hierarchical-credit-control--available-credit)
   - [5.8 Accounts Receivable FIFO Aging](#58-accounts-receivable-fifo-aging)
   - [5.9 Manufacturing & Product Costing Formulas](#59-manufacturing--product-costing-formulas)
   - [5.10 Employee Cost vs Sales Percentage](#510-employee-cost-vs-sales-percentage)
   - [5.11 Independent Sales Officer Payment & PR Reconciliation](#511-independent-sales-officer-payment--pr-reconciliation)
   - [5.12 Standard Chart of Accounts & Transaction Posting Matrix](#512-standard-chart-of-accounts--transaction-posting-matrix)
6. [Testing Architecture, Verification Results & Technical Limitations](#6-testing-architecture-verification-results--technical-limitations)

---

## 1. Monorepo & Workspace Architecture

SHEHSWAR ONE360 is structured as a single npm-workspace Turborepo monorepo containing 2 deployable applications and 5 shared internal packages:

```mermaid
flowchart LR
    subgraph Apps["Deployable Applications (apps/*)"]
        Web["@shehswar/web (Next.js 14 :3000)"]
        Api["@shehswar/api (NestJS 10 :4000)"]
    end

    subgraph Packages["Shared Workspace Packages (packages/*)"]
        Types["@shehswar/types (Enums, DTOs, Canonical RBAC Catalog)"]
        DB["@shehswar/database (Prisma Schema, Client, Migrations, Seeds)"]
        Config["@shehswar/config (Zod Environment Validation)"]
        Shared["@shehswar/shared (UUIDv7, ResponseBuilder, AppError, RequestContext)"]
        Logger["@shehswar/logger (Structured Pino Logging)"]
    end

    Web --> Types
    Web --> Shared
    Api --> Types
    Api --> DB
    Api --> Config
    Api --> Shared
    Api --> Logger
```

| Workspace Path | Package Name | Responsibility |
| :--- | :--- | :--- |
| `apps/api` | `@shehswar/api` | NestJS REST API (`48` controller classes across `41` files, `550` REST route bindings), Prisma business services, Swagger `/api/docs` |
| `apps/web` | `@shehswar/web` | Next.js App Router frontend (`167` TS/TSX files): Desktop ERP (`/`), Login (`/login`), Mobile (`/mobile`) |
| `packages/database` | `@shehswar/database` | Prisma `schema.prisma` (`127` models, `1` enum), `4` SQL migrations, database seeders |
| `packages/types` | `@shehswar/types` | Canonical `Action` & `Resource` enums, `STANDARD_ROLE_DEFINITIONS`, `SENSITIVE_PERMISSION_DEFINITIONS`, shared TypeScript DTOs |
| `packages/config` | `@shehswar/config` | Zod-validated environment schema (`env.schema.ts`) and `getConfig()` singleton |
| `packages/shared` | `@shehswar/shared` | `ResponseBuilder`, `AppError`, `ErrorCode`, `RequestContext` (AsyncLocalStorage correlation IDs), `uuidv7` |
| `packages/logger` | `@shehswar/logger` | Structured enterprise logger with correlation ID support |

---

## 2. Backend Application Architecture (NestJS)

### 2.1 Bootstrap & Global HTTP Pipeline

Configured in `apps/api/src/main.ts` and `apps/api/src/core/core.module.ts`:

```mermaid
flowchart LR
    Req["Incoming HTTP Request"] --> Corr["CorrelationMiddleware (X-Correlation-ID)"]
    Corr --> Body["BodyParser (JSON & URL-encoded limit: 5MB)"]
    Body --> JWT["1. JwtAuthGuard (Passport JWT + DB UserSession & Role Load)"]
    JWT --> RBAC["2. RbacGuard (@RequirePermissions / @RequireAnyPermission)"]
    RBAC --> Scope["3. DataScopeGuard (X-Company-ID Parent/Child/Field Isolation)"]
    Scope --> Pipe["ValidationPipe (whitelist, forbidNonWhitelisted, transform)"]
    Pipe --> LogInt["LoggingInterceptor"]
    LogInt --> IdemInt["IdempotentInterceptor"]
    IdemInt --> Ctrl["Controller & Service (GeoScopeService + Prisma TX)"]
    Ctrl --> TransInt["TransformInterceptor (ApiResponse Envelope)"]
    Ctrl -. "Exception" .-> ExFilter["GlobalExceptionFilter (Masks SQL/Internal Traces)"]
```

- **Server Binding:** `0.0.0.0:${PORT}` (default `4000`), graceful shutdown hooks enabled (`app.enableShutdownHooks()`).
- **CORS:** Allows configured `CORS_ORIGIN`, `localhost`, `127.0.0.1`, `.onrender.com`, and originless mobile/server requests with `credentials: true` and headers `Content-Type`, `Authorization`, `X-Correlation-ID`, `X-Organization-ID`, `X-Company-ID`.
- **OpenAPI / Swagger:** Auto-generated at `GET /api/docs` with Bearer JWT authentication support.

### 2.2 Module Dependency Graph

`AppModule` imports exactly 4 top-level domain modules:

1. **`CoreModule`:** Global providers (`GlobalExceptionFilter`, `LoggingInterceptor`, `IdempotentInterceptor`, `TransformInterceptor`, `JwtAuthGuard`, `RbacGuard`, `DataScopeGuard`), `DatabaseModule` (`PrismaService`), `IdempotencyModule`, and `GeoScopeService`.
2. **`PlatformModule`:** `AuthModule`, `AuthorizationModule`, `AuditModule`, `EventsModule`, `StorageModule`, `NotificationsModule`, `ApprovalsModule`, `SettingsModule`, `DocumentNumberingModule`, `FeatureFlagsModule`, `HealthModule`, `MasterDataModule`, `TransactionService`.
3. **`ProcurementModule`:** 8 controllers & services — `Vendor`, `PurchaseRequisition`, `Rfq`, `Quotation`, `QuotationComparison`, `PurchaseOrder`, `GoodsReceipt`, `VendorPerformance`.
4. **`OperationsModule`:** 31 controllers & 27 services — `Purchase`, `OperationalPo`, `Ocr`, `Intercompany`, `Sales` (Dealers, Orders, Invoices, Returns, DealerPayments, VendorPayments, WarehouseStock), `Costing`, `GatePass`, `Mobile` (legacy compatibility), `Pricing`, `MarketPerformance`, `Finance`, `CreditControl`, `ControlAudit`, `ConsolidatedReporting`, `AreaReporting`, `Vehicles`, `FinancialTransactions`, `ProvisionalReceipts`, `EmployeeCost`, `Batches`, `LedgerDrilldown`, `ExpenseManagement`, `SalesOfficerReconciliation`, `Attachments`, `Inventory`, `DealerLedger`, `CollectionMetrics`, `VendorLedger`.

### 2.3 Standard Response & Error Contracts

- **Success Envelope (`TransformInterceptor` + `ResponseBuilder.success`):**
  ```json
  {
    "success": true,
    "data": {},
    "meta": {
      "correlationId": "uuid",
      "timestamp": "2026-12-18T10:00:00.000Z",
      "durationMs": 14
    }
  }
  ```
- **Error Envelope (`GlobalExceptionFilter` + `ResponseBuilder.error`):**
  - Translates `AppError`, NestJS `HttpException` (including `class-validator` arrays → `VALIDATION_FAILED`), and Prisma `PrismaClientKnownRequestError` (`P2002` → `409 Conflict`, `P2025` → `404 Not Found`, `P2003` → `400 Bad Request`) without ever exposing raw SQL or internal stack traces.

### 2.4 Transaction & Idempotency Layer

- Multi-step financial and inventory writes run inside atomic `prisma.$transaction(...)` blocks via `TransactionService`.
- **Database-Enforced Financial Idempotency:** PostgreSQL partial unique indexes (`uq_dealer_ledger_active_sale_invoice`, `uq_dealer_ledger_active_sales_return`, `uq_dealer_ledger_active_payment`, `uq_journal_entry_active_source`, `uq_so_recon_active_pr_number`, `uq_so_recon_active_source_ft`, `uq_so_recon_active_payment_ref`) guarantee at the storage engine level that double-clicks, network retries, or re-executed migrations can never double-post an active financial document.

---

## 3. Unified Web & Mobile Frontend Architecture (Next.js)

### 3.1 Shared Frontend ERP Hook Layer

Located in `apps/web/src/hooks/erp/`, six canonical functional hooks eliminate duplicate business logic between Desktop (`/`) and Mobile (`/mobile`):

| Hook / Module | Path | Shared Functional Responsibility | Consumers |
| :--- | :--- | :--- | :--- |
| `useDealerSearch` | `apps/web/src/hooks/erp/useDealerSearch.ts` | Multi-keyword fuzzy dealer search, company/officer scoping, address formatting | `DealerSearchSelect`, `MobileSalesOrderForm`, `MobileProvisionalReceiptForm`, `MobileSalesOfficerWorkspace`, `MobileRegionalManagerWorkspace` |
| `useDealerLedger` | `apps/web/src/hooks/erp/useDealerLedger.ts` | Official Dealer Ledger fetching, date filtering, confirmed-order `Ack` mutation (`readOnlyAck` toggle) | `DealerLedgerModal.tsx`, `MobileDealerLedgerSheet.tsx` |
| `useSalesOrderEngine` | `apps/web/src/hooks/erp/useSalesOrderEngine.ts` | Scheme → Rate List price resolution, live stock/batch fetching, credit pre-check, SO creation/resubmission, Stage-1/Stage-2 approval & rejection helpers | `SalesOrdersView.tsx`, `MobileSalesOrderForm.tsx`, `MobileRegionalManagerWorkspace.tsx`, `MobileSalesOfficerWorkspace.tsx` |
| `useProvisionalReceiptEngine` | `apps/web/src/hooks/erp/useProvisionalReceiptEngine.ts` | PR submission, optional file compression & attachment upload, authenticated attachment preview URL loader, approval/rejection/resubmission | `ProvisionalReceiptsView.tsx`, `MobileProvisionalReceiptForm.tsx`, `MobileRegionalManagerWorkspace.tsx`, `MobileSalesOfficerWorkspace.tsx` |
| `useAreaReporting` | `apps/web/src/hooks/erp/useAreaReporting.ts` | All 38 report catalog loading, 16-KPI dashboard, cascading filters, report pagination, drill-down history stack, `exportAll=true` exports | `AreaReportingWorkspace.tsx`, `MobileRegionalManagerWorkspace.tsx` |
| `useEmployeeExpenseApprovals` | `apps/web/src/hooks/erp/useEmployeeExpenseApprovals.ts` | Geo-scoped employee expense queue, approve & reject mutations | `EmployeeCostView.tsx`, `MobileRegionalManagerWorkspace.tsx` |

### 3.2 Presentation Layers (Desktop vs Mobile)

- **Desktop ERP (`apps/web/src/app/page.tsx`):** Wrapped in `AppShell` (`Sidebar`, `TopHeader`, `CommandMenu`). Enforces `isRoutePermittedForUser(route, user)` (`apps/web/src/lib/rbac.ts`) and hides Parent-only manufacturing screens (`product-costing`, `formula-boms`, `raw-materials`, `packing-materials`, `material-categories`) whenever a Child Company is active.
- **Mobile Workspace (`apps/web/src/app/mobile/page.tsx`):** Strictly renders `MobileRegionalManagerWorkspace` for `ROLE_BUSINESS_MANAGER` and `MobileSalesOfficerWorkspace` for `ROLE_SALES_OFFICER` (plus Admin preview switcher). Desktop auto-redirects non-admin `ROLE_SALES_OFFICER` and `ROLE_BUSINESS_MANAGER` users on `< 768px` screens to `/mobile` unless `?desktop=1` is present.

### 3.3 Display Code Sanitization & Historical Remark Formatting

Both backend (`CollectionMetricsService`: `stripInternalEntityCode`, `formatHistoricalRemark`) and frontend (`apps/web/src/lib/display-cleanup.ts`) share identical sanitization rules:

- Strips bracketed (`[FG-000036]`), prefixed (`FG-000036 — `, `VEN-000001 — `, `CH-001 — `, `WH-001 — `, `10-57-019 — `), parenthesized (`(CH-001)`), and trailing UUID identifiers **purely at display time** without modifying stored database records.
- Preserves business document numbers (`PR-`, `SI-`, `SO-`, `SR-`, `INV-`, `JV-`, `PO-`, `GRN-`, `GP-`, `DRCPT-`, `VPAY-`, `IC-`, `REV-`, `BATCH-`, `DP-`, `CR-`, `BR-`, `CP-`, `BP-`), product pack sizes (`1000ML`, `250gm`, `70%`), and commercial scheme short codes.
- Converts legacy imported JSON remarks (`[LEGACY-SG1-DRAFT] {...}`, `[LEGACY-CNT-ST2-DRAFT] {...}`) and `[INTERCOMPANY_TRANSFER]` metadata into concise human-readable descriptions (`Historical Import (SG1) • Source: ...`, `Historical Sales Return (ST2) • Source: ...`, `Intercompany Transfer`).

### 3.4 Export & Direct Print Engine (PDF / Excel / Print)

- **`apps/web/src/lib/area-reporting-export.ts`:** Powers `exportAreaReportToPdf`, `exportAreaReportToExcel` (`.xls`), and `directPrintAreaReport` for all 38 Area Accounts reports across Desktop and Mobile. Always queries `exportAll=true` so exported row counts and totals match on-screen aggregates 100%. Supports landscape layouts and one-dealer-per-page pagination for `LEDGER_PARTY_SIMPLE_SEPARATE`.
- **`apps/web/src/lib/pdf-export.ts`:** Renders company-branded headers (selected Company Name + uploaded `logoUrl`), clean multi-line product name wrapping inside item rows, and Return Commission % / Deducted PKR callouts on Dealer Ledgers.

---

## 4. Core Algorithms & Subsystems

### 4.1 Multi-Keyword Typo-Tolerant Fuzzy Dealer Search

Implemented identically in backend (`apps/api/src/operations/sales/dealer-search.util.ts`) and frontend (`DealerSearchSelect`):

- **Normalization:** Lowercases query, strips punctuation, and splits into order-independent whitespace tokens. Every token must match at least one searchable attribute (`AND` semantics across tokens, `OR` across attributes).
- **Weighted Searchable Attributes (11 fields):**
  1. Territory Code (`1.35`)
  2. Dealer Name (`1.30`)
  3. Shop / Business Name (`1.25`)
  4. Dealer Code (`1.20` — hidden in display, searchable internally)
  5. Territory Name (`1.15`)
  6. Zone Name (`1.00`)
  7. Region Name (`0.95`)
  8. Assigned Sales Officer Name(s) (`0.95`)
  9. City (`0.90`)
  10. Address (`0.85`)
  11. Phone (`0.70`)
- **Typo Tolerance (`levenshteinDistance`):** Exact match (`120×w`), prefix match (`105×w`), substring (`90×w`), word-prefix (`95×w`), bounded Levenshtein distance (`maxDist = 2` for tokens `>= 6` chars, `maxDist = 1` for tokens `4–5` chars, `0` for `< 4` chars) including prefix-truncated fuzzy matching (`SHP Hafiz Trage` matches `Hafiz Traders`).

### 4.2 Persistent Attachment Storage & Security

Implemented in `apps/api/src/operations/attachments/attachments.service.ts`:

- **Storage Root Resolution:**
  1. `process.env.SHEHSWAR_STORAGE_DIR` (if configured), else
  2. `C:\ShehswarServer\storage\attachments` (on Windows production servers, strictly outside rotating Controller V3 release directories), else
  3. `<cwd>/storage/attachments` (local development).
- **Storage Layout:** `<storageRoot>/<companyId>/<uuidv7><ext>` with metadata persisted in `document_attachments`.
- **Upload Constraints:** Strict MIME allowlist (`image/jpeg`, `image/jpg`, `image/png`, `image/webp`, `application/pdf`), max size **10 MB**, filename sanitization.
- **Access Control:** Authenticated download (`GET /api/v1/attachments/:id/file`) validates company isolation and `GeoScopeService.assertDealerAccess` for non-company-wide roles; deletion is restricted to the uploader or an Administrator and blocked once a linked PR is `APPROVED` or `POSTED`.

### 4.3 OCR Hardening

Audited in `apps/api/src/operations/ocr/ocr.service.ts`:
- `BANK_RECEIPT` OCR extraction is strictly read-only suggestion parsing and **never** auto-creates master `Vendor`, `Warehouse`, or `FinishedProduct` rows. Mobile PR submission uses direct persistent camera/gallery/PDF attachment upload (`POST /api/v1/attachments/upload`) rather than unverified OCR auto-entry.

---

## 5. Financial Rules and Implemented Formulas

### 5.1 Precision & Rounding Standards

- **Database Precision:** Monetary columns use PostgreSQL `DECIMAL(18,2)`; quantity and unit cost columns use `DECIMAL(18,4)`.
- **Runtime Precision:** Critical ledger recalculations, invoice/return totals, and reconciliation running balances use `Prisma.Decimal` / `decimal.js` (`ROUND_HALF_UP`). Display/aggregation rounding uses `roundMoney(val) = Math.round((val + Number.EPSILON) * 100) / 100`.

### 5.2 Authoritative Net Sales & Financial Year Boundaries

- **Posted Sales Filter:** Only `SalesInvoice` rows where `(financialPostingStatus = 'POSTED' OR postingStatus = 'POSTED')`, `financialPostingStatus != 'REVERSED'`, and `isDeliveryChallan != true` count as sales. Draft orders, delivery challans, and unposted invoices contribute **0**.
- **Net Sales Formula:**
  $$\text{Net Sales} = \sum \text{Posted Sales Invoice Net Amounts} - \sum \text{Posted Sales Return Net Amounts}$$
- **Pakistani Financial Year (`resolveFinancialYearRange`):** Runs **July 1 (`00:00:00 UTC`)** to **June 30 (`23:59:59.999 UTC`)** of the following year (e.g., `FY 2026-27` = `2026-07-01` through `2027-06-30`).

### 5.3 Authoritative Dealer Collection Classification

Single source of truth in `apps/api/src/operations/ledger/collection-metrics.service.ts`:

1. Derived strictly from posted `DealerLedgerEntry` records (`entryType IN ['PAYMENT_RECEIPT', 'PR_ALLOCATION', 'PR_REVERSAL', 'PAYMENT_REVERSAL', 'COLLECTION_REVERSAL']`) joined with source `DealerPayment` / `ProvisionalReceipt` metadata.
2. **Zero Double Counting:** Auto-generated `FinancialTransaction` PR clearing mirrors (`PR-TX-*`) are never summed on top of `PR_ALLOCATION` ledger entries.
3. **Exclusions:**
   - Draft, `PENDING_APPROVAL`, Cancelled, or Reversed payments/PRs contribute **0** (classified `REVERSED` / `NON_COLLECTION`).
   - PRs with `paymentMethod = 'OTHER'` are classified `ADJUSTMENT_PR` (credit adjustment, **not** cash collection).
   - For PRs containing expense lines (`ProvisionalReceiptProduct.packSize = 'EXPENSE'`), eligible cash collection is:
     $$\text{Eligible Cash Collection} = \max(0,\ \text{Dealer Credit} - \text{Proportional Expense Total})$$
   - Expense-only PRs (`EXPENSE_ONLY_PR`) contribute **0** to cash collections.
4. **Collection / Recovery Percentage (`computeCollectionPercent`):**
   $$\text{Collection \%} = \begin{cases} 0 & \text{if } \text{Net Sales} \le 0 \\ \text{round}_2\!\left(\dfrac{\text{Total Actual Collection}}{\text{Total Net Sales}} \times 100\right) & \text{if } \text{Net Sales} > 0 \end{cases}$$
   *(Deliberately uncapped above 100% so prior-period receivable recoveries are reflected accurately.)*

### 5.4 Official Dealer Ledger Running Balance & Closing Receivable

- **Deterministic Chronological Order:** Sorted strictly by `(entryDate ASC, createdAt ASC, id ASC)`.
- **Running Balance Formula:**
  $$\text{Running Balance}_t = \text{Running Balance}_{t-1} + \text{Debit}_t - \text{Credit}_t$$
- **Closing Receivable Identity:**
  $$\text{Closing Receivable} = \text{Opening Balance} + \text{Posted Sales} - \text{Posted Collections} - \text{Net Sales Returns} \pm \text{Financial Adjustments}$$
- After recalculation, `Dealer.currentBalance` is synchronized with the final chronological running balance. Pre-existing opening balances and payments are never overwritten; balance discrepancies are reported prior to mutation.

### 5.5 Commercial Scheme & Rate List Pricing Resolution

Authoritative engine in `PricingService.resolvePrice` (`POST /api/v1/pricing/resolve`):

1. Resolves active `PricingScheme` + active `RateList` → latest active `RateListVersion` → `RateListItem` for the requested `finishedProductId` within the active company (never falls back to manufacturing Product Costing).
2. **Single-Application Discount Math (No Double Discount):**
   $$\text{Discount Per Unit} = \text{round}_2\!\left(\text{Base Rate} \times \frac{\text{Discount \%}}{100}\right)$$
   $$\text{Net Unit Rate} = \text{round}_2(\text{Base Rate} - \text{Discount Per Unit})$$
   $$\text{Line Total} = \text{round}_2(\text{Net Unit Rate} \times \text{Quantity})$$
3. Manual rate/discount overrides require Administrator authority (`GeoScopeService.assertAdminOnly`); Sales Officers and Regional Managers always receive server-authoritative Rate List pricing.

### 5.6 Sales Return Commission Deduction

Implemented in `SalesService.createSalesReturn`:

$$\text{Gross Return Value} = \sum (\text{Return Qty}_i \times \text{Net Unit Rate}_i)$$
$$\text{Return Commission Deducted} = \text{round}_2\!\left(\text{Gross Return Value} \times \frac{\text{Return Commission \%}}{100}\right)$$
$$\text{Net Dealer Credit} = \text{round}_2(\text{Gross Return Value} - \text{Return Commission Deducted})$$

Both `returnCommissionPercent` and `returnCommissionAmount` are persisted on `SalesReturn` and displayed explicitly in Dealer Ledger UI and PDFs.

### 5.7 5-Tier Hierarchical Credit Control & Available Credit

Implemented in `CreditControlService`:

- **Hierarchy:** `DEALER → SALES_OFFICER → TERRITORY → ZONE → REGION` (plus `COMPANY`).
- **Exposure:** Sum of `max(0, Dealer.currentBalance)` across all unique dealers belonging to the evaluated tier.
- **Available Credit (`computeAvailableCredit`):**
  $$\text{Available Credit} = \max(0,\ \text{Approved Credit Limit} - \max(0,\ \text{Outstanding Exposure}))$$
- **Percentage Credit Lock:** Configurable `creditControlMode` (`AMOUNT`, `PERCENTAGE`, `BOTH`), default `nearLimitThresholdPercent = 85%`, `maxCreditPercentage = 20%`.
- **Enforcement:** `CASH` payment terms do not increase credit exposure. If a `CREDIT` order breaches an active tier limit, the Sales Order automatically enters `CREDIT_HOLD` until either a payment reduces exposure or an Administrator approves a `CreditOverrideRequest`.

### 5.8 Accounts Receivable FIFO Aging

Implemented in `AreaReportingService` (`LEDGER_AR_AGING`):

- Matches a dealer's current positive receivable balance against posted sales invoices in chronological order (oldest unpaid / FIFO basis) across configurable day buckets (default: **Current**, **1–30 days**, **31–60 days**, **61–90 days**, **91–120 days**, **Above 120 days**).

### 5.9 Manufacturing & Product Costing Formulas

Implemented in `CostingService` (Parent Manufacturing Company only):

- **Costing Methods:** `WEIGHTED_AVERAGE` (default — reads `WarehouseStock.averageCost`, falls back to material master), `LATEST_PURCHASE` (`lastPurchaseCost`), or `STANDARD` (`standardCost`).
- **Bulk Container Conversion:** If `purchaseConversionFactor > 1`, `Base Unit Cost = Container Cost ÷ purchaseConversionFactor`.
- **BOM Allocation:**
  $$\text{Total Volume} = \text{Production Qty} \times \text{Pack Size}$$
  $$\text{RM Cost per Base Unit} = \frac{\text{Total RM Cost}}{\text{Total Volume}}, \qquad \text{RM Cost per Pack} = \text{RM Cost per Base Unit} \times \text{Pack Size}$$
  $$\text{Total Batch Cost} = \text{Total RM Cost} + \text{Total Packaging Cost} + \text{Other / Contractor Cost}$$
  $$\text{Cost per Finished Unit} = \frac{\text{Total Batch Cost}}{\text{Finished Output Qty}}$$

### 5.10 Employee Cost vs Sales Percentage

Implemented in `EmployeeCostService`:

$$\text{Employee Cost \%} = \frac{\text{Posted Employee Salaries} + \text{Approved Fuel Expenses} + \text{Approved Field Expenses}}{\text{Posted Employee Net Sales}} \times 100$$

*(Vehicle capital asset repairs/bearings are excluded unless explicitly configured in policy.)* Status classifies into `WITHIN_LIMIT`, `NEAR_LIMIT`, `LIMIT_REACHED`, `LIMIT_EXCEEDED`, `NO_SALES`, `REVIEW_REQUIRED`, `PENDING_APPROVAL`, or `BLOCKED`.

### 5.11 Independent Sales Officer Payment & PR Reconciliation

Implemented in `SalesOfficerReconciliationService` (`sales_officer_reconciliation_entries`, `sales_officer_reconciliation_audits`):

- **Formula (Prisma `Decimal`, `ROUND_HALF_UP`):**
  $$\text{Running Balance}_t = \text{Running Balance}_{t-1} + \text{Received Amount}_t - \text{PR Amount}_t$$
- **Status Classification (`classifyReconciliationBalance`):**
  - `Running Balance > 0` → `PR_PENDING` (**PR Pending**)
  - `Running Balance = 0` → `FULLY_RECONCILED` (**Fully Reconciled**)
  - `Running Balance < 0` → `PAYMENT_PENDING` (**Payment Pending** — negative balances preserved)
- **Strict Isolation & Expense Exclusion (`isEligibleOfficerRemittance`):**
  - Only `POSTED` `CASH_RECEIPT` or `BANK_RECEIPT` explicitly flagged as `isSalesOfficerRemittance = true`, `partyType = 'SALES_OFFICER_REMITTANCE'`, or `[SO-REMITTANCE]` in remarks may mirror into reconciliation.
  - Strictly excludes `CASH_PAYMENT`, `BANK_PAYMENT`, `PR-TX-*` clearing vouchers, any entry linked to `expenseHeadId`/`expenseSubCategoryId`/`expenseItemId`, divisions `SALES_EXPENSE`/`GENERAL_EXPENSE`/`MISCELLANEOUS_EXPENSE`/`LIABILITY`, and keyword matches (`salary`, `fuel`, `petrol`, `diesel`, `vehicle`, `repair`, `maintenance`, `freight`, `bilty`, `office expense`, `bills`, `travel`, `rent`, `wages`, `bonus`, `allowance`).

### 5.12 Standard Chart of Accounts & Transaction Posting Matrix

#### 23 Default System Chart of Accounts (`FinanceService.DEFAULT_ACCOUNTS`)

| Code | Account Name | Type | Category |
| :--- | :--- | :--- | :--- |
| `101000` | Cash on Hand | ASSET | CURRENT_ASSET |
| `102000` | Operating Bank Account | ASSET | CURRENT_ASSET |
| `103000` | Accounts Receivable (Trade Debtors) | ASSET | CURRENT_ASSET |
| `103500` | Collection Clearing (Unallocated PR) | ASSET | CURRENT_ASSET |
| `104000` | Finished Goods Inventory | ASSET | CURRENT_ASSET |
| `105000` | Raw & Packing Materials Inventory | ASSET | CURRENT_ASSET |
| `201000` | Accounts Payable (Trade Creditors) | LIABILITY | CURRENT_LIABILITY |
| `202000` | Sales Tax Payable (STRN) | LIABILITY | CURRENT_LIABILITY |
| `203000` | Salaries & Wages Payable | LIABILITY | CURRENT_LIABILITY |
| `301000` | Share Capital / Owner Equity | EQUITY | EQUITY |
| `302000` | Retained Earnings | EQUITY | EQUITY |
| `401000` | Sales Revenue - Commercial Goods | REVENUE | OPERATING_REVENUE |
| `402000` | Sales Discounts & Trade Rebates | REVENUE | OPERATING_REVENUE |
| `403000` | Sales Returns & Allowances | REVENUE | CONTRA_REVENUE |
| `501000` | Cost of Goods Sold (COGS) | EXPENSE | COGS |
| `601000` | General & Administrative Expenses | EXPENSE | OPERATING_EXPENSE |
| `602000` | Selling & Distribution Expenses | EXPENSE | OPERATING_EXPENSE |
| `603000` | Marketing & Field Schemes Expenses | EXPENSE | OPERATING_EXPENSE |
| `604000` | Freight & Transportation Charges | EXPENSE | OPERATING_EXPENSE |
| `605000` | Utilities & Communication Expenses | EXPENSE | OPERATING_EXPENSE |
| `606000` | Vehicle & Fuel Expenses | EXPENSE | OPERATING_EXPENSE |
| `607000` | Salaries & Staff Expenses | EXPENSE | OPERATING_EXPENSE |
| `609000` | Miscellaneous & Other Operating Expenses | EXPENSE | OPERATING_EXPENSE |

#### When Transactions Hit Official Ledgers & Inventory

| Business Action / Stage | Dealer / Vendor Ledger | General Ledger (GL) | Warehouse Inventory / Stock |
| :--- | :--- | :--- | :--- |
| **Sales Order Created (`PENDING_RM_APPROVAL` / `CREDIT_HOLD`)** | None | None | **Reserves** stock (`reservedQuantity` increases) |
| **Sales Order RM Stage-1 / Admin Stage-2 Approved** | None | None | Remains reserved (no deduction yet) |
| **Sales Invoice Saved as `DRAFT`** | None | None | None |
| **Sales Invoice Posted (`NORMAL`)** | **Debit** Dealer (`SALE_INVOICE`, Net Amount) | **Dr** `103000` AR (+ `402000` Discount) / **Cr** `401000` Revenue (+ `202000` Tax); **Dr** `501000` COGS / **Cr** `104000` FG Inventory | **Deducts** Batch & `WarehouseStock` (`SALE`) |
| **Sales Invoice Posted (`HISTORICAL` CLI)** | **Debit** Dealer (`SALE_INVOICE`, original invoice date) | **Dr** `103000` AR / **Cr** `401000` Revenue (original invoice date; zero COGS) | **None** (`inventoryPostingStatus = PENDING`) |
| **Sales Return Posted (`NORMAL`)** | **Credit** Dealer (`SALES_RETURN`, Net Credit after Commission %) | **Dr** `403000` Sales Returns / **Cr** `103000` AR | **Adds** Batch & `WarehouseStock` (`SALES_RETURN`) |
| **Provisional Receipt Submitted (`PENDING_APPROVAL`)** | None | None | None |
| **Provisional Receipt Approved & Posted (`POSTED`)** | **Credit** Dealer (`PR_ALLOCATION`) | **Dr** `101000`/`102000` Cash-Bank → `103500` Clearing → **Cr** `103000` AR (& Expense Heads if allocated) | None |
| **Dealer Cash/Bank Payment Posted** | **Credit** Dealer (`PAYMENT_RECEIPT`) | **Dr** `101000`/`102000` Cash-Bank / **Cr** `103000` AR | None |
| **Purchase Invoice Posted** | **Credit** Vendor (`PURCHASE_INVOICE`) | **Dr** `105000` RM/PM Inventory / **Cr** `201000` AP | **Adds** `WarehouseStock` (`PURCHASE`) & updates Weighted Avg Cost |
| **Production Costing Posted (`POST`)** | None | Optional production valuation | **Deducts** RM/PM (`PRODUCTION_OUT`); **Adds** FG Batch & Stock (`PRODUCTION_IN`) |
| **SO Payment & PR Reconciliation Entry** | **None (Strictly Isolated)** | **None (Strictly Isolated)** | **None** |

---

## 6. Testing Architecture, Verification Results & Technical Limitations

### Executed Automated Tests (Commit `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`)

| Test Layer | Command / Harness | Verified Outcome |
| :--- | :--- | :--- |
| Prisma Schema Validation | `npx prisma validate` | **PASS** |
| Monorepo Compilation | `packages/types`, `apps/api`, `apps/web` builds | **PASS** |
| Jest Unit Tests (6 Suites) | `unified-mobile-workflow.spec.ts`, `area-reporting.spec.ts`, `collection-metrics.spec.ts`, `sales-officer-reconciliation.spec.ts`, `so-pr-improvements.spec.ts`, `historical-posting.spec.ts` | **PASS — 6/6 suites, 50/50 tests** |
| Live PostgreSQL 18 + HTTP E2E | `scripts/test-unified-mobile-e2e.cjs` on isolated DB (`shehswar_mobile_e2e_test`, dropped post-run) | **PASS — 19/19 steps** (real `prisma migrate deploy`, 38/38 Area Reports RM-vs-Admin parity, 14/14 financial/credit/pricing mutation blocks `403`, RM Region-1 employee expense approval + Region-2/SO `403`, optional-attachment PR workflow, legacy orders preserved) |

### Technical Limitations & Unverified Scope
- **Interactive Chrome DevTools Browser E2E:** Not executed on this development machine; scheduled for post-deployment verification on the live server.
- **Standalone Redis Requirement:** `env.schema.ts` defines Redis settings (`REDIS_HOST`, `REDIS_PORT`) for caching/queues; the core ERP synchronous REST API and PostgreSQL operations function directly against PostgreSQL.
- **Legacy Mobile Controller (`/api/mobile/*`):** Maintained strictly for backward compatibility; all active mobile views use `/api/v1/*`.
