/**
 * SHEHSWAR ONE360 — Shared Geographical Area Accounts & Reporting Architecture Types
 *
 * Powers all 38 requested reports across 4 menus (Collection | Sales | Ledgers | Others)
 * plus the 16-metric Area Accounts Dashboard and Universal Dependent Filters.
 */

export type ReportCategory = 'COLLECTION' | 'SALES' | 'LEDGERS' | 'OTHERS';

export type AreaReportKey =
  // 1. Collection Reports (6)
  | 'COLL_PR_LIST'
  | 'COLL_PR_FROM_TO'
  | 'COLL_PR_PARTYWISE'
  | 'COLL_PR_SCHEMEWISE'
  | 'COLL_PR_MISSING'
  | 'COLL_SCHEME_BOOKING_SUMMARY'
  // 2. Sales Reports (15)
  | 'SALES_SUMMARY'
  | 'SALES_SUMMARY_WAREHOUSE'
  | 'SALES_SUMMARY_PHASEWISE'
  | 'SALES_SUMMARY_AREAWISE'
  | 'SALES_PRODUCTWISE'
  | 'SALES_PARTYWISE'
  | 'SALES_SCHEMEWISE'
  | 'SALES_PRODUCT_DELIVERY_DETAILED'
  | 'SALES_INVOICE_LIST'
  | 'SALES_INVOICE_DETAIL'
  | 'SALES_INVOICE_DETAIL_WAREHOUSE'
  | 'SALES_INVOICE_SCHEMEWISE'
  | 'SALES_RETURN_LIST'
  | 'SALES_RATE_ADJUSTMENTS'
  | 'SALES_RATE_ADJUSTMENTS_PARTYWISE'
  // 3. Ledger Reports (14)
  | 'LEDGER_ACCOUNTS_SUMMARY'
  | 'LEDGER_AREA_POSITION_DETAIL'
  | 'LEDGER_AREA_SUMMARY_II'
  | 'LEDGER_ACCOUNTS_SUMMARY_CY'
  | 'LEDGER_ACCOUNTS_SUMMARY_ALL_YEARS'
  | 'LEDGER_ACCOUNTS_RECEIVABLE'
  | 'LEDGER_AR_AGING'
  | 'LEDGER_ACCOUNTS_PAYABLE'
  | 'LEDGER_PARTY_COMPLETE'
  | 'LEDGER_PARTY_SIMPLE'
  | 'LEDGER_PARTY_SIMPLE_SEPARATE'
  | 'LEDGER_SCHEMES_SUMMARY'
  | 'LEDGER_SCHEMEWISE_PARTIES'
  | 'LEDGER_SCHEMEWISE_RECOVERY'
  // 4. Other Reports (3)
  | 'OTHER_DEALERS_LIST'
  | 'OTHER_JOURNAL_VOUCHERS'
  | 'OTHER_SHORT_TERM_CREDIT_NOTES';

export interface ReportCatalogItem {
  key: AreaReportKey;
  category: ReportCategory;
  title: string;
  description: string;
  landscape?: boolean;
  supportsExpandable?: boolean;
  separatePagesPdf?: boolean;
  requiresSingleDealerOptional?: boolean;
  defaultSortBy?: string;
  defaultSortDir?: 'asc' | 'desc';
}

export interface UniversalReportFilter {
  companyId?: string;
  financialYear?: string; // e.g. "2026-27", "2025-26", "ALL"
  fromDate?: string;
  toDate?: string;
  province?: string;
  regionIds?: string[];
  zoneIds?: string[];
  territoryIds?: string[];
  salesOfficerIds?: string[];
  dealerIds?: string[];
  schemes?: string[];
  productIds?: string[];
  productCategories?: string[];
  packSizes?: string[];
  warehouseIds?: string[];
  paymentMethods?: string[];
  bankAccountIds?: string[];
  statuses?: string[];
  invoiceNumber?: string;
  prNumber?: string;
  prNumberFrom?: string;
  prNumberTo?: string;
  agingBuckets?: number[]; // e.g. [30, 60, 90, 120]
  search?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  exportAll?: boolean;
}

export interface ReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  format?: 'text' | 'currency' | 'number' | 'percent' | 'date' | 'badge';
  sortable?: boolean;
  defaultHidden?: boolean;
}

