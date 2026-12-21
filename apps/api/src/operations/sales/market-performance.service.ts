/**
 * SHEHSWAR ONE360 - Hierarchical Market Performance & Reporting Engine
 *
 * Implements authoritative mathematical rollups across all market tiers:
 * Group (Company/Group Total) -> Region (BM) -> Zone (AM) -> Territory -> Dealer
 * plus Sales Officer Performance / Ledger (responsible employee, NOT a geographical tier).
 *
 * Strict Financial Filters:
 *   - Sales: Posted Sales Invoices (non-delivery challan) minus Posted Sales Returns in period
 *   - Collections: Authoritative posted Dealer Ledger cash/bank payments + eligible PR collections
 *     (via CollectionMetricsService — excluding drafts, reversals, OTHER PR adjustments, and PR expense lines)
 *   - Outstanding: Actual dealer receivable exposure (from authoritative dealer balances)
 *   - Available Credit: max(0, Credit Limit - Outstanding Exposure)
 *   - Collection %: (Total Collection / Total Net Sales) * 100 (0 when Net Sales <= 0; NOT capped at 100%)
 *   - Company Isolation: Strictly scoped to selected companyId unless authorized Group ('ALL') scope.
 */
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  roundMoney,
  stripInternalEntityCode,
} from '../ledger/collection-metrics.service';

export interface PerformanceFilter {
  companyId?: string;
  startDate?: string;
  endDate?: string;
  month?: number;
  year?: number;
  period?: 'THIS_MONTH' | 'LAST_MONTH' | 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'YTD' | 'ALL_TIME' | 'CUSTOM' | string;
  allTime?: boolean | string;
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
  officerId?: string;
  dealerId?: string;
  scheme?: string;
  search?: string;
}

interface DealerFinancialMetrics {
  dealerId: string;
  companyId: string;
  dealerCode: string;
  dealerName: string;
  phone: string;
  city: string;
  address: string;
  territoryId: string | null;
  zoneId: string | null;
  regionId: string | null;
  assignedOfficerId: string | null;
  assignedOfficerName: string;
  officerIds: Set<string>;
  grossSales: number;
  salesReturns: number;
  actualSales: number; // Net Sales = Gross Sales - Returns
  totalCollection: number;
  outstandingBalance: number;
  rawBalance: number;
  creditLimit: number;
  availableCredit: number;
  collectionPercent: number;
  target: number;
  totalQuantity: number;
  ordersCount: number;
}

