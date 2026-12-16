/**
 * SHEHSWAR ONE360 - Authoritative Collection Metrics & Display Sanitization Service
 *
 * Single Source of Truth for dealer collection calculation across:
 * - Market Performance Engine (Group -> Company -> Region -> Zone -> Territory -> Officer -> Dealer)
 * - Dealer Ledger & Sales Officer Ledger
 * - Consolidated Reporting
 * - Employee Cost / Officer Performance
 * - Credit Control & Financial Dashboards
 * - Mobile APIs
 *
 * Authoritative Rules:
 * 1. Collections are derived from posted financial transactions (DealerLedgerEntry + linked PR/Receipt metadata),
 *    never from hardcoded values or duplicate manual counters.
 * 2. Zero double counting: Cash/Bank receipts and PR allocations each produce one DealerLedgerEntry;
 *    FinancialTransaction PR-TX mirrors are never summed on top of PR allocations.
 * 3. Draft, Pending Allocation, Cancelled, and Reversed payments/PRs contribute 0 to collections.
 * 4. PRs with paymentMethod === 'OTHER' are treated as adjustments, NOT cash collections.
 * 5. For PRs containing expense lines (ProvisionalReceiptProduct where packSize === 'EXPENSE'),
 *    eligible cash collection = max(0, dealer credit - proportional expense total).
 *    Expense-only PRs contribute 0 to collections.
 * 6. Collection % = (Total Collection / Total Net Sales) * 100 (0 when Net Sales <= 0; NOT artificially capped at 100%).
 * 7. Company isolation is enforced on every query whenever companyId is specified.
 */
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';

export type CollectionClassification =
  | 'COLLECTION'
  | 'PARTIAL_CASH_PR'
  | 'EXPENSE_ONLY_PR'
  | 'ADJUSTMENT_PR'
  | 'REVERSED'
  | 'NON_COLLECTION';

export interface ClassifiedLedgerCollection {
  ledgerEntryId: string;
  collectionAmount: number;
  isCollection: boolean;
  classification: CollectionClassification;
  paymentMethod?: string | null;
  sourceVoucher?: string | null;
  prId?: string | null;
}

export interface DealerCollectionEvent {
  id: string;
  companyId: string;
  dealerId: string;
  entryDate: Date;
  amount: number;
  paymentMethod: string;
  sourceType: 'PAYMENT_RECEIPT' | 'PR_ALLOCATION';
  voucherNumber: string;
  salesOfficerId: string | null;
  territoryId: string | null;
  zoneId: string | null;
  regionId: string | null;
}

export interface DealerCollectionResult {
  totalCollection: number;
  byDealerId: Map<string, number>;
  byLedgerEntryId: Map<string, ClassifiedLedgerCollection>;
  events: DealerCollectionEvent[];
}

