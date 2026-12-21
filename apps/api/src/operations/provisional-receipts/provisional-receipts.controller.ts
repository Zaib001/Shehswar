/**
 * SHEHSWAR ONE360 - Provisional Receipts (PR) Controller
 */
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequirePermissions, RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import {
  ProvisionalReceiptsService,
  CreateProvisionalReceiptDto,
  CreatePrAllocationDto,
  UpdateProvisionalReceiptDto,
} from './provisional-receipts.service';

@ApiTags('Provisional Receipts (PR)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@RequireAnyPermission('provisional_receipt:view', 'collection:view', 'accounting:view')
@Controller('api/v1/provisional-receipts')
export class ProvisionalReceiptsController {
  constructor(private readonly service: ProvisionalReceiptsService) {}

  private resolveCompanyId(req?: any, requestedCompanyId?: string): string {
    const user = req?.user;
    const canSwitchCompany = Boolean(
      user?.isSuperAdmin ||
      user?.roles?.includes('ROLE_SUPER_ADMIN') ||
      user?.permissions?.includes('company:cross_company_view') ||
      user?.company?.isParent,
    );
    if (!canSwitchCompany) {
      return user?.companyId || '';
    }
    const headerCompanyId = req?.headers?.['x-company-id'];
    if (requestedCompanyId && requestedCompanyId !== 'ALL') return requestedCompanyId;
    if (headerCompanyId && headerCompanyId !== 'ALL') return String(headerCompanyId);
    return user?.companyId || '';
  }

  @Get()
  @ApiOperation({ summary: 'List Provisional Receipts with filters (Geo-RBAC enforced)' })
  async getProvisionalReceipts(
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
    @Query('allocationStatus') allocationStatus?: string,
    @Query('paymentMethod') paymentMethod?: string,
    @Query('salesOfficerId') salesOfficerId?: string,
    @Query('dealerId') dealerId?: string,
    @Query('schemeId') schemeId?: string,
    @Query('scheme') scheme?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('search') search?: string,
    @Req() req?: any,
  ) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getProvisionalReceipts(
      {
        companyId: resolvedCompanyId,
        status,
        allocationStatus,
        paymentMethod,
        salesOfficerId,
        dealerId,
        schemeId,
        scheme,
        fromDate,
        toDate,
        search,
      },
      req?.user,
    );
  }

  @Get('dashboard')
  @ApiOperation({ summary: 'Provisional Receipt Dashboard summary metrics' })
  async getPrDashboard(@Query('companyId') companyId?: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getPrDashboard(resolvedCompanyId);
  }

  @Get('next-number')
  @ApiOperation({ summary: 'Get next suggested PR Number for company' })
  async getNextPrNumber(@Query('companyId') companyId?: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getNextPrNumber(resolvedCompanyId);
  }

  @Get('check-number')
  @ApiOperation({ summary: 'Check if PR Number already exists in company scope' })
  async checkPrNumber(
    @Query('companyId') companyId: string,
    @Query('prNumber') prNumber: string,
    @Req() req?: any,
  ) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.checkPrNumber(resolvedCompanyId, prNumber);
  }

  @Get('sales-officers')
  @ApiOperation({ summary: 'Get active Sales Officers in company' })
  async getSalesOfficers(@Query('companyId') companyId?: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getSalesOfficers(resolvedCompanyId);
  }

  @Get('territories')
  @ApiOperation({ summary: 'Get active Territories in company for PR reassignment' })
  async getTerritories(@Query('companyId') companyId?: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getTerritories(resolvedCompanyId);
  }

  @Get('dealers-by-officer')
  @ApiOperation({ summary: 'Get dealers assigned to selected Sales Officer in company' })
  async getDealersByOfficer(
    @Query('companyId') companyId: string,
    @Query('officerId') officerId?: string,
    @Query('search') search?: string,
    @Req() req?: any,
  ) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getDealersByOfficer(resolvedCompanyId, officerId, search);
  }

  @Get('expense-products')
  @ApiOperation({ summary: 'Get available expense allocation products and operational heads' })
  async getExpenseProducts(@Query('companyId') companyId?: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getExpenseProducts(resolvedCompanyId);
  }

  @Get('expense-hierarchy')
  @ApiOperation({ summary: 'Get real Expense Head -> Sub-Category -> Item hierarchy for PR Expense lines' })
  async getExpenseHierarchy(@Query('companyId') companyId?: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, companyId);
    return this.service.getExpenseHierarchy(resolvedCompanyId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'PR Drill-down: Header, products, attachments, allocations, and financial impact' })
  async getProvisionalReceiptById(@Param('id') id: string, @Req() req?: any) {
    const resolvedCompanyId = this.resolveCompanyId(req, undefined);
    return this.service.getProvisionalReceiptById(id, resolvedCompanyId, req?.user);
  }

  @Get(':id/audit')
  @ApiOperation({ summary: 'PR Complete auditable transaction history' })
  async getPrAudit(@Param('id') id: string) {
    return this.service.getPrAudit(id);
  }

  @Post()
  @RequireAnyPermission('provisional_receipt:create', 'collection:create', 'accounting:create')
  @ApiOperation({ summary: 'Create new Provisional Receipt (PR)' })
  async createProvisionalReceipt(
    @Body() dto: CreateProvisionalReceiptDto,
    @Req() req: any,
  ) {
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    const companyId = this.resolveCompanyId(req, dto.companyId);
    return this.service.createProvisionalReceipt(orgId, { ...dto, companyId }, userId, req.user);
  }

  @Post(':id/approve')
  @RequireAnyPermission('provisional_receipt:approve', 'accounting:create')
  @ApiOperation({ summary: 'Approve and atomically post a pending Provisional Receipt' })
  async approveProvisionalReceipt(
    @Param('id') id: string,
    @Body() body: { remarks?: string; allocations?: CreatePrAllocationDto[] },
    @Req() req: any,
  ) {
    return this.service.approveProvisionalReceipt(id, req.user, body || {});
  }

  @Post(':id/reject')
  @RequireAnyPermission('provisional_receipt:approve', 'accounting:create')
  @ApiOperation({ summary: 'Reject a pending Provisional Receipt with mandatory reason' })
  async rejectProvisionalReceipt(
    @Param('id') id: string,
    @Body() body: { rejectionReason?: string; reason?: string },
    @Req() req: any,
  ) {
    return this.service.rejectProvisionalReceipt(id, body?.rejectionReason || body?.reason || '', req.user);
  }

  @Post(':id/resubmit')
  @RequireAnyPermission('provisional_receipt:create', 'provisional_receipt:edit', 'provisional_receipt:submit')
  @ApiOperation({ summary: 'Edit and resubmit a rejected Provisional Receipt' })
  async resubmitProvisionalReceipt(
    @Param('id') id: string,
    @Body() dto: Partial<CreateProvisionalReceiptDto>,
    @Req() req: any,
  ) {
    return this.service.resubmitProvisionalReceipt(id, dto || {}, req.user);
  }

  @Put(':id')
  @RequireAnyPermission('provisional_receipt:edit', 'accounting:edit')
  @ApiOperation({ summary: 'Edit Provisional Receipt including Territory, Sales Officer, Dealer & Amounts' })
  async updateProvisionalReceipt(
    @Param('id') id: string,
    @Body() dto: UpdateProvisionalReceiptDto,
    @Req() req: any,
  ) {
    const userId = req.user?.id;
    return this.service.updateProvisionalReceipt(id, dto, userId, req.user);
  }

  @Post(':id/allocate')
  @RequireAnyPermission('provisional_receipt:approve', 'accounting:create', 'collection:create')
  @ApiOperation({ summary: 'Allocate PR to Dealers (Reduces dealer outstanding & releases credit)' })
  async allocateProvisionalReceipt(
    @Param('id') id: string,
    @Body() body: { allocations: CreatePrAllocationDto[] },
    @Req() req: any,
  ) {
    const userId = req.user?.id;
    return this.service.allocateProvisionalReceipt(id, body.allocations, userId, req.user);
  }

  @Post(':id/reverse')
  @RequirePermissions('provisional_receipt:delete')
  @ApiOperation({ summary: 'Reverse PR (Restores dealer outstanding & credit exposure)' })
  async reverseProvisionalReceipt(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() req: any,
  ) {
    const userId = req.user?.id;
    return this.service.reverseProvisionalReceipt(id, body?.reason || '', userId, req.user);
  }

  @Delete(':id')
  @RequirePermissions('provisional_receipt:delete')
  @ApiOperation({
    summary:
      'Permanently delete Provisional Receipt completely from everywhere (PR, Dealer Ledger, GL, Cash/Bank, Expenses, SO Reconciliation, Attachments) and recalculate all balances',
  })
  async deleteProvisionalReceipt(
    @Param('id') id: string,
    @Query('reason') queryReason?: string,
    @Body() body?: { reason?: string },
    @Req() req?: any,
  ) {
    const userId = req?.user?.id;
    const resolvedCompanyId = this.resolveCompanyId(req, undefined);
    const reason = body?.reason || queryReason || '';
    return this.service.deleteProvisionalReceipt(id, reason, userId, req?.user, resolvedCompanyId);
  }
}
