/**
 * SHEHSWAR ONE360 - Dealer Ledger Service
 *
 * THE ONLY place that writes DealerLedgerEntry records.
 * Maintains the authoritative running balance for every dealer.
 *
 * Entry types:
 *  SALE_INVOICE    → debit  (dealer owes us)
 *  PAYMENT_RECEIPT → credit (dealer paid us)
 *  SALES_RETURN    → credit (we owe dealer a credit)
 *  OPENING_BALANCE → initial balance
 *  ADJUSTMENT      → approved manual correction
 */
import { Injectable, Logger, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { Prisma } from '@shehswar/database';
import { DealerLedgerInput } from '@shehswar/types';
import Decimal from 'decimal.js';
import { v7 as uuidv7 } from 'uuid';

@Injectable()
export class DealerLedgerService {
  private readonly logger = new Logger(DealerLedgerService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Lock a dealer row inside an active transaction to serialize concurrent balance updates.
   */
  private async lockDealerInTx(tx: Prisma.TransactionClient, dealerId: string): Promise<{ id: string; currentBalance: Decimal }> {
    const rows = await tx.$queryRaw<Array<{ id: string; currentBalance: any }>>`
      SELECT "id", "currentBalance"
      FROM "dealers"
      WHERE "id" = ${dealerId}::uuid
      FOR UPDATE
    `;
    const firstRow = rows?.[0];
    if (!firstRow) {
      throw new NotFoundException(`Dealer ${dealerId} not found`);
    }
    return {
      id: firstRow.id,
      currentBalance: new Decimal(firstRow.currentBalance ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
    };
  }

  /**
   * Deterministically recalculate chronological running balances for a dealer inside a transaction.
   * Uses Decimal arithmetic (never JavaScript float) and preserves all opening balances,
   * payments, invoices, returns, adjustments, and compensating reversals.
   */
  async recalculateDealerBalancesInTx(
    tx: Prisma.TransactionClient,
    dealerId: string,
    companyId?: string,
    options?: { dryRun?: boolean },
  ): Promise<{
    dealerId: string;
    previousStoredBalance: string;
    recalculatedClosingBalance: string;
    discrepancyAmount: string;
    discrepancyDetected: boolean;
    entryCount: number;
    updatedEntriesCount: number;
  }> {
    const dealer = await this.lockDealerInTx(tx, dealerId);
    const previousStoredDec = dealer.currentBalance;

    const where: any = { dealerId };
    if (companyId) where.companyId = companyId;

    const entries = await tx.dealerLedgerEntry.findMany({
      where,
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    let runningDec = new Decimal(0);
    let updatedEntriesCount = 0;

    for (const entry of entries) {
      const debitDec = new Decimal(entry.debit?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const creditDec = new Decimal(entry.credit?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      runningDec = runningDec.plus(debitDec).minus(creditDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const storedRowBal = new Decimal(entry.runningBalance?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (!storedRowBal.equals(runningDec)) {
        updatedEntriesCount += 1;
        if (!options?.dryRun) {
          await tx.dealerLedgerEntry.update({
            where: { id: entry.id },
            data: { runningBalance: new Prisma.Decimal(runningDec.toFixed(2)) },
          });
        }
      }
    }

    const closingDec = runningDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const discrepancyDec = previousStoredDec.minus(closingDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const discrepancyDetected = !discrepancyDec.isZero();

    if (!options?.dryRun) {
      await tx.dealer.update({
        where: { id: dealerId },
        data: { currentBalance: new Prisma.Decimal(closingDec.toFixed(2)) },
      });
    }

    return {
      dealerId,
      previousStoredBalance: previousStoredDec.toFixed(2),
      recalculatedClosingBalance: closingDec.toFixed(2),
      discrepancyAmount: discrepancyDec.toFixed(2),
      discrepancyDetected,
      entryCount: entries.length,
      updatedEntriesCount,
    };
  }

  /**
   * Post a ledger entry inside an existing transaction.
   * Serializes per dealer, enforces active-source idempotency, uses exact Decimal arithmetic,
   * and recalculates chronologically whenever inserted prior to existing dated entries.
   */
  async postEntry(
    tx: Prisma.TransactionClient,
    input: DealerLedgerInput,
  ): Promise<{ runningBalance: number; entryId?: string; alreadyPosted?: boolean }> {
    await this.lockDealerInTx(tx, input.dealerId);

    // 1. Duplicate protection per source document before inserting
    if (input.salesInvoiceId && input.entryType === 'SALE_INVOICE') {
      const existing = await tx.dealerLedgerEntry.findFirst({
        where: {
          companyId: input.companyId,
          salesInvoiceId: input.salesInvoiceId,
          entryType: 'SALE_INVOICE',
          isReversed: false,
        },
      });
      if (existing) {
        if (input.idempotent) {
          return {
            runningBalance: Number(existing.runningBalance),
            entryId: existing.id,
            alreadyPosted: true,
          };
        }
        throw new ConflictException(
          `Active dealer ledger entry already exists for Sales Invoice ${input.voucherNumber || input.salesInvoiceId}.`,
        );
      }
    }

    if (input.salesReturnId && input.entryType === 'SALES_RETURN') {
      const existing = await tx.dealerLedgerEntry.findFirst({
        where: {
          companyId: input.companyId,
          salesReturnId: input.salesReturnId,
          entryType: 'SALES_RETURN',
          isReversed: false,
        },
      });
      if (existing) {
        if (input.idempotent) {
          return {
            runningBalance: Number(existing.runningBalance),
            entryId: existing.id,
            alreadyPosted: true,
          };
        }
        throw new ConflictException(
          `Active dealer ledger entry already exists for Sales Return ${input.voucherNumber || input.salesReturnId}.`,
        );
      }
    }

    if (input.dealerPaymentId && input.entryType === 'PAYMENT_RECEIPT') {
      const existing = await tx.dealerLedgerEntry.findFirst({
        where: {
          companyId: input.companyId,
          dealerPaymentId: input.dealerPaymentId,
          entryType: 'PAYMENT_RECEIPT',
          isReversed: false,
        },
      });
      if (existing) {
        if (input.idempotent) {
          return {
            runningBalance: Number(existing.runningBalance),
            entryId: existing.id,
            alreadyPosted: true,
          };
        }
        throw new ConflictException(
          `Active dealer ledger entry already exists for Payment Receipt ${input.voucherNumber || input.dealerPaymentId}.`,
        );
      }
    }

    const effectiveEntryDate = input.entryDate ? new Date(input.entryDate) : new Date();
    const debitDec = new Decimal(input.debit ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const creditDec = new Decimal(input.credit ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    // 2. Check chronological position
    const lastEntry = await tx.dealerLedgerEntry.findFirst({
      where: { dealerId: input.dealerId, companyId: input.companyId },
      orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });

    const isOutOfOrder =
      lastEntry !== null &&
      effectiveEntryDate.getTime() < new Date(lastEntry.entryDate).getTime();

    const previousBalanceDec = lastEntry
      ? new Decimal(lastEntry.runningBalance?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : new Decimal(0);

    const tentativeRunningDec = previousBalanceDec.plus(debitDec).minus(creditDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const effectiveSourceType =
      input.sourceType ||
      (input.voucherNumber.startsWith('SO-')
        ? 'SALES_ORDER'
        : input.voucherNumber.startsWith('PR-')
        ? 'PROVISIONAL_RECEIPT'
        : input.voucherNumber.startsWith('IC-')
        ? 'INTERCOMPANY_TRANSFER'
        : input.entryType || 'SALE_INVOICE');
    const effectiveSourceId =
      input.sourceId ||
      input.salesInvoiceId ||
      input.dealerPaymentId ||
      input.salesReturnId ||
      input.provisionalReceiptAllocationId ||
      input.referenceId;
    const effectiveSourceNumber = input.sourceNumber || input.voucherNumber;

    const created = await tx.dealerLedgerEntry.create({
      data: {
        id: uuidv7(),
        organizationId: input.organizationId,
        companyId: input.companyId,
        dealerId: input.dealerId,
        entryType: input.entryType,
        referenceId: input.referenceId,
        voucherNumber: input.voucherNumber,
        description: input.description ?? null,
        debit: new Prisma.Decimal(debitDec.toFixed(2)),
        credit: new Prisma.Decimal(creditDec.toFixed(2)),
        runningBalance: new Prisma.Decimal(tentativeRunningDec.toFixed(2)),
        entryDate: effectiveEntryDate,
        salesInvoiceId: input.salesInvoiceId ?? null,
        dealerPaymentId: input.dealerPaymentId ?? null,
        salesReturnId: input.salesReturnId ?? null,
        provisionalReceiptAllocationId: input.provisionalReceiptAllocationId ?? null,
        sourceType: effectiveSourceType,
        sourceId: effectiveSourceId,
        sourceNumber: effectiveSourceNumber,
        postingMode: input.postingMode ?? 'NORMAL',
        migrationRef: input.migrationRef ?? null,
        isReversed: false,
      },
    });

    let closingRunningNum: number;
    if (isOutOfOrder && !input.skipRecalculate) {
      const recalc = await this.recalculateDealerBalancesInTx(tx, input.dealerId, input.companyId);
      closingRunningNum = Number(recalc.recalculatedClosingBalance);
    } else if (!input.skipRecalculate) {
      await tx.dealer.update({
        where: { id: input.dealerId },
        data: { currentBalance: new Prisma.Decimal(tentativeRunningDec.toFixed(2)) },
      });
      closingRunningNum = Number(tentativeRunningDec.toFixed(2));
    } else {
      closingRunningNum = Number(tentativeRunningDec.toFixed(2));
    }

    this.logger.log(
      `Dealer ledger [${input.postingMode ?? 'NORMAL'}]: ${input.entryType} | dealer=${input.dealerId} | debit=${debitDec.toFixed(2)} | credit=${creditDec.toFixed(2)} | balance=${closingRunningNum} | source=${effectiveSourceType} #${effectiveSourceNumber}`,
    );

    return { runningBalance: closingRunningNum, entryId: created.id, alreadyPosted: false };
  }

  /**
   * Reverse active dealer ledger entries for a document using an auditable compensating entry.
   * Marks the original row isReversed = true so future re-posting cannot conflict with unique constraints,
   * while keeping full debit/credit history net-zero after compensating reversal.
   */
  async reverseEntriesForSource(
    tx: Prisma.TransactionClient,
    params: {
      companyId: string;
      dealerId: string;
      salesInvoiceId?: string;
      salesReturnId?: string;
      reversalDate?: Date;
      reversedById: string;
      reason?: string;
      postingMode?: string;
      migrationRef?: string;
      ignoreMissing?: boolean;
    },
  ): Promise<{ reversedCount: number; closingBalance: string }> {
    await this.lockDealerInTx(tx, params.dealerId);

    const where: any = {
      companyId: params.companyId,
      dealerId: params.dealerId,
      isReversed: false,
    };

    if (params.salesInvoiceId) {
      where.salesInvoiceId = params.salesInvoiceId;
      where.entryType = 'SALE_INVOICE';
    } else if (params.salesReturnId) {
      where.salesReturnId = params.salesReturnId;
      where.entryType = 'SALES_RETURN';
    } else {
      throw new BadRequestException('Either salesInvoiceId or salesReturnId must be specified for ledger reversal');
    }

    const activeEntries = await tx.dealerLedgerEntry.findMany({ where });
    if (activeEntries.length === 0) {
      if (params.ignoreMissing) {
        const current = await this.recalculateDealerBalancesInTx(tx, params.dealerId, params.companyId);
        return { reversedCount: 0, closingBalance: current.recalculatedClosingBalance };
      }
      throw new ConflictException(
        'No active un-reversed dealer ledger entry found to reverse for this document.',
      );
    }

    const reversalDate = params.reversalDate ?? new Date();
    for (const orig of activeEntries) {
      const revEntryType = `${orig.entryType}_REVERSAL`;
      const revVoucher = `REV-${orig.voucherNumber}`.slice(0, 100);

      const compensating = await tx.dealerLedgerEntry.create({
        data: {
          id: uuidv7(),
          organizationId: orig.organizationId,
          companyId: orig.companyId,
          dealerId: orig.dealerId,
          entryType: revEntryType,
          referenceId: orig.referenceId,
          voucherNumber: revVoucher,
          description: `Reversal of ${orig.voucherNumber}${params.reason ? `: ${params.reason}` : ''}`,
          debit: orig.credit,
          credit: orig.debit,
          runningBalance: new Prisma.Decimal('0.00'),
          entryDate: reversalDate,
          salesInvoiceId: orig.salesInvoiceId,
          dealerPaymentId: orig.dealerPaymentId,
          salesReturnId: orig.salesReturnId,
          provisionalReceiptAllocationId: orig.provisionalReceiptAllocationId,
          sourceType: `${orig.sourceType || orig.entryType}_REVERSAL`,
          sourceId: orig.sourceId,
          sourceNumber: revVoucher,
          postingMode: params.postingMode || orig.postingMode || 'NORMAL',
          migrationRef: params.migrationRef ?? orig.migrationRef ?? null,
          isReversed: false,
          reversedEntryId: orig.id,
        },
      });

      await tx.dealerLedgerEntry.update({
        where: { id: orig.id },
        data: {
          isReversed: true,
          reversedAt: reversalDate,
          reversedById: params.reversedById,
          reversedEntryId: compensating.id,
        },
      });
    }

    const recalc = await this.recalculateDealerBalancesInTx(tx, params.dealerId, params.companyId);
    return {
      reversedCount: activeEntries.length,
      closingBalance: recalc.recalculatedClosingBalance,
    };
  }

  /**
   * Get ledger statement for a dealer (non-transactional, for display/mobile).
   * Chronological ascending: earliest on top row, latest at bottom.
   */
  async getLedger(
    dealerId: string,
    _companyId?: string,
    options?: { fromDate?: Date; toDate?: Date; limit?: number },
  ): Promise<any> {
    const dealer = await this.prisma.dealer.findUnique({
      where: { id: dealerId },
      select: { currentBalance: true, creditLimit: true, name: true, code: true, phone: true, city: true, address: true, companyId: true },
    });

    if (!dealer) {
      throw new NotFoundException('Dealer not found');
    }

    const where: any = { dealerId };

    if (options?.fromDate || options?.toDate) {
      where.entryDate = {};
      if (options.fromDate) where.entryDate.gte = options.fromDate;
      if (options.toDate) where.entryDate.lte = options.toDate;
    }

    const entries = await this.prisma.dealerLedgerEntry.findMany({
      where,
      include: {
        salesInvoice: {
          include: {
            items: {
              include: {
                finishedProduct: {
                  include: {
                    packSize: true,
                    category: true,
                  },
                },
                batch: true,
              },
            },
            salesOrder: {
              include: {
                scheme: true,
                items: {
                  include: {
                    scheme: true,
                    finishedProduct: true,
                  },
                },
              },
            },
          },
        },
        dealerPayment: true,
        salesReturn: {
          include: {
            items: {
              include: {
                finishedProduct: true,
              },
            },
          },
        },
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      take: options?.limit ?? 500,
    });

    if (entries.length === 0 && !options?.fromDate && !options?.toDate) {
      const hasPostedFinancialInvoices = await this.prisma.salesInvoice.count({
        where: { dealerId, financialPostingStatus: 'POSTED' },
      });
      if (hasPostedFinancialInvoices > 0) {
        return this.recalculateLedger(dealerId, dealer.companyId);
      }
    }

    return {
      dealer,
      entries: entries.map((e) => {
        const sourceType =
          e.sourceType ||
          (e.voucherNumber.startsWith('SO-')
            ? 'SALES_ORDER'
            : e.voucherNumber.startsWith('PR-')
            ? 'PROVISIONAL_RECEIPT'
            : e.voucherNumber.startsWith('IC-')
            ? 'INTERCOMPANY_TRANSFER'
            : e.salesInvoiceId
            ? 'SALE_INVOICE'
            : e.dealerPaymentId
            ? 'PAYMENT_RECEIPT'
            : e.salesReturnId
            ? 'SALES_RETURN'
            : e.entryType || 'SALE_INVOICE');
        const sourceId =
          e.sourceId ||
          e.salesInvoiceId ||
          e.dealerPaymentId ||
          e.salesReturnId ||
          e.provisionalReceiptAllocationId ||
          e.referenceId;
        const sourceNumber = e.sourceNumber || e.voucherNumber;

        let mappedItems: any[] = [];

        if (e.salesInvoice?.items && e.salesInvoice.items.length > 0) {
          mappedItems = e.salesInvoice.items.map((it: any) => {
            const fp = it.finishedProduct;
            const soItem = e.salesInvoice?.salesOrder?.items?.find(
              (soi: any) => soi.finishedProductId === it.finishedProductId
            );
            const orderScheme = soItem?.scheme || e.salesInvoice?.salesOrder?.scheme;
            const ppc = Number(fp?.ppc ?? 1) > 0 ? Number(fp?.ppc) : 1;
            const qty = Number(it.quantity || 0);
            const ctn = Math.ceil(qty / ppc);
            const rate = Number(it.rate || soItem?.unitPrice || 0);
            const discPct = Number(soItem?.discountPercent ?? orderScheme?.discountPct ?? orderScheme?.defaultDiscountPct ?? 0);
            const discRupees = Number(it.discountAmount ?? soItem?.discountAmount ?? 0);
            const schemeCode = orderScheme?.shortCode || orderScheme?.code || e.salesInvoice?.pricingPhase || '';
            const packRaw = it.packing || fp?.packSize?.name || (fp?.packingQuantity ? `${fp.packingQuantity} ${fp.packingUnit || ''}` : '');

            return {
              productName: it.productName || fp?.productName || 'Finished Product',
              productCode: fp?.productCode || '',
              description: fp?.productType || fp?.grade || fp?.brand || e.salesInvoice?.commercialCondition || fp?.description || 'Finished Goods',
              packSize: packRaw ? String(packRaw).trim() : '—',
              ppc,
              ctn,
              batchNumber: it.batchNumber || it.batch?.batchNumber || e.salesInvoice?.batchNumber || '—',
              quantity: qty,
              price: rate,
              grossAmount: Number(it.grossAmount || (qty * rate)),
              discountPercent: discPct,
              discountRupees: discRupees,
              netAmount: Number(it.netAmount || 0),
              schemeCode,
            };
          });
        } else if (e.description && e.description.includes('[INTERCOMPANY_TRANSFER]')) {
          try {
            const jsonMatch = e.description.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
              const parsed = JSON.parse(jsonMatch[0]);
              if (Array.isArray(parsed.items)) {
                mappedItems = parsed.items.map((it: any) => {
                  const qty = Number(it.quantity || 0);
                  const ppc = Number(it.ppc || 12);
                  return {
                    productName: it.productName || 'Intercompany Product',
                    productCode: it.productCode || '',
                    description: it.description || 'Inter Company Sale',
                    packSize: it.packSize || '—',
                    ppc,
                    ctn: Math.ceil(qty / ppc),
                    batchNumber: it.batchNumber || 'STD-BATCH',
                    quantity: qty,
                    price: Number(it.sellingPrice || it.unitCost || 0),
                    grossAmount: Number(it.totalSales || (qty * Number(it.sellingPrice || 0))),
                    discountPercent: 0,
                    discountRupees: 0,
                    netAmount: Number(it.totalSales || 0),
                    schemeCode: 'IC-SALE',
                  };
                });
              }
            }
          } catch {
            // fallback
          }
        } else if (e.salesReturn?.items && e.salesReturn.items.length > 0) {
          mappedItems = e.salesReturn.items.map((it: any) => {
            const fp = it.finishedProduct;
            const qty = Number(it.quantity || 0);
            const ppc = Number(fp?.ppc || 1);
            return {
              productName: it.productName || fp?.productName || 'Returned Product',
              productCode: fp?.productCode || '',
              description: it.reason || e.salesReturn?.reason || 'Sales Return',
              packSize: fp?.packSize?.name || it.packing || '—',
              ppc,
              ctn: Math.ceil(qty / ppc),
              batchNumber: it.batchNumber || '—',
              quantity: qty,
              price: Number(it.rate || 0),
              grossAmount: Number(it.netAmount || 0),
              discountPercent: 0,
              discountRupees: 0,
              netAmount: Number(it.netAmount || 0),
              schemeCode: 'RETURN',
            };
          });
        }

        const firstItem = mappedItems[0];
        const totalQty = mappedItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
        const totalCtn = mappedItems.reduce((sum, it) => sum + Number(it.ctn || 0), 0);

        return {
          id: e.id,
          entryType: e.entryType,
          voucherNumber: e.voucherNumber,
          referenceId: e.referenceId,
          sourceType,
          sourceId,
          sourceNumber,
          salesInvoiceId: e.salesInvoiceId,
          dealerPaymentId: e.dealerPaymentId,
          salesReturnId: e.salesReturnId,
          provisionalReceiptAllocationId: e.provisionalReceiptAllocationId,
          description: e.description,
          debit: Number(e.debit),
          credit: Number(e.credit),
          runningBalance: Number(e.runningBalance),
          entryDate: e.entryDate,
          // Structured Line Items & Product Commercial Attributes:
          items: mappedItems,
          productName: firstItem ? (mappedItems.length > 1 ? `${firstItem.productName} (+${mappedItems.length - 1} more)` : firstItem.productName) : (e.entryType?.includes('PAYMENT') || e.entryType?.includes('RECEIPT') ? 'Payment Receipt' : '—'),
          descriptionSummary: firstItem?.description || e.description || (e.entryType?.includes('PAYMENT') ? 'Commercial Receipt' : '—'),
          packSize: firstItem ? (mappedItems.length > 1 ? `${firstItem.packSize} (+more)` : firstItem.packSize) : '—',
          ctn: totalCtn > 0 ? totalCtn : (e.salesInvoice?.cartons || '—'),
          batchNumber: firstItem?.batchNumber || e.salesInvoice?.batchNumber || '—',
          quantity: totalQty > 0 ? totalQty : '—',
          price: firstItem?.price || '—',
          isAcknowledged: Boolean(e.salesInvoice?.salesOrder?.isAcknowledged),
          acknowledgement: e.salesInvoice?.salesOrder?.isAcknowledged ? 'Received' : 'Pending',
          salesOrderNumber: e.salesInvoice?.salesOrder?.orderNumber || '—',
          schemeCode: firstItem?.schemeCode || e.salesInvoice?.pricingPhase || '—',
          discountPercent: firstItem?.discountPercent || 0,
          discountRupees: firstItem?.discountRupees || 0,
          postingMode: e.postingMode || 'NORMAL',
          migrationRef: e.migrationRef || null,
          isReversed: Boolean(e.isReversed),
          reversedAt: e.reversedAt || null,
          reversedEntryId: e.reversedEntryId || null,
          createdAt: e.createdAt,
        };
      }),
      currentBalance: Number(dealer.currentBalance ?? 0),
      creditLimit: Number(dealer.creditLimit || 0),
      usedCredit: Math.max(0, Number(dealer.currentBalance ?? 0)),
      pendingCredit: Math.max(0, Number(dealer.creditLimit || 0) - Number(dealer.currentBalance ?? 0)),
    };
  }

  async getDealerLedger(
    dealerId: string,
    companyId: string,
    options?: { fromDate?: Date; toDate?: Date; limit?: number; offset?: number; startDate?: Date; endDate?: Date },
  ) {
    return this.getLedger(dealerId, companyId, {
      fromDate: options?.startDate ?? options?.fromDate,
      toDate: options?.endDate ?? options?.toDate,
      limit: options?.limit,
    });
  }

  /**
   * Get current dealer balance (fast read from dealer record).
   */
  async getDealerBalance(dealerId: string, _companyId?: string): Promise<number> {
    const dealer = await this.prisma.dealer.findUnique({
      where: { id: dealerId },
      select: { currentBalance: true },
    });
    return dealer ? Number(dealer.currentBalance) : 0;
  }

  /**
   * Regenerate and chronologically recalculate dealer running balances.
   * Uses exact Decimal arithmetic, preserves OPENING_BALANCE, PAYMENT_RECEIPT,
   * SALES_RETURN, adjustments, and reversals, and detects balance discrepancies
   * against existing ledger rows before updating Dealer.currentBalance.
   */
  async recalculateLedger(
    dealerId: string,
    _companyId?: string,
    options?: { dryRun?: boolean; syncPostedFinancialDocs?: boolean },
  ): Promise<any> {
    const dealer = await this.prisma.dealer.findUnique({
      where: { id: dealerId },
      select: { id: true, companyId: true, organizationId: true, currentBalance: true },
    });

    if (!dealer) {
      throw new NotFoundException('Dealer not found');
    }

    const effectiveCompanyId = _companyId || dealer.companyId;

    const reconciliation = await this.prisma.$transaction(async (tx) => {
      await this.lockDealerInTx(tx, dealerId);

      // Compute pre-existing derived balance BEFORE any update
      const preEntries = await tx.dealerLedgerEntry.findMany({
        where: { dealerId, companyId: effectiveCompanyId },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      });

      let existingDerivedDec = new Decimal(0);
      for (const e of preEntries) {
        existingDerivedDec = existingDerivedDec
          .plus(new Decimal(e.debit?.toString() ?? '0'))
          .minus(new Decimal(e.credit?.toString() ?? '0'))
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      }

      const previousStoredDec = new Decimal(dealer.currentBalance?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const preDiscrepancyDec = previousStoredDec.minus(existingDerivedDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (!preDiscrepancyDec.isZero()) {
        this.logger.warn(
          `Dealer ${dealerId} balance inconsistency detected before recalculation: stored=${previousStoredDec.toFixed(2)}, ledgerDerived=${existingDerivedDec.toFixed(2)}, diff=${preDiscrepancyDec.toFixed(2)}`,
        );
      }

      // Optional explicit repair ONLY for consistent financialPostingStatus='POSTED' docs or payments
      if (options?.syncPostedFinancialDocs && !options?.dryRun) {
        const postedInvoices = await tx.salesInvoice.findMany({
          where: {
            dealerId,
            companyId: effectiveCompanyId,
            financialPostingStatus: 'POSTED',
            isDeliveryChallan: false,
            postingInconsistent: false,
          },
          include: { dealerLedgerEntries: { where: { isReversed: false }, select: { id: true } } },
        });
        for (const inv of postedInvoices) {
          if ((!inv.dealerLedgerEntries || inv.dealerLedgerEntries.length === 0) && !(inv.notes || '').includes('[INTERCOMPANY_TRANSFER]')) {
            await tx.dealerLedgerEntry.create({
              data: {
                id: uuidv7(),
                organizationId: inv.organizationId,
                companyId: inv.companyId,
                dealerId: inv.dealerId,
                entryType: 'SALE_INVOICE',
                referenceId: inv.id,
                voucherNumber: inv.invoiceNumber,
                description: inv.notes ?? `Sales Invoice ${inv.invoiceNumber}`,
                debit: inv.netAmount,
                credit: 0,
                runningBalance: 0,
                entryDate: inv.invoiceDate ?? inv.financialPostedAt ?? inv.createdAt,
                salesInvoiceId: inv.id,
                sourceType: 'SALE_INVOICE',
                sourceId: inv.id,
                sourceNumber: inv.invoiceNumber,
                postingMode: inv.postingMode || 'NORMAL',
                migrationRef: inv.migrationRef ?? null,
                isReversed: false,
              },
            });
          }
        }

        const postedPayments = await tx.dealerPaymentReceipt.findMany({
          where: { dealerId, companyId: effectiveCompanyId, status: { in: ['POSTED', 'CONFIRMED'] } },
          include: { ledgerEntries: { where: { isReversed: false }, select: { id: true } } },
        });
        for (const pmt of postedPayments) {
          if (!pmt.ledgerEntries || pmt.ledgerEntries.length === 0) {
            await tx.dealerLedgerEntry.create({
              data: {
                id: uuidv7(),
                organizationId: pmt.organizationId,
                companyId: pmt.companyId,
                dealerId: pmt.dealerId,
                entryType: 'PAYMENT_RECEIPT',
                referenceId: pmt.id,
                voucherNumber: pmt.receiptNumber,
                description: pmt.notes ?? (pmt.bankName ? `Payment via ${pmt.bankName}` : 'Dealer Payment Receipt'),
                debit: 0,
                credit: pmt.amount,
                runningBalance: 0,
                entryDate: pmt.paymentDate ?? pmt.createdAt,
                dealerPaymentId: pmt.id,
                sourceType: 'PAYMENT_RECEIPT',
                sourceId: pmt.id,
                sourceNumber: pmt.receiptNumber,
                isReversed: false,
              },
            });
          }
        }
      }

      const recalc = await this.recalculateDealerBalancesInTx(tx, dealerId, effectiveCompanyId, {
        dryRun: options?.dryRun,
      });

      return {
        ...recalc,
        existingLedgerDerivedBalance: existingDerivedDec.toFixed(2),
        discrepancyBeforeRecalc: preDiscrepancyDec.toFixed(2),
        dryRun: Boolean(options?.dryRun),
      };
    });

    this.logger.log(
      `Dealer ${dealerId} ledger reconciliation${options?.dryRun ? ' (DRY RUN)' : ''}: prev=${reconciliation.previousStoredBalance}, derived=${reconciliation.existingLedgerDerivedBalance}, closing=${reconciliation.recalculatedClosingBalance}`,
    );

    const statement = await this.getLedger(dealerId, effectiveCompanyId);
    return {
      ...statement,
      reconciliation,
    };
  }
}
