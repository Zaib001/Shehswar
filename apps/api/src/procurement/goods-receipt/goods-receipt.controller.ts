/**
 * SHEHSWAR ONE360 - Goods Receipt Note Controller
 */
import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
} from '@nestjs/common';
import { GoodsReceiptService } from './goods-receipt.service';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { RequirePermissions, RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import { CurrentContext } from '../../core/decorators/current-context.decorator';
import {
  AuthUser,
  CreateGoodsReceiptNoteDto,
  GoodsReceiptFilterDto,
  UpdateQcStatusDto,
  GoodsReceiptStatus,
  QcStatus,
  SecurityContext,
} from '@shehswar/types';

@Controller('api/v1/procurement/goods-receipts')
export class GoodsReceiptController {
  constructor(private readonly grnService: GoodsReceiptService) {}

  @Get()
  @RequireAnyPermission('goods_receipt:view', 'qc_inspection:view', 'purchase_order:view')
  async getGoodsReceipts(
    @Query('organizationId') organizationId?: string,
    @Query('companyId') companyId?: string,
    @Query('poId') poId?: string,
    @Query('vendorId') vendorId?: string,
    @Query('warehouseId') warehouseId?: string,
    @Query('status') status?: GoodsReceiptStatus,
    @Query('qcStatus') qcStatus?: QcStatus,
    @Query('search') search?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @CurrentUser() user?: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const isSuperAdmin = user?.isSuperAdmin === true;
    const effectiveCompanyId = isSuperAdmin
      ? (companyId === 'ALL' ? undefined : (companyId || ctx?.companyId))
      : (user?.companyId || ctx?.companyId);

    const filter: GoodsReceiptFilterDto = {
      organizationId,
      companyId: effectiveCompanyId,
      poId,
      vendorId,
      warehouseId,
      status,
      qcStatus,
      search,
      page,
      limit,
    };
    return this.grnService.findAllGoodsReceipts(filter);
  }

  @Get(':id')
  @RequireAnyPermission('goods_receipt:view', 'qc_inspection:view', 'purchase_order:view')
  async getGoodsReceipt(@Param('id') id: string) {
    return this.grnService.findGoodsReceiptById(id);
  }

  @Post()
  @RequirePermissions('goods_receipt:create')
  async createGoodsReceipt(
    @Body() dto: CreateGoodsReceiptNoteDto,
    @CurrentUser() user?: AuthUser,
  ) {
    try {
      return await this.grnService.createGoodsReceipt(dto, user);
    } catch (err: any) {
      console.error('GRN_CONTROLLER_ERR:', err.message, err.stack);
      throw err;
    }
  }

  @Post(':id/qc-inspection')
  @RequireAnyPermission('qc_inspection:create', 'qc_inspection:edit', 'goods_receipt:edit')
  async updateQcInspection(
    @Param('id') id: string,
    @Body() dto: Omit<UpdateQcStatusDto, 'grnId'>,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.grnService.updateQcInspection({ ...dto, grnId: id }, user);
  }
}
