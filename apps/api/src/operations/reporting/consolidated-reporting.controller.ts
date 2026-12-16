/**
 * SHEHSWAR ONE360 - Consolidated & Hierarchical Reporting Controller
 * Enforces strict company isolation: only authorized Group / Parent users may view
 * multi-company consolidated group reports or switch company scopes.
 */
import {
  Controller,
  Get,
  Param,
  Query,
  Headers,
  UseGuards,
  ForbiddenException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { AuthUser } from '@shehswar/types';
import { ConsolidatedReportingService, ReportFilter } from './consolidated-reporting.service';

@Controller('api/v1/reporting')
@UseGuards(JwtAuthGuard)
export class ConsolidatedReportingController {
  constructor(private readonly reportingService: ConsolidatedReportingService) {}

  private canViewGroup(user: AuthUser): boolean {
    return Boolean(
      user?.isSuperAdmin ||
      user?.roles?.includes('ROLE_SUPER_ADMIN') ||
      user?.permissions?.includes('company:cross_company_view') ||
      (user as any)?.company?.isParent,
    );
  }

  private resolveTargetCompany(user: AuthUser, explicitCompanyId?: string, headerCompanyId?: string): string {
    if (!this.canViewGroup(user)) {
      return user.companyId;
    }
    if (explicitCompanyId && explicitCompanyId.trim() !== '' && explicitCompanyId.toLowerCase() !== 'all') {
      return explicitCompanyId.trim();
    }
    if (headerCompanyId && headerCompanyId.trim() !== '' && headerCompanyId.toLowerCase() !== 'all') {
      return headerCompanyId.trim();
    }
    return user.companyId;
  }

  @Get('group')
  async getGroupReport(
    @CurrentUser() user: AuthUser,
    @Query('year') year?: number,
    @Query('month') month?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const filter: ReportFilter = {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      startDate,
      endDate,
    };

    // Child company users are strictly isolated to their own company
    if (!this.canViewGroup(user)) {
      const ownReport = await this.reportingService.getCompanyConsolidatedReport(user.companyId, filter);
      return {
        period: {
          year: filter.year || new Date().getFullYear(),
          month: filter.month || new Date().getMonth() + 1,
        },
        ...ownReport.summary,
        summary: ownReport.summary,
        groupSummary: ownReport.summary,
        companies: [
          {
            ...ownReport,
            id: ownReport.company.id,
            name: ownReport.company.name,
            code: ownReport.company.code,
            target: ownReport.summary.salesTarget,
            sales: ownReport.summary.totalSales,
            collections: ownReport.summary.totalCollections,
            totalCollection: ownReport.summary.totalCollections,
            outstanding: ownReport.summary.totalOutstanding,
            creditLimit: ownReport.summary.totalCreditLimit,
            availableCredit: ownReport.summary.availableCredit,
            collectionPercent: ownReport.summary.collectionPercent,
          },
        ],
      };
    }

    // If a parent user explicitly selected a child company in header and isn't requesting ALL, still return group when calling /group
    void headerCompanyId;
    return this.reportingService.getGroupConsolidatedReport(filter);
  }

  @Get('company/:companyId')
  async getCompanyReport(
    @CurrentUser() user: AuthUser,
    @Param('companyId') companyId: string,
    @Query('year') year?: number,
    @Query('month') month?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    if (!this.canViewGroup(user) && companyId !== user.companyId) {
      throw new ForbiddenException('Access denied: company isolation enforced');
    }
    const filter: ReportFilter = {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      startDate,
      endDate,
    };
    return this.reportingService.getCompanyConsolidatedReport(companyId, filter);
  }

  @Get('region/:regionId')
  async getRegionReport(
    @CurrentUser() user: AuthUser,
    @Param('regionId') regionId: string,
    @Query('companyId') companyId?: string,
    @Query('year') year?: number,
    @Query('month') month?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const targetCompanyId = this.resolveTargetCompany(user, companyId, headerCompanyId);
    const filter: ReportFilter = {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      startDate,
      endDate,
    };
    return this.reportingService.getRegionReport(regionId, targetCompanyId, filter);
  }

  @Get('zone/:zoneId')
  async getZoneReport(
    @CurrentUser() user: AuthUser,
    @Param('zoneId') zoneId: string,
    @Query('companyId') companyId?: string,
    @Query('year') year?: number,
    @Query('month') month?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const targetCompanyId = this.resolveTargetCompany(user, companyId, headerCompanyId);
    const filter: ReportFilter = {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      startDate,
      endDate,
    };
    return this.reportingService.getZoneReport(zoneId, targetCompanyId, filter);
  }

  @Get('territory/:territoryId')
  async getTerritoryReport(
    @CurrentUser() user: AuthUser,
    @Param('territoryId') territoryId: string,
    @Query('companyId') companyId?: string,
    @Query('year') year?: number,
    @Query('month') month?: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const targetCompanyId = this.resolveTargetCompany(user, companyId, headerCompanyId);
    const filter: ReportFilter = {
      year: year ? Number(year) : undefined,
      month: month ? Number(month) : undefined,
      startDate,
      endDate,
    };
    return this.reportingService.getTerritoryReport(territoryId, targetCompanyId, filter);
  }
}
