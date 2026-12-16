/**
 * SHEHSWAR ONE360 - Sales Service
 *
 * Manages the complete Sales lifecycle:
 *
 * DEALER ORDER (Mobile/ERP):
 *   PENDING → APPROVED/REJECTED → CONVERTED_TO_SALE
 *
 * SALE (Sales Invoice):
 *   DRAFT → POSTED
 *
 * SALES RETURN:
 *   Atomic: Stock +, Dealer Ledger credit
 *
 * All status changes on SalesOrder are on ONE shared record —
 * mobile and ERP read the exact same row.
 */
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { TransactionService } from '../../common/services/transaction.service';
import { InventoryService } from '../inventory/inventory.service';
import { DealerLedgerService } from '../ledger/dealer-ledger.service';
import { DocumentNumberingService } from '../../platform/document-numbering/document-numbering.service';
import { NotificationService } from '../../platform/notifications/notification.service';
import { uuidv7 } from '@shehswar/shared';
import {
  CreateSalesOrderDto,
  ApproveSalesOrderDto,
  CreateSalesInvoiceDto,
  CreateSalesReturnDto,
  AuthUser,
  NotificationChannel,
} from '@shehswar/types';
import { PricingService } from '../pricing/pricing.service';
import { FinanceService } from '../finance/finance.service';
import { CreditControlService } from '../credit/credit-control.service';
import { CodeGenerationService } from '../../platform/code-generation/code-generation.service';
import { filterDealersByFuzzyQuery } from './dealer-search.util';
import { stripInternalEntityCode } from '../ledger/collection-metrics.service';

@Injectable()
export class SalesService {
  private readonly logger = new Logger(SalesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transactionService: TransactionService,
    private readonly inventoryService: InventoryService,
    private readonly dealerLedger: DealerLedgerService,
    private readonly documentNumbering: DocumentNumberingService,
    private readonly notificationService: NotificationService,
    private readonly pricingService: PricingService,
    private readonly financeService: FinanceService,
    private readonly creditControlService: CreditControlService,
    private readonly codeGen: CodeGenerationService,
  ) { }

