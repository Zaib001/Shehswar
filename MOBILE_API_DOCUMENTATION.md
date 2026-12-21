# SHEHSWAR ONE360 — Canonical Unified Web & Mobile API Documentation

**Version:** 2.0.0 (Unified Single Source of Truth Architecture)  
**Target Roles:** Regional Manager (`ROLE_BUSINESS_MANAGER`) & Sales Officer (`ROLE_SALES_OFFICER`)  
**Architecture:** `Web ERP + Mobile (/mobile) → Shared Frontend Hooks (apps/web/src/hooks/erp) → Canonical /api/v1/* API → Shared NestJS Services → Shared PostgreSQL Database`  
**Authentication:** Stateless JWT Bearer (`Authorization: Bearer <token>`) + Active Company Header (`X-Company-ID: <company-uuid>`)

> **Security Notice:** This specification contains zero hardcoded passwords, tokens, or production credentials. Use authorized ERP accounts provisioned via User Management.

---

## 1. Architecture & Shared Frontend Layer

Both the Desktop Web ERP (`/`) and the Mobile Workspace (`/mobile`) consume the **exact same canonical `/api/v1/*` endpoints** and **shared frontend functional hooks** located in `apps/web/src/hooks/erp/`:

| Shared Hook / Utility | File Path | Desktop Consumer(s) | Mobile Consumer(s) |
| :--- | :--- | :--- | :--- |
| `useDealerSearch` | `apps/web/src/hooks/erp/useDealerSearch.ts` | Shared utility | `MobileSalesOrderForm`, `MobileProvisionalReceiptForm`, `MobileSalesOfficerWorkspace`, `MobileRegionalManagerWorkspace` |
| `useDealerLedger` | `apps/web/src/hooks/erp/useDealerLedger.ts` | `DealerLedgerModal.tsx` | `MobileDealerLedgerSheet.tsx` |
| `useSalesOrderEngine` | `apps/web/src/hooks/erp/useSalesOrderEngine.ts` | `SalesOrdersView.tsx` (shared approval/status helpers) | `MobileSalesOrderForm.tsx`, `MobileRegionalManagerWorkspace.tsx`, `MobileSalesOfficerWorkspace.tsx` |
| `useProvisionalReceiptEngine` | `apps/web/src/hooks/erp/useProvisionalReceiptEngine.ts` | `ProvisionalReceiptsView.tsx` | `MobileProvisionalReceiptForm.tsx`, `MobileRegionalManagerWorkspace.tsx`, `MobileSalesOfficerWorkspace.tsx` |
| `useAreaReporting` | `apps/web/src/hooks/erp/useAreaReporting.ts` | `AreaReportingWorkspace.tsx` | `MobileRegionalManagerWorkspace.tsx` (all 38 reports + PDF/Excel/Print) |
| `area-reporting-export.ts` | `apps/web/src/lib/area-reporting-export.ts` | `AreaReportingWorkspace.tsx` | `MobileRegionalManagerWorkspace.tsx` |
| `display-cleanup.ts` | `apps/web/src/lib/display-cleanup.ts` | All Web tables/modals/PDFs | All Mobile cards/forms/ledgers |

---

## 2. Authentication & Session Context

### 2.1 Login
- **Screen:** Login (`/login` & `/mobile` unauthenticated gate)
- **Roles:** All ERP users (`ROLE_BUSINESS_MANAGER`, `ROLE_SALES_OFFICER`, `ROLE_COMPANY_ADMIN`, `ROLE_SUPER_ADMIN`)
- **Endpoint:** `POST /api/v1/auth/login`
- **Corresponding Web Module:** `apps/web/src/app/login/page.tsx`
- **Shared Frontend Layer:** `AuthContext` (`apps/web/src/context/auth-context.tsx`)
- **Request Body:**
```json
{
  "email": "<user-email>",
  "password": "<user-password>"
}
```
- **Response (`200 OK`):**
```json
{
  "accessToken": "<jwt>",
  "refreshToken": "<jwt>",
  "user": {
    "id": "uuid",
    "email": "officer@example.com",
    "firstName": "Usman",
    "lastName": "Tariq",
    "companyId": "uuid",
    "roles": ["ROLE_SALES_OFFICER"],
    "permissions": ["dealer:view", "sales_order:create", "provisional_receipt:create"]
  }
}
```
- **Errors:** `401 Unauthorized` (invalid credentials / inactive account).

