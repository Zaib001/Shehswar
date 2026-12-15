/**
 * SHEHSWAR ONE360 - Finance & Accounting Controller
 */
import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RbacGuard } from '../../core/guards/rbac.guard';
import { RequirePermissions } from '../../core/decorators/require-permissions.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { AuthUser } from '@shehswar/types';
import { FinanceService, CreateExpenseDto } from './finance.service';

@Controller('api/v1/finance')
@UseGuards(JwtAuthGuard, RbacGuard)
@RequirePermissions('accounting:view')
export class FinanceController {
  constructor(private readonly financeService: FinanceService) {}

  @Get('accounts')
  async getAccounts(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.financeService.getAccounts(targetCompanyId, user.organizationId);
  }

  @Get('accounts/verify')
  async verifyAccounts(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('codes') codes?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    const requiredCodes = codes
      ? codes.split(',').map((c) => c.trim()).filter(Boolean)
      : undefined;
    return this.financeService.verifyChartOfAccounts(
      user.organizationId,
      targetCompanyId,
      requiredCodes,
    );
  }

  @Post('accounts/initialize')
  @RequirePermissions('accounting:create')
  async initializeAccounts(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      companyId?: string;
      dryRun?: boolean;
      codes?: string[];
      useCompanyPrefixOnConflict?: boolean;
    },
  ) {
    const targetCompanyId = body?.companyId || user.companyId;
    return this.financeService.initializeChartOfAccounts(
      user.organizationId,
      targetCompanyId,
      {
        dryRun: body?.dryRun,
        codes: body?.codes,
        useCompanyPrefixOnConflict: body?.useCompanyPrefixOnConflict,
      },
    );
  }

  @Get('balance-sheet')
  async getBalanceSheet(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('asOfDate') asOfDate?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.financeService.getBalanceSheet(targetCompanyId, asOfDate);
  }

  @Get('profit-loss')
  async getProfitLoss(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.financeService.getProfitLoss(targetCompanyId, startDate, endDate);
  }

  @Get('general-ledger')
  async getGeneralLedger(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('accountCode') accountCode?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('limit') limit?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.financeService.getGeneralLedger(targetCompanyId, {
      accountCode,
      startDate,
      endDate,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  @Get('expenses')
  async getExpenses(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('category') category?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('limit') limit?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.financeService.getExpenses(targetCompanyId, {
      category,
      startDate,
      endDate,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  @Post('expenses')
  async createExpense(
    @Body() dto: CreateExpenseDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.financeService.createExpense(dto, user);
  }
}