export function roundMoney(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

/**
 * Collection % = Total Collection / Total Net Sales * 100
 * - Safe when netSales <= 0 (returns 0 without division error)
 * - NOT artificially capped at 100% (prior-period recoveries may exceed 100%)
 */
export function computeCollectionPercent(totalCollection: number, netSales: number): number {
  if (!Number.isFinite(totalCollection) || !Number.isFinite(netSales) || netSales <= 0) {
    return 0;
  }
  return Math.round((totalCollection / netSales) * 10000) / 100;
}

/**
 * Available Credit = Approved Credit Limit - Applicable Outstanding Credit Exposure
 */
export function computeAvailableCredit(creditLimit: number, outstandingExposure: number): number {
  const limit = Number.isFinite(creditLimit) ? creditLimit : 0;
  const exposure = Math.max(0, Number.isFinite(outstandingExposure) ? outstandingExposure : 0);
  return roundMoney(Math.max(0, limit - exposure));
}

/**
 * Removes unnecessary internal entity codes from user-facing display names without modifying DB records.
 * Preserves product names, pack sizes (1000ML, 250gm, 70%), and business document references (SI-, SO-, PR-, SR-).
 *
 * Examples:
 *  "FG-000036 — Vilson 1000ML"        -> "Vilson 1000ML"
 *  "VEN-000001 — Al Nasar Fertilizer" -> "Al Nasar Fertilizer"
 *  "CH-001 — Sultan Traders"          -> "Sultan Traders"
 *  "WH-001 — Faisalabad Warehouse"    -> "Faisalabad Warehouse"
 *  "EXP-0004 — Outward Freight"       -> "Outward Freight"
 *  "Sultan Traders (CH-001)"          -> "Sultan Traders"
 */
export function stripInternalEntityCode(raw?: string | null): string {
  if (!raw) return '';
  let text = String(raw).trim();
  if (!text) return '';

  // 1. Strip bracketed internal codes e.g. "[FG-000036] Vilson 1000ML"
  text = text.replace(/\[(?!(?:PR|SI|SO|SR|INV|JV|PO|GRN|GP|DRCPT|VPAY|IC|REV|BATCH|DP|CR|BR|CP|BP)[-_])[A-Z]{1,6}[-_]\d{2,10}(?:[-_][A-Z0-9]{1,6})?\]\s*/gi, '');

  // 2. Strip leading or inline entity code + separator ("—", "–", " - ", ":", "|")
  // Excludes business document prefixes (PR, SI, SO, SR, INV, JV, PO, GRN, GP, DRCPT, IC, REV, BATCH, DP, CR, BR, CP, BP)
  const entityCodePrefixRe =
    /(?:^|(?<=\s))(?!(?:PR|SI|SO|SR|INV|JV|PO|GRN|GP|DRCPT|VPAY|IC|REV|BATCH|DP|CR|BR|CP|BP)[-_])(?:[A-Z]{1,6}[-_]\d{2,10}(?:[-_][A-Z0-9]{1,6})?|\d{2,3}-\d{2,3}-\d{2,5})\s*(?:[—–:|]|-\s+)\s*/gi;
  if (entityCodePrefixRe.test(text)) {
    const stripped = text.replace(entityCodePrefixRe, '').replace(/\s{2,}/g, ' ').trim();
    if (stripped.length > 0) {
      text = stripped;
    }
  }

  // 3. Strip parenthesized internal entity codes e.g. "Sultan Traders (CH-001)" or "Vilson (FG-000036)"
  text = text
    .replace(/\s*\((?!(?:PR|SI|SO|SR|INV|JV|PO|GRN|GP|DRCPT|VPAY|IC|REV|BATCH|DP|CR|BR|CP|BP)[-_])[A-Z]{1,6}[-_]\d{2,10}(?:[-_][A-Z0-9]{1,6})?\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // 4. Strip trailing raw UUIDs if accidentally concatenated
  text = text.replace(/\s*\(?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\)?\s*$/i, '').trim();

  return text;
}

/**
 * Formats historical import / intercompany structured remarks into concise human-readable text
 * without modifying underlying database values.
 */
export function formatHistoricalRemark(raw?: string | null, fallback = ''): string {
  if (!raw) return fallback;
  const text = String(raw).trim();
  if (!text) return fallback;

  const isLegacyTagged = /^\[LEGACY-[^\]]+\]/i.test(text);
  const looksLikeRawJson = text.startsWith('{') && text.endsWith('}');

  if (isLegacyTagged || looksLikeRawJson) {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[0]);
        const parts: string[] = [];
        const isCreditNote = /^\[LEGACY-CNT/i.test(text) || fallback.toLowerCase().includes('return');
        const region = parsed?.invoice?.sourceRegion || parsed?.sourceRegion || parsed?.region;
        const source = parsed?.source || parsed?.invoice?.sourceFile;
        const label = isCreditNote ? 'Historical Sales Return' : 'Historical Import';
        parts.push(region ? `${label} (${region})` : label);
        if (source) parts.push(`Source: ${source}`);
        return stripInternalEntityCode(parts.join(' • ')) || fallback;
      } catch {
        const prefixFree = text.replace(/^\[LEGACY-[^\]]+\]\s*/i, '').trim();
        return prefixFree.startsWith('{')
          ? (fallback || 'Historical Import Record')
          : (stripInternalEntityCode(prefixFree) || fallback);
      }
    }
    return fallback || 'Historical Import Record';
  }

  if (text.includes('[INTERCOMPANY_TRANSFER]')) {
    const pipeIdx = text.lastIndexOf('|');
    if (pipeIdx !== -1) {
      const trailing = text.slice(pipeIdx + 1).trim();
      if (trailing && !trailing.startsWith('{')) {
        return `Intercompany Transfer — ${stripInternalEntityCode(trailing)}`;
      }
    }
    return 'Intercompany Transfer';
  }

  return stripInternalEntityCode(text) || fallback;
}