### 2.2 User Profile & Geographical Scope Context
- **Screen:** App Bootstrap & Header Company Context
- **Roles:** All authenticated roles
- **Endpoint:** `GET /api/v1/auth/me`
- **Geo Scope:** Returns `marketAssignments` derived from `UserMarketAssignment` AND direct `Region/Zone/Territory.managerId` assignments. Field roles (`ROLE_SALES_OFFICER`, `ROLE_BUSINESS_MANAGER`) are locked to their assigned company by `DataScopeGuard`.

---

## 3. Regional Manager Mobile Workspace (`/mobile` — `ROLE_BUSINESS_MANAGER`)

### 3.1 Regional Dashboard (Home Tab)
- **Endpoints:**
  1. `GET /api/v1/area-reporting/dashboard` — 16 authoritative financial KPIs (Net Sales, Actual Collection, Outstanding, Recovery %, etc.)
  2. `GET /api/v1/area-reporting/filters` — Assigned Zones, Territories, Sales Officers, Dealers, Schemes
  3. `GET /api/v1/sales-orders?status=PENDING_RM_APPROVAL,PENDING,CREDIT_HOLD&limit=50` — Pending Stage-1 order queue
  4. `GET /api/v1/provisional-receipts` — Submitted PRs in assigned region (read-only + uploaded evidence)
  5. `GET /api/v1/notifications` — Live user notifications
- **Permissions:** `report:view`, `sales_order:view`, `provisional_receipt:view`
- **Geo Scope:** `GeoScopeService.resolveScope` restricts all KPIs, officers, dealers, orders, and PRs strictly to the RM's assigned Region(s).
- **Corresponding Web Module:** `AreaReportingWorkspace.tsx`, `MarketPerformanceView.tsx`, `SalesOrdersView.tsx`, `ProvisionalReceiptsView.tsx`
- **Shared Frontend Hook:** `useAreaReporting`, `fetchAuthenticatedAttachmentUrl`

### 3.2 Sales Order Approvals (Approve Tab)
- **Screen:** RM Approval Queue & Order Detail Modal
- **Role:** `ROLE_BUSINESS_MANAGER` (and Admin on web)
- **Endpoints:**
  - `GET /api/v1/sales-orders?status=...&limit=50` (List scoped orders)
  - `GET /api/v1/sales-orders/:id` (Order detail with dealer credit, items, scheme pricing, `isAcknowledged`)
  - `GET /api/v1/sales-orders/:id/approval-history` (Complete chronological audit trail)
  - `PATCH /api/v1/sales-orders/:id/approve`
  - `PATCH /api/v1/sales-orders/:id/reject`
- **Required Permission:** `sales_order:approve` (backend also enforces `!isStrictlySalesOfficer` and Geo-RBAC)
- **Approve Request Body:**
```json
{
  "approved": true,
  "stage": "REGIONAL",
  "remarks": "Verified dealer credit and quantities"
}
```
- **Reject Request Body:**
```json
{
  "rejectionReason": "Quantity exceeds seasonal quota; reduce to 40 bags."
}
```
- **State Transitions:**
  - `PENDING_RM_APPROVAL` (or legacy `PENDING`) → RM Approve → `PENDING_ADMIN_APPROVAL` (notifies Admin & SO; zero financial/inventory posting)
  - `PENDING_RM_APPROVAL` → RM Reject → `REJECTED_BY_RM` (mandatory reason; notifies SO)
  - `PENDING_ADMIN_APPROVAL` → Admin Approve → `APPROVED` (ready for authorized invoice conversion/posting)
  - `CREDIT_HOLD` → Blocked from approval unless live credit check now passes OR an `APPROVED` `CreditOverrideRequest` exists for that order.
