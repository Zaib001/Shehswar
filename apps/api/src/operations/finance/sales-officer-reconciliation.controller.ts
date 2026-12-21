/**
 * SHEHSWAR ONE360 — Independent Sales Officer Payment & PR Reconciliation Controller
 */
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequireAnyPermission, RequirePermissions } from '../../core/decorators/require-permissions.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { CurrentContext } from '../../core/decorators/current-context.decorator';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { AuthUser, SecurityContext } from '@shehswar/types';
import {
  SalesOfficerReconciliationService,
  AddReconciliationPaymentDto,
  AddReconciliationPrDto,
  SetReconciliationOpeningBalanceDto,
  UpdateReconciliationEntryDto,
} from './sales-officer-reconciliation.service';

@ApiTags('Sales Officer Payment & PR Reconciliation')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/v1/sales-officer-reconciliation')
export class SalesOfficerReconciliationController {
  constructor(
    private readonly service: SalesOfficerReconciliationService,
    private readonly geoScope: GeoScopeService,
  ) {}

  private resolveCompanyId(queryCompanyId?: string, ctx?: SecurityContext, user?: AuthUser): string | undefined {
    const canSwitchCompany = Boolean(
      user?.isSuperAdmin ||
      user?.roles?.includes('ROLE_SUPER_ADMIN') ||
      user?.permissions?.includes('company:cross_company_view') ||
      (user as any)?.company?.isParent,
    );
    if (!canSwitchCompany) return user?.companyId;
    if (queryCompanyId && queryCompanyId !== 'ALL') return queryCompanyId;
    if (ctx?.companyId && ctx.companyId !== 'ALL') return ctx.companyId;
    return user?.companyId;
  }