export interface ReportDrillDownAction {
  type:
    | 'REPORT'
    | 'SOURCE_DOCUMENT'
    | 'GEO_SCOPE';
  targetReportKey?: AreaReportKey;
  geoLevel?: 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER';
  geoId?: string;
  geoName?: string;
  filterPatch?: Partial<UniversalReportFilter>;
  sourceType?: string;
  sourceId?: string;
  sourceNumber?: string;
}

export interface ReportRow {
  id: string;
  cells: Record<string, any>;
  drillDown?: ReportDrillDownAction;
  childColumns?: ReportColumn[];
  children?: ReportRow[];
  isSubtotal?: boolean;
  meta?: Record<string, any>;
}

export interface ReportKpi {
  key: string;
  label: string;
  value: number;
  formattedValue: string;
  format: 'currency' | 'number' | 'percent';
  tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
  subtitle?: string;
  drillDownReportKey?: AreaReportKey;
  drillDownFilterPatch?: Partial<UniversalReportFilter>;
}

export interface StandardReportResponse {
  reportKey: AreaReportKey;
  category: ReportCategory;
  title: string;
  subtitle: string;
  landscape: boolean;
  separatePagesPdf?: boolean;
  generatedAt: string;
  scopeSummary: string;
  periodLabel: string;
  appliedFilters: Array<{ label: string; value: string }>;
  notes?: string[];
  kpis: ReportKpi[];
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, any>;
  pagination: {
    page: number;
    pageSize: number;
    totalRows: number;
    totalPages: number;
  };
  /** Optional grouped pages for Party Ledger Simple - Separate PDF export */
  separateSections?: Array<{
    sectionId: string;
    sectionTitle: string;
    sectionSubtitle: string;
    openingBalance: number;
    closingBalance: number;
    columns: ReportColumn[];
    rows: ReportRow[];
    totals: Record<string, any>;
  }>;
}

export interface AreaDashboardResponse {
  scopeSummary: string;
  periodLabel: string;
  companyName: string;
  generatedAt: string;
  kpis: ReportKpi[];
  reconciliationNotes: string[];
}

export interface ResolvedGeoAccessScope {
  isCompanyWide: boolean;
  roleLabel: string;
  allowedRegionIds: string[] | null; // null = unrestricted within company
  allowedZoneIds: string[] | null;
  allowedTerritoryIds: string[] | null;
  allowedDealerIds: string[] | null;
}

