/**
 * SHEHSWAR ONE360 - Product Batch Number API Controller
 */
import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { RequirePermissions, RequireAnyPermission } from '../../core/decorators/require-permissions.decorator';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { AuthUser } from '@shehswar/types';
import { BatchesService, CreateBatchDto, UpdateBatchDto } from './batches.service';

@Controller('api/v1/batches')
@UseGuards(JwtAuthGuard)
export class BatchesController {
  constructor(private readonly batchesService: BatchesService) {}

  @Get('product/:productId')
  @RequireAnyPermission('finished_batch:view', 'finished_product:view')
  async getBatchesForProduct(
    @Param('productId') productId: string,
    @CurrentUser() user: AuthUser,
    @Query('warehouseId') warehouseId?: string,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || user.companyId;
    return this.batchesService.getBatchesForProduct(productId, effectiveCompanyId, warehouseId);
  }

  @Get(':id')
  @RequireAnyPermission('finished_batch:view', 'finished_product:view')
  async getBatchById(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = queryCompanyId || user.companyId;
    return this.batchesService.getBatchById(id, effectiveCompanyId);
  }

  @Post()
  @RequirePermissions('finished_batch:create')
  async createBatch(
    @Body() dto: CreateBatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.batchesService.createBatch(dto, user);
  }

  @Patch(':id')
  @RequirePermissions('finished_batch:edit')
  async updateBatch(
    @Param('id') id: string,
    @Body() dto: UpdateBatchDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.batchesService.updateBatch(id, dto, user);
  }

  @Patch(':id/set-active')
  @RequirePermissions('finished_batch:edit')
  async setActiveBatch(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.batchesService.setActiveBatch(id, user);
  }

  @Delete(':id')
  @RequirePermissions('finished_batch:delete')
  async deleteBatch(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.batchesService.deleteBatch(id, user);
  }
}

