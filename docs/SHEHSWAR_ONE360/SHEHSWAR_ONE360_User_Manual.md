# SHEHSWAR ONE360 — Complete Web & Mobile User Manual

> **Reference Commit:** `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`  
> **Applies To:** Desktop Web ERP (`/`) and Unified Mobile Application (`/mobile`)  
> **Supported Roles:** Super Admin, Company Admin, Finance Manager, Accountant, Warehouse Master, Warehouse Operator, Procurement Manager, Department User, Regional Manager (`ROLE_BUSINESS_MANAGER`), Area Manager (`ROLE_AREA_MANAGER`), Sales Officer (`ROLE_SALES_OFFICER`)

---

## Table of Contents

1. [Getting Started](#1-getting-started)
   - [1.1 Signing In](#11-signing-in)
   - [1.2 Workspace Layout & Company Context Switcher](#12-workspace-layout--company-context-switcher)
   - [1.3 Clean Display Policy & Smart Search](#13-clean-display-policy--smart-search)
   - [1.4 Keyboard Shortcuts & Navigation](#14-keyboard-shortcuts--navigation)
2. [Desktop Web ERP Operational Guide](#2-desktop-web-erp-operational-guide)
   - [2.1 Executive Dashboard](#21-executive-dashboard)
   - [2.2 Enterprise Structure & Company Branding (Logo Upload)](#22-enterprise-structure--company-branding-logo-upload)
   - [2.3 Products & Items Master](#23-products--items-master)
   - [2.4 Product Costing & Formula BOMs (Parent Company Only)](#24-product-costing--formula-boms-parent-company-only)
   - [2.5 Procurement & Vendor Management](#25-procurement--vendor-management)
   - [2.6 Warehouse Stock, Batches, Gate Passes & Intercompany Transfers](#26-warehouse-stock-batches-gate-passes--intercompany-transfers)
   - [2.7 Pricing, Schemes & Rate Lists](#27-pricing-schemes--rate-lists)
   - [2.8 Sales Orders (Keyboard Workflow & Direct Print)](#28-sales-orders-keyboard-workflow--direct-print)
   - [2.9 Sales Invoices & Split Posting States](#29-sales-invoices--split-posting-states)
   - [2.10 Sales Returns (Return Commission % Deduction)](#210-sales-returns-return-commission--deduction)
   - [2.11 Dealers, Official Dealer Ledger & Scheme-Wise Ledger](#211-dealers-official-dealer-ledger--scheme-wise-ledger)
   - [2.12 Credit Control & Override Requests](#212-credit-control--override-requests)
   - [2.13 Provisional Receipts (PR) — Keyboard Flow, Approval & Editing](#213-provisional-receipts-pr--keyboard-flow-approval--editing)
   - [2.14 Finance, Cash & Bank Vouchers & Employee Expenses](#214-finance-cash--bank-vouchers--employee-expenses)
   - [2.15 Sales Officer Payment & PR Reconciliation Ledger](#215-sales-officer-payment--pr-reconciliation-ledger)
   - [2.16 Market Performance & All 38 Area Accounts Reports](#216-market-performance--all-38-area-accounts-reports)
   - [2.17 Administration, Users, Roles & Audit Logs](#217-administration-users-roles--audit-logs)
3. [Mobile Application User Manual — Regional Manager (`ROLE_BUSINESS_MANAGER`)](#3-mobile-application-user-manual--regional-manager-role_business_manager)
   - [3.1 Accessing the Regional Manager Mobile Workspace](#31-accessing-the-regional-manager-mobile-workspace)
   - [3.2 Bottom Navigation Structure](#32-bottom-navigation-structure)
   - [3.3 Home Tab — Regional Dashboard & KPIs](#33-home-tab--regional-dashboard--kpis)
   - [3.4 Approve Tab — Stage-1 Sales Orders & Regional Employee Expenses](#34-approve-tab--stage-1-sales-orders--regional-employee-expenses)
   - [3.5 Area Tab — Region → Zone → Territory → Sales Officers & Dealers](#35-area-tab--region--zone--territory--sales-officers--dealers)
   - [3.6 Reports Tab — All 38 Area Accounts Reports & Exports](#36-reports-tab--all-38-area-accounts-reports--exports)
   - [3.7 Viewing Submitted PRs & Supporting Evidence](#37-viewing-submitted-prs--supporting-evidence)
   - [3.8 Alerts Tab — Notifications](#38-alerts-tab--notifications)
   - [3.9 Regional Manager Restrictions & Governance Rules](#39-regional-manager-restrictions--governance-rules)
4. [Mobile Application User Manual — Sales Officer (`ROLE_SALES_OFFICER`)](#4-mobile-application-user-manual--sales-officer-role_sales_officer)
   - [4.1 Accessing the Sales Officer Mobile Workspace](#41-accessing-the-sales-officer-mobile-workspace)
   - [4.2 Bottom Navigation Structure](#42-bottom-navigation-structure)
   - [4.3 Home Tab — Personal Performance, Monthly/Seasonal Targets & Alerts](#43-home-tab--personal-performance-monthlyseasonal-targets--alerts)
   - [4.4 Dealers Tab — Fuzzy Search, Profiles, Ledger & Confirmed-Order Ack](#44-dealers-tab--fuzzy-search-profiles-ledger--confirmed-order-ack)
   - [4.5 Orders Tab — Creating Sales Orders, Credit Pre-Check, Overrides & History](#45-orders-tab--creating-sales-orders-credit-pre-check-overrides--history)
   - [4.6 PR Tab — Submitting Provisional Receipts (Optional Photo/PDF Upload)](#46-pr-tab--submitting-provisional-receipts-optional-photopdf-upload)
   - [4.7 Ledger Tab — Official Performance vs Independent Payment & PR Reconciliation](#47-ledger-tab--official-performance-vs-independent-payment--pr-reconciliation)
   - [4.8 Sales Officer Restrictions & Governance Rules](#48-sales-officer-restrictions--governance-rules)
5. [Role Quick-Reference Operational Guide](#5-role-quick-reference-operational-guide)
6. [Screenshots & Post-Deployment Visual Verification Note](#6-screenshots--post-deployment-visual-verification-note)

---

## 1. Getting Started

### 1.1 Signing In

1. Open the SHEHSWAR ONE360 ERP URL in Chrome, Edge, or Safari (mobile or desktop).
2. Enter your authorized ERP **Email** and **Password** on the `/login` screen.
3. Click **Sign In**.
   - **Desktop users** (Admins, Accountants, Finance Managers, Warehouse Masters, Procurement Managers, Area Managers) open directly into the Desktop ERP (`/`).
   - **Field mobile users** (`ROLE_SALES_OFFICER` and `ROLE_BUSINESS_MANAGER`) signing in from a smartphone or narrow screen (`< 768px` width) are automatically routed to `/mobile`. To force desktop mode on a small screen, append `?desktop=1` to the URL.
   - **Administrators** can open `/mobile` directly to preview the Regional Manager or Sales Officer workspaces using the built-in Admin persona switcher.

### 1.2 Workspace Layout & Company Context Switcher

- **Left Sidebar:** Single unified collapsible menu organized by business domain, with a **Quick find menu...** filter box at the top. Only modules permitted for your role and active company are displayed.
- **Top Header:**
  - **Active Company Switcher:** Parent Company Administrators and authorized cross-company users can switch between the Parent Company, any Child Company (e.g., Agriventure Pakistan, Nectar, Concept AG), or **All Companies**. Child company users and field roles (`ROLE_SALES_OFFICER`, `ROLE_BUSINESS_MANAGER`) are strictly locked to their assigned company.
  - **Command Menu (`Ctrl+K`):** Instant spotlight navigation across permitted ERP screens.
  - **Notification Bell:** Unread badge count and live approval/rejection drawer.

### 1.3 Clean Display Policy & Smart Search

- Internal system codes (such as `FG-000036`, `VEN-000001`, `CH-001`, `WH-001`, and internal UUIDs) are **hidden** from user-facing tables, dropdowns, modals, ledgers, mobile cards, and printed PDFs so documents remain clean and readable.
- **Codes remain fully searchable:** You can still type territory prefixes (`SHP`, `CH`, `FS`, `FA`), dealer codes, or partial/misspelled keywords (e.g., `SHP Hafiz Trage` or `Hafiz SHP`) in any Dealer selector to locate the exact dealer immediately.
- Business references (**Invoice numbers**, **SO numbers**, **PR numbers**, **Return vouchers**, **Batch numbers**, and **Scheme short codes** like `CA`, `SR`, `ABC`, `NNR`, `SS`, `DB2`) are always displayed.

### 1.4 Keyboard Shortcuts & Navigation

| Context | Shortcut / Key | Action |
| :--- | :--- | :--- |
| Global Desktop ERP | `Ctrl + K` | Open Global Command Menu |
| Dropdowns (Dealer, Scheme, Product, PR) | `Arrow Up / Down` | Highlight matching search result |
| Dropdowns | `Enter` | Select highlighted option |
| Dropdowns / Modals | `Escape` | Close active dropdown or modal |
| Forms (SO, PR, SO Reconciliation) | `Tab` / `Shift + Tab` | Move to next / previous logical field |
| Provisional Receipt Modal | `Ctrl + Enter` | Save / Post Provisional Receipt |
| Dealer Ledger Row | `Double-Click` or `Enter` | Open originating Invoice, Order, Return, PR, or Payment voucher |

---

## 2. Desktop Web ERP Operational Guide

### 2.1 Executive Dashboard
- Displays a live welcome header and executive KPI cards (Net Sales, Actual Collections, Outstanding Receivables, Active Dealers, Stock Valuation) scoped to the active company.
- Charts visualize sales vs. collection trends and regional/product breakdowns.

### 2.2 Enterprise Structure & Company Branding (Logo Upload)
- Navigate to **Enterprise Structure → Companies**.
- Click **Edit** on any company to upload or update its **Company Logo** (PNG/JPG/WEBP stored as logo image).
- Whenever that company is selected in the top header, every generated **Invoice PDF**, **Dealer Ledger PDF**, **Sales Return**, and **Area Accounts Report PDF** automatically prints that company's name and uploaded logo in the document header.
- Manage **Organizations**, **Plants**, **Branches**, **Departments**, **Employees & Cost Control**, and **Vehicles & Fleet Management** under the same menu.

### 2.3 Products & Items Master
- Navigate to **Products & Items → Finished Products** (or **All Products & Items**).
- **Parent Company:** Sees Finished Products, Raw Materials, Packing Materials, Product Categories, Material Categories, Pack Sizes, and UOMs.
- **Child Companies:** Can view and **add new Finished Products** directly for their own company; Raw Materials, Packing Materials, and Material Categories are automatically hidden.
- **Warehouse Master (`ROLE_WAREHOUSE_MASTER`):** Can add new products (`+ Add Product`), but Edit and Delete controls are restricted.

### 2.4 Product Costing & Formula BOMs (Parent Company Only)
- Navigate to **Product Costing → BOM / Formula Recipes** to define raw and packing material formulas per finished SKU.
- Navigate to **Product Costing → Cost Finished Product** to calculate batch production cost:
  1. Select Finished Product, Pack Size, Output Quantity, Batch Number, Mfg/Expiry Dates, and Destination Warehouse(s) (multi-warehouse splits supported).
  2. Add Raw Material, Packing Material, and Contractor/Overhead lines; bulk drum/container rates auto-convert via `purchaseConversionFactor`.
  3. Choose **Save Draft**, **Apply Cost**, or **Post Production** (which deducts RM/PM stock, creates the Finished Product Batch, and credits Finished Goods stock).

### 2.5 Procurement & Vendor Management
- Under **Purchases**:
  1. **Vendors / Suppliers:** Register suppliers, NTN/STRN, payment terms, and inspect Vendor Ledgers.
  2. **Purchase Orders:** Create and approve POs; convert approved POs into Purchase Invoices.
  3. **Purchase Invoices:** Record supplier bills (`DRAFT → POSTED`), automatically updating RM/PM weighted-average cost, warehouse stock, Vendor Ledger, and GL (`105000` / `201000`).
  4. **Cash Payments & Purchase Returns:** Record vendor payments and supplier returns with atomic ledger and stock updates.
- Under **Warehouse & Stock → Goods Receipt (GRN / QC):** Record incoming deliveries against POs and capture QC inspection acceptance/rejection quantities.

### 2.6 Warehouse Stock, Batches, Gate Passes & Intercompany Transfers
- **Stock On Hand & Valuation (`warehouse-stock`):** View On-Hand, Reserved, Available quantities, active batches, and stock value by warehouse.
- **Batch Management:** Warehouse Masters can add new batches and edit batch numbers anytime; deleting batches is restricted.
- **Intercompany Transfers (`intercompany-transfers`):** Transfer finished goods from Parent Manufacturing warehouses to Child Distribution warehouses using configured Intercompany Pricing, automatically generating linked stock movements and intercompany documents.
- **Gate Passes (`gate-passes`):** Issue and track Inward and Outward Gate Passes linked to dispatches and receipts.

### 2.7 Pricing, Schemes & Rate Lists
- Navigate to **Sales & Distribution → Pricing & Rate Lists**.
- **Scheme Master Tab:** Create and activate schemes under predefined types (`CA`, `ABC`, `SR`, `NNR`) or unlimited custom scheme types. Change a scheme's status from `DRAFT` to `ACTIVE` via Edit. Use **+ Add Product** to add any single finished product to a scheme at any time.
- **Rate Lists Tab:** Create versioned Rate Lists linked to active schemes and activate them (`ACTIVE` status is required for automatic SO/Return pricing resolution). Use **+ Add Product** on any rate list row to insert or update a single product rate anytime.
- **Authority Governance Tab (Admin Only):** Configure role-based discount authority limits.
- **Live Price Engine Simulator Tab:** Test exact server-authoritative pricing (`Base Rate`, `Discount %`, `Net Unit Rate`) before booking orders.

### 2.8 Sales Orders (Keyboard Workflow & Direct Print)
- Navigate to **Sales & Distribution → Sales Orders** and click **New Sales Order**.
- **Dealer Selection:** Type any combination of territory code, dealer name, shop name, zone, region, or sales officer name (e.g., `SHP Hafiz`).
- **Ordered Products Table (Per-Line Scheme Pricing):**
  1. Select **Scheme** (each row independently supports its own scheme, e.g., `SS`, `CA`, `ABC`, `NNR`).
  2. Press `Tab` → focus moves smoothly to **Finished Product** (never jumping back to the modal header). Note: product codes are hidden; product name & pack size are shown.
  3. Press `Tab` → select **Batch in WH** (auto-populated from live warehouse stock).
  4. Press `Tab` → enter **Quantity**.
  5. **Base Price** and **Discount %** automatically load from the selected Scheme's active Rate List. Authorized Administrators can manually override Base Price or Discount % (Free Bags field has been removed).
  6. Press `Tab` to continue to the next product line.
- **Acknowledgement:** Set **Acknowledged** (`true` / `false`) as required.
- **Direct Invoice Print Buttons:** Click any of the 3 compact invoice format print buttons, enter the copy count if prompted, and the system immediately saves the order, prints directly without triggering repeated browser dialogs, and resets the form for the next order (only the clicked button shows its loading spinner).
- **Approvals:** Orders submitted by Sales Officers appear in the approval queue (`PENDING_RM_APPROVAL` → Regional Manager Stage-1 Approve → `PENDING_ADMIN_APPROVAL` → Admin Stage-2 Final Approve → `APPROVED`).

### 2.9 Sales Invoices & Split Posting States
- Navigate to **Sales & Distribution → Sales Invoices**.
- Convert `APPROVED` Sales Orders into Invoices or create invoices directly (authorized Finance/Admin roles).
- Each invoice displays independent **Financial Status** (`PENDING` / `POSTED` / `REVERSED`) and **Inventory Status** (`PENDING` / `POSTED` / `REVERSED`) badges:
  - **Normal Posted Invoices:** Both Financial and Inventory are `POSTED`.
  - **Historical Financially Posted Invoices:** Financial is `POSTED` (`HIST` badge), Inventory is `PENDING` (dealer ledger and GL are updated while historical stock remains untouched).
- Printable Invoice PDFs automatically wrap long product names cleanly inside each item row without overlapping adjacent columns.

### 2.10 Sales Returns (Return Commission % Deduction)
- Navigate to **Sales & Distribution → Sales Returns**.
- The Sales Return modal mirrors the Sales Order UI cleanly (internal dealer codes hidden).
- Selecting a **Scheme** and **Finished Product** automatically resolves the authoritative unit rate from the selected Scheme's Rate List.
- Enter the company's applicable **Return Commission (%)**; the system automatically calculates the deducted commission amount and deducts it from the Gross Return Value to produce the **Net Dealer Credit**.
- In the Dealer Ledger (both UI and PDF), posted Sales Returns clearly display the **Return Commission %** and **Deducted PKR amount**.

### 2.11 Dealers, Official Dealer Ledger & Scheme-Wise Ledger
- **Dealers & Balances (`dealers`):** Displays dealer name, shop name, full address, territory/zone/region, assigned officer, credit limit, and current balance.
- **Official Dealer Ledger:** Click **Ledger** on any dealer to inspect:
  - KPI strip: Opening Balance, Total Sales, Credits/Payments, Sales Returns, Closing Outstanding Balance, Credit Limit, Available Credit.
  - Chronological transaction table with exact **Scheme** badge, **Discount (%)**, **Debit (PKR)**, **Credit (PKR)**, **Running Balance**, and **Ack** status (no duplicate Collection column).
  - Historical import JSON remarks are automatically rendered as clean human-readable labels (e.g., `Historical Import (SG1) • Source: Agri Distribution invoices detail.pdf`).
  - **Full Traceability:** Double-click any row (or press `Enter`) to open the originating Sales Invoice, Sales Order, Sales Return, or Provisional Receipt modal.
- **Scheme-Wise Ledger:** Open **Market Performance → Scheme-Wise Ledger** to inspect dealer/area ledger entries filtered by a specific commercial scheme or across all schemes.

### 2.12 Credit Control & Override Requests
- Navigate to **Credit Control & Risk Limits**.
- View 5-tier exposure across **Dealer → Sales Officer → Territory → Zone → Region** and check **Percentage Credit Lock** status.
- **Administrators** can configure tier limits (`AMOUNT`, `PERCENTAGE`, `BOTH`) and approve or reject **Credit Override Requests** submitted for `CREDIT_HOLD` orders.

### 2.13 Provisional Receipts (PR) — Keyboard Flow, Approval & Editing
- Navigate to **Finance & Accounting → Provisional Receipts (PR)**.
- **Complete Mouse-Free Keyboard Flow:**
  `PR Number → Receipt Date → PR Issue Date → Sales Officer → Dealer (restricted to officer's assigned dealers) → Payment Method → [Bank / Cheque fields skipped automatically when Cash is selected] → Main Description → Expense Head → Sub-Category → Expense Item → Expense Description → Amount → Next Expense Row → Ctrl+Enter to Save/Post`.
  After posting, the form automatically resets, stays open, and returns cursor focus to **PR Number**.
- **Pending Mobile PR Review:** Finance Managers, Accountants, and Admins review mobile-submitted PRs (`PENDING_APPROVAL`), inspect any uploaded image/PDF attachment (or note `"No supporting attachment provided"` when submitted without a photo), and click **Approve & Post** or **Reject** (with mandatory reason).
- **Editing PR Territory / Officer / Dealer:** Authorized users can open a PR from the PR list or directly from a Dealer Ledger row and reassign its **Territory**, **Sales Officer**, and **Dealer**; the system automatically recalculates affected dealer ledgers.

### 2.14 Finance, Cash & Bank Vouchers & Employee Expenses
- **Financial Control & P&L / BS (`finance`):** Inspect Chart of Accounts, post Manual Journal Entries, and generate Trial Balance, Profit & Loss, and Balance Sheet reports.
- **Cash & Bank Vouchers (`financial-transactions`):** Enter Cash/Bank Receipts and Payments. To mirror a genuine Sales Officer cash/bank remittance into the independent SO Reconciliation Ledger, explicitly mark it as a **Sales Officer Remittance** (expense/salary vouchers are strictly excluded).
- **Expense & Liability Management (`expense-management`):** Manage Expense Heads, Sub-Categories, and Items.
- **Employees & Cost Control (`employees` / `employee-cost`):** Review Employee Cost % vs. Sales and approve/reject pending employee expenses (Admins company-wide; Regional Managers for their assigned region).

### 2.15 Sales Officer Payment & PR Reconciliation Ledger
- Navigate to **Finance & Accounting → Sales Officer Payment & PR Reconciliation**.
- Select a **Sales Officer** from the searchable dropdown (searches by name and territory; internal codes hidden).
- Review the clean chronological ledger: `Date | Dealer Name / Payment | PR # / Bank | PR Amount | Received Amount | Running Balance`.
- Status badge updates automatically:
  - **PR Pending** (`Running Balance > 0`)
  - **Fully Reconciled** (`Running Balance = 0`)
  - **Payment Pending** (`Running Balance < 0` — negative balances preserved)
- **+ Add Payment:** Fully keyboard-friendly modal; select `Cash` (hides Bank field) or `Bank` (type or select Bank Name from dynamic suggestions), Amount, Optional Reference, Remarks.
- **+ Add PR:** Enter PR Submission Date, PR Issue Date, PR Number (duplicate-protected), Dealer (officer-scoped), Amount, Remarks.
- **Opening Balance:** Authorized users can record historical Excel opening balances with an audit trail.
- **Isolation Guarantee:** Entries here never alter official Cash/Bank GL balances, Dealer Ledgers, Credit Limits, or Expense Ledgers.

### 2.16 Market Performance & All 38 Area Accounts Reports
- **Market Performance (4-Tier):** Drill from Provincial Total → Region → Zone → Territory → Dealers (showing Address, Target, Sales, Collection, Outstanding, Credit Limit, Available Credit, Collection %). Defaults to **All Time** so Sales aligns accurately with cumulative Outstanding.
- **Area Accounts & 38 Reports Workspace:** Accessible from Market Performance and Consolidated Reporting:
  - View the **16-KPI Area Accounts Dashboard** (click any KPI card to drill straight into its underlying report).
  - Switch across **Collection (6)**, **Sales (15)**, **Ledgers (14)**, and **Others (3)** report tabs.
  - Apply cascading universal filters (Company, Financial Year, From/To Date, Region, Zone, Territory, Sales Officer, Dealer, Scheme, Product, Warehouse, PR Range, Aging Buckets).
  - Export any report to **PDF** (landscape or separate-page per dealer for `Party Ledger Simple — Separate`), **Excel (`.xls`)**, or **Direct Print**.

### 2.17 Administration, Users, Roles & Audit Logs
- Manage user accounts, assign roles, review the granular Permission Matrix, configure Document Numbering prefixes/sequences, manage Approval Rules, and inspect immutable Audit Logs and Order Control & Traceability (`control-audit`).

---

## 3. Mobile Application User Manual — Regional Manager (`ROLE_BUSINESS_MANAGER`)

### 3.1 Accessing the Regional Manager Mobile Workspace
1. Open the SHEHSWAR ONE360 URL on your smartphone browser and sign in with your Regional Manager ERP credentials.
2. You are automatically directed to `/mobile` showing the **Regional Manager Workspace** locked to your assigned Company and Region(s).
3. The top bar displays your name, company context, role badge (`Regional Manager`), and sign-out action.

### 3.2 Bottom Navigation Structure

| Tab | Purpose |
| :--- | :--- |
| **Home** | 16-KPI Regional Dashboard, pending order/expense counters, recent submitted PRs |
| **Approve** | Stage-1 Sales Order Approval Queue + Regional Employee Expense Approval Queue |
| **Area** | Hierarchical Region → Zone → Territory → Sales Officers & Dealers + Read-Only Ledgers |
| **Reports** | Complete directory of all **38 Area Accounts Reports** with filters, drill-down, PDF/Excel/Print |
| **Alerts** | Live notifications for new orders, PR submissions, and workflow updates |

### 3.3 Home Tab — Regional Dashboard & KPIs
- Displays real-time regional financial KPIs calculated by the same `AreaReportingService` as Desktop ERP:
  - **Net Sales**, **Actual Collection**, **Outstanding Receivables**, **Recovery %**, **Gross Sales**, **Sales Returns**, **Sales Discounts**, **Credit Limit**, **Available Credit**, **Active Dealers**, **Sales Officers**, and **Pending Approvals**.
- Tap any summary shortcut to jump straight to Pending Approvals, Submitted PRs, or Reports.

### 3.4 Approve Tab — Stage-1 Sales Orders & Regional Employee Expenses

#### Approving or Rejecting a Sales Order (Stage 1)
1. Tap **Approve → Sales Orders**.
2. Filter pending orders (`PENDING_RM_APPROVAL`, legacy `PENDING`, or `CREDIT_HOLD`).
3. Tap an order card to inspect full details: Dealer name & address, available credit, `Ack` status (`Yes`/`No`), each line item's Scheme, Product, Pack Size, Quantity, Base Rate, Discount %, Net Unit Rate, Line Total, and complete **Approval History**.
4. **To Approve:** Tap **Approve (Forward to Admin)** and optionally enter remarks.
   - The order transitions to **`PENDING_ADMIN_APPROVAL`** and notifies the Administrator and Sales Officer.
   - *Note:* If an order is on **`CREDIT_HOLD`**, approval is blocked until the dealer's credit check passes or an Administrator approves a Credit Override Request.
   - *Note:* Regional approval does **not** post financial entries or deduct warehouse stock.
5. **To Reject:** Tap **Reject**, enter a **mandatory rejection reason**, and confirm.
   - The order transitions to **`REJECTED_BY_RM`** and notifies the Sales Officer so they can correct and resubmit it.

#### Approving or Rejecting Regional Employee Expenses
1. Tap **Approve → Employee Expenses**.
2. Filter by status (`Pending`, `Approved`, `Rejected`). Only expenses belonging to employees in your assigned Region(s) are shown.
3. Review employee name, expense date, category (Fuel, Travel, Field Expense), amount, and description.
4. Tap **Approve** or **Reject** (with remarks). Attempts to act on out-of-region expenses are strictly blocked by the server (`403 Forbidden`).

### 3.5 Area Tab — Region → Zone → Territory → Sales Officers & Dealers
1. Navigate your assigned **Zones** and **Territories** cleanly without seeing other regions.
2. Search dealers across your region using multi-keyword fuzzy search (`SHP Hafiz`, dealer name, shop name, address, or officer name).
3. Tap any **Sales Officer** to view their read-only performance dashboard (Net Sales, Actual Collection, Recovery %, and assigned dealer breakdown).
4. Tap any **Dealer** to open the **Read-Only Official Dealer Ledger Sheet** with date-range filters and exact Desktop-identical running balances.

### 3.6 Reports Tab — All 38 Area Accounts Reports & Exports
1. Tap **Reports** and select any of the 4 report categories: **Collection (6)**, **Sales (15)**, **Ledgers (14)**, or **Others (3)**.
2. Choose any of the **38 reports** (e.g., `Partywise Provisional Receipts`, `Sales Summary Areawise`, `Accounts Receivable Aging`, `Schemewise Recovery Summary`, `Party Ledger Simple — Separate`).
3. Tap **Filters** to narrow by Financial Year, From–To Date, Zone, Territory, Sales Officer, Dealer, Scheme, Product, or Warehouse (all options are strictly scoped to your assigned Region).
4. Inspect results in **mobile-friendly expandable cards**; tap a card to reveal line-level columns or drill down hierarchically (use the breadcrumb/Back button to return with your filter history preserved).
5. Tap **PDF**, **Excel**, or **Print** to export the complete filtered dataset (`exportAll=true`) with company logo and totals identical to Desktop ERP.

### 3.7 Viewing Submitted PRs & Supporting Evidence
- View all Provisional Receipts submitted by Sales Officers within your assigned Region.
- When a PR includes uploaded images or PDFs, tap the attachment badge to open the **authenticated image/document lightbox**.
- When a PR was submitted without an image, the card clearly displays **`No supporting attachment provided`**.

### 3.8 Alerts Tab — Notifications
- View chronological approval requests and status updates. Tap any alert to mark it read, or tap **Mark All Read**.

### 3.9 Regional Manager Restrictions & Governance Rules
- **Strictly Read-Only Financial Ledgers:** You cannot create, edit, post, reverse, or delete Sales Invoices, Sales Returns, Dealer Payments, Provisional Receipts, or GL Journal Entries.
- **Stage-1 Approval Only:** You cannot perform Stage-2 Final Admin Sales Order approval or convert orders into invoices.
- **No Credit Limit / Override / Pricing Override Authority:** Credit Limit changes, Credit Override approvals, and manual Pricing Overrides are exclusively restricted to Administrators.
- **Strict Regional Boundary:** Accessing any Zone, Territory, Dealer, Sales Officer, Order, Expense, or Attachment outside your assigned Region(s) is automatically denied (`403 Forbidden`).

---

## 4. Mobile Application User Manual — Sales Officer (`ROLE_SALES_OFFICER`)

### 4.1 Accessing the Sales Officer Mobile Workspace
1. Open the SHEHSWAR ONE360 URL on your smartphone and sign in with your Sales Officer ERP credentials.
2. You are automatically routed to `/mobile` displaying the **Sales Officer Workspace**, locked to your assigned Company, Territories, and Dealers.

### 4.2 Bottom Navigation Structure

| Tab | Purpose |
| :--- | :--- |
| **Home** | Personal Net Sales, Actual Collection, Outstanding, Recovery %, Monthly/Seasonal Targets, Order/PR counters, Alerts |
| **Dealers** | Assigned Dealers fuzzy search, Dealer Profiles, Official Dealer Ledger, Confirmed-Order `Ack` confirmation |
| **Orders** | 4 Sub-tabs: **Orders** (Create / Track / Credit Override / Resubmit), **Invoices** (Read-Only), **Returns** (Read-Only), **Stock & Batches** |
| **PR** | Submit Provisional Receipts (with optional camera/gallery/PDF upload), track approval status, edit & resubmit rejected PRs |
| **Ledger** | 2 Separate Sub-tabs: **Official Performance Ledger** and **Payment & PR Reconciliation Ledger** |

### 4.3 Home Tab — Personal Performance, Monthly/Seasonal Targets & Alerts
- Displays your live personal KPIs: **Net Sales**, **Actual Collection**, **Outstanding Recovery**, **Recovery %**, plus **Monthly & Seasonal Sales Targets** and **Target Achievement %**.
- Shows quick status counters for Pending Orders, Approved Orders, Rejected Orders, and Pending PRs.
- Displays live approval/rejection alerts with one-tap Mark Read.

### 4.4 Dealers Tab — Fuzzy Search, Profiles, Ledger & Confirmed-Order Ack
1. Type any keyword combination in the search bar (e.g., territory code `SHP`, dealer name, shop name, or partial spelling `Hafiz Trage`). Only your assigned dealers are returned.
2. Tap a dealer to view their **Dealer Profile** (Shop Name, Address, Phone, Credit Limit, Available Credit, Outstanding Balance).
3. Tap **Open Official Ledger** to inspect their chronological transaction history (identical to Desktop ERP) with date-range filters.
4. **Confirmed-Order Acknowledgement (`Ack`):** On confirmed orders (`APPROVED` / `CONVERTED_TO_SALE`) in your dealer's ledger that still show `Ack: Pending`, tap **Mark Ack Received** to set `isAcknowledged = true`. *(Once confirmed `true`, Sales Officers cannot revert it back to `false`.)*

### 4.5 Orders Tab — Creating Sales Orders, Credit Pre-Check, Overrides & History

#### Creating a New Sales Order
1. Tap **Orders → + New Sales Order**.
2. Select **Dealer** (territory-aware fuzzy search), **Dispatch Warehouse**, **Order Date**, and **Payment Term** (`CREDIT` or `CASH`).
3. Toggle **Order Acknowledged** (`True` or `False`).
4. Add one or more **Product Lines**:
   - Select **Scheme** (e.g., `CA`, `SR`, `ABC`, `NNR`).
   - Select **Finished Product** (shows live available stock in the chosen warehouse).
   - Select **Active Batch** (when batches exist in the warehouse).
   - Enter **Quantity**.
   - **Base Price**, **Discount %**, **Net Unit Rate**, and **Line Total** populate automatically from the server's authoritative Rate List engine (you cannot tamper with prices).
5. Review the live **5-Tier Credit Pre-Check** banner showing Dealer Credit Limit, Current Exposure, Available Credit, and whether the order will proceed normally or trigger `CREDIT_HOLD`.
6. Enter optional **Remarks** and tap **Submit Order**.
   - If credit passes (or `CASH`), the order enters **`PENDING_RM_APPROVAL`**, reserves warehouse stock, and notifies your Regional Manager.
   - If credit is exceeded, the order enters **`CREDIT_HOLD`**.

#### Requesting a Credit Override (for `CREDIT_HOLD` Orders)
1. Open the `CREDIT_HOLD` order in your Orders list.
2. Tap **Request Credit Override**, enter a clear business justification, and submit.
3. Track the request status (`PENDING`, `APPROVED`, `REJECTED`) directly on the order card; only an Administrator can approve the override.

#### Editing and Resubmitting a Rejected Order
1. Open an order marked **`REJECTED_BY_RM`** or **`REJECTED_BY_ADMIN`**.
2. Read the **Rejection Reason** displayed clearly on the order card.
3. Tap **Edit & Resubmit**, adjust quantities, items, or terms, and submit. The server re-validates pricing and credit and restarts approval cleanly at **`PENDING_RM_APPROVAL`**.

#### Read-Only Invoices, Returns & Live Warehouse Stock
- **Invoices Sub-tab:** View posted sales invoices for your assigned dealers (read-only).
- **Returns Sub-tab:** View sales returns and net credits for your assigned dealers (read-only).
- **Stock & Batches Sub-tab:** Select any authorized warehouse to inspect live **On-Hand**, **Reserved**, **Available** quantities, and active **Batch Numbers** before visiting dealers.

### 4.6 PR Tab — Submitting Provisional Receipts (Optional Photo/PDF Upload)
1. Tap **PR → + Submit PR**.
2. Enter **PR Number**, **Receipt Date**, **PR Issue Date**, select **Dealer** (restricted to your assigned dealers), **Payment Method** (`CASH`, `CHEQUE`, `DD`, `ONLINE`, `OTHER`), **Bank/Reference** details (when non-cash), optional **Scheme**, **Amount**, and **Remarks**.
3. **Optional Supporting Evidence (Camera / Gallery / PDF):**
   - You may optionally capture a PR slip photo with your phone camera, choose an image from your gallery (automatically compressed client-side), or attach a PDF (max 10 MB).
   - **Attachments are optional for all payment methods**—you can submit Cash, Bank Transfer, Cheque, DD, or Online PRs without uploading a photo if none is available.
4. Tap **Submit PR**.
   - The PR enters **`PENDING_APPROVAL`** and notifies Finance/Admin.
   - It does **not** credit the Dealer Ledger or update Collections until Finance/Admin approves and posts it.
5. **Tracking & Resubmission:** Track every PR's status (`PENDING_APPROVAL`, `POSTED`, `REJECTED`). If Finance rejects a PR, inspect the **Rejection Reason**, tap **Edit & Resubmit**, correct the details, and resubmit for approval.

### 4.7 Ledger Tab — Official Performance vs Independent Payment & PR Reconciliation
- **Sub-tab 1: Official Sales & Collection Ledger** — Shows your official posted sales, actual posted collections, dealer-wise breakdown, and outstanding receivables from official accounting records.
- **Sub-tab 2: Payment & PR Reconciliation Ledger** — Shows your independent operational reconciliation sheet (`Opening Balance`, `Payments Remitted`, `PR Amounts Submitted`, `Running Balance`, and status badge `PR Pending` / `Fully Reconciled` / `Payment Pending`). These two ledgers are strictly separated and never double-counted.

### 4.8 Sales Officer Restrictions & Governance Rules
- **No Self-Approval:** You cannot approve or reject your own Sales Orders or Provisional Receipts.
- **No Financial Posting or Edits:** You cannot create, post, edit, delete, or reverse Sales Invoices, Sales Returns, Dealer Payments, or GL Journals.
- **No Pricing or Credit Overrides:** You cannot override Rate List prices or modify Credit Limits.
- **Strict Territory & Dealer Isolation:** You can only view and transact for dealers assigned to you inside your assigned company.

---

## 5. Role Quick-Reference Operational Guide

| Role | Primary Interface | Core Daily Actions | Hard Restrictions |
| :--- | :--- | :--- | :--- |
| **Super Admin / Company Admin** | Desktop (`/`) + `/mobile` Preview | Full ERP configuration, Stage-2 SO approval, Credit Limits/Overrides, Pricing Overrides, User/Role Admin, Company Switching | Audit logs remain immutable |
| **Finance Manager** | Desktop (`/`) | PR approval & posting, GL/P&L/BS, Vouchers, PO/SO financial control, Costing visibility | Stage-2 SO Admin approval & Credit/Pricing overrides governed by Admin guards |
| **Accountant** | Desktop (`/`) | View ledgers/reports, add financial/PR/sales/purchase entries, print & export | **Cannot edit or delete** existing records |
| **Warehouse Master** | Desktop (`/`) | Add products, add & edit batch numbers anytime, GRN, QC, Stock, Gate Passes, Intercompany Transfers | **Cannot edit/delete products** or **delete batches**; no commercial financial edits |
| **Regional Manager** (`ROLE_BUSINESS_MANAGER`) | Mobile (`/mobile`) & Desktop | Regional 16 KPIs, Stage-1 SO Approve/Reject, Regional Employee Expense Approve/Reject, All 38 Area Reports + PDF/Excel/Print, Read-only ledgers & PR evidence | Strictly read-only on financial docs; no Stage-2 SO approval, no PR posting, no Credit/Pricing overrides |
| **Sales Officer** (`ROLE_SALES_OFFICER`) | Mobile (`/mobile`) & Desktop | Fuzzy Dealer Search, Dealer Ledger + Confirmed `Ack`, Create/Resubmit SO, Credit Pre-Check & Override Request, Submit/Resubmit PR (optional photo), Read-only Invoices/Returns/Stock, Personal & Reconciliation Ledgers | Cannot approve SO/PR/Expenses; cannot post/edit/delete financial records or override prices |

---

## 6. Screenshots & Post-Deployment Visual Verification Note

Per project governance on commit `6a84fa1c19805efac7fddc393f1f90eb3cd8d7a7`, interactive browser click-through verification was deferred until controlled production deployment. Rather than embedding outdated pre-fix development screenshots, live verified Desktop and Mobile (`/mobile`) screenshots should be captured during post-deployment verification and stored under `docs/SHEHSWAR_ONE360/assets/` to accompany future minor revisions of this manual.