- **Validation & Errors:**
  - `403 Forbidden`: Sales Officer attempting approval; RM attempting approval outside assigned region.
  - `400 Bad Request`: Duplicate approval; missing rejection reason; attempting to approve `CREDIT_HOLD` without approved override; Admin attempting to skip Stage-1 RM approval when RM is assigned.
- **Corresponding Web Module:** `SalesOrdersView.tsx`
- **Shared Frontend Helpers:** `approveSalesOrderApi`, `rejectSalesOrderApi`, `fetchSalesOrderApprovalHistoryApi` (`apps/web/src/hooks/erp/useSalesOrderEngine.ts`)

- **RM Employee Expense Approvals (Approve Tab → Employee Expenses):**
  - `GET /api/v1/employee-cost/expenses?status=PENDING_APPROVAL|APPROVED|REJECTED` (Geo-RBAC scoped strictly to RM's assigned region)
  - `PATCH /api/v1/employee-cost/expenses/:id/approve` & `/reject` (`employee_cost:approve`; out-of-region expenses and Sales Officers return `403 Forbidden`)
  - **Shared Frontend Hook:** `useEmployeeExpenseApprovals` (used by both Web `EmployeeCostView.tsx` and Mobile `MobileRegionalManagerWorkspace.tsx`)

### 3.3 Area Hierarchy, Sales Officer Ledger & Dealer Ledger (Area Tab)
- **Endpoints:**
  - `GET /api/v1/dealers?search=...&limit=100` (Geo-scoped fuzzy dealer search)
  - `GET /api/v1/market-performance/officer/:officerId` (Read-only Sales Officer performance & dealer breakdown)
  - `GET /api/v1/dealers/:dealerId/ledger?startDate=&endDate=` (Read-only Official Dealer Ledger)
- **Permissions:** `dealer:view`, `report:view`
- **Geo Scope:** `GeoScopeService.assertOfficerAccess` / `assertDealerAccess` returns `403 Forbidden` for any out-of-region officer or dealer.
- **Corresponding Web Module:** `MarketPerformanceView.tsx`, `DealerLedgerModal.tsx`
- **Shared Frontend Hooks:** `useDealerSearch`, `useDealerLedger` (`readOnlyAck: true` for RM)

### 3.4 All 38 Area Accounts Reports & Exports (Reports Tab)
- **Endpoints:**
  - `GET /api/v1/area-reporting/catalog` (Returns all 38 report definitions across `COLLECTION` (6), `SALES` (15), `LEDGERS` (14), `OTHERS` (3))
  - `GET /api/v1/area-reporting/filters?zoneIds=&territoryIds=&salesOfficerIds=` (Cascading dependent filter lists)
  - `GET /api/v1/area-reporting/reports/:reportKey?fromDate=&toDate=&zoneIds=&territoryIds=&salesOfficerIds=&dealerIds=&schemes=&page=&pageSize=&exportAll=`
- **Permissions:** `report:view` (plus `report:export` / `report:print` for exports)
- **Geo Scope:** Backend automatically injects the RM's `allowedRegionIds` / `allowedZoneIds` / `allowedTerritoryIds` / `allowedDealerIds` into every report query.
- **Exports:** PDF Export, Excel (`.xls`) Export, and Direct Print execute via `exportAreaReportToPdf`, `exportAreaReportToExcel`, and `directPrintAreaReport` (`apps/web/src/lib/area-reporting-export.ts`), fetching `exportAll=true` so exported totals match on-screen totals identically.
- **Corresponding Web Module:** `AreaReportingWorkspace.tsx`
- **Shared Frontend Hook:** `useAreaReporting`

### 3.5 Notifications (Alerts Tab)
- **Endpoints:**
  - `GET /api/v1/notifications`
  - `PATCH /api/v1/notifications/:id/read`
  - `POST /api/v1/notifications/mark-all-read`
- **Corresponding Web Module:** `TopHeader.tsx` notification drawer.

---

## 4. Sales Officer Mobile Workspace (`/mobile` — `ROLE_SALES_OFFICER`)

### 4.1 Field Dashboard (Home Tab)
- **Endpoints:**
  - `GET /api/v1/market-performance/officer/:ownUserId` (Personal sales, collection, recovery %, dealer breakdown)
  - `GET /api/v1/credit/targets` (Monthly & seasonal sales targets — Geo-RBAC filtered to officer's own scope)
  - `GET /api/v1/sales-orders?limit=60` (Own orders & status counts)
  - `GET /api/v1/provisional-receipts` (Own PRs & status counts)
  - `GET /api/v1/notifications` (Approval/rejection alerts)
- **Geo Scope:** `GeoScopeService.assertOfficerAccess` blocks viewing another Sales Officer's metrics (`403 Forbidden`).

### 4.2 Assigned Dealers & Official Dealer Ledger (Dealers Tab)
- **Endpoints:**
  - `GET /api/v1/dealers?search=...&limit=60` (Territory-aware multi-keyword fuzzy search)
  - `GET /api/v1/dealers/:id/ledger?startDate=&endDate=` (Official Dealer Ledger — identical balance to Web ERP)
  - `PATCH /api/v1/sales-orders/:orderId/acknowledgement` (`{ "isAcknowledged": true }` — confirmed-order Ack only)
- **Validation Rules for Ack:** For `ROLE_SALES_OFFICER`, `PATCH /:id/acknowledgement` only allows setting `isAcknowledged: true` on confirmed orders (`APPROVED` / `CONVERTED_TO_SALE`) belonging to their authorized scope; setting `false` on a confirmed order returns `403 Forbidden`.
- **Corresponding Web Module:** `DealerLedgerModal.tsx`
- **Shared Frontend Hooks:** `useDealerSearch`, `useDealerLedger`

### 4.3 Sales Order Creation, Credit Pre-Check, Override Request, Resubmission & Read-Only History (Orders Tab)
- **Sub-tabs:** `Orders` | `Invoices (Read-Only)` | `Returns (Read-Only)` | `Stock & Batches`
- **Endpoints:**
  - `GET /api/v1/master-data/warehouses`
  - `GET /api/v1/pricing/schemes/active`
  - `GET /api/v1/sales-orders/available-products?warehouseId=<uuid>` (Live on-hand, reserved across `PENDING`, `PENDING_RM_APPROVAL`, `PENDING_ADMIN_APPROVAL`, `APPROVED`, `PARTIALLY_DISPATCHED`, and available stock + active batches)
  - `POST /api/v1/pricing/resolve` (Server-authoritative rate list base rate, discount %, net unit rate)
  - `POST /api/v1/credit/check` (Live 5-tier credit pre-check before submission)
  - `POST /api/v1/credit/overrides` & `GET /api/v1/credit/overrides` (Submit & track Credit Override Requests for `CREDIT_HOLD` orders)
  - `POST /api/v1/sales-orders` (Create SO with `isAcknowledged: true | false`; enters `PENDING_RM_APPROVAL` or `CREDIT_HOLD`)
  - `POST /api/v1/sales-orders/:id/resubmit` (Edit & resubmit rejected/credit-hold order; re-runs server pricing + credit check and restarts at `PENDING_RM_APPROVAL`)
  - `GET /api/v1/sales-invoices?limit=40` (Read-only posted sales invoices for assigned dealers — Geo-RBAC enforced)
  - `GET /api/v1/sales-returns?limit=40` (Read-only sales returns for assigned dealers — Geo-RBAC enforced)
- **Create Order Request Body:**
```json
{
  "dealerId": "uuid",
  "warehouseId": "uuid",
  "orderDate": "2026-12-18",
  "paymentTerm": "CREDIT",
  "schemeId": "uuid",
  "isAcknowledged": true,
  "notes": "Urgent dispatch",
  "items": [
    {
      "schemeId": "uuid",
      "finishedProductId": "uuid",
      "batchId": "uuid",
      "batchNumber": "B-2026-01",
      "productName": "Vilson 1000ML",
      "quantity": 10
    }
  ]
}
```
- **Errors:** `400 Bad Request` (no active rate list for scheme/product; insufficient available warehouse/batch stock), `403 Forbidden` (dealer outside officer territory; attempting to approve own order; attempting to convert order or post invoice).
- **Corresponding Web Module:** `SalesOrdersView.tsx`
- **Shared Frontend Hook:** `useSalesOrderEngine`, `useDealerSearch`

### 4.4 Provisional Receipt (PR) Submission, Camera/Gallery Upload & Resubmission (PRs Tab)
- **Endpoints:**
  - `GET /api/v1/provisional-receipts/next-number` (`{ "prNumber": "PR-2026-0001" }`)
  - `GET /api/v1/financial-transactions/bank-accounts` (Company bank accounts)
  - `POST /api/v1/attachments/upload` (`multipart/form-data`: `file`, `entityType=PROVISIONAL_RECEIPT`, optional `provisionalReceiptId`)
  - `GET /api/v1/attachments/:id/file` (Authenticated binary stream — Company + Geo-RBAC enforced)
  - `DELETE /api/v1/attachments/:id` (Uploader/Admin only; blocked once linked PR is `POSTED`)
  - `POST /api/v1/provisional-receipts` (Always forces `status: 'PENDING_APPROVAL'`, `allocationStatus: 'UNALLOCATED'`, `autoPost: false` for Sales Officers — ZERO premature GL/dealer ledger/collection impact)
  - `POST /api/v1/provisional-receipts/:id/resubmit` (Edit & resubmit `REJECTED` PR)
- **Web ERP Finance/Admin Approval Endpoints:**
  - `POST /api/v1/provisional-receipts/:id/approve` (Atomically posts GL + Dealer Ledger + Collection once; blocked for SO & RM with `403 Forbidden`)
  - `POST /api/v1/provisional-receipts/:id/reject` (Mandatory reason; notifies SO; blocked for SO & RM with `403 Forbidden`)
- **Attachment Validation & Security:**
  - Attachments are **optional** for all PR payment methods (Cash, Bank Transfer, Cheque, DD, Online, Other). When submitted without attachments, Web and Mobile approvers see `"No supporting attachment provided"`. All PRs still follow the mandatory Finance/Admin approval workflow before financial posting.
  - Allowed MIME types (when uploaded): `image/jpeg`, `image/jpg`, `image/png`, `image/webp`, `application/pdf`.
  - Max size: `10 MB` (client also auto-compresses large camera photos).
  - Persistent disk storage: `SHEHSWAR_STORAGE_DIR` (defaults to `C:\ShehswarServer\storage\attachments` on Windows production — outside rotating release directories).
  - Reassignment protection: `attachmentIds` can only be linked by the original uploader (or Admin) when unlinked (`provisionalReceiptId IS NULL`).
- **Corresponding Web Module:** `ProvisionalReceiptsView.tsx`
- **Shared Frontend Hook:** `useProvisionalReceiptEngine`, `useDealerSearch`

### 4.5 Personal Official Ledger & Independent Reconciliation Ledger (Ledger Tab)
- **Sub-tabs:** `Official Sales & Collection` | `Payment & PR Recon`
- **Endpoints:**
  - `GET /api/v1/market-performance/officer/:ownUserId` (Official performance & dealer collection breakdown)
  - `GET /api/v1/sales-officer-reconciliation/ledger/:ownUserId?startDate=&endDate=` (Independent Excel-style Payment & PR Reconciliation Ledger; completely separate from official dealer accounting)
- **Geo Scope:** `SalesOfficerReconciliationController` enforces `assertOfficerAccess` so an officer can only view their own reconciliation ledger (`403` for other officers).
- **Corresponding Web Module:** `MarketPerformanceView.tsx`, `SalesOfficerReconciliationView.tsx`

---

## 5. Blocked Financial Mutation Endpoints (Defense-in-Depth)

Regardless of database role permissions (even if stale production permissions exist), `GeoScopeService.assertFinancialMutationAllowed` unconditionally returns `403 Forbidden` when `ROLE_SALES_OFFICER` or `ROLE_BUSINESS_MANAGER` (without Admin/Finance role) invokes:
- `POST /api/v1/financial-transactions/cash-receipt`
- `POST /api/v1/financial-transactions/bank-receipt`
- `POST /api/v1/financial-transactions/cash-payment`
- `POST /api/v1/financial-transactions/bank-payment`
- `POST /api/v1/financial-transactions/salary-payment`
- `POST /api/v1/financial-transactions/bank-accounts`
- `DELETE /api/v1/financial-transactions/:id`
- `POST /api/v1/dealer-payments`
- `POST /api/v1/provisional-receipts/:id/approve`, `/reject`, `/allocate`, `/reverse`, `PUT /:id`
- `POST /api/v1/sales-orders/:id/convert-to-sale`
- `POST /api/v1/sales-invoices`, `PATCH /:id`, `POST /:id/post*`, `POST /:id/reverse`, `DELETE /:id`
- `POST /api/v1/sales-returns`, `POST /:id/post*`, `POST /:id/reverse`, `DELETE /:id`
- `POST /api/v1/dealers/:id/ledger/regenerate`
- `PUT /api/v1/ledger/source-document`
- `PATCH /api/v1/credit/overrides/:id/approve`, `/reject`, `POST /api/v1/credit/limits` (Admin-only)
- `POST/PUT/DELETE /api/v1/pricing/rate-lists*`, `/schemes*`, `PUT /api/v1/pricing/authority-limits` (Admin-only)

---

## 6. Legacy `/api/mobile/*` Endpoints (Backward-Compatibility Only)

The unified `/mobile` application **does NOT call or depend on any `/api/mobile/*` endpoint**. All mobile screens call the canonical `/api/v1/*` endpoints above.

The following legacy routes remain mounted in `apps/api/src/operations/mobile/mobile.controller.ts` solely as thin delegating facades for any older external clients:

| Legacy Endpoint | Canonical Delegation | Used by `/mobile`? |
| :--- | :--- | :--- |
| `POST /api/mobile/auth/login` | `AuthService.login` (`/api/v1/auth/login`) | **No** |
| `POST /api/mobile/auth/refresh` | `AuthService.refreshToken` (`/api/v1/auth/refresh`) | **No** |
| `GET /api/mobile/me` | `AuthService.getUserContext` (`/api/v1/auth/me`) | **No** |
| `GET /api/mobile/dealers` | `SalesService.findAllDealers` (`/api/v1/dealers`) | **No** |
| `GET /api/mobile/dealers/:id/ledger` | `DealerLedgerService.getDealerLedger` (`/api/v1/dealers/:id/ledger`) | **No** |
| `GET /api/mobile/catalog` | `SalesService.getProductsForSale` (`/api/v1/sales-orders/available-products`) | **No** |
| `GET /api/mobile/schemes` | `PricingService.getPricingSchemes` (`/api/v1/pricing/schemes/active`) | **No** |
| `POST /api/mobile/orders` | `SalesService.createOrder` (`/api/v1/sales-orders`) | **No** |
| `GET /api/mobile/orders` | `SalesService.findAllOrders` (`/api/v1/sales-orders`) | **No** |
| `POST /api/mobile/provisional-receipts` | `ProvisionalReceiptsService.createProvisionalReceipt` (`/api/v1/provisional-receipts`) | **No** |
| `POST /api/mobile/collections` | Returns `403 Forbidden` for field roles (must submit PR) | **No** |
