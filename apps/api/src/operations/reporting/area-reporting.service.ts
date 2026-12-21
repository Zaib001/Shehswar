/**
 * SHEHSWAR ONE360 — Shared Geographical Area Accounts & Reporting Engine
 *
 * Powers ALL 38 reports across 4 menus (Collection | Sales | Ledgers | Others),
 * the 16-metric Area Accounts Dashboard, Universal Dependent Filters,
 * Backend Geo-RBAC Isolation, and Hierarchical Drill-Down through ONE unified engine.
 *
 * Authoritative Financial Guarantees:
 * - Reuses CollectionMetricsService for all cash/bank collection figures (never double-counts PRs/Receipts).
 * - Never includes independent SalesOfficerReconciliationEntry rows in official accounting totals.
 * - Counts only posted / financially posted SalesInvoices (excludes drafts & delivery challans).
 * - Deduplicates multi-territory / multi-zone employee assignments via unique dealer & document ID Sets.
 * - Uses Prisma/Decimal-safe rounding (`roundMoney`) and chronological ledger ordering.
 */
import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthUser } from '@shehswar/types';
import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  formatHistoricalRemark,
  roundMoney,
  stripInternalEntityCode,
} from '../ledger/collection-metrics.service';
import {
  AREA_REPORT_CATALOG,
  AreaDashboardResponse,
  AreaReportKey,
  ReportColumn,
  ReportKpi,
  ReportRow,
  ResolvedGeoAccessScope,
  StandardReportResponse,
  UniversalReportFilter,
} from './area-reporting.types';

interface ScopedDealerRecord {
  id: string;
  companyId: string;
  code: string;
  name: string;
  businessName: string | null;
  phone: string;
  city: string | null;
  address: string | null;
  status: string;
  creditLimit: number;
  currentBalance: number;
  territoryId: string | null;
  territoryName: string;
  zoneId: string | null;
  zoneName: string;
  regionId: string | null;
  regionName: string;
  province: string;
  salesOfficerId: string | null;
  salesOfficerName: string;
}

interface RawReportResult {
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, any>;
  kpis: ReportKpi[];
  notes?: string[];
  separateSections?: StandardReportResponse['separateSections'];
}

interface ScopedContext {
  companyId: string;
  companyName: string;
  isAllCompanies: boolean;
  fromDate: Date | null;
  toDate: Date | null;
  periodLabel: string;
  financialYear: string;
  geoScope: ResolvedGeoAccessScope;
  dealers: ScopedDealerRecord[];
  dealerMap: Map<string, ScopedDealerRecord>;
  dealerIds: string[];
  scopeSummary: string;
  appliedFilters: Array<{ label: string; value: string }>;
  drillLevel: 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER';
}

