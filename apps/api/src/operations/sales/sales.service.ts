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
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { Prisma } from '@shehswar/database';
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
import Decimal from 'decimal.js';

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
    @Optional() private readonly geoScope?: GeoScopeService,
  ) { }

  private async notifyCompanyAdmins(
    organizationId: string,
    companyId: string,
    templateCode: string,
    title: string,
    body: string,
    data?: Record<string, unknown>,
  ) {
    try {
      if (!this.prisma?.user?.findMany || !this.notificationService?.dispatch) return;
      const admins = await this.prisma.user.findMany({
        where: {
          organizationId,
          isActive: true,
          OR: [
            { isSuperAdmin: true },
            {
              companyId,
              userRoles: {
                some: {
                  role: {
                    code: { in: ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN', 'ROLE_FINANCE_MGR'] },
                  },
                },
              },
            },
          ],
        },
        select: { id: true },
        take: 15,
      });
      await Promise.all(
        admins.map((a) =>
          this.notificationService
            .dispatch({
              recipientId: a.id,
              organizationId,
              companyId,
              templateCode,
              channel: NotificationChannel.IN_APP,
              title,
              body,
              data,
            })
            .catch(() => undefined),
        ),
      );
    } catch {
      // Non-blocking notification failure
    }
  }

  private async recordOrderApprovalHistory(params: {
    salesOrderId: string;
    companyId: string;
    stage: 'SUBMISSION' | 'RM_APPROVAL' | 'ADMIN_APPROVAL' | 'RESUBMISSION';
    action: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'RESUBMITTED' | 'MODIFIED_RESET';
    fromStatus?: string | null;
    toStatus: string;
    actor: AuthUser;
    remarks?: string | null;
  }) {
    try {
      if (!(this.prisma as any)?.salesOrderApprovalHistory?.create) return;
      await (this.prisma as any).salesOrderApprovalHistory.create({
        data: {
          id: uuidv7(),
          salesOrderId: params.salesOrderId,
          companyId: params.companyId,
          stage: params.stage,
          action: params.action,
          fromStatus: params.fromStatus ?? null,
          toStatus: params.toStatus,
          actorId: params.actor.id,
          actorName: `${params.actor.firstName || ''} ${params.actor.lastName || ''}`.trim() || params.actor.email,
          actorRole: params.actor.roles?.[0] || (params.actor.isSuperAdmin ? 'ROLE_SUPER_ADMIN' : 'USER'),
          remarks: params.remarks ?? null,
        },
      });
    } catch {
      // Non-blocking in legacy unit tests without approval history mock
    }
  }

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

    // Role-based Market Scope Enforcement (Unified GeoScopeService)
    if (actor) {
      if (this.geoScope) {
        const scope = await this.geoScope.resolveScope(actor, companyId);
        if (!scope.isCompanyWide) {
          const allowedDealers = scope.allowedDealerIds || [];
          where.AND = [
            ...(where.AND || []),
            { id: { in: allowedDealers.length > 0 ? allowedDealers : ['00000000-0000-0000-0000-000000000000'] } },
          ];
        }
      } else if (!actor.isSuperAdmin && !actor.roles.includes('ROLE_SUPER_ADMIN') && !actor.roles.includes('ROLE_COMPANY_ADMIN')) {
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
            ...(where.AND || []),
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
    if (filters?.status && filters.status !== 'ALL') {
      const statuses = String(filters.status)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      where.status = statuses.length > 1 ? { in: statuses } : statuses[0];
    }

    // Unified Geo-RBAC Enforcement for Orders List (Sales Officer -> own orders; RM/AM -> assigned geo scope)
    if (actor && this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, where.companyId || companyId);
      if (!scope.isCompanyWide) {
        if (scope.roleTier === 'SALES_OFFICER') {
          const allowedDealers = scope.allowedDealerIds || [];
          where.AND = [
            ...(where.AND || []),
            {
              OR: [
                { salesOfficerId: actor.id },
                { createdById: actor.id },
                ...(allowedDealers.length > 0 ? [{ dealerId: { in: allowedDealers } }] : []),
              ],
            },
          ];
        } else {
          const geoOr: any[] = [];
          if (scope.allowedRegionIds?.length) geoOr.push({ regionId: { in: scope.allowedRegionIds } });
          if (scope.allowedZoneIds?.length) geoOr.push({ zoneId: { in: scope.allowedZoneIds } });
          if (scope.allowedTerritoryIds?.length) geoOr.push({ territoryId: { in: scope.allowedTerritoryIds } });
          if (scope.allowedDealerIds?.length) geoOr.push({ dealerId: { in: scope.allowedDealerIds } });
          if (scope.allowedOfficerIds?.length) geoOr.push({ salesOfficerId: { in: scope.allowedOfficerIds } });
          where.AND = [
            ...(where.AND || []),
            geoOr.length > 0
              ? { OR: geoOr }
              : { id: '00000000-0000-0000-0000-000000000000' },
          ];
        }
      }
    }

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

    // Enforce Geo-RBAC on single order lookup
    if (actor && this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, order.companyId);
      if (!scope.isCompanyWide) {
        const allowed =
          order.salesOfficerId === actor.id ||
          order.createdById === actor.id ||
          (order.dealerId && scope.allowedDealerIds?.includes(order.dealerId)) ||
          (order.regionId && scope.allowedRegionIds?.includes(order.regionId)) ||
          (order.zoneId && scope.allowedZoneIds?.includes(order.zoneId)) ||
          (order.territoryId && scope.allowedTerritoryIds?.includes(order.territoryId));
        if (!allowed) {
          throw new ForbiddenException('Access denied: this sales order is outside your authorized geographical scope.');
        }
      }
    }

    let approvalHistory: any[] = [];
    try {
      if ((this.prisma as any)?.salesOrderApprovalHistory?.findMany) {
        approvalHistory = await (this.prisma as any).salesOrderApprovalHistory.findMany({
          where: { salesOrderId: order.id },
          orderBy: { createdAt: 'asc' },
        });
      }
    } catch {
      approvalHistory = [];
    }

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
      approvalHistory,
    };
  }

  async createOrder(dto: CreateSalesOrderDto, actor: AuthUser) {
    const organizationId = dto.organizationId || actor.organizationId;
    const companyId = dto.companyId || actor.companyId;

    if (dto.dealerId === companyId) {
      throw new BadRequestException('A company cannot be selected as a customer dealer. Please select a valid commercial dealer.');
    }

    const dealer = await this.prisma.dealer.findFirst({
      where: {
        id: dto.dealerId,
        companyId,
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
    if (!dealer) throw new NotFoundException('Dealer not found in active company');

    // Unified Geo-RBAC Scope Validation (prevents cross-territory & cross-company order creation)
    if (this.geoScope) {
      await this.geoScope.assertDealerAccess(actor, companyId, dealer.id);
    } else if (!actor.isSuperAdmin && !actor.roles.includes('ROLE_SUPER_ADMIN') && !actor.roles.includes('ROLE_COMPANY_ADMIN')) {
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

      // Pricing override authority is strictly Admin-only (enforced on backend regardless of UI)
      const canManualOverride = this.geoScope
        ? this.geoScope.isAdminOrSuper(actor)
        : Boolean(
            actor.isSuperAdmin ||
              actor.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'SUPER_ADMIN', 'ADMIN', 'ROLE_COMPANY_ADMIN'].includes(r.toUpperCase())),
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
                  status: { in: ['PENDING', 'PENDING_RM_APPROVAL', 'PENDING_ADMIN_APPROVAL', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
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
          batch =
            (await this.prisma.productBatch.findFirst({ where: { id: itemBatchId, companyId } })) ||
            (await this.prisma.productBatch.findFirst({ where: { id: itemBatchId, finishedProductId: item.finishedProductId } }));
        } else if (itemBatchNumber) {
          batch =
            (await this.prisma.productBatch.findFirst({
              where: { finishedProductId: item.finishedProductId, companyId, batchNumber: itemBatchNumber },
            })) ||
            (await this.prisma.productBatch.findFirst({
              where: { finishedProductId: item.finishedProductId, batchNumber: itemBatchNumber },
            }));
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
          const isUnquantifiedBatch = Number(batch.initialQuantity || 0) === 0 && Number(batch.availableQuantity || 0) === 0;
          if (!isUnquantifiedBatch) {
            const batchReservedAgg = await this.prisma.salesOrderItem.aggregate({
              where: {
                batchId: batch.id,
                salesOrder: {
                  companyId,
                  ...(dto.warehouseId ? { warehouseId: dto.warehouseId } : {}),
                  status: { in: ['PENDING', 'PENDING_RM_APPROVAL', 'PENDING_ADMIN_APPROVAL', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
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

    const isActorAdmin = this.geoScope
      ? this.geoScope.isAdminOrSuper(actor)
      : Boolean(actor.isSuperAdmin || actor.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN'].includes(r.toUpperCase())));
    const isActorRegionalMgr = this.geoScope
      ? (this.geoScope.isRegionalOrBusinessManager(actor) || this.geoScope.isAreaManager(actor)) && !isActorAdmin
      : Boolean(!isActorAdmin && actor.roles?.some((r) => ['ROLE_BUSINESS_MANAGER', 'ROLE_AREA_MANAGER'].includes(r.toUpperCase())));

    const orderStatus = isCreditHold
      ? 'CREDIT_HOLD'
      : isActorAdmin
        ? 'PENDING'
        : isActorRegionalMgr
          ? 'PENDING_ADMIN_APPROVAL'
          : 'PENDING_RM_APPROVAL';
    const approvalStage = isCreditHold
      ? 'PENDING_RM'
      : isActorAdmin
        ? 'PENDING_ADMIN'
        : isActorRegionalMgr
          ? 'PENDING_ADMIN'
          : 'PENDING_RM';

    const finalReason = isCreditHold
      ? creditHoldReason
      : (requiresEscalation ? 'Pending manager approval: Line items exceed standard role pricing authority' : null);

    const isAcknowledged = Boolean((dto as any).isAcknowledged);
    const now = new Date();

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
        orderDate: dto.orderDate ? new Date(dto.orderDate) : now,
        status: orderStatus as any,
        approvalStage,
        rmApprovedById: isActorRegionalMgr ? actor.id : null,
        rmApprovedAt: isActorRegionalMgr ? now : null,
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
        isAcknowledged,
        acknowledgedAt: isAcknowledged ? now : null,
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

    await this.recordOrderApprovalHistory({
      salesOrderId: order.id,
      companyId,
      stage: 'SUBMISSION',
      action: 'SUBMITTED',
      fromStatus: null,
      toStatus: orderStatus,
      actor,
      remarks: dto.notes || (isAcknowledged ? 'Submitted with dealer acknowledgement' : 'Order submitted'),
    });

    // Notify Stage-1 Regional Manager (or Admins if RM not assigned / RM created order)
    if (orderStatus === 'PENDING_RM_APPROVAL' || orderStatus === 'CREDIT_HOLD') {
      const rmRecipientId = businessManagerId || areaManagerId;
      if (rmRecipientId && rmRecipientId !== actor.id) {
        await this.notificationService
          .dispatch({
            recipientId: rmRecipientId,
            organizationId,
            companyId,
            templateCode: 'SO_PENDING_RM_APPROVAL',
            channel: NotificationChannel.IN_APP,
            title: `New Sales Order Awaiting Regional Approval`,
            body: `Order ${orderNumber} for ${dealer.name} (PKR ${orderTotalAmount.toLocaleString()}) requires your approval.`,
            data: { orderId: order.id, orderNumber, status: orderStatus, category: 'SALES' },
          })
          .catch(() => undefined);
      } else {
        await this.notifyCompanyAdmins(
          organizationId,
          companyId,
          'SO_PENDING_ADMIN_APPROVAL',
          'New Sales Order Awaiting Approval',
          `Order ${orderNumber} for ${dealer.name} (PKR ${orderTotalAmount.toLocaleString()}) was submitted.`,
          { orderId: order.id, orderNumber, status: orderStatus, category: 'SALES' },
        );
      }
    } else if (orderStatus === 'PENDING_ADMIN_APPROVAL') {
      await this.notifyCompanyAdmins(
        organizationId,
        companyId,
        'SO_PENDING_ADMIN_APPROVAL',
        'Sales Order Awaiting Final Admin Approval',
        `Order ${orderNumber} for ${dealer.name} (PKR ${orderTotalAmount.toLocaleString()}) requires final approval.`,
        { orderId: order.id, orderNumber, status: orderStatus, category: 'SALES' },
      );
    }

    this.logger.log(`Sales Order created: ${orderNumber} [${orderStatus}] for dealer ${dealer.name} | Total: ${orderTotalAmount} PKR | Ack: ${isAcknowledged}`);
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
    const isAdminActor = this.geoScope
      ? this.geoScope.isAdminOrSuper(actor)
      : Boolean(actor.isSuperAdmin || actor.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN'].includes(r.toUpperCase())));
    if (!isAdminActor && order.status === 'APPROVED') {
      throw new ForbiddenException('Cannot modify an order after final Admin approval.');
    }
    if (this.geoScope) {
      await this.geoScope.assertDealerAccess(actor, order.companyId, order.dealerId);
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

      const isRequiringReapproval = order.status === 'APPROVED' && (dto.items !== undefined || dto.discountAmount !== undefined || dto.schemeId !== undefined || dto.rateListId !== undefined);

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
          ...(isRequiringReapproval
            ? {
                status: 'PENDING_ADMIN_APPROVAL',
                approvalStage: 'PENDING_ADMIN',
                adminApprovedById: null,
                adminApprovedAt: null,
                approvedById: null,
                approvedAt: null,
              }
            : {}),
        },
        include: {
          dealer: { select: { id: true, name: true, code: true } },
          salesOfficer: { select: { id: true, firstName: true, lastName: true } },
          rateList: { select: { id: true, code: true, name: true } },
          scheme: { select: { id: true, code: true, name: true } },
          items: true,
        },
      });

      if (isRequiringReapproval) {
        await this.recordOrderApprovalHistory({
          salesOrderId: order.id,
          companyId: order.companyId,
          stage: 'ADMIN_APPROVAL',
          action: 'MODIFIED_RESET',
          fromStatus: 'APPROVED',
          toStatus: 'PENDING_ADMIN_APPROVAL',
          actor,
          remarks: 'Approved order modified; prior Admin approval invalidated and re-approval required.',
        });
      }

      this.logger.log(`Sales Order ${order.orderNumber} updated by ${actor.email}. Total: ${totalAmount} | Scheme: ${appliedSchemeName || 'None'}${isRequiringReapproval ? ' (Re-approval required)' : ''}`);
      return this.serializeOrder(updated);
    });
  }

  /**
   * Canonical Two-Stage Sales Order Approval Workflow (Shared by Web & Mobile):
   *   Stage 1 (Regional Manager / Business Manager):
   *     PENDING_RM_APPROVAL / PENDING -> PENDING_ADMIN_APPROVAL (or REJECTED_BY_RM)
   *   Stage 2 (Company Admin / Super Admin / Finance):
   *     PENDING_ADMIN_APPROVAL / PENDING -> APPROVED (or REJECTED_BY_ADMIN)
   * Prevents Sales Officer self-approval, duplicate approvals, skipped stages, and out-of-scope approvals.
   */
  async approveOrRejectOrder(
    id: string,
    dto: ApproveSalesOrderDto & { companyId?: string },
    actor: AuthUser,
    queryCompanyId?: string,
  ) {
    // 1. Block Sales Officers from ever approving or rejecting orders
    const isStrictlySo = this.geoScope
      ? this.geoScope.isStrictlySalesOfficer(actor)
      : Boolean(
          actor.roles?.some((r) => ['ROLE_SALES_OFFICER', 'SALES_OFFICER'].includes(r.toUpperCase())) &&
            !actor.isSuperAdmin &&
            !actor.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN', 'ROLE_BUSINESS_MANAGER', 'ROLE_AREA_MANAGER', 'ROLE_FINANCE_MGR'].includes(r.toUpperCase())),
        );
    if (isStrictlySo) {
      throw new ForbiddenException('Sales Officers are not authorized to approve or reject sales orders.');
    }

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
      include: { dealer: { select: { id: true, name: true } } },
    });
    if (!order) throw new NotFoundException('Sales order not found');

    // 2. Enforce Geo-RBAC for Regional/Area Managers
    if (this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, order.companyId);
      if (!scope.isCompanyWide) {
        const inScope =
          (order.regionId && scope.allowedRegionIds?.includes(order.regionId)) ||
          (order.zoneId && scope.allowedZoneIds?.includes(order.zoneId)) ||
          (order.territoryId && scope.allowedTerritoryIds?.includes(order.territoryId)) ||
          (order.dealerId && scope.allowedDealerIds?.includes(order.dealerId));
        if (!inScope) {
          throw new ForbiddenException('Access denied: you cannot approve or reject an order outside your assigned region/territory.');
        }
      }
    }

    const isAdminApprover = this.geoScope
      ? this.geoScope.canApproveSalesOrderAdmin(actor)
      : Boolean(actor.isSuperAdmin || actor.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN', 'ROLE_FINANCE_MGR'].includes(r.toUpperCase())));

    const prevStatus = order.status;
    if (['APPROVED', 'CONVERTED_TO_SALE'].includes(prevStatus)) {
      throw new BadRequestException(`Order is already ${prevStatus} and cannot be approved again.`);
    }
    if (['REJECTED', 'REJECTED_BY_RM', 'REJECTED_BY_ADMIN'].includes(prevStatus)) {
      throw new BadRequestException(`Order is currently ${prevStatus}. The Sales Officer must edit and resubmit it before review.`);
    }

    const now = new Date();
    let newStatus: string;
    let approvalStage: string;
    let historyStage: 'RM_APPROVAL' | 'ADMIN_APPROVAL';
    const updateData: Record<string, any> = {};

    if (dto.approved) {
      // Credit Hold Enforcement: CREDIT_HOLD orders cannot bypass credit controls unless
      // an APPROVED CreditOverrideRequest exists or live credit check now passes.
      if (prevStatus === 'CREDIT_HOLD') {
        const approvedOverride = (this.prisma as any).creditOverrideRequest?.findFirst
          ? await (this.prisma as any).creditOverrideRequest.findFirst({
              where: {
                salesOrderId: order.id,
                status: 'APPROVED',
              },
              select: { id: true },
            })
          : null;

        if (!approvedOverride) {
          const liveCredit = this.creditControlService?.checkCredit
            ? await this.creditControlService.checkCredit({
                companyId: order.companyId,
                dealerId: order.dealerId,
                salesOfficerId: order.salesOfficerId ?? undefined,
                territoryId: order.territoryId ?? undefined,
                zoneId: order.zoneId ?? undefined,
                regionId: order.regionId ?? undefined,
                orderAmount: Number(order.totalAmount),
                paymentTerm: 'CREDIT',
              })
            : { overall: { allowed: false, reason: 'Credit control check required' } };

          if (!liveCredit?.overall?.allowed) {
            throw new BadRequestException(
              `Order ${order.orderNumber} is on CREDIT_HOLD (${liveCredit?.overall?.reason || order.rejectionReason || 'Credit limit exceeded'}). An approved Credit Override Request or dealer payment reduction is required before approval.`,
            );
          }
        }
      }

      const actingAsRegional = !isAdminApprover || dto.stage === 'REGIONAL';

      if (actingAsRegional) {
        if (!['PENDING_RM_APPROVAL', 'PENDING', 'CREDIT_HOLD'].includes(prevStatus)) {
          throw new BadRequestException(
            prevStatus === 'PENDING_ADMIN_APPROVAL'
              ? 'Order is already approved by Regional Manager and awaiting Admin final approval.'
              : `Order in status "${prevStatus}" cannot undergo Regional approval.`,
          );
        }
        newStatus = 'PENDING_ADMIN_APPROVAL';
        approvalStage = 'PENDING_ADMIN';
        historyStage = 'RM_APPROVAL';
        updateData.status = newStatus;
        updateData.approvalStage = approvalStage;
        updateData.rmApprovedById = actor.id;
        updateData.rmApprovedAt = now;
        updateData.rejectionReason = null;
      } else {
        // Stage 2: Admin Final Approval — prevent skipping Regional Manager when an RM is assigned
        if (prevStatus === 'PENDING_RM_APPROVAL' && order.businessManagerId) {
          throw new BadRequestException(
            'Stage-1 Regional Manager approval is required before Admin final approval.',
          );
        }
        if (!['PENDING_ADMIN_APPROVAL', 'PENDING', 'PENDING_RM_APPROVAL', 'CREDIT_HOLD'].includes(prevStatus)) {
          throw new BadRequestException(`Order in status "${prevStatus}" cannot be approved.`);
        }
        newStatus = 'APPROVED';
        approvalStage = 'COMPLETED';
        historyStage = 'ADMIN_APPROVAL';
        updateData.status = newStatus;
        updateData.approvalStage = approvalStage;
        updateData.adminApprovedById = actor.id;
        updateData.adminApprovedAt = now;
        updateData.approvedById = actor.id;
        updateData.approvedAt = now;
        updateData.rejectionReason = null;
      }
    } else {
      const cleanReason = String(dto.rejectionReason || dto.remarks || '').trim();
      if (!cleanReason) {
        throw new BadRequestException('A rejection reason is required when rejecting a sales order.');
      }
      const actingAsRegional = !isAdminApprover || dto.stage === 'REGIONAL';
      if (actingAsRegional && prevStatus === 'PENDING_ADMIN_APPROVAL') {
        throw new BadRequestException('Order has already progressed to Admin approval and cannot be rejected at the Regional stage.');
      }
      newStatus = actingAsRegional ? 'REJECTED_BY_RM' : 'REJECTED_BY_ADMIN';
      approvalStage = 'REJECTED';
      historyStage = actingAsRegional ? 'RM_APPROVAL' : 'ADMIN_APPROVAL';
      updateData.status = newStatus;
      updateData.approvalStage = approvalStage;
      updateData.rejectionReason = cleanReason;
      updateData.rejectedById = actor.id;
      updateData.rejectedAt = now;
    }

    const updated = await this.prisma.salesOrder.update({
      where: { id },
      data: updateData,
    });

    await this.recordOrderApprovalHistory({
      salesOrderId: order.id,
      companyId: order.companyId,
      stage: historyStage,
      action: dto.approved ? 'APPROVED' : 'REJECTED',
      fromStatus: prevStatus,
      toStatus: newStatus,
      actor,
      remarks: dto.approved ? (dto.remarks || `Approved at ${historyStage}`) : updateData.rejectionReason,
    });

    // Notify stakeholders
    const dealerLabel = (order as any).dealer?.name || 'Dealer';
    if (order.salesOfficerId) {
      const title =
        newStatus === 'PENDING_ADMIN_APPROVAL'
          ? 'Sales Order Approved by Regional Manager'
          : newStatus === 'APPROVED'
            ? 'Sales Order Final Approved'
            : 'Sales Order Rejected';
      const body =
        newStatus === 'PENDING_ADMIN_APPROVAL'
          ? `Order ${order.orderNumber} (${dealerLabel}) was approved by Regional Manager and forwarded to Admin.`
          : newStatus === 'APPROVED'
            ? `Order ${order.orderNumber} (${dealerLabel}) received final approval and is ready for dispatch.`
            : `Order ${order.orderNumber} (${dealerLabel}) was rejected: ${updateData.rejectionReason}`;

      await this.notificationService
        .dispatch({
          recipientId: order.salesOfficerId,
          organizationId: order.organizationId,
          companyId: order.companyId,
          templateCode: dto.approved ? (newStatus === 'APPROVED' ? 'SO_APPROVED' : 'SO_RM_APPROVED') : 'SO_REJECTED',
          channel: NotificationChannel.IN_APP,
          title,
          body,
          data: {
            orderId: order.id,
            orderNumber: order.orderNumber,
            status: newStatus,
            reason: updateData.rejectionReason,
            category: 'SALES',
          },
        })
        .catch(() => undefined);
    }

    if (newStatus === 'PENDING_ADMIN_APPROVAL') {
      await this.notifyCompanyAdmins(
        order.organizationId,
        order.companyId,
        'SO_PENDING_ADMIN_APPROVAL',
        'Sales Order Ready for Final Admin Approval',
        `Order ${order.orderNumber} (${dealerLabel}) was approved by Regional Manager and awaits final approval.`,
        { orderId: order.id, orderNumber: order.orderNumber, status: newStatus, category: 'SALES' },
      );
    }

    this.logger.log(`Sales Order ${order.orderNumber} ${prevStatus} → ${newStatus} by ${actor.email}`);
    return this.serializeOrder(updated);
  }

  async approveOrder(id: string, dto: ApproveSalesOrderDto, actor: AuthUser, queryCompanyId?: string) {
    return this.approveOrRejectOrder(id, { ...dto, approved: true }, actor, queryCompanyId);
  }

  async rejectOrder(id: string, rejectionReason: string, actor: AuthUser, queryCompanyId?: string) {
    return this.approveOrRejectOrder(id, { approved: false, rejectionReason }, actor, queryCompanyId);
  }

  async resubmitOrder(
    id: string,
    dto: {
      notes?: string;
      isAcknowledged?: boolean;
      warehouseId?: string;
      items?: any[];
      companyId?: string;
    },
    actor: AuthUser,
    queryCompanyId?: string,
  ) {
    const order = await this.prisma.salesOrder.findUnique({
      where: { id },
      include: { dealer: { select: { id: true, name: true } }, items: true },
    });
    if (!order) throw new NotFoundException('Sales order not found');

    const isAdmin = this.geoScope
      ? this.geoScope.isAdminOrSuper(actor)
      : Boolean(actor.isSuperAdmin || actor.roles?.includes('ROLE_COMPANY_ADMIN'));
    if (!isAdmin && order.salesOfficerId !== actor.id && order.createdById !== actor.id) {
      throw new ForbiddenException('Only the originating Sales Officer or an Administrator can resubmit this order.');
    }

    if (!['REJECTED', 'REJECTED_BY_RM', 'REJECTED_BY_ADMIN', 'CREDIT_HOLD'].includes(order.status)) {
      throw new BadRequestException(`Only rejected or credit-hold orders can be resubmitted (current status: ${order.status}).`);
    }

    const prevStatus = order.status;
    let effectiveTotalAmount = Number(order.totalAmount || 0);
    if (dto.items && Array.isArray(dto.items) && dto.items.length > 0) {
      // Re-resolve server-authoritative pricing for items with schemeId + finishedProductId
      const normalizedItems: any[] = [];
      for (const rawItem of dto.items) {
        const qty = Number(rawItem.quantity || 0);
        if (qty <= 0) throw new BadRequestException('Order item quantity must be greater than zero.');
        let baseRate = Number(rawItem.baseRate ?? rawItem.unitPrice ?? 0);
        let unitPrice = Number(rawItem.unitPrice ?? baseRate);
        let discountPercent = Number(rawItem.discountPercent ?? 0);
        let discountAmount = Number(rawItem.discountAmount ?? 0);
        let rateListId = rawItem.rateListId ?? order.rateListId ?? undefined;
        let rateListVersionId = rawItem.rateListVersionId ?? order.rateListVersionId ?? undefined;
        const itemSchemeId = rawItem.schemeId ?? order.schemeId ?? undefined;

        if (itemSchemeId && rawItem.finishedProductId && this.pricingService?.resolvePrice) {
          const resolved = await this.pricingService.resolvePrice(
            {
              companyId: order.companyId,
              finishedProductId: rawItem.finishedProductId,
              quantity: qty,
              requestedSchemeId: itemSchemeId,
              dealerId: order.dealerId,
              orderDate: order.orderDate ? new Date(order.orderDate).toISOString().slice(0, 10) : undefined,
              paymentTerm: order.paymentTerm || undefined,
            },
            actor,
          );
          if (resolved && resolved.rateFound !== false && Number(resolved.baseRate || 0) > 0) {
            baseRate = Number(resolved.baseRate);
            discountPercent = Number(resolved.discountPercent ?? 0);
            discountAmount = Number(resolved.discountAmount ?? 0);
            unitPrice = Number(resolved.finalUnitRate ?? (baseRate - discountAmount));
            rateListId = resolved.rateListId ?? rateListId;
            rateListVersionId = resolved.rateListVersionId ?? rateListVersionId;
          }
        }
        const totalPrice = Math.round(unitPrice * qty * 100) / 100;
        normalizedItems.push({
          ...rawItem,
          schemeId: itemSchemeId,
          rateListId,
          rateListVersionId,
          quantity: qty,
          baseRate,
          unitPrice,
          discountPercent,
          discountAmount,
          totalPrice,
        });
      }

      effectiveTotalAmount = normalizedItems.reduce((s, it) => s + Number(it.totalPrice || 0), 0);

      await this.updateOrder(
        id,
        {
          companyId: order.companyId,
          warehouseId: dto.warehouseId ?? order.warehouseId ?? undefined,
          notes: dto.notes ?? order.notes ?? undefined,
          items: normalizedItems,
        },
        actor,
        queryCompanyId || order.companyId,
      );
    }

    // Re-check credit controls on resubmission so CREDIT_HOLD cannot be bypassed via resubmit
    let nextStatus = 'PENDING_RM_APPROVAL';
    let nextApprovalStage = 'PENDING_RM';
    let nextCreditHoldReason: string | null = null;
    if ((order.paymentTerm || 'CREDIT').toUpperCase() === 'CREDIT' && this.creditControlService?.checkCredit) {
      const approvedOverride = (this.prisma as any).creditOverrideRequest?.findFirst
        ? await (this.prisma as any).creditOverrideRequest.findFirst({
            where: { salesOrderId: order.id, status: 'APPROVED' },
            select: { id: true },
          })
        : null;
      if (!approvedOverride) {
        const creditRes = await this.creditControlService.checkCredit({
          companyId: order.companyId,
          dealerId: order.dealerId,
          salesOfficerId: order.salesOfficerId ?? undefined,
          territoryId: order.territoryId ?? undefined,
          zoneId: order.zoneId ?? undefined,
          regionId: order.regionId ?? undefined,
          orderAmount: effectiveTotalAmount,
          paymentTerm: 'CREDIT',
        });
        if (creditRes?.overall && !creditRes.overall.allowed) {
          nextStatus = 'CREDIT_HOLD';
          nextCreditHoldReason = `Credit Limit Exceeded at ${creditRes.overall.blockingLevel} tier: ${creditRes.overall.reason}`;
        }
      }
    }

    const now = new Date();
    const ackUpdated = dto.isAcknowledged !== undefined;
    const updated = await this.prisma.salesOrder.update({
      where: { id },
      data: {
        status: nextStatus,
        approvalStage: nextApprovalStage,
        rejectionReason: nextCreditHoldReason,
        rejectedById: null,
        rejectedAt: null,
        rmApprovedById: null,
        rmApprovedAt: null,
        adminApprovedById: null,
        adminApprovedAt: null,
        notes: dto.notes !== undefined ? dto.notes : order.notes,
        ...(ackUpdated
          ? { isAcknowledged: Boolean(dto.isAcknowledged), acknowledgedAt: dto.isAcknowledged ? now : null }
          : {}),
      },
      include: {
        dealer: { select: { id: true, name: true, code: true } },
        items: true,
      },
    });

    await this.recordOrderApprovalHistory({
      salesOrderId: order.id,
      companyId: order.companyId,
      stage: 'RESUBMISSION',
      action: 'RESUBMITTED',
      fromStatus: prevStatus,
      toStatus: nextStatus,
      actor,
      remarks: dto.notes || (nextStatus === 'CREDIT_HOLD' ? nextCreditHoldReason || 'Resubmitted (Credit Hold)' : 'Corrected and resubmitted by Sales Officer'),
    });

    const rmRecipientId = order.businessManagerId || order.areaManagerId;
    if (rmRecipientId && rmRecipientId !== actor.id) {
      await this.notificationService
        .dispatch({
          recipientId: rmRecipientId,
          organizationId: order.organizationId,
          companyId: order.companyId,
          templateCode: 'SO_RESUBMITTED',
          channel: NotificationChannel.IN_APP,
          title: 'Rejected Sales Order Resubmitted',
          body: `Order ${order.orderNumber} (${(order as any).dealer?.name || 'Dealer'}) was updated and resubmitted for your approval.`,
          data: { orderId: order.id, orderNumber: order.orderNumber, status: 'PENDING_RM_APPROVAL', category: 'SALES' },
        })
        .catch(() => undefined);
    }

    return this.serializeOrder(updated);
  }

  async getOrderApprovalHistory(id: string, actor: AuthUser, companyId?: string) {
    const order = await this.prisma.salesOrder.findUnique({ where: { id } });
    if (!order) throw new NotFoundException('Sales order not found');
    if (this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, companyId || order.companyId);
      if (!scope.isCompanyWide) {
        const allowed =
          order.salesOfficerId === actor.id ||
          order.createdById === actor.id ||
          (order.dealerId && scope.allowedDealerIds?.includes(order.dealerId)) ||
          (order.regionId && scope.allowedRegionIds?.includes(order.regionId));
        if (!allowed) {
          throw new ForbiddenException('Access denied: approval history is outside your geographical scope.');
        }
      }
    }
    if (!(this.prisma as any)?.salesOrderApprovalHistory?.findMany) return [];
    return (this.prisma as any).salesOrderApprovalHistory.findMany({
      where: { salesOrderId: id },
      orderBy: { createdAt: 'asc' },
    });
  }

  async updateAcknowledgement(id: string, isAcknowledged: boolean, actor: AuthUser) {
    const existing = await this.prisma.salesOrder.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Sales Order ${id} not found`);
    }
    if (this.geoScope) {
      await this.geoScope.assertDealerAccess(actor, existing.companyId, existing.dealerId);
      if (this.geoScope.isStrictlySalesOfficer(actor)) {
        if (!['APPROVED', 'CONVERTED_TO_SALE'].includes(existing.status)) {
          throw new BadRequestException(
            `Only confirmed (Approved or Invoiced) orders can be marked as acknowledged by a Sales Officer (current status: ${existing.status}).`,
          );
        }
        if (existing.isAcknowledged && !Boolean(isAcknowledged)) {
          throw new ForbiddenException(
            'Once a confirmed order is acknowledged, only an Administrator or Dispatch user can revert it to Pending.',
          );
        }
      }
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
    this.geoScope?.assertFinancialMutationAllowed(actor, 'convert sales orders to sales invoices');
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
            const isUnquantifiedBatch = Number(batch.initialQuantity || 0) === 0 && Number(batch.availableQuantity || 0) === 0;
            if (!isUnquantifiedBatch) {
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

      const isHistorical = false;
      const now = new Date();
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
          invoiceDate: now,
          postingStatus: 'POSTED',
          financialPostingStatus: 'POSTED',
          inventoryPostingStatus: 'POSTED',
          financialPostedAt: now,
          financialPostedById: actor.id,
          inventoryPostedAt: now,
          inventoryPostedById: actor.id,
          postingMode: 'NORMAL',
          grossAmount: netAmount,
          discountAmount: dto.discountAmount ?? 0,
          taxAmount: dto.taxAmount ?? 0,
          netAmount,
          notes: dto.notes ?? null,
          createdById: actor.id,
          postedAt: now,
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
        entryDate: invoice.invoiceDate,
        salesInvoiceId: invoice.id,
        postingMode: isHistorical ? 'HISTORICAL' : 'NORMAL',
      });

      // 4. General Ledger: Double-entry balanced posting (Section 4 & 60)
      const taxAmt = Number(dto.taxAmount || 0);
      const revAmt = new Decimal(netAmount).minus(taxAmt).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
      await this.financeService.postJournalEntry(tx, {
        organizationId,
        companyId,
        entryNumber: `JV-${invoiceNumber}`,
        entryDate: invoice.invoiceDate,
        sourceType: 'SALES_INVOICE',
        sourceId: invoice.id,
        entryType: 'SALES_INVOICE',
        referenceType: 'SALES_INVOICE',
        referenceId: invoice.id,
        referenceNumber: invoiceNumber,
        description: `Sales Invoice ${invoiceNumber} - ${order.dealer?.name}`,
        createdById: actor.id,
        postingMode: 'NORMAL',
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

      await this.recordPostingAudit(tx, {
        organizationId,
        companyId,
        documentType: 'SALES_INVOICE',
        documentId: invoice.id,
        documentNumber: invoice.invoiceNumber,
        action: 'COMPLETE_POST',
        postingMode: 'NORMAL',
        previousPostingStatus: 'DRAFT',
        newPostingStatus: 'POSTED',
        previousFinancialStatus: 'PENDING',
        newFinancialStatus: 'POSTED',
        previousInventoryStatus: 'PENDING',
        newInventoryStatus: 'POSTED',
        actor,
        reason: `Converted from Sales Order ${order.orderNumber}`,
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
      financialStatus?: string;
      inventoryStatus?: string;
      postingMode?: string;
      inconsistentOnly?: boolean;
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
    if (this.geoScope && actor) {
      const scope = await this.geoScope.resolveScope(actor, companyId);
      if (!scope.isCompanyWide) {
        const allowedDealers = scope.allowedDealerIds || [];
        if (filters?.dealerId && !allowedDealers.includes(filters.dealerId)) {
          return { total: 0, data: [] };
        }
        if (!filters?.dealerId) {
          where.dealerId = { in: allowedDealers.length > 0 ? allowedDealers : ['00000000-0000-0000-0000-000000000000'] };
        }
      }
    }
    if (filters?.warehouseId) where.warehouseId = filters.warehouseId;
    if (filters?.status) where.postingStatus = filters.status;
    if (filters?.financialStatus) where.financialPostingStatus = filters.financialStatus;
    if (filters?.inventoryStatus) where.inventoryPostingStatus = filters.inventoryStatus;
    if (filters?.postingMode) where.postingMode = filters.postingMode;
    if (filters?.inconsistentOnly) where.postingInconsistent = true;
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
    if (this.geoScope && actor && invoice.dealerId) {
      await this.geoScope.assertDealerAccess(actor, invoice.companyId, invoice.dealerId);
    }
    return this.serializeInvoice(invoice);
  }

  async createInvoice(dto: CreateSalesInvoiceDto, actor: AuthUser) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'create sales invoices');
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

  // =========================================================================
  // INDEPENDENT POSTING, HISTORICAL FINANCIAL AUTOMATION & REVERSAL HELPERS
  // =========================================================================

  private assertAdminActor(actor: AuthUser, actionLabel: string) {
    const isAdmin = Boolean(
      actor &&
      (actor.isSuperAdmin ||
        actor.roles?.includes('ROLE_SUPER_ADMIN') ||
        actor.roles?.includes('ROLE_COMPANY_ADMIN')),
    );
    if (!isAdmin) {
      throw new ForbiddenException(
        `Administrator privileges are required to ${actionLabel}.`,
      );
    }
  }

  private async assertCompanyAccess(
    documentCompanyId: string,
    actor: AuthUser,
    requestedCompanyId?: string,
  ) {
    const isSuper = Boolean(actor && (actor.isSuperAdmin || actor.roles?.includes('ROLE_SUPER_ADMIN')));
    if (isSuper) return;

    const allowed = await this.resolveAllowedCompanyIds(actor.companyId);
    if (!allowed.includes(documentCompanyId)) {
      throw new ForbiddenException('Access denied: document belongs to a different company scope.');
    }
    if (requestedCompanyId && requestedCompanyId !== 'ALL' && requestedCompanyId !== documentCompanyId && !allowed.includes(requestedCompanyId)) {
      throw new ForbiddenException('Access denied: requested company outside authorized scope.');
    }
  }

  private computeOverallPostingStatus(
    finStatus: string,
    invStatus: string,
    isDeliveryChallan?: boolean,
  ): string {
    if (isDeliveryChallan) {
      if (invStatus === 'REVERSED') return 'REVERSED';
      return invStatus === 'POSTED' ? 'POSTED' : 'DRAFT';
    }
    if (finStatus === 'POSTED' && invStatus === 'POSTED') return 'POSTED';
    if (finStatus === 'POSTED' || invStatus === 'POSTED') return 'PARTIALLY_POSTED';
    if (finStatus === 'REVERSED' || invStatus === 'REVERSED') return 'REVERSED';
    return 'DRAFT';
  }

  private async recordPostingAudit(
    tx: Prisma.TransactionClient | PrismaService,
    params: {
      organizationId: string;
      companyId: string;
      documentType: 'SALES_INVOICE' | 'SALES_RETURN';
      documentId: string;
      documentNumber: string;
      action: string;
      postingMode?: string;
      previousPostingStatus?: string | null;
      newPostingStatus?: string | null;
      previousFinancialStatus?: string | null;
      newFinancialStatus?: string | null;
      previousInventoryStatus?: string | null;
      newInventoryStatus?: string | null;
      actor?: AuthUser;
      migrationRef?: string | null;
      reason?: string | null;
      metadata?: any;
    },
  ) {
    await (tx as any).documentPostingAudit.create({
      data: {
        id: uuidv7(),
        organizationId: params.organizationId,
        companyId: params.companyId,
        documentType: params.documentType,
        documentId: params.documentId,
        documentNumber: params.documentNumber,
        action: params.action,
        postingMode: params.postingMode || 'NORMAL',
        previousPostingStatus: params.previousPostingStatus ?? null,
        newPostingStatus: params.newPostingStatus ?? null,
        previousFinancialStatus: params.previousFinancialStatus ?? null,
        newFinancialStatus: params.newFinancialStatus ?? null,
        previousInventoryStatus: params.previousInventoryStatus ?? null,
        newInventoryStatus: params.newInventoryStatus ?? null,
        actorId: params.actor?.id ?? null,
        actorEmail: params.actor?.email ?? null,
        migrationRef: params.migrationRef ?? null,
        reason: params.reason ?? null,
        metadata: params.metadata ?? undefined,
      },
    });
  }

  private async lockSalesInvoiceInTx(tx: any, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "sales_invoices" WHERE "id" = ${id}::uuid FOR UPDATE
    `;
    if (!rows || rows.length === 0) {
      throw new NotFoundException('Sales invoice not found');
    }
  }

  private async lockSalesReturnInTx(tx: any, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "sales_returns" WHERE "id" = ${id}::uuid FOR UPDATE
    `;
    if (!rows || rows.length === 0) {
      throw new NotFoundException('Sales return not found');
    }
  }

  private async ensureNotIntercompanyLinked(tx: any, invoice: { id: string; organizationId: string; invoiceNumber: string; notes?: string | null }) {
    if ((invoice.notes || '').includes('[INTERCOMPANY_TRANSFER]')) {
      throw new ForbiddenException(
        `Protected intercompany sales invoice ${invoice.invoiceNumber} cannot be deleted or independently modified.`,
      );
    }
    const linkedPurchase = await tx.purchaseInvoice.findFirst({
      where: {
        organizationId: invoice.organizationId,
        vendorInvoiceNo: invoice.invoiceNumber,
      },
      select: { id: true, voucherNumber: true, companyId: true },
    });
    if (linkedPurchase) {
      throw new ForbiddenException(
        `Sales invoice ${invoice.invoiceNumber} is linked to child Purchase Invoice ${linkedPurchase.voucherNumber} and is protected from destructive deletion.`,
      );
    }
  }

  private validateInvoiceFinancialAmounts(invoice: any, strictItemSum: boolean) {
    const netDec = new Decimal(invoice.netAmount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const grossDec = new Decimal(invoice.grossAmount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const discDec = new Decimal(invoice.discountAmount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const taxDec = new Decimal(invoice.taxAmount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (netDec.lessThanOrEqualTo(0)) {
      throw new BadRequestException(
        `Sales invoice ${invoice.invoiceNumber} has invalid netAmount (${netDec.toFixed(2)}). Financial posting requires positive net amount.`,
      );
    }
    if (taxDec.lessThan(0)) {
      throw new BadRequestException(
        `Sales invoice ${invoice.invoiceNumber} has negative taxAmount (${taxDec.toFixed(2)}).`,
      );
    }
    const revDec = netDec.minus(taxDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (revDec.lessThan(0)) {
      throw new BadRequestException(
        `Sales invoice ${invoice.invoiceNumber} has taxAmount (${taxDec.toFixed(2)}) exceeding netAmount (${netDec.toFixed(2)}).`,
      );
    }

    const headerComputed = grossDec.minus(discDec).plus(taxDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (grossDec.greaterThan(0) && netDec.minus(headerComputed).abs().greaterThan(new Decimal('1.00'))) {
      throw new BadRequestException(
        `Invoice ${invoice.invoiceNumber} amount mismatch: netAmount=${netDec.toFixed(2)} does not equal gross-discount+tax=${headerComputed.toFixed(2)}.`,
      );
    }

    if (strictItemSum && Array.isArray(invoice.items) && invoice.items.length > 0) {
      const itemsSumDec = invoice.items
        .reduce((acc: Decimal, it: any) => acc.plus(new Decimal(it.netAmount?.toString() ?? '0')), new Decimal(0))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const diffDirect = netDec.minus(itemsSumDec).abs();
      const itemsWithHeaderAdj = itemsSumDec.minus(discDec).plus(taxDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const diffAdj = netDec.minus(itemsWithHeaderAdj).abs();
      if (diffDirect.greaterThan(new Decimal('1.00')) && diffAdj.greaterThan(new Decimal('1.00'))) {
        throw new BadRequestException(
          `Invoice ${invoice.invoiceNumber} amount mismatch: netAmount=${netDec.toFixed(2)}, itemsSum=${itemsSumDec.toFixed(2)}.`,
        );
      }
    }

    return { netDec, grossDec, discDec, taxDec, revDec };
  }

  private async executeInvoiceFinancialPostingInTx(
    tx: any,
    invoice: any,
    actor: AuthUser,
    options: { mode: 'NORMAL' | 'HISTORICAL'; migrationRef?: string | null },
  ) {
    if (invoice.isDeliveryChallan) {
      throw new BadRequestException('Delivery challans cannot be posted financially.');
    }
    if ((invoice.notes || '').includes('[INTERCOMPANY_TRANSFER]')) {
      throw new BadRequestException('Intercompany transfer invoices follow intercompany settlement rules.');
    }

    const mode = options.mode || 'NORMAL';
    const migrationRef = options.migrationRef || null;
    const isHistorical = mode === 'HISTORICAL';

    if (isHistorical) {
      this.assertAdminActor(actor, 'perform historical financial posting');
    }

    const { netDec, taxDec, revDec } = this.validateInvoiceFinancialAmounts(invoice, isHistorical);
    const txnDate = invoice.invoiceDate ? new Date(invoice.invoiceDate) : new Date();
    if (isNaN(txnDate.getTime())) {
      throw new BadRequestException(`Sales invoice ${invoice.invoiceNumber} has invalid invoiceDate.`);
    }

    if (isHistorical) {
      const requiredCodes = taxDec.greaterThan(0) ? ['1100', '4000', '2100'] : ['1100', '4000'];
      const coaCheck = await this.financeService.verifyChartOfAccounts(
        invoice.organizationId,
        invoice.companyId,
        requiredCodes,
        tx,
      );
      if (!coaCheck.configured) {
        throw new BadRequestException(coaCheck.blockers.join(' | '));
      }
    }

    // 1. Dealer Ledger entry (skip ONLY if not already active — otherwise duplicate check throws/prevents)
    const activeLedger = await tx.dealerLedgerEntry.findFirst({
      where: {
        companyId: invoice.companyId,
        salesInvoiceId: invoice.id,
        entryType: 'SALE_INVOICE',
        isReversed: false,
      },
    });
    if (!activeLedger) {
      await this.dealerLedger.postEntry(tx, {
        organizationId: invoice.organizationId,
        companyId: invoice.companyId,
        dealerId: invoice.dealerId,
        entryType: 'SALE_INVOICE',
        referenceId: invoice.id,
        voucherNumber: invoice.invoiceNumber,
        description: isHistorical
          ? `Historical Sales Invoice ${invoice.invoiceNumber}`
          : `Sales Invoice ${invoice.invoiceNumber}`,
        debit: Number(netDec.toFixed(2)),
        credit: 0,
        entryDate: txnDate,
        salesInvoiceId: invoice.id,
        sourceType: 'SALE_INVOICE',
        sourceId: invoice.id,
        sourceNumber: invoice.invoiceNumber,
        postingMode: mode,
        migrationRef: migrationRef ?? undefined,
      });
    } else if (isHistorical) {
      throw new ConflictException(
        `Dealer ledger entry already exists for historical invoice ${invoice.invoiceNumber}.`,
      );
    }

    // 2. General Ledger journal entry
    const activeJournal = await tx.journalEntry.findFirst({
      where: {
        companyId: invoice.companyId,
        sourceType: 'SALES_INVOICE',
        sourceId: invoice.id,
        isReversed: false,
        isReversal: false,
        status: 'POSTED',
      },
    });
    if (!activeJournal) {
      await this.financeService.postJournalEntry(tx, {
        organizationId: invoice.organizationId,
        companyId: invoice.companyId,
        entryNumber: `JV-${invoice.invoiceNumber}`,
        entryDate: txnDate,
        sourceType: 'SALES_INVOICE',
        sourceId: invoice.id,
        entryType: 'SALES_INVOICE',
        referenceType: 'SALES_INVOICE',
        referenceId: invoice.id,
        referenceNumber: invoice.invoiceNumber,
        description: `${isHistorical ? 'Historical ' : ''}Sales Invoice ${invoice.invoiceNumber} - ${invoice.dealer?.name || ''}`,
        createdById: actor.id,
        strictAccountResolution: isHistorical,
        postingMode: mode,
        migrationRef: migrationRef ?? undefined,
        lines: [
          {
            accountCode: '1100',
            debit: Number(netDec.toFixed(2)),
            credit: 0,
            dealerId: invoice.dealerId,
            salesOfficerId: invoice.salesOfficerId ?? undefined,
            territoryId: invoice.territoryId ?? undefined,
            zoneId: invoice.zoneId ?? undefined,
            regionId: invoice.regionId ?? undefined,
            description: `Receivable from ${invoice.dealer?.name || invoice.dealerId}`,
          },
          ...(taxDec.greaterThan(0)
            ? [
              {
                accountCode: '4000',
                debit: 0,
                credit: Number(revDec.toFixed(2)),
                salesOfficerId: invoice.salesOfficerId ?? undefined,
                territoryId: invoice.territoryId ?? undefined,
                zoneId: invoice.zoneId ?? undefined,
                regionId: invoice.regionId ?? undefined,
                description: 'Sales Revenue',
              },
              {
                accountCode: '2100',
                debit: 0,
                credit: Number(taxDec.toFixed(2)),
                salesOfficerId: invoice.salesOfficerId ?? undefined,
                territoryId: invoice.territoryId ?? undefined,
                zoneId: invoice.zoneId ?? undefined,
                regionId: invoice.regionId ?? undefined,
                description: 'Sales Tax Payable',
              },
            ]
            : [
              {
                accountCode: '4000',
                debit: 0,
                credit: Number(netDec.toFixed(2)),
                salesOfficerId: invoice.salesOfficerId ?? undefined,
                territoryId: invoice.territoryId ?? undefined,
                zoneId: invoice.zoneId ?? undefined,
                regionId: invoice.regionId ?? undefined,
                description: 'Sales Revenue',
              },
            ]),
        ],
      });
    } else if (isHistorical) {
      throw new ConflictException(
        `Journal entry already exists for historical invoice ${invoice.invoiceNumber}.`,
      );
    }
  }

  private async executeInvoiceInventoryPostingInTx(
    tx: any,
    invoice: any,
    _actor: AuthUser,
  ) {
    if (invoice.isDeliveryChallan) return;

    const existingStock = await tx.stockLedgerEntry.count({
      where: {
        companyId: invoice.companyId,
        OR: [{ salesInvoiceId: invoice.id }, { referenceId: invoice.id }],
        transactionType: 'SALE',
        isReversed: false,
      },
    });
    if (existingStock > 0) {
      throw new ConflictException(
        `Active stock movements already exist for invoice ${invoice.invoiceNumber}. Cannot deduct inventory twice.`,
      );
    }

    for (const item of invoice.items || []) {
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
          notes: `Sale to ${invoice.dealer?.name || invoice.dealerId}`,
        });

        if (item.batchId) {
          const batch = await tx.productBatch.findUnique({ where: { id: item.batchId } });
          if (batch && Number(batch.availableQuantity) < Number(item.quantity)) {
            throw new BadRequestException(
              `Insufficient batch availability on batch ${batch.batchNumber} for "${item.productName}". Available: ${Number(batch.availableQuantity)}, Requested: ${Number(item.quantity)}.`,
            );
          }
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

  /**
   * Independent Financial-Only Posting for a Sales Invoice (Normal or Historical mode).
   * Updates Dealer Ledger + GL Journal without modifying warehouse inventory or costing.
   */
  async postInvoiceFinancial(
    id: string,
    actor: AuthUser,
    options?: { mode?: 'NORMAL' | 'HISTORICAL'; migrationRef?: string; companyId?: string },
  ) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'post sales invoice financial entries');
    const mode: 'NORMAL' | 'HISTORICAL' = options?.mode === 'HISTORICAL' ? 'HISTORICAL' : 'NORMAL';
    if (mode === 'HISTORICAL') {
      this.assertAdminActor(actor, 'post historical financial transactions');
    }

    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesInvoiceInTx(tx, id);

      const invoice = await tx.salesInvoice.findUnique({
        where: { id },
        include: {
          items: true,
          dealer: {
            include: {
              territory: { include: { zone: { include: { region: true } } } },
            },
          },
        },
      });
      if (!invoice) throw new NotFoundException('Sales invoice not found');
      await this.assertCompanyAccess(invoice.companyId, actor, options?.companyId);

      if (invoice.financialPostingStatus === 'POSTED') {
        return {
          alreadyPosted: true,
          invoice: this.serializeInvoice(invoice),
        };
      }

      const prevFin = invoice.financialPostingStatus;
      const prevInv = invoice.inventoryPostingStatus;
      const prevOverall = invoice.postingStatus;

      await this.executeInvoiceFinancialPostingInTx(tx, invoice, actor, {
        mode,
        migrationRef: options?.migrationRef,
      });

      const newOverall = this.computeOverallPostingStatus('POSTED', prevInv, invoice.isDeliveryChallan);
      const now = new Date();
      const updated = await tx.salesInvoice.update({
        where: { id },
        data: {
          financialPostingStatus: 'POSTED',
          financialPostedAt: now,
          financialPostedById: actor.id,
          financialReversedAt: null,
          financialReversedById: null,
          financialReversalReason: null,
          postingMode: invoice.postingMode || mode,
          migrationRef: options?.migrationRef || invoice.migrationRef,
          postingInconsistent: false,
          postingStatus: newOverall,
          postedAt: newOverall === 'POSTED' ? (invoice.postedAt || now) : invoice.postedAt,
        },
        include: { items: true, dealer: true },
      });

      await this.recordPostingAudit(tx, {
        organizationId: invoice.organizationId,
        companyId: invoice.companyId,
        documentType: 'SALES_INVOICE',
        documentId: invoice.id,
        documentNumber: invoice.invoiceNumber,
        action: mode === 'HISTORICAL' ? 'HISTORICAL_POST' : 'FINANCE_POST',
        postingMode: mode,
        previousPostingStatus: prevOverall,
        newPostingStatus: newOverall,
        previousFinancialStatus: prevFin,
        newFinancialStatus: 'POSTED',
        previousInventoryStatus: prevInv,
        newInventoryStatus: prevInv,
        actor,
        migrationRef: options?.migrationRef ?? invoice.migrationRef,
        reason: mode === 'HISTORICAL' ? 'Historical financial posting (inventory unchanged)' : 'Financial ledger & GL posting',
      });

      return this.serializeInvoice(updated);
    });
  }

  /**
   * Independent Inventory-Only Posting for a Sales Invoice.
   * Performs warehouse stock deduction (validating non-negative stock & batches) without touching Dealer Ledger/Revenue GL.
   */
  async postInvoiceInventory(id: string, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'post sales invoice inventory deductions');
    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesInvoiceInTx(tx, id);

      const invoice = await tx.salesInvoice.findUnique({
        where: { id },
        include: { items: true, dealer: true },
      });
      if (!invoice) throw new NotFoundException('Sales invoice not found');
      await this.assertCompanyAccess(invoice.companyId, actor, companyId);

      if (invoice.inventoryPostingStatus === 'POSTED') {
        return {
          alreadyPosted: true,
          invoice: this.serializeInvoice(invoice),
        };
      }

      const prevFin = invoice.financialPostingStatus;
      const prevInv = invoice.inventoryPostingStatus;
      const prevOverall = invoice.postingStatus;

      await this.executeInvoiceInventoryPostingInTx(tx, invoice, actor);

      const newOverall = this.computeOverallPostingStatus(prevFin, 'POSTED', invoice.isDeliveryChallan);
      const now = new Date();
      const updated = await tx.salesInvoice.update({
        where: { id },
        data: {
          inventoryPostingStatus: 'POSTED',
          inventoryPostedAt: now,
          inventoryPostedById: actor.id,
          inventoryReversedAt: null,
          inventoryReversedById: null,
          inventoryReversalReason: null,
          postingMode: invoice.postingMode || 'NORMAL',
          postingInconsistent: false,
          postingStatus: newOverall,
          postedAt: newOverall === 'POSTED' ? (invoice.postedAt || now) : invoice.postedAt,
        },
        include: { items: true, dealer: true },
      });

      await this.recordPostingAudit(tx, {
        organizationId: invoice.organizationId,
        companyId: invoice.companyId,
        documentType: 'SALES_INVOICE',
        documentId: invoice.id,
        documentNumber: invoice.invoiceNumber,
        action: 'INVENTORY_POST',
        postingMode: invoice.postingMode || 'NORMAL',
        previousPostingStatus: prevOverall,
        newPostingStatus: newOverall,
        previousFinancialStatus: prevFin,
        newFinancialStatus: prevFin,
        previousInventoryStatus: prevInv,
        newInventoryStatus: 'POSTED',
        actor,
        migrationRef: invoice.migrationRef,
        reason: prevFin === 'POSTED' ? 'Completed pending inventory leg for financially posted invoice' : 'Inventory deduction posted',
      });

      return this.serializeInvoice(updated);
    });
  }

  /**
   * Post Complete Invoice (backward-compatible entrypoint).
   * Skips already-completed legs safely: if Financial was already posted historically,
   * only performs the pending Inventory deduction and marks complete.
   */
  async postInvoice(id: string, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'post sales invoices');
    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesInvoiceInTx(tx, id);

      const invoice = await tx.salesInvoice.findUnique({
        where: { id },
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
      await this.assertCompanyAccess(invoice.companyId, actor, companyId);

      const prevFin = invoice.financialPostingStatus;
      const prevInv = invoice.inventoryPostingStatus;
      const prevOverall = invoice.postingStatus;

      if (invoice.isDeliveryChallan) {
        if (invoice.postingStatus === 'POSTED') {
          return this.serializeInvoice(invoice);
        }
        const now = new Date();
        const dcUpdated = await tx.salesInvoice.update({
          where: { id },
          data: {
            postingStatus: 'POSTED',
            inventoryPostingStatus: 'POSTED',
            inventoryPostedAt: now,
            inventoryPostedById: actor.id,
            postingMode: invoice.postingMode || 'NORMAL',
            postedAt: now,
          },
          include: { items: true, dealer: true },
        });
        await this.recordPostingAudit(tx, {
          organizationId: invoice.organizationId,
          companyId: invoice.companyId,
          documentType: 'SALES_INVOICE',
          documentId: invoice.id,
          documentNumber: invoice.invoiceNumber,
          action: 'COMPLETE_POST',
          postingMode: 'NORMAL',
          previousPostingStatus: prevOverall,
          newPostingStatus: 'POSTED',
          previousFinancialStatus: prevFin,
          newFinancialStatus: prevFin,
          previousInventoryStatus: prevInv,
          newInventoryStatus: 'POSTED',
          actor,
          reason: 'Delivery challan posted',
        });
        return this.serializeInvoice(dcUpdated);
      }

      if (prevFin === 'POSTED' && prevInv === 'POSTED' && prevOverall === 'POSTED') {
        return this.serializeInvoice(invoice);
      }

      const now = new Date();
      let didInv = false;
      let didFin = false;

      // 1. Inventory leg (only if pending/reversed)
      if (prevInv !== 'POSTED') {
        await this.executeInvoiceInventoryPostingInTx(tx, invoice, actor);
        didInv = true;
      }

      // 2. Financial leg (only if pending/reversed — NEVER double posts already-posted historical finance!)
      if (prevFin !== 'POSTED') {
        await this.executeInvoiceFinancialPostingInTx(tx, invoice, actor, { mode: 'NORMAL' });
        didFin = true;
      }

      const snapshotUpdates: any = {
        postingStatus: 'POSTED',
        postedAt: invoice.postedAt || now,
        financialPostingStatus: 'POSTED',
        inventoryPostingStatus: 'POSTED',
        financialPostedAt: didFin ? now : invoice.financialPostedAt,
        financialPostedById: didFin ? actor.id : invoice.financialPostedById,
        inventoryPostedAt: didInv ? now : invoice.inventoryPostedAt,
        inventoryPostedById: didInv ? actor.id : invoice.inventoryPostedById,
        postingMode: invoice.postingMode || 'NORMAL',
        postingInconsistent: false,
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

      const updated = await tx.salesInvoice.update({
        where: { id },
        data: snapshotUpdates,
        include: { items: true, dealer: true },
      });

      await this.recordPostingAudit(tx, {
        organizationId: invoice.organizationId,
        companyId: invoice.companyId,
        documentType: 'SALES_INVOICE',
        documentId: invoice.id,
        documentNumber: invoice.invoiceNumber,
        action: didFin && didInv ? 'COMPLETE_POST' : didInv ? 'INVENTORY_POST' : 'FINANCE_POST',
        postingMode: invoice.postingMode || 'NORMAL',
        previousPostingStatus: prevOverall,
        newPostingStatus: 'POSTED',
        previousFinancialStatus: prevFin,
        newFinancialStatus: 'POSTED',
        previousInventoryStatus: prevInv,
        newInventoryStatus: 'POSTED',
        actor,
        migrationRef: invoice.migrationRef,
        reason: didInv && !didFin ? 'Completed pending inventory on previously financially-posted invoice' : 'Complete invoice posting',
      });

      return this.serializeInvoice(updated);
    });
  }

  /**
   * Controlled, auditable reversal of posted financial and/or inventory state on a Sales Invoice.
   * Never reverses a PENDING leg; cannot be executed twice on an already-reversed leg.
   */
  async reverseInvoicePosting(
    id: string,
    actor: AuthUser,
    dto: { scope?: 'FINANCIAL' | 'INVENTORY' | 'BOTH'; reason: string; companyId?: string },
  ) {
    this.assertAdminActor(actor, 'reverse posted sales invoices');
    const reason = (dto?.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('A reversal reason is required for audit compliance.');
    }

    const scope = dto?.scope || 'BOTH';

    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesInvoiceInTx(tx, id);

      const invoice = await tx.salesInvoice.findUnique({
        where: { id },
        include: { items: true, dealer: true },
      });
      if (!invoice) throw new NotFoundException('Sales invoice not found');
      await this.assertCompanyAccess(invoice.companyId, actor, dto?.companyId);
      await this.ensureNotIntercompanyLinked(tx, invoice);

      const prevFin = invoice.financialPostingStatus;
      const prevInv = invoice.inventoryPostingStatus;
      const prevOverall = invoice.postingStatus;

      const wantFinancial = scope === 'FINANCIAL' || scope === 'BOTH';
      const wantInventory = scope === 'INVENTORY' || scope === 'BOTH';

      if (scope === 'FINANCIAL' && prevFin !== 'POSTED') {
        throw new ConflictException(
          `Cannot reverse financial posting for invoice ${invoice.invoiceNumber}: current financial status is '${prevFin}'.`,
        );
      }
      if (scope === 'INVENTORY' && prevInv !== 'POSTED') {
        throw new ConflictException(
          `Cannot reverse inventory posting for invoice ${invoice.invoiceNumber}: current inventory status is '${prevInv}'.`,
        );
      }
      if (scope === 'BOTH' && prevFin !== 'POSTED' && prevInv !== 'POSTED') {
        throw new ConflictException(
          `Cannot reverse invoice ${invoice.invoiceNumber}: neither financial (${prevFin}) nor inventory (${prevInv}) is currently POSTED.`,
        );
      }

      const now = new Date();
      let newFin = prevFin;
      let newInv = prevInv;
      const updates: any = {};

      if (wantFinancial && prevFin === 'POSTED') {
        await this.dealerLedger.reverseEntriesForSource(tx, {
          companyId: invoice.companyId,
          dealerId: invoice.dealerId,
          salesInvoiceId: invoice.id,
          reversalDate: now,
          reversedById: actor.id,
          reason,
          postingMode: invoice.postingMode || 'NORMAL',
          migrationRef: invoice.migrationRef ?? undefined,
          ignoreMissing: invoice.isDeliveryChallan,
        });

        await this.financeService.reverseJournalEntry(tx, {
          organizationId: invoice.organizationId,
          companyId: invoice.companyId,
          sourceType: 'SALES_INVOICE',
          sourceId: invoice.id,
          reversalDate: now,
          reversedById: actor.id,
          reason,
          postingMode: invoice.postingMode || 'NORMAL',
          migrationRef: invoice.migrationRef ?? undefined,
        });

        newFin = 'REVERSED';
        updates.financialPostingStatus = 'REVERSED';
        updates.financialReversedAt = now;
        updates.financialReversedById = actor.id;
        updates.financialReversalReason = reason;
      }

      if (wantInventory && prevInv === 'POSTED') {
        const activeStockEntries = await tx.stockLedgerEntry.findMany({
          where: {
            companyId: invoice.companyId,
            OR: [{ salesInvoiceId: invoice.id }, { referenceId: invoice.id }],
            transactionType: 'SALE',
            isReversed: false,
          },
        });

        if (activeStockEntries.length === 0) {
          throw new ConflictException(
            `No active SALE stock movements found to reverse for invoice ${invoice.invoiceNumber}.`,
          );
        }

        for (const se of activeStockEntries) {
          if (se.finishedProductId) {
            const reversalMove = await this.inventoryService.applyMovement(tx, {
              organizationId: invoice.organizationId,
              companyId: invoice.companyId,
              warehouseId: se.warehouseId,
              itemType: 'FINISHED_PRODUCT',
              finishedProductId: se.finishedProductId,
              quantityChange: -Number(se.quantityChange),
              transactionType: 'ADJUSTMENT',
              referenceId: invoice.id,
              referenceNumber: `REV-${invoice.invoiceNumber}`,
              notes: `Inventory reversal of ${invoice.invoiceNumber}: ${reason}`,
            });

            await tx.stockLedgerEntry.update({
              where: { id: se.id },
              data: {
                isReversed: true,
                reversedAt: now,
                reversedById: actor.id,
                reversedEntryId: (reversalMove as any)?.ledgerEntry?.id ?? null,
              },
            });
          }
        }

        for (const item of invoice.items || []) {
          if (item.batchId) {
            await tx.productBatch.update({
              where: { id: item.batchId },
              data: { availableQuantity: { increment: Number(item.quantity) } },
            });
          }
        }

        newInv = 'REVERSED';
        updates.inventoryPostingStatus = 'REVERSED';
        updates.inventoryReversedAt = now;
        updates.inventoryReversedById = actor.id;
        updates.inventoryReversalReason = reason;
      }

      const newOverall = this.computeOverallPostingStatus(newFin, newInv, invoice.isDeliveryChallan);
      updates.postingStatus = newOverall;

      const updated = await tx.salesInvoice.update({
        where: { id },
        data: updates,
        include: { items: true, dealer: true },
      });

      const actionsTaken: string[] = [];
      if (newFin === 'REVERSED' && prevFin === 'POSTED') actionsTaken.push('FINANCE_REVERSE');
      if (newInv === 'REVERSED' && prevInv === 'POSTED') actionsTaken.push('INVENTORY_REVERSE');

      await this.recordPostingAudit(tx, {
        organizationId: invoice.organizationId,
        companyId: invoice.companyId,
        documentType: 'SALES_INVOICE',
        documentId: invoice.id,
        documentNumber: invoice.invoiceNumber,
        action: actionsTaken.join('+') || 'REVERSAL',
        postingMode: invoice.postingMode || 'NORMAL',
        previousPostingStatus: prevOverall,
        newPostingStatus: newOverall,
        previousFinancialStatus: prevFin,
        newFinancialStatus: newFin,
        previousInventoryStatus: prevInv,
        newInventoryStatus: newInv,
        actor,
        migrationRef: invoice.migrationRef,
        reason,
      });

      return this.serializeInvoice(updated);
    });
  }

  /**
   * Prevent unauthorized editing of financially or inventory posted invoices.
   */
  async updateInvoice(id: string, dto: any, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'edit sales invoices');
    const invoice = await this.prisma.salesInvoice.findUnique({ where: { id } });
    if (!invoice) throw new NotFoundException('Sales invoice not found');
    await this.assertCompanyAccess(invoice.companyId, actor, companyId);

    if (
      invoice.financialPostingStatus === 'POSTED' ||
      invoice.inventoryPostingStatus === 'POSTED' ||
      invoice.postingStatus === 'POSTED' ||
      invoice.postingStatus === 'PARTIALLY_POSTED'
    ) {
      throw new ForbiddenException(
        `Sales invoice ${invoice.invoiceNumber} is already posted (Financial: ${invoice.financialPostingStatus}, Inventory: ${invoice.inventoryPostingStatus}) and cannot be edited. Use controlled reversal instead.`,
      );
    }

    return this.prisma.salesInvoice.update({
      where: { id },
      data: {
        invoiceDate: dto.invoiceDate ? new Date(dto.invoiceDate) : undefined,
        notes: dto.notes !== undefined ? dto.notes : undefined,
        commercialCondition: dto.commercialCondition !== undefined ? dto.commercialCondition : undefined,
      },
      include: { items: true, dealer: true },
    });
  }

  /**
   * Controlled delete protection:
   * Blocks deleting posted invoices, reversed invoices with audit trail, or linked intercompany invoices.
   * Only clean DRAFT unposted invoices with zero ledger/journal/stock/return links can be deleted.
   */
  async deleteInvoice(id: string, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'delete sales invoices');
    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesInvoiceInTx(tx, id);

      const invoice = await tx.salesInvoice.findUnique({
        where: { id },
        include: { items: true, dealer: true, salesReturns: { select: { id: true } } },
      });
      if (!invoice) throw new NotFoundException('Sales invoice not found');
      await this.assertCompanyAccess(invoice.companyId, actor, companyId);
      await this.ensureNotIntercompanyLinked(tx, invoice);

      if (
        invoice.financialPostingStatus === 'POSTED' ||
        invoice.inventoryPostingStatus === 'POSTED' ||
        invoice.postingStatus === 'POSTED' ||
        invoice.postingStatus === 'PARTIALLY_POSTED' ||
        invoice.financialPostingStatus === 'REVERSED' ||
        invoice.inventoryPostingStatus === 'REVERSED'
      ) {
        throw new ForbiddenException(
          `Cannot delete Sales Invoice ${invoice.invoiceNumber} because it has active or reversed posting history (Financial: ${invoice.financialPostingStatus}, Inventory: ${invoice.inventoryPostingStatus}). Use controlled reversal instead to preserve audit trails.`,
        );
      }

      if (invoice.salesReturns && invoice.salesReturns.length > 0) {
        throw new ConflictException(
          `Cannot delete Sales Invoice ${invoice.invoiceNumber}: linked sales returns exist.`,
        );
      }

      const [ledgerCount, journalCount, stockCount] = await Promise.all([
        tx.dealerLedgerEntry.count({ where: { salesInvoiceId: invoice.id } }),
        tx.journalEntry.count({ where: { companyId: invoice.companyId, sourceId: invoice.id } }),
        tx.stockLedgerEntry.count({ where: { OR: [{ salesInvoiceId: invoice.id }, { referenceId: invoice.id }] } }),
      ]);

      if (ledgerCount > 0 || journalCount > 0 || stockCount > 0) {
        throw new ForbiddenException(
          `Cannot delete Sales Invoice ${invoice.invoiceNumber}: underlying ledger, journal, or stock audit records exist.`,
        );
      }

      await tx.salesInvoice.delete({ where: { id } });

      return { success: true, message: `Draft Invoice ${invoice.invoiceNumber} deleted successfully.` };
    });
  }

  /**
   * Fetch immutable posting audit history + linked financial/stock references for a document.
   */
  async getPostingHistory(
    documentType: 'SALES_INVOICE' | 'SALES_RETURN',
    documentId: string,
    actor: AuthUser,
    companyId?: string,
  ) {
    const doc =
      documentType === 'SALES_INVOICE'
        ? await this.prisma.salesInvoice.findUnique({
          where: { id: documentId },
          select: {
            id: true,
            organizationId: true,
            companyId: true,
            invoiceNumber: true,
            invoiceDate: true,
            netAmount: true,
            postingStatus: true,
            financialPostingStatus: true,
            inventoryPostingStatus: true,
            financialPostedAt: true,
            financialPostedById: true,
            inventoryPostedAt: true,
            inventoryPostedById: true,
            financialReversedAt: true,
            financialReversedById: true,
            financialReversalReason: true,
            inventoryReversedAt: true,
            inventoryReversedById: true,
            inventoryReversalReason: true,
            postingMode: true,
            migrationRef: true,
            postingInconsistent: true,
            postingAuditNotes: true,
          },
        })
        : await this.prisma.salesReturn.findUnique({
          where: { id: documentId },
          select: {
            id: true,
            organizationId: true,
            companyId: true,
            voucherNumber: true,
            returnDate: true,
            netAmount: true,
            postingStatus: true,
            financialPostingStatus: true,
            inventoryPostingStatus: true,
            financialPostedAt: true,
            financialPostedById: true,
            inventoryPostedAt: true,
            inventoryPostedById: true,
            financialReversedAt: true,
            financialReversedById: true,
            financialReversalReason: true,
            inventoryReversedAt: true,
            inventoryReversedById: true,
            inventoryReversalReason: true,
            postingMode: true,
            migrationRef: true,
            postingInconsistent: true,
            postingAuditNotes: true,
          },
        });

    if (!doc) {
      throw new NotFoundException(`${documentType === 'SALES_INVOICE' ? 'Sales invoice' : 'Sales return'} not found`);
    }
    await this.assertCompanyAccess(doc.companyId, actor, companyId);

    const [audits, ledgerEntries, journalEntries, stockMovements] = await Promise.all([
      (this.prisma as any).documentPostingAudit.findMany({
        where: { documentType, documentId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.dealerLedgerEntry.findMany({
        where: documentType === 'SALES_INVOICE' ? { salesInvoiceId: documentId } : { salesReturnId: documentId },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.journalEntry.findMany({
        where: { companyId: doc.companyId, sourceType: documentType, sourceId: documentId },
        include: { lines: { include: { account: { select: { accountCode: true, accountName: true } } } } },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.stockLedgerEntry.findMany({
        where: {
          companyId: doc.companyId,
          OR: [
            documentType === 'SALES_INVOICE' ? { salesInvoiceId: documentId } : { salesReturnId: documentId },
            { referenceId: documentId },
          ],
        },
        include: { warehouse: { select: { name: true, code: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return {
      documentType,
      document: doc,
      audits,
      ledgerEntries: ledgerEntries.map((e: any) => ({
        ...e,
        debit: Number(e.debit),
        credit: Number(e.credit),
        runningBalance: Number(e.runningBalance),
      })),
      journalEntries: journalEntries.map((j: any) => ({
        ...j,
        totalDebit: Number(j.totalDebit),
        totalCredit: Number(j.totalCredit),
        lines: (j.lines || []).map((l: any) => ({
          ...l,
          debit: Number(l.debit),
          credit: Number(l.credit),
        })),
      })),
      stockMovements: stockMovements.map((s: any) => ({
        ...s,
        quantityChange: Number(s.quantityChange),
        quantityAfter: Number(s.quantityAfter),
      })),
    };
  }

  /**
   * Read-only Administrator preview of pending historical documents eligible for financial-only posting.
   */
  async previewHistoricalFinancialPosting(companyId: string, actor: AuthUser) {
    this.assertAdminActor(actor, 'preview historical financial posting');
    const targetCompanyId = companyId && companyId !== 'ALL' ? companyId : actor.companyId;
    await this.assertCompanyAccess(targetCompanyId, actor);

    const company = await this.prisma.company.findUnique({
      where: { id: targetCompanyId },
      select: { id: true, name: true, code: true, organizationId: true },
    });
    if (!company) throw new NotFoundException('Company not found');

    const [coaStatus, draftInvoices, draftReturns] = await Promise.all([
      this.financeService.verifyChartOfAccounts(company.organizationId, company.id, ['1100', '4000', '2100', '403000']),
      this.prisma.salesInvoice.findMany({
        where: {
          companyId: company.id,
          postingStatus: 'DRAFT',
          financialPostingStatus: 'PENDING',
          isDeliveryChallan: false,
          OR: [
            { notes: null },
            { NOT: { notes: { contains: '[INTERCOMPANY_TRANSFER]' } } },
          ],
        },
        include: {
          dealer: { select: { id: true, code: true, name: true, currentBalance: true } },
          items: true,
        },
        orderBy: { invoiceDate: 'asc' },
      }),
      this.prisma.salesReturn.findMany({
        where: {
          companyId: company.id,
          financialPostingStatus: 'PENDING',
        },
        include: {
          dealer: { select: { id: true, code: true, name: true, currentBalance: true } },
          items: true,
        },
        orderBy: { returnDate: 'asc' },
      }),
    ]);

    const invoiceErrors: Array<{ id: string; number: string; error: string }> = [];
    let totalSalesDebitDec = new Decimal(0);
    for (const inv of draftInvoices) {
      try {
        const { netDec } = this.validateInvoiceFinancialAmounts(inv, true);
        totalSalesDebitDec = totalSalesDebitDec.plus(netDec);
      } catch (err: any) {
        invoiceErrors.push({ id: inv.id, number: inv.invoiceNumber, error: err?.message || 'Validation error' });
      }
    }

    const returnErrors: Array<{ id: string; number: string; error: string }> = [];
    let totalReturnCreditDec = new Decimal(0);
    for (const ret of draftReturns) {
      const netDec = new Decimal(ret.netAmount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (netDec.lessThanOrEqualTo(0)) {
        returnErrors.push({ id: ret.id, number: ret.voucherNumber, error: 'Non-positive netAmount' });
      } else {
        totalReturnCreditDec = totalReturnCreditDec.plus(netDec);
      }
    }

    const netMovementDec = totalSalesDebitDec.minus(totalReturnCreditDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    return {
      company,
      coaStatus,
      eligibleSalesInvoicesCount: draftInvoices.length,
      eligibleSalesReturnsCount: draftReturns.length,
      totalSalesDebit: totalSalesDebitDec.toFixed(2),
      totalReturnCredit: totalReturnCreditDec.toFixed(2),
      netReceivableMovement: netMovementDec.toFixed(2),
      blockers: [
        ...coaStatus.blockers,
        ...invoiceErrors.map((e) => `Invoice ${e.number}: ${e.error}`),
        ...returnErrors.map((e) => `Return ${e.number}: ${e.error}`),
      ],
      ready: coaStatus.configured && invoiceErrors.length === 0 && returnErrors.length === 0,
      sampleInvoices: draftInvoices.slice(0, 20).map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        invoiceDate: i.invoiceDate,
        dealerName: i.dealer?.name,
        netAmount: Number(i.netAmount),
        postingStatus: i.postingStatus,
      })),
      sampleReturns: draftReturns.slice(0, 20).map((r) => ({
        id: r.id,
        voucherNumber: r.voucherNumber,
        returnDate: r.returnDate,
        dealerName: r.dealer?.name,
        netAmount: Number(r.netAmount),
        postingStatus: r.postingStatus,
      })),
    };
  }

  // ============================
  // SALES RETURN (INDEPENDENT FINANCIAL & INVENTORY POSTING + REVERSAL)
  // ============================

  private async executeSalesReturnFinancialPostingInTx(
    tx: any,
    sr: any,
    actor: AuthUser,
    options: { mode: 'NORMAL' | 'HISTORICAL'; migrationRef?: string | null },
  ) {
    const mode = options.mode || 'NORMAL';
    const isHistorical = mode === 'HISTORICAL';
    if (isHistorical) {
      this.assertAdminActor(actor, 'perform historical sales return financial posting');
    }

    const netDec = new Decimal(sr.netAmount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (netDec.lessThanOrEqualTo(0)) {
      throw new BadRequestException(
        `Sales return ${sr.voucherNumber} has invalid netAmount (${netDec.toFixed(2)}).`,
      );
    }

    if (isHistorical && Array.isArray(sr.items) && sr.items.length > 0) {
      const itemsSumDec = sr.items
        .reduce((acc: Decimal, it: any) => acc.plus(new Decimal(it.netAmount?.toString() ?? '0')), new Decimal(0))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (netDec.minus(itemsSumDec).abs().greaterThan(new Decimal('1.00'))) {
        throw new BadRequestException(
          `Sales return ${sr.voucherNumber} amount mismatch: netAmount=${netDec.toFixed(2)}, itemsSum=${itemsSumDec.toFixed(2)}.`,
        );
      }
    }

    const txnDate = sr.returnDate ? new Date(sr.returnDate) : new Date();
    if (isNaN(txnDate.getTime())) {
      throw new BadRequestException(`Sales return ${sr.voucherNumber} has invalid returnDate.`);
    }

    if (isHistorical) {
      const coaCheck = await this.financeService.verifyChartOfAccounts(
        sr.organizationId,
        sr.companyId,
        ['1100', '403000'],
        tx,
      );
      if (!coaCheck.configured) {
        throw new BadRequestException(coaCheck.blockers.join(' | '));
      }
    }

    const activeLedger = await tx.dealerLedgerEntry.findFirst({
      where: {
        companyId: sr.companyId,
        salesReturnId: sr.id,
        entryType: 'SALES_RETURN',
        isReversed: false,
      },
    });
    if (!activeLedger) {
      await this.dealerLedger.postEntry(tx, {
        organizationId: sr.organizationId,
        companyId: sr.companyId,
        dealerId: sr.dealerId,
        entryType: 'SALES_RETURN',
        referenceId: sr.id,
        voucherNumber: sr.voucherNumber,
        description: isHistorical
          ? `Historical Sales Return ${sr.voucherNumber}`
          : `Sales Return ${sr.voucherNumber}`,
        debit: 0,
        credit: Number(netDec.toFixed(2)),
        entryDate: txnDate,
        salesReturnId: sr.id,
        sourceType: 'SALES_RETURN',
        sourceId: sr.id,
        sourceNumber: sr.voucherNumber,
        postingMode: mode,
        migrationRef: options.migrationRef ?? undefined,
      });
    } else if (isHistorical) {
      throw new ConflictException(`Dealer ledger entry already exists for Sales Return ${sr.voucherNumber}.`);
    }

    const activeJournal = await tx.journalEntry.findFirst({
      where: {
        companyId: sr.companyId,
        sourceType: 'SALES_RETURN',
        sourceId: sr.id,
        isReversed: false,
        isReversal: false,
        status: 'POSTED',
      },
    });
    if (!activeJournal) {
      await this.financeService.postJournalEntry(tx, {
        organizationId: sr.organizationId,
        companyId: sr.companyId,
        entryNumber: `SRJ-${sr.voucherNumber}`.slice(0, 50),
        entryDate: txnDate,
        sourceType: 'SALES_RETURN',
        sourceId: sr.id,
        referenceType: 'SALES_RETURN',
        referenceId: sr.id,
        referenceNumber: sr.voucherNumber,
        description: `${isHistorical ? 'Historical ' : ''}Sales Return ${sr.voucherNumber} - ${sr.dealer?.name || ''}`,
        createdById: actor.id,
        strictAccountResolution: isHistorical,
        postingMode: mode,
        migrationRef: options.migrationRef ?? undefined,
        lines: [
          {
            accountCode: '403000', // Sales Returns & Allowances (Contra-Revenue Debit)
            debit: Number(netDec.toFixed(2)),
            credit: 0,
            dealerId: sr.dealerId,
            description: `Sales Returns & Allowances - ${sr.voucherNumber}`,
          },
          {
            accountCode: '1100', // Accounts Receivable (Credit reduces receivable)
            debit: 0,
            credit: Number(netDec.toFixed(2)),
            dealerId: sr.dealerId,
            description: `Receivable credit on Sales Return ${sr.voucherNumber}`,
          },
        ],
      });
    } else if (isHistorical) {
      throw new ConflictException(`Journal entry already exists for Sales Return ${sr.voucherNumber}.`);
    }
  }

  private async executeSalesReturnInventoryPostingInTx(tx: any, sr: any, batchAdjustments?: Array<{ batchId?: string; quantity: number }>) {
    const existingStock = await tx.stockLedgerEntry.count({
      where: {
        companyId: sr.companyId,
        OR: [{ salesReturnId: sr.id }, { referenceId: sr.id }],
        transactionType: 'SALES_RETURN',
        isReversed: false,
      },
    });
    if (existingStock > 0) {
      throw new ConflictException(
        `Active stock movements already exist for Sales Return ${sr.voucherNumber}.`,
      );
    }

    for (let idx = 0; idx < (sr.items || []).length; idx++) {
      const item = sr.items[idx];
      if (item.finishedProductId) {
        const move = await this.inventoryService.applyMovement(tx, {
          organizationId: sr.organizationId,
          companyId: sr.companyId,
          warehouseId: sr.warehouseId,
          itemType: 'FINISHED_PRODUCT',
          finishedProductId: item.finishedProductId,
          quantityChange: Number(item.quantity),
          transactionType: 'SALES_RETURN',
          referenceId: sr.id,
          referenceNumber: sr.voucherNumber,
          notes: sr.reason ?? 'Sales return',
        });
        if ((move as any)?.ledgerEntry?.id) {
          await tx.stockLedgerEntry.update({
            where: { id: (move as any).ledgerEntry.id },
            data: { salesReturnId: sr.id },
          });
        }
      }

      // Restore quantified batch stock if a batch was specified on the return line
      const batchId = batchAdjustments?.[idx]?.batchId;
      if (batchId) {
        const batch = await tx.productBatch.findUnique({ where: { id: batchId } });
        if (batch && (Number(batch.initialQuantity || 0) > 0 || Number(batch.availableQuantity || 0) > 0)) {
          await tx.productBatch.update({
            where: { id: batch.id },
            data: { availableQuantity: { increment: Number(item.quantity) } },
          });
        }
      }
    }
  }

  async createSalesReturn(dto: CreateSalesReturnDto, actor: AuthUser) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'create sales returns');
    const organizationId = dto.organizationId || actor.organizationId;
    let companyId = dto.companyId && dto.companyId !== 'ALL' ? dto.companyId : actor.companyId;
    const postImmediately = dto.postImmediately !== false;

    let dealer = await this.prisma.dealer.findFirst({ where: { id: dto.dealerId, companyId } });
    if (!dealer) {
      // Allow parent/super admin resolving dealer within allowed company scope
      const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
      dealer = await this.prisma.dealer.findFirst({
        where: {
          id: dto.dealerId,
          ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : { organizationId }),
        },
      });
      if (dealer) {
        companyId = dealer.companyId;
      }
    }
    if (!dealer) throw new NotFoundException('Dealer not found in active company');

    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: dto.warehouseId, companyId },
    });
    if (!warehouse) {
      const anyWh = await this.prisma.warehouse.findUnique({
        where: { id: dto.warehouseId },
      });
      if (!anyWh) throw new NotFoundException('Receiving warehouse not found');
    }

    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new BadRequestException('At least one returned product line is required');
    }

    const headerCommPct = Number(dto.returnCommissionPercent ?? 0);
    if (isNaN(headerCommPct) || headerCommPct < 0 || headerCommPct > 100) {
      throw new BadRequestException('Return commission percentage must be between 0% and 100%.');
    }
    const headerCommPctDec = new Decimal(headerCommPct);

    const voucherNumber = await this.documentNumbering.getNextDocumentNumber({
      organizationId,
      companyId,
      documentType: 'SRET',
    });

    const parsedDate = dto.returnDate ? new Date(dto.returnDate) : new Date();
    const returnDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;

    let origInvoice: any = null;
    let prevReturns: any[] = [];
    if (dto.salesInvoiceId) {
      origInvoice = await this.prisma.salesInvoice.findFirst({
        where: { id: dto.salesInvoiceId, companyId },
        include: { items: true },
      });
      prevReturns = await this.prisma.salesReturn.findMany({
        where: {
          salesInvoiceId: dto.salesInvoiceId,
          companyId,
          postingStatus: { not: 'REVERSED' },
        },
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

    let totalGrossBeforeCommDec = new Decimal(0);
    let totalCommissionDec = new Decimal(0);
    let totalNetDec = new Decimal(0);

    const resolvedItems = await Promise.all(
      dto.items.map(async (item: any) => {
        let fId = item.finishedProductId ?? null;
        if (!fId && item.productName) {
          const match = await this.prisma.finishedProduct.findFirst({
            where: { companyId, productName: { equals: item.productName.trim(), mode: 'insensitive' } },
          });
          if (match) fId = match.id;
        }
        const qtyDec = new Decimal(item.quantity || 0);
        if (qtyDec.lessThanOrEqualTo(0)) {
          throw new BadRequestException(`Return quantity must be greater than 0 for "${item.productName || 'item'}".`);
        }

        const itemCommPctRaw = item.returnCommissionPercent !== undefined && item.returnCommissionPercent !== null
          ? Number(item.returnCommissionPercent)
          : headerCommPct;
        if (isNaN(itemCommPctRaw) || itemCommPctRaw < 0 || itemCommPctRaw > 100) {
          throw new BadRequestException('Return commission percentage must be between 0% and 100%.');
        }
        const itemCommPctDec = new Decimal(itemCommPctRaw);

        // Compute net unit rate (before commission) from rate or baseRate + discountPercent
        let unitRateDec = new Decimal(item.rate ?? 0);
        if (unitRateDec.lessThanOrEqualTo(0) && Number(item.baseRate || 0) > 0) {
          const baseDec = new Decimal(item.baseRate);
          const discPctDec = new Decimal(item.discountPercent || 0);
          unitRateDec = baseDec.minus(baseDec.mul(discPctDec).div(100));
        }

        const lineBeforeCommDec = unitRateDec.greaterThan(0)
          ? qtyDec.mul(unitRateDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          : new Decimal(item.netAmount || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const lineCommDec = lineBeforeCommDec.mul(itemCommPctDec).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const lineNetDec = lineBeforeCommDec.minus(lineCommDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

        totalGrossBeforeCommDec = totalGrossBeforeCommDec.plus(lineBeforeCommDec);
        totalCommissionDec = totalCommissionDec.plus(lineCommDec);
        totalNetDec = totalNetDec.plus(lineNetDec);

        const effectiveRateAfterComm = qtyDec.greaterThan(0)
          ? Number(lineNetDec.div(qtyDec).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4))
          : Number(unitRateDec.toFixed(4));

        return {
          ...item,
          finishedProductId: fId,
          quantity: Number(qtyDec.toFixed(4)),
          rate: itemCommPctDec.greaterThan(0) ? effectiveRateAfterComm : Number(unitRateDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4)),
          netAmount: Number(lineNetDec.toFixed(2)),
        };
      }),
    );

    const netAmount = Number(totalNetDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
    if (netAmount <= 0) {
      throw new BadRequestException('Net sales return credit amount must be greater than zero.');
    }

    const baseReason = (dto.reason || dto.notes || '').trim();
    const commAuditSuffix =
      totalCommissionDec.greaterThan(0)
        ? `Return Commission: ${headerCommPctDec.toString()}% (-PKR ${Number(totalCommissionDec.toFixed(2)).toLocaleString()})`
        : '';
    const finalReason = [baseReason, commAuditSuffix].filter(Boolean).join(' | ') || null;

    return this.transactionService.runInTransaction(async (tx) => {
      const now = new Date();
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
          postingStatus: postImmediately ? 'POSTED' : 'DRAFT',
          financialPostingStatus: postImmediately ? 'POSTED' : 'PENDING',
          inventoryPostingStatus: postImmediately ? 'POSTED' : 'PENDING',
          financialPostedAt: postImmediately ? now : null,
          financialPostedById: postImmediately ? actor.id : null,
          inventoryPostedAt: postImmediately ? now : null,
          inventoryPostedById: postImmediately ? actor.id : null,
          postingMode: postImmediately ? (dto.postingMode || 'NORMAL') : null,
          createdById: actor.id,
          netAmount,
          reason: finalReason,
          postedAt: postImmediately ? now : null,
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
        include: { items: true, dealer: true, warehouse: true },
      });

      if (postImmediately) {
        await this.executeSalesReturnInventoryPostingInTx(
          tx,
          sr,
          resolvedItems.map((i: any) => ({ batchId: i.batchId, quantity: Number(i.quantity) })),
        );
        await this.executeSalesReturnFinancialPostingInTx(tx, sr, actor, { mode: 'NORMAL' });
        await this.recordPostingAudit(tx, {
          organizationId,
          companyId,
          documentType: 'SALES_RETURN',
          documentId: sr.id,
          documentNumber: voucherNumber,
          action: 'COMPLETE_POST',
          postingMode: 'NORMAL',
          previousPostingStatus: 'DRAFT',
          newPostingStatus: 'POSTED',
          previousFinancialStatus: 'PENDING',
          newFinancialStatus: 'POSTED',
          previousInventoryStatus: 'PENDING',
          newInventoryStatus: 'POSTED',
          actor,
          reason: finalReason ?? 'Sales return created & posted',
        });
      }

      return {
        ...sr,
        grossAmount: Number(totalGrossBeforeCommDec.toFixed(2)),
        returnCommissionPercent: headerCommPct,
        returnCommissionAmount: Number(totalCommissionDec.toFixed(2)),
        netAmount,
      };
    });
  }

  async postSalesReturnFinancial(
    id: string,
    actor: AuthUser,
    options?: { mode?: 'NORMAL' | 'HISTORICAL'; migrationRef?: string; companyId?: string },
  ) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'post sales return financial entries');
    const mode: 'NORMAL' | 'HISTORICAL' = options?.mode === 'HISTORICAL' ? 'HISTORICAL' : 'NORMAL';
    if (mode === 'HISTORICAL') {
      this.assertAdminActor(actor, 'post historical sales return financial transactions');
    }

    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesReturnInTx(tx, id);

      const sr = await tx.salesReturn.findUnique({
        where: { id },
        include: { items: true, dealer: true, warehouse: true },
      });
      if (!sr) throw new NotFoundException('Sales return not found');
      await this.assertCompanyAccess(sr.companyId, actor, options?.companyId);

      if (sr.financialPostingStatus === 'POSTED') {
        return { alreadyPosted: true, salesReturn: sr };
      }

      const prevFin = sr.financialPostingStatus;
      const prevInv = sr.inventoryPostingStatus;
      const prevOverall = sr.postingStatus;

      await this.executeSalesReturnFinancialPostingInTx(tx, sr, actor, {
        mode,
        migrationRef: options?.migrationRef,
      });

      const newOverall = this.computeOverallPostingStatus('POSTED', prevInv, false);
      const now = new Date();
      const updated = await tx.salesReturn.update({
        where: { id },
        data: {
          financialPostingStatus: 'POSTED',
          financialPostedAt: now,
          financialPostedById: actor.id,
          financialReversedAt: null,
          financialReversedById: null,
          financialReversalReason: null,
          postingMode: sr.postingMode || mode,
          migrationRef: options?.migrationRef || sr.migrationRef,
          postingInconsistent: false,
          postingStatus: newOverall,
          postedAt: newOverall === 'POSTED' ? (sr.postedAt || now) : sr.postedAt,
        },
        include: { items: true, dealer: true, warehouse: true },
      });

      await this.recordPostingAudit(tx, {
        organizationId: sr.organizationId,
        companyId: sr.companyId,
        documentType: 'SALES_RETURN',
        documentId: sr.id,
        documentNumber: sr.voucherNumber,
        action: mode === 'HISTORICAL' ? 'HISTORICAL_POST' : 'FINANCE_POST',
        postingMode: mode,
        previousPostingStatus: prevOverall,
        newPostingStatus: newOverall,
        previousFinancialStatus: prevFin,
        newFinancialStatus: 'POSTED',
        previousInventoryStatus: prevInv,
        newInventoryStatus: prevInv,
        actor,
        migrationRef: options?.migrationRef ?? sr.migrationRef,
        reason: mode === 'HISTORICAL' ? 'Historical sales return financial credit & GL posted' : 'Sales return financial posting',
      });

      return updated;
    });
  }

  async postSalesReturnInventory(id: string, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'post sales return inventory entries');
    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesReturnInTx(tx, id);

      const sr = await tx.salesReturn.findUnique({
        where: { id },
        include: { items: true, dealer: true, warehouse: true },
      });
      if (!sr) throw new NotFoundException('Sales return not found');
      await this.assertCompanyAccess(sr.companyId, actor, companyId);

      if (sr.inventoryPostingStatus === 'POSTED') {
        return { alreadyPosted: true, salesReturn: sr };
      }

      const prevFin = sr.financialPostingStatus;
      const prevInv = sr.inventoryPostingStatus;
      const prevOverall = sr.postingStatus;

      await this.executeSalesReturnInventoryPostingInTx(tx, sr);

      const newOverall = this.computeOverallPostingStatus(prevFin, 'POSTED', false);
      const now = new Date();
      const updated = await tx.salesReturn.update({
        where: { id },
        data: {
          inventoryPostingStatus: 'POSTED',
          inventoryPostedAt: now,
          inventoryPostedById: actor.id,
          inventoryReversedAt: null,
          inventoryReversedById: null,
          inventoryReversalReason: null,
          postingMode: sr.postingMode || 'NORMAL',
          postingInconsistent: false,
          postingStatus: newOverall,
          postedAt: newOverall === 'POSTED' ? (sr.postedAt || now) : sr.postedAt,
        },
        include: { items: true, dealer: true, warehouse: true },
      });

      await this.recordPostingAudit(tx, {
        organizationId: sr.organizationId,
        companyId: sr.companyId,
        documentType: 'SALES_RETURN',
        documentId: sr.id,
        documentNumber: sr.voucherNumber,
        action: 'INVENTORY_POST',
        postingMode: sr.postingMode || 'NORMAL',
        previousPostingStatus: prevOverall,
        newPostingStatus: newOverall,
        previousFinancialStatus: prevFin,
        newFinancialStatus: prevFin,
        previousInventoryStatus: prevInv,
        newInventoryStatus: 'POSTED',
        actor,
        migrationRef: sr.migrationRef,
        reason: 'Sales return inventory restoration posted',
      });

      return updated;
    });
  }

  async postSalesReturnComplete(id: string, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'post sales returns');
    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesReturnInTx(tx, id);

      const sr = await tx.salesReturn.findUnique({
        where: { id },
        include: { items: true, dealer: true, warehouse: true },
      });
      if (!sr) throw new NotFoundException('Sales return not found');
      await this.assertCompanyAccess(sr.companyId, actor, companyId);

      const prevFin = sr.financialPostingStatus;
      const prevInv = sr.inventoryPostingStatus;
      const prevOverall = sr.postingStatus;

      if (prevFin === 'POSTED' && prevInv === 'POSTED' && prevOverall === 'POSTED') {
        return sr;
      }

      const now = new Date();
      let didFin = false;
      let didInv = false;

      if (prevInv !== 'POSTED') {
        await this.executeSalesReturnInventoryPostingInTx(tx, sr);
        didInv = true;
      }
      if (prevFin !== 'POSTED') {
        await this.executeSalesReturnFinancialPostingInTx(tx, sr, actor, { mode: 'NORMAL' });
        didFin = true;
      }

      const updated = await tx.salesReturn.update({
        where: { id },
        data: {
          postingStatus: 'POSTED',
          postedAt: sr.postedAt || now,
          financialPostingStatus: 'POSTED',
          inventoryPostingStatus: 'POSTED',
          financialPostedAt: didFin ? now : sr.financialPostedAt,
          financialPostedById: didFin ? actor.id : sr.financialPostedById,
          inventoryPostedAt: didInv ? now : sr.inventoryPostedAt,
          inventoryPostedById: didInv ? actor.id : sr.inventoryPostedById,
          postingMode: sr.postingMode || 'NORMAL',
          postingInconsistent: false,
        },
        include: { items: true, dealer: true, warehouse: true },
      });

      await this.recordPostingAudit(tx, {
        organizationId: sr.organizationId,
        companyId: sr.companyId,
        documentType: 'SALES_RETURN',
        documentId: sr.id,
        documentNumber: sr.voucherNumber,
        action: didFin && didInv ? 'COMPLETE_POST' : didInv ? 'INVENTORY_POST' : 'FINANCE_POST',
        postingMode: sr.postingMode || 'NORMAL',
        previousPostingStatus: prevOverall,
        newPostingStatus: 'POSTED',
        previousFinancialStatus: prevFin,
        newFinancialStatus: 'POSTED',
        previousInventoryStatus: prevInv,
        newInventoryStatus: 'POSTED',
        actor,
        migrationRef: sr.migrationRef,
        reason: 'Completed sales return posting',
      });

      return updated;
    });
  }

  async reverseSalesReturnPosting(
    id: string,
    actor: AuthUser,
    dto: { scope?: 'FINANCIAL' | 'INVENTORY' | 'BOTH'; reason: string; companyId?: string },
  ) {
    this.assertAdminActor(actor, 'reverse posted sales returns');
    const reason = (dto?.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('A reversal reason is required for audit compliance.');
    }

    const scope = dto?.scope || 'BOTH';

    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesReturnInTx(tx, id);

      const sr = await tx.salesReturn.findUnique({
        where: { id },
        include: { items: true, dealer: true },
      });
      if (!sr) throw new NotFoundException('Sales return not found');
      await this.assertCompanyAccess(sr.companyId, actor, dto?.companyId);

      const prevFin = sr.financialPostingStatus;
      const prevInv = sr.inventoryPostingStatus;
      const prevOverall = sr.postingStatus;

      if (scope === 'FINANCIAL' && prevFin !== 'POSTED') {
        throw new ConflictException(
          `Cannot reverse financial posting for Sales Return ${sr.voucherNumber}: current financial status is '${prevFin}'.`,
        );
      }
      if (scope === 'INVENTORY' && prevInv !== 'POSTED') {
        throw new ConflictException(
          `Cannot reverse inventory posting for Sales Return ${sr.voucherNumber}: current inventory status is '${prevInv}'.`,
        );
      }
      if (scope === 'BOTH' && prevFin !== 'POSTED' && prevInv !== 'POSTED') {
        throw new ConflictException(
          `Cannot reverse Sales Return ${sr.voucherNumber}: neither financial (${prevFin}) nor inventory (${prevInv}) is currently POSTED.`,
        );
      }

      const now = new Date();
      let newFin = prevFin;
      let newInv = prevInv;
      const updates: any = {};

      if ((scope === 'FINANCIAL' || scope === 'BOTH') && prevFin === 'POSTED') {
        await this.dealerLedger.reverseEntriesForSource(tx, {
          companyId: sr.companyId,
          dealerId: sr.dealerId,
          salesReturnId: sr.id,
          reversalDate: now,
          reversedById: actor.id,
          reason,
          postingMode: sr.postingMode || 'NORMAL',
          migrationRef: sr.migrationRef ?? undefined,
        });

        await this.financeService.reverseJournalEntry(tx, {
          organizationId: sr.organizationId,
          companyId: sr.companyId,
          sourceType: 'SALES_RETURN',
          sourceId: sr.id,
          reversalDate: now,
          reversedById: actor.id,
          reason,
          postingMode: sr.postingMode || 'NORMAL',
          migrationRef: sr.migrationRef ?? undefined,
        });

        newFin = 'REVERSED';
        updates.financialPostingStatus = 'REVERSED';
        updates.financialReversedAt = now;
        updates.financialReversedById = actor.id;
        updates.financialReversalReason = reason;
      }

      if ((scope === 'INVENTORY' || scope === 'BOTH') && prevInv === 'POSTED') {
        const activeStockEntries = await tx.stockLedgerEntry.findMany({
          where: {
            companyId: sr.companyId,
            OR: [{ salesReturnId: sr.id }, { referenceId: sr.id }],
            transactionType: 'SALES_RETURN',
            isReversed: false,
          },
        });

        if (activeStockEntries.length === 0) {
          throw new ConflictException(
            `No active SALES_RETURN stock movements found to reverse for ${sr.voucherNumber}.`,
          );
        }

        for (const se of activeStockEntries) {
          if (se.finishedProductId) {
            const reversalMove = await this.inventoryService.applyMovement(tx, {
              organizationId: sr.organizationId,
              companyId: sr.companyId,
              warehouseId: se.warehouseId,
              itemType: 'FINISHED_PRODUCT',
              finishedProductId: se.finishedProductId,
              quantityChange: -Number(se.quantityChange),
              transactionType: 'ADJUSTMENT',
              referenceId: sr.id,
              referenceNumber: `REV-${sr.voucherNumber}`,
              notes: `Inventory reversal of Sales Return ${sr.voucherNumber}: ${reason}`,
            });

            await tx.stockLedgerEntry.update({
              where: { id: se.id },
              data: {
                isReversed: true,
                reversedAt: now,
                reversedById: actor.id,
                reversedEntryId: (reversalMove as any)?.ledgerEntry?.id ?? null,
              },
            });
          }
        }

        newInv = 'REVERSED';
        updates.inventoryPostingStatus = 'REVERSED';
        updates.inventoryReversedAt = now;
        updates.inventoryReversedById = actor.id;
        updates.inventoryReversalReason = reason;
      }

      const newOverall = this.computeOverallPostingStatus(newFin, newInv, false);
      updates.postingStatus = newOverall;

      const updated = await tx.salesReturn.update({
        where: { id },
        data: updates,
        include: { items: true, dealer: true, warehouse: true },
      });

      const actionsTaken: string[] = [];
      if (newFin === 'REVERSED' && prevFin === 'POSTED') actionsTaken.push('FINANCE_REVERSE');
      if (newInv === 'REVERSED' && prevInv === 'POSTED') actionsTaken.push('INVENTORY_REVERSE');

      await this.recordPostingAudit(tx, {
        organizationId: sr.organizationId,
        companyId: sr.companyId,
        documentType: 'SALES_RETURN',
        documentId: sr.id,
        documentNumber: sr.voucherNumber,
        action: actionsTaken.join('+') || 'REVERSAL',
        postingMode: sr.postingMode || 'NORMAL',
        previousPostingStatus: prevOverall,
        newPostingStatus: newOverall,
        previousFinancialStatus: prevFin,
        newFinancialStatus: newFin,
        previousInventoryStatus: prevInv,
        newInventoryStatus: newInv,
        actor,
        migrationRef: sr.migrationRef,
        reason,
      });

      return updated;
    });
  }

  async deleteSalesReturn(id: string, actor: AuthUser, companyId?: string) {
    this.geoScope?.assertFinancialMutationAllowed(actor, 'delete sales returns');
    return this.transactionService.runInTransaction(async (tx) => {
      await this.lockSalesReturnInTx(tx, id);
      const sr = await tx.salesReturn.findUnique({ where: { id } });
      if (!sr) throw new NotFoundException('Sales return not found');
      await this.assertCompanyAccess(sr.companyId, actor, companyId);

      if (
        sr.financialPostingStatus === 'POSTED' ||
        sr.inventoryPostingStatus === 'POSTED' ||
        sr.postingStatus === 'POSTED' ||
        sr.postingStatus === 'PARTIALLY_POSTED' ||
        sr.financialPostingStatus === 'REVERSED' ||
        sr.inventoryPostingStatus === 'REVERSED'
      ) {
        throw new ForbiddenException(
          `Cannot delete Sales Return ${sr.voucherNumber}: posting/reversal history exists. Use controlled reversal instead.`,
        );
      }

      const [ledgerCount, journalCount, stockCount] = await Promise.all([
        tx.dealerLedgerEntry.count({ where: { salesReturnId: sr.id } }),
        tx.journalEntry.count({ where: { companyId: sr.companyId, sourceId: sr.id } }),
        tx.stockLedgerEntry.count({ where: { OR: [{ salesReturnId: sr.id }, { referenceId: sr.id }] } }),
      ]);
      if (ledgerCount > 0 || journalCount > 0 || stockCount > 0) {
        throw new ForbiddenException(
          `Cannot delete Sales Return ${sr.voucherNumber}: underlying ledger/journal/stock records exist.`,
        );
      }

      await tx.salesReturn.delete({ where: { id } });
      return { success: true, message: `Draft Sales Return ${sr.voucherNumber} deleted successfully.` };
    });
  }

  async findAllReturns(
    companyId: string,
    filters?: {
      dealerId?: string;
      status?: string;
      financialStatus?: string;
      inventoryStatus?: string;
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
    if (this.geoScope && actor) {
      const scope = await this.geoScope.resolveScope(actor, companyId);
      if (!scope.isCompanyWide) {
        const allowedDealers = scope.allowedDealerIds || [];
        if (filters?.dealerId && !allowedDealers.includes(filters.dealerId)) {
          return { total: 0, data: [] };
        }
        if (!filters?.dealerId) {
          where.dealerId = { in: allowedDealers.length > 0 ? allowedDealers : ['00000000-0000-0000-0000-000000000000'] };
        }
      }
    }
    if (filters?.status) where.postingStatus = filters.status;
    if (filters?.financialStatus) where.financialPostingStatus = filters.financialStatus;
    if (filters?.inventoryStatus) where.inventoryPostingStatus = filters.inventoryStatus;

    const [total, data] = await Promise.all([
      this.prisma.salesReturn.count({ where }),
      this.prisma.salesReturn.findMany({
        where,
        include: {
          dealer: { select: { id: true, name: true, code: true, address: true, city: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          items: true,
        },
        orderBy: { returnDate: 'desc' },
        take: filters?.limit ?? 50,
        skip: filters?.offset ?? 0,
      }),
    ]);
    return {
      total,
      data: data.map((r) => ({
        ...r,
        netAmount: Number(r.netAmount),
        items: (r.items || []).map((i: any) => ({
          ...i,
          quantity: Number(i.quantity),
          rate: Number(i.rate),
          netAmount: Number(i.netAmount),
        })),
      })),
    };
  }

  // ============================
  // DEALER PAYMENTS
  // ============================

  async createDealerPayment(dto: any, actor: AuthUser) {
    // Field roles (Sales Officer, Regional/Area Manager) MUST submit Provisional Receipts for ERP approval
    // rather than posting unapproved confirmed receipts directly into GL and Dealer Ledgers.
    if (this.geoScope && !this.geoScope.canApproveProvisionalReceipt(actor)) {
      throw new ForbiddenException(
        'Direct confirmed dealer payment posting is restricted to Finance/Admin. Please submit a Provisional Receipt (PR) for approval.',
      );
    }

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
        entryDate: receipt.paymentDate,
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
            initialQuantity: true,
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
            status: { in: ['PENDING', 'PENDING_RM_APPROVAL', 'PENDING_ADMIN_APPROVAL', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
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
            status: { in: ['PENDING', 'PENDING_RM_APPROVAL', 'PENDING_ADMIN_APPROVAL', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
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
        const initQty = Math.max(0, Number((b as any).initialQuantity || 0));
        const orderResQty = reservedByBatch.get(b.id) || 0;
        const resQty = Math.max(Number(b.allocatedQuantity || 0), orderResQty);
        const batchNet = Math.max(0, rawQty - resQty);
        const isUnquantified = initQty === 0 && rawQty === 0;
        const effAvail = isExpired
          ? 0
          : isUnquantified && availableStock > 0
            ? Math.max(0, availableStock - orderResQty)
            : Math.min(batchNet, availableStock);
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
