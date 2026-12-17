/**
 * SHEHSWAR ONE360 - Product Batch Number Management Service
 *
 * Implements:
 * 1. Finished Product -> Batch Number -> Manufacturing/Expiry Data
 * 2. Manual Batch Number entry and editing (no fake or auto-invented batches)
 * 3. Multiple batches per finished product with active batch switching
 * 4. Expiry validation (flags expired batches and prevents invoicing)
 * 5. Real database persistence and stock tracking against batches
 * 6. Batch uniqueness per finished product
 * 7. Multi-tenant company hierarchy: child companies can view & manage batches
 *    for products manufactured by parent company or assigned to them.
 */
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthUser } from '@shehswar/types';
import { v7 as uuidv7 } from 'uuid';

export interface CreateBatchDto {
  finishedProductId: string;
  batchNumber: string;
  manufacturingDate: string | Date;
  expiryDate?: string | Date | null;
  initialQuantity?: number;
  availableQuantity?: number;
  isActive?: boolean;
  notes?: string;
}

export interface UpdateBatchDto {
  batchNumber?: string;
  manufacturingDate?: string | Date;
  expiryDate?: string | Date | null;
  availableQuantity?: number;
  isActive?: boolean;
  status?: string;
  notes?: string;
}

@Injectable()
export class BatchesService {
  constructor(private readonly prisma: PrismaService) { }

  /**
   * Helper to resolve all valid company IDs for the current company context
   * (e.g. parent company sees parent + child companies; child company sees child + parent company)
   */
  private async resolveAllowedCompanyIds(companyId?: string): Promise<string[]> {
    if (!companyId || companyId === 'ALL') return [];
    try {
      const comp = await this.prisma.company.findUnique({
        where: { id: companyId },
        include: { childCompanies: { select: { id: true } } },
      });
      if (!comp) return [companyId];

      const ids = [comp.id];
      if (comp.isParent && comp.childCompanies && comp.childCompanies.length > 0) {
        ids.push(...comp.childCompanies.map((c) => c.id));
      }
      if (comp.parentCompanyId) {
        ids.push(comp.parentCompanyId);
      }
      return Array.from(new Set(ids));
    } catch {
      return [companyId];
    }
  }