export const AREA_REPORT_CATALOG: ReportCatalogItem[] = [
  // ── COLLECTION (6) ──
  {
    key: 'COLL_PR_LIST',
    category: 'COLLECTION',
    title: 'List of Provisional Receipts',
    description: 'All provisional receipts in scope with actual collection vs non-cash adjustment breakdown',
    landscape: true,
    defaultSortBy: 'receiptDate',
    defaultSortDir: 'desc',
  },
  {
    key: 'COLL_PR_FROM_TO',
    category: 'COLLECTION',
    title: 'List of Provisional Receipts (From–To)',
    description: 'Filter provisional receipts by date range and PR number / serial number range',
    landscape: true,
    defaultSortBy: 'prNumber',
    defaultSortDir: 'asc',
  },
  {
    key: 'COLL_PR_PARTYWISE',
    category: 'COLLECTION',
    title: 'Partywise Provisional Receipts',
    description: 'Provisional receipts grouped by dealer with expandable individual receipt rows',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'actualCollection',
    defaultSortDir: 'desc',
  },
  {
    key: 'COLL_PR_SCHEMEWISE',
    category: 'COLLECTION',
    title: 'Schemewise Provisional Receipts',
    description: 'Receipts grouped by actual associated scheme (CA, ABC, SR, NNR, custom); unassociated shown as Unallocated',
    landscape: false,
    supportsExpandable: true,
    defaultSortBy: 'totalAmount',
    defaultSortDir: 'desc',
  },
  {
    key: 'COLL_PR_MISSING',
    category: 'COLLECTION',
    title: 'Missing Provisional Receipts',
    description: 'Sequential PR number gap audit per series distinguishing missing gaps from reversed/cancelled PRs',
    landscape: false,
    defaultSortBy: 'series',
    defaultSortDir: 'asc',
  },
  {
    key: 'COLL_SCHEME_BOOKING_SUMMARY',
    category: 'COLLECTION',
    title: 'Schemewise Booking Summary',
    description: 'Advance booking summary by scheme and dealer showing booked, received, utilized, and remaining advance',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'bookedAmount',
    defaultSortDir: 'desc',
  },

  // ── SALES (15) ──
  {
    key: 'SALES_SUMMARY',
    category: 'SALES',
    title: 'Sales Summary',
    description: 'Consolidated posted net sales, gross sales, discounts, returns, and rate adjustments by period/month',
    landscape: false,
    defaultSortBy: 'period',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_SUMMARY_WAREHOUSE',
    category: 'SALES',
    title: 'Sales Summary by Warehouse',
    description: 'Posted sales breakdown grouped by dispatch warehouse with return and net volume metrics',
    landscape: false,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_SUMMARY_PHASEWISE',
    category: 'SALES',
    title: 'Sales Summary Phasewise',
    description: 'Posted sales grouped by configured commercial pricing phases in the database',
    landscape: false,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_SUMMARY_AREAWISE',
    category: 'SALES',
    title: 'Sales Summary Areawise',
    description: 'Hierarchical geographical sales rollup (Region → Zone → Territory → Dealer) with click drill-down',
    landscape: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_PRODUCTWISE',
    category: 'SALES',
    title: 'Productwise Sale',
    description: 'Posted product sales by formulation, category, and pack size with returns and revenue share %',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_PARTYWISE',
    category: 'SALES',
    title: 'Partywise Sale',
    description: 'Dealer-wise posted sales, discounts, returns, rate adjustments, and net sales with invoice drill-down',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_SCHEMEWISE',
    category: 'SALES',
    title: 'Schemewise Sale',
    description: 'Posted sales grouped by commercial scheme (SS, CA, ABC, SR, DB2, custom) with returns and net totals',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_PRODUCT_DELIVERY_DETAILED',
    category: 'SALES',
    title: 'Product Delivery Detailed',
    description: 'Line-level dispatch register with batch, warehouse, pack size, qty, officer, and delivery/inventory status',
    landscape: true,
    defaultSortBy: 'invoiceDate',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_INVOICE_LIST',
    category: 'SALES',
    title: 'List of Invoices',
    description: 'Authoritative posted sales invoices header register with area, warehouse, scheme, and amounts',
    landscape: true,
    defaultSortBy: 'invoiceDate',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_INVOICE_DETAIL',
    category: 'SALES',
    title: 'List of Invoices in Detail',
    description: 'Complete item-level invoice register with original rate, discount, net rate, batch, warehouse, and scheme',
    landscape: true,
    defaultSortBy: 'invoiceDate',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_INVOICE_DETAIL_WAREHOUSE',
    category: 'SALES',
    title: 'List of Invoices in Detail by Warehouse',
    description: 'Detailed invoice line items grouped by dispatch warehouse with warehouse subtotals',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'netAmount',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_INVOICE_SCHEMEWISE',
    category: 'SALES',
    title: 'List of Invoices Schemewise',
    description: 'Posted sales invoices grouped by commercial scheme with expandable invoice details',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'netAmount',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_RETURN_LIST',
    category: 'SALES',
    title: 'List of Sale Returns',
    description: 'Posted sales returns with gross value, return commission % and deducted PKR, and net credit',
    landscape: true,
    defaultSortBy: 'returnDate',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_RATE_ADJUSTMENTS',
    category: 'SALES',
    title: 'List of Rate Adjustments',
    description: 'Audited rate adjustment ledger entries and manual commercial price overrides',
    landscape: true,
    defaultSortBy: 'date',
    defaultSortDir: 'desc',
  },
  {
    key: 'SALES_RATE_ADJUSTMENTS_PARTYWISE',
    category: 'SALES',
    title: 'Partywise List of Rate Adjustments',
    description: 'Rate adjustments grouped by dealer with expandable individual adjustment lines',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'adjustmentAmount',
    defaultSortDir: 'desc',
  },

  // ── LEDGERS (14) ──
  {
    key: 'LEDGER_ACCOUNTS_SUMMARY',
    category: 'LEDGERS',
    title: 'Accounts Summary',
    description: 'Opening balance, debit, credit, net sales, actual collection, and closing balance per area or dealer',
    landscape: true,
    defaultSortBy: 'closingBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_AREA_POSITION_DETAIL',
    category: 'LEDGERS',
    title: 'Area Position in Detail',
    description: 'Complete area financial position with subordinate areas/dealers, credit limits, and recovery %',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'closingBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_AREA_SUMMARY_II',
    category: 'LEDGERS',
    title: 'Area Summary II',
    description: 'Consolidated executive area summary with sales, returns, actual collection, non-cash adjustments, and recovery %',
    landscape: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_ACCOUNTS_SUMMARY_CY',
    category: 'LEDGERS',
    title: 'Accounts Summary — Current Year',
    description: 'Accounts summary strictly scoped to the active Financial Year (July 1 – June 30)',
    landscape: true,
    defaultSortBy: 'closingBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_ACCOUNTS_SUMMARY_ALL_YEARS',
    category: 'LEDGERS',
    title: 'Accounts Summary — All Years',
    description: 'Cumulative multi-year accounts summary across all historical periods and opening balances',
    landscape: true,
    defaultSortBy: 'closingBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_ACCOUNTS_RECEIVABLE',
    category: 'LEDGERS',
    title: 'Accounts Receivable',
    description: 'Dealer-wise outstanding receivables with credit exposure, available credit, and transaction drill-down',
    landscape: true,
    defaultSortBy: 'outstandingBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_AR_AGING',
    category: 'LEDGERS',
    title: 'Accounts Receivable Aging',
    description: 'FIFO invoice aging across configurable buckets (Current, 1–30, 31–60, 61–90, 91–120, >120 days)',
    landscape: true,
    defaultSortBy: 'totalOutstanding',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_ACCOUNTS_PAYABLE',
    category: 'LEDGERS',
    title: 'Accounts Payable',
    description: 'Company-level supplier & vendor payable balances (never artificially allocated to geographical areas)',
    landscape: true,
    defaultSortBy: 'payableBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_PARTY_COMPLETE',
    category: 'LEDGERS',
    title: 'Party Ledgers — Complete',
    description: 'Full chronological dealer ledger: Date | Document Type | Reference | Description | Scheme | Debit | Credit | Collection | Running Balance',
    landscape: true,
    defaultSortBy: 'entryDate',
    defaultSortDir: 'asc',
  },
  {
    key: 'LEDGER_PARTY_SIMPLE',
    category: 'LEDGERS',
    title: 'Party Ledgers — Simple',
    description: 'Compact chronological dealer ledger: Date | Reference | Description | Debit | Credit | Collection | Balance',
    landscape: false,
    defaultSortBy: 'entryDate',
    defaultSortDir: 'asc',
  },
  {
    key: 'LEDGER_PARTY_SIMPLE_SEPARATE',
    category: 'LEDGERS',
    title: 'Party Ledger Simple — Separate',
    description: 'Individual dealer ledgers separated per party with one-dealer-per-page PDF export support',
    landscape: false,
    supportsExpandable: true,
    separatePagesPdf: true,
    defaultSortBy: 'closingBalance',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_SCHEMES_SUMMARY',
    category: 'LEDGERS',
    title: 'Schemes Summary',
    description: 'Scheme-wise sales, allocated collections, returns/adjustments, outstanding balance, and recovery %',
    landscape: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_SCHEMEWISE_PARTIES',
    category: 'LEDGERS',
    title: 'Schemewise Parties Summary',
    description: 'Each dealer’s financial position grouped by commercial scheme with expandable party lines',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },
  {
    key: 'LEDGER_SCHEMEWISE_RECOVERY',
    category: 'LEDGERS',
    title: 'Schemewise Recovery Summary',
    description: 'Scheme-wise net sales, actual allocated collection (zero double-counting), outstanding, and recovery %',
    landscape: true,
    defaultSortBy: 'netSales',
    defaultSortDir: 'desc',
  },

  // ── OTHERS (3) ──
  {
    key: 'OTHER_DEALERS_LIST',
    category: 'OTHERS',
    title: 'List of Dealers',
    description: 'Active and historical dealers in scope with address, market hierarchy, officer, credit limit, and balance',
    landscape: true,
    defaultSortBy: 'name',
    defaultSortDir: 'asc',
  },
  {
    key: 'OTHER_JOURNAL_VOUCHERS',
    category: 'OTHERS',
    title: 'List of Journal Vouchers',
    description: 'Posted General Ledger journal vouchers scoped to company and geographical area with expandable debit/credit lines',
    landscape: true,
    supportsExpandable: true,
    defaultSortBy: 'entryDate',
    defaultSortDir: 'desc',
  },
  {
    key: 'OTHER_SHORT_TERM_CREDIT_NOTES',
    category: 'OTHERS',
    title: 'List of Short-Term Credit Notes',
    description: 'Authoritative credit note vouchers and adjustments within selected company and geographical scope',
    landscape: true,
    defaultSortBy: 'entryDate',
    defaultSortDir: 'desc',
  },
];