const fmtPKR = (n: number): string =>
  `PKR ${roundMoney(Number(n || 0)).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const fmtPct = (n: number): string => `${roundMoney(Number(n || 0)).toFixed(1)}%`;

const deriveProvince = (regionName?: string | null, city?: string | null): string => {
  const hay = `${regionName || ''} ${city || ''}`.toLowerCase();
  if (/(sindh|karachi|hyderabad|sukkur|larkana|mirpurkhas|nawabshah)/i.test(hay)) return 'Sindh';
  if (/(kpk|khyber|peshawar|mardan|swat|bannu|kohat|abbottabad|dera ismail|d\.i\.?\s*khan)/i.test(hay)) return 'Khyber Pakhtunkhwa';
  if (/(baloch|quetta|gwadar|turbat|khuzdar|sibi)/i.test(hay)) return 'Balochistan';
  if (/(islamabad|ict)/i.test(hay)) return 'Islamabad Capital Territory';
  if (/(gilgit|skardu|gb)/i.test(hay)) return 'Gilgit-Baltistan';
  if (/(kashmir|muzaffarabad|mirpur\b|ajk)/i.test(hay)) return 'Azad Kashmir';
  return 'Punjab';
};

const parseLegacyJson = (raw?: string | null): any | null => {
  if (!raw || !raw.includes('{')) return null;
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  } catch {
    return null;
  }
};

const extractLegacyItems = (raw?: string | null): any[] => {
  const parsed = parseLegacyJson(raw);
  if (!parsed) return [];
  if (Array.isArray(parsed?.invoice?.items)) return parsed.invoice.items;
  if (Array.isArray(parsed?.items)) return parsed.items;
  return [];
};

const matchLegacyItem = (legacyItems: any[], it: any, idx: number) => {
  if (!legacyItems.length) return null;
  const targetName = stripInternalEntityCode(it.productName || it.finishedProduct?.productName || '').toLowerCase();
  const byIdx = legacyItems[idx];
  if (byIdx && (!targetName || stripInternalEntityCode(byIdx.productName || '').toLowerCase() === targetName)) {
    return byIdx;
  }
  return (
    legacyItems.find(
      (li: any) => li?.productName && stripInternalEntityCode(li.productName).toLowerCase() === targetName,
    ) ||
    byIdx ||
    null
  );
};

const normalizeSchemeCode = (raw?: string | null): string => {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return '';
  const up = cleaned.toUpperCase();
  if (['—', '-', 'INVOICE', 'NORMAL', 'RETURN', 'N/A', 'NONE'].includes(up)) return '';
  return up;
};

/**
 * Resolve Pakistani Financial Year boundaries (1 July – 30 June).
 * E.g. "2026-27" -> 2026-07-01 to 2027-06-30.
 */
export function resolveFinancialYearRange(fy?: string): { start: Date; end: Date; label: string } | null {
  if (!fy || fy === 'ALL' || fy === 'ALL_YEARS') return null;
  const clean = fy.trim().toUpperCase().replace(/^FY\s*/i, '');
  const m = clean.match(/^(\d{4})(?:[-/](\d{2,4}))?$/);
  if (!m || !m[1]) return null;
  const startYear = parseInt(m[1], 10);
  const endYear = m[2]
    ? m[2].length === 2
      ? Math.floor(startYear / 100) * 100 + parseInt(m[2], 10)
      : parseInt(m[2], 10)
    : startYear + 1;
  const start = new Date(Date.UTC(startYear, 6, 1, 0, 0, 0, 0)); // July 1
  const end = new Date(Date.UTC(endYear, 5, 30, 23, 59, 59, 999)); // June 30
  return { start, end, label: `FY ${startYear}-${String(endYear).slice(-2)}` };
}

export function getCurrentFinancialYearCode(refDate = new Date()): string {
  const y = refDate.getUTCFullYear();
  const m = refDate.getUTCMonth(); // 0-indexed (6 = July)
  const startYear = m >= 6 ? y : y - 1;
  return `${startYear}-${String(startYear + 1).slice(-2)}`;
}

/**
 * Pure helper for sequential PR number gap detection per series prefix.
 * Distinguishes genuinely missing serial numbers from cancelled/reversed PR numbers.
 */
export function detectMissingPrNumbers(
  records: Array<{ prNumber: string; status: string }>,
): Array<{
  series: string;
  minNumber: number;
  maxNumber: number;
  issuedCount: number;
  cancelledOrReversedCount: number;
  missingCount: number;
  missingNumbers: string[];
  cancelledNumbers: string[];
}> {
  const seriesMap = new Map<
    string,
    {
      padLen: number;
      activeNums: Set<number>;
      cancelledNums: Set<number>;
      cancelledLabels: string[];
    }
  >();

  for (const r of records) {
    const raw = (r.prNumber || '').trim().toUpperCase();
    const match = raw.match(/^(.*?)(\d+)$/);
    if (!match || match[2] === undefined) continue;
    const prefix = match[1] || '';
    const numStr = match[2];
    const seq = parseInt(numStr, 10);
    if (!Number.isFinite(seq) || seq < 0) continue;

    let bucket = seriesMap.get(prefix);
    if (!bucket) {
      bucket = {
        padLen: numStr.length,
        activeNums: new Set<number>(),
        cancelledNums: new Set<number>(),
        cancelledLabels: [],
      };
      seriesMap.set(prefix, bucket);
    }
    bucket.padLen = Math.max(bucket.padLen, numStr.length);
    const st = (r.status || '').toUpperCase();
    if (st === 'REVERSED' || st === 'CANCELLED' || st === 'VOIDED') {
      bucket.cancelledNums.add(seq);
      bucket.cancelledLabels.push(raw);
    } else {
      bucket.activeNums.add(seq);
    }
  }

  const results: Array<{
    series: string;
    minNumber: number;
    maxNumber: number;
    issuedCount: number;
    cancelledOrReversedCount: number;
    missingCount: number;
    missingNumbers: string[];
    cancelledNumbers: string[];
  }> = [];

  for (const [series, b] of seriesMap.entries()) {
    const allSeen = Array.from(new Set([...b.activeNums, ...b.cancelledNums])).sort((a, z) => a - z);
    if (allSeen.length === 0) continue;
    const minN = allSeen[0]!;
    const maxN = allSeen[allSeen.length - 1]!;
    const span = maxN - minN;
    const missing: string[] = [];
    // Guard against absurdly huge non-sequential gaps (e.g. random 6-digit test PR numbers)
    const maxScan = Math.min(maxN, minN + 5000);
    if (span <= 5000) {
      for (let n = minN; n <= maxScan; n++) {
        if (!b.activeNums.has(n) && !b.cancelledNums.has(n)) {
          missing.push(`${series}${String(n).padStart(b.padLen, '0')}`);
        }
      }
    }
    results.push({
      series: series || '(Numeric)',
      minNumber: minN,
      maxNumber: maxN,
      issuedCount: b.activeNums.size,
      cancelledOrReversedCount: b.cancelledNums.size,
      missingCount: missing.length,
      missingNumbers: missing,
      cancelledNumbers: b.cancelledLabels.sort(),
    });
  }

  return results.sort((a, b) => a.series.localeCompare(b.series));
}

/**
 * Pure FIFO Invoice Aging calculator.
 * Allocates cumulative dealer credits against oldest posted invoices first,
 * then assigns remaining unpaid balances into configurable aging buckets.
 * Guarantees sum of buckets === exact totalOutstanding (within rounding).
 */
export function computeFifoAgingBuckets(params: {
  totalOutstanding: number;
  invoices: Array<{ invoiceDate: Date; netAmount: number; dueDays?: number }>;
  asOfDate: Date;
  bucketEdges?: number[]; // default [30, 60, 90, 120]
}): {
  current: number;
  b1_30: number;
  b31_60: number;
  b61_90: number;
  b91_120: number;
  over120: number;
  overdueTotal: number;
  totalOutstanding: number;
} {
  const edges = params.bucketEdges && params.bucketEdges.length === 4 ? params.bucketEdges : [30, 60, 90, 120];
  const [e1, e2, e3, e4] = [edges[0] ?? 30, edges[1] ?? 60, edges[2] ?? 90, edges[3] ?? 120];
  const out = roundMoney(Math.max(0, params.totalOutstanding));

  if (out <= 0) {
    return {
      current: 0,
      b1_30: 0,
      b31_60: 0,
      b61_90: 0,
      b91_120: 0,
      over120: 0,
      overdueTotal: 0,
      totalOutstanding: 0,
    };
  }

  // Match outstanding balance backward from newest invoices (mathematically identical to FIFO credit consumption)
  const sortedDesc = [...params.invoices].sort(
    (a, b) => new Date(b.invoiceDate).getTime() - new Date(a.invoiceDate).getTime(),
  );

  let remainingToAllocate = out;
  let current = 0;
  let b1_30 = 0;
  let b31_60 = 0;
  let b61_90 = 0;
  let b91_120 = 0;
  let over120 = 0;
  const asOfMs = params.asOfDate.getTime();

  for (const inv of sortedDesc) {
    if (remainingToAllocate <= 0.001) break;
    const invAmt = roundMoney(Math.max(0, Number(inv.netAmount || 0)));
    if (invAmt <= 0) continue;
    const unpaidPart = roundMoney(Math.min(remainingToAllocate, invAmt));
    remainingToAllocate = roundMoney(remainingToAllocate - unpaidPart);

    const ageDays = Math.floor((asOfMs - new Date(inv.invoiceDate).getTime()) / (1000 * 60 * 60 * 24));
    const dueDays = inv.dueDays ?? 0;
    const overdueDays = ageDays - dueDays;

    if (overdueDays <= 0) current = roundMoney(current + unpaidPart);
    else if (overdueDays <= e1) b1_30 = roundMoney(b1_30 + unpaidPart);
    else if (overdueDays <= e2) b31_60 = roundMoney(b31_60 + unpaidPart);
    else if (overdueDays <= e3) b61_90 = roundMoney(b61_90 + unpaidPart);
    else if (overdueDays <= e4) b91_120 = roundMoney(b91_120 + unpaidPart);
    else over120 = roundMoney(over120 + unpaidPart);
  }

  // Any remaining balance from historical opening balances (older than all invoices) goes into >120 days
  if (remainingToAllocate > 0.001) {
    over120 = roundMoney(over120 + remainingToAllocate);
  }

  const overdueTotal = roundMoney(b1_30 + b31_60 + b61_90 + b91_120 + over120);
  return {
    current,
    b1_30,
    b31_60,
    b61_90,
    b91_120,
    over120,
    overdueTotal,
    totalOutstanding: roundMoney(current + overdueTotal),
  };
}

@Injectable()
export class AreaReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collectionMetrics: CollectionMetricsService,
  ) {}

  getCatalog() {
    return {
      totalReports: AREA_REPORT_CATALOG.length,
      categories: {
        COLLECTION: AREA_REPORT_CATALOG.filter((r) => r.category === 'COLLECTION'),
        SALES: AREA_REPORT_CATALOG.filter((r) => r.category === 'SALES'),
        LEDGERS: AREA_REPORT_CATALOG.filter((r) => r.category === 'LEDGERS'),
        OTHERS: AREA_REPORT_CATALOG.filter((r) => r.category === 'OTHERS'),
      },
      reports: AREA_REPORT_CATALOG,
    };
  }

  /**
   * Backend Geographical RBAC Enforcement:
   * - Admin / Super Admin / Accountant / Finance / Executive -> company-wide access
   * - Regional / Business Manager -> assigned regions (multi-region safe)
   * - Zonal / Area Manager -> assigned zones (multi-zone safe)
   * - Territory Manager / Sales Officer -> assigned territories & dealers (multi-territory safe)
   */
  async resolveGeoAccessScope(user: AuthUser, companyId: string): Promise<ResolvedGeoAccessScope> {
    const roles = (user?.roles || []).map((r) => String(r).toUpperCase());
    const perms = (user?.permissions || []).map((p) => String(p).toLowerCase());

    const isCompanyWide = Boolean(
      user?.isSuperAdmin ||
        roles.some((r) =>
          /SUPER_ADMIN|ORG_ADMIN|COMPANY_ADMIN|ADMIN|ACCOUNTANT|FINANCE|CEO|DIRECTOR|CFO|AUDIT|OWNER/i.test(r),
        ) ||
        perms.includes('company:cross_company_view') ||
        perms.includes('accounting:view') ||
        perms.includes('reports:company_wide'),
    );

    if (isCompanyWide) {
      return {
        isCompanyWide: true,
        roleLabel: user?.isSuperAdmin ? 'Super Admin' : 'Company Administrator / Finance',
        allowedRegionIds: null,
        allowedZoneIds: null,
        allowedTerritoryIds: null,
        allowedDealerIds: null,
      };
    }

    const userId = user?.id;
    if (!userId) {
      return {
        isCompanyWide: false,
        roleLabel: 'Restricted User',
        allowedRegionIds: [],
        allowedZoneIds: [],
        allowedTerritoryIds: [],
        allowedDealerIds: [],
      };
    }

    const compFilter = companyId && companyId !== 'ALL' ? { companyId } : {};
    const [managedRegions, managedZones, managedTerritories, assignments, directDealers, officerDealerLinks] =
      await Promise.all([
        this.prisma.region.findMany({
          where: { ...compFilter, managerId: userId, isActive: true },
          select: { id: true },
        }),
        this.prisma.zone.findMany({
          where: {
            managerId: userId,
            isActive: true,
            ...(companyId && companyId !== 'ALL' ? { region: { companyId } } : {}),
          },
          select: { id: true, regionId: true },
        }),
        this.prisma.territory.findMany({
          where: {
            managerId: userId,
            isActive: true,
            ...(companyId && companyId !== 'ALL' ? { zone: { region: { companyId } } } : {}),
          },
          select: { id: true, zoneId: true, zone: { select: { regionId: true } } },
        }),
        this.prisma.userMarketAssignment.findMany({
          where: {
            userId,
            status: 'ACTIVE',
            ...compFilter,
          },
          select: { regionId: true, zoneId: true, territoryId: true, roleScope: true },
        }),
        this.prisma.dealer.findMany({
          where: { ...compFilter, assignedFieldOfficerId: userId, deletedAt: null },
          select: { id: true, territoryId: true },
        }),
        this.prisma.salesOfficerDealerAssignment.findMany({
          where: { userId, dealer: { ...compFilter, deletedAt: null } },
          select: { dealerId: true },
        }),
      ]);

    const regionIds = new Set<string>();
    const zoneIds = new Set<string>();
    const territoryIds = new Set<string>();
    const dealerIds = new Set<string>();

    managedRegions.forEach((r) => regionIds.add(r.id));
    managedZones.forEach((z) => zoneIds.add(z.id));
    managedTerritories.forEach((t) => territoryIds.add(t.id));
    assignments.forEach((a) => {
      if (a.regionId && !a.zoneId && !a.territoryId) regionIds.add(a.regionId);
      if (a.zoneId && !a.territoryId) zoneIds.add(a.zoneId);
      if (a.territoryId) territoryIds.add(a.territoryId);
    });
    directDealers.forEach((d) => {
      dealerIds.add(d.id);
      if (d.territoryId) territoryIds.add(d.territoryId);
    });
    officerDealerLinks.forEach((l) => dealerIds.add(l.dealerId));

    // Expand subordinate zones & territories from assigned regions/zones
    if (regionIds.size > 0) {
      const subZones = await this.prisma.zone.findMany({
        where: { regionId: { in: Array.from(regionIds) } },
        select: { id: true },
      });
      subZones.forEach((z) => zoneIds.add(z.id));
    }
    if (zoneIds.size > 0) {
      const subTerrs = await this.prisma.territory.findMany({
        where: { zoneId: { in: Array.from(zoneIds) } },
        select: { id: true },
      });
      subTerrs.forEach((t) => territoryIds.add(t.id));
    }

    const roleLabel =
      regionIds.size > 0
        ? 'Regional / Business Manager'
        : zoneIds.size > 0
          ? 'Zonal / Area Manager'
          : 'Territory Manager / Sales Officer';

    return {
      isCompanyWide: false,
      roleLabel,
      allowedRegionIds: Array.from(regionIds),
      allowedZoneIds: Array.from(zoneIds),
      allowedTerritoryIds: Array.from(territoryIds),
      allowedDealerIds: Array.from(dealerIds),
    };
  }

  /**
   * Dependent Universal Filter Options API:
   * Cascading hierarchy: Company -> Province -> Region -> Zone -> Territory -> Sales Officer -> Dealer
   * plus Schemes, Products, Categories, Pack Sizes, Warehouses, Payment Methods, Bank Accounts, Financial Years.
   */
  async getFilterOptions(user: AuthUser, companyId: string, filter: UniversalReportFilter) {
    const isAllComp = !companyId || companyId.toUpperCase() === 'ALL';
    const compWhere = isAllComp ? {} : { companyId };
    const geoScope = await this.resolveGeoAccessScope(user, companyId);

    const [
      regionsRaw,
      zonesRaw,
      territoriesRaw,
      dealersRaw,
      schemesRaw,
      productsRaw,
      categoriesRaw,
      packSizesRaw,
      warehousesRaw,
      banksRaw,
      invoiceYearsRaw,
    ] = await Promise.all([
      this.prisma.region.findMany({
        where: {
          ...compWhere,
          isActive: true,
          ...(geoScope.allowedRegionIds && geoScope.allowedRegionIds.length > 0
            ? { id: { in: geoScope.allowedRegionIds } }
            : {}),
        },
        select: { id: true, name: true, code: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.zone.findMany({
        where: {
          isActive: true,
          ...(isAllComp ? {} : { region: { companyId } }),
          ...(filter.regionIds?.length ? { regionId: { in: filter.regionIds } } : {}),
          ...(geoScope.allowedZoneIds ? { id: { in: geoScope.allowedZoneIds } } : {}),
        },
        select: { id: true, name: true, code: true, regionId: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.territory.findMany({
        where: {
          isActive: true,
          ...(isAllComp ? {} : { zone: { region: { companyId } } }),
          ...(filter.zoneIds?.length
            ? { zoneId: { in: filter.zoneIds } }
            : filter.regionIds?.length
              ? { zone: { regionId: { in: filter.regionIds } } }
              : {}),
          ...(geoScope.allowedTerritoryIds ? { id: { in: geoScope.allowedTerritoryIds } } : {}),
        },
        select: {
          id: true,
          name: true,
          code: true,
          zoneId: true,
          managerId: true,
          salesOfficer: { select: { id: true, firstName: true, lastName: true } },
          zone: { select: { regionId: true } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.dealer.findMany({
        where: {
          ...compWhere,
          deletedAt: null,
          ...(filter.territoryIds?.length
            ? { territoryId: { in: filter.territoryIds } }
            : filter.zoneIds?.length
              ? { territory: { zoneId: { in: filter.zoneIds } } }
              : filter.regionIds?.length
                ? { territory: { zone: { regionId: { in: filter.regionIds } } } }
                : {}),
          ...(filter.salesOfficerIds?.length
            ? {
                OR: [
                  { assignedFieldOfficerId: { in: filter.salesOfficerIds } },
                  { officerAssignments: { some: { userId: { in: filter.salesOfficerIds } } } },
                  { territory: { managerId: { in: filter.salesOfficerIds } } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          code: true,
          name: true,
          address: true,
          city: true,
          territoryId: true,
          assignedFieldOfficerId: true,
          assignedOfficer: { select: { id: true, firstName: true, lastName: true } },
          territory: {
            select: {
              id: true,
              name: true,
              managerId: true,
              salesOfficer: { select: { id: true, firstName: true, lastName: true } },
              zone: { select: { id: true, name: true, region: { select: { id: true, name: true } } } },
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.pricingScheme.findMany({
        where: { ...compWhere },
        select: { id: true, code: true, shortCode: true, name: true, schemeType: true, status: true },
        orderBy: [{ shortCode: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.finishedProduct.findMany({
        where: { ...compWhere, status: 'ACTIVE' },
        select: {
          id: true,
          productName: true,
          productType: true,
          mType: true,
          category: { select: { id: true, name: true } },
          packSize: { select: { id: true, name: true } },
        },
        orderBy: { productName: 'asc' },
      }),
      this.prisma.productCategory.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.packSize.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.warehouse.findMany({
        where: { ...compWhere, isActive: true },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.bankAccount.findMany({
        where: { ...compWhere, isActive: true },
        select: { id: true, bankName: true, accountTitle: true, accountNumber: true },
        orderBy: { bankName: 'asc' },
      }),
      this.prisma.salesInvoice.findMany({
        where: { ...compWhere, isDeliveryChallan: false },
        select: { invoiceDate: true, commercialCondition: true, pricingPhase: true, notes: true },
        take: 400,
        orderBy: { invoiceDate: 'desc' },
      }),
    ]);

    // Filter dealers by geoScope if restricted
    const allowedDealers = geoScope.isCompanyWide
      ? dealersRaw
      : dealersRaw.filter((d) => {
          if (geoScope.allowedDealerIds?.includes(d.id)) return true;
          if (d.territoryId && geoScope.allowedTerritoryIds?.includes(d.territoryId)) return true;
          return false;
        });

    // Collect distinct provinces & sales officers
    const provincesSet = new Set<string>();
    const officerMap = new Map<string, { id: string; name: string; territoryLabel: string }>();

    for (const r of regionsRaw) {
      provincesSet.add(deriveProvince(r.name, null));
    }
    for (const t of territoriesRaw) {
      if (t.salesOfficer) {
        const nm = stripInternalEntityCode(`${t.salesOfficer.firstName} ${t.salesOfficer.lastName}`.trim());
        const existing = officerMap.get(t.salesOfficer.id);
        const tName = stripInternalEntityCode(t.name) || t.name;
        if (!existing) {
          officerMap.set(t.salesOfficer.id, { id: t.salesOfficer.id, name: nm, territoryLabel: tName });
        } else if (!existing.territoryLabel.includes(tName)) {
          existing.territoryLabel = `${existing.territoryLabel}, ${tName}`;
        }
      }
    }
    for (const d of allowedDealers) {
      provincesSet.add(deriveProvince(d.territory?.zone?.region?.name, d.city));
      const so = d.assignedOfficer || d.territory?.salesOfficer;
      if (so && !officerMap.has(so.id)) {
        officerMap.set(so.id, {
          id: so.id,
          name: stripInternalEntityCode(`${so.firstName} ${so.lastName}`.trim()),
          territoryLabel: stripInternalEntityCode(d.territory?.name) || 'Assigned',
        });
      }
    }

    // Collect distinct scheme codes (configured + historical invoices)
    const schemeMap = new Map<string, { code: string; name: string }>();
    for (const sc of schemesRaw) {
      const code = normalizeSchemeCode(sc.shortCode || sc.code);
      if (code) schemeMap.set(code, { code, name: stripInternalEntityCode(sc.name) || code });
    }
    const fySet = new Set<string>([getCurrentFinancialYearCode()]);
    for (const inv of invoiceYearsRaw) {
      fySet.add(getCurrentFinancialYearCode(inv.invoiceDate));
      const legacyItems = extractLegacyItems(inv.notes);
      for (const li of legacyItems) {
        const code = normalizeSchemeCode(li?.scheme);
        if (code && !schemeMap.has(code)) schemeMap.set(code, { code, name: code });
      }
      const cond = normalizeSchemeCode(inv.commercialCondition && inv.commercialCondition.length <= 24 ? inv.commercialCondition : '');
      if (cond && !schemeMap.has(cond)) schemeMap.set(cond, { code: cond, name: cond });
    }

    // Categories combining ProductCategory + FinishedProduct.mType/productType
    const catSet = new Set<string>(categoriesRaw.map((c) => stripInternalEntityCode(c.name) || c.name));
    productsRaw.forEach((p) => {
      if (p.mType) catSet.add(p.mType);
      else if (p.productType) catSet.add(p.productType);
    });

    const packSet = new Set<string>(packSizesRaw.map((p) => p.name));
    productsRaw.forEach((p) => {
      if (p.packSize?.name) packSet.add(p.packSize.name);
    });

    return {
      geoScope,
      financialYears: Array.from(fySet).sort().reverse(),
      provinces: Array.from(provincesSet).sort(),
      regions: regionsRaw
        .filter((r) => !filter.province || deriveProvince(r.name, null) === filter.province)
        .map((r) => ({ id: r.id, name: stripInternalEntityCode(r.name) || r.name, searchTerms: `${r.code} ${r.name}` })),
      zones: zonesRaw.map((z) => ({
        id: z.id,
        name: stripInternalEntityCode(z.name) || z.name,
        regionId: z.regionId,
        searchTerms: `${z.code} ${z.name}`,
      })),
      territories: territoriesRaw.map((t) => ({
        id: t.id,
        name: stripInternalEntityCode(t.name) || t.name,
        zoneId: t.zoneId,
        regionId: t.zone?.regionId,
        searchTerms: `${t.code} ${t.name}`,
      })),
      salesOfficers: Array.from(officerMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
      dealers: allowedDealers
        .filter((d) => !filter.province || deriveProvince(d.territory?.zone?.region?.name, d.city) === filter.province)
        .map((d) => ({
          id: d.id,
          name: stripInternalEntityCode(d.name) || d.name,
          address: d.address || d.city || '',
          territoryName: stripInternalEntityCode(d.territory?.name) || '',
          zoneName: stripInternalEntityCode(d.territory?.zone?.name) || '',
          regionName: stripInternalEntityCode(d.territory?.zone?.region?.name) || '',
          searchTerms: `${d.code} ${d.name} ${d.address || ''} ${d.territory?.name || ''}`,
        })),
      schemes: [
        ...Array.from(schemeMap.values()).sort((a, b) => a.code.localeCompare(b.code)),
        { code: 'UNASSIGNED', name: 'Unassigned / Unallocated' },
      ],
      products: productsRaw.map((p) => ({
        id: p.id,
        name: stripInternalEntityCode(p.productName) || p.productName,
        category: p.category?.name || p.mType || p.productType || '',
        packSize: p.packSize?.name || '',
      })),
      productCategories: Array.from(catSet).filter(Boolean).sort(),
      packSizes: Array.from(packSet).filter(Boolean).sort(),
      warehouses: warehousesRaw.map((w) => ({ id: w.id, name: stripInternalEntityCode(w.name) || w.name })),
      paymentMethods: ['CASH', 'BANK', 'CHEQUE', 'ONLINE', 'DD', 'OTHER'],
      bankAccounts: banksRaw.map((b) => ({
        id: b.id,
        name: `${b.bankName}${b.accountTitle ? ` — ${b.accountTitle}` : ''}`,
        bankName: b.bankName,
      })),
      statuses: ['POSTED', 'DRAFT', 'PENDING_ALLOCATION', 'REVERSED', 'CANCELLED'],
    };
  }

  /**
   * Resolves the authoritative deduplicated Dealer set & date boundaries for any report or dashboard call.
   */
  private async resolveScopedContext(
    user: AuthUser,
    companyId: string,
    filter: UniversalReportFilter,
    overrides?: { forceFinancialYear?: string; forceAllYears?: boolean },
  ): Promise<ScopedContext> {
    const isAllCompanies = !companyId || companyId.toUpperCase() === 'ALL';
    const compWhere = isAllCompanies ? {} : { companyId };
    const geoScope = await this.resolveGeoAccessScope(user, companyId);

    let companyName = 'Shehswar Group (All Companies)';
    if (!isAllCompanies) {
      const comp = await this.prisma.company.findUnique({ where: { id: companyId }, select: { name: true } });
      companyName = comp?.name || 'Selected Company';
    }

    // Resolve date boundaries
    let fromDate: Date | null = null;
    let toDate: Date | null = null;
    let periodLabel = 'All Time (Full History)';
    const effectiveFy = overrides?.forceAllYears
      ? 'ALL'
      : overrides?.forceFinancialYear || filter.financialYear || 'ALL';

    if (!overrides?.forceAllYears && (filter.fromDate || filter.toDate)) {
      if (filter.fromDate) {
        fromDate = new Date(filter.fromDate);
        fromDate.setHours(0, 0, 0, 0);
      }
      if (filter.toDate) {
        toDate = new Date(filter.toDate);
        toDate.setHours(23, 59, 59, 999);
      }
      const fStr = fromDate ? fromDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Start';
      const tStr = toDate ? toDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Today';
      periodLabel = `${fStr} — ${tStr}`;
    } else if (effectiveFy && effectiveFy !== 'ALL') {
      const fyRange = resolveFinancialYearRange(effectiveFy);
      if (fyRange) {
        fromDate = fyRange.start;
        toDate = fyRange.end;
        periodLabel = fyRange.label;
      }
    }

    // Fetch all company dealers with full canonical hierarchy
    const rawDealers = await this.prisma.dealer.findMany({
      where: { ...compWhere, deletedAt: null },
      include: {
        assignedOfficer: { select: { id: true, firstName: true, lastName: true } },
        officerAssignments: { select: { userId: true } },
        territory: {
          include: {
            salesOfficer: { select: { id: true, firstName: true, lastName: true } },
            zone: {
              include: {
                region: true,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    const regionFilterSet = filter.regionIds?.length ? new Set(filter.regionIds) : null;
    const zoneFilterSet = filter.zoneIds?.length ? new Set(filter.zoneIds) : null;
    const terrFilterSet = filter.territoryIds?.length ? new Set(filter.territoryIds) : null;
    const officerFilterSet = filter.salesOfficerIds?.length ? new Set(filter.salesOfficerIds) : null;
    const dealerFilterSet = filter.dealerIds?.length ? new Set(filter.dealerIds) : null;

    const dealers: ScopedDealerRecord[] = [];
    const dealerMap = new Map<string, ScopedDealerRecord>();

    for (const d of rawDealers) {
      const tId = d.territoryId || null;
      const zId = d.territory?.zoneId || null;
      const rId = d.territory?.zone?.regionId || null;
      const tName = stripInternalEntityCode(d.territory?.name) || 'Unassigned Territory';
      const zName = stripInternalEntityCode(d.territory?.zone?.name) || 'Unassigned Zone';
      const rName = stripInternalEntityCode(d.territory?.zone?.region?.name) || 'Unassigned Region';
      const prov = deriveProvince(rName, d.city);

      // 1. Enforce Geo-RBAC
      if (!geoScope.isCompanyWide) {
        const okByDealer = geoScope.allowedDealerIds?.includes(d.id);
        const okByTerr = tId && geoScope.allowedTerritoryIds?.includes(tId);
        const okByZone = zId && geoScope.allowedZoneIds?.includes(zId);
        const okByReg = rId && geoScope.allowedRegionIds?.includes(rId);
        if (!okByDealer && !okByTerr && !okByZone && !okByReg) continue;
      }

      // 2. Apply user geographical filters
      if (filter.province && prov !== filter.province) continue;
      if (regionFilterSet && (!rId || !regionFilterSet.has(rId))) continue;
      if (zoneFilterSet && (!zId || !zoneFilterSet.has(zId))) continue;
      if (terrFilterSet && (!tId || !terrFilterSet.has(tId))) continue;
      if (dealerFilterSet && !dealerFilterSet.has(d.id)) continue;

      const officerIdsForDealer = new Set<string>();
      if (d.assignedFieldOfficerId) officerIdsForDealer.add(d.assignedFieldOfficerId);
      if (d.territory?.managerId) officerIdsForDealer.add(d.territory.managerId);
      for (const oa of d.officerAssignments || []) officerIdsForDealer.add(oa.userId);

      if (officerFilterSet) {
        const matchesOfficer = Array.from(officerIdsForDealer).some((oid) => officerFilterSet.has(oid));
        if (!matchesOfficer) continue;
      }

      const primarySo = d.assignedOfficer || d.territory?.salesOfficer;
      const rec: ScopedDealerRecord = {
        id: d.id,
        companyId: d.companyId,
        code: d.code,
        name: stripInternalEntityCode(d.name) || d.name,
        businessName: d.businessName ? stripInternalEntityCode(d.businessName) : null,
        phone: d.phone || '',
        city: d.city || null,
        address: d.address || null,
        status: d.status || 'ACTIVE',
        creditLimit: roundMoney(Number(d.creditLimit || 0)),
        currentBalance: roundMoney(Number(d.currentBalance || 0)),
        territoryId: tId,
        territoryName: tName,
        zoneId: zId,
        zoneName: zName,
        regionId: rId,
        regionName: rName,
        province: prov,
        salesOfficerId: primarySo?.id || d.assignedFieldOfficerId || d.territory?.managerId || null,
        salesOfficerName: primarySo
          ? stripInternalEntityCode(`${primarySo.firstName} ${primarySo.lastName}`.trim())
          : 'Unassigned',
      };
      dealers.push(rec);
      dealerMap.set(rec.id, rec);
    }

    // Determine next subordinate drill-down level
    const drillLevel: 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER' = dealerFilterSet
      ? 'DEALER'
      : terrFilterSet
        ? 'DEALER'
        : zoneFilterSet
          ? 'TERRITORY'
          : regionFilterSet
            ? 'ZONE'
            : 'REGION';

    // Build human-readable scope summary & applied filters
    const scopeParts: string[] = [companyName];
    const appliedFilters: Array<{ label: string; value: string }> = [{ label: 'Company', value: companyName }];

    if (filter.province) {
      scopeParts.push(filter.province);
      appliedFilters.push({ label: 'Province', value: filter.province });
    }
    if (regionFilterSet) {
      const names = Array.from(new Set(dealers.map((d) => d.regionName))).slice(0, 3);
      const val = names.length ? names.join(', ') : `${regionFilterSet.size} Region(s)`;
      scopeParts.push(val);
      appliedFilters.push({ label: 'Region', value: val });
    }
    if (zoneFilterSet) {
      const names = Array.from(new Set(dealers.map((d) => d.zoneName))).slice(0, 3);
      const val = names.length ? names.join(', ') : `${zoneFilterSet.size} Zone(s)`;
      scopeParts.push(val);
      appliedFilters.push({ label: 'Zone', value: val });
    }
    if (terrFilterSet) {
      const names = Array.from(new Set(dealers.map((d) => d.territoryName))).slice(0, 3);
      const val = names.length ? names.join(', ') : `${terrFilterSet.size} Territory(ies)`;
      scopeParts.push(val);
      appliedFilters.push({ label: 'Territory', value: val });
    }
    if (dealerFilterSet) {
      const names = dealers.map((d) => d.name).slice(0, 3);
      const val = names.length ? names.join(', ') : `${dealerFilterSet.size} Dealer(s)`;
      scopeParts.push(val);
      appliedFilters.push({ label: 'Dealer', value: val });
    }
    if (filter.schemes?.length) appliedFilters.push({ label: 'Scheme', value: filter.schemes.join(', ') });
    if (filter.warehouseIds?.length) appliedFilters.push({ label: 'Warehouse', value: `${filter.warehouseIds.length} selected` });
    if (filter.paymentMethods?.length) appliedFilters.push({ label: 'Payment Method', value: filter.paymentMethods.join(', ') });
    if (filter.invoiceNumber) appliedFilters.push({ label: 'Invoice #', value: filter.invoiceNumber });
    if (filter.prNumber) appliedFilters.push({ label: 'PR #', value: filter.prNumber });
    if (filter.prNumberFrom || filter.prNumberTo) {
      appliedFilters.push({ label: 'PR Range', value: `${filter.prNumberFrom || 'Start'} → ${filter.prNumberTo || 'End'}` });
    }
    appliedFilters.push({ label: 'Period', value: periodLabel });

    return {
      companyId,
      companyName,
      isAllCompanies,
      fromDate,
      toDate,
      periodLabel,
      financialYear: effectiveFy,
      geoScope,
      dealers,
      dealerMap,
      dealerIds: dealers.map((d) => d.id),
      scopeSummary: scopeParts.join(' → '),
      appliedFilters,
      drillLevel,
    };
  }

  /**
   * Shared Dealer Ledger & Financial Movements Aggregator:
   * Computes exact opening balance (< fromDate), period debits, period credits, gross sales,
   * discounts, returns, rate adjustments, net sales, actual qualifying collections (via CollectionMetricsService),
   * non-cash adjustments, and closing balance per dealer — reconciling 100% with DealerLedgerEntry!
   */
  private async computeDealerFinancialRollup(ctx: ScopedContext, filter: UniversalReportFilter) {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    if (ctx.dealerIds.length === 0) {
      return {
        byDealer: new Map<string, any>(),
        invoices: [] as any[],
        returns: [] as any[],
        ledgerEntriesInPeriod: [] as any[],
        collections: { totalCollection: 0, byDealerId: new Map<string, number>(), byLedgerEntryId: new Map(), events: [] },
      };
    }

    const invDateWhere =
      ctx.fromDate || ctx.toDate
        ? {
            invoiceDate: {
              ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
              ...(ctx.toDate ? { lte: ctx.toDate } : {}),
            },
          }
        : {};

    const retDateWhere =
      ctx.fromDate || ctx.toDate
        ? {
            returnDate: {
              ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
              ...(ctx.toDate ? { lte: ctx.toDate } : {}),
            },
          }
        : {};

    const [allLedgerUpToEnd, invoices, returns, collections] = await Promise.all([
      this.prisma.dealerLedgerEntry.findMany({
        where: {
          ...compWhere,
          dealerId: { in: ctx.dealerIds },
          ...(ctx.toDate ? { entryDate: { lte: ctx.toDate } } : {}),
        },
        select: {
          id: true,
          dealerId: true,
          entryType: true,
          voucherNumber: true,
          referenceId: true,
          description: true,
          debit: true,
          credit: true,
          runningBalance: true,
          entryDate: true,
          createdAt: true,
          salesInvoiceId: true,
          salesReturnId: true,
          dealerPaymentId: true,
          provisionalReceiptAllocationId: true,
        },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.salesInvoice.findMany({
        where: {
          ...compWhere,
          dealerId: { in: ctx.dealerIds },
          isDeliveryChallan: false,
          OR: [{ postingStatus: 'POSTED' }, { financialPostingStatus: 'POSTED' }],
          ...invDateWhere,
          ...(filter.warehouseIds?.length ? { warehouseId: { in: filter.warehouseIds } } : {}),
          ...(filter.invoiceNumber
            ? { invoiceNumber: { contains: filter.invoiceNumber.trim(), mode: 'insensitive' } }
            : {}),
        },
        include: {
          warehouse: { select: { id: true, name: true } },
          salesOrder: {
            include: {
              scheme: { select: { id: true, code: true, shortCode: true, name: true, schemeType: true, discountPct: true, defaultDiscountPct: true } },
              items: {
                include: {
                  scheme: { select: { id: true, code: true, shortCode: true, name: true, schemeType: true, discountPct: true, defaultDiscountPct: true } },
                },
              },
            },
          },
          items: {
            include: {
              finishedProduct: {
                select: {
                  id: true,
                  productName: true,
                  productType: true,
                  mType: true,
                  ppc: true,
                  category: { select: { id: true, name: true } },
                  packSize: { select: { id: true, name: true } },
                },
              },
              batch: { select: { batchNumber: true } },
            },
          },
        },
        orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.salesReturn.findMany({
        where: {
          ...compWhere,
          dealerId: { in: ctx.dealerIds },
          OR: [{ postingStatus: 'POSTED' }, { financialPostingStatus: 'POSTED' }],
          ...retDateWhere,
          ...(filter.warehouseIds?.length ? { warehouseId: { in: filter.warehouseIds } } : {}),
        },
        include: {
          warehouse: { select: { id: true, name: true } },
          salesInvoice: {
            select: {
              id: true,
              invoiceNumber: true,
              salesOrder: { select: { scheme: { select: { shortCode: true, code: true, name: true } } } },
            },
          },
          items: {
            include: {
              finishedProduct: {
                select: {
                  id: true,
                  productName: true,
                  productType: true,
                  mType: true,
                  category: { select: { name: true } },
                  packSize: { select: { name: true } },
                },
              },
            },
          },
        },
        orderBy: [{ returnDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.collectionMetrics.getDealerCollections({
        companyId: ctx.isAllCompanies ? undefined : ctx.companyId,
        dealerIds: ctx.dealerIds,
        startDate: ctx.fromDate || undefined,
        endDate: ctx.toDate || undefined,
      }),
    ]);

    const byDealer = new Map<
      string,
      {
        dealer: ScopedDealerRecord;
        openingBalance: number;
        totalDebit: number;
        totalCredit: number;
        grossSales: number;
        salesDiscounts: number;
        salesReturns: number;
        rateAdjustments: number;
        netSales: number;
        actualCollection: number;
        nonCashAdjustments: number;
        closingBalance: number;
        invoiceCount: number;
        returnCount: number;
        qtySold: number;
        lastInvoiceDate: Date | null;
        lastPaymentDate: Date | null;
      }
    >();

    for (const d of ctx.dealers) {
      byDealer.set(d.id, {
        dealer: d,
        openingBalance: 0,
        totalDebit: 0,
        totalCredit: 0,
        grossSales: 0,
        salesDiscounts: 0,
        salesReturns: 0,
        rateAdjustments: 0,
        netSales: 0,
        actualCollection: roundMoney(collections.byDealerId.get(d.id) || 0),
        nonCashAdjustments: 0,
        closingBalance: 0,
        invoiceCount: 0,
        returnCount: 0,
        qtySold: 0,
        lastInvoiceDate: null,
        lastPaymentDate: null,
      });
    }

    const ledgerEntriesInPeriod: any[] = [];
    const fromMs = ctx.fromDate ? ctx.fromDate.getTime() : null;

    for (const e of allLedgerUpToEnd) {
      const rec = byDealer.get(e.dealerId);
      if (!rec) continue;
      const dAmt = roundMoney(Number(e.debit || 0));
      const cAmt = roundMoney(Number(e.credit || 0));
      const et = (e.entryType || '').toUpperCase();
      const dtMs = new Date(e.entryDate).getTime();

      if (fromMs !== null && dtMs < fromMs) {
        rec.openingBalance = roundMoney(rec.openingBalance + dAmt - cAmt);
        continue;
      }

      if (et === 'OPENING_BALANCE' && fromMs === null) {
        rec.openingBalance = roundMoney(rec.openingBalance + dAmt - cAmt);
        ledgerEntriesInPeriod.push(e);
        continue;
      }

      ledgerEntriesInPeriod.push(e);
      rec.totalDebit = roundMoney(rec.totalDebit + dAmt);
      rec.totalCredit = roundMoney(rec.totalCredit + cAmt);

      if (et.includes('RATE_ADJUST') || et.includes('PRICE_ADJUST')) {
        rec.rateAdjustments = roundMoney(rec.rateAdjustments + (cAmt - dAmt));
        rec.nonCashAdjustments = roundMoney(rec.nonCashAdjustments + (cAmt - dAmt));
      } else if (et === 'CREDIT_NOTE' || et === 'SHORT_TERM_CREDIT_NOTE' || et === 'ADJUSTMENT') {
        rec.nonCashAdjustments = roundMoney(rec.nonCashAdjustments + (cAmt - dAmt));
      } else if (et === 'PAYMENT_RECEIPT' || et === 'PR_ALLOCATION') {
        const cls = collections.byLedgerEntryId.get(e.id);
        const cashPart = cls ? cls.collectionAmount : 0;
        const nonCashPart = roundMoney(Math.max(0, cAmt - cashPart));
        if (nonCashPart > 0) {
          rec.nonCashAdjustments = roundMoney(rec.nonCashAdjustments + nonCashPart);
        }
        if (!rec.lastPaymentDate || dtMs > rec.lastPaymentDate.getTime()) {
          rec.lastPaymentDate = new Date(e.entryDate);
        }
      }
    }

    // Aggregate authoritative posted invoices & returns
    for (const inv of invoices) {
      const rec = byDealer.get(inv.dealerId);
      if (!rec) continue;
      const g = roundMoney(Number(inv.grossAmount || 0));
      const disc = roundMoney(Number(inv.discountAmount || 0));
      const net = roundMoney(Number(inv.netAmount || 0));
      rec.grossSales = roundMoney(rec.grossSales + (g > 0 ? g : net + disc));
      rec.salesDiscounts = roundMoney(rec.salesDiscounts + disc);
      rec.invoiceCount += 1;
      rec.qtySold += (inv.items || []).reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
      if (!rec.lastInvoiceDate || new Date(inv.invoiceDate).getTime() > rec.lastInvoiceDate.getTime()) {
        rec.lastInvoiceDate = new Date(inv.invoiceDate);
      }
    }

    for (const ret of returns) {
      const rec = byDealer.get(ret.dealerId);
      if (!rec) continue;
      rec.salesReturns = roundMoney(rec.salesReturns + Math.abs(Number(ret.netAmount || 0)));
      rec.returnCount += 1;
    }

    for (const rec of byDealer.values()) {
      rec.netSales = roundMoney(rec.grossSales - rec.salesDiscounts - rec.salesReturns - rec.rateAdjustments);
      rec.closingBalance =
        ctx.toDate === null && ctx.fromDate === null && allLedgerUpToEnd.length === 0
          ? rec.dealer.currentBalance
          : roundMoney(rec.openingBalance + rec.totalDebit - rec.totalCredit);
    }

    return { byDealer, invoices, returns, ledgerEntriesInPeriod, collections };
  }

  /**
   * 16-Indicator Area Accounts Dashboard (Section 2)
   * Every KPI links directly to its underlying report for 1-click drill-down.
   */
  async getAreaDashboard(
    user: AuthUser,
    companyId: string,
    filter: UniversalReportFilter,
  ): Promise<AreaDashboardResponse> {
    const ctx = await this.resolveScopedContext(user, companyId, filter);
    const { byDealer, invoices } = await this.computeDealerFinancialRollup(ctx, filter);

    let openingBalance = 0;
    let grossSales = 0;
    let salesDiscounts = 0;
    let salesReturns = 0;
    let rateAdjustments = 0;
    let netSales = 0;
    let actualCollection = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    let outstandingReceivables = 0;
    let closingBalance = 0;
    let overdueReceivables = 0;
    const activeOfficersSet = new Set<string>();
    const activeDealersCount = ctx.dealers.filter((d) => d.status === 'ACTIVE').length;

    const invoicesByDealer = new Map<string, Array<{ invoiceDate: Date; netAmount: number }>>();
    for (const inv of invoices) {
      const arr = invoicesByDealer.get(inv.dealerId) || [];
      arr.push({ invoiceDate: inv.invoiceDate, netAmount: Number(inv.netAmount || 0) });
      invoicesByDealer.set(inv.dealerId, arr);
    }

    const asOfDate = ctx.toDate || new Date();
    const agingEdges = filter.agingBuckets?.length === 4 ? filter.agingBuckets : [30, 60, 90, 120];

    for (const rec of byDealer.values()) {
      openingBalance = roundMoney(openingBalance + rec.openingBalance);
      grossSales = roundMoney(grossSales + rec.grossSales);
      salesDiscounts = roundMoney(salesDiscounts + rec.salesDiscounts);
      salesReturns = roundMoney(salesReturns + rec.salesReturns);
      rateAdjustments = roundMoney(rateAdjustments + rec.rateAdjustments);
      netSales = roundMoney(netSales + rec.netSales);
      actualCollection = roundMoney(actualCollection + rec.actualCollection);
      totalDebit = roundMoney(totalDebit + rec.totalDebit);
      totalCredit = roundMoney(totalCredit + rec.totalCredit);
      closingBalance = roundMoney(closingBalance + rec.closingBalance);
      if (rec.closingBalance > 0) {
        outstandingReceivables = roundMoney(outstandingReceivables + rec.closingBalance);
        const aging = computeFifoAgingBuckets({
          totalOutstanding: rec.closingBalance,
          invoices: invoicesByDealer.get(rec.dealer.id) || [],
          asOfDate,
          bucketEdges: agingEdges,
        });
        overdueReceivables = roundMoney(overdueReceivables + aging.overdueTotal);
      }
      if (rec.dealer.salesOfficerId) activeOfficersSet.add(rec.dealer.salesOfficerId);
    }

    // Advance bookings (from active ADVANCE_BOOKING / ABC sales orders & credit balances)
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    let advanceBookings = 0;
    if (ctx.dealerIds.length > 0) {
      const bookingOrders = await this.prisma.salesOrder.findMany({
        where: {
          ...compWhere,
          dealerId: { in: ctx.dealerIds },
          status: { notIn: ['CANCELLED', 'REJECTED'] },
          OR: [
            { scheme: { schemeType: 'ADVANCE_BOOKING' } },
            { scheme: { shortCode: { equals: 'ABC', mode: 'insensitive' } } },
          ],
          ...(ctx.fromDate || ctx.toDate
            ? {
                orderDate: {
                  ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
                  ...(ctx.toDate ? { lte: ctx.toDate } : {}),
                },
              }
            : {}),
        },
        select: { totalAmount: true },
      });
      advanceBookings = roundMoney(bookingOrders.reduce((s, o) => s + Number(o.totalAmount || 0), 0));
    }

    const recoveryPercent = computeCollectionPercent(actualCollection, netSales);

    const kpis: ReportKpi[] = [
      { key: 'openingBalance', label: 'Opening Balance', value: openingBalance, formattedValue: fmtPKR(openingBalance), format: 'currency', tone: 'neutral', drillDownReportKey: 'LEDGER_ACCOUNTS_SUMMARY' },
      { key: 'grossSales', label: 'Gross Sales', value: grossSales, formattedValue: fmtPKR(grossSales), format: 'currency', tone: 'primary', drillDownReportKey: 'SALES_INVOICE_LIST' },
      { key: 'salesDiscounts', label: 'Sales Discounts', value: salesDiscounts, formattedValue: fmtPKR(salesDiscounts), format: 'currency', tone: 'neutral', drillDownReportKey: 'SALES_INVOICE_DETAIL' },
      { key: 'salesReturns', label: 'Sales Returns', value: salesReturns, formattedValue: fmtPKR(salesReturns), format: 'currency', tone: 'warning', drillDownReportKey: 'SALES_RETURN_LIST' },
      { key: 'rateAdjustments', label: 'Rate Adjustments', value: rateAdjustments, formattedValue: fmtPKR(rateAdjustments), format: 'currency', tone: 'warning', drillDownReportKey: 'SALES_RATE_ADJUSTMENTS' },
      { key: 'netSales', label: 'Net Sales', value: netSales, formattedValue: fmtPKR(netSales), format: 'currency', tone: 'primary', drillDownReportKey: 'SALES_SUMMARY_AREAWISE' },
      { key: 'actualCollection', label: 'Actual Collection', value: actualCollection, formattedValue: fmtPKR(actualCollection), format: 'currency', tone: 'success', subtitle: 'Qualifying Cash/Bank only', drillDownReportKey: 'COLL_PR_LIST' },
      { key: 'totalDebit', label: 'Total Debit', value: totalDebit, formattedValue: fmtPKR(totalDebit), format: 'currency', tone: 'neutral', drillDownReportKey: 'LEDGER_PARTY_COMPLETE' },
      { key: 'totalCredit', label: 'Total Credit', value: totalCredit, formattedValue: fmtPKR(totalCredit), format: 'currency', tone: 'success', drillDownReportKey: 'LEDGER_PARTY_COMPLETE' },
      { key: 'outstandingReceivables', label: 'Outstanding Receivables', value: outstandingReceivables, formattedValue: fmtPKR(outstandingReceivables), format: 'currency', tone: 'danger', drillDownReportKey: 'LEDGER_ACCOUNTS_RECEIVABLE' },
      { key: 'closingBalance', label: 'Closing Balance', value: closingBalance, formattedValue: fmtPKR(closingBalance), format: 'currency', tone: closingBalance > 0 ? 'danger' : 'success', drillDownReportKey: 'LEDGER_AREA_POSITION_DETAIL' },
      { key: 'recoveryPercent', label: 'Recovery %', value: recoveryPercent, formattedValue: fmtPct(recoveryPercent), format: 'percent', tone: recoveryPercent >= 70 ? 'success' : 'warning', drillDownReportKey: 'LEDGER_SCHEMEWISE_RECOVERY' },
      { key: 'advanceBookings', label: 'Advance Bookings', value: advanceBookings, formattedValue: fmtPKR(advanceBookings), format: 'currency', tone: 'primary', drillDownReportKey: 'COLL_SCHEME_BOOKING_SUMMARY' },
      { key: 'overdueReceivables', label: 'Overdue Receivables', value: overdueReceivables, formattedValue: fmtPKR(overdueReceivables), format: 'currency', tone: 'danger', drillDownReportKey: 'LEDGER_AR_AGING' },
      { key: 'activeDealers', label: 'Active Dealers', value: activeDealersCount, formattedValue: activeDealersCount.toLocaleString(), format: 'number', tone: 'neutral', drillDownReportKey: 'OTHER_DEALERS_LIST' },
      { key: 'salesOfficers', label: 'Sales Officers', value: activeOfficersSet.size, formattedValue: activeOfficersSet.size.toLocaleString(), format: 'number', tone: 'neutral', drillDownReportKey: 'LEDGER_AREA_POSITION_DETAIL' },
    ];

    return {
      scopeSummary: ctx.scopeSummary,
      periodLabel: ctx.periodLabel,
      companyName: ctx.companyName,
      generatedAt: new Date().toISOString(),
      kpis,
      reconciliationNotes: [
        'Actual Collection includes only posted qualifying Cash & Bank receipts and non-expense PR collections (via CollectionMetricsService).',
        'Expense-only PRs, OTHER adjustments, credit notes, and reversed entries are separated from actual cash collections.',
        'Independent Sales Officer Payment & PR Reconciliation records remain strictly isolated from official dealer accounting totals.',
      ],
    };
  }

  /**
   * Unified Report Execution Router for ALL 38 Reports.
   */
  async runReport(
    user: AuthUser,
    companyId: string,
    reportKey: AreaReportKey,
    filter: UniversalReportFilter = {},
  ): Promise<StandardReportResponse> {
    const meta = AREA_REPORT_CATALOG.find((r) => r.key === reportKey);
    if (!meta) {
      throw new BadRequestException(`Unknown report key: ${reportKey}`);
    }

    const overrides =
      reportKey === 'LEDGER_ACCOUNTS_SUMMARY_CY'
        ? { forceFinancialYear: filter.financialYear && filter.financialYear !== 'ALL' ? filter.financialYear : getCurrentFinancialYearCode() }
        : reportKey === 'LEDGER_ACCOUNTS_SUMMARY_ALL_YEARS'
          ? { forceAllYears: true }
          : undefined;

    const ctx = await this.resolveScopedContext(user, companyId, filter, overrides);

    let rawResult: RawReportResult;

    switch (reportKey) {
      // ── COLLECTION (6) ──
      case 'COLL_PR_LIST':
      case 'COLL_PR_FROM_TO':
      case 'COLL_PR_PARTYWISE':
      case 'COLL_PR_SCHEMEWISE':
        rawResult = await this.buildProvisionalReceiptReports(ctx, reportKey, filter);
        break;
      case 'COLL_PR_MISSING':
        rawResult = await this.buildMissingPrReport(ctx, filter);
        break;
      case 'COLL_SCHEME_BOOKING_SUMMARY':
        rawResult = await this.buildSchemeBookingSummaryReport(ctx, filter);
        break;

      // ── SALES (15) ──
      case 'SALES_SUMMARY':
      case 'SALES_SUMMARY_WAREHOUSE':
      case 'SALES_SUMMARY_PHASEWISE':
      case 'SALES_SUMMARY_AREAWISE':
      case 'SALES_PRODUCTWISE':
      case 'SALES_PARTYWISE':
      case 'SALES_SCHEMEWISE':
      case 'SALES_PRODUCT_DELIVERY_DETAILED':
      case 'SALES_INVOICE_LIST':
      case 'SALES_INVOICE_DETAIL':
      case 'SALES_INVOICE_DETAIL_WAREHOUSE':
      case 'SALES_INVOICE_SCHEMEWISE':
        rawResult = await this.buildSalesReports(ctx, reportKey, filter);
        break;
      case 'SALES_RETURN_LIST':
        rawResult = await this.buildSalesReturnsReport(ctx, filter);
        break;
      case 'SALES_RATE_ADJUSTMENTS':
      case 'SALES_RATE_ADJUSTMENTS_PARTYWISE':
        rawResult = await this.buildRateAdjustmentsReports(ctx, reportKey, filter);
        break;

      // ── LEDGERS (14) ──
      case 'LEDGER_ACCOUNTS_SUMMARY':
      case 'LEDGER_AREA_POSITION_DETAIL':
      case 'LEDGER_AREA_SUMMARY_II':
      case 'LEDGER_ACCOUNTS_SUMMARY_CY':
      case 'LEDGER_ACCOUNTS_SUMMARY_ALL_YEARS':
      case 'LEDGER_ACCOUNTS_RECEIVABLE':
        rawResult = await this.buildAccountsSummaryReports(ctx, reportKey, filter);
        break;
      case 'LEDGER_AR_AGING':
        rawResult = await this.buildArAgingReport(ctx, filter);
        break;
      case 'LEDGER_ACCOUNTS_PAYABLE':
        rawResult = await this.buildAccountsPayableReport(ctx, filter);
        break;
      case 'LEDGER_PARTY_COMPLETE':
      case 'LEDGER_PARTY_SIMPLE':
      case 'LEDGER_PARTY_SIMPLE_SEPARATE':
        rawResult = await this.buildPartyLedgerReports(ctx, reportKey, filter);
        break;
      case 'LEDGER_SCHEMES_SUMMARY':
      case 'LEDGER_SCHEMEWISE_PARTIES':
      case 'LEDGER_SCHEMEWISE_RECOVERY':
        rawResult = await this.buildSchemeLedgerReports(ctx, reportKey, filter);
        break;

      // ── OTHERS (3) ──
      case 'OTHER_DEALERS_LIST':
        rawResult = await this.buildDealersListReport(ctx, filter);
        break;
      case 'OTHER_JOURNAL_VOUCHERS':
        rawResult = await this.buildJournalVouchersReport(ctx, filter);
        break;
      case 'OTHER_SHORT_TERM_CREDIT_NOTES':
        rawResult = await this.buildCreditNotesReport(ctx, filter);
        break;

      default:
        throw new BadRequestException(`Report ${reportKey} is not implemented.`);
    }

    // Apply server-side search, sort, and pagination consistently across all 38 reports
    const processed = this.applySearchSortPaginate(rawResult.rows, filter, meta.defaultSortBy, meta.defaultSortDir);

    return {
      reportKey,
      category: meta.category,
      title: meta.title,
      subtitle: meta.description,
      landscape: Boolean(meta.landscape),
      separatePagesPdf: Boolean(meta.separatePagesPdf),
      generatedAt: new Date().toISOString(),
      scopeSummary: ctx.scopeSummary,
      periodLabel: ctx.periodLabel,
      appliedFilters: ctx.appliedFilters,
      notes: rawResult.notes,
      kpis: rawResult.kpis,
      columns: rawResult.columns,
      rows: processed.rows,
      totals: rawResult.totals,
      pagination: processed.pagination,
      separateSections: rawResult.separateSections,
    };
  }

  private applySearchSortPaginate(
    rows: ReportRow[],
    filter: UniversalReportFilter,
    defaultSortBy?: string,
    defaultSortDir: 'asc' | 'desc' = 'desc',
  ) {
    let list = rows;
    const q = (filter.search || '').trim().toLowerCase();
    if (q) {
      list = list.filter((r) => {
        const selfMatch = Object.values(r.cells || {}).some((v) => String(v ?? '').toLowerCase().includes(q));
        if (selfMatch) return true;
        if (r.children?.length) {
          return r.children.some((c) => Object.values(c.cells || {}).some((v) => String(v ?? '').toLowerCase().includes(q)));
        }
        return false;
      });
    }

    const sortBy = filter.sortBy || defaultSortBy;
    const sortDir = filter.sortDir || defaultSortDir;
    if (sortBy) {
      list = [...list].sort((a, b) => {
        const va = a.cells?.[sortBy];
        const vb = b.cells?.[sortBy];
        if (va === vb) return 0;
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;
        const na = typeof va === 'number' ? va : Number(va);
        const nb = typeof vb === 'number' ? vb : Number(vb);
        let cmp: number;
        if (!isNaN(na) && !isNaN(nb) && typeof va !== 'boolean') {
          cmp = na - nb;
        } else {
          cmp = String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }

    const totalRows = list.length;
    if (filter.exportAll) {
      return {
        rows: list,
        pagination: { page: 1, pageSize: totalRows || 1, totalRows, totalPages: 1 },
      };
    }

    const pageSize = Math.min(200, Math.max(10, Number(filter.pageSize || 50)));
    const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
    const page = Math.min(totalPages, Math.max(1, Number(filter.page || 1)));
    const startIdx = (page - 1) * pageSize;

    return {
      rows: list.slice(startIdx, startIdx + pageSize),
      pagination: { page, pageSize, totalRows, totalPages },
    };
  }

  // =========================================================================
  // CATEGORY 1: COLLECTION REPORTS (6)
  // =========================================================================

  private async buildProvisionalReceiptReports(
    ctx: ScopedContext,
    reportKey: 'COLL_PR_LIST' | 'COLL_PR_FROM_TO' | 'COLL_PR_PARTYWISE' | 'COLL_PR_SCHEMEWISE',
    filter: UniversalReportFilter,
  ): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    if (ctx.dealerIds.length === 0) {
      return { columns: [], rows: [], totals: {}, kpis: [] };
    }

    const prDateWhere =
      ctx.fromDate || ctx.toDate
        ? {
            receiptDate: {
              ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
              ...(ctx.toDate ? { lte: ctx.toDate } : {}),
            },
          }
        : {};

    const prs = await this.prisma.provisionalReceipt.findMany({
      where: {
        ...compWhere,
        ...prDateWhere,
        OR: [
          { partyDealerId: { in: ctx.dealerIds } },
          { allocations: { some: { dealerId: { in: ctx.dealerIds } } } },
        ],
        ...(filter.paymentMethods?.length ? { paymentMethod: { in: filter.paymentMethods } } : {}),
        ...(filter.bankAccountIds?.length ? { bankAccountId: { in: filter.bankAccountIds } } : {}),
        ...(filter.statuses?.length ? { status: { in: filter.statuses } } : {}),
        ...(filter.prNumber ? { prNumber: { contains: filter.prNumber.trim(), mode: 'insensitive' } } : {}),
      },
      include: {
        dealer: { select: { id: true, name: true, territoryId: true } },
        bankAccount: { select: { bankName: true, accountTitle: true } },
        products: true,
        allocations: { include: { dealer: { select: { id: true, name: true } } } },
      },
      orderBy: [{ receiptDate: 'desc' }, { prNumber: 'asc' }],
    });

    // Resolve Sales Officer names & optional PR-to-Scheme references
    const officerIds = Array.from(new Set(prs.map((p) => p.salesOfficerId).filter(Boolean) as string[]));
    const [users, emps] = await Promise.all([
      officerIds.length
        ? this.prisma.user.findMany({ where: { id: { in: officerIds } }, select: { id: true, firstName: true, lastName: true } })
        : [],
      officerIds.length
        ? this.prisma.employee.findMany({ where: { id: { in: officerIds } }, select: { id: true, firstName: true, lastName: true } })
        : [],
    ]);
    const officerNameMap = new Map<string, string>();
    users.forEach((u) => officerNameMap.set(u.id, stripInternalEntityCode(`${u.firstName} ${u.lastName}`.trim())));
    emps.forEach((e) => {
      if (!officerNameMap.has(e.id)) officerNameMap.set(e.id, stripInternalEntityCode(`${e.firstName} ${e.lastName}`.trim()));
    });

    // Known company scheme codes to resolve schemeId/schemeName and explicit remarks references without ever guessing
    const knownSchemes = await this.prisma.pricingScheme.findMany({
      where: { ...compWhere },
      select: { id: true, shortCode: true, code: true, name: true },
    });
    const schemeById = new Map<string, string>();
    const knownSchemeTokens = new Set<string>(['CA', 'ABC', 'SR', 'NNR', 'SS', 'DB2']);
    knownSchemes.forEach((s) => {
      const displayCode = (s.shortCode || s.code || s.name || '').trim().toUpperCase();
      if (s.id && displayCode) schemeById.set(s.id, displayCode);
      if (s.shortCode) knownSchemeTokens.add(s.shortCode.trim().toUpperCase());
      if (s.code && s.code.length <= 12) knownSchemeTokens.add(s.code.trim().toUpperCase());
    });

    const extractExplicitScheme = (pr: any): string => {
      // 1. Authoritative PR scheme snapshot / schemeId first
      const rawName = String(pr?.schemeName || '').trim();
      if (rawName) {
        const dashSplit = rawName.split(/\s*[—–-]\s*/)[0]?.trim();
        if (dashSplit && dashSplit.length <= 24) return dashSplit.toUpperCase();
        return rawName;
      }
      if (pr?.schemeId && schemeById.has(pr.schemeId)) {
        return schemeById.get(pr.schemeId)!;
      }
      // 2. Fallback to explicit scheme tag in remarks
      const txt = String(pr?.remarks || '').trim();
      if (txt) {
        const explicitMatch = txt.match(/\bscheme\s*[:=-]?\s*([A-Z0-9_-]{2,12})\b/i);
        if (explicitMatch && explicitMatch[1]) {
          const tok = explicitMatch[1].toUpperCase();
          if (knownSchemeTokens.has(tok)) return tok;
        }
      }
      return 'Unassigned';
    };

    const parsePrSerial = (prNum: string): number | null => {
      const m = (prNum || '').match(/(\d+)$/);
      return m && m[1] ? parseInt(m[1], 10) : null;
    };

    const fromSerial = filter.prNumberFrom ? parsePrSerial(filter.prNumberFrom) : null;
    const toSerial = filter.prNumberTo ? parsePrSerial(filter.prNumberTo) : null;
    const fromPrStr = filter.prNumberFrom?.trim().toUpperCase() || '';
    const toPrStr = filter.prNumberTo?.trim().toUpperCase() || '';
    const schemeFilterSet = filter.schemes?.length ? new Set(filter.schemes.map((s) => s.toUpperCase())) : null;

    const normalizedPrs = prs
      .filter((pr) => {
        if (reportKey === 'COLL_PR_FROM_TO' || fromPrStr || toPrStr) {
          const curNum = (pr.prNumber || '').trim().toUpperCase();
          const curSerial = parsePrSerial(curNum);
          if (fromSerial !== null && curSerial !== null) {
            if (curSerial < fromSerial) return false;
          } else if (fromPrStr && curNum.localeCompare(fromPrStr, undefined, { numeric: true }) < 0) {
            return false;
          }
          if (toSerial !== null && curSerial !== null) {
            if (curSerial > toSerial) return false;
          } else if (toPrStr && curNum.localeCompare(toPrStr, undefined, { numeric: true }) > 0) {
            return false;
          }
        }
        return true;
      })
      .map((pr) => {
        const dealerId = pr.partyDealerId || pr.allocations?.[0]?.dealerId || '';
        const dMeta = ctx.dealerMap.get(dealerId);
        const totalAmt = roundMoney(Number(pr.totalAmount || 0));
        const method = (pr.paymentMethod || 'CASH').toUpperCase();
        const status = (pr.status || 'POSTED').toUpperCase();
        const isCancelledOrReversed = status === 'REVERSED' || status === 'CANCELLED' || status === 'DRAFT';

        const expenseTotal = roundMoney(
          (pr.products || [])
            .filter((p) => (p.packSize || '').toUpperCase() === 'EXPENSE')
            .reduce((s, p) => s + Number(p.amount || 0), 0),
        );

        let actualCollection = 0;
        let nonCashAdjustment = 0;
        if (!isCancelledOrReversed) {
          if (method === 'OTHER') {
            actualCollection = 0;
            nonCashAdjustment = totalAmt;
          } else {
            actualCollection = roundMoney(Math.max(0, totalAmt - expenseTotal));
            nonCashAdjustment = roundMoney(Math.min(totalAmt, expenseTotal));
          }
        }

        const scheme = extractExplicitScheme(pr);
        const schemeDisplay = (pr as any).schemeName || scheme;

        return {
          id: pr.id,
          prNumber: pr.prNumber,
          receiptDate: pr.receiptDate.toISOString(),
          issueDate: pr.issueDate ? pr.issueDate.toISOString() : pr.receiptDate.toISOString(),
          dealerId,
          dealerName: dMeta?.name || stripInternalEntityCode(pr.dealer?.name || pr.receivedFrom) || 'Party',
          dealerShopName: dMeta?.businessName || '—',
          territoryName: dMeta?.territoryName || '—',
          zoneName: dMeta?.zoneName || '—',
          regionName: dMeta?.regionName || '—',
          officerName:
            (pr.salesOfficerId ? officerNameMap.get(pr.salesOfficerId) : null) ||
            dMeta?.salesOfficerName ||
            'Unassigned',
          scheme,
          schemeDisplay,
          paymentMethod: method,
          bankName: pr.bankAccount?.bankName || pr.bankName || (method === 'CASH' ? 'Cash' : '—'),
          amount: totalAmt,
          actualCollection,
          nonCashAdjustment,
          status,
          remarks: formatHistoricalRemark(pr.remarks, '—'),
        };
      })
      .filter((p) => {
        if (!schemeFilterSet) return true;
        const scUp = p.scheme.toUpperCase();
        if (schemeFilterSet.has(scUp)) return true;
        if ((scUp === 'UNASSIGNED' || scUp === 'UNALLOCATED') && (schemeFilterSet.has('UNASSIGNED') || schemeFilterSet.has('UNALLOCATED'))) {
          return true;
        }
        return false;
      });

    const sumAmount = roundMoney(normalizedPrs.reduce((s, p) => s + p.amount, 0));
    const sumActual = roundMoney(normalizedPrs.reduce((s, p) => s + p.actualCollection, 0));
    const sumNonCash = roundMoney(normalizedPrs.reduce((s, p) => s + p.nonCashAdjustment, 0));

    const prDetailColumns: ReportColumn[] = [
      { key: 'prNumber', label: 'PR Number', sortable: true },
      { key: 'receiptDate', label: 'Date', format: 'date', sortable: true },
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'officerName', label: 'Sales Officer', sortable: true },
      { key: 'scheme', label: 'Scheme', format: 'badge', align: 'center', sortable: true },
      { key: 'paymentMethod', label: 'Method', format: 'badge', align: 'center', sortable: true },
      { key: 'bankName', label: 'Bank / Mode', sortable: true },
      { key: 'amount', label: 'PR Amount', format: 'currency', align: 'right', sortable: true },
      { key: 'actualCollection', label: 'Actual Collection', format: 'currency', align: 'right', sortable: true },
      { key: 'nonCashAdjustment', label: 'Non-Cash / Expense', format: 'currency', align: 'right', sortable: true },
      { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
    ];

    const kpis: ReportKpi[] = [
      { key: 'prCount', label: 'Total PRs', value: normalizedPrs.length, formattedValue: normalizedPrs.length.toLocaleString(), format: 'number', tone: 'primary' },
      { key: 'totalPrAmt', label: 'Gross PR Volume', value: sumAmount, formattedValue: fmtPKR(sumAmount), format: 'currency', tone: 'neutral' },
      { key: 'actualColl', label: 'Actual Cash/Bank Collection', value: sumActual, formattedValue: fmtPKR(sumActual), format: 'currency', tone: 'success' },
      { key: 'nonCash', label: 'Non-Cash / Expense Adjustments', value: sumNonCash, formattedValue: fmtPKR(sumNonCash), format: 'currency', tone: 'warning' },
    ];

    if (reportKey === 'COLL_PR_LIST' || reportKey === 'COLL_PR_FROM_TO') {
      const rows: ReportRow[] = normalizedPrs.map((p) => ({
        id: p.id,
        cells: p,
        drillDown: {
          type: 'SOURCE_DOCUMENT',
          sourceType: 'PROVISIONAL_RECEIPT',
          sourceId: p.id,
          sourceNumber: p.prNumber,
        },
      }));
      return {
        columns: prDetailColumns,
        rows,
        totals: {
          prNumber: `Total (${normalizedPrs.length} PRs)`,
          amount: sumAmount,
          actualCollection: sumActual,
          nonCashAdjustment: sumNonCash,
        },
        kpis,
      };
    }

    if (reportKey === 'COLL_PR_PARTYWISE') {
      const groupMap = new Map<string, { dealerName: string; dealerId: string; territoryName: string; officerName: string; items: typeof normalizedPrs }>();
      for (const p of normalizedPrs) {
        const key = p.dealerId || p.dealerName;
        let g = groupMap.get(key);
        if (!g) {
          g = { dealerId: p.dealerId, dealerName: p.dealerName, territoryName: p.territoryName, officerName: p.officerName, items: [] };
          groupMap.set(key, g);
        }
        g.items.push(p);
      }

      const columns: ReportColumn[] = [
        { key: 'dealerName', label: 'Dealer', sortable: true },
        { key: 'territoryName', label: 'Territory', sortable: true },
        { key: 'officerName', label: 'Sales Officer', sortable: true },
        { key: 'receiptCount', label: 'PR Count', format: 'number', align: 'right', sortable: true },
        { key: 'amount', label: 'Total PR Amount', format: 'currency', align: 'right', sortable: true },
        { key: 'actualCollection', label: 'Actual Collection', format: 'currency', align: 'right', sortable: true },
        { key: 'nonCashAdjustment', label: 'Non-Cash Adj.', format: 'currency', align: 'right', sortable: true },
      ];

      const rows: ReportRow[] = Array.from(groupMap.values()).map((g) => ({
        id: g.dealerId || g.dealerName,
        cells: {
          dealerName: g.dealerName,
          territoryName: g.territoryName,
          officerName: g.officerName,
          receiptCount: g.items.length,
          amount: roundMoney(g.items.reduce((s, x) => s + x.amount, 0)),
          actualCollection: roundMoney(g.items.reduce((s, x) => s + x.actualCollection, 0)),
          nonCashAdjustment: roundMoney(g.items.reduce((s, x) => s + x.nonCashAdjustment, 0)),
        },
        drillDown: g.dealerId
          ? { type: 'REPORT', targetReportKey: 'COLL_PR_LIST', filterPatch: { dealerIds: [g.dealerId] } }
          : undefined,
        childColumns: prDetailColumns,
        children: g.items.map((p) => ({
          id: p.id,
          cells: p,
          drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'PROVISIONAL_RECEIPT', sourceId: p.id, sourceNumber: p.prNumber },
        })),
      }));

      return {
        columns,
        rows,
        totals: {
          dealerName: `Grand Total (${rows.length} Dealers)`,
          receiptCount: normalizedPrs.length,
          amount: sumAmount,
          actualCollection: sumActual,
          nonCashAdjustment: sumNonCash,
        },
        kpis,
      };
    }

    // COLL_PR_SCHEMEWISE
    const schemeGroupMap = new Map<string, typeof normalizedPrs>();
    for (const p of normalizedPrs) {
      const list = schemeGroupMap.get(p.scheme) || [];
      list.push(p);
      schemeGroupMap.set(p.scheme, list);
    }

    const columns: ReportColumn[] = [
      { key: 'scheme', label: 'Scheme', format: 'badge', sortable: true },
      { key: 'receiptCount', label: 'PR Count', format: 'number', align: 'right', sortable: true },
      { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
      { key: 'totalAmount', label: 'Gross PR Amount', format: 'currency', align: 'right', sortable: true },
      { key: 'actualCollection', label: 'Actual Collection', format: 'currency', align: 'right', sortable: true },
      { key: 'nonCashAdjustment', label: 'Non-Cash Adj.', format: 'currency', align: 'right', sortable: true },
    ];

    const rows: ReportRow[] = Array.from(schemeGroupMap.entries()).map(([scheme, list]) => ({
      id: `SCH-${scheme}`,
      cells: {
        scheme,
        receiptCount: list.length,
        dealerCount: new Set(list.map((x) => x.dealerId)).size,
        totalAmount: roundMoney(list.reduce((s, x) => s + x.amount, 0)),
        actualCollection: roundMoney(list.reduce((s, x) => s + x.actualCollection, 0)),
        nonCashAdjustment: roundMoney(list.reduce((s, x) => s + x.nonCashAdjustment, 0)),
      },
      childColumns: prDetailColumns,
      children: list.map((p) => ({
        id: p.id,
        cells: p,
        drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'PROVISIONAL_RECEIPT', sourceId: p.id, sourceNumber: p.prNumber },
      })),
    }));

    return {
      columns,
      rows,
      totals: {
        scheme: `Grand Total (${rows.length} Schemes)`,
        receiptCount: normalizedPrs.length,
        totalAmount: sumAmount,
        actualCollection: sumActual,
        nonCashAdjustment: sumNonCash,
      },
      kpis,
      notes: [
        'Receipts without an explicit verified commercial scheme reference are reported strictly as "Unallocated" rather than inferred.',
      ],
    };
  }

  private async buildMissingPrReport(ctx: ScopedContext, filter: UniversalReportFilter): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    const prs = await this.prisma.provisionalReceipt.findMany({
      where: {
        ...compWhere,
        ...(ctx.fromDate || ctx.toDate
          ? {
              receiptDate: {
                ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
                ...(ctx.toDate ? { lte: ctx.toDate } : {}),
              },
            }
          : {}),
        ...(filter.prNumber ? { prNumber: { contains: filter.prNumber.trim(), mode: 'insensitive' } } : {}),
      },
      select: { prNumber: true, status: true },
      orderBy: { prNumber: 'asc' },
    });

    const analyzed = detectMissingPrNumbers(prs);
    const totalMissing = analyzed.reduce((s, x) => s + x.missingCount, 0);
    const totalCancelled = analyzed.reduce((s, x) => s + x.cancelledOrReversedCount, 0);

    const columns: ReportColumn[] = [
      { key: 'series', label: 'PR Series Prefix', sortable: true },
      { key: 'range', label: 'Serial Range', sortable: false },
      { key: 'issuedCount', label: 'Active Issued', format: 'number', align: 'right', sortable: true },
      { key: 'cancelledOrReversedCount', label: 'Cancelled / Reversed', format: 'number', align: 'right', sortable: true },
      { key: 'missingCount', label: 'Missing Gaps', format: 'number', align: 'right', sortable: true },
      { key: 'missingPreview', label: 'Missing PR Numbers (Unaccounted)', sortable: false },
      { key: 'cancelledPreview', label: 'Cancelled / Reversed PRs (Legitimately Unused)', sortable: false },
    ];

    const rows: ReportRow[] = analyzed.map((s) => ({
      id: `SERIES-${s.series}`,
      cells: {
        series: s.series,
        range: `${s.minNumber} → ${s.maxNumber}`,
        issuedCount: s.issuedCount,
        cancelledOrReversedCount: s.cancelledOrReversedCount,
        missingCount: s.missingCount,
        missingPreview:
          s.missingNumbers.length === 0
            ? 'No Gaps Detected'
            : s.missingNumbers.slice(0, 15).join(', ') +
              (s.missingNumbers.length > 15 ? ` (+${s.missingNumbers.length - 15} more)` : ''),
        cancelledPreview:
          s.cancelledNumbers.length === 0
            ? '—'
            : s.cancelledNumbers.slice(0, 10).join(', ') +
              (s.cancelledNumbers.length > 10 ? ` (+${s.cancelledNumbers.length - 10} more)` : ''),
      },
    }));

    return {
      columns,
      rows,
      totals: {
        series: `Total (${analyzed.length} Series)`,
        issuedCount: analyzed.reduce((s, x) => s + x.issuedCount, 0),
        cancelledOrReversedCount: totalCancelled,
        missingCount: totalMissing,
      },
      kpis: [
        { key: 'seriesCount', label: 'PR Series Audited', value: analyzed.length, formattedValue: String(analyzed.length), format: 'number', tone: 'primary' },
        { key: 'issued', label: 'Active PRs Issued', value: prs.length - totalCancelled, formattedValue: (prs.length - totalCancelled).toLocaleString(), format: 'number', tone: 'success' },
        { key: 'cancelled', label: 'Cancelled / Reversed', value: totalCancelled, formattedValue: totalCancelled.toLocaleString(), format: 'number', tone: 'neutral' },
        { key: 'missing', label: 'Missing PR Gaps', value: totalMissing, formattedValue: totalMissing.toLocaleString(), format: 'number', tone: totalMissing > 0 ? 'danger' : 'success' },
      ],
      notes: [
        'PR sequence gaps are evaluated per company and series prefix. Reversed/cancelled PRs are isolated separately from unaccounted missing numbers.',
      ],
    };
  }

  private async buildSchemeBookingSummaryReport(ctx: ScopedContext, filter: UniversalReportFilter): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    if (ctx.dealerIds.length === 0) return { columns: [], rows: [], totals: {}, kpis: [] };

    const orders = await this.prisma.salesOrder.findMany({
      where: {
        ...compWhere,
        dealerId: { in: ctx.dealerIds },
        status: { notIn: ['CANCELLED', 'REJECTED'] },
        ...(ctx.fromDate || ctx.toDate
          ? {
              orderDate: {
                ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
                ...(ctx.toDate ? { lte: ctx.toDate } : {}),
              },
            }
          : {}),
        OR: [
          { scheme: { schemeType: 'ADVANCE_BOOKING' } },
          { scheme: { shortCode: { equals: 'ABC', mode: 'insensitive' } } },
          { items: { some: { scheme: { schemeType: 'ADVANCE_BOOKING' } } } },
        ],
      },
      include: {
        scheme: { select: { shortCode: true, code: true, name: true } },
        salesInvoices: {
          where: { OR: [{ postingStatus: 'POSTED' }, { financialPostingStatus: 'POSTED' }] },
          select: { id: true, invoiceNumber: true, netAmount: true },
        },
      },
      orderBy: { orderDate: 'desc' },
    });

    const collections = await this.collectionMetrics.getDealerCollections({
      companyId: ctx.isAllCompanies ? undefined : ctx.companyId,
      dealerIds: Array.from(new Set(orders.map((o) => o.dealerId))),
      startDate: ctx.fromDate || undefined,
      endDate: ctx.toDate || undefined,
    });

    const groupMap = new Map<
      string,
      {
        scheme: string;
        dealerId: string;
        dealerName: string;
        territoryName: string;
        bookedAmount: number;
        utilizedAmount: number;
        receivedAmount: number;
        docs: string[];
      }
    >();

    for (const o of orders) {
      const sc = normalizeSchemeCode(o.scheme?.shortCode || o.scheme?.code || 'ABC') || 'ABC';
      if (filter.schemes?.length && !filter.schemes.map((s) => s.toUpperCase()).includes(sc)) continue;
      const dMeta = ctx.dealerMap.get(o.dealerId);
      const key = `${sc}::${o.dealerId}`;
      let g = groupMap.get(key);
      if (!g) {
        g = {
          scheme: sc,
          dealerId: o.dealerId,
          dealerName: dMeta?.name || 'Dealer',
          territoryName: dMeta?.territoryName || '—',
          bookedAmount: 0,
          utilizedAmount: 0,
          receivedAmount: roundMoney(collections.byDealerId.get(o.dealerId) || 0),
          docs: [],
        };
        groupMap.set(key, g);
      }
      g.bookedAmount = roundMoney(g.bookedAmount + Number(o.totalAmount || 0));
      const invTotal = (o.salesInvoices || []).reduce((s, inv) => s + Number(inv.netAmount || 0), 0);
      g.utilizedAmount = roundMoney(g.utilizedAmount + invTotal);
      g.docs.push(o.orderNumber);
    }

    const columns: ReportColumn[] = [
      { key: 'scheme', label: 'Booking Scheme', format: 'badge', sortable: true },
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'bookedAmount', label: 'Booked Amount', format: 'currency', align: 'right', sortable: true },
      { key: 'receivedAmount', label: 'Dealer Collection', format: 'currency', align: 'right', sortable: true },
      { key: 'utilizedAmount', label: 'Utilized / Dispatched', format: 'currency', align: 'right', sortable: true },
      { key: 'remainingAdvance', label: 'Remaining Booking', format: 'currency', align: 'right', sortable: true },
      { key: 'relatedDocs', label: 'Related Orders', sortable: false },
    ];

    const rows: ReportRow[] = Array.from(groupMap.values()).map((g) => {
      const remaining = roundMoney(Math.max(0, g.bookedAmount - g.utilizedAmount));
      return {
        id: `${g.scheme}-${g.dealerId}`,
        cells: {
          scheme: g.scheme,
          dealerName: g.dealerName,
          territoryName: g.territoryName,
          bookedAmount: g.bookedAmount,
          receivedAmount: g.receivedAmount,
          utilizedAmount: g.utilizedAmount,
          remainingAdvance: remaining,
          relatedDocs: g.docs.slice(0, 4).join(', ') + (g.docs.length > 4 ? ` (+${g.docs.length - 4})` : ''),
        },
        drillDown: { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [g.dealerId] } },
      };
    });

    const totBooked = roundMoney(rows.reduce((s, r) => s + Number(r.cells.bookedAmount || 0), 0));
    const totUtil = roundMoney(rows.reduce((s, r) => s + Number(r.cells.utilizedAmount || 0), 0));
    const totRem = roundMoney(rows.reduce((s, r) => s + Number(r.cells.remainingAdvance || 0), 0));

    return {
      columns,
      rows,
      totals: {
        scheme: `Grand Total (${rows.length})`,
        bookedAmount: totBooked,
        utilizedAmount: totUtil,
        remainingAdvance: totRem,
      },
      kpis: [
        { key: 'booked', label: 'Total Booked Amount', value: totBooked, formattedValue: fmtPKR(totBooked), format: 'currency', tone: 'primary' },
        { key: 'utilized', label: 'Utilized (Invoiced)', value: totUtil, formattedValue: fmtPKR(totUtil), format: 'currency', tone: 'success' },
        { key: 'remaining', label: 'Remaining Booking', value: totRem, formattedValue: fmtPKR(totRem), format: 'currency', tone: 'warning' },
      ],
    };
  }

  // =========================================================================
  // CATEGORY 2: SALES REPORTS (15)
  // =========================================================================

  private async buildSalesReports(
    ctx: ScopedContext,
    reportKey:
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
      | 'SALES_INVOICE_SCHEMEWISE',
    filter: UniversalReportFilter,
  ): Promise<RawReportResult> {
    const { invoices, returns } = await this.computeDealerFinancialRollup(ctx, filter);

    const schemeSet = filter.schemes?.length ? new Set(filter.schemes.map((s) => s.toUpperCase())) : null;
    const prodIdSet = filter.productIds?.length ? new Set(filter.productIds) : null;
    const catSet = filter.productCategories?.length ? new Set(filter.productCategories.map((c) => c.toLowerCase())) : null;
    const packSet = filter.packSizes?.length ? new Set(filter.packSizes.map((p) => p.toLowerCase())) : null;

    // Flatten posted invoice items with full enriched commercial & geographical attributes
    const flatLines: Array<{
      lineId: string;
      invoiceId: string;
      invoiceNumber: string;
      invoiceDate: string;
      monthKey: string;
      dealerId: string;
      dealerName: string;
      regionId: string;
      regionName: string;
      zoneId: string;
      zoneName: string;
      territoryId: string;
      territoryName: string;
      officerName: string;
      warehouseId: string;
      warehouseName: string;
      productId: string;
      productName: string;
      productCategory: string;
      packSize: string;
      batchNumber: string;
      scheme: string;
      pricingPhase: string;
      quantity: number;
      originalRate: number;
      discountAmount: number;
      netRate: number;
      grossAmount: number;
      netAmount: number;
      status: string;
      inventoryStatus: string;
    }> = [];

    for (const inv of invoices) {
      const dMeta = ctx.dealerMap.get(inv.dealerId);
      const legacyItems = extractLegacyItems(inv.notes);
      const rawCond = inv.commercialCondition && inv.commercialCondition.length <= 24 ? inv.commercialCondition.trim() : '';
      const invDateIso = inv.invoiceDate.toISOString();
      const monthKey = invDateIso.slice(0, 7);
      const whName = stripInternalEntityCode(inv.warehouse?.name) || 'Main Warehouse';
      const phaseLabel = (inv.pricingPhase || inv.salesOrder?.scheme?.schemeType || '').trim().toUpperCase() || 'UNSPECIFIED';

      for (let idx = 0; idx < (inv.items || []).length; idx++) {
        const it: any = inv.items[idx];
        const fp = it.finishedProduct;
        const soItem = inv.salesOrder?.items?.find((soi: any) => soi.finishedProductId === it.finishedProductId);
        const orderScheme = soItem?.scheme || inv.salesOrder?.scheme;
        const legacyIt = matchLegacyItem(legacyItems, it, idx);

        const schemeCode =
          normalizeSchemeCode(
            orderScheme?.shortCode ||
              orderScheme?.code ||
              orderScheme?.name ||
              legacyIt?.scheme ||
              rawCond ||
              inv.pricingPhase,
          ) || 'UNASSIGNED';

        const prodId = it.finishedProductId || it.id;
        const prodName = stripInternalEntityCode(it.productName || fp?.productName || 'Finished Product') || 'Finished Product';
        const prodCat = stripInternalEntityCode(fp?.category?.name || fp?.mType || fp?.productType) || 'Uncategorized';
        const pack = String(it.packing || fp?.packSize?.name || '—').trim() || '—';

        if (schemeSet && !schemeSet.has(schemeCode)) continue;
        if (prodIdSet && !prodIdSet.has(prodId)) continue;
        if (catSet && !catSet.has(prodCat.toLowerCase())) continue;
        if (packSet && !packSet.has(pack.toLowerCase())) continue;

        const qty = Number(it.quantity || 0);
        const origRate = Number(soItem?.baseRate || it.rate || 0);
        const gross = roundMoney(Number(it.grossAmount || qty * origRate));
        const disc = roundMoney(Math.abs(Number(it.discountAmount ?? soItem?.discountAmount ?? legacyIt?.discountAmount ?? 0)));
        const net = roundMoney(Number(it.netAmount || Math.max(0, gross - disc)));
        const netRate = qty > 0 ? roundMoney(net / qty) : origRate;

        flatLines.push({
          lineId: it.id,
          invoiceId: inv.id,
          invoiceNumber: inv.invoiceNumber,
          invoiceDate: invDateIso,
          monthKey,
          dealerId: inv.dealerId,
          dealerName: dMeta?.name || 'Dealer',
          regionId: dMeta?.regionId || 'UNASSIGNED',
          regionName: dMeta?.regionName || 'Unassigned Region',
          zoneId: dMeta?.zoneId || 'UNASSIGNED',
          zoneName: dMeta?.zoneName || 'Unassigned Zone',
          territoryId: dMeta?.territoryId || 'UNASSIGNED',
          territoryName: dMeta?.territoryName || 'Unassigned Territory',
          officerName: dMeta?.salesOfficerName || 'Unassigned',
          warehouseId: inv.warehouseId,
          warehouseName: whName,
          productId: prodId,
          productName: prodName,
          productCategory: prodCat,
          packSize: pack,
          batchNumber: it.batchNumber || it.batch?.batchNumber || inv.batchNumber || '—',
          scheme: schemeCode,
          pricingPhase: phaseLabel,
          quantity: qty,
          originalRate: origRate,
          discountAmount: disc,
          netRate,
          grossAmount: gross,
          netAmount: net,
          status: inv.financialPostingStatus === 'POSTED' ? 'POSTED' : inv.postingStatus,
          inventoryStatus: inv.inventoryPostingStatus || inv.postingStatus,
        });
      }
    }

    // Map returns by dealer, product, warehouse, scheme, and month
    const returnsByDealer = new Map<string, number>();
    const returnsByWh = new Map<string, number>();
    const returnsByProd = new Map<string, { qty: number; value: number }>();
    const returnsByScheme = new Map<string, number>();
    const returnsByMonth = new Map<string, number>();
    let totalReturnsValue = 0;

    for (const ret of returns) {
      const rNet = roundMoney(Math.abs(Number(ret.netAmount || 0)));
      const legacyRetItems = extractLegacyItems(ret.reason);
      const linkedScheme = normalizeSchemeCode(
        ret.salesInvoice?.salesOrder?.scheme?.shortCode || ret.salesInvoice?.salesOrder?.scheme?.code,
      );
      const mKey = ret.returnDate.toISOString().slice(0, 7);

      let matchedRetAmt = 0;
      for (let idx = 0; idx < (ret.items || []).length; idx++) {
        const it: any = ret.items[idx];
        const fp = it.finishedProduct;
        const legacyIt = matchLegacyItem(legacyRetItems, it, idx);
        const sc = normalizeSchemeCode(legacyIt?.scheme || linkedScheme) || 'UNASSIGNED';
        const prodId = it.finishedProductId || it.id;
        const prodCat = stripInternalEntityCode(fp?.category?.name || fp?.mType || fp?.productType) || 'Uncategorized';
        const pack = String(fp?.packSize?.name || '—').trim() || '—';

        if (schemeSet && !schemeSet.has(sc)) continue;
        if (prodIdSet && !prodIdSet.has(prodId)) continue;
        if (catSet && !catSet.has(prodCat.toLowerCase())) continue;
        if (packSet && !packSet.has(pack.toLowerCase())) continue;

        const itNet = roundMoney(Math.abs(Number(it.netAmount || 0)));
        const itQty = Number(it.quantity || 0);
        matchedRetAmt = roundMoney(matchedRetAmt + itNet);

        const pb = returnsByProd.get(prodId) || { qty: 0, value: 0 };
        pb.qty += itQty;
        pb.value = roundMoney(pb.value + itNet);
        returnsByProd.set(prodId, pb);
        returnsByScheme.set(sc, roundMoney((returnsByScheme.get(sc) || 0) + itNet));
      }

      if (!schemeSet && !prodIdSet && !catSet && !packSet) {
        matchedRetAmt = rNet;
      }

      if (matchedRetAmt > 0) {
        totalReturnsValue = roundMoney(totalReturnsValue + matchedRetAmt);
        returnsByDealer.set(ret.dealerId, roundMoney((returnsByDealer.get(ret.dealerId) || 0) + matchedRetAmt));
        returnsByWh.set(ret.warehouseId, roundMoney((returnsByWh.get(ret.warehouseId) || 0) + matchedRetAmt));
        returnsByMonth.set(mKey, roundMoney((returnsByMonth.get(mKey) || 0) + matchedRetAmt));
      }
    }

    const totalGross = roundMoney(flatLines.reduce((s, l) => s + l.grossAmount, 0));
    const totalDisc = roundMoney(flatLines.reduce((s, l) => s + l.discountAmount, 0));
    const totalInvoicedNet = roundMoney(flatLines.reduce((s, l) => s + l.netAmount, 0));
    const totalNetSales = roundMoney(totalInvoicedNet - totalReturnsValue);
    const totalQty = flatLines.reduce((s, l) => s + l.quantity, 0);
    const uniqueInvCount = new Set(flatLines.map((l) => l.invoiceId)).size;

    const baseKpis: ReportKpi[] = [
      { key: 'gross', label: 'Gross Sales', value: totalGross, formattedValue: fmtPKR(totalGross), format: 'currency', tone: 'neutral' },
      { key: 'disc', label: 'Discounts', value: totalDisc, formattedValue: fmtPKR(totalDisc), format: 'currency', tone: 'neutral' },
      { key: 'ret', label: 'Sales Returns', value: totalReturnsValue, formattedValue: fmtPKR(totalReturnsValue), format: 'currency', tone: 'warning' },
      { key: 'net', label: 'Net Posted Sales', value: totalNetSales, formattedValue: fmtPKR(totalNetSales), format: 'currency', tone: 'primary' },
      { key: 'qty', label: 'Dispatched Qty', value: totalQty, formattedValue: `${totalQty.toLocaleString()} packs`, format: 'number', tone: 'success' },
    ];

    const detailedLineCols: ReportColumn[] = [
      { key: 'invoiceNumber', label: 'Invoice #', sortable: true },
      { key: 'invoiceDate', label: 'Date', format: 'date', sortable: true },
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'officerName', label: 'Sales Officer', sortable: true },
      { key: 'productName', label: 'Product', sortable: true },
      { key: 'productCategory', label: 'Category', sortable: true, defaultHidden: true },
      { key: 'packSize', label: 'Pack', sortable: true },
      { key: 'batchNumber', label: 'Batch #', sortable: true },
      { key: 'warehouseName', label: 'Warehouse', sortable: true },
      { key: 'scheme', label: 'Scheme', format: 'badge', align: 'center', sortable: true },
      { key: 'quantity', label: 'Qty', format: 'number', align: 'right', sortable: true },
      { key: 'originalRate', label: 'Orig. Rate', format: 'currency', align: 'right', sortable: true },
      { key: 'discountAmount', label: 'Discount', format: 'currency', align: 'right', sortable: true },
      { key: 'netRate', label: 'Net Rate', format: 'currency', align: 'right', sortable: true },
      { key: 'grossAmount', label: 'Gross', format: 'currency', align: 'right', sortable: true },
      { key: 'netAmount', label: 'Net Amount', format: 'currency', align: 'right', sortable: true },
      { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
    ];

    // 1. SALES_SUMMARY (Monthly summary)
    if (reportKey === 'SALES_SUMMARY') {
      const mMap = new Map<string, { period: string; invoices: Set<string>; qty: number; gross: number; disc: number; invoicedNet: number }>();
      for (const l of flatLines) {
        let g = mMap.get(l.monthKey);
        if (!g) {
          g = { period: l.monthKey, invoices: new Set(), qty: 0, gross: 0, disc: 0, invoicedNet: 0 };
          mMap.set(l.monthKey, g);
        }
        g.invoices.add(l.invoiceId);
        g.qty += l.quantity;
        g.gross = roundMoney(g.gross + l.grossAmount);
        g.disc = roundMoney(g.disc + l.discountAmount);
        g.invoicedNet = roundMoney(g.invoicedNet + l.netAmount);
      }
      for (const mKey of returnsByMonth.keys()) {
        if (!mMap.has(mKey)) mMap.set(mKey, { period: mKey, invoices: new Set(), qty: 0, gross: 0, disc: 0, invoicedNet: 0 });
      }
      const columns: ReportColumn[] = [
        { key: 'period', label: 'Month / Period', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Quantity', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'salesReturns', label: 'Returns', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
      ];
      const rows: ReportRow[] = Array.from(mMap.values()).map((g) => {
        const retVal = roundMoney(returnsByMonth.get(g.period) || 0);
        return {
          id: g.period,
          cells: {
            period: g.period,
            invoiceCount: g.invoices.size,
            quantity: g.qty,
            grossSales: g.gross,
            discountAmount: g.disc,
            salesReturns: retVal,
            netSales: roundMoney(g.invoicedNet - retVal),
          },
          drillDown: { type: 'REPORT', targetReportKey: 'SALES_INVOICE_LIST' },
        };
      });
      return {
        columns,
        rows,
        totals: { period: 'GRAND TOTAL', invoiceCount: uniqueInvCount, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, salesReturns: totalReturnsValue, netSales: totalNetSales },
        kpis: baseKpis,
      };
    }

    // 2. SALES_SUMMARY_WAREHOUSE
    if (reportKey === 'SALES_SUMMARY_WAREHOUSE') {
      const whMap = new Map<string, { warehouseId: string; warehouseName: string; invoices: Set<string>; qty: number; gross: number; disc: number; invoicedNet: number }>();
      for (const l of flatLines) {
        let g = whMap.get(l.warehouseId);
        if (!g) {
          g = { warehouseId: l.warehouseId, warehouseName: l.warehouseName, invoices: new Set(), qty: 0, gross: 0, disc: 0, invoicedNet: 0 };
          whMap.set(l.warehouseId, g);
        }
        g.invoices.add(l.invoiceId);
        g.qty += l.quantity;
        g.gross = roundMoney(g.gross + l.grossAmount);
        g.disc = roundMoney(g.disc + l.discountAmount);
        g.invoicedNet = roundMoney(g.invoicedNet + l.netAmount);
      }
      const columns: ReportColumn[] = [
        { key: 'warehouseName', label: 'Warehouse', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Quantity', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'salesReturns', label: 'Returns', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
      ];
      const rows: ReportRow[] = Array.from(whMap.values()).map((g) => {
        const retVal = roundMoney(returnsByWh.get(g.warehouseId) || 0);
        return {
          id: g.warehouseId,
          cells: {
            warehouseName: g.warehouseName,
            invoiceCount: g.invoices.size,
            quantity: g.qty,
            grossSales: g.gross,
            discountAmount: g.disc,
            salesReturns: retVal,
            netSales: roundMoney(g.invoicedNet - retVal),
          },
          drillDown: { type: 'REPORT', targetReportKey: 'SALES_INVOICE_DETAIL_WAREHOUSE', filterPatch: { warehouseIds: [g.warehouseId] } },
        };
      });
      return {
        columns,
        rows,
        totals: { warehouseName: 'GRAND TOTAL', invoiceCount: uniqueInvCount, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, salesReturns: totalReturnsValue, netSales: totalNetSales },
        kpis: baseKpis,
      };
    }

    // 3. SALES_SUMMARY_PHASEWISE
    if (reportKey === 'SALES_SUMMARY_PHASEWISE') {
      const pMap = new Map<string, { phase: string; invoices: Set<string>; dealers: Set<string>; qty: number; gross: number; disc: number; net: number }>();
      for (const l of flatLines) {
        let g = pMap.get(l.pricingPhase);
        if (!g) {
          g = { phase: l.pricingPhase, invoices: new Set(), dealers: new Set(), qty: 0, gross: 0, disc: 0, net: 0 };
          pMap.set(l.pricingPhase, g);
        }
        g.invoices.add(l.invoiceId);
        g.dealers.add(l.dealerId);
        g.qty += l.quantity;
        g.gross = roundMoney(g.gross + l.grossAmount);
        g.disc = roundMoney(g.disc + l.discountAmount);
        g.net = roundMoney(g.net + l.netAmount);
      }
      const columns: ReportColumn[] = [
        { key: 'phase', label: 'Configured Pricing Phase', format: 'badge', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Quantity', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Invoiced Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'sharePercent', label: 'Share %', format: 'percent', align: 'right', sortable: true },
      ];
      const rows: ReportRow[] = Array.from(pMap.values()).map((g) => ({
        id: g.phase,
        cells: {
          phase: g.phase,
          invoiceCount: g.invoices.size,
          dealerCount: g.dealers.size,
          quantity: g.qty,
          grossSales: g.gross,
          discountAmount: g.disc,
          netSales: g.net,
          sharePercent: totalInvoicedNet > 0 ? roundMoney((g.net / totalInvoicedNet) * 100) : 0,
        },
      }));
      return {
        columns,
        rows,
        totals: { phase: 'GRAND TOTAL', invoiceCount: uniqueInvCount, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, netSales: totalInvoicedNet, sharePercent: 100 },
        kpis: baseKpis,
        notes: [
          'Grouped strictly by existing SalesInvoice.pricingPhase / PricingScheme.schemeType values stored in the database. Configure custom seasonal phases in Commercial Pricing to further segment future invoices.',
        ],
      };
    }

    // 4. SALES_SUMMARY_AREAWISE (Region -> Zone -> Territory -> Dealer drill-down!)
    if (reportKey === 'SALES_SUMMARY_AREAWISE') {
      const lvl = ctx.drillLevel;
      const gMap = new Map<string, { id: string; name: string; parent: string; dealers: Set<string>; invoices: Set<string>; qty: number; gross: number; disc: number; invoicedNet: number; returns: number }>();

      for (const d of ctx.dealers) {
        const key = lvl === 'REGION' ? d.regionId || 'UNASSIGNED' : lvl === 'ZONE' ? d.zoneId || 'UNASSIGNED' : lvl === 'TERRITORY' ? d.territoryId || 'UNASSIGNED' : d.id;
        const name = lvl === 'REGION' ? d.regionName : lvl === 'ZONE' ? d.zoneName : lvl === 'TERRITORY' ? d.territoryName : d.name;
        const parent = lvl === 'REGION' ? d.province : lvl === 'ZONE' ? d.regionName : lvl === 'TERRITORY' ? d.zoneName : d.territoryName;
        let b = gMap.get(key);
        if (!b) {
          b = { id: key, name, parent, dealers: new Set(), invoices: new Set(), qty: 0, gross: 0, disc: 0, invoicedNet: 0, returns: 0 };
          gMap.set(key, b);
        }
        b.dealers.add(d.id);
        b.returns = roundMoney(b.returns + (returnsByDealer.get(d.id) || 0));
      }

      for (const l of flatLines) {
        const key = lvl === 'REGION' ? l.regionId : lvl === 'ZONE' ? l.zoneId : lvl === 'TERRITORY' ? l.territoryId : l.dealerId;
        const b = gMap.get(key);
        if (!b) continue;
        b.invoices.add(l.invoiceId);
        b.qty += l.quantity;
        b.gross = roundMoney(b.gross + l.grossAmount);
        b.disc = roundMoney(b.disc + l.discountAmount);
        b.invoicedNet = roundMoney(b.invoicedNet + l.netAmount);
      }

      const areaLabel = lvl === 'REGION' ? 'Region' : lvl === 'ZONE' ? 'Zone' : lvl === 'TERRITORY' ? 'Territory' : 'Dealer';
      const columns: ReportColumn[] = [
        { key: 'areaName', label: areaLabel, sortable: true },
        { key: 'parentArea', label: 'Parent Scope', sortable: true },
        { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Quantity', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'salesReturns', label: 'Returns', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
      ];

      const rows: ReportRow[] = Array.from(gMap.values()).map((b) => ({
        id: b.id,
        cells: {
          areaName: b.name,
          parentArea: b.parent,
          dealerCount: b.dealers.size,
          invoiceCount: b.invoices.size,
          quantity: b.qty,
          grossSales: b.gross,
          discountAmount: b.disc,
          salesReturns: b.returns,
          netSales: roundMoney(b.invoicedNet - b.returns),
        },
        drillDown:
          b.id !== 'UNASSIGNED'
            ? lvl === 'DEALER'
              ? { type: 'REPORT', targetReportKey: 'SALES_INVOICE_LIST', filterPatch: { dealerIds: [b.id] } }
              : { type: 'GEO_SCOPE', geoLevel: lvl, geoId: b.id, geoName: b.name }
            : undefined,
      }));

      return {
        columns,
        rows,
        totals: { areaName: `GRAND TOTAL (${rows.length} ${areaLabel}s)`, dealerCount: ctx.dealers.length, invoiceCount: uniqueInvCount, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, salesReturns: totalReturnsValue, netSales: totalNetSales },
        kpis: baseKpis,
      };
    }

    // 5. SALES_PRODUCTWISE
    if (reportKey === 'SALES_PRODUCTWISE') {
      const pMap = new Map<string, { productId: string; productName: string; category: string; packSize: string; qty: number; gross: number; disc: number; invoicedNet: number; lines: typeof flatLines }>();
      for (const l of flatLines) {
        let b = pMap.get(l.productId);
        if (!b) {
          b = { productId: l.productId, productName: l.productName, category: l.productCategory, packSize: l.packSize, qty: 0, gross: 0, disc: 0, invoicedNet: 0, lines: [] };
          pMap.set(l.productId, b);
        }
        b.qty += l.quantity;
        b.gross = roundMoney(b.gross + l.grossAmount);
        b.disc = roundMoney(b.disc + l.discountAmount);
        b.invoicedNet = roundMoney(b.invoicedNet + l.netAmount);
        b.lines.push(l);
      }

      const columns: ReportColumn[] = [
        { key: 'productName', label: 'Product Name', sortable: true },
        { key: 'category', label: 'Category', sortable: true },
        { key: 'packSize', label: 'Pack Size', sortable: true },
        { key: 'quantity', label: 'Qty Sold', format: 'number', align: 'right', sortable: true },
        { key: 'returnQty', label: 'Return Qty', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'returnValue', label: 'Return Value', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'sharePercent', label: 'Share %', format: 'percent', align: 'right', sortable: true },
      ];

      const rows: ReportRow[] = Array.from(pMap.values()).map((b) => {
        const ret = returnsByProd.get(b.productId) || { qty: 0, value: 0 };
        const netSales = roundMoney(b.invoicedNet - ret.value);
        return {
          id: b.productId,
          cells: {
            productName: b.productName,
            category: b.category,
            packSize: b.packSize,
            quantity: b.qty,
            returnQty: ret.qty,
            grossSales: b.gross,
            discountAmount: b.disc,
            returnValue: ret.value,
            netSales,
            sharePercent: totalNetSales > 0 ? roundMoney((netSales / totalNetSales) * 100) : 0,
          },
          drillDown: { type: 'REPORT', targetReportKey: 'SALES_INVOICE_DETAIL', filterPatch: { productIds: [b.productId] } },
          childColumns: detailedLineCols,
          children: b.lines.map((l) => ({
            id: l.lineId,
            cells: l,
            drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
          })),
        };
      });

      return {
        columns,
        rows,
        totals: { productName: `GRAND TOTAL (${rows.length} Products)`, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, returnValue: totalReturnsValue, netSales: totalNetSales, sharePercent: 100 },
        kpis: baseKpis,
      };
    }

    // 6. SALES_PARTYWISE
    if (reportKey === 'SALES_PARTYWISE') {
      const dMap = new Map<string, { dealer: ScopedDealerRecord; invoices: Set<string>; qty: number; gross: number; disc: number; invoicedNet: number; lines: typeof flatLines }>();
      for (const l of flatLines) {
        const dMeta = ctx.dealerMap.get(l.dealerId);
        if (!dMeta) continue;
        let b = dMap.get(l.dealerId);
        if (!b) {
          b = { dealer: dMeta, invoices: new Set(), qty: 0, gross: 0, disc: 0, invoicedNet: 0, lines: [] };
          dMap.set(l.dealerId, b);
        }
        b.invoices.add(l.invoiceId);
        b.qty += l.quantity;
        b.gross = roundMoney(b.gross + l.grossAmount);
        b.disc = roundMoney(b.disc + l.discountAmount);
        b.invoicedNet = roundMoney(b.invoicedNet + l.netAmount);
        b.lines.push(l);
      }

      const columns: ReportColumn[] = [
        { key: 'dealerName', label: 'Dealer', sortable: true },
        { key: 'territoryName', label: 'Territory', sortable: true },
        { key: 'officerName', label: 'Sales Officer', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Qty', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'salesReturns', label: 'Returns', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
      ];

      const rows: ReportRow[] = Array.from(dMap.values()).map((b) => {
        const retVal = roundMoney(returnsByDealer.get(b.dealer.id) || 0);
        return {
          id: b.dealer.id,
          cells: {
            dealerName: b.dealer.name,
            territoryName: b.dealer.territoryName,
            officerName: b.dealer.salesOfficerName,
            invoiceCount: b.invoices.size,
            quantity: b.qty,
            grossSales: b.gross,
            discountAmount: b.disc,
            salesReturns: retVal,
            netSales: roundMoney(b.invoicedNet - retVal),
          },
          drillDown: { type: 'REPORT', targetReportKey: 'SALES_INVOICE_LIST', filterPatch: { dealerIds: [b.dealer.id] } },
          childColumns: detailedLineCols,
          children: b.lines.map((l) => ({
            id: l.lineId,
            cells: l,
            drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
          })),
        };
      });

      return {
        columns,
        rows,
        totals: { dealerName: `GRAND TOTAL (${rows.length} Dealers)`, invoiceCount: uniqueInvCount, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, salesReturns: totalReturnsValue, netSales: totalNetSales },
        kpis: baseKpis,
      };
    }

    // 7. SALES_SCHEMEWISE
    if (reportKey === 'SALES_SCHEMEWISE') {
      const sMap = new Map<string, { scheme: string; dealers: Set<string>; invoices: Set<string>; qty: number; gross: number; disc: number; invoicedNet: number; lines: typeof flatLines }>();
      for (const l of flatLines) {
        let b = sMap.get(l.scheme);
        if (!b) {
          b = { scheme: l.scheme, dealers: new Set(), invoices: new Set(), qty: 0, gross: 0, disc: 0, invoicedNet: 0, lines: [] };
          sMap.set(l.scheme, b);
        }
        b.dealers.add(l.dealerId);
        b.invoices.add(l.invoiceId);
        b.qty += l.quantity;
        b.gross = roundMoney(b.gross + l.grossAmount);
        b.disc = roundMoney(b.disc + l.discountAmount);
        b.invoicedNet = roundMoney(b.invoicedNet + l.netAmount);
        b.lines.push(l);
      }

      const columns: ReportColumn[] = [
        { key: 'scheme', label: 'Scheme', format: 'badge', sortable: true },
        { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Qty', format: 'number', align: 'right', sortable: true },
        { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discounts', format: 'currency', align: 'right', sortable: true },
        { key: 'salesReturns', label: 'Returns', format: 'currency', align: 'right', sortable: true },
        { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'sharePercent', label: 'Share %', format: 'percent', align: 'right', sortable: true },
      ];

      const rows: ReportRow[] = Array.from(sMap.values()).map((b) => {
        const retVal = roundMoney(returnsByScheme.get(b.scheme) || 0);
        const netSales = roundMoney(b.invoicedNet - retVal);
        return {
          id: b.scheme,
          cells: {
            scheme: b.scheme,
            dealerCount: b.dealers.size,
            invoiceCount: b.invoices.size,
            quantity: b.qty,
            grossSales: b.gross,
            discountAmount: b.disc,
            salesReturns: retVal,
            netSales,
            sharePercent: totalNetSales > 0 ? roundMoney((netSales / totalNetSales) * 100) : 0,
          },
          drillDown: { type: 'REPORT', targetReportKey: 'SALES_INVOICE_SCHEMEWISE', filterPatch: { schemes: [b.scheme] } },
          childColumns: detailedLineCols,
          children: b.lines.map((l) => ({
            id: l.lineId,
            cells: l,
            drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
          })),
        };
      });

      return {
        columns,
        rows,
        totals: { scheme: `GRAND TOTAL (${rows.length} Schemes)`, invoiceCount: uniqueInvCount, quantity: totalQty, grossSales: totalGross, discountAmount: totalDisc, salesReturns: totalReturnsValue, netSales: totalNetSales, sharePercent: 100 },
        kpis: baseKpis,
      };
    }

    // 8. SALES_PRODUCT_DELIVERY_DETAILED
    if (reportKey === 'SALES_PRODUCT_DELIVERY_DETAILED') {
      const cols: ReportColumn[] = [
        { key: 'invoiceNumber', label: 'Invoice #', sortable: true },
        { key: 'invoiceDate', label: 'Dispatch Date', format: 'date', sortable: true },
        { key: 'dealerName', label: 'Dealer', sortable: true },
        { key: 'regionName', label: 'Region', sortable: true },
        { key: 'zoneName', label: 'Zone', sortable: true },
        { key: 'territoryName', label: 'Territory', sortable: true },
        { key: 'officerName', label: 'Sales Officer', sortable: true },
        { key: 'warehouseName', label: 'Warehouse', sortable: true },
        { key: 'productName', label: 'Product', sortable: true },
        { key: 'packSize', label: 'Pack', sortable: true },
        { key: 'batchNumber', label: 'Batch #', sortable: true },
        { key: 'quantity', label: 'Dispatched Qty', format: 'number', align: 'right', sortable: true },
        { key: 'netAmount', label: 'Net Value', format: 'currency', align: 'right', sortable: true },
        { key: 'inventoryStatus', label: 'Delivery Status', format: 'badge', align: 'center', sortable: true },
      ];
      const rows: ReportRow[] = flatLines.map((l) => ({
        id: l.lineId,
        cells: l,
        drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
      }));
      return {
        columns: cols,
        rows,
        totals: { invoiceNumber: `Total (${rows.length} Lines)`, quantity: totalQty, netAmount: totalInvoicedNet },
        kpis: baseKpis,
      };
    }

    // 9. SALES_INVOICE_LIST
    if (reportKey === 'SALES_INVOICE_LIST') {
      const invMap = new Map<string, { invoiceId: string; invoiceNumber: string; invoiceDate: string; dealerName: string; territoryName: string; officerName: string; warehouseName: string; schemes: Set<string>; qty: number; grossAmount: number; discountAmount: number; netAmount: number; status: string }>();
      for (const l of flatLines) {
        let g = invMap.get(l.invoiceId);
        if (!g) {
          g = {
            invoiceId: l.invoiceId,
            invoiceNumber: l.invoiceNumber,
            invoiceDate: l.invoiceDate,
            dealerName: l.dealerName,
            territoryName: l.territoryName,
            officerName: l.officerName,
            warehouseName: l.warehouseName,
            schemes: new Set(),
            qty: 0,
            grossAmount: 0,
            discountAmount: 0,
            netAmount: 0,
            status: l.status,
          };
          invMap.set(l.invoiceId, g);
        }
        g.schemes.add(l.scheme);
        g.qty += l.quantity;
        g.grossAmount = roundMoney(g.grossAmount + l.grossAmount);
        g.discountAmount = roundMoney(g.discountAmount + l.discountAmount);
        g.netAmount = roundMoney(g.netAmount + l.netAmount);
      }

      const cols: ReportColumn[] = [
        { key: 'invoiceNumber', label: 'Invoice #', sortable: true },
        { key: 'invoiceDate', label: 'Date', format: 'date', sortable: true },
        { key: 'dealerName', label: 'Dealer', sortable: true },
        { key: 'territoryName', label: 'Territory', sortable: true },
        { key: 'officerName', label: 'Sales Officer', sortable: true },
        { key: 'warehouseName', label: 'Warehouse', sortable: true },
        { key: 'scheme', label: 'Scheme', format: 'badge', align: 'center', sortable: true },
        { key: 'qty', label: 'Total Qty', format: 'number', align: 'right', sortable: true },
        { key: 'grossAmount', label: 'Gross', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discount', format: 'currency', align: 'right', sortable: true },
        { key: 'netAmount', label: 'Net Amount', format: 'currency', align: 'right', sortable: true },
        { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
      ];

      const rows: ReportRow[] = Array.from(invMap.values()).map((g) => ({
        id: g.invoiceId,
        cells: { ...g, scheme: Array.from(g.schemes).join(', ') },
        drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: g.invoiceId, sourceNumber: g.invoiceNumber },
      }));

      return {
        columns: cols,
        rows,
        totals: { invoiceNumber: `Total (${rows.length} Invoices)`, qty: totalQty, grossAmount: totalGross, discountAmount: totalDisc, netAmount: totalInvoicedNet },
        kpis: baseKpis,
      };
    }

    // 10. SALES_INVOICE_DETAIL
    if (reportKey === 'SALES_INVOICE_DETAIL') {
      const rows: ReportRow[] = flatLines.map((l) => ({
        id: l.lineId,
        cells: l,
        drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
      }));
      return {
        columns: detailedLineCols,
        rows,
        totals: { invoiceNumber: `Total (${rows.length} Lines)`, quantity: totalQty, discountAmount: totalDisc, grossAmount: totalGross, netAmount: totalInvoicedNet },
        kpis: baseKpis,
      };
    }

    // 11. SALES_INVOICE_DETAIL_WAREHOUSE
    if (reportKey === 'SALES_INVOICE_DETAIL_WAREHOUSE') {
      const whMap = new Map<string, { warehouseId: string; warehouseName: string; lines: typeof flatLines }>();
      for (const l of flatLines) {
        let g = whMap.get(l.warehouseId);
        if (!g) {
          g = { warehouseId: l.warehouseId, warehouseName: l.warehouseName, lines: [] };
          whMap.set(l.warehouseId, g);
        }
        g.lines.push(l);
      }
      const cols: ReportColumn[] = [
        { key: 'warehouseName', label: 'Warehouse', sortable: true },
        { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
        { key: 'lineCount', label: 'Line Items', format: 'number', align: 'right', sortable: true },
        { key: 'quantity', label: 'Total Qty', format: 'number', align: 'right', sortable: true },
        { key: 'grossAmount', label: 'Gross', format: 'currency', align: 'right', sortable: true },
        { key: 'discountAmount', label: 'Discount', format: 'currency', align: 'right', sortable: true },
        { key: 'netAmount', label: 'Net Amount', format: 'currency', align: 'right', sortable: true },
      ];
      const rows: ReportRow[] = Array.from(whMap.values()).map((g) => ({
        id: g.warehouseId,
        cells: {
          warehouseName: g.warehouseName,
          invoiceCount: new Set(g.lines.map((x) => x.invoiceId)).size,
          lineCount: g.lines.length,
          quantity: g.lines.reduce((s, x) => s + x.quantity, 0),
          grossAmount: roundMoney(g.lines.reduce((s, x) => s + x.grossAmount, 0)),
          discountAmount: roundMoney(g.lines.reduce((s, x) => s + x.discountAmount, 0)),
          netAmount: roundMoney(g.lines.reduce((s, x) => s + x.netAmount, 0)),
        },
        childColumns: detailedLineCols,
        children: g.lines.map((l) => ({
          id: l.lineId,
          cells: l,
          drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
        })),
      }));
      return {
        columns: cols,
        rows,
        totals: { warehouseName: `GRAND TOTAL (${rows.length} Warehouses)`, invoiceCount: uniqueInvCount, lineCount: flatLines.length, quantity: totalQty, grossAmount: totalGross, discountAmount: totalDisc, netAmount: totalInvoicedNet },
        kpis: baseKpis,
      };
    }

    // 12. SALES_INVOICE_SCHEMEWISE
    const scMap = new Map<string, { scheme: string; lines: typeof flatLines }>();
    for (const l of flatLines) {
      let g = scMap.get(l.scheme);
      if (!g) {
        g = { scheme: l.scheme, lines: [] };
        scMap.set(l.scheme, g);
      }
      g.lines.push(l);
    }
    const cols: ReportColumn[] = [
      { key: 'scheme', label: 'Scheme', format: 'badge', sortable: true },
      { key: 'invoiceCount', label: 'Invoices', format: 'number', align: 'right', sortable: true },
      { key: 'lineCount', label: 'Lines', format: 'number', align: 'right', sortable: true },
      { key: 'quantity', label: 'Qty', format: 'number', align: 'right', sortable: true },
      { key: 'grossAmount', label: 'Gross', format: 'currency', align: 'right', sortable: true },
      { key: 'discountAmount', label: 'Discount', format: 'currency', align: 'right', sortable: true },
      { key: 'netAmount', label: 'Net Amount', format: 'currency', align: 'right', sortable: true },
    ];
    const rows: ReportRow[] = Array.from(scMap.values()).map((g) => ({
      id: g.scheme,
      cells: {
        scheme: g.scheme,
        invoiceCount: new Set(g.lines.map((x) => x.invoiceId)).size,
        lineCount: g.lines.length,
        quantity: g.lines.reduce((s, x) => s + x.quantity, 0),
        grossAmount: roundMoney(g.lines.reduce((s, x) => s + x.grossAmount, 0)),
        discountAmount: roundMoney(g.lines.reduce((s, x) => s + x.discountAmount, 0)),
        netAmount: roundMoney(g.lines.reduce((s, x) => s + x.netAmount, 0)),
      },
      childColumns: detailedLineCols,
      children: g.lines.map((l) => ({
        id: l.lineId,
        cells: l,
        drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_INVOICE', sourceId: l.invoiceId, sourceNumber: l.invoiceNumber },
      })),
    }));
    return {
      columns: cols,
      rows,
      totals: { scheme: `GRAND TOTAL (${rows.length} Schemes)`, invoiceCount: uniqueInvCount, lineCount: flatLines.length, quantity: totalQty, grossAmount: totalGross, discountAmount: totalDisc, netAmount: totalInvoicedNet },
      kpis: baseKpis,
    };
  }

  private async buildSalesReturnsReport(ctx: ScopedContext, filter: UniversalReportFilter): Promise<RawReportResult> {
    const { returns } = await this.computeDealerFinancialRollup(ctx, filter);
    const cols: ReportColumn[] = [
      { key: 'voucherNumber', label: 'Return #', sortable: true },
      { key: 'returnDate', label: 'Return Date', format: 'date', sortable: true },
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'warehouseName', label: 'Warehouse', sortable: true },
      { key: 'originalInvoice', label: 'Orig. Invoice', sortable: true },
      { key: 'quantity', label: 'Return Qty', format: 'number', align: 'right', sortable: true },
      { key: 'grossBeforeComm', label: 'Gross Value', format: 'currency', align: 'right', sortable: true },
      { key: 'commissionPercent', label: 'Comm. %', format: 'percent', align: 'right', sortable: true },
      { key: 'commissionDeducted', label: 'Comm. Deducted', format: 'currency', align: 'right', sortable: true },
      { key: 'netAmount', label: 'Net Credit', format: 'currency', align: 'right', sortable: true },
      { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
    ];

    let sumQty = 0;
    let sumGross = 0;
    let sumComm = 0;
    let sumNet = 0;

    const rows: ReportRow[] = returns.map((ret: any) => {
      const dMeta = ctx.dealerMap.get(ret.dealerId);
      const qty = (ret.items || []).reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
      const net = roundMoney(Math.abs(Number(ret.netAmount || 0)));
      const commMatch = String(ret.reason || '').match(
        /Return\s+Commission\s*:\s*([\d.]+)\s*%(?:\s*\(\s*-?\s*(?:PKR|Rs\.?)?\s*([\d,]+(?:\.\d+)?)\s*\))?/i,
      );
      const commPct = commMatch && commMatch[1] ? Number(commMatch[1]) : 0;
      const commDed =
        commMatch && commMatch[2]
          ? roundMoney(Number(commMatch[2].replace(/,/g, '')))
          : commPct > 0 && commPct < 100
            ? roundMoney(net / (1 - commPct / 100) - net)
            : 0;
      const gross = roundMoney(net + commDed);

      sumQty += qty;
      sumGross = roundMoney(sumGross + gross);
      sumComm = roundMoney(sumComm + commDed);
      sumNet = roundMoney(sumNet + net);

      return {
        id: ret.id,
        cells: {
          voucherNumber: ret.voucherNumber,
          returnDate: ret.returnDate.toISOString(),
          dealerName: dMeta?.name || 'Dealer',
          territoryName: dMeta?.territoryName || '—',
          warehouseName: stripInternalEntityCode(ret.warehouse?.name) || 'Main Warehouse',
          originalInvoice: ret.salesInvoice?.invoiceNumber || '—',
          quantity: qty,
          grossBeforeComm: gross,
          commissionPercent: commPct,
          commissionDeducted: commDed,
          netAmount: net,
          status: ret.financialPostingStatus === 'POSTED' ? 'POSTED' : ret.postingStatus,
        },
        drillDown: { type: 'SOURCE_DOCUMENT', sourceType: 'SALES_RETURN', sourceId: ret.id, sourceNumber: ret.voucherNumber },
      };
    });

    return {
      columns: cols,
      rows,
      totals: { voucherNumber: `Total (${rows.length} Returns)`, quantity: sumQty, grossBeforeComm: sumGross, commissionDeducted: sumComm, netAmount: sumNet },
      kpis: [
        { key: 'cnt', label: 'Return Vouchers', value: rows.length, formattedValue: rows.length.toLocaleString(), format: 'number', tone: 'primary' },
        { key: 'qty', label: 'Returned Packs', value: sumQty, formattedValue: sumQty.toLocaleString(), format: 'number', tone: 'neutral' },
        { key: 'comm', label: 'Commission Deducted', value: sumComm, formattedValue: fmtPKR(sumComm), format: 'currency', tone: 'warning' },
        { key: 'net', label: 'Net Return Credit', value: sumNet, formattedValue: fmtPKR(sumNet), format: 'currency', tone: 'success' },
      ],
    };
  }

  private async buildRateAdjustmentsReports(
    ctx: ScopedContext,
    reportKey: 'SALES_RATE_ADJUSTMENTS' | 'SALES_RATE_ADJUSTMENTS_PARTYWISE',
    _filter: UniversalReportFilter,
  ): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    if (ctx.dealerIds.length === 0) return { columns: [], rows: [], totals: {}, kpis: [] };

    const dateWhere =
      ctx.fromDate || ctx.toDate
        ? {
            entryDate: {
              ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
              ...(ctx.toDate ? { lte: ctx.toDate } : {}),
            },
          }
        : {};

    const [adjEntries, overriddenOrderItems] = await Promise.all([
      this.prisma.dealerLedgerEntry.findMany({
        where: {
          ...compWhere,
          dealerId: { in: ctx.dealerIds },
          ...dateWhere,
          OR: [
            { entryType: { in: ['RATE_ADJUSTMENT', 'PRICE_ADJUSTMENT', 'DEBIT_NOTE', 'RATE_DIFF'] } },
            { description: { contains: 'rate adjust', mode: 'insensitive' } },
          ],
        },
        orderBy: { entryDate: 'desc' },
      }),
      this.prisma.salesOrderItem.findMany({
        where: {
          salesOrder: {
            ...compWhere,
            dealerId: { in: ctx.dealerIds },
            status: { notIn: ['CANCELLED', 'REJECTED'] },
            ...(ctx.fromDate || ctx.toDate
              ? {
                  orderDate: {
                    ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
                    ...(ctx.toDate ? { lte: ctx.toDate } : {}),
                  },
                }
              : {}),
          },
          pricingBreakdown: { not: { equals: null as any } },
        },
        include: {
          finishedProduct: { select: { productName: true } },
          salesOrder: { select: { id: true, orderNumber: true, orderDate: true, dealerId: true } },
        },
        take: 300,
      }).catch(() => []),
    ]);

    const items: Array<{
      id: string;
      date: string;
      voucherNumber: string;
      sourceType: string;
      dealerId: string;
      dealerName: string;
      territoryName: string;
      description: string;
      originalRate: number;
      adjustedRate: number;
      adjustmentAmount: number;
    }> = [];

    for (const e of adjEntries) {
      const dMeta = ctx.dealerMap.get(e.dealerId);
      const amt = roundMoney(Number(e.credit || 0) - Number(e.debit || 0));
      items.push({
        id: e.id,
        date: e.entryDate.toISOString(),
        voucherNumber: e.voucherNumber,
        sourceType: e.entryType,
        dealerId: e.dealerId,
        dealerName: dMeta?.name || 'Dealer',
        territoryName: dMeta?.territoryName || '—',
        description: formatHistoricalRemark(e.description, 'Rate Adjustment'),
        originalRate: 0,
        adjustedRate: 0,
        adjustmentAmount: amt,
      });
    }

    for (const oi of overriddenOrderItems as any[]) {
      const pb = oi.pricingBreakdown;
      if (!pb || !pb.manualOverride) continue;
      const dMeta = ctx.dealerMap.get(oi.salesOrder.dealerId);
      const origR = Number(pb.originalRate ?? oi.baseRate ?? 0);
      const adjR = Number(oi.unitPrice ?? 0);
      const diff = roundMoney((origR - adjR) * Number(oi.quantity || 0));
      if (Math.abs(diff) < 0.01) continue;
      items.push({
        id: `OVR-${oi.id}`,
        date: oi.salesOrder.orderDate.toISOString(),
        voucherNumber: oi.salesOrder.orderNumber,
        sourceType: 'MANUAL_RATE_OVERRIDE',
        dealerId: oi.salesOrder.dealerId,
        dealerName: dMeta?.name || 'Dealer',
        territoryName: dMeta?.territoryName || '—',
        description: `${stripInternalEntityCode(oi.finishedProduct?.productName) || 'Product'} (Qty ${Number(oi.quantity || 0)})`,
        originalRate: origR,
        adjustedRate: adjR,
        adjustmentAmount: diff,
      });
    }

    const totalAdj = roundMoney(items.reduce((s, x) => s + x.adjustmentAmount, 0));
    const detailCols: ReportColumn[] = [
      { key: 'date', label: 'Date', format: 'date', sortable: true },
      { key: 'voucherNumber', label: 'Reference #', sortable: true },
      { key: 'sourceType', label: 'Type', format: 'badge', sortable: true },
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'description', label: 'Description', sortable: false },
      { key: 'originalRate', label: 'Orig. Rate', format: 'currency', align: 'right', sortable: true },
      { key: 'adjustedRate', label: 'Adj. Rate', format: 'currency', align: 'right', sortable: true },
      { key: 'adjustmentAmount', label: 'Adjustment (PKR)', format: 'currency', align: 'right', sortable: true },
    ];

    const kpis: ReportKpi[] = [
      { key: 'cnt', label: 'Rate Adjustments', value: items.length, formattedValue: String(items.length), format: 'number', tone: 'primary' },
      { key: 'tot', label: 'Total Net Adjustment', value: totalAdj, formattedValue: fmtPKR(totalAdj), format: 'currency', tone: 'warning' },
    ];

    if (reportKey === 'SALES_RATE_ADJUSTMENTS') {
      return {
        columns: detailCols,
        rows: items.map((x) => ({ id: x.id, cells: x })),
        totals: { voucherNumber: `Total (${items.length})`, adjustmentAmount: totalAdj },
        kpis,
      };
    }

    // Partywise grouped
    const gMap = new Map<string, { dealerId: string; dealerName: string; territoryName: string; lines: typeof items }>();
    for (const x of items) {
      let g = gMap.get(x.dealerId);
      if (!g) {
        g = { dealerId: x.dealerId, dealerName: x.dealerName, territoryName: x.territoryName, lines: [] };
        gMap.set(x.dealerId, g);
      }
      g.lines.push(x);
    }

    const cols: ReportColumn[] = [
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'adjustmentCount', label: 'Adjustments', format: 'number', align: 'right', sortable: true },
      { key: 'adjustmentAmount', label: 'Total Adjustment (PKR)', format: 'currency', align: 'right', sortable: true },
    ];

    const rows: ReportRow[] = Array.from(gMap.values()).map((g) => ({
      id: g.dealerId,
      cells: {
        dealerName: g.dealerName,
        territoryName: g.territoryName,
        adjustmentCount: g.lines.length,
        adjustmentAmount: roundMoney(g.lines.reduce((s, x) => s + x.adjustmentAmount, 0)),
      },
      childColumns: detailCols,
      children: g.lines.map((l) => ({ id: l.id, cells: l })),
    }));

    return {
      columns: cols,
      rows,
      totals: { dealerName: `GRAND TOTAL (${rows.length} Dealers)`, adjustmentCount: items.length, adjustmentAmount: totalAdj },
      kpis,
    };
  }

  // =========================================================================
  // CATEGORY 3: LEDGER REPORTS (14)
  // =========================================================================

  private async buildAccountsSummaryReports(
    ctx: ScopedContext,
    reportKey:
      | 'LEDGER_ACCOUNTS_SUMMARY'
      | 'LEDGER_AREA_POSITION_DETAIL'
      | 'LEDGER_AREA_SUMMARY_II'
      | 'LEDGER_ACCOUNTS_SUMMARY_CY'
      | 'LEDGER_ACCOUNTS_SUMMARY_ALL_YEARS'
      | 'LEDGER_ACCOUNTS_RECEIVABLE',
    filter: UniversalReportFilter,
  ): Promise<RawReportResult> {
    const { byDealer } = await this.computeDealerFinancialRollup(ctx, filter);

    if (reportKey === 'LEDGER_ACCOUNTS_RECEIVABLE') {
      const arRows = Array.from(byDealer.values()).filter((r) => r.closingBalance > 0.005);
      const cols: ReportColumn[] = [
        { key: 'dealerName', label: 'Dealer', sortable: true },
        { key: 'territoryName', label: 'Territory', sortable: true },
        { key: 'officerName', label: 'Sales Officer', sortable: true },
        { key: 'netSales', label: 'Period Sales', format: 'currency', align: 'right', sortable: true },
        { key: 'actualCollection', label: 'Period Collection', format: 'currency', align: 'right', sortable: true },
        { key: 'creditLimit', label: 'Credit Limit', format: 'currency', align: 'right', sortable: true },
        { key: 'outstandingBalance', label: 'Outstanding Receivable', format: 'currency', align: 'right', sortable: true },
        { key: 'availableCredit', label: 'Available Credit', format: 'currency', align: 'right', sortable: true },
        { key: 'lastPaymentDate', label: 'Last Payment', format: 'date', sortable: true },
      ];

      const rows: ReportRow[] = arRows.map((r) => ({
        id: r.dealer.id,
        cells: {
          dealerName: r.dealer.name,
          territoryName: r.dealer.territoryName,
          officerName: r.dealer.salesOfficerName,
          netSales: r.netSales,
          actualCollection: r.actualCollection,
          creditLimit: r.dealer.creditLimit,
          outstandingBalance: r.closingBalance,
          availableCredit: computeAvailableCredit(r.dealer.creditLimit, r.closingBalance),
          lastPaymentDate: r.lastPaymentDate ? r.lastPaymentDate.toISOString() : null,
        },
        drillDown: { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [r.dealer.id] } },
      }));

      const totOut = roundMoney(arRows.reduce((s, r) => s + r.closingBalance, 0));
      const totLim = roundMoney(arRows.reduce((s, r) => s + r.dealer.creditLimit, 0));
      const totAvail = roundMoney(arRows.reduce((s, r) => s + computeAvailableCredit(r.dealer.creditLimit, r.closingBalance), 0));

      return {
        columns: cols,
        rows,
        totals: { dealerName: `GRAND TOTAL (${rows.length} Receivable Accounts)`, creditLimit: totLim, outstandingBalance: totOut, availableCredit: totAvail },
        kpis: [
          { key: 'cnt', label: 'Receivable Dealers', value: rows.length, formattedValue: rows.length.toLocaleString(), format: 'number', tone: 'primary' },
          { key: 'out', label: 'Total Receivables', value: totOut, formattedValue: fmtPKR(totOut), format: 'currency', tone: 'danger' },
          { key: 'lim', label: 'Total Credit Limit', value: totLim, formattedValue: fmtPKR(totLim), format: 'currency', tone: 'neutral' },
          { key: 'avail', label: 'Available Credit', value: totAvail, formattedValue: fmtPKR(totAvail), format: 'currency', tone: 'success' },
        ],
      };
    }

    // Group by current subordinate geo level (Region -> Zone -> Territory -> Dealer)
    const lvl = ctx.drillLevel;
    const gMap = new Map<
      string,
      {
        id: string;
        name: string;
        parent: string;
        openingBalance: number;
        totalDebit: number;
        totalCredit: number;
        grossSales: number;
        salesReturns: number;
        netSales: number;
        actualCollection: number;
        nonCashAdjustments: number;
        closingBalance: number;
        creditLimit: number;
        dealerRows: any[];
      }
    >();

    for (const r of byDealer.values()) {
      const d = r.dealer;
      const key = lvl === 'REGION' ? d.regionId || 'UNASSIGNED' : lvl === 'ZONE' ? d.zoneId || 'UNASSIGNED' : lvl === 'TERRITORY' ? d.territoryId || 'UNASSIGNED' : d.id;
      const name = lvl === 'REGION' ? d.regionName : lvl === 'ZONE' ? d.zoneName : lvl === 'TERRITORY' ? d.territoryName : d.name;
      const parent = lvl === 'REGION' ? d.province : lvl === 'ZONE' ? d.regionName : lvl === 'TERRITORY' ? d.zoneName : d.territoryName;

      let b = gMap.get(key);
      if (!b) {
        b = {
          id: key,
          name,
          parent,
          openingBalance: 0,
          totalDebit: 0,
          totalCredit: 0,
          grossSales: 0,
          salesReturns: 0,
          netSales: 0,
          actualCollection: 0,
          nonCashAdjustments: 0,
          closingBalance: 0,
          creditLimit: 0,
          dealerRows: [],
        };
        gMap.set(key, b);
      }
      b.openingBalance = roundMoney(b.openingBalance + r.openingBalance);
      b.totalDebit = roundMoney(b.totalDebit + r.totalDebit);
      b.totalCredit = roundMoney(b.totalCredit + r.totalCredit);
      b.grossSales = roundMoney(b.grossSales + r.grossSales);
      b.salesReturns = roundMoney(b.salesReturns + r.salesReturns);
      b.netSales = roundMoney(b.netSales + r.netSales);
      b.actualCollection = roundMoney(b.actualCollection + r.actualCollection);
      b.nonCashAdjustments = roundMoney(b.nonCashAdjustments + r.nonCashAdjustments);
      b.closingBalance = roundMoney(b.closingBalance + r.closingBalance);
      b.creditLimit = roundMoney(b.creditLimit + d.creditLimit);
      b.dealerRows.push(r);
    }

    const areaLabel = lvl === 'REGION' ? 'Region' : lvl === 'ZONE' ? 'Zone' : lvl === 'TERRITORY' ? 'Territory' : 'Dealer';
    const isSummaryII = reportKey === 'LEDGER_AREA_SUMMARY_II';
    const isPositionDetail = reportKey === 'LEDGER_AREA_POSITION_DETAIL';

    const columns: ReportColumn[] = isSummaryII
      ? [
          { key: 'areaName', label: areaLabel, sortable: true },
          { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
          { key: 'openingBalance', label: 'Opening', format: 'currency', align: 'right', sortable: true },
          { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
          { key: 'salesReturns', label: 'Returns', format: 'currency', align: 'right', sortable: true },
          { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
          { key: 'actualCollection', label: 'Actual Collection', format: 'currency', align: 'right', sortable: true },
          { key: 'nonCashAdjustments', label: 'Non-Cash Adj.', format: 'currency', align: 'right', sortable: true },
          { key: 'closingBalance', label: 'Closing Balance', format: 'currency', align: 'right', sortable: true },
          { key: 'recoveryPercent', label: 'Recovery %', format: 'percent', align: 'right', sortable: true },
        ]
      : isPositionDetail
        ? [
            { key: 'areaName', label: areaLabel, sortable: true },
            { key: 'parentArea', label: 'Parent', sortable: true },
            { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
            { key: 'openingBalance', label: 'Opening', format: 'currency', align: 'right', sortable: true },
            { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
            { key: 'actualCollection', label: 'Collection', format: 'currency', align: 'right', sortable: true },
            { key: 'closingBalance', label: 'Closing Balance', format: 'currency', align: 'right', sortable: true },
            { key: 'creditLimit', label: 'Credit Limit', format: 'currency', align: 'right', sortable: true },
            { key: 'availableCredit', label: 'Available Credit', format: 'currency', align: 'right', sortable: true },
            { key: 'recoveryPercent', label: 'Recovery %', format: 'percent', align: 'right', sortable: true },
          ]
        : [
            { key: 'areaName', label: areaLabel, sortable: true },
            { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
            { key: 'openingBalance', label: 'Opening Balance', format: 'currency', align: 'right', sortable: true },
            { key: 'totalDebit', label: 'Debit', format: 'currency', align: 'right', sortable: true },
            { key: 'totalCredit', label: 'Credit', format: 'currency', align: 'right', sortable: true },
            { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
            { key: 'actualCollection', label: 'Actual Collection', format: 'currency', align: 'right', sortable: true },
            { key: 'closingBalance', label: 'Closing Balance', format: 'currency', align: 'right', sortable: true },
          ];

    const childCols: ReportColumn[] = [
      { key: 'dealerName', label: 'Dealer' },
      { key: 'territoryName', label: 'Territory' },
      { key: 'openingBalance', label: 'Opening', format: 'currency', align: 'right' },
      { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right' },
      { key: 'actualCollection', label: 'Collection', format: 'currency', align: 'right' },
      { key: 'closingBalance', label: 'Closing Balance', format: 'currency', align: 'right' },
      { key: 'recoveryPercent', label: 'Recovery %', format: 'percent', align: 'right' },
    ];

    const rows: ReportRow[] = Array.from(gMap.values()).map((b) => ({
      id: b.id,
      cells: {
        areaName: b.name,
        parentArea: b.parent,
        dealerCount: b.dealerRows.length,
        openingBalance: b.openingBalance,
        totalDebit: b.totalDebit,
        totalCredit: b.totalCredit,
        grossSales: b.grossSales,
        salesReturns: b.salesReturns,
        netSales: b.netSales,
        actualCollection: b.actualCollection,
        nonCashAdjustments: b.nonCashAdjustments,
        closingBalance: b.closingBalance,
        creditLimit: b.creditLimit,
        availableCredit: computeAvailableCredit(b.creditLimit, Math.max(0, b.closingBalance)),
        recoveryPercent: computeCollectionPercent(b.actualCollection, b.netSales),
      },
      drillDown:
        b.id !== 'UNASSIGNED'
          ? lvl === 'DEALER'
            ? { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [b.id] } }
            : { type: 'GEO_SCOPE', geoLevel: lvl, geoId: b.id, geoName: b.name }
          : undefined,
      ...(isPositionDetail && lvl !== 'DEALER'
        ? {
            childColumns: childCols,
            children: b.dealerRows.map((dr) => ({
              id: dr.dealer.id,
              cells: {
                dealerName: dr.dealer.name,
                territoryName: dr.dealer.territoryName,
                openingBalance: dr.openingBalance,
                netSales: dr.netSales,
                actualCollection: dr.actualCollection,
                closingBalance: dr.closingBalance,
                recoveryPercent: computeCollectionPercent(dr.actualCollection, dr.netSales),
              },
              drillDown: { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [dr.dealer.id] } },
            })),
          }
        : {}),
    }));

    const sumOpen = roundMoney(rows.reduce((s, r) => s + Number(r.cells.openingBalance || 0), 0));
    const sumDr = roundMoney(rows.reduce((s, r) => s + Number(r.cells.totalDebit || 0), 0));
    const sumCr = roundMoney(rows.reduce((s, r) => s + Number(r.cells.totalCredit || 0), 0));
    const sumGross = roundMoney(rows.reduce((s, r) => s + Number(r.cells.grossSales || 0), 0));
    const sumRet = roundMoney(rows.reduce((s, r) => s + Number(r.cells.salesReturns || 0), 0));
    const sumNet = roundMoney(rows.reduce((s, r) => s + Number(r.cells.netSales || 0), 0));
    const sumColl = roundMoney(rows.reduce((s, r) => s + Number(r.cells.actualCollection || 0), 0));
    const sumNonCash = roundMoney(rows.reduce((s, r) => s + Number(r.cells.nonCashAdjustments || 0), 0));
    const sumClose = roundMoney(rows.reduce((s, r) => s + Number(r.cells.closingBalance || 0), 0));
    const sumLim = roundMoney(rows.reduce((s, r) => s + Number(r.cells.creditLimit || 0), 0));
    const sumRecPct = computeCollectionPercent(sumColl, sumNet);

    return {
      columns,
      rows,
      totals: {
        areaName: `GRAND TOTAL (${rows.length} ${areaLabel}s)`,
        dealerCount: ctx.dealers.length,
        openingBalance: sumOpen,
        totalDebit: sumDr,
        totalCredit: sumCr,
        grossSales: sumGross,
        salesReturns: sumRet,
        netSales: sumNet,
        actualCollection: sumColl,
        nonCashAdjustments: sumNonCash,
        closingBalance: sumClose,
        creditLimit: sumLim,
        availableCredit: computeAvailableCredit(sumLim, Math.max(0, sumClose)),
        recoveryPercent: sumRecPct,
      },
      kpis: [
        { key: 'open', label: 'Opening Balance', value: sumOpen, formattedValue: fmtPKR(sumOpen), format: 'currency', tone: 'neutral' },
        { key: 'sales', label: 'Net Sales', value: sumNet, formattedValue: fmtPKR(sumNet), format: 'currency', tone: 'primary' },
        { key: 'coll', label: 'Actual Collection', value: sumColl, formattedValue: fmtPKR(sumColl), format: 'currency', tone: 'success' },
        { key: 'close', label: 'Closing Balance', value: sumClose, formattedValue: fmtPKR(sumClose), format: 'currency', tone: sumClose > 0 ? 'danger' : 'success' },
        { key: 'rec', label: 'Recovery %', value: sumRecPct, formattedValue: fmtPct(sumRecPct), format: 'percent', tone: sumRecPct >= 70 ? 'success' : 'warning' },
      ],
      notes: isSummaryII
        ? [
            'Area Summary II presents the consolidated ERP breakdown (Opening, Gross Sales, Returns, Net Sales, Actual Cash/Bank Collection, Non-Cash Adjustments, Closing Balance, and Recovery %). Confirm any legacy Supreme Accounting column variants if additional custom sub-columns are needed.',
          ]
        : undefined,
    };
  }

  private async buildArAgingReport(ctx: ScopedContext, filter: UniversalReportFilter): Promise<RawReportResult> {
    const { byDealer, invoices } = await this.computeDealerFinancialRollup(ctx, filter);
    const edges = filter.agingBuckets?.length === 4 ? filter.agingBuckets : [30, 60, 90, 120];
    const [e1, e2, e3, e4] = [edges[0] ?? 30, edges[1] ?? 60, edges[2] ?? 90, edges[3] ?? 120];
    const asOfDate = ctx.toDate || new Date();

    const invByDealer = new Map<string, Array<{ invoiceDate: Date; netAmount: number }>>();
    for (const inv of invoices) {
      const list = invByDealer.get(inv.dealerId) || [];
      list.push({ invoiceDate: inv.invoiceDate, netAmount: Number(inv.netAmount || 0) });
      invByDealer.set(inv.dealerId, list);
    }

    const columns: ReportColumn[] = [
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'officerName', label: 'Sales Officer', sortable: true },
      { key: 'current', label: 'Current', format: 'currency', align: 'right', sortable: true },
      { key: 'b1_30', label: `1–${e1} Days`, format: 'currency', align: 'right', sortable: true },
      { key: 'b31_60', label: `${e1 + 1}–${e2} Days`, format: 'currency', align: 'right', sortable: true },
      { key: 'b61_90', label: `${e2 + 1}–${e3} Days`, format: 'currency', align: 'right', sortable: true },
      { key: 'b91_120', label: `${e3 + 1}–${e4} Days`, format: 'currency', align: 'right', sortable: true },
      { key: 'over120', label: `Above ${e4} Days`, format: 'currency', align: 'right', sortable: true },
      { key: 'totalOutstanding', label: 'Total Outstanding', format: 'currency', align: 'right', sortable: true },
    ];

    const rows: ReportRow[] = [];
    let tCurr = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0, tOver = 0, tAll = 0;

    for (const r of byDealer.values()) {
      if (r.closingBalance <= 0.005) continue;
      const aging = computeFifoAgingBuckets({
        totalOutstanding: r.closingBalance,
        invoices: invByDealer.get(r.dealer.id) || [],
        asOfDate,
        bucketEdges: edges,
      });
      tCurr = roundMoney(tCurr + aging.current);
      t1 = roundMoney(t1 + aging.b1_30);
      t2 = roundMoney(t2 + aging.b31_60);
      t3 = roundMoney(t3 + aging.b61_90);
      t4 = roundMoney(t4 + aging.b91_120);
      tOver = roundMoney(tOver + aging.over120);
      tAll = roundMoney(tAll + aging.totalOutstanding);

      rows.push({
        id: r.dealer.id,
        cells: {
          dealerName: r.dealer.name,
          territoryName: r.dealer.territoryName,
          officerName: r.dealer.salesOfficerName,
          ...aging,
        },
        drillDown: { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [r.dealer.id] } },
      });
    }

    return {
      columns,
      rows,
      totals: {
        dealerName: `GRAND TOTAL (${rows.length} Dealers)`,
        current: tCurr,
        b1_30: t1,
        b31_60: t2,
        b61_90: t3,
        b91_120: t4,
        over120: tOver,
        totalOutstanding: tAll,
      },
      kpis: [
        { key: 'all', label: 'Total Outstanding AR', value: tAll, formattedValue: fmtPKR(tAll), format: 'currency', tone: 'danger' },
        { key: 'curr', label: `Current + 1–${e1}d`, value: roundMoney(tCurr + t1), formattedValue: fmtPKR(tCurr + t1), format: 'currency', tone: 'success' },
        { key: 'mid', label: `${e1 + 1}–${e3} Days`, value: roundMoney(t2 + t3), formattedValue: fmtPKR(t2 + t3), format: 'currency', tone: 'warning' },
        { key: 'high', label: `Over ${e3} Days`, value: roundMoney(t4 + tOver), formattedValue: fmtPKR(t4 + tOver), format: 'currency', tone: 'danger' },
      ],
      notes: [
        `Aging computed using FIFO credit allocation against posted invoice dates as of ${asOfDate.toLocaleDateString('en-GB')}. Sum of aging buckets reconciles strictly with dealer closing receivable balance.`,
      ],
    };
  }

  private async buildAccountsPayableReport(ctx: ScopedContext, _filter: UniversalReportFilter): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    const [vendors, vendorLedger] = await Promise.all([
      this.prisma.vendor.findMany({
        where: { ...compWhere },
        select: { id: true, name: true, vendorType: true, category: true, city: true, phone: true, status: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.vendorLedgerEntry.findMany({
        where: {
          ...compWhere,
          ...(ctx.toDate ? { entryDate: { lte: ctx.toDate } } : {}),
        },
        select: { vendorId: true, debit: true, credit: true, entryDate: true },
      }),
    ]);

    const vAgg = new Map<string, { debit: number; credit: number; lastDate: Date | null }>();
    for (const e of vendorLedger) {
      let b = vAgg.get(e.vendorId);
      if (!b) {
        b = { debit: 0, credit: 0, lastDate: null };
        vAgg.set(e.vendorId, b);
      }
      b.debit = roundMoney(b.debit + Number(e.debit || 0));
      b.credit = roundMoney(b.credit + Number(e.credit || 0));
      if (!b.lastDate || e.entryDate.getTime() > b.lastDate.getTime()) b.lastDate = e.entryDate;
    }

    const cols: ReportColumn[] = [
      { key: 'vendorName', label: 'Supplier / Vendor', sortable: true },
      { key: 'vendorType', label: 'Vendor Type', format: 'badge', sortable: true },
      { key: 'city', label: 'City', sortable: true },
      { key: 'totalPurchases', label: 'Total Billed (Cr)', format: 'currency', align: 'right', sortable: true },
      { key: 'totalPaid', label: 'Total Paid (Dr)', format: 'currency', align: 'right', sortable: true },
      { key: 'payableBalance', label: 'Payable Balance', format: 'currency', align: 'right', sortable: true },
      { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
    ];

    let sumBilled = 0;
    let sumPaid = 0;
    let sumPayable = 0;

    const rows: ReportRow[] = vendors.map((v) => {
      const agg = vAgg.get(v.id) || { debit: 0, credit: 0, lastDate: null };
      const payable = roundMoney(agg.credit - agg.debit);
      sumBilled = roundMoney(sumBilled + agg.credit);
      sumPaid = roundMoney(sumPaid + agg.debit);
      sumPayable = roundMoney(sumPayable + payable);
      return {
        id: v.id,
        cells: {
          vendorName: stripInternalEntityCode(v.name) || v.name,
          vendorType: v.vendorType || v.category || 'SUPPLIER',
          city: v.city || '—',
          totalPurchases: agg.credit,
          totalPaid: agg.debit,
          payableBalance: payable,
          status: v.status,
        },
      };
    });

    return {
      columns: cols,
      rows,
      totals: { vendorName: `GRAND TOTAL (${rows.length} Vendors — Company Level)`, totalPurchases: sumBilled, totalPaid: sumPaid, payableBalance: sumPayable },
      kpis: [
        { key: 'cnt', label: 'Company Suppliers', value: rows.length, formattedValue: rows.length.toLocaleString(), format: 'number', tone: 'primary' },
        { key: 'billed', label: 'Total Billed', value: sumBilled, formattedValue: fmtPKR(sumBilled), format: 'currency', tone: 'neutral' },
        { key: 'paid', label: 'Total Paid', value: sumPaid, formattedValue: fmtPKR(sumPaid), format: 'currency', tone: 'success' },
        { key: 'pay', label: 'Net Accounts Payable', value: sumPayable, formattedValue: fmtPKR(sumPayable), format: 'currency', tone: sumPayable > 0 ? 'danger' : 'success' },
      ],
      notes: [
        'Company-Level Report: Supplier liabilities are strictly company-level accounts payable and are NOT artificially allocated to sales regions, zones, or territories.',
      ],
    };
  }

  private async buildPartyLedgerReports(
    ctx: ScopedContext,
    reportKey: 'LEDGER_PARTY_COMPLETE' | 'LEDGER_PARTY_SIMPLE' | 'LEDGER_PARTY_SIMPLE_SEPARATE',
    filter: UniversalReportFilter,
  ): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    if (ctx.dealerIds.length === 0) return { columns: [], rows: [], totals: {}, kpis: [] };

    const [entries, collections] = await Promise.all([
      this.prisma.dealerLedgerEntry.findMany({
        where: {
          ...compWhere,
          dealerId: { in: ctx.dealerIds },
          ...(ctx.toDate ? { entryDate: { lte: ctx.toDate } } : {}),
        },
        include: {
          salesInvoice: {
            select: {
              id: true,
              commercialCondition: true,
              pricingPhase: true,
              notes: true,
              salesOrder: { select: { scheme: { select: { shortCode: true, code: true } } } },
            },
          },
          salesReturn: { select: { id: true, reason: true } },
        },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.collectionMetrics.getDealerCollections({
        companyId: ctx.isAllCompanies ? undefined : ctx.companyId,
        dealerIds: ctx.dealerIds,
        startDate: ctx.fromDate || undefined,
        endDate: ctx.toDate || undefined,
      }),
    ]);

    const schemeFilterSet = filter.schemes?.length ? new Set(filter.schemes.map((s) => s.toUpperCase())) : null;
    const fromMs = ctx.fromDate ? ctx.fromDate.getTime() : null;

    const perDealerBuckets = new Map<
      string,
      {
        dealer: ScopedDealerRecord;
        openingBalance: number;
        rows: Array<{
          id: string;
          entryDate: string;
          documentType: string;
          reference: string;
          description: string;
          scheme: string;
          dealerName: string;
          debit: number;
          credit: number;
          collection: number;
          runningBalance: number;
          sourceType: string;
          sourceId: string;
        }>;
        closingBalance: number;
      }
    >();

    for (const d of ctx.dealers) {
      perDealerBuckets.set(d.id, { dealer: d, openingBalance: 0, rows: [], closingBalance: 0 });
    }

    for (const e of entries) {
      const b = perDealerBuckets.get(e.dealerId);
      if (!b) continue;
      const dAmt = roundMoney(Number(e.debit || 0));
      const cAmt = roundMoney(Number(e.credit || 0));
      const dtMs = new Date(e.entryDate).getTime();

      if (fromMs !== null && dtMs < fromMs) {
        b.openingBalance = roundMoney(b.openingBalance + dAmt - cAmt);
        b.closingBalance = b.openingBalance;
        continue;
      }

      const legacyItems = extractLegacyItems(e.salesInvoice?.notes || e.salesReturn?.reason);
      const scheme =
        normalizeSchemeCode(
          e.salesInvoice?.salesOrder?.scheme?.shortCode ||
            e.salesInvoice?.salesOrder?.scheme?.code ||
            legacyItems[0]?.scheme ||
            (e.salesInvoice?.commercialCondition && e.salesInvoice.commercialCondition.length <= 24
              ? e.salesInvoice.commercialCondition
              : '') ||
            e.salesInvoice?.pricingPhase,
        ) || '—';

      if (schemeFilterSet && !schemeFilterSet.has(scheme)) continue;

      const collInfo = collections.byLedgerEntryId.get(e.id);
      const collAmt = collInfo ? collInfo.collectionAmount : 0;

      b.closingBalance = roundMoney(b.closingBalance + dAmt - cAmt);

      const et = (e.entryType || '').toUpperCase();
      const srcType =
        et === 'PR_ALLOCATION' || et === 'PR_REVERSAL' || e.provisionalReceiptAllocationId
          ? 'PROVISIONAL_RECEIPT'
          : et === 'SALE_INVOICE' || et === 'SALES_INVOICE'
            ? 'SALES_INVOICE'
            : et === 'SALES_RETURN'
              ? 'SALES_RETURN'
              : et === 'PAYMENT_RECEIPT'
                ? 'PAYMENT_RECEIPT'
                : et;

      b.rows.push({
        id: e.id,
        entryDate: e.entryDate.toISOString(),
        documentType: et.replace(/_/g, ' '),
        reference: e.voucherNumber || '—',
        description: formatHistoricalRemark(e.description, et.replace(/_/g, ' ')),
        scheme,
        dealerName: b.dealer.name,
        debit: dAmt,
        credit: cAmt,
        collection: collAmt,
        runningBalance: b.closingBalance,
        sourceType: srcType,
        sourceId: e.salesInvoiceId || e.salesReturnId || e.dealerPaymentId || e.referenceId || e.id,
      });
    }

    const completeCols: ReportColumn[] = [
      { key: 'entryDate', label: 'Date', format: 'date', sortable: true },
      ...(ctx.dealers.length > 1 ? [{ key: 'dealerName', label: 'Dealer', sortable: true }] : []),
      { key: 'documentType', label: 'Document Type', format: 'badge', sortable: true },
      { key: 'reference', label: 'Reference', sortable: true },
      { key: 'description', label: 'Description', sortable: false },
      { key: 'scheme', label: 'Scheme', format: 'badge', align: 'center', sortable: true },
      { key: 'debit', label: 'Debit', format: 'currency', align: 'right', sortable: true },
      { key: 'credit', label: 'Credit', format: 'currency', align: 'right', sortable: true },
      { key: 'collection', label: 'Collection', format: 'currency', align: 'right', sortable: true },
      { key: 'runningBalance', label: 'Running Balance', format: 'currency', align: 'right', sortable: true },
    ];

    const simpleCols: ReportColumn[] = [
      { key: 'entryDate', label: 'Date', format: 'date', sortable: true },
      ...(ctx.dealers.length > 1 && reportKey !== 'LEDGER_PARTY_SIMPLE_SEPARATE' ? [{ key: 'dealerName', label: 'Dealer', sortable: true }] : []),
      { key: 'reference', label: 'Reference', sortable: true },
      { key: 'description', label: 'Description', sortable: false },
      { key: 'debit', label: 'Debit', format: 'currency', align: 'right', sortable: true },
      { key: 'credit', label: 'Credit', format: 'currency', align: 'right', sortable: true },
      { key: 'collection', label: 'Collection', format: 'currency', align: 'right', sortable: true },
      { key: 'runningBalance', label: 'Balance', format: 'currency', align: 'right', sortable: true },
    ];

    // LEDGER_PARTY_SIMPLE_SEPARATE -> Per-Dealer rows + separateSections for 1-dealer-per-page PDF!
    if (reportKey === 'LEDGER_PARTY_SIMPLE_SEPARATE') {
      const activeBuckets = Array.from(perDealerBuckets.values()).filter(
        (b) => b.rows.length > 0 || Math.abs(b.openingBalance) > 0.005 || Math.abs(b.closingBalance) > 0.005,
      );

      const summaryCols: ReportColumn[] = [
        { key: 'dealerName', label: 'Dealer', sortable: true },
        { key: 'territoryName', label: 'Territory', sortable: true },
        { key: 'entryCount', label: 'Entries', format: 'number', align: 'right', sortable: true },
        { key: 'openingBalance', label: 'Opening', format: 'currency', align: 'right', sortable: true },
        { key: 'totalDebit', label: 'Total Debit', format: 'currency', align: 'right', sortable: true },
        { key: 'totalCredit', label: 'Total Credit', format: 'currency', align: 'right', sortable: true },
        { key: 'totalCollection', label: 'Collection', format: 'currency', align: 'right', sortable: true },
        { key: 'closingBalance', label: 'Closing Balance', format: 'currency', align: 'right', sortable: true },
      ];

      const separateSections: StandardReportResponse['separateSections'] = [];
      const rows: ReportRow[] = activeBuckets.map((b) => {
        const tDr = roundMoney(b.rows.reduce((s, r) => s + r.debit, 0));
        const tCr = roundMoney(b.rows.reduce((s, r) => s + r.credit, 0));
        const tColl = roundMoney(b.rows.reduce((s, r) => s + r.collection, 0));

        const childRows: ReportRow[] = b.rows.map((r) => ({
          id: r.id,
          cells: r,
          drillDown: { type: 'SOURCE_DOCUMENT', sourceType: r.sourceType, sourceId: r.sourceId, sourceNumber: r.reference },
        }));

        separateSections.push({
          sectionId: b.dealer.id,
          sectionTitle: b.dealer.name,
          sectionSubtitle: `${b.dealer.territoryName} · ${b.dealer.zoneName} · ${b.dealer.regionName}${b.dealer.address ? ` • ${b.dealer.address}` : ''}`,
          openingBalance: b.openingBalance,
          closingBalance: b.closingBalance,
          columns: simpleCols,
          rows: childRows,
          totals: {
            reference: 'TOTALS',
            debit: tDr,
            credit: tCr,
            collection: tColl,
            runningBalance: b.closingBalance,
          },
        });

        return {
          id: b.dealer.id,
          cells: {
            dealerName: b.dealer.name,
            territoryName: b.dealer.territoryName,
            entryCount: b.rows.length,
            openingBalance: b.openingBalance,
            totalDebit: tDr,
            totalCredit: tCr,
            totalCollection: tColl,
            closingBalance: b.closingBalance,
          },
          childColumns: simpleCols,
          children: childRows,
        };
      });

      const gDr = roundMoney(rows.reduce((s, r) => s + Number(r.cells.totalDebit || 0), 0));
      const gCr = roundMoney(rows.reduce((s, r) => s + Number(r.cells.totalCredit || 0), 0));
      const gColl = roundMoney(rows.reduce((s, r) => s + Number(r.cells.totalCollection || 0), 0));
      const gClose = roundMoney(rows.reduce((s, r) => s + Number(r.cells.closingBalance || 0), 0));

      return {
        columns: summaryCols,
        rows,
        totals: { dealerName: `GRAND TOTAL (${rows.length} Dealers — Separate PDF Pages)`, totalDebit: gDr, totalCredit: gCr, totalCollection: gColl, closingBalance: gClose },
        kpis: [
          { key: 'dlrs', label: 'Separate Dealer Ledgers', value: rows.length, formattedValue: String(rows.length), format: 'number', tone: 'primary' },
          { key: 'dr', label: 'Total Debits', value: gDr, formattedValue: fmtPKR(gDr), format: 'currency', tone: 'neutral' },
          { key: 'coll', label: 'Total Collections', value: gColl, formattedValue: fmtPKR(gColl), format: 'currency', tone: 'success' },
          { key: 'close', label: 'Closing Balance', value: gClose, formattedValue: fmtPKR(gClose), format: 'currency', tone: gClose > 0 ? 'danger' : 'success' },
        ],
        separateSections,
      };
    }

    // LEDGER_PARTY_COMPLETE or LEDGER_PARTY_SIMPLE
    const flatRows: ReportRow[] = [];
    let totalOpen = 0;
    let totalDr = 0;
    let totalCr = 0;
    let totalColl = 0;
    let totalClose = 0;

    for (const b of perDealerBuckets.values()) {
      totalOpen = roundMoney(totalOpen + b.openingBalance);
      totalClose = roundMoney(totalClose + b.closingBalance);
      for (const r of b.rows) {
        totalDr = roundMoney(totalDr + r.debit);
        totalCr = roundMoney(totalCr + r.credit);
        totalColl = roundMoney(totalColl + r.collection);
        flatRows.push({
          id: r.id,
          cells: r,
          drillDown: { type: 'SOURCE_DOCUMENT', sourceType: r.sourceType, sourceId: r.sourceId, sourceNumber: r.reference },
        });
      }
    }

    return {
      columns: reportKey === 'LEDGER_PARTY_COMPLETE' ? completeCols : simpleCols,
      rows: flatRows,
      totals: {
        reference: `TOTALS (${flatRows.length} Entries)`,
        debit: totalDr,
        credit: totalCr,
        collection: totalColl,
        runningBalance: totalClose,
      },
      kpis: [
        { key: 'open', label: 'Opening Balance', value: totalOpen, formattedValue: fmtPKR(totalOpen), format: 'currency', tone: 'neutral' },
        { key: 'dr', label: 'Total Debit', value: totalDr, formattedValue: fmtPKR(totalDr), format: 'currency', tone: 'primary' },
        { key: 'cr', label: 'Total Credit', value: totalCr, formattedValue: fmtPKR(totalCr), format: 'currency', tone: 'success' },
        { key: 'coll', label: 'Actual Collection', value: totalColl, formattedValue: fmtPKR(totalColl), format: 'currency', tone: 'success' },
        { key: 'close', label: 'Closing Balance', value: totalClose, formattedValue: fmtPKR(totalClose), format: 'currency', tone: totalClose > 0 ? 'danger' : 'success' },
      ],
    };
  }

  private async buildSchemeLedgerReports(
    ctx: ScopedContext,
    reportKey: 'LEDGER_SCHEMES_SUMMARY' | 'LEDGER_SCHEMEWISE_PARTIES' | 'LEDGER_SCHEMEWISE_RECOVERY',
    filter: UniversalReportFilter,
  ): Promise<RawReportResult> {
    const { invoices, returns, collections } = await this.computeDealerFinancialRollup(ctx, filter);
    const schemeFilterSet = filter.schemes?.length ? new Set(filter.schemes.map((s) => s.toUpperCase())) : null;

    // Build exact per-(scheme, dealer) sales & returns
    const dealerSchemeSales = new Map<string, Map<string, { sales: number; returns: number }>>();
    const dealerTotalNetSales = new Map<string, number>();

    const addDealerScheme = (dealerId: string, scheme: string, salesDelta: number, retDelta: number) => {
      let dm = dealerSchemeSales.get(dealerId);
      if (!dm) {
        dm = new Map();
        dealerSchemeSales.set(dealerId, dm);
      }
      const cur = dm.get(scheme) || { sales: 0, returns: 0 };
      cur.sales = roundMoney(cur.sales + salesDelta);
      cur.returns = roundMoney(cur.returns + retDelta);
      dm.set(scheme, cur);
    };

    for (const inv of invoices) {
      const legacyItems = extractLegacyItems(inv.notes);
      const rawCond = inv.commercialCondition && inv.commercialCondition.length <= 24 ? inv.commercialCondition.trim() : '';
      for (let idx = 0; idx < (inv.items || []).length; idx++) {
        const it: any = inv.items[idx];
        const soItem = inv.salesOrder?.items?.find((soi: any) => soi.finishedProductId === it.finishedProductId);
        const sc =
          normalizeSchemeCode(
            soItem?.scheme?.shortCode ||
              soItem?.scheme?.code ||
              inv.salesOrder?.scheme?.shortCode ||
              inv.salesOrder?.scheme?.code ||
              matchLegacyItem(legacyItems, it, idx)?.scheme ||
              rawCond ||
              inv.pricingPhase,
          ) || 'Unallocated';
        const net = roundMoney(Number(it.netAmount || 0));
        addDealerScheme(inv.dealerId, sc, net, 0);
        dealerTotalNetSales.set(inv.dealerId, roundMoney((dealerTotalNetSales.get(inv.dealerId) || 0) + net));
      }
    }

    for (const ret of returns) {
      const legacyItems = extractLegacyItems(ret.reason);
      const linkedSc = normalizeSchemeCode(ret.salesInvoice?.salesOrder?.scheme?.shortCode || ret.salesInvoice?.salesOrder?.scheme?.code);
      for (let idx = 0; idx < (ret.items || []).length; idx++) {
        const it: any = ret.items[idx];
        const sc = normalizeSchemeCode(matchLegacyItem(legacyItems, it, idx)?.scheme || linkedSc) || 'Unallocated';
        const net = roundMoney(Math.abs(Number(it.netAmount || 0)));
        addDealerScheme(ret.dealerId, sc, 0, net);
        dealerTotalNetSales.set(ret.dealerId, roundMoney((dealerTotalNetSales.get(ret.dealerId) || 0) - net));
      }
    }

    // Fetch explicitly scheme-tagged posted Provisional Receipts so scheme-wise collections reflect
    // authoritative PR scheme allocations FIRST (with zero double-counting against total dealer collections).
    const compWherePr = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    const [taggedPrs, allCompanySchemes] = await Promise.all([
      ctx.dealerIds.length > 0
        ? this.prisma.provisionalReceipt.findMany({
            where: {
              ...compWherePr,
              status: 'POSTED',
              partyDealerId: { in: ctx.dealerIds },
              ...(ctx.fromDate || ctx.toDate
                ? {
                    receiptDate: {
                      ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
                      ...(ctx.toDate ? { lte: ctx.toDate } : {}),
                    },
                  }
                : {}),
              OR: [{ schemeId: { not: null } }, { schemeName: { not: null } }],
            },
            include: { products: true },
          })
        : [],
      this.prisma.pricingScheme.findMany({
        where: { ...compWherePr },
        select: { id: true, shortCode: true, code: true, name: true },
      }),
    ]);

    const schemeCodeById = new Map<string, string>();
    for (const s of allCompanySchemes) {
      const code = normalizeSchemeCode(s.shortCode || s.code || s.name);
      if (s.id && code) schemeCodeById.set(s.id, code);
    }

    // Per-dealer explicit scheme collection map: dealerId -> (schemeCode -> explicitCollectionAmount)
    const explicitDealerSchemeColl = new Map<string, Map<string, number>>();
    for (const pr of taggedPrs) {
      if (!pr.partyDealerId) continue;
      const method = String(pr.paymentMethod || 'CASH').toUpperCase();
      if (method === 'OTHER') continue;
      const expenseTotal = roundMoney(
        (pr.products || [])
          .filter((p) => String(p.packSize || '').toUpperCase() === 'EXPENSE')
          .reduce((s, p) => s + Number(p.amount || 0), 0),
      );
      const eligible = roundMoney(Math.max(0, Number(pr.totalAmount || 0) - expenseTotal));
      if (eligible <= 0) continue;

      const rawName = String((pr as any).schemeName || '').trim();
      const dashPrefix = rawName ? rawName.split(/\s*[—–-]\s*/)[0]?.trim() : '';
      const resolvedSc =
        normalizeSchemeCode(
          ((pr as any).schemeId ? schemeCodeById.get((pr as any).schemeId) : '') || dashPrefix || rawName,
        ) || 'Unallocated';

      let dm = explicitDealerSchemeColl.get(pr.partyDealerId);
      if (!dm) {
        dm = new Map();
        explicitDealerSchemeColl.set(pr.partyDealerId, dm);
      }
      dm.set(resolvedSc, roundMoney((dm.get(resolvedSc) || 0) + eligible));
    }

    // Allocate dealer actual collections:
    // 1. Explicitly scheme-tagged PR collections go directly to their designated scheme.
    // 2. Remaining untagged collections are allocated proportionally across invoice schemes (or 'Unallocated').
    // Guarantee: Sum(allocated across all schemes for dealer D) === Exact dealer collection (ZERO double counting).
    const schemeTotals = new Map<
      string,
      {
        scheme: string;
        grossSales: number;
        returns: number;
        netSales: number;
        collection: number;
        outstanding: number;
        parties: Array<{ dealerId: string; dealerName: string; territoryName: string; sales: number; returns: number; netSales: number; collection: number; outstanding: number; recoveryPercent: number }>;
      }
    >();

    const ensureScheme = (sc: string) => {
      let b = schemeTotals.get(sc);
      if (!b) {
        b = { scheme: sc, grossSales: 0, returns: 0, netSales: 0, collection: 0, outstanding: 0, parties: [] };
        schemeTotals.set(sc, b);
      }
      return b;
    };

    for (const d of ctx.dealers) {
      const dm = dealerSchemeSales.get(d.id) || new Map<string, { sales: number; returns: number }>();
      const expMap = explicitDealerSchemeColl.get(d.id) || new Map<string, number>();
      const dColl = roundMoney(collections.byDealerId.get(d.id) || 0);

      // Union of schemes from sales/returns AND explicitly scheme-tagged PRs
      const allDealerSchemes = Array.from(new Set([...dm.keys(), ...expMap.keys()]));

      if (allDealerSchemes.length === 0) {
        if (dColl > 0) {
          const unalloc = ensureScheme('Unallocated');
          unalloc.collection = roundMoney(unalloc.collection + dColl);
          unalloc.parties.push({
            dealerId: d.id,
            dealerName: d.name,
            territoryName: d.territoryName,
            sales: 0,
            returns: 0,
            netSales: 0,
            collection: dColl,
            outstanding: roundMoney(-dColl),
            recoveryPercent: 0,
          });
        }
        continue;
      }

      // Cap explicit tagged sum to dealer's total authoritative collection so we never over-count
      const rawExplicitTotal = roundMoney(Array.from(expMap.values()).reduce((s, v) => s + v, 0));
      const explicitScale = rawExplicitTotal > dColl && rawExplicitTotal > 0 ? dColl / rawExplicitTotal : 1;
      const usedExplicitTotal = roundMoney(Math.min(dColl, rawExplicitTotal));
      const remainingUntaggedColl = roundMoney(Math.max(0, dColl - usedExplicitTotal));

      const salesEntries = allDealerSchemes.map((sc) => ({
        sc,
        sales: dm.get(sc)?.sales || 0,
        returns: dm.get(sc)?.returns || 0,
        explicitColl: roundMoney((expMap.get(sc) || 0) * explicitScale),
      }));
      const positiveNetSum = salesEntries.reduce((s, e) => s + Math.max(0, e.sales - e.returns), 0);
      let remainingAllocatedSoFar = 0;
      const positiveIndices = salesEntries
        .map((e, i) => (Math.max(0, e.sales - e.returns) > 0 ? i : -1))
        .filter((i) => i >= 0);
      const lastPositiveIdx = positiveIndices.length > 0 ? positiveIndices[positiveIndices.length - 1] : -1;

      salesEntries.forEach((entry, idx) => {
        const netSales = roundMoney(entry.sales - entry.returns);
        let untaggedShare = 0;
        if (remainingUntaggedColl > 0 && positiveNetSum > 0 && netSales > 0) {
          if (idx === lastPositiveIdx) {
            untaggedShare = roundMoney(Math.max(0, remainingUntaggedColl - remainingAllocatedSoFar));
          } else {
            untaggedShare = roundMoney((netSales / positiveNetSum) * remainingUntaggedColl);
            remainingAllocatedSoFar = roundMoney(remainingAllocatedSoFar + untaggedShare);
          }
        }
        const totalShareColl = roundMoney(entry.explicitColl + untaggedShare);
        const out = roundMoney(netSales - totalShareColl);
        const b = ensureScheme(entry.sc);
        b.grossSales = roundMoney(b.grossSales + entry.sales);
        b.returns = roundMoney(b.returns + entry.returns);
        b.netSales = roundMoney(b.netSales + netSales);
        b.collection = roundMoney(b.collection + totalShareColl);
        b.outstanding = roundMoney(b.outstanding + out);
        b.parties.push({
          dealerId: d.id,
          dealerName: d.name,
          territoryName: d.territoryName,
          sales: entry.sales,
          returns: entry.returns,
          netSales,
          collection: totalShareColl,
          outstanding: out,
          recoveryPercent: computeCollectionPercent(totalShareColl, netSales),
        });
      });

      // If dealer had remaining untagged collection with zero positive scheme sales, place in 'Unallocated'
      if (remainingUntaggedColl > 0 && positiveNetSum <= 0) {
        const unalloc = ensureScheme('Unallocated');
        unalloc.collection = roundMoney(unalloc.collection + remainingUntaggedColl);
        unalloc.outstanding = roundMoney(unalloc.outstanding - remainingUntaggedColl);
        unalloc.parties.push({
          dealerId: d.id,
          dealerName: d.name,
          territoryName: d.territoryName,
          sales: 0,
          returns: 0,
          netSales: 0,
          collection: remainingUntaggedColl,
          outstanding: roundMoney(-remainingUntaggedColl),
          recoveryPercent: 0,
        });
      }
    }

    const filteredBuckets = Array.from(schemeTotals.values()).filter((b) => {
      if (!schemeFilterSet) return true;
      const up = b.scheme.toUpperCase();
      if (schemeFilterSet.has(up)) return true;
      if ((up === 'UNALLOCATED' || up === 'UNASSIGNED') && (schemeFilterSet.has('UNALLOCATED') || schemeFilterSet.has('UNASSIGNED'))) {
        return true;
      }
      return false;
    });

    const sumSales = roundMoney(filteredBuckets.reduce((s, b) => s + b.grossSales, 0));
    const sumRet = roundMoney(filteredBuckets.reduce((s, b) => s + b.returns, 0));
    const sumNet = roundMoney(filteredBuckets.reduce((s, b) => s + b.netSales, 0));
    const sumColl = roundMoney(filteredBuckets.reduce((s, b) => s + b.collection, 0));
    const sumOut = roundMoney(filteredBuckets.reduce((s, b) => s + b.outstanding, 0));
    const sumRec = computeCollectionPercent(sumColl, sumNet);

    const kpis: ReportKpi[] = [
      { key: 'net', label: 'Scheme Net Sales', value: sumNet, formattedValue: fmtPKR(sumNet), format: 'currency', tone: 'primary' },
      { key: 'coll', label: 'Allocated Collection', value: sumColl, formattedValue: fmtPKR(sumColl), format: 'currency', tone: 'success' },
      { key: 'out', label: 'Scheme Outstanding', value: sumOut, formattedValue: fmtPKR(sumOut), format: 'currency', tone: sumOut > 0 ? 'danger' : 'success' },
      { key: 'rec', label: 'Overall Recovery %', value: sumRec, formattedValue: fmtPct(sumRec), format: 'percent', tone: sumRec >= 70 ? 'success' : 'warning' },
    ];

    const partyChildCols: ReportColumn[] = [
      { key: 'dealerName', label: 'Dealer' },
      { key: 'territoryName', label: 'Territory' },
      { key: 'sales', label: 'Sales', format: 'currency', align: 'right' },
      { key: 'returns', label: 'Returns', format: 'currency', align: 'right' },
      { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right' },
      { key: 'collection', label: 'Collection', format: 'currency', align: 'right' },
      { key: 'outstanding', label: 'Outstanding', format: 'currency', align: 'right' },
      { key: 'recoveryPercent', label: 'Recovery %', format: 'percent', align: 'right' },
    ];

    const cols: ReportColumn[] = [
      { key: 'scheme', label: 'Scheme', format: 'badge', sortable: true },
      { key: 'dealerCount', label: 'Dealers', format: 'number', align: 'right', sortable: true },
      { key: 'grossSales', label: 'Gross Sales', format: 'currency', align: 'right', sortable: true },
      { key: 'returns', label: 'Returns / Adj.', format: 'currency', align: 'right', sortable: true },
      { key: 'netSales', label: 'Net Sales', format: 'currency', align: 'right', sortable: true },
      { key: 'collection', label: 'Actual Collection', format: 'currency', align: 'right', sortable: true },
      { key: 'outstanding', label: 'Outstanding', format: 'currency', align: 'right', sortable: true },
      { key: 'recoveryPercent', label: 'Recovery %', format: 'percent', align: 'right', sortable: true },
    ];

    const rows: ReportRow[] = filteredBuckets.map((b) => ({
      id: b.scheme,
      cells: {
        scheme: b.scheme,
        dealerCount: b.parties.length,
        grossSales: b.grossSales,
        returns: b.returns,
        netSales: b.netSales,
        collection: b.collection,
        outstanding: b.outstanding,
        recoveryPercent: computeCollectionPercent(b.collection, b.netSales),
      },
      ...(reportKey === 'LEDGER_SCHEMEWISE_PARTIES'
        ? {
            childColumns: partyChildCols,
            children: b.parties.map((p) => ({
              id: `${b.scheme}-${p.dealerId}`,
              cells: p,
              drillDown: { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [p.dealerId], schemes: b.scheme !== 'Unallocated' ? [b.scheme] : undefined } },
            })),
          }
        : {
            drillDown: {
              type: 'REPORT',
              targetReportKey: 'LEDGER_SCHEMEWISE_PARTIES',
              filterPatch: b.scheme !== 'Unallocated' ? { schemes: [b.scheme] } : undefined,
            },
          }),
    }));

    return {
      columns: cols,
      rows,
      totals: {
        scheme: `GRAND TOTAL (${rows.length} Schemes)`,
        grossSales: sumSales,
        returns: sumRet,
        netSales: sumNet,
        collection: sumColl,
        outstanding: sumOut,
        recoveryPercent: sumRec,
      },
      kpis,
      notes: [
        'Dealer collections are allocated across active schemes with strict zero-duplication reconciliation: total collection across all schemes equals exact dealer cash/bank collection.',
      ],
    };
  }

  // =========================================================================
  // CATEGORY 4: OTHER REPORTS (3)
  // =========================================================================

  private async buildDealersListReport(ctx: ScopedContext, filter: UniversalReportFilter): Promise<RawReportResult> {
    const statusSet = filter.statuses?.length ? new Set(filter.statuses.map((s) => s.toUpperCase())) : null;
    const list = ctx.dealers.filter((d) => !statusSet || statusSet.has(d.status.toUpperCase()));

    const cols: ReportColumn[] = [
      { key: 'name', label: 'Dealer Name', sortable: true },
      { key: 'address', label: 'Address / City', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'zoneName', label: 'Zone', sortable: true },
      { key: 'regionName', label: 'Region', sortable: true },
      { key: 'salesOfficerName', label: 'Sales Officer', sortable: true },
      { key: 'phone', label: 'Phone', sortable: false },
      { key: 'creditLimit', label: 'Credit Limit', format: 'currency', align: 'right', sortable: true },
      { key: 'currentBalance', label: 'Current Balance', format: 'currency', align: 'right', sortable: true },
      { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
    ];

    const rows: ReportRow[] = list.map((d) => ({
      id: d.id,
      cells: {
        name: d.name,
        address: [d.address, d.city].filter(Boolean).join(', ') || '—',
        territoryName: d.territoryName,
        zoneName: d.zoneName,
        regionName: d.regionName,
        salesOfficerName: d.salesOfficerName,
        phone: d.phone || '—',
        creditLimit: d.creditLimit,
        currentBalance: d.currentBalance,
        status: d.status,
      },
      drillDown: { type: 'REPORT', targetReportKey: 'LEDGER_PARTY_COMPLETE', filterPatch: { dealerIds: [d.id] } },
    }));

    const sumLimit = roundMoney(list.reduce((s, d) => s + d.creditLimit, 0));
    const sumBal = roundMoney(list.reduce((s, d) => s + d.currentBalance, 0));

    return {
      columns: cols,
      rows,
      totals: { name: `TOTAL (${rows.length} Dealers)`, creditLimit: sumLimit, currentBalance: sumBal },
      kpis: [
        { key: 'cnt', label: 'Total Dealers', value: rows.length, formattedValue: rows.length.toLocaleString(), format: 'number', tone: 'primary' },
        { key: 'lim', label: 'Total Credit Limit', value: sumLimit, formattedValue: fmtPKR(sumLimit), format: 'currency', tone: 'neutral' },
        { key: 'bal', label: 'Total Receivable Balance', value: sumBal, formattedValue: fmtPKR(sumBal), format: 'currency', tone: sumBal > 0 ? 'danger' : 'success' },
      ],
    };
  }

  private async buildJournalVouchersReport(ctx: ScopedContext, filter: UniversalReportFilter): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    const dateWhere =
      ctx.fromDate || ctx.toDate
        ? {
            entryDate: {
              ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
              ...(ctx.toDate ? { lte: ctx.toDate } : {}),
            },
          }
        : {};

    const hasGeoFilter = Boolean(
      !ctx.geoScope.isCompanyWide ||
        filter.regionIds?.length ||
        filter.zoneIds?.length ||
        filter.territoryIds?.length ||
        filter.dealerIds?.length,
    );

    const jvs = await this.prisma.journalEntry.findMany({
      where: {
        ...compWhere,
        ...dateWhere,
        ...(filter.statuses?.length ? { status: { in: filter.statuses } } : {}),
        ...(hasGeoFilter
          ? {
              lines: {
                some: {
                  OR: [
                    ...(ctx.dealerIds.length > 0 ? [{ dealerId: { in: ctx.dealerIds } }] : []),
                    ...(filter.regionIds?.length ? [{ regionId: { in: filter.regionIds } }] : []),
                    ...(filter.zoneIds?.length ? [{ zoneId: { in: filter.zoneIds } }] : []),
                    ...(filter.territoryIds?.length ? [{ territoryId: { in: filter.territoryIds } }] : []),
                  ],
                },
              },
            }
          : {}),
      },
      include: {
        lines: {
          include: {
            account: { select: { accountCode: true, accountName: true } },
          },
        },
      },
      orderBy: [{ entryDate: 'desc' }, { entryNumber: 'desc' }],
      take: 500,
    });

    const cols: ReportColumn[] = [
      { key: 'entryNumber', label: 'JV Number', sortable: true },
      { key: 'entryDate', label: 'Date', format: 'date', sortable: true },
      { key: 'sourceType', label: 'Source Type', format: 'badge', sortable: true },
      { key: 'referenceNumber', label: 'Reference', sortable: true },
      { key: 'description', label: 'Description', sortable: false },
      { key: 'totalDebit', label: 'Total Debit', format: 'currency', align: 'right', sortable: true },
      { key: 'totalCredit', label: 'Total Credit', format: 'currency', align: 'right', sortable: true },
      { key: 'status', label: 'Status', format: 'badge', align: 'center', sortable: true },
    ];

    const lineCols: ReportColumn[] = [
      { key: 'account', label: 'GL Account' },
      { key: 'description', label: 'Line Description' },
      { key: 'debit', label: 'Debit', format: 'currency', align: 'right' },
      { key: 'credit', label: 'Credit', format: 'currency', align: 'right' },
    ];

    let sumDr = 0;
    let sumCr = 0;

    const rows: ReportRow[] = jvs.map((jv) => {
      const dr = roundMoney(Number(jv.totalDebit || 0));
      const cr = roundMoney(Number(jv.totalCredit || 0));
      sumDr = roundMoney(sumDr + dr);
      sumCr = roundMoney(sumCr + cr);
      return {
        id: jv.id,
        cells: {
          entryNumber: jv.entryNumber,
          entryDate: jv.entryDate.toISOString(),
          sourceType: jv.sourceType,
          referenceNumber: jv.referenceNumber || '—',
          description: formatHistoricalRemark(jv.description, jv.sourceType),
          totalDebit: dr,
          totalCredit: cr,
          status: jv.status,
        },
        childColumns: lineCols,
        children: (jv.lines || []).map((ln) => ({
          id: ln.id,
          cells: {
            account: ln.account ? `${ln.account.accountCode} — ${ln.account.accountName}` : 'Account',
            description: formatHistoricalRemark(ln.description, '—'),
            debit: roundMoney(Number(ln.debit || 0)),
            credit: roundMoney(Number(ln.credit || 0)),
          },
        })),
      };
    });

    return {
      columns: cols,
      rows,
      totals: { entryNumber: `Total (${rows.length} Vouchers)`, totalDebit: sumDr, totalCredit: sumCr },
      kpis: [
        { key: 'cnt', label: 'Journal Vouchers', value: rows.length, formattedValue: rows.length.toLocaleString(), format: 'number', tone: 'primary' },
        { key: 'dr', label: 'Total Debits', value: sumDr, formattedValue: fmtPKR(sumDr), format: 'currency', tone: 'neutral' },
        { key: 'cr', label: 'Total Credits', value: sumCr, formattedValue: fmtPKR(sumCr), format: 'currency', tone: 'success' },
      ],
    };
  }

  private async buildCreditNotesReport(ctx: ScopedContext, _filter: UniversalReportFilter): Promise<RawReportResult> {
    const compWhere = ctx.isAllCompanies ? {} : { companyId: ctx.companyId };
    if (ctx.dealerIds.length === 0) return { columns: [], rows: [], totals: {}, kpis: [] };

    const dateWhere =
      ctx.fromDate || ctx.toDate
        ? {
            entryDate: {
              ...(ctx.fromDate ? { gte: ctx.fromDate } : {}),
              ...(ctx.toDate ? { lte: ctx.toDate } : {}),
            },
          }
        : {};

    const notes = await this.prisma.dealerLedgerEntry.findMany({
      where: {
        ...compWhere,
        dealerId: { in: ctx.dealerIds },
        ...dateWhere,
        OR: [
          { entryType: { in: ['CREDIT_NOTE', 'SHORT_TERM_CREDIT_NOTE', 'CN'] } },
          { voucherNumber: { startsWith: 'CN', mode: 'insensitive' } },
          { description: { contains: 'credit note', mode: 'insensitive' } },
        ],
      },
      orderBy: { entryDate: 'desc' },
    });

    const cols: ReportColumn[] = [
      { key: 'voucherNumber', label: 'Credit Note #', sortable: true },
      { key: 'entryDate', label: 'Date', format: 'date', sortable: true },
      { key: 'dealerName', label: 'Dealer', sortable: true },
      { key: 'territoryName', label: 'Territory', sortable: true },
      { key: 'entryType', label: 'Classification', format: 'badge', sortable: true },
      { key: 'description', label: 'Description', sortable: false },
      { key: 'creditAmount', label: 'Credit Note Amount', format: 'currency', align: 'right', sortable: true },
    ];

    let sumCr = 0;
    const rows: ReportRow[] = notes.map((n) => {
      const dMeta = ctx.dealerMap.get(n.dealerId);
      const amt = roundMoney(Number(n.credit || 0));
      sumCr = roundMoney(sumCr + amt);
      return {
        id: n.id,
        cells: {
          voucherNumber: n.voucherNumber,
          entryDate: n.entryDate.toISOString(),
          dealerName: dMeta?.name || 'Dealer',
          territoryName: dMeta?.territoryName || '—',
          entryType: n.entryType.replace(/_/g, ' '),
          description: formatHistoricalRemark(n.description, 'Credit Note'),
          creditAmount: amt,
        },
        drillDown: {
          type: 'SOURCE_DOCUMENT',
          sourceType: n.salesReturnId ? 'SALES_RETURN' : n.entryType,
          sourceId: n.salesReturnId || n.referenceId || n.id,
          sourceNumber: n.voucherNumber,
        },
      };
    });

    return {
      columns: cols,
      rows,
      totals: { voucherNumber: `Total (${rows.length} Credit Notes)`, creditAmount: sumCr },
      kpis: [
        { key: 'cnt', label: 'Short-Term Credit Notes', value: rows.length, formattedValue: rows.length.toLocaleString(), format: 'number', tone: 'primary' },
        { key: 'tot', label: 'Total Credit Amount', value: sumCr, formattedValue: fmtPKR(sumCr), format: 'currency', tone: 'success' },
      ],
    };
  }
}
