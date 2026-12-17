/**
 * SHEHSWAR ONE360 — Geographical Area Accounts & 38-Report REST Controller
 *
 * Endpoints:
 * - GET /api/v1/area-reporting/catalog
 * - GET /api/v1/area-reporting/filters
 * - GET /api/v1/area-reporting/dashboard
 * - GET /api/v1/area-reporting/reports/:reportKey
 */
import { Controller, Get, Param, Query, Headers, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { AuthUser } from '@shehswar/types';
import { AreaReportingService } from './area-reporting.service';
import { AreaReportKey, UniversalReportFilter } from './area-reporting.types';

function parseCsvList(val?: string | string[]): string[] | undefined {
  if (!val) return undefined;
  const raw = Array.isArray(val) ? val : val.split(',');
  const cleaned = raw.map((s) => String(s).trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

function parseNumberList(val?: string | string[]): number[] | undefined {
  const list = parseCsvList(val);
  if (!list) return undefined;
  const nums = list.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0);
  return nums.length > 0 ? nums : undefined;
}

@Controller('api/v1/area-reporting')
@UseGuards(JwtAuthGuard)
export class AreaReportingController {
  constructor(private readonly reportingService: AreaReportingService) {}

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
    if (queryCompanyId && queryCompanyId.trim() !== '') return queryCompanyId.trim();
    if (headerCompanyId && headerCompanyId.trim() !== '') return headerCompanyId.trim();
    return user.companyId;
  }

  private parseFilter(q: Record<string, any>): UniversalReportFilter {
    return {
      companyId: q.companyId,
      financialYear: q.financialYear,
      fromDate: q.fromDate,
      toDate: q.toDate,
      province: q.province,
      regionIds: parseCsvList(q.regionIds || q.regionId),
      zoneIds: parseCsvList(q.zoneIds || q.zoneId),
      territoryIds: parseCsvList(q.territoryIds || q.territoryId),
      salesOfficerIds: parseCsvList(q.salesOfficerIds || q.officerId),
      dealerIds: parseCsvList(q.dealerIds || q.dealerId),
      schemes: parseCsvList(q.schemes || q.scheme),
      productIds: parseCsvList(q.productIds || q.productId),
      productCategories: parseCsvList(q.productCategories || q.category),
      packSizes: parseCsvList(q.packSizes || q.packSize),
      warehouseIds: parseCsvList(q.warehouseIds || q.warehouseId),
      paymentMethods: parseCsvList(q.paymentMethods || q.paymentMethod),
      bankAccountIds: parseCsvList(q.bankAccountIds || q.bankAccountId),
      statuses: parseCsvList(q.statuses || q.status),
      invoiceNumber: q.invoiceNumber,
      prNumber: q.prNumber,
      prNumberFrom: q.prNumberFrom,
      prNumberTo: q.prNumberTo,
      agingBuckets: parseNumberList(q.agingBuckets),
      search: q.search,
      sortBy: q.sortBy,
      sortDir: q.sortDir === 'asc' ? 'asc' : q.sortDir === 'desc' ? 'desc' : undefined,
      page: q.page ? Number(q.page) : undefined,
      pageSize: q.pageSize ? Number(q.pageSize) : undefined,
      exportAll: q.exportAll === 'true' || q.exportAll === true,
    };
  }

  @Get('catalog')
  getCatalog() {
    return this.reportingService.getCatalog();
  }

  @Get('filters')
  async getFilterOptions(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, any>,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, query.companyId, headerCompanyId);
    const filter = this.parseFilter(query);
    return this.reportingService.getFilterOptions(user, companyId, filter);
  }

  @Get('dashboard')
  async getDashboard(
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, any>,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, query.companyId, headerCompanyId);
    const filter = this.parseFilter(query);
    return this.reportingService.getAreaDashboard(user, companyId, filter);
  }

  @Get('reports/:reportKey')
  async runReport(
    @Param('reportKey') reportKey: AreaReportKey,
    @CurrentUser() user: AuthUser,
    @Query() query: Record<string, any>,
    @Headers('x-company-id') headerCompanyId?: string,
  ) {
    const companyId = this.resolveCompanyId(user, query.companyId, headerCompanyId);
    const filter = this.parseFilter(query);
    return this.reportingService.runReport(user, companyId, reportKey, filter);
  }
}