  /**
   * Helper to resolve all valid company IDs for the current company context
   * (e.g. parent company sees parent + child companies; child company sees child + parent company)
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
      if (comp.isParent && comp.childCompanies && comp.childCompanies.length > 0) {
        ids.push(...comp.childCompanies.map((c) => c.id));
      } else if (comp.parentCompanyId) {
        ids.push(comp.parentCompanyId);
      }
      return ids;
    } catch {
      return companyId ? [companyId] : [];
    }
  }

  // ============================
  // DEALER MANAGEMENT
  // ============================

  async findAllDealers(
    companyId: string,
    filters?: { search?: string; status?: string; salesOfficerId?: string; limit?: number; offset?: number },
    actor?: AuthUser,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const where: any = {};
    if (companyId && companyId !== 'ALL' && companyId !== 'all') {
      // Strict company isolation for commercial dealers
      where.companyId = companyId;
    } else if (!isSuper) {
      where.companyId = actor?.companyId || companyId;
    }
    // Exclude virtual inter-company mirror records from commercial dealer lists
    where.NOT = [
      { code: { startsWith: 'IC-' } },
      { code: { startsWith: 'IC-D-' } },
    ];
    if (filters?.status) where.status = filters.status;
    if (filters?.salesOfficerId) {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { assignedFieldOfficerId: filters.salesOfficerId },
            { officerAssignments: { some: { userId: filters.salesOfficerId } } },
          ],
        },
      ];
    }

    // Role-based Market Scope Enforcement (Section 11)
    if (actor && !actor.isSuperAdmin && !actor.roles.includes('ROLE_SUPER_ADMIN') && !actor.roles.includes('ROLE_COMPANY_ADMIN')) {
      const assignments = await this.prisma.userMarketAssignment.findMany({
        where: { userId: actor.id, status: 'ACTIVE' },
      });
      if (assignments.length > 0) {
        const authorizedTerritoryIds = new Set<string>();
        for (const ma of assignments) {
          if (ma.territoryId) authorizedTerritoryIds.add(ma.territoryId);
          if (ma.zoneId) {
            const zTerrs = await this.prisma.territory.findMany({ where: { zoneId: ma.zoneId, isActive: true }, select: { id: true } });
            zTerrs.forEach((t) => authorizedTerritoryIds.add(t.id));
          }
          if (ma.regionId) {
            const rTerrs = await this.prisma.territory.findMany({ where: { zone: { regionId: ma.regionId }, isActive: true }, select: { id: true } });
            rTerrs.forEach((t) => authorizedTerritoryIds.add(t.id));
          }
        }
        const terrList = Array.from(authorizedTerritoryIds);
        where.AND = [
          {
            OR: [
              ...(terrList.length > 0 ? [{ territoryId: { in: terrList } }] : []),
              { assignedFieldOfficerId: actor.id },
              { officerAssignments: { some: { userId: actor.id } } },
            ],
          },
        ];
      }
    }

    const dealerInclude = {
      territory: {
        include: {
          salesOfficer: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
          zone: {
            include: {
              areaManager: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
              region: {
                include: {
                  businessManager: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
                },
              },
            },
          },
        },
      },
      assignedOfficer: {
        select: { id: true, firstName: true, lastName: true, email: true, phone: true },
      },
      officerAssignments: {
        include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
      },
      _count: { select: { salesOrders: true, salesInvoices: true } },
    };

    // Multi-keyword & typo-tolerant fuzzy search across all 9 dealer attributes (territory code/name,
    // dealer code/name, shop name, address, zone, region, sales officer)
    if (filters?.search && filters.search.trim().length > 0) {
      const allDealers = await this.prisma.dealer.findMany({
        where,
        include: dealerInclude,
        orderBy: { name: 'asc' },
      });
      const matched = filterDealersByFuzzyQuery(allDealers, filters.search);
      const offset = filters?.offset ?? 0;
      const limit = filters?.limit ?? 50;
      const paged = matched.slice(offset, offset + limit);
      return { total: matched.length, data: paged.map((d) => this.serializeDealer(d)) };
    }

    const [total, dealers] = await Promise.all([
      this.prisma.dealer.count({ where }),
      this.prisma.dealer.findMany({
        where,
        include: dealerInclude,
        orderBy: { name: 'asc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);

    return { total, data: dealers.map((d) => this.serializeDealer(d)) };
  }

  async findOneDealer(id: string, companyId: string, actor?: AuthUser) {
    const where: any = { id };
    if (!actor?.isSuperAdmin) {
      where.companyId = companyId;
    }
    const dealer = await this.prisma.dealer.findFirst({
      where,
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
          select: { id: true, firstName: true, lastName: true, email: true, phone: true },
        },
        officerAssignments: {
          include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
        },
        assignmentHistory: {
          include: {
            salesOfficer: { select: { id: true, firstName: true, lastName: true } },
            territory: { select: { id: true, name: true, code: true } },
          },
          orderBy: { effectiveFrom: 'desc' },
        },
      },
    });
    if (!dealer) throw new NotFoundException('Dealer not found');

    // Enforce market scope on individual dealer lookup (Section 11)
    if (actor && !actor.isSuperAdmin && !actor.roles.includes('ROLE_SUPER_ADMIN') && !actor.roles.includes('ROLE_COMPANY_ADMIN')) {
      const assignments = await this.prisma.userMarketAssignment.findMany({
        where: { userId: actor.id, status: 'ACTIVE' },
      });
      if (assignments.length > 0) {
        const authorizedTerritoryIds = new Set<string>();
        for (const ma of assignments) {
          if (ma.territoryId) authorizedTerritoryIds.add(ma.territoryId);
          if (ma.zoneId) {
            const zTerrs = await this.prisma.territory.findMany({ where: { zoneId: ma.zoneId, isActive: true }, select: { id: true } });
            zTerrs.forEach((t) => authorizedTerritoryIds.add(t.id));
          }
          if (ma.regionId) {
            const rTerrs = await this.prisma.territory.findMany({ where: { zone: { regionId: ma.regionId }, isActive: true }, select: { id: true } });
            rTerrs.forEach((t) => authorizedTerritoryIds.add(t.id));
          }
        }
        const hasAccess =
          (dealer.territoryId && authorizedTerritoryIds.has(dealer.territoryId)) ||
          dealer.assignedFieldOfficerId === actor.id ||
          dealer.officerAssignments.some((oa) => oa.userId === actor.id);

        if (!hasAccess) {
          throw new ForbiddenException('Access denied: dealer is outside your authorized market scope');
        }
      }
    }

    return this.serializeDealer(dealer);
  }

  async createDealer(dto: any, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    let code = (dto.code || '').trim().toUpperCase();
    if (!code || code === 'AUTO') {
      code = await this.codeGen.generateCode({
        companyId,
        organizationId,
        entityType: 'DEALER',
      });
    }

    const existing = await this.prisma.dealer.findFirst({
      where: { companyId, code },
    });
    if (existing) throw new ConflictException(`Dealer code '${code}' already exists`);

    const assignedSoId = dto.assignedFieldOfficerId ?? dto.salesOfficerId ?? null;

    const dealer = await this.prisma.dealer.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId,
        code,
        name: dto.name,
        businessName: dto.businessName ?? null,
        contactPerson: dto.contactPerson ?? null,
        phone: dto.phone,
        email: dto.email ?? null,
        city: dto.city ?? null,
        address: dto.address ?? null,
        territoryId: dto.territoryId ?? null,
        assignedFieldOfficerId: assignedSoId,
        creditLimit: dto.creditLimit ?? 0,
        annualAgreementTarget: dto.annualAgreementTarget ?? 0,
        monthlySalesTarget: dto.monthlySalesTarget ?? 0,
        currentBalance: 0,
        status: dto.status ?? 'ACTIVE',
        notes: dto.notes ?? null,
      },
    });

    if (dealer.territoryId || assignedSoId) {
      await this.prisma.dealerAssignmentHistory.create({
        data: {
          id: uuidv7(),
          dealerId: dealer.id,
          salesOfficerId: assignedSoId,
          territoryId: dealer.territoryId,
          effectiveFrom: new Date(),
          assignedById: actor.id,
          notes: 'Initial dealer registration assignment',
        },
      });
    }

    if (assignedSoId) {
      await this.prisma.salesOfficerDealerAssignment.create({
        data: {
          id: uuidv7(),
          userId: assignedSoId,
          dealerId: dealer.id,
          assignedAt: new Date(),
        },
      }).catch(() => null);
    }

    return this.serializeDealer(dealer);
  }

  async updateDealer(id: string, dto: any, actor: AuthUser, companyId?: string) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const effectiveCompanyId = companyId || actor.companyId;
    const where: any = { id };
    if (!isSuper) {
      where.companyId = effectiveCompanyId;
    }
    const dealer = await this.prisma.dealer.findFirst({ where });
    if (!dealer) throw new NotFoundException('Dealer not found');

    const newTerritoryId = dto.territoryId !== undefined ? (dto.territoryId || null) : dealer.territoryId;
    const newOfficerId = dto.assignedFieldOfficerId !== undefined
      ? (dto.assignedFieldOfficerId || null)
      : (dto.salesOfficerId !== undefined ? (dto.salesOfficerId || null) : dealer.assignedFieldOfficerId);

    const isReassigned = newTerritoryId !== dealer.territoryId || newOfficerId !== dealer.assignedFieldOfficerId;

    const updated = await this.prisma.dealer.update({
      where: { id },
      data: {
        name: dto.name ?? dealer.name,
        businessName: dto.businessName ?? dealer.businessName,
        contactPerson: dto.contactPerson ?? dealer.contactPerson,
        phone: dto.phone ?? dealer.phone,
        email: dto.email ?? dealer.email,
        city: dto.city ?? dealer.city,
        address: dto.address ?? dealer.address,
        territoryId: newTerritoryId,
        assignedFieldOfficerId: newOfficerId,
        creditLimit: dto.creditLimit ?? dealer.creditLimit,
        annualAgreementTarget: dto.annualAgreementTarget ?? dealer.annualAgreementTarget,
        monthlySalesTarget: dto.monthlySalesTarget ?? dealer.monthlySalesTarget,
        status: dto.status ?? dealer.status,
        notes: dto.notes ?? dealer.notes,
      },
    });

    if (isReassigned) {
      // Close previous assignment history record
      await this.prisma.dealerAssignmentHistory.updateMany({
        where: { dealerId: id, effectiveTo: null },
        data: { effectiveTo: new Date() },
      });

      // Create new assignment history record (Section 10 & 19)
      await this.prisma.dealerAssignmentHistory.create({
        data: {
          id: uuidv7(),
          dealerId: id,
          salesOfficerId: newOfficerId,
          territoryId: newTerritoryId,
          effectiveFrom: new Date(),
          assignedById: actor.id,
          notes: dto.assignmentNotes || 'Reassignment of dealer market/officer ownership',
        },
      });

      if (newOfficerId) {
        await this.prisma.salesOfficerDealerAssignment.deleteMany({ where: { dealerId: id } });
        await this.prisma.salesOfficerDealerAssignment.create({
          data: {
            id: uuidv7(),
            userId: newOfficerId,
            dealerId: id,
            assignedAt: new Date(),
          },
        }).catch(() => null);
      }
    }

    return this.serializeDealer(updated);
  }

  async assignSalesOfficer(dealerId: string, userIds: string[], actor: AuthUser, companyId?: string) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const effectiveCompanyId = companyId || actor.companyId;
    const where: any = { id: dealerId };
    if (!isSuper) {
      where.companyId = effectiveCompanyId;
    }
    const dealer = await this.prisma.dealer.findFirst({ where });
    if (!dealer) throw new NotFoundException('Dealer not found');

    const primaryOfficerId = userIds[0] || null;

    // Update dealer primary assignedFieldOfficerId
    await this.prisma.dealer.update({
      where: { id: dealerId },
      data: { assignedFieldOfficerId: primaryOfficerId },
    });

    // Close previous assignment history
    await this.prisma.dealerAssignmentHistory.updateMany({
      where: { dealerId, effectiveTo: null },
      data: { effectiveTo: new Date() },
    });

    // Create history entry
    await this.prisma.dealerAssignmentHistory.create({
      data: {
        id: uuidv7(),
        dealerId,
        salesOfficerId: primaryOfficerId,
        territoryId: dealer.territoryId,
        effectiveFrom: new Date(),
        assignedById: actor.id,
        notes: 'Sales officer reassignment',
      },
    });

    // Recreate officer assignments
    await this.prisma.salesOfficerDealerAssignment.deleteMany({ where: { dealerId } });
    await this.prisma.salesOfficerDealerAssignment.createMany({
      data: userIds.map((userId) => ({
        id: uuidv7(),
        userId,
        dealerId,
        assignedAt: new Date(),
      })),
      skipDuplicates: true,
    });

    return { dealerId, assignedUserIds: userIds };
  }

  async deleteDealer(id: string, actor: AuthUser, force: boolean = false, companyId?: string) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const effectiveCompanyId = companyId || actor.companyId;
    const where: any = { id };
    if (!isSuper) {
      where.companyId = effectiveCompanyId;
    }
    const dealer = await this.prisma.dealer.findFirst({
      where,
      include: {
        _count: {
          select: {
            salesOrders: true,
            salesInvoices: true,
            salesReturns: true,
            dealerPayments: true,
            ledgerEntries: true,
            gatePasses: true,
            provisionalReceipts: true,
          },
        },
      },
    });

    if (!dealer) throw new NotFoundException('Dealer not found');

    const totalTransactions =
      dealer._count.salesOrders +
      dealer._count.salesInvoices +
      dealer._count.salesReturns +
      dealer._count.dealerPayments +
      dealer._count.ledgerEntries +
      dealer._count.gatePasses +
      dealer._count.provisionalReceipts;

    if (totalTransactions > 0 && !force) {
      const details: string[] = [];
      if (dealer._count.salesOrders > 0) details.push(`${dealer._count.salesOrders} Sales Orders`);
      if (dealer._count.salesInvoices > 0) details.push(`${dealer._count.salesInvoices} Sales Invoices`);
      if (dealer._count.salesReturns > 0) details.push(`${dealer._count.salesReturns} Sales Returns`);
      if (dealer._count.dealerPayments > 0) details.push(`${dealer._count.dealerPayments} Payments`);
      if (dealer._count.ledgerEntries > 0) details.push(`${dealer._count.ledgerEntries} Ledger Entries`);
      if (dealer._count.gatePasses > 0) details.push(`${dealer._count.gatePasses} Gate Passes`);
      if (dealer._count.provisionalReceipts > 0) details.push(`${dealer._count.provisionalReceipts} Provisional Receipts`);

      throw new BadRequestException(
        `Cannot delete dealer '${dealer.name}' (${dealer.code}) because active financial and audit history exists (${details.join(', ')}). Use force=true to permanently delete this dealer and all related data.`
      );
    }

    await this.prisma.$transaction(async (tx) => {
      // 1. Gate passes
      await tx.gatePassItem.deleteMany({
        where: { gatePass: { dealerId: id } },
      });
      await tx.gatePass.deleteMany({ where: { dealerId: id } });

      // 2. Provisional Receipt allocations & party links
      await tx.provisionalReceiptAllocation.deleteMany({ where: { dealerId: id } });
      await tx.provisionalReceipt.updateMany({
        where: { partyDealerId: id },
        data: { partyDealerId: null },
      });

      // 3. Ledger entries
      await tx.dealerLedgerEntry.deleteMany({ where: { dealerId: id } });

      // 4. Payment receipts
      await tx.dealerPaymentReceipt.deleteMany({ where: { dealerId: id } });

      // 5. Sales Returns
      await tx.salesReturnItem.deleteMany({
        where: { salesReturn: { dealerId: id } },
      });
      await tx.salesReturn.deleteMany({ where: { dealerId: id } });

      // 6. Sales Invoices
      await tx.salesInvoiceItem.deleteMany({
        where: { salesInvoice: { dealerId: id } },
      });
      await tx.salesInvoice.deleteMany({ where: { dealerId: id } });

      // 7. Sales Orders
      await tx.salesOrderItem.deleteMany({
        where: { salesOrder: { dealerId: id } },
      });
      await tx.salesOrder.deleteMany({ where: { dealerId: id } });

      // 8. Officer assignments and history
      await tx.salesOfficerDealerAssignment.deleteMany({ where: { dealerId: id } });
      await tx.dealerAssignmentHistory.deleteMany({ where: { dealerId: id } });

      // 9. Credit limits
      await tx.creditLimit.deleteMany({ where: { entityId: id, level: 'DEALER' } });

      // 10. Delete the dealer
      await tx.dealer.delete({ where: { id } });
    });

    this.logger.log(`Dealer ${dealer.code} (${dealer.name}) permanently deleted by ${actor.email}`);
    return { success: true, message: `Dealer '${dealer.name}' (${dealer.code}) and all related records deleted successfully` };
  }

  async deleteAllDealers(actor: AuthUser) {
    const companyId = actor.companyId;
    const whereCompany: any = {};
    if (!actor.isSuperAdmin && !actor.roles.includes('ROLE_SUPER_ADMIN')) {
      whereCompany.companyId = companyId;
    }

    const dealers = await this.prisma.dealer.findMany({
      where: whereCompany,
      select: { id: true, code: true, name: true },
    });

    if (dealers.length === 0) {
      return { success: true, count: 0, message: 'No dealers found to delete' };
    }

    const dealerIds = dealers.map((d) => d.id);

    await this.prisma.$transaction(async (tx) => {
      // 1. Gate passes
      await tx.gatePassItem.deleteMany({
        where: { gatePass: { dealerId: { in: dealerIds } } },
      });
      await tx.gatePass.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 2. Provisional Receipts
      await tx.provisionalReceiptAllocation.deleteMany({ where: { dealerId: { in: dealerIds } } });
      await tx.provisionalReceipt.updateMany({
        where: { partyDealerId: { in: dealerIds } },
        data: { partyDealerId: null },
      });

      // 3. Ledgers
      await tx.dealerLedgerEntry.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 4. Payments
      await tx.dealerPaymentReceipt.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 5. Returns
      await tx.salesReturnItem.deleteMany({
        where: { salesReturn: { dealerId: { in: dealerIds } } },
      });
      await tx.salesReturn.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 6. Invoices
      await tx.salesInvoiceItem.deleteMany({
        where: { salesInvoice: { dealerId: { in: dealerIds } } },
      });
      await tx.salesInvoice.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 7. Orders
      await tx.salesOrderItem.deleteMany({
        where: { salesOrder: { dealerId: { in: dealerIds } } },
      });
      await tx.salesOrder.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 8. Assignments
      await tx.salesOfficerDealerAssignment.deleteMany({ where: { dealerId: { in: dealerIds } } });
      await tx.dealerAssignmentHistory.deleteMany({ where: { dealerId: { in: dealerIds } } });

      // 9. Limits
      await tx.creditLimit.deleteMany({
        where: { entityId: { in: dealerIds }, level: 'DEALER' },
      });

      // 10. Dealers
      await tx.dealer.deleteMany({
        where: { id: { in: dealerIds } },
      });
    });

    this.logger.log(`Purged all ${dealers.length} dealers and related data by ${actor.email}`);
    return {
      success: true,
      count: dealers.length,
      message: `Successfully purged all ${dealers.length} dealers and their associated operational records.`,
    };
  }

  async getDealerMarketHierarchy(dealerId: string, companyId?: string) {
    const includeQuery = {
      territory: {
        include: {
          zone: {
            include: {
              region: {
                include: {
                  businessManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
                  userMarketAssignments: {
                    where: { status: 'ACTIVE' },
                    include: {
                      user: { select: { id: true, firstName: true, lastName: true, phone: true } },
                    },
                  },
                },
              },
              areaManager: { select: { id: true, firstName: true, lastName: true, phone: true } },
              userMarketAssignments: {
                where: { status: 'ACTIVE' },
                include: {
                  user: { select: { id: true, firstName: true, lastName: true, phone: true } },
                },
              },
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
        include: {
          user: { select: { id: true, firstName: true, lastName: true, phone: true } },
        },
      },
    };

    let dealer = await this.prisma.dealer.findFirst({
      where: companyId && companyId !== 'ALL' ? { id: dealerId, companyId } : { id: dealerId },
      include: includeQuery,
    });

    if (!dealer && companyId && companyId !== 'ALL') {
      dealer = await this.prisma.dealer.findFirst({
        where: { id: dealerId },
        include: includeQuery,
      });
    }

    if (!dealer) throw new NotFoundException('Dealer not found');

    const region = dealer.territory?.zone?.region;
    const zone = dealer.territory?.zone;
    const territory = dealer.territory;

    // Resolve Business Manager (BM)
    let bm: any =
      region?.businessManager ||
      region?.userMarketAssignments?.find((u: any) => u.roleScope === 'BUSINESS_MANAGER')?.user ||
      region?.userMarketAssignments?.[0]?.user ||
      null;

    if (!bm && region?.id) {
      const uma = await this.prisma.userMarketAssignment.findFirst({
        where: { regionId: region.id, status: 'ACTIVE' },
        include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      });
      if (uma?.user) bm = uma.user;
    }

    // Resolve Area Manager (AM)
    let am: any =
      zone?.areaManager ||
      zone?.userMarketAssignments?.find((u: any) => u.roleScope === 'AREA_MANAGER')?.user ||
      zone?.userMarketAssignments?.[0]?.user ||
      null;

    if (!am && zone?.id) {
      const uma = await this.prisma.userMarketAssignment.findFirst({
        where: { zoneId: zone.id, status: 'ACTIVE' },
        include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      });
      if (uma?.user) am = uma.user;
    }

    // Resolve Sales Officer (SO)
    let so: any =
      dealer.assignedOfficer ||
      dealer.officerAssignments?.[0]?.user ||
      territory?.salesOfficer ||
      territory?.userMarketAssignments?.find((u: any) => u.roleScope === 'SALES_OFFICER')?.user ||
      territory?.userMarketAssignments?.[0]?.user ||
      null;

    if (!so && territory?.id) {
      const uma = await this.prisma.userMarketAssignment.findFirst({
        where: { territoryId: territory.id, status: 'ACTIVE' },
        include: { user: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      });
      if (uma?.user) so = uma.user;
    }

    const formatPerson = (u: any, fallbackName: string) => {
      if (!u) {
        return {
          id: null,
          name: fallbackName,
          firstName: fallbackName,
          lastName: '',
          phone: null,
        };
      }
      const fName = (u.firstName || '').trim();
      const lName = (u.lastName || '').trim();
      const fullName = [fName, lName].filter(Boolean).join(' ').trim() || fallbackName;
      return {
        id: u.id || null,
        name: fullName,
        firstName: fName || fullName,
        lastName: lName,
        phone: u.phone || null,
      };
    };

    const bmObj = formatPerson(bm, 'Unassigned');
    const amObj = formatPerson(am, 'Unassigned');
    const soObj = formatPerson(so, 'ERP Direct');

    const regionName = (region?.name || '').toLowerCase();
    const cityName = (dealer.city || '').toLowerCase();
    const addressStr = (dealer.address || '').toLowerCase();
    let province = 'Punjab';
    if (/sindh/i.test(regionName) || /karachi|hyderabad|sukkur|larkana/i.test(cityName + ' ' + addressStr)) {
      province = 'Sindh';
    } else if (/kpk|khyber/i.test(regionName) || /peshawar|mardan|swat|abbottabad/i.test(cityName + ' ' + addressStr)) {
      province = 'Khyber Pakhtunkhwa';
    } else if (/baloch/i.test(regionName) || /quetta/i.test(cityName + ' ' + addressStr)) {
      province = 'Balochistan';
    } else if (/islamabad/i.test(regionName) || /islamabad/i.test(cityName + ' ' + addressStr)) {
      province = 'Islamabad Capital Territory';
    }

    return {
      dealerId: dealer.id,
      dealerCode: dealer.code,
      dealerName: dealer.name,
      territoryCode: territory?.code || null,
      regionId: region?.id || null,
      zoneId: zone?.id || null,
      territoryId: territory?.id || null,
      salesOfficerId: soObj.id || null,
      businessManagerId: bmObj.id || null,
      areaManagerId: amObj.id || null,
      dealer: {
        id: dealer.id,
        code: dealer.code,
        name: dealer.name,
        businessName: dealer.businessName,
        city: dealer.city,
        address: dealer.address,
        creditLimit: Number(dealer.creditLimit || 0),
        currentBalance: Number(dealer.currentBalance || 0),
      },
      province,
      hierarchy: {
        province,
        region: region?.name || '—',
        regionCode: region?.code || '',
        businessManager: bmObj.name,
        zone: zone?.name || '—',
        zoneCode: zone?.code || '',
        areaManager: amObj.name,
        territory: territory?.name || '—',
        territoryCode: territory?.code || '',
        salesOfficer: soObj.name,
        dealer: dealer.name,
        dealerCode: dealer.code,
      },
      creditLimit: Number(dealer.creditLimit || 0),
      currentBalance: Number(dealer.currentBalance || 0),
      availableCredit: Math.max(0, Number(dealer.creditLimit || 0) - Number(dealer.currentBalance || 0)),
      businessManager: bmObj,
      areaManager: amObj,
      salesOfficer: soObj,
      region: region
        ? {
            id: region.id,
            code: region.code,
            name: region.name,
            businessManager: bmObj.name,
            manager: bmObj,
          }
        : null,
      zone: zone
        ? {
            id: zone.id,
            code: zone.code,
            name: zone.name,
            areaManager: amObj.name,
            manager: amObj,
          }
        : null,
      territory: territory
        ? {
            id: territory.id,
            code: territory.code,
            name: territory.name,
            salesOfficer: soObj.name,
            officer: soObj,
          }
        : null,
    };
  }

  async getDealerAssignmentHistory(dealerId: string, companyId: string, actor?: AuthUser) {
    const isSuper = actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN') || actor.roles?.includes('SUPER_ADMIN'));
    const where: any = { id: dealerId };
    if (!isSuper && companyId) {
      where.companyId = companyId;
    }
    const dealer = await this.prisma.dealer.findFirst({
      where,
      include: {
        assignedOfficer: { select: { id: true, firstName: true, lastName: true, email: true } },
        territory: { select: { id: true, code: true, name: true, zone: { select: { name: true, region: { select: { name: true } } } } } },
      },
    });
    if (!dealer) throw new NotFoundException('Dealer not found');

    const history = await this.prisma.dealerAssignmentHistory.findMany({
      where: { dealerId },
      include: {
        salesOfficer: { select: { id: true, firstName: true, lastName: true, email: true } },
        territory: { select: { id: true, code: true, name: true, zone: { select: { name: true, region: { select: { name: true } } } } } },
      },
      orderBy: { effectiveFrom: 'desc' },
    });

    if (history.length === 0 && (dealer.assignedOfficer || dealer.territory)) {
      return [
        {
          id: `curr-${dealer.id}`,
          dealerId: dealer.id,
          salesOfficer: dealer.assignedOfficer,
          territory: dealer.territory,
          effectiveFrom: dealer.createdAt,
          effectiveTo: null,
          reason: 'Initial Registration & Market Assignment',
        },
      ];
    }

    return history;
  }


  // ============================
  // SALES ORDERS
  // ============================

  async findAllOrders(
    companyId: string,
    filters?: {
      dealerId?: string;
      salesOfficerId?: string;
      status?: string;
      search?: string;
      acknowledgement?: string;
      fromDate?: string;
      toDate?: string;
      regionId?: string;
      zoneId?: string;
      territoryId?: string;
      schemeId?: string;
      productId?: string;
      batchId?: string;
      limit?: number;
      offset?: number;
    },
    actor?: AuthUser,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const where: any = {};
    if (companyId && companyId !== 'ALL' && companyId !== 'all') {
      where.companyId = companyId;
    } else if (!isSuper) {
      where.companyId = actor?.companyId || companyId;
    }
    if (filters?.dealerId) where.dealerId = filters.dealerId;
    if (filters?.salesOfficerId) where.salesOfficerId = filters.salesOfficerId;
    if (filters?.status && filters.status !== 'ALL') where.status = filters.status;

    if (filters?.acknowledgement) {
      if (filters.acknowledgement === 'ACKNOWLEDGED' || filters.acknowledgement === 'true') {
        where.isAcknowledged = true;
      } else if (filters.acknowledgement === 'PENDING' || filters.acknowledgement === 'false') {
        where.isAcknowledged = false;
      }
    }

    if (filters?.fromDate || filters?.toDate) {
      where.orderDate = {
        ...(filters.fromDate ? { gte: new Date(filters.fromDate) } : {}),
        ...(filters.toDate ? { lte: new Date(filters.toDate) } : {}),
      };
    }

    if (filters?.regionId) where.regionId = filters.regionId;
    if (filters?.zoneId) where.zoneId = filters.zoneId;
    if (filters?.territoryId) where.territoryId = filters.territoryId;

    if (filters?.schemeId) {
      where.OR = [
        ...(where.OR || []),
        { schemeId: filters.schemeId },
        { items: { some: { schemeId: filters.schemeId } } },
      ];
    }

    if (filters?.productId) {
      where.items = {
        ...(where.items || {}),
        some: {
          ...(where.items?.some || {}),
          finishedProductId: filters.productId,
        },
      };
    }

    if (filters?.batchId) {
      where.items = {
        ...(where.items || {}),
        some: {
          ...(where.items?.some || {}),
          batchId: filters.batchId,
        },
      };
    }

    if (filters?.search) {
      where.OR = [
        ...(where.OR || []),
        { orderNumber: { contains: filters.search, mode: 'insensitive' } },
        { dealer: { name: { contains: filters.search, mode: 'insensitive' } } },
        { dealer: { businessName: { contains: filters.search, mode: 'insensitive' } } },
        { dealer: { code: { contains: filters.search, mode: 'insensitive' } } },
        { dealer: { territory: { name: { contains: filters.search, mode: 'insensitive' } } } },
        { dealer: { territory: { code: { contains: filters.search, mode: 'insensitive' } } } },
      ];
    }

    const [total, orders] = await Promise.all([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({
        where,
        include: {
          dealer: {
            select: {
              id: true,
              name: true,
              code: true,
              businessName: true,
              address: true,
              currentBalance: true,
              creditLimit: true,
              phone: true,
              territory: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                  zone: {
                    select: {
                      id: true,
                      name: true,
                      code: true,
                      region: {
                        select: {
                          id: true,
                          name: true,
                          code: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          salesOfficer: { select: { id: true, firstName: true, lastName: true, email: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          rateList: { select: { id: true, code: true, name: true, category: true } },
          scheme: { select: { id: true, code: true, name: true, schemeType: true } },
          items: {
            include: {
              finishedProduct: { select: { id: true, productCode: true, productName: true } },
              rateList: { select: { id: true, code: true, name: true } },
              scheme: { select: { id: true, code: true, name: true } },
            },
          },
          salesInvoices: { select: { id: true, invoiceNumber: true, postingStatus: true, netAmount: true, invoiceDate: true } },
          _count: { select: { salesInvoices: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);

    return { total, data: orders.map((o) => this.serializeOrder(o)) };
  }

  async findOneOrder(id: string, companyId?: string, actor?: AuthUser) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId || actor?.companyId);
    const where: any = { id };
    if (!isSuper && allowedCompanyIds.length > 0) {
      where.companyId = { in: allowedCompanyIds };
    }
    const order = await this.prisma.salesOrder.findFirst({
      where,
      include: {
        dealer: {
          select: {
            id: true,
            name: true,
            code: true,
            businessName: true,
            address: true,
            currentBalance: true,
            creditLimit: true,
            phone: true,
            territory: {
              select: {
                id: true,
                name: true,
                code: true,
                zone: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    region: {
                      select: {
                        id: true,
                        name: true,
                        code: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        salesOfficer: { select: { id: true, firstName: true, lastName: true, email: true } },
        warehouse: { select: { id: true, name: true, code: true } },
        rateList: { select: { id: true, code: true, name: true, category: true } },
        scheme: { select: { id: true, code: true, name: true, schemeType: true } },
        items: {
          include: {
            finishedProduct: { select: { id: true, productCode: true, productName: true, defaultSellingPrice: true } },
            rateList: { select: { id: true, code: true, name: true } },
            scheme: { select: { id: true, code: true, name: true } },
          },
        },
        salesInvoices: { select: { id: true, invoiceNumber: true, postingStatus: true, netAmount: true } },
      },
    });

    if (!order) throw new NotFoundException('Sales order not found');

    // Attach recent payments for admin review context
    const recentPayments = await this.prisma.dealerPaymentReceipt.findMany({
      where: { dealerId: order.dealerId, companyId },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        receiptNumber: true,
        paymentType: true,
        amount: true,
        paymentDate: true,
        bankName: true,
        referenceNumber: true,
        receiptImageUrl: true,
        status: true,
      },
    });

    // Query available stock for each finished product
    const itemsWithStock = await Promise.all(
      order.items.map(async (item) => {
        let availableStock = 0;
        if (item.finishedProductId) {
          const stock = await this.prisma.warehouseStock.findFirst({
            where: {
              companyId,
              finishedProductId: item.finishedProductId,
              ...(order.warehouseId ? { warehouseId: order.warehouseId } : {}),
            },
          });
          availableStock = stock ? Number(stock.quantityOnHand) : 0;
        }
        return {
          ...item,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice),
          totalPrice: Number(item.totalPrice),
          availableStock,
        };
      }),
    );

    return {
      ...this.serializeOrder(order),
      items: itemsWithStock,
      recentPayments: recentPayments.map((p) => ({ ...p, amount: Number(p.amount) })),
    };
  }

  async createOrder(dto: CreateSalesOrderDto, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    if (dto.dealerId === companyId) {
      throw new BadRequestException('A company cannot be selected as a customer dealer. Please select a valid commercial dealer.');
    }

    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    let dealer = await this.prisma.dealer.findFirst({
      where: {
        id: dto.dealerId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId }),
      },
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
      },
    });
    if (!dealer) {
      dealer = await this.prisma.dealer.findFirst({
        where: { id: dto.dealerId },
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
        },
      });
    }
    if (!dealer) throw new NotFoundException('Dealer not found');

    // Section 11 & 16: Validate market scope for non-admin users
    if (!actor.isSuperAdmin && !actor.roles.includes('ROLE_SUPER_ADMIN') && !actor.roles.includes('ROLE_COMPANY_ADMIN')) {
      const assignments = await this.prisma.userMarketAssignment.findMany({
        where: { userId: actor.id, status: 'ACTIVE' },
      });
      if (assignments.length > 0) {
        const authorizedTerritoryIds = new Set<string>();
        for (const ma of assignments) {
          if (ma.territoryId) authorizedTerritoryIds.add(ma.territoryId);
          if (ma.zoneId) {
            const zTerrs = await this.prisma.territory.findMany({ where: { zoneId: ma.zoneId, isActive: true }, select: { id: true } });
            zTerrs.forEach((t) => authorizedTerritoryIds.add(t.id));
          }
          if (ma.regionId) {
            const rTerrs = await this.prisma.territory.findMany({ where: { zone: { regionId: ma.regionId }, isActive: true }, select: { id: true } });
            rTerrs.forEach((t) => authorizedTerritoryIds.add(t.id));
          }
        }
        const hasAccess =
          (dealer.territoryId && authorizedTerritoryIds.has(dealer.territoryId)) ||
          dealer.assignedFieldOfficerId === actor.id;
        if (!hasAccess) {
          throw new ForbiddenException('Cannot create sales order: dealer belongs to an unauthorized territory.');
        }
      }
    }

    // System automatically resolves market hierarchy (Section 13)
    const territoryId = dealer.territoryId ?? null;
    const zoneId = dealer.territory?.zoneId ?? null;
    const regionId = dealer.territory?.zone?.regionId ?? null;
    // Responsible sales officer is resolved from dealer, separate from creator (Section 14 & 15)
    const salesOfficerId = dealer.assignedFieldOfficerId ?? dealer.territory?.managerId ?? dto.salesOfficerId ?? null;
    const areaManagerId = dealer.territory?.zone?.managerId ?? null;
    const businessManagerId = dealer.territory?.zone?.region?.managerId ?? null;
    const createdById = actor.id;

    const orderNumber = await this.documentNumbering.getNextDocumentNumber({
      organizationId,
      companyId,
      documentType: 'SO',
    });

    const paymentTerm = (dto.paymentTerm || 'CASH').toUpperCase();
    const resolvedItems: any[] = [];
    let orderTotalAmount = 0;
    let orderTotalDiscount = 0;
    let orderTotalFreeQty = 0;
    let primarySchemeName: string | null = null;
    let primarySchemeId: string | null = dto.schemeId || null;
    let primaryRateListId: string | null = dto.rateListId || null;
    let primaryRateListVersionId: string | null = dto.rateListVersionId || null;
    let requiresEscalation = false;

    // Server-Authoritative Price Resolution for Each Line Item (Requirement 18, 19, 20, 21, 22, 25)
    for (const item of dto.items) {
      const qty = Number(item.quantity) || 1;
      let unitPrice = Number(item.unitPrice) || 0;
      let baseRate = unitPrice;
      let discountAmount = 0;
      let discountPercent = 0;
      let freeQuantity = 0;
      let totalPrice = unitPrice * qty;
      let breakdown: any = null;
      let appliedCondition = item.commercialCondition || dto.commercialCondition || null;
      let itemSchemeId = item.schemeId || dto.schemeId || null;
      let itemRateListId = item.rateListId || dto.rateListId || null;
      let itemRateListVersionId = item.rateListVersionId || dto.rateListVersionId || null;

      const canManualOverride = Boolean(
        actor.isSuperAdmin ||
        actor.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'SUPER_ADMIN', 'ADMIN', 'ROLE_COMPANY_ADMIN', 'BUSINESS_MANAGER', 'AREA_MANAGER'].includes(r.toUpperCase())),
      );
      let resolvedRateFound = true;
      let resolvedOriginalBaseRate = 0;
      let resolvedOriginalDiscountPct = 0;

      if (item.finishedProductId) {
        // Resolve authoritative pricing from backend Scheme -> Rate List engine
        const resolved = await this.pricingService.resolvePrice(
          {
            companyId,
            dealerId: dto.dealerId,
            finishedProductId: item.finishedProductId,
            quantity: qty,
            orderDate: dto.orderDate,
            paymentTerm,
            requestedCondition: item.commercialCondition || dto.commercialCondition,
            requestedSchemeId: itemSchemeId || undefined,
            requestedRateListId: itemRateListId || undefined,
            requestedRate: canManualOverride && item.unitPrice ? Number(item.unitPrice) : undefined,
            pricingPhase: dto.pricingPhase,
          },
          actor,
        );

        resolvedRateFound = resolved.rateFound !== false;
        resolvedOriginalBaseRate = resolved.baseRate;
        resolvedOriginalDiscountPct = resolved.discountPercent;
        baseRate = resolved.baseRate;
        unitPrice = resolved.finalUnitRate;
        discountPercent = resolved.discountPercent;
        discountAmount = resolved.discountAmount;
        freeQuantity = resolved.freeQuantity;
        totalPrice = resolved.finalAmount;
        breakdown = resolved.discountComponents;
        appliedCondition = resolved.commercialCondition || appliedCondition;
        itemSchemeId = resolved.schemeId || itemSchemeId;
        itemRateListId = resolved.rateListId || itemRateListId;
        itemRateListVersionId = resolved.rateListVersionId || itemRateListVersionId;

        if (resolved.approvalRequired) {
          requiresEscalation = true;
          this.logger.debug(`Item ${item.productName} requires escalation: ${resolved.reason}`);
        }
        if (!primarySchemeName && resolved.schemeName) {
          primarySchemeName = resolved.schemeName;
        }
        if (!primarySchemeId && resolved.schemeId) {
          primarySchemeId = resolved.schemeId;
        }
        if (!primaryRateListId && resolved.rateListId) {
          primaryRateListId = resolved.rateListId;
        }
        if (!primaryRateListVersionId && resolved.rateListVersionId) {
          primaryRateListVersionId = resolved.rateListVersionId;
        }
      }

      // Section 1, 2, 3: Authorized User Manual Overrides for Base Price and Discounts
      // Overrides apply ONLY to this Sales Order line, master Rate List remains untouched,
      // and an audit record of the override is preserved in discountBreakdown.
      const customBaseRate = (item as any).baseRate !== undefined && (item as any).baseRate !== null && !isNaN(Number((item as any).baseRate))
        ? Number((item as any).baseRate)
        : ((item as any).basePrice !== undefined && !isNaN(Number((item as any).basePrice)) ? Number((item as any).basePrice) : null);

      if (!resolvedRateFound) {
        if (!canManualOverride || customBaseRate === null || customBaseRate <= 0) {
          throw new BadRequestException(
            `No applicable rate found for ${item.productName || 'this product'} under the selected scheme.`,
          );
        }
      }

      let hasManualOverride = false;
      if (customBaseRate !== null && customBaseRate > 0 && canManualOverride) {
        if (Math.abs(customBaseRate - baseRate) > 0.01) {
          hasManualOverride = true;
        }
        baseRate = customBaseRate;
      }

      if (canManualOverride && (item as any).discountAmount !== undefined && (item as any).discountAmount !== null && !isNaN(Number((item as any).discountAmount))) {
        const reqDiscAmt = Math.max(0, Number((item as any).discountAmount));
        if (Math.abs(reqDiscAmt - discountAmount) > 0.01) {
          hasManualOverride = true;
          discountAmount = reqDiscAmt;
          discountPercent = baseRate > 0 ? Number(((discountAmount / baseRate) * 100).toFixed(2)) : 0;
        }
      } else if (canManualOverride && (item as any).discountPercent !== undefined && (item as any).discountPercent !== null && !isNaN(Number((item as any).discountPercent))) {
        const reqDiscPct = Math.max(0, Math.min(100, Number((item as any).discountPercent)));
        if (Math.abs(reqDiscPct - discountPercent) > 0.01) {
          hasManualOverride = true;
          discountPercent = reqDiscPct;
          discountAmount = Number(((baseRate * discountPercent) / 100).toFixed(2));
        }
      } else if (hasManualOverride) {
        discountAmount = Number(((baseRate * discountPercent) / 100).toFixed(2));
      }

      unitPrice = Number(Math.max(0, baseRate - discountAmount).toFixed(2));
      totalPrice = Number((unitPrice * qty).toFixed(2));

      if (hasManualOverride) {
        const existingArr = Array.isArray(breakdown) ? [...breakdown] : [];
        existingArr.push({
          name: 'Manual Price Override Audit',
          type: 'MANUAL_OVERRIDE',
          value: discountPercent,
          calculatedAmount: discountAmount,
          overriddenBy: actor.id,
          overriddenAt: new Date().toISOString(),
          originalBaseRate: resolvedOriginalBaseRate,
          originalDiscountPercent: resolvedOriginalDiscountPct,
          overriddenBaseRate: baseRate,
          overriddenDiscountPercent: discountPercent,
          overriddenNetUnitRate: unitPrice,
        });
        breakdown = existingArr;
      }

      // Warehouse & Batch Available Stock Validation (excluding reserved stock!)
      let itemBatchId = (item as any).batchId || null;
      let itemBatchNumber = (item as any).batchNumber || null;

      if (item.finishedProductId) {
        if (dto.warehouseId) {
          const [whStock, openReserved] = await Promise.all([
            this.prisma.warehouseStock.findFirst({
              where: {
                companyId,
                warehouseId: dto.warehouseId,
                finishedProductId: item.finishedProductId,
                itemType: 'FINISHED_PRODUCT',
              },
            }),
            this.prisma.salesOrderItem.aggregate({
              where: {
                finishedProductId: item.finishedProductId,
                salesOrder: {
                  companyId,
                  warehouseId: dto.warehouseId,
                  status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
                  salesInvoices: { none: { postingStatus: 'POSTED' } },
                },
              },
              _sum: { quantity: true },
            }),
          ]);
          if (whStock) {
            const availWh = Math.max(0, Number(whStock.quantityOnHand) - Number(openReserved?._sum?.quantity || 0));
            if (availWh < qty) {
              throw new BadRequestException(
                `Insufficient warehouse available stock for ${item.productName}. Available (after reservations): ${availWh}, Requested: ${qty}`,
              );
            }
          }
        }

        let batch = null;
        if (itemBatchId) {
          batch = await this.prisma.productBatch.findFirst({ where: { id: itemBatchId, companyId } });
        } else if (itemBatchNumber) {
          batch = await this.prisma.productBatch.findFirst({
            where: { finishedProductId: item.finishedProductId, companyId, batchNumber: itemBatchNumber },
          });
        } else {
          batch = await this.prisma.productBatch.findFirst({
            where: { finishedProductId: item.finishedProductId, companyId, isActive: true },
          });
        }

        if (batch) {
          itemBatchId = batch.id;
          itemBatchNumber = batch.batchNumber;
          if (batch.expiryDate && new Date(batch.expiryDate) < new Date()) {
            throw new BadRequestException(
              `Batch ${batch.batchNumber} for product ${item.productName} has expired on ${new Date(batch.expiryDate).toLocaleDateString()}. Cannot create order with expired batch.`,
            );
          }
          const batchReservedAgg = await this.prisma.salesOrderItem.aggregate({
            where: {
              batchId: batch.id,
              salesOrder: {
                companyId,
                ...(dto.warehouseId ? { warehouseId: dto.warehouseId } : {}),
                status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
                salesInvoices: { none: { postingStatus: 'POSTED' } },
              },
            },
            _sum: { quantity: true },
          });
          const batchReserved = Math.max(Number(batch.allocatedQuantity || 0), Number(batchReservedAgg?._sum?.quantity || 0));
          const netBatchAvail = Math.max(0, Number(batch.availableQuantity) - batchReserved);
          if (netBatchAvail < qty) {
            throw new BadRequestException(
              `Insufficient batch stock for ${item.productName} (Batch ${batch.batchNumber}). Available: ${netBatchAvail}, Requested: ${qty}`,
            );
          }
        }
      }

      orderTotalAmount += totalPrice;
      orderTotalDiscount += (discountAmount * qty);
      orderTotalFreeQty += freeQuantity;

      resolvedItems.push({
        id: uuidv7(),
        finishedProductId: item.finishedProductId ?? null,
        batchId: itemBatchId,
        batchNumber: itemBatchNumber,
        rateListId: itemRateListId,
        rateListVersionId: itemRateListVersionId,
        schemeId: itemSchemeId,
        productName: item.productName,
        packing: item.packing ?? null,
        quantity: qty,
        baseRate,
        unitPrice,
        discountPercent,
        discountAmount,
        freeQuantity,
        totalPrice,
        commercialCondition: appliedCondition,
        pricingBreakdown: breakdown ? breakdown : undefined,
      });
    }

    // Centralized 5-tier Hierarchical Credit Control (Requirements 12, 15, 17, 18, 19, 20, 21, 23, 24)
    let creditResult: any = null;
    let isCreditHold = false;
    let creditHoldReason: string | null = null;

    if (paymentTerm === 'CREDIT') {
      creditResult = await this.creditControlService.checkCredit({
        companyId,
        dealerId: dto.dealerId,
        salesOfficerId: salesOfficerId ?? undefined,
        territoryId: territoryId ?? undefined,
        zoneId: zoneId ?? undefined,
        regionId: regionId ?? undefined,
        orderAmount: orderTotalAmount,
        paymentTerm: 'CREDIT',
      });

      if (!creditResult.overall.allowed) {
        isCreditHold = true;
        creditHoldReason = `Credit Limit Exceeded at ${creditResult.overall.blockingLevel} tier: ${creditResult.overall.reason}`;
        this.logger.warn(`Order ${orderNumber} placed on CREDIT_HOLD: ${creditHoldReason}`);
      }
    }

    const orderStatus = isCreditHold ? 'CREDIT_HOLD' : 'PENDING';
    const finalReason = isCreditHold
      ? creditHoldReason
      : (requiresEscalation ? 'Pending manager approval: Line items exceed standard role pricing authority' : null);

    const order = await this.prisma.salesOrder.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId,
        orderNumber,
        dealerId: dto.dealerId,
        salesOfficerId,
        territoryId,
        zoneId,
        regionId,
        areaManagerId,
        businessManagerId,
        createdById,
        warehouseId: dto.warehouseId ?? null,
        orderDate: dto.orderDate ? new Date(dto.orderDate) : new Date(),
        status: orderStatus as any,
        rejectionReason: finalReason,
        totalAmount: orderTotalAmount,
        discountAmount: orderTotalDiscount,
        freeQuantityTotal: orderTotalFreeQty,
        paymentTerm,
        pricingPhase: dto.pricingPhase ?? 'CASH',
        rateListId: primaryRateListId,
        rateListVersionId: primaryRateListVersionId,
        schemeId: primarySchemeId,
        appliedSchemeName: primarySchemeName,
        commercialCondition: dto.commercialCondition ?? (primarySchemeName || null),
        documentFormat: dto.documentFormat ?? 'COMMERCIAL_FULL',
        notes: dto.notes ?? null,
        items: {
          create: resolvedItems,
        },
      },
      include: {
        dealer: { select: { id: true, name: true, code: true, creditLimit: true, currentBalance: true } },
        salesOfficer: { select: { id: true, firstName: true, lastName: true } },
        territory: { select: { id: true, name: true, code: true } },
        zone: { select: { id: true, name: true, code: true } },
        region: { select: { id: true, name: true, code: true } },
        rateList: { select: { id: true, code: true, name: true } },
        scheme: { select: { id: true, code: true, name: true } },
        items: true,
      },
    });

    this.logger.log(`Sales Order created: ${orderNumber} for dealer ${dealer.name} | Total: ${orderTotalAmount} PKR | Scheme: ${primarySchemeName || 'Standard'}`);
    return this.serializeOrder(order);
  }


  /**
   * Update / customize sales order details, items, or quantities.
   * Allows sales manager to adjust requested quantity (e.g. 100 -> 50) and update line items.
   */
  async updateOrder(
    id: string,
    dto: {
      companyId?: string;
      warehouseId?: string;
      notes?: string;
      orderDate?: string | Date;
      rateListId?: string;
      rateListVersionId?: string;
      schemeId?: string;
      appliedSchemeName?: string;
      commercialCondition?: string;
      paymentTerm?: string;
      discountAmount?: number;
      freeQuantityTotal?: number;
      items?: Array<{
        id?: string;
        finishedProductId?: string;
        rateListId?: string;
        rateListVersionId?: string;
        schemeId?: string;
        productName: string;
        packing?: string;
        quantity: number;
        baseRate?: number;
        unitPrice: number;
        discountPercent?: number;
        discountAmount?: number;
        freeQuantity?: number;
        totalPrice?: number;
        commercialCondition?: string;
        pricingBreakdown?: any;
      }>;
    },
    actor: AuthUser,
    queryCompanyId?: string,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const targetCompId = dto?.companyId || queryCompanyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompId);
    if (dto?.companyId && !allowedCompanyIds.includes(dto.companyId)) {
      allowedCompanyIds.push(dto.companyId);
    }
    const where: any = { id };
    if (!isSuper && allowedCompanyIds.length > 0) {
      where.companyId = { in: allowedCompanyIds };
    }
    const order = await this.prisma.salesOrder.findFirst({
      where,
      include: { items: true },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status === 'CONVERTED_TO_SALE') {
      throw new BadRequestException('Cannot modify order that has already been converted to sales invoice');
    }

    return this.transactionService.runInTransaction(async (tx) => {
      let totalAmount = Number(order.totalAmount);
      let totalDiscount = dto.discountAmount !== undefined ? Number(dto.discountAmount) : Number(order.discountAmount || 0);
      let totalFreeQty = dto.freeQuantityTotal !== undefined ? Number(dto.freeQuantityTotal) : Number(order.freeQuantityTotal || 0);

      if (dto.items && Array.isArray(dto.items)) {
        totalAmount = dto.items.reduce(
          (sum, it) => sum + (Number(it.totalPrice) || (Number(it.quantity) * Number(it.unitPrice))),
          0,
        );

        if (dto.discountAmount === undefined) {
          totalDiscount = dto.items.reduce(
            (sum, it) => sum + (Number(it.discountAmount || 0) * Number(it.quantity || 1)),
            0,
          );
        }
        if (dto.freeQuantityTotal === undefined) {
          totalFreeQty = dto.items.reduce(
            (sum, it) => sum + Number(it.freeQuantity || 0),
            0,
          );
        }

        // Delete existing items and insert customized items
        await tx.salesOrderItem.deleteMany({ where: { salesOrderId: id } });
        await tx.salesOrderItem.createMany({
          data: dto.items.map((item) => ({
            id: uuidv7(),
            salesOrderId: id,
            finishedProductId: item.finishedProductId ?? null,
            rateListId: item.rateListId ?? dto.rateListId ?? order.rateListId ?? null,
            rateListVersionId: item.rateListVersionId ?? dto.rateListVersionId ?? order.rateListVersionId ?? null,
            schemeId: item.schemeId ?? dto.schemeId ?? order.schemeId ?? null,
            productName: item.productName,
            packing: item.packing ?? null,
            quantity: Number(item.quantity),
            baseRate: item.baseRate !== undefined ? Number(item.baseRate) : Number(item.unitPrice),
            unitPrice: Number(item.unitPrice),
            discountPercent: item.discountPercent !== undefined ? Number(item.discountPercent) : 0,
            discountAmount: item.discountAmount !== undefined ? Number(item.discountAmount) : 0,
            freeQuantity: item.freeQuantity !== undefined ? Number(item.freeQuantity) : 0,
            totalPrice: Number(item.totalPrice) || (Number(item.quantity) * Number(item.unitPrice)),
            commercialCondition: item.commercialCondition ?? dto.commercialCondition ?? order.commercialCondition ?? null,
            pricingBreakdown: item.pricingBreakdown ?? undefined,
          })),
        });
      }

      let appliedSchemeName = dto.appliedSchemeName;
      if (dto.schemeId && !appliedSchemeName) {
        const sc = await tx.pricingScheme.findUnique({ where: { id: dto.schemeId }, select: { name: true } });
        if (sc) appliedSchemeName = sc.name;
      } else if (dto.schemeId === null || dto.schemeId === '') {
        appliedSchemeName = undefined;
      }

      const updated = await tx.salesOrder.update({
        where: { id },
        data: {
          warehouseId: dto.warehouseId !== undefined ? dto.warehouseId : order.warehouseId,
          notes: dto.notes !== undefined ? dto.notes : order.notes,
          orderDate: dto.orderDate ? new Date(dto.orderDate) : order.orderDate,
          rateListId: dto.rateListId !== undefined ? (dto.rateListId || null) : order.rateListId,
          rateListVersionId: dto.rateListVersionId !== undefined ? (dto.rateListVersionId || null) : order.rateListVersionId,
          schemeId: dto.schemeId !== undefined ? (dto.schemeId || null) : order.schemeId,
          appliedSchemeName: appliedSchemeName !== undefined ? appliedSchemeName : order.appliedSchemeName,
          commercialCondition: dto.commercialCondition !== undefined ? dto.commercialCondition : order.commercialCondition,
          paymentTerm: dto.paymentTerm !== undefined ? dto.paymentTerm : order.paymentTerm,
          discountAmount: totalDiscount,
          freeQuantityTotal: totalFreeQty,
          totalAmount,
        },
        include: {
          dealer: { select: { id: true, name: true, code: true } },
          salesOfficer: { select: { id: true, firstName: true, lastName: true } },
          rateList: { select: { id: true, code: true, name: true } },
          scheme: { select: { id: true, code: true, name: true } },
          items: true,
        },
      });

      this.logger.log(`Sales Order ${order.orderNumber} updated by ${actor.email}. Total: ${totalAmount} | Scheme: ${appliedSchemeName || 'None'}`);
      return this.serializeOrder(updated);
    });
  }