@Injectable()
export class MarketPerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collectionMetrics: CollectionMetricsService,
  ) {}

  private isScopedCompany(companyId?: string): boolean {
    return Boolean(companyId && companyId.trim() !== '' && companyId.toLowerCase() !== 'all');
  }

  private companyWhere(companyId?: string): Record<string, any> {
    return this.isScopedCompany(companyId) ? { companyId } : {};
  }

  /**
   * Resolve date filter boundary with rich period presets
   */
  private resolveDateRange(filter?: PerformanceFilter): {
    start: Date;
    end: Date;
    year: number;
    month: number;
    periodLabel: string;
    isAllTime: boolean;
  } {
    const now = new Date();
    const year = filter?.year ? Number(filter.year) : now.getFullYear();
    const month = filter?.month ? Number(filter.month) : now.getMonth() + 1;
    const period = filter?.period ? String(filter.period).toUpperCase() : undefined;
    const isAllTime = filter?.allTime === true || filter?.allTime === 'true' || period === 'ALL_TIME';

    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];

    let start: Date;
    let end: Date;
    let periodLabel: string;

    if (isAllTime) {
      start = new Date('2020-01-01T00:00:00.000Z');
      end = new Date('2035-12-31T23:59:59.999Z');
      periodLabel = 'All Time (Full History)';
    } else if (filter?.startDate && filter?.endDate) {
      start = new Date(filter.startDate);
      end = new Date(filter.endDate);
      end.setHours(23, 59, 59, 999);
      periodLabel = `${start.toLocaleDateString()} - ${end.toLocaleDateString()}`;
    } else if (period === 'LAST_MONTH') {
      const prevMonth = month === 1 ? 12 : month - 1;
      const prevYear = month === 1 ? year - 1 : year;
      start = new Date(prevYear, prevMonth - 1, 1, 0, 0, 0, 0);
      end = new Date(prevYear, prevMonth, 0, 23, 59, 59, 999);
      periodLabel = `${monthNames[prevMonth - 1]} ${prevYear}`;
    } else if (period === 'YTD') {
      start = new Date(year, 0, 1, 0, 0, 0, 0);
      end = new Date(year, 11, 31, 23, 59, 59, 999);
      periodLabel = `Year-to-Date ${year}`;
    } else if (period === 'Q1') {
      start = new Date(year, 0, 1, 0, 0, 0, 0);
      end = new Date(year, 3, 0, 23, 59, 59, 999);
      periodLabel = `Q1 ${year}`;
    } else if (period === 'Q2') {
      start = new Date(year, 3, 1, 0, 0, 0, 0);
      end = new Date(year, 6, 0, 23, 59, 59, 999);
      periodLabel = `Q2 ${year}`;
    } else if (period === 'Q3') {
      start = new Date(year, 6, 1, 0, 0, 0, 0);
      end = new Date(year, 9, 0, 23, 59, 59, 999);
      periodLabel = `Q3 ${year}`;
    } else if (period === 'Q4') {
      start = new Date(year, 9, 1, 0, 0, 0, 0);
      end = new Date(year, 12, 0, 23, 59, 59, 999);
      periodLabel = `Q4 ${year}`;
    } else {
      start = new Date(year, month - 1, 1, 0, 0, 0, 0);
      end = new Date(year, month, 0, 23, 59, 59, 999);
      periodLabel = `${monthNames[month - 1]} ${year}`;
    }

    return { start, end, year, month, periodLabel, isAllTime };
  }

  /**
   * Base query condition for posted sales invoices only
   */
  private baseWhere(companyId: string, start: Date, end: Date, isAllTime: boolean = false) {
    const where: any = {
      AND: [
        { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
        { financialPostingStatus: { not: 'REVERSED' } },
      ],
      isDeliveryChallan: { not: true },
      ...this.companyWhere(companyId),
    };
    if (!isAllTime) {
      where.invoiceDate = { gte: start, lte: end };
    }
    return where;
  }

  private baseReturnWhere(companyId: string, start: Date, end: Date, isAllTime: boolean = false) {
    const where: any = {
      AND: [
        { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
        { financialPostingStatus: { not: 'REVERSED' } },
      ],
      ...this.companyWhere(companyId),
    };
    if (!isAllTime) {
      where.returnDate = { gte: start, lte: end };
    }
    return where;
  }

  /**
   * Resolve attribution fallback:
   * Uses invoice's snapshot field first, and falls back to dealer -> territory -> zone -> region
   */
  private getEffectiveAttribution(inv: any) {
    const regionId = inv.regionId || inv.dealer?.territory?.zone?.regionId || null;
    const zoneId = inv.zoneId || inv.dealer?.territory?.zoneId || null;
    const territoryId = inv.territoryId || inv.dealer?.territoryId || null;
    const salesOfficerId =
      inv.salesOfficerId ||
      inv.dealer?.assignedFieldOfficerId ||
      inv.dealer?.territory?.managerId ||
      null;
    return { regionId, zoneId, territoryId, salesOfficerId };
  }

  private aggregateTopProducts(invoices: any[], totalRevenue: number) {
    const map = new Map<string, { productName: string; packing: string; quantitySold: number; salesAmount: number }>();
    for (const inv of invoices) {
      for (const item of inv.items || []) {
        const name = stripInternalEntityCode(item.productName || 'Agricultural Formulation') || 'Agricultural Formulation';
        const pack = item.packing || 'Commercial Pack';
        const key = `${name}_${pack}`;
        if (!map.has(key)) {
          map.set(key, { productName: name, packing: pack, quantitySold: 0, salesAmount: 0 });
        }
        const p = map.get(key)!;
        const q = Number(item.quantity || 0);
        p.quantitySold += q;
        p.salesAmount += Number(item.netAmount || q * Number(item.rate || 0) || 0);
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.salesAmount - a.salesAmount)
      .slice(0, 15)
      .map((p) => ({
        ...p,
        salesAmount: roundMoney(p.salesAmount),
        shareOfTotalPercent: totalRevenue > 0 ? Number(((p.salesAmount / totalRevenue) * 100).toFixed(1)) : 0,
      }));
  }

  /**
   * Load authoritative dealer financials (sales returns, collections, outstanding, credit limits)
   * strictly isolated by companyId. Deduplicates dealers to prevent any double counting.
   */
  private async loadDealerFinancialContext(
    companyId: string,
    start: Date,
    end: Date,
    isAllTime: boolean,
    dealerFilterWhere?: Record<string, any>,
  ) {
    const compFilter = this.companyWhere(companyId);

    const [dealers, returns, collections] = await Promise.all([
      this.prisma.dealer.findMany({
        where: {
          ...compFilter,
          deletedAt: null,
          ...(dealerFilterWhere || {}),
        },
        select: {
          id: true,
          companyId: true,
          code: true,
          name: true,
          phone: true,
          city: true,
          address: true,
          creditLimit: true,
          currentBalance: true,
          monthlySalesTarget: true,
          annualAgreementTarget: true,
          territoryId: true,
          assignedFieldOfficerId: true,
          territory: {
            select: {
              id: true,
              zoneId: true,
              managerId: true,
              salesOfficer: { select: { id: true, firstName: true, lastName: true } },
              zone: {
                select: {
                  id: true,
                  regionId: true,
                },
              },
            },
          },
          assignedOfficer: {
            select: { id: true, firstName: true, lastName: true },
          },
          officerAssignments: {
            select: { userId: true },
          },
        },
      }),
      this.prisma.salesReturn.findMany({
        where: this.baseReturnWhere(companyId, start, end, isAllTime),
        select: {
          id: true,
          dealerId: true,
          netAmount: true,
          salesInvoice: {
            select: {
              regionId: true,
              zoneId: true,
              territoryId: true,
              salesOfficerId: true,
            },
          },
        },
      }),
      this.collectionMetrics.getDealerCollections({
        companyId,
        startDate: isAllTime ? undefined : start,
        endDate: isAllTime ? undefined : end,
      }),
    ]);

    const returnsByDealer = new Map<string, number>();
    for (const r of returns) {
      if (!r.dealerId) continue;
      returnsByDealer.set(r.dealerId, roundMoney((returnsByDealer.get(r.dealerId) || 0) + Number(r.netAmount || 0)));
    }

    const dealerMap = new Map<string, DealerFinancialMetrics>();
    for (const d of dealers) {
      const mTarget = Number(d.monthlySalesTarget || 0);
      const aTarget = Number(d.annualAgreementTarget || 0);
      const effTarget = mTarget > 0 ? mTarget : aTarget > 0 ? Math.round(aTarget / 12) : 0;
      const rawBal = roundMoney(Number(d.currentBalance || 0));
      const outstanding = roundMoney(Math.max(0, rawBal));
      const cLimit = roundMoney(Number(d.creditLimit || 0));
      const totalCol = roundMoney(collections.byDealerId.get(d.id) || 0);
      const salesRet = roundMoney(returnsByDealer.get(d.id) || 0);

      const officerIds = new Set<string>();
      if (d.assignedFieldOfficerId) officerIds.add(d.assignedFieldOfficerId);
      for (const oa of d.officerAssignments || []) {
        if (oa.userId) officerIds.add(oa.userId);
      }
      if (officerIds.size === 0 && d.territory?.managerId) {
        officerIds.add(d.territory.managerId);
      }

      const assignedOfficerName = d.assignedOfficer
        ? `${d.assignedOfficer.firstName || ''} ${d.assignedOfficer.lastName || ''}`.trim()
        : d.territory?.salesOfficer
        ? `${d.territory.salesOfficer.firstName || ''} ${d.territory.salesOfficer.lastName || ''}`.trim()
        : 'Unassigned';

      dealerMap.set(d.id, {
        dealerId: d.id,
        companyId: d.companyId,
        dealerCode: d.code || '',
        dealerName: stripInternalEntityCode(d.name || 'Unnamed Dealer') || d.name || 'Unnamed Dealer',
        phone: d.phone || '',
        city: d.city || '',
        address: d.address || '',
        territoryId: d.territoryId || null,
        zoneId: d.territory?.zoneId || null,
        regionId: d.territory?.zone?.regionId || null,
        assignedOfficerId: d.assignedFieldOfficerId || d.territory?.managerId || null,
        assignedOfficerName,
        officerIds,
        grossSales: 0,
        salesReturns: salesRet,
        actualSales: roundMoney(-salesRet),
        totalCollection: totalCol,
        outstandingBalance: outstanding,
        rawBalance: rawBal,
        creditLimit: cLimit,
        availableCredit: computeAvailableCredit(cLimit, outstanding),
        collectionPercent: 0,
        target: effTarget,
        totalQuantity: 0,
        ordersCount: 0,
      });
    }

    return { dealers, dealerMap, returns, returnsByDealer, collections };
  }

  /**
   * Enterprise 4-Tier Market Hierarchy Target & Credit Aggregator (Company-Isolated)
   */
  private async calculateMarketAggregates(companyId?: string) {
    const compFilter = this.companyWhere(companyId);

    const [regions, allTerritories, allCreditLimits, allSalesTargets] = await Promise.all([
      this.prisma.region.findMany({
        where: { ...compFilter, isActive: true },
        include: {
          zones: {
            where: { isActive: true },
            include: {
              territories: {
                where: { isActive: true },
                include: {
                  salesOfficer: {
                    select: { id: true, firstName: true, lastName: true, email: true, phone: true },
                  },
                  userMarketAssignments: {
                    where: { status: 'ACTIVE' },
                    include: {
                      user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.territory.findMany({
        where: {
          isActive: true,
          ...(this.isScopedCompany(companyId) ? { zone: { region: { companyId } } } : {}),
        },
        include: {
          salesOfficer: {
            select: { id: true, firstName: true, lastName: true, email: true, phone: true },
          },
          userMarketAssignments: {
            where: { status: 'ACTIVE' },
            include: {
              user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
            },
          },
        },
      }),
      this.prisma.creditLimit.findMany({
        where: { ...compFilter, level: 'SALES_OFFICER', status: 'ACTIVE' },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.salesTarget.findMany({
        where: { ...compFilter, level: 'SALES_OFFICER', status: 'ACTIVE' },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    const userCreditMap = new Map<string, number>();
    for (const cl of allCreditLimits) {
      userCreditMap.set(cl.entityId, Number(cl.creditLimit || 0));
    }

    const userTargetMap = new Map<string, number>();
    for (const st of allSalesTargets) {
      userTargetMap.set(st.entityId, Number(st.targetAmount || 0));
    }

    const territoryMap = new Map<
      string,
      {
        targetAmount: number;
        creditLimit: number;
        salesOfficersCount: number;
        salesOfficers: Array<{ id: string; name: string; email?: string; phone?: string; targetAmount: number; creditLimit: number }>;
      }
    >();

    for (const t of allTerritories) {
      const distinctOfficers = new Map<string, { id: string; name: string; email?: string; phone?: string }>();
      if (t.salesOfficer?.id) {
        distinctOfficers.set(t.salesOfficer.id, {
          id: t.salesOfficer.id,
          name: `${t.salesOfficer.firstName || ''} ${t.salesOfficer.lastName || ''}`.trim(),
          email: t.salesOfficer.email,
          phone: t.salesOfficer.phone || undefined,
        });
      }
      for (const uma of t.userMarketAssignments || []) {
        if (uma.user?.id) {
          distinctOfficers.set(uma.user.id, {
            id: uma.user.id,
            name: `${uma.user.firstName || ''} ${uma.user.lastName || ''}`.trim(),
            email: uma.user.email,
            phone: uma.user.phone || undefined,
          });
        }
      }

      let tTarget = 0;
      let tCredit = 0;
      const officersList: Array<{ id: string; name: string; email?: string; phone?: string; targetAmount: number; creditLimit: number }> = [];

      for (const [uid, uInfo] of distinctOfficers.entries()) {
        const uTarget = userTargetMap.get(uid) || 0;
        const uCredit = userCreditMap.get(uid) || 0;
        tTarget += uTarget;
        tCredit += uCredit;
        officersList.push({
          id: uid,
          name: uInfo.name,
          email: uInfo.email,
          phone: uInfo.phone,
          targetAmount: uTarget,
          creditLimit: uCredit,
        });
      }

      territoryMap.set(t.id, {
        targetAmount: tTarget,
        creditLimit: tCredit,
        salesOfficersCount: distinctOfficers.size,
        salesOfficers: officersList,
      });
    }

    const zoneMap = new Map<string, { targetAmount: number; creditLimit: number; territoriesCount: number }>();
    const regionMap = new Map<string, { targetAmount: number; creditLimit: number; zonesCount: number }>();

    let totalGroupTarget = 0;
    let totalGroupCredit = 0;

    // Deduplicate officer targets/credits at Zone/Region/Group level when one officer covers multiple territories
    const countedGroupOfficers = new Set<string>();

    for (const r of regions) {
      let regTarget = 0;
      let regCredit = 0;
      const countedRegOfficers = new Set<string>();

      for (const z of r.zones) {
        let zoneTarget = 0;
        let zoneCredit = 0;
        const countedZoneOfficers = new Set<string>();

        for (const t of z.territories) {
          const tAgg = territoryMap.get(t.id);
          if (tAgg) {
            for (const off of tAgg.salesOfficers) {
              if (!countedZoneOfficers.has(off.id)) {
                countedZoneOfficers.add(off.id);
                zoneTarget += off.targetAmount;
                zoneCredit += off.creditLimit;
              }
              if (!countedRegOfficers.has(off.id)) {
                countedRegOfficers.add(off.id);
                regTarget += off.targetAmount;
                regCredit += off.creditLimit;
              }
              if (!countedGroupOfficers.has(off.id)) {
                countedGroupOfficers.add(off.id);
                totalGroupTarget += off.targetAmount;
                totalGroupCredit += off.creditLimit;
              }
            }
          }
        }

        zoneMap.set(z.id, {
          targetAmount: zoneTarget,
          creditLimit: zoneCredit,
          territoriesCount: z.territories.length,
        });
      }

      regionMap.set(r.id, {
        targetAmount: regTarget,
        creditLimit: regCredit,
        zonesCount: r.zones.length,
      });
    }

    return {
      userCreditMap,
      userTargetMap,
      territoryMap,
      zoneMap,
      regionMap,
      totalGroupTarget,
      totalGroupCredit,
    };
  }

  /**
   * 1. GROUP / COMPANY LEVEL PERFORMANCE (With Regional Breakdown)
   */
  async getGroupPerformance(companyId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const where = this.baseWhere(companyId, start, end, isAllTime);
    const compFilter = this.companyWhere(companyId);

    const [invoices, regions, aggregates, finCtx] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          regionId: true,
          zoneId: true,
          territoryId: true,
          salesOfficerId: true,
          dealer: {
            select: {
              id: true,
              territoryId: true,
              assignedFieldOfficerId: true,
              territory: {
                select: {
                  id: true,
                  zoneId: true,
                  managerId: true,
                  zone: { select: { id: true, regionId: true, managerId: true } },
                },
              },
            },
          },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.prisma.region.findMany({
        where: { ...compFilter, isActive: true },
        include: {
          businessManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
          zones: { where: { isActive: true } },
        },
      }),
      this.calculateMarketAggregates(companyId),
      this.loadDealerFinancialContext(companyId, start, end, isAllTime),
    ]);

    let grossSales = 0;
    let totalQty = 0;
    const activeDealersSet = new Set<string>();

    const regionMap = new Map<
      string,
      {
        grossSales: number;
        returns: number;
        collection: number;
        outstanding: number;
        dealerCreditLimit: number;
        qty: number;
        orderCount: number;
        dealers: Set<string>;
      }
    >();
    for (const r of regions) {
      regionMap.set(r.id, {
        grossSales: 0,
        returns: 0,
        collection: 0,
        outstanding: 0,
        dealerCreditLimit: 0,
        qty: 0,
        orderCount: 0,
        dealers: new Set(),
      });
    }

    for (const inv of invoices) {
      const net = Number(inv.netAmount || 0);
      grossSales += net;
      if (inv.dealerId) activeDealersSet.add(inv.dealerId);

      const invQty = inv.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      const { regionId } = this.getEffectiveAttribution(inv);
      const dealerRegionId = (inv.dealer as any)?.territory?.zone?.regionId;
      const effectiveRegionId =
        regionId && regionMap.has(regionId)
          ? regionId
          : dealerRegionId && regionMap.has(dealerRegionId)
          ? dealerRegionId
          : null;
      if (effectiveRegionId) {
        const rData = regionMap.get(effectiveRegionId)!;
        rData.grossSales += net;
        rData.qty += invQty;
        rData.orderCount += 1;
        if (inv.dealerId) rData.dealers.add(inv.dealerId);
      }
    }

    // Roll up Sales Returns, Collections, Outstanding, and Dealer Credit Limits strictly once per unique dealer
    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    for (const dm of finCtx.dealerMap.values()) {
      totalReturns += dm.salesReturns;
      totalCollection += dm.totalCollection;
      totalOutstanding += dm.outstandingBalance;
      totalDealerCreditLimits += dm.creditLimit;

      if (dm.regionId && regionMap.has(dm.regionId)) {
        const rData = regionMap.get(dm.regionId)!;
        rData.returns += dm.salesReturns;
        rData.collection += dm.totalCollection;
        rData.outstanding += dm.outstandingBalance;
        rData.dealerCreditLimit += dm.creditLimit;
      }
    }

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const regionalBreakdown = regions.map((r) => {
      const data = regionMap.get(r.id)!;
      const rAgg = aggregates.regionMap.get(r.id) || { targetAmount: 0, creditLimit: 0, zonesCount: r.zones.length };
      const regionTarget = roundMoney(rAgg.targetAmount);
      const regionCredit = roundMoney(rAgg.creditLimit > 0 ? rAgg.creditLimit : data.dealerCreditLimit);
      const regionSales = roundMoney(data.grossSales - data.returns);
      const regionCollection = roundMoney(data.collection);
      const regionOutstanding = roundMoney(data.outstanding);
      const regionAvailableCredit = computeAvailableCredit(regionCredit, regionOutstanding);
      const regionCollectionPct = computeCollectionPercent(regionCollection, regionSales);

      const achievement = regionTarget > 0 ? (regionSales / regionTarget) * 100 : 0;
      const activeDealers = data.dealers.size;
      const avgDealerSales = activeDealers > 0 ? regionSales / activeDealers : 0;

      return {
        regionId: r.id,
        regionCode: r.code,
        regionName: stripInternalEntityCode(r.name) || r.name,
        businessManager: r.businessManager
          ? `${r.businessManager.firstName} ${r.businessManager.lastName}`.trim()
          : 'Unassigned',
        zonesCount: r.zones.length,
        actualSales: regionSales,
        grossSales: roundMoney(data.grossSales),
        salesReturns: roundMoney(data.returns),
        totalCollection: regionCollection,
        collection: regionCollection,
        outstandingBalance: regionOutstanding,
        outstanding: regionOutstanding,
        target: regionTarget,
        creditLimit: regionCredit,
        availableCredit: regionAvailableCredit,
        collectionPercent: regionCollectionPct,
        achievementPercent: Number(achievement.toFixed(2)),
        totalQuantity: data.qty,
        ordersCount: data.orderCount,
        activeDealers,
        averageDealerSales: Math.round(avgDealerSales),
      };
    });

    const finalGroupTarget = roundMoney(aggregates.totalGroupTarget);
    const finalGroupCredit = roundMoney(
      aggregates.totalGroupCredit > 0 ? aggregates.totalGroupCredit : totalDealerCreditLimits,
    );
    const finalGroupAvailableCredit = computeAvailableCredit(finalGroupCredit, totalOutstanding);
    const groupAchievement = finalGroupTarget > 0 ? (totalRevenue / finalGroupTarget) * 100 : 0;
    const groupCollectionPercent = computeCollectionPercent(totalCollection, totalRevenue);
    const activeDealersCount = activeDealersSet.size;

    return {
      scope: 'GROUP',
      title: 'Punjab Provincial Group Total',
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        grossSales: roundMoney(grossSales),
        salesReturns: roundMoney(totalReturns),
        totalCollection,
        outstandingBalance: totalOutstanding,
        availableCredit: finalGroupAvailableCredit,
        collectionPercent: groupCollectionPercent,
        totalQuantity: totalQty,
        totalOrders: invoices.length,
        activeDealers: activeDealersCount,
        averageDealerSales: activeDealersCount > 0 ? Math.round(totalRevenue / activeDealersCount) : 0,
        target: finalGroupTarget,
        creditLimit: finalGroupCredit,
        achievementPercent: Number(groupAchievement.toFixed(2)),
      },
      regions: regionalBreakdown,
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * 2. REGION LEVEL PERFORMANCE (With Zone Breakdown)
   */
  async getRegionPerformance(companyId: string, regionId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const baseCondition = this.baseWhere(companyId, start, end, isAllTime);
    const compFilter = this.companyWhere(companyId);

    const where: any = {
      ...baseCondition,
      OR: [{ regionId }, { dealer: { territory: { zone: { regionId } } } }],
    };

    const [region, invoices, zones, aggregates, finCtx] = await Promise.all([
      this.prisma.region.findFirst({
        where: { id: regionId, ...compFilter },
        include: {
          businessManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
        },
      }),
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          zoneId: true,
          regionId: true,
          territoryId: true,
          salesOfficerId: true,
          dealer: {
            select: {
              id: true,
              territoryId: true,
              assignedFieldOfficerId: true,
              territory: { select: { id: true, zoneId: true, managerId: true } },
            },
          },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.prisma.zone.findMany({
        where: { regionId, isActive: true },
        include: {
          areaManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
          territories: { where: { isActive: true } },
        },
      }),
      this.calculateMarketAggregates(companyId),
      this.loadDealerFinancialContext(companyId, start, end, isAllTime, {
        territory: { zone: { regionId } },
      }),
    ]);

    if (!region) throw new NotFoundException('Region not found');

    let grossSales = 0;
    let totalQty = 0;
    const activeDealersSet = new Set<string>();

    const zoneMap = new Map<
      string,
      {
        grossSales: number;
        returns: number;
        collection: number;
        outstanding: number;
        dealerCreditLimit: number;
        qty: number;
        orderCount: number;
        dealers: Set<string>;
      }
    >();
    for (const z of zones) {
      zoneMap.set(z.id, {
        grossSales: 0,
        returns: 0,
        collection: 0,
        outstanding: 0,
        dealerCreditLimit: 0,
        qty: 0,
        orderCount: 0,
        dealers: new Set(),
      });
    }

    for (const inv of invoices) {
      const net = Number(inv.netAmount || 0);
      grossSales += net;
      if (inv.dealerId) activeDealersSet.add(inv.dealerId);

      const invQty = inv.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      const { zoneId } = this.getEffectiveAttribution(inv);
      const dealerZoneId = (inv.dealer as any)?.territory?.zoneId;
      const effectiveZoneId =
        zoneId && zoneMap.has(zoneId)
          ? zoneId
          : dealerZoneId && zoneMap.has(dealerZoneId)
          ? dealerZoneId
          : null;
      if (effectiveZoneId) {
        const zData = zoneMap.get(effectiveZoneId)!;
        zData.grossSales += net;
        zData.qty += invQty;
        zData.orderCount += 1;
        if (inv.dealerId) zData.dealers.add(inv.dealerId);
      }
    }

    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    for (const dm of finCtx.dealerMap.values()) {
      totalReturns += dm.salesReturns;
      totalCollection += dm.totalCollection;
      totalOutstanding += dm.outstandingBalance;
      totalDealerCreditLimits += dm.creditLimit;

      if (dm.zoneId && zoneMap.has(dm.zoneId)) {
        const zData = zoneMap.get(dm.zoneId)!;
        zData.returns += dm.salesReturns;
        zData.collection += dm.totalCollection;
        zData.outstanding += dm.outstandingBalance;
        zData.dealerCreditLimit += dm.creditLimit;
      }
    }

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const zonesBreakdown = zones.map((z) => {
      const data = zoneMap.get(z.id)!;
      const zAgg = aggregates.zoneMap.get(z.id) || { targetAmount: 0, creditLimit: 0, territoriesCount: z.territories.length };
      const zoneTarget = roundMoney(zAgg.targetAmount);
      const zoneCredit = roundMoney(zAgg.creditLimit > 0 ? zAgg.creditLimit : data.dealerCreditLimit);
      const zoneSales = roundMoney(data.grossSales - data.returns);
      const zoneCollection = roundMoney(data.collection);
      const zoneOutstanding = roundMoney(data.outstanding);
      const zoneAvailableCredit = computeAvailableCredit(zoneCredit, zoneOutstanding);
      const zoneCollectionPct = computeCollectionPercent(zoneCollection, zoneSales);

      const achievement = zoneTarget > 0 ? (zoneSales / zoneTarget) * 100 : 0;
      const activeDealers = data.dealers.size;
      const avgDealerSales = activeDealers > 0 ? zoneSales / activeDealers : 0;

      return {
        zoneId: z.id,
        zoneCode: z.code,
        zoneName: stripInternalEntityCode(z.name) || z.name,
        areaManager: z.areaManager ? `${z.areaManager.firstName} ${z.areaManager.lastName}`.trim() : 'Unassigned',
        territoriesCount: z.territories.length,
        actualSales: zoneSales,
        grossSales: roundMoney(data.grossSales),
        salesReturns: roundMoney(data.returns),
        totalCollection: zoneCollection,
        collection: zoneCollection,
        outstandingBalance: zoneOutstanding,
        outstanding: zoneOutstanding,
        target: zoneTarget,
        creditLimit: zoneCredit,
        availableCredit: zoneAvailableCredit,
        collectionPercent: zoneCollectionPct,
        achievementPercent: Number(achievement.toFixed(2)),
        totalQuantity: data.qty,
        ordersCount: data.orderCount,
        activeDealers,
        averageDealerSales: Math.round(avgDealerSales),
      };
    });

    const rAgg = aggregates.regionMap.get(region.id) || { targetAmount: 0, creditLimit: 0, zonesCount: zones.length };
    const finalRegionTarget = roundMoney(rAgg.targetAmount);
    const finalRegionCredit = roundMoney(
      rAgg.creditLimit > 0 ? rAgg.creditLimit : totalDealerCreditLimits,
    );
    const finalRegionAvailableCredit = computeAvailableCredit(finalRegionCredit, totalOutstanding);
    const achievementPercent = finalRegionTarget > 0 ? (totalRevenue / finalRegionTarget) * 100 : 0;
    const regionCollectionPercent = computeCollectionPercent(totalCollection, totalRevenue);
    const activeDealersCount = activeDealersSet.size;

    return {
      scope: 'REGION',
      region: {
        id: region.id,
        code: region.code,
        name: stripInternalEntityCode(region.name) || region.name,
        businessManager: region.businessManager
          ? `${region.businessManager.firstName} ${region.businessManager.lastName}`.trim()
          : 'Unassigned',
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        grossSales: roundMoney(grossSales),
        salesReturns: roundMoney(totalReturns),
        totalCollection,
        outstandingBalance: totalOutstanding,
        availableCredit: finalRegionAvailableCredit,
        collectionPercent: regionCollectionPercent,
        totalQuantity: totalQty,
        totalOrders: invoices.length,
        activeDealers: activeDealersCount,
        averageDealerSales: activeDealersCount > 0 ? Math.round(totalRevenue / activeDealersCount) : 0,
        target: finalRegionTarget,
        creditLimit: finalRegionCredit,
        achievementPercent: Number(achievementPercent.toFixed(2)),
      },
      zones: zonesBreakdown,
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * 3. ZONE LEVEL PERFORMANCE (With Territory Breakdown)
   */
  async getZonePerformance(companyId: string, zoneId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const baseCondition = this.baseWhere(companyId, start, end, isAllTime);

    const where: any = {
      ...baseCondition,
      OR: [{ zoneId }, { dealer: { territory: { zoneId } } }],
    };

    const zoneWhere: any = {
      id: zoneId,
      ...(this.isScopedCompany(companyId) ? { region: { companyId } } : {}),
    };

    const [zone, invoices, territories, aggregates, finCtx] = await Promise.all([
      this.prisma.zone.findFirst({
        where: zoneWhere,
        include: {
          region: true,
          areaManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
        },
      }),
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          territoryId: true,
          zoneId: true,
          salesOfficerId: true,
          dealer: { select: { id: true, territoryId: true, assignedFieldOfficerId: true } },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.prisma.territory.findMany({
        where: { zoneId, isActive: true },
        include: {
          salesOfficer: { select: { id: true, firstName: true, lastName: true, phone: true } },
          dealers: {
            where: { deletedAt: null, ...this.companyWhere(companyId) },
            select: { id: true, name: true, code: true, monthlySalesTarget: true, annualAgreementTarget: true, assignedFieldOfficerId: true },
          },
          userMarketAssignments: { where: { status: 'ACTIVE' }, select: { userId: true } },
        },
      }),
      this.calculateMarketAggregates(companyId),
      this.loadDealerFinancialContext(companyId, start, end, isAllTime, {
        territory: { zoneId },
      }),
    ]);

    if (!zone) throw new NotFoundException('Zone not found');

    let grossSales = 0;
    let totalQty = 0;
    const activeDealersSet = new Set<string>();

    const terrMap = new Map<
      string,
      {
        grossSales: number;
        returns: number;
        collection: number;
        outstanding: number;
        dealerCreditLimit: number;
        qty: number;
        orderCount: number;
        dealers: Set<string>;
      }
    >();
    for (const t of territories) {
      terrMap.set(t.id, {
        grossSales: 0,
        returns: 0,
        collection: 0,
        outstanding: 0,
        dealerCreditLimit: 0,
        qty: 0,
        orderCount: 0,
        dealers: new Set(),
      });
    }

    for (const inv of invoices) {
      const net = Number(inv.netAmount || 0);
      grossSales += net;
      if (inv.dealerId) activeDealersSet.add(inv.dealerId);

      const invQty = inv.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      const { territoryId } = this.getEffectiveAttribution(inv);
      const dealerTerritoryId = (inv.dealer as any)?.territoryId;
      const effectiveTerritoryId =
        territoryId && terrMap.has(territoryId)
          ? territoryId
          : dealerTerritoryId && terrMap.has(dealerTerritoryId)
          ? dealerTerritoryId
          : null;
      if (effectiveTerritoryId) {
        const tData = terrMap.get(effectiveTerritoryId)!;
        tData.grossSales += net;
        tData.qty += invQty;
        tData.orderCount += 1;
        if (inv.dealerId) tData.dealers.add(inv.dealerId);
      }
    }

    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    for (const dm of finCtx.dealerMap.values()) {
      totalReturns += dm.salesReturns;
      totalCollection += dm.totalCollection;
      totalOutstanding += dm.outstandingBalance;
      totalDealerCreditLimits += dm.creditLimit;

      if (dm.territoryId && terrMap.has(dm.territoryId)) {
        const tData = terrMap.get(dm.territoryId)!;
        tData.returns += dm.salesReturns;
        tData.collection += dm.totalCollection;
        tData.outstanding += dm.outstandingBalance;
        tData.dealerCreditLimit += dm.creditLimit;
      }
    }

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const territoryBreakdown = territories.map((t) => {
      const data = terrMap.get(t.id)!;
      const tAgg = aggregates.territoryMap.get(t.id) || { targetAmount: 0, creditLimit: 0, salesOfficersCount: 0, salesOfficers: [] };
      const territoryTarget = roundMoney(tAgg.targetAmount);
      const territoryCredit = roundMoney(tAgg.creditLimit > 0 ? tAgg.creditLimit : data.dealerCreditLimit);
      const territorySales = roundMoney(data.grossSales - data.returns);
      const territoryCollection = roundMoney(data.collection);
      const territoryOutstanding = roundMoney(data.outstanding);
      const territoryAvailableCredit = computeAvailableCredit(territoryCredit, territoryOutstanding);
      const territoryCollectionPct = computeCollectionPercent(territoryCollection, territorySales);

      const achievement = territoryTarget > 0 ? (territorySales / territoryTarget) * 100 : 0;
      const assignedCount = t.dealers?.length || 0;
      const activeDealers = data.dealers.size;
      const avgDealerSales = activeDealers > 0 ? territorySales / activeDealers : 0;

      return {
        territoryId: t.id,
        territoryCode: t.code,
        territoryName: stripInternalEntityCode(t.name) || t.name,
        primaryOfficer: t.salesOfficer ? `${t.salesOfficer.firstName} ${t.salesOfficer.lastName}`.trim() : 'Unassigned',
        salesOfficersCount: tAgg.salesOfficersCount,
        salesOfficers: tAgg.salesOfficers,
        actualSales: territorySales,
        grossSales: roundMoney(data.grossSales),
        salesReturns: roundMoney(data.returns),
        totalCollection: territoryCollection,
        collection: territoryCollection,
        outstandingBalance: territoryOutstanding,
        outstanding: territoryOutstanding,
        target: territoryTarget,
        creditLimit: territoryCredit,
        availableCredit: territoryAvailableCredit,
        collectionPercent: territoryCollectionPct,
        achievementPercent: Number(achievement.toFixed(2)),
        totalQuantity: data.qty,
        ordersCount: data.orderCount,
        activeDealers,
        assignedDealers: assignedCount,
        averageDealerSales: Math.round(avgDealerSales),
      };
    });

    const zAgg = aggregates.zoneMap.get(zone.id) || { targetAmount: 0, creditLimit: 0, territoriesCount: territories.length };
    const finalZoneTarget = roundMoney(zAgg.targetAmount);
    const finalZoneCredit = roundMoney(zAgg.creditLimit > 0 ? zAgg.creditLimit : totalDealerCreditLimits);
    const finalZoneAvailableCredit = computeAvailableCredit(finalZoneCredit, totalOutstanding);
    const achievementPercent = finalZoneTarget > 0 ? (totalRevenue / finalZoneTarget) * 100 : 0;
    const zoneCollectionPercent = computeCollectionPercent(totalCollection, totalRevenue);
    const activeDealersCount = activeDealersSet.size;

    return {
      scope: 'ZONE',
      zone: {
        id: zone.id,
        code: zone.code,
        name: stripInternalEntityCode(zone.name) || zone.name,
        regionName: stripInternalEntityCode(zone.region?.name || '') || zone.region?.name,
        areaManager: zone.areaManager ? `${zone.areaManager.firstName} ${zone.areaManager.lastName}`.trim() : 'Unassigned',
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        grossSales: roundMoney(grossSales),
        salesReturns: roundMoney(totalReturns),
        totalCollection,
        outstandingBalance: totalOutstanding,
        availableCredit: finalZoneAvailableCredit,
        collectionPercent: zoneCollectionPercent,
        totalQuantity: totalQty,
        totalOrders: invoices.length,
        activeDealers: activeDealersCount,
        averageDealerSales: activeDealersCount > 0 ? Math.round(totalRevenue / activeDealersCount) : 0,
        target: finalZoneTarget,
        creditLimit: finalZoneCredit,
        achievementPercent: Number(achievementPercent.toFixed(2)),
      },
      territories: territoryBreakdown,
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * 4. TERRITORY LEVEL PERFORMANCE (With Sales Officers & Dealers Breakdown)
   */
  async getTerritoryPerformance(companyId: string, territoryId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const baseCondition = this.baseWhere(companyId, start, end, isAllTime);
    const compFilter = this.companyWhere(companyId);

    const where: any = {
      ...baseCondition,
      OR: [{ territoryId }, { dealer: { territoryId } }],
    };

    const territoryWhere: any = {
      id: territoryId,
      ...(this.isScopedCompany(companyId) ? { zone: { region: { companyId } } } : {}),
    };

    const [territory, invoices, aggregates] = await Promise.all([
      this.prisma.territory.findFirst({
        where: territoryWhere,
        include: {
          zone: { include: { region: true } },
          salesOfficer: true,
          dealers: {
            where: { deletedAt: null, ...compFilter },
            select: {
              id: true,
              code: true,
              name: true,
              phone: true,
              city: true,
              creditLimit: true,
              currentBalance: true,
              assignedFieldOfficerId: true,
              monthlySalesTarget: true,
              annualAgreementTarget: true,
            },
          },
          userMarketAssignments: {
            where: { status: 'ACTIVE' },
            include: {
              user: { select: { id: true, firstName: true, lastName: true, phone: true } },
            },
          },
        },
      }),
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          salesOfficerId: true,
          territoryId: true,
          dealer: { select: { id: true, code: true, name: true, city: true, address: true, assignedFieldOfficerId: true } },
          salesOfficer: { select: { id: true, firstName: true, lastName: true } },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.calculateMarketAggregates(companyId),
    ]);

    if (!territory) throw new NotFoundException('Territory not found');

    const tAgg = aggregates.territoryMap.get(territory.id) || {
      targetAmount: 0,
      creditLimit: 0,
      salesOfficersCount: 0,
      salesOfficers: [],
    };

    const territoryOfficerIds = [
      territory.salesOfficer?.id,
      territory.managerId,
      ...((territory as any).userMarketAssignments || []).map((uma: any) => uma.userId || uma.user?.id),
      ...tAgg.salesOfficers.map((o: any) => o.id),
    ].filter(Boolean) as string[];

    // Load territory dealers (company-isolated!) + their collections & returns.
    // Dealers with an explicit territoryId belong ONLY to that territory (prevents multi-territory officer double-counting).
    const finCtx = await this.loadDealerFinancialContext(companyId, start, end, isAllTime, {
      OR: [
        { territoryId: territory.id },
        ...(territoryOfficerIds.length > 0
          ? [
              { territoryId: null, assignedFieldOfficerId: { in: territoryOfficerIds } },
              { territoryId: null, officerAssignments: { some: { userId: { in: territoryOfficerIds } } } },
            ]
          : []),
      ],
    });

    // Build per-dealer metrics map
    const dealerMetricsMap = new Map<string, any>();
    for (const dm of finCtx.dealerMap.values()) {
      dealerMetricsMap.set(dm.dealerId, {
        dealerId: dm.dealerId,
        dealerCode: dm.dealerCode,
        dealerName: dm.dealerName,
        phone: dm.phone,
        city: dm.city,
        address: dm.address,
        assignedOfficerId: dm.assignedOfficerId,
        assignedOfficer: dm.assignedOfficerName,
        grossSales: 0,
        salesReturns: dm.salesReturns,
        actualSales: 0,
        totalCollection: dm.totalCollection,
        collection: dm.totalCollection,
        outstandingBalance: dm.outstandingBalance,
        outstanding: dm.outstandingBalance,
        currentBalance: dm.rawBalance,
        usedCredit: dm.outstandingBalance,
        pendingCredit: dm.availableCredit,
        availableCredit: dm.availableCredit,
        creditLimit: dm.creditLimit,
        target: dm.target,
        totalQuantity: 0,
        ordersCount: 0,
      });
    }

    // Build officer map
    const officerMap = new Map<
      string,
      {
        officerName: string;
        grossSales: number;
        returns: number;
        collection: number;
        outstanding: number;
        dealerCreditLimit: number;
        qty: number;
        orderCount: number;
        dealers: Set<string>;
        countedDealers: Set<string>;
      }
    >();

    const ensureOfficer = (id: string, name: string) => {
      if (!officerMap.has(id)) {
        officerMap.set(id, {
          officerName: name,
          grossSales: 0,
          returns: 0,
          collection: 0,
          outstanding: 0,
          dealerCreditLimit: 0,
          qty: 0,
          orderCount: 0,
          dealers: new Set(),
          countedDealers: new Set(),
        });
      }
      return officerMap.get(id)!;
    };

    if (territory.salesOfficer) {
      ensureOfficer(
        territory.salesOfficer.id,
        `${territory.salesOfficer.firstName || ''} ${territory.salesOfficer.lastName || ''}`.trim() || 'Sales Officer',
      );
    }
    for (const uma of (territory as any).userMarketAssignments || []) {
      if (uma.user) {
        ensureOfficer(
          uma.user.id,
          `${uma.user.firstName || ''} ${uma.user.lastName || ''}`.trim() || 'Sales Officer',
        );
      }
    }
    for (const off of tAgg.salesOfficers) {
      ensureOfficer(off.id, off.name);
    }

    let grossSales = 0;
    let totalQty = 0;
    const activeDealersSet = new Set<string>();

    for (const inv of invoices) {
      const net = Number(inv.netAmount || 0);
      grossSales += net;
      if (inv.dealerId) activeDealersSet.add(inv.dealerId);

      const invQty = inv.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      if (inv.dealerId) {
        if (!dealerMetricsMap.has(inv.dealerId)) {
          dealerMetricsMap.set(inv.dealerId, {
            dealerId: inv.dealerId,
            dealerCode: (inv.dealer as any)?.code || '',
            dealerName: stripInternalEntityCode((inv.dealer as any)?.name || 'Direct Dealer') || 'Direct Dealer',
            phone: '',
            city: (inv.dealer as any)?.city || '',
            address: (inv.dealer as any)?.address || '',
            assignedOfficerId: inv.salesOfficerId || null,
            assignedOfficer: inv.salesOfficer ? `${inv.salesOfficer.firstName} ${inv.salesOfficer.lastName}`.trim() : 'Unassigned',
            grossSales: 0,
            salesReturns: 0,
            actualSales: 0,
            totalCollection: 0,
            collection: 0,
            outstandingBalance: 0,
            outstanding: 0,
            currentBalance: 0,
            usedCredit: 0,
            pendingCredit: 0,
            availableCredit: 0,
            creditLimit: 0,
            target: 0,
            totalQuantity: 0,
            ordersCount: 0,
          });
        }
        const dEntry = dealerMetricsMap.get(inv.dealerId)!;
        dEntry.grossSales += net;
        dEntry.totalQuantity += invQty;
        dEntry.ordersCount += 1;
      }

      const { salesOfficerId } = this.getEffectiveAttribution(inv);
      const soId = salesOfficerId || 'UNASSIGNED';
      const soName = inv.salesOfficer
        ? `${inv.salesOfficer.firstName} ${inv.salesOfficer.lastName}`.trim()
        : soId !== 'UNASSIGNED' && territory.salesOfficer?.id === soId
        ? `${territory.salesOfficer?.firstName || ''} ${territory.salesOfficer?.lastName || ''}`.trim()
        : 'Direct / Unassigned';

      const oData = ensureOfficer(soId, soName);
      oData.grossSales += net;
      oData.qty += invQty;
      oData.orderCount += 1;
      if (inv.dealerId) oData.dealers.add(inv.dealerId);
    }

    // Aggregate dealer returns, collections, outstanding, credit limits into territory & officers without double counting
    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    for (const d of dealerMetricsMap.values()) {
      d.actualSales = roundMoney(d.grossSales - d.salesReturns);
      d.collectionPercent = computeCollectionPercent(d.totalCollection, d.actualSales);
      totalReturns += d.salesReturns;
      totalCollection += d.totalCollection;
      totalOutstanding += d.outstandingBalance;
      totalDealerCreditLimits += d.creditLimit;

      const soId = d.assignedOfficerId || territory.salesOfficer?.id || 'UNASSIGNED';
      const oData = ensureOfficer(soId, d.assignedOfficer || 'Direct / Unassigned');
      if (!oData.countedDealers.has(d.dealerId)) {
        oData.countedDealers.add(d.dealerId);
        oData.returns += d.salesReturns;
        oData.collection += d.totalCollection;
        oData.outstanding += d.outstandingBalance;
        oData.dealerCreditLimit += d.creditLimit;
      }
    }

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const dealers = Array.from(dealerMetricsMap.values())
      .map((d) => {
        const ach = d.target > 0 ? (d.actualSales / d.target) * 100 : d.actualSales > 0 ? 100 : 0;
        return {
          ...d,
          grossSales: roundMoney(d.grossSales),
          salesReturns: roundMoney(d.salesReturns),
          achievementPercent: Number(ach.toFixed(2)),
        };
      })
      .sort((a, b) => b.actualSales - a.actualSales);

    const officers = Array.from(officerMap.entries()).map(([officerId, data]) => {
      const officerTarget = roundMoney(aggregates.userTargetMap.get(officerId) || 0);
      const officerCredit = roundMoney(
        (aggregates.userCreditMap.get(officerId) || 0) > 0
          ? aggregates.userCreditMap.get(officerId)!
          : data.dealerCreditLimit,
      );
      const officerSales = roundMoney(data.grossSales - data.returns);
      const officerCollection = roundMoney(data.collection);
      const officerOutstanding = roundMoney(data.outstanding);
      const officerAvailableCredit = computeAvailableCredit(officerCredit, officerOutstanding);
      const officerCollectionPct = computeCollectionPercent(officerCollection, officerSales);
      const achievement = officerTarget > 0 ? (officerSales / officerTarget) * 100 : 0;
      const assignedCount = data.countedDealers.size;
      const activeDealers = data.dealers.size;

      return {
        officerId,
        officerName: data.officerName,
        actualSales: officerSales,
        totalCollection: officerCollection,
        collection: officerCollection,
        outstandingBalance: officerOutstanding,
        outstanding: officerOutstanding,
        target: officerTarget,
        creditLimit: officerCredit,
        availableCredit: officerAvailableCredit,
        collectionPercent: officerCollectionPct,
        achievementPercent: Number(achievement.toFixed(2)),
        totalQuantity: data.qty,
        ordersCount: data.orderCount,
        activeDealers,
        assignedDealers: assignedCount,
        averageDealerSales: activeDealers > 0 ? Math.round(officerSales / activeDealers) : 0,
      };
    });

    const finalTerritoryTarget = roundMoney(tAgg.targetAmount);
    const finalTerritoryCredit = roundMoney(
      tAgg.creditLimit > 0 ? tAgg.creditLimit : totalDealerCreditLimits,
    );
    const finalTerritoryAvailableCredit = computeAvailableCredit(finalTerritoryCredit, totalOutstanding);
    const achievementPercent = finalTerritoryTarget > 0 ? (totalRevenue / finalTerritoryTarget) * 100 : 0;
    const territoryCollectionPercent = computeCollectionPercent(totalCollection, totalRevenue);
    const activeDealersCount = activeDealersSet.size;

    return {
      scope: 'TERRITORY',
      territory: {
        id: territory.id,
        code: territory.code,
        name: stripInternalEntityCode(territory.name) || territory.name,
        zoneName: stripInternalEntityCode(territory.zone?.name || '') || territory.zone?.name,
        regionName: stripInternalEntityCode(territory.zone?.region?.name || '') || territory.zone?.region?.name,
        assignedOfficer: territory.salesOfficer
          ? `${territory.salesOfficer.firstName} ${territory.salesOfficer.lastName}`.trim()
          : tAgg.salesOfficers[0]?.name || 'Unassigned',
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        grossSales: roundMoney(grossSales),
        salesReturns: roundMoney(totalReturns),
        totalCollection,
        outstandingBalance: totalOutstanding,
        availableCredit: finalTerritoryAvailableCredit,
        collectionPercent: territoryCollectionPercent,
        totalQuantity: totalQty,
        totalOrders: invoices.length,
        activeDealers: activeDealersCount,
        averageDealerSales: activeDealersCount > 0 ? Math.round(totalRevenue / activeDealersCount) : 0,
        target: finalTerritoryTarget,
        creditLimit: finalTerritoryCredit,
        achievementPercent: Number(achievementPercent.toFixed(2)),
      },
      dealers,
      officers,
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * 5. SALES OFFICER PERFORMANCE / LEDGER (With Real Salary, Expenses, Collection & Dealer Breakdown)
   */
  async getOfficerPerformance(companyId: string, officerId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const baseCondition = this.baseWhere(companyId, start, end, isAllTime);
    const compFilter = this.companyWhere(companyId);

    const where: any = {
      ...baseCondition,
      OR: [
        { salesOfficerId: officerId },
        { dealer: { assignedFieldOfficerId: officerId } },
        { dealer: { officerAssignments: { some: { userId: officerId } } } },
      ],
    };
    if (filter?.territoryId) {
      where.territoryId = filter.territoryId;
    }

    const [officer, invoices, assignedDealers, assignments, aggregates] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: officerId },
        select: { id: true, firstName: true, lastName: true, phone: true, employeeId: true },
      }),
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          territoryId: true,
          dealer: {
            select: {
              id: true,
              code: true,
              name: true,
              city: true,
              address: true,
              creditLimit: true,
              currentBalance: true,
              annualAgreementTarget: true,
              monthlySalesTarget: true,
            },
          },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.prisma.dealer.findMany({
        where: {
          ...compFilter,
          deletedAt: null,
          OR: [
            { assignedFieldOfficerId: officerId },
            { officerAssignments: { some: { userId: officerId } } },
            ...(filter?.territoryId ? [{ territoryId: filter.territoryId }] : []),
          ],
        },
        select: {
          id: true,
          code: true,
          name: true,
          city: true,
          address: true,
          creditLimit: true,
          currentBalance: true,
          annualAgreementTarget: true,
          monthlySalesTarget: true,
          territoryId: true,
        },
      }),
      this.prisma.userMarketAssignment.findMany({
        where: { userId: officerId, status: 'ACTIVE' },
        include: { territory: true, zone: true, region: true },
      }),
      this.calculateMarketAggregates(companyId),
    ]);

    // Deduplicated dealer set for this officer (prevents double counting across multi-territory assignments)
    const dealerIdSet = new Set<string>();
    for (const d of assignedDealers) dealerIdSet.add(d.id);
    for (const inv of invoices) if (inv.dealerId) dealerIdSet.add(inv.dealerId);
    const dealerIds = Array.from(dealerIdSet);

    const dateFilter = isAllTime ? undefined : { gte: start, lte: end };

    // Fetch real Collections, Sales Returns, Salary Payments, and Employee Expenses in parallel
    const [collections, returns, salaryPayments, vehicleExpenses, generalExpenses] = await Promise.all([
      this.collectionMetrics.getDealerCollections({
        companyId,
        dealerIds,
        startDate: isAllTime ? undefined : start,
        endDate: isAllTime ? undefined : end,
      }),
      dealerIds.length > 0
        ? this.prisma.salesReturn.findMany({
            where: {
              ...this.baseReturnWhere(companyId, start, end, isAllTime),
              dealerId: { in: dealerIds },
            },
            select: { dealerId: true, netAmount: true },
          })
        : Promise.resolve([]),
      officer?.employeeId
        ? this.prisma.employeeSalaryPayment.findMany({
            where: {
              ...compFilter,
              employeeId: officer.employeeId,
              status: 'POSTED',
              ...(dateFilter ? { paymentDate: dateFilter } : {}),
            },
            select: { netPaid: true },
          })
        : Promise.resolve([]),
      officer?.employeeId
        ? this.prisma.vehicleExpense.findMany({
            where: {
              ...compFilter,
              employeeId: officer.employeeId,
              status: 'POSTED',
              approvalStatus: { in: ['APPROVED', 'POSTED'] },
              OR: [{ expenseType: 'FUEL' }, { isEmployeeCost: true }],
              ...(dateFilter ? { expenseDate: dateFilter } : {}),
            },
            select: { totalAmount: true },
          })
        : Promise.resolve([]),
      officer?.employeeId
        ? this.prisma.expenseEntry.findMany({
            where: {
              ...compFilter,
              employeeId: officer.employeeId,
              isEmployeeCost: true,
              status: 'POSTED',
              approvalStatus: { in: ['APPROVED', 'POSTED'] },
              ...(dateFilter ? { expenseDate: dateFilter } : {}),
            },
            select: { amount: true },
          })
        : Promise.resolve([]),
    ]);

    const returnsByDealer = new Map<string, number>();
    for (const r of returns) {
      returnsByDealer.set(r.dealerId, roundMoney((returnsByDealer.get(r.dealerId) || 0) + Number(r.netAmount || 0)));
    }

    let grossSales = 0;
    let totalQty = 0;
    const seenInvoiceIds = new Set<string>();
    const dealerMap = new Map<string, { dealer: any; grossSales: number; qty: number; orderCount: number }>();

    for (const ad of assignedDealers) {
      dealerMap.set(ad.id, { dealer: ad, grossSales: 0, qty: 0, orderCount: 0 });
    }

    for (const inv of invoices) {
      if (seenInvoiceIds.has(inv.id)) continue;
      seenInvoiceIds.add(inv.id);

      const net = Number(inv.netAmount || 0);
      grossSales += net;

      const invQty = inv.items.reduce((s, it) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      if (!dealerMap.has(inv.dealerId)) {
        dealerMap.set(inv.dealerId, { dealer: inv.dealer, grossSales: 0, qty: 0, orderCount: 0 });
      }
      const dData = dealerMap.get(inv.dealerId)!;
      dData.grossSales += net;
      dData.qty += invQty;
      dData.orderCount += 1;
    }

    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    const dealers = Array.from(dealerMap.values()).map((d) => {
      const dealerId = d.dealer?.id;
      const dReturns = roundMoney(returnsByDealer.get(dealerId) || 0);
      const dSales = roundMoney(d.grossSales - dReturns);
      const dCollection = roundMoney(collections.byDealerId.get(dealerId) || 0);
      const dOutstanding = roundMoney(Math.max(0, Number(d.dealer?.currentBalance || 0)));
      const dCreditLimit = roundMoney(Number(d.dealer?.creditLimit || 0));
      const dAvailableCredit = computeAvailableCredit(dCreditLimit, dOutstanding);
      const dCollectionPct = computeCollectionPercent(dCollection, dSales);

      totalReturns += dReturns;
      totalCollection += dCollection;
      totalOutstanding += dOutstanding;
      totalDealerCreditLimits += dCreditLimit;

      const mTarget = Number(d.dealer?.monthlySalesTarget || 0);
      const aTarget = Number(d.dealer?.annualAgreementTarget || 0);
      const monthlyTarget = mTarget > 0 ? mTarget : aTarget > 0 ? Math.round(aTarget / 12) : 0;
      const achievement = monthlyTarget > 0 ? (dSales / monthlyTarget) * 100 : 0;

      return {
        dealerId,
        dealerCode: d.dealer?.code,
        dealerName: stripInternalEntityCode(d.dealer?.name) || d.dealer?.name,
        city: d.dealer?.city || '—',
        address: d.dealer?.address || '',
        target: monthlyTarget,
        monthlyTarget,
        actualSales: dSales,
        grossSales: roundMoney(d.grossSales),
        salesReturns: dReturns,
        totalCollection: dCollection,
        collection: dCollection,
        outstandingBalance: dOutstanding,
        outstanding: dOutstanding,
        creditLimit: dCreditLimit,
        availableCredit: dAvailableCredit,
        collectionPercent: dCollectionPct,
        achievementPercent: Number(achievement.toFixed(2)),
        totalQuantity: d.qty,
        ordersCount: d.orderCount,
      };
    });

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const officerTarget = roundMoney(aggregates.userTargetMap.get(officerId) || 0);
    const officerCredit = roundMoney(
      (aggregates.userCreditMap.get(officerId) || 0) > 0
        ? aggregates.userCreditMap.get(officerId)!
        : totalDealerCreditLimits,
    );
    const availableCredit = computeAvailableCredit(officerCredit, totalOutstanding);
    const achievementPercent = officerTarget > 0 ? (totalRevenue / officerTarget) * 100 : 0;
    const collectionPercent = computeCollectionPercent(totalCollection, totalRevenue);

    const totalSalary = roundMoney(salaryPayments.reduce((s, p) => s + Number(p.netPaid || 0), 0));
    const totalExpenses = roundMoney(
      vehicleExpenses.reduce((s, e) => s + Number(e.totalAmount || 0), 0) +
        generalExpenses.reduce((s, e) => s + Number(e.amount || 0), 0),
    );
    const totalCost = roundMoney(totalSalary + totalExpenses);
    const salaryAndExpensePercent =
      totalRevenue > 0 ? Math.round((totalCost / totalRevenue) * 10000) / 100 : 0;
    const creditExposurePercent =
      officerCredit > 0
        ? Math.round((totalOutstanding / officerCredit) * 10000) / 100
        : totalRevenue > 0
        ? Math.round((totalOutstanding / totalRevenue) * 10000) / 100
        : 0;

    const activeDealersCount = dealers.filter((d) => d.actualSales > 0).length;

    return {
      scope: 'OFFICER',
      officer: {
        id: officer?.id || officerId,
        employeeId: officer?.employeeId || null,
        name: officer ? `${officer.firstName} ${officer.lastName}`.trim() : 'Sales Officer',
        phone: officer?.phone,
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        grossSales: roundMoney(grossSales),
        salesReturns: roundMoney(totalReturns),
        totalCollection,
        collectionPercent,
        outstandingBalance: totalOutstanding,
        creditLimit: officerCredit,
        availableCredit,
        creditExposurePercent,
        totalSalary,
        totalExpenses,
        totalSalaryAndExpenses: totalCost,
        salaryAndExpensePercent,
        totalQuantity: totalQty,
        totalOrders: seenInvoiceIds.size,
        activeDealers: activeDealersCount,
        averageDealerSales: activeDealersCount > 0 ? Math.round(totalRevenue / activeDealersCount) : 0,
        target: officerTarget,
        achievementPercent: Number(achievementPercent.toFixed(2)),
        salaryJustificationRatio: totalCost > 0 ? `${(totalRevenue / totalCost).toFixed(1)}x` : '—',
      },
      dealers,
      assignments: assignments.map((a) => ({
        id: a.id,
        roleScope: a.roleScope,
        isPrimary: a.isPrimary,
        region: a.region ? { id: a.region.id, name: stripInternalEntityCode(a.region.name) || a.region.name, code: a.region.code } : null,
        zone: a.zone ? { id: a.zone.id, name: stripInternalEntityCode(a.zone.name) || a.zone.name, code: a.zone.code } : null,
        territory: a.territory ? { id: a.territory.id, name: stripInternalEntityCode(a.territory.name) || a.territory.name, code: a.territory.code } : null,
      })),
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * 6. DEALER CARD PERFORMANCE (Targets, YTD, Collections, Product Breakdown, Credit Status)
   */
  async getDealerCard(companyId: string, dealerId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const ytdStart = new Date(year, 0, 1, 0, 0, 0, 0);
    const compFilter = this.companyWhere(companyId);

    const dealerInclude = {
      territory: {
        include: {
          zone: {
            include: {
              region: {
                include: {
                  businessManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
                },
              },
              areaManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
            },
          },
          salesOfficer: { select: { id: true, firstName: true, lastName: true, phone: true } },
          userMarketAssignments: {
            where: { status: 'ACTIVE' },
            include: {
              user: { select: { id: true, firstName: true, lastName: true, phone: true } },
            },
          },
        },
      },
      assignedOfficer: { select: { id: true, firstName: true, lastName: true, phone: true } },
      officerAssignments: {
        include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      },
    };

    // Strict company isolation: never fall back to another company's dealer
    const dealer = await this.prisma.dealer.findFirst({
      where: { id: dealerId, ...compFilter },
      include: dealerInclude,
    });

    if (!dealer) throw new NotFoundException('Dealer not found');

    const effectiveCompany = dealer.companyId;
    const invoiceWhere = this.baseWhere(effectiveCompany, start, end, isAllTime);
    const ytdWhere = this.baseWhere(effectiveCompany, ytdStart, end, false);

    const [periodInvoices, ytdInvoices, periodReturns, ytdReturns, periodCollections, ytdCollections] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where: { ...invoiceWhere, dealerId },
        include: { items: true },
        orderBy: { invoiceDate: 'desc' },
      }),
      this.prisma.salesInvoice.findMany({
        where: { ...ytdWhere, dealerId },
        select: { netAmount: true },
      }),
      this.prisma.salesReturn.findMany({
        where: { ...this.baseReturnWhere(effectiveCompany, start, end, isAllTime), dealerId },
        select: { netAmount: true },
      }),
      this.prisma.salesReturn.findMany({
        where: { ...this.baseReturnWhere(effectiveCompany, ytdStart, end, false), dealerId },
        select: { netAmount: true },
      }),
      this.collectionMetrics.getDealerCollections({
        companyId: effectiveCompany,
        dealerIds: [dealerId],
        startDate: isAllTime ? undefined : start,
        endDate: isAllTime ? undefined : end,
      }),
      this.collectionMetrics.getDealerCollections({
        companyId: effectiveCompany,
        dealerIds: [dealerId],
        startDate: ytdStart,
        endDate: end,
      }),
    ]);

    const periodGross = periodInvoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const periodRet = periodReturns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
    const periodActual = roundMoney(periodGross - periodRet);

    const ytdGross = ytdInvoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const ytdRet = ytdReturns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
    const ytdActual = roundMoney(ytdGross - ytdRet);

    const periodCollection = roundMoney(periodCollections.byDealerId.get(dealerId) || 0);
    const ytdCollection = roundMoney(ytdCollections.byDealerId.get(dealerId) || 0);
    const collectionPercent = computeCollectionPercent(periodCollection, periodActual);

    const dealerTargetRecord = await this.prisma.salesTarget.findFirst({
      where: {
        companyId: effectiveCompany,
        level: 'DEALER',
        entityId: dealer.id,
        periodYear: year,
        periodMonth: month,
        status: 'ACTIVE',
      },
    });

    let annualTarget = Number(dealer.annualAgreementTarget || 0);
    let monthlyTarget = Number(dealer.monthlySalesTarget || (dealerTargetRecord ? Number(dealerTargetRecord.targetAmount) : 0));
    if (!monthlyTarget && annualTarget > 0) monthlyTarget = Math.round(annualTarget / 12);
    if (!annualTarget && monthlyTarget > 0) annualTarget = monthlyTarget * 12;

    const remainingAnnualTarget = Math.max(0, annualTarget - ytdActual);
    const monthlyAchievement = monthlyTarget > 0 ? (periodActual / monthlyTarget) * 100 : periodActual > 0 ? 100 : 0;
    const ytdAchievement = annualTarget > 0 ? (ytdActual / annualTarget) * 100 : ytdActual > 0 ? 100 : 0;
    const targetVariance = roundMoney(periodActual - monthlyTarget);

    const creditLimit = roundMoney(Number(dealer.creditLimit || 0));
    const currentBalance = roundMoney(Number(dealer.currentBalance || 0));
    const outstandingBalance = roundMoney(Math.max(0, currentBalance));
    const availableCredit = computeAvailableCredit(creditLimit, outstandingBalance);
    const creditUtilizationPercent = creditLimit > 0 ? Number(((outstandingBalance / creditLimit) * 100).toFixed(1)) : 0;
    const isCreditLocked = creditLimit > 0 && outstandingBalance >= creditLimit;

    const productMap = new Map<string, { productName: string; packing: string; quantity: number; sales: number }>();
    for (const inv of periodInvoices) {
      for (const item of inv.items) {
        const cleanProdName = stripInternalEntityCode(item.productName) || item.productName;
        const pKey = item.finishedProductId || cleanProdName;
        if (!productMap.has(pKey)) {
          productMap.set(pKey, {
            productName: cleanProdName,
            packing: item.packing || 'Standard Pack',
            quantity: 0,
            sales: 0,
          });
        }
        const pData = productMap.get(pKey)!;
        pData.quantity += Number(item.quantity || 0);
        pData.sales += Number(item.netAmount || 0);
      }
    }

    const productBreakdown = Array.from(productMap.values()).map((p) => ({
      productName: p.productName,
      packing: p.packing,
      quantitySold: p.quantity,
      salesAmount: roundMoney(p.sales),
      averageUnitPrice: p.quantity > 0 ? Math.round(p.sales / p.quantity) : 0,
      shareOfTotalPercent: periodActual > 0 ? Number(((p.sales / periodActual) * 100).toFixed(1)) : 0,
    }));

    const cleanDealerName = stripInternalEntityCode(dealer.name) || dealer.name;
    const cleanTerritoryName = stripInternalEntityCode(dealer.territory?.name || '') || dealer.territory?.name || 'Unassigned';
    const cleanZoneName = stripInternalEntityCode(dealer.territory?.zone?.name || '') || dealer.territory?.zone?.name || 'Unassigned';
    const cleanRegionName = stripInternalEntityCode(dealer.territory?.zone?.region?.name || '') || dealer.territory?.zone?.region?.name || 'Unassigned';

    return {
      scope: 'DEALER',
      dealer: {
        id: dealer.id,
        code: dealer.code,
        name: cleanDealerName,
        city: dealer.city || '—',
        address: dealer.address || '',
        status: dealer.status,
        province: 'Punjab',
        territory: cleanTerritoryName,
        territoryCode: dealer.territory?.code || '',
        zone: cleanZoneName,
        zoneCode: dealer.territory?.zone?.code || '',
        region: cleanRegionName,
        regionCode: dealer.territory?.zone?.region?.code || '',
        hierarchy: {
          province: 'Punjab',
          region: cleanRegionName,
          regionCode: dealer.territory?.zone?.region?.code || '',
          zone: cleanZoneName,
          zoneCode: dealer.territory?.zone?.code || '',
          territory: cleanTerritoryName,
          territoryCode: dealer.territory?.code || '',
          dealer: cleanDealerName,
          dealerCode: dealer.code,
        },
        assignedOfficer: dealer.assignedOfficer
          ? `${dealer.assignedOfficer.firstName} ${dealer.assignedOfficer.lastName}`.trim()
          : dealer.officerAssignments?.[0]?.user
          ? `${dealer.officerAssignments[0].user.firstName} ${dealer.officerAssignments[0].user.lastName}`.trim()
          : dealer.territory?.salesOfficer
          ? `${dealer.territory.salesOfficer.firstName} ${dealer.territory.salesOfficer.lastName}`.trim()
          : 'Direct / Unassigned',
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue: periodActual,
        grossSales: roundMoney(periodGross),
        salesReturns: roundMoney(periodRet),
        totalCollection: periodCollection,
        ytdCollection,
        collectionPercent,
        outstandingBalance,
        availableCredit,
        totalQuantity: productBreakdown.reduce((sum, p) => sum + p.quantitySold, 0),
        totalOrders: periodInvoices.length,
        activeDealers: periodActual > 0 ? 1 : 0,
        averageDealerSales: periodActual,
        target: monthlyTarget || annualTarget,
        creditLimit,
        achievementPercent: monthlyTarget > 0 ? Number(monthlyAchievement.toFixed(2)) : periodActual > 0 ? 100 : 0,
      },
      targets: {
        annualAgreementTarget: annualTarget,
        monthlyTarget,
        monthlyActualSales: periodActual,
        ytdActualSales: ytdActual,
        remainingAnnualTarget,
        monthlyAchievementPercent: Number(monthlyAchievement.toFixed(2)),
        ytdAchievementPercent: Number(ytdAchievement.toFixed(2)),
        targetVariance,
        hasMonthlyTarget: monthlyTarget > 0,
        hasAnnualTarget: annualTarget > 0,
      },
      creditControl: {
        creditLimit,
        currentBalance,
        usedCredit: outstandingBalance,
        pendingCredit: availableCredit,
        availableCredit,
        creditUtilizationPercent,
        isCreditLocked,
      },
      products: productBreakdown,
      invoices: periodInvoices.map((inv) => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        grossAmount: Number(inv.grossAmount),
        discountAmount: Number(inv.discountAmount),
        taxAmount: Number(inv.taxAmount),
        netAmount: Number(inv.netAmount),
        itemsCount: inv.items.length,
      })),
    };
  }

  /**
   * 7. AREA MANAGER PERFORMANCE (Aggregated across supervised zones/territories)
   */
  async getAreaManagerPerformance(companyId: string, managerId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const baseCondition = this.baseWhere(companyId, start, end, isAllTime);

    const where: any = {
      ...baseCondition,
      OR: [{ areaManagerId: managerId }, { zone: { managerId } }],
    };
    if (filter?.zoneId) where.zoneId = filter.zoneId;
    if (filter?.territoryId) where.territoryId = filter.territoryId;

    const [manager, invoices, zones, aggregates, finCtx] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: managerId },
        select: { id: true, firstName: true, lastName: true, phone: true },
      }),
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          zoneId: true,
          territoryId: true,
          territory: { select: { id: true, name: true, code: true } },
          zone: { select: { id: true, name: true, code: true } },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.prisma.zone.findMany({
        where: {
          managerId,
          isActive: true,
          ...(this.isScopedCompany(companyId) ? { region: { companyId } } : {}),
        },
        include: { territories: true },
      }),
      this.calculateMarketAggregates(companyId),
      this.loadDealerFinancialContext(companyId, start, end, isAllTime, {
        territory: { zone: { managerId } },
      }),
    ]);

    let grossSales = 0;
    let totalQty = 0;
    const activeDealersSet = new Set<string>();

    const terrMap = new Map<
      string,
      {
        territory: any;
        grossSales: number;
        returns: number;
        collection: number;
        outstanding: number;
        dealerCreditLimit: number;
        qty: number;
        orderCount: number;
        dealers: Set<string>;
      }
    >();

    for (const z of zones) {
      for (const t of z.territories) {
        terrMap.set(t.id, {
          territory: t,
          grossSales: 0,
          returns: 0,
          collection: 0,
          outstanding: 0,
          dealerCreditLimit: 0,
          qty: 0,
          orderCount: 0,
          dealers: new Set(),
        });
      }
    }

    for (const inv of invoices) {
      const net = Number(inv.netAmount || 0);
      grossSales += net;
      if (inv.dealerId) activeDealersSet.add(inv.dealerId);

      const invQty = inv.items.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      const tId = inv.territoryId || 'OTHER';
      if (!terrMap.has(tId)) {
        terrMap.set(tId, {
          territory: inv.territory || { id: tId, name: 'Unassigned Territory' },
          grossSales: 0,
          returns: 0,
          collection: 0,
          outstanding: 0,
          dealerCreditLimit: 0,
          qty: 0,
          orderCount: 0,
          dealers: new Set(),
        });
      }
      const tData = terrMap.get(tId)!;
      tData.grossSales += net;
      tData.qty += invQty;
      tData.orderCount += 1;
      if (inv.dealerId) tData.dealers.add(inv.dealerId);
    }

    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    for (const dm of finCtx.dealerMap.values()) {
      totalReturns += dm.salesReturns;
      totalCollection += dm.totalCollection;
      totalOutstanding += dm.outstandingBalance;
      totalDealerCreditLimits += dm.creditLimit;

      if (dm.territoryId && terrMap.has(dm.territoryId)) {
        const tData = terrMap.get(dm.territoryId)!;
        tData.returns += dm.salesReturns;
        tData.collection += dm.totalCollection;
        tData.outstanding += dm.outstandingBalance;
        tData.dealerCreditLimit += dm.creditLimit;
      }
    }

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const territoryBreakdown = Array.from(terrMap.values()).map((t) => {
      const tAgg = aggregates.territoryMap.get(t.territory.id) || { targetAmount: 0, creditLimit: 0 };
      const target = roundMoney(tAgg.targetAmount);
      const creditLimit = roundMoney(tAgg.creditLimit > 0 ? tAgg.creditLimit : t.dealerCreditLimit);
      const actualSales = roundMoney(t.grossSales - t.returns);
      const collection = roundMoney(t.collection);
      const outstanding = roundMoney(t.outstanding);
      return {
        territoryId: t.territory.id,
        territoryName: stripInternalEntityCode(t.territory.name) || t.territory.name,
        territoryCode: t.territory.code,
        actualSales,
        totalCollection: collection,
        collection,
        outstandingBalance: outstanding,
        outstanding,
        target,
        creditLimit,
        availableCredit: computeAvailableCredit(creditLimit, outstanding),
        collectionPercent: computeCollectionPercent(collection, actualSales),
        achievementPercent: target > 0 ? Number(((actualSales / target) * 100).toFixed(2)) : 0,
        totalQuantity: t.qty,
        ordersCount: t.orderCount,
        activeDealers: t.dealers.size,
      };
    });

    let managerTarget = 0;
    let managerCredit = 0;
    for (const z of zones) {
      const zAgg = aggregates.zoneMap.get(z.id) || { targetAmount: 0, creditLimit: 0 };
      managerTarget += zAgg.targetAmount;
      managerCredit += zAgg.creditLimit;
    }
    managerCredit = roundMoney(managerCredit > 0 ? managerCredit : totalDealerCreditLimits);

    return {
      scope: 'AREA_MANAGER',
      manager: {
        id: manager?.id || managerId,
        name: manager ? `${manager.firstName} ${manager.lastName}`.trim() : 'Area Manager',
        phone: manager?.phone,
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        totalCollection,
        outstandingBalance: totalOutstanding,
        availableCredit: computeAvailableCredit(managerCredit, totalOutstanding),
        collectionPercent: computeCollectionPercent(totalCollection, totalRevenue),
        totalQuantity: totalQty,
        totalOrders: invoices.length,
        activeDealers: activeDealersSet.size,
        averageDealerSales: activeDealersSet.size > 0 ? Math.round(totalRevenue / activeDealersSet.size) : 0,
        target: roundMoney(managerTarget),
        creditLimit: managerCredit,
        achievementPercent: managerTarget > 0 ? Number(((totalRevenue / managerTarget) * 100).toFixed(2)) : 0,
      },
      zones: zones.map((z: any) => ({ id: z.id, name: stripInternalEntityCode(z.name) || z.name, code: z.code, territoryCount: z.territories.length })),
      territories: territoryBreakdown,
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * 8. BUSINESS MANAGER PERFORMANCE (Aggregated across supervised regions/zones)
   */
  async getBusinessManagerPerformance(companyId: string, managerId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const baseCondition = this.baseWhere(companyId, start, end, isAllTime);

    const where: any = {
      ...baseCondition,
      OR: [{ businessManagerId: managerId }, { region: { managerId } }],
    };
    if (filter?.regionId) where.regionId = filter.regionId;
    if (filter?.zoneId) where.zoneId = filter.zoneId;

    const [manager, invoices, regions, aggregates, finCtx] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: managerId },
        select: { id: true, firstName: true, lastName: true, phone: true },
      }),
      this.prisma.salesInvoice.findMany({
        where,
        select: {
          id: true,
          netAmount: true,
          dealerId: true,
          regionId: true,
          zoneId: true,
          zone: { select: { id: true, name: true, code: true } },
          region: { select: { id: true, name: true, code: true } },
          items: { select: { quantity: true, productName: true, packing: true, netAmount: true, rate: true } },
        },
      }),
      this.prisma.region.findMany({
        where: { managerId, isActive: true, ...this.companyWhere(companyId) },
        include: { zones: true },
      }),
      this.calculateMarketAggregates(companyId),
      this.loadDealerFinancialContext(companyId, start, end, isAllTime, {
        territory: { zone: { region: { managerId } } },
      }),
    ]);

    let grossSales = 0;
    let totalQty = 0;
    const activeDealersSet = new Set<string>();

    const zoneMap = new Map<
      string,
      {
        zone: any;
        grossSales: number;
        returns: number;
        collection: number;
        outstanding: number;
        dealerCreditLimit: number;
        qty: number;
        orderCount: number;
        dealers: Set<string>;
      }
    >();

    for (const r of regions) {
      for (const z of r.zones) {
        zoneMap.set(z.id, {
          zone: z,
          grossSales: 0,
          returns: 0,
          collection: 0,
          outstanding: 0,
          dealerCreditLimit: 0,
          qty: 0,
          orderCount: 0,
          dealers: new Set(),
        });
      }
    }

    for (const inv of invoices) {
      const net = Number(inv.netAmount || 0);
      grossSales += net;
      if (inv.dealerId) activeDealersSet.add(inv.dealerId);

      const invQty = inv.items.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
      totalQty += invQty;

      const zId = inv.zoneId || 'OTHER';
      if (!zoneMap.has(zId)) {
        zoneMap.set(zId, {
          zone: inv.zone || { id: zId, name: 'Unassigned Zone' },
          grossSales: 0,
          returns: 0,
          collection: 0,
          outstanding: 0,
          dealerCreditLimit: 0,
          qty: 0,
          orderCount: 0,
          dealers: new Set(),
        });
      }
      const zData = zoneMap.get(zId)!;
      zData.grossSales += net;
      zData.qty += invQty;
      zData.orderCount += 1;
      if (inv.dealerId) zData.dealers.add(inv.dealerId);
    }

    let totalReturns = 0;
    let totalCollection = 0;
    let totalOutstanding = 0;
    let totalDealerCreditLimits = 0;

    for (const dm of finCtx.dealerMap.values()) {
      totalReturns += dm.salesReturns;
      totalCollection += dm.totalCollection;
      totalOutstanding += dm.outstandingBalance;
      totalDealerCreditLimits += dm.creditLimit;

      if (dm.zoneId && zoneMap.has(dm.zoneId)) {
        const zData = zoneMap.get(dm.zoneId)!;
        zData.returns += dm.salesReturns;
        zData.collection += dm.totalCollection;
        zData.outstanding += dm.outstandingBalance;
        zData.dealerCreditLimit += dm.creditLimit;
      }
    }

    const totalRevenue = roundMoney(grossSales - totalReturns);
    totalCollection = roundMoney(totalCollection);
    totalOutstanding = roundMoney(totalOutstanding);

    const zoneBreakdown = Array.from(zoneMap.values()).map((z) => {
      const zAgg = aggregates.zoneMap.get(z.zone.id) || { targetAmount: 0, creditLimit: 0 };
      const target = roundMoney(zAgg.targetAmount);
      const creditLimit = roundMoney(zAgg.creditLimit > 0 ? zAgg.creditLimit : z.dealerCreditLimit);
      const actualSales = roundMoney(z.grossSales - z.returns);
      const collection = roundMoney(z.collection);
      const outstanding = roundMoney(z.outstanding);
      return {
        zoneId: z.zone.id,
        zoneName: stripInternalEntityCode(z.zone.name) || z.zone.name,
        zoneCode: z.zone.code,
        actualSales,
        totalCollection: collection,
        collection,
        outstandingBalance: outstanding,
        outstanding,
        target,
        creditLimit,
        availableCredit: computeAvailableCredit(creditLimit, outstanding),
        collectionPercent: computeCollectionPercent(collection, actualSales),
        achievementPercent: target > 0 ? Number(((actualSales / target) * 100).toFixed(2)) : 0,
        totalQuantity: z.qty,
        ordersCount: z.orderCount,
        activeDealers: z.dealers.size,
      };
    });

    let bmTarget = 0;
    let bmCredit = 0;
    for (const r of regions) {
      const rAgg = aggregates.regionMap.get(r.id) || { targetAmount: 0, creditLimit: 0 };
      bmTarget += rAgg.targetAmount;
      bmCredit += rAgg.creditLimit;
    }
    bmCredit = roundMoney(bmCredit > 0 ? bmCredit : totalDealerCreditLimits);

    return {
      scope: 'BUSINESS_MANAGER',
      manager: {
        id: manager?.id || managerId,
        name: manager ? `${manager.firstName} ${manager.lastName}`.trim() : 'Business Manager',
        phone: manager?.phone,
      },
      period: { year, month, start, end, periodLabel },
      metrics: {
        totalRevenue,
        totalCollection,
        outstandingBalance: totalOutstanding,
        availableCredit: computeAvailableCredit(bmCredit, totalOutstanding),
        collectionPercent: computeCollectionPercent(totalCollection, totalRevenue),
        totalQuantity: totalQty,
        totalOrders: invoices.length,
        activeDealers: activeDealersSet.size,
        averageDealerSales: activeDealersSet.size > 0 ? Math.round(totalRevenue / activeDealersSet.size) : 0,
        target: roundMoney(bmTarget),
        creditLimit: bmCredit,
        achievementPercent: bmTarget > 0 ? Number(((totalRevenue / bmTarget) * 100).toFixed(2)) : 0,
      },
      regions: regions.map((r: any) => ({ id: r.id, name: stripInternalEntityCode(r.name) || r.name, code: r.code, zoneCount: r.zones?.length || 0 })),
      zones: zoneBreakdown,
      products: this.aggregateTopProducts(invoices, totalRevenue),
    };
  }

  /**
   * Dedicated Scheme-Wise Ledger for Market Performance:
   * Returns ONLY scheme-based commercial ledger entries (Posted Sales Invoices & Sales Returns)
   * filtered by a specific scheme (e.g. SS, CA, DB2, SR, ABC) or ALL schemes,
   * with per-scheme summary breakdown, chronological entries, and company isolation.
   */
  async getSchemeWiseLedger(companyId: string, filter?: PerformanceFilter) {
    const { start, end, year, month, periodLabel, isAllTime } = this.resolveDateRange(filter);
    const compWhere = this.companyWhere(companyId);
    const requestedScheme = (filter?.scheme || 'ALL').trim();
    const requestedSchemeUpper = requestedScheme.toUpperCase();
    const isFilteringSpecificScheme = requestedScheme !== '' && requestedSchemeUpper !== 'ALL';
    const searchQ = (filter?.search || '').trim().toLowerCase();

    const dateFilterInv = isAllTime ? {} : { invoiceDate: { gte: start, lte: end } };
    const dateFilterRet = isAllTime ? {} : { returnDate: { gte: start, lte: end } };

    // Resolve dealer scope if territoryId or regionId is supplied
    const dealerWhere: any = { ...compWhere, deletedAt: null };
    if (filter?.dealerId) {
      dealerWhere.id = filter.dealerId;
    } else if (filter?.territoryId) {
      dealerWhere.territoryId = filter.territoryId;
    } else if (filter?.regionId) {
      dealerWhere.territory = { zone: { regionId: filter.regionId } };
    }

    const [configuredSchemes, scopedDealers, companyTerritories] = await Promise.all([
      this.prisma.pricingScheme.findMany({
        where: { ...compWhere },
        select: { id: true, code: true, shortCode: true, name: true, status: true },
        orderBy: [{ shortCode: 'asc' }, { name: 'asc' }],
      }),
      this.prisma.dealer.findMany({
        where: dealerWhere,
        select: {
          id: true,
          code: true,
          name: true,
          address: true,
          city: true,
          territoryId: true,
          territory: {
            select: {
              id: true,
              name: true,
              zone: { select: { id: true, name: true, region: { select: { id: true, name: true } } } },
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.territory.findMany({
        where: {
          isActive: true,
          ...(this.isScopedCompany(companyId) ? { zone: { region: { companyId } } } : {}),
        },
        select: {
          id: true,
          name: true,
          zone: { select: { name: true, region: { select: { id: true, name: true } } } },
        },
        orderBy: { name: 'asc' },
      }),
    ]);

    const schemeNameMap = new Map<string, string>();
    const schemeCodeByIdMap = new Map<string, string>();
    for (const cs of configuredSchemes) {
      const code = (cs.shortCode || cs.code || cs.name || '').trim().toUpperCase();
      if (code) schemeNameMap.set(code, stripInternalEntityCode(cs.name) || cs.name);
      if ((cs as any).id && code) schemeCodeByIdMap.set((cs as any).id, code);
    }

    const dealerIds = scopedDealers.map((d) => d.id);
    const dealerFilterClause =
      filter?.dealerId || filter?.territoryId || filter?.regionId
        ? { dealerId: { in: dealerIds.length > 0 ? dealerIds : ['00000000-0000-0000-0000-000000000000'] } }
        : {};
    const prDealerFilterClause =
      filter?.dealerId || filter?.territoryId || filter?.regionId
        ? { partyDealerId: { in: dealerIds.length > 0 ? dealerIds : ['00000000-0000-0000-0000-000000000000'] } }
        : {};
    const dateFilterPr = start && end ? { receiptDate: { gte: start, lte: end } } : {};

    const [invoices, returns, postedPrs] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where: {
          ...compWhere,
          ...dateFilterInv,
          ...dealerFilterClause,
          isDeliveryChallan: false,
          OR: [{ postingStatus: 'POSTED' }, { financialPostingStatus: 'POSTED' }],
        },
        include: {
          dealer: {
            select: {
              id: true,
              code: true,
              name: true,
              address: true,
              city: true,
              territoryId: true,
              territory: {
                select: {
                  id: true,
                  name: true,
                  zone: { select: { name: true, region: { select: { name: true } } } },
                },
              },
            },
          },
          items: {
            include: {
              finishedProduct: { select: { productName: true, ppc: true, packSize: { select: { name: true } } } },
              batch: { select: { batchNumber: true } },
            },
          },
          salesOrder: {
            include: {
              scheme: { select: { shortCode: true, code: true, name: true, discountPct: true, defaultDiscountPct: true } },
              items: {
                include: {
                  scheme: { select: { shortCode: true, code: true, name: true, discountPct: true, defaultDiscountPct: true } },
                },
              },
            },
          },
        },
        orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.salesReturn.findMany({
        where: {
          ...compWhere,
          ...dateFilterRet,
          ...dealerFilterClause,
          OR: [{ postingStatus: 'POSTED' }, { financialPostingStatus: 'POSTED' }],
        },
        include: {
          dealer: {
            select: {
              id: true,
              code: true,
              name: true,
              address: true,
              city: true,
              territoryId: true,
              territory: {
                select: {
                  id: true,
                  name: true,
                  zone: { select: { name: true, region: { select: { name: true } } } },
                },
              },
            },
          },
          items: {
            include: {
              finishedProduct: { select: { productName: true, ppc: true, packSize: { select: { name: true } } } },
            },
          },
          salesInvoice: {
            include: {
              salesOrder: {
                include: {
                  scheme: { select: { shortCode: true, code: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: [{ returnDate: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.provisionalReceipt.findMany({
        where: {
          ...compWhere,
          ...dateFilterPr,
          ...prDealerFilterClause,
          status: 'POSTED',
        },
        include: {
          dealer: {
            select: {
              id: true,
              code: true,
              name: true,
              address: true,
              city: true,
              territoryId: true,
              territory: {
                select: {
                  id: true,
                  name: true,
                  zone: { select: { name: true, region: { select: { name: true } } } },
                },
              },
            },
          },
          products: true,
        },
        orderBy: [{ receiptDate: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);

    const parseLegacyItems = (rawText?: string | null): any[] => {
      if (!rawText || !rawText.includes('{')) return [];
      try {
        const m = rawText.match(/\{[\s\S]*\}/);
        if (!m) return [];
        const parsed = JSON.parse(m[0]);
        if (Array.isArray(parsed?.invoice?.items)) return parsed.invoice.items;
        if (Array.isArray(parsed?.items)) return parsed.items;
      } catch {
        // ignore non-JSON
      }
      return [];
    };

    const matchLegacyItem = (legacyItems: any[], it: any, idx: number) => {
      if (!legacyItems.length) return null;
      const targetName = stripInternalEntityCode(it.productName || it.finishedProduct?.productName || '').toLowerCase();
      const byIndex = legacyItems[idx];
      if (byIndex && (!targetName || stripInternalEntityCode(byIndex.productName || '').toLowerCase() === targetName)) {
        return byIndex;
      }
      return (
        legacyItems.find(
          (li: any) => li?.productName && stripInternalEntityCode(li.productName).toLowerCase() === targetName,
        ) ||
        byIndex ||
        null
      );
    };

    const normalizeSchemeCode = (raw?: string | null): string => {
      const cleaned = String(raw || '').trim();
      if (!cleaned) return '';
      const up = cleaned.toUpperCase();
      if (up === 'INVOICE' || up === 'NORMAL' || up === 'RETURN' || up === '—' || up === '-') return '';
      return up;
    };

    // Scheme summary map across ALL schemes in the current scope (before filtering by single scheme)
    const schemeSummaryMap = new Map<
      string,
      {
        schemeCode: string;
        schemeName: string;
        invoiceIds: Set<string>;
        returnIds: Set<string>;
        dealerIds: Set<string>;
        lineCount: number;
        totalQty: number;
        grossSales: number;
        returnsAmount: number;
        netSales: number;
      }
    >();

    const ensureSchemeBucket = (code: string) => {
      let b = schemeSummaryMap.get(code);
      if (!b) {
        b = {
          schemeCode: code,
          schemeName: schemeNameMap.get(code) || code,
          invoiceIds: new Set<string>(),
          returnIds: new Set<string>(),
          dealerIds: new Set<string>(),
          lineCount: 0,
          totalQty: 0,
          grossSales: 0,
          returnsAmount: 0,
          netSales: 0,
        };
        schemeSummaryMap.set(code, b);
      }
      return b;
    };

    // Seed configured active schemes so user can see all company schemes in filter
    for (const cs of configuredSchemes) {
      const code = normalizeSchemeCode(cs.shortCode || cs.code);
      if (code) ensureSchemeBucket(code);
    }

    const allLedgerEntries: Array<{
      id: string;
      sourceType: 'SALES_INVOICE' | 'SALES_RETURN' | 'PROVISIONAL_RECEIPT';
      sourceId: string;
      voucherNumber: string;
      entryDate: string;
      dealerId: string;
      dealerName: string;
      dealerAddress: string;
      territoryId: string;
      territoryName: string;
      zoneName: string;
      regionName: string;
      schemes: string[];
      debit: number;
      credit: number;
      netAmount: number;
      totalQty: number;
      returnCommissionPercent: number;
      returnCommissionAmount: number;
      items: Array<{
        schemeCode: string;
        productName: string;
        packSize: string;
        batchNumber: string;
        quantity: number;
        rate: number;
        discountPercent: number;
        discountAmount: number;
        returnCommissionPercent: number;
        returnCommissionAmount: number;
        netAmount: number;
      }>;
    }> = [];

    // Process Posted Sales Invoices
    for (const inv of invoices) {
      const legacyItems = parseLegacyItems(inv.notes);
      const rawCommCond =
        inv.commercialCondition && inv.commercialCondition.trim().length <= 24
          ? inv.commercialCondition.trim()
          : '';

      const resolvedItems: Array<{
        schemeCode: string;
        productName: string;
        packSize: string;
        batchNumber: string;
        quantity: number;
        rate: number;
        discountPercent: number;
        discountAmount: number;
        returnCommissionPercent: number;
        returnCommissionAmount: number;
        netAmount: number;
      }> = [];

      for (let idx = 0; idx < (inv.items || []).length; idx++) {
        const it: any = inv.items[idx];
        const fp = it.finishedProduct;
        const soItem = inv.salesOrder?.items?.find((soi: any) => soi.finishedProductId === it.finishedProductId);
        const orderScheme = soItem?.scheme || inv.salesOrder?.scheme;
        const legacyIt = matchLegacyItem(legacyItems, it, idx);

        const schemeCode = normalizeSchemeCode(
          orderScheme?.shortCode ||
            orderScheme?.code ||
            orderScheme?.name ||
            legacyIt?.scheme ||
            rawCommCond ||
            inv.pricingPhase,
        );

        // Strictly Scheme-Only Ledger: skip non-scheme items
        if (!schemeCode) continue;

        const qty = Number(it.quantity || 0);
        const rate = Number(it.rate || soItem?.unitPrice || 0);
        const grossAmt = Number(it.grossAmount || qty * rate);
        const discAmt = Number(it.discountAmount ?? soItem?.discountAmount ?? legacyIt?.discountAmount ?? 0);
        const netAmt = roundMoney(Number(it.netAmount || Math.max(0, grossAmt - discAmt)));
        const computedDiscPct =
          grossAmt > 0 && Math.abs(discAmt) > 0
            ? Math.round((Math.abs(discAmt) / Math.abs(grossAmt)) * 10000) / 100
            : 0;
        const discPct =
          Number(soItem?.discountPercent || 0) > 0
            ? Number(soItem?.discountPercent)
            : computedDiscPct > 0
              ? computedDiscPct
              : Number(legacyIt?.sourceDiscountPercent || 0) > 0
                ? Number(legacyIt?.sourceDiscountPercent)
                : Number(orderScheme?.discountPct ?? orderScheme?.defaultDiscountPct ?? 0);

        const bucket = ensureSchemeBucket(schemeCode);
        bucket.invoiceIds.add(inv.id);
        if (inv.dealerId) bucket.dealerIds.add(inv.dealerId);
        bucket.lineCount += 1;
        bucket.totalQty += qty;
        bucket.grossSales = roundMoney(bucket.grossSales + netAmt);
        bucket.netSales = roundMoney(bucket.grossSales - bucket.returnsAmount);

        if (isFilteringSpecificScheme && schemeCode !== requestedSchemeUpper) continue;

        resolvedItems.push({
          schemeCode,
          productName: stripInternalEntityCode(it.productName || fp?.productName || 'Finished Product') || 'Finished Product',
          packSize: String(it.packing || fp?.packSize?.name || '—').trim() || '—',
          batchNumber: it.batchNumber || it.batch?.batchNumber || inv.batchNumber || '—',
          quantity: qty,
          rate,
          discountPercent: discPct,
          discountAmount: roundMoney(Math.abs(discAmt)),
          returnCommissionPercent: 0,
          returnCommissionAmount: 0,
          netAmount: netAmt,
        });
      }

      if (resolvedItems.length === 0) continue;

      const debit = roundMoney(resolvedItems.reduce((s, x) => s + x.netAmount, 0));
      const totalQty = resolvedItems.reduce((s, x) => s + x.quantity, 0);
      const dealerName = stripInternalEntityCode(inv.dealer?.name || 'Dealer') || 'Dealer';
      const territoryName = stripInternalEntityCode(inv.dealer?.territory?.name || '') || 'Unassigned';
      const schemesList = Array.from(new Set(resolvedItems.map((x) => x.schemeCode)));

      allLedgerEntries.push({
        id: `INV-${inv.id}`,
        sourceType: 'SALES_INVOICE',
        sourceId: inv.id,
        voucherNumber: inv.invoiceNumber,
        entryDate: inv.invoiceDate.toISOString(),
        dealerId: inv.dealerId,
        dealerName,
        dealerAddress: inv.dealer?.address || inv.dealer?.city || '',
        territoryId: inv.dealer?.territoryId || '',
        territoryName,
        zoneName: stripInternalEntityCode(inv.dealer?.territory?.zone?.name || '') || '',
        regionName: stripInternalEntityCode(inv.dealer?.territory?.zone?.region?.name || '') || '',
        schemes: schemesList,
        debit,
        credit: 0,
        netAmount: debit,
        totalQty,
        returnCommissionPercent: 0,
        returnCommissionAmount: 0,
        items: resolvedItems,
      });
    }

    // Process Posted Sales Returns
    for (const ret of returns) {
      const legacyItems = parseLegacyItems(ret.reason);
      const linkedInvScheme = normalizeSchemeCode(
        ret.salesInvoice?.salesOrder?.scheme?.shortCode ||
          ret.salesInvoice?.salesOrder?.scheme?.code ||
          ret.salesInvoice?.salesOrder?.scheme?.name,
      );

      const commMatch = String(ret.reason || '').match(
        /Return\s+Commission\s*:\s*([\d.]+)\s*%(?:\s*\(\s*-?\s*(?:PKR|Rs\.?)?\s*([\d,]+(?:\.\d+)?)\s*\))?/i,
      );
      const retCommPct = commMatch && commMatch[1] ? Number(commMatch[1]) : 0;
      const retCommTotal = commMatch && commMatch[2] ? Number(commMatch[2].replace(/,/g, '')) : 0;
      const totalRetNetAbs = (ret.items || []).reduce((s: number, it: any) => s + Math.abs(Number(it.netAmount || 0)), 0);

      const resolvedItems: Array<{
        schemeCode: string;
        productName: string;
        packSize: string;
        batchNumber: string;
        quantity: number;
        rate: number;
        discountPercent: number;
        discountAmount: number;
        returnCommissionPercent: number;
        returnCommissionAmount: number;
        netAmount: number;
      }> = [];

      for (let idx = 0; idx < (ret.items || []).length; idx++) {
        const it: any = ret.items[idx];
        const fp = it.finishedProduct;
        const legacyIt = matchLegacyItem(legacyItems, it, idx);
        const schemeCode = normalizeSchemeCode(legacyIt?.scheme || linkedInvScheme);
        if (!schemeCode) continue;

        const qty = Number(it.quantity || 0);
        const netAmt = roundMoney(Math.abs(Number(it.netAmount || 0)));
        const itemCommAmt =
          retCommPct > 0 && retCommTotal > 0 && totalRetNetAbs > 0
            ? roundMoney((netAmt / totalRetNetAbs) * retCommTotal)
            : retCommPct > 0 && retCommPct < 100
              ? roundMoney(netAmt / (1 - retCommPct / 100) - netAmt)
              : 0;
        const displayRate =
          itemCommAmt > 0 && qty > 0 ? roundMoney((netAmt + itemCommAmt) / qty) : Number(it.rate || 0);
        const grossLegacy = Math.abs(Number(legacyIt?.grossAmount || qty * displayRate || netAmt));
        const discLegacy = Math.abs(Number(legacyIt?.discountAmount || Math.max(0, grossLegacy - netAmt)));
        const discPct =
          retCommPct > 0
            ? retCommPct
            : grossLegacy > 0 && discLegacy > 0
              ? Math.round((discLegacy / grossLegacy) * 10000) / 100
              : 0;

        const bucket = ensureSchemeBucket(schemeCode);
        bucket.returnIds.add(ret.id);
        if (ret.dealerId) bucket.dealerIds.add(ret.dealerId);
        bucket.lineCount += 1;
        bucket.totalQty -= qty;
        bucket.returnsAmount = roundMoney(bucket.returnsAmount + netAmt);
        bucket.netSales = roundMoney(bucket.grossSales - bucket.returnsAmount);

        if (isFilteringSpecificScheme && schemeCode !== requestedSchemeUpper) continue;

        resolvedItems.push({
          schemeCode,
          productName: stripInternalEntityCode(it.productName || fp?.productName || 'Returned Product') || 'Returned Product',
          packSize: String(fp?.packSize?.name || '—').trim() || '—',
          batchNumber: '—',
          quantity: qty,
          rate: displayRate,
          discountPercent: discPct,
          discountAmount: itemCommAmt > 0 ? itemCommAmt : roundMoney(discLegacy),
          returnCommissionPercent: retCommPct,
          returnCommissionAmount: itemCommAmt,
          netAmount: netAmt,
        });
      }

      if (resolvedItems.length === 0) continue;

      const credit = roundMoney(resolvedItems.reduce((s, x) => s + x.netAmount, 0));
      const totalQty = resolvedItems.reduce((s, x) => s + x.quantity, 0);
      const dealerName = stripInternalEntityCode(ret.dealer?.name || 'Dealer') || 'Dealer';
      const territoryName = stripInternalEntityCode(ret.dealer?.territory?.name || '') || 'Unassigned';
      const schemesList = Array.from(new Set(resolvedItems.map((x) => x.schemeCode)));

      allLedgerEntries.push({
        id: `RET-${ret.id}`,
        sourceType: 'SALES_RETURN',
        sourceId: ret.id,
        voucherNumber: ret.voucherNumber,
        entryDate: ret.returnDate.toISOString(),
        dealerId: ret.dealerId,
        dealerName,
        dealerAddress: ret.dealer?.address || ret.dealer?.city || '',
        territoryId: ret.dealer?.territoryId || '',
        territoryName,
        zoneName: stripInternalEntityCode(ret.dealer?.territory?.zone?.name || '') || '',
        regionName: stripInternalEntityCode(ret.dealer?.territory?.zone?.region?.name || '') || '',
        schemes: schemesList,
        debit: 0,
        credit,
        netAmount: -credit,
        totalQty,
        returnCommissionPercent: retCommPct,
        returnCommissionAmount: roundMoney(resolvedItems.reduce((s, x) => s + x.returnCommissionAmount, 0)),
        items: resolvedItems,
      });
    }

    // 3. Include Posted Provisional Receipt Collections under their assigned scheme (or UNASSIGNED)
    for (const pr of postedPrs || []) {
      const method = String(pr.paymentMethod || 'CASH').toUpperCase();
      if (method === 'OTHER') continue;
      const expenseTotal = roundMoney(
        (pr.products || [])
          .filter((p) => String(p.packSize || '').toUpperCase() === 'EXPENSE')
          .reduce((s, p) => s + Number(p.amount || 0), 0),
      );
      const collectionAmt = roundMoney(Math.max(0, Number(pr.totalAmount || 0) - expenseTotal));
      if (collectionAmt <= 0) continue;

      const rawName = String((pr as any).schemeName || '').trim();
      const dashPrefix = rawName ? rawName.split(/\s*[—–-]\s*/)[0]?.trim() : '';
      const prSchemeCode =
        (
          ((pr as any).schemeId ? schemeCodeByIdMap.get((pr as any).schemeId) : '') ||
          dashPrefix ||
          rawName ||
          'UNASSIGNED'
        )
          .trim()
          .toUpperCase() || 'UNASSIGNED';

      const bucket: any = ensureSchemeBucket(prSchemeCode);
      if (pr.partyDealerId) bucket.dealerIds.add(pr.partyDealerId);
      bucket.collectionAmount = roundMoney((bucket.collectionAmount || 0) + collectionAmt);
      bucket.prCount = (bucket.prCount || 0) + 1;

      if (isFilteringSpecificScheme && prSchemeCode !== requestedSchemeUpper) continue;

      const dealerName = stripInternalEntityCode(pr.dealer?.name || pr.receivedFrom || 'Dealer') || 'Dealer';
      const territoryName = stripInternalEntityCode(pr.dealer?.territory?.name || '') || 'Unassigned';

      allLedgerEntries.push({
        id: `PR-${pr.id}`,
        sourceType: 'PROVISIONAL_RECEIPT',
        sourceId: pr.id,
        voucherNumber: pr.prNumber,
        entryDate: pr.receiptDate.toISOString(),
        dealerId: pr.partyDealerId || '',
        dealerName,
        dealerAddress: pr.dealer?.address || pr.dealer?.city || '',
        territoryId: pr.dealer?.territoryId || pr.territoryId || '',
        territoryName,
        zoneName: stripInternalEntityCode(pr.dealer?.territory?.zone?.name || '') || '',
        regionName: stripInternalEntityCode(pr.dealer?.territory?.zone?.region?.name || '') || '',
        schemes: [prSchemeCode],
        debit: 0,
        credit: collectionAmt,
        netAmount: -collectionAmt,
        totalQty: 0,
        returnCommissionPercent: 0,
        returnCommissionAmount: 0,
        items: [
          {
            schemeCode: prSchemeCode,
            productName: `PR Collection (${method}${pr.bankName ? ` • ${pr.bankName}` : ''})`,
            packSize: rawName || prSchemeCode,
            batchNumber: pr.paymentReferenceNumber || '—',
            quantity: 0,
            rate: collectionAmt,
            discountPercent: 0,
            discountAmount: 0,
            returnCommissionPercent: 0,
            returnCommissionAmount: 0,
            netAmount: collectionAmt,
          },
        ],
      });
    }

    // Apply free-text search filter if provided
    const filteredEntries = searchQ
      ? allLedgerEntries.filter(
          (row) =>
            row.voucherNumber.toLowerCase().includes(searchQ) ||
            row.dealerName.toLowerCase().includes(searchQ) ||
            row.territoryName.toLowerCase().includes(searchQ) ||
            row.schemes.some((s) => s.toLowerCase().includes(searchQ)) ||
            row.items.some(
              (it) =>
                it.productName.toLowerCase().includes(searchQ) ||
                it.schemeCode.toLowerCase().includes(searchQ) ||
                it.batchNumber.toLowerCase().includes(searchQ),
            ),
        )
      : allLedgerEntries;

    // Sort chronologically descending (newest first) for easy review
    filteredEntries.sort((a, b) => new Date(b.entryDate).getTime() - new Date(a.entryDate).getTime());

    const totalDebits = roundMoney(filteredEntries.reduce((s, r) => s + r.debit, 0));
    const totalCredits = roundMoney(filteredEntries.reduce((s, r) => s + r.credit, 0));
    const totalCollections = roundMoney(
      filteredEntries
        .filter((r) => r.sourceType === 'PROVISIONAL_RECEIPT')
        .reduce((s, r) => s + r.credit, 0),
    );
    const totalReturns = roundMoney(
      filteredEntries
        .filter((r) => r.sourceType === 'SALES_RETURN')
        .reduce((s, r) => s + r.credit, 0),
    );
    const netSchemeSales = roundMoney(totalDebits - totalReturns);
    const totalQty = filteredEntries.reduce(
      (s, r) => s + (r.sourceType === 'SALES_RETURN' ? -r.totalQty : r.totalQty),
      0,
    );
    const totalLines = filteredEntries.reduce((s, r) => s + r.items.length, 0);
    const activeDealersCount = new Set(filteredEntries.map((r) => r.dealerId)).size;

    const schemesSummary = Array.from(schemeSummaryMap.values())
      .map((b: any) => ({
        schemeCode: b.schemeCode,
        schemeName: b.schemeName,
        invoiceCount: b.invoiceIds.size,
        returnCount: b.returnIds.size,
        prCount: b.prCount || 0,
        dealerCount: b.dealerIds.size,
        lineCount: b.lineCount,
        totalQty: b.totalQty,
        grossSales: b.grossSales,
        returnsAmount: b.returnsAmount,
        collectionAmount: roundMoney(b.collectionAmount || 0),
        netSales: b.netSales,
      }))
      .sort((a, b) => b.netSales - a.netSales || b.collectionAmount - a.collectionAmount || a.schemeCode.localeCompare(b.schemeCode));

    return {
      scope: 'SCHEME_LEDGER',
      selectedScheme: isFilteringSpecificScheme ? requestedSchemeUpper : 'ALL',
      period: { year, month, start, end, periodLabel },
      schemes: schemesSummary,
      totals: {
        totalDebits,
        totalCredits,
        totalCollections,
        totalReturns,
        netSchemeSales,
        totalQty,
        entryCount: filteredEntries.length,
        lineCount: totalLines,
        dealerCount: activeDealersCount,
      },
      entries: filteredEntries,
      filters: {
        dealers: scopedDealers.map((d) => ({
          id: d.id,
          code: d.code,
          name: stripInternalEntityCode(d.name) || d.name,
          address: d.address || d.city || '',
          territoryId: d.territoryId || '',
          territoryName: stripInternalEntityCode(d.territory?.name || '') || '',
        })),
        territories: companyTerritories.map((t) => ({
          id: t.id,
          name: stripInternalEntityCode(t.name) || t.name,
          zoneName: stripInternalEntityCode(t.zone?.name || '') || '',
          regionName: stripInternalEntityCode(t.zone?.region?.name || '') || '',
        })),
      },
    };
  }
}
