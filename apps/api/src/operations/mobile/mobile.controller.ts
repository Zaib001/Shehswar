/**
 * SHEHSWAR ONE360 — Unified Mobile API Facade Controller
 *
 * Thin backward-compatible adapter delegating 100% of business logic, Geo-RBAC,
 * validation, pricing, approval workflows, and financial calculations to the
 * canonical Web ERP services — ZERO duplicated business logic.
 *
 * Primary canonical endpoints live under /api/v1/* (used by both Web ERP and Mobile Workspace).
 * These /api/mobile/* routes exist solely for backward compatibility with external mobile clients
 * and forward directly to the exact same authoritative services.
 */
import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  HttpCode,
  HttpStatus,
  ForbiddenException,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { Public } from '../../core/decorators/public.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { RequirePermissions, RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { AuthService } from '../../platform/auth/auth.service';
import { LoginDto } from '../../platform/auth/dto/login.dto';
import { SalesService } from '../sales/sales.service';
import { MarketPerformanceService } from '../sales/market-performance.service';
import { DealerLedgerService } from '../ledger/dealer-ledger.service';
import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  roundMoney,
  stripInternalEntityCode,
} from '../ledger/collection-metrics.service';
import { PricingService } from '../pricing/pricing.service';
import { ProvisionalReceiptsService } from '../provisional-receipts/provisional-receipts.service';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthUser, CreateSalesOrderDto, ApproveSalesOrderDto } from '@shehswar/types';

@Controller('api/mobile')
export class MobileController {
  constructor(
    private readonly authService: AuthService,
    private readonly salesService: SalesService,
    private readonly marketPerformanceService: MarketPerformanceService,
    private readonly dealerLedgerService: DealerLedgerService,
    private readonly collectionMetricsService: CollectionMetricsService,
    private readonly pricingService: PricingService,
    private readonly provisionalReceiptsService: ProvisionalReceiptsService,
    private readonly geoScope: GeoScopeService,
    private readonly prisma: PrismaService,
  ) {}

  // ============================
  // 1. UNIFIED AUTH & USER CONTEXT
  // ============================

