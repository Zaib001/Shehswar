/**
 * SHEHSWAR ONE360 - Financial Transactions Controller
 */
import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Query,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequirePermissions, RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import {
  FinancialTransactionsService,
  CreateFinancialTransactionDto,
  CreateBankAccountDto,
} from './financial-transactions.service';

@ApiTags('Financial Transactions')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('api/v1/financial-transactions')
export class FinancialTransactionsController {
  constructor(
    private readonly service: FinancialTransactionsService,
    private readonly geoScope: GeoScopeService,
  ) {}

  @Get('bank-accounts')
  @RequireAnyPermission('accounting:view', 'collection:view', 'provisional_receipt:view')
  @ApiOperation({ summary: 'List all dynamic bank accounts with authoritative balances' })
  async getBankAccounts(@Query('companyId') companyId?: string) {
    return this.service.getBankAccounts(companyId);
  }

  @Post('bank-accounts')
  @RequirePermissions('accounting:create')
  @ApiOperation({ summary: 'Create new dynamic Bank Account' })
  async createBankAccount(@Body() dto: CreateBankAccountDto, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'create bank accounts');
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    return this.service.createBankAccount(orgId, dto, userId);
  }

  @Get('bank-accounts/:id/ledger')
  @RequireAnyPermission('accounting:view', 'collection:view', 'report:view')
  @ApiOperation({ summary: 'Bank Account Drill-Down Transaction Ledger with Running Balance' })
  async getBankAccountLedger(
    @Param('id') id: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
  ) {
    return this.service.getBankAccountLedger(id, { fromDate, toDate });
  }

  @Get('reports')
  @RequireAnyPermission('accounting:view', 'collection:view', 'report:view')
  @ApiOperation({ summary: 'Cash & Bank Reports with Bank-Wise Comparison and Period Filters' })
  async getCashBankReports(
    @Query('companyId') companyId?: string,
    @Query('bankName') bankName?: string,
    @Query('bankAccountId') bankAccountId?: string,
    @Query('transactionType') transactionType?: string,
    @Query('period') period?: 'DAILY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'CUSTOM',
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('status') status?: string,
  ) {
    return this.service.getCashBankReports({
      companyId,
      bankName,
      bankAccountId,
      transactionType,
      period,
      dateFrom,
      dateTo,
      status,
    });
  }

  @Get()
  @RequireAnyPermission('accounting:view', 'collection:view', 'report:view')
  @ApiOperation({ summary: 'List financial transactions with filters' })
  async getTransactions(
    @Query('companyId') companyId?: string,
    @Query('transactionType') transactionType?: string,
    @Query('status') status?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('search') search?: string,
  ) {
    return this.service.getTransactions({
      companyId,
      transactionType,
      status,
      fromDate,
      toDate,
      search,
    });
  }

  @Get('next-voucher')
  @ApiOperation({ summary: 'Get next sequential voucher number for cash payment or voucher' })
  async getNextVoucher(
    @Query('companyId') companyId?: string,
    @Query('type') type?: string,
  ) {
    return this.service.getNextVoucherNumber(companyId, type || 'CASH_PAYMENT');
  }

  @Get('cash-payments-report')
  @ApiOperation({ summary: 'Cash Payments & Liability Audit Report with Head breakdown' })
  async getCashPaymentsReport(
    @Query('companyId') companyId?: string,
    @Query('fromDate') fromDate?: string,
    @Query('toDate') toDate?: string,
    @Query('head') head?: string,
    @Query('partyType') partyType?: string,
    @Query('search') search?: string,
  ) {
    return this.service.getCashPaymentsReport({
      companyId,
      fromDate,
      toDate,
      head,
      partyType,
      search,
    });
  }

  @Get('cash-bank-dashboard')
  @ApiOperation({ summary: 'Cash & Bank Dashboard metrics from authoritative transactions' })
  async getCashBankDashboard(@Query('companyId') companyId?: string) {
    return this.service.getCashBankDashboard(companyId);
  }

  @Get('collections-dashboard')
  @ApiOperation({ summary: 'Collections Dashboard across hierarchy and payment types' })
  async getCollectionsDashboard(
    @Query('companyId') companyId?: string,
    @Query('regionId') regionId?: string,
    @Query('zoneId') zoneId?: string,
    @Query('territoryId') territoryId?: string,
  ) {
    return this.service.getCollectionsDashboard({ companyId, regionId, zoneId, territoryId });
  }

  @Post('cash-receipt')
  @RequireAnyPermission('accounting:create', 'collection:create')
  @ApiOperation({ summary: 'Record Cash Receipt (Debit Cash 101000, Credit Contra Account)' })
  async createCashReceipt(@Body() dto: Omit<CreateFinancialTransactionDto, 'transactionType'>, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'post direct cash receipts');
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    const resolvedCompanyId = dto.companyId || req.user?.companyId || req.headers?.['x-company-id'];
    return this.service.createTransaction(
      orgId,
      { ...dto, companyId: resolvedCompanyId, transactionType: 'CASH_RECEIPT' },
      userId,
    );
  }

  @Post('cash-payment')
  @RequirePermissions('accounting:create')
  @ApiOperation({ summary: 'Record Cash Payment (Debit Contra Account, Credit Cash 101000)' })
  async createCashPayment(@Body() dto: Omit<CreateFinancialTransactionDto, 'transactionType'>, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'post cash payments');
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    const resolvedCompanyId = dto.companyId || req.user?.companyId || req.headers?.['x-company-id'];
    return this.service.createTransaction(
      orgId,
      { ...dto, companyId: resolvedCompanyId, transactionType: 'CASH_PAYMENT' },
      userId,
    );
  }

  @Post('bank-receipt')
  @RequireAnyPermission('accounting:create', 'collection:create')
  @ApiOperation({ summary: 'Record Bank Receipt (Debit Bank 102000, Credit Contra Account)' })
  async createBankReceipt(@Body() dto: Omit<CreateFinancialTransactionDto, 'transactionType'>, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'post direct bank receipts');
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    const resolvedCompanyId = dto.companyId || req.user?.companyId || req.headers?.['x-company-id'];
    return this.service.createTransaction(
      orgId,
      { ...dto, companyId: resolvedCompanyId, transactionType: 'BANK_RECEIPT' },
      userId,
    );
  }

  @Post('bank-payment')
  @RequirePermissions('accounting:create')
  @ApiOperation({ summary: 'Record Bank Payment (Debit Contra Account, Credit Bank 102000)' })
  async createBankPayment(@Body() dto: Omit<CreateFinancialTransactionDto, 'transactionType'>, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'post bank payments');
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    const resolvedCompanyId = dto.companyId || req.user?.companyId || req.headers?.['x-company-id'];
    return this.service.createTransaction(
      orgId,
      { ...dto, companyId: resolvedCompanyId, transactionType: 'BANK_PAYMENT' },
      userId,
    );
  }

  @Post('salary-payment')
  @RequireAnyPermission('accounting:create', 'employee_cost:create')
  @ApiOperation({ summary: 'Record Employee Salary Payment with GL Posting' })
  async createSalaryPayment(@Body() dto: any, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'post salary payments');
    const orgId = req.user?.organizationId || req.user?.orgId;
    const userId = req.user?.id;
    return this.service.createSalaryPayment(orgId, dto, userId);
  }

  @Get('salary-payments')
  @ApiOperation({ summary: 'List Employee Salary Payments' })
  async getSalaryPayments(
    @Query('companyId') companyId?: string,
    @Query('employeeId') employeeId?: string,
    @Query('salaryMonth') salaryMonth?: string,
  ) {
    return this.service.getSalaryPayments({ companyId, employeeId, salaryMonth });
  }

  @Delete(':id')
  @RequirePermissions('accounting:delete')
  @ApiOperation({ summary: 'Delete financial transaction, reverse GL entries, and restore party balances' })
  async deleteTransaction(@Param('id') id: string, @Req() req: any) {
    this.geoScope.assertFinancialMutationAllowed(req.user, 'delete financial transactions');
    const actor = req.user;
    return this.service.deleteTransaction(id, actor);
  }
}