  /**
   * Approve or reject a sales order.
   * This is the SINGLE record — mobile sees the same status change immediately.
   */
  async approveOrRejectOrder(
    id: string,
    dto: ApproveSalesOrderDto & { companyId?: string },
    actor: AuthUser,
    queryCompanyId?: string,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const targetCompId = dto?.companyId || queryCompanyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompId);
    if (dto?.companyId && !allowedCompanyIds.includes(dto.companyId)) {
      allowedCompanyIds.push(dto.companyId);
    }
    const where: any = { id };
    if (!isSuper && allowedCompanyIds.length > 0) {
      where.companyId = { in: allowedCompanyIds };
    }
    const order = await this.prisma.salesOrder.findFirst({
      where,
    });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status !== 'PENDING') {
      throw new BadRequestException(`Order is already ${order.status}`);
    }

    const newStatus = dto.approved ? 'APPROVED' : 'REJECTED';

    const updated = await this.prisma.salesOrder.update({
      where: { id },
      data: {
        status: newStatus,
        rejectionReason: dto.approved ? null : (dto.rejectionReason ?? null),
        approvedAt: dto.approved ? new Date() : null,
        approvedById: dto.approved ? actor.id : null,
      },
    });

    // Notify the sales officer who created the order
    if (order.salesOfficerId) {
      await this.notificationService.dispatch({
        recipientId: order.salesOfficerId,
        organizationId: order.organizationId,
        companyId: order.companyId,
        templateCode: dto.approved ? 'SO_APPROVED' : 'SO_REJECTED',
        channel: NotificationChannel.IN_APP,
        title: `Sales Order ${dto.approved ? 'Approved' : 'Rejected'}`,
        body: `Order ${order.orderNumber} has been ${newStatus.toLowerCase()}`,
        data: {
          orderNumber: order.orderNumber,
          status: newStatus,
          reason: dto.rejectionReason,
        },
      });
    }

    this.logger.log(`Sales Order ${order.orderNumber} → ${newStatus} by ${actor.email}`);
    return this.serializeOrder(updated);
  }

  async approveOrder(id: string, dto: ApproveSalesOrderDto, actor: AuthUser, queryCompanyId?: string) {
    return this.approveOrRejectOrder(id, { ...dto, approved: true }, actor, queryCompanyId);
  }

  async rejectOrder(id: string, rejectionReason: string, actor: AuthUser, queryCompanyId?: string) {
    return this.approveOrRejectOrder(id, { approved: false, rejectionReason }, actor, queryCompanyId);
  }

  async updateAcknowledgement(id: string, isAcknowledged: boolean, actor: AuthUser) {
    const existing = await this.prisma.salesOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Sales Order ${id} not found`);
    }

    const updated = await this.prisma.salesOrder.update({
      where: { id },
      data: {
        isAcknowledged: Boolean(isAcknowledged),
        acknowledgedAt: isAcknowledged ? new Date() : null,
      },
      include: {
        dealer: {
          select: {
            id: true,
            name: true,
            code: true,
            businessName: true,
            address: true,
            currentBalance: true,
            creditLimit: true,
            phone: true,
            territory: {
              select: {
                id: true,
                name: true,
                code: true,
                zone: {
                  select: {
                    id: true,
                    name: true,
                    code: true,
                    region: {
                      select: {
                        id: true,
                        name: true,
                        code: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        salesOfficer: { select: { id: true, firstName: true, lastName: true, email: true } },
        warehouse: { select: { id: true, name: true, code: true } },
        rateList: { select: { id: true, code: true, name: true } },
        scheme: { select: { id: true, code: true, name: true } },
        items: true,
      },
    });

    this.logger.log(`Sales Order ${existing.orderNumber} acknowledgement set to ${isAcknowledged} by ${actor.email}`);
    return this.serializeOrder(updated);
  }

  // ============================
  // CONVERT ORDER → SALE (ATOMIC)
  // ============================

  /**
   * Convert an APPROVED order to a Sales Invoice.
   * Idempotent: order can only be converted once (CONVERTED_TO_SALE).
   * Atomic: Invoice + Stock - + Dealer Ledger in one transaction.
   */
  async convertOrderToSale(
    orderId: string,
    dto: Partial<CreateSalesInvoiceDto> & { companyId?: string },
    actor: AuthUser,
    queryCompanyId?: string,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const targetCompId = (dto as any)?.companyId || queryCompanyId || actor.companyId;
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(targetCompId);
    if ((dto as any)?.companyId && !allowedCompanyIds.includes((dto as any).companyId)) {
      allowedCompanyIds.push((dto as any).companyId);
    }
    const where: any = { id: orderId };
    if (!isSuper && allowedCompanyIds.length > 0) {
      where.companyId = { in: allowedCompanyIds };
    }
    const order = await this.prisma.salesOrder.findFirst({
      where,
      include: {
        items: { include: { finishedProduct: true } },
        dealer: {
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
          },
        },
      },
    });

    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status !== 'APPROVED') {
      throw new BadRequestException(`Order must be APPROVED to convert. Current status: ${order.status}`);
    }
    if (order.status === 'CONVERTED_TO_SALE' as any) {
      throw new ConflictException('Order already converted to sale');
    }

    // Requirement 21: Validate Invoice Date against Scheme Invoice Period
    if (order.schemeId) {
      const scheme = await this.prisma.pricingScheme.findUnique({
        where: { id: order.schemeId },
      });
      if (scheme) {
        const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : new Date();
        const invStart = scheme.invoiceStartDate || scheme.startDate || scheme.effectiveFrom;
        const invEnd = scheme.invoiceEndDate || scheme.endDate || scheme.effectiveTo;
        if (invStart && invoiceDate < invStart) {
          const periodStr = `${new Date(invStart).toLocaleDateString()} to ${invEnd ? new Date(invEnd).toLocaleDateString() : 'ongoing'}`;
          throw new BadRequestException(`This Scheme '${scheme.name}' is not valid for the selected invoice date. Valid invoice period: ${periodStr}`);
        }
        if (invEnd && invoiceDate > invEnd) {
          const periodStr = `${new Date(invStart).toLocaleDateString()} to ${new Date(invEnd).toLocaleDateString()}`;
          throw new BadRequestException(`This Scheme '${scheme.name}' is not valid for the selected invoice date. Valid invoice period: ${periodStr}`);
        }
      }
    }

    const warehouseId = dto.warehouseId ?? order.warehouseId;
    if (!warehouseId) throw new BadRequestException('Warehouse required for sale posting');

    // Section 24: Credit check before order conversion / sale posting
    if (order.paymentTerm === 'CREDIT') {
      const dealer = order.dealer;
      const territoryId = dealer?.territoryId ?? null;
      const zoneId = dealer?.territory?.zoneId ?? null;
      const regionId = dealer?.territory?.zone?.regionId ?? null;
      const salesOfficerId = order.salesOfficerId ?? dto.salesOfficerId ?? dealer?.assignedFieldOfficerId ?? dealer?.territory?.managerId ?? null;

      const creditCheck = await this.creditControlService.checkCredit({
        companyId: order.companyId,
        dealerId: order.dealerId,
        salesOfficerId: salesOfficerId ?? undefined,
        territoryId: territoryId ?? undefined,
        zoneId: zoneId ?? undefined,
        regionId: regionId ?? undefined,
        orderAmount: Number(order.totalAmount || 0),
        paymentTerm: 'CREDIT',
        orderId: order.id,
      });

      if (!creditCheck.overall.allowed) {
        throw new BadRequestException(
          `Cannot convert order to sale: Credit limit exceeded at ${creditCheck.overall.blockingLevel} tier: ${creditCheck.overall.reason}. An authorized Credit Override is required.`,
        );
      }
    }

    return this.transactionService.runInTransaction(async (tx) => {
      const organizationId = order.organizationId;
      const companyId = order.companyId;

      const invoiceNumber = await this.documentNumbering.getNextDocumentNumber({
        organizationId,
        companyId,
        documentType: 'SINV',
      });

      // Resolve immutable 7-tier market attribution snapshot
      const dealer = order.dealer;
      const territoryId = dealer?.territoryId ?? null;
      const zoneId = dealer?.territory?.zoneId ?? null;
      const regionId = dealer?.territory?.zone?.regionId ?? null;
      const salesOfficerId = order.salesOfficerId ?? dto.salesOfficerId ?? dealer?.assignedFieldOfficerId ?? dealer?.territory?.managerId ?? null;
      const areaManagerId = dealer?.territory?.zone?.managerId ?? null;
      const businessManagerId = dealer?.territory?.zone?.region?.managerId ?? null;

      // Support customized/allocated item quantities on conversion (e.g. manager approves 50 instead of 100)
      const customItems = (dto as any).items && Array.isArray((dto as any).items) && (dto as any).items.length > 0
        ? (dto as any).items
        : null;

      if (customItems) {
        await tx.salesOrderItem.deleteMany({ where: { salesOrderId: order.id } });
        await tx.salesOrderItem.createMany({
          data: customItems.map((item: any) => ({
            id: uuidv7(),
            salesOrderId: order.id,
            finishedProductId: item.finishedProductId ?? null,
            batchId: item.batchId ?? null,
            batchNumber: item.batchNumber ?? null,
            rateListId: item.rateListId ?? order.rateListId ?? null,
            rateListVersionId: item.rateListVersionId ?? order.rateListVersionId ?? null,
            schemeId: item.schemeId ?? order.schemeId ?? null,
            productName: item.productName,
            packing: item.packing ?? null,
            quantity: Number(item.quantity),
            baseRate: item.baseRate !== undefined ? Number(item.baseRate) : Number(item.rate ?? item.unitPrice),
            unitPrice: Number(item.rate ?? item.unitPrice),
            discountPercent: item.discountPercent !== undefined ? Number(item.discountPercent) : 0,
            discountAmount: item.discountAmount !== undefined ? Number(item.discountAmount) : 0,
            freeQuantity: item.freeQuantity !== undefined ? Number(item.freeQuantity) : 0,
            totalPrice: Number(item.totalPrice) || (Number(item.quantity) * Number(item.rate ?? item.unitPrice)),
            commercialCondition: item.commercialCondition ?? order.commercialCondition ?? null,
          })),
        });
      }

      const activeItems = customItems || order.items;
      const netAmount = dto.netAmount ?? activeItems.reduce(
        (sum: number, it: any) => sum + (Number(it.totalPrice) || (Number(it.quantity) * Number(it.rate ?? it.unitPrice))),
        0,
      );

      // Resolve batches, validate expiry, decrement batch quantities, and build invoice items
      const resolvedInvoiceItems: any[] = [];
      let defaultBatchNumber: string | null = dto.batchNumber ?? null;

      for (const item of activeItems) {
        const qty = Number(item.quantity);
        const unitRate = Number(item.rate ?? item.unitPrice);
        const baseRate = item.baseRate ? Number(item.baseRate) : unitRate;
        const lineNet = Number(item.totalPrice) || (qty * unitRate);
        const lineGross = baseRate * qty;
        const lineDisc = Math.max(0, lineGross - lineNet);

        let itemBatchId = item.batchId ?? null;
        let itemBatchNumber = item.batchNumber ?? null;

        if (item.finishedProductId) {
          let batch = null;
          if (itemBatchId) {
            batch = await tx.productBatch.findUnique({ where: { id: itemBatchId } });
          } else if (itemBatchNumber) {
            batch = await tx.productBatch.findFirst({
              where: { finishedProductId: item.finishedProductId, batchNumber: itemBatchNumber },
            });
          } else {
            batch = await tx.productBatch.findFirst({
              where: { finishedProductId: item.finishedProductId, isActive: true },
            });
          }

          if (batch) {
            itemBatchId = batch.id;
            itemBatchNumber = batch.batchNumber;
            if (!defaultBatchNumber) {
              defaultBatchNumber = batch.batchNumber;
            }
            if (batch.expiryDate && new Date(batch.expiryDate) < new Date()) {
              throw new BadRequestException(
                `Batch ${batch.batchNumber} for product ${item.productName} has expired on ${new Date(batch.expiryDate).toLocaleDateString()}. Cannot convert order to sale with expired batch.`,
              );
            }
            // Atomic conditional batch decrement (prevents concurrent postings from overselling batch stock)
            const decResult = await tx.productBatch.updateMany({
              where: {
                id: batch.id,
                availableQuantity: { gte: qty },
              },
              data: {
                availableQuantity: { decrement: qty },
              },
            });
            if (decResult.count === 0) {
              throw new BadRequestException(
                `Insufficient batch stock for ${item.productName} (Batch ${batch.batchNumber}). Concurrent order depleted available batch quantity.`,
              );
            }
          }
        }

        resolvedInvoiceItems.push({
          id: uuidv7(),
          finishedProductId: item.finishedProductId ?? null,
          batchId: itemBatchId,
          batchNumber: itemBatchNumber,
          productName: item.productName,
          packing: item.packing ?? null,
          quantity: qty,
          rate: unitRate,
          grossAmount: lineGross,
          discountAmount: lineDisc,
          taxAmount: 0,
          netAmount: lineNet,
        });
      }

      // 1. Create Sales Invoice carrying all data from the order + immutable snapshot
      const invoice = await tx.salesInvoice.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          invoiceNumber,
          salesOrderId: order.id,
          dealerId: order.dealerId,
          salesOfficerId,
          territoryId,
          zoneId,
          areaManagerId,
          regionId,
          businessManagerId,
          documentFormat: dto.documentFormat ?? (order as any).documentFormat ?? 'COMMERCIAL_FULL',
          pricingPhase: dto.pricingPhase ?? (order as any).pricingPhase ?? 'CASH',
          commercialCondition: dto.commercialCondition ?? (order as any).commercialCondition ?? null,
          isDeliveryChallan: dto.isDeliveryChallan ?? false,
          batchNumber: defaultBatchNumber,
          cartons: dto.cartons ?? null,
          schemeDescription: dto.schemeDescription ?? order.appliedSchemeName ?? (order as any).scheme?.name ?? null,
          warehouseId,
          invoiceDate: new Date(),
          postingStatus: 'POSTED',
          grossAmount: netAmount,
          discountAmount: dto.discountAmount ?? 0,
          taxAmount: dto.taxAmount ?? 0,
          netAmount,
          notes: dto.notes ?? null,
          createdById: actor.id,
          postedAt: new Date(),
          items: {
            create: resolvedInvoiceItems,
          },
        },
        include: {
          items: true,
          dealer: true,
          warehouse: true,
          salesOrder: {
            include: {
              salesOfficer: {
                select: { id: true, firstName: true, lastName: true, phone: true },
              },
            },
          },
        },
      });

      // 2. Decrease stock for each sold product
      for (const item of activeItems) {
        if (item.finishedProductId) {
          await this.inventoryService.applyMovement(tx, {
            organizationId,
            companyId,
            warehouseId,
            itemType: 'FINISHED_PRODUCT',
            finishedProductId: item.finishedProductId,
            quantityChange: -Number(item.quantity),
            transactionType: 'SALE',
            referenceId: invoice.id,
            referenceNumber: invoiceNumber,
            notes: `Sale to ${order.dealer?.name}`,
          });
        }
      }

      // 3. Dealer Ledger: debit (dealer now owes us)
      await this.dealerLedger.postEntry(tx, {
        organizationId,
        companyId,
        dealerId: order.dealerId,
        entryType: 'SALE_INVOICE',
        referenceId: invoice.id,
        voucherNumber: invoiceNumber,
        description: `Sales Invoice ${invoiceNumber}`,
        debit: netAmount,
        credit: 0,
        salesInvoiceId: invoice.id,
      });

      // 4. General Ledger: Double-entry balanced posting (Section 4 & 60)
      const taxAmt = Number(dto.taxAmount || 0);
      const revAmt = netAmount - taxAmt;
      await this.financeService.postJournalEntry(tx, {
        organizationId,
        companyId,
        entryNumber: `JV-${invoiceNumber}`,
        entryDate: new Date(),
        entryType: 'SALES_INVOICE',
        referenceType: 'SALES_INVOICE',
        referenceId: invoice.id,
        referenceNumber: invoiceNumber,
        description: `Sales Invoice ${invoiceNumber} - ${order.dealer?.name}`,
        createdById: actor.id,
        lines: [
          {
            accountCode: '1100', // Accounts Receivable (Asset)
            debit: netAmount,
            credit: 0,
            dealerId: order.dealerId,
            salesOfficerId: salesOfficerId ?? undefined,
            territoryId: territoryId ?? undefined,
            zoneId: zoneId ?? undefined,
            regionId: regionId ?? undefined,
            description: `Receivable from ${order.dealer?.name}`,
          },
          ...(taxAmt > 0
            ? [
              {
                accountCode: '4000', // Sales Revenue (Revenue)
                debit: 0,
                credit: revAmt,
                salesOfficerId: salesOfficerId ?? undefined,
                territoryId: territoryId ?? undefined,
                zoneId: zoneId ?? undefined,
                regionId: regionId ?? undefined,
                description: 'Sales Revenue',
              },
              {
                accountCode: '2100', // Tax Payable (Liability)
                debit: 0,
                credit: taxAmt,
                salesOfficerId: salesOfficerId ?? undefined,
                territoryId: territoryId ?? undefined,
                zoneId: zoneId ?? undefined,
                regionId: regionId ?? undefined,
                description: 'Sales Tax Payable',
              },
            ]
            : [
              {
                accountCode: '4000', // Sales Revenue (Revenue)
                debit: 0,
                credit: netAmount,
                salesOfficerId: salesOfficerId ?? undefined,
                territoryId: territoryId ?? undefined,
                zoneId: zoneId ?? undefined,
                regionId: regionId ?? undefined,
                description: 'Sales Revenue',
              },
            ]),
        ],
      });

      // 5. Mark order as CONVERTED (idempotency guard)
      await tx.salesOrder.update({
        where: { id: orderId },
        data: { status: 'CONVERTED_TO_SALE' },
      });

      this.logger.log(
        `Order ${order.orderNumber} converted → Invoice ${invoiceNumber} | Net: ${netAmount}`,
      );

      return invoice;
    });
  }

  async deleteOrder(id: string, actor: AuthUser, queryCompanyId?: string) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(queryCompanyId || actor.companyId);
    const where: any = { id };
    if (!isSuper && allowedCompanyIds.length > 0) {
      where.companyId = { in: allowedCompanyIds };
    }
    const order = await this.prisma.salesOrder.findFirst({
      where,
      include: { salesInvoices: true },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    if (order.status === 'CONVERTED_TO_SALE' || order.salesInvoices.length > 0) {
      throw new BadRequestException('Cannot delete an order that has already been converted to a sales invoice.');
    }
    await this.prisma.salesOrderItem.deleteMany({ where: { salesOrderId: id } });
    await this.prisma.salesOrder.delete({ where: { id } });
    this.logger.log(`Order ${order.orderNumber} deleted by user ${actor.id}`);
    return { success: true, message: `Order ${order.orderNumber} deleted successfully.` };
  }

  // ============================
  // SALES INVOICES (DIRECT CRUD & POST)
  // ============================

  async findAllInvoices(
    companyId: string,
    filters?: {
      dealerId?: string;
      warehouseId?: string;
      status?: string;
      search?: string;
      limit?: number;
      offset?: number;
    },
    actor?: AuthUser,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    const where: any = {};
    if (companyId && companyId !== 'ALL' && companyId !== 'all') {
      const allowed = await this.resolveAllowedCompanyIds(companyId);
      where.companyId = { in: allowed };
    } else if (!isSuper) {
      const allowed = await this.resolveAllowedCompanyIds(actor?.companyId || companyId);
      where.companyId = { in: allowed };
    }
    if (filters?.dealerId) where.dealerId = filters.dealerId;
    if (filters?.warehouseId) where.warehouseId = filters.warehouseId;
    if (filters?.status) where.postingStatus = filters.status;
    if (filters?.search) {
      where.OR = [
        { invoiceNumber: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const [total, invoices] = await Promise.all([
      this.prisma.salesInvoice.count({ where }),
      this.prisma.salesInvoice.findMany({
        where,
        include: {
          dealer: {
            select: {
              id: true,
              name: true,
              businessName: true,
              code: true,
              address: true,
              city: true,
              phone: true,
              territory: { select: { id: true, name: true, code: true } },
            },
          },
          warehouse: { select: { id: true, name: true, code: true, location: true } },
          territory: { select: { id: true, name: true, code: true } },
          items: {
            include: {
              finishedProduct: {
                select: {
                  id: true,
                  productCode: true,
                  productName: true,
                  ppc: true,
                  packingQuantity: true,
                  packingUnit: true,
                },
              },
            },
          },
          salesReturns: {
            include: { items: true },
          },
          salesOrder: {
            select: {
              id: true,
              orderNumber: true,
              orderDate: true,
              territory: { select: { id: true, name: true, code: true } },
              salesOfficer: {
                select: { id: true, firstName: true, lastName: true, phone: true },
              },
              items: {
                select: {
                  finishedProductId: true,
                  schemeId: true,
                  commercialCondition: true,
                  scheme: { select: { id: true, code: true, name: true } },
                },
              },
            },
          },
        },
        orderBy: { invoiceDate: 'desc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);

    return { total, data: invoices.map((inv) => this.serializeInvoice(inv)) };
  }

  async findOneInvoice(id: string, companyId?: string, actor?: AuthUser) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    let where: any = { id };
    if (!isSuper && (companyId || actor?.companyId)) {
      const allowed = await this.resolveAllowedCompanyIds(companyId || actor?.companyId);
      where.companyId = { in: allowed };
    }
    const invoice = await this.prisma.salesInvoice.findFirst({
      where,
      include: {
        dealer: {
          select: {
            id: true,
            name: true,
            businessName: true,
            code: true,
            address: true,
            city: true,
            phone: true,
            territory: { select: { id: true, name: true, code: true } },
          },
        },
        warehouse: true,
        territory: { select: { id: true, name: true, code: true } },
        items: {
          include: {
            finishedProduct: {
              select: {
                id: true,
                productCode: true,
                productName: true,
                ppc: true,
                packingQuantity: true,
                packingUnit: true,
              },
            },
          },
        },
        salesReturns: {
          include: { items: true },
        },
        salesOrder: {
          select: {
            id: true,
            orderNumber: true,
            orderDate: true,
            territory: { select: { id: true, name: true, code: true } },
            salesOfficer: {
              select: { id: true, firstName: true, lastName: true, phone: true },
            },
            items: {
              select: {
                finishedProductId: true,
                schemeId: true,
                commercialCondition: true,
                scheme: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
    });
    if (!invoice) throw new NotFoundException('Sales invoice not found');
    return this.serializeInvoice(invoice);
  }

  async createInvoice(dto: CreateSalesInvoiceDto, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    if (dto.dealerId === companyId) {
      throw new BadRequestException('A company cannot be selected as a customer dealer. Please select a valid commercial dealer.');
    }

    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    let dealer = await this.prisma.dealer.findFirst({
      where: {
        id: dto.dealerId,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { companyId }),
      },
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
      },
    });
    if (!dealer) {
      dealer = await this.prisma.dealer.findFirst({
        where: { id: dto.dealerId },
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
        },
      });
    }
    if (!dealer) throw new NotFoundException('Dealer not found');

    // Requirement 21: Validate Invoice Date against Scheme Invoice Period
    if (dto.schemeId) {
      const scheme = await this.prisma.pricingScheme.findUnique({
        where: { id: dto.schemeId },
      });
      if (scheme) {
        const invoiceDate = dto.invoiceDate ? new Date(dto.invoiceDate) : new Date();
        const invStart = scheme.invoiceStartDate || scheme.startDate || scheme.effectiveFrom;
        const invEnd = scheme.invoiceEndDate || scheme.endDate || scheme.effectiveTo;
        if (invStart && invoiceDate < invStart) {
          const periodStr = `${new Date(invStart).toLocaleDateString()} to ${invEnd ? new Date(invEnd).toLocaleDateString() : 'ongoing'}`;
          throw new BadRequestException(`This Scheme '${scheme.name}' is not valid for the selected invoice date. Valid invoice period: ${periodStr}`);
        }
        if (invEnd && invoiceDate > invEnd) {
          const periodStr = `${new Date(invStart).toLocaleDateString()} to ${new Date(invEnd).toLocaleDateString()}`;
          throw new BadRequestException(`This Scheme '${scheme.name}' is not valid for the selected invoice date. Valid invoice period: ${periodStr}`);
        }
      }
    }

    const invoiceNumber = await this.documentNumbering.getNextDocumentNumber({
      organizationId,
      companyId,
      documentType: 'SINV',
    });

    const netAmount = dto.netAmount ?? dto.items.reduce((sum: number, i: any) => sum + Number(i.netAmount), 0);

    // Resolve immutable 7-tier market attribution snapshot
    const territoryId = dealer.territoryId ?? null;
    const zoneId = dealer.territory?.zoneId ?? null;
    const regionId = dealer.territory?.zone?.regionId ?? null;
    const salesOfficerId = dto.salesOfficerId ?? dealer.assignedFieldOfficerId ?? dealer.territory?.managerId ?? null;
    const areaManagerId = dealer.territory?.zone?.managerId ?? null;
    const businessManagerId = dealer.territory?.zone?.region?.managerId ?? null;

    // Resolve Batches for each item, validate expiry, and build invoice items
    const resolvedInvoiceItems: any[] = [];
    let defaultBatchNumber: string | null = dto.batchNumber ?? null;

    for (const item of dto.items) {
      let itemBatchId = (item as any).batchId ?? null;
      let itemBatchNumber = (item as any).batchNumber ?? null;

      if (item.finishedProductId) {
        let batch = null;
        if (itemBatchId) {
          batch = await this.prisma.productBatch.findUnique({ where: { id: itemBatchId } });
        } else if (itemBatchNumber) {
          batch = await this.prisma.productBatch.findFirst({
            where: { finishedProductId: item.finishedProductId, batchNumber: itemBatchNumber },
          });
        } else {
          batch = await this.prisma.productBatch.findFirst({
            where: { finishedProductId: item.finishedProductId, isActive: true },
          });
        }

        if (batch) {
          itemBatchId = batch.id;
          itemBatchNumber = batch.batchNumber;
          if (!defaultBatchNumber) {
            defaultBatchNumber = batch.batchNumber;
          }
          if (batch.expiryDate && new Date(batch.expiryDate) < new Date()) {
            throw new BadRequestException(
              `Batch ${batch.batchNumber} for product ${item.productName} has expired on ${new Date(batch.expiryDate).toLocaleDateString()}. Cannot create invoice with expired batch.`,
            );
          }
        }
      }

      resolvedInvoiceItems.push({
        id: uuidv7(),
        finishedProductId: item.finishedProductId ?? null,
        batchId: itemBatchId,
        batchNumber: itemBatchNumber,
        productName: item.productName,
        packing: item.packing ?? null,
        quantity: item.quantity,
        rate: item.rate,
        grossAmount: item.grossAmount ?? (item.quantity * item.rate),
        discountAmount: item.discountAmount ?? 0,
        taxAmount: item.taxAmount ?? 0,
        netAmount: item.netAmount,
      });
    }

    return this.prisma.salesInvoice.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId,
        invoiceNumber,
        dealerId: dto.dealerId,
        salesOfficerId,
        territoryId,
        zoneId,
        areaManagerId,
        regionId,
        businessManagerId,
        documentFormat: dto.documentFormat ?? 'COMMERCIAL_FULL',
        pricingPhase: dto.pricingPhase ?? 'CASH',
        commercialCondition: dto.commercialCondition ?? null,
        isDeliveryChallan: dto.isDeliveryChallan ?? false,
        batchNumber: defaultBatchNumber,
        cartons: dto.cartons ?? null,
        schemeDescription: dto.schemeDescription ?? null,
        warehouseId: dto.warehouseId,
        invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : new Date(),
        postingStatus: 'DRAFT',
        grossAmount: dto.grossAmount ?? netAmount,
        discountAmount: dto.discountAmount ?? 0,
        taxAmount: dto.taxAmount ?? 0,
        netAmount,
        notes: dto.notes ?? null,
        createdById: actor.id,
        items: {
          create: resolvedInvoiceItems,
        },
      },
      include: { items: true, dealer: true },
    });
  }

  async postInvoice(id: string, actor: AuthUser) {
    const invoice = await this.prisma.salesInvoice.findFirst({
      where: { id, companyId: actor.companyId },
      include: {
        items: true,
        dealer: {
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
          },
        },
      },
    });

    if (!invoice) throw new NotFoundException('Sales invoice not found');
    if (invoice.postingStatus === 'POSTED') {
      return invoice;
    }

    return this.transactionService.runInTransaction(async (tx) => {
      // 1. Stock decreases (only if not non-financial delivery challan)
      if (!invoice.isDeliveryChallan) {
        for (const item of invoice.items) {
          if (item.finishedProductId) {
            await this.inventoryService.applyMovement(tx, {
              organizationId: invoice.organizationId,
              companyId: invoice.companyId,
              warehouseId: invoice.warehouseId,
              itemType: 'FINISHED_PRODUCT',
              finishedProductId: item.finishedProductId,
              quantityChange: -Number(item.quantity),
              transactionType: 'SALE',
              referenceId: invoice.id,
              referenceNumber: invoice.invoiceNumber,
              notes: `Sale to ${invoice.dealer?.name}`,
            });

            // Decrement batch availableQuantity if item has batchId
            if (item.batchId) {
              await tx.productBatch.update({
                where: { id: item.batchId },
                data: {
                  availableQuantity: { decrement: Number(item.quantity) },
                },
              });
            }
          }
        }
      }

      // 2. Dealer ledger: debit (only if not delivery challan)
      if (!invoice.isDeliveryChallan) {
        await this.dealerLedger.postEntry(tx, {
          organizationId: invoice.organizationId,
          companyId: invoice.companyId,
          dealerId: invoice.dealerId,
          entryType: 'SALE_INVOICE',
          referenceId: invoice.id,
          voucherNumber: invoice.invoiceNumber,
          description: `Sales Invoice ${invoice.invoiceNumber}`,
          debit: Number(invoice.netAmount),
          credit: 0,
          salesInvoiceId: invoice.id,
        });

        // General Ledger: Double-entry balanced posting (Section 4 & 60)
        const netAmt = Number(invoice.netAmount);
        const taxAmt = Number(invoice.taxAmount || 0);
        const revAmt = netAmt - taxAmt;
        await this.financeService.postJournalEntry(tx, {
          organizationId: invoice.organizationId,
          companyId: invoice.companyId,
          entryNumber: `JV-${invoice.invoiceNumber}`,
          entryDate: new Date(),
          entryType: 'SALES_INVOICE',
          referenceType: 'SALES_INVOICE',
          referenceId: invoice.id,
          referenceNumber: invoice.invoiceNumber,
          description: `Sales Invoice ${invoice.invoiceNumber} - ${invoice.dealer?.name}`,
          createdById: actor.id,
          lines: [
            {
              accountCode: '1100', // Accounts Receivable (Asset)
              debit: netAmt,
              credit: 0,
              dealerId: invoice.dealerId,
              salesOfficerId: invoice.salesOfficerId ?? undefined,
              territoryId: invoice.territoryId ?? undefined,
              zoneId: invoice.zoneId ?? undefined,
              regionId: invoice.regionId ?? undefined,
              description: `Receivable from ${invoice.dealer?.name}`,
            },
            ...(taxAmt > 0
              ? [
                {
                  accountCode: '4000', // Sales Revenue (Revenue)
                  debit: 0,
                  credit: revAmt,
                  salesOfficerId: invoice.salesOfficerId ?? undefined,
                  territoryId: invoice.territoryId ?? undefined,
                  zoneId: invoice.zoneId ?? undefined,
                  regionId: invoice.regionId ?? undefined,
                  description: 'Sales Revenue',
                },
                {
                  accountCode: '2100', // Tax Payable (Liability)
                  debit: 0,
                  credit: taxAmt,
                  salesOfficerId: invoice.salesOfficerId ?? undefined,
                  territoryId: invoice.territoryId ?? undefined,
                  zoneId: invoice.zoneId ?? undefined,
                  regionId: invoice.regionId ?? undefined,
                  description: 'Sales Tax Payable',
                },
              ]
              : [
                {
                  accountCode: '4000', // Sales Revenue (Revenue)
                  debit: 0,
                  credit: netAmt,
                  salesOfficerId: invoice.salesOfficerId ?? undefined,
                  territoryId: invoice.territoryId ?? undefined,
                  zoneId: invoice.zoneId ?? undefined,
                  regionId: invoice.regionId ?? undefined,
                  description: 'Sales Revenue',
                },
              ]),
          ],
        });
      }

      // 3. Mark POSTED + ensure market attribution snapshot is locked
      const snapshotUpdates: any = {
        postingStatus: 'POSTED',
        postedAt: new Date(),
      };
      if (!invoice.territoryId && invoice.dealer?.territoryId) {
        snapshotUpdates.territoryId = invoice.dealer.territoryId;
      }
      if (!invoice.zoneId && invoice.dealer?.territory?.zoneId) {
        snapshotUpdates.zoneId = invoice.dealer.territory.zoneId;
      }
      if (!invoice.regionId && invoice.dealer?.territory?.zone?.regionId) {
        snapshotUpdates.regionId = invoice.dealer.territory.zone.regionId;
      }
      if (!invoice.salesOfficerId) {
        snapshotUpdates.salesOfficerId = invoice.dealer?.assignedFieldOfficerId ?? invoice.dealer?.territory?.managerId ?? null;
      }
      if (!invoice.areaManagerId && invoice.dealer?.territory?.zone?.managerId) {
        snapshotUpdates.areaManagerId = invoice.dealer.territory.zone.managerId;
      }
      if (!invoice.businessManagerId && invoice.dealer?.territory?.zone?.region?.managerId) {
        snapshotUpdates.businessManagerId = invoice.dealer.territory.zone.region.managerId;
      }

      return tx.salesInvoice.update({
        where: { id },
        data: snapshotUpdates,
        include: { items: true, dealer: true },
      });
    });
  }

  async deleteInvoice(id: string, actor: AuthUser) {
    const invoice = await this.prisma.salesInvoice.findFirst({
      where: { id, companyId: actor.companyId },
      include: { items: true, dealer: true },
    });
    if (!invoice) throw new NotFoundException('Sales invoice not found');

    return this.transactionService.runInTransaction(async (tx) => {
      // 1. If invoice was POSTED, reverse stock and dealer balance
      if (invoice.postingStatus === 'POSTED') {
        if (!invoice.isDeliveryChallan) {
          for (const item of invoice.items) {
            if (item.finishedProductId) {
              await this.inventoryService.applyMovement(tx, {
                organizationId: invoice.organizationId,
                companyId: invoice.companyId,
                warehouseId: invoice.warehouseId,
                itemType: 'FINISHED_PRODUCT',
                finishedProductId: item.finishedProductId,
                quantityChange: Number(item.quantity),
                transactionType: 'ADJUSTMENT',
                referenceId: invoice.id,
                referenceNumber: `REV-${invoice.invoiceNumber}`,
                notes: `Reversal of deleted invoice ${invoice.invoiceNumber}`,
              });

              if (item.batchId) {
                await tx.productBatch.update({
                  where: { id: item.batchId },
                  data: {
                    availableQuantity: { increment: Number(item.quantity) },
                  },
                }).catch(() => null);
              }
            }
          }
        }

        // Adjust dealer balance
        if (invoice.dealerId && Number(invoice.netAmount) > 0) {
          await tx.dealer.update({
            where: { id: invoice.dealerId },
            data: {
              currentBalance: { decrement: Number(invoice.netAmount) },
            },
          }).catch(() => null);
        }
      }

      // 2. Clean ledger entries
      await tx.dealerLedgerEntry.deleteMany({ where: { salesInvoiceId: invoice.id } }).catch(() => null);
      await tx.stockLedgerEntry.deleteMany({ where: { salesInvoiceId: invoice.id } }).catch(() => null);

      // 3. Delete invoice (items cascade automatically)
      await tx.salesInvoice.delete({ where: { id } });

      return { success: true, message: `Invoice ${invoice.invoiceNumber} deleted successfully.` };
    });
  }

  // ============================
  // SALES RETURN
  // ============================

  async createSalesReturn(dto: CreateSalesReturnDto, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    const dealer = await this.prisma.dealer.findFirst({ where: { id: dto.dealerId, companyId } });
    if (!dealer) throw new NotFoundException('Dealer not found');

    const voucherNumber = await this.documentNumbering.getNextDocumentNumber({
      organizationId,
      companyId,
      documentType: 'SRET',
    });

    const netAmount = dto.items.reduce((sum: number, i: any) => sum + Number(i.netAmount), 0);

    const parsedDate = dto.returnDate ? new Date(dto.returnDate) : new Date();
    const returnDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    // If original sales invoice is linked, fetch its items and previous returns to validate customizable return quantities
    let origInvoice: any = null;
    let prevReturns: any[] = [];
    if (dto.salesInvoiceId) {
      origInvoice = await this.prisma.salesInvoice.findFirst({
        where: { id: dto.salesInvoiceId, companyId },
        include: { items: true },
      });
      prevReturns = await this.prisma.salesReturn.findMany({
        where: { salesInvoiceId: dto.salesInvoiceId, companyId },
        include: { items: true },
      });
    }

    if (origInvoice && Array.isArray(origInvoice.items)) {
      for (const item of dto.items) {
        const origItem = origInvoice.items.find(
          (oi: any) =>
            (item.finishedProductId && oi.finishedProductId === item.finishedProductId) ||
            (oi.productName && item.productName && oi.productName.trim().toLowerCase() === item.productName.trim().toLowerCase()),
        );

        if (origItem) {
          const soldQty = Number(origItem.quantity);
          const alreadyReturned = prevReturns
            .flatMap((r) => r.items || [])
            .filter((ri: any) =>
              (ri.finishedProductId && ri.finishedProductId === origItem.finishedProductId) ||
              (ri.productName && origItem.productName && ri.productName.trim().toLowerCase() === origItem.productName.trim().toLowerCase()),
            )
            .reduce((s: number, ri: any) => s + Number(ri.quantity || 0), 0);

          const maxAvailable = Math.max(0, soldQty - alreadyReturned);
          if (Number(item.quantity) > maxAvailable + 0.0001) {
            throw new BadRequestException(
              `Cannot return ${item.quantity} units for "${item.productName}". Maximum returnable quantity is ${maxAvailable} (Sold: ${soldQty}, Already Returned: ${alreadyReturned}).`,
            );
          }
        }
      }
    }

    // Pre-resolve finishedProductId if not supplied
    const resolvedItems = await Promise.all(
      dto.items.map(async (item: any) => {
        let fId = item.finishedProductId ?? null;
        if (!fId && item.productName) {
          const match = await this.prisma.finishedProduct.findFirst({
            where: { companyId, productName: { equals: item.productName.trim(), mode: 'insensitive' } },
          });
          if (match) fId = match.id;
        }
        return {
          ...item,
          finishedProductId: fId,
        };
      }),
    );

    return this.transactionService.runInTransaction(async (tx) => {
      // 1. Create Sales Return
      const sr = await tx.salesReturn.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          voucherNumber,
          salesInvoiceId: dto.salesInvoiceId ?? null,
          dealerId: dto.dealerId,
          warehouseId: dto.warehouseId,
          returnDate,
          postingStatus: 'POSTED',
          netAmount,
          reason: dto.reason ?? null,
          postedAt: new Date(),
          items: {
            create: resolvedItems.map((item: any) => ({
              id: uuidv7(),
              finishedProductId: item.finishedProductId,
              productName: item.productName,
              quantity: item.quantity,
              rate: item.rate,
              netAmount: item.netAmount,
            })),
          },
        },
        include: { items: true },
      });

      // 2. Stock increases (returned goods come back)
      for (const item of resolvedItems) {
        if (item.finishedProductId) {
          await this.inventoryService.applyMovement(tx, {
            organizationId,
            companyId,
            warehouseId: dto.warehouseId,
            itemType: 'FINISHED_PRODUCT',
            finishedProductId: item.finishedProductId,
            quantityChange: Number(item.quantity),
            transactionType: 'SALES_RETURN',
            referenceId: sr.id,
            referenceNumber: voucherNumber,
            notes: dto.reason ?? 'Sales return',
          });
        }
      }

      // 3. Dealer Ledger: credit
      await this.dealerLedger.postEntry(tx, {
        organizationId,
        companyId,
        dealerId: dto.dealerId,
        entryType: 'SALES_RETURN',
        referenceId: sr.id,
        voucherNumber,
        description: `Sales Return ${voucherNumber}`,
        debit: 0,
        credit: netAmount,
        salesReturnId: sr.id,
      });

      this.logger.log(`Sales Return POSTED: ${voucherNumber} | Net: ${netAmount}`);
      return sr;
    });
  }

  async findAllReturns(
    companyId: string,
    filters?: { dealerId?: string; limit?: number; offset?: number },
  ) {
    const where: any = { companyId };
    if (filters?.dealerId) where.dealerId = filters.dealerId;

    const [total, data] = await Promise.all([
      this.prisma.salesReturn.count({ where }),
      this.prisma.salesReturn.findMany({
        where,
        include: {
          dealer: { select: { id: true, name: true, code: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          items: true,
        },
        orderBy: { returnDate: 'desc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);
    return { total, data };
  }

  // ============================
  // DEALER PAYMENTS
  // ============================

  async createDealerPayment(dto: any, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    const dealer = await this.prisma.dealer.findFirst({ where: { id: dto.dealerId, companyId } });
    if (!dealer) throw new NotFoundException('Dealer not found');

    const receiptNumber = await this.documentNumbering.getNextDocumentNumber({
      organizationId,
      companyId,
      documentType: 'DRCPT',
    });

    return this.transactionService.runInTransaction(async (tx) => {
      // 1. Create payment receipt
      const receipt = await tx.dealerPaymentReceipt.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          receiptNumber,
          dealerId: dto.dealerId,
          salesOfficerId: dto.salesOfficerId ?? null,
          paymentType: dto.paymentType,
          amount: dto.amount,
          paymentDate: dto.paymentDate ? new Date(dto.paymentDate) : new Date(),
          bankName: dto.bankName ?? null,
          referenceNumber: dto.referenceNumber ?? null,
          receiptImageUrl: dto.receiptImageUrl ?? null,
          extractedDetails: dto.extractedDetails ?? null,
          status: 'CONFIRMED',
          notes: dto.notes ?? null,
        },
      });

      // 2. Dealer Ledger: credit (dealer paid, balance decreases)
      await this.dealerLedger.postEntry(tx, {
        organizationId,
        companyId,
        dealerId: dto.dealerId,
        entryType: 'PAYMENT_RECEIPT',
        referenceId: receipt.id,
        voucherNumber: receiptNumber,
        description: `${dto.paymentType} Payment - ${dto.bankName ?? 'Cash'}`,
        debit: 0,
        credit: Number(dto.amount),
        dealerPaymentId: receipt.id,
      });

      // 3. General Ledger: Double-entry balanced posting (Section 6 & 60)
      // Debit Cash/Bank, Credit Dealer Receivable
      const isBankPayment = (dto.paymentType || '').toUpperCase().includes('BANK');
      const cashOrBankCode = isBankPayment ? '1010' : '1000';
      const journal = await this.financeService.postJournalEntry(tx, {
        organizationId,
        companyId,
        entryNumber: `JV-${receiptNumber}`,
        entryDate: dto.paymentDate ? new Date(dto.paymentDate) : new Date(),
        entryType: 'PAYMENT_RECEIPT',
        referenceType: 'DEALER_PAYMENT',
        referenceId: receipt.id,
        referenceNumber: receiptNumber,
        description: `Dealer Payment ${receiptNumber} - ${dealer.name}`,
        createdById: actor.id,
        lines: [
          {
            accountCode: cashOrBankCode, // Cash or Bank (Asset +)
            debit: Number(dto.amount),
            credit: 0,
            description: `${isBankPayment ? 'Bank' : 'Cash'} Collection from ${dealer.name}`,
          },
          {
            accountCode: '1100', // Accounts Receivable (Asset -)
            debit: 0,
            credit: Number(dto.amount),
            dealerId: dto.dealerId,
            salesOfficerId: dto.salesOfficerId ?? dealer.assignedFieldOfficerId ?? undefined,
            territoryId: dealer.territoryId ?? undefined,
            description: `Receivable reduction - ${dealer.name}`,
          },
        ],
      });

      // 4. Financial Transactions: Cash / Bank Control Voucher
      const cashOrBankAccount = await this.financeService.resolveAccount(
        tx,
        organizationId,
        companyId,
        cashOrBankCode,
      );
      const receivableAccount = await this.financeService.resolveAccount(
        tx,
        organizationId,
        companyId,
        '1100',
      );

      await tx.financialTransaction.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          voucherNumber: receiptNumber,
          transactionType: isBankPayment ? 'BANK_RECEIPT' : 'CASH_RECEIPT',
          transactionDate: dto.paymentDate ? new Date(dto.paymentDate) : new Date(),
          partyType: 'DEALER',
          partyId: dto.dealerId,
          partyName: dealer.name,
          amount: Number(dto.amount),
          paymentMethod: isBankPayment ? 'BANK' : 'CASH',
          accountId: cashOrBankAccount.id,
          contraAccountId: receivableAccount.id,
          bankName: dto.bankName ?? null,
          referenceNumber: dto.referenceNumber ?? null,
          remarks: dto.notes ?? `Dealer Payment Collection - ${dealer.name}`,
          attachmentUrl: dto.receiptImageUrl ?? null,
          status: 'POSTED',
          journalEntryId: (journal as any)?.id ?? null,
          createdById: actor.id,
        },
      });

      this.logger.log(`Dealer payment: ${receiptNumber} | ${dto.paymentType} | ${dto.amount} | dealer=${dto.dealerId}`);
      return receipt;
    });
  }

  async findAllDealerPayments(
    companyId: string,
    filters?: { dealerId?: string; salesOfficerId?: string; status?: string; limit?: number; offset?: number },
  ) {
    const where: any = { companyId };
    if (filters?.dealerId) where.dealerId = filters.dealerId;
    if (filters?.salesOfficerId) where.salesOfficerId = filters.salesOfficerId;
    if (filters?.status) where.status = filters.status;

    const [total, data] = await Promise.all([
      this.prisma.dealerPaymentReceipt.count({ where }),
      this.prisma.dealerPaymentReceipt.findMany({
        where,
        include: {
          dealer: { select: { id: true, name: true, code: true } },
          salesOfficer: { select: { id: true, firstName: true, lastName: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);
    return { total, data };
  }

  async findDealerPayments(
    companyId: string,
    filters?: { dealerId?: string; salesOfficerId?: string; limit?: number },
  ) {
    return this.findAllDealerPayments(companyId, filters);
  }

  // ============================
  // VENDOR PAYMENT
  // ============================

  async createVendorPayment(dto: any, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    const vendor = await this.prisma.vendor.findFirst({ where: { id: dto.vendorId, companyId } });
    if (!vendor) throw new NotFoundException('Vendor not found');

    const voucherNumber = await this.documentNumbering.getNextDocumentNumber({
      organizationId,
      companyId,
      documentType: 'VPAY',
    });

    return this.transactionService.runInTransaction(async (tx) => {
      const payment = await tx.vendorPayment.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          voucherNumber,
          vendorId: dto.vendorId,
          paymentType: dto.paymentType,
          amount: dto.amount,
          paymentDate: dto.paymentDate ? new Date(dto.paymentDate) : new Date(),
          bankName: dto.bankName ?? null,
          referenceNumber: dto.referenceNumber ?? null,
          status: 'POSTED',
          notes: dto.notes ?? null,
        },
      });

      // Vendor Ledger: debit (we paid vendor, our payable decreases)
      await tx.vendorLedgerEntry.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          vendorId: dto.vendorId,
          entryType: 'VENDOR_PAYMENT',
          referenceId: payment.id,
          voucherNumber,
          description: `Vendor Payment ${voucherNumber}`,
          credit: 0,
          debit: dto.amount,
          runningBalance: 0,
          vendorPaymentId: payment.id,
          entryDate: new Date(),
        },
      });

      // General Ledger: Double-entry balanced posting (Section 6 & 60)
      // Debit Accounts Payable, Credit Cash/Bank
      const isBankPayment = (dto.paymentType || '').toUpperCase().includes('BANK');
      const cashOrBankCode = isBankPayment ? '1010' : '1000';
      const journal = await this.financeService.postJournalEntry(tx, {
        organizationId,
        companyId,
        entryNumber: `JV-${voucherNumber}`,
        entryDate: dto.paymentDate ? new Date(dto.paymentDate) : new Date(),
        entryType: 'PAYMENT_RECEIPT',
        referenceType: 'VENDOR_PAYMENT',
        referenceId: payment.id,
        referenceNumber: voucherNumber,
        description: `Vendor Payment ${voucherNumber} - ${vendor.name}`,
        createdById: actor.id,
        lines: [
          {
            accountCode: '2000', // Accounts Payable (Liability -)
            debit: Number(dto.amount),
            credit: 0,
            vendorId: dto.vendorId,
            description: `Payable reduction - ${vendor.name}`,
          },
          {
            accountCode: cashOrBankCode, // Cash or Bank (Asset -)
            debit: 0,
            credit: Number(dto.amount),
            description: `${isBankPayment ? 'Bank' : 'Cash'} Payment to ${vendor.name}`,
          },
        ],
      });

      // Financial Transactions: Cash / Bank Control Voucher
      const cashOrBankAccount = await this.financeService.resolveAccount(
        tx,
        organizationId,
        companyId,
        cashOrBankCode,
      );
      const payableAccount = await this.financeService.resolveAccount(
        tx,
        organizationId,
        companyId,
        '2000',
      );

      await tx.financialTransaction.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          voucherNumber,
          transactionType: isBankPayment ? 'BANK_PAYMENT' : 'CASH_PAYMENT',
          transactionDate: dto.paymentDate ? new Date(dto.paymentDate) : new Date(),
          partyType: 'VENDOR',
          partyId: dto.vendorId,
          partyName: vendor.name,
          amount: Number(dto.amount),
          paymentMethod: isBankPayment ? 'BANK' : 'CASH',
          accountId: cashOrBankAccount.id,
          contraAccountId: payableAccount.id,
          bankName: dto.bankName ?? null,
          referenceNumber: dto.referenceNumber ?? null,
          remarks: dto.notes ?? `Vendor Payment - ${vendor.name}`,
          status: 'POSTED',
          journalEntryId: (journal as any)?.id ?? null,
          createdById: actor.id,
        },
      });

      return payment;
    });
  }

  async findAllVendorPayments(
    companyId: string,
    filters?: { vendorId?: string; limit?: number; offset?: number },
  ) {
    const where: any = { companyId };
    if (filters?.vendorId) where.vendorId = filters.vendorId;

    const [total, data] = await Promise.all([
      this.prisma.vendorPayment.count({ where }),
      this.prisma.vendorPayment.findMany({
        where,
        include: {
          vendor: { select: { id: true, name: true, code: true } },
        },
        orderBy: { paymentDate: 'desc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);
    return { total, data };
  }

  // ============================
  // PRODUCT COSTING
  // ============================

  async getFinishedProducts(companyId: string) {
    return this.prisma.finishedProduct.findMany({
      where: { companyId, status: 'ACTIVE' },
      select: { id: true, productCode: true, productName: true, standardCost: true, defaultSellingPrice: true },
      orderBy: { productName: 'asc' },
    });
  }

  async getProductsForSale(companyId: string, warehouseId?: string) {
    const products = await this.prisma.finishedProduct.findMany({
      where: { companyId, status: 'ACTIVE' },
      select: {
        id: true,
        companyId: true,
        productCode: true,
        productName: true,
        defaultSellingPrice: true,
        standardCost: true,
        fertilizerType: true,
        bagWeight: true,
        packingUnit: true,
        reorderLevel: true,
        packSize: { select: { id: true, code: true, name: true } },
        batches: {
          where: { companyId },
          select: {
            id: true,
            batchNumber: true,
            manufacturingDate: true,
            expiryDate: true,
            availableQuantity: true,
            allocatedQuantity: true,
            isActive: true,
            status: true,
          },
          orderBy: [{ isActive: 'desc' }, { expiryDate: 'asc' }, { createdAt: 'desc' }],
        },
      },
      orderBy: { productName: 'asc' },
    });

    // Strictly scoped to active company and selected warehouse (if provided)
    const stockWhere: any = { companyId, itemType: 'FINISHED_PRODUCT' };
    if (warehouseId) {
      stockWhere.warehouseId = warehouseId;
    }

    const [stocks, reservedItems, reservedByBatchRows, activeRateList, mobileSchemes] = await Promise.all([
      this.prisma.warehouseStock.findMany({
        where: stockWhere,
        include: { warehouse: { select: { id: true, name: true } } },
      }),
      // Reserved stock from un-invoiced open Sales Orders in the same company & warehouse
      this.prisma.salesOrderItem.groupBy({
        by: ['finishedProductId'],
        where: {
          finishedProductId: { not: null },
          salesOrder: {
            companyId,
            ...(warehouseId ? { warehouseId } : {}),
            status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
            salesInvoices: { none: { postingStatus: 'POSTED' } },
          },
        },
        _sum: { quantity: true },
      }),
      this.prisma.salesOrderItem.groupBy({
        by: ['batchId'],
        where: {
          batchId: { not: null },
          salesOrder: {
            companyId,
            ...(warehouseId ? { warehouseId } : {}),
            status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
            salesInvoices: { none: { postingStatus: 'POSTED' } },
          },
        },
        _sum: { quantity: true },
      }),
      this.prisma.rateList.findFirst({
        where: { companyId, status: 'ACTIVE', category: 'SEASONAL', isMobileVisible: true },
        include: {
          versions: {
            where: {
              status: 'ACTIVE',
              effectiveFrom: { lte: new Date() },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
            },
            orderBy: { versionNumber: 'desc' },
            take: 1,
            include: { items: { where: { isActive: true } } },
          },
        },
      }),
      this.prisma.pricingScheme.findMany({
        where: {
          companyId,
          status: 'ACTIVE',
          isMobileVisible: true,
          isMobileSelectable: true,
          effectiveFrom: { lte: new Date() },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
        },
        select: {
          id: true,
          code: true,
          shortCode: true,
          name: true,
          description: true,
          schemeType: true,
          paymentTerm: true,
          discountComponents: true,
          effectiveFrom: true,
          effectiveTo: true,
        },
        orderBy: { priority: 'desc' },
      }),
    ]);

    const reservedByProduct = new Map<string, number>();
    for (const r of reservedItems) {
      if (r.finishedProductId) {
        reservedByProduct.set(r.finishedProductId, Number(r._sum?.quantity || 0));
      }
    }
    const reservedByBatch = new Map<string, number>();
    for (const r of reservedByBatchRows) {
      if (r.batchId) {
        reservedByBatch.set(r.batchId, Number(r._sum?.quantity || 0));
      }
    }

    const now = new Date();

    return products.map((p) => {
      const stockEntries = stocks.filter((s) => s.finishedProductId === p.id);
      const onHandStock = stockEntries.reduce((sum, s) => sum + Number(s.quantityOnHand || 0), 0);
      const reservedStock = reservedByProduct.get(p.id) || 0;
      const availableStock = Math.max(0, onHandStock - reservedStock);
      const lowStockThreshold = Number((p as any).reorderLevel || 10);
      const stockStatus: 'AVAILABLE' | 'LOW_STOCK' | 'OUT_OF_STOCK' =
        availableStock <= 0
          ? 'OUT_OF_STOCK'
          : availableStock <= lowStockThreshold
            ? 'LOW_STOCK'
            : 'AVAILABLE';

      const activeVersionItem = activeRateList?.versions[0]?.items.find((it) => it.finishedProductId === p.id);
      const seasonalRate = activeVersionItem ? Number(activeVersionItem.baseRate) : 0;

      const enrichedBatches = (p.batches || []).map((b) => {
        const isExpired = b.expiryDate ? new Date(b.expiryDate) < now : false;
        const rawQty = Math.max(0, Number(b.availableQuantity || 0));
        const resQty = Math.max(Number(b.allocatedQuantity || 0), reservedByBatch.get(b.id) || 0);
        const batchNet = Math.max(0, rawQty - resQty);
        const effAvail = isExpired ? 0 : Math.min(batchNet, availableStock);
        return {
          ...b,
          isExpired,
          reservedQuantity: resQty,
          availableQuantity: effAvail,
        };
      });

      return {
        id: p.id,
        companyId: p.companyId,
        productCode: p.productCode,
        productName: stripInternalEntityCode(p.productName) || p.productName,
        packSize: p.packSize?.name || p.packingUnit || (p.bagWeight ? `${p.bagWeight} KG` : 'Standard Pack'),
        packingUnit: p.packingUnit,
        unit: 'BAG',
        fertilizerType: p.fertilizerType,
        seasonalRate,
        defaultSellingPrice: p.defaultSellingPrice ? Number(p.defaultSellingPrice) : seasonalRate,
        standardCost: p.standardCost ? Number(p.standardCost) : null,
        stockOnHand: onHandStock,
        reservedStock,
        availableStock,
        lowStockThreshold,
        stockStatus,
        batches: enrichedBatches,
        activeBatch: enrichedBatches.find((b) => !b.isExpired && b.availableQuantity > 0) || enrichedBatches.find((b) => b.isActive) || enrichedBatches[0] || null,
        publishedSchemes: mobileSchemes.map((s) => ({
          id: s.id,
          code: s.shortCode || s.code,
          name: s.name,
          schemeType: s.schemeType,
          paymentTerm: s.paymentTerm,
          description: s.description,
        })),
        stockByWarehouse: stockEntries.map((s) => ({
          warehouseId: s.warehouseId,
          warehouseName: s.warehouse?.name,
          quantity: Number(s.quantityOnHand),
        })),
      };
    });
  }

  // ============================
  // WAREHOUSE STOCK (display)
  // ============================

  async getWarehouseStockReport(companyId?: string, warehouseId?: string) {
    const where: any = {};

    let allowedCompanyIds: string[] = [];
    if (companyId && companyId !== 'ALL') {
      const comp = await this.prisma.company.findUnique({
        where: { id: companyId },
        include: { childCompanies: { select: { id: true } } },
      });
      const isParent = Boolean(
        comp?.isParent === true ||
        comp?.code === 'COMP-SHEHSWAR' ||
        comp?.companyType === 'PARENT_MANUFACTURING' ||
        (comp && (comp.childCompanies?.length || 0) > 0)
      );

      if (isParent && comp) {
        // Parent company can see stock in Parent warehouses PLUS all Child company warehouses!
        allowedCompanyIds = [companyId, ...comp.childCompanies.map((c) => c.id)];
      } else {
        allowedCompanyIds = [companyId];
      }
    }

    if (warehouseId && warehouseId !== 'ALL') {
      if (allowedCompanyIds.length > 0) {
        const wh = await this.prisma.warehouse.findUnique({ where: { id: warehouseId } });
        if (wh && !allowedCompanyIds.includes(wh.companyId)) {
          return []; // Isolated: warehouse does not belong to authorized company scope
        }
      }
      where.warehouseId = warehouseId;
    } else if (allowedCompanyIds.length > 0) {
      where.companyId = allowedCompanyIds.length === 1 ? allowedCompanyIds[0] : { in: allowedCompanyIds };
    }

    where.quantityOnHand = { gt: 0 };

    return this.prisma.warehouseStock.findMany({
      where,
      include: {
        warehouse: { select: { id: true, name: true, code: true, location: true } },
        rawMaterial: {
          select: {
            id: true,
            materialCode: true,
            materialName: true,
            urduName: true,
            description: true,
            grade: true,
            customFields: true,
            baseUom: { select: { id: true, name: true, code: true, symbol: true } },
            category: { select: { id: true, name: true, code: true } },
          },
        },
        packingMaterial: {
          select: {
            id: true,
            materialCode: true,
            materialName: true,
            urduName: true,
            description: true,
            packCompatibility: true,
            customFields: true,
            baseUom: { select: { id: true, name: true, code: true, symbol: true } },
            category: { select: { id: true, name: true, code: true } },
          },
        },
        finishedProduct: {
          select: {
            id: true,
            productCode: true,
            productName: true,
            urduName: true,
            productType: true,
            mType: true,
            packingQuantity: true,
            packingUnit: true,
            ppc: true,
            customFields: true,
            baseUom: { select: { id: true, name: true, code: true, symbol: true } },
            packSize: { select: { id: true, name: true, code: true } },
            category: { select: { id: true, name: true, code: true } },
            batches: {
              where: { isActive: true },
              orderBy: { createdAt: 'desc' },
              select: { id: true, batchNumber: true, availableQuantity: true, isActive: true },
            },
          },
        },
      },
      orderBy: [{ itemType: 'asc' }, { lastUpdated: 'desc' }],
    });
  }

  async deleteWarehouseStock(id: string, _companyId?: string) {
    const stock = await this.prisma.warehouseStock.findUnique({
      where: { id },
    });
    if (!stock) {
      return { success: true, message: 'Stock record already deleted.' };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.stockLedgerEntry.deleteMany({
        where: {
          warehouseId: stock.warehouseId,
          rawMaterialId: stock.rawMaterialId,
          packingMaterialId: stock.packingMaterialId,
          finishedProductId: stock.finishedProductId,
        },
      });
      await tx.warehouseStock.delete({
        where: { id },
      });
    });
    return { success: true, message: 'Stock item deleted successfully.' };
  }

  async deleteBulkWarehouseStock(ids: string[], companyId?: string) {
    if (!ids || ids.length === 0) return { success: true, count: 0 };
    const where: any = { id: { in: ids } };
    if (companyId) where.companyId = companyId;
    const stocks = await this.prisma.warehouseStock.findMany({ where });
    await this.prisma.$transaction(async (tx) => {
      for (const stock of stocks) {
        await tx.stockLedgerEntry.deleteMany({
          where: {
            warehouseId: stock.warehouseId,
            rawMaterialId: stock.rawMaterialId,
            packingMaterialId: stock.packingMaterialId,
            finishedProductId: stock.finishedProductId,
          },
        });
      }
      await tx.warehouseStock.deleteMany({
        where: { id: { in: ids } },
      });
    });
    return { success: true, count: stocks.length };
  }

  async purgeAllWarehouseStock(companyId?: string, warehouseId?: string) {
    const where: any = {};
    if (companyId) where.companyId = companyId;
    if (warehouseId && warehouseId !== 'ALL') where.warehouseId = warehouseId;

    const stocks = await this.prisma.warehouseStock.findMany({ where });
    await this.prisma.$transaction(async (tx) => {
      if (warehouseId && warehouseId !== 'ALL') {
        await tx.stockLedgerEntry.deleteMany({ where: { warehouseId, ...(companyId ? { companyId } : {}) } });
        await tx.warehouseStock.deleteMany({ where: { warehouseId, ...(companyId ? { companyId } : {}) } });
      } else if (companyId) {
        await tx.stockLedgerEntry.deleteMany({ where: { companyId } });
        await tx.warehouseStock.deleteMany({ where: { companyId } });
      } else {
        await tx.stockLedgerEntry.deleteMany({});
        await tx.warehouseStock.deleteMany({});
      }
    });
    return { success: true, count: stocks.length };
  }

  // ============================
  // SERIALIZERS
  // ============================

  private serializeDealer(d: any) {
    const creditLimit = Number(d.creditLimit || 0);
    const currentBalance = Number(d.currentBalance || 0);
    const availableCredit = Math.max(0, creditLimit - currentBalance);
    return {
      ...d,
      currentBalance,
      creditLimit,
      availableCredit,
    };
  }

  private serializeOrder(o: any) {
    return {
      ...o,
      isAcknowledged: Boolean(o.isAcknowledged),
      acknowledgedAt: o.acknowledgedAt || null,
      totalAmount: Number(o.totalAmount),
      discountAmount: o.discountAmount !== null && o.discountAmount !== undefined ? Number(o.discountAmount) : 0,
      freeQuantityTotal: o.freeQuantityTotal !== null && o.freeQuantityTotal !== undefined ? Number(o.freeQuantityTotal) : 0,
      paymentTerm: o.paymentTerm || 'CASH',
      appliedSchemeName: o.appliedSchemeName || null,
      items: (o.items ?? []).map((i: any) => ({
        ...i,
        quantity: Number(i.quantity),
        baseRate: i.baseRate !== null && i.baseRate !== undefined ? Number(i.baseRate) : Number(i.unitPrice),
        unitPrice: Number(i.unitPrice),
        discountPercent: i.discountPercent !== null && i.discountPercent !== undefined ? Number(i.discountPercent) : 0,
        discountAmount: i.discountAmount !== null && i.discountAmount !== undefined ? Number(i.discountAmount) : 0,
        freeQuantity: i.freeQuantity !== null && i.freeQuantity !== undefined ? Number(i.freeQuantity) : 0,
        totalPrice: Number(i.totalPrice),
      })),
    };
  }

  private serializeInvoice(inv: any) {
    const returnItems = (inv.salesReturns || []).flatMap((sr: any) => sr.items || []);
    const orderItems = inv.salesOrder?.items || [];
    const territoryName =
      inv.territory?.name ||
      inv.dealer?.territory?.name ||
      inv.salesOrder?.territory?.name ||
      inv.dealer?.city ||
      null;

    return {
      ...inv,
      territoryName,
      dealer: inv.dealer
        ? {
            ...inv.dealer,
            displayName: inv.dealer.businessName || inv.dealer.name,
            territoryName: inv.dealer.territory?.name || territoryName,
          }
        : null,
      grossAmount: Number(inv.grossAmount),
      discountAmount: Number(inv.discountAmount),
      taxAmount: Number(inv.taxAmount),
      netAmount: Number(inv.netAmount),
      items: (inv.items || []).map((it: any) => {
        const returnedQty = returnItems
          .filter(
            (ri: any) =>
              (ri.finishedProductId && ri.finishedProductId === it.finishedProductId) ||
              (ri.productName && it.productName && ri.productName.trim().toLowerCase() === it.productName.trim().toLowerCase()),
          )
          .reduce((sum: number, ri: any) => sum + Number(ri.quantity || 0), 0);
        const qty = Number(it.quantity);

        const orderItem = orderItems.find((oi: any) => oi.finishedProductId === it.finishedProductId);
        const rawScheme = orderItem?.scheme?.code || (it as any).schemeCode || (it as any).scheme || null;
        let schemeCode = 'SS';
        if (rawScheme && typeof rawScheme === 'string') {
          const trimmed = rawScheme.trim();
          if (trimmed.length <= 6) {
            schemeCode = trimmed.toUpperCase();
          } else {
            const match = trimmed.match(/^([A-Za-z0-9-_]+)[\s\-:]/);
            if (match && match[1] && match[1].length <= 6) {
              schemeCode = match[1].toUpperCase();
            } else {
              schemeCode = trimmed.split(/\s+/).map((w: string) => w[0]).join('').slice(0, 4).toUpperCase() || 'SS';
            }
          }
        }

        const ppc = it.finishedProduct?.ppc || orderItem?.finishedProduct?.ppc || null;
        const ctn = ppc && ppc > 0 ? Math.ceil(qty / ppc) : (inv.cartons ? Math.ceil(inv.cartons / (inv.items?.length || 1)) : 1);

        const unitRate = Number(it.rate);
        const grossAmount = Number(it.grossAmount) || (qty * unitRate);
        const discountAmount = Number(it.discountAmount) || 0;
        const discountPercent = grossAmount > 0 ? Math.round((discountAmount / grossAmount) * 100 * 10) / 10 : 0;

        return {
          ...it,
          quantity: qty,
          returnedQuantity: returnedQty,
          remainingQuantity: Math.max(0, qty - returnedQty),
          rate: unitRate,
          grossAmount,
          discountAmount,
          discountPercent,
          netAmount: Number(it.netAmount),
          ppc,
          ctn,
          schemeCode,
          scheme: schemeCode,
        };
      }),
    };
  }
}
