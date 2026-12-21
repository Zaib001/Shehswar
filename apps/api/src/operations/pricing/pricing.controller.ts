/**
 * SHEHSWAR ONE360 - Dynamic Rate Lists & Commercial Schemes API Controller
 *
 * REST Endpoints:
 * - GET    /api/v1/pricing/rate-lists
 * - GET    /api/v1/pricing/rate-lists/:id
 * - POST   /api/v1/pricing/rate-lists
 * - PUT    /api/v1/pricing/rate-lists/:id
 * - POST   /api/v1/pricing/rate-lists/:id/versions
 * - POST   /api/v1/pricing/rate-lists/:id/duplicate
 * - DELETE /api/v1/pricing/rate-lists/:id
 * - GET    /api/v1/pricing/active-products
 * - GET    /api/v1/pricing/schemes
 * - GET    /api/v1/pricing/schemes/:id
 * - POST   /api/v1/pricing/schemes
 * - PUT    /api/v1/pricing/schemes/:id
 * - GET    /api/v1/pricing/authority-limits
 * - PUT    /api/v1/pricing/authority-limits
 * - POST   /api/v1/pricing/resolve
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
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequirePermissions } from '../../core/decorators/require-permissions.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { CurrentContext } from '../../core/decorators/current-context.decorator';
import {
  AuthUser,
  SecurityContext,
  CreateRateListDto,
  UpdateRateListDto,
  CreateRateListVersionDto,
  CreatePricingSchemeDto,
  UpdatePricingSchemeDto,
  UpdatePricingAuthorityLimitDto,
  ResolvePriceDto,
} from '@shehswar/types';
import { PricingService, UpsertRateListDto } from './pricing.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';

@Controller('api/v1/pricing')
@UseGuards(JwtAuthGuard)
export class PricingController {
  constructor(
    private readonly pricingService: PricingService,
    private readonly geoScope: GeoScopeService,
  ) {}

  // ==========================================
  // RATE LISTS
  // ==========================================

  @Get('rate-lists')
  async getRateLists(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('category') category?: string,
    @Query('status') status?: string,
    @Query('isMobileVisible') isMobileVisible?: string,
    @Query('companyId') queryCompanyId?: string,
    // legacy query support
    @Query('finishedProductId') finishedProductId?: string,
    @Query('phase') phase?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    if (finishedProductId || phase) {
      return this.pricingService.getLegacyRateLists(effectiveCompanyId, { finishedProductId, phase });
    }
    return this.pricingService.getRateLists(effectiveCompanyId, {
      category,
      status,
      isMobileVisible: isMobileVisible !== undefined ? isMobileVisible === 'true' : undefined,
    });
  }

  @Get('rate-lists/:id')
  async getRateListById(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getRateListById(id, effectiveCompanyId);
  }

  @Post('rate-lists')
  @RequirePermissions('sales_order:modify_price')
  async createRateList(
    @Body() dto: CreateRateListDto | UpsertRateListDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'creating rate lists or overriding pricing');
    const targetCompanyId = (dto as any).companyId || queryCompanyId || ctx?.companyId || user.companyId;
    // If legacy UpsertRateListDto was passed
    if ('finishedProductId' in dto && 'phase' in dto) {
      return this.pricingService.upsertLegacyRateList(dto as UpsertRateListDto, user);
    }
    return this.pricingService.createRateList(dto as CreateRateListDto, user, targetCompanyId);
  }

  @Put('rate-lists/:id')
  @RequirePermissions('sales_order:modify_price')
  async updateRateList(
    @Param('id') id: string,
    @Body() dto: UpdateRateListDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'updating rate lists or overriding pricing');
    const effectiveCompanyId = (dto as any).companyId || queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.updateRateList(id, dto, user, effectiveCompanyId);
  }

  @Post('rate-lists/:id/versions')
  @RequirePermissions('sales_order:modify_price')
  async createRateListVersion(
    @Param('id') id: string,
    @Body() dto: CreateRateListVersionDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'creating rate list versions');
    const effectiveCompanyId = (dto as any).companyId || queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.createRateListVersion({ ...dto, rateListId: id, companyId: effectiveCompanyId }, user);
  }

  @Post('rate-lists/:id/duplicate')
  @RequirePermissions('sales_order:modify_price')
  async duplicateRateList(
    @Param('id') id: string,
    @Body() body: { newCode: string; newName: string },
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'duplicating rate lists');
    return this.pricingService.duplicateRateList(id, body.newCode, body.newName, user);
  }

  @Delete('rate-lists/:id')
  @RequirePermissions('sales_order:delete')
  async archiveRateList(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'archiving rate lists');
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.archiveRateList(id, user, effectiveCompanyId);
  }

  @Post('rate-lists/:id/add-products')
  @RequirePermissions('sales_order:modify_price')
  async addNewProductsToRateList(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'modifying rate list products');
    const effectiveCompanyId = body?.companyId || queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.addNewProductsToRateList(id, body || {}, user, effectiveCompanyId);
  }

  @Get('rate-lists/:id/pdf')
  async getRateListPdfHtml(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    const html = await this.pricingService.generateRateListPdfHtml(id, effectiveCompanyId);
    return { html };
  }

  // ==========================================
  // ACTIVE FINISHED PRODUCTS LOADER (REQUIREMENT 8)
  // ==========================================

  @Get('active-products')
  async getActiveProducts(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getActiveFinishedProductsForRateList(effectiveCompanyId);
  }

  // ==========================================
  // SCHEME TYPES (REQUIREMENTS 2, 4, 25)
  // ==========================================

  @Get('scheme-types')
  async getSchemeTypes(@CurrentUser() user: AuthUser) {
    return this.pricingService.getSchemeTypes(user.organizationId, user.companyId);
  }

  @Post('scheme-types')
  @RequirePermissions('sales_order:modify_price')
  async createSchemeType(
    @Body() body: { code: string; name: string; defaultShortCode?: string; description?: string; status?: string },
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'creating scheme types');
    return this.pricingService.createSchemeType(body, user);
  }

  // ==========================================
  // SCHEME PAYMENT TYPES (REQUIREMENTS 15 - 18)
  // ==========================================

  @Get('payment-types')
  async getSchemePaymentTypes(@CurrentUser() user: AuthUser) {
    return this.pricingService.getSchemePaymentTypes(user.organizationId, user.companyId);
  }

  @Post('payment-types')
  @RequirePermissions('sales_order:modify_price')
  async createSchemePaymentType(
    @Body() body: { code: string; name: string; description?: string; status?: string },
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'creating scheme payment types');
    return this.pricingService.createSchemePaymentType(body, user);
  }

  // ==========================================
  // PRICING SCHEMES (REQUIREMENTS 1, 3, 5, 7, 12, 14)
  // ==========================================

  @Get('schemes')
  async getPricingSchemes(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('schemeType') schemeType?: string,
    @Query('status') status?: string,
    @Query('isMobileVisible') isMobileVisible?: string,
    @Query('paymentTerm') paymentTerm?: string,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getPricingSchemes(effectiveCompanyId, {
      schemeType,
      status,
      isMobileVisible: isMobileVisible !== undefined ? isMobileVisible === 'true' : undefined,
      paymentTerm,
    });
  }

  @Get('schemes/active')
  async getActiveSchemes(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getActiveSchemes(effectiveCompanyId);
  }

  @Get('schemes/:id/products')
  async getSchemeRateListProducts(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getRateListProductsForScheme(id, effectiveCompanyId);
  }

  @Get('schemes/:id')
  async getPricingSchemeById(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getPricingSchemeById(id, effectiveCompanyId);
  }

  @Post('schemes')
  @RequirePermissions('sales_order:modify_price')
  async createPricingScheme(
    @Body() dto: CreatePricingSchemeDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
  ) {
    this.geoScope.assertAdminOnly(user, 'creating commercial pricing schemes');
    const targetCompanyId = dto.companyId || ctx?.companyId || user.companyId;
    return this.pricingService.createPricingScheme(dto, user, targetCompanyId);
  }

  @Post('schemes/:id/add-product')
  @RequirePermissions('sales_order:modify_price')
  async addProductToScheme(
    @Param('id') id: string,
    @Body()
    body: {
      finishedProductId: string;
      baseRate?: number;
      discountPercent?: number;
      schemeRate?: number;
      rateType?: string;
      rateListId?: string;
      companyId?: string;
    },
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'modifying pricing scheme products');
    const targetCompanyId = body?.companyId || queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.addProductToScheme(id, body, user, targetCompanyId);
  }

  @Put('schemes/:id')
  @RequirePermissions('sales_order:modify_price')
  async updatePricingScheme(
    @Param('id') id: string,
    @Body() dto: UpdatePricingSchemeDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    this.geoScope.assertAdminOnly(user, 'updating commercial pricing schemes');
    const targetCompanyId = (dto as any).companyId || queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.updatePricingScheme(id, dto, user, targetCompanyId);
  }

  @Delete('schemes/:id')
  @RequirePermissions('sales_order:delete')
  async deletePricingScheme(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'deleting pricing schemes');
    return this.pricingService.deletePricingScheme(id, user);
  }

  // ==========================================
  // PRICING AUTHORITY LIMITS
  // ==========================================

  @Get('authority-limits')
  async getAuthorityLimits(
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || ctx?.companyId || user.companyId;
    return this.pricingService.getAuthorityLimits(user.organizationId, effectiveCompanyId);
  }

  @Put('authority-limits')
  @RequirePermissions('sales_order:modify_price')
  async updateAuthorityLimit(
    @Body() dto: UpdatePricingAuthorityLimitDto,
    @CurrentUser() user: AuthUser,
  ) {
    this.geoScope.assertAdminOnly(user, 'updating pricing authority limits');
    return this.pricingService.updateAuthorityLimit(dto, user);
  }

  // ==========================================
  // PRICE RESOLUTION ENGINE (LIVE PREVIEW & CALCULATION)
  // ==========================================

  @Post('resolve')
  async resolvePrice(
    @Body() dto: ResolvePriceDto,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const isAllView =
      dto.companyId === 'ALL' ||
      dto.companyId === 'all' ||
      ctx?.companyId === 'ALL' ||
      ctx?.companyId === 'all';
    const effectiveCompanyId =
      (dto.companyId && dto.companyId !== 'ALL' && dto.companyId !== 'all' ? dto.companyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' && ctx.companyId !== 'all' ? ctx.companyId : undefined) ||
      (isAllView ? undefined : user.companyId);
    return this.pricingService.resolvePrice({ ...dto, companyId: effectiveCompanyId }, user);
  }
}
