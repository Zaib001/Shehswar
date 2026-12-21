# SHEHSWAR ONE360 — Roles, Permissions & Access Control Documentation

> **Reference Commit:** `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`  
> **Canonical Sources:** `packages/types/src/rbac.ts`, `packages/types/src/enums.ts`, `apps/api/src/core/guards/rbac.guard.ts`, `apps/api/src/core/guards/data-scope.guard.ts`, `apps/api/src/core/security/geo-scope.service.ts`, `apps/web/src/lib/rbac.ts`, `scripts/audit-mobile-role-permissions.cjs`

---

## Table of Contents

1. [Multi-Layered Authorization Architecture](#1-multi-layered-authorization-architecture)
2. [Permission Catalog & Sensitive Permissions](#2-permission-catalog--sensitive-permissions)
   - [2.1 Standard CRUD & Lifecycle Actions](#21-standard-crud--lifecycle-actions)
   - [2.2 Sensitive Domain Permissions (12 Definitions)](#22-sensitive-domain-permissions-12-definitions)
3. [Standard Role Definitions (All 11 Roles)](#3-standard-role-definitions-all-11-roles)
4. [Complete Role × Module Permission Matrix](#4-complete-role--module-permission-matrix)
5. [Multi-Company Isolation (`DataScopeGuard`)](#5-multi-company-isolation-datascopeguard)
6. [Geographical Access Control & Multi-Assignment Deduplication (`GeoScopeService`)](#6-geographical-access-control--multi-assignment-deduplication-geoscopeservice)
7. [Service-Level Defense-in-Depth Blocks (14 Verified Guards)](#7-service-level-defense-in-depth-blocks-14-verified-guards)
8. [Targeted Production Role Permission Audit & Sync](#8-targeted-production-role-permission-audit--sync)

---

## 1. Multi-Layered Authorization Architecture

SHEHSWAR ONE360 enforces **four independent security layers** on every authenticated API request so no single misconfigured database permission or tampered client header can bypass enterprise governance:

```mermaid
flowchart TD
    Req["HTTP Request (Authorization: Bearer JWT + X-Company-ID)"] --> L1["Layer 1: JwtAuthGuard + JwtStrategy"]
    L1 -->|"Verifies active User, unrevoked UserSession & reloads fresh RolePermissions from PostgreSQL"| L2["Layer 2: RbacGuard"]
    L2 -->|"Checks @RequirePermissions / @RequireAnyPermission (Super Admin bypasses)"| L3["Layer 3: DataScopeGuard"]
    L3 -->|"Enforces Parent vs Child isolation & locks Field Roles to assigned Company"| L4["Layer 4: GeoScopeService (Service-Level Defense-in-Depth)"]
    L4 -->|"Enforces Region/Zone/Territory/Dealer scope + assertFinancialMutationAllowed + assertAdminOnly"| Exec["Authorized Business Operation"]
    L1 -. "Invalid/Revoked" .-> E401["401 Unauthorized"]
    L2 -. "Missing Perm" .-> E403["403 Forbidden"]
    L3 -. "Cross-Company Violation" .-> E403
    L4 -. "Out-of-Region / Admin-Only / Read-Only Violation" .-> E403
```

- **Fresh Permission Loading (`JwtStrategy`):** JWT tokens carry compact identity/session claims (avoiding HTTP 431 header bloat for Admin accounts); on every request, `JwtStrategy.validate()` verifies `user.isActive`, confirms `UserSession` is neither revoked nor expired, and loads current roles and permissions directly from `user_roles → role_permissions → permissions`.
- **Frontend UI Guard (`apps/web/src/lib/rbac.ts`):** `isRoutePermittedForUser()`, `hasPermission()`, and `hasAnyPermission()` control Sidebar visibility and action buttons, always backed by mandatory server-side enforcement.

---

## 2. Permission Catalog & Sensitive Permissions

### 2.1 Standard CRUD & Lifecycle Actions

Every permission follows the canonical format `<resource>:<action>`. The 10 standard actions (`RBAC_STANDARD_ACTIONS`) applied across resources in `packages/types/src/enums.ts` are:

`view` · `create` · `edit` · `delete` · `submit` · `approve` · `reject` · `print` · `export` · `import`

Additional lifecycle actions defined in `Action` enum: `archive`, `send_back`, `hold`, `release`, `cancel`, `reopen`, `assign`, `reassign`, `override`.

### 2.2 Sensitive Domain Permissions (12 Definitions)

Defined in `SENSITIVE_PERMISSION_DEFINITIONS` (`packages/types/src/rbac.ts`):

| Permission Code | Resource | Governance Purpose |
| :--- | :--- | :--- |
| `company:cross_company_view` | `company` | View consolidated multi-company transactions and switch companies |
| `costing:view_cost` | `costing` | View Parent Company manufacturing costs |
| `costing:view_margin` | `costing` | View Parent Company margins and profit breakdowns |
| `formula_bom:edit_formula` | `formula_bom` | Create or modify agrochemical production formulas |
| `formula_bom:approve_formula` | `formula_bom` | Approve and lock production formulas |
| `sales_order:modify_price` | `sales_order` | Override commercial base rate list prices (**Admin-enforced in service**) |
| `dealer:modify_credit_limit` | `dealer` | Modify dealer or hierarchical credit limits (**Admin-enforced in service**) |
| `dealer:approve_credit_override` | `dealer` | Approve sales orders exceeding credit limits (**Admin-enforced in service**) |
| `finished_batch:release_batch` | `finished_batch` | Release finished product batch for commercial dispatch |
| `finished_batch:recall_batch` | `finished_batch` | Recall finished product batch from distribution |
| `warehouse:adjust_stock` | `warehouse` | Manually adjust or reconcile physical warehouse stock |
| `audit_log:view_audit_logs` | `audit_log` | View immutable security audit logs |

---

## 3. Standard Role Definitions (All 11 Roles)

Verified directly from `STANDARD_ROLE_DEFINITIONS` in `packages/types/src/rbac.ts`:

| Role Code | Display Name | System Role | Primary Scope & Behavioral Rules |
| :--- | :--- | :--- | :--- |
| `ROLE_SUPER_ADMIN` | Super Administrator | Yes | Unrestricted platform, tenant, multi-company, RBAC, financial, credit, pricing, and Stage-2 approval authority (`grantAll: true`). |
| `ROLE_COMPANY_ADMIN` | Admin | Yes | Full unrestricted access across all non-tenant modules, users, roles, entries, credit/pricing overrides, and Stage-2 SO approval (`grantAllNonTenant: true`). |
| `ROLE_ACCOUNTANT` | Accountant | Yes | View ledgers & reports and **add** new financial, PR, collection, invoice, PO, SO, dealer, vendor, and employee-cost entries (`view`, `create`, `submit`, `print`, `export`) — **strictly NO `edit` and NO `delete`**. |
| `ROLE_WAREHOUSE_MASTER` | Warehouse Master | Yes | **Add** products/materials (`view`, `create`, **NO product edit/delete**); **add & edit batch numbers anytime** (`view`, `create`, `edit`, `release_batch`, **NO batch delete**); run industry-standard GRN, QC, stock, gate pass, transfer, and dispatch operations. |
| `ROLE_SALES_OFFICER` | Sales Officer / Field Officer | No | Mobile (`/mobile`) & field execution: territory-scoped dealer management, SO creation/resubmission, confirmed-order `Ack`, PR submission (optional attachment), read-only invoices/returns/stock, personal & reconciliation ledgers. **Zero approval or financial posting rights.** |
| `ROLE_BUSINESS_MANAGER` | Business Manager (Regional Manager) | No | Mobile (`/mobile`) & regional oversight: strictly **read-only** financial ledgers/PRs/invoices/returns, **Stage-1 regional SO approval/rejection**, **regional employee expense approval/rejection**, and all 38 Area Accounts reports + exports. **No credit/pricing override or Stage-2 SO approval.** |
| `ROLE_AREA_MANAGER` | Area Manager | No | Desktop-only regional supervision, dealer management, and order review. Excluded from `/mobile` auto-redirect and mobile approval expansion pending business confirmation. |
| `ROLE_FINANCE_MGR` | Finance Manager | No | Full accounting, vouchers, expense control, PR approval/posting, collection, invoice, credit control view, costing & margin analysis, PO/SO financial review, audit log view. |
| `ROLE_PROCUREMENT_MGR` | Procurement Manager | No | Full procurement lifecycle: vendors, PRs, RFQs, quotations, comparisons, POs, GRNs, raw/packing materials, vendor performance, audit log view. |
| `ROLE_WAREHOUSE_USER` | Warehouse Operator | No | Day-to-day warehouse execution: GRN, QC, dispatch/gate passes, intercompany transfers, bin locations, batch add/edit, read-only PO/SO/products. |
| `ROLE_DEPT_USER` | Department User | No | Internal department purchase requisitions (`view`, `create`, `edit`, `submit`) and read-only PO/warehouse visibility. |

---

## 4. Complete Role × Module Permission Matrix

Legend: **V** = View/Read · **C** = Create/Add · **E** = Edit · **D** = Delete · **A** = Approve · **R** = Reject · **P** = Post/Submit · **X** = Print/Export · **—** = No Access · **RO** = Read-Only (Service-Enforced)

| Module / Domain | Super / Co. Admin | Finance Mgr | Accountant | Warehouse Master | Regional Mgr (`BUSINESS_MGR`) | Sales Officer | Area Mgr (Desktop) | Procurement Mgr | Warehouse Operator | Dept User |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Users, Roles, Settings, Audit** | V C E D A R P X | Audit V | — | — | — | — | — | Audit V | — | — |
| **Companies & Org Structure** | V C E D | V | V | V | V (Own) | V (Own) | V (Own) | V (Own) | V (Own) | V (Own) |
| **Finished Products** | V C E D X | V | V | **V C X** (No E/D) | V | V | V | V | V | — |
| **Raw & Packing Materials** | V C E D | V | V | **V C** (No E/D) | — | — | — | V C E D P X | — | — |
| **Product Costing & BOMs** *(Parent Only)* | V C E D A X | V Cost/Margin X | V Cost/Margin X | — | — | — | — | — | — | — |
| **Procurement (Vendor/RFQ/PO)** | V C E D A R P X | PO V A R X / Vendor V A | PO V C P X / Vendor V C X | PO V X | — | — | — | **V C E D A R P X** | PO V | PR V C E P / PO V |
| **GRN, QC, Dispatch, Gate Passes** | V C E D A R P X | — | — | **V C P X** (QC +E) | — | — | — | GRN V C E D A R P X | **V C E P X** | — |
| **Warehouse Stock & Batches** | V C E D A X | V | V | **Batch V C E +Release X** (No D) | V | V | V | WH V | Batch V C E / WH V | WH V |
| **Intercompany Transfers** | V C E D P X | V | V | **V C P X** | — | — | — | — | V C X | — |
| **Schemes, Rate Lists & Price Overrides** | **V C E D +Override** | V | V | — | V (**No Override**) | V (**No Override**) | V | — | — | — |
| **Dealers & Official Dealer Ledger** | V C E D A X | V A | **V C X** (No E/D) | — | V C E A X (**Ledger RO**) | V C E X (**Own + Ack True**) | V C E A X | — | — | — |
| **Sales Orders** | **V C E D A(Stage-2) R P X** | V A X | **V C P X** (No E/D) | V X | V C E P **A(Stage-1) R** X (Region) | **V C E P X** (Own; No A/R/D) | V C E P A R X | — | V X | — |
| **Sales Invoices & Returns** | **V C E D P X** | **V C E D A R P X** | **V C P X** (No E/D) | V X | **V X (RO — Blocked 403 on Mutate)** | **V X (RO — Blocked 403 on Mutate)** | V C X | — | — | — |
| **Credit Control & Overrides** | **V C E D A R +Limit/Override** | V C E D A R (Service Admin Guard on Overrides) | V X | — | **V X (RO — No Override)** | **V (Pre-check + Request Override)** | V A | — | — | — |
| **Provisional Receipts (PR)** | **V C E D A R P X** | **V C E D A R P X** | **V C P X** (No E/D) | — | **V X (RO — Blocked 403 on Approve/Mutate)** | **V C P X** (Pending Approval Only; No Approve) | V C P X | — | — | — |
| **Cash, Bank, GL & Financial Vouchers** | **V C E D A R P X** | **V C E D A R P X** | **V C P X** (No E/D) | — | **RO (Blocked 403)** | **RO (Blocked 403)** | — | — | — | — |
| **Employee Expenses** | **V C E D A R X** (Company-Wide) | V C E D A R X | V C P X | — | **V A R X (Assigned Region Only)** | V (Own; **No Approve**) | V | — | — | — |
| **SO Payment & PR Reconciliation** | V C E D X | V C E D X | V C X | — | V (Region) | V (Own Ledger RO) | — | — | — | — |
| **38 Area Accounts Reports** | **All 38 (Company/Group) + X** | **All 38 (Company) + X** | **All 38 (Company) + X** | — | **All 38 (Assigned Region Only) + X** | Scoped Reports | Scoped + X | — | — | — |

---

## 5. Multi-Company Isolation (`DataScopeGuard`)

Enforced globally in `apps/api/src/core/guards/data-scope.guard.ts`:

1. **Parent Company Authorized Users:** Users with `isSuperAdmin === true`, `ROLE_SUPER_ADMIN`, `company:cross_company_view`, or belonging to the Parent Company (`isParent === true` / `COMP-SHEHSWAR` / `PARENT_MANUFACTURING`) — **excluding field-only roles** — may pass `X-Company-ID: <childCompanyId>` or `X-Company-ID: ALL` to switch active company context or run consolidated reports.
2. **Field-Only Company Lock:** Users whose roles are strictly field roles (`ROLE_SALES_OFFICER`, `ROLE_AREA_MANAGER`, `ROLE_BUSINESS_MANAGER`) without Admin or `company:cross_company_view` are **permanently locked to their own assigned `user.companyId`**, even if employed under the Parent company.
3. **Child Company Isolation:**
   - Passing `X-Company-ID: ALL` is silently downgraded to `user.companyId`.
   - Passing the Parent Company ID throws **`403 Forbidden`** (`Data isolation violation: Child company users are strictly forbidden from accessing Parent company data`).
   - Passing a sibling Child Company ID throws **`403 Forbidden`** except on explicitly whitelisted `/operations/intercompany/transfer` or `/auth` routes.
4. **Request Context Binding:** Validated `activeCompanyId` is attached to `request.activeCompanyId` and applied to `user.companyId` for downstream services.

---

## 6. Geographical Access Control & Multi-Assignment Deduplication (`GeoScopeService`)

Implemented in `apps/api/src/core/security/geo-scope.service.ts`:

- **Company-Wide Bypass:** Administrators (`ROLE_SUPER_ADMIN`, `ROLE_COMPANY_ADMIN`) and Finance/Accounting users (`ROLE_FINANCE_MGR`, `ROLE_ACCOUNTANT`, `accounting:view`) receive `isCompanyWide = true` (`allowedRegionIds = null`, unrestricted within their active company).
- **6 Authoritative Geo-Assignment Sources Resolved Simultaneously:**
  1. `Region.managerId = userId`
  2. `Zone.managerId = userId`
  3. `Territory.managerId = userId`
  4. `UserMarketAssignment` (`status = 'ACTIVE'` with `regionId`, `zoneId`, `territoryId`)
  5. `Dealer.assignedFieldOfficerId = userId`
  6. `SalesOfficerDealerAssignment` (`userId`)
- **Hierarchical Expansion:**
  - Regional Managers expand assigned `Region → subordinate Zones → subordinate Territories → subordinate Sales Officers & Dealers`.
  - Sales Officers are strictly scoped to their assigned `Territories` and `Dealers` (never expanding upward to sibling territories in the same zone).
- **Multiple Market Assignments Without Double Counting:** All resolved IDs (`regionIds`, `zoneIds`, `territoryIds`, `dealerIds`, `officerIds`) are stored in deduplicated JavaScript `Set<string>` structures and queried with SQL `IN (...)` predicates against unique document IDs (`SalesInvoice.id`, `DealerLedgerEntry.id`, `ProvisionalReceipt.id`). Thus, an officer assigned to 3 territories or a manager overseeing 2 regions never double-counts any dealer, sale, or collection.

---

## 7. Service-Level Defense-in-Depth Blocks (14 Verified Guards)

Even if a production database temporarily contains stale permissions on a role row, `GeoScopeService.assertFinancialMutationAllowed()` and `GeoScopeService.assertAdminOnly()` enforce hard `403 Forbidden` blocks at the NestJS service/controller layer (verified 14/14 in `scripts/test-unified-mobile-e2e.cjs`):

| # | Protected Endpoint / Action | Blocked Roles | Enforcing Guard |
| :--- | :--- | :--- | :--- |
| 1 | `POST /api/v1/sales-invoices` (Create Invoice) | SO, RM | `assertFinancialMutationAllowed` |
| 2 | `POST /api/v1/sales-invoices/:id/post` (Post Invoice) | SO, RM | `assertFinancialMutationAllowed` |
| 3 | `DELETE /api/v1/sales-invoices/:id` (Delete Invoice) | SO, RM | `assertFinancialMutationAllowed` |
| 4 | `POST /api/v1/sales-returns` (Create Return) | SO, RM | `assertFinancialMutationAllowed` |
| 5 | `POST /api/v1/sales-returns/:id/post` (Post Return) | SO, RM | `assertFinancialMutationAllowed` |
| 6 | `POST /api/v1/dealer-payments` (Create Dealer Payment) | SO, RM | `assertFinancialMutationAllowed` |
| 7 | `PATCH /api/v1/provisional-receipts/:id/approve` (Approve/Post PR) | SO, RM | `canApproveProvisionalReceipt` |
| 8 | `POST /api/v1/provisional-receipts/:id/reverse` (Reverse PR) | SO, RM | `assertFinancialMutationAllowed` |
| 9 | `POST /api/v1/sales-orders/:id/convert-to-invoice` (Convert SO) | SO, RM | `assertFinancialMutationAllowed` |
| 10 | `PATCH /api/v1/sales-orders/:id/approve` (Stage-2 Admin Approval) | SO, RM | `canApproveSalesOrderAdmin` |
| 11 | `POST /api/v1/credit/limits` (Modify Credit Limits) | SO, RM, Non-Admin | `assertAdminOnly` |
| 12 | `PATCH /api/v1/credit/overrides/:id/approve` (Approve Credit Override) | SO, RM, Non-Admin | `assertAdminOnly` |
| 13 | `POST /api/v1/pricing/authority-limits` & Manual Price Overrides | SO, RM, Non-Admin | `assertAdminOnly` |
| 14 | `PATCH /api/v1/employee-cost/expenses/:id/approve` (Out-of-Region RM / Any SO) | SO, Out-of-Region RM | `GeoScopeService` region ownership check |

---

## 8. Targeted Production Role Permission Audit & Sync

To align existing production databases safely without touching Admin, Accountant, Warehouse Master, Area Manager, or custom roles, commit `6a84fa1c` provides `scripts/audit-mobile-role-permissions.cjs`:

- **Strictly Scoped To:** `ROLE_SALES_OFFICER` and `ROLE_BUSINESS_MANAGER` only.
- **Read-Only Audit (Default — Zero Writes):**
  ```cmd
  node scripts\audit-mobile-role-permissions.cjs
  ```
- **Authorized Production Sync (Requires Exact Database Name Match):**
  ```cmd
  node scripts\audit-mobile-role-permissions.cjs --apply --authorize-permissions=shehswar_one360
  ```
- **Enforced Rules:**
  - **`ROLE_SALES_OFFICER`:** Ensures `dealer:view`, `sales_order:view/create/edit/submit`, `invoice:view`, `collection:view`, `provisional_receipt:view/create/submit`, `credit_control:view`, `finished_product:view`, `finished_batch:view`, `warehouse:view`, `report:view`; revokes any `invoice:create/edit/delete`, `collection:create/edit/delete`, `provisional_receipt:approve/edit/delete`, `sales_order:approve/reject/delete`, `accounting:create/edit/delete`.
  - **`ROLE_BUSINESS_MANAGER`:** Ensures `dealer:view`, `sales_order:view/approve/reject`, `invoice:view`, `collection:view`, `provisional_receipt:view`, `credit_control:view`, `employee_cost:view/approve`, `finished_product:view`, `finished_batch:view`, `warehouse:view`, `report:view/print/export`; revokes `dealer:modify_credit_limit`, `dealer:approve_credit_override`, `credit_control:approve/reject`, `sales_order:modify_price`, `invoice:create/edit/delete`, `collection:create/edit/delete`, `provisional_receipt:create/edit/delete/approve`, `accounting:create/edit/delete`.
