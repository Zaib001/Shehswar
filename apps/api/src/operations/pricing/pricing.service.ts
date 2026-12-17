/**
 * SHEHSWAR ONE360 - Flexible Pricing, Dynamic Rate Lists & Commercial Schemes Service
 *
 * Implements:
 * 1. Dynamic Database-driven Rate Lists with Versioning (RateList -> RateListVersion -> RateListItem)
 * 2. Unlimited Commercial Schemes & Phases (Cash Discount, Advance Booking, Package, Special Rate, Net Rate, etc.)
 * 3. Additive & Sequential Discount Component Calculations
 * 4. Package Schemes (e.g. 10+1 Free, 100+5 Free) with paid/free quantities
 * 5. Strict Separation of Rate List, Pricing Scheme, and Payment Term
 * 6. Role-Based Pricing Authority Limits & Approval Enforcement
 * 7. Centralized, Server-Authoritative Price Resolution Engine (resolvePrice)
 * 8. Automatic Active Finished Products Loader
 */
import { Injectable, NotFoundException, BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { uuidv7 } from '@shehswar/shared';
import {
  AuthUser,
  CreateRateListDto,
  UpdateRateListDto,
  CreateRateListVersionDto,
  CreatePricingSchemeDto,
  UpdatePricingSchemeDto,
  UpdatePricingAuthorityLimitDto,
  ResolvePriceDto,
  ResolvedPriceResult,
} from '@shehswar/types';

export interface UpsertRateListDto {
  finishedProductId: string;
  phase: 'CASH' | 'SEASONAL' | 'ADVANCE_BOOKING' | 'VD' | 'NET_RATE';
  baseRate: number;
  cashDiscountPercent?: number;
  minAllowedRate?: number;
  effectiveDate?: string;
  isActive?: boolean;
}

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);

  constructor(private readonly prisma: PrismaService) { }

  /**
   * Helper to resolve all valid company IDs for the current company context.
   *
   * Isolation rules:
   * - PARENT company (isParent=true): can see its own records + ALL child company records.
   * - CHILD company: can ONLY see its own records. Never the parent or sibling companies.
   *   (Enforced here AND by DataScopeGuard.)
   */
  private async resolveAllowedCompanyIds(companyId?: string): Promise<string[]> {
    if (!companyId || companyId === 'ALL') return [];
    try {
      const comp = await this.prisma.company.findUnique({
        where: { id: companyId },
        include: { childCompanies: { select: { id: true } } },
      });
      if (!comp) return [companyId];

      const ids = [comp.id];
      // Parent company can see all child companies' data
      if (comp.isParent && comp.childCompanies && comp.childCompanies.length > 0) {
        ids.push(...comp.childCompanies.map((c) => c.id));
      }
      // Child companies are strictly isolated — do NOT add parentCompanyId here.
      // Adding parentCompanyId would cause child companies to see parent rate lists / products.
      return Array.from(new Set(ids));
    } catch {
      return [companyId];
    }
  }

  // ============================================================
  // 1. PRICING AUTHORITY LIMITS (ROLE-BASED GOVERNANCE)
  // ============================================================

  /**
   * Ensure default role-based pricing authority limits exist for company
   */
  async ensureDefaultAuthorityLimits(organizationId: string, companyId: string) {
    const count = await this.prisma.pricingAuthorityLimit.count({
      where: { companyId },
    });

    if (count === 0) {
      let resolvedOrgId = organizationId;
      if (!resolvedOrgId) {
        const comp = await this.prisma.company.findUnique({
          where: { id: companyId },
          select: { organizationId: true },
        });
        resolvedOrgId = comp?.organizationId || '';
      }
      if (!resolvedOrgId) return;

      const defaults = [
        { roleCode: 'SALES_OFFICER', maxDiscountPct: 5.0, canSetNetRate: false, canApplySpecialRate: false, canApproveOwnOverride: false, requiresApproval: true },
        { roleCode: 'AREA_MANAGER', maxDiscountPct: 15.0, canSetNetRate: false, canApplySpecialRate: true, canApproveOwnOverride: false, requiresApproval: true },
        { roleCode: 'BUSINESS_MANAGER', maxDiscountPct: 25.0, canSetNetRate: true, canApplySpecialRate: true, canApproveOwnOverride: true, requiresApproval: false },
        { roleCode: 'ADMIN', maxDiscountPct: 100.0, canSetNetRate: true, canApplySpecialRate: true, canApproveOwnOverride: true, requiresApproval: false },
      ];

      for (const def of defaults) {
        try {
          await this.prisma.pricingAuthorityLimit.create({
            data: {
              id: uuidv7(),
              organizationId: resolvedOrgId,
              companyId,
              roleCode: def.roleCode,
              maxDiscountPct: def.maxDiscountPct,
              canSetNetRate: def.canSetNetRate,
              canApplySpecialRate: def.canApplySpecialRate,
              canApproveOwnOverride: def.canApproveOwnOverride,
              requiresApproval: def.requiresApproval,
              companyScope: 'COMPANY',
              status: 'ACTIVE',
            },
          });
        } catch {
          // Concurrent request already seeded this company's default authority limit
        }
      }
    }
  }

  /**
   * Retrieve all pricing authority limits for a company
   */
  async getAuthorityLimits(organizationId: string, companyId: string) {
    await this.ensureDefaultAuthorityLimits(organizationId, companyId);
    return this.prisma.pricingAuthorityLimit.findMany({
      where: { companyId },
      orderBy: { maxDiscountPct: 'asc' },
    });
  }

  /**
   * Update or create authority limit for a specific role
   */
  async updateAuthorityLimit(dto: UpdatePricingAuthorityLimitDto, actor: AuthUser) {
    const companyId = actor.companyId;
    const organizationId = actor.organizationId;

    const existing = await this.prisma.pricingAuthorityLimit.findFirst({
      where: { companyId, roleCode: dto.roleCode },
    });

    if (existing) {
      return this.prisma.pricingAuthorityLimit.update({
        where: { id: existing.id },
        data: {
          maxDiscountPct: dto.maxDiscountPct,
          canSetNetRate: dto.canSetNetRate ?? existing.canSetNetRate,
          canApplySpecialRate: dto.canApplySpecialRate ?? existing.canApplySpecialRate,
          canApproveOwnOverride: dto.canApproveOwnOverride ?? existing.canApproveOwnOverride,
          requiresApproval: dto.requiresApproval ?? existing.requiresApproval,
          companyScope: dto.companyScope ?? existing.companyScope,
          status: dto.status ?? existing.status,
        },
      });
    }

    return this.prisma.pricingAuthorityLimit.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId,
        roleCode: dto.roleCode,
        maxDiscountPct: dto.maxDiscountPct,
        canSetNetRate: dto.canSetNetRate ?? false,
        canApplySpecialRate: dto.canApplySpecialRate ?? false,
        canApproveOwnOverride: dto.canApproveOwnOverride ?? false,
        requiresApproval: dto.requiresApproval ?? true,
        companyScope: dto.companyScope ?? 'COMPANY',
        status: dto.status ?? 'ACTIVE',
      },
    });
  }

  // ============================================================
  // 1.5. SCHEME TYPE MASTER (REQUIREMENTS 2, 4, 25)
  // ============================================================

  /**
   * Ensure predefined initial Scheme Types exist: CA, ABC, SR, NNR
   */
  async ensureDefaultSchemeTypes(organizationId: string, companyId?: string) {
    const predefined = [
      { code: 'CA', name: 'Cash Advance', defaultShortCode: 'CA', description: 'Immediate cash advance scheme with cash discount commercial benefit' },
      { code: 'ABC', name: 'Advance Booking', defaultShortCode: 'ABC', description: 'Advance booking campaign with cash discount and booking benefit' },
      { code: 'SR', name: 'Seasonal Scheme', defaultShortCode: 'SR', description: 'Seasonal promotional scheme with product-wise seasonal rates' },
      { code: 'NNR', name: 'Net Net Rate', defaultShortCode: 'NNR', description: 'Dealer net net rate list with direct commercial net rates' },
    ];

    for (const item of predefined) {
      const existing = await this.prisma.schemeType.findFirst({
        where: { organizationId, code: item.code },
      });
      if (!existing) {
        await this.prisma.schemeType.create({
          data: {
            id: uuidv7(),
            organizationId,
            companyId: companyId || null,
            code: item.code,
            name: item.name,
            defaultShortCode: item.defaultShortCode,
            description: item.description,
            isPredefined: true,
            isActive: true,
            status: 'ACTIVE',
          },
        });
      } else if (!existing.defaultShortCode) {
        await this.prisma.schemeType.update({
          where: { id: existing.id },
          data: { defaultShortCode: item.defaultShortCode },
        });
      }
    }
  }

  /**
   * Ensure default Payment Types exist for the organization (CASH, CREDIT)
   */
  async ensureDefaultPaymentTypes(organizationId: string, companyId?: string) {
    const predefined = [
      { code: 'CASH', name: 'Cash', description: 'Cash / immediate payment terms' },
      { code: 'CREDIT', name: 'Credit', description: 'Credit terms for commercial bookings' },
    ];

    for (const item of predefined) {
      const existing = await this.prisma.schemePaymentType.findFirst({
        where: { organizationId, code: item.code },
      });
      if (!existing) {
        await this.prisma.schemePaymentType.create({
          data: {
            id: uuidv7(),
            organizationId,
            companyId: companyId || null,
            code: item.code,
            name: item.name,
            description: item.description,
            isPredefined: true,
            isActive: true,
            status: 'ACTIVE',
          },
        });
      }
    }
  }

  /**
   * List all active Payment Types (predefined + custom user-created)
   */
  async getSchemePaymentTypes(organizationId: string, companyId?: string) {
    await this.ensureDefaultPaymentTypes(organizationId, companyId);
    return this.prisma.schemePaymentType.findMany({
      where: { organizationId, isActive: true },
      orderBy: [{ isPredefined: 'desc' }, { name: 'asc' }],
    });
  }

  /**
   * Create new Payment Type dynamically (Requirements 15, 16, 17, 18)
   */
  async createSchemePaymentType(
    dto: { code: string; name: string; description?: string; status?: string },
    actor: AuthUser,
  ) {
    const code = (dto.code || dto.name).trim().toUpperCase().replace(/\s+/g, '_');
    const existing = await this.prisma.schemePaymentType.findFirst({
      where: { organizationId: actor.organizationId, code },
    });
    if (existing) {
      throw new BadRequestException(`Payment type with code '${code}' already exists`);
    }

    return this.prisma.schemePaymentType.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        companyId: actor.companyId,
        code,
        name: dto.name.trim(),
        description: dto.description || null,
        status: dto.status || 'ACTIVE',
        isPredefined: false,
        isActive: true,
      },
    });
  }

  /**
   * List all active Scheme Types (predefined + custom user-created)
   */
  async getSchemeTypes(organizationId: string, companyId?: string) {
    await this.ensureDefaultSchemeTypes(organizationId, companyId);
    return this.prisma.schemeType.findMany({
      where: { organizationId, isActive: true },
      orderBy: [{ isPredefined: 'desc' }, { code: 'asc' }],
    });
  }

  /**
   * Create new Scheme Type (Requirement 2 & 25: allows admins to add scheme types later without code changes)
   */
  async createSchemeType(
    dto: { code: string; name: string; defaultShortCode?: string; description?: string; status?: string },
    actor: AuthUser,
  ) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.prisma.schemeType.findFirst({
      where: { organizationId: actor.organizationId, code },
    });
    if (existing) {
      throw new BadRequestException(`Scheme type with code '${code}' already exists`);
    }

    return this.prisma.schemeType.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        companyId: actor.companyId,
        code,
        name: dto.name.trim(),
        defaultShortCode: dto.defaultShortCode?.trim() || code,
        description: dto.description || null,
        status: dto.status || 'ACTIVE',
        isPredefined: false,
        isActive: true,
      },
    });
  }

  // ============================================================
  // 2. ACTIVE PRODUCTS AUTO-POPULATOR (REQUIREMENTS 7, 8, 9)
  // ============================================================

  /**
   * Fetch all active sellable Finished Products from real database for rate list initialization
   * STRICT: ONLY Finished Products; NO raw materials, packing materials, bottles, cartons, wastage.
   */
  async getActiveFinishedProductsForRateList(companyId: string) {
    const where: any = {
      status: 'ACTIVE',
      deletedAt: null,
    };
    if (companyId && companyId !== 'ALL') {
      where.companyId = companyId;
    }
    const products = await this.prisma.finishedProduct.findMany({
      where,
      select: {
        id: true,
        companyId: true,
        productCode: true,
        productName: true,
        mType: true,
        productType: true,
        fertilizerType: true,
        productForm: true,
        bagWeight: true,
        defaultSellingPrice: true,
        standardCost: true,
        packSizeId: true,
        packingQuantity: true,
        packingUnit: true,
        category: { select: { id: true, code: true, name: true } },
        packSize: { select: { id: true, code: true, name: true } },
        packagingMaterial: { select: { id: true, materialCode: true, materialName: true } },
        salesUom: { select: { id: true, code: true, name: true } },
        baseUom: { select: { id: true, code: true, name: true } },
        batches: {
          select: {
            id: true,
            batchNumber: true,
            manufacturingDate: true,
            expiryDate: true,
            availableQuantity: true,
            isActive: true,
            status: true,
          },
          orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
        },
      },
      orderBy: [{ mType: 'asc' }, { productName: 'asc' }],
    });

    const now = new Date();

    return products.map((p) => {
      const basePrice = Number(p.defaultSellingPrice || p.standardCost || 0);
      const packagingText = p.packagingMaterial?.materialName
        ? p.packagingMaterial.materialName
        : p.packingQuantity && p.packingUnit
          ? `${p.packingQuantity} ${p.packingUnit} Pack`
          : 'Standard Packaging';
      const packSizeText = p.packSize?.name
        ? p.packSize.name
        : p.packingQuantity
          ? `${p.packingQuantity} ${p.packingUnit || ''}`.trim()
          : 'Standard';
      const unitText = p.salesUom?.code || p.packingUnit || 'Unit';
      const categoryName =
        (p.mType && p.mType.trim()) ||
        (p.category?.name && p.category.name.trim() && p.category.name.trim() !== 'Finished Goods'
          ? p.category.name.trim()
          : '') ||
        (p.productType && p.productType.trim()) ||
        (p.fertilizerType && p.fertilizerType.trim()) ||
        'General Formulation';

      const activeBatch = p.batches?.find((b: any) => b.isActive) || p.batches?.[0] || null;
      const isBatchExpired = activeBatch?.expiryDate ? new Date(activeBatch.expiryDate) < now : false;

      return {
        finishedProductId: p.id,
        companyId: p.companyId,
        productCode: p.productCode,
        productName: p.productName,
        category: categoryName,
        mType: p.mType || categoryName,
        batchId: activeBatch?.id || null,
        batchNumber: activeBatch?.batchNumber || null,
        batchManufacturingDate: activeBatch?.manufacturingDate || null,
        batchExpiryDate: activeBatch?.expiryDate || null,
        batchAvailableQuantity: activeBatch ? Number(activeBatch.availableQuantity) : 0,
        isBatchExpired,
        batchesCount: p.batches?.length || 0,
        batches: (p.batches || []).map((b: any) => ({
          ...b,
          availableQuantity: Number(b.availableQuantity),
          isExpired: b.expiryDate ? new Date(b.expiryDate) < now : false,
        })),
        packaging: packagingText,
        packSizeId: p.packSizeId,
        packSize: packSizeText,
        packSizeName: packSizeText,
        unit: unitText,
        baseRate: basePrice,
        baseSellingPrice: basePrice,
        schemeRate: basePrice,
        discountType: 'PERCENTAGE',
        discountValue: 0,
        discountPercent: 0,
        rateType: 'DIRECT',
        fixedNetRate: null,
        minAllowedRate: Math.round(basePrice * 0.8),
        quantityFrom: 1,
        quantityTo: null,
        freeQuantity: 0,
        commercialCondition: null,
        isActive: true,
      };
    });
  }

  // ============================================================
  // 3. DYNAMIC RATE LIST MANAGEMENT (REQUIREMENTS 6, 7, 8, 9, 10, 11, 13, 21, 23)
  // ============================================================

  /**
   * List all Rate Lists with their versions and active items count
   */
  async getRateLists(
    companyId: string,
    filter?: { category?: string; status?: string; isMobileVisible?: boolean; schemeId?: string },
  ) {
    const where: any = {};
    if (companyId && companyId !== 'ALL') {
      where.companyId = companyId;
    }
    if (filter?.category) where.category = filter.category;
    if (filter?.status) {
      where.status = filter.status;
    } else {
      where.status = { not: 'ARCHIVED' };
    }
    if (filter?.schemeId) where.schemeId = filter.schemeId;
    if (filter?.isMobileVisible !== undefined) where.isMobileVisible = filter.isMobileVisible;

    const rateLists = await this.prisma.rateList.findMany({
      where,
      include: {
        scheme: {
          select: {
            id: true,
            code: true,
            shortCode: true,
            name: true,
            schemeType: true,
            schemeTypeCode: true,
            status: true,
            startDate: true,
            endDate: true,
          },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            _count: { select: { items: true } },
            items: {
              include: {
                finishedProduct: {
                  select: {
                    id: true,
                    productCode: true,
                    productName: true,
                    mType: true,
                    productType: true,
                    defaultSellingPrice: true,
                    standardCost: true,
                    category: { select: { name: true } },
                    packagingMaterial: { select: { materialName: true } },
                    packSize: { select: { name: true } },
                    salesUom: { select: { code: true } },
                    packingQuantity: true,
                    packingUnit: true,
                    batches: {
                      select: {
                        id: true,
                        batchNumber: true,
                        manufacturingDate: true,
                        expiryDate: true,
                        availableQuantity: true,
                        isActive: true,
                        status: true,
                      },
                      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
                    },
                  },
                },
                packSize: { select: { id: true, code: true, name: true } },
              },
              orderBy: { finishedProduct: { productName: 'asc' } },
            },
          },
        },
        _count: { select: { salesOrders: true } },
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });

    return rateLists.map((rl) => {
      const activeVersion = rl.versions.find((v) => v.status === 'ACTIVE') || rl.versions[0];
      return {
        ...rl,
        activeVersionNumber: activeVersion?.versionNumber || 1,
        effectiveFrom: activeVersion?.effectiveFrom || rl.createdAt,
        effectiveTo: activeVersion?.effectiveTo || null,
        productCount: activeVersion?._count.items || 0,
        totalVersionsCount: rl.versions.length,
        usageCount: rl._count.salesOrders,
      };
    });
  }

  /**
   * Retrieve single Rate List with full version and item details
   */
  async getRateListById(id: string, companyId?: string) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    let rateList = await this.prisma.rateList.findFirst({
      where: {
        id,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : companyId ? { companyId } : {}),
      },
      include: {
        scheme: {
          include: { schemeTypeRef: true },
        },
        versions: {
          orderBy: { versionNumber: 'desc' },
          include: {
            items: {
              include: {
                finishedProduct: {
                  select: {
                    id: true,
                    productCode: true,
                    productName: true,
                    mType: true,
                    productType: true,
                    defaultSellingPrice: true,
                    standardCost: true,
                    category: { select: { name: true } },
                    packagingMaterial: { select: { materialName: true } },
                    packSize: { select: { name: true } },
                    salesUom: { select: { code: true } },
                    packingQuantity: true,
                    packingUnit: true,
                    batches: {
                      select: {
                        id: true,
                        batchNumber: true,
                        manufacturingDate: true,
                        expiryDate: true,
                        availableQuantity: true,
                        isActive: true,
                        status: true,
                      },
                      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
                    },
                  },
                },
                packSize: { select: { id: true, code: true, name: true } },
              },
              orderBy: { finishedProduct: { productName: 'asc' } },
            },
          },
        },
      },
    });

    if (!rateList) {
      rateList = await this.prisma.rateList.findFirst({
        where: { id },
        include: {
          scheme: {
            include: { schemeTypeRef: true },
          },
          versions: {
            orderBy: { versionNumber: 'desc' },
            include: {
              items: {
                include: {
                  finishedProduct: {
                    select: {
                      id: true,
                      productCode: true,
                      productName: true,
                      mType: true,
                      productType: true,
                      defaultSellingPrice: true,
                      standardCost: true,
                      category: { select: { name: true } },
                      packagingMaterial: { select: { materialName: true } },
                      packSize: { select: { name: true } },
                      salesUom: { select: { code: true } },
                      packingQuantity: true,
                      packingUnit: true,
                      batches: {
                        select: {
                          id: true,
                          batchNumber: true,
                          manufacturingDate: true,
                          expiryDate: true,
                          availableQuantity: true,
                          isActive: true,
                          status: true,
                        },
                        orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
                      },
                    },
                  },
                  packSize: { select: { id: true, code: true, name: true } },
                },
                orderBy: { finishedProduct: { productName: 'asc' } },
              },
            },
          },
        },
      });
    }

    if (!rateList) throw new NotFoundException('Rate list not found');
    return rateList;
  }

  /**
   * Create a new Rate List with Version 1 and items
   * Enforces Duplicate Rate Protection (Requirement 23)
   */
  async createRateList(dto: CreateRateListDto, actor: AuthUser, explicitCompanyId?: string) {
    const organizationId = actor.organizationId;
    const companyId = explicitCompanyId || dto.companyId || actor.companyId;

    // Check unique code
    const existingCode = await this.prisma.rateList.findFirst({
      where: { companyId, code: dto.code.trim().toUpperCase() },
    });
    if (existingCode) {
      throw new BadRequestException(`Rate list with code '${dto.code}' already exists in this company`);
    }

    const defaultTodayStart = new Date();
    defaultTodayStart.setUTCHours(0, 0, 0, 0);
    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : defaultTodayStart;
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;

    let schemeName = dto.schemeName || null;
    let schemeShortCode = dto.schemeShortCode || null;

    // Resolve and validate scheme if provided
    if (dto.schemeId) {
      let scheme = await this.prisma.pricingScheme.findFirst({
        where: { id: dto.schemeId, companyId },
      });
      if (!scheme) {
        scheme = await this.prisma.pricingScheme.findFirst({
          where: { id: dto.schemeId },
        });
      }
      if (scheme) {
        schemeName = scheme.name;
        schemeShortCode = scheme.shortCode || scheme.code;

        // Requirement 23: Duplicate rate protection
        // Prevent conflicting active rates for: Same Scheme + Same Valid Date/Period
        const conflictingRateList = await this.prisma.rateList.findFirst({
          where: {
            companyId,
            schemeId: dto.schemeId,
            status: 'ACTIVE',
            versions: {
              some: {
                status: 'ACTIVE',
                effectiveFrom: { lte: effectiveTo || new Date('2099-12-31') },
                OR: [
                  { effectiveTo: null },
                  { effectiveTo: { gte: effectiveFrom } },
                ],
              },
            },
          },
          include: { versions: { where: { status: 'ACTIVE' }, take: 1 } },
        });

        if (conflictingRateList) {
          throw new BadRequestException(
            `Conflicting active Rate List (${conflictingRateList.code} - ${conflictingRateList.name}) already exists for scheme '${scheme.name}' during this period. To update rates, please create a new version of the existing Rate List.`,
          );
        }
      }
    }

    const createdRateList = await this.prisma.$transaction(async (tx) => {
      const rateList = await tx.rateList.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          code: dto.code.trim().toUpperCase(),
          name: dto.name.trim(),
          description: dto.description || null,
          category: dto.category || 'SEASONAL',
          currency: dto.currency || 'PKR',
          status: 'ACTIVE',
          schemeId: dto.schemeId || null,
          schemeShortCode,
          schemeName,
          isMobileVisible: dto.isMobileVisible ?? true,
          isMobileSelectable: dto.isMobileSelectable ?? true,
          isInternalOnly: dto.isInternalOnly ?? false,
          priority: dto.priority ?? 0,
          createdById: actor.id,
        },
      });

      // Create Version 1
      const version = await tx.rateListVersion.create({
        data: {
          id: uuidv7(),
          rateListId: rateList.id,
          versionNumber: 1,
          effectiveFrom,
          effectiveTo,
          status: 'ACTIVE',
          notes: dto.notes || 'Initial version',
          createdById: actor.id,
          publishedAt: new Date(),
        },
      });

      // Insert product items if provided
      if (dto.items && dto.items.length > 0) {
        await tx.rateListItem.createMany({
          data: dto.items.map((it) => {
            const baseRate = Number(it.baseRate || 0);
            const schemeRate = it.schemeRate !== undefined && it.schemeRate !== null
              ? Number(it.schemeRate)
              : it.fixedNetRate !== undefined && it.fixedNetRate !== null
                ? Number(it.fixedNetRate)
                : baseRate;
            const discountPercent = it.discountPercent !== undefined && it.discountPercent !== null
              ? Number(it.discountPercent)
              : it.discountValue !== undefined && it.discountValue !== null
                ? Number(it.discountValue)
                : baseRate > 0 && schemeRate < baseRate
                  ? Number((((baseRate - schemeRate) / baseRate) * 100).toFixed(2))
                  : 0;

            return {
              id: uuidv7(),
              rateListVersionId: version.id,
              finishedProductId: it.finishedProductId,
              packSizeId: it.packSizeId || null,
              baseRate,
              schemeRate,
              discountPercent,
              rateType: it.rateType || 'DIRECT',
              unit: it.unit || 'BAG',
              discountType: it.discountType || 'PERCENTAGE',
              discountValue: discountPercent,
              fixedNetRate: it.rateType === 'NET_NET' ? schemeRate : it.fixedNetRate ?? null,
              minAllowedRate: it.minAllowedRate ?? Math.round(baseRate * 0.8),
              quantityFrom: it.quantityFrom ?? 1,
              quantityTo: it.quantityTo ?? null,
              freeQuantity: it.freeQuantity ?? 0,
              commercialCondition: it.commercialCondition || null,
              isActive: it.isActive ?? true,
            };
          }),
        });

        // Update product master defaultSellingPrice with the new base price added in the rate list
        for (const it of dto.items) {
          const baseRate = Number(it.baseRate || 0);
          if (it.finishedProductId && baseRate > 0) {
            await tx.finishedProduct.updateMany({
              where: { id: it.finishedProductId },
              data: { defaultSellingPrice: baseRate },
            });
          }
        }
      }

      this.logger.log(`Rate list created: ${rateList.code} (${rateList.name}) for scheme ${schemeName || 'None'} by ${actor.email}`);
      return rateList;
    });

    return this.getRateListById(createdRateList.id, companyId);
  }

  /**
   * Update Rate List header attributes, active version validity dates, and item pricing matrix
   */
  async updateRateList(id: string, dto: UpdateRateListDto, actor: AuthUser, explicitCompanyId?: string) {
    const targetCompanyId = explicitCompanyId || (dto as any).companyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompanyId);

    let rateList = await this.prisma.rateList.findFirst({
      where: {
        id,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId: targetCompanyId }),
      },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
        },
      },
    });

    if (!rateList) {
      rateList = await this.prisma.rateList.findFirst({
        where: { id, organizationId: actor.organizationId },
        include: {
          versions: {
            orderBy: { versionNumber: 'desc' },
          },
        },
      });
    }

    if (!rateList) throw new NotFoundException('Rate list not found');

    let schemeName = dto.schemeName !== undefined ? dto.schemeName : rateList.schemeName;
    let schemeShortCode = dto.schemeShortCode !== undefined ? dto.schemeShortCode : rateList.schemeShortCode;

    if (dto.schemeId && dto.schemeId !== rateList.schemeId) {
      let scheme = await this.prisma.pricingScheme.findFirst({
        where: {
          id: dto.schemeId,
          ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : {}),
        },
      });
      if (!scheme) {
        scheme = await this.prisma.pricingScheme.findFirst({
          where: { id: dto.schemeId },
        });
      }
      if (scheme) {
        schemeName = scheme.name;
        schemeShortCode = scheme.shortCode || scheme.code;
      }
    }

    await this.prisma.$transaction(async (tx) => {
      // 1. Update Rate List Header
      const updated = await tx.rateList.update({
        where: { id },
        data: {
          name: dto.name?.trim() || rateList.name,
          description: dto.description !== undefined ? dto.description : rateList.description,
          category: dto.category || rateList.category,
          currency: dto.currency || rateList.currency,
          status: dto.status || rateList.status,
          schemeId: dto.schemeId !== undefined ? dto.schemeId : rateList.schemeId,
          schemeName,
          schemeShortCode,
          isMobileVisible: dto.isMobileVisible !== undefined ? dto.isMobileVisible : rateList.isMobileVisible,
          isMobileSelectable: dto.isMobileSelectable !== undefined ? dto.isMobileSelectable : rateList.isMobileSelectable,
          isInternalOnly: dto.isInternalOnly !== undefined ? dto.isInternalOnly : rateList.isInternalOnly,
          priority: dto.priority !== undefined ? dto.priority : rateList.priority,
        },
      });

      // 2. Update Active Version & Item Matrix if provided
      const activeVersion = rateList.versions.find((v) => v.status === 'ACTIVE') || rateList.versions[0];
      if (activeVersion) {
        const versionUpdateData: any = {};
        if (dto.effectiveFrom) versionUpdateData.effectiveFrom = new Date(dto.effectiveFrom);
        if (dto.effectiveTo !== undefined) versionUpdateData.effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
        if (dto.notes !== undefined) versionUpdateData.notes = dto.notes;
        const resultingStatus = String(dto.status || rateList.status || '').toUpperCase();
        if (resultingStatus === 'ACTIVE' && String(activeVersion.status || '').toUpperCase() !== 'ACTIVE') {
          versionUpdateData.status = 'ACTIVE';
          if (!activeVersion.publishedAt) {
            versionUpdateData.publishedAt = new Date();
          }
        }

        if (Object.keys(versionUpdateData).length > 0) {
          await tx.rateListVersion.update({
            where: { id: activeVersion.id },
            data: versionUpdateData,
          });
        }

        if (dto.items && Array.isArray(dto.items)) {
          // Replace existing items with updated rates and discounts
          await tx.rateListItem.deleteMany({
            where: { rateListVersionId: activeVersion.id },
          });

          if (dto.items.length > 0) {
            await tx.rateListItem.createMany({
              data: dto.items.map((it) => {
                const baseRate = Number(it.baseRate || 0);
                const schemeRate = it.schemeRate !== undefined && it.schemeRate !== null
                  ? Number(it.schemeRate)
                  : it.fixedNetRate !== undefined && it.fixedNetRate !== null
                    ? Number(it.fixedNetRate)
                    : baseRate;
                const discountPercent = it.discountPercent !== undefined && it.discountPercent !== null
                  ? Number(it.discountPercent)
                  : it.discountValue !== undefined && it.discountValue !== null
                    ? Number(it.discountValue)
                    : baseRate > 0 && schemeRate < baseRate
                      ? Number((((baseRate - schemeRate) / baseRate) * 100).toFixed(2))
                      : 0;

                return {
                  id: uuidv7(),
                  rateListVersionId: activeVersion.id,
                  finishedProductId: it.finishedProductId,
                  packSizeId: it.packSizeId || null,
                  baseRate,
                  schemeRate,
                  discountPercent,
                  rateType: it.rateType || 'DIRECT',
                  unit: it.unit || 'BAG',
                  discountType: it.discountType || 'PERCENTAGE',
                  discountValue: discountPercent,
                  fixedNetRate: it.rateType === 'NET_NET' ? schemeRate : it.fixedNetRate ?? null,
                  minAllowedRate: it.minAllowedRate ?? Math.round(baseRate * 0.8),
                  quantityFrom: it.quantityFrom ?? 1,
                  quantityTo: it.quantityTo ?? null,
                  freeQuantity: it.freeQuantity ?? 0,
                  commercialCondition: it.commercialCondition || null,
                  isActive: it.isActive ?? true,
                };
              }),
            });

            // Update product master defaultSellingPrice with the new base price added in the rate list
            for (const it of dto.items) {
              const baseRate = Number(it.baseRate || 0);
              if (it.finishedProductId && baseRate > 0) {
                await tx.finishedProduct.updateMany({
                  where: { id: it.finishedProductId },
                  data: { defaultSellingPrice: baseRate },
                });
              }
            }
          }
        }
      }

      this.logger.log(`Updated Rate List ${rateList.code} (${rateList.id}) by user ${actor.id}`);
      return updated;
    });

    return this.getRateListById(rateList.id, targetCompanyId);
  }

  /**
   * Create a new version for a Rate List (Requirement 13: Versioning without overwriting history)
   */
  async createRateListVersion(dto: CreateRateListVersionDto & { companyId?: string }, actor: AuthUser) {
    const targetCompanyId = dto.companyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompanyId);

    let rateList = await this.prisma.rateList.findFirst({
      where: {
        id: dto.rateListId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId: targetCompanyId }),
      },
      include: {
        scheme: true,
        versions: { orderBy: { versionNumber: 'desc' }, take: 1 },
      },
    });

    if (!rateList) {
      rateList = await this.prisma.rateList.findFirst({
        where: { id: dto.rateListId, organizationId: actor.organizationId },
        include: {
          scheme: true,
          versions: { orderBy: { versionNumber: 'desc' }, take: 1 },
        },
      });
    }

    if (!rateList) throw new NotFoundException('Rate list not found');

    const nextVersionNumber = dto.versionNumber || (rateList.versions[0]?.versionNumber || 0) + 1;
    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;

    await this.prisma.$transaction(async (tx) => {
      // Deactivate older overlapping active versions
      await tx.rateListVersion.updateMany({
        where: { rateListId: rateList.id, status: 'ACTIVE' },
        data: { status: 'ARCHIVED' },
      });

      const ver = await tx.rateListVersion.create({
        data: {
          id: uuidv7(),
          rateListId: rateList.id,
          versionNumber: nextVersionNumber,
          effectiveFrom,
          effectiveTo,
          status: 'ACTIVE',
          notes: dto.notes || `Version ${nextVersionNumber}`,
          createdById: actor.id,
          publishedAt: new Date(),
        },
      });

      if (dto.items && dto.items.length > 0) {
        await tx.rateListItem.createMany({
          data: dto.items.map((it) => {
            const baseRate = Number(it.baseRate || 0);
            const schemeRate = it.schemeRate !== undefined && it.schemeRate !== null
              ? Number(it.schemeRate)
              : it.fixedNetRate !== undefined && it.fixedNetRate !== null
                ? Number(it.fixedNetRate)
                : baseRate;
            const discountPercent = it.discountPercent !== undefined && it.discountPercent !== null
              ? Number(it.discountPercent)
              : it.discountValue !== undefined && it.discountValue !== null
                ? Number(it.discountValue)
                : baseRate > 0 && schemeRate < baseRate
                  ? Number((((baseRate - schemeRate) / baseRate) * 100).toFixed(2))
                  : 0;

            return {
              id: uuidv7(),
              rateListVersionId: ver.id,
              finishedProductId: it.finishedProductId,
              packSizeId: it.packSizeId || null,
              baseRate,
              schemeRate,
              discountPercent,
              rateType: it.rateType || 'DIRECT',
              unit: it.unit || 'BAG',
              discountType: it.discountType || 'PERCENTAGE',
              discountValue: discountPercent,
              fixedNetRate: it.rateType === 'NET_NET' ? schemeRate : it.fixedNetRate ?? null,
              minAllowedRate: it.minAllowedRate ?? Math.round(baseRate * 0.8),
              quantityFrom: it.quantityFrom ?? 1,
              quantityTo: it.quantityTo ?? null,
              freeQuantity: it.freeQuantity ?? 0,
              commercialCondition: it.commercialCondition || null,
              isActive: it.isActive ?? true,
            };
          }),
        });

        // Update product master defaultSellingPrice with the new base price added in the rate list version
        for (const it of dto.items) {
          const baseRate = Number(it.baseRate || 0);
          if (it.finishedProductId && baseRate > 0) {
            await tx.finishedProduct.updateMany({
              where: { id: it.finishedProductId },
              data: { defaultSellingPrice: baseRate },
            });
          }
        }
      }

      this.logger.log(`Created Version ${nextVersionNumber} for Rate List ${rateList.code}`);
      return ver;
    });

    return this.getRateListById(rateList.id, targetCompanyId);
  }

  private buildRateListItemFields(
    product: any,
    scheme: any,
    overrides?: {
      baseRate?: number;
      discountPercent?: number;
      schemeRate?: number;
      rateType?: string;
    },
  ) {
    const schemeType = (scheme?.schemeTypeCode || scheme?.schemeType || 'SR').toUpperCase();
    const baseRate =
      overrides?.baseRate !== undefined && overrides.baseRate !== null && !isNaN(Number(overrides.baseRate))
        ? Number(overrides.baseRate)
        : Number(product.defaultSellingPrice || product.standardCost || 0);

    const schemeDefaultDiscount =
      schemeType === 'CA'
        ? Number(scheme?.cashDiscountPct || 15)
        : schemeType === 'ABC'
          ? Number(scheme?.cashDiscountPct || 0) + Number(scheme?.additionalBookingPct || 0)
          : Number(scheme?.discountPct || scheme?.defaultDiscountPct || scheme?.cashDiscountPct || 0);

    let discountPercent =
      overrides?.discountPercent !== undefined && overrides.discountPercent !== null && !isNaN(Number(overrides.discountPercent))
        ? Number(overrides.discountPercent)
        : schemeType === 'NNR'
          ? 0
          : schemeDefaultDiscount;

    let schemeRate =
      overrides?.schemeRate !== undefined && overrides.schemeRate !== null && !isNaN(Number(overrides.schemeRate))
        ? Number(overrides.schemeRate)
        : discountPercent > 0
          ? Math.round(baseRate * (1 - discountPercent / 100))
          : baseRate;

    // If caller supplied an explicit schemeRate without explicit discountPercent, derive discount % cleanly
    if (
      overrides?.schemeRate !== undefined &&
      overrides?.schemeRate !== null &&
      (overrides?.discountPercent === undefined || overrides?.discountPercent === null) &&
      baseRate > 0 &&
      schemeRate < baseRate
    ) {
      discountPercent = Number((((baseRate - schemeRate) / baseRate) * 100).toFixed(2));
    }

    const rateType =
      overrides?.rateType ||
      (schemeType === 'NNR'
        ? 'NET_NET'
        : discountPercent > 0
          ? 'DISCOUNT'
          : 'DIRECT');

    return {
      packSizeId: product.packSizeId || null,
      baseRate,
      schemeRate,
      discountPercent,
      discountValue: discountPercent,
      rateType,
      unit: product.salesUom?.code || product.packingUnit || 'BAG',
      fixedNetRate: rateType === 'NET_NET' ? schemeRate : null,
      minAllowedRate: Math.round((schemeRate || baseRate) * 0.8),
    };
  }

  /**
   * Add new products (all missing products or explicit single/multiple products with optional rates)
   * to an existing Rate List without rebuilding (Requirement 21)
   */
  async addNewProductsToRateList(
    rateListId: string,
    input:
      | string[]
      | {
          productIds?: string[];
          finishedProductId?: string;
          baseRate?: number;
          discountPercent?: number;
          schemeRate?: number;
          rateType?: string;
          updateExisting?: boolean;
          items?: Array<{
            finishedProductId: string;
            baseRate?: number;
            discountPercent?: number;
            schemeRate?: number;
            rateType?: string;
          }>;
        },
    actor: AuthUser,
    explicitCompanyId?: string,
  ) {
    const targetCompanyId = explicitCompanyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompanyId);

    let rateList = await this.prisma.rateList.findFirst({
      where: {
        id: rateListId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId: targetCompanyId }),
      },
      include: {
        scheme: true,
        versions: {
          where: { status: 'ACTIVE' },
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: { items: true },
        },
      },
    });

    if (!rateList) {
      rateList = await this.prisma.rateList.findFirst({
        where: { id: rateListId, organizationId: actor.organizationId },
        include: {
          scheme: true,
          versions: {
            where: { status: 'ACTIVE' },
            orderBy: { versionNumber: 'desc' },
            take: 1,
            include: { items: true },
          },
        },
      });
    }

    if (!rateList) throw new NotFoundException('Rate list not found');

    let activeVersion = rateList.versions[0];
    if (!activeVersion) {
      const latestVersion = await this.prisma.rateListVersion.findFirst({
        where: { rateListId: rateList.id },
        orderBy: { versionNumber: 'desc' },
      });
      activeVersion = await this.prisma.rateListVersion.create({
        data: {
          id: uuidv7(),
          rateListId: rateList.id,
          versionNumber: (latestVersion?.versionNumber || 0) + 1,
          effectiveFrom: new Date(),
          effectiveTo: null,
          status: 'ACTIVE',
          notes: 'Activated automatically for product addition',
          createdById: actor.id,
          publishedAt: new Date(),
        },
        include: { items: true },
      });
    }

    const existingItemsMap = new Map(activeVersion.items.map((it) => [it.finishedProductId, it]));

    // Normalize input into explicit override specs or fallback to "sync all missing company products"
    const normalizedItems: Array<{
      finishedProductId: string;
      baseRate?: number;
      discountPercent?: number;
      schemeRate?: number;
      rateType?: string;
    }> = [];
    let updateExisting = false;

    if (Array.isArray(input)) {
      input.forEach((pid) => {
        if (pid) normalizedItems.push({ finishedProductId: pid });
      });
    } else if (input) {
      updateExisting = input.updateExisting ?? Boolean(input.finishedProductId || (input.items && input.items.length > 0));
      if (input.finishedProductId) {
        normalizedItems.push({
          finishedProductId: input.finishedProductId,
          baseRate: input.baseRate,
          discountPercent: input.discountPercent,
          schemeRate: input.schemeRate,
          rateType: input.rateType,
        });
      }
      if (Array.isArray(input.items)) {
        input.items.forEach((it) => {
          if (it?.finishedProductId) normalizedItems.push(it);
        });
      }
      if (Array.isArray(input.productIds)) {
        input.productIds.forEach((pid) => {
          if (pid && !normalizedItems.some((n) => n.finishedProductId === pid)) {
            normalizedItems.push({ finishedProductId: pid });
          }
        });
      }
    }

    // If no explicit productIds/items given ("Sync FG"), find all active finished products for company not yet in rate list
    let overrideMap = new Map<string, typeof normalizedItems[number]>();
    let targetProductIds: string[] = [];

    if (normalizedItems.length === 0) {
      const companyProducts = await this.prisma.finishedProduct.findMany({
        where: {
          companyId: rateList.companyId,
          status: 'ACTIVE',
          deletedAt: null,
        },
        select: { id: true },
      });
      targetProductIds = companyProducts.map((p) => p.id).filter((pid) => !existingItemsMap.has(pid));
    } else {
      normalizedItems.forEach((item) => overrideMap.set(item.finishedProductId, item));
      targetProductIds = Array.from(overrideMap.keys());
    }

    if (targetProductIds.length === 0) {
      const rl = await this.getRateListById(rateList.id, targetCompanyId);
      return {
        ...rl,
        addedCount: 0,
        updatedCount: 0,
        message: 'All active finished products are already included in this rate list.',
      };
    }

    const productsToProcess = await this.prisma.finishedProduct.findMany({
      where: {
        id: { in: targetProductIds },
        status: 'ACTIVE',
        deletedAt: null,
      },
      include: {
        salesUom: { select: { code: true } },
      },
    });

    if (normalizedItems.length > 0 && productsToProcess.length === 0) {
      throw new NotFoundException('Selected finished product not found or inactive');
    }

    const scheme = rateList.scheme;
    const toInsert: any[] = [];
    let updatedCount = 0;

    for (const p of productsToProcess) {
      const overrides = overrideMap.get(p.id);
      const computed = this.buildRateListItemFields(p, scheme, overrides);
      const existingItem = existingItemsMap.get(p.id);

      if (existingItem) {
        if (updateExisting) {
          await this.prisma.rateListItem.update({
            where: { id: existingItem.id },
            data: {
              ...computed,
              isActive: true,
            },
          });
          updatedCount++;
        }
        continue;
      }

      toInsert.push({
        id: uuidv7(),
        rateListVersionId: activeVersion.id,
        finishedProductId: p.id,
        ...computed,
        quantityFrom: 1,
        quantityTo: null,
        freeQuantity: 0,
        commercialCondition: null,
        isActive: true,
      });
    }

    if (toInsert.length > 0) {
      await this.prisma.rateListItem.createMany({
        data: toInsert,
      });
    }

    this.logger.log(
      `Synced products for Rate List ${rateList.code}: added=${toInsert.length}, updated=${updatedCount}`,
    );

    const updatedRateList = await this.getRateListById(rateList.id, targetCompanyId);
    return {
      ...updatedRateList,
      addedCount: toInsert.length,
      updatedCount,
      message:
        toInsert.length > 0 && updatedCount > 0
          ? `Added ${toInsert.length} and updated ${updatedCount} product(s) in ${rateList.name}.`
          : toInsert.length > 0
            ? `Added ${toInsert.length} product(s) to ${rateList.name}.`
            : updatedCount > 0
              ? `Updated pricing for ${updatedCount} product(s) in ${rateList.name}.`
              : 'All products are already up to date in this rate list.',
    };
  }

  /**
   * Add or update a single finished product directly inside any Pricing Scheme (and its linked Rate List).
   * If the scheme has no active Rate List yet, an active Rate List is created and linked automatically.
   */
  async addProductToScheme(
    schemeId: string,
    dto: {
      finishedProductId: string;
      baseRate?: number;
      discountPercent?: number;
      schemeRate?: number;
      rateType?: string;
      rateListId?: string;
      companyId?: string;
    },
    actor: AuthUser,
    explicitCompanyId?: string,
  ) {
    if (!dto?.finishedProductId) {
      throw new BadRequestException('finishedProductId is required');
    }

    const targetCompanyId = explicitCompanyId || dto.companyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompanyId);

    let scheme = await this.prisma.pricingScheme.findFirst({
      where: {
        id: schemeId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId: targetCompanyId }),
      },
      include: { schemeTypeRef: true },
    });
    if (!scheme) {
      scheme = await this.prisma.pricingScheme.findFirst({
        where: { id: schemeId, organizationId: actor.organizationId },
        include: { schemeTypeRef: true },
      });
    }
    if (!scheme) throw new NotFoundException('Pricing scheme not found');

    const schemeCompanyId = scheme.companyId;

    // Resolve target active rate lists attached to this scheme
    const candidateConditions: any[] = [];
    if (dto.rateListId) {
      candidateConditions.push({ id: dto.rateListId });
    } else {
      candidateConditions.push({ schemeId: scheme.id });
      if (scheme.baseRateListId) {
        candidateConditions.push({ id: scheme.baseRateListId });
      }
    }

    let linkedRateLists = await this.prisma.rateList.findMany({
      where: {
        OR: candidateConditions,
        companyId: schemeCompanyId,
        status: 'ACTIVE',
      },
      orderBy: { createdAt: 'desc' },
    });

    // If scheme has no active rate list yet, provision one automatically so resolvePrice finds this product immediately
    if (linkedRateLists.length === 0) {
      const baseCode = `RL-${(scheme.shortCode || scheme.code || 'SCH').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase()}`;
      let rlCode = baseCode;
      const collision = await this.prisma.rateList.findFirst({
        where: { companyId: schemeCompanyId, code: rlCode },
      });
      if (collision) {
        rlCode = `${baseCode}-${Date.now().toString().slice(-4)}`;
      }

      const effectiveFrom = scheme.invoiceStartDate || scheme.startDate || scheme.effectiveFrom || new Date();
      const effectiveTo = scheme.invoiceEndDate || scheme.endDate || scheme.effectiveTo || null;

      const createdRateList = await this.prisma.$transaction(async (tx) => {
        const rl = await tx.rateList.create({
          data: {
            id: uuidv7(),
            organizationId: scheme!.organizationId,
            companyId: schemeCompanyId,
            code: rlCode,
            name: `${scheme!.name} — Rate List`,
            description: `Auto-linked rate list for scheme ${scheme!.name}`,
            category: 'SPECIAL',
            currency: 'PKR',
            status: 'ACTIVE',
            schemeId: scheme!.id,
            schemeShortCode: scheme!.shortCode || scheme!.code,
            schemeName: scheme!.name,
            isMobileVisible: true,
            isMobileSelectable: true,
            isInternalOnly: false,
            priority: 10,
            createdById: actor.id,
          },
        });

        await tx.rateListVersion.create({
          data: {
            id: uuidv7(),
            rateListId: rl.id,
            versionNumber: 1,
            effectiveFrom,
            effectiveTo,
            status: 'ACTIVE',
            notes: `Initial rate list version for scheme ${scheme!.name}`,
            createdById: actor.id,
            publishedAt: new Date(),
          },
        });

        return rl;
      });

      linkedRateLists = [createdRateList];
    }

    let totalAdded = 0;
    let totalUpdated = 0;
    const updatedRateLists: any[] = [];

    for (const rl of linkedRateLists) {
      const result = await this.addNewProductsToRateList(
        rl.id,
        {
          items: [
            {
              finishedProductId: dto.finishedProductId,
              baseRate: dto.baseRate,
              discountPercent: dto.discountPercent,
              schemeRate: dto.schemeRate,
              rateType: dto.rateType,
            },
          ],
          updateExisting: true,
        },
        actor,
        schemeCompanyId,
      );
      totalAdded += result.addedCount || 0;
      totalUpdated += result.updatedCount || 0;
      updatedRateLists.push(result);
    }

    return {
      schemeId: scheme.id,
      schemeName: scheme.name,
      rateListsUpdated: updatedRateLists.length,
      rateList: updatedRateLists[0] || null,
      addedCount: totalAdded,
      updatedCount: totalUpdated,
      message:
        totalAdded > 0
          ? `Added product to scheme '${scheme.name}' (${updatedRateLists.length} rate list linked).`
          : `Updated product rate in scheme '${scheme.name}'.`,
    };
  }

  /**
   * Duplicate a Rate List to a new code
   */
  async duplicateRateList(sourceId: string, newCode: string, newName: string, actor: AuthUser) {
    const source = await this.getRateListById(sourceId, actor.companyId);
    const activeVersion = source.versions.find((v: any) => v.status === 'ACTIVE') || source.versions[0];

    const itemsToClone = (activeVersion?.items || []).map((it: any) => ({
      finishedProductId: it.finishedProductId,
      packSizeId: it.packSizeId || undefined,
      baseRate: Number(it.baseRate),
      schemeRate: it.schemeRate !== null ? Number(it.schemeRate) : Number(it.baseRate),
      discountPercent: Number(it.discountPercent || it.discountValue || 0),
      rateType: it.rateType || 'DIRECT',
      unit: it.unit || 'BAG',
      discountType: it.discountType || 'PERCENTAGE',
      discountValue: Number(it.discountValue || 0),
      fixedNetRate: it.fixedNetRate ? Number(it.fixedNetRate) : undefined,
      minAllowedRate: it.minAllowedRate ? Number(it.minAllowedRate) : undefined,
      quantityFrom: Number(it.quantityFrom || 1),
      quantityTo: it.quantityTo ? Number(it.quantityTo) : undefined,
      freeQuantity: Number(it.freeQuantity || 0),
      commercialCondition: it.commercialCondition || undefined,
      isActive: it.isActive,
    }));

    return this.createRateList(
      {
        code: newCode,
        name: newName,
        description: `Duplicated from ${source.code} - ${source.name}`,
        category: source.category,
        schemeId: source.schemeId || undefined,
        schemeShortCode: source.schemeShortCode || undefined,
        schemeName: source.schemeName || undefined,
        currency: source.currency,
        isMobileVisible: source.isMobileVisible,
        isMobileSelectable: source.isMobileSelectable,
        isInternalOnly: source.isInternalOnly,
        priority: source.priority,
        items: itemsToClone,
      },
      actor,
    );
  }

  /**
   * Delete or Archive Rate List
   * If never used in sales orders, deletes completely. If historical transactions exist, archives.
   */
  async archiveRateList(id: string, actor: AuthUser, explicitCompanyId?: string) {
    const targetCompanyId = explicitCompanyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompanyId);

    let rateList = await this.prisma.rateList.findFirst({
      where: {
        id,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId: targetCompanyId }),
      },
      include: {
        _count: { select: { salesOrders: true, salesOrderItems: true } },
      },
    });

    if (!rateList) {
      rateList = await this.prisma.rateList.findFirst({
        where: { id, organizationId: actor.organizationId },
        include: {
          _count: { select: { salesOrders: true, salesOrderItems: true } },
        },
      });
    }

    if (!rateList) throw new NotFoundException('Rate list not found');

    if (rateList._count.salesOrders > 0 || rateList._count.salesOrderItems > 0) {
      return this.prisma.rateList.update({
        where: { id: rateList.id },
        data: { status: 'ARCHIVED' },
      });
    }

    return this.prisma.rateList.delete({
      where: { id: rateList.id },
    });
  }

  /**
   * Professional Rate List PDF Generation (Requirements 19 & 20)
   * Generates clean, publication-ready printable HTML document.
   */
  async generateRateListPdfHtml(rateListId: string, companyId: string): Promise<string> {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    let rateList = await this.prisma.rateList.findFirst({
      where: {
        id: rateListId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : companyId ? { companyId } : {}),
      },
      include: {
        scheme: {
          include: { schemeTypeRef: true },
        },
        company: true,
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: {
            items: {
              where: { isActive: true },
              include: {
                finishedProduct: {
                  include: {
                    category: true,
                    packagingMaterial: true,
                    packSize: true,
                    salesUom: true,
                    batches: {
                      where: { isActive: true },
                      select: { batchNumber: true },
                      take: 1,
                    },
                  },
                },
                packSize: true,
              },
              orderBy: { finishedProduct: { productName: 'asc' } },
            },
          },
        },
      },
    });

    if (!rateList) throw new NotFoundException('Rate list not found');
    const version = rateList.versions[0];
    const items = version?.items || [];
    const scheme = rateList.scheme;

    const companyName = rateList.company?.name || 'SHEHSWAR CHEMICALS (PVT) LTD';
    const schemeName = scheme?.name || rateList.name;
    const schemeCode = scheme?.shortCode || scheme?.code || rateList.code;
    const schemeTypeName = scheme?.schemeTypeRef?.name || scheme?.schemeType || rateList.category || 'Standard Rate List';
    const validFrom = version?.effectiveFrom
      ? new Date(version.effectiveFrom).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      : 'Immediate';
    const validUntil = version?.effectiveTo
      ? new Date(version.effectiveTo).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
      : 'Until Further Notice';

    const rowsHtml = items
      .map((it, idx) => {
        const fp = it.finishedProduct;
        const pCode = fp?.productCode || '-';
        const pName = fp?.productName || 'Product';
        const category =
          fp?.mType?.trim() ||
          (fp?.category?.name && fp?.category?.name !== 'Finished Goods' ? fp.category.name.trim() : '') ||
          fp?.productType?.trim() ||
          'Finished Goods';
        const pack = fp?.packSize?.name || (fp?.packingQuantity ? `${fp.packingQuantity} ${fp.packingUnit || ''}`.trim() : it.unit || 'Standard');
        const batchNum = fp?.batches?.[0]?.batchNumber || '-';
        const basePrice = Number(it.baseRate || 0).toLocaleString();
        const schemeRate = Number(it.schemeRate ?? it.fixedNetRate ?? it.baseRate).toLocaleString();
        const discPct = it.discountPercent ? `${Number(it.discountPercent)}%` : '-';

        return `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td style="font-family:monospace; font-weight:600; color:#1e293b;">${pCode}</td>
            <td style="font-weight:600; color:#0f172a;">${pName}</td>
            <td style="color:#64748b;">${category}</td>
            <td style="font-weight:500;">${pack}</td>
            <td style="text-align:center; font-family:monospace; font-weight:600; color:#047857;">${batchNum}</td>
            <td style="text-align:right; color:#64748b;">PKR ${basePrice}</td>
            <td style="text-align:center; color:#059669; font-weight:600;">${discPct}</td>
            <td style="text-align:right; font-weight:700; color:#0f172a; font-size:10pt; background:#f8fafc;">PKR ${schemeRate}</td>
          </tr>
        `;
      })
      .join('');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${schemeName} - Official Rate List</title>
  <style>
    @page { size: A4 portrait; margin: 12mm 15mm 15mm 15mm; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 24px;
      font-size: 9pt;
      line-height: 1.4;
    }
    .header {
      border-bottom: 2px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
    }
    .brand-title {
      font-size: 16pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #0f172a;
      margin: 0;
    }
    .brand-sub {
      font-size: 8pt;
      color: #64748b;
      margin-top: 2px;
      letter-spacing: 0.02em;
    }
    .badge {
      display: inline-block;
      padding: 4px 12px;
      background: #0f172a;
      color: #ffffff;
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.05em;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .meta-card {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 12px 16px;
      margin-bottom: 16px;
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 12px;
    }
    .meta-item label {
      display: block;
      font-size: 7pt;
      text-transform: uppercase;
      font-weight: 700;
      color: #64748b;
      margin-bottom: 2px;
    }
    .meta-item span {
      font-size: 9.5pt;
      font-weight: 700;
      color: #0f172a;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 10px;
    }
    th {
      background: #0f172a;
      color: #ffffff;
      text-align: left;
      padding: 8px 10px;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      font-weight: 700;
      border: 1px solid #0f172a;
    }
    td {
      padding: 7px 10px;
      border-bottom: 1px solid #e2e8f0;
      font-size: 8.5pt;
    }
    tr:nth-child(even) {
      background-color: #fafafa;
    }
    .footer {
      margin-top: 24px;
      padding-top: 12px;
      border-top: 1px dashed #cbd5e1;
      display: flex;
      justify-content: space-between;
      color: #64748b;
      font-size: 7.5pt;
    }
    .notice {
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      color: #1e40af;
      padding: 8px 12px;
      border-radius: 4px;
      margin-top: 16px;
      font-size: 8pt;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1 class="brand-title">${companyName}</h1>
      <div class="brand-sub">Crop Protection & Plant Nutrition • Authoritative Rate List Sheet</div>
    </div>
    <div style="text-align:right;">
      <span class="badge">OFFICIAL RATE LIST</span>
      <div style="font-family:monospace; font-weight:700; color:#0f172a; margin-top:4px;">REF: ${rateList.code}</div>
      <div style="font-size:7.5pt; color:#64748b; margin-top:2px;">Version ${version?.versionNumber || 1}</div>
    </div>
  </div>

  <div class="meta-card">
    <div class="meta-item">
      <label>Scheme Name</label>
      <span>${schemeName}</span>
    </div>
    <div class="meta-item">
      <label>Scheme Code / Short Code</label>
      <span style="font-family:monospace; color:#2563eb;">${schemeCode}</span>
    </div>
    <div class="meta-item">
      <label>Scheme Type</label>
      <span>${schemeTypeName}</span>
    </div>
    <div class="meta-item">
      <label>Validity Window</label>
      <span>${validFrom} → ${validUntil}</span>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width: 4%; text-align:center;">#</th>
        <th style="width: 12%;">Product Code</th>
        <th style="width: 25%;">Product Description</th>
        <th style="width: 13%;">Category</th>
        <th style="width: 11%;">Pack Size</th>
        <th style="width: 12%; text-align:center;">Batch #</th>
        <th style="width: 9%; text-align:right;">Base Price</th>
        <th style="width: 5%; text-align:center;">Disc %</th>
        <th style="width: 9%; text-align:right;">Scheme Rate</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="notice">
    <strong>Commercial Note:</strong> Rates listed above are applicable for <em>${schemeName}</em> orders only and are validated in real-time by the Shehswar ONE360 authoritative database engine. Rates are subject to terms and approval limits.
  </div>

  <div class="footer">
    <div>Printed on: ${new Date().toLocaleString('en-GB')} | Generated by Shehswar ONE360 ERP Engine</div>
    <div>Page 1 of 1 • Authoritative Pricing Record</div>
  </div>
</body>
</html>`;
  }

  // ============================================================
  // 4. SCHEME MASTER & COMMERCIAL LOGIC (REQUIREMENTS 1, 2, 3, 4, 5, 11, 12, 14)
  // ============================================================

  /**
   * Determine scheme status automatically based on validity dates (Requirement 12)
   * Statuses: Draft, Scheduled, Active, Expired, Inactive
   */
  computeSchemeStatus(scheme: {
    status?: string | null;
    startDate?: Date | string | null;
    endDate?: Date | string | null;
    effectiveFrom?: Date | string | null;
    effectiveTo?: Date | string | null;
  }): 'DRAFT' | 'SCHEDULED' | 'ACTIVE' | 'EXPIRED' | 'INACTIVE' {
    const raw = (scheme.status || 'ACTIVE').toUpperCase();
    if (raw === 'DRAFT' || raw === 'INACTIVE' || raw === 'ARCHIVED') {
      return raw === 'ARCHIVED' ? 'INACTIVE' : (raw as any);
    }

    const now = new Date();
    const start = scheme.startDate ? new Date(scheme.startDate) : scheme.effectiveFrom ? new Date(scheme.effectiveFrom) : null;
    const end = scheme.endDate ? new Date(scheme.endDate) : scheme.effectiveTo ? new Date(scheme.effectiveTo) : null;

    if (start && start.getTime() > now.getTime()) {
      return 'SCHEDULED';
    }
    if (end && end.getTime() < now.getTime()) {
      return 'EXPIRED';
    }
    return 'ACTIVE';
  }

  /**
   * Retrieve all Pricing Schemes with optional filtering and computed status
   */
  async getPricingSchemes(
    companyId: string,
    filter?: { schemeType?: string; status?: string; isMobileVisible?: boolean; paymentTerm?: string },
  ) {
    const where: any = {};
    if (companyId && companyId !== 'ALL') {
      where.companyId = companyId;
    }
    if (filter?.status) {
      where.status = filter.status;
    } else {
      where.status = { not: 'ARCHIVED' };
    }
    if (filter?.schemeType) {
      where.OR = [
        { schemeType: filter.schemeType },
        { schemeTypeCode: filter.schemeType },
      ];
    }
    if (filter?.isMobileVisible !== undefined) where.isMobileVisible = filter.isMobileVisible;
    if (filter?.paymentTerm && filter.paymentTerm !== 'ALL') {
      where.AND = [
        ...(where.AND || []),
        { OR: [{ paymentTerm: filter.paymentTerm }, { paymentTerm: 'ANY' }] },
      ];
    }

    const schemes = await this.prisma.pricingScheme.findMany({
      where,
      include: {
        schemeTypeRef: true,
        company: { select: { id: true, name: true, isParent: true } },
        baseRateList: { select: { id: true, code: true, name: true } },
        rateLists: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            versions: {
              take: 1,
              orderBy: { versionNumber: 'desc' },
              select: {
                versionNumber: true,
                _count: { select: { items: true } },
              },
            },
          },
        },
        _count: { select: { salesOrders: true } },
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
    });

    const mapped = schemes.map((s) => {
      const computedStatus = this.computeSchemeStatus(s);
      const activeRateList = s.rateLists.find((rl) => rl.status === 'ACTIVE') || s.rateLists[0];

      return {
        ...s,
        computedStatus,
        status: computedStatus,
        shortCode: s.shortCode || s.code,
        schemeTypeCode: s.schemeTypeCode || s.schemeTypeRef?.code || (s.schemeType === 'CASH_DISCOUNT' ? 'CA' : s.schemeType === 'ADVANCE_BOOKING' ? 'ABC' : s.schemeType === 'NET_RATE' ? 'NNR' : 'SR'),
        activeRateListId: activeRateList?.id || null,
        activeRateListCode: activeRateList?.code || null,
        productCount: activeRateList?.versions[0]?._count.items || 0,
      };
    });

    if (filter?.status && filter.status !== 'ALL') {
      return mapped.filter((s) => s.computedStatus === filter.status!.toUpperCase());
    }

    return mapped;
  }

  /**
   * Get currently active schemes for mobile flow and Sales Order dropdown (Requirements 12, 14, 15, 17)
   */
  async getActiveSchemes(companyId: string) {
    const allSchemes = await this.getPricingSchemes(companyId);
    return allSchemes
      .filter((s) => s.computedStatus === 'ACTIVE')
      .map((s) => ({
        id: s.id,
        code: s.code,
        shortCode: s.shortCode,
        name: s.name,
        displayName: `${s.shortCode || s.code} - ${s.name}`,
        schemeType: s.schemeType,
        schemeTypeCode: s.schemeTypeCode,
        startDate: s.startDate || s.effectiveFrom,
        endDate: s.endDate || s.effectiveTo,
        defaultDiscountPct: s.defaultDiscountPct,
        additionalBookingPct: s.additionalBookingPct,
        cashDiscountPct: s.cashDiscountPct,
        rateListId: s.activeRateListId,
        paymentTerm: s.paymentTerm,
      }));
  }

  /**
   * Retrieve single Pricing Scheme by ID
   */
  async getPricingSchemeById(id: string, companyId?: string) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    const scheme = await this.prisma.pricingScheme.findFirst({
      where: {
        id,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : companyId ? { companyId } : {}),
      },
      include: {
        schemeTypeRef: true,
        baseRateList: { select: { id: true, code: true, name: true, category: true } },
        rateLists: {
          include: {
            versions: {
              orderBy: { versionNumber: 'desc' },
              take: 1,
              include: { _count: { select: { items: true } } },
            },
          },
        },
      },
    });
    if (!scheme) throw new NotFoundException('Pricing scheme not found');

    const computedStatus = this.computeSchemeStatus(scheme);
    return {
      ...scheme,
      computedStatus,
      status: computedStatus,
      shortCode: scheme.shortCode || scheme.code,
      schemeTypeCode: scheme.schemeTypeCode || scheme.schemeTypeRef?.code || 'SR',
    };
  }

  /**
   * Auto-generate/retrieve product rate list for a selected Scheme (Requirements 7, 8, 9, 10, 11)
   * When user selects a scheme in Rate List creation: MCCM - Mega Carnival Open Mela
   * system automatically retrieves active finished products and calculates scheme-wise rates!
   */
  async getRateListProductsForScheme(schemeId: string, companyId?: string) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    let scheme = await this.prisma.pricingScheme.findFirst({
      where: {
        id: schemeId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : companyId ? { companyId } : {}),
      },
      include: { schemeTypeRef: true },
    });
    if (!scheme) {
      scheme = await this.prisma.pricingScheme.findFirst({
        where: { id: schemeId },
        include: { schemeTypeRef: true },
      });
    }
    if (!scheme) throw new NotFoundException('Scheme not found');

    const schemeTypeCode = (scheme.schemeTypeCode || scheme.schemeTypeRef?.code || scheme.schemeType || 'SR').toUpperCase();

    // Check if an existing RateList already exists for this Scheme
    const existingRateList = await this.prisma.rateList.findFirst({
      where: {
        schemeId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : companyId ? { companyId } : {}),
        status: 'ACTIVE',
      },
      include: {
        versions: {
          where: { status: 'ACTIVE' },
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: {
            items: {
              include: {
                finishedProduct: true,
                packSize: true,
              },
            },
          },
        },
      },
    });

    const existingItemsMap = new Map<string, any>();
    if (existingRateList?.versions[0]?.items) {
      for (const it of existingRateList.versions[0].items) {
        existingItemsMap.set(it.finishedProductId, it);
      }
    }

    // Retrieve all active Finished Products from master
    const effectiveCompanyId = companyId || scheme.companyId;

    const compRecord = await this.prisma.company.findUnique({
      where: { id: effectiveCompanyId },
      select: { id: true, isParent: true, parentCompanyId: true, code: true },
    });
    const isChildCompany = Boolean(
      compRecord && !compRecord.isParent && (compRecord.parentCompanyId || compRecord.code !== 'COMP-SHEHSWAR')
    );

    const allProducts = await this.getActiveFinishedProductsForRateList(effectiveCompanyId);
    const candidateProducts = effectiveCompanyId && effectiveCompanyId !== 'ALL'
      ? allProducts.filter((p: any) => !p.companyId || p.companyId === effectiveCompanyId)
      : allProducts;

    // Single Discount % field (Requirements 12, 13, 14, 20)
    const schemeDiscountPct =
      Number(scheme.discountPct) ||
      Number(scheme.defaultDiscountPct) ||
      Number(scheme.cashDiscountPct) ||
      (scheme.additionalBookingPct ? Number(scheme.cashDiscountPct || 0) + Number(scheme.additionalBookingPct) : 0) ||
      0;

    const generatedItems = candidateProducts.map((p) => {
      const existing = existingItemsMap.get(p.finishedProductId);

      if (existing) {
        const existingDisc = Number(existing.discountPercent || existing.discountValue || 0);
        // If existing rate list item had 0 discount, but the scheme specifies a discount, apply the scheme discount!
        const effectiveDisc = existingDisc > 0 ? existingDisc : schemeDiscountPct;
        const effectiveRate = effectiveDisc > 0
          ? Math.round(Number(existing.baseRate) * (1 - effectiveDisc / 100))
          : Number(existing.schemeRate ?? existing.fixedNetRate ?? existing.baseRate);

        return {
          ...p,
          baseRate: Number(existing.baseRate),
          baseSellingPrice: Number(existing.baseRate),
          schemeRate: effectiveRate,
          discountPercent: effectiveDisc,
          discountValue: effectiveDisc,
          rateType: effectiveDisc > 0 ? 'DISCOUNT' : (schemeTypeCode === 'NNR' ? 'NET_NET' : 'DIRECT'),
          unit: existing.unit || p.unit,
          fixedNetRate: existing.fixedNetRate ? Number(existing.fixedNetRate) : null,
          minAllowedRate: existing.minAllowedRate ? Number(existing.minAllowedRate) : Math.round(Number(existing.baseRate) * 0.8),
          alreadySaved: true,
        };
      }

      // Requirement 2: For child companies, do not show actual base rate from database.
      // User will enter the base rate and then apply scheme discount.
      const basePrice = isChildCompany ? 0 : p.baseRate;
      const discountPercent = schemeDiscountPct;
      const schemeRate = isChildCompany
        ? 0
        : discountPercent > 0
        ? Math.round(basePrice * (1 - discountPercent / 100))
        : basePrice;
      const rateType = schemeTypeCode === 'NNR' ? 'NET_NET' : discountPercent > 0 ? 'DISCOUNT' : 'DIRECT';

      return {
        ...p,
        baseRate: basePrice,
        baseSellingPrice: basePrice,
        schemeRate,
        discountPercent,
        discountValue: discountPercent,
        rateType,
        fixedNetRate: rateType === 'NET_NET' ? schemeRate : null,
        minAllowedRate: isChildCompany ? 0 : Math.round(basePrice * 0.8),
        alreadySaved: false,
      };
    });

    return {
      scheme: {
        id: scheme.id,
        code: scheme.code,
        shortCode: scheme.shortCode || scheme.code,
        name: scheme.name,
        schemeType: scheme.schemeType,
        schemeTypeCode,
        discountPct: schemeDiscountPct,
        defaultDiscountPct: schemeDiscountPct,
        paymentType: scheme.paymentType || 'CASH',
        paymentTypes: scheme.paymentTypes || [scheme.paymentType || 'CASH'],
        collectionStartDate: scheme.collectionStartDate || scheme.startDate || scheme.effectiveFrom,
        collectionEndDate: scheme.collectionEndDate || scheme.endDate || scheme.effectiveTo,
        invoiceStartDate: scheme.invoiceStartDate || scheme.startDate || scheme.effectiveFrom,
        invoiceEndDate: scheme.invoiceEndDate || scheme.endDate || scheme.effectiveTo,
        startDate: scheme.collectionStartDate || scheme.startDate || scheme.effectiveFrom,
        endDate: scheme.collectionEndDate || scheme.endDate || scheme.effectiveTo,
      },
      existingRateList: existingRateList
        ? {
          id: existingRateList.id,
          code: existingRateList.code,
          name: existingRateList.name,
          versionNumber: existingRateList.versions[0]?.versionNumber || 1,
        }
        : null,
      products: generatedItems,
    };
  }

  /**
   * Create a new Pricing Scheme (Requirements 1 - 19)
   */
  async createPricingScheme(dto: CreatePricingSchemeDto, actor: AuthUser, explicitCompanyId?: string) {
    const companyId = explicitCompanyId || dto.companyId || actor.companyId;
    const organizationId = actor.organizationId;

    let schemeTypeCode = dto.schemeTypeCode || 'SR';
    let schemeTypeName = dto.schemeType || 'Seasonal Scheme';

    if (dto.schemeTypeId) {
      const st = await this.prisma.schemeType.findUnique({ where: { id: dto.schemeTypeId } });
      if (st) {
        schemeTypeCode = st.code;
        schemeTypeName = st.name;
      }
    }

    // Short Code is OPTIONAL (Requirement 6). Fallback if empty.
    const shortCode = dto.shortCode?.trim().toUpperCase() || null;
    const code = (shortCode || dto.code || `SCH-${schemeTypeCode}-${Date.now().toString().slice(-6)}`).trim().toUpperCase();

    const existing = await this.prisma.pricingScheme.findFirst({
      where: { companyId, code },
    });
    if (existing) {
      throw new BadRequestException(`Pricing scheme with code '${code}' already exists`);
    }

    // Four Separate Dates & Validation (Requirements 8, 9, 10)
    const rawColStart = dto.collectionStartDate || dto.startDate || dto.effectiveFrom;
    const rawColEnd = dto.collectionEndDate || dto.endDate;
    const rawInvStart = dto.invoiceStartDate || dto.startDate || dto.effectiveFrom;
    const rawInvEnd = dto.invoiceEndDate || dto.endDate;

    if (!rawColStart) {
      throw new BadRequestException('Collection Start Date is required');
    }
    if (!rawInvStart) {
      throw new BadRequestException('Invoice Start Date is required');
    }

    const colStart = new Date(rawColStart);
    const colEnd = rawColEnd ? new Date(rawColEnd) : null;
    const invStart = new Date(rawInvStart);
    const invEnd = rawInvEnd ? new Date(rawInvEnd) : null;

    if (isNaN(colStart.getTime())) throw new BadRequestException('Invalid Collection Start Date');
    if (isNaN(invStart.getTime())) throw new BadRequestException('Invalid Invoice Start Date');

    if (colEnd) {
      if (isNaN(colEnd.getTime())) throw new BadRequestException('Invalid Collection End Date');
      if (colStart > colEnd) {
        throw new BadRequestException('Collection Start Date must be earlier than or equal to Collection End Date');
      }
    }

    if (invEnd) {
      if (isNaN(invEnd.getTime())) throw new BadRequestException('Invalid Invoice End Date');
      if (invStart > invEnd) {
        throw new BadRequestException('Invoice Start Date must be earlier than or equal to Invoice End Date');
      }
    }

    // Status: Draft, Active, Inactive, Expired (Requirement 11)
    let initialStatus = (dto.status || 'ACTIVE').toUpperCase();
    if (initialStatus === 'ACTIVE' && invEnd && new Date() > invEnd) {
      initialStatus = 'EXPIRED';
    }

    // Single Discount Field (Requirements 12, 13, 14)
    const discountVal = dto.discountPct !== undefined && dto.discountPct !== null && String(dto.discountPct) !== ''
      ? Number(dto.discountPct)
      : dto.defaultDiscountPct !== undefined && dto.defaultDiscountPct !== null && String(dto.defaultDiscountPct) !== ''
        ? Number(dto.defaultDiscountPct)
        : dto.cashDiscountPct !== undefined && dto.cashDiscountPct !== null && String(dto.cashDiscountPct) !== ''
          ? Number(dto.cashDiscountPct)
          : 0;

    // Payment Type: Cash, Credit, etc. (Requirements 15, 16, 17, 18)
    const paymentType = (dto.paymentType || 'CASH').toUpperCase();
    const paymentTypes = dto.paymentTypes && Array.isArray(dto.paymentTypes) && dto.paymentTypes.length > 0
      ? dto.paymentTypes
      : [paymentType];

    const scheme = await this.prisma.pricingScheme.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId,
        schemeTypeId: dto.schemeTypeId || null,
        schemeTypeCode,
        code,
        shortCode: shortCode || code,
        name: dto.name.trim(),
        description: dto.description || null,
        schemeType: schemeTypeName,
        calculationMethod: dto.calculationMethod || 'ADDITIVE',
        discountComponents: dto.discountComponents ? (dto.discountComponents as any) : [],
        baseRateListId: dto.baseRateListId || null,
        paidQuantity: dto.paidQuantity ?? 0,
        freeQuantity: dto.freeQuantity ?? 0,
        minQuantity: dto.minQuantity ?? 0,
        maxQuantity: dto.maxQuantity ?? null,
        applicableDealerTier: dto.applicableDealerTier || 'ALL',
        paymentTerm: paymentType,
        paymentType,
        paymentTypes: paymentTypes as any,
        startDate: colStart && invStart ? (colStart < invStart ? colStart : invStart) : (colStart || invStart),
        endDate: invEnd && colEnd ? (invEnd > colEnd ? invEnd : colEnd) : (invEnd || colEnd),
        collectionStartDate: colStart,
        collectionEndDate: colEnd,
        invoiceStartDate: invStart,
        invoiceEndDate: invEnd,
        discountPct: discountVal,
        defaultDiscountPct: discountVal,
        additionalBookingPct: 0,
        cashDiscountPct: discountVal,
        effectiveFrom: invStart,
        effectiveTo: invEnd,
        isMobileVisible: dto.isMobileVisible ?? true,
        isMobileSelectable: dto.isMobileSelectable ?? true,
        isInternalOnly: dto.isInternalOnly ?? false,
        priority: dto.priority ?? 10,
        status: initialStatus,
        createdById: actor.id,
      },
      include: { schemeTypeRef: true, baseRateList: true },
    });

    this.logger.log(`Created Scheme: ${scheme.shortCode || scheme.code} - ${scheme.name} (${scheme.schemeTypeCode}) [Discount: ${discountVal}%, Payment: ${paymentType}]`);
    return this.getPricingSchemeById(scheme.id, companyId);
  }

  /**
   * Update an existing Pricing Scheme
   */
  async updatePricingScheme(id: string, dto: UpdatePricingSchemeDto, actor: AuthUser, explicitCompanyId?: string) {
    const targetCompanyId = explicitCompanyId || (dto as any).companyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompanyId);
    let scheme = await this.prisma.pricingScheme.findFirst({
      where: {
        id,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId: targetCompanyId }),
      },
    });
    if (!scheme) {
      scheme = await this.prisma.pricingScheme.findFirst({
        where: { id, organizationId: actor.organizationId },
      });
    }
    if (!scheme) throw new NotFoundException('Pricing scheme not found');

    let schemeTypeCode = dto.schemeTypeCode || scheme.schemeTypeCode;
    let schemeTypeName = dto.schemeType || scheme.schemeType;

    if (dto.schemeTypeId) {
      const st = await this.prisma.schemeType.findUnique({ where: { id: dto.schemeTypeId } });
      if (st) {
        schemeTypeCode = st.code;
        schemeTypeName = st.name;
      }
    }

    const colStart = dto.collectionStartDate ? new Date(dto.collectionStartDate) : scheme.collectionStartDate || scheme.startDate;
    const colEnd = dto.collectionEndDate !== undefined ? (dto.collectionEndDate ? new Date(dto.collectionEndDate) : null) : scheme.collectionEndDate;
    const invStart = dto.invoiceStartDate ? new Date(dto.invoiceStartDate) : scheme.invoiceStartDate || scheme.effectiveFrom;
    const invEnd = dto.invoiceEndDate !== undefined ? (dto.invoiceEndDate ? new Date(dto.invoiceEndDate) : null) : scheme.invoiceEndDate;

    if (colStart && colEnd && colStart > colEnd) {
      throw new BadRequestException('Collection Start Date must be earlier than or equal to Collection End Date');
    }
    if (invStart && invEnd && invStart > invEnd) {
      throw new BadRequestException('Invoice Start Date must be earlier than or equal to Invoice End Date');
    }

    const discountVal = dto.discountPct !== undefined && dto.discountPct !== null && String(dto.discountPct) !== ''
      ? Number(dto.discountPct)
      : dto.defaultDiscountPct !== undefined && dto.defaultDiscountPct !== null && String(dto.defaultDiscountPct) !== ''
        ? Number(dto.defaultDiscountPct)
        : dto.cashDiscountPct !== undefined && dto.cashDiscountPct !== null && String(dto.cashDiscountPct) !== ''
          ? Number(dto.cashDiscountPct)
          : Number(scheme.discountPct || scheme.defaultDiscountPct || scheme.cashDiscountPct || 0);

    const paymentType = dto.paymentType ? dto.paymentType.toUpperCase() : scheme.paymentType || 'CASH';
    const paymentTypes = dto.paymentTypes && Array.isArray(dto.paymentTypes)
      ? dto.paymentTypes
      : scheme.paymentTypes || [paymentType];

    await this.prisma.pricingScheme.update({
      where: { id },
      data: {
        schemeTypeId: dto.schemeTypeId !== undefined ? dto.schemeTypeId : scheme.schemeTypeId,
        schemeTypeCode,
        shortCode: dto.shortCode !== undefined ? (dto.shortCode ? dto.shortCode.trim().toUpperCase() : null) : scheme.shortCode,
        name: dto.name?.trim() || scheme.name,
        description: dto.description !== undefined ? dto.description : scheme.description,
        schemeType: schemeTypeName,
        calculationMethod: dto.calculationMethod || scheme.calculationMethod,
        discountComponents: dto.discountComponents !== undefined ? (dto.discountComponents as any) : (scheme.discountComponents as any),
        baseRateListId: dto.baseRateListId !== undefined ? dto.baseRateListId : scheme.baseRateListId,
        paymentTerm: paymentType,
        paymentType,
        paymentTypes: paymentTypes as any,
        startDate: colStart && invStart ? (colStart < invStart ? colStart : invStart) : (colStart || invStart),
        endDate: invEnd && colEnd ? (invEnd > colEnd ? invEnd : colEnd) : (invEnd || colEnd),
        collectionStartDate: colStart,
        collectionEndDate: colEnd,
        invoiceStartDate: invStart,
        invoiceEndDate: invEnd,
        discountPct: discountVal,
        defaultDiscountPct: discountVal,
        cashDiscountPct: discountVal,
        effectiveFrom: invStart || scheme.effectiveFrom,
        effectiveTo: invEnd !== undefined ? invEnd : scheme.effectiveTo,
        status:
          dto.status ||
          (String(scheme.status || '').toUpperCase() === 'EXPIRED' && (!invEnd || invEnd >= new Date())
            ? 'ACTIVE'
            : scheme.status),
      },
    });

    // Sync updated Scheme name and short code snapshot on attached Rate Lists
    await this.prisma.rateList.updateMany({
      where: { schemeId: id },
      data: {
        schemeName: dto.name?.trim() || scheme.name,
        schemeShortCode: dto.shortCode !== undefined ? (dto.shortCode ? dto.shortCode.trim().toUpperCase() : null) : scheme.shortCode,
      },
    });

    // When a Scheme is activated, also activate its attached DRAFT Rate Lists and their DRAFT versions
    // so Sale Order price resolution immediately picks up the scheme's rate list without leaving it stranded in DRAFT.
    const nextSchemeStatus = String(
      dto.status ||
        (String(scheme.status || '').toUpperCase() === 'EXPIRED' && (!invEnd || invEnd >= new Date())
          ? 'ACTIVE'
          : scheme.status || ''),
    ).toUpperCase();

    if (nextSchemeStatus === 'ACTIVE') {
      const draftRateLists = await this.prisma.rateList.findMany({
        where: {
          companyId: scheme.companyId,
          status: 'DRAFT',
          OR: [
            { schemeId: id },
            ...(scheme.baseRateListId ? [{ id: scheme.baseRateListId }] : []),
          ],
        },
        select: { id: true },
      });

      if (draftRateLists.length > 0) {
        const draftIds = draftRateLists.map((r) => r.id);
        await this.prisma.rateList.updateMany({
          where: { id: { in: draftIds } },
          data: { status: 'ACTIVE' },
        });
        await this.prisma.rateListVersion.updateMany({
          where: { rateListId: { in: draftIds }, status: 'DRAFT' },
          data: { status: 'ACTIVE', publishedAt: new Date() },
        });
      }
    }

    return this.getPricingSchemeById(id, actor.companyId);
  }

  /**
   * Delete or Archive a Pricing Scheme
   * Completely removes if not referenced by sales orders; archives if historical data exists.
   */
  async deletePricingScheme(id: string, actor: AuthUser) {
    const scheme = await this.prisma.pricingScheme.findFirst({
      where: { id, companyId: actor.companyId },
      include: {
        _count: { select: { salesOrders: true, salesOrderItems: true } },
      },
    });
    if (!scheme) throw new NotFoundException('Pricing scheme not found');

    if (scheme._count.salesOrders > 0 || scheme._count.salesOrderItems > 0) {
      return this.prisma.pricingScheme.update({
        where: { id },
        data: { status: 'ARCHIVED' },
      });
    }

    // Unlink any rate lists pointing to this scheme
    await this.prisma.rateList.updateMany({
      where: { schemeId: id },
      data: { schemeId: null },
    });

    return this.prisma.pricingScheme.delete({
      where: { id },
    });
  }

  // ============================================================
  // 5. CENTRALIZED AUTHORITATIVE PRICE RESOLUTION ENGINE (REQUIREMENTS 15, 16, 17, 18, 20, 22)
  // ============================================================

  /**
   * Authoritative backend price resolution engine.
   * Single source of truth consumed identically by Web ERP, Mobile API, Sales Orders, and Invoices.
   * Resolves: Selected Scheme + Selected Finished Product + Valid Date = Applicable Product Rate (Requirement 16)
   */
  async resolvePrice(dto: ResolvePriceDto, actor?: AuthUser): Promise<ResolvedPriceResult> {
    let companyId =
      dto.companyId && dto.companyId !== 'ALL' && dto.companyId !== 'all'
        ? dto.companyId
        : undefined;
    if (!companyId && dto.dealerId) {
      const d = await this.prisma.dealer.findUnique({ where: { id: dto.dealerId }, select: { companyId: true } });
      if (d?.companyId) companyId = d.companyId;
    }
    if (!companyId && actor?.companyId && actor.companyId !== 'ALL' && actor.companyId !== 'all') {
      companyId = actor.companyId;
    }
    if (!companyId) throw new BadRequestException('Company ID is required for price resolution');

    const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
    const quantity = Number(dto.quantity || 1);
    const orderDate = dto.orderDate ? new Date(dto.orderDate) : new Date();
    const toUtcDayStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
    const toUtcDayEnd = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));
    const orderDayStart = toUtcDayStart(orderDate);
    const orderDayEnd = toUtcDayEnd(orderDate);
    const paymentTerm = (dto.paymentTerm || 'CASH').toUpperCase();
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);

    // 1. Validate Finished Product (catalog product may belong to company or parent, but pricing is STRICTLY company-isolated!)
    const product = await this.prisma.finishedProduct.findFirst({
      where: {
        id: dto.finishedProductId,
        OR: [
          { companyId: { in: allowedCompanyIds } },
          { id: dto.finishedProductId },
        ],
      },
      include: {
        category: true,
        packSize: true,
        packagingMaterial: true,
        salesUom: true,
      },
    });
    if (!product) throw new NotFoundException('Finished product not found');

    // 2. Validate Dealer if provided (strictly within active company)
    let dealerRecord: any = null;
    if (dto.dealerId) {
      dealerRecord = await this.prisma.dealer.findFirst({
        where: {
          id: dto.dealerId,
          companyId,
        },
        select: { id: true, code: true, name: true, creditLimit: true, currentBalance: true },
      });
      if (dealerRecord) {
        this.logger.debug(`Resolved price for dealer ${dealerRecord.code} (${dealerRecord.name})`);
      }
    }

    const buildNotFoundResponse = (message: string, scheme?: any, detail?: string): ResolvedPriceResult => ({
      rateFound: false,
      errorMessage: message,
      finishedProductId: product.id,
      productCode: product.productCode,
      productName: product.productName,
      baseRate: 0,
      schemeId: scheme?.id || dto.requestedSchemeId,
      schemeName: scheme?.name,
      schemeShortCode: scheme?.shortCode || scheme?.code,
      schemeType: scheme?.schemeType,
      discountComponents: [],
      discountPercent: 0,
      discountAmount: 0,
      freeQuantity: 0,
      finalUnitRate: 0,
      quantity,
      grossAmount: 0,
      totalDiscountAmount: 0,
      finalAmount: 0,
      paymentTerm,
      authorityRequired: 'SALES_OFFICER',
      approvalRequired: false,
      isCustomRate: false,
      isAuthorized: false,
      reason: detail ? `${message} (${detail})` : message,
      commercialCondition: dto.requestedCondition || scheme?.name || undefined,
    });

    // 3. Authoritative Scheme & Rate List Resolution — STRICTLY COMPANY-ISOLATED
    //    NEVER fetch Parent Company pricing for a Child Company.
    //    NEVER fall back to Product Master (defaultSellingPrice), Product Costing (standardCost), or hardcoded 1200.
    let resolvedBaseRate = 0;
    let resolvedRateList: any = null;
    let resolvedVersion: any = null;
    let resolvedItem: any = null;
    let resolvedScheme: any = null;
    const targetRateListId = dto.requestedRateListId || (dto as any).rateListId;

    // 3a. Validate Selected Scheme strictly for active company
    if (dto.requestedSchemeId) {
      const schemeRecord = await this.prisma.pricingScheme.findFirst({
        where: {
          id: dto.requestedSchemeId,
        },
        include: {
          schemeTypeRef: true,
          company: { select: { id: true, name: true, code: true } },
        },
      });

      if (!schemeRecord) {
        this.logger.warn(
          `[resolvePrice] Scheme ID not found: company=${companyId} schemeId=${dto.requestedSchemeId} productId=${product.id}`,
        );
        return buildNotFoundResponse(
          'No applicable rate found for this product under the selected scheme.',
          undefined,
          'Selected scheme no longer exists',
        );
      }

      // Enforce strict company isolation: NEVER allow Parent Company or other company's scheme in active company
      if (schemeRecord.companyId !== companyId) {
        this.logger.warn(
          `[resolvePrice] Scheme company mismatch: scheme=${schemeRecord.code} belongs to ${schemeRecord.company?.name || schemeRecord.companyId}, active company=${companyId}`,
        );
        return buildNotFoundResponse(
          'No applicable rate found for this product under the selected scheme.',
          schemeRecord,
          `Scheme "${schemeRecord.shortCode || schemeRecord.code}" belongs to ${schemeRecord.company?.name || 'another company'}, not the active company`,
        );
      }

      const rawStatus = String(schemeRecord.status || 'ACTIVE').trim().toUpperCase();
      if (['INACTIVE', 'ARCHIVED', 'CANCELLED', 'DRAFT'].includes(rawStatus)) {
        this.logger.warn(
          `[resolvePrice] Scheme status blocked: scheme=${schemeRecord.code} status=${rawStatus} company=${companyId}`,
        );
        return buildNotFoundResponse(
          'No applicable rate found for this product under the selected scheme.',
          schemeRecord,
          `Scheme "${schemeRecord.shortCode || schemeRecord.code}" status is ${rawStatus}`,
        );
      }

      // Validate scheme validity window for orderDate / invoiceDate.
      // Sale Orders default to invoice/overall active validity; only COLLECTION phase restricts strictly to collection dates.
      const isCollectionPhase = (dto.pricingPhase || '').toUpperCase() === 'COLLECTION';
      let validStart: Date | null = null;
      let validEnd: Date | null = null;

      if (isCollectionPhase) {
        validStart = schemeRecord.collectionStartDate || schemeRecord.startDate || schemeRecord.effectiveFrom || null;
        validEnd = schemeRecord.collectionEndDate || schemeRecord.endDate || schemeRecord.effectiveTo || null;
      } else {
        const startCandidates = [
          schemeRecord.invoiceStartDate,
          schemeRecord.collectionStartDate,
          schemeRecord.startDate,
          schemeRecord.effectiveFrom,
        ].filter((d): d is Date => Boolean(d));
        if (startCandidates.length > 0) {
          validStart = new Date(Math.min(...startCandidates.map((d) => new Date(d).getTime())));
        }
        // Only treat end date as bounded if invoiceEndDate/effectiveTo/endDate is set; use the latest end boundary
        const hasOpenEnd =
          !schemeRecord.invoiceEndDate && !schemeRecord.effectiveTo && !schemeRecord.endDate;
        if (!hasOpenEnd) {
          const endCandidates = [
            schemeRecord.invoiceEndDate,
            schemeRecord.effectiveTo,
            schemeRecord.endDate,
            schemeRecord.collectionEndDate,
          ].filter((d): d is Date => Boolean(d));
          if (endCandidates.length > 0) {
            validEnd = new Date(Math.max(...endCandidates.map((d) => new Date(d).getTime())));
          }
        }
      }

      // Compare by UTC calendar day so same-day orders and timezone offsets never falsely reject valid schemes
      if (validStart) {
        const startDay = toUtcDayStart(new Date(validStart));
        if (orderDayEnd < startDay) {
          const startIso = startDay.toISOString().split('T')[0];
          const ordIso = orderDayStart.toISOString().split('T')[0];
          this.logger.warn(
            `[resolvePrice] Order date ${ordIso} before scheme start ${startIso} (scheme=${schemeRecord.code})`,
          );
          return buildNotFoundResponse(
            'No applicable rate found for this product under the selected scheme.',
            schemeRecord,
            `Scheme "${schemeRecord.shortCode || schemeRecord.code}" starts on ${startIso}, order date is ${ordIso}`,
          );
        }
      }
      if (validEnd) {
        const endDay = toUtcDayEnd(new Date(validEnd));
        if (orderDayStart > endDay) {
          const endIso = endDay.toISOString().split('T')[0];
          const ordIso = orderDayStart.toISOString().split('T')[0];
          this.logger.warn(
            `[resolvePrice] Order date ${ordIso} after scheme end ${endIso} (scheme=${schemeRecord.code})`,
          );
          return buildNotFoundResponse(
            'No applicable rate found for this product under the selected scheme.',
            schemeRecord,
            `Scheme "${schemeRecord.shortCode || schemeRecord.code}" ended on ${endIso}, order date is ${ordIso}`,
          );
        }
      } else if (rawStatus === 'EXPIRED') {
        return buildNotFoundResponse(
          'No applicable rate found for this product under the selected scheme.',
          schemeRecord,
          `Scheme "${schemeRecord.shortCode || schemeRecord.code}" is marked EXPIRED`,
        );
      }

      resolvedScheme = schemeRecord;
    }

    // 3b. Resolve Applicable Rate Lists strictly scoped to active company & selected scheme
    const rlOrConditions: any[] = [];
    if (resolvedScheme) {
      rlOrConditions.push({ schemeId: resolvedScheme.id });
      if (resolvedScheme.baseRateListId) {
        rlOrConditions.push({ id: resolvedScheme.baseRateListId });
      }
      if (resolvedScheme.shortCode) {
        rlOrConditions.push({ schemeShortCode: { equals: resolvedScheme.shortCode, mode: 'insensitive' } });
      }
      if (resolvedScheme.code && resolvedScheme.code !== resolvedScheme.shortCode) {
        rlOrConditions.push({ schemeShortCode: { equals: resolvedScheme.code, mode: 'insensitive' } });
      }
      if (resolvedScheme.name) {
        rlOrConditions.push({ schemeName: { equals: resolvedScheme.name, mode: 'insensitive' } });
      }
      if (targetRateListId) {
        rlOrConditions.push({ id: targetRateListId });
      }
      // Also allow company's own ACTIVE general/unlinked base rate lists (schemeId: null, schemeShortCode: null)
      // as lowest-priority fallback ONLY within the same active company (NEVER parent company, NEVER another scheme's list)
      rlOrConditions.push({ AND: [{ schemeId: null }, { schemeShortCode: null }] });
    } else if (targetRateListId) {
      rlOrConditions.push({ id: targetRateListId });
    }

    let diagnosticDetail = '';
    if (rlOrConditions.length > 0) {
      // Deterministic priority + creation order; only ACTIVE rate lists & valid non-expired ACTIVE versions
      const candidateRateLists = await this.prisma.rateList.findMany({
        where: {
          companyId,
          status: 'ACTIVE',
          OR: rlOrConditions,
        },
        orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
        include: {
          scheme: { include: { schemeTypeRef: true } },
          versions: {
            where: {
              status: 'ACTIVE',
            },
            orderBy: { versionNumber: 'desc' },
            include: {
              items: {
                where: {
                  isActive: true,
                  OR: [
                    { finishedProductId: product.id },
                    ...(product.productCode ? [{ finishedProduct: { productCode: product.productCode, companyId } }] : []),
                  ],
                },
                orderBy: { quantityFrom: 'desc' },
              },
            },
          },
        },
      });

      const matchesShortCode = (rl: any, sc: any) => {
        if (!sc) return false;
        if (rl?.schemeShortCode) {
          const rlSc = String(rl.schemeShortCode).trim().toLowerCase();
          if (
            (sc.shortCode && rlSc === String(sc.shortCode).trim().toLowerCase()) ||
            (sc.code && rlSc === String(sc.code).trim().toLowerCase())
          ) {
            return true;
          }
        }
        if (rl?.schemeName && sc.name && String(rl.schemeName).trim().toLowerCase() === String(sc.name).trim().toLowerCase()) {
          return true;
        }
        return false;
      };

      // Deterministic preference:
      // 4) Dedicated Rate List directly linked via rl.schemeId === resolvedScheme.id
      // 3) Scheme's configured baseRateListId
      // 2) Scheme shortCode / schemeName match
      // 1) Explicitly requested compatible rateListId
      // 0) Same-company general/base rate list (schemeId: null & schemeShortCode: null)
      // Tie-break by priority DESC, versionNumber DESC
      const scoreRateList = (rl: any) => {
        if (resolvedScheme) {
          if (rl.schemeId === resolvedScheme.id) return 4;
          if (resolvedScheme.baseRateListId && rl.id === resolvedScheme.baseRateListId) return 3;
          if (matchesShortCode(rl, resolvedScheme)) return 2;
        }
        if (targetRateListId && rl.id === targetRateListId) return 1;
        if (!rl.schemeId && !rl.schemeShortCode) return 0;
        return -1;
      };

      const prioritizedLists = [...candidateRateLists].sort((a, b) => {
        const diff = scoreRateList(b) - scoreRateList(a);
        if (diff !== 0) return diff;
        return (b.priority || 0) - (a.priority || 0);
      });

      const checkedListNames: string[] = [];
      let dateMismatchHint = '';

      for (const rl of prioritizedLists) {
        // Guard against an unrelated explicit rateListId overriding a selected scheme
        if (
          resolvedScheme &&
          rl.schemeId &&
          rl.schemeId !== resolvedScheme.id &&
          rl.id !== resolvedScheme.baseRateListId &&
          !matchesShortCode(rl, resolvedScheme)
        ) {
          continue;
        }

        checkedListNames.push(rl.code || rl.name);
        const isDirectlyLinkedToScheme = Boolean(
          resolvedScheme &&
          (rl.schemeId === resolvedScheme.id ||
            rl.id === resolvedScheme.baseRateListId ||
            matchesShortCode(rl, resolvedScheme)),
        );

        const validVersion = rl.versions.find((v) => {
          const verStartDay = v.effectiveFrom ? toUtcDayStart(new Date(v.effectiveFrom)) : null;
          if (verStartDay && orderDayEnd < verStartDay) {
            if (!dateMismatchHint) {
              dateMismatchHint = `Rate List "${rl.code || rl.name}" starts on ${verStartDay.toISOString().split('T')[0]} (order date is ${orderDayStart.toISOString().split('T')[0]})`;
            }
            return false;
          }
          if (v.effectiveTo) {
            const verEndDay = toUtcDayEnd(new Date(v.effectiveTo));
            if (orderDayStart > verEndDay) {
              let extendedByInvoice = false;
              if (
                isDirectlyLinkedToScheme &&
                resolvedScheme?.invoiceEndDate &&
                resolvedScheme?.collectionEndDate
              ) {
                const colEndDay = toUtcDayEnd(new Date(resolvedScheme.collectionEndDate));
                const invEndDay = toUtcDayEnd(new Date(resolvedScheme.invoiceEndDate));
                if (verEndDay.getTime() === colEndDay.getTime() && orderDayStart <= invEndDay) {
                  extendedByInvoice = true;
                }
              }
              if (!extendedByInvoice) {
                if (!dateMismatchHint) {
                  dateMismatchHint = `Rate List "${rl.code || rl.name}" expired on ${verEndDay.toISOString().split('T')[0]} (order date is ${orderDayStart.toISOString().split('T')[0]})`;
                }
                return false;
              }
            }
          }
          return Boolean(v.items && v.items.length > 0);
        });

        if (validVersion) {
          // Prefer exact finishedProductId match before same-company productCode fallback
          const exactItems = validVersion.items.filter((it) => it.finishedProductId === product.id);
          const matchingItems = exactItems.length > 0 ? exactItems : validVersion.items;

          // Pick slab matching quantity if quantity slabs exist, else highest matching active item
          const slabItem =
            matchingItems.find((it) => {
              const qFrom = Number(it.quantityFrom || 1);
              const qTo = it.quantityTo !== null && it.quantityTo !== undefined ? Number(it.quantityTo) : Infinity;
              return quantity >= qFrom && quantity <= qTo;
            }) || matchingItems[0];

          const effectiveBase =
            slabItem && Number(slabItem.baseRate || 0) > 0
              ? Number(slabItem.baseRate)
              : slabItem && Number(slabItem.fixedNetRate || 0) > 0
                ? Number(slabItem.fixedNetRate)
                : slabItem && Number(slabItem.schemeRate || 0) > 0
                  ? Number(slabItem.schemeRate)
                  : 0;

          if (slabItem && effectiveBase > 0) {
            resolvedRateList = rl;
            resolvedVersion = validVersion;
            resolvedItem = slabItem;
            resolvedBaseRate = round2(effectiveBase);
            if (!resolvedScheme && rl.scheme) {
              resolvedScheme = rl.scheme;
            }
            break;
          }
        }
      }

      if (!resolvedItem) {
        if (checkedListNames.length === 0) {
          diagnosticDetail = 'No active Rate List is linked to this scheme in the active company';
        } else if (dateMismatchHint) {
          diagnosticDetail = dateMismatchHint;
        } else {
          diagnosticDetail = `Product "${product.productName}" has no active rate (> 0) in Rate List(s): ${checkedListNames.join(', ')}`;
        }
      }
    }

    // If no valid Rate List pricing exists for this company + scheme + product + date,
    // DO NOT silently use Product Master / Product Costing / hardcoded 1200 / unrelated Rate List!
    if (!resolvedItem || resolvedBaseRate <= 0) {
      this.logger.warn(
        `[resolvePrice] No applicable rate item found: companyId=${companyId}, schemeId=${resolvedScheme?.id || dto.requestedSchemeId || 'none'}, productId=${product.id} (${product.productName}), orderDate=${orderDayStart.toISOString()} | detail=${diagnosticDetail}`,
      );
      return buildNotFoundResponse(
        'No applicable rate found for this product under the selected scheme.',
        resolvedScheme,
        diagnosticDetail || undefined,
      );
    }

    // 4. Authoritative Calculation (Zero Double-Discounting!)
    const discountBreakdown: Array<{ name: string; type: string; value: number; calculatedAmount: number }> = [];
    let calculatedRate = resolvedBaseRate;
    let freeQuantity = Number(resolvedItem.freeQuantity || 0);

    const schemeTypeCode = (
      resolvedScheme?.schemeTypeCode ||
      resolvedScheme?.schemeTypeRef?.code ||
      resolvedScheme?.schemeType ||
      ''
    ).toUpperCase();

    // Check if the Rate List item already stores a pre-discounted net price (fixedNetRate / schemeRate)
    const explicitFixedNet =
      resolvedItem.fixedNetRate !== null && resolvedItem.fixedNetRate !== undefined && Number(resolvedItem.fixedNetRate) > 0
        ? Number(resolvedItem.fixedNetRate)
        : null;
    const explicitSchemeRate =
      resolvedItem.schemeRate !== null && resolvedItem.schemeRate !== undefined && Number(resolvedItem.schemeRate) > 0
        ? Number(resolvedItem.schemeRate)
        : null;

    const storedNetRate = explicitFixedNet ?? explicitSchemeRate;
    const isAlreadyDiscountedNet =
      storedNetRate !== null &&
      (resolvedItem.rateType === 'NET_NET' || storedNetRate < resolvedBaseRate);

    if (isAlreadyDiscountedNet && storedNetRate !== null) {
      // Rate List already stores the discounted net price -> NEVER deduct discount a second time!
      calculatedRate = round2(Math.max(0, storedNetRate));
      const rateDiff = round2(Math.max(0, resolvedBaseRate - calculatedRate));
      const effectivePct = resolvedBaseRate > 0 ? round2((rateDiff / resolvedBaseRate) * 100) : 0;
      if (rateDiff > 0) {
        discountBreakdown.push({
          name: `${resolvedScheme?.shortCode || resolvedScheme?.name || resolvedRateList?.schemeShortCode || 'Scheme'} Rate`,
          type: resolvedItem.rateType || 'NET_RATE',
          value: effectivePct,
          calculatedAmount: rateDiff,
        });
      }
    } else if (schemeTypeCode === 'NNR' || resolvedItem.rateType === 'NET_NET') {
      // Net-Net Rate scheme: Base Price IS the net rate (0% discount)
      calculatedRate = resolvedBaseRate;
    } else {
      // Resolve single authoritative discount from Rate List Item first, then Scheme definition
      const itemDiscPct =
        resolvedItem.discountPercent !== null && resolvedItem.discountPercent !== undefined && Number(resolvedItem.discountPercent) > 0
          ? Number(resolvedItem.discountPercent)
          : resolvedItem.discountType === 'PERCENTAGE' && Number(resolvedItem.discountValue || 0) > 0
            ? Number(resolvedItem.discountValue)
            : 0;

      const itemFlatDisc =
        resolvedItem.discountType === 'FLAT' && Number(resolvedItem.discountValue || 0) > 0
          ? Number(resolvedItem.discountValue)
          : 0;

      if (itemDiscPct > 0) {
        const discPerUnit = round2((resolvedBaseRate * itemDiscPct) / 100);
        calculatedRate = round2(Math.max(0, resolvedBaseRate - discPerUnit));
        discountBreakdown.push({
          name: `${resolvedScheme?.shortCode || resolvedScheme?.name || 'Scheme'} Discount`,
          type: 'PERCENTAGE',
          value: itemDiscPct,
          calculatedAmount: discPerUnit,
        });
      } else if (itemFlatDisc > 0) {
        const discPerUnit = round2(Math.min(resolvedBaseRate, itemFlatDisc));
        calculatedRate = round2(Math.max(0, resolvedBaseRate - discPerUnit));
        discountBreakdown.push({
          name: `${resolvedScheme?.shortCode || resolvedScheme?.name || 'Scheme'} Flat Discount`,
          type: 'FLAT',
          value: discPerUnit,
          calculatedAmount: discPerUnit,
        });
      } else if (resolvedScheme) {
        // Derive discount from Scheme configuration (only if Rate List item had 0% explicit discount)
        let schemePct = 0;
        if (schemeTypeCode === 'CA' && Number(resolvedScheme.cashDiscountPct || 0) > 0) {
          schemePct = Number(resolvedScheme.cashDiscountPct);
        } else if (schemeTypeCode === 'ABC') {
          schemePct = Number(resolvedScheme.cashDiscountPct || 0) + Number(resolvedScheme.additionalBookingPct || 0);
        } else if (Array.isArray(resolvedScheme.discountComponents) && resolvedScheme.discountComponents.length > 0) {
          let running = resolvedBaseRate;
          for (const comp of resolvedScheme.discountComponents as any[]) {
            if (comp.type === 'PERCENTAGE' && Number(comp.value) > 0) {
              const ded = round2((running * Number(comp.value)) / 100);
              running = round2(Math.max(0, running - ded));
              discountBreakdown.push({
                name: comp.name || 'Scheme Discount',
                type: 'PERCENTAGE',
                value: Number(comp.value),
                calculatedAmount: ded,
              });
            } else if (comp.type === 'FLAT' && Number(comp.value) > 0) {
              const ded = round2(Math.min(running, Number(comp.value)));
              running = round2(Math.max(0, running - ded));
              discountBreakdown.push({
                name: comp.name || 'Scheme Flat Discount',
                type: 'FLAT',
                value: ded,
                calculatedAmount: ded,
              });
            }
          }
          calculatedRate = running;
        } else if (Number(resolvedScheme.discountPct || resolvedScheme.defaultDiscountPct || 0) > 0) {
          schemePct = Number(resolvedScheme.discountPct || resolvedScheme.defaultDiscountPct);
        }

        if (schemePct > 0 && discountBreakdown.length === 0) {
          const discPerUnit = round2((resolvedBaseRate * schemePct) / 100);
          calculatedRate = round2(Math.max(0, resolvedBaseRate - discPerUnit));
          discountBreakdown.push({
            name: `${resolvedScheme.shortCode || resolvedScheme.name} Discount`,
            type: 'PERCENTAGE',
            value: schemePct,
            calculatedAmount: discPerUnit,
          });
        }
      }
    }

    // Package free quantity benefit (if scheme specifies paid/free slabs)
    if (resolvedScheme) {
      const paidQtyReq = Number(resolvedScheme.paidQuantity || 0);
      const freeQtyBenefit = Number(resolvedScheme.freeQuantity || 0);
      if (paidQtyReq > 0 && freeQtyBenefit > 0 && quantity >= paidQtyReq) {
        freeQuantity = Math.floor(quantity / paidQtyReq) * freeQtyBenefit;
      }
    }

    // 5. Handle Custom Negotiated Rate / Net Rate (if user explicitly provided requestedRate)
    let finalUnitRate = calculatedRate;
    let isCustomRate = false;
    let priceDrop = 0;
    let priceDropPct = 0;

    if (dto.requestedRate !== undefined && dto.requestedRate !== null && Number(dto.requestedRate) > 0) {
      const reqRate = round2(Number(dto.requestedRate));
      if (Math.abs(reqRate - calculatedRate) > 0.01) {
        isCustomRate = true;
        finalUnitRate = reqRate;
        priceDrop = round2(resolvedBaseRate - finalUnitRate);
        priceDropPct = resolvedBaseRate > 0 ? round2((priceDrop / resolvedBaseRate) * 100) : 0;
      }
    }

    // 6. Role Authority & Approval Governance
    await this.ensureDefaultAuthorityLimits(actor?.organizationId || '', companyId);
    const limits = await this.prisma.pricingAuthorityLimit.findMany({ where: { companyId } });

    const userRoles = Array.isArray(actor?.roles) ? actor.roles.map((r: string) => r.toUpperCase()) : ['SALES_OFFICER'];
    const matchedLimit: any =
      limits.find((l: any) => userRoles.includes(l.roleCode.toUpperCase())) ||
      limits.find((l: any) => l.roleCode === 'SALES_OFFICER');

    const maxAllowedPct = matchedLimit ? Number(matchedLimit.maxDiscountPct) : 5.0;
    const canSetNetRate = matchedLimit ? matchedLimit.canSetNetRate : false;
    const canApplySpecialRate = matchedLimit ? matchedLimit.canApplySpecialRate : false;

    let isAuthorized = true;
    let approvalRequired = false;
    let authorityRequired = matchedLimit ? matchedLimit.roleCode : 'SALES_OFFICER';

    if (isCustomRate && !actor?.isSuperAdmin && !userRoles.includes('ROLE_SUPER_ADMIN') && !userRoles.includes('ADMIN')) {
      if (priceDropPct > maxAllowedPct || (!canSetNetRate && !canApplySpecialRate)) {
        isAuthorized = false;
        approvalRequired = true;

        if (priceDropPct <= 15.0) authorityRequired = 'AREA_MANAGER';
        else if (priceDropPct <= 25.0) authorityRequired = 'BUSINESS_MANAGER';
        else authorityRequired = 'ADMIN';
      }
    }

    const discountAmountPerUnit = round2(Math.max(0, resolvedBaseRate - finalUnitRate));
    const totalDiscountAmount = round2(discountAmountPerUnit * quantity);
    const grossAmount = round2(resolvedBaseRate * quantity);
    const finalAmount = round2(finalUnitRate * quantity);
    const discountPercent = resolvedBaseRate > 0 ? round2((discountAmountPerUnit / resolvedBaseRate) * 100) : 0;

    return {
      rateFound: true,
      finishedProductId: product.id,
      productCode: product.productCode,
      productName: product.productName,
      baseRate: resolvedBaseRate,
      rateListId: resolvedRateList?.id,
      rateListName: resolvedRateList?.name,
      rateListVersionId: resolvedVersion?.id,
      versionNumber: resolvedVersion?.versionNumber,
      schemeId: resolvedScheme?.id || resolvedRateList?.schemeId,
      schemeName: resolvedScheme?.name || resolvedRateList?.schemeName,
      schemeShortCode: resolvedScheme?.shortCode || resolvedScheme?.code || resolvedRateList?.schemeShortCode,
      schemeType: resolvedScheme?.schemeType || resolvedRateList?.scheme?.schemeType,
      calculationMethod: resolvedScheme?.calculationMethod,
      discountComponents: discountBreakdown,
      discountPercent,
      discountAmount: discountAmountPerUnit,
      freeQuantity,
      finalUnitRate,
      quantity,
      grossAmount,
      totalDiscountAmount,
      finalAmount,
      paymentTerm,
      authorityRequired,
      approvalRequired,
      isCustomRate,
      isAuthorized,
      reason: isCustomRate
        ? isAuthorized
          ? 'Approved within user role authority'
          : `Exceeds discount threshold (${priceDropPct.toFixed(1)}% > ${maxAllowedPct}%). Requires ${authorityRequired} approval.`
        : undefined,
      commercialCondition: dto.requestedCondition || resolvedScheme?.name || resolvedRateList?.schemeName || undefined,
      effectiveFrom: resolvedVersion?.effectiveFrom?.toISOString(),
      effectiveTo: resolvedVersion?.effectiveTo?.toISOString(),
    };
  }

  // ============================================================
  // 6. LEGACY COMPATIBILITY METHODS (PHASE 1-4.5 PRESERVATION)
  // ============================================================

  async getLegacyRateLists(companyId: string, filter?: { finishedProductId?: string; phase?: string }) {
    const where: any = { companyId };
    if (filter?.finishedProductId) where.finishedProductId = filter.finishedProductId;
    if (filter?.phase) where.phase = filter.phase;

    return this.prisma.productRateList.findMany({
      where,
      include: {
        finishedProduct: {
          select: {
            id: true,
            productCode: true,
            productName: true,
            defaultSellingPrice: true,
            standardCost: true,
            fertilizerType: true,
          },
        },
      },
      orderBy: [{ finishedProduct: { productName: 'asc' } }, { phase: 'asc' }],
    });
  }

  async upsertLegacyRateList(dto: UpsertRateListDto, actor: AuthUser) {
    const organizationId = actor.organizationId;
    const companyId = actor.companyId;

    const existing = await this.prisma.productRateList.findFirst({
      where: {
        companyId,
        finishedProductId: dto.finishedProductId,
        phase: dto.phase,
      },
    });

    if (existing) {
      return this.prisma.productRateList.update({
        where: { id: existing.id },
        data: {
          baseRate: dto.baseRate,
          cashDiscountPercent: dto.cashDiscountPercent ?? 0,
          minAllowedRate: dto.minAllowedRate ?? null,
          effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : undefined,
          isActive: dto.isActive ?? true,
        },
        include: { finishedProduct: true },
      });
    }

    return this.prisma.productRateList.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId,
        finishedProductId: dto.finishedProductId,
        phase: dto.phase,
        baseRate: dto.baseRate,
        cashDiscountPercent: dto.cashDiscountPercent ?? 0,
        minAllowedRate: dto.minAllowedRate ?? null,
        effectiveDate: dto.effectiveDate ? new Date(dto.effectiveDate) : new Date(),
        isActive: dto.isActive ?? true,
      },
      include: { finishedProduct: true },
    });
  }
}