@Injectable()
export class CollectionMetricsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Authoritative dealer collection calculation for any company/dealer/date scope.
   * Deduplicates transactions and applies expense-line & reversal exclusions consistently.
   */
  async getDealerCollections(params: {
    companyId?: string;
    dealerIds?: string[];
    startDate?: Date;
    endDate?: Date;
  }): Promise<DealerCollectionResult> {
    const compFilter =
      params.companyId && params.companyId.trim() !== '' && params.companyId.toLowerCase() !== 'all'
        ? { companyId: params.companyId }
        : {};

    if (params.dealerIds && params.dealerIds.length === 0) {
      return {
        totalCollection: 0,
        byDealerId: new Map(),
        byLedgerEntryId: new Map(),
        events: [],
      };
    }

    const dealerFilter = params.dealerIds ? { dealerId: { in: params.dealerIds } } : {};
    const dateFilter: any = {};
    if (params.startDate) dateFilter.gte = params.startDate;
    if (params.endDate) dateFilter.lte = params.endDate;
    const entryDateWhere = params.startDate || params.endDate ? { entryDate: dateFilter } : {};

    // 1. Fetch all payment / PR ledger entries in scope
    const ledgerEntries = await this.prisma.dealerLedgerEntry.findMany({
      where: {
        ...compFilter,
        ...dealerFilter,
        ...entryDateWhere,
        entryType: { in: ['PAYMENT_RECEIPT', 'PR_ALLOCATION', 'PR_REVERSAL', 'PAYMENT_REVERSAL', 'COLLECTION_REVERSAL'] },
      },
      include: {
        dealerPayment: {
          select: {
            id: true,
            status: true,
            paymentType: true,
            receiptNumber: true,
            salesOfficerId: true,
          },
        },
        dealer: {
          select: {
            id: true,
            companyId: true,
            territoryId: true,
            assignedFieldOfficerId: true,
            territory: {
              select: {
                id: true,
                zoneId: true,
                managerId: true,
                zone: {
                  select: {
                    id: true,
                    regionId: true,
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }],
    });

    // 2. Collect referenced PR IDs and allocation IDs to evaluate PR status, paymentMethod, and expense lines
    const prIds = new Set<string>();
    const prAllocationIds = new Set<string>();
    const seenPaymentReceiptIds = new Set<string>();

    for (const e of ledgerEntries) {
      if (e.dealerPaymentId) seenPaymentReceiptIds.add(e.dealerPaymentId);
      if (e.entryType === 'PR_ALLOCATION' || e.entryType === 'PR_REVERSAL') {
        if (e.referenceId && /^[0-9a-f-]{36}$/i.test(e.referenceId)) {
          prIds.add(e.referenceId);
        }
        if (e.provisionalReceiptAllocationId) {
          prAllocationIds.add(e.provisionalReceiptAllocationId);
        }
      }
    }

    // Resolve any PR IDs via provisionalReceiptAllocationId
    const allocToPrMap = new Map<string, { prId: string; status: string; allocatedAmount: number }>();
    if (prAllocationIds.size > 0) {
      const allocs = await this.prisma.provisionalReceiptAllocation.findMany({
        where: { id: { in: Array.from(prAllocationIds) } },
        select: { id: true, provisionalReceiptId: true, status: true, allocatedAmount: true },
      });
      for (const a of allocs) {
        allocToPrMap.set(a.id, {
          prId: a.provisionalReceiptId,
          status: a.status,
          allocatedAmount: Number(a.allocatedAmount || 0),
        });
        prIds.add(a.provisionalReceiptId);
      }
    }

    // Load referenced ProvisionalReceipts with their expense lines and posted allocations
    const prMap = new Map<
      string,
      {
        id: string;
        prNumber: string;
        status: string;
        paymentMethod: string;
        totalAmount: number;
        salesOfficerId: string | null;
        regionId: string | null;
        territoryId: string | null;
        expenseTotal: number;
        totalPostedAllocated: number;
      }
    >();

    if (prIds.size > 0) {
      const prs = await this.prisma.provisionalReceipt.findMany({
        where: { id: { in: Array.from(prIds) } },
        select: {
          id: true,
          prNumber: true,
          status: true,
          paymentMethod: true,
          totalAmount: true,
          salesOfficerId: true,
          regionId: true,
          territoryId: true,
          products: {
            where: { packSize: 'EXPENSE' },
            select: { amount: true },
          },
          allocations: {
            where: { status: 'POSTED' },
            select: { allocatedAmount: true },
          },
        },
      });

      for (const pr of prs) {
        const expenseTotal = pr.products.reduce((s, p) => s + Number(p.amount || 0), 0);
        const totalPostedAllocated = pr.allocations.reduce((s, a) => s + Number(a.allocatedAmount || 0), 0);
        prMap.set(pr.id, {
          id: pr.id,
          prNumber: pr.prNumber,
          status: (pr.status || '').toUpperCase(),
          paymentMethod: (pr.paymentMethod || 'CASH').toUpperCase(),
          totalAmount: Number(pr.totalAmount || 0),
          salesOfficerId: pr.salesOfficerId || null,
          regionId: pr.regionId || null,
          territoryId: pr.territoryId || null,
          expenseTotal: roundMoney(expenseTotal),
          totalPostedAllocated: roundMoney(totalPostedAllocated),
        });
      }
    }

    // Also track any PR_REVERSAL referenceIds in the entire company (in case reversal happened outside the date range)
    const reversedPrRefIds = new Set<string>();
    if (prIds.size > 0) {
      const prReversals = await this.prisma.dealerLedgerEntry.findMany({
        where: {
          ...compFilter,
          entryType: 'PR_REVERSAL',
          referenceId: { in: Array.from(prIds) },
        },
        select: { referenceId: true, provisionalReceiptAllocationId: true },
      });
      for (const rev of prReversals) {
        if (rev.referenceId) reversedPrRefIds.add(rev.referenceId);
      }
    }

    const byDealerId = new Map<string, number>();
    const byLedgerEntryId = new Map<string, ClassifiedLedgerCollection>();
    const events: DealerCollectionEvent[] = [];
    const seenEventKeys = new Set<string>();
    const excludedPaymentIds = new Set<string>();
    let totalCollection = 0;

    const addDealerAmount = (dealerId: string, amt: number) => {
      byDealerId.set(dealerId, roundMoney((byDealerId.get(dealerId) || 0) + amt));
      totalCollection = roundMoney(totalCollection + amt);
    };

    for (const e of ledgerEntries) {
      const credit = Number(e.credit || 0);
      const debit = Number(e.debit || 0);
      const entryType = (e.entryType || '').toUpperCase();

      if (entryType === 'PAYMENT_RECEIPT') {
        const receiptStatus = (e.dealerPayment?.status || '').toUpperCase();
        if (Boolean((e as any).isReversed) || ['DRAFT', 'CANCELLED', 'REVERSED'].includes(receiptStatus)) {
          if (e.dealerPaymentId) excludedPaymentIds.add(e.dealerPaymentId);
          byLedgerEntryId.set(e.id, {
            ledgerEntryId: e.id,
            collectionAmount: 0,
            isCollection: false,
            classification: 'REVERSED',
            paymentMethod: e.dealerPayment?.paymentType || 'CASH',
            sourceVoucher: e.voucherNumber,
          });
          continue;
        }

        const amount = roundMoney(Math.max(0, credit));
        byLedgerEntryId.set(e.id, {
          ledgerEntryId: e.id,
          collectionAmount: amount,
          isCollection: amount > 0,
          classification: amount > 0 ? 'COLLECTION' : 'NON_COLLECTION',
          paymentMethod: e.dealerPayment?.paymentType || 'CASH',
          sourceVoucher: e.voucherNumber,
        });

        if (amount > 0 && !seenEventKeys.has(`DLE:${e.id}`)) {
          seenEventKeys.add(`DLE:${e.id}`);
          addDealerAmount(e.dealerId, amount);
          events.push({
            id: e.id,
            companyId: e.companyId,
            dealerId: e.dealerId,
            entryDate: e.entryDate,
            amount,
            paymentMethod: (e.dealerPayment?.paymentType || 'CASH').toUpperCase(),
            sourceType: 'PAYMENT_RECEIPT',
            voucherNumber: e.voucherNumber,
            salesOfficerId:
              e.dealerPayment?.salesOfficerId ||
              e.dealer?.assignedFieldOfficerId ||
              e.dealer?.territory?.managerId ||
              null,
            territoryId: e.dealer?.territoryId || null,
            zoneId: e.dealer?.territory?.zoneId || null,
            regionId: e.dealer?.territory?.zone?.regionId || null,
          });
        }
        continue;
      }

      if (entryType === 'PR_ALLOCATION') {
        const allocMeta = e.provisionalReceiptAllocationId
          ? allocToPrMap.get(e.provisionalReceiptAllocationId)
          : undefined;
        const resolvedPrId = allocMeta?.prId || e.referenceId;
        const pr = resolvedPrId ? prMap.get(resolvedPrId) : undefined;

        const isPrReversed =
          Boolean((e as any).isReversed) ||
          (pr && ['DRAFT', 'PENDING_ALLOCATION', 'CANCELLED', 'REVERSED'].includes(pr.status)) ||
          allocMeta?.status === 'REVERSED' ||
          (resolvedPrId ? reversedPrRefIds.has(resolvedPrId) : false);

        if (isPrReversed) {
          byLedgerEntryId.set(e.id, {
            ledgerEntryId: e.id,
            collectionAmount: 0,
            isCollection: false,
            classification: 'REVERSED',
            paymentMethod: pr?.paymentMethod || null,
            sourceVoucher: pr?.prNumber || e.voucherNumber,
            prId: pr?.id || resolvedPrId || null,
          });
          continue;
        }

        if (pr && pr.paymentMethod === 'OTHER') {
          byLedgerEntryId.set(e.id, {
            ledgerEntryId: e.id,
            collectionAmount: 0,
            isCollection: false,
            classification: 'ADJUSTMENT_PR',
            paymentMethod: 'OTHER',
            sourceVoucher: pr.prNumber,
            prId: pr.id,
          });
          continue;
        }

        let eligibleAmount = credit;
        let classification: CollectionClassification = 'COLLECTION';

        if (pr && pr.expenseTotal > 0) {
          const prNetCash = Math.max(0, roundMoney(pr.totalAmount - pr.expenseTotal));
          if (prNetCash <= 0) {
            eligibleAmount = 0;
            classification = 'EXPENSE_ONLY_PR';
          } else {
            const allocBase = pr.totalPostedAllocated > 0 ? pr.totalPostedAllocated : pr.totalAmount;
            const share = allocBase > 0 ? Math.min(1, credit / allocBase) : 1;
            eligibleAmount = roundMoney(Math.min(credit, prNetCash * share));
            classification = eligibleAmount < credit ? 'PARTIAL_CASH_PR' : 'COLLECTION';
          }
        } else {
          eligibleAmount = roundMoney(Math.max(0, credit));
        }

        byLedgerEntryId.set(e.id, {
          ledgerEntryId: e.id,
          collectionAmount: eligibleAmount,
          isCollection: eligibleAmount > 0,
          classification: eligibleAmount > 0 ? classification : classification === 'COLLECTION' ? 'NON_COLLECTION' : classification,
          paymentMethod: pr?.paymentMethod || 'CASH',
          sourceVoucher: pr?.prNumber || e.voucherNumber,
          prId: pr?.id || resolvedPrId || null,
        });

        if (eligibleAmount > 0 && !seenEventKeys.has(`DLE:${e.id}`)) {
          seenEventKeys.add(`DLE:${e.id}`);
          addDealerAmount(e.dealerId, eligibleAmount);
          events.push({
            id: e.id,
            companyId: e.companyId,
            dealerId: e.dealerId,
            entryDate: e.entryDate,
            amount: eligibleAmount,
            paymentMethod: pr?.paymentMethod || 'CASH',
            sourceType: 'PR_ALLOCATION',
            voucherNumber: pr?.prNumber || e.voucherNumber,
            salesOfficerId:
              pr?.salesOfficerId ||
              e.dealer?.assignedFieldOfficerId ||
              e.dealer?.territory?.managerId ||
              null,
            territoryId: pr?.territoryId || e.dealer?.territoryId || null,
            zoneId: e.dealer?.territory?.zoneId || null,
            regionId: pr?.regionId || e.dealer?.territory?.zone?.regionId || null,
          });
        }
        continue;
      }

      if (entryType === 'PR_REVERSAL' || entryType === 'PAYMENT_REVERSAL' || entryType === 'COLLECTION_REVERSAL') {
        const resolvedPrId = e.referenceId;
        const pr = resolvedPrId ? prMap.get(resolvedPrId) : undefined;
        // If PR is already excluded (status === 'REVERSED' or reversedPrRefIds), reversal does NOT double-subtract
        byLedgerEntryId.set(e.id, {
          ledgerEntryId: e.id,
          collectionAmount: 0,
          isCollection: false,
          classification: 'REVERSED',
          paymentMethod: pr?.paymentMethod || null,
          sourceVoucher: pr?.prNumber || e.voucherNumber,
          prId: pr?.id || null,
        });

        // For standalone payment reversals (not PR reversals and not already excluded by payment status), deduct from collection
        const alreadyExcludedPayment = Boolean(
          (e.dealerPaymentId && excludedPaymentIds.has(e.dealerPaymentId)) ||
          (e.referenceId && excludedPaymentIds.has(e.referenceId)),
        );
        if (entryType !== 'PR_REVERSAL' && !alreadyExcludedPayment && debit > 0) {
          addDealerAmount(e.dealerId, -roundMoney(debit));
        }
      }
    }

    // 3. Safeguard for any historical CONFIRMED/POSTED DealerPaymentReceipt that lacks a DealerLedgerEntry
    //    (Never double counts because seenPaymentReceiptIds and ledgerEntries relation check exclude existing rows)
    const paymentDateWhere = params.startDate || params.endDate ? { paymentDate: dateFilter } : {};
    const orphanReceipts = await this.prisma.dealerPaymentReceipt.findMany({
      where: {
        ...compFilter,
        ...dealerFilter,
        ...paymentDateWhere,
        status: { in: ['CONFIRMED', 'POSTED'] },
        ...(seenPaymentReceiptIds.size > 0 ? { id: { notIn: Array.from(seenPaymentReceiptIds) } } : {}),
        ledgerEntries: { none: {} },
      },
      include: {
        dealer: {
          select: {
            id: true,
            companyId: true,
            territoryId: true,
            assignedFieldOfficerId: true,
            territory: {
              select: {
                id: true,
                zoneId: true,
                managerId: true,
                zone: { select: { id: true, regionId: true } },
              },
            },
          },
        },
      },
    });

    for (const r of orphanReceipts) {
      if ((r.receiptNumber || '').startsWith('PR-')) continue; // Never duplicate PRs
      const amount = roundMoney(Math.max(0, Number(r.amount || 0)));
      if (amount <= 0) continue;
      if (seenEventKeys.has(`DPR:${r.id}`)) continue;
      seenEventKeys.add(`DPR:${r.id}`);
      addDealerAmount(r.dealerId, amount);
      events.push({
        id: r.id,
        companyId: r.companyId,
        dealerId: r.dealerId,
        entryDate: r.paymentDate,
        amount,
        paymentMethod: (r.paymentType || 'CASH').toUpperCase(),
        sourceType: 'PAYMENT_RECEIPT',
        voucherNumber: r.receiptNumber,
        salesOfficerId:
          r.salesOfficerId ||
          r.dealer?.assignedFieldOfficerId ||
          r.dealer?.territory?.managerId ||
          null,
        territoryId: r.dealer?.territoryId || null,
        zoneId: r.dealer?.territory?.zoneId || null,
        regionId: r.dealer?.territory?.zone?.regionId || null,
      });
    }

    return {
      totalCollection: roundMoney(totalCollection),
      byDealerId,
      byLedgerEntryId,
      events,
    };
  }
}
