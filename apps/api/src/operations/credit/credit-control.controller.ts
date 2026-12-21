/**
 * SHEHSWAR ONE360 - Credit Control Controller
 */
import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { AuthUser, CreditLevel } from '@shehswar/types';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import {
  CreditControlService,
  CreditCheckInput,
  SetCreditLimitDto,
  CreateCreditOverrideDto,
} from './credit-control.service';

@Controller('api/v1/credit')
@UseGuards(JwtAuthGuard)
export class CreditControlController {
  constructor(
    private readonly creditService: CreditControlService,
    private readonly geoScope: GeoScopeService,
  ) {}

  @Post('check')
  async checkCredit(
    @Body() body: CreditCheckInput,
    @CurrentUser() user: AuthUser,
  ) {
    const companyId = body.companyId || user.companyId;
    if (body.dealerId) {
      await this.geoScope.assertDealerAccess(user, companyId, body.dealerId);
    }
    return this.creditService.checkCredit({
      ...body,
      companyId,
    });
  }

  @Get('dashboard')
  async getDashboard(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.creditService.getCreditDashboard(targetCompanyId);
  }

  @Get('limits')
  async getLimits(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('level') level?: CreditLevel,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.creditService.getCreditLimits(targetCompanyId, level);
  }

  @Post('limits')
  @RequireAnyPermission('credit_control:create', 'dealer:modify_credit_limit')
  async setLimit(
    @Body() dto: SetCreditLimitDto,
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'modifying credit limits');
    return this.creditService.setCreditLimit(dto, user);
  }

  @Get('overrides')
  async getOverrides(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('status') status?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    const rows = await this.creditService.getOverrideRequests(targetCompanyId, status);
    const scope = await this.geoScope.resolveScope(user, targetCompanyId);
    if (scope.isCompanyWide || !Array.isArray(rows)) return rows;
    return rows.filter((r: any) => {
      if (r.requestedById === user.id) return true;
      if (r.level === 'DEALER' && scope.allowedDealerIds?.includes(r.entityId)) return true;
      if (r.level === 'SALES_OFFICER' && scope.allowedOfficerIds?.includes(r.entityId)) return true;
      if (r.level === 'TERRITORY' && scope.allowedTerritoryIds?.includes(r.entityId)) return true;
      if (r.level === 'ZONE' && scope.allowedZoneIds?.includes(r.entityId)) return true;
      if (r.level === 'REGION' && scope.allowedRegionIds?.includes(r.entityId)) return true;
      return false;
    });
  }

  @Post('overrides')
  @RequireAnyPermission('credit_control:create', 'sales_order:create')
  async createOverride(
    @Body() dto: CreateCreditOverrideDto,
    @CurrentUser() user: AuthUser,
  ) {
    if (dto.level === 'DEALER' && dto.entityId) {
      await this.geoScope.assertDealerAccess(user, (dto as any).companyId || user.companyId, dto.entityId);
    }
    return this.creditService.createOverrideRequest(dto, user);
  }

  @Patch('overrides/:id/approve')
  @RequireAnyPermission('credit_control:approve', 'dealer:approve_credit_override')
  async approveOverride(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'approving credit override requests');
    return this.creditService.approveOverrideRequest(id, user);
  }

  @Patch('overrides/:id/reject')
  @RequireAnyPermission('credit_control:approve', 'dealer:approve_credit_override')
  async rejectOverride(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'rejecting credit override requests');
    return this.creditService.rejectOverrideRequest(id, reason || 'Rejected by management', user);
  }

  @Get('targets')
  async getTargets(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    const rows = await this.creditService.getSalesTargets(
      targetCompanyId,
      year ? parseInt(year, 10) : undefined,
      month ? parseInt(month, 10) : undefined,
    );
    const scope = await this.geoScope.resolveScope(user, targetCompanyId);
    if (scope.isCompanyWide || !Array.isArray(rows)) return rows;
    return rows.filter((t: any) => {
      if (t.salesOfficerId && scope.allowedOfficerIds?.includes(t.salesOfficerId)) return true;
      if (t.territoryId && scope.allowedTerritoryIds?.includes(t.territoryId)) return true;
      if (t.zoneId && scope.allowedZoneIds?.includes(t.zoneId)) return true;
      if (t.regionId && scope.allowedRegionIds?.includes(t.regionId)) return true;
      return false;
    });
  }

  @Get('percentage-report')
  async getPercentageReport(
    @CurrentUser() user: AuthUser,
    @Query('companyId') companyId?: string,
    @Query('regionId') regionId?: string,
    @Query('zoneId') zoneId?: string,
    @Query('territoryId') territoryId?: string,
    @Query('salesOfficerId') salesOfficerId?: string,
    @Query('dealerId') dealerId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const targetCompanyId = companyId || user.companyId;
    return this.creditService.getPercentageCreditReport({
      companyId: targetCompanyId,
      regionId,
      zoneId,
      territoryId,
      salesOfficerId,
      dealerId,
      startDate,
      endDate,
    });
  }
}

