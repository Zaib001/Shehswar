/**
 * SHEHSWAR ONE360 - Employee Cost vs Sales Performance & Expense Control Service
 *
 * Responsibilities:
 * - Calculate Authoritative Employee Net Sales from posted sales invoices and returns
 * - Calculate Posted Employee Salaries
 * - Calculate Approved Employee Fuel Expenses (Vehicle & Field)
 * - Calculate Approved Other Employee-Attributable Expenses
 * - Exclude Vehicle Asset Repairs/Bearings unless explicitly configured
 * - Calculate Employee Cost % and remaining headroom against configured policy
 * - Pre-check expense impact before approval/posting
 * - Enforce expense approval rules & maintain comprehensive audit trail
 * - Integrate with Sales Targets and Hierarchical Credit Control
 * - Multi-level aggregation: Employee -> Territory -> Zone -> Region -> Company -> Group
 */
import { Injectable, BadRequestException, NotFoundException, ForbiddenException, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { uuidv7 } from '@shehswar/shared';
import { EmployeeCostStatus, AuthUser } from '@shehswar/types';
import { CreditControlService } from '../credit/credit-control.service';
import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  roundMoney,
  stripInternalEntityCode,
} from '../ledger/collection-metrics.service';

export interface EmployeeCostFilter {
  companyId?: string;
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
  employeeId?: string;
  roleScope?: string;
  startDate?: string | Date;
  endDate?: string | Date;
  year?: number;
  month?: number;
}

export interface ExpensePreCheckDto {
  companyId: string;
  employeeId: string;
  amount: number;
  categoryKey: string;
  expenseType?: 'VEHICLE_EXPENSE' | 'GENERAL_EXPENSE';
  vehicleId?: string;
  description?: string;
}

export interface RecordEmployeeExpenseDto {
  companyId: string;
  employeeId: string;
  amount: number;
  categoryKey: string;
  expenseType: 'VEHICLE_EXPENSE' | 'GENERAL_EXPENSE';
  vehicleId?: string;
  expenseDate?: string | Date;
  paymentMethod?: string;
  fuelStation?: string;
  quantity?: number;
  rate?: number;
  description?: string;
  remarks?: string;
  overrideApproved?: boolean;
  overrideReason?: string;
}

@Injectable()
export class EmployeeCostService {
  private readonly logger = new Logger(EmployeeCostService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly creditControlService: CreditControlService,
    private readonly collectionMetrics: CollectionMetricsService,
    private readonly geoScope?: GeoScopeService,
  ) {
    this.logger.log('EmployeeCostService initialized');
  }

