/**
 * SHEHSWAR ONE360 - Centralized Hierarchical Credit Control Service
 *
 * Implements Authoritative 5-Tier Credit Control:
 *   DEALER → SALES OFFICER → TERRITORY → ZONE → REGION
 *
 * Core Rules:
 * 1. Independent of Sales Targets: Credit Limit is strictly risk exposure; Sales Target is ambition.
 * 2. Cash vs Credit: CASH sales do not increase credit exposure and are allowed unless account is blocked.
 * 3. Automatic Credit Hold: If Exposure >= Limit → CREDIT_HOLD.
 * 4. Automatic Release: Payments reduce exposure and automatically release hold without manual intervention.
 * 5. Credit Override Workflow: Management approval required to release an order exceeding credit limits.
 */
import { Injectable, Logger, BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { v7 as uuidv7 } from 'uuid';
import { AuthUser, CreditLevel, CreditStatus, CreditCheckResult, CreditCheckLevelResult } from '@shehswar/types';
import {
  CollectionMetricsService,
  computeCollectionPercent,
  roundMoney,
  stripInternalEntityCode,
} from '../ledger/collection-metrics.service';

export interface CreditCheckInput {
  companyId: string;
  dealerId: string;
  salesOfficerId?: string;
  territoryId?: string;
  zoneId?: string;
  regionId?: string;
  orderAmount: number;
  paymentTerm?: string;
  orderId?: string;
}

export interface SetCreditLimitDto {
  companyId?: string;
  level: CreditLevel;
  entityId: string;
  creditLimit: number;
  nearLimitThresholdPercent?: number;
  warningThresholdPct?: number; // legacy frontend alias
  maxCreditPercentage?: number;
  creditControlMode?: 'FIXED' | 'PERCENTAGE' | 'BOTH' | string;
  status?: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED' | string;
  effectiveFrom?: string | Date;
  effectiveTo?: string | Date | null;
  approvalAuthority?: string;
  notes?: string;
  // Optional hierarchy validation context
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
}

export interface CreateCreditOverrideDto {
  salesOrderId: string;
  level: CreditLevel;
  entityId: string;
  entityName: string;
  reason: string;
}

@Injectable()
export class CreditControlService {
  private readonly logger = new Logger(CreditControlService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly collectionMetrics: CollectionMetricsService,
  ) {}

  /**
   * Authoritative exposure calculation: aggregated from underlying dealer ledgers
   */
  async calculateCreditExposure(level: CreditLevel, entityId: string, companyId: string): Promise<number> {
    if (level === 'DEALER') {
      const dealer = await this.prisma.dealer.findUnique({
        where: { id: entityId },
        select: { currentBalance: true },
      });
      return Math.max(0, Number(dealer?.currentBalance || 0));
    }

    if (level === 'SALES_OFFICER') {
      // Sum outstanding of all dealers assigned to this sales officer
      const dealers = await this.prisma.dealer.findMany({
        where: {
          companyId,
          OR: [
            { assignedFieldOfficerId: entityId },
            { officerAssignments: { some: { userId: entityId } } },
          ],
        },
        select: { currentBalance: true },
      });
      const total = dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0);
      return Math.round(total * 100) / 100;
    }

    if (level === 'TERRITORY') {
      const dealers = await this.prisma.dealer.findMany({
        where: { companyId, territoryId: entityId },
        select: { currentBalance: true },
      });
      const total = dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0);
      return Math.round(total * 100) / 100;
    }

    if (level === 'ZONE') {
      const dealers = await this.prisma.dealer.findMany({
        where: {
          companyId,
          territory: { zoneId: entityId },
        },
        select: { currentBalance: true },
      });
      const total = dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0);
      return Math.round(total * 100) / 100;
    }

    if (level === 'REGION') {
      const dealers = await this.prisma.dealer.findMany({
        where: {
          companyId,
          territory: { zone: { regionId: entityId } },
        },
        select: { currentBalance: true },
      });
      const total = dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0);
      return Math.round(total * 100) / 100;
    }

    if (level === 'COMPANY') {
      const dealers = await this.prisma.dealer.findMany({
        where: { companyId },
        select: { currentBalance: true },
      });
      const total = dealers.reduce((sum, d) => sum + Math.max(0, Number(d.currentBalance || 0)), 0);
      return Math.round(total * 100) / 100;
    }

    return 0;
  }

  /**
   * Retrieves active configured credit limit record or returns default
   */
  async getEffectiveLimit(companyId: string, level: CreditLevel, entityId: string): Promise<{
    limit: number;
    threshold: number;
    maxCreditPercentage: number;
    creditControlMode: string;
  }> {
    const record = await this.prisma.creditLimit.findFirst({
      where: {
        companyId,
        level,
        entityId,
        status: 'ACTIVE',
      },
      orderBy: { effectiveFrom: 'desc' },
    });

    if (record) {
      return {
        limit: Number(record.creditLimit),
        threshold: Number(record.nearLimitThresholdPercent || 85),
        maxCreditPercentage: Number(record.maxCreditPercentage || 20.0),
        creditControlMode: record.creditControlMode || 'BOTH',
      };
    }

    // Fallback for DEALER: check dealer table creditLimit column
    if (level === 'DEALER') {
      const dealer = await this.prisma.dealer.findUnique({
        where: { id: entityId },
        select: { creditLimit: true },
      });
      return {
        limit: Number(dealer?.creditLimit || 0),
        threshold: 85,
        maxCreditPercentage: 20.0,
        creditControlMode: 'BOTH',
      };
    }

    // Dynamic Hierarchical Rollup: Territory = sum of assigned officers
    if (level === 'TERRITORY') {
      const [assignments, territory] = await Promise.all([
        this.prisma.userMarketAssignment.findMany({
          where: { territoryId: entityId, status: 'ACTIVE' },
          select: { userId: true },
        }),
        this.prisma.territory.findUnique({
          where: { id: entityId },
          select: { managerId: true },
        }),
      ]);
      const officerIds = new Set<string>();
      if (territory?.managerId) officerIds.add(territory.managerId);
      for (const a of assignments) {
        if (a.userId) officerIds.add(a.userId);
      }
      if (officerIds.size > 0) {
        const limits = await this.prisma.creditLimit.findMany({
          where: {
            companyId,
            level: 'SALES_OFFICER',
            entityId: { in: Array.from(officerIds) },
            status: 'ACTIVE',
          },
          select: { creditLimit: true },
        });
        const total = limits.reduce((sum, l) => sum + Number(l.creditLimit || 0), 0);
        if (total > 0) {
          return { limit: total, threshold: 85, maxCreditPercentage: 20.0, creditControlMode: 'BOTH' };
        }
      }
    }

    // Dynamic Hierarchical Rollup: Zone = sum of subordinate territories
    if (level === 'ZONE') {
      const territories = await this.prisma.territory.findMany({
        where: { zoneId: entityId, isActive: true },
        select: { id: true },
      });
      let zoneTotal = 0;
      for (const t of territories) {
        const eff = await this.getEffectiveLimit(companyId, 'TERRITORY', t.id);
        zoneTotal += eff.limit;
      }
      if (zoneTotal > 0) {
        return { limit: zoneTotal, threshold: 85, maxCreditPercentage: 20.0, creditControlMode: 'BOTH' };
      }
    }

    // Dynamic Hierarchical Rollup: Region = sum of subordinate zones
    if (level === 'REGION') {
      const zones = await this.prisma.zone.findMany({
        where: { regionId: entityId, isActive: true },
        select: { id: true },
      });
      let regTotal = 0;
      for (const z of zones) {
        const eff = await this.getEffectiveLimit(companyId, 'ZONE', z.id);
        regTotal += eff.limit;
      }
      if (regTotal > 0) {
        return { limit: regTotal, threshold: 85, maxCreditPercentage: 20.0, creditControlMode: 'BOTH' };
      }
    }

    return { limit: 0, threshold: 85, maxCreditPercentage: 20.0, creditControlMode: 'BOTH' };
  }

  /**
   * Calculate authoritative Net Sales for an entity to support percentage-based credit control
   */
  async calculateEntitySales(level: CreditLevel, entityId: string, companyId: string): Promise<number> {
    const activeSalesFilter = {
      OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }],
      financialPostingStatus: { not: 'REVERSED' },
      isDeliveryChallan: false,
    };
    let invoices: { netAmount: any }[] = [];
    if (level === 'DEALER') {
      invoices = await this.prisma.salesInvoice.findMany({
        where: { companyId, dealerId: entityId, ...activeSalesFilter },
        select: { netAmount: true },
      });
    } else if (level === 'SALES_OFFICER') {
      invoices = await this.prisma.salesInvoice.findMany({
        where: { companyId, salesOfficerId: entityId, ...activeSalesFilter },
        select: { netAmount: true },
      });
    } else if (level === 'TERRITORY') {
      invoices = await this.prisma.salesInvoice.findMany({
        where: { companyId, territoryId: entityId, ...activeSalesFilter },
        select: { netAmount: true },
      });
    } else if (level === 'ZONE') {
      invoices = await this.prisma.salesInvoice.findMany({
        where: { companyId, zoneId: entityId, ...activeSalesFilter },
        select: { netAmount: true },
      });
    } else if (level === 'REGION') {
      invoices = await this.prisma.salesInvoice.findMany({
        where: { companyId, regionId: entityId, ...activeSalesFilter },
        select: { netAmount: true },
      });
    } else if (level === 'COMPANY') {
      invoices = await this.prisma.salesInvoice.findMany({
        where: { companyId, ...activeSalesFilter },
        select: { netAmount: true },
      });
    }

    const total = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);
    return Math.round(total * 100) / 100;
  }

  /**
   * Evaluates a single level against its fixed limit and percentage-based credit policies
   */
  private evaluateLevel(
    level: CreditLevel,
    entityId: string,
    entityName: string,
    limit: number,
    currentExposure: number,
    orderAmount: number,
    thresholdPercent: number,
    isCash: boolean,
    maxCreditPercentage: number = 20.0,
    creditControlMode: string = 'BOTH',
    netSales: number = 0,
  ): CreditCheckLevelResult {
    const effectiveOrderAmount = isCash ? 0 : orderAmount;
    const projectedExposure = currentExposure + effectiveOrderAmount;

    // Fixed limit metrics
    const fixedAvailable = limit > 0 ? Math.max(0, limit - currentExposure) : 999999999;
    const utilizationPercent = limit > 0 ? Math.round((projectedExposure / limit) * 10000) / 100 : 0;

    // Percentage limit metrics
    const creditPercentage = netSales > 0 ? Math.round((currentExposure / netSales) * 10000) / 100 : 0;
    const projectedCreditPercentage = netSales > 0 ? Math.round((projectedExposure / netSales) * 10000) / 100 : 0;
    const maxAllowedCreditByPercentage = netSales > 0 ? Math.round(netSales * (maxCreditPercentage / 100) * 100) / 100 : 0;
    const percentAvailable = maxAllowedCreditByPercentage > 0 ? Math.max(0, maxAllowedCreditByPercentage - currentExposure) : 999999999;

    let availableCredit = fixedAvailable;
    if (creditControlMode === 'PERCENTAGE' && maxAllowedCreditByPercentage > 0) {
      availableCredit = percentAvailable;
    } else if (creditControlMode === 'BOTH' && limit > 0 && maxAllowedCreditByPercentage > 0) {
      availableCredit = Math.min(fixedAvailable, percentAvailable);
    } else if (creditControlMode === 'BOTH' && maxAllowedCreditByPercentage > 0) {
      availableCredit = percentAvailable;
    }

    let status: CreditStatus = 'WITHIN_LIMIT';
    let allowed = true;
    let approvalRequired = false;
    let creditLock = false;

    // 1. Percentage-based Credit Check (Auto-releases dynamically upon payment)
    if (creditControlMode === 'PERCENTAGE' || creditControlMode === 'BOTH') {
      if (netSales > 0) {
        if (currentExposure >= maxAllowedCreditByPercentage && maxAllowedCreditByPercentage > 0) {
          status = 'CREDIT_LOCK';
          allowed = false;
          approvalRequired = true;
          creditLock = true;
        } else if (projectedCreditPercentage > maxCreditPercentage) {
          status = 'CREDIT_LOCK';
          allowed = false;
          approvalRequired = true;
          creditLock = true;
        } else if (projectedCreditPercentage === maxCreditPercentage) {
          status = 'LIMIT_REACHED';
          allowed = true;
          approvalRequired = false;
        } else if (projectedCreditPercentage >= maxCreditPercentage * (thresholdPercent / 100)) {
          status = 'NEAR_LIMIT';
          allowed = true;
          approvalRequired = false;
        }
      }
    }

    // 2. Fixed Credit Limit Check
    if ((creditControlMode === 'FIXED' || creditControlMode === 'BOTH') && limit > 0) {
      if (currentExposure >= limit) {
        if (!creditLock) status = 'CREDIT_HOLD';
        allowed = false;
        approvalRequired = true;
      } else if (projectedExposure > limit) {
        if (!creditLock) status = 'LIMIT_EXCEEDED';
        allowed = false;
        approvalRequired = true;
      } else if (projectedExposure === limit && status === 'WITHIN_LIMIT') {
        status = 'LIMIT_REACHED';
      } else if (utilizationPercent >= thresholdPercent && status === 'WITHIN_LIMIT') {
        status = 'NEAR_LIMIT';
      }
    }

    // 3. CASH orders are always allowed
    if (isCash) {
      allowed = true;
      approvalRequired = false;
    }

    return {
      level,
      entityId,
      entityName,
      limit,
      currentExposure,
      orderAmount: effectiveOrderAmount,
      projectedExposure,
      availableCredit: Math.max(0, availableCredit),
      utilizationPercent,
      status,
      allowed,
      approvalRequired,
      netSales,
      creditPercentage,
      projectedCreditPercentage,
      maxCreditPercentage,
      maxAllowedCreditByPercentage,
      creditLock,
    };
  }

  /**
   * Comprehensive 5-Tier Hierarchical Credit Check
   */
  async checkCredit(input: CreditCheckInput): Promise<CreditCheckResult> {
    const companyId = input.companyId;
    const isCash = (input.paymentTerm || 'CASH').toUpperCase() === 'CASH';

    // 1. Fetch Dealer & Market Hierarchy Context
    const dealer = await this.prisma.dealer.findUnique({
      where: { id: input.dealerId },
      include: {
        territory: {
          include: {
            zone: {
              include: {
                region: true,
              },
            },
          },
        },
        assignedOfficer: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    if (!dealer) throw new NotFoundException('Dealer not found for credit validation');

    const salesOfficerId = input.salesOfficerId || dealer.assignedFieldOfficerId || dealer.territory?.managerId;
    const territoryId = input.territoryId || dealer.territoryId;
    const zoneId = input.zoneId || dealer.territory?.zoneId;
    const regionId = input.regionId || dealer.territory?.zone?.regionId;

    // 2. Evaluate Dealer Tier
    const dealerLimitConfig = await this.getEffectiveLimit(companyId, 'DEALER', dealer.id);
    const dealerExposure = await this.calculateCreditExposure('DEALER', dealer.id, companyId);
    const dealerSales = await this.calculateEntitySales('DEALER', dealer.id, companyId);
    const dealerResult = this.evaluateLevel(
      'DEALER',
      dealer.id,
      dealer.name,
      dealerLimitConfig.limit,
      dealerExposure,
      input.orderAmount,
      dealerLimitConfig.threshold,
      isCash,
      dealerLimitConfig.maxCreditPercentage,
      dealerLimitConfig.creditControlMode,
      dealerSales,
    );

    // 3. Evaluate Sales Officer Tier
    let salesOfficerResult: CreditCheckLevelResult | undefined;
    if (salesOfficerId) {
      const officer = await this.prisma.user.findUnique({
        where: { id: salesOfficerId },
        select: { firstName: true, lastName: true },
      });
      const officerName = officer ? `${officer.firstName} ${officer.lastName}` : 'Sales Officer';
      const officerLimitConfig = await this.getEffectiveLimit(companyId, 'SALES_OFFICER', salesOfficerId);
      const officerExposure = await this.calculateCreditExposure('SALES_OFFICER', salesOfficerId, companyId);
      const officerSales = await this.calculateEntitySales('SALES_OFFICER', salesOfficerId, companyId);
      salesOfficerResult = this.evaluateLevel(
        'SALES_OFFICER',
        salesOfficerId,
        officerName,
        officerLimitConfig.limit,
        officerExposure,
        input.orderAmount,
        officerLimitConfig.threshold,
        isCash,
        officerLimitConfig.maxCreditPercentage,
        officerLimitConfig.creditControlMode,
        officerSales,
      );
    }

    // 4. Evaluate Territory Tier
    let territoryResult: CreditCheckLevelResult | undefined;
    if (territoryId) {
      const territory = await this.prisma.territory.findUnique({
        where: { id: territoryId },
        select: { name: true },
      });
      const territoryName = territory?.name || 'Territory';
      const terrLimitConfig = await this.getEffectiveLimit(companyId, 'TERRITORY', territoryId);
      const terrExposure = await this.calculateCreditExposure('TERRITORY', territoryId, companyId);
      const terrSales = await this.calculateEntitySales('TERRITORY', territoryId, companyId);
      territoryResult = this.evaluateLevel(
        'TERRITORY',
        territoryId,
        territoryName,
        terrLimitConfig.limit,
        terrExposure,
        input.orderAmount,
        terrLimitConfig.threshold,
        isCash,
        terrLimitConfig.maxCreditPercentage,
        terrLimitConfig.creditControlMode,
        terrSales,
      );
    }

    // 5. Evaluate Zone Tier
    let zoneResult: CreditCheckLevelResult | undefined;
    if (zoneId) {
      const zone = await this.prisma.zone.findUnique({
        where: { id: zoneId },
        select: { name: true },
      });
      const zoneName = zone?.name || 'Zone';
      const zoneLimitConfig = await this.getEffectiveLimit(companyId, 'ZONE', zoneId);
      const zoneExposure = await this.calculateCreditExposure('ZONE', zoneId, companyId);
      const zoneSales = await this.calculateEntitySales('ZONE', zoneId, companyId);
      zoneResult = this.evaluateLevel(
        'ZONE',
        zoneId,
        zoneName,
        zoneLimitConfig.limit,
        zoneExposure,
        input.orderAmount,
        zoneLimitConfig.threshold,
        isCash,
        zoneLimitConfig.maxCreditPercentage,
        zoneLimitConfig.creditControlMode,
        zoneSales,
      );
    }

    // 6. Evaluate Region Tier
    let regionResult: CreditCheckLevelResult | undefined;
    if (regionId) {
      const region = await this.prisma.region.findUnique({
        where: { id: regionId },
        select: { name: true },
      });
      const regionName = region?.name || 'Region';
      const regionLimitConfig = await this.getEffectiveLimit(companyId, 'REGION', regionId);
      const regionExposure = await this.calculateCreditExposure('REGION', regionId, companyId);
      const regionSales = await this.calculateEntitySales('REGION', regionId, companyId);
      regionResult = this.evaluateLevel(
        'REGION',
        regionId,
        regionName,
        regionLimitConfig.limit,
        regionExposure,
        input.orderAmount,
        regionLimitConfig.threshold,
        isCash,
        regionLimitConfig.maxCreditPercentage,
        regionLimitConfig.creditControlMode,
        regionSales,
      );
    }

    // 7. Check if there is an approved Credit Override for this order
    let approvedOverride = false;
    if (input.orderId) {
      const override = await this.prisma.creditOverrideRequest.findFirst({
        where: {
          salesOrderId: input.orderId,
          status: 'APPROVED',
        },
      });
      if (override) {
        approvedOverride = true;
      }
    }

    // 8. Overall Determination
    const levels = [dealerResult, salesOfficerResult, territoryResult, zoneResult, regionResult].filter(Boolean) as CreditCheckLevelResult[];

    let overallAllowed = true;
    let overallApprovalRequired = false;
    let blockingLevel: CreditLevel | null = null;
    let reason: string | null = null;
    let overallStatus: CreditStatus = 'WITHIN_LIMIT';

    for (const lvl of levels) {
      if (!lvl.allowed) {
        overallAllowed = false;
        overallApprovalRequired = true;
        blockingLevel = lvl.level;
        reason = `${lvl.level} '${lvl.entityName}' exceeded credit limit (Limit: PKR ${lvl.limit.toLocaleString()}, Projected: PKR ${lvl.projectedExposure.toLocaleString()})`;
        overallStatus = lvl.status;
        break;
      }
      if (lvl.status === 'NEAR_LIMIT' && overallStatus === 'WITHIN_LIMIT') {
        overallStatus = 'NEAR_LIMIT';
      }
    }

    if (approvedOverride) {
      overallAllowed = true;
      overallApprovalRequired = false;
      reason = 'Authorized Credit Override Approved';
    }

    return {
      dealer: dealerResult,
      salesOfficer: salesOfficerResult,
      territory: territoryResult,
      zone: zoneResult,
      region: regionResult,
      overall: {
        allowed: overallAllowed,
        approvalRequired: overallApprovalRequired,
        blockingLevel,
        reason,
        status: overallStatus,
      },
      allowed: overallAllowed,
      approvalRequired: overallApprovalRequired,
      blockingLevel,
      reason,
    };
  }

  /**
   * Set or update a credit limit with full company isolation, hierarchy validation,
   * duplicate active limit prevention, audit trail preservation, and Dealer Master sync.
   */
  async setCreditLimit(dto: SetCreditLimitDto, actor: AuthUser, explicitCompanyId?: string) {
    const canSwitchCompany = Boolean(
      actor?.isSuperAdmin ||
      actor?.roles?.includes('ROLE_SUPER_ADMIN') ||
      actor?.permissions?.includes('company:cross_company_view') ||
      (actor as any)?.company?.isParent,
    );

    const requestedCompanyId = (explicitCompanyId || dto.companyId || '').trim();
    if (requestedCompanyId && requestedCompanyId !== 'ALL' && !canSwitchCompany && requestedCompanyId !== actor.companyId) {
      throw new ForbiddenException('Access denied: you cannot configure credit limits for another company.');
    }

    const companyId =
      canSwitchCompany && requestedCompanyId && requestedCompanyId !== 'ALL'
        ? requestedCompanyId
        : actor.companyId;
    const organizationId = actor.organizationId;

    const validLevels: CreditLevel[] = ['COMPANY', 'REGION', 'ZONE', 'TERRITORY', 'SALES_OFFICER', 'DEALER'];
    const level = String(dto.level || '').toUpperCase() as CreditLevel;
    if (!validLevels.includes(level)) {
      throw new BadRequestException(`Invalid hierarchy level "${dto.level}". Must be one of: ${validLevels.join(', ')}.`);
    }

    const entityId = String(dto.entityId || '').trim();
    if (!entityId) {
      throw new BadRequestException('Please select a valid target entity for this credit limit.');
    }

    const limitAmount = Number(dto.creditLimit);
    if (!Number.isFinite(limitAmount) || limitAmount < 0) {
      throw new BadRequestException('Credit limit must be a valid non-negative number (PKR 0 or greater).');
    }

    const rawThreshold = dto.nearLimitThresholdPercent ?? dto.warningThresholdPct ?? 85;
    const nearLimitThresholdPercent = Number(rawThreshold);
    if (!Number.isFinite(nearLimitThresholdPercent) || nearLimitThresholdPercent < 1 || nearLimitThresholdPercent > 100) {
      throw new BadRequestException('Warning threshold percentage must be between 1% and 100%.');
    }

    const maxCreditPercentage =
      dto.maxCreditPercentage !== undefined && dto.maxCreditPercentage !== null
        ? Number(dto.maxCreditPercentage)
        : 20;
    if (!Number.isFinite(maxCreditPercentage) || maxCreditPercentage < 0 || maxCreditPercentage > 100) {
      throw new BadRequestException('Max credit percentage of sales must be between 0% and 100%.');
    }

    const controlMode = String(dto.creditControlMode || 'BOTH').toUpperCase();
    if (!['FIXED', 'PERCENTAGE', 'BOTH'].includes(controlMode)) {
      throw new BadRequestException('Credit control mode must be FIXED, PERCENTAGE, or BOTH.');
    }

    const targetStatus = String(dto.status || 'ACTIVE').toUpperCase();
    if (!['ACTIVE', 'INACTIVE', 'SUSPENDED'].includes(targetStatus)) {
      throw new BadRequestException('Credit limit status must be ACTIVE, INACTIVE, or SUSPENDED.');
    }

    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (isNaN(effectiveFrom.getTime())) {
      throw new BadRequestException('Invalid effective start date.');
    }
    if (effectiveTo && isNaN(effectiveTo.getTime())) {
      throw new BadRequestException('Invalid effective end date.');
    }
    if (effectiveTo && effectiveTo.getTime() < effectiveFrom.getTime()) {
      throw new BadRequestException('Effective end date cannot be earlier than effective start date.');
    }

    // Validate entity exists, belongs to target companyId, and matches any supplied parent hierarchy
    const verifiedEntity = await this.validateEntityBelongsToCompanyAndHierarchy(
      companyId,
      level,
      entityId,
      {
        regionId: dto.regionId,
        zoneId: dto.zoneId,
        territoryId: dto.territoryId,
      },
    );

    const roundedLimit = roundMoney(limitAmount);

    // Atomic update: preserve prior config as INACTIVE audit history, prevent duplicate active rows, sync Dealer Master
    const newLimit = await this.prisma.$transaction(async (tx) => {
      await tx.creditLimit.updateMany({
        where: {
          companyId,
          level,
          entityId,
          status: { in: ['ACTIVE', 'SUSPENDED'] },
        },
        data: { status: 'INACTIVE', effectiveTo: new Date() },
      });

      const created = await tx.creditLimit.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          level,
          entityId,
          creditLimit: roundedLimit,
          maxCreditPercentage: roundMoney(maxCreditPercentage),
          creditControlMode: controlMode,
          nearLimitThresholdPercent: roundMoney(nearLimitThresholdPercent),
          effectiveFrom,
          effectiveTo,
          status: targetStatus,
          approvalAuthority: dto.approvalAuthority?.trim() || null,
          notes: dto.notes?.trim() || null,
          createdById: actor.id,
        },
      });

      if (level === 'DEALER') {
        await tx.dealer.update({
          where: { id: entityId },
          data: { creditLimit: targetStatus === 'INACTIVE' ? 0 : roundedLimit },
        });
      }

      return created;
    });

    const summary = await this.getEntityCreditSummary(companyId, level, entityId);
    const warnings: string[] = [];
    if (summary.financials.outstandingBalance > roundedLimit && roundedLimit > 0 && targetStatus === 'ACTIVE') {
      warnings.push(
        `Configured limit (PKR ${roundedLimit.toLocaleString()}) is below current outstanding balance (PKR ${summary.financials.outstandingBalance.toLocaleString()}). Account will be placed on Credit Hold for new credit orders.`,
      );
    }
    if (
      summary.parentContext &&
      summary.parentContext.configuredLimit > 0 &&
      summary.parentContext.totalAllocatedToSiblings > summary.parentContext.configuredLimit
    ) {
      warnings.push(
        `Total allocated ${level.toLowerCase()} limits (PKR ${summary.parentContext.totalAllocatedToSiblings.toLocaleString()}) exceed parent ${summary.parentContext.level.toLowerCase()} limit (PKR ${summary.parentContext.configuredLimit.toLocaleString()}).`,
      );
    }

    this.logger.log(
      `Credit limit saved: [${companyId}] ${level} ${verifiedEntity.name} (${entityId}) -> PKR ${roundedLimit} (${controlMode}, ${targetStatus}) by ${actor.email}`,
    );

    return {
      ...newLimit,
      creditLimit: Number(newLimit.creditLimit),
      nearLimitThresholdPercent: Number(newLimit.nearLimitThresholdPercent),
      maxCreditPercentage: Number(newLimit.maxCreditPercentage || 20),
      entityName: verifiedEntity.name,
      hierarchyPath: verifiedEntity.hierarchyPath,
      summary,
      warnings,
    };
  }

  /**
   * Validates that the target entity exists, belongs strictly to `companyId`,
   * and satisfies any supplied parent Region -> Zone -> Territory hierarchy constraints.
   */
  private async validateEntityBelongsToCompanyAndHierarchy(
    companyId: string,
    level: CreditLevel,
    entityId: string,
    parents?: { regionId?: string; zoneId?: string; territoryId?: string },
  ): Promise<{
    id: string;
    name: string;
    code?: string | null;
    hierarchyPath: string;
    regionId?: string | null;
    zoneId?: string | null;
    territoryId?: string | null;
  }> {
    if (level === 'COMPANY') {
      if (entityId !== companyId) {
        throw new ForbiddenException('Company-level credit limit must target the currently selected company.');
      }
      const comp = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, code: true } });
      if (!comp) throw new NotFoundException('Selected company not found.');
      return { id: comp.id, name: comp.name, code: comp.code, hierarchyPath: comp.name };
    }

    if (level === 'REGION') {
      const reg = await this.prisma.region.findFirst({ where: { id: entityId, companyId }, select: { id: true, name: true, code: true } });
      if (!reg) throw new BadRequestException('Selected Region does not belong to the active company.');
      const cleanName = stripInternalEntityCode(reg.name) || reg.name;
      return { id: reg.id, name: cleanName, code: reg.code, hierarchyPath: cleanName, regionId: reg.id };
    }

    if (level === 'ZONE') {
      const zone = await this.prisma.zone.findFirst({
        where: { id: entityId, region: { companyId } },
        include: { region: { select: { id: true, name: true } } },
      });
      if (!zone) throw new BadRequestException('Selected Zone does not belong to the active company.');
      if (parents?.regionId && zone.regionId !== parents.regionId) {
        throw new BadRequestException('Selected Zone does not belong to the selected Region.');
      }
      const zName = stripInternalEntityCode(zone.name) || zone.name;
      const rName = stripInternalEntityCode(zone.region?.name || '') || '';
      return {
        id: zone.id,
        name: zName,
        code: zone.code,
        hierarchyPath: [rName, zName].filter(Boolean).join(' → '),
        regionId: zone.regionId,
        zoneId: zone.id,
      };
    }

    if (level === 'TERRITORY') {
      const terr = await this.prisma.territory.findFirst({
        where: { id: entityId, zone: { region: { companyId } } },
        include: { zone: { include: { region: { select: { id: true, name: true } } } } },
      });
      if (!terr) throw new BadRequestException('Selected Territory does not belong to the active company.');
      if (parents?.zoneId && terr.zoneId !== parents.zoneId) {
        throw new BadRequestException('Selected Territory does not belong to the selected Zone.');
      }
      if (parents?.regionId && terr.zone?.regionId !== parents.regionId) {
        throw new BadRequestException('Selected Territory does not belong to the selected Region.');
      }
      const tName = stripInternalEntityCode(terr.name) || terr.name;
      const zName = stripInternalEntityCode(terr.zone?.name || '') || '';
      const rName = stripInternalEntityCode(terr.zone?.region?.name || '') || '';
      return {
        id: terr.id,
        name: tName,
        code: terr.code,
        hierarchyPath: [rName, zName, tName].filter(Boolean).join(' → '),
        regionId: terr.zone?.regionId || null,
        zoneId: terr.zoneId,
        territoryId: terr.id,
      };
    }

    if (level === 'DEALER') {
      const dealer = await this.prisma.dealer.findFirst({
        where: { id: entityId, companyId },
        include: {
          territory: {
            include: { zone: { include: { region: { select: { id: true, name: true } } } } },
          },
        },
      });
      if (!dealer) throw new BadRequestException('Selected Dealer does not belong to the active company.');
      if (parents?.territoryId && dealer.territoryId !== parents.territoryId) {
        throw new BadRequestException('Selected Dealer does not belong to the selected Territory.');
      }
      if (parents?.zoneId && dealer.territory?.zoneId !== parents.zoneId) {
        throw new BadRequestException('Selected Dealer does not belong to the selected Zone.');
      }
      if (parents?.regionId && dealer.territory?.zone?.regionId !== parents.regionId) {
        throw new BadRequestException('Selected Dealer does not belong to the selected Region.');
      }
      const dName = stripInternalEntityCode(dealer.name) || dealer.name;
      const tName = stripInternalEntityCode(dealer.territory?.name || '') || '';
      const zName = stripInternalEntityCode(dealer.territory?.zone?.name || '') || '';
      const rName = stripInternalEntityCode(dealer.territory?.zone?.region?.name || '') || '';
      return {
        id: dealer.id,
        name: dName,
        code: dealer.code,
        hierarchyPath: [rName, zName, tName, dName].filter(Boolean).join(' → '),
        regionId: dealer.territory?.zone?.regionId || null,
        zoneId: dealer.territory?.zoneId || null,
        territoryId: dealer.territoryId || null,
      };
    }

    // SALES_OFFICER (supports employees assigned to multiple zones/territories)
    const officer = await this.prisma.user.findUnique({
      where: { id: entityId },
      include: {
        marketAssignments: {
          where: { companyId, status: 'ACTIVE' },
          include: {
            region: { select: { id: true, name: true } },
            zone: { select: { id: true, name: true, regionId: true } },
            territory: { select: { id: true, name: true, zoneId: true } },
          },
        },
        managedTerritories: {
          where: { zone: { region: { companyId } } },
          include: { zone: { include: { region: { select: { id: true, name: true } } } } },
        },
        assignedDealers: {
          where: { companyId },
          select: { id: true, territoryId: true, territory: { select: { id: true, name: true, zoneId: true, zone: { select: { id: true, name: true, regionId: true, region: { select: { id: true, name: true } } } } } } },
        },
      },
    });
    if (!officer) throw new BadRequestException('Selected Sales Officer not found.');
    const belongsToCompany =
      officer.companyId === companyId ||
      officer.marketAssignments.length > 0 ||
      officer.managedTerritories.length > 0 ||
      officer.assignedDealers.length > 0;
    if (!belongsToCompany) {
      throw new BadRequestException('Selected Sales Officer is not assigned to the active company.');
    }
    const oName = stripInternalEntityCode(`${officer.firstName} ${officer.lastName}`.trim()) || officer.email;
    const regionNames = new Set<string>();
    const zoneNames = new Set<string>();
    const territoryNames = new Set<string>();
    for (const ma of officer.marketAssignments) {
      if (ma.region?.name) regionNames.add(stripInternalEntityCode(ma.region.name) || ma.region.name);
      if (ma.zone?.name) zoneNames.add(stripInternalEntityCode(ma.zone.name) || ma.zone.name);
      if (ma.territory?.name) territoryNames.add(stripInternalEntityCode(ma.territory.name) || ma.territory.name);
    }
    for (const mt of officer.managedTerritories) {
      if (mt.zone?.region?.name) regionNames.add(stripInternalEntityCode(mt.zone.region.name) || mt.zone.region.name);
      if (mt.zone?.name) zoneNames.add(stripInternalEntityCode(mt.zone.name) || mt.zone.name);
      if (mt.name) territoryNames.add(stripInternalEntityCode(mt.name) || mt.name);
    }
    for (const ad of officer.assignedDealers) {
      if (ad.territory?.zone?.region?.name) regionNames.add(stripInternalEntityCode(ad.territory.zone.region.name) || ad.territory.zone.region.name);
      if (ad.territory?.zone?.name) zoneNames.add(stripInternalEntityCode(ad.territory.zone.name) || ad.territory.zone.name);
      if (ad.territory?.name) territoryNames.add(stripInternalEntityCode(ad.territory.name) || ad.territory.name);
    }
    const pathParts = [
      Array.from(regionNames).join(', '),
      Array.from(zoneNames).join(', '),
      Array.from(territoryNames).join(', '),
      oName,
    ].filter(Boolean);
    return {
      id: officer.id,
      name: oName,
      hierarchyPath: pathParts.join(' → '),
      regionId: officer.marketAssignments[0]?.regionId || officer.managedTerritories[0]?.zone?.regionId || null,
      zoneId: officer.marketAssignments[0]?.zoneId || officer.managedTerritories[0]?.zoneId || null,
      territoryId: officer.marketAssignments[0]?.territoryId || officer.managedTerritories[0]?.id || null,
    };
  }

  /**
   * Returns complete company-scoped hierarchical selector options for the Configure Credit Limit modal
   * (supporting multi-zone / multi-territory Sales Officer assignments).
   */
  async getHierarchyOptions(companyId: string) {
    const [company, regions, zones, territories, dealers, users, activeLimits] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, code: true } }),
      this.prisma.region.findMany({
        where: { companyId, isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, managerId: true },
      }),
      this.prisma.zone.findMany({
        where: { region: { companyId }, isActive: true },
        orderBy: { name: 'asc' },
        include: { region: { select: { id: true, name: true } } },
      }),
      this.prisma.territory.findMany({
        where: { zone: { region: { companyId } }, isActive: true },
        orderBy: { name: 'asc' },
        include: { zone: { include: { region: { select: { id: true, name: true } } } } },
      }),
      this.prisma.dealer.findMany({
        where: { companyId, status: 'ACTIVE' },
        orderBy: { name: 'asc' },
        include: {
          territory: { include: { zone: { include: { region: { select: { id: true, name: true } } } } } },
          assignedOfficer: { select: { id: true, firstName: true, lastName: true } },
        },
      }),
      this.prisma.user.findMany({
        where: {
          isActive: true,
          OR: [
            { companyId },
            { marketAssignments: { some: { companyId, status: 'ACTIVE' } } },
            { managedTerritories: { some: { zone: { region: { companyId } } } } },
            { assignedDealers: { some: { companyId } } },
          ],
        },
        include: {
          userRoles: { include: { role: { select: { code: true, name: true } } } },
          marketAssignments: {
            where: { companyId, status: 'ACTIVE' },
            include: {
              region: { select: { id: true, name: true } },
              zone: { select: { id: true, name: true, regionId: true } },
              territory: { select: { id: true, name: true, zoneId: true } },
            },
          },
          managedTerritories: {
            where: { zone: { region: { companyId } } },
            include: { zone: { include: { region: { select: { id: true, name: true } } } } },
          },
          assignedDealers: {
            where: { companyId },
            select: {
              id: true,
              territoryId: true,
              territory: {
                select: {
                  id: true,
                  name: true,
                  zoneId: true,
                  zone: { select: { id: true, name: true, regionId: true, region: { select: { id: true, name: true } } } },
                },
              },
            },
          },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.creditLimit.findMany({
        where: { companyId, status: { in: ['ACTIVE', 'SUSPENDED'] } },
        select: { level: true, entityId: true, creditLimit: true, status: true },
      }),
    ]);

    const limitLookup = new Map<string, { creditLimit: number; status: string }>();
    for (const l of activeLimits) {
      limitLookup.set(`${l.level}:${l.entityId}`, { creditLimit: Number(l.creditLimit || 0), status: l.status });
    }

    const salesOfficers = users
      .filter((u) => {
        const hasFieldRole = u.userRoles.some((ur) =>
          /SALES_OFFICER|FIELD_OFFICER|AREA_MANAGER|BUSINESS_MANAGER|REGIONAL/i.test(ur.role.code || ur.role.name || ''),
        );
        return hasFieldRole || u.marketAssignments.length > 0 || u.managedTerritories.length > 0 || u.assignedDealers.length > 0;
      })
      .map((u) => {
        const regionIds = new Set<string>();
        const zoneIds = new Set<string>();
        const territoryIds = new Set<string>();
        const regionNames = new Set<string>();
        const zoneNames = new Set<string>();
        const territoryNames = new Set<string>();

        for (const ma of u.marketAssignments) {
          if (ma.regionId) regionIds.add(ma.regionId);
          if (ma.zoneId) zoneIds.add(ma.zoneId);
          if (ma.territoryId) territoryIds.add(ma.territoryId);
          if (ma.region?.name) regionNames.add(stripInternalEntityCode(ma.region.name) || ma.region.name);
          if (ma.zone?.name) zoneNames.add(stripInternalEntityCode(ma.zone.name) || ma.zone.name);
          if (ma.territory?.name) territoryNames.add(stripInternalEntityCode(ma.territory.name) || ma.territory.name);
        }
        for (const mt of u.managedTerritories) {
          if (mt.zone?.regionId) regionIds.add(mt.zone.regionId);
          if (mt.zoneId) zoneIds.add(mt.zoneId);
          territoryIds.add(mt.id);
          if (mt.zone?.region?.name) regionNames.add(stripInternalEntityCode(mt.zone.region.name) || mt.zone.region.name);
          if (mt.zone?.name) zoneNames.add(stripInternalEntityCode(mt.zone.name) || mt.zone.name);
          if (mt.name) territoryNames.add(stripInternalEntityCode(mt.name) || mt.name);
        }
        for (const ad of u.assignedDealers) {
          if (ad.territory?.zone?.regionId) regionIds.add(ad.territory.zone.regionId);
          if (ad.territory?.zoneId) zoneIds.add(ad.territory.zoneId);
          if (ad.territoryId) territoryIds.add(ad.territoryId);
          if (ad.territory?.zone?.region?.name) regionNames.add(stripInternalEntityCode(ad.territory.zone.region.name) || ad.territory.zone.region.name);
          if (ad.territory?.zone?.name) zoneNames.add(stripInternalEntityCode(ad.territory.zone.name) || ad.territory.zone.name);
          if (ad.territory?.name) territoryNames.add(stripInternalEntityCode(ad.territory.name) || ad.territory.name);
        }
        const lim = limitLookup.get(`SALES_OFFICER:${u.id}`);
        return {
          id: u.id,
          name: stripInternalEntityCode(`${u.firstName} ${u.lastName}`.trim()) || u.email,
          email: u.email,
          phone: u.phone || '',
          regionIds: Array.from(regionIds),
          zoneIds: Array.from(zoneIds),
          territoryIds: Array.from(territoryIds),
          regionNames: Array.from(regionNames),
          zoneNames: Array.from(zoneNames),
          territoryNames: Array.from(territoryNames),
          dealerCount: u.assignedDealers.length,
          configuredLimit: lim?.creditLimit ?? 0,
          limitStatus: lim?.status ?? null,
        };
      });

    return {
      company: company
        ? {
            id: company.id,
            name: company.name,
            code: company.code,
            configuredLimit: limitLookup.get(`COMPANY:${company.id}`)?.creditLimit ?? 0,
          }
        : null,
      regions: regions.map((r) => ({
        id: r.id,
        code: r.code,
        name: stripInternalEntityCode(r.name) || r.name,
        configuredLimit: limitLookup.get(`REGION:${r.id}`)?.creditLimit ?? 0,
        limitStatus: limitLookup.get(`REGION:${r.id}`)?.status ?? null,
      })),
      zones: zones.map((z) => ({
        id: z.id,
        code: z.code,
        name: stripInternalEntityCode(z.name) || z.name,
        regionId: z.regionId,
        regionName: stripInternalEntityCode(z.region?.name || '') || '',
        configuredLimit: limitLookup.get(`ZONE:${z.id}`)?.creditLimit ?? 0,
        limitStatus: limitLookup.get(`ZONE:${z.id}`)?.status ?? null,
      })),
      territories: territories.map((t) => ({
        id: t.id,
        code: t.code,
        name: stripInternalEntityCode(t.name) || t.name,
        zoneId: t.zoneId,
        zoneName: stripInternalEntityCode(t.zone?.name || '') || '',
        regionId: t.zone?.regionId || '',
        regionName: stripInternalEntityCode(t.zone?.region?.name || '') || '',
        configuredLimit: limitLookup.get(`TERRITORY:${t.id}`)?.creditLimit ?? 0,
        limitStatus: limitLookup.get(`TERRITORY:${t.id}`)?.status ?? null,
      })),
      dealers: dealers.map((d) => {
        const lim = limitLookup.get(`DEALER:${d.id}`);
        return {
          id: d.id,
          code: d.code,
          name: stripInternalEntityCode(d.name) || d.name,
          businessName: d.businessName || '',
          city: d.city || '',
          address: d.address || '',
          territoryId: d.territoryId || '',
          territoryName: stripInternalEntityCode(d.territory?.name || '') || '',
          territory: d.territory,
          zoneId: d.territory?.zoneId || '',
          zoneName: stripInternalEntityCode(d.territory?.zone?.name || '') || '',
          regionId: d.territory?.zone?.regionId || '',
          regionName: stripInternalEntityCode(d.territory?.zone?.region?.name || '') || '',
          assignedFieldOfficerId: d.assignedFieldOfficerId || '',
          assignedOfficer: d.assignedOfficer,
          creditLimit: lim ? lim.creditLimit : Number(d.creditLimit || 0),
          currentBalance: Number(d.currentBalance || 0),
          limitStatus: lim?.status ?? null,
        };
      }),
      salesOfficers,
    };
  }

  /**
   * Authoritative live financial, parent/child allocation, and audit history summary for a single hierarchy entity.
   */
  async getEntityCreditSummary(companyId: string, level: CreditLevel, entityId: string) {
    const verified = await this.validateEntityBelongsToCompanyAndHierarchy(companyId, level, entityId);

    const [activeRec, historyRows, effectiveConfig, outstandingBalance, netSales] = await Promise.all([
      this.prisma.creditLimit.findFirst({
        where: { companyId, level, entityId, status: { in: ['ACTIVE', 'SUSPENDED'] } },
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      }),
      this.prisma.creditLimit.findMany({
        where: { companyId, level, entityId },
        orderBy: { createdAt: 'desc' },
        take: 6,
      }),
      this.getEffectiveLimit(companyId, level, entityId),
      this.calculateCreditExposure(level, entityId, companyId),
      this.calculateEntitySales(level, entityId, companyId),
    ]);

    // Resolve actor names for audit metadata
    const actorIds = Array.from(new Set(historyRows.map((h) => h.createdById).filter(Boolean) as string[]));
    const actors = actorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const actorMap = new Map<string, string>();
    for (const a of actors) {
      actorMap.set(a.id, `${a.firstName} ${a.lastName}`.trim() || a.email);
    }

    const configuredLimit = activeRec ? Number(activeRec.creditLimit) : effectiveConfig.limit;
    const utilizedCredit = roundMoney(outstandingBalance);
    const availableCredit = configuredLimit > 0 ? roundMoney(Math.max(0, configuredLimit - utilizedCredit)) : 0;
    const utilizationPercent =
      configuredLimit > 0 ? Math.round((utilizedCredit / configuredLimit) * 10000) / 100 : 0;
    const maxCreditPercentage = activeRec
      ? Number(activeRec.maxCreditPercentage || 20)
      : effectiveConfig.maxCreditPercentage;
    const creditPercentage = netSales > 0 ? Math.round((utilizedCredit / netSales) * 10000) / 100 : 0;
    const maxAllowedCreditByPercentage =
      netSales > 0 ? roundMoney(netSales * (maxCreditPercentage / 100)) : 0;
    const threshold = activeRec ? Number(activeRec.nearLimitThresholdPercent || 85) : effectiveConfig.threshold;

    let creditStatus: CreditStatus = 'WITHIN_LIMIT';
    if (configuredLimit > 0) {
      if (utilizedCredit >= configuredLimit) creditStatus = 'CREDIT_HOLD';
      else if (utilizationPercent >= threshold) creditStatus = 'NEAR_LIMIT';
    }

    // Parent & sibling allocation context
    let parentContext: {
      level: CreditLevel;
      entityId: string;
      entityName: string;
      configuredLimit: number;
      effectiveLimit: number;
      totalAllocatedToSiblings: number;
      otherSiblingsAllocated: number;
      remainingAllocatable: number;
    } | null = null;

    if (level === 'REGION') {
      const comp = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
      const parentEff = await this.getEffectiveLimit(companyId, 'COMPANY', companyId);
      const siblingRegs = await this.prisma.region.findMany({ where: { companyId, isActive: true }, select: { id: true } });
      const sibLimits = await this.prisma.creditLimit.findMany({
        where: { companyId, level: 'REGION', entityId: { in: siblingRegs.map((r) => r.id) }, status: 'ACTIVE' },
        select: { entityId: true, creditLimit: true },
      });
      const totalSib = roundMoney(sibLimits.reduce((s, r) => s + Number(r.creditLimit || 0), 0));
      const otherSib = roundMoney(sibLimits.filter((r) => r.entityId !== entityId).reduce((s, r) => s + Number(r.creditLimit || 0), 0));
      parentContext = {
        level: 'COMPANY',
        entityId: companyId,
        entityName: comp?.name || 'Company',
        configuredLimit: parentEff.limit,
        effectiveLimit: parentEff.limit,
        totalAllocatedToSiblings: totalSib,
        otherSiblingsAllocated: otherSib,
        remainingAllocatable: parentEff.limit > 0 ? roundMoney(Math.max(0, parentEff.limit - otherSib)) : 0,
      };
    } else if (level === 'ZONE' && verified.regionId) {
      const reg = await this.prisma.region.findUnique({ where: { id: verified.regionId }, select: { id: true, name: true } });
      const parentRec = await this.prisma.creditLimit.findFirst({
        where: { companyId, level: 'REGION', entityId: verified.regionId, status: 'ACTIVE' },
      });
      const parentEff = await this.getEffectiveLimit(companyId, 'REGION', verified.regionId);
      const sibZones = await this.prisma.zone.findMany({ where: { regionId: verified.regionId, isActive: true }, select: { id: true } });
      const sibLimits = await this.prisma.creditLimit.findMany({
        where: { companyId, level: 'ZONE', entityId: { in: sibZones.map((z) => z.id) }, status: 'ACTIVE' },
        select: { entityId: true, creditLimit: true },
      });
      const totalSib = roundMoney(sibLimits.reduce((s, r) => s + Number(r.creditLimit || 0), 0));
      const otherSib = roundMoney(sibLimits.filter((r) => r.entityId !== entityId).reduce((s, r) => s + Number(r.creditLimit || 0), 0));
      const pLim = parentRec ? Number(parentRec.creditLimit) : 0;
      parentContext = {
        level: 'REGION',
        entityId: verified.regionId,
        entityName: stripInternalEntityCode(reg?.name || '') || 'Region',
        configuredLimit: pLim,
        effectiveLimit: parentEff.limit,
        totalAllocatedToSiblings: totalSib,
        otherSiblingsAllocated: otherSib,
        remainingAllocatable: pLim > 0 ? roundMoney(Math.max(0, pLim - otherSib)) : 0,
      };
    } else if (level === 'TERRITORY' && verified.zoneId) {
      const zn = await this.prisma.zone.findUnique({ where: { id: verified.zoneId }, select: { id: true, name: true } });
      const parentRec = await this.prisma.creditLimit.findFirst({
        where: { companyId, level: 'ZONE', entityId: verified.zoneId, status: 'ACTIVE' },
      });
      const parentEff = await this.getEffectiveLimit(companyId, 'ZONE', verified.zoneId);
      const sibTerrs = await this.prisma.territory.findMany({ where: { zoneId: verified.zoneId, isActive: true }, select: { id: true } });
      const sibLimits = await this.prisma.creditLimit.findMany({
        where: { companyId, level: 'TERRITORY', entityId: { in: sibTerrs.map((t) => t.id) }, status: 'ACTIVE' },
        select: { entityId: true, creditLimit: true },
      });
      const totalSib = roundMoney(sibLimits.reduce((s, r) => s + Number(r.creditLimit || 0), 0));
      const otherSib = roundMoney(sibLimits.filter((r) => r.entityId !== entityId).reduce((s, r) => s + Number(r.creditLimit || 0), 0));
      const pLim = parentRec ? Number(parentRec.creditLimit) : 0;
      parentContext = {
        level: 'ZONE',
        entityId: verified.zoneId,
        entityName: stripInternalEntityCode(zn?.name || '') || 'Zone',
        configuredLimit: pLim,
        effectiveLimit: parentEff.limit,
        totalAllocatedToSiblings: totalSib,
        otherSiblingsAllocated: otherSib,
        remainingAllocatable: pLim > 0 ? roundMoney(Math.max(0, pLim - otherSib)) : 0,
      };
    } else if (level === 'DEALER' && verified.territoryId) {
      const tr = await this.prisma.territory.findUnique({ where: { id: verified.territoryId }, select: { id: true, name: true } });
      const parentRec = await this.prisma.creditLimit.findFirst({
        where: { companyId, level: 'TERRITORY', entityId: verified.territoryId, status: 'ACTIVE' },
      });
      const parentEff = await this.getEffectiveLimit(companyId, 'TERRITORY', verified.territoryId);
      const sibDealers = await this.prisma.dealer.findMany({
        where: { companyId, territoryId: verified.territoryId, status: 'ACTIVE' },
        select: { id: true, creditLimit: true },
      });
      const totalSib = roundMoney(sibDealers.reduce((s, d) => s + Number(d.creditLimit || 0), 0));
      const otherSib = roundMoney(sibDealers.filter((d) => d.id !== entityId).reduce((s, d) => s + Number(d.creditLimit || 0), 0));
      const pLim = parentRec ? Number(parentRec.creditLimit) : parentEff.limit;
      parentContext = {
        level: 'TERRITORY',
        entityId: verified.territoryId,
        entityName: stripInternalEntityCode(tr?.name || '') || 'Territory',
        configuredLimit: parentRec ? Number(parentRec.creditLimit) : 0,
        effectiveLimit: parentEff.limit,
        totalAllocatedToSiblings: totalSib,
        otherSiblingsAllocated: otherSib,
        remainingAllocatable: pLim > 0 ? roundMoney(Math.max(0, pLim - otherSib)) : 0,
      };
    }

    // Subordinate children allocation summary
    let childrenContext: {
      childLevel: CreditLevel;
      childCount: number;
      totalAllocatedToChildren: number;
      remainingToAllocate: number;
    } | null = null;

    if (level === 'COMPANY') {
      const regs = await this.prisma.region.findMany({ where: { companyId, isActive: true }, select: { id: true } });
      const lims = await this.prisma.creditLimit.findMany({
        where: { companyId, level: 'REGION', entityId: { in: regs.map((r) => r.id) }, status: 'ACTIVE' },
        select: { creditLimit: true },
      });
      const alloc = roundMoney(lims.reduce((s, x) => s + Number(x.creditLimit || 0), 0));
      childrenContext = {
        childLevel: 'REGION',
        childCount: regs.length,
        totalAllocatedToChildren: alloc,
        remainingToAllocate: configuredLimit > 0 ? roundMoney(Math.max(0, configuredLimit - alloc)) : 0,
      };
    } else if (level === 'REGION') {
      const zns = await this.prisma.zone.findMany({ where: { regionId: entityId, isActive: true }, select: { id: true } });
      const lims = await this.prisma.creditLimit.findMany({
        where: { companyId, level: 'ZONE', entityId: { in: zns.map((z) => z.id) }, status: 'ACTIVE' },
        select: { creditLimit: true },
      });
      const alloc = roundMoney(lims.reduce((s, x) => s + Number(x.creditLimit || 0), 0));
      childrenContext = {
        childLevel: 'ZONE',
        childCount: zns.length,
        totalAllocatedToChildren: alloc,
        remainingToAllocate: configuredLimit > 0 ? roundMoney(Math.max(0, configuredLimit - alloc)) : 0,
      };
    } else if (level === 'ZONE') {
      const trs = await this.prisma.territory.findMany({ where: { zoneId: entityId, isActive: true }, select: { id: true } });
      const lims = await this.prisma.creditLimit.findMany({
        where: { companyId, level: 'TERRITORY', entityId: { in: trs.map((t) => t.id) }, status: 'ACTIVE' },
        select: { creditLimit: true },
      });
      const alloc = roundMoney(lims.reduce((s, x) => s + Number(x.creditLimit || 0), 0));
      childrenContext = {
        childLevel: 'TERRITORY',
        childCount: trs.length,
        totalAllocatedToChildren: alloc,
        remainingToAllocate: configuredLimit > 0 ? roundMoney(Math.max(0, configuredLimit - alloc)) : 0,
      };
    } else if (level === 'TERRITORY') {
      const dlrs = await this.prisma.dealer.findMany({
        where: { companyId, territoryId: entityId, status: 'ACTIVE' },
        select: { creditLimit: true },
      });
      const alloc = roundMoney(dlrs.reduce((s, d) => s + Number(d.creditLimit || 0), 0));
      childrenContext = {
        childLevel: 'DEALER',
        childCount: dlrs.length,
        totalAllocatedToChildren: alloc,
        remainingToAllocate: configuredLimit > 0 ? roundMoney(Math.max(0, configuredLimit - alloc)) : 0,
      };
    } else if (level === 'SALES_OFFICER') {
      const dlrs = await this.prisma.dealer.findMany({
        where: {
          companyId,
          status: 'ACTIVE',
          OR: [{ assignedFieldOfficerId: entityId }, { officerAssignments: { some: { userId: entityId } } }],
        },
        select: { creditLimit: true },
      });
      const alloc = roundMoney(dlrs.reduce((s, d) => s + Number(d.creditLimit || 0), 0));
      childrenContext = {
        childLevel: 'DEALER',
        childCount: dlrs.length,
        totalAllocatedToChildren: alloc,
        remainingToAllocate: configuredLimit > 0 ? roundMoney(Math.max(0, configuredLimit - alloc)) : 0,
      };
    }

    return {
      entity: {
        id: verified.id,
        level,
        name: verified.name,
        code: verified.code || null,
        hierarchyPath: verified.hierarchyPath,
        regionId: verified.regionId || null,
        zoneId: verified.zoneId || null,
        territoryId: verified.territoryId || null,
      },
      configured: {
        id: activeRec?.id || null,
        creditLimit: configuredLimit,
        isExplicit: Boolean(activeRec),
        effectiveLimit: effectiveConfig.limit,
        creditControlMode: activeRec?.creditControlMode || effectiveConfig.creditControlMode || 'BOTH',
        maxCreditPercentage,
        nearLimitThresholdPercent: threshold,
        status: activeRec?.status || (configuredLimit > 0 ? 'ACTIVE' : 'UNCONFIGURED'),
        effectiveFrom: activeRec?.effectiveFrom?.toISOString() || null,
        effectiveTo: activeRec?.effectiveTo?.toISOString() || null,
        approvalAuthority: activeRec?.approvalAuthority || null,
        notes: activeRec?.notes || null,
        lastUpdatedAt: activeRec?.updatedAt?.toISOString() || activeRec?.createdAt?.toISOString() || null,
        updatedByName: activeRec?.createdById ? actorMap.get(activeRec.createdById) || 'System' : null,
      },
      financials: {
        outstandingBalance: utilizedCredit,
        utilizedCredit,
        availableCredit,
        utilizationPercent,
        creditStatus,
        netSales: roundMoney(netSales),
        creditPercentage,
        maxAllowedCreditByPercentage,
      },
      parentContext,
      childrenContext,
      history: historyRows.map((h) => ({
        id: h.id,
        creditLimit: Number(h.creditLimit),
        creditControlMode: h.creditControlMode,
        nearLimitThresholdPercent: Number(h.nearLimitThresholdPercent),
        maxCreditPercentage: Number(h.maxCreditPercentage || 20),
        status: h.status,
        effectiveFrom: h.effectiveFrom.toISOString(),
        effectiveTo: h.effectiveTo?.toISOString() || null,
        approvalAuthority: h.approvalAuthority || null,
        notes: h.notes || null,
        updatedByName: h.createdById ? actorMap.get(h.createdById) || 'System' : 'System',
        updatedAt: h.updatedAt.toISOString(),
      })),
    };
  }

  /**
   * List configured credit limits with hierarchy paths, live utilization, and audit attribution
   */
  async getCreditLimits(companyId: string, level?: CreditLevel) {
    const where: any = { companyId, status: { in: ['ACTIVE', 'SUSPENDED'] } };
    if (level) where.level = level;

    const limits = await this.prisma.creditLimit.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
    });

    const actorIds = Array.from(new Set(limits.map((l) => l.createdById).filter(Boolean) as string[]));
    const actors = actorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, firstName: true, lastName: true, email: true },
        })
      : [];
    const actorMap = new Map<string, string>();
    actors.forEach((a) => actorMap.set(a.id, `${a.firstName} ${a.lastName}`.trim() || a.email));

    const resolved = await Promise.all(
      limits.map(async (l) => {
        let entityName = l.entityId;
        let hierarchyPath = '';
        let regionId: string | null = null;
        let zoneId: string | null = null;
        let territoryId: string | null = null;

        if (l.level === 'DEALER') {
          const d = await this.prisma.dealer.findUnique({
            where: { id: l.entityId },
            include: { territory: { include: { zone: { include: { region: { select: { id: true, name: true } } } } } } },
          });
          if (d) {
            entityName = stripInternalEntityCode(d.name) || d.name;
            territoryId = d.territoryId || null;
            zoneId = d.territory?.zoneId || null;
            regionId = d.territory?.zone?.regionId || null;
            hierarchyPath = [
              stripInternalEntityCode(d.territory?.zone?.region?.name || ''),
              stripInternalEntityCode(d.territory?.zone?.name || ''),
              stripInternalEntityCode(d.territory?.name || ''),
            ]
              .filter(Boolean)
              .join(' → ');
          }
        } else if (l.level === 'SALES_OFFICER') {
          const u = await this.prisma.user.findUnique({
            where: { id: l.entityId },
            include: {
              marketAssignments: {
                where: { companyId, status: 'ACTIVE' },
                include: { region: { select: { id: true, name: true } }, zone: { select: { id: true, name: true } }, territory: { select: { id: true, name: true } } },
              },
            },
          });
          if (u) {
            entityName = stripInternalEntityCode(`${u.firstName} ${u.lastName}`.trim()) || u.email;
            regionId = u.marketAssignments[0]?.regionId || null;
            zoneId = u.marketAssignments[0]?.zoneId || null;
            territoryId = u.marketAssignments[0]?.territoryId || null;
            const zNames = Array.from(new Set(u.marketAssignments.map((m) => stripInternalEntityCode(m.zone?.name || '')).filter(Boolean)));
            const tNames = Array.from(new Set(u.marketAssignments.map((m) => stripInternalEntityCode(m.territory?.name || '')).filter(Boolean)));
            hierarchyPath = [zNames.join(', '), tNames.join(', ')].filter(Boolean).join(' • ');
          }
        } else if (l.level === 'TERRITORY') {
          const t = await this.prisma.territory.findUnique({
            where: { id: l.entityId },
            include: { zone: { include: { region: { select: { id: true, name: true } } } } },
          });
          if (t) {
            entityName = stripInternalEntityCode(t.name) || t.name;
            territoryId = t.id;
            zoneId = t.zoneId;
            regionId = t.zone?.regionId || null;
            hierarchyPath = [
              stripInternalEntityCode(t.zone?.region?.name || ''),
              stripInternalEntityCode(t.zone?.name || ''),
            ]
              .filter(Boolean)
              .join(' → ');
          }
        } else if (l.level === 'ZONE') {
          const z = await this.prisma.zone.findUnique({
            where: { id: l.entityId },
            include: { region: { select: { id: true, name: true } } },
          });
          if (z) {
            entityName = stripInternalEntityCode(z.name) || z.name;
            zoneId = z.id;
            regionId = z.regionId;
            hierarchyPath = stripInternalEntityCode(z.region?.name || '') || '';
          }
        } else if (l.level === 'REGION') {
          const r = await this.prisma.region.findUnique({ where: { id: l.entityId }, select: { id: true, name: true } });
          if (r) {
            entityName = stripInternalEntityCode(r.name) || r.name;
            regionId = r.id;
          }
        } else if (l.level === 'COMPANY') {
          const c = await this.prisma.company.findUnique({ where: { id: l.entityId }, select: { name: true } });
          if (c) entityName = c.name;
        }

        const exposure = await this.calculateCreditExposure(l.level as CreditLevel, l.entityId, companyId);
        const limitNum = Number(l.creditLimit || 0);
        const available = limitNum > 0 ? roundMoney(Math.max(0, limitNum - exposure)) : 0;
        const utilization = limitNum > 0 ? Math.round((exposure / limitNum) * 10000) / 100 : 0;

        return {
          ...l,
          creditLimit: limitNum,
          nearLimitThresholdPercent: Number(l.nearLimitThresholdPercent || 85),
          maxCreditPercentage: Number(l.maxCreditPercentage || 20),
          entityName,
          hierarchyPath,
          regionId,
          zoneId,
          territoryId,
          outstandingBalance: exposure,
          availableCredit: available,
          utilizationPercent: utilization,
          updatedByName: l.createdById ? actorMap.get(l.createdById) || 'System' : 'System',
        };
      }),
    );

    return resolved;
  }

  /**
   * Request a credit override for a blocked sales order
   */
  async createOverrideRequest(dto: CreateCreditOverrideDto, actor: AuthUser) {
    const order = await this.prisma.salesOrder.findUnique({
      where: { id: dto.salesOrderId },
      include: { dealer: true },
    });

    if (!order) throw new NotFoundException('Sales Order not found');

    const limitConfig = await this.getEffectiveLimit(actor.companyId, dto.level, dto.entityId);
    const exposure = await this.calculateCreditExposure(dto.level, dto.entityId, actor.companyId);
    const orderAmount = Number(order.totalAmount);
    const projectedExposure = exposure + orderAmount;
    const exceededAmount = Math.max(0, projectedExposure - limitConfig.limit);

    const override = await this.prisma.creditOverrideRequest.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        companyId: actor.companyId,
        salesOrderId: dto.salesOrderId,
        level: dto.level,
        entityId: dto.entityId,
        entityName: dto.entityName,
        currentLimit: limitConfig.limit,
        currentExposure: exposure,
        orderAmount,
        projectedExposure,
        exceededAmount,
        requestedById: actor.id,
        reason: dto.reason,
        status: 'PENDING',
      },
    });

    // Mark sales order as PENDING_APPROVAL / CREDIT_HOLD
    await this.prisma.salesOrder.update({
      where: { id: dto.salesOrderId },
      data: {
        status: 'PENDING',
        rejectionReason: `Pending Credit Override Approval: ${dto.reason}`,
      },
    });

    this.logger.log(`Credit override requested for Order ${order.orderNumber} by ${actor.email}`);
    return override;
  }

  /**
   * Approve a credit override request
   */
  async approveOverrideRequest(id: string, actor: AuthUser) {
    const request = await this.prisma.creditOverrideRequest.findUnique({
      where: { id },
      include: { salesOrder: true },
    });

    if (!request) throw new NotFoundException('Credit override request not found');
    if (request.status !== 'PENDING') {
      throw new BadRequestException(`Request is already ${request.status}`);
    }

    const updated = await this.prisma.creditOverrideRequest.update({
      where: { id },
      data: {
        status: 'APPROVED',
        approvedById: actor.id,
        approvedAt: new Date(),
      },
    });

    // Release CREDIT_HOLD into the required two-stage approval queue without skipping stages
    if (request.salesOrder?.status === 'CREDIT_HOLD') {
      const needsRmStage = Boolean(request.salesOrder.businessManagerId && !request.salesOrder.rmApprovedById);
      const nextStatus = needsRmStage ? 'PENDING_RM_APPROVAL' : 'PENDING_ADMIN_APPROVAL';
      const nextStage = needsRmStage ? 'PENDING_RM' : 'PENDING_ADMIN';
      await this.prisma.salesOrder.update({
        where: { id: request.salesOrderId },
        data: {
          status: nextStatus,
          approvalStage: nextStage,
          rejectionReason: null,
        },
      });
    }

    this.logger.log(`Credit override approved for Order ${request.salesOrder?.orderNumber} by ${actor.email}`);
    return updated;
  }

  /**
   * Reject a credit override request
   */
  async rejectOverrideRequest(id: string, reason: string, actor: AuthUser) {
    const request = await this.prisma.creditOverrideRequest.findUnique({
      where: { id },
    });

    if (!request) throw new NotFoundException('Credit override request not found');

    const updated = await this.prisma.creditOverrideRequest.update({
      where: { id },
      data: {
        status: 'REJECTED',
        approvedById: actor.id,
        approvedAt: new Date(),
        rejectionReason: reason,
      },
    });

    // Update sales order to REJECTED / CREDIT_HOLD
    await this.prisma.salesOrder.update({
      where: { id: request.salesOrderId },
      data: {
        status: 'REJECTED',
        rejectionReason: `Credit override rejected: ${reason}`,
      },
    });

    return updated;
  }

  /**
   * List credit override requests
   */
  async getOverrideRequests(companyId: string, status?: string) {
    const where: any = { companyId };
    if (status) where.status = status;

    return this.prisma.creditOverrideRequest.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  /**
   * Full Credit Control Dashboard with Hierarchical Breakdown
   */
  async getCreditDashboard(companyId: string) {
    const dealers = await this.prisma.dealer.findMany({
      where: { companyId, status: 'ACTIVE' },
      include: {
        territory: {
          include: {
            zone: {
              include: {
                region: true,
              },
            },
          },
        },
        assignedOfficer: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
    });

    let totalLimit = 0;
    let totalExposure = 0;
    let creditHoldCount = 0;
    let nearLimitCount = 0;

    const dealerSummaries = await Promise.all(
      dealers.map(async (d) => {
        const exposure = Math.max(0, Number(d.currentBalance || 0));
        const limitConfig = await this.getEffectiveLimit(companyId, 'DEALER', d.id);
        const limit = limitConfig.limit;
        const available = limit > 0 ? Math.max(0, limit - exposure) : 0;
        const utilization = limit > 0 ? Math.round((exposure / limit) * 10000) / 100 : 0;

        totalLimit += limit;
        totalExposure += exposure;

        let status: CreditStatus = 'WITHIN_LIMIT';
        if (limit > 0) {
          if (exposure >= limit) {
            status = 'CREDIT_HOLD';
            creditHoldCount++;
          } else if (utilization >= limitConfig.threshold) {
            status = 'NEAR_LIMIT';
            nearLimitCount++;
          }
        }

        return {
          id: d.id,
          name: stripInternalEntityCode(d.name) || d.name,
          code: d.code,
          officerName: d.assignedOfficer ? `${d.assignedOfficer.firstName} ${d.assignedOfficer.lastName}` : 'Direct',
          territoryId: d.territoryId || null,
          zoneId: d.territory?.zoneId || null,
          regionId: d.territory?.zone?.regionId || null,
          territoryName: stripInternalEntityCode(d.territory?.name || 'Unassigned') || 'Unassigned',
          zoneName: stripInternalEntityCode(d.territory?.zone?.name || 'Unassigned') || 'Unassigned',
          regionName: stripInternalEntityCode(d.territory?.zone?.region?.name || 'Unassigned') || 'Unassigned',
          limit,
          exposure,
          available,
          utilization,
          status,
        };
      }),
    );

    const availableCredit = Math.max(0, totalLimit - totalExposure);
    const overallUtilization = totalLimit > 0 ? Math.round((totalExposure / totalLimit) * 10000) / 100 : 0;

    const summary = {
      totalCreditLimit: Math.round(totalLimit * 100) / 100,
      totalCreditExposure: Math.round(totalExposure * 100) / 100,
      availableCredit: Math.round(availableCredit * 100) / 100,
      utilizationPercent: overallUtilization,
      creditHoldAccountsCount: creditHoldCount,
      nearLimitCount,
      totalDealers: dealers.length,
    };

    return {
      kpis: {
        totalLimit: Math.round(totalLimit * 100) / 100,
        totalExposure: Math.round(totalExposure * 100) / 100,
        availableCredit: Math.round(availableCredit * 100) / 100,
        overallUtilization,
        creditHoldCount,
        nearLimitCount,
        totalDealers: dealers.length,
      },
      summary,
      dealers: dealerSummaries,
    };
  }

  /**
   * Set or update a sales target (completely separate from credit limits)
   */
  async setSalesTarget(dto: {
    level: CreditLevel;
    entityId: string;
    periodYear: number;
    periodMonth: number;
    targetAmount: number;
    targetQuantity?: number;
    targetType?: string;
    notes?: string;
  }, actor: AuthUser) {
    const companyId = actor.companyId;
    const organizationId = actor.organizationId;

    return this.prisma.salesTarget.upsert({
      where: {
        companyId_level_entityId_periodYear_periodMonth: {
          companyId,
          level: dto.level,
          entityId: dto.entityId,
          periodYear: dto.periodYear,
          periodMonth: dto.periodMonth,
        },
      },
      update: {
        targetAmount: dto.targetAmount,
        targetQuantity: dto.targetQuantity || 0,
        targetType: dto.targetType || 'REVENUE',
        notes: dto.notes ?? null,
      },
      create: {
        id: uuidv7(),
        organizationId,
        companyId,
        level: dto.level,
        entityId: dto.entityId,
        periodYear: dto.periodYear,
        periodMonth: dto.periodMonth,
        targetAmount: dto.targetAmount,
        targetQuantity: dto.targetQuantity || 0,
        targetType: dto.targetType || 'REVENUE',
        notes: dto.notes ?? null,
        createdById: actor.id,
      },
    });
  }

  /**
   * Get sales targets
   */
  async getSalesTargets(companyId: string, year?: number, month?: number) {
    const where: any = { companyId };
    if (year) where.periodYear = year;
    if (month) where.periodMonth = month;

    return this.prisma.salesTarget.findMany({
      where,
      orderBy: [{ periodYear: 'desc' }, { periodMonth: 'desc' }],
    });
  }

  /**
   * Percentage-Based Credit Performance Report (Additional Requirement)
   * Drilldown: Company -> Region -> Zone -> Territory -> Sales Officer -> Dealer
   */
  async getPercentageCreditReport(params: {
    companyId: string;
    regionId?: string;
    zoneId?: string;
    territoryId?: string;
    salesOfficerId?: string;
    dealerId?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const { companyId } = params;

    // 1. Fetch dealers matching filters
    const dealerWhere: any = { companyId, status: 'ACTIVE' };
    if (params.dealerId) dealerWhere.id = params.dealerId;
    if (params.salesOfficerId) dealerWhere.assignedFieldOfficerId = params.salesOfficerId;
    if (params.territoryId) dealerWhere.territoryId = params.territoryId;

    const dealers = await this.prisma.dealer.findMany({
      where: dealerWhere,
      include: {
        territory: {
          include: {
            zone: {
              include: {
                region: true,
              },
            },
          },
        },
        assignedOfficer: {
          select: { id: true, firstName: true, lastName: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    const dateFilter: any = {};
    if (params.startDate) dateFilter.gte = new Date(params.startDate);
    if (params.endDate) dateFilter.lte = new Date(params.endDate);

    // Authoritative dealer collections in scope (Cash/Bank + eligible PR cash minus PR expenses, zero double-counting)
    const collectionData = await this.collectionMetrics.getDealerCollections({
      companyId,
      dealerIds: dealers.map((d) => d.id),
      startDate: params.startDate ? new Date(params.startDate) : undefined,
      endDate: params.endDate ? new Date(params.endDate) : undefined,
    });

    const reportItems = await Promise.all(
      dealers.map(async (d) => {
        const exposure = Math.max(0, Number(d.currentBalance || 0));
        const limitConfig = await this.getEffectiveLimit(companyId, 'DEALER', d.id);
        const maxCreditPercent = limitConfig.maxCreditPercentage || 20.0;

        // Sales for this dealer (includes normal & historical financially posted documents, excludes reversed)
        const activeFinancialFilter = {
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
          ],
        };
        const salesWhere: any = {
          companyId,
          dealerId: d.id,
          ...activeFinancialFilter,
          isDeliveryChallan: { not: true },
          ...(params.startDate || params.endDate ? { invoiceDate: dateFilter } : {}),
        };
        const invoices = await this.prisma.salesInvoice.findMany({
          where: salesWhere,
          select: { id: true, netAmount: true },
        });
        const grossSales = invoices.reduce((sum, inv) => sum + Number(inv.netAmount || 0), 0);

        let returnsTotal = 0;
        const returns = await this.prisma.salesReturn.findMany({
          where: {
            companyId,
            dealerId: d.id,
            ...activeFinancialFilter,
            ...(params.startDate || params.endDate ? { returnDate: dateFilter } : {}),
          },
          select: { netAmount: true },
        });
        returnsTotal = returns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);
        const netSales = roundMoney(grossSales - returnsTotal);

        // Authoritative Collections for this dealer
        const collections = roundMoney(collectionData.byDealerId.get(d.id) || 0);
        const collectionPercent = computeCollectionPercent(collections, netSales);

        // Credit percentage calculation
        let creditPercentage = 0;
        let status = 'WITHIN_LIMIT';
        const maxAllowedCredit = Math.round(Math.max(0, netSales) * (maxCreditPercent / 100) * 100) / 100;
        const availableCredit = Math.max(0, maxAllowedCredit - exposure);

        if (netSales <= 0) {
          creditPercentage = 0;
          status = exposure > 0 ? 'CREDIT_LOCK' : 'WITHIN_LIMIT';
        } else {
          creditPercentage = Math.round((exposure / netSales) * 10000) / 100;
          if (creditPercentage > maxCreditPercent) {
            status = 'CREDIT_LOCK';
          } else if (creditPercentage === maxCreditPercent) {
            status = 'LIMIT_REACHED';
          } else if (creditPercentage >= maxCreditPercent * 0.85) {
            status = 'NEAR_LIMIT';
          } else {
            status = 'WITHIN_LIMIT';
          }
        }

        return {
          id: d.id,
          dealerName: stripInternalEntityCode(d.name) || d.name,
          dealerCode: d.code,
          city: d.city || '',
          address: d.address || '',
          officerId: d.assignedOfficer?.id || null,
          officerName: d.assignedOfficer ? `${d.assignedOfficer.firstName} ${d.assignedOfficer.lastName}` : 'Unassigned',
          territoryId: d.territoryId,
          territoryName: stripInternalEntityCode(d.territory?.name || 'Unassigned') || 'Unassigned',
          zoneId: d.territory?.zoneId,
          zoneName: stripInternalEntityCode(d.territory?.zone?.name || 'Unassigned') || 'Unassigned',
          regionId: d.territory?.zone?.regionId,
          regionName: stripInternalEntityCode(d.territory?.zone?.region?.name || 'Unassigned') || 'Unassigned',
          netSales,
          collections,
          collectionPercent,
          outstandingCredit: roundMoney(exposure),
          creditPercentage,
          maxCreditPercentage: maxCreditPercent,
          maxAllowedCredit,
          availableCredit: roundMoney(availableCredit),
          status,
        };
      }),
    );

    // Apply region/zone filters if provided
    let filtered = reportItems;
    if (params.regionId) filtered = filtered.filter((r) => r.regionId === params.regionId);
    if (params.zoneId) filtered = filtered.filter((r) => r.zoneId === params.zoneId);

    const totalSales = filtered.reduce((s, i) => s + i.netSales, 0);
    const totalCollections = filtered.reduce((s, i) => s + i.collections, 0);
    const totalOutstanding = filtered.reduce((s, i) => s + i.outstandingCredit, 0);
    const overallCreditPercentage = totalSales > 0 ? Math.round((totalOutstanding / totalSales) * 10000) / 100 : 0;
    const overallCollectionPercent = computeCollectionPercent(totalCollections, totalSales);
    const creditLockCount = filtered.filter((i) => i.status === 'CREDIT_LOCK').length;
    const nearLimitCount = filtered.filter((i) => i.status === 'NEAR_LIMIT' || i.status === 'LIMIT_REACHED').length;

    return {
      summary: {
        totalDealers: filtered.length,
        totalSales: roundMoney(totalSales),
        totalCollections: roundMoney(totalCollections),
        collectionPercent: overallCollectionPercent,
        totalOutstanding: roundMoney(totalOutstanding),
        overallCreditPercentage,
        defaultMaxCreditPercentage: 20.0,
        creditLockCount,
        nearLimitCount,
      },
      items: filtered,
    };
  }
}
