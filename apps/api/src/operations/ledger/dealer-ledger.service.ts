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
import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  formatHistoricalRemark,
  roundMoney,
  stripInternalEntityCode,
} from './collection-metrics.service';
import Decimal from 'decimal.js';
import { v7 as uuidv7 } from 'uuid';

@Injectable()
export class DealerLedgerService {
  private readonly logger = new Logger(DealerLedgerService.name);

  private readonly fallbackMetrics?: CollectionMetricsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly collectionMetrics?: CollectionMetricsService,
  ) {
    if (!this.collectionMetrics) {
      this.fallbackMetrics = new CollectionMetricsService(prisma);
    }
  }

  private get metrics(): CollectionMetricsService {
    return this.collectionMetrics ?? this.fallbackMetrics!;
  }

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
    companyId?: string,
    options?: { fromDate?: Date; toDate?: Date; limit?: number },
  ): Promise<any> {
    const compFilter =
      companyId && companyId.trim() !== '' && companyId.toLowerCase() !== 'all'
        ? { companyId }
        : {};

    const dealer = await this.prisma.dealer.findFirst({
      where: { id: dealerId, ...compFilter },
      select: { currentBalance: true, creditLimit: true, name: true, code: true, phone: true, city: true, address: true, companyId: true },
    });

    if (!dealer) {
      throw new NotFoundException('Dealer not found');
    }

    const where: any = { dealerId, companyId: dealer.companyId };

    if (options?.fromDate || options?.toDate) {
      where.entryDate = {};
      if (options.fromDate) where.entryDate.gte = options.fromDate;
      if (options.toDate) where.entryDate.lte = options.toDate;
    }

    const [entries, collectionData, priorEntries] = await Promise.all([
      this.prisma.dealerLedgerEntry.findMany({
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
      }),
      this.metrics.getDealerCollections({
        companyId: dealer.companyId,
        dealerIds: [dealerId],
        startDate: options?.fromDate,
        endDate: options?.toDate,
      }),
      options?.fromDate
        ? this.prisma.dealerLedgerEntry.findMany({
            where: {
              dealerId,
              companyId: dealer.companyId,
              entryDate: { lt: options.fromDate },
            },
            select: { debit: true, credit: true },
          })
        : Promise.resolve([]),
    ]);

    if (entries.length === 0 && !options?.fromDate && !options?.toDate) {
      const hasPostedFinancialInvoices = await this.prisma.salesInvoice.count({
        where: {
          dealerId,
          companyId: dealer.companyId,
          AND: [
            { OR: [{ financialPostingStatus: 'POSTED' }, { postingStatus: 'POSTED' }] },
            { financialPostingStatus: { not: 'REVERSED' } },
          ],
        },
      });
      if (hasPostedFinancialInvoices > 0) {
        return this.recalculateLedger(dealerId, dealer.companyId);
      }
    }

    // Batch-resolve linked Provisional Receipt scheme metadata for PR_ALLOCATION / PR_REVERSAL rows
    const prIdsToLookup = Array.from(
      new Set(
        entries
          .map((e) => {
            const cMeta = collectionData.byLedgerEntryId.get(e.id);
            const et = (e.entryType || '').toUpperCase();
            if (et === 'PR_ALLOCATION' || et === 'PR_REVERSAL' || e.voucherNumber.startsWith('PR-')) {
              return cMeta?.prId || e.referenceId || e.sourceId || null;
            }
            return null;
          })
          .filter((v): v is string => Boolean(v && /^[0-9a-f-]{36}$/i.test(v))),
      ),
    );
    const prSchemeMap = new Map<string, { schemeId: string | null; schemeName: string | null }>();
    if (prIdsToLookup.length > 0 && (this.prisma as any).provisionalReceipt?.findMany) {
      const prRows = await this.prisma.provisionalReceipt.findMany({
        where: { id: { in: prIdsToLookup } },
        select: { id: true, schemeId: true, schemeName: true },
      });
      for (const p of prRows) {
        prSchemeMap.set(p.id, { schemeId: p.schemeId || null, schemeName: p.schemeName || null });
      }
    }

    // Calculate authoritative summary totals matching:
    // Closing Receivable = Opening Receivable + Posted Sales - Posted Collections - Sales Returns + Financial Adjustments
    let openingBalance = priorEntries.reduce(
      (sum, pe) => sum + Number(pe.debit || 0) - Number(pe.credit || 0),
      0,
    );
    let totalSales = 0;
    let totalCollection = 0;
    let salesReturns = 0;
    let financialAdjustments = 0;

    const mappedEntries = entries.map((e) => {
      const entryTypeUpper = (e.entryType || '').toUpperCase();
      const isPrEntry =
        entryTypeUpper === 'PR_ALLOCATION' ||
        entryTypeUpper === 'PR_REVERSAL' ||
        e.voucherNumber.startsWith('PR-') ||
        e.voucherNumber.startsWith('REV-PR-');

      const sourceType =
        isPrEntry
          ? 'PROVISIONAL_RECEIPT'
          : e.sourceType ||
            (e.voucherNumber.startsWith('SO-')
              ? 'SALES_ORDER'
              : e.voucherNumber.startsWith('IC-')
              ? 'INTERCOMPANY_TRANSFER'
              : e.salesInvoiceId
              ? 'SALE_INVOICE'
              : e.dealerPaymentId
              ? 'PAYMENT_RECEIPT'
              : e.salesReturnId
              ? 'SALES_RETURN'
              : e.entryType || 'SALE_INVOICE');

      const collectionMeta = collectionData.byLedgerEntryId.get(e.id);
      const collectionAmount = collectionMeta ? collectionMeta.collectionAmount : 0;
      const collectionClassification = collectionMeta ? collectionMeta.classification : 'NON_COLLECTION';

      const sourceId = isPrEntry
        ? collectionMeta?.prId || e.referenceId || e.provisionalReceiptAllocationId || e.sourceId
        : e.sourceId ||
          e.salesInvoiceId ||
          e.dealerPaymentId ||
          e.salesReturnId ||
          e.provisionalReceiptAllocationId ||
          e.referenceId;
      const sourceNumber = e.sourceNumber || e.voucherNumber;

      const debit = Number(e.debit || 0);
      const credit = Number(e.credit || 0);

      if (entryTypeUpper === 'OPENING_BALANCE') {
        openingBalance += debit - credit;
      } else if (entryTypeUpper === 'SALE_INVOICE' || entryTypeUpper === 'SALES_INVOICE') {
        totalSales += debit;
        if (credit > 0) financialAdjustments -= credit;
      } else if (entryTypeUpper === 'SALE_INVOICE_REVERSAL') {
        totalSales -= credit;
        if (debit > 0) financialAdjustments += debit;
      } else if (entryTypeUpper === 'SALES_RETURN') {
        salesReturns += credit;
        if (debit > 0) financialAdjustments += debit;
      } else if (entryTypeUpper === 'SALES_RETURN_REVERSAL') {
        salesReturns -= debit;
        if (credit > 0) financialAdjustments -= credit;
      } else if (entryTypeUpper === 'PAYMENT_RECEIPT' || entryTypeUpper === 'PR_ALLOCATION') {
        totalCollection += collectionAmount;
        const nonCollectionCredit = roundMoney(credit - collectionAmount);
        if (nonCollectionCredit !== 0) financialAdjustments -= nonCollectionCredit;
        if (debit > 0) financialAdjustments += debit;
      } else {
        financialAdjustments += debit - credit;
      }

      let mappedItems: any[] = [];

      const parseLegacyItems = (rawText?: string | null): any[] => {
        if (!rawText || !rawText.includes('{')) return [];
        try {
          const m = rawText.match(/\{[\s\S]*\}/);
          if (!m) return [];
          const parsed = JSON.parse(m[0]);
          if (Array.isArray(parsed?.invoice?.items)) return parsed.invoice.items;
          if (Array.isArray(parsed?.items)) return parsed.items;
        } catch {
          // ignore non-JSON notes
        }
        return [];
      };

      const matchLegacyItem = (legacyItems: any[], it: any, idx: number) => {
        if (!legacyItems.length) return null;
        const targetName = stripInternalEntityCode(it.productName || it.finishedProduct?.productName || '').toLowerCase();
        const byIndex = legacyItems[idx];
        if (
          byIndex &&
          (!targetName ||
            stripInternalEntityCode(byIndex.productName || '').toLowerCase() === targetName)
        ) {
          return byIndex;
        }
        return (
          legacyItems.find(
            (li: any) =>
              li?.productName &&
              stripInternalEntityCode(li.productName).toLowerCase() === targetName,
          ) || byIndex || null
        );
      };

      let returnCommissionPercent = 0;
      let returnCommissionAmount = 0;
      let grossBeforeCommission = 0;

      if (e.salesInvoice?.items && e.salesInvoice.items.length > 0) {
        const legacyInvItems = parseLegacyItems(e.salesInvoice.notes);
        mappedItems = e.salesInvoice.items.map((it: any, idx: number) => {
          const fp = it.finishedProduct;
          const soItem = e.salesInvoice?.salesOrder?.items?.find(
            (soi: any) => soi.finishedProductId === it.finishedProductId
          );
          const legacyIt = matchLegacyItem(legacyInvItems, it, idx);
          const orderScheme = soItem?.scheme || e.salesInvoice?.salesOrder?.scheme;
          const ppc = Number(fp?.ppc ?? 1) > 0 ? Number(fp?.ppc) : 1;
          const qty = Number(it.quantity || 0);
          const ctn = Math.ceil(qty / ppc);
          const rate = Number(it.rate || soItem?.unitPrice || 0);
          const grossAmt = Number(it.grossAmount || qty * rate);
          const discRupees = Number(it.discountAmount ?? soItem?.discountAmount ?? legacyIt?.discountAmount ?? 0);
          const computedDiscPct =
            grossAmt > 0 && Math.abs(discRupees) > 0
              ? Math.round((Math.abs(discRupees) / Math.abs(grossAmt)) * 10000) / 100
              : 0;
          const soDiscPct = Number(soItem?.discountPercent || 0);
          const legacyDiscPct = Number(legacyIt?.sourceDiscountPercent || 0);
          const discPct =
            soDiscPct > 0
              ? soDiscPct
              : computedDiscPct > 0
                ? computedDiscPct
                : legacyDiscPct > 0
                  ? legacyDiscPct
                  : Number(orderScheme?.discountPct ?? orderScheme?.defaultDiscountPct ?? 0);

          const rawCommCond =
            e.salesInvoice?.commercialCondition && e.salesInvoice.commercialCondition.trim().length <= 24
              ? e.salesInvoice.commercialCondition.trim()
              : '';
          const schemeCode =
            orderScheme?.shortCode ||
            orderScheme?.code ||
            orderScheme?.name ||
            (legacyIt?.scheme ? String(legacyIt.scheme).trim() : '') ||
            rawCommCond ||
            e.salesInvoice?.pricingPhase ||
            '';
          const packRaw = it.packing || fp?.packSize?.name || (fp?.packingQuantity ? `${fp.packingQuantity} ${fp.packingUnit || ''}` : '');
          const cleanName = stripInternalEntityCode(it.productName || fp?.productName || 'Finished Product');

          return {
            productName: cleanName || 'Finished Product',
            productCode: fp?.productCode || '',
            description: formatHistoricalRemark(
              fp?.productType || fp?.grade || fp?.brand || e.salesInvoice?.commercialCondition || fp?.description,
              'Finished Goods',
            ),
            packSize: packRaw ? String(packRaw).trim() : '—',
            ppc,
            ctn,
            batchNumber: it.batchNumber || it.batch?.batchNumber || e.salesInvoice?.batchNumber || '—',
            quantity: qty,
            price: rate,
            grossAmount: grossAmt,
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
                  productName: stripInternalEntityCode(it.productName || 'Intercompany Product') || 'Intercompany Product',
                  productCode: it.productCode || '',
                  description: formatHistoricalRemark(it.description, 'Inter Company Sale'),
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
        const legacyRetItems = parseLegacyItems(e.salesReturn.reason || (e.salesReturn as any).notes);

        // Parse Return Commission percentage & deducted amount recorded in reason/description
        // Format: "Return Commission: 12.5% (-PKR 1,250)"
        const commTextSource = `${e.salesReturn.reason || ''} ${e.description || ''}`;
        const commMatch = commTextSource.match(
          /Return\s+Commission\s*:\s*([\d.]+)\s*%(?:\s*\(\s*-?\s*(?:PKR|Rs\.?)?\s*([\d,]+(?:\.\d+)?)\s*\))?/i,
        );
        const parsedCommPct = commMatch && commMatch[1] ? Number(commMatch[1]) : 0;
        const parsedCommTotal =
          commMatch && commMatch[2] ? Number(commMatch[2].replace(/,/g, '')) : 0;

        const totalReturnNetAbs = e.salesReturn.items.reduce(
          (sum: number, it: any) => sum + Math.abs(Number(it.netAmount || 0)),
          0,
        );

        let computedTotalComm = 0;
        let computedTotalGrossBeforeComm = 0;

        if (parsedCommPct > 0 && parsedCommPct < 100) {
          returnCommissionPercent = Math.round(parsedCommPct * 100) / 100;
          if (parsedCommTotal > 0) {
            computedTotalComm = roundMoney(parsedCommTotal);
            computedTotalGrossBeforeComm = roundMoney(totalReturnNetAbs + computedTotalComm);
          } else if (totalReturnNetAbs > 0) {
            computedTotalGrossBeforeComm = roundMoney(totalReturnNetAbs / (1 - parsedCommPct / 100));
            computedTotalComm = roundMoney(computedTotalGrossBeforeComm - totalReturnNetAbs);
          }
          returnCommissionAmount = computedTotalComm;
          grossBeforeCommission = computedTotalGrossBeforeComm;
        }

        let allocatedCommSoFar = 0;
        const itemsCount = e.salesReturn.items.length;

        mappedItems = e.salesReturn.items.map((it: any, idx: number) => {
          const fp = it.finishedProduct;
          const legacyIt = matchLegacyItem(legacyRetItems, it, idx);
          const qty = Number(it.quantity || 0);
          const ppc = Number(fp?.ppc || 1);
          const storedRate = Number(it.rate || 0);
          const netAmt = Number(it.netAmount || 0);
          const netAmtAbs = Math.abs(netAmt);

          // Reconstruct per-item pre-commission gross, rate & commission deduction when commission was deducted
          let itemCommPct = 0;
          let itemCommAmt = 0;
          let displayPrice = storedRate;
          let grossAmt = Math.abs(Number(legacyIt?.grossAmount || qty * storedRate || netAmtAbs));

          if (returnCommissionPercent > 0 && returnCommissionAmount > 0 && totalReturnNetAbs > 0) {
            itemCommPct = returnCommissionPercent;
            if (idx === itemsCount - 1) {
              itemCommAmt = roundMoney(Math.max(0, returnCommissionAmount - allocatedCommSoFar));
            } else {
              itemCommAmt = roundMoney((netAmtAbs / totalReturnNetAbs) * returnCommissionAmount);
              allocatedCommSoFar = roundMoney(allocatedCommSoFar + itemCommAmt);
            }
            const preCommGross = roundMoney(netAmtAbs + itemCommAmt);
            grossAmt = preCommGross;
            if (qty > 0) {
              displayPrice = roundMoney(preCommGross / qty);
            }
          }

          const discAmt =
            itemCommAmt > 0
              ? itemCommAmt
              : Math.abs(
                  Number(
                    legacyIt?.discountAmount !== undefined && legacyIt?.discountAmount !== null
                      ? legacyIt.discountAmount
                      : Math.max(0, grossAmt - netAmtAbs),
                  ),
                );
          const discPct =
            itemCommPct > 0
              ? itemCommPct
              : Number(legacyIt?.sourceDiscountPercent || 0) > 0
                ? Number(legacyIt.sourceDiscountPercent)
                : grossAmt > 0 && discAmt > 0
                  ? Math.round((discAmt / grossAmt) * 10000) / 100
                  : 0;
          const schemeCode = legacyIt?.scheme ? String(legacyIt.scheme).trim() : 'RETURN';

          return {
            productName: stripInternalEntityCode(it.productName || fp?.productName || 'Returned Product') || 'Returned Product',
            productCode: fp?.productCode || '',
            description: formatHistoricalRemark(it.reason || e.salesReturn?.reason, 'Sales Return'),
            packSize: fp?.packSize?.name || it.packing || '—',
            ppc,
            ctn: Math.ceil(qty / ppc),
            batchNumber: it.batchNumber || '—',
            quantity: qty,
            price: displayPrice,
            grossAmount: grossAmt,
            discountPercent: discPct,
            discountRupees: discAmt,
            returnCommissionPercent: itemCommPct,
            returnCommissionAmount: itemCommAmt,
            netAmount: netAmt,
            schemeCode,
          };
        });
      }

      const firstItem = mappedItems[0];
      const totalQty = mappedItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
      const totalCtn = mappedItems.reduce((sum, it) => sum + Number(it.ctn || 0), 0);
      const cleanDescription = e.description
        ? formatHistoricalRemark(e.description, `${e.entryType?.replace(/_/g, ' ') || 'Entry'} ${sourceNumber}`)
        : e.description;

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
        description: cleanDescription,
        debit,
        credit,
        collection: collectionAmount,
        collectionClassification,
        runningBalance: Number(e.runningBalance),
        entryDate: e.entryDate,
        // Structured Line Items & Product Commercial Attributes:
        items: mappedItems,
        productName: firstItem
          ? (mappedItems.length > 1 ? `${firstItem.productName} (+${mappedItems.length - 1} more)` : firstItem.productName)
          : (entryTypeUpper === 'PR_ALLOCATION'
            ? (collectionAmount > 0 ? 'Provisional Receipt Collection' : 'PR Adjustment / Expense')
            : entryTypeUpper === 'PR_REVERSAL'
            ? 'PR Reversal'
            : e.entryType?.includes('PAYMENT') || e.entryType?.includes('RECEIPT')
            ? 'Payment Receipt'
            : entryTypeUpper === 'OPENING_BALANCE'
            ? 'Opening Balance'
            : '—'),
        descriptionSummary: firstItem?.description || cleanDescription || (e.entryType?.includes('PAYMENT') ? 'Commercial Receipt' : '—'),
        packSize: firstItem ? (mappedItems.length > 1 ? `${firstItem.packSize} (+more)` : firstItem.packSize) : '—',
        ctn: totalCtn > 0 ? totalCtn : (e.salesInvoice?.cartons || '—'),
        batchNumber: firstItem?.batchNumber || e.salesInvoice?.batchNumber || '—',
        quantity: totalQty > 0 ? totalQty : '—',
        price: firstItem?.price || '—',
        isAcknowledged: Boolean(e.salesInvoice?.salesOrder?.isAcknowledged),
        acknowledgement: e.salesInvoice?.salesOrder?.isAcknowledged ? 'Received' : 'Pending',
        salesOrderId: e.salesInvoice?.salesOrderId || e.salesInvoice?.salesOrder?.id || null,
        salesOrderNumber: e.salesInvoice?.salesOrder?.orderNumber || '—',
        salesOrderStatus: e.salesInvoice?.salesOrder?.status || null,
        schemeId: (isPrEntry && sourceId ? prSchemeMap.get(sourceId)?.schemeId : null) || e.salesInvoice?.salesOrder?.schemeId || null,
        schemeCode:
          firstItem?.schemeCode ||
          (isPrEntry && sourceId ? prSchemeMap.get(sourceId)?.schemeName : null) ||
          e.salesInvoice?.pricingPhase ||
          '—',
        discountPercent: firstItem?.discountPercent || 0,
        discountRupees: firstItem?.discountRupees || 0,
        returnCommissionPercent,
        returnCommissionAmount,
        grossBeforeCommission,
        // Historical financial posting & reversal audit metadata
        postingMode: e.postingMode || 'NORMAL',
        migrationRef: e.migrationRef || null,
        isReversed: Boolean(e.isReversed),
        reversedAt: e.reversedAt || null,
        reversedEntryId: e.reversedEntryId || null,
        createdAt: e.createdAt,
      };
    });

    const openingBalRounded = roundMoney(openingBalance);
    const totalSalesRounded = roundMoney(totalSales);
    const totalCollectionRounded = roundMoney(totalCollection);
    const salesReturnsRounded = roundMoney(salesReturns);
    const financialAdjustmentsRounded = roundMoney(financialAdjustments);
    const computedClosing = roundMoney(
      openingBalRounded + totalSalesRounded - totalCollectionRounded - salesReturnsRounded + financialAdjustmentsRounded,
    );
    const closingOutstandingBalance =
      !options?.fromDate && !options?.toDate
        ? roundMoney(Number(dealer.currentBalance ?? computedClosing))
        : computedClosing;
    const creditLimit = roundMoney(Number(dealer.creditLimit || 0));
    const availableCredit = computeAvailableCredit(creditLimit, closingOutstandingBalance);
    const netSales = Math.max(0, roundMoney(totalSalesRounded - salesReturnsRounded));
    const collectionPercent = computeCollectionPercent(totalCollectionRounded, netSales);

    return {
      dealer,
      entries: mappedEntries,
      summary: {
        openingBalance: openingBalRounded,
        totalSales: totalSalesRounded,
        netSales,
        totalCollection: totalCollectionRounded,
        salesReturns: salesReturnsRounded,
        financialAdjustments: financialAdjustmentsRounded,
        closingOutstandingBalance,
        creditLimit,
        availableCredit,
        collectionPercent,
      },
      openingBalance: openingBalRounded,
      totalSales: totalSalesRounded,
      totalCollection: totalCollectionRounded,
      salesReturns: salesReturnsRounded,
      financialAdjustments: financialAdjustmentsRounded,
      closingOutstandingBalance,
      currentBalance: closingOutstandingBalance,
      creditLimit,
      usedCredit: Math.max(0, closingOutstandingBalance),
      pendingCredit: availableCredit,
      availableCredit,
      collectionPercent,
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
   * Get current dealer balance (fast read from dealer record with optional company isolation).
   */
  async getDealerBalance(dealerId: string, companyId?: string): Promise<number> {
    const compFilter =
      companyId && companyId.trim() !== '' && companyId.toLowerCase() !== 'all'
        ? { companyId }
        : {};
    const dealer = await this.prisma.dealer.findFirst({
      where: { id: dealerId, ...compFilter },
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
                description: formatHistoricalRemark(inv.notes, `Sales Invoice ${inv.invoiceNumber}`),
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