  @Public()
  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    const ipAddress = req.ip || (req.headers['x-forwarded-for'] as string);
    const userAgent = req.headers['user-agent'] || 'ShehswarMobile/1.0';
    return this.authService.login(dto, { ipAddress, userAgent });
  }

  /**
   * Consolidated user context — delegates directly to AuthService.getUserContext
   * (same canonical response as GET /api/v1/auth/user-context).
   */
  @UseGuards(JwtAuthGuard)
  @Get('auth/me')
  async me(@CurrentUser() user: AuthUser) {
    const context = await this.authService.getUserContext(user.id);
    const scope = await this.geoScope.resolveScope(user, user.companyId);
    return {
      ...context,
      geoScope: scope,
      marketContext: {
        territories: (context.marketAssignments || []).map((a: any) => ({ id: a.territoryId, name: a.territoryName })).filter((x: any) => x.id),
        zones: (context.marketAssignments || []).map((a: any) => ({ id: a.zoneId, name: a.zoneName })).filter((x: any) => x.id),
        regions: (context.marketAssignments || []).map((a: any) => ({ id: a.regionId, name: a.regionName })).filter((x: any) => x.id),
      },
    };
  }

  // ============================
  // 2. GEO-SCOPED DEALERS & PERFORMANCE (SO + RM)
  // ============================

  @UseGuards(JwtAuthGuard)
  @Get('sales-officer/dealers')
  async getOfficerDealers(
    @CurrentUser() user: AuthUser,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
  ) {
    const scope = await this.geoScope.resolveScope(user, user.companyId);
    const result = await this.salesService.findAllDealers(
      user.companyId,
      {
        salesOfficerId: scope.roleTier === 'SALES_OFFICER' ? user.id : undefined,
        search,
        limit: 200,
      },
      user,
    );

    const dealers = result.data || [];
    const dealerIds = dealers.map((d: any) => d.id);
    const start = startDate ? new Date(startDate) : undefined;
    const end = endDate ? new Date(endDate) : undefined;
    if (end) end.setHours(23, 59, 59, 999);
    const dateFilter: any = {};
    if (start) dateFilter.gte = start;
    if (end) dateFilter.lte = end;

    const [collectionData, invoices, returns] = await Promise.all([
      this.collectionMetricsService.getDealerCollections({
        companyId: user.companyId,
        dealerIds,
        startDate: start,
        endDate: end,
      }),
      dealerIds.length > 0
        ? this.prisma.salesInvoice.findMany({
            where: {
              companyId: user.companyId,
              dealerId: { in: dealerIds },
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              isDeliveryChallan: { not: true },
              ...(start || end ? { invoiceDate: dateFilter } : {}),
            },
            select: { dealerId: true, netAmount: true },
          })
        : Promise.resolve([]),
      dealerIds.length > 0
        ? this.prisma.salesReturn.findMany({
            where: {
              companyId: user.companyId,
              dealerId: { in: dealerIds },
              AND: [
                { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
                { financialPostingStatus: { not: 'REVERSED' } },
              ],
              ...(start || end ? { returnDate: dateFilter } : {}),
            },
            select: { dealerId: true, netAmount: true },
          })
        : Promise.resolve([]),
    ]);

    const salesByDealer = new Map<string, number>();
    for (const inv of invoices) {
      salesByDealer.set(inv.dealerId, roundMoney((salesByDealer.get(inv.dealerId) || 0) + Number(inv.netAmount || 0)));
    }
    for (const ret of returns) {
      salesByDealer.set(ret.dealerId, roundMoney((salesByDealer.get(ret.dealerId) || 0) - Number(ret.netAmount || 0)));
    }

    return dealers.map((dealer: any) => {
      const creditLimit = roundMoney(Number(dealer.creditLimit || 0));
      const currentOutstanding = roundMoney(Number(dealer.currentBalance || 0));
      const availableCredit = computeAvailableCredit(creditLimit, currentOutstanding);
      const totalSales = roundMoney(salesByDealer.get(dealer.id) || 0);
      const totalCollection = roundMoney(collectionData.byDealerId.get(dealer.id) || 0);
      const collectionPercent = computeCollectionPercent(totalCollection, totalSales);

      return {
        id: dealer.id,
        code: dealer.code,
        name: stripInternalEntityCode(dealer.name) || dealer.name,
        businessName: stripInternalEntityCode(dealer.businessName) || dealer.businessName,
        phone: dealer.phone,
        city: dealer.city,
        address: dealer.address || null,
        creditLimit,
        currentOutstanding,
        outstandingBalance: Math.max(0, currentOutstanding),
        availableCredit,
        totalSales,
        totalCollection,
        collectionPercent,
        region: stripInternalEntityCode(dealer.territory?.zone?.region?.name) || dealer.territory?.zone?.region?.name || null,
        zone: stripInternalEntityCode(dealer.territory?.zone?.name) || dealer.territory?.zone?.name || null,
        territory: stripInternalEntityCode(dealer.territory?.name) || dealer.territory?.name || null,
        responsibleSalesOfficer: dealer.assignedOfficer
          ? `${dealer.assignedOfficer.firstName} ${dealer.assignedOfficer.lastName}`
          : null,
      };
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('sales-officer/performance')
  async getOfficerPerformanceMobile(
    @CurrentUser() user: AuthUser,
    @Query('officerId') officerId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('month') month?: string,
    @Query('year') year?: string,
    @Query('period') period?: string,
  ) {
    const targetOfficerId = officerId || user.id;
    await this.geoScope.assertOfficerAccess(user, user.companyId, targetOfficerId);

    const perf = await this.marketPerformanceService.getOfficerPerformance(user.companyId, targetOfficerId, {
      companyId: user.companyId,
      startDate,
      endDate,
      month: month ? Number(month) : undefined,
      year: year ? Number(year) : undefined,
      period,
    });

    return {
      totalSales: perf.metrics.totalRevenue,
      totalCollection: perf.metrics.totalCollection,
      outstandingBalance: perf.metrics.outstandingBalance,
      creditLimit: perf.metrics.creditLimit,
      availableCredit: perf.metrics.availableCredit,
      collectionPercent: perf.metrics.collectionPercent,
      target: perf.metrics.target,
      achievementPercent: perf.metrics.achievementPercent,
      totalSalary: perf.metrics.totalSalary,
      totalExpenses: perf.metrics.totalExpenses,
      salaryAndExpensePercent: perf.metrics.salaryAndExpensePercent,
      creditExposurePercent: perf.metrics.creditExposurePercent,
      dealerWiseCollection: perf.dealers.map((d: any) => ({
        dealerId: d.dealerId,
        dealerName: stripInternalEntityCode(d.dealerName) || d.dealerName,
        city: d.city,
        target: d.target,
        totalSales: d.actualSales,
        totalCollection: d.totalCollection,
        outstandingBalance: d.outstandingBalance,
        creditLimit: d.creditLimit,
        availableCredit: d.availableCredit,
        collectionPercent: d.collectionPercent,
      })),
      salesOfficerPerformance: perf,
    };
  }

  // ============================
  // 3. DEALER BALANCE & LEDGER (GEO-RBAC PROTECTED)
  // ============================

  @UseGuards(JwtAuthGuard)
  @Get('dealers/:id/balance')
  async getDealerBalance(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    await this.geoScope.assertDealerAccess(user, user.companyId, id);
    return this.dealerLedgerService.getDealerBalance(id, user.companyId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('dealers/:id/ledger')
  async getDealerLedger(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    await this.geoScope.assertDealerAccess(user, user.companyId, id);
    return this.dealerLedgerService.getDealerLedger(id, user.companyId, {
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  // ============================
  // 4. COMMERCIAL SCHEMES (DELEGATED TO PricingService)
  // ============================

  @UseGuards(JwtAuthGuard)
  @Get('pricing/schemes')
  async getMobileVisibleSchemes(@CurrentUser() user: AuthUser) {
    return this.pricingService.getActiveSchemes(user.companyId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('schemes/active')
  async getActiveSchemesMobile(@CurrentUser() user: AuthUser) {
    return this.pricingService.getActiveSchemes(user.companyId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('schemes/:schemeId/rates')
  async getSchemeRatesMobile(@Param('schemeId') schemeId: string, @CurrentUser() user: AuthUser) {
    return this.pricingService.getRateListProductsForScheme(schemeId, user.companyId);
  }

  // ============================
  // 5. SALES ORDERS (CANONICAL TWO-STAGE WORKFLOW)
  // ============================

  @UseGuards(JwtAuthGuard)
  @RequireAnyPermission('sales_order:create', 'accounting:create')
  @Post('sales-orders')
  async createSalesOrder(@Body() dto: CreateSalesOrderDto, @CurrentUser() user: AuthUser) {
    const orderDto: CreateSalesOrderDto = {
      ...dto,
      salesOfficerId: user.id,
      companyId: user.companyId,
      organizationId: user.organizationId,
    };

    const order = await this.salesService.createOrder(orderDto, user);
    const dealerInfo = await this.prisma.dealer.findUnique({
      where: { id: order.dealerId },
      select: { creditLimit: true, currentBalance: true },
    });
    const creditLimit = Number(dealerInfo?.creditLimit || 0);
    const currentBalance = Number(dealerInfo?.currentBalance || 0);
    const availableCredit = computeAvailableCredit(creditLimit, currentBalance);

    return {
      id: order.id,
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      approvalStage: (order as any).approvalStage || 'PENDING_RM',
      isAcknowledged: Boolean(order.isAcknowledged),
      dealer: {
        id: order.dealer?.id,
        code: order.dealer?.code,
        name: stripInternalEntityCode(order.dealer?.name) || order.dealer?.name,
      },
      salesOfficer: order.salesOfficer
        ? `${order.salesOfficer.firstName} ${order.salesOfficer.lastName}`
        : `${user.firstName || ''} ${user.lastName || ''}`.trim(),
      paymentTerm: order.paymentTerm || 'CASH',
      requestedCondition: order.commercialCondition || null,
      appliedScheme: order.appliedSchemeName || order.scheme?.name || 'Standard',
      products: (order.items || []).map((item: any) => ({
        finishedProductId: item.finishedProductId,
        productName: item.productName,
        packing: item.packing,
        quantity: item.quantity,
        baseRate: item.baseRate,
        resolvedRate: item.unitPrice,
        discountPercent: item.discountPercent || 0,
        discountAmount: item.discountAmount,
        freeQuantity: item.freeQuantity || 0,
        totalAmount: item.totalPrice,
      })),
      totalDiscount: order.discountAmount || 0,
      totalFreeQuantity: order.freeQuantityTotal || 0,
      finalAmount: order.totalAmount,
      approvalRequired: ['PENDING', 'PENDING_RM_APPROVAL', 'PENDING_ADMIN_APPROVAL', 'CREDIT_HOLD'].includes(order.status),
      creditStatus: {
        creditLimit,
        currentBalance,
        availableCredit,
      },
      createdAt: order.createdAt,
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get('sales-orders')
  async getSalesOrders(
    @CurrentUser() user: AuthUser,
    @Query('dealerId') dealerId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    // SalesService.findAllOrders automatically enforces Geo-RBAC (SO -> own orders; RM -> regional orders)
    return this.salesService.findAllOrders(
      user.companyId,
      {
        dealerId,
        status,
        limit: limit ? parseInt(limit, 10) : undefined,
        offset: offset ? parseInt(offset, 10) : undefined,
      },
      user,
    );
  }

  @UseGuards(JwtAuthGuard)
  @RequirePermissions('sales_order:approve')
  @Patch('sales-orders/:id/approve')
  async approveSalesOrder(
    @Param('id') id: string,
    @Body() dto: ApproveSalesOrderDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.salesService.approveOrder(id, dto || { approved: true }, user, user.companyId);
  }

  @UseGuards(JwtAuthGuard)
  @RequirePermissions('sales_order:approve')
  @Patch('sales-orders/:id/reject')
  async rejectSalesOrder(
    @Param('id') id: string,
    @Body('rejectionReason') rejectionReason: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.salesService.rejectOrder(id, rejectionReason, user, user.companyId);
  }

  // ============================
  // 6. PROVISIONAL RECEIPTS (CANONICAL APPROVAL WORKFLOW)
  // ============================

  /**
   * Direct instant dealer payment posting is blocked for field roles to preserve
   * financial approval governance. All mobile collections go through PR approval.
   */
  @UseGuards(JwtAuthGuard)
  @RequireAnyPermission('accounting:create', 'provisional_receipt:approve')
  @Post('dealer-payments')
  async createDealerPayment(@Body() dto: any, @CurrentUser() user: AuthUser) {
    if (!this.geoScope.canApproveProvisionalReceipt(user)) {
      throw new ForbiddenException(
        'Direct confirmed dealer payments are disabled for field roles. Submit a Provisional Receipt via POST /api/v1/provisional-receipts or POST /api/mobile/collections/pr.',
      );
    }
    return this.salesService.createDealerPayment(dto, user);
  }

  @UseGuards(JwtAuthGuard)
  @Get('collections/pr')
  async getMobileProvisionalReceipts(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('dealerId') dealerId?: string,
    @Query('search') search?: string,
  ) {
    return this.provisionalReceiptsService.getProvisionalReceipts(
      {
        companyId: user.companyId,
        status,
        dealerId,
        search,
      },
      user,
    );
  }

  @UseGuards(JwtAuthGuard)
  @RequireAnyPermission('provisional_receipt:create', 'collection:create', 'accounting:create')
  @Post('collections/pr')
  async submitMobileCollection(
    @Body()
    dto: {
      dealerId?: string;
      prNumber?: string;
      amount: number;
      paymentMethod: 'CASH' | 'CHEQUE' | 'DD' | 'ONLINE' | 'OTHER';
      referenceNumber?: string;
      bankAccountId?: string;
      bankName?: string;
      schemeId?: string;
      schemeName?: string;
      receiptDate?: string;
      remarks?: string;
      attachmentUrl?: string;
      attachmentIds?: string[];
    },
    @CurrentUser() user: AuthUser,
  ) {
    if (dto.dealerId) {
      await this.geoScope.assertDealerAccess(user, user.companyId, dto.dealerId);
    }

    const dealer = dto.dealerId
      ? await this.prisma.dealer.findFirst({
          where: { id: dto.dealerId, companyId: user.companyId },
          include: { territory: { include: { zone: true } } },
        })
      : null;

    return this.provisionalReceiptsService.createProvisionalReceipt(
      user.organizationId,
      {
        companyId: user.companyId,
        prNumber: dto.prNumber || '', // Sequential number auto-generated by canonical service
        receiptDate: dto.receiptDate || new Date(),
        receivedFrom: dealer?.name || `${user.firstName} ${user.lastName}`,
        partyDealerId: dto.dealerId || undefined,
        partyCode: dealer?.code || undefined,
        salesOfficerId: user.id,
        regionId: dealer?.territory?.zone?.regionId || undefined,
        territoryId: dealer?.territoryId || undefined,
        paymentMethod: dto.paymentMethod,
        paymentReferenceNumber: dto.referenceNumber,
        bankAccountId: dto.bankAccountId,
        bankName: dto.bankName,
        schemeId: dto.schemeId,
        schemeName: dto.schemeName,
        submittedFrom: 'MOBILE',
        totalAmount: Number(dto.amount),
        remarks: dto.remarks || undefined,
        attachmentUrl: dto.attachmentUrl,
        attachmentIds: dto.attachmentIds,
        autoPost: false, // Enforced: awaits authorized ERP approval
      },
      user.id,
      user,
    );
  }

  // ============================
  // 7. PRODUCT CATALOG & REAL-TIME STOCK
  // ============================

  @UseGuards(JwtAuthGuard)
  @Get('products')
  async getProductsCatalog(
    @CurrentUser() user: AuthUser,
    @Query('warehouseId') warehouseId?: string,
  ) {
    return this.salesService.getProductsForSale(user.companyId, warehouseId || undefined);
  }
}
