/**
 * SHEHSWAR ONE360 - Market Performance Controller
 *
 * REST Endpoints:
 * - GET /api/v1/market-performance/group
 * - GET /api/v1/market-performance/region/:regionId
 * - GET /api/v1/market-performance/zone/:zoneId
 * - GET /api/v1/market-performance/territory/:territoryId
 * - GET /api/v1/market-performance/officer/:officerId
 * - GET /api/v1/market-performance/dealer/:dealerId
 */
import {
  Controller,
  Get,
  Param,
  Query,
  Headers,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { AuthUser } from '@shehswar/types';
import { MarketPerformanceService, PerformanceFilter } from './market-performance.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';

@Controller('api/v1/market-performance')
@UseGuards(JwtAuthGuard)
export class MarketPerformanceController {
  constructor(
    private readonly performanceService: MarketPerformanceService,
    private readonly geoScope: GeoScopeService,
  ) {}

  private resolveCompanyId(user: AuthUser, queryCompanyId?: string, headerCompanyId?: string): string {
    const canSwitchCompany = Boolean(
      user?.isSuperAdmin ||
      user?.roles?.includes('ROLE_SUPER_ADMIN') ||
      user?.permissions?.includes('company:cross_company_view') ||
      (user as any)?.company?.isParent,
    );

    if (!canSwitchCompany) {
      return user.companyId;
    }

    if (queryCompanyId && queryCompanyId.trim() !== '') {
      return queryCompanyId.trim();
    }
    if (headerCompanyId && headerCompanyId.trim() !== '') {
      return headerCompanyId.trim();
    }
    return user.companyId;
  }

  @Get('group')
  async getGroupPerformance(
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    return this.performanceService.getGroupPerformance(companyId, filter);
  }

  @Get('scheme-ledger')
  async getSchemeWiseLedger(
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    return this.performanceService.getSchemeWiseLedger(companyId, filter);
  }

  @Get('region/:regionId')
  async getRegionPerformance(
    @Param('regionId') regionId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    await this.geoScope.assertRegionAccess(user, companyId, regionId);
    return this.performanceService.getRegionPerformance(companyId, regionId, filter);
  }

  @Get('zone/:zoneId')
  async getZonePerformance(
    @Param('zoneId') zoneId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    await this.geoScope.assertZoneAccess(user, companyId, zoneId);
    return this.performanceService.getZonePerformance(companyId, zoneId, filter);
  }

  @Get('territory/:territoryId')
  async getTerritoryPerformance(
    @Param('territoryId') territoryId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    await this.geoScope.assertTerritoryAccess(user, companyId, territoryId);
    return this.performanceService.getTerritoryPerformance(companyId, territoryId, filter);
  }

  @Get('officer/:officerId')
  async getOfficerPerformance(
    @Param('officerId') officerId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    await this.geoScope.assertOfficerAccess(user, companyId, officerId);
    return this.performanceService.getOfficerPerformance(companyId, officerId, filter);
  }

  @Get('dealer/:dealerId')
  async getDealerCard(
    @Param('dealerId') dealerId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    await this.geoScope.assertDealerAccess(user, companyId, dealerId);
    return this.performanceService.getDealerCard(companyId, dealerId, filter);
  }

  @Get('area-manager/:managerId')
  async getAreaManagerPerformance(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    return this.performanceService.getAreaManagerPerformance(companyId, managerId, filter);
  }

  @Get('business-manager/:managerId')
  async getBusinessManagerPerformance(
    @Param('managerId') managerId: string,
    @CurrentUser() user: AuthUser,
    @Query() filter: PerformanceFilter,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, filter.companyId, headerCompanyId);
    return this.performanceService.getBusinessManagerPerformance(companyId, managerId, filter);
  }
}
