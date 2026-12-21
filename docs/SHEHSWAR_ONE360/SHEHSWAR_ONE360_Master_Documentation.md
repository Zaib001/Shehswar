# SHEHSWAR ONE360 — Complete ERP Master Documentation

> **Reference Commit:** `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7` (branch `main`)  
> **System Version:** `1.0.0` (Unified Web & Mobile ERP Architecture)  
> **Database Engine:** PostgreSQL (`shehswar_one360`) via Prisma ORM (`5.20.0`) — 127 Models, 1 Enum, 4 Migrations  
> **API Surface:** NestJS `10.4.4` — 48 Controller Classes (41 files), 550 REST Route Bindings  
> **Frontend Application:** Next.js `14.2.14` / React `18.3.1` — Desktop ERP (`/`) & Unified Mobile Workspace (`/mobile`)

---

## Table of Contents

1. [Documentation Suite Index](#1-documentation-suite-index)
2. [System Overview](#2-system-overview)
   - [2.1 Business Objectives](#21-business-objectives)
   - [2.2 Complete System Architecture](#22-complete-system-architecture)
   - [2.3 Technology Stack](#23-technology-stack)
   - [2.4 Unified Web and Mobile Architecture](#24-unified-web-and-mobile-architecture)
   - [2.5 Multi-Company Structure](#25-multi-company-structure)
   - [2.6 Organizational and Geographical Hierarchy](#26-organizational-and-geographical-hierarchy)
3. [Complete Module Documentation](#3-complete-module-documentation)
   - [3.1 Dashboard](#31-dashboard)
   - [3.2 Master Data](#32-master-data)
   - [3.3 Organizations and Companies](#33-organizations-and-companies)
   - [3.4 Plants, Branches and Departments](#34-plants-branches-and-departments)
   - [3.5 Warehouses](#35-warehouses)
   - [3.6 Employees](#36-employees)
   - [3.7 Materials and Products](#37-materials-and-products)
   - [3.8 Product Costing and Manufacturing](#38-product-costing-and-manufacturing)
   - [3.9 Procurement](#39-procurement)
   - [3.10 Inventory and Batch Management](#310-inventory-and-batch-management)
   - [3.11 Sales Orders](#311-sales-orders)
   - [3.12 Invoices and Sales Returns](#312-invoices-and-sales-returns)
   - [3.13 Schemes and Rate Lists](#313-schemes-and-rate-lists)
   - [3.14 Dealers and Credit Control](#314-dealers-and-credit-control)
   - [3.15 Provisional Receipts (PR)](#315-provisional-receipts-pr)
   - [3.16 Cash and Bank](#316-cash-and-bank)
   - [3.17 Financial Transactions](#317-financial-transactions)
   - [3.18 Accounts and Ledgers](#318-accounts-and-ledgers)
   - [3.19 Employee Expenses](#319-employee-expenses)
   - [3.20 Vehicles and Infrastructure](#320-vehicles-and-infrastructure)
   - [3.21 Sales Targets and Performance](#321-sales-targets-and-performance)
   - [3.22 Sales Officer Payment and PR Reconciliation](#322-sales-officer-payment-and-pr-reconciliation)
   - [3.23 Area Accounts and All 38 Reports](#323-area-accounts-and-all-38-reports)
   - [3.24 Notifications](#324-notifications)
   - [3.25 User and Permission Management](#325-user-and-permission-management)
   - [3.26 Mobile Application](#326-mobile-application)
4. [Complete Business Workflows](#4-complete-business-workflows)
   - [4.1 Procurement to Inventory](#41-procurement-to-inventory)
   - [4.2 Manufacturing and Product Costing](#42-manufacturing-and-product-costing)
   - [4.3 Sales Order to Invoice and Split Posting](#43-sales-order-to-invoice-and-split-posting)
   - [4.4 Two-Stage Sales Order Approval](#44-two-stage-sales-order-approval)
   - [4.5 Credit Override Approval](#45-credit-override-approval)
   - [4.6 Pricing Override Governance](#46-pricing-override-governance)
   - [4.7 Provisional Receipt Submission, Approval and Posting](#47-provisional-receipt-submission-approval-and-posting)
   - [4.8 Dealer Collection and Ledger Reconciliation](#48-dealer-collection-and-ledger-reconciliation)
   - [4.9 Employee Expense Approval](#49-employee-expense-approval)
   - [4.10 Inventory Movement and Intercompany Transfer](#410-inventory-movement-and-intercompany-transfer)
   - [4.11 Sales Returns with Commission Deduction](#411-sales-returns-with-commission-deduction)
   - [4.12 Regional Performance and Area Accounts Reporting](#412-regional-performance-and-area-accounts-reporting)
5. [Financial Rules and Calculations Summary](#5-financial-rules-and-calculations-summary)
6. [Testing, Implementation Status and Production Readiness](#6-testing-implementation-status-and-production-readiness)
   - [6.1 Completed Functionality](#61-completed-functionality)
   - [6.2 Automated Verification Results](#62-automated-verification-results)
   - [6.3 Security Controls](#63-security-controls)
   - [6.4 Known Limitations and Unverified Functionality](#64-known-limitations-and-unverified-functionality)
   - [6.5 Production Readiness Assessment](#65-production-readiness-assessment)

---

## 1. Documentation Suite Index

This master document is the central entry point to the complete **SHEHSWAR ONE360** documentation package stored in `docs/SHEHSWAR_ONE360/`:

| # | Document | File | Primary Audience |
| :--- | :--- | :--- | :--- |
| 1 | **Master Documentation** | [SHEHSWAR_ONE360_Master_Documentation.md](./SHEHSWAR_ONE360_Master_Documentation.md) | Executives, Architects, Project Leads, Auditors |
| 2 | **User Manual (Web & Mobile)** | [SHEHSWAR_ONE360_User_Manual.md](./SHEHSWAR_ONE360_User_Manual.md) | Admins, Accountants, Warehouse Masters, Regional Managers, Sales Officers |
| 3 | **Technical Documentation** | [SHEHSWAR_ONE360_Technical_Documentation.md](./SHEHSWAR_ONE360_Technical_Documentation.md) | Software Engineers, Financial Systems Engineers |
| 4 | **Complete API Reference** | [SHEHSWAR_ONE360_API_Reference.md](./SHEHSWAR_ONE360_API_Reference.md) | Backend/Frontend Developers, Integrators, QA |
| 5 | **Database Documentation** | [SHEHSWAR_ONE360_Database_Documentation.md](./SHEHSWAR_ONE360_Database_Documentation.md) | DBAs, Data Engineers, Auditors |
| 6 | **Roles & Permissions Matrix** | [SHEHSWAR_ONE360_Roles_and_Permissions.md](./SHEHSWAR_ONE360_Roles_and_Permissions.md) | Security Officers, System Administrators |
| 7 | **Deployment & Maintenance** | [SHEHSWAR_ONE360_Deployment_and_Maintenance.md](./SHEHSWAR_ONE360_Deployment_and_Maintenance.md) | DevOps, Production Server Operators |

---

## 2. System Overview

### 2.1 Business Objectives

**SHEHSWAR ONE360** is a multi-company agrochemical manufacturing, distribution, accounting, and field-force ERP/CRM platform built for group operations (Parent Manufacturing Company **Shehswar** and Child Distribution Companies such as **Agriventure Pakistan**, **Nectar**, and **Concept AG**).

Its core business objectives are:

- **Single Source of Truth:** Consolidate procurement, BOM-based agrochemical formulation/costing, multi-warehouse batch inventory, intercompany stock transfers, commercial scheme pricing, 5-tier credit control, sales invoicing, dealer ledgers, double-entry General Ledger accounting, provisional receipts (PR), and 38 geographical Area Accounts reports into one authoritative PostgreSQL database.
- **Strict Multi-Company & Geographical Governance:** Allow Parent Company leadership to monitor consolidated group performance while keeping Child Distribution Companies strictly isolated from Parent manufacturing costs, raw/packing materials, and sibling company records—and restricting field personnel (`ROLE_BUSINESS_MANAGER` and `ROLE_SALES_OFFICER`) strictly to their assigned Regions, Zones, Territories, and Dealers.
- **Unified Desktop & Mobile Operations:** Serve head-office accounting, warehousing, and executive management on desktop (`/`) and field operations (Regional Managers & Sales Officers) on mobile (`/mobile`) using the exact same backend services, validation rules, and shared frontend ERP hooks.
- **Historical & Live Accounting Integrity:** Support independent Financial Posting and Inventory Posting states (`PENDING` / `POSTED` / `REVERSED`) so historical sales invoices and returns can be posted into dealer ledgers and GL accounts with database-enforced idempotency without disturbing un-reconciled historical warehouse stock.

### 2.2 Complete System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Layer (Desktop & Mobile)"]
        WebERP["Desktop Web ERP (Next.js App Router: /)"]
        MobilePWA["Unified Mobile Workspace (Next.js App Router: /mobile)"]
        SharedHooks["Shared Frontend ERP Hooks (apps/web/src/hooks/erp/*)"]
    end

    subgraph Edge["Access & Transport Layer"]
        CF["Cloudflare Tunnel (HTTPS / Zero Trust)"]
        NextProxy["Next.js Server (:3000) + /api/v1 Reverse Proxy"]
    end

    subgraph API["NestJS Backend API (:4000)"]
        Guards["Global Pipeline: Correlation -> ValidationPipe -> JwtAuthGuard -> RbacGuard -> DataScopeGuard -> Idempotency"]
        CoreMod["CoreModule (PrismaService, GeoScopeService, ExceptionFilter, TransformInterceptor)"]
        PlatMod["PlatformModule (Auth, RBAC, Master Data, Audit, Numbering, Notifications, Approvals, Settings)"]
        ProcMod["ProcurementModule (Vendors, PR, RFQ, Quotations, Comparison, PO, GRN, Performance)"]
        OpsMod["OperationsModule (Costing, Inventory, Batches, Pricing, Credit, Sales, PRs, Finance, Reconciliation, Area Reporting, Attachments, OCR)"]
    end

    subgraph Persistence["Persistence & Storage Layer"]
        PG["PostgreSQL 16 (shehswar_one360 - 127 Models)"]
        Redis["Redis 7 (Cache / Queues)"]
        Disk["Persistent Attachment Storage (C:/ShehswarServer/storage/attachments)"]
    end

    WebERP --> SharedHooks
    MobilePWA --> SharedHooks
    SharedHooks --> CF
    CF --> NextProxy
    NextProxy --> Guards
    Guards --> CoreMod
    CoreMod --> PlatMod
    CoreMod --> ProcMod
    CoreMod --> OpsMod
    PlatMod --> PG
    ProcMod --> PG
    OpsMod --> PG
    OpsMod --> Disk
    CoreMod --> Redis
```

### 2.3 Technology Stack

Verified directly from root `package.json`, `apps/api/package.json`, and `apps/web/package.json` at commit `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`:

| Layer | Technology | Version / Specification |
| :--- | :--- | :--- |
| **Monorepo Build System** | Turborepo (`turbo`) + npm Workspaces | `turbo ^2.1.2`, `npm 11.9.0`, Node `>=20.0.0` |
| **Language** | TypeScript | `^5.6.2` |
| **Frontend Framework** | Next.js (App Router) + React | `next ^14.2.14`, `react ^18.3.1`, `react-dom ^18.3.1` |
| **Backend Framework** | NestJS + Express | `@nestjs/core ^10.4.4`, `@nestjs/platform-express ^10.4.4` |
| **ORM & Database** | Prisma ORM + PostgreSQL (`pg`) | `prisma ^5.20.0`, `pg ^8.23.1`, PostgreSQL 16+ |
| **Financial Arithmetic** | `decimal.js` & Prisma `Decimal(18,2)/(18,4)` | `decimal.js ^10.4.3` |
| **Authentication** | Passport JWT + `bcryptjs` | `@nestjs/jwt ^10.2.0`, `passport-jwt ^4.0.1`, `bcryptjs ^2.4.3` |
| **Validation & Docs** | `class-validator`, `zod`, `@nestjs/swagger` | `class-validator ^0.14.1`, `@nestjs/swagger ^7.4.2` |
| **Identifiers** | UUIDv7 (`uuid`) | `uuid ^10.0.0` (time-ordered deterministic UUIDs) |
| **OCR & PDF/Excel** | `tesseract.js`, `pdf-parse`, `xlsx` | `tesseract.js ^7.0.0`, `pdf-parse ^2.4.5`, `xlsx ^0.18.5` |
| **Process Management** | PM2 + Windows Controller V3 | `ecosystem.config.js` (`shehswar-api`, `shehswar-web`) |
| **Public Ingress** | Cloudflare Tunnel (`cloudflared`) | Windows Service, Zero Trust HTTPS, bypasses ISP CGNAT |

### 2.4 Unified Web and Mobile Architecture

SHEHSWAR ONE360 enforces a **Single Source of Truth** across Desktop (`/`) and Mobile (`/mobile`):

- **Zero Parallel Business Logic:** Both platforms call the exact same canonical `/api/v1/*` NestJS endpoints.
- **Shared Frontend Functional Hook Layer (`apps/web/src/hooks/erp/`):**
  1. `useDealerSearch.ts` — Territory-aware, multi-keyword, typo-tolerant fuzzy dealer search.
  2. `useDealerLedger.ts` — Authoritative dealer ledger fetch, running balances, and confirmed-order `Ack` confirmation.
  3. `useSalesOrderEngine.ts` — Scheme → Rate List pricing resolution, live stock/batch loading, credit pre-check, order creation, resubmission, and Stage-1/Stage-2 approval/rejection helpers.
  4. `useProvisionalReceiptEngine.ts` — PR submission, optional attachment upload/preview (`fetchAuthenticatedAttachmentUrl`), approval/rejection, and resubmission.
  5. `useAreaReporting.ts` — Complete 38-report Area Accounts catalog, 16-KPI dashboard, cascading filters, pagination, drill-down stack, and PDF/Excel/Print exports.
  6. `useEmployeeExpenseApprovals.ts` — Regional Manager & Admin employee expense listing, approval, and rejection.
- **Clean Display Sanitization (`display-cleanup.ts` & `stripInternalEntityCode`):** Internal entity codes (`FG-000036`, `VEN-000001`, `CH-001`, `WH-001`, raw UUIDs) are hidden from user-facing tables, dropdowns, modals, ledgers, mobile cards, and PDFs while remaining indexed in PostgreSQL for fast keyboard search and relational integrity. Business document numbers (`SO-`, `SI-`, `PR-`, `SR-`, `PO-`, `GRN-`, `JV-`, batch numbers, scheme short codes) are always preserved.

### 2.5 Multi-Company Structure

```mermaid
flowchart TD
    Org["Organization (Group Holding)"]
    Parent["Parent Manufacturing Company (isParent = true, e.g. Shehswar)"]
    Child1["Child Distribution Company (e.g. Agriventure Pakistan)"]
    Child2["Child Distribution Company (e.g. Nectar)"]
    Child3["Child Distribution Company (e.g. Concept AG)"]

    Org --> Parent
    Org --> Child1
    Org --> Child2
    Org --> Child3
    Parent -. "Intercompany Stock Transfer & Pricing" .-> Child1
    Parent -. "Intercompany Stock Transfer & Pricing" .-> Child2
    Parent -. "Intercompany Stock Transfer & Pricing" .-> Child3
```

- **Parent Company Privileges (`DataScopeGuard`):** Users belonging to the Parent Company (excluding field-only roles `ROLE_SALES_OFFICER`, `ROLE_AREA_MANAGER`, `ROLE_BUSINESS_MANAGER`) or holding `company:cross_company_view` / `ROLE_SUPER_ADMIN` can switch active company context via `X-Company-ID` to operate on any child company or run consolidated group (`ALL`) reporting.
- **Child Company Isolation:** Child company users can **never** view Parent company data, manufacturing costs, raw/packing materials, formula BOMs, or sibling child companies. Attempting to pass a Parent or foreign `X-Company-ID` returns `403 Forbidden`. Child companies **can** create and manage their own Finished Products, Rate Lists, Schemes, Dealers, Sales, PRs, and Accounts.
- **Company Branding:** Each company stores a custom `logoUrl` (supporting base64 data URLs up to 5 MB) that automatically renders alongside the selected company name in generated PDFs, invoices, and ledgers.

### 2.6 Organizational and Geographical Hierarchy

SHEHSWAR ONE360 maintains two distinct, complementary hierarchies:

1. **Enterprise Organizational Structure:**  
   `PlatformTenant → Organization → Company → Plant / Branch / Department / Warehouse → Employee / User`
2. **Commercial Market & Reporting Hierarchy:**  
   `Company → Province → Region → Zone → Territory → Dealer`
   - **Sales Officer (`ROLE_SALES_OFFICER`)** is the operational employee assigned to one or more territories or dealers—not an extra geographical tier.
   - **Regional Manager / Business Manager (`ROLE_BUSINESS_MANAGER`)** oversees one or more Regions and all subordinate Zones, Territories, Sales Officers, and Dealers.
   - **Zero Double Counting:** Employees assigned to multiple zones or territories are resolved into deduplicated unique dealer and document ID sets (`GeoScopeService`, `AreaReportingService`, `CollectionMetricsService`) so sales, collections, and outstanding balances are never counted twice.

---

## 3. Complete Module Documentation

Every active module in commit `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7` is documented below with its exact purpose, UI screens, key fields, business logic/calculations, workflows, dependencies, RBAC permissions, and API routes.

### 3.1 Dashboard
- **Purpose:** Real-time executive operational and financial overview scoped to the active company (or consolidated Group for Parent Admins).
- **Screens:** `ExecutiveDashboard.tsx` (route `dashboard`).
- **Features & Key Fields:** Greeting header (white contrast styling on dark hero card), KPI summary cards (Total Posted Net Sales, Actual Collections, Outstanding Receivables, Active Dealers, Pending Approvals, Low Stock / Stock Valuation), interactive charts (`BarChart`, `LineChart`, `DonutChart`, `ProgressMetric`), recent transactions, and quick links.
- **Calculations:** Aggregates posted `SalesInvoice` net totals, `CollectionMetricsService` posted dealer collections, `Dealer.currentBalance`, and `WarehouseStock` valuation.
- **Dependencies:** `SalesService`, `CollectionMetricsService`, `FinanceService`, `InventoryService`, `ConsolidatedReportingService`.
- **Permissions:** Available to all authenticated desktop users (metrics respect `DataScopeGuard` & `GeoScopeService`).
- **API Endpoints:** `/api/v1/reporting/consolidated/*`, `/api/v1/area-reporting/dashboard`, `/api/v1/finance/summary`, `/api/v1/market-performance/*`.

### 3.2 Master Data
- **Purpose:** Maintain enterprise reference catalogs shared across manufacturing, procurement, warehousing, sales, and accounting.
- **Screens:** `UomView`, `MaterialCategoriesView`, `ProductCategoriesView`, `PackSizesView`, `WarehouseLocationsView`, `ProductionLinesView`, `ShiftsView`, `PaymentTermsView`, `TaxCategoriesView`, `ReasonCodesView`, `QcSpecificationsView`, `IntercompanyPricingView`.
- **Features & Key Fields:** UOMs & `UomConversion` factors, Material/Product categories, Pack Sizes (`packQuantity`, `packUnit`, `cartonFactor`), Bin/Rack `WarehouseLocation`s, Production Lines & Shifts, Payment Terms (`creditDays`, `CASH`/`CREDIT`), Tax Categories (`taxRate`), Reason Codes (return/rejection/adjustment reasons), QC Specifications (`minValue`, `maxValue`, `targetValue`), Intercompany Transfer Pricing rules.
- **Workflows:** Reference data is soft-deactivated (`isActive: false`) rather than hard-deleted once referenced by transactions.
- **Dependencies:** `MasterDataModule`, `CodeGenerationService`.
- **Permissions:** Resource-specific `*:view`, `*:create`, `*:edit`, `*:delete` (e.g., `unit_of_measure:view`, `pack_size:create`, `intercompany_pricing:modify_intercompany_price`).
- **API Endpoints:** `/api/v1/master-data/uoms`, `/uom-conversions`, `/material-categories`, `/product-categories`, `/pack-sizes`, `/warehouse-locations`, `/production-lines`, `/shifts`, `/payment-terms`, `/tax-categories`, `/reason-codes`, `/qc-specifications`, `/intercompany-pricing`.

### 3.3 Organizations and Companies
- **Purpose:** Configure multi-tenant organizations, Parent Manufacturing companies, and Child Distribution companies with independent accounting, branding, and isolation boundaries.
- **Screens:** `OrganizationsView.tsx` (`organizations`), `CompaniesView.tsx` (`companies`).
- **Features & Key Fields:** `code`, `name`, `legalName`, `ntn`, `strn`, `address`, `phone`, `email`, `logoUrl` (uploaded image rendered on PDF/invoice/ledger headers), `isParent`, `parentCompanyId`, `companyType` (`PARENT_MANUFACTURING` / `CHILD_DISTRIBUTION`), `baseCurrency` (`PKR`), `fiscalYearStartMonth`.
- **Workflows:** Creating a company initializes its isolation context and default Chart of Accounts (`FinanceService.ensureDefaultAccounts`) and default Scheme Types (`CA`, `ABC`, `SR`, `NNR`).
- **Dependencies:** `DataScopeGuard`, `CompanyContext`, `pdf-export.ts`.
- **Permissions:** `organization:view/create/edit`, `company:view/create/edit/cross_company_view`.
- **API Endpoints:** `/api/v1/master-data/organizations`, `/api/v1/master-data/companies`.

### 3.4 Plants, Branches and Departments
- **Purpose:** Model physical production facilities, regional sales offices/branches, and internal cost-center departments.
- **Screens:** `PlantsView.tsx` (`plants`), `BranchesView.tsx` (`branches`), `DepartmentsView.tsx` (`departments`).
- **Features & Key Fields:** Plant/Branch codes, names, locations, linked `companyId`, department heads, cost center tags, active flags.
- **Dependencies:** Used by Procurement Purchase Requisitions (`departmentId`), Production (`plantId`), and Employee profiles.
- **Permissions:** `plant:*`, `branch:*`, `department:*`.
- **API Endpoints:** `/api/v1/master-data/plants`, `/api/v1/master-data/branches`, `/api/v1/master-data/departments`.

### 3.5 Warehouses
- **Purpose:** Define physical storage locations per company for raw materials, packing materials, and finished agrochemical formulations.
- **Screens:** `WarehousesView.tsx` (`warehouses`), `WarehouseLocationsView.tsx` (`warehouse-locations`).
- **Features & Key Fields:** `code` (hidden in UI, searchable), `name`, `companyId`, `plantId`, `warehouseType` (`RAW_MATERIAL`, `PACKING_MATERIAL`, `FINISHED_GOODS`, `GENERAL`, `DISTRIBUTION`), address, manager, bin/rack sub-locations.
- **Dependencies:** Required for GRN receipt, Product Costing output splits, Sales Order batch selection, Gate Passes, and Intercompany Transfers.
- **Permissions:** `warehouse:view/create/edit/delete/adjust_stock`, `warehouse_location:*`.
- **API Endpoints:** `/api/v1/master-data/warehouses`, `/api/v1/master-data/warehouse-locations`.

### 3.6 Employees
- **Purpose:** Manage company personnel records, salary structures, user account linkage, geographical territory assignments, and employee cost-to-sales control.
- **Screens:** `EmployeesView.tsx` (`employees`), `MarketManagementView.tsx` (`market-management`).
- **Features & Key Fields:** Employee name, designation, department, branch, `baseSalary`, monthly allowances, linked `User` account (`employeeId`), assigned vehicles, `UserMarketAssignment` (Region/Zone/Territory scope).
- **Calculations:** Employee Cost % = `(Posted Salary + Approved Fuel + Approved Field Expenses) ÷ Posted Net Sales × 100`.
- **Dependencies:** `EmployeeCostService`, `GeoScopeService`, `MarketPerformanceService`, `SalesOfficerReconciliationService`.
- **Permissions:** `employee:view/create/edit/delete`, `employee_cost:view/create/approve`.
- **API Endpoints:** `/api/v1/master-data/employees`, `/api/v1/employee-cost/*`.

### 3.7 Materials and Products
- **Purpose:** Centralized catalog for Raw Materials (technical active ingredients, solvents), Packing Materials (bottles, drums, cartons, labels), and Finished Products (marketable agrochemical SKUs).
- **Screens:** `AllProductsAndItemsView.tsx` (`all-products`, `finished-products`, `raw-materials`, `packing-materials`).
- **Features & Key Fields:** Product/material name, formulation/generic composition, category, `packSize`, UOM, `purchaseConversionFactor` (drum/bulk to Liter/KG conversion), `standardCost`, `lastPurchaseCost`, `averageCost`, `baseSellingPrice`, `isActive`.
- **Company Isolation Rule:** Child companies **can add Finished Products** for their own commercial catalog, while Raw Materials, Packing Materials, and Material Categories are automatically hidden in the UI for non-Parent companies (`Sidebar.tsx`).
- **Warehouse Master Rule:** `ROLE_WAREHOUSE_MASTER` can add new products (`finished_product:create`) but cannot edit or delete existing products.
- **Dependencies:** `FormulaBom`, `CostingService`, `PricingService`, `WarehouseStock`, `FinishedProductBatch`.
- **Permissions:** `finished_product:*`, `raw_material:*`, `packing_material:*`.
- **API Endpoints:** `/api/v1/master-data/finished-products`, `/raw-materials`, `/packing-materials`.

### 3.8 Product Costing and Manufacturing
- **Purpose:** Authoritative BOM/formula management and finished-product batch costing exclusively for the Parent Manufacturing Company.
- **Screens:** `ProductCostingView.tsx` (`product-costing`), `FormulaBomsView.tsx` (`formula-boms`).
- **Features & Key Fields:** Formula BOM recipes (RM + PM ingredients per batch), `CostingMethod` (`WEIGHTED_AVERAGE`, `LATEST_PURCHASE`, `STANDARD`), costing lines (`RM`, `PM`, `FP`, `OT` overhead/contractor cost), `packSize`, `finishedQuantity`, `batchVolume`, multi-warehouse output splits (`warehouseSplits`), batch number, manufacturing/expiry dates, actions (`DRAFT`, `POST`, `APPLY_COST`).
- **Calculations:**
  - Bulk conversion: `Unit Cost = Container Cost ÷ purchaseConversionFactor` (when `factor > 1`).
  - `Total Volume = Production Quantity × Pack Size`.
  - `RM Cost per Liter/KG = Total Raw Material Cost ÷ Total Volume`.
  - `RM Cost per Pack = RM Cost per Liter/KG × Pack Size`.
  - `Total Batch Cost = Total RM Cost + Total Packaging Cost + Other/Contractor Cost`.
  - `Cost per Unit = Total Batch Cost ÷ Finished Output Quantity`.
- **Workflows:** Draft costing → Post production (deducts RM/PM stock, creates `FinishedProductBatch`, increments FG `WarehouseStock` across splits, updates finished product cost) or Apply Cost.
- **Dependencies:** `InventoryService`, `CodeGenerationService`, `RawMaterial`, `PackingMaterial`, `FinishedProduct`, `ProductCostingRecord`.
- **Permissions:** `costing:view/create/edit/view_cost/view_margin`, `formula_bom:view/edit_formula/approve_formula`. Hidden completely for Child Companies.
- **API Endpoints:** `/api/v1/costing/*`, `/api/v1/master-data/formula-boms/*`.

### 3.9 Procurement
- **Purpose:** Full procure-to-pay lifecycle covering vendor onboarding, requisitions, RFQs, quotation comparison, purchase orders, operational purchase invoices, vendor cash payments, purchase returns, GRN/QC receiving, and vendor scorecards.
- **Screens:** `VendorsView`, `PurchaseRequisitionsView`, `RfqView`, `QuotationsView`, `QuotationComparisonView`, `PurchaseOrdersView`, `PurchasesView`, `PurchaseCashPaymentsView`, `PurchaseReturnsView`, `GoodsReceiptView`, `VendorPerformanceView`.
- **Features & Key Fields:** Vendor profiles & NTN/STRN, multi-item PRs, multi-vendor RFQs, quote comparison matrix, PO approval, Purchase Invoice posting (`DRAFT → REVIEWED → POSTED`) with auto-RM creation, GRN inspection (`ACCEPTED`/`REJECTED` qty), Purchase Returns, Vendor Payments, Vendor Ledger.
- **Calculations:** Line totals, tax amounts, landed unit costs updating `RawMaterial.lastPurchaseCost` & `WarehouseStock.averageCost` (weighted average), Vendor running balance (`Opening + Purchases − Payments − Purchase Returns`).
- **Dependencies:** `InventoryService`, `VendorLedgerService`, `FinanceService`, `CostingService`, `OcrService`.
- **Permissions:** `vendor:*`, `purchase_requisition:*`, `rfq:*`, `quotation:*`, `quotation_comparison:*`, `purchase_order:*`, `goods_receipt:*`, `qc_inspection:*`, `vendor_performance:view`.
- **API Endpoints:** `/api/v1/procurement/vendors/*`, `/purchase-requisitions/*`, `/rfqs/*`, `/quotations/*`, `/quotation-comparisons/*`, `/purchase-orders/*`, `/goods-receipts/*`, `/vendor-performance/*`, `/api/v1/purchases/*`, `/api/v1/purchase-returns/*`, `/api/v1/operational-pos/*`, `/api/v1/vendor-payments/*`.

### 3.10 Inventory and Batch Management
- **Purpose:** Real-time multi-warehouse stock ledger, batch tracking, stock reservations, gate passes, and parent-to-child intercompany stock transfers.
- **Screens:** `WarehouseStockView.tsx` (`warehouse-stock`), `IntercompanyTransferView.tsx` (`intercompany-transfers`), `GatePassesView.tsx` (`gate-passes`).
- **Features & Key Fields:** Per-warehouse `quantityOnHand`, `reservedQuantity`, `availableQuantity`, `averageCost`, `stockValue`; `FinishedProductBatch` (`batchNumber`, `mfgDate`, `expiryDate`, `status`, `availableQty`); `StockLedgerEntry` (`transactionType`: `PURCHASE`, `PRODUCTION_IN`, `PRODUCTION_OUT`, `SALE`, `SALES_RETURN`, `PURCHASE_RETURN`, `TRANSFER_IN`, `TRANSFER_OUT`, `ADJUSTMENT`, with soft-reversal fields `isReversed`, `reversedAt`, `reversedEntryId`); Inward/Outward Gate Passes (`GatePass`).
- **Calculations:**
  - `Available Stock = On-Hand Quantity − Reserved Quantity`.
  - Reserved stock automatically includes active orders in statuses `PENDING`, `PENDING_RM_APPROVAL`, `PENDING_ADMIN_APPROVAL`, `APPROVED`, and `PARTIALLY_DISPATCHED`.
  - Weighted Average Cost on receipt: `New Avg Cost = (Existing Qty × Old Avg + Incoming Qty × Incoming Rate) ÷ (Existing Qty + Incoming Qty)`.
- **Warehouse Master Rule:** `ROLE_WAREHOUSE_MASTER` can add & edit batch numbers anytime (`finished_batch:create`, `finished_batch:edit`, `finished_batch:release_batch`) but cannot delete batches.
- **Dependencies:** `InventoryService`, `BatchesService`, `IntercompanyService`, `GatePassService`.
- **Permissions:** `warehouse:view/adjust_stock`, `finished_batch:view/create/edit/release_batch/recall_batch`, `dispatch:*`, `intercompany_order:*`.
- **API Endpoints:** `/api/v1/warehouse-stock/*`, `/api/v1/batches/*`, `/api/v1/gate-passes/*`, `/api/v1/operations/intercompany/*`.

### 3.11 Sales Orders
- **Purpose:** Commercial order booking across Desktop ERP and Mobile with per-line scheme pricing, live warehouse batch stock validation, 5-tier credit checking, acknowledgement tracking, two-stage approval, and instant invoice printing.
- **Screens:** `SalesOrdersView.tsx` (`sales-orders`), `MobileSalesOrderForm.tsx` (`/mobile`).
- **Features & Key Fields:** Multi-keyword fuzzy dealer search (`DealerSearchSelect`), Warehouse selector, Order Date, Payment Term (`CASH`/`CREDIT`), `isAcknowledged` (`true`/`false`), Remarks, Per-line fields (`Scheme`, `Finished Product`, `Batch in WH`, `Quantity`, `Base Price`, `Discount %`, `Discount PKR`, `Net Unit Rate`, `Line Total`).
- **Keyboard & Print UX:** Full uninterrupted Tab flow (`Scheme → Finished Product → Batch → Qty → Base Price → Discount % → Discount PKR → Next Row`) without focus jumping back to header; 3 direct-print invoice format buttons on desktop SO creation with automatic form reset and direct printing without repeated dialogs.
- **Workflows:** Two-stage approval (`PENDING_RM_APPROVAL → PENDING_ADMIN_APPROVAL → APPROVED → CONVERTED_TO_SALE`) or `CREDIT_HOLD` when credit limits are breached; immutable `SalesOrderApprovalHistory` trail; rejected orders can be edited and resubmitted (restarting at `PENDING_RM_APPROVAL`).
- **Dependencies:** `SalesService`, `PricingService`, `CreditControlService`, `InventoryService`, `GeoScopeService`, `NotificationService`.
- **Permissions:** `sales_order:view/create/edit/delete/submit/approve/reject/modify_price/print/export`.
- **API Endpoints:** `/api/v1/sales-orders`, `/api/v1/sales-orders/available-products`, `/api/v1/sales-orders/:id`, `/:id/approve`, `/:id/reject`, `/:id/resubmit`, `/:id/acknowledgement`, `/:id/approval-history`, `/:id/convert-to-invoice`.

### 3.12 Invoices and Sales Returns
- **Purpose:** Authoritative financial billing, delivery dispatch, historical financial posting without stock mutation, and sales return credit notes with configurable return commission deductions.
- **Screens:** `SalesInvoicesView.tsx` (`sales-invoices`), `SalesReturnsView.tsx` (`sales-returns`), Read-only mobile views in `MobileSalesOfficerWorkspace.tsx`.
- **Features & Key Fields:**
  - **Sales Invoices:** `invoiceNumber`, `invoiceDate`, `dealerId`, `warehouseId`, `salesOrderId`, `isDeliveryChallan`, legacy `postingStatus`, independent `financialPostingStatus` (`PENDING`/`POSTED`/`REVERSED`), independent `inventoryPostingStatus` (`PENDING`/`POSTED`/`REVERSED`), `postingMode` (`NORMAL`/`HISTORICAL`), `migrationRef`, `postingInconsistent`, `postingAuditNotes`, `grossAmount`, `discountAmount`, `taxAmount`, `netAmount`, per-line items with batch & scheme.
  - **Sales Returns:** Matches Sales Order UI layout cleanly (no internal dealer codes), Scheme → Rate List auto-pricing, `returnCommissionPercent` & `returnCommissionAmount` deduction, independent financial/inventory posting statuses.
- **Calculations:**
  - Invoice Net Line = `(Base Rate − Discount per Unit) × Qty`; Invoice Net = `Gross − Discounts + Tax`.
  - Sales Return Gross = `Σ (Qty × Net Unit Rate)`; Commission Deducted = `Gross × (returnCommissionPercent ÷ 100)`; **Net Dealer Credit** = `Gross − Commission Deducted`.
- **Historical Financial Posting:** Controlled CLI (`scripts/shehswar-agv-historical-financial-posting.cjs`) and service methods post imported historical DRAFT invoices/returns financially (`financialPostingStatus = 'POSTED'`, `inventoryPostingStatus = 'PENDING'`, `postingMode = 'HISTORICAL'`) into Dealer Ledger + GL while leaving warehouse stock untouched. Never executes automatically during deployment.
- **Dependencies:** `SalesService`, `DealerLedgerService`, `FinanceService`, `InventoryService`, `DocumentPostingAudit`.
- **Permissions:** `invoice:view/create/edit/delete/print/export`. Service-level `GeoScopeService.assertFinancialMutationAllowed` strictly blocks `ROLE_SALES_OFFICER` and `ROLE_BUSINESS_MANAGER` from posting/editing/deleting/reversing invoices or returns.
- **API Endpoints:** `/api/v1/sales-invoices/*`, `/api/v1/sales-returns/*`.

### 3.13 Schemes and Rate Lists
- **Purpose:** Authoritative, database-driven commercial selling price and scheme management completely decoupled from manufacturing Product Costing.
- **Screens:** `PricingManagementView.tsx` (`rate-lists`) — 5 tabs: `Rate Lists`, `Scheme Master`, `Active Finished Goods Matrix`, `Authority Governance`, `Live Price Engine Simulator`.
- **Features & Key Fields:** Predefined & custom `SchemeType`s (`CA` Cash Advance, `ABC` Advance Booking, `SR` Seasonal Scheme, `NNR` Net Net Rate, plus unlimited custom types), `PricingScheme` (`shortCode`, `name`, `discountPercent`, `paymentType`, validity dates, `status`: `DRAFT`/`ACTIVE`), versioned `RateList` → `RateListVersion` → `RateListItem` (`baseRate`, `discountPercent`, `netRate`), single-product quick-add into any rate list or scheme, `PricingAuthorityLimit` per role.
- **Calculations:** `Discount Per Unit = Base Rate × (Discount % ÷ 100)`; `Net Unit Rate = Base Rate − Discount Per Unit`; `Line Total = Net Unit Rate × Quantity`. Discounts are never double-applied.
- **Governance Rule:** Manual price overrides and `PricingAuthorityLimit` edits are strictly **Admin-only** (`GeoScopeService.assertAdminOnly`).
- **Dependencies:** `PricingService`, `SalesService`, `SalesOrderItem`, `SalesReturn`.
- **Permissions:** `sales_order:modify_price`, `sales_order:approve`, Admin role for mutations.
- **API Endpoints:** `/api/v1/pricing/schemes/*`, `/api/v1/pricing/rate-lists/*`, `/api/v1/pricing/scheme-types/*`, `/api/v1/pricing/authority-limits/*`, `/api/v1/pricing/resolve`.

### 3.14 Dealers and Credit Control
- **Purpose:** Dealer master records, geographical/officer attribution, and centralized 5-tier credit risk exposure enforcement.
- **Screens:** `DealersView.tsx` (`dealers`), `CreditControlView.tsx` (`credit-control`).
- **Features & Key Fields:** Dealer name, business/shop name, address (shown everywhere to disambiguate), city, phone, `territoryId`, `assignedFieldOfficerId`, `SalesOfficerDealerAssignment`, `creditLimit`, `currentBalance`, opening balance, status; 5-tier `CreditLimit` rules (`DEALER`, `SALES_OFFICER`, `TERRITORY`, `ZONE`, `REGION`) with `creditControlMode` (`AMOUNT`, `PERCENTAGE`, `BOTH`), `maxCreditPercentage` (default 20%), `nearLimitThresholdPercent` (default 85%); `CreditOverrideRequest` queue.
- **Calculations:**
  - `Available Credit = max(0, Approved Credit Limit − max(0, Current Balance))`.
  - Exposure aggregates up the hierarchy from `Dealer.currentBalance` without double counting.
  - `CASH` payment terms bypass credit exposure increase unless the account is explicitly blocked.
- **Governance Rule:** Modifying credit limits and approving/rejecting `CreditOverrideRequest`s is strictly **Admin-only** (`GeoScopeService.assertAdminOnly`).
- **Dependencies:** `CreditControlService`, `SalesService`, `DealerLedgerService`, `CollectionMetricsService`.
- **Permissions:** `dealer:*`, `credit_control:*`, `dealer:modify_credit_limit`, `dealer:approve_credit_override`.
- **API Endpoints:** `/api/v1/dealers/*`, `/api/v1/credit/check`, `/api/v1/credit/limits`, `/api/v1/credit/overrides`, `/api/v1/credit/dashboard`, `/api/v1/credit/percentage-report`.

### 3.15 Provisional Receipts (PR)
- **Purpose:** Field-submitted and head-office-managed dealer collection receipts with optional supporting image/PDF attachments, Finance/Admin approval gate, unallocated collection clearing (`103500`), multi-dealer/expense allocation, reassignment editing, and auditable reversal.
- **Screens:** `ProvisionalReceiptsView.tsx` (`provisional-receipts`), `MobileProvisionalReceiptForm.tsx` (`/mobile`).
- **Features & Key Fields:** `prNumber` (unique per company), `receiptDate`, `issueDate`, `salesOfficerId`, `territoryId`, `regionId`, `partyDealerId`, `paymentMethod` (`CASH`, `CHEQUE`, `DD`, `ONLINE`, `OTHER`), `bankName`, `bankAccountId`, `paymentReferenceNumber`, `schemeId`/`schemeName`, `totalAmount`, `submittedFrom` (`WEB`/`MOBILE`), `status` (`PENDING_APPROVAL`, `DRAFT`, `POSTED`, `REJECTED`, `REVERSED`), optional `DocumentAttachment`s, `ProvisionalReceiptAllocation`s (dealer or expense lines).
- **Optional Attachment Policy:** Supporting photo/PDF upload is **optional** for all payment methods. If omitted, approvers see `"No supporting attachment provided"`. All mobile PRs enter `PENDING_APPROVAL` and cannot affect dealer balances, collections, or GL until approved by Finance/Admin.
- **Keyboard & Edit UX:** Complete mouse-free keyboard navigation sequence (`PR # → Receipt Date → Issue Date → Sales Officer → Dealer → Payment Method → Dynamic Bank/Cheque Fields → Description → Expense Lines → Save/Post`, `Ctrl+Enter` to submit, auto-reset & focus return); posted/draft PRs can be edited to reassign Territory, Sales Officer, and Dealer with automatic dealer ledger balance recalculation.
- **Dependencies:** `ProvisionalReceiptsService`, `DealerLedgerService`, `FinanceService`, `AttachmentsService`, `CollectionMetricsService`.
- **Permissions:** `provisional_receipt:view/create/edit/delete/submit/approve/print/export`. Approval restricted exclusively to Finance/Admin (`GeoScopeService.canApproveProvisionalReceipt`).
- **API Endpoints:** `/api/v1/provisional-receipts`, `/:id`, `/:id/approve`, `/:id/reject`, `/:id/resubmit`, `/:id/post`, `/:id/reverse`, `/api/v1/attachments/*`.

### 3.16 Cash and Bank
- **Purpose:** Manage company bank accounts, dealer direct cash/bank payment receipts, and vendor payment disbursements.
- **Screens:** `DealerPaymentsView.tsx` (`dealer-payments`), `PurchaseCashPaymentsView.tsx` (`purchase-cash-payments`).
- **Features & Key Fields:** `BankAccount` master (bank name, branch, account number, linked GL account `102000`), `DealerPayment` (`receiptNumber`, `paymentDate`, `paymentType`, `amount`, `status`), `VendorPayment`.
- **Dependencies:** `SalesService`, `FinanceService`, `DealerLedgerService`, `VendorLedgerService`.
- **Permissions:** `collection:*`, `accounting:*`.
- **API Endpoints:** `/api/v1/dealer-payments/*`, `/api/v1/vendor-payments/*`, `/api/v1/finance/bank-accounts`.

### 3.17 Financial Transactions
- **Purpose:** Unified cash and bank voucher entry engine for receipts, payments, expenses, and liabilities with optional explicit Sales Officer remittance classification.
- **Screens:** `FinancialTransactionsView.tsx` (`financial-transactions`), `ExpenseManagementView.tsx` (`expense-management`).
- **Features & Key Fields:** Voucher types (`CASH_RECEIPT`, `BANK_RECEIPT`, `CASH_PAYMENT`, `BANK_PAYMENT`), hierarchical Expense Heads → Sub-Categories → Expense Items, party linkage, bank account selection, explicit `isSalesOfficerRemittance` / `[SO-REMITTANCE]` flag for reconciliation mirroring, GL posting status.
- **Dependencies:** `FinancialTransactionsService`, `ExpenseManagementService`, `FinanceService`, `SalesOfficerReconciliationService`.
- **Permissions:** `accounting:*`, `expense_control:*`.
- **API Endpoints:** `/api/v1/financial-transactions/*`, `/api/v1/expense-management/*`.

### 3.18 Accounts and Ledgers
- **Purpose:** Authoritative double-entry General Ledger, Chart of Accounts, financial statements (Trial Balance, Profit & Loss, Balance Sheet), Official Dealer Ledger (with full source-document drill-down), Scheme-Wise Ledger, and Vendor Ledger.
- **Screens:** `FinanceView.tsx` (`finance`), `DealerLedgerModal.tsx`, `SchemeWiseLedgerModal.tsx`, `ControlAuditView.tsx` (`control-audit`).
- **Features & Key Fields:**
  - **23 System Chart of Accounts** (`101000` Cash through `609000` Misc Expenses, including `103000` Trade Debtors, `103500` Collection Clearing, `401000` Sales Revenue, `402000` Discounts, `403000` Sales Returns, `501000` COGS).
  - **Official Dealer Ledger:** Displays Opening Balance, Posted Sales, Posted Credits/Payments, Sales Returns (explicitly showing Return Commission % and deducted PKR), Adjustments, Closing Outstanding, Credit Limit, Available Credit, exact Scheme badge, Discount %, Confirmed-Order `Ack` status, cleaned product names & human-readable historical remarks, and row click/double-click source-document drill-down.
  - **Scheme-Wise Ledger:** Dedicated Market Performance view filtering ledger movements by a single scheme or all schemes.
- **Calculations:** Chronological deterministic sorting (`entryDate`, `createdAt`, `id`) with `Running Balance = Previous Balance + Debit − Credit` using Prisma `Decimal` arithmetic.
- **Dependencies:** `FinanceService`, `DealerLedgerService`, `VendorLedgerService`, `LedgerDrilldownService`, `CollectionMetricsService`.
- **Permissions:** `accounting:*`, `dealer:view`, `report:view`, `audit_log:view`.
- **API Endpoints:** `/api/v1/finance/*`, `/api/v1/dealers/:id/ledger`, `/api/v1/ledger-drilldown/*`, `/api/v1/control-audit/*`.

### 3.19 Employee Expenses
- **Purpose:** Record, pre-check against sales-cost policy, and approve/reject field employee fuel, travel, and operational expenses across Web and Mobile.
- **Screens:** `EmployeeCostView.tsx` (`employee-cost`), `MobileRegionalManagerWorkspace.tsx` (Approve → Employee Expenses tab).
- **Features & Key Fields:** `EmployeeExpense` (`expenseDate`, `categoryKey`, `expenseType`: `VEHICLE_EXPENSE`/`GENERAL_EXPENSE`, `amount`, `vehicleId`, `fuelStation`, `description`, `status`: `PENDING_APPROVAL`/`APPROVED`/`REJECTED`), `EmployeeCostPolicy` (max cost % threshold), pre-check simulation.
- **Approval Authority:** Regional Managers (`ROLE_BUSINESS_MANAGER`) can view, approve, and reject employee expenses strictly within their assigned Region(s) on both Web and Mobile; Admins hold company-wide authority; Sales Officers are blocked (`403 Forbidden`).
- **Dependencies:** `EmployeeCostService`, `GeoScopeService`, `VehiclesService`.
- **Permissions:** `employee_cost:view/create/approve/print/export`.
- **API Endpoints:** `/api/v1/employee-cost/expenses`, `/expenses/:id/approve`, `/expenses/:id/reject`, `/pre-check`, `/policies`, `/summary`.

### 3.20 Vehicles and Infrastructure
- **Purpose:** Track company fleet vehicles assigned to field officers, maintenance logs, fuel consumption, and repair costs (distinguishing asset repairs from operating field cost policies).
- **Screens:** `VehiclesView.tsx` (`vehicles`).
- **Features & Key Fields:** Registration number, make/model, assigned employee, odometer/fuel logs, maintenance & repair history, status.
- **Dependencies:** `VehiclesService`, `EmployeeCostService`.
- **Permissions:** `vehicle:view/create/edit/delete/print`.
- **API Endpoints:** `/api/v1/vehicles/*`.

### 3.21 Sales Targets and Performance
- **Purpose:** Manage monthly and seasonal sales targets and calculate live 4-tier geographical and officer performance rollups.
- **Screens:** `MarketPerformanceView.tsx` (`market-performance`), `ConsolidatedReportingView.tsx` (`consolidated-reporting`), `MobileSalesOfficerWorkspace.tsx`.
- **Features & Key Fields:** `SalesTarget` (monthly/seasonal target amount by Region, Zone, Territory, Sales Officer, Dealer); 4-Tier Performance Table (`Name | Target | Sales | Collection | Outstanding | Credit Limit | Available Credit | Collection %`) with dealer addresses displayed and All-Time default alignment.
- **Calculations:**
  - `Target Achievement % = (Posted Net Sales ÷ Target) × 100`.
  - `Collection % = (Posted Actual Collection ÷ Posted Net Sales) × 100` (not artificially capped at 100%).
- **Dependencies:** `MarketPerformanceService`, `CollectionMetricsService`, `CreditControlService`, `GeoScopeService`.
- **Permissions:** `report:view`, `credit_control:view`, `dealer:view`.
- **API Endpoints:** `/api/v1/market-performance/*`, `/api/v1/credit/targets`, `/api/v1/reporting/consolidated/*`.

### 3.22 Sales Officer Payment and PR Reconciliation
- **Purpose:** Independent operational reconciliation ledger replicating the client's Excel workflow to track cash/bank payments remitted by each Sales Officer against their submitted PRs—with **zero** side effects on official accounting, cash/bank GL, dealer ledgers, or expenses.
- **Screens:** `SalesOfficerReconciliationView.tsx` (`sales-officer-reconciliation`, under Finance & Accounting / Cash & Bank), `MobileSalesOfficerWorkspace.tsx` (Ledger → Payment & PR Reconciliation sub-tab).
- **Features & Key Fields:** Searchable Sales Officer selector, chronological table (`Date | Dealer Name / Payment | PR # / Bank | PR Amount | Received Amount | Running Balance`), Add Payment modal (keyboard-friendly, dynamic Bank Name suggestions or Cash), Add PR modal (officer-scoped dealers, duplicate PR prevention), Opening Balance entry with audit trail, explicit opt-in mirroring of qualifying `CASH_RECEIPT`/`BANK_RECEIPT` officer remittances, strict keyword & head exclusion of all salaries, fuel, vehicle repair, freight, bilty, office bills, and travel expenses.
- **Calculations:**
  - `Running Balance = Previous Balance + Received Amount − PR Amount` (Prisma `Decimal`, negative balances preserved).
  - Balance Status: `> 0` → `PR_PENDING` ("PR Pending"); `= 0` → `FULLY_RECONCILED` ("Fully Reconciled"); `< 0` → `PAYMENT_PENDING` ("Payment Pending").
- **Dependencies:** `SalesOfficerReconciliationService` (`sales_officer_reconciliation_entries`, `sales_officer_reconciliation_audits`).
- **Permissions:** `accounting:view` / `collection:view` / `provisional_receipt:view` (read-only for Sales Officer on own ledger; edit/add for authorized Accountants/Admins).
- **API Endpoints:** `/api/v1/sales-officer-reconciliation/*`.

### 3.23 Area Accounts and All 38 Reports
- **Purpose:** Complete geographical Area Accounts & Reporting System replacing legacy Supreme Accounting for Pesticides reporting with 16 clickable KPIs and **38 dynamic reports** across 4 menus, backed by strict Geo-RBAC, cascading filters, drill-down, and PDF/Excel/Print exports.
- **Screens:** `AreaReportingWorkspace.tsx` (embedded in Market Performance & Consolidated Reporting), `MobileRegionalManagerWorkspace.tsx` (Reports tab — all 38 reports with expandable mobile cards).
- **Complete 38-Report Catalog:**
  - **Collection Reports (6):** (1) List of Provisional Receipts (`COLL_PR_LIST`), (2) List of PRs From–To (`COLL_PR_FROM_TO`), (3) Partywise PRs (`COLL_PR_PARTYWISE`), (4) Schemewise PRs (`COLL_PR_SCHEMEWISE`), (5) Missing PR Numbers (`COLL_PR_MISSING`), (6) Schemewise Booking Summary (`COLL_SCHEME_BOOKING_SUMMARY`).
  - **Sales Reports (15):** (7) Sales Summary (`SALES_SUMMARY`), (8) Sales Summary by Warehouse (`SALES_SUMMARY_WAREHOUSE`), (9) Sales Summary Phasewise (`SALES_SUMMARY_PHASEWISE`), (10) Sales Summary Areawise (`SALES_SUMMARY_AREAWISE`), (11) Productwise Sale (`SALES_PRODUCTWISE`), (12) Partywise Sale (`SALES_PARTYWISE`), (13) Schemewise Sale (`SALES_SCHEMEWISE`), (14) Product Delivery Detailed (`SALES_PRODUCT_DELIVERY_DETAILED`), (15) List of Invoices (`SALES_INVOICE_LIST`), (16) List of Invoices in Detail (`SALES_INVOICE_DETAIL`), (17) List of Invoices in Detail by Warehouse (`SALES_INVOICE_DETAIL_WAREHOUSE`), (18) List of Invoices Schemewise (`SALES_INVOICE_SCHEMEWISE`), (19) List of Sale Returns (`SALES_RETURN_LIST`), (20) List of Rate Adjustments (`SALES_RATE_ADJUSTMENTS`), (21) Partywise List of Rate Adjustments (`SALES_RATE_ADJUSTMENTS_PARTYWISE`).
  - **Ledger Reports (14):** (22) Accounts Summary (`LEDGER_ACCOUNTS_SUMMARY`), (23) Area Position in Detail (`LEDGER_AREA_POSITION_DETAIL`), (24) Area Summary II (`LEDGER_AREA_SUMMARY_II`), (25) Accounts Summary — Current Year (`LEDGER_ACCOUNTS_SUMMARY_CY`), (26) Accounts Summary — All Years (`LEDGER_ACCOUNTS_SUMMARY_ALL_YEARS`), (27) Accounts Receivable (`LEDGER_ACCOUNTS_RECEIVABLE`), (28) Accounts Receivable Aging (`LEDGER_AR_AGING` — Current, 1–30, 31–60, 61–90, 91–120, >120 days), (29) Accounts Payable (`LEDGER_ACCOUNTS_PAYABLE` — strictly company-level, never misallocated to territories), (30) Party Ledgers — Complete (`LEDGER_PARTY_COMPLETE`), (31) Party Ledgers — Simple (`LEDGER_PARTY_SIMPLE`), (32) Party Ledger Simple — Separate (`LEDGER_PARTY_SIMPLE_SEPARATE` — one dealer per PDF page), (33) Schemes Summary (`LEDGER_SCHEMES_SUMMARY`), (34) Schemewise Parties Summary (`LEDGER_SCHEMEWISE_PARTIES`), (35) Schemewise Recovery Summary (`LEDGER_SCHEMEWISE_RECOVERY`).
  - **Other Reports (3):** (36) List of Dealers (`OTHER_DEALERS_LIST`), (37) List of Journal Vouchers (`OTHER_JOURNAL_VOUCHERS`), (38) List of Short-Term Credit Notes (`OTHER_SHORT_TERM_CREDIT_NOTES`).
- **Dependencies:** `AreaReportingService`, `CollectionMetricsService`, `GeoScopeService`, `area-reporting-export.ts`.
- **Permissions:** `report:view`, `report:print`, `report:export`.
- **API Endpoints:** `/api/v1/area-reporting/catalog`, `/filters`, `/dashboard`, `/reports/:reportKey`.

### 3.24 Notifications
- **Purpose:** In-app workflow alerting for Sales Order submissions/approvals/rejections, Provisional Receipt approvals/rejections, and system governance events.
- **Screens:** `TopHeader.tsx` notification bell/drawer, `NotificationCenterView.tsx` (`notifications`), Mobile Alerts tab.
- **Dependencies:** `NotificationService`, `Notification` model.
- **Permissions:** Authenticated user sees only own notifications.
- **API Endpoints:** `/api/v1/notifications`, `/api/v1/notifications/:id/read`, `/api/v1/notifications/mark-all-read`.

### 3.25 User and Permission Management
- **Purpose:** Enterprise user lifecycle, RBAC roles and granular permission matrix, approval rules, document numbering sequences, feature flags, system settings, and immutable audit trail inspection.
- **Screens:** `UsersView`, `RolesView`, `PermissionMatrixView`, `DocumentNumberingView`, `ApprovalRulesView`, `AuditLogsView`, `SystemSettingsView`, `ControlAuditView`.
- **Features:** 11 standard system/business roles (`packages/types/src/rbac.ts`), fresh DB permission resolution per request (`JwtStrategy`), compact JWT tokens (preventing HTTP 431 header bloat), company-scoped document sequences, and immutable `AuditLog` + `DocumentPostingAudit`.
- **Permissions:** `user:*`, `role:*`, `permission:*`, `document_sequence:*`, `approval_workflow:*`, `audit_log:view/view_audit_logs`, `setting:*`.
- **API Endpoints:** `/api/v1/auth/*`, `/api/v1/roles/*`, `/api/v1/permissions/*`, `/api/v1/users/*`, `/api/v1/document-numbering/*`, `/api/v1/approvals/*`, `/api/v1/audit-logs/*`, `/api/v1/settings/*`.

### 3.26 Mobile Application
- **Purpose:** Purpose-built responsive mobile experience (`/mobile`) strictly serving field operations for **Regional Managers (`ROLE_BUSINESS_MANAGER`)** and **Sales Officers (`ROLE_SALES_OFFICER`)** (with an Admin persona switcher for previewing), powered 100% by the shared ERP hooks and canonical `/api/v1/*` backend.
- **Screens:** `apps/web/src/app/mobile/page.tsx`, `MobileRegionalManagerWorkspace.tsx`, `MobileSalesOfficerWorkspace.tsx`, `MobileSalesOrderForm.tsx`, `MobileProvisionalReceiptForm.tsx`, `MobileDealerLedgerSheet.tsx`.
- **Auto-Redirect Rule:** Non-admin `ROLE_SALES_OFFICER` and `ROLE_BUSINESS_MANAGER` users logging in on viewports `< 768px` auto-redirect to `/mobile` (unless `?desktop=1` is passed). `ROLE_AREA_MANAGER` remains desktop-only pending business confirmation.
- **Full Step-by-Step Guide:** See [SHEHSWAR_ONE360_User_Manual.md](./SHEHSWAR_ONE360_User_Manual.md).

---

## 4. Complete Business Workflows

### 4.1 Procurement to Inventory

```mermaid
flowchart LR
    PR["Purchase Requisition (Dept User)"] --> RFQ["RFQ to Vendors"]
    RFQ --> Quote["Vendor Quotations & Comparison"]
    Quote --> PO["Purchase Order (Approved)"]
    PO --> GRN["Goods Receipt Note (GRN) & QC Inspection"]
    GRN -->|"Accepted Qty"| Stock["WarehouseStock + StockLedgerEntry (PURCHASE)"]
    PO --> Inv["Purchase Invoice (DRAFT -> POSTED)"]
    Inv -->|"Atomic Post"| VLedger["VendorLedgerEntry (Credit Payable)"]
    Inv -->|"Atomic Post"| GL["GL Journal: Dr Inventory 105000 / Cr AP 201000"]
    Inv --> Cost["Update RM/PM Weighted Avg & Last Purchase Cost"]
    VLedger --> VPay["Vendor Cash/Bank Payment (Dr AP / Cr Cash-Bank)"]
```

### 4.2 Manufacturing and Product Costing

```mermaid
flowchart LR
    BOM["Formula BOM / Recipe (Parent Company Only)"] --> Select["Select RM, PM & Contractor Overhead"]
    Select --> CostCalc["CostingService: Convert Bulk Units & Allocate RM/PM by Pack Size"]
    CostCalc --> Save["Save Costing Record (DRAFT / POST / APPLY_COST)"]
    Save -->|"POST Production"| Deduct["Deduct RM & PM from WarehouseStock (PRODUCTION_OUT)"]
    Save -->|"POST Production"| Batch["Create FinishedProductBatch (Mfg/Expiry/Batch #)"]
    Batch --> AddFG["Credit Finished Goods across Warehouse Splits (PRODUCTION_IN)"]
    AddFG --> UpdateCost["Update FinishedProduct Average & Standard Cost"]
```

### 4.3 Sales Order to Invoice and Split Posting

```mermaid
flowchart TD
    SO["Approved Sales Order (APPROVED)"] --> Conv["Authorized Conversion to Sales Invoice (DRAFT)"]
    Conv --> Mode{"Posting Mode"}
    Mode -->|"NORMAL (Standard ERP)"| NormFin["Financial Post: DealerLedger Debit + GL Journal (Dr AR 103000 / Cr Revenue 401000)"]
    NormFin --> NormInv["Inventory Post: StockLedger SALE + Deduct WarehouseStock/Batch + COGS 501000"]
    NormInv --> Done1["postingStatus = POSTED | financialPostingStatus = POSTED | inventoryPostingStatus = POSTED"]
    Mode -->|"HISTORICAL (Controlled CLI Only)"| HistFin["Historical Financial Post: DealerLedger Debit + GL Journal (Original Invoice Date)"]
    HistFin --> Done2["financialPostingStatus = POSTED | inventoryPostingStatus = PENDING (Stock Untouched)"]
```

### 4.4 Two-Stage Sales Order Approval

```mermaid
flowchart TD
    Create["Sales Officer Creates SO (Scheme Pricing + Live Stock Check + Credit Pre-Check + Ack True/False)"]
    Create --> CreditCheck{"Passes 5-Tier Credit Check?"}
    CreditCheck -->|"Yes (or CASH)"| RMQueue["Status: PENDING_RM_APPROVAL (Stock Reserved; RM Notified)"]
    CreditCheck -->|"No"| Hold["Status: CREDIT_HOLD (Requires Admin Credit Override)"]
    Hold -->|"Admin Approves Credit Override"| RMQueue
    RMQueue --> RMDec{"Regional Manager Review (Geo-Scoped)"}
    RMDec -->|"Approve (Stage 1)"| AdminQueue["Status: PENDING_ADMIN_APPROVAL (Admin & SO Notified; Zero GL/Stock Post)"]
    RMDec -->|"Reject (Mandatory Reason)"| RejRM["Status: REJECTED_BY_RM (SO Notified)"]
    AdminQueue --> AdminDec{"Admin Review (Stage 2 - Admin Only)"}
    AdminDec -->|"Approve (Final)"| Approved["Status: APPROVED (Ready for Invoice Conversion)"]
    AdminDec -->|"Reject (Mandatory Reason)"| RejAdmin["Status: REJECTED_BY_ADMIN (SO Notified)"]
    RejRM --> Resub["Sales Officer Edits & Resubmits (Re-runs Pricing & Credit Check -> Restarts at PENDING_RM_APPROVAL)"]
    RejAdmin --> Resub
```

### 4.5 Credit Override Approval

```mermaid
flowchart LR
    Order["SO Breaches Credit Limit or % Lock -> CREDIT_HOLD"] --> Req["Sales Officer / User Submits CreditOverrideRequest (with Reason)"]
    Req --> AdminRev{"Administrator Review (Admin-Only Guard)"}
    AdminRev -->|"Approve Override"| Unlocked["Override Status: APPROVED -> Order Unblocked for Approval Queue"]
    AdminRev -->|"Reject Override"| Blocked["Override Status: REJECTED -> Order Remains Blocked"]
    Unlocked --> Audit["Logged in CreditOverrideRequest + Audit Trail"]
```

### 4.6 Pricing Override Governance

```mermaid
flowchart LR
    Line["SO Product Line: Select Scheme + Finished Product"] --> Resolve["POST /api/v1/pricing/resolve (Authoritative Rate List Lookup)"]
    Resolve --> Check{"Manual Price / Discount Override Requested?"}
    Check -->|"No"| Standard["Apply Rate List Base Rate & Discount %"]
    Check -->|"Yes"| AuthCheck{"Actor is Administrator? (GeoScopeService.assertAdminOnly)"}
    AuthCheck -->|"Yes"| Override["Apply Override + Record Rate Adjustment Audit"]
    AuthCheck -->|"No (SO / RM / Non-Admin)"| Reject["403 Forbidden: Pricing Override Restricted to Administrators"]
```

### 4.7 Provisional Receipt Submission, Approval and Posting

```mermaid
flowchart TD
    Sub["Sales Officer Submits PR (Mobile/Web) + Optional Photo/PDF Upload"] --> Pending["Status: PENDING_APPROVAL (Zero Dealer Ledger / GL / Collection Impact)"]
    Pending --> FinRev{"Finance Manager / Accountant / Admin Review"}
    FinRev -->|"Approve & Post"| Clear["GL: Dr Cash/Bank 101000-102000 / Cr Collection Clearing 103500"]
    Clear --> Alloc["Allocate to Dealer(s) / Expense Lines: Dr 103500 / Cr AR 103000 & Expenses"]
    Alloc --> Ledger["Create DealerLedgerEntry (PR_ALLOCATION) -> Recalculate Balance & Release Credit Hold"]
    Ledger --> Posted["Status: POSTED (SO Notified; Counts in Actual Collection)"]
    FinRev -->|"Reject (Mandatory Reason)"| Rej["Status: REJECTED (SO Notified)"]
    Rej --> Resub["Sales Officer Edits & Resubmits -> PENDING_APPROVAL"]
```

### 4.8 Dealer Collection and Ledger Reconciliation

```mermaid
flowchart LR
    Source["Posted Dealer Payment OR Posted Cash/Bank PR Allocation"] --> Filter{"Exclude Draft, Reversed, OTHER Adjustment & Expense-Only Lines"}
    Filter -->|"Eligible Cash/Bank Amount"| DLE["DealerLedgerEntry (Chronological: Date, CreatedAt, ID)"]
    DLE --> Bal["Running Balance = Prev + Debit - Credit -> Update Dealer.currentBalance"]
    Bal --> Rollup["CollectionMetricsService Automatic Rollup"]
    Rollup --> SO["Sales Officer Performance"]
    Rollup --> Terr["Territory -> Zone -> Region -> Company -> Group"]
    DLE -. "Separate Operational Sheet (Opt-In Remittance Mirror Only)" .-> SORecon["Sales Officer Payment & PR Reconciliation Ledger (Zero GL Side Effects)"]
```

### 4.9 Employee Expense Approval

```mermaid
flowchart LR
    Exp["Employee Expense Submitted (Fuel / Travel / Field Expense)"] --> Policy["EmployeeCostService Pre-Check vs Cost % Policy"]
    Policy --> Pending["Status: PENDING_APPROVAL"]
    Pending --> Approver{"Authorized Approver"}
    Approver -->|"Regional Manager (Assigned Region Only)"| Dec{"Approve or Reject"}
    Approver -->|"Admin (Company-Wide)"| Dec
    Approver -->|"Sales Officer / Out-of-Region RM"| Deny["403 Forbidden"]
    Dec -->|"Approve"| Appr["Status: APPROVED -> Counts in Employee Cost %"]
    Dec -->|"Reject"| Rej["Status: REJECTED"]
```

### 4.10 Inventory Movement and Intercompany Transfer

```mermaid
flowchart LR
    ParentWH["Parent Company Warehouse (e.g. Shehswar)"] --> Req["Intercompany Transfer Request (IntercompanyPricing)"]
    Req --> Out["Outward StockLedgerEntry (TRANSFER_OUT) + Parent IC Invoice + Outward Gate Pass"]
    Out --> Transit["Goods in Transit"]
    Transit --> In["Child Company Receive: Inward Gate Pass + StockLedgerEntry (TRANSFER_IN)"]
    In --> ChildWH["Child WarehouseStock & Batch Updated + Linked Child Purchase Invoice"]
```

### 4.11 Sales Returns with Commission Deduction

```mermaid
flowchart LR
    Init["Create Sales Return (Dealer + Warehouse + Scheme + Product Lines + Return Commission %)"] --> Price["Resolve Unit Rate from Selected Scheme Rate List"]
    Price --> Calc["Gross Return = Qty x Net Rate; Commission = Gross x (Comm % / 100); Net Credit = Gross - Commission"]
    Calc --> Post["Authorized Post (Finance/Admin)"]
    Post --> Stock["StockLedgerEntry (SALES_RETURN) + Increment Batch & WarehouseStock"]
    Post --> Ledger["DealerLedgerEntry Credit (Net Credit) + Show Commission % & Deducted PKR"]
    Post --> GL["GL Journal: Dr Sales Returns 403000 / Cr AR 103000"]
```

### 4.12 Regional Performance and Area Accounts Reporting

```mermaid
flowchart LR
    User["Authenticated User (Admin / Finance / RM / SO)"] --> Scope["GeoScopeService.resolveScope (6 Assignment Sources, Deduplicated Sets)"]
    Scope --> Filters["Universal Dependent Filters (Company, FY, Dates, Region, Zone, Territory, SO, Dealer, Scheme, Product, Warehouse)"]
    Filters --> Engine["AreaReportingService (16 Dashboard KPIs + 38 Reports)"]
    Engine --> View["Desktop Table / Mobile Expandable Cards + Drill-Down Stack"]
    Engine --> Export["exportAll=true -> PDF (Landscape / Separate Pages) | Excel (.xls) | Direct Print"]
```

---

## 5. Financial Rules and Calculations Summary

All monetary calculations use `Prisma.Decimal` / `decimal.js` with `roundMoney` half-up 2-decimal precision (`DECIMAL(18,2)` for money, `DECIMAL(18,4)` for quantities). Complete formulas and GL posting matrices are detailed in [SHEHSWAR_ONE360_Technical_Documentation.md](./SHEHSWAR_ONE360_Technical_Documentation.md#5-financial-rules-and-implemented-formulas).

| Metric / Rule | Implemented Formula / Governance Rule |
| :--- | :--- |
| **Dealer Running Balance** | `Running Balance = Previous Balance + Debit − Credit` (ordered by `entryDate ASC, createdAt ASC, id ASC`) |
| **Closing Receivable** | `Opening Receivable + Posted Sales − Posted Collections − Net Sales Returns ± Financial Adjustments` |
| **Net Sales (Authoritative)** | `Posted Sales Invoices (financialPostingStatus = POSTED or postingStatus = POSTED, excluding Delivery Challans & REVERSED) − Posted Sales Returns` |
| **Actual Collection** | Sum of non-reversed posted `PAYMENT_RECEIPT` and `PR_ALLOCATION` dealer ledger credits, excluding `paymentMethod = 'OTHER'`, draft/cancelled/reversed PRs, and proportional expense lines (`packSize = 'EXPENSE'`). |
| **Collection / Recovery %** | `(Total Actual Collection ÷ Total Net Sales) × 100` (`0` if `Net Sales ≤ 0`; not capped at 100% to reflect prior-period recoveries). |
| **Available Credit** | `max(0, Approved Credit Limit − max(0, Outstanding Credit Exposure))` |
| **Scheme Line Pricing** | `Discount/Unit = Base Rate × (Discount % ÷ 100)`; `Net Unit Rate = Base Rate − Discount/Unit`; `Line Total = Net Unit Rate × Qty`. |
| **Sales Return Net Credit** | `Net Credit = Gross Return Value − (Gross Return Value × Return Commission % ÷ 100)` |
| **Employee Cost %** | `(Posted Salaries + Approved Fuel + Approved Field Expenses) ÷ Posted Employee Net Sales × 100` |
| **AR Aging Buckets** | FIFO invoice matching into `Current`, `1–30`, `31–60`, `61–90`, `91–120`, and `>120` days (configurable). |
| **SO Reconciliation Balance** | `Previous Balance + Received Amount − PR Amount` (`> 0` PR Pending, `= 0` Fully Reconciled, `< 0` Payment Pending). Completely isolated from GL/Dealer Ledger. |

---

## 6. Testing, Implementation Status and Production Readiness

### 6.1 Completed Functionality

All 26+ ERP modules, historical financial posting (with split financial/inventory posting states and DB idempotency), collection tracking across all hierarchy levels, global internal code display cleanup, fuzzy dealer search, keyboard-first SO/PR/Reconciliation workflows, independent Sales Officer Payment & PR Reconciliation Ledger, all 38 Area Accounts reports with PDF/Excel/Print export, unified Web & Mobile (`/mobile`) parity with 6 shared frontend ERP hooks, optional PR attachments, and service-level RBAC hardening are implemented and committed at `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`.

### 6.2 Automated Verification Results

Executed directly against commit `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7` on local development environment:

| Verification Suite | Scope | Result |
| :--- | :--- | :--- |
| `npx prisma validate` | 127 models, 1 enum, schema syntax & relations | **PASS** |
| `npm --prefix packages/types run build` | Shared DTOs, enums, RBAC catalog | **PASS** |
| `npm --prefix apps/api run build` | NestJS backend TypeScript compilation | **PASS** |
| `npm --prefix apps/web run build` | Next.js production bundle (`/` 493 kB, `/mobile` 19.9 kB, `/login` 874 B) | **PASS** |
| **Jest Unit Test Suites (6 suites)** | `unified-mobile-workflow`, `area-reporting`, `collection-metrics`, `sales-officer-reconciliation`, `so-pr-improvements`, `historical-posting` | **PASS (6/6 suites, 50/50 tests)** |
| **Live PostgreSQL 18 + HTTP E2E** (`scripts/test-unified-mobile-e2e.cjs`) | Isolated local DB (`shehswar_mobile_e2e_test`, dropped after run): real `prisma migrate deploy`, all 38/38 Area Accounts reports with 100% RM-vs-Admin parity, 14/14 financial/credit/pricing bypass attempts blocked (`403`), RM Region-1 employee expense approval + Region-2/SO `403`, optional-attachment PR workflow, legacy order preservation | **PASS (19/19 steps)** |

### 6.3 Security Controls

- **Stateless JWT + DB-Verified Session & Fresh Permissions (`JwtStrategy`):** Every request validates that the user is active, the `UserSession` is unrevoked and unexpired, and loads current role permissions from PostgreSQL (preventing stale token privileges and HTTP 431 header bloat).
- **Three-Tier Global Guards (`CoreModule`):** `JwtAuthGuard` → `RbacGuard` → `DataScopeGuard` run globally on every route unless decorated `@Public()`.
- **Service-Level Defense-in-Depth (`GeoScopeService`):** `assertFinancialMutationAllowed` and `assertAdminOnly` block Sales Officers and Regional Managers from direct financial posting, invoice/return/PR mutation, credit override approval, credit limit changes, and pricing overrides even if legacy production role records contain stale permissions.
- **Persistent Attachment Access Control (`AttachmentsService`):** Enforces MIME allowlist (`JPEG`, `PNG`, `WEBP`, `PDF`), 10 MB size cap, company isolation, and Geo-RBAC on every download and deletion.
- **OCR Hardening (`OcrService`):** `BANK_RECEIPT` OCR never auto-creates master Vendors, Warehouses, or Products.

### 6.4 Known Limitations and Unverified Functionality

- **Interactive Browser Click-Through Not Yet Executed:** Live interactive Chrome DevTools mobile/desktop viewport click-through testing was not executed during this cycle (and local headless Chrome lacked `DevToolsActivePort`). Per user instruction, final UI/visual verification and live application screenshot capture are scheduled immediately after controlled production deployment.
- **Legacy `/api/mobile/*` Compatibility Endpoints:** Retained for backward compatibility with older mobile clients; all new web and mobile workflows use canonical `/api/v1/*` routes.
- **Area Manager Mobile Persona (`ROLE_AREA_MANAGER`):** Intentionally excluded from `/mobile` auto-redirect and mobile approval expansion pending formal business scope confirmation; existing desktop web access is preserved.
- **Pre-Existing Historical Production Data:** Production Agriventure Pakistan historical invoices (163 invoices, 1 return, PKR 22,777,768 net receivable movement) are already financially posted (`inventoryPostingStatus = PENDING`). Opening stock cut-off reconciliation remains an operational business activity outside this codebase.

### 6.5 Production Readiness Assessment

- **Codebase & Migrations:** **Ready for controlled deployment** via Windows Controller V3. All 3 additive migrations (`20261215120000`, `20261217150000`, `20261218120000`) are strictly non-destructive and wrapped in `BEGIN; ... COMMIT;`.
- **Mandatory Deployment Gates:**
  1. Run full database + attachment backup (`scripts/backup-db.bat`).
  2. Stage incoming release under `C:\ShehswarServer\deployment\releases\<release>` and execute `prisma migrate deploy` from the **new staged release directory** (never from an old active release).
  3. Run targeted mobile role permission audit/sync (`scripts/audit-mobile-role-permissions.cjs`) in read-only mode first, then authorized `--apply` mode.
  4. Activate the new release via Controller V3 (do not use `pm2 reload all` as a substitute for release activation).
  5. Complete post-deployment interactive UI verification on Desktop and Mobile (`/mobile`).
