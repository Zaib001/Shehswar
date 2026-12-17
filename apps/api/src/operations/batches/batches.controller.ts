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
import { CurrentContext } from '../../core/decorators/current-context.decorator';
import { AuthUser, SecurityContext } from '@shehswar/types';
import { BatchesService, CreateBatchDto, UpdateBatchDto } from './batches.service';

@Controller('api/v1/batches')
@UseGuards(JwtAuthGuard)
export class BatchesController {
  constructor(private readonly batchesService: BatchesService) {}

  private resolveCompanyId(queryCompanyId?: string, ctx?: SecurityContext, user?: AuthUser): string | undefined {
    if (queryCompanyId && queryCompanyId !== 'ALL') return queryCompanyId;
    if (ctx?.companyId && ctx.companyId !== 'ALL') return ctx.companyId;
    return user?.companyId;
  }

  @Get('product/:productId')
  @RequireAnyPermission('finished_batch:view', 'finished_product:view')
  async getBatchesForProduct(
    @Param('productId') productId: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('warehouseId') warehouseId?: string,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(queryCompanyId, ctx, user);
    return this.batchesService.getBatchesForProduct(productId, effectiveCompanyId, warehouseId);
  }

  @Get(':id')
  @RequireAnyPermission('finished_batch:view', 'finished_product:view')
  async getBatchById(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
    @Query('companyId') queryCompanyId?: string,
  ) {
    const effectiveCompanyId = this.resolveCompanyId(queryCompanyId, ctx, user);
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

