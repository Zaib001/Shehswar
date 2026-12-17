/**
 * SHEHSWAR ONE360 - Group & Hierarchical Consolidated Reporting Service
 *
 * Implements Complete 7-Tier Drill-Down Reporting:
 *   GROUP → COMPANY → REGION → ZONE → TERRITORY → SALES OFFICER → DEALER
 *
 * Authoritative Data Rules:
 * - Sales = Posted Sales Invoices (non-delivery challan) minus Posted Sales Returns in period
 * - Collections = Authoritative CollectionMetricsService (Dealer Ledger Cash/Bank + eligible PR cash minus PR expenses; zero double-counting)
 * - Outstanding = Actual dealer receivable exposure
 * - Available Credit = max(0, Approved Credit Limit - Outstanding Exposure)
 * - Collection % = (Collections / Net Sales) * 100 (0 when Net Sales <= 0; NOT artificially capped at 100%)
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  roundMoney,
  stripInternalEntityCode,
} from '../ledger/collection-metrics.service';

export interface ReportFilter {
  year?: number;
  month?: number;
  startDate?: string;
  endDate?: string;
  companyId?: string;
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
  salesOfficerId?: string;
  dealerId?: string;
}

@Injectable()
export class ConsolidatedReportingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collectionMetrics: CollectionMetricsService,
  ) {}

  private resolveDateRange(filter?: ReportFilter): { start: Date; end: Date; year: number; month: number } {
    const now = new Date();
    const year = filter?.year ? Number(filter.year) : now.getFullYear();
    const month = filter?.month ? Number(filter.month) : now.getMonth() + 1;

    let start: Date;
    let end: Date;

    if (filter?.startDate && filter?.endDate) {
      start = new Date(filter.startDate);
      end = new Date(filter.endDate);
      end.setHours(23, 59, 59, 999);
    } else {
      start = new Date(year, month - 1, 1, 0, 0, 0, 0);
      end = new Date(year, month, 0, 23, 59, 59, 999);
    }

    return { start, end, year, month };
  }

  /**
   * 1. WHOLE GROUP CONSOLIDATED REPORTING
   * Consolidates all active companies without mixing their accounting identities.
   */
  async getGroupConsolidatedReport(filter?: ReportFilter) {
    const { start, end, year, month } = this.resolveDateRange(filter);

    const companies = await this.prisma.company.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        code: true,
        companyType: true,
        isParent: true,
      },
      orderBy: { name: 'asc' },
    });

    const companyReports = await Promise.all(
      companies.map((comp) => this.getCompanyConsolidatedReport(comp.id, filter)),
    );

    let groupSales = 0;
    let groupCollections = 0;
    let groupOutstanding = 0;
    let groupCreditLimit = 0;
    let groupCreditUsed = 0;
    let groupTarget = 0;
    let groupPurchases = 0;
    let groupExpenses = 0;
    let groupGrossProfit = 0;
    let groupNetProfit = 0;
    let groupOrdersCount = 0;
    let groupInvoicesCount = 0;
    let groupDealersCount = 0;

    for (const r of companyReports) {
      groupSales += r.summary.totalSales;
      groupCollections += r.summary.totalCollections;
      groupOutstanding += r.summary.totalOutstanding;
      groupCreditLimit += r.summary.totalCreditLimit;
      groupCreditUsed += r.summary.totalCreditUsed;
      groupTarget += r.summary.salesTarget;
      groupPurchases += r.summary.totalPurchases;
      groupExpenses += r.summary.totalExpenses;
      groupGrossProfit += r.summary.grossProfit;
      groupNetProfit += r.summary.netProfit;
      groupOrdersCount += r.summary.ordersCount;
      groupInvoicesCount += r.summary.invoicesCount;
      groupDealersCount += r.summary.dealersCount;
    }

    const groupAvailableCredit = computeAvailableCredit(groupCreditLimit, groupCreditUsed);
    const groupCollectionRate = computeCollectionPercent(groupCollections, groupSales);
    const groupTargetAchievement = groupTarget > 0 ? Math.round((groupSales / groupTarget) * 10000) / 100 : 0;
    const groupCreditUtilization = groupCreditLimit > 0 ? Math.round((groupCreditUsed / groupCreditLimit) * 10000) / 100 : 0;

    const groupSummary = {
      totalSales: roundMoney(groupSales),
      totalCollections: roundMoney(groupCollections),
      totalCollection: roundMoney(groupCollections),
      totalOutstanding: roundMoney(groupOutstanding),
      outstandingBalance: roundMoney(groupOutstanding),
      collectionRatePercent: groupCollectionRate,
      collectionPercent: groupCollectionRate,
      totalCreditLimit: roundMoney(groupCreditLimit),
      totalCreditUsed: roundMoney(groupCreditUsed),
      availableCredit: groupAvailableCredit,
      creditUtilizationPercent: groupCreditUtilization,
      salesTarget: roundMoney(groupTarget),
      targetAchievementPercent: groupTargetAchievement,
      totalPurchases: roundMoney(groupPurchases),
      totalExpenses: roundMoney(groupExpenses),
      grossProfit: roundMoney(groupGrossProfit),
      netProfit: roundMoney(groupNetProfit),
      ordersCount: groupOrdersCount,
      invoicesCount: groupInvoicesCount,
      dealersCount: groupDealersCount,
      companiesCount: companies.length,
    };

    const formattedCompanies = companyReports.map((c) => ({
      ...c,
      id: c.company.id,
      name: c.company.name,
      code: c.company.code,
      type: (c.company as any).companyType,
      isParent: (c.company as any).isParent,
      target: c.summary.salesTarget,
      salesTarget: c.summary.salesTarget,
      sales: c.summary.totalSales,
      collections: c.summary.totalCollections,
      totalCollection: c.summary.totalCollections,
      outstanding: c.summary.totalOutstanding,
      creditLimit: c.summary.totalCreditLimit,
      creditUsed: c.summary.totalCreditUsed,
      availableCredit: c.summary.availableCredit,
      collectionPercent: c.summary.collectionRatePercent,
      collectionRatePercent: c.summary.collectionRatePercent,
      netProfit: c.summary.netProfit,
      ordersCount: c.summary.ordersCount,
      invoicesCount: c.summary.invoicesCount,
    }));

    return {
      period: {
        year,
        month,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      },
      ...groupSummary,
      summary: groupSummary,
      groupSummary,
      companies: formattedCompanies,
    };
  }

  /**
   * 2. COMPANY CONSOLIDATED REPORT
   */
  async getCompanyConsolidatedReport(companyId: string, filter?: ReportFilter) {
    const { start, end, year, month } = this.resolveDateRange(filter);

    const [
      company,
      invoices,
      returns,
      collectionData,
      dealers,
      configuredLimits,
      targets,
      purchases,
      expenses,
      ordersCount,
      regions,
    ] = await Promise.all([
      this.prisma.company.findUnique({
        where: { id: companyId },
        select: { id: true, name: true, code: true, currencyCode: true, companyType: true, isParent: true },
      }),
      this.prisma.salesInvoice.findMany({
        where: {
          companyId,
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
          ],
          isDeliveryChallan: { not: true },
          invoiceDate: { gte: start, lte: end },
        },
        select: { id: true, netAmount: true, regionId: true, zoneId: true, territoryId: true, salesOfficerId: true, dealerId: true },
      }),
      this.prisma.salesReturn.findMany({
        where: {
          companyId,
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
          ],
          returnDate: { gte: start, lte: end },
        },
        select: { netAmount: true, dealerId: true },
      }),
      this.collectionMetrics.getDealerCollections({
        companyId,
        startDate: start,
        endDate: end,
      }),
      this.prisma.dealer.findMany({
        where: { companyId, deletedAt: null },
        select: { id: true, currentBalance: true, creditLimit: true, territoryId: true, assignedFieldOfficerId: true },
      }),
      this.prisma.creditLimit.findMany({
        where: { companyId, status: 'ACTIVE' },
      }),
      this.prisma.salesTarget.findMany({
        where: { companyId, periodYear: year, periodMonth: month, status: 'ACTIVE' },
        select: { targetAmount: true, level: true },
      }),
      this.prisma.purchaseInvoice.findMany({
        where: { companyId, postingStatus: 'POSTED', date: { gte: start, lte: end } },
        select: { netAmount: true },
      }),
      this.prisma.expenseEntry.findMany({
        where: { companyId, status: 'POSTED', expenseDate: { gte: start, lte: end } },
        select: { amount: true },
      }),
      this.prisma.salesOrder.count({
        where: { companyId, orderDate: { gte: start, lte: end } },
      }),
      this.prisma.region.findMany({
        where: { companyId, isActive: true },
        include: { businessManager: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);

    const grossSales = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const totalReturns = returns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
    const totalSales = roundMoney(grossSales - totalReturns);
    const totalCollections = roundMoney(collectionData.totalCollection);
    const totalOutstanding = roundMoney(
      dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0),
    );

    const dealerLimitMap = new Map<string, number>();
    for (const cl of configuredLimits) {
      if (cl.level === 'DEALER') dealerLimitMap.set(cl.entityId, Number(cl.creditLimit));
    }

    const totalCreditLimit = roundMoney(
      dealers.reduce((sum, d) => sum + (dealerLimitMap.get(d.id) ?? Number(d.creditLimit || 0)), 0),
    );
    const totalCreditUsed = totalOutstanding;
    const availableCredit = computeAvailableCredit(totalCreditLimit, totalCreditUsed);

    const companyTargetRow = targets.find((t) => t.level === 'COMPANY');
    const regionTargets = targets.filter((t) => t.level === 'REGION');
    const officerTargets = targets.filter((t) => t.level === 'SALES_OFFICER');
    const salesTarget = roundMoney(
      companyTargetRow
        ? Number(companyTargetRow.targetAmount)
        : regionTargets.length > 0
        ? regionTargets.reduce((sum, t) => sum + Number(t.targetAmount || 0), 0)
        : officerTargets.reduce((sum, t) => sum + Number(t.targetAmount || 0), 0),
    );

    const totalPurchases = roundMoney(purchases.reduce((sum, p) => sum + Number(p.netAmount || 0), 0));
    const totalExpenses = roundMoney(expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0));
    const grossProfit = roundMoney(totalSales - totalPurchases);
    const netProfit = roundMoney(grossProfit - totalExpenses);

    const regionalReports = await Promise.all(
      regions.map((reg) => this.getRegionReport(reg.id, companyId, filter)),
    );

    const collectionRatePercent = computeCollectionPercent(totalCollections, totalSales);

    const companySummary = {
      totalSales,
      grossSales: roundMoney(grossSales),
      salesReturns: roundMoney(totalReturns),
      totalCollections,
      totalCollection: totalCollections,
      totalOutstanding,
      outstandingBalance: totalOutstanding,
      collectionRatePercent,
      collectionPercent: collectionRatePercent,
      totalCreditLimit,
      totalCreditUsed,
      availableCredit,
      creditUtilizationPercent: totalCreditLimit > 0 ? Math.round((totalCreditUsed / totalCreditLimit) * 10000) / 100 : 0,
      salesTarget,
      targetAchievementPercent: salesTarget > 0 ? Math.round((totalSales / salesTarget) * 10000) / 100 : 0,
      totalPurchases,
      totalExpenses,
      grossProfit,
      netProfit,
      ordersCount,
      invoicesCount: invoices.length,
      dealersCount: dealers.length,
    };

    return {
      company: {
        id: company?.id || companyId,
        name: company?.name || 'Company',
        code: company?.code || 'CO',
        companyType: company?.companyType,
        isParent: company?.isParent,
      },
      ...companySummary,
      summary: companySummary,
      regions: regionalReports,
    };
  }

  /**
   * 3. REGION REPORT WITH DRILL-DOWN INTO ZONES
   */
  async getRegionReport(regionId: string, companyId: string, filter?: ReportFilter) {
    const { start, end, year, month } = this.resolveDateRange(filter);

    const [region, dealers, zones, regionLimitRecord, targetRecord] = await Promise.all([
      this.prisma.region.findFirst({
        where: { id: regionId, companyId },
        include: { businessManager: { select: { id: true, firstName: true, lastName: true } } },
      }),
      this.prisma.dealer.findMany({
        where: { companyId, deletedAt: null, territory: { zone: { regionId } } },
        select: { id: true, currentBalance: true, creditLimit: true },
      }),
      this.prisma.zone.findMany({
        where: { regionId, isActive: true },
        include: { areaManager: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.creditLimit.findFirst({
        where: { companyId, level: 'REGION', entityId: regionId, status: 'ACTIVE' },
      }),
      this.prisma.salesTarget.findFirst({
        where: { companyId, level: 'REGION', entityId: regionId, periodYear: year, periodMonth: month, status: 'ACTIVE' },
      }),
    ]);

    const dealerIds = dealers.map((d) => d.id);

    const [invoices, returns, collectionData] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where: {
          companyId,
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
            { OR: [{ regionId }, ...(dealerIds.length > 0 ? [{ dealerId: { in: dealerIds } }] : [])] },
          ],
          isDeliveryChallan: { not: true },
          invoiceDate: { gte: start, lte: end },
        },
        select: { netAmount: true, dealerId: true, zoneId: true },
      }),
      dealerIds.length > 0
        ? this.prisma.salesReturn.findMany({
            where: {
              companyId,
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              dealerId: { in: dealerIds },
              returnDate: { gte: start, lte: end },
            },
            select: { netAmount: true },
          })
        : Promise.resolve([]),
      this.collectionMetrics.getDealerCollections({
        companyId,
        dealerIds,
        startDate: start,
        endDate: end,
      }),
    ]);

    const grossSales = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const totalReturns = returns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
    const sales = roundMoney(grossSales - totalReturns);
    const totalCollections = roundMoney(collectionData.totalCollection);
    const outstanding = roundMoney(dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0));
    const creditLimit = roundMoney(
      regionLimitRecord
        ? Number(regionLimitRecord.creditLimit)
        : dealers.reduce((sum, d) => sum + Number(d.creditLimit || 0), 0),
    );
    const availableCredit = computeAvailableCredit(creditLimit, outstanding);
    const salesTarget = roundMoney(targetRecord ? Number(targetRecord.targetAmount) : 0);
    const collectionPercent = computeCollectionPercent(totalCollections, sales);

    const zoneReports = await Promise.all(
      zones.map((z) => this.getZoneReport(z.id, companyId, filter)),
    );

    return {
      id: region?.id || regionId,
      name: stripInternalEntityCode(region?.name || 'Region') || region?.name || 'Region',
      code: region?.code || 'REG',
      businessManager: region?.businessManager ? `${region.businessManager.firstName} ${region.businessManager.lastName}` : 'Unassigned',
      sales,
      collections: totalCollections,
      totalCollection: totalCollections,
      outstanding,
      creditLimit,
      creditUsed: outstanding,
      availableCredit,
      collectionPercent,
      collectionRatePercent: collectionPercent,
      salesTarget,
      target: salesTarget,
      targetAchievementPercent: salesTarget > 0 ? Math.round((sales / salesTarget) * 10000) / 100 : 0,
      invoicesCount: invoices.length,
      dealersCount: dealers.length,
      zones: zoneReports,
    };
  }

  /**
   * 4. ZONE REPORT WITH DRILL-DOWN INTO TERRITORIES
   */
  async getZoneReport(zoneId: string, companyId: string, filter?: ReportFilter) {
    const { start, end, year, month } = this.resolveDateRange(filter);

    const [zone, dealers, territories, zoneLimitRecord, targetRecord] = await Promise.all([
      this.prisma.zone.findFirst({
        where: { id: zoneId, region: { companyId } },
        include: { areaManager: { select: { id: true, firstName: true, lastName: true } } },
      }),
      this.prisma.dealer.findMany({
        where: { companyId, deletedAt: null, territory: { zoneId } },
        select: { id: true, currentBalance: true, creditLimit: true },
      }),
      this.prisma.territory.findMany({
        where: { zoneId, isActive: true },
        include: { salesOfficer: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.creditLimit.findFirst({
        where: { companyId, level: 'ZONE', entityId: zoneId, status: 'ACTIVE' },
      }),
      this.prisma.salesTarget.findFirst({
        where: { companyId, level: 'ZONE', entityId: zoneId, periodYear: year, periodMonth: month, status: 'ACTIVE' },
      }),
    ]);

    const dealerIds = dealers.map((d) => d.id);

    const [invoices, returns, collectionData] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where: {
          companyId,
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
            { OR: [{ zoneId }, ...(dealerIds.length > 0 ? [{ dealerId: { in: dealerIds } }] : [])] },
          ],
          isDeliveryChallan: { not: true },
          invoiceDate: { gte: start, lte: end },
        },
        select: { netAmount: true },
      }),
      dealerIds.length > 0
        ? this.prisma.salesReturn.findMany({
            where: {
              companyId,
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              dealerId: { in: dealerIds },
              returnDate: { gte: start, lte: end },
            },
            select: { netAmount: true },
          })
        : Promise.resolve([]),
      this.collectionMetrics.getDealerCollections({
        companyId,
        dealerIds,
        startDate: start,
        endDate: end,
      }),
    ]);

    const grossSales = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const totalReturns = returns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
    const sales = roundMoney(grossSales - totalReturns);
    const totalCollections = roundMoney(collectionData.totalCollection);
    const outstanding = roundMoney(dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0));
    const creditLimit = roundMoney(
      zoneLimitRecord
        ? Number(zoneLimitRecord.creditLimit)
        : dealers.reduce((sum, d) => sum + Number(d.creditLimit || 0), 0),
    );
    const availableCredit = computeAvailableCredit(creditLimit, outstanding);
    const salesTarget = roundMoney(targetRecord ? Number(targetRecord.targetAmount) : 0);
    const collectionPercent = computeCollectionPercent(totalCollections, sales);

    const territoryReports = await Promise.all(
      territories.map((t) => this.getTerritoryReport(t.id, companyId, filter)),
    );

    return {
      id: zone?.id || zoneId,
      name: stripInternalEntityCode(zone?.name || 'Zone') || zone?.name || 'Zone',
      code: zone?.code || 'ZN',
      areaManager: zone?.areaManager ? `${zone.areaManager.firstName} ${zone.areaManager.lastName}` : 'Unassigned',
      sales,
      collections: totalCollections,
      totalCollection: totalCollections,
      outstanding,
      creditLimit,
      availableCredit,
      collectionPercent,
      collectionRatePercent: collectionPercent,
      salesTarget,
      target: salesTarget,
      dealersCount: dealers.length,
      territories: territoryReports,
    };
  }

  /**
   * 5. TERRITORY REPORT WITH DRILL-DOWN INTO DEALERS
   */
  async getTerritoryReport(territoryId: string, companyId: string, filter?: ReportFilter) {
    const { start, end, year, month } = this.resolveDateRange(filter);

    const [territory, dealers, terrLimitRecord, targetRecord] = await Promise.all([
      this.prisma.territory.findFirst({
        where: { id: territoryId, zone: { region: { companyId } } },
        include: { salesOfficer: { select: { id: true, firstName: true, lastName: true } } },
      }),
      this.prisma.dealer.findMany({
        where: { companyId, territoryId, deletedAt: null },
        include: { assignedOfficer: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.creditLimit.findFirst({
        where: { companyId, level: 'TERRITORY', entityId: territoryId, status: 'ACTIVE' },
      }),
      this.prisma.salesTarget.findFirst({
        where: { companyId, level: 'TERRITORY', entityId: territoryId, periodYear: year, periodMonth: month, status: 'ACTIVE' },
      }),
    ]);

    const dealerIds = dealers.map((d) => d.id);

    const [invoices, returns, collectionData] = await Promise.all([
      this.prisma.salesInvoice.findMany({
        where: {
          companyId,
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
            { OR: [{ territoryId }, ...(dealerIds.length > 0 ? [{ dealerId: { in: dealerIds } }] : [])] },
          ],
          isDeliveryChallan: { not: true },
          invoiceDate: { gte: start, lte: end },
        },
        select: { netAmount: true, dealerId: true },
      }),
      dealerIds.length > 0
        ? this.prisma.salesReturn.findMany({
            where: {
              companyId,
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              dealerId: { in: dealerIds },
              returnDate: { gte: start, lte: end },
            },
            select: { netAmount: true, dealerId: true },
          })
        : Promise.resolve([]),
      this.collectionMetrics.getDealerCollections({
        companyId,
        dealerIds,
        startDate: start,
        endDate: end,
      }),
    ]);

    const grossSales = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const totalReturns = returns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
    const sales = roundMoney(grossSales - totalReturns);
    const totalCollections = roundMoney(collectionData.totalCollection);
    const outstanding = roundMoney(dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0));
    const creditLimit = roundMoney(
      terrLimitRecord
        ? Number(terrLimitRecord.creditLimit)
        : dealers.reduce((sum, d) => sum + Number(d.creditLimit || 0), 0),
    );
    const availableCredit = computeAvailableCredit(creditLimit, outstanding);
    const salesTarget = roundMoney(targetRecord ? Number(targetRecord.targetAmount) : 0);
    const collectionPercent = computeCollectionPercent(totalCollections, sales);

    const dealerSummaries = dealers.map((d) => {
      const dGross = invoices.filter((inv) => inv.dealerId === d.id).reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
      const dRet = returns.filter((r) => r.dealerId === d.id).reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
      const dSales = roundMoney(dGross - dRet);
      const dCol = roundMoney(collectionData.byDealerId.get(d.id) || 0);
      const dOutstanding = roundMoney(Math.max(0, Number(d.currentBalance || 0)));
      const dLimit = roundMoney(Number(d.creditLimit || 0));
      const dTarget = Number(d.monthlySalesTarget || 0) || Math.round(Number(d.annualAgreementTarget || 0) / 12);

      return {
        id: d.id,
        name: stripInternalEntityCode(d.name) || d.name,
        code: d.code,
        city: d.city || '',
        address: d.address || '',
        salesOfficer: d.assignedOfficer ? `${d.assignedOfficer.firstName} ${d.assignedOfficer.lastName}` : 'Direct',
        target: dTarget,
        salesTarget: dTarget,
        sales: dSales,
        collections: dCol,
        totalCollection: dCol,
        outstanding: dOutstanding,
        creditLimit: dLimit,
        availableCredit: computeAvailableCredit(dLimit, dOutstanding),
        collectionPercent: computeCollectionPercent(dCol, dSales),
        collectionRatePercent: computeCollectionPercent(dCol, dSales),
      };
    });

    return {
      id: territory?.id || territoryId,
      name: stripInternalEntityCode(territory?.name || 'Territory') || territory?.name || 'Territory',
      code: territory?.code || 'TER',
      salesOfficer: territory?.salesOfficer ? `${territory.salesOfficer.firstName} ${territory.salesOfficer.lastName}` : 'Unassigned',
      sales,
      collections: totalCollections,
      totalCollection: totalCollections,
      outstanding,
      creditLimit,
      availableCredit,
      collectionPercent,
      collectionRatePercent: collectionPercent,
      salesTarget,
      target: salesTarget,
      dealersCount: dealers.length,
      dealers: dealerSummaries,
    };
  }
}