  @Get('officers')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view')
  @ApiOperation({ summary: 'List Sales Officers and assigned territories for active company' })
  async getOfficers(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user);
    return this.service.getSalesOfficers(effectiveCompanyId);
  }

  @Get('officers/:salesOfficerId/dealers')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view')
  @ApiOperation({ summary: 'List Dealers assigned strictly to selected Sales Officer in active company' })
  async getOfficerDealers(
    @Param('salesOfficerId') salesOfficerId: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
    @Query('search') search?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user);
    return this.service.getOfficerDealers(effectiveCompanyId, salesOfficerId, search);
  }

  @Get('banks')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view')
  @ApiOperation({ summary: 'List active company bank accounts dynamically' })
  async getBanks(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user);
    return this.service.getCompanyBanks(effectiveCompanyId);
  }

  @Get('overview')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view')
  @ApiOperation({ summary: 'Sales Officer Payment & PR Reconciliation Overview' })
  async getOverview(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('status') status?: string,
    @Query('search') search?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user);
    return this.service.getOverview(effectiveCompanyId, {
      startDate,
      endDate,
      status,
      search,
    });
  }

  @Get('ledger/:salesOfficerId')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view', 'report:view')
  @ApiOperation({ summary: 'Independent chronological reconciliation ledger for one Sales Officer (Geo-RBAC enforced)' })
  async getOfficerLedger(
    @Param('salesOfficerId') salesOfficerId: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('paymentMethod') paymentMethod?: string,
    @Query('bankName') bankName?: string,
    @Query('dealerId') dealerId?: string,
    @Query('prNumber') prNumber?: string,
    @Query('prStatus') prStatus?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user);
    await this.geoScope.assertOfficerAccess(user, effectiveCompanyId, salesOfficerId);
    return this.service.getOfficerLedger(effectiveCompanyId, salesOfficerId, {
      startDate,
      endDate,
      paymentMethod,
      bankName,
      dealerId,
      prNumber,
      prStatus,
    });
  }

  @Get('daily-report')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view', 'report:view')
  @ApiOperation({ summary: 'Daily & Historical Sales Officer Payment & PR Reconciliation Report (Individual or Consolidated)' })
  async getDailyReport(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
    @Query('datePreset') datePreset?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('salesOfficerId') salesOfficerId?: string,
    @Query('regionId') regionId?: string,
    @Query('zoneId') zoneId?: string,
    @Query('territoryId') territoryId?: string,
    @Query('paymentMethod') paymentMethod?: string,
    @Query('bankName') bankName?: string,
    @Query('prStatus') prStatus?: string,
    @Query('search') search?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user);
    if (salesOfficerId && salesOfficerId !== 'ALL') {
      await this.geoScope.assertOfficerAccess(user, effectiveCompanyId, salesOfficerId);
    }
    return this.service.getDailyReport(
      effectiveCompanyId,
      {
        datePreset,
        startDate,
        endDate,
        salesOfficerId,
        regionId,
        zoneId,
        territoryId,
        paymentMethod,
        bankName,
        prStatus,
        search,
      },
      user,
    );
  }

  @Post('payments')
  @RequireAnyPermission('accounting:create', 'collection:create', 'provisional_receipt:create')
  @ApiOperation({ summary: 'Add manual Sales Officer reconciliation payment entry' })
  async addPayment(
    @Body() dto: AddReconciliationPaymentDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(dto.companyId, ctx, user)!;
    return this.service.addPayment(user.organizationId, effectiveCompanyId, dto, user);
  }

  @Post('prs')
  @RequireAnyPermission('accounting:create', 'collection:create', 'provisional_receipt:create')
  @ApiOperation({ summary: 'Add manual Sales Officer reconciliation PR entry' })
  async addPr(
    @Body() dto: AddReconciliationPrDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(dto.companyId, ctx, user)!;
    return this.service.addPr(user.organizationId, effectiveCompanyId, dto, user);
  }

  @Post('opening-balance')
  @RequireAnyPermission('accounting:edit', 'accounting:create')
  @ApiOperation({ summary: 'Record authorized historical opening balance for a Sales Officer' })
  async setOpeningBalance(
    @Body() dto: SetReconciliationOpeningBalanceDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(dto.companyId, ctx, user)!;
    return this.service.setOpeningBalance(user.organizationId, effectiveCompanyId, dto, user);
  }

  @Get('entries/:id/audit')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view')
  @ApiOperation({ summary: 'Get entry details and audit trail' })
  async getEntryAudit(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user)!;
    return this.service.getEntryWithAudit(effectiveCompanyId, id);
  }

  @Put('entries/:id')
  @RequirePermissions('accounting:edit')
  @ApiOperation({ summary: 'Authorized correction of a reconciliation entry with audit log & recalculation' })
  async updateEntry(
    @Param('id') id: string,
    @Body() dto: UpdateReconciliationEntryDto & { companyId?: string },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(dto.companyId, ctx, user)!;
    return this.service.updateEntry(effectiveCompanyId, id, dto, user);
  }

  @Delete('entries/:id')
  @RequirePermissions('accounting:delete')
  @ApiOperation({ summary: 'Authorized void/soft-delete of a reconciliation entry with audit trail' })
  async deleteEntry(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
    @Query('reason') reason?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user)!;
    return this.service.deleteEntry(effectiveCompanyId, id, reason, user);
  }

  @Post('sync-remittances')
  @RequireAnyPermission('accounting:create', 'collection:create')
  @ApiOperation({ summary: 'Idempotently mirror qualifying Cash/Bank Receipts classified as Sales Officer remittances' })
  async syncRemittances(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user)!;
    return this.service.syncQualifyingReceipts(effectiveCompanyId, user);
  }

  @Post('sync-prs')
  @RequireAnyPermission('accounting:create', 'collection:create', 'provisional_receipt:approve')
  @ApiOperation({ summary: 'Idempotently synchronize company Provisional Receipts into Sales Officer Reconciliation Ledger' })
  async syncProvisionalReceipts(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') companyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(companyId, ctx, user)!;
    return this.service.syncCompanyProvisionalReceipts(effectiveCompanyId, user);
  }
}
