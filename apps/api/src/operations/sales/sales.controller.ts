/**
 * SHEHSWAR ONE360 - Sales & Dealer Operations Controller
 * 
 * Endpoints for:
 *  - Dealers (/api/v1/dealers)
 *  - Sales Orders (/api/v1/sales-orders)
 *  - Sales Invoices (/api/v1/sales-invoices)
 *  - Sales Returns (/api/v1/sales-returns)
 *  - Dealer Payments (/api/v1/dealer-payments)
 *  - Vendor Payments (/api/v1/vendor-payments)
 *  - Warehouse Stock (/api/v1/warehouse-stock)
 */
import {
  Controller,
  Get,
  Post,
  Patch,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequirePermissions, RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { CurrentContext } from '../../core/decorators/current-context.decorator';
import { SalesService } from './sales.service';
import { DealerLedgerService } from '../ledger/dealer-ledger.service';
import { VendorLedgerService } from '../ledger/vendor-ledger.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import {
  AuthUser,
  SecurityContext,
  CreateSalesOrderDto,
  ApproveSalesOrderDto,
  CreateSalesInvoiceDto,
  CreateSalesReturnDto,
} from '@shehswar/types';

// ==========================================
// DEALERS CONTROLLER (/api/v1/dealers)
// ==========================================
@Controller('api/v1/dealers')
@UseGuards(JwtAuthGuard)
export class DealersController {
  constructor(
    private readonly salesService: SalesService,
    private readonly dealerLedgerService: DealerLedgerService,
    private readonly geoScope: GeoScopeService,
  ) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('salesOfficerId') salesOfficerId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.salesService.findAllDealers(
      effectiveCompanyId,
      {
        search,
        status,
        salesOfficerId,
        limit: limit ? parseInt(limit, 10) : undefined,
        offset: offset ? parseInt(offset, 10) : undefined,
      },
      user,
    );
  }

  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.findOneDealer(id, effectiveCompanyId, user);
  }

  @Get(':id/market-hierarchy')
  async getMarketHierarchy(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    await this.geoScope.assertDealerAccess(user, effectiveCompanyId, id);
    return this.salesService.getDealerMarketHierarchy(id, effectiveCompanyId);
  }

  @Get(':id/history')
  async getHistory(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.getDealerAssignmentHistory(id, effectiveCompanyId, user);
  }

  @Post()
  @RequireAnyPermission('dealer:create', 'accounting:create')
  async create(
    @Body() dto: any,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      dto.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.createDealer({ ...dto, companyId: effectiveCompanyId }, user);
  }

  @Patch(':id')
  @RequirePermissions('dealer:edit')
  async update(
    @Param('id') id: string,
    @Body() dto: any,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      dto.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.updateDealer(id, dto, user, effectiveCompanyId);
  }

  @Delete('purge/all')
  @RequirePermissions('dealer:delete')
  async purgeAllDealers(@CurrentUser() user: AuthUser) {
    return this.salesService.deleteAllDealers(user);
  }

  @Delete(':id')
  @RequirePermissions('dealer:delete')
  async delete(
    @Param('id') id: string,
    @Query('force') force: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.deleteDealer(id, user, force === 'true' || force === '1', effectiveCompanyId);
  }

  @Post(':id/assign-officers')
  @RequirePermissions('dealer:edit')
  async assignOfficers(
    @Param('id') id: string,
    @Body('userIds') userIds: string[],
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.assignSalesOfficer(id, userIds, user, effectiveCompanyId);
  }

  private resolveEffectiveCompanyId(
    user: AuthUser,
    ctx?: SecurityContext,
    queryCompanyId?: string,
  ): string {
    const canSwitchCompany = Boolean(
      user?.isSuperAdmin ||
      user?.roles?.includes('ROLE_SUPER_ADMIN') ||
      user?.permissions?.includes('company:cross_company_view') ||
      (user as any)?.company?.isParent,
    );
    if (!canSwitchCompany) {
      return user.companyId;
    }
    return (
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId
    );
  }

  @Get(':id/ledger')
  async getLedger(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId = this.resolveEffectiveCompanyId(user, ctx, queryCompanyId);
    await this.geoScope.assertDealerAccess(user, effectiveCompanyId, id);

    return this.dealerLedgerService.getDealerLedger(id, effectiveCompanyId, {
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @Get(':id/balance')
  async getBalance(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = this.resolveEffectiveCompanyId(user, ctx, queryCompanyId);
    await this.geoScope.assertDealerAccess(user, effectiveCompanyId, id);
    return this.dealerLedgerService.getDealerBalance(id, effectiveCompanyId);
  }

  @Post(':id/ledger/regenerate')
  @RequireAnyPermission('accounting:create', 'invoice:create')
  async regenerateLedger(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('dryRun') dryRun?: string,
    @Query('sync') sync?: string,
  ) {
    this.geoScope.assertFinancialMutationAllowed(user, 'regenerate dealer ledgers');
    const effectiveCompanyId = this.resolveEffectiveCompanyId(user, ctx, queryCompanyId);
    return this.dealerLedgerService.recalculateLedger(id, effectiveCompanyId, {
      dryRun: dryRun === 'true' || dryRun === '1',
      syncPostedFinancialDocs: sync === 'true' || sync === '1',
    });
  }
}

// ==========================================
// SALES ORDERS CONTROLLER (/api/v1/sales-orders)
// ==========================================
@Controller('api/v1/sales-orders')
@UseGuards(JwtAuthGuard)
export class SalesOrdersController {
  constructor(private readonly salesService: SalesService) {}

  @Get('available-products')
  async getAvailableProducts(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('warehouseId') warehouseId?: string,
  ) {
    const canSwitchCompany = Boolean(
      user?.isSuperAdmin ||
      user?.roles?.includes('ROLE_SUPER_ADMIN') ||
      user?.permissions?.includes('company:cross_company_view') ||
      (user as any)?.company?.isParent,
    );
    const effectiveCompanyId = !canSwitchCompany
      ? user.companyId
      : (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
        (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
        user.companyId;
    return this.salesService.getProductsForSale(effectiveCompanyId, warehouseId || undefined);
  }

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('dealerId') dealerId?: string,
    @Query('salesOfficerId') salesOfficerId?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Query('acknowledgement') acknowledgement?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('regionId') regionId?: string,
    @Query('zoneId') zoneId?: string,
    @Query('territoryId') territoryId?: string,
    @Query('schemeId') schemeId?: string,
    @Query('productId') productId?: string,
    @Query('batchId') batchId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.salesService.findAllOrders(
      effectiveCompanyId,
      {
        dealerId,
        salesOfficerId,
        status,
        search,
        acknowledgement,
        fromDate,
        toDate,
        regionId,
        zoneId,
        territoryId,
        schemeId,
        productId,
        batchId,
        limit: limit ? parseInt(limit, 10) : undefined,
        offset: offset ? parseInt(offset, 10) : undefined,
      },
      user,
    );
  }

  @Patch(':id/acknowledgement')
  @RequireAnyPermission('dispatch:create', 'sales_order:edit', 'sales_order:submit')
  async toggleAcknowledgement(
    @Param('id') id: string,
    @Body('isAcknowledged') isAcknowledged: boolean,
    @CurrentUser() user: AuthUser,
  ) {
    return this.salesService.updateAcknowledgement(id, isAcknowledged, user);
  }

  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.findOneOrder(id, effectiveCompanyId, user);
  }

  @Post()
  @RequireAnyPermission('sales_order:create', 'accounting:create')
  async create(
    @Body() dto: CreateSalesOrderDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      dto.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.createOrder({ ...dto, companyId: effectiveCompanyId }, user);
  }

  @Patch(':id')
  @RequirePermissions('sales_order:edit')
  async update(
    @Param('id') id: string,
    @Body() dto: any,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.updateOrder(id, dto, user, queryCompanyId);
  }

  @Put(':id')
  @RequirePermissions('sales_order:edit')
  async replace(
    @Param('id') id: string,
    @Body() dto: any,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.updateOrder(id, dto, user, queryCompanyId);
  }

  @Patch(':id/approve')
  @RequirePermissions('sales_order:approve')
  async approve(
    @Param('id') id: string,
    @Body() dto: ApproveSalesOrderDto,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.approveOrder(id, dto, user, queryCompanyId);
  }

  @Patch(':id/reject')
  @RequirePermissions('sales_order:approve')
  async reject(
    @Param('id') id: string,
    @Body('rejectionReason') rejectionReason: string,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.rejectOrder(id, rejectionReason, user, queryCompanyId);
  }

  @Post(':id/resubmit')
  @RequireAnyPermission('sales_order:edit', 'sales_order:submit', 'sales_order:create')
  async resubmit(
    @Param('id') id: string,
    @Body() dto: any,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.resubmitOrder(id, dto || {}, user, queryCompanyId);
  }

  @Get(':id/approval-history')
  async getApprovalHistory(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.getOrderApprovalHistory(id, user, effectiveCompanyId);
  }

  @Post(':id/convert-to-sale')
  @RequireAnyPermission('invoice:create', 'dispatch:create')
  async convertToSale(
    @Param('id') id: string,
    @Body() body: { warehouseId: string; items?: any[]; netAmount?: number; notes?: string; companyId?: string },
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.convertOrderToSale(id, body, user, queryCompanyId);
  }

  @Delete(':id')
  @RequirePermissions('sales_order:delete')
  async deleteOrder(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    return this.salesService.deleteOrder(id, user, queryCompanyId);
  }
}

// ==========================================
// SALES INVOICES CONTROLLER (/api/v1/sales-invoices & /api/v1/sales/invoices)
// ==========================================
@Controller(['api/v1/sales-invoices', 'api/v1/sales/invoices'])
@UseGuards(JwtAuthGuard)
export class SalesInvoicesController {
  constructor(private readonly salesService: SalesService) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('dealerId') dealerId?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('status') status?: string,
    @Query('financialStatus') financialStatus?: string,
    @Query('inventoryStatus') inventoryStatus?: string,
    @Query('postingMode') postingMode?: string,
    @Query('inconsistentOnly') inconsistentOnly?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.salesService.findAllInvoices(
      effectiveCompanyId,
      {
        dealerId,
        warehouseId,
        status,
        financialStatus,
        inventoryStatus,
        postingMode,
        inconsistentOnly: inconsistentOnly === 'true' || inconsistentOnly === '1',
        search,
        limit: limit ? parseInt(limit, 10) : undefined,
        offset: offset ? parseInt(offset, 10) : undefined,
      },
      user,
    );
  }

  @Get('historical-preview')
  @RequireAnyPermission('accounting:view', 'invoice:create', 'accounting:create')
  async previewHistoricalFinancialPosting(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.previewHistoricalFinancialPosting(effectiveCompanyId, user);
  }

  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.findOneInvoice(id, effectiveCompanyId, user);
  }

  @Get(':id/posting-history')
  async getPostingHistory(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.getPostingHistory('SALES_INVOICE', id, user, effectiveCompanyId);
  }

  @Post()
  @RequireAnyPermission('invoice:create', 'accounting:create')
  async create(
    @Body() dto: CreateSalesInvoiceDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      dto.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.createInvoice({ ...dto, companyId: effectiveCompanyId }, user);
  }

  @Patch(':id')
  @RequireAnyPermission('invoice:edit', 'invoice:create')
  async updateInvoice(
    @Param('id') id: string,
    @Body() dto: any,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.updateInvoice(id, dto, user, effectiveCompanyId);
  }

  @Post(':id/post')
  @RequireAnyPermission('invoice:create', 'accounting:create')
  async postInvoice(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postInvoice(id, user, effectiveCompanyId);
  }

  @Post(':id/post-complete')
  @RequireAnyPermission('invoice:create', 'accounting:create')
  async postInvoiceComplete(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postInvoice(id, user, effectiveCompanyId);
  }

  @Post(':id/post-financial')
  @RequireAnyPermission('accounting:create', 'invoice:create')
  async postInvoiceFinancial(
    @Param('id') id: string,
    @Body() body: { mode?: 'NORMAL' | 'HISTORICAL'; migrationRef?: string; companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      body?.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postInvoiceFinancial(id, user, {
      mode: body?.mode,
      migrationRef: body?.migrationRef,
      companyId: effectiveCompanyId,
    });
  }

  @Post(':id/post-inventory')
  @RequireAnyPermission('invoice:create', 'dispatch:create')
  async postInvoiceInventory(
    @Param('id') id: string,
    @Body() body: { companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      body?.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postInvoiceInventory(id, user, effectiveCompanyId);
  }

  @Post(':id/reverse')
  @RequireAnyPermission('invoice:delete', 'accounting:edit')
  async reverseInvoicePosting(
    @Param('id') id: string,
    @Body() body: { scope?: 'FINANCIAL' | 'INVENTORY' | 'BOTH'; reason: string; companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      body?.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.reverseInvoicePosting(id, user, {
      scope: body?.scope,
      reason: body?.reason,
      companyId: effectiveCompanyId,
    });
  }

  @Delete(':id')
  @RequirePermissions('invoice:delete')
  async deleteInvoice(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.deleteInvoice(id, user, effectiveCompanyId);
  }
}

// ==========================================
// SALES RETURNS CONTROLLER (/api/v1/sales-returns & /api/v1/sales/returns)
// ==========================================
@Controller(['api/v1/sales-returns', 'api/v1/sales/returns'])
@UseGuards(JwtAuthGuard)
export class SalesReturnsController {
  constructor(private readonly salesService: SalesService) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('dealerId') dealerId?: string,
    @Query('status') status?: string,
    @Query('financialStatus') financialStatus?: string,
    @Query('inventoryStatus') inventoryStatus?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.salesService.findAllReturns(
      effectiveCompanyId,
      {
        dealerId,
        status,
        financialStatus,
        inventoryStatus,
        limit: limit ? parseInt(limit, 10) : undefined,
        offset: offset ? parseInt(offset, 10) : undefined,
      },
      user,
    );
  }

  @Get(':id/posting-history')
  async getPostingHistory(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.getPostingHistory('SALES_RETURN', id, user, effectiveCompanyId);
  }

  @Post()
  @RequireAnyPermission('invoice:create', 'accounting:create')
  async create(
    @Body() dto: CreateSalesReturnDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const effectiveCompanyId =
      (dto.companyId && dto.companyId !== 'ALL' ? dto.companyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.createSalesReturn(
      { ...dto, companyId: effectiveCompanyId },
      user,
    );
  }

  @Post(':id/post')
  @RequireAnyPermission('invoice:create', 'accounting:create')
  async postComplete(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postSalesReturnComplete(id, user, effectiveCompanyId);
  }

  @Post(':id/post-complete')
  @RequireAnyPermission('invoice:create', 'accounting:create')
  async postReturnComplete(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postSalesReturnComplete(id, user, effectiveCompanyId);
  }

  @Post(':id/post-financial')
  @RequireAnyPermission('accounting:create', 'invoice:create')
  async postReturnFinancial(
    @Param('id') id: string,
    @Body() body: { mode?: 'NORMAL' | 'HISTORICAL'; migrationRef?: string; companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      body?.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postSalesReturnFinancial(id, user, {
      mode: body?.mode,
      migrationRef: body?.migrationRef,
      companyId: effectiveCompanyId,
    });
  }

  @Post(':id/post-inventory')
  @RequireAnyPermission('invoice:create', 'dispatch:create')
  async postReturnInventory(
    @Param('id') id: string,
    @Body() body: { companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      body?.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.postSalesReturnInventory(id, user, effectiveCompanyId);
  }

  @Post(':id/reverse')
  @RequireAnyPermission('invoice:delete', 'accounting:edit')
  async reverseReturnPosting(
    @Param('id') id: string,
    @Body() body: { scope?: 'FINANCIAL' | 'INVENTORY' | 'BOTH'; reason: string; companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      body?.companyId ||
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.reverseSalesReturnPosting(id, user, {
      scope: body?.scope,
      reason: body?.reason,
      companyId: effectiveCompanyId,
    });
  }

  @Delete(':id')
  @RequirePermissions('invoice:delete')
  async deleteReturn(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.deleteSalesReturn(id, user, effectiveCompanyId);
  }
}

// ==========================================
// DEALER PAYMENTS CONTROLLER (/api/v1/dealer-payments)
// ==========================================
@Controller('api/v1/dealer-payments')
@UseGuards(JwtAuthGuard)
export class DealerPaymentsController {
  constructor(private readonly salesService: SalesService) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('dealerId') dealerId?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.salesService.findAllDealerPayments(effectiveCompanyId, {
      dealerId,
      status,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @Post()
  @RequireAnyPermission('collection:create', 'accounting:create')
  async create(@Body() dto: any, @CurrentUser() user: AuthUser) {
    return this.salesService.createDealerPayment(dto, user);
  }
}

// ==========================================
// VENDOR PAYMENTS CONTROLLER (/api/v1/vendor-payments)
// ==========================================
@Controller('api/v1/vendor-payments')
@UseGuards(JwtAuthGuard)
export class VendorPaymentsController {
  constructor(
    private readonly salesService: SalesService,
    private readonly vendorLedgerService: VendorLedgerService,
  ) {}

  @Get()
  async findAll(
    @CurrentUser() user: AuthUser,
    @Query('vendorId') vendorId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.salesService.findAllVendorPayments(user.companyId, {
      vendorId,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @Post()
  @RequireAnyPermission('collection:create', 'accounting:create')
  async create(@Body() dto: any, @CurrentUser() user: AuthUser) {
    return this.salesService.createVendorPayment(dto, user);
  }

  @Get('vendor/:vendorId/ledger')
  async getVendorLedger(
    @Param('vendorId') vendorId: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.vendorLedgerService.getVendorLedger(vendorId, effectiveCompanyId, {
      startDate: startDate ? new Date(startDate) : undefined,
      endDate: endDate ? new Date(endDate) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      offset: offset ? parseInt(offset, 10) : undefined,
    });
  }

  @Get('vendor/:vendorId/balance')
  async getVendorBalance(
    @Param('vendorId') vendorId: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.vendorLedgerService.getVendorBalance(vendorId, effectiveCompanyId);
  }
}

// ==========================================
// WAREHOUSE STOCK & SALES PRODUCTS (/api/v1/warehouse-stock)
// ==========================================
@Controller('api/v1/warehouse-stock')
@UseGuards(JwtAuthGuard)
export class WarehouseStockController {
  constructor(private readonly salesService: SalesService) {}

  @Get('report')
  async getReport(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('warehouseId') warehouseId?: string,
    @Query('companyId') companyId?: string,
  ) {
    const effectiveCompanyId =
      (companyId && companyId !== 'ALL' ? companyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user?.companyId;
    return this.salesService.getWarehouseStockReport(effectiveCompanyId, warehouseId);
  }

  @Get('sales-products')
  async getProductsForSale(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.getProductsForSale(effectiveCompanyId);
  }

  @Delete('bulk')
  @RequirePermissions('warehouse:delete')
  async deleteBulkStock(
    @Body('ids') ids: string[],
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.deleteBulkWarehouseStock(ids, effectiveCompanyId);
  }

  @Delete('purge/all')
  @RequirePermissions('warehouse:delete')
  async purgeAllStock(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('warehouseId') warehouseId?: string,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.purgeAllWarehouseStock(effectiveCompanyId, warehouseId);
  }

  @Delete(':id')
  @RequirePermissions('warehouse:delete')
  async deleteStockRecord(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;
    return this.salesService.deleteWarehouseStock(id, effectiveCompanyId);
  }
}