  /**
   * Retrieve all batches for a specific finished product
   */
  async getBatchesForProduct(finishedProductId: string, companyId?: string, warehouseId?: string) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);

    const product = await this.prisma.finishedProduct.findFirst({
      where: {
        id: finishedProductId,
        ...(allowedCompanyIds.length > 0
          ? {
            OR: [
              { companyId: { in: allowedCompanyIds } },
              { id: finishedProductId },
            ],
          }
          : {}),
      },
      select: {
        id: true,
        companyId: true,
        organizationId: true,
        productCode: true,
        productName: true,
        mType: true,
        packingQuantity: true,
        packingUnit: true,
        packSize: { select: { name: true } },
      },
    });

    if (!product) {
      throw new NotFoundException(`Finished product '${finishedProductId}' not found`);
    }

    let warehouseStockQty: number | null = null;
    let warehouseReservedQty = 0;
    if (warehouseId) {
      const [stock, openOrderAgg] = await Promise.all([
        this.prisma.warehouseStock.findFirst({
          where: {
            warehouseId,
            finishedProductId,
            itemType: 'FINISHED_PRODUCT',
            ...(companyId && companyId !== 'ALL' ? { companyId } : {}),
          },
        }),
        this.prisma.salesOrderItem.aggregate({
          where: {
            finishedProductId,
            salesOrder: {
              warehouseId,
              ...(companyId && companyId !== 'ALL' ? { companyId } : {}),
              status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
              salesInvoices: { none: { postingStatus: 'POSTED' } },
            },
          },
          _sum: { quantity: true },
        }),
      ]);
      warehouseStockQty = stock ? Number(stock.quantityOnHand) : 0;
      warehouseReservedQty = Number(openOrderAgg?._sum?.quantity || 0);
    }

    const effectiveWarehouseAvailable =
      warehouseStockQty !== null ? Math.max(0, warehouseStockQty - warehouseReservedQty) : null;

    // Retrieve real database batches for this finished product & active company
    // (Never fabricate fake batches or hardcoded 200 stock!)
    const batchCompanyFilter =
      companyId && companyId !== 'ALL'
        ? { companyId }
        : allowedCompanyIds.length > 0
          ? { companyId: { in: allowedCompanyIds } }
          : {};

    let batches = await this.prisma.productBatch.findMany({
      where: {
        finishedProductId,
        ...batchCompanyFilter,
      },
      orderBy: [{ isActive: 'desc' }, { expiryDate: 'asc' }, { manufacturingDate: 'desc' }],
    });

    // If active child company has no company-specific batch rows yet, allow batches registered on
    // the product's owning company (stock availability remains strictly capped by active company warehouseStock!).
    if (batches.length === 0 && product.companyId && companyId && product.companyId !== companyId) {
      batches = await this.prisma.productBatch.findMany({
        where: {
          finishedProductId,
          companyId: product.companyId,
        },
        orderBy: [{ isActive: 'desc' }, { expiryDate: 'asc' }, { manufacturingDate: 'desc' }],
      });
    }

    // Compute per-batch reserved quantities from un-invoiced open Sales Orders
    const batchIds = batches.map((b) => b.id);
    const reservedByBatch = new Map<string, number>();
    if (batchIds.length > 0) {
      const batchReservations = await this.prisma.salesOrderItem.groupBy({
        by: ['batchId'],
        where: {
          batchId: { in: batchIds },
          salesOrder: {
            ...(companyId && companyId !== 'ALL' ? { companyId } : {}),
            ...(warehouseId ? { warehouseId } : {}),
            status: { in: ['PENDING', 'APPROVED', 'PARTIALLY_DISPATCHED'] },
            salesInvoices: { none: { postingStatus: 'POSTED' } },
          },
        },
        _sum: { quantity: true },
      });
      for (const r of batchReservations) {
        if (r.batchId) {
          reservedByBatch.set(r.batchId, Number(r._sum?.quantity || 0));
        }
      }
    }

    const now = new Date();

    return batches.map((b) => {
      const isExpired = b.expiryDate ? new Date(b.expiryDate) < now : false;
      const rawBatchQty = Math.max(0, Number(b.availableQuantity || 0));
      const initialQty = Math.max(0, Number(b.initialQuantity || 0));
      const allocatedQty = Math.max(0, Number(b.allocatedQuantity || 0));
      const orderReservedQty = reservedByBatch.get(b.id) || 0;
      const isUnquantifiedBatch = initialQty === 0 && rawBatchQty === 0;
      const batchNetAvailable = Math.max(0, rawBatchQty - Math.max(allocatedQty, orderReservedQty));
      const effectiveAvailable = isUnquantifiedBatch && effectiveWarehouseAvailable !== null && effectiveWarehouseAvailable > 0
        ? Math.max(0, effectiveWarehouseAvailable - orderReservedQty)
        : effectiveWarehouseAvailable !== null
          ? Math.min(batchNetAvailable, effectiveWarehouseAvailable)
          : batchNetAvailable;
      return {
        ...b,
        isExpired,
        rawAvailableQuantity: rawBatchQty,
        reservedQuantity: Math.max(allocatedQty, orderReservedQty),
        availableQuantity: isExpired ? 0 : effectiveAvailable,
        initialQuantity: initialQty,
        allocatedQuantity: allocatedQty,
        warehouseStockQty: warehouseStockQty !== null ? warehouseStockQty : rawBatchQty,
        warehouseAvailableQty: effectiveWarehouseAvailable !== null ? effectiveWarehouseAvailable : batchNetAvailable,
        finishedProduct: product,
      };
    });
  }

  /**
   * Retrieve single batch details
   */
  async getBatchById(id: string, companyId?: string) {
    let allowedCompanyIds: string[] = [];
    if (companyId) {
      allowedCompanyIds = await this.resolveAllowedCompanyIds(companyId);
    }

    const batch = await this.prisma.productBatch.findFirst({
      where: {
        id,
        ...(allowedCompanyIds.length > 0 ? { companyId: { in: allowedCompanyIds } } : {}),
      },
      include: {
        finishedProduct: {
          select: {
            id: true,
            productCode: true,
            productName: true,
            mType: true,
            packingQuantity: true,
            packingUnit: true,
            packSize: { select: { name: true } },
          },
        },
      },
    });

    if (!batch) {
      throw new NotFoundException(`Batch '${id}' not found`);
    }

    const isExpired = batch.expiryDate ? new Date(batch.expiryDate) < new Date() : false;

    return {
      ...batch,
      isExpired,
      availableQuantity: Number(batch.availableQuantity),
      initialQuantity: Number(batch.initialQuantity),
      allocatedQuantity: Number(batch.allocatedQuantity),
    };
  }

  /**
   * Create a new Batch for a Finished Product (Requirement 2, 3, 4, 5, 6, 23)
   */
  async createBatch(dto: CreateBatchDto, actor: AuthUser) {
    if (!dto.finishedProductId) {
      throw new BadRequestException('Finished Product ID is required');
    }
    const cleanBatchNumber = (dto.batchNumber || '').trim().toUpperCase();
    if (!cleanBatchNumber) {
      throw new BadRequestException('Batch Number is required and cannot be empty');
    }
    if (!dto.manufacturingDate) {
      throw new BadRequestException('Manufacturing Date is required');
    }

    const allowedCompanyIds = await this.resolveAllowedCompanyIds(actor.companyId);

    // Verify finished product exists in company or parent/child company hierarchy
    const product = await this.prisma.finishedProduct.findFirst({
      where: {
        id: dto.finishedProductId,
        OR: [
          { companyId: { in: allowedCompanyIds } },
          { organizationId: actor.organizationId },
        ],
      },
    });
    if (!product) {
      throw new NotFoundException('Finished Product not found in this company');
    }

    // Enforce uniqueness per product (Requirement 23)
    const existing = await this.prisma.productBatch.findFirst({
      where: {
        finishedProductId: dto.finishedProductId,
        batchNumber: cleanBatchNumber,
      },
    });
    if (existing) {
      throw new BadRequestException(
        `Batch '${cleanBatchNumber}' already exists for product ${product.productCode} - ${product.productName}`
      );
    }

    const shouldBeActive = dto.isActive !== false;

    // If marked active, set other batches of this product to inactive
    if (shouldBeActive) {
      await this.prisma.productBatch.updateMany({
        where: { finishedProductId: dto.finishedProductId, isActive: true },
        data: { isActive: false },
      });
    }

    const qty = Number(dto.availableQuantity ?? dto.initialQuantity ?? 0);
    const batchCompanyId = product.companyId || actor.companyId;

    const created = await this.prisma.productBatch.create({
      data: {
        id: uuidv7(),
        organizationId: product.organizationId || actor.organizationId,
        companyId: batchCompanyId,
        finishedProductId: dto.finishedProductId,
        batchNumber: cleanBatchNumber,
        manufacturingDate: new Date(dto.manufacturingDate),
        expiryDate: dto.expiryDate ? new Date(dto.expiryDate) : null,
        initialQuantity: qty,
        availableQuantity: qty,
        allocatedQuantity: 0,
        isActive: shouldBeActive,
        status: 'RELEASED',
        notes: dto.notes ? dto.notes.trim() : null,
      },
      include: {
        finishedProduct: {
          select: {
            id: true,
            productCode: true,
            productName: true,
            mType: true,
          },
        },
      },
    });

    return {
      ...created,
      availableQuantity: Number(created.availableQuantity),
      initialQuantity: Number(created.initialQuantity),
    };
  }

  /**
   * Update an existing Batch (Requirement 2, 7, 23)
   * Product association is permanent and read-only.
   */
  async updateBatch(id: string, dto: UpdateBatchDto, actor: AuthUser) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(actor.companyId);

    const batch = await this.prisma.productBatch.findFirst({
      where: {
        id,
        OR: [
          { companyId: { in: allowedCompanyIds } },
          { organizationId: actor.organizationId },
        ],
      },
      include: { finishedProduct: true },
    });
    if (!batch) {
      throw new NotFoundException(`Batch '${id}' not found`);
    }

    const data: any = {};

    if (dto.batchNumber !== undefined) {
      const cleanNumber = dto.batchNumber.trim().toUpperCase();
      if (!cleanNumber) {
        throw new BadRequestException('Batch number cannot be empty');
      }
      if (cleanNumber !== batch.batchNumber) {
        const duplicate = await this.prisma.productBatch.findFirst({
          where: {
            finishedProductId: batch.finishedProductId,
            batchNumber: cleanNumber,
            id: { not: id },
          },
        });
        if (duplicate) {
          throw new BadRequestException(`Batch '${cleanNumber}' already exists for this product`);
        }
        data.batchNumber = cleanNumber;
      }
    }

    if (dto.manufacturingDate !== undefined) {
      data.manufacturingDate = new Date(dto.manufacturingDate);
    }
    if (dto.expiryDate !== undefined) {
      data.expiryDate = dto.expiryDate ? new Date(dto.expiryDate) : null;
    }
    if (dto.availableQuantity !== undefined) {
      data.availableQuantity = Number(dto.availableQuantity);
    }
    if (dto.status !== undefined) {
      data.status = dto.status;
    }
    if (dto.notes !== undefined) {
      data.notes = dto.notes ? dto.notes.trim() : null;
    }

    if (dto.isActive !== undefined) {
      data.isActive = Boolean(dto.isActive);
      if (data.isActive) {
        // Deactivate all other batches for this product
        await this.prisma.productBatch.updateMany({
          where: { finishedProductId: batch.finishedProductId, id: { not: id }, isActive: true },
          data: { isActive: false },
        });
      }
    }

    const updated = await this.prisma.productBatch.update({
      where: { id },
      data,
      include: {
        finishedProduct: {
          select: {
            id: true,
            productCode: true,
            productName: true,
            mType: true,
          },
        },
      },
    });

    return {
      ...updated,
      availableQuantity: Number(updated.availableQuantity),
      initialQuantity: Number(updated.initialQuantity),
    };
  }

  /**
   * Switch the active batch for a finished product (Requirement 9)
   */
  async setActiveBatch(id: string, actor: AuthUser) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(actor.companyId);

    const batch = await this.prisma.productBatch.findFirst({
      where: {
        id,
        OR: [
          { companyId: { in: allowedCompanyIds } },
          { organizationId: actor.organizationId },
        ],
      },
    });
    if (!batch) {
      throw new NotFoundException(`Batch '${id}' not found`);
    }

    // Set all other batches of this product to inactive
    await this.prisma.productBatch.updateMany({
      where: { finishedProductId: batch.finishedProductId, isActive: true },
      data: { isActive: false },
    });

    const updated = await this.prisma.productBatch.update({
      where: { id },
      data: { isActive: true },
    });

    return updated;
  }

  /**
   * Delete a batch
   */
  async deleteBatch(id: string, actor: AuthUser) {
    const allowedCompanyIds = await this.resolveAllowedCompanyIds(actor.companyId);

    const batch = await this.prisma.productBatch.findFirst({
      where: {
        id,
        OR: [
          { companyId: { in: allowedCompanyIds } },
          { organizationId: actor.organizationId },
        ],
      },
      include: {
        _count: {
          select: {
            salesInvoiceItems: true,
            salesOrderItems: true,
          },
        },
      },
    });

    if (!batch) {
      throw new NotFoundException(`Batch '${id}' not found`);
    }

    if (batch._count.salesInvoiceItems > 0 || batch._count.salesOrderItems > 0) {
      // Preserve historical invoices! (Requirement 18) Mark depleted instead of hard delete
      await this.prisma.productBatch.update({
        where: { id },
        data: { status: 'DEPLETED', isActive: false },
      });
      return { success: true, message: 'Batch has historical invoices; marked as DEPLETED' };
    }

    await this.prisma.productBatch.delete({ where: { id } });
    return { success: true, message: 'Batch deleted successfully' };
  }
}