  /**
   * 1. Calculate Authoritative Net Sales for an Employee
   * Net Sales = Posted Sales Invoices - Posted Sales Returns
   * Preserves historical transaction-time attribution via salesOfficerId
   */
  async calculateEmployeeSales(
    employeeId: string,
    filters?: { companyId?: string; startDate?: Date; endDate?: Date },
  ): Promise<{
    netSales: number;
    grossSales: number;
    returns: number;
    invoiceCount: number;
    dealerCount: number;
  }> {
    // 1. Resolve employee user IDs
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: { users: { select: { id: true } } },
    });
    if (!employee) {
      return { netSales: 0, grossSales: 0, returns: 0, invoiceCount: 0, dealerCount: 0 };
    }

    const userIds = employee.users.map((u) => u.id);
    const dateFilter: any = {};
    if (filters?.startDate) dateFilter.gte = filters.startDate;
    if (filters?.endDate) dateFilter.lte = filters.endDate;

    const invoiceWhere: any = {
      AND: [
        { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
        { financialPostingStatus: { not: 'REVERSED' } },
        {
          OR: [
            { salesOfficerId: { in: userIds } },
            ...(userIds.length > 0 ? [{ salesOrder: { salesOfficerId: { in: userIds } } }] : []),
          ],
        },
      ],
      isDeliveryChallan: { not: true },
    };
    if (filters?.companyId) invoiceWhere.companyId = filters.companyId;
    if (filters?.startDate || filters?.endDate) invoiceWhere.invoiceDate = dateFilter;

    const invoices = await this.prisma.salesInvoice.findMany({
      where: invoiceWhere,
      select: {
        id: true,
        netAmount: true,
        dealerId: true,
      },
    });

    const invoiceIds = invoices.map((inv) => inv.id);
    const grossSales = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    const uniqueDealers = new Set(invoices.map((inv) => inv.dealerId));

    let returnTotal = 0;
    if (invoiceIds.length > 0) {
      const returns = await this.prisma.salesReturn.findMany({
        where: {
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
          ],
          salesInvoiceId: { in: invoiceIds },
          ...(filters?.companyId ? { companyId: filters.companyId } : {}),
          ...(filters?.startDate || filters?.endDate ? { returnDate: dateFilter } : {}),
        },
        select: { netAmount: true },
      });
      returnTotal = returns.reduce((sum, ret) => sum + Number(ret.netAmount || 0), 0);
    }

    const netSales = Math.max(0, grossSales - returnTotal);
    return {
      netSales: Math.round(netSales * 100) / 100,
      grossSales: Math.round(grossSales * 100) / 100,
      returns: Math.round(returnTotal * 100) / 100,
      invoiceCount: invoices.length,
      dealerCount: uniqueDealers.size,
    };
  }

  /**
   * 2. Calculate Posted Salary for an Employee
   * Only approved / posted salary payment records contribute to employee cost
   */
  async calculateEmployeeSalary(
    employeeId: string,
    filters?: { companyId?: string; startDate?: Date; endDate?: Date },
  ): Promise<{ totalSalary: number; count: number; payments: any[] }> {
    const dateFilter: any = {};
    if (filters?.startDate) dateFilter.gte = filters.startDate;
    if (filters?.endDate) dateFilter.lte = filters.endDate;

    const payments = await this.prisma.employeeSalaryPayment.findMany({
      where: {
        employeeId,
        status: 'POSTED',
        ...(filters?.companyId ? { companyId: filters.companyId } : {}),
        ...(filters?.startDate || filters?.endDate ? { paymentDate: dateFilter } : {}),
      },
      orderBy: { paymentDate: 'desc' },
      select: {
        id: true,
        voucherNumber: true,
        salaryMonth: true,
        paymentDate: true,
        grossSalary: true,
        adjustments: true,
        netPaid: true,
        paymentMethod: true,
        status: true,
        remarks: true,
      },
    });

    const totalSalary = payments.reduce((sum, p) => sum + Number(p.netPaid || 0), 0);
    return {
      totalSalary: Math.round(totalSalary * 100) / 100,
      count: payments.length,
      payments: payments.map((p) => ({
        ...p,
        grossSalary: Number(p.grossSalary),
        adjustments: Number(p.adjustments),
        netPaid: Number(p.netPaid),
      })),
    };
  }

  /**
   * 3. Calculate Approved Fuel / Petrol Expenses for an Employee
   * Fuel attributable to employee is included.
   * Vehicle bearings & maintenance are EXCLUDED unless category policy sets isEmployeeCost = true.
   */
  async calculateEmployeeFuel(
    employeeId: string,
    filters?: { companyId?: string; startDate?: Date; endDate?: Date },
  ): Promise<{ totalFuel: number; count: number; expenses: any[] }> {
    const dateFilter: any = {};
    if (filters?.startDate) dateFilter.gte = filters.startDate;
    if (filters?.endDate) dateFilter.lte = filters.endDate;

    const expenses = await this.prisma.vehicleExpense.findMany({
      where: {
        employeeId,
        status: 'POSTED',
        approvalStatus: { in: ['APPROVED', 'POSTED'] },
        OR: [{ expenseType: 'FUEL' }, { isEmployeeCost: true }],
        ...(filters?.companyId ? { companyId: filters.companyId } : {}),
        ...(filters?.startDate || filters?.endDate ? { expenseDate: dateFilter } : {}),
      },
      include: {
        vehicle: { select: { id: true, vehicleNumber: true, vehicleModel: true } },
      },
      orderBy: { expenseDate: 'desc' },
    });

    // Explicitly filter out vehicle repairs/bearings if someone created with expenseType!=FUEL and isEmployeeCost=false
    const fuelList = expenses.filter((e) => e.expenseType === 'FUEL' || e.isEmployeeCost === true);
    const totalFuel = fuelList.reduce((sum, e) => sum + Number(e.totalAmount || 0), 0);

    return {
      totalFuel: Math.round(totalFuel * 100) / 100,
      count: fuelList.length,
      expenses: fuelList.map((e) => ({
        id: e.id,
        voucherNumber: e.voucherNumber,
        expenseDate: e.expenseDate,
        expenseType: e.expenseType,
        vehicleNumber: e.vehicle.vehicleNumber,
        fuelStation: e.fuelStation,
        quantity: Number(e.quantity),
        rate: Number(e.rate),
        totalAmount: Number(e.totalAmount),
        remarks: e.remarks,
        isEmployeeCost: e.isEmployeeCost,
        approvalStatus: e.approvalStatus,
      })),
    };
  }

  /**
   * 4. Calculate Other Approved Employee-Attributable Expenses
   * (Travel, Food, Accommodation, Field Allowance, etc.)
   */
  async calculateEmployeeOtherExpenses(
    employeeId: string,
    filters?: { companyId?: string; startDate?: Date; endDate?: Date },
  ): Promise<{ totalOther: number; count: number; expenses: any[] }> {
    const dateFilter: any = {};
    if (filters?.startDate) dateFilter.gte = filters.startDate;
    if (filters?.endDate) dateFilter.lte = filters.endDate;

    const generalExpenses = await this.prisma.expenseEntry.findMany({
      where: {
        employeeId,
        isEmployeeCost: true,
        status: 'POSTED',
        approvalStatus: { in: ['APPROVED', 'POSTED'] },
        ...(filters?.companyId ? { companyId: filters.companyId } : {}),
        ...(filters?.startDate || filters?.endDate ? { expenseDate: dateFilter } : {}),
      },
      orderBy: { expenseDate: 'desc' },
    });

    const totalOther = generalExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    return {
      totalOther: Math.round(totalOther * 100) / 100,
      count: generalExpenses.length,
      expenses: generalExpenses.map((e) => ({
        id: e.id,
        voucherNumber: e.voucherNumber,
        expenseDate: e.expenseDate,
        category: e.category,
        amount: Number(e.amount),
        description: e.description,
        payee: e.payee,
        status: e.status,
        approvalStatus: e.approvalStatus,
        isEmployeeCost: e.isEmployeeCost,
      })),
    };
  }

  /**
   * 5. Get Configured Employee Cost Policy
   */
  async getEmployeeCostPolicy(
    companyId: string,
    roleScope?: string,
    employeeId?: string,
  ): Promise<{
    maximumCostPercentage: number;
    nearLimitThresholdPercent: number;
    blockingAction: string;
    policyId?: string;
  }> {
    // 1. Check employee-specific override policy first
    if (employeeId) {
      const empPolicy = await this.prisma.employeeCostPolicy.findFirst({
        where: {
          companyId,
          employeeId,
          status: 'ACTIVE',
        },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (empPolicy) {
        return {
          maximumCostPercentage: Number(empPolicy.maximumCostPercentage),
          nearLimitThresholdPercent: Number(empPolicy.nearLimitThresholdPercent),
          blockingAction: empPolicy.blockingAction,
          policyId: empPolicy.id,
        };
      }
    }

    // 2. Check role-specific policy (e.g. SALES_OFFICER)
    if (roleScope) {
      const rolePolicy = await this.prisma.employeeCostPolicy.findFirst({
        where: {
          companyId,
          roleScope,
          status: 'ACTIVE',
        },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (rolePolicy) {
        return {
          maximumCostPercentage: Number(rolePolicy.maximumCostPercentage),
          nearLimitThresholdPercent: Number(rolePolicy.nearLimitThresholdPercent),
          blockingAction: rolePolicy.blockingAction,
          policyId: rolePolicy.id,
        };
      }
    }

    // 3. Check ALL roles company default policy
    const defaultPolicy = await this.prisma.employeeCostPolicy.findFirst({
      where: {
        companyId,
        roleScope: 'ALL',
        status: 'ACTIVE',
      },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (defaultPolicy) {
      return {
        maximumCostPercentage: Number(defaultPolicy.maximumCostPercentage),
        nearLimitThresholdPercent: Number(defaultPolicy.nearLimitThresholdPercent),
        blockingAction: defaultPolicy.blockingAction,
        policyId: defaultPolicy.id,
      };
    }

    // 4. Client business default: 13.00% max, 90.00% near limit (e.g. 11.7% threshold on 13%), APPROVAL_REQUIRED
    return {
      maximumCostPercentage: 13.0,
      nearLimitThresholdPercent: 90.0,
      blockingAction: 'APPROVAL_REQUIRED',
    };
  }

  /**
   * 6. Check Expense Category Policy
   * Determines whether an expense contributes to employee cost
   * (e.g., Fuel = YES, Travel = YES, Vehicle Bearing = NO)
   */
  async isCategoryEmployeeCost(companyId: string, categoryKey: string): Promise<boolean> {
    const key = categoryKey.toUpperCase().trim();
    const policy = await this.prisma.expenseCategoryPolicy.findFirst({
      where: {
        companyId,
        categoryKey: key,
        status: 'ACTIVE',
      },
    });

    if (policy) {
      return policy.isEmployeeCost;
    }

    // Default rules:
    // Employee attributable: FUEL, TRAVEL, MEALS, ACCOMMODATION, DAILY_ALLOWANCE, COMMUNICATION
    // Asset / Non-attributable: VEHICLE_BEARING, VEHICLE_MAINTENANCE, REPAIR, BUILDING_REPAIR, ASSET_MAINTENANCE
    if (
      key.includes('BEARING') ||
      key.includes('MAINTENANCE') ||
      key.includes('REPAIR') ||
      key.includes('BUILDING') ||
      key.includes('ASSET') ||
      key.includes('PARTS')
    ) {
      return false;
    }

    if (
      key === 'FUEL' ||
      key.includes('TRAVEL') ||
      key.includes('MEAL') ||
      key.includes('ALLOWANCE') ||
      key.includes('HOTEL') ||
      key.includes('STAY')
    ) {
      return true;
    }

    return true;
  }

  /**
   * 7. Full Employee Cost & Performance Evaluation
   */
  async evaluateEmployeeCost(
    employeeId: string,
    filters?: { companyId?: string; startDate?: Date; endDate?: Date },
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      include: {
        company: { select: { id: true, name: true, code: true } },
        department: { select: { id: true, name: true } },
        currentVehicles: { select: { id: true, vehicleNumber: true, vehicleModel: true } },
        marketAssignments: {
          where: { status: 'ACTIVE' },
          include: {
            region: { select: { id: true, name: true } },
            zone: { select: { id: true, name: true } },
            territory: { select: { id: true, name: true } },
          },
        },
        users: { select: { id: true, email: true, firstName: true, lastName: true } },
      },
    });

    if (!employee) {
      throw new NotFoundException(`Employee ${employeeId} not found`);
    }

    const companyId = filters?.companyId || employee.companyId;

    // 1. Gather component metrics
    const [salesData, salaryData, fuelData, otherData] = await Promise.all([
      this.calculateEmployeeSales(employeeId, { ...filters, companyId }),
      this.calculateEmployeeSalary(employeeId, { ...filters, companyId }),
      this.calculateEmployeeFuel(employeeId, { ...filters, companyId }),
      this.calculateEmployeeOtherExpenses(employeeId, { ...filters, companyId }),
    ]);

    const netSales = salesData.netSales;
    const salary = salaryData.totalSalary;
    const fuel = fuelData.totalFuel;
    const other = otherData.totalOther;
    const totalEmployeeCost = Math.round((salary + fuel + other) * 100) / 100;

    // 2. Fetch active policy
    const primaryAssignment = employee.marketAssignments[0];
    const roleScope = primaryAssignment?.roleScope || 'SALES_OFFICER';
    const policy = await this.getEmployeeCostPolicy(companyId, roleScope, employeeId);
    const maxCostPercent = policy.maximumCostPercentage;
    const nearLimitThresholdPercent = policy.nearLimitThresholdPercent;

    // 3. Calculate Cost % and Status
    let costPercentage: number | null = null;
    let status: EmployeeCostStatus = EmployeeCostStatus.WITHIN_LIMIT;
    let remainingAllowedPercentage = 0;
    let maximumAllowedCost = 0;
    let remainingHeadroom = 0;

    if (netSales <= 0) {
      costPercentage = null;
      status = totalEmployeeCost > 0 ? EmployeeCostStatus.NO_SALES : EmployeeCostStatus.WITHIN_LIMIT;
      maximumAllowedCost = 0;
      remainingHeadroom = -totalEmployeeCost;
      remainingAllowedPercentage = 0;
    } else {
      costPercentage = Math.round((totalEmployeeCost / netSales) * 10000) / 100;
      maximumAllowedCost = Math.round(netSales * (maxCostPercent / 100) * 100) / 100;
      remainingHeadroom = Math.round((maximumAllowedCost - totalEmployeeCost) * 100) / 100;
      remainingAllowedPercentage = Math.round((maxCostPercent - costPercentage) * 100) / 100;

      // Status determination
      const nearLimitMargin = maxCostPercent * (nearLimitThresholdPercent / 100);
      if (costPercentage > maxCostPercent) {
        status = EmployeeCostStatus.LIMIT_EXCEEDED;
      } else if (costPercentage === maxCostPercent) {
        status = EmployeeCostStatus.LIMIT_REACHED;
      } else if (costPercentage >= nearLimitMargin) {
        status = EmployeeCostStatus.NEAR_LIMIT;
      } else {
        status = EmployeeCostStatus.WITHIN_LIMIT;
      }
    }

    // 4. Sales Target & Target Achievement (respects filtered period date if provided)
    const refDate = filters?.startDate ? new Date(filters.startDate) : new Date();
    const currentYear = refDate.getFullYear();
    const currentMonth = refDate.getMonth() + 1;
    const targetRecord = await this.prisma.salesTarget.findFirst({
      where: {
        companyId,
        level: 'SALES_OFFICER',
        entityId: employee.users[0]?.id || employee.id,
        periodYear: currentYear,
        periodMonth: currentMonth,
        status: 'ACTIVE',
      },
    });

    const salesTarget = targetRecord ? Number(targetRecord.targetAmount) : 0;
    const targetAchievementPercent =
      salesTarget > 0 ? Math.round((netSales / salesTarget) * 10000) / 100 : 0;

    // 4b. Assigned Dealers, Authoritative Collections & Dealer-wise Breakdown (Company-Isolated, Deduplicated)
    const userIds = employee.users.map((u) => u.id);
    const assignedDealers = userIds.length > 0
      ? await this.prisma.dealer.findMany({
          where: {
            companyId,
            deletedAt: null,
            OR: [
              { assignedFieldOfficerId: { in: userIds } },
              { officerAssignments: { some: { userId: { in: userIds } } } },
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
            monthlySalesTarget: true,
            annualAgreementTarget: true,
          },
        })
      : [];

    const assignedDealerIds = assignedDealers.map((d) => d.id);
    const dateFilterObj: any = {};
    if (filters?.startDate) dateFilterObj.gte = filters.startDate;
    if (filters?.endDate) dateFilterObj.lte = filters.endDate;
    const hasDateRange = Boolean(filters?.startDate || filters?.endDate);

    const [officerCollections, dealerInvoices, dealerReturns] = await Promise.all([
      this.collectionMetrics.getDealerCollections({
        companyId,
        dealerIds: assignedDealerIds,
        startDate: filters?.startDate,
        endDate: filters?.endDate,
      }),
      assignedDealerIds.length > 0
        ? this.prisma.salesInvoice.findMany({
            where: {
              companyId,
              dealerId: { in: assignedDealerIds },
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              isDeliveryChallan: { not: true },
              ...(hasDateRange ? { invoiceDate: dateFilterObj } : {}),
            },
            select: { dealerId: true, netAmount: true },
          })
        : Promise.resolve([]),
      assignedDealerIds.length > 0
        ? this.prisma.salesReturn.findMany({
            where: {
              companyId,
              dealerId: { in: assignedDealerIds },
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              ...(hasDateRange ? { returnDate: dateFilterObj } : {}),
            },
            select: { dealerId: true, netAmount: true },
          })
        : Promise.resolve([]),
    ]);

    const invByDealer = new Map<string, number>();
    for (const inv of dealerInvoices) {
      invByDealer.set(inv.dealerId, roundMoney((invByDealer.get(inv.dealerId) || 0) + Number(inv.netAmount || 0)));
    }
    const retByDealer = new Map<string, number>();
    for (const r of dealerReturns) {
      retByDealer.set(r.dealerId, roundMoney((retByDealer.get(r.dealerId) || 0) + Number(r.netAmount || 0)));
    }

    const dealerBreakdown = assignedDealers.map((d) => {
      const dSales = roundMoney((invByDealer.get(d.id) || 0) - (retByDealer.get(d.id) || 0));
      const dCol = roundMoney(officerCollections.byDealerId.get(d.id) || 0);
      const dOutstanding = roundMoney(Math.max(0, Number(d.currentBalance || 0)));
      const dLimit = roundMoney(Number(d.creditLimit || 0));
      const dTarget = Number(d.monthlySalesTarget || 0) || Math.round(Number(d.annualAgreementTarget || 0) / 12);
      return {
        dealerId: d.id,
        dealerCode: d.code,
        dealerName: stripInternalEntityCode(d.name) || d.name,
        city: d.city || '—',
        address: d.address || '',
        target: dTarget,
        sales: dSales,
        collection: dCol,
        outstanding: dOutstanding,
        creditLimit: dLimit,
        availableCredit: computeAvailableCredit(dLimit, dOutstanding),
        collectionPercent: computeCollectionPercent(dCol, dSales),
      };
    });

    const totalCollection = roundMoney(officerCollections.totalCollection);
    const dealerPortfolioSales = roundMoney(dealerBreakdown.reduce((s, d) => s + d.sales, 0));
    const effectiveOfficerSales = netSales > 0 ? netSales : dealerPortfolioSales;
    const collectionPercent = computeCollectionPercent(totalCollection, effectiveOfficerSales);
    const totalDealerOutstanding = roundMoney(dealerBreakdown.reduce((s, d) => s + d.outstanding, 0));
    const totalDealerCreditLimit = roundMoney(dealerBreakdown.reduce((s, d) => s + d.creditLimit, 0));

    // 5. Separate Credit Control Information
    let creditLimit = totalDealerCreditLimit;
    let creditExposure = totalDealerOutstanding;
    let availableCredit = computeAvailableCredit(creditLimit, creditExposure);
    let creditStatus = 'WITHIN_LIMIT';
    let creditPercentage = 0;
    let maxCreditPercentage = 20.0;

    const soUserId = employee.users[0]?.id;
    if (soUserId) {
      try {
        const soLimit = await this.creditControlService.getEffectiveLimit(companyId, 'SALES_OFFICER', soUserId);
        if (soLimit.limit > 0) creditLimit = soLimit.limit;
        maxCreditPercentage = soLimit.maxCreditPercentage || 20.0;
        const calcExposure = await this.creditControlService.calculateCreditExposure('SALES_OFFICER', soUserId, companyId);
        creditExposure = calcExposure > 0 ? calcExposure : totalDealerOutstanding;

        if (effectiveOfficerSales > 0) {
          creditPercentage = Math.round((creditExposure / effectiveOfficerSales) * 10000) / 100;
          const maxAllowedCreditByPercentage = Math.round(effectiveOfficerSales * (maxCreditPercentage / 100) * 100) / 100;
          const effectiveMaxLimit = creditLimit > 0 ? creditLimit : maxAllowedCreditByPercentage;
          availableCredit = computeAvailableCredit(effectiveMaxLimit, creditExposure);

          if (creditExposure >= maxAllowedCreditByPercentage && maxAllowedCreditByPercentage > 0) {
            creditStatus = 'CREDIT_LOCK';
          } else if (creditLimit > 0 && creditExposure > creditLimit) {
            creditStatus = 'LIMIT_EXCEEDED';
          } else if (creditLimit > 0 && creditExposure === creditLimit) {
            creditStatus = 'LIMIT_REACHED';
          } else if (creditPercentage >= maxCreditPercentage * 0.9) {
            creditStatus = 'NEAR_LIMIT';
          } else {
            creditStatus = 'WITHIN_LIMIT';
          }
        } else {
          availableCredit = computeAvailableCredit(creditLimit, creditExposure);
          creditStatus = creditExposure > 0 ? 'REVIEW_REQUIRED' : 'WITHIN_LIMIT';
        }
      } catch (err) {
        this.logger.warn(`Could not evaluate credit for officer ${soUserId}: ${err}`);
      }
    }

    const creditExposurePercent =
      creditLimit > 0
        ? Math.round((creditExposure / creditLimit) * 10000) / 100
        : creditPercentage;

    return {
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        firstName: employee.firstName,
        lastName: employee.lastName,
        fullName: `${employee.firstName} ${employee.lastName}`,
        position: employee.position,
        department: employee.department?.name,
        company: employee.company,
        region: stripInternalEntityCode(primaryAssignment?.region?.name || 'N/A') || 'N/A',
        zone: stripInternalEntityCode(primaryAssignment?.zone?.name || 'N/A') || 'N/A',
        territory: stripInternalEntityCode(primaryAssignment?.territory?.name || 'N/A') || 'N/A',
        vehicles: employee.currentVehicles,
      },
      metrics: {
        sales: effectiveOfficerSales,
        grossSales: salesData.grossSales,
        returns: salesData.returns,
        totalCollection,
        collectionPercent,
        outstandingBalance: creditExposure,
        salary,
        fuel,
        otherExpenses: other,
        totalExpenses: roundMoney(fuel + other),
        totalEmployeeCost,
        costPercentage,
        salaryAndExpensePercent: costPercentage ?? 0,
        maximumCostPercentage: maxCostPercent,
        remainingAllowedPercentage,
        maximumAllowedCost,
        remainingHeadroom,
        status,
        salesTarget,
        targetAchievementPercent,
        creditLimit,
        creditExposure,
        creditExposurePercent,
        availableCredit,
        creditStatus,
        creditPercentage,
        maxCreditPercentage,
        dealerCount: Math.max(salesData.dealerCount, assignedDealers.length),
        invoiceCount: salesData.invoiceCount,
      },
      dealers: dealerBreakdown,
      breakdown: {
        salaryPayments: salaryData.payments,
        fuelExpenses: fuelData.expenses,
        otherExpenses: otherData.expenses,
        dealers: dealerBreakdown,
      },
    };
  }

  /**
   * 8. Expense Pre-Check Simulation API (Requirement 35)
   * Calculates projected cost and percentage before expense creation
   */
  async checkExpenseImpact(dto: ExpensePreCheckDto) {
    const current = await this.evaluateEmployeeCost(dto.employeeId, { companyId: dto.companyId });
    const isCost = await this.isCategoryEmployeeCost(dto.companyId, dto.categoryKey);
    const amount = Number(dto.amount || 0);

    const netSales = current.metrics.sales;
    const currentCost = current.metrics.totalEmployeeCost;
    const currentCostPercent = current.metrics.costPercentage || 0;
    const maxPercent = current.metrics.maximumCostPercentage;

    if (!isCost) {
      return {
        currentSales: netSales,
        currentCost,
        currentCostPercentage: currentCostPercent,
        newExpense: amount,
        isEmployeeCost: false,
        projectedCost: currentCost,
        projectedCostPercentage: currentCostPercent,
        maximumAllowedPercentage: maxPercent,
        remainingHeadroom: current.metrics.remainingHeadroom,
        status: current.metrics.status,
        approvalRequired: false,
        allowed: true,
        message: 'Non-employee asset/vehicle expense. Does not affect employee cost ratio.',
      };
    }

    const projectedCost = Math.round((currentCost + amount) * 100) / 100;
    let projectedCostPercent = 0;
    let projectedStatus: EmployeeCostStatus = EmployeeCostStatus.WITHIN_LIMIT;
    let approvalRequired = false;
    let allowed = true;
    let message = 'Expense is within acceptable cost ratio.';

    if (netSales <= 0) {
      projectedCostPercent = 0;
      projectedStatus = EmployeeCostStatus.NO_SALES;
      approvalRequired = true;
      allowed = false;
      message = 'Employee has 0 net sales. Additional expense requires management approval.';
    } else {
      projectedCostPercent = Math.round((projectedCost / netSales) * 10000) / 100;
      const nearLimitMargin = maxPercent * (current.metrics.maximumCostPercentage >= 13 ? 0.85 : 0.85);

      if (projectedCostPercent > maxPercent) {
        projectedStatus = EmployeeCostStatus.LIMIT_EXCEEDED;
        approvalRequired = true;
        allowed = false;
        message = `Projected cost (${projectedCostPercent}%) exceeds maximum allowable ${maxPercent}%. Management approval or override required.`;
      } else if (projectedCostPercent === maxPercent) {
        projectedStatus = EmployeeCostStatus.LIMIT_REACHED;
        approvalRequired = true;
        allowed = true;
        message = `Projected cost reaches exact maximum limit (${maxPercent}%). Headroom exhausted.`;
      } else if (projectedCostPercent >= nearLimitMargin) {
        projectedStatus = EmployeeCostStatus.NEAR_LIMIT;
        approvalRequired = false;
        allowed = true;
        message = `Projected cost (${projectedCostPercent}%) approaches limit threshold.`;
      } else {
        projectedStatus = EmployeeCostStatus.WITHIN_LIMIT;
        approvalRequired = false;
        allowed = true;
      }
    }

    const remainingHeadroom = Math.round((current.metrics.maximumAllowedCost - projectedCost) * 100) / 100;

    return {
      currentSales: netSales,
      currentCost,
      currentCostPercentage: currentCostPercent,
      newExpense: amount,
      isEmployeeCost: true,
      projectedCost,
      projectedCostPercentage: projectedCostPercent,
      maximumAllowedPercentage: maxPercent,
      remainingHeadroom,
      status: projectedStatus,
      approvalRequired,
      allowed,
      message,
    };
  }

  /**
   * 9. Record Employee Expense with Backend Enforcement & Audit Trail
   */
  async recordEmployeeExpense(dto: RecordEmployeeExpenseDto, actor: AuthUser) {
    const preCheck = await this.checkExpenseImpact({
      companyId: dto.companyId,
      employeeId: dto.employeeId,
      amount: dto.amount,
      categoryKey: dto.categoryKey,
      expenseType: dto.expenseType,
      vehicleId: dto.vehicleId,
    });

    const isExceeded = preCheck.status === EmployeeCostStatus.LIMIT_EXCEEDED;

    // Backend rule enforcement
    if (isExceeded && !dto.overrideApproved) {
      // Record audit of rejected / blocked attempt
      await this.prisma.employeeExpenseAudit.create({
        data: {
          id: uuidv7(),
          organizationId: actor.organizationId,
          companyId: dto.companyId,
          employeeId: dto.employeeId,
          expenseType: dto.expenseType,
          currentSales: preCheck.currentSales,
          currentCost: preCheck.currentCost,
          currentCostPercentage: preCheck.currentCostPercentage,
          maximumPercentage: preCheck.maximumAllowedPercentage,
          requestedAmount: dto.amount,
          projectedCost: preCheck.projectedCost,
          projectedCostPercentage: preCheck.projectedCostPercentage,
          decision: 'LIMIT_EXCEEDED',
          reason: preCheck.message,
        },
      });

      throw new BadRequestException({
        message: preCheck.message,
        code: 'EMPLOYEE_COST_LIMIT_EXCEEDED',
        preCheck,
      });
    }

    const expDate = dto.expenseDate ? new Date(dto.expenseDate) : new Date();
    const isEmployeeCost = preCheck.isEmployeeCost;
    const approvalStatus = isExceeded ? (dto.overrideApproved ? 'APPROVED' : 'PENDING_APPROVAL') : 'APPROVED';

    let createdRecord: any;
    let voucherNumber = '';

    if (dto.expenseType === 'VEHICLE_EXPENSE') {
      if (!dto.vehicleId) {
        throw new BadRequestException('Vehicle ID is required for vehicle expense');
      }

      const vehicle = await this.prisma.vehicle.findUnique({ where: { id: dto.vehicleId } });
      if (!vehicle) throw new NotFoundException('Vehicle not found');

      voucherNumber = `VEX-${vehicle.vehicleNumber.replace(/\s+/g, '')}-${Date.now().toString().slice(-6)}`;

      createdRecord = await this.prisma.vehicleExpense.create({
        data: {
          id: uuidv7(),
          organizationId: actor.organizationId,
          companyId: dto.companyId,
          vehicleId: dto.vehicleId,
          employeeId: dto.employeeId,
          voucherNumber,
          expenseType: dto.categoryKey.toUpperCase() === 'FUEL' ? 'FUEL' : 'OTHER',
          expenseDate: expDate,
          fuelStation: dto.fuelStation || null,
          quantity: dto.quantity || 0,
          rate: dto.rate || 0,
          totalAmount: dto.amount,
          paymentMethod: dto.paymentMethod || 'CASH',
          remarks: dto.remarks || dto.description || null,
          isEmployeeCost,
          approvalStatus,
          approvedById: dto.overrideApproved ? actor.id : null,
          approvedAt: dto.overrideApproved ? new Date() : null,
          overrideReason: dto.overrideReason || null,
          status: 'POSTED',
          createdById: actor.id,
        },
      });
    } else {
      voucherNumber = `EXP-${Date.now().toString().slice(-6)}`;
      const defaultExpenseAcc = await this.prisma.account.findFirst({
        where: { companyId: dto.companyId, accountCode: '601000' },
      });
      const defaultPaymentAcc = await this.prisma.account.findFirst({
        where: { companyId: dto.companyId, accountCode: '101000' },
      });

      createdRecord = await this.prisma.expenseEntry.create({
        data: {
          id: uuidv7(),
          organizationId: actor.organizationId,
          companyId: dto.companyId,
          voucherNumber,
          expenseDate: expDate,
          expenseAccountId: defaultExpenseAcc?.id || uuidv7(),
          paymentAccountId: defaultPaymentAcc?.id || uuidv7(),
          paymentMethod: dto.paymentMethod || 'CASH',
          amount: dto.amount,
          payee: `Employee Expense: ${dto.categoryKey}`,
          category: dto.categoryKey,
          description: dto.description || dto.remarks || null,
          employeeId: dto.employeeId,
          isEmployeeCost,
          approvalStatus,
          approvedById: dto.overrideApproved ? actor.id : null,
          approvedAt: dto.overrideApproved ? new Date() : null,
          overrideReason: dto.overrideReason || null,
          status: 'POSTED',
          createdById: actor.id,
        },
      });
    }

    // Record audit trail
    await this.prisma.employeeExpenseAudit.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        companyId: dto.companyId,
        employeeId: dto.employeeId,
        expenseType: dto.expenseType,
        expenseId: createdRecord.id,
        voucherNumber,
        currentSales: preCheck.currentSales,
        currentCost: preCheck.currentCost,
        currentCostPercentage: preCheck.currentCostPercentage,
        maximumPercentage: preCheck.maximumAllowedPercentage,
        requestedAmount: dto.amount,
        projectedCost: preCheck.projectedCost,
        projectedCostPercentage: preCheck.projectedCostPercentage,
        decision: dto.overrideApproved ? 'OVERRIDDEN' : preCheck.status,
        approvedById: dto.overrideApproved ? actor.id : null,
        approvedAt: dto.overrideApproved ? new Date() : null,
        reason: dto.overrideReason || preCheck.message,
      },
    });

    return {
      success: true,
      data: createdRecord,
      preCheck,
    };
  }

  /**
   * 10. Dashboard Overview API (Requirement 11 & 12)
   */
  async getDashboard(filters: EmployeeCostFilter) {
    const companyWhere: any = {};
    if (filters.companyId) companyWhere.companyId = filters.companyId;

    const employees = await this.prisma.employee.findMany({
      where: {
        ...companyWhere,
        status: 'ACTIVE',
      },
      include: {
        company: { select: { id: true, name: true } },
        marketAssignments: {
          where: { status: 'ACTIVE' },
          include: {
            region: { select: { id: true, name: true } },
            zone: { select: { id: true, name: true } },
            territory: { select: { id: true, name: true } },
          },
        },
        users: { select: { id: true, email: true } },
      },
      orderBy: { employeeCode: 'asc' },
    });

    // Evaluate all employees
    const evaluations = await Promise.all(
      employees.map((emp) =>
        this.evaluateEmployeeCost(emp.id, {
          companyId: filters.companyId,
          startDate: filters.startDate ? new Date(filters.startDate) : undefined,
          endDate: filters.endDate ? new Date(filters.endDate) : undefined,
        }),
      ),
    );

    // Apply any employee/region/zone/territory filters
    const filteredEvaluations = evaluations.filter((item) => {
      if (filters.employeeId && item.employee.id !== filters.employeeId) {
        return false;
      }
      return true;
    });

    // Compute summary KPI cards
    const totalEmployees = filteredEvaluations.length;
    const totalSales = filteredEvaluations.reduce((sum, e) => sum + e.metrics.sales, 0);
    const totalCollections = filteredEvaluations.reduce((sum, e) => sum + (e.metrics.totalCollection || 0), 0);
    const totalOutstanding = filteredEvaluations.reduce((sum, e) => sum + (e.metrics.creditExposure || 0), 0);
    const totalCreditLimit = filteredEvaluations.reduce((sum, e) => sum + (e.metrics.creditLimit || 0), 0);
    const totalSalaries = filteredEvaluations.reduce((sum, e) => sum + e.metrics.salary, 0);
    const totalFuel = filteredEvaluations.reduce((sum, e) => sum + e.metrics.fuel, 0);
    const totalOther = filteredEvaluations.reduce((sum, e) => sum + e.metrics.otherExpenses, 0);
    const totalEmployeeCost = filteredEvaluations.reduce((sum, e) => sum + e.metrics.totalEmployeeCost, 0);
    const averageCostPercentage =
      totalSales > 0 ? Math.round((totalEmployeeCost / totalSales) * 10000) / 100 : 0;
    const overallCollectionPercent = computeCollectionPercent(totalCollections, totalSales);

    const employeesAboveLimit = filteredEvaluations.filter(
      (e) => e.metrics.status === EmployeeCostStatus.LIMIT_EXCEEDED,
    ).length;
    const employeesNearLimit = filteredEvaluations.filter(
      (e) => e.metrics.status === EmployeeCostStatus.NEAR_LIMIT || e.metrics.status === EmployeeCostStatus.LIMIT_REACHED,
    ).length;
    const employeesWithinLimit = filteredEvaluations.filter(
      (e) => e.metrics.status === EmployeeCostStatus.WITHIN_LIMIT,
    ).length;

    return {
      summary: {
        totalEmployees,
        totalSales: roundMoney(totalSales),
        totalCollection: roundMoney(totalCollections),
        totalCollections: roundMoney(totalCollections),
        collectionPercent: overallCollectionPercent,
        totalOutstanding: roundMoney(totalOutstanding),
        totalCreditLimit: roundMoney(totalCreditLimit),
        availableCredit: computeAvailableCredit(totalCreditLimit, totalOutstanding),
        totalSalaries: roundMoney(totalSalaries),
        totalFuel: roundMoney(totalFuel),
        totalOtherExpenses: roundMoney(totalOther),
        totalEmployeeCost: roundMoney(totalEmployeeCost),
        averageCostPercentage,
        employeesAboveLimit,
        employeesNearLimit,
        employeesWithinLimit,
      },
      employees: filteredEvaluations.map((e) => ({
        id: e.employee.id,
        employeeCode: e.employee.employeeCode,
        name: e.employee.fullName,
        position: e.employee.position,
        companyName: e.employee.company?.name,
        companyId: e.employee.company?.id,
        region: e.employee.region,
        zone: e.employee.zone,
        territory: e.employee.territory,
        sales: e.metrics.sales,
        totalCollection: e.metrics.totalCollection,
        collection: e.metrics.totalCollection,
        collectionPercent: e.metrics.collectionPercent,
        outstandingBalance: e.metrics.outstandingBalance,
        salary: e.metrics.salary,
        fuel: e.metrics.fuel,
        otherExpenses: e.metrics.otherExpenses,
        totalExpenses: e.metrics.totalExpenses,
        totalCost: e.metrics.totalEmployeeCost,
        costPercentage: e.metrics.costPercentage,
        salaryAndExpensePercent: e.metrics.salaryAndExpensePercent,
        maximumCostPercentage: e.metrics.maximumCostPercentage,
        remainingAllowedPercentage: e.metrics.remainingAllowedPercentage,
        remainingHeadroom: e.metrics.remainingHeadroom,
        status: e.metrics.status,
        salesTarget: e.metrics.salesTarget,
        targetAchievementPercent: e.metrics.targetAchievementPercent,
        creditLimit: e.metrics.creditLimit,
        creditExposure: e.metrics.creditExposure,
        creditExposurePercent: e.metrics.creditExposurePercent,
        availableCredit: e.metrics.availableCredit,
        creditStatus: e.metrics.creditStatus,
        creditPercentage: e.metrics.creditPercentage,
        maxCreditPercentage: e.metrics.maxCreditPercentage,
        dealerCount: e.metrics.dealerCount,
        invoiceCount: e.metrics.invoiceCount,
        dealers: e.dealers,
      })),
    };
  }

  /**
   * 11. Hierarchical Aggregation Report (Requirements 29, 30, 31)
   * Group -> Company -> Region -> Zone -> Territory -> Sales Officer
   */
  async getHierarchyReport(filters: EmployeeCostFilter) {
    const dashboard = await this.getDashboard(filters);
    const emps = dashboard.employees;

    // Group by Region
    const regionMap = new Map<string, any>();
    for (const emp of emps) {
      const regionName = emp.region || 'Unassigned Region';
      if (!regionMap.has(regionName)) {
        regionMap.set(regionName, {
          name: regionName,
          sales: 0,
          salary: 0,
          fuel: 0,
          other: 0,
          totalCost: 0,
          employeeCount: 0,
          aboveLimitCount: 0,
          zones: new Map<string, any>(),
        });
      }
      const r = regionMap.get(regionName);
      r.sales += emp.sales;
      r.salary += emp.salary;
      r.fuel += emp.fuel;
      r.other += emp.otherExpenses;
      r.totalCost += emp.totalCost;
      r.employeeCount += 1;
      if (emp.status === EmployeeCostStatus.LIMIT_EXCEEDED) r.aboveLimitCount += 1;

      // Sub-group Zone
      const zoneName = emp.zone || 'Unassigned Zone';
      if (!r.zones.has(zoneName)) {
        r.zones.set(zoneName, {
          name: zoneName,
          sales: 0,
          totalCost: 0,
          employeeCount: 0,
          territories: new Map<string, any>(),
        });
      }
      const z = r.zones.get(zoneName);
      z.sales += emp.sales;
      z.totalCost += emp.totalCost;
      z.employeeCount += 1;

      // Sub-group Territory
      const terrName = emp.territory || 'Unassigned Territory';
      if (!z.territories.has(terrName)) {
        z.territories.set(terrName, {
          name: terrName,
          sales: 0,
          totalCost: 0,
          officers: [],
        });
      }
      const t = z.territories.get(terrName);
      t.sales += emp.sales;
      t.totalCost += emp.totalCost;
      t.officers.push(emp);
    }

    const regions = Array.from(regionMap.values()).map((r) => {
      const costPct = r.sales > 0 ? Math.round((r.totalCost / r.sales) * 10000) / 100 : 0;
      const zones = Array.from(r.zones.values()).map((z: any) => {
        const zCostPct = z.sales > 0 ? Math.round((z.totalCost / z.sales) * 10000) / 100 : 0;
        const territories = Array.from(z.territories.values()).map((t: any) => {
          const tCostPct = t.sales > 0 ? Math.round((t.totalCost / t.sales) * 10000) / 100 : 0;
          return {
            name: t.name,
            sales: Math.round(t.sales * 100) / 100,
            totalCost: Math.round(t.totalCost * 100) / 100,
            costPercentage: tCostPct,
            officers: t.officers,
          };
        });
        return {
          name: z.name,
          sales: Math.round(z.sales * 100) / 100,
          totalCost: Math.round(z.totalCost * 100) / 100,
          costPercentage: zCostPct,
          employeeCount: z.employeeCount,
          territories,
        };
      });

      return {
        name: r.name,
        sales: Math.round(r.sales * 100) / 100,
        salary: Math.round(r.salary * 100) / 100,
        fuel: Math.round(r.fuel * 100) / 100,
        otherExpenses: Math.round(r.other * 100) / 100,
        totalCost: Math.round(r.totalCost * 100) / 100,
        costPercentage: costPct,
        maximumCostPercentage: 13.0,
        status: costPct > 13 ? 'ABOVE_LIMIT' : 'WITHIN_LIMIT',
        employeeCount: r.employeeCount,
        aboveLimitCount: r.aboveLimitCount,
        zones,
      };
    });

    return {
      groupSales: dashboard.summary.totalSales,
      groupEmployeeCost: dashboard.summary.totalEmployeeCost,
      groupCostPercentage: dashboard.summary.averageCostPercentage,
      regions,
    };
  }

  /**
   * 12. Policy Management (CRUD)
   */
  async getPolicies(companyId: string) {
    const [costPolicies, categoryPolicies] = await Promise.all([
      this.prisma.employeeCostPolicy.findMany({
        where: { companyId },
        include: { employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.expenseCategoryPolicy.findMany({
        where: { companyId },
        orderBy: { categoryKey: 'asc' },
      }),
    ]);

    return {
      costPolicies: costPolicies.map((p) => ({
        ...p,
        maximumCostPercentage: Number(p.maximumCostPercentage),
        nearLimitThresholdPercent: Number(p.nearLimitThresholdPercent),
      })),
      categoryPolicies,
    };
  }

  async saveCostPolicy(dto: any, actor: AuthUser) {
    const policy = await this.prisma.employeeCostPolicy.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        companyId: dto.companyId || actor.companyId,
        roleScope: dto.roleScope || 'SALES_OFFICER',
        employeeId: dto.employeeId || null,
        maximumCostPercentage: dto.maximumCostPercentage || 13.0,
        nearLimitThresholdPercent: dto.nearLimitThresholdPercent || 85.0,
        blockingAction: dto.blockingAction || 'APPROVAL_REQUIRED',
        notes: dto.notes || null,
        status: 'ACTIVE',
        createdById: actor.id,
      },
    });
    return policy;
  }

  async saveCategoryPolicy(dto: any, actor: AuthUser) {
    const existing = await this.prisma.expenseCategoryPolicy.findFirst({
      where: {
        companyId: dto.companyId || actor.companyId,
        categoryKey: dto.categoryKey.toUpperCase().trim(),
      },
    });

    if (existing) {
      return this.prisma.expenseCategoryPolicy.update({
        where: { id: existing.id },
        data: {
          categoryName: dto.categoryName || existing.categoryName,
          isEmployeeCost: dto.isEmployeeCost !== undefined ? dto.isEmployeeCost : existing.isEmployeeCost,
          isAssetExpense: dto.isAssetExpense !== undefined ? dto.isAssetExpense : existing.isAssetExpense,
          description: dto.description || existing.description,
        },
      });
    }

    return this.prisma.expenseCategoryPolicy.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        companyId: dto.companyId || actor.companyId,
        categoryKey: dto.categoryKey.toUpperCase().trim(),
        categoryName: dto.categoryName,
        isEmployeeCost: dto.isEmployeeCost !== undefined ? dto.isEmployeeCost : true,
        isAssetExpense: dto.isAssetExpense !== undefined ? dto.isAssetExpense : false,
        description: dto.description || null,
        status: 'ACTIVE',
        createdById: actor.id,
      },
    });
  }

  /**
   * 13. Audit Trail List
   */
  async getAuditTrail(filters: { companyId?: string; employeeId?: string; limit?: number }) {
    const audits = await this.prisma.employeeExpenseAudit.findMany({
      where: {
        ...(filters.companyId ? { companyId: filters.companyId } : {}),
        ...(filters.employeeId ? { employeeId: filters.employeeId } : {}),
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: filters.limit || 50,
    });

    return audits.map((a) => ({
      ...a,
      currentSales: Number(a.currentSales),
      currentCost: Number(a.currentCost),
      currentCostPercentage: Number(a.currentCostPercentage),
      maximumPercentage: Number(a.maximumPercentage),
      requestedAmount: Number(a.requestedAmount),
      projectedCost: Number(a.projectedCost),
      projectedCostPercentage: Number(a.projectedCostPercentage),
    }));
  }

  /**
   * Resolves all Employee IDs belonging to the authenticated Regional Manager's Geo-RBAC scope.
   */
  private async resolveAllowedEmployeeIds(scope: any, companyId?: string): Promise<string[]> {
    if (!scope || scope.isCompanyWide) return [];
    const allowedOfficers = scope.allowedOfficerIds || [];
    const allowedRegions = scope.allowedRegionIds || [];
    const allowedZones = scope.allowedZoneIds || [];
    const allowedTerritories = scope.allowedTerritoryIds || [];

    const orClauses: any[] = [];
    if (allowedOfficers.length > 0) {
      orClauses.push({ users: { some: { id: { in: allowedOfficers } } } });
    }
    if (allowedRegions.length > 0) {
      orClauses.push({ marketAssignments: { some: { status: 'ACTIVE', regionId: { in: allowedRegions } } } });
    }
    if (allowedZones.length > 0) {
      orClauses.push({ marketAssignments: { some: { status: 'ACTIVE', zoneId: { in: allowedZones } } } });
    }
    if (allowedTerritories.length > 0) {
      orClauses.push({ marketAssignments: { some: { status: 'ACTIVE', territoryId: { in: allowedTerritories } } } });
    }
    if (orClauses.length === 0) return [];

    const emps = await this.prisma.employee.findMany({
      where: {
        ...(companyId ? { companyId } : {}),
        OR: orClauses,
      },
      select: { id: true },
    });
    return emps.map((e) => e.id);
  }

  /**
   * 14. List Employee Expenses for Regional Manager & Admin Approval (Geo-RBAC enforced)
   * Covers both GENERAL_EXPENSE (ExpenseEntry) and VEHICLE_EXPENSE (VehicleExpense).
   */
  async listEmployeeExpenses(
    companyId: string | undefined,
    actor: AuthUser,
    statusFilter?: string,
  ) {
    const scope = this.geoScope ? await this.geoScope.resolveScope(actor, companyId) : null;
    const targetCompanyId = companyId && companyId !== 'ALL' ? companyId : actor.companyId;
    const statusList = statusFilter
      ? statusFilter.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
      : ['PENDING_APPROVAL'];

    const allowedEmployeeIds =
      scope && !scope.isCompanyWide
        ? await this.resolveAllowedEmployeeIds(scope, targetCompanyId)
        : [];
    const allowedRegions = scope && !scope.isCompanyWide ? scope.allowedRegionIds || [] : [];

    const baseWhere: any = {
      isEmployeeCost: true,
      ...(targetCompanyId ? { companyId: targetCompanyId } : {}),
      ...(statusList.length > 0 && !statusList.includes('ALL')
        ? { approvalStatus: { in: statusList } }
        : {}),
    };

    if (scope && !scope.isCompanyWide) {
      if (allowedEmployeeIds.length === 0 && allowedRegions.length === 0) {
        return [];
      }
      baseWhere.OR = [
        ...(allowedEmployeeIds.length > 0 ? [{ employeeId: { in: allowedEmployeeIds } }] : []),
        ...(allowedRegions.length > 0 ? [{ regionId: { in: allowedRegions } }] : []),
      ];
    }

    const vehicleWhere: any = {
      isEmployeeCost: true,
      ...(targetCompanyId ? { companyId: targetCompanyId } : {}),
      ...(statusList.length > 0 && !statusList.includes('ALL')
        ? { approvalStatus: { in: statusList } }
        : {}),
    };
    if (scope && !scope.isCompanyWide) {
      vehicleWhere.employeeId =
        allowedEmployeeIds.length > 0
          ? { in: allowedEmployeeIds }
          : '00000000-0000-0000-0000-000000000000';
    }

    const [generalRows, vehicleRows] = await Promise.all([
      this.prisma.expenseEntry.findMany({
        where: baseWhere,
        orderBy: { expenseDate: 'desc' },
        take: 100,
      }),
      this.prisma.vehicleExpense.findMany({
        where: vehicleWhere,
        include: { vehicle: { select: { vehicleNumber: true, vehicleModel: true } } },
        orderBy: { expenseDate: 'desc' },
        take: 100,
      }),
    ]);

    const empIds = Array.from(
      new Set([
        ...generalRows.map((g) => g.employeeId).filter(Boolean),
        ...vehicleRows.map((v) => v.employeeId).filter(Boolean),
      ]),
    ) as string[];

    const employees = empIds.length
      ? await this.prisma.employee.findMany({
          where: { id: { in: empIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const empMap = new Map(
      employees.map((e) => [e.id, `${e.firstName} ${e.lastName}`.trim() || e.email || 'Employee']),
    );

    const combined = [
      ...generalRows.map((g) => ({
        id: g.id,
        expenseType: 'GENERAL_EXPENSE' as const,
        voucherNumber: g.voucherNumber,
        expenseDate: g.expenseDate,
        employeeId: g.employeeId,
        employeeName: (g.employeeId && empMap.get(g.employeeId)) || g.payee || 'Employee',
        category: g.category || 'GENERAL',
        description: g.description || '',
        amount: Number(g.amount || 0),
        approvalStatus: g.approvalStatus,
        overrideReason: g.overrideReason,
        regionId: g.regionId,
        createdAt: g.createdAt,
      })),
      ...vehicleRows.map((v) => ({
        id: v.id,
        expenseType: 'VEHICLE_EXPENSE' as const,
        voucherNumber: v.voucherNumber || v.id.slice(0, 8).toUpperCase(),
        expenseDate: v.expenseDate,
        employeeId: v.employeeId,
        employeeName: (v.employeeId && empMap.get(v.employeeId)) || 'Employee',
        category: v.expenseType || 'FUEL',
        description: [v.vehicle?.vehicleNumber, v.remarks].filter(Boolean).join(' · '),
        amount: Number(v.totalAmount || 0),
        approvalStatus: v.approvalStatus,
        overrideReason: v.overrideReason,
        regionId: null,
        createdAt: v.createdAt,
      })),
    ];

    combined.sort((a, b) => new Date(b.expenseDate).getTime() - new Date(a.expenseDate).getTime());
    return combined;
  }

  /**
   * 15. Approve or Reject an Employee Expense (Regional Manager within assigned region, or Admin)
   */
  async approveOrRejectEmployeeExpense(
    expenseId: string,
    expenseType: 'GENERAL_EXPENSE' | 'VEHICLE_EXPENSE',
    approved: boolean,
    actor: AuthUser,
    remarks?: string,
  ) {
    if (this.geoScope?.isStrictlySalesOfficer(actor)) {
      throw new ForbiddenException('Sales Officers cannot approve or reject employee expenses.');
    }
    const isAuthorized = Boolean(
      this.geoScope?.isAdminOrSuper(actor) ||
        this.geoScope?.isRegionalOrBusinessManager(actor) ||
        actor.permissions?.includes('employee_cost:approve'),
    );
    if (!isAuthorized) {
      throw new ForbiddenException('You are not authorized to approve or reject employee expenses.');
    }

    const cleanRemarks = String(remarks || '').trim();
    if (!approved && !cleanRemarks) {
      throw new BadRequestException('A rejection reason is required when rejecting an employee expense.');
    }

    const isVehicle = expenseType === 'VEHICLE_EXPENSE';
    const record: any = isVehicle
      ? await this.prisma.vehicleExpense.findUnique({ where: { id: expenseId } })
      : await this.prisma.expenseEntry.findUnique({ where: { id: expenseId } });

    if (!record) {
      throw new NotFoundException('Employee expense record not found.');
    }

    // Enforce company & regional Geo-RBAC for Regional Managers
    if (this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, record.companyId);
      if (!scope.isCompanyWide) {
        if (record.companyId !== actor.companyId) {
          throw new ForbiddenException('Access denied: expense belongs to another company.');
        }
        const allowedEmployeeIds = await this.resolveAllowedEmployeeIds(scope, record.companyId);
        const inEmployeeScope = record.employeeId && allowedEmployeeIds.includes(record.employeeId);
        const inRegionScope = record.regionId && scope.allowedRegionIds?.includes(record.regionId);
        if (!inEmployeeScope && !inRegionScope) {
          throw new ForbiddenException(
            'Access denied: you can only approve or reject employee expenses within your assigned region.',
          );
        }
      }
    }

    if (record.approvalStatus === 'APPROVED' && approved) {
      throw new BadRequestException('This employee expense is already approved.');
    }

    const nextStatus = approved ? 'APPROVED' : 'REJECTED';
    const updateData = {
      approvalStatus: nextStatus,
      approvedById: actor.id,
      approvedAt: new Date(),
      overrideReason: cleanRemarks || record.overrideReason || (approved ? `Approved by ${actor.email}` : null),
    };

    const updated = isVehicle
      ? await this.prisma.vehicleExpense.update({ where: { id: expenseId }, data: updateData })
      : await this.prisma.expenseEntry.update({ where: { id: expenseId }, data: updateData });

    this.logger.log(
      `Employee ${expenseType} ${expenseId} ${nextStatus} by ${actor.email}`,
    );
    return {
      id: updated.id,
      expenseType,
      approvalStatus: updated.approvalStatus,
      approvedById: updated.approvedById,
      approvedAt: updated.approvedAt,
      overrideReason: updated.overrideReason,
      amount: Number((updated as any).amount ?? (updated as any).totalAmount ?? 0),
    };
  }
}
