/**
 * SHEHSWAR ONE360 - Provisional Receipts (PR) Core Engine
 *
 * Implements the authoritative Provisional Receipt workflow:
 * - Unallocated Collection Clearing (Cash/Bank Receipt -> 103500 Collection Clearing)
 * - Dynamic Product Lines with Backend Decimal Arithmetic (Qty × Policy Rate)
 * - Multi-Dealer Allocation with strict validation (Allocated <= Received)
 * - Atomic Dealer Ledger Credit (`PR_ALLOCATION`) & Automatic Multi-tier Credit Release
 * - Full PR Reversal with Auditable Ledger Rollback (`PR_REVERSAL`)
 * - Duplicate PR Number Protection (Database Unique Constraint + Backend Validation)
 */
import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { FinanceService } from '../finance/finance.service';
import { DealerLedgerService } from '../ledger/dealer-ledger.service';
import { SalesOfficerReconciliationService } from '../finance/sales-officer-reconciliation.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { NotificationService } from '../../platform/notifications/notification.service';
import { AuthUser, NotificationChannel } from '@shehswar/types';
import { v7 as uuidv7 } from 'uuid';
import * as fs from 'fs';
import { filterDealersByFuzzyQuery } from '../sales/dealer-search.util';

export interface CreatePrProductDto {
  srNo?: number;
  finishedProductId?: string;
  productName: string;
  packSize: string;
  quantity: number;
  policyRate: number;
}

export interface CreatePrAllocationDto {
  type?: 'DEALER' | 'EXPENSE';
  dealerId?: string;
  partyCode?: string;
  dealerName?: string;
  regionId?: string;
  territoryId?: string;
  expenseProductId?: string;
  expenseName?: string;
  expenseHeadId?: string;
  expenseSubCategoryId?: string;
  expenseItemId?: string;
  headName?: string;
  subCategoryName?: string;
  itemName?: string;
  allocatedAmount: number;
  reference?: string;
  remarks?: string;
}

export interface CreateProvisionalReceiptDto {
  companyId: string;
  prNumber: string;
  receiptDate: string | Date;
  issueDate?: string | Date;
  name?: string;
  receivedFrom: string;
  partyDealerId?: string;
  partyCode?: string;
  address?: string;
  salesOfficerId?: string;
  salesOfficerName?: string;
  regionId?: string;
  territoryId?: string;
  zoneId?: string;
  paymentMethod: 'CASH' | 'CHEQUE' | 'DD' | 'ONLINE' | 'OTHER';
  paymentReferenceNumber?: string;
  bankName?: string;
  branchName?: string;
  bankAccountId?: string;
  schemeId?: string;
  schemeName?: string;
  submittedFrom?: 'WEB' | 'MOBILE' | string;
  totalAmount?: number;
  totalAmountInWords?: string;
  remarks?: string;
  attachmentUrl?: string;
  attachmentIds?: string[];
  products?: CreatePrProductDto[];
  allocations?: CreatePrAllocationDto[];
  autoPost?: boolean;
}

export interface UpdateProvisionalReceiptDto {
  receiptDate?: string | Date;
  issueDate?: string | Date;
  salesOfficerId?: string | null;
  territoryId?: string | null;
  regionId?: string | null;
  partyDealerId?: string | null;
  receivedFrom?: string;
  paymentMethod?: 'CASH' | 'CHEQUE' | 'DD' | 'ONLINE' | 'OTHER';
  paymentReferenceNumber?: string | null;
  bankName?: string | null;
  branchName?: string | null;
  schemeId?: string | null;
  schemeName?: string | null;
  totalAmount?: number;
  remarks?: string | null;
}

@Injectable()
export class ProvisionalReceiptsService {
  private readonly logger = new Logger(ProvisionalReceiptsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly financeService: FinanceService,
    private readonly dealerLedgerService: DealerLedgerService,
    @Optional() private readonly geoScope?: GeoScopeService,
    @Optional() private readonly notificationService?: NotificationService,
    @Optional() private readonly soReconciliationService?: SalesOfficerReconciliationService,
  ) {}

  private async syncToSalesOfficerReconciliationSafe(
    prId: string,
    action: 'PR_CREATED' | 'PR_APPROVED' | 'PR_REJECTED' | 'PR_RESUBMITTED' | 'PR_UPDATED' | 'PR_REVERSED',
    actor?: AuthUser,
  ) {
    if (!this.soReconciliationService?.syncFromProvisionalReceipt) return;
    try {
      await this.soReconciliationService.syncFromProvisionalReceipt(prId, action, actor);
    } catch (err: any) {
      this.logger.warn(`SO Reconciliation auto-sync warning for PR ${prId} (${action}): ${err?.message || err}`);
    }
  }

  private async resolveSchemeSnapshot(
    companyId: string,
    schemeId?: string | null,
    providedName?: string | null,
  ): Promise<{ schemeId: string | null; schemeName: string | null }> {
    const cleanId = schemeId && String(schemeId).trim() ? String(schemeId).trim() : null;
    const cleanName = providedName && String(providedName).trim() ? String(providedName).trim() : null;
    if (!cleanId) {
      return { schemeId: null, schemeName: cleanName };
    }
    const sc = await this.prisma.pricingScheme.findFirst({
      where: { id: cleanId, companyId },
      select: { id: true, shortCode: true, code: true, name: true },
    });
    if (sc) {
      const label = sc.shortCode && sc.name && sc.shortCode !== sc.name
        ? `${sc.shortCode} — ${sc.name}`
        : sc.shortCode || sc.name || sc.code;
      return { schemeId: sc.id, schemeName: cleanName || label };
    }
    // Preserve historical scheme snapshot if schemeId belongs to org or was archived
    const fallback = await this.prisma.pricingScheme.findUnique({
      where: { id: cleanId },
      select: { id: true, shortCode: true, code: true, name: true },
    });
    if (fallback) {
      const label = fallback.shortCode && fallback.name && fallback.shortCode !== fallback.name
        ? `${fallback.shortCode} — ${fallback.name}`
        : fallback.shortCode || fallback.name || fallback.code;
      return { schemeId: fallback.id, schemeName: cleanName || label };
    }
    return { schemeId: cleanId, schemeName: cleanName };
  }

  private async notifyPrApprovers(
    organizationId: string,
    companyId: string,
    prId: string,
    prNumber: string,
    title: string,
    body: string,
  ) {
    try {
      if (!this.prisma?.user?.findMany || !this.notificationService?.dispatch) return;
      const approvers = await this.prisma.user.findMany({
        where: {
          organizationId,
          isActive: true,
          OR: [
            { isSuperAdmin: true },
            {
              companyId,
              userRoles: {
                some: {
                  role: { code: { in: ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN', 'ROLE_FINANCE_MGR', 'ROLE_ACCOUNTANT'] } },
                },
              },
            },
          ],
        },
        select: { id: true },
        take: 15,
      });
      await Promise.all(
        approvers.map((a) =>
          this.notificationService!
            .dispatch({
              recipientId: a.id,
              organizationId,
              companyId,
              templateCode: 'PR_PENDING_APPROVAL',
              channel: NotificationChannel.IN_APP,
              title,
              body,
              data: { prId, prNumber, category: 'COLLECTION' },
            })
            .catch(() => undefined),
        ),
      );
    } catch {
      // non-blocking
    }
  }

  /**
   * Helper to convert numbers to words (Pakistani Rupees convention)
   */
  private numberToWords(num: number): string {
    const a = [
      '', 'One ', 'Two ', 'Three ', 'Four ', 'Five ', 'Six ', 'Seven ', 'Eight ', 'Nine ', 'Ten ',
      'Eleven ', 'Twelve ', 'Thirteen ', 'Fourteen ', 'Fifteen ', 'Sixteen ', 'Seventeen ', 'Eighteen ', 'Nineteen '
    ];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

    const inWords = (n: number): string => {
      if (n === 0) return '';
      if (n < 20) return a[n] || '';
      if (n < 100) return (b[Math.floor(n / 10)] || '') + (n % 10 !== 0 ? ' ' + (a[n % 10] || '') : ' ');
      if (n < 1000) return (a[Math.floor(n / 100)] || '') + 'Hundred ' + (n % 100 !== 0 ? 'and ' + inWords(n % 100) : '');
      if (n < 100000) return inWords(Math.floor(n / 1000)) + 'Thousand ' + (n % 1000 !== 0 ? ' ' + inWords(n % 1000) : '');
      if (n < 10000000) return inWords(Math.floor(n / 100000)) + 'Lakh ' + (n % 100000 !== 0 ? ' ' + inWords(n % 100000) : '');
      return inWords(Math.floor(n / 10000000)) + 'Crore ' + (n % 10000000 !== 0 ? ' ' + inWords(n % 10000000) : '');
    };

    const rounded = Math.floor(num);
    const words = inWords(rounded).trim();
    return words ? `${words} Rupees Only` : 'Zero Rupees';
  }

  /**
   * Create a Provisional Receipt (PR)
   * Calculates product row amounts (Qty × Policy Rate)
   * Validates duplicate PR Number in company scope
   */
  async createProvisionalReceipt(
    organizationId: string,
    dto: CreateProvisionalReceiptDto,
    userId?: string,
    actor?: AuthUser,
  ) {
    // Enforce Geo-RBAC dealer ownership check for field users
    if (actor && this.geoScope && dto.partyDealerId) {
      await this.geoScope.assertDealerAccess(actor, dto.companyId, dto.partyDealerId);
    }

    // Security rule: Sales Officers & Regional Managers can NEVER self-post PRs
    const canSelfPost = actor && this.geoScope ? this.geoScope.canApproveProvisionalReceipt(actor) : true;
    const effectiveAutoPost = Boolean(dto.autoPost && canSelfPost);

    // Auto-generate sequential PR number if blank (safe for mobile)
    let rawPrNum = (dto.prNumber || '').trim();
    if (!rawPrNum) {
      const next = await this.getNextPrNumber(dto.companyId);
      rawPrNum = next.prNumber;
    }
    const prNumberClean = rawPrNum.toUpperCase();

    // 1. Strict Duplicate Check on PR Number
    const existing = await this.prisma.provisionalReceipt.findUnique({
      where: {
        companyId_prNumber: {
          companyId: dto.companyId,
          prNumber: prNumberClean,
        },
      },
    });

    if (existing) {
      throw new ConflictException(
        `PR Number "${prNumberClean}" already exists. Please enter a different PR number.`,
      );
    }

    // 2. Fetch master data context if partyDealerId is provided
    let derivedPartyCode = dto.partyCode;
    let derivedRegionId = dto.regionId;
    let derivedTerritoryId = dto.territoryId;
    let derivedSalesOfficerId = dto.salesOfficerId || undefined;

    if (dto.partyDealerId) {
      const dealer = await this.prisma.dealer.findFirst({
        where: { id: dto.partyDealerId, companyId: dto.companyId },
        include: { territory: { include: { zone: true } } },
      });
      if (!dealer) {
        throw new NotFoundException('Selected dealer does not exist in the active company.');
      }
      derivedPartyCode = derivedPartyCode || dealer.code;
      derivedTerritoryId = derivedTerritoryId || dealer.territoryId || undefined;
      derivedRegionId = derivedRegionId || dealer.territory?.zone?.regionId || undefined;
      if (!derivedSalesOfficerId) {
        derivedSalesOfficerId =
          (actor && this.geoScope?.isStrictlySalesOfficer(actor) ? actor.id : undefined) ||
          dealer.assignedFieldOfficerId ||
          dealer.territory?.managerId ||
          undefined;
      }
    } else if (!derivedSalesOfficerId && actor && this.geoScope?.isStrictlySalesOfficer(actor)) {
      derivedSalesOfficerId = actor.id;
    }

    const schemeSnap = await this.resolveSchemeSnapshot(dto.companyId, dto.schemeId, dto.schemeName);
    const resolvedSchemeId = schemeSnap.schemeId;
    const resolvedSchemeName = schemeSnap.schemeName;

    // 3. Process Product Lines (Backend Arithmetic Qty × Rate)
    let calculatedProductTotal = 0;
    const processedProducts: Array<{
      id: string;
      srNo: number;
      finishedProductId?: string | null;
      productName: string;
      packSize: string;
      quantity: number;
      policyRate: number;
      amount: number;
    }> = [];

    if (dto.products && dto.products.length > 0) {
      dto.products.forEach((p, idx) => {
        const qty = Number(p.quantity || 0);
        const rate = Number(p.policyRate || 0);
        const amount = Math.round(qty * rate * 100) / 100;
        calculatedProductTotal += amount;

        processedProducts.push({
          id: uuidv7(),
          srNo: p.srNo || idx + 1,
          finishedProductId: p.finishedProductId || null,
          productName: p.productName.trim(),
          packSize: p.packSize.trim(),
          quantity: qty,
          policyRate: rate,
          amount,
        });
      });
    }

    // 4. Validate initial allocations (Dealers and Expenses)
    let totalAllocated = 0;
    const dealerAllocations: Array<{
      id: string;
      dealerId: string;
      partyCode?: string | null;
      dealerName?: string | null;
      regionId?: string | null;
      territoryId?: string | null;
      allocatedAmount: number;
      reference?: string | null;
      remarks?: string | null;
      status: string;
    }> = [];

    const expenseAllocations: Array<{
      id: string;
      expenseProductId?: string | null;
      expenseName: string;
      expenseHeadId?: string | null;
      expenseSubCategoryId?: string | null;
      expenseItemId?: string | null;
      headName?: string | null;
      subCategoryName?: string | null;
      itemName?: string | null;
      allocatedAmount: number;
      reference?: string | null;
      remarks?: string | null;
    }> = [];

    if (dto.allocations && dto.allocations.length > 0) {
      for (const a of dto.allocations) {
        const amt = Math.round(Number(a.allocatedAmount) * 100) / 100;
        if (amt <= 0) continue;
        totalAllocated += amt;

        if (a.type === 'EXPENSE' || (!a.dealerId && (a.expenseName || a.expenseProductId || a.expenseHeadId))) {
          expenseAllocations.push({
            id: uuidv7(),
            expenseProductId: a.expenseProductId || null,
            expenseName: a.itemName || a.expenseName || a.remarks || 'Expense',
            expenseHeadId: a.expenseHeadId || null,
            expenseSubCategoryId: a.expenseSubCategoryId || null,
            expenseItemId: a.expenseItemId || null,
            headName: a.headName || null,
            subCategoryName: a.subCategoryName || null,
            itemName: a.itemName || null,
            allocatedAmount: amt,
            reference: a.reference || null,
            remarks: a.remarks || null,
          });
        } else if (a.dealerId) {
          dealerAllocations.push({
            id: uuidv7(),
            dealerId: a.dealerId,
            partyCode: a.partyCode || null,
            dealerName: a.dealerName || null,
            regionId: a.regionId || null,
            territoryId: a.territoryId || null,
            allocatedAmount: amt,
            reference: a.reference || null,
            remarks: a.remarks || null,
            status: 'POSTED',
          });
        }
      }
    }

    // Determine final total amount (from explicit totalAmount, or sum of expense allocations)
    const totalAmount =
      Number(dto.totalAmount || 0) > 0
        ? Math.round(Number(dto.totalAmount) * 100) / 100
        : totalAllocated > 0
        ? totalAllocated
        : calculatedProductTotal > 0
        ? calculatedProductTotal
        : 0;

    if (totalAmount <= 0) {
      throw new BadRequestException('Provisional Receipt Total Amount must be greater than zero');
    }

    // In the single-dealer PR workflow, Dealer is selected only at the top header.
    // Automatically credit the Dealer Ledger for the full PR amount with the Main PR Description.
    if (dto.partyDealerId && dealerAllocations.length === 0) {
      dealerAllocations.push({
        id: uuidv7(),
        dealerId: dto.partyDealerId,
        partyCode: derivedPartyCode || null,
        dealerName: dto.name || dto.receivedFrom || null,
        regionId: derivedRegionId || null,
        territoryId: derivedTerritoryId || null,
        allocatedAmount: totalAmount,
        reference: prNumberClean,
        remarks: dto.remarks || null, // Main PR Description saved in Dealer Ledger!
        status: 'POSTED',
      });
    }

    const totalAmountInWords = dto.totalAmountInWords || this.numberToWords(totalAmount);
    const receiptDate = new Date(dto.receiptDate);
    const issueDate = dto.issueDate ? new Date(dto.issueDate) : receiptDate;

    // Fix: Only mark FULLY_ALLOCATED when actually posted; pending PRs remain UNALLOCATED with zero ledger impact
    const finalAllocated = effectiveAutoPost ? totalAmount : 0;
    const unallocatedAmount = effectiveAutoPost ? 0 : totalAmount;
    const allocationStatus = effectiveAutoPost ? 'FULLY_ALLOCATED' : 'UNALLOCATED';
    const initialStatus = effectiveAutoPost ? 'POSTED' : 'PENDING_APPROVAL';

    // Preserve submitted expense lines on pending PRs so Finance can review and post them upon approval
    if (!effectiveAutoPost && expenseAllocations.length > 0) {
      expenseAllocations.forEach((ea, idx) => {
        processedProducts.push({
          id: uuidv7(),
          srNo: processedProducts.length + idx + 1,
          finishedProductId: null,
          productName: ea.remarks ? `${ea.expenseName} — ${ea.remarks}` : ea.expenseName,
          packSize: 'EXPENSE',
          quantity: 1,
          policyRate: ea.allocatedAmount,
          amount: ea.allocatedAmount,
        });
      });
    }

    const attachmentIds = Array.isArray(dto.attachmentIds) ? dto.attachmentIds.filter(Boolean) : [];
    const effectiveAttachmentUrl =
      dto.attachmentUrl || (attachmentIds.length > 0 ? `/api/v1/attachments/${attachmentIds[0]}/file` : null);

    const createdPr = await this.prisma.$transaction(async (tx) => {
      // Create PR header and products
      const pr = await tx.provisionalReceipt.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId: dto.companyId,
          prNumber: prNumberClean,
          receiptDate,
          issueDate,
          name: dto.name || null,
          receivedFrom: (dto.receivedFrom || '').trim() || 'Dealer',
          partyDealerId: dto.partyDealerId || null,
          partyCode: derivedPartyCode || null,
          address: dto.address || null,
          salesOfficerId: derivedSalesOfficerId || null,
          regionId: derivedRegionId || null,
          territoryId: derivedTerritoryId || null,
          paymentMethod: dto.paymentMethod,
          paymentReferenceNumber: dto.paymentReferenceNumber || null,
          bankName: dto.bankName || null,
          branchName: dto.branchName || null,
          bankAccountId: dto.bankAccountId || null,
          schemeId: resolvedSchemeId,
          schemeName: resolvedSchemeName,
          submittedFrom: dto.submittedFrom || 'WEB',
          totalAmount,
          totalAmountInWords,
          allocatedAmount: finalAllocated,
          unallocatedAmount,
          allocationStatus,
          status: initialStatus,
          remarks: dto.remarks || null,
          attachmentUrl: effectiveAttachmentUrl,
          createdById: userId || null,
          approvedById: effectiveAutoPost ? userId || null : null,
          approvedAt: effectiveAutoPost ? new Date() : null,
          postedById: effectiveAutoPost ? userId || null : null,
          postedAt: effectiveAutoPost ? new Date() : null,
          products: {
            create: processedProducts,
          },
        },
        include: {
          products: true,
          company: true,
        },
      });

      // Link any pre-uploaded persistent attachments to this PR (prevent reassigning another user's or another PR's attachment)
      if (attachmentIds.length > 0 && (tx as any).documentAttachment?.updateMany) {
        const isAdminLink = actor && this.geoScope ? this.geoScope.isAdminOrSuper(actor) : false;
        await (tx as any).documentAttachment.updateMany({
          where: {
            id: { in: attachmentIds },
            companyId: dto.companyId,
            OR: [{ provisionalReceiptId: null }, { provisionalReceiptId: pr.id }],
            ...(!isAdminLink && (actor?.id || userId) ? { uploadedById: actor?.id || userId } : {}),
          },
          data: {
            entityType: 'PROVISIONAL_RECEIPT',
            entityId: pr.id,
            provisionalReceiptId: pr.id,
          },
        });
      }

      // Post initial Collection Clearing GL journal entry ONLY if effectiveAutoPost is true and paymentMethod is NOT 'OTHER'
      if (effectiveAutoPost && dto.paymentMethod !== 'OTHER') {
        await this.postInitialReceiptAccounting(tx, organizationId, pr, userId);
      }

      // If initial dealer allocations were provided and effectiveAutoPost is true, post them to Dealer Ledger
      let firstDealerJournalId: string | null = null;
      if (effectiveAutoPost && dealerAllocations.length > 0) {
        for (const alloc of dealerAllocations) {
          const allocRecord = await this.executeDealerAllocation(
            tx,
            organizationId,
            pr,
            alloc,
            userId,
          );
          if (allocRecord?.journalEntryId && !firstDealerJournalId) {
            firstDealerJournalId = allocRecord.journalEntryId;
          }
        }
      }

      // If initial expense allocations were provided and effectiveAutoPost is true, post them to Expense Ledger
      if (effectiveAutoPost && expenseAllocations.length > 0) {
        for (const alloc of expenseAllocations) {
          await this.executeExpenseAllocation(
            tx,
            organizationId,
            pr,
            alloc,
            userId,
          );
        }
      }

      if (effectiveAutoPost && dto.paymentMethod === 'OTHER' && firstDealerJournalId) {
        await tx.provisionalReceipt.update({
          where: { id: pr.id },
          data: {
            journalEntryId: firstDealerJournalId,
          },
        });
      }

      return this.getProvisionalReceiptById(pr.id, tx);
    });

    // Notify Finance/Admin approvers when a PR is submitted for approval
    if (!effectiveAutoPost) {
      await this.notifyPrApprovers(
        organizationId,
        dto.companyId,
        createdPr.id,
        createdPr.prNumber,
        'New Provisional Receipt Pending Approval',
        `PR ${createdPr.prNumber} for ${createdPr.receivedFrom} (PKR ${totalAmount.toLocaleString()}) was submitted and awaits approval.`,
      );
    }

    // Automatically integrate PR into the collecting Sales Officer's Reconciliation Ledger (zero GL impact)
    await this.syncToSalesOfficerReconciliationSafe(createdPr.id, 'PR_CREATED', actor);

    return createdPr;
  }

  /**
   * Post initial PR Receipt accounting:
   * Debit: Cash (101000) or Bank (102000)
   * Credit: Collection Clearing (103500)
   */
  private async postInitialReceiptAccounting(
    tx: any,
    organizationId: string,
    pr: any,
    userId?: string,
  ) {
    const isBank = ['BANK', 'CHEQUE', 'DD', 'ONLINE'].includes(pr.paymentMethod);
    const cashOrBankCode = isBank ? '102000' : '101000';
    const clearingAccountCode = '103500';

    const journal = await this.financeService.postJournalEntry(tx, {
      organizationId,
      companyId: pr.companyId,
      sourceType: 'DEALER_PAYMENT',
      sourceId: pr.id,
      referenceType: 'PROVISIONAL_RECEIPT',
      referenceNumber: pr.prNumber,
      description: `PR [${pr.prNumber}]: Receipt from ${pr.receivedFrom} via ${pr.paymentMethod}`,
      entryDate: pr.receiptDate,
      createdById: userId,
      lines: [
        {
          accountCode: cashOrBankCode,
          debit: Number(pr.totalAmount),
          credit: 0,
          description: `Cash/Bank received for PR ${pr.prNumber}`,
        },
        {
          accountCode: clearingAccountCode,
          debit: 0,
          credit: Number(pr.totalAmount),
          description: `Collection clearing for PR ${pr.prNumber}`,
        },
      ],
    });

    await tx.provisionalReceipt.update({
      where: { id: pr.id },
      data: {
        journalEntryId: journal.id,
        status: pr.allocationStatus === 'FULLY_ALLOCATED' ? 'POSTED' : 'PENDING_ALLOCATION',
        postedAt: new Date(),
        postedById: userId || null,
      },
    });

    // Authoritatively update bank account balance if payment method is BANK and bankAccountId is present
    if (isBank && pr.bankAccountId) {
      const bankAcc = await tx.bankAccount.findUnique({
        where: { id: pr.bankAccountId },
      });
      if (bankAcc) {
        await tx.bankAccount.update({
          where: { id: bankAcc.id },
          data: {
            currentBalance: {
              increment: Number(pr.totalAmount),
            },
          },
        });
      }
    }

    // Atomic Cash & Bank Transaction Integration
    const mainAcc = await this.financeService.resolveAccount(
      tx,
      organizationId,
      pr.companyId,
      cashOrBankCode,
    );
    const clearingAcc = await this.financeService.resolveAccount(
      tx,
      organizationId,
      pr.companyId,
      clearingAccountCode,
    );

    if (mainAcc && clearingAcc) {
      await tx.financialTransaction.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId: pr.companyId,
          voucherNumber: `PR-TX-${pr.prNumber}`,
          transactionType: isBank ? 'BANK_RECEIPT' : 'CASH_RECEIPT',
          transactionDate: pr.receiptDate,
          partyType: 'DEALER',
          partyId: pr.partyDealerId || null,
          partyName: pr.receivedFrom,
          amount: Number(pr.totalAmount),
          paymentMethod: pr.paymentMethod,
          accountId: mainAcc.id,
          contraAccountId: clearingAcc.id,
          bankAccountId: isBank ? pr.bankAccountId || null : null,
          bankName: pr.bankName || null,
          branchName: pr.branchName || null,
          referenceNumber: pr.prNumber,
          remarks: `Provisional Receipt [${pr.prNumber}] - ${pr.remarks || ''}`.trim(),
          status: 'POSTED',
          journalEntryId: journal.id,
          createdById: userId || null,
        },
      });
    }

    return journal;
  }

  /**
   * Helper to execute dealer allocation:
   * 1. Creates `ProvisionalReceiptAllocation`
   * 2. Writes `DealerLedgerEntry` (`PR_ALLOCATION`, credit: amount) -> reduces `dealer.currentBalance`
   * 3. Posts GL entry: Debit Collection Clearing (103500), Credit Accounts Receivable (103000)
   */
  private async executeDealerAllocation(
    tx: any,
    organizationId: string,
    pr: any,
    alloc: {
      dealerId: string;
      partyCode?: string | null;
      dealerName?: string | null;
      regionId?: string | null;
      territoryId?: string | null;
      allocatedAmount: number;
      reference?: string | null;
      remarks?: string | null;
    },
    userId?: string,
  ) {
    const dealer = await tx.dealer.findUnique({
      where: { id: alloc.dealerId },
      include: { territory: { include: { zone: true } } },
    });
    if (!dealer) throw new NotFoundException(`Dealer with ID ${alloc.dealerId} not found`);

    const allocationId = uuidv7();

    // 1. Post to Dealer Ledger (Credit reduces dealer outstanding balance!)
    const ledgerResult = await this.dealerLedgerService.postEntry(tx, {
      organizationId,
      companyId: pr.companyId,
      dealerId: alloc.dealerId,
      entryType: 'PR_ALLOCATION',
      referenceId: pr.id,
      voucherNumber: pr.prNumber,
      description: `PR Allocation [${pr.prNumber}] - ${alloc.remarks || dealer.name || pr.receivedFrom}`,
      debit: 0,
      credit: alloc.allocatedAmount,
      entryDate: pr.receiptDate,
      provisionalReceiptAllocationId: allocationId,
    });

    // 2. Post GL Entry: Debit 103500 (Collection Clearing -), Credit 103000 (Accounts Receivable -)
    const journal = await this.financeService.postJournalEntry(tx, {
      organizationId,
      companyId: pr.companyId,
      sourceType: 'DEALER_PAYMENT',
      sourceId: allocationId,
      referenceType: 'PR_DEALER_ALLOCATION',
      referenceNumber: `${pr.prNumber}-${dealer.code}`,
      description: `PR Allocation [${pr.prNumber}] to Dealer ${dealer.name}`,
      entryDate: pr.receiptDate,
      createdById: userId,
      lines: [
        {
          accountCode: '103500',
          debit: alloc.allocatedAmount,
          credit: 0,
          description: `Clearing allocated for PR ${pr.prNumber}`,
        },
        {
          accountCode: '103000',
          debit: 0,
          credit: alloc.allocatedAmount,
          dealerId: dealer.id,
          regionId: alloc.regionId || dealer.territory?.zone?.regionId || null,
          zoneId: dealer.territory?.zoneId || null,
          territoryId: alloc.territoryId || dealer.territoryId || null,
          description: `Receivable reduction for dealer ${dealer.name}`,
        },
      ],
    });

    // 3. Create allocation record
    const allocation = await tx.provisionalReceiptAllocation.create({
      data: {
        id: allocationId,
        provisionalReceiptId: pr.id,
        dealerId: alloc.dealerId,
        partyCode: alloc.partyCode || dealer.code,
        dealerName: alloc.dealerName || dealer.name,
        regionId: alloc.regionId || dealer.territory?.zone?.regionId || null,
        territoryId: alloc.territoryId || dealer.territoryId || null,
        allocatedAmount: alloc.allocatedAmount,
        reference: alloc.reference || null,
        remarks: alloc.remarks || null,
        status: 'POSTED',
        dealerLedgerEntryId: allocationId,
        journalEntryId: journal.id,
      },
    });

    this.logger.log(
      `PR ${pr.prNumber} allocated PKR ${alloc.allocatedAmount} to ${dealer.code} (${dealer.name}). New dealer balance: PKR ${ledgerResult.runningBalance}`,
    );

    return allocation;
  }

  /**
   * Helper to execute expense allocation:
   * 1. Creates `ProvisionalReceiptProduct` line for audit & document print
   * 2. Creates `FinancialTransaction` record in Expense Ledger (debit contra expense)
   * 3. Posts GL entry: Debit Operating Expense, Credit Collection Clearing (103500)
   */
  private async executeExpenseAllocation(
    tx: any,
    organizationId: string,
    pr: any,
    alloc: {
      id: string;
      expenseProductId?: string | null;
      expenseName: string;
      expenseHeadId?: string | null;
      expenseSubCategoryId?: string | null;
      expenseItemId?: string | null;
      headName?: string | null;
      subCategoryName?: string | null;
      itemName?: string | null;
      allocatedAmount: number;
      reference?: string | null;
      remarks?: string | null;
    },
    userId?: string,
  ) {
    const amount = alloc.allocatedAmount;
    const expenseName = alloc.itemName || alloc.expenseName || 'Operational Expense';

    // 1. Resolve Expense Head, Sub-Category, and Item metadata
    let mainDivision = 'SALES_EXPENSE';
    let headTitle = alloc.headName || expenseName;
    let subCatTitle = alloc.subCategoryName || null;
    let itemTitle = alloc.itemName || alloc.expenseName || expenseName;

    if (alloc.expenseHeadId) {
      const head = await tx.expenseHead.findUnique({
        where: { id: alloc.expenseHeadId },
        select: { name: true, mainDivision: true, glAccountId: true },
      });
      if (head) {
        mainDivision = head.mainDivision || mainDivision;
        headTitle = head.name || headTitle;
      }
    }
    if (alloc.expenseSubCategoryId) {
      const sc = await tx.expenseSubCategory.findUnique({
        where: { id: alloc.expenseSubCategoryId },
        select: { name: true },
      });
      if (sc) subCatTitle = sc.name;
    }
    if (alloc.expenseItemId) {
      const it = await tx.expenseItem.findUnique({
        where: { id: alloc.expenseItemId },
        select: { name: true },
      });
      if (it) itemTitle = it.name;
    }

    // 2. Create product/expense line on PR for audit & physical print
    await tx.provisionalReceiptProduct.create({
      data: {
        id: alloc.id,
        provisionalReceiptId: pr.id,
        srNo: 99,
        finishedProductId: alloc.expenseProductId && !alloc.expenseProductId.startsWith('STD-') ? alloc.expenseProductId : null,
        productName: `${headTitle}${subCatTitle ? ` / ${subCatTitle}` : ''} - ${itemTitle}`,
        packSize: 'EXPENSE',
        quantity: 1,
        policyRate: amount,
        amount,
      },
    });

    // 3. Resolve Contra Expense GL Account (e.g. 609000 Operating / Misc Expense) & Clearing Account (103500)
    const expenseAccount = await this.financeService.resolveAccount(
      tx,
      organizationId,
      pr.companyId,
      '609000',
    );

    const clearingAccount = await this.financeService.resolveAccount(
      tx,
      organizationId,
      pr.companyId,
      '103500',
    );

    // 4. Post GL Entry: Debit Operating Expense, Credit 103500 Collection Clearing
    const journal = await this.financeService.postJournalEntry(tx, {
      organizationId,
      companyId: pr.companyId,
      sourceType: 'EXPENSE',
      sourceId: alloc.id,
      referenceType: 'PR_EXPENSE_ALLOCATION',
      referenceNumber: `${pr.prNumber}-EXP`,
      description: `PR Expense [${pr.prNumber}] - ${headTitle} (${itemTitle}): ${alloc.remarks || 'Field Expense'}`,
      entryDate: pr.receiptDate,
      createdById: userId,
      lines: [
        {
          accountCode: expenseAccount.accountCode || '609000',
          debit: amount,
          credit: 0,
          description: `PR Expense: ${headTitle} - ${itemTitle}`,
        },
        {
          accountCode: clearingAccount.accountCode || '103500',
          debit: 0,
          credit: amount,
          description: `Clearing deduction for expense on PR ${pr.prNumber}`,
        },
      ],
    });

    // 5. Create FinancialTransaction entry for instant visibility in Expense Ledger & Reports
    await tx.financialTransaction.create({
      data: {
        id: uuidv7(),
        organizationId,
        companyId: pr.companyId,
        voucherNumber: `${pr.prNumber}-EXP`,
        transactionType: 'CASH_PAYMENT',
        transactionDate: pr.receiptDate,
        partyType: 'DEALER',
        partyId: pr.partyDealerId || pr.salesOfficerId || null,
        partyName: pr.receivedFrom,
        mainDivision,
        expenseHeadId: alloc.expenseHeadId || null,
        expenseSubCategoryId: alloc.expenseSubCategoryId || null,
        expenseItemId: alloc.expenseItemId || null,
        headName: headTitle,
        subCategoryName: subCatTitle,
        expenseItemName: itemTitle,
        amount,
        paymentMethod: 'CASH',
        accountId: clearingAccount.id,
        contraAccountId: expenseAccount.id,
        referenceNumber: pr.prNumber,
        remarks: alloc.remarks || `${headTitle} - ${itemTitle}`, // Expense Line Description!
        status: 'POSTED',
        journalEntryId: journal.id,
        createdById: userId || null,
      },
    });

    this.logger.log(
      `PR ${pr.prNumber} allocated expense PKR ${amount} to "${headTitle} - ${itemTitle}". Recorded in Expense Ledger and GL.`,
    );
  }

  /**
   * Allocate collection across dealers
   * Never allows Total Allocated > Received Amount
   * Automatically recalculates unallocated amount and allocation status
   */
  async allocateProvisionalReceipt(
    prId: string,
    allocations: CreatePrAllocationDto[],
    userId?: string,
    actor?: AuthUser,
  ) {
    if (actor && this.geoScope && !this.geoScope.canApproveProvisionalReceipt(actor)) {
      throw new ForbiddenException('Only authorized Finance/Admin users can allocate and post Provisional Receipts.');
    }
    return this.prisma.$transaction(async (tx) => {
      const pr = await tx.provisionalReceipt.findUnique({
        where: { id: prId },
        include: { allocations: true },
      });

      if (!pr) throw new NotFoundException('Provisional Receipt not found');

    // Enforce Geo-RBAC on single PR lookup when called with an actor
    if (actor && this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, pr.companyId);
      if (!scope.isCompanyWide) {
        const allowed =
          pr.salesOfficerId === actor.id ||
          pr.createdById === actor.id ||
          (pr.partyDealerId && scope.allowedDealerIds?.includes(pr.partyDealerId)) ||
          (pr.regionId && scope.allowedRegionIds?.includes(pr.regionId)) ||
          (pr.territoryId && scope.allowedTerritoryIds?.includes(pr.territoryId));
        if (!allowed) {
          throw new ForbiddenException('Access denied: this Provisional Receipt is outside your authorized geographical scope.');
        }
      }
    }

      if (['REVERSED', 'CANCELLED'].includes(pr.status)) {
        throw new BadRequestException(`Cannot allocate PR with status "${pr.status}"`);
      }

      // Check current posted allocations
      const currentlyAllocated = pr.allocations
        .filter((a) => a.status === 'POSTED')
        .reduce((sum, a) => sum + Number(a.allocatedAmount), 0);

      // Sum new requested allocations
      let newAllocationsTotal = 0;
      for (const a of allocations) {
        const amt = Math.round(Number(a.allocatedAmount) * 100) / 100;
        if (amt <= 0) throw new BadRequestException('Each allocation amount must be > 0');
        newAllocationsTotal += amt;
      }

      const totalReceived = Number(pr.totalAmount);
      const projectedTotalAllocated = currentlyAllocated + newAllocationsTotal;

      if (projectedTotalAllocated > totalReceived) {
        throw new BadRequestException(
          `Total allocated (PKR ${projectedTotalAllocated}) exceeds received amount (PKR ${totalReceived}). Remaining available: PKR ${totalReceived - currentlyAllocated}`,
        );
      }

      // If PR hasn't had initial GL posting yet, post it now
      if (!pr.journalEntryId) {
        await this.postInitialReceiptAccounting(tx, pr.organizationId, pr, userId);
      }

      // Execute each new dealer allocation
      for (const alloc of allocations) {
        if (!alloc.dealerId) continue;
        await this.executeDealerAllocation(
          tx,
          pr.organizationId,
          pr,
          {
            ...alloc,
            dealerId: alloc.dealerId,
          },
          userId,
        );
      }

      // Update PR status and unallocated amounts
      const remainingUnallocated = Math.round((totalReceived - projectedTotalAllocated) * 100) / 100;
      const allocationStatus =
        remainingUnallocated === 0 ? 'FULLY_ALLOCATED' : 'PARTIALLY_ALLOCATED';

      await tx.provisionalReceipt.update({
        where: { id: prId },
        data: {
          allocatedAmount: projectedTotalAllocated,
          unallocatedAmount: remainingUnallocated,
          allocationStatus,
          status: 'POSTED',
          postedAt: pr.postedAt || new Date(),
          postedById: pr.postedById || userId || null,
        },
      });

      return this.getProvisionalReceiptById(prId, tx);
    });
  }

  /**
   * Canonical PR Approval & Posting (Shared by Web ERP & Mobile):
   * Atomically posts GL Clearing + Dealer Ledger credit + Expense allocations exactly once.
   */
  async approveProvisionalReceipt(
    prId: string,
    actor: AuthUser,
    body?: { remarks?: string; allocations?: CreatePrAllocationDto[] },
  ) {
    if (this.geoScope && !this.geoScope.canApproveProvisionalReceipt(actor)) {
      throw new ForbiddenException('You are not authorized to approve and post Provisional Receipts.');
    }

    const postedPr = await this.prisma.$transaction(async (tx) => {
      const pr = await tx.provisionalReceipt.findUnique({
        where: { id: prId },
        include: { products: true, allocations: true, dealer: true },
      });
      if (!pr) throw new NotFoundException('Provisional Receipt not found.');

      if (pr.status === 'POSTED') {
        throw new ConflictException(`Provisional Receipt ${pr.prNumber} is already approved and posted.`);
      }
      if (['REVERSED', 'CANCELLED'].includes(pr.status)) {
        throw new BadRequestException(`Cannot approve PR in status "${pr.status}".`);
      }
      if (pr.status === 'REJECTED') {
        throw new BadRequestException('Rejected PR must be edited and resubmitted by the Sales Officer before approval.');
      }

      const totalAmount = Number(pr.totalAmount);
      const now = new Date();

      // 1. Initial GL Clearing Entry (skip for OTHER / expense-only)
      if (!pr.journalEntryId && pr.paymentMethod !== 'OTHER') {
        await this.postInitialReceiptAccounting(tx, pr.organizationId, pr, actor.id);
      }

      // 2. Dealer Allocation(s) -> DealerLedgerEntry (PR_ALLOCATION) + Running Balance Recalc
      const explicitDealerAllocs = (body?.allocations || []).filter((a) => a.dealerId && Number(a.allocatedAmount) > 0);
      let firstDealerJournalId: string | null = null;
      if (explicitDealerAllocs.length > 0) {
        for (const alloc of explicitDealerAllocs) {
          const rec = await this.executeDealerAllocation(
            tx,
            pr.organizationId,
            pr,
            { ...alloc, dealerId: alloc.dealerId! },
            actor.id,
          );
          if (rec?.journalEntryId && !firstDealerJournalId) firstDealerJournalId = rec.journalEntryId;
        }
      } else if (pr.partyDealerId && pr.allocations.filter((a) => a.status === 'POSTED').length === 0) {
        const rec = await this.executeDealerAllocation(
          tx,
          pr.organizationId,
          pr,
          {
            dealerId: pr.partyDealerId,
            partyCode: pr.partyCode || pr.dealer?.code || undefined,
            dealerName: pr.dealer?.name || pr.receivedFrom,
            regionId: pr.regionId || undefined,
            territoryId: pr.territoryId || undefined,
            allocatedAmount: totalAmount,
            reference: pr.prNumber,
            remarks: pr.remarks || undefined,
          },
          actor.id,
        );
        if (rec?.journalEntryId) firstDealerJournalId = rec.journalEntryId;
      }

      // 3. Expense lines stored on pending PR (if any)
      const pendingExpenseLines = (pr.products || []).filter((p) => p.packSize === 'EXPENSE');
      for (const expLine of pendingExpenseLines) {
        await this.executeExpenseAllocation(
          tx,
          pr.organizationId,
          pr,
          {
            id: expLine.id || uuidv7(),
            expenseName: expLine.productName,
            allocatedAmount: Number(expLine.amount),
            remarks: pr.remarks || undefined,
          },
          actor.id,
        );
      }

      // 4. Mark PR as Approved & Posted
      await tx.provisionalReceipt.update({
        where: { id: prId },
        data: {
          status: 'POSTED',
          allocatedAmount: totalAmount,
          unallocatedAmount: 0,
          allocationStatus: 'FULLY_ALLOCATED',
          approvedById: actor.id,
          approvedAt: now,
          postedById: actor.id,
          postedAt: now,
          rejectionReason: null,
          ...(pr.paymentMethod === 'OTHER' && firstDealerJournalId ? { journalEntryId: firstDealerJournalId } : {}),
          ...(body?.remarks ? { remarks: pr.remarks ? `${pr.remarks} | Approval: ${body.remarks}` : body.remarks } : {}),
        },
      });

      return this.getProvisionalReceiptById(prId, tx);
    });

    // Notify originating Sales Officer
    const notifyUserId = postedPr.salesOfficerId || postedPr.createdById;
    if (notifyUserId && this.notificationService?.dispatch) {
      await this.notificationService
        .dispatch({
          recipientId: notifyUserId,
          organizationId: postedPr.organizationId,
          companyId: postedPr.companyId,
          templateCode: 'PR_APPROVED',
          channel: NotificationChannel.IN_APP,
          title: 'Provisional Receipt Approved & Posted',
          body: `PR ${postedPr.prNumber} (${postedPr.receivedFrom}, PKR ${Number(postedPr.totalAmount).toLocaleString()}) has been approved and posted to the Dealer Ledger.`,
          data: { prId: postedPr.id, prNumber: postedPr.prNumber, status: 'POSTED', category: 'COLLECTION' },
        })
        .catch(() => undefined);
    }

    // Synchronize approved/posted PR status into Sales Officer Reconciliation Ledger
    await this.syncToSalesOfficerReconciliationSafe(postedPr.id, 'PR_APPROVED', actor);

    return postedPr;
  }

  /**
   * Canonical PR Rejection (Shared by Web ERP & Mobile):
   * Requires mandatory reason; leaves financial ledgers untouched; notifies Sales Officer.
   */
  async rejectProvisionalReceipt(prId: string, rejectionReason: string, actor: AuthUser) {
    if (this.geoScope && !this.geoScope.canApproveProvisionalReceipt(actor)) {
      throw new ForbiddenException('You are not authorized to reject Provisional Receipts.');
    }
    const cleanReason = String(rejectionReason || '').trim();
    if (!cleanReason) {
      throw new BadRequestException('A rejection reason is required when rejecting a Provisional Receipt.');
    }

    const pr = await this.prisma.provisionalReceipt.findUnique({ where: { id: prId } });
    if (!pr) throw new NotFoundException('Provisional Receipt not found.');
    if (pr.status === 'POSTED') {
      throw new BadRequestException('Cannot reject an already posted Provisional Receipt. Use Reversal instead.');
    }
    if (['REVERSED', 'CANCELLED', 'REJECTED'].includes(pr.status)) {
      throw new BadRequestException(`Provisional Receipt is already ${pr.status}.`);
    }

    await this.prisma.provisionalReceipt.update({
      where: { id: prId },
      data: {
        status: 'REJECTED',
        rejectedById: actor.id,
        rejectedAt: new Date(),
        rejectionReason: cleanReason,
      },
    });

    const updated = await this.getProvisionalReceiptById(prId);
    const notifyUserId = pr.salesOfficerId || pr.createdById;
    if (notifyUserId && this.notificationService?.dispatch) {
      await this.notificationService
        .dispatch({
          recipientId: notifyUserId,
          organizationId: pr.organizationId,
          companyId: pr.companyId,
          templateCode: 'PR_REJECTED',
          channel: NotificationChannel.IN_APP,
          title: 'Provisional Receipt Rejected',
          body: `PR ${pr.prNumber} (${pr.receivedFrom}) was rejected: ${cleanReason}`,
          data: { prId: pr.id, prNumber: pr.prNumber, status: 'REJECTED', reason: cleanReason, category: 'COLLECTION' },
        })
        .catch(() => undefined);
    }
    // Synchronize rejected PR status (excluded from active SO reconciliation totals)
    await this.syncToSalesOfficerReconciliationSafe(prId, 'PR_REJECTED', actor);

    return updated;
  }

  /**
   * Resubmit a REJECTED Provisional Receipt after corrections & updated attachments.
   */
  async resubmitProvisionalReceipt(
    prId: string,
    dto: Partial<CreateProvisionalReceiptDto>,
    actor: AuthUser,
  ) {
    const pr = await this.prisma.provisionalReceipt.findUnique({ where: { id: prId } });
    if (!pr) throw new NotFoundException('Provisional Receipt not found.');
    if (pr.status !== 'REJECTED') {
      throw new BadRequestException(`Only REJECTED Provisional Receipts can be resubmitted (current status: ${pr.status}).`);
    }

    const isAdmin = this.geoScope ? this.geoScope.isAdminOrSuper(actor) : Boolean(actor.isSuperAdmin);
    if (!isAdmin && pr.salesOfficerId !== actor.id && pr.createdById !== actor.id) {
      throw new ForbiddenException('Only the submitting Sales Officer or an Administrator can resubmit this PR.');
    }

    const nextAmount = dto.totalAmount !== undefined && Number(dto.totalAmount) > 0
      ? Math.round(Number(dto.totalAmount) * 100) / 100
      : Number(pr.totalAmount);
    const attachmentIds = Array.isArray(dto.attachmentIds) ? dto.attachmentIds.filter(Boolean) : [];
    const nextAttachmentUrl =
      dto.attachmentUrl ||
      (attachmentIds.length > 0 ? `/api/v1/attachments/${attachmentIds[0]}/file` : pr.attachmentUrl);

    const resubSchemeSnap =
      dto.schemeId !== undefined
        ? await this.resolveSchemeSnapshot(pr.companyId, dto.schemeId, dto.schemeName)
        : { schemeId: (pr as any).schemeId || null, schemeName: dto.schemeName !== undefined ? dto.schemeName : (pr as any).schemeName || null };

    await this.prisma.$transaction(async (tx) => {
      await tx.provisionalReceipt.update({
        where: { id: prId },
        data: {
          receiptDate: dto.receiptDate ? new Date(dto.receiptDate) : pr.receiptDate,
          issueDate: dto.issueDate ? new Date(dto.issueDate) : pr.issueDate,
          paymentMethod: dto.paymentMethod || pr.paymentMethod,
          paymentReferenceNumber: dto.paymentReferenceNumber !== undefined ? dto.paymentReferenceNumber : pr.paymentReferenceNumber,
          bankName: dto.bankName !== undefined ? dto.bankName : pr.bankName,
          bankAccountId: dto.bankAccountId !== undefined ? dto.bankAccountId : pr.bankAccountId,
          schemeId: resubSchemeSnap.schemeId,
          schemeName: resubSchemeSnap.schemeName,
          totalAmount: nextAmount,
          totalAmountInWords: this.numberToWords(nextAmount),
          allocatedAmount: 0,
          unallocatedAmount: nextAmount,
          allocationStatus: 'UNALLOCATED',
          remarks: dto.remarks !== undefined ? dto.remarks : pr.remarks,
          attachmentUrl: nextAttachmentUrl,
          status: 'PENDING_APPROVAL',
          rejectionReason: null,
          rejectedById: null,
          rejectedAt: null,
        },
      });

      if (attachmentIds.length > 0 && (tx as any).documentAttachment?.updateMany) {
        const isAdminLink = this.geoScope ? this.geoScope.isAdminOrSuper(actor) : false;
        await (tx as any).documentAttachment.updateMany({
          where: {
            id: { in: attachmentIds },
            companyId: pr.companyId,
            OR: [{ provisionalReceiptId: null }, { provisionalReceiptId: pr.id }],
            ...(!isAdminLink && actor?.id ? { uploadedById: actor.id } : {}),
          },
          data: {
            entityType: 'PROVISIONAL_RECEIPT',
            entityId: pr.id,
            provisionalReceiptId: pr.id,
          },
        });
      }
    });

    await this.notifyPrApprovers(
      pr.organizationId,
      pr.companyId,
      pr.id,
      pr.prNumber,
      'Rejected Provisional Receipt Resubmitted',
      `PR ${pr.prNumber} (${pr.receivedFrom}, PKR ${nextAmount.toLocaleString()}) was corrected and resubmitted for approval.`,
    );

    await this.syncToSalesOfficerReconciliationSafe(prId, 'PR_RESUBMITTED', actor);

    return this.getProvisionalReceiptById(prId);
  }

  /**
   * Chronological running balance recalculation for a dealer inside an existing transaction.
   */
  private async recalculateDealerLedgerInTx(tx: any, dealerId: string): Promise<number> {
    const entries = await tx.dealerLedgerEntry.findMany({
      where: { dealerId },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, debit: true, credit: true, runningBalance: true },
    });

    let running = 0;
    for (const e of entries) {
      running = Math.round((running + Number(e.debit || 0) - Number(e.credit || 0)) * 100) / 100;
      if (Math.abs(Number(e.runningBalance || 0) - running) > 0.001) {
        await tx.dealerLedgerEntry.update({
          where: { id: e.id },
          data: { runningBalance: running },
        });
      }
    }

    await tx.dealer.update({
      where: { id: dealerId },
      data: { currentBalance: running },
    });

    return running;
  }

  /**
   * Fetch active Territories in company scope (with Zone, Region, and assigned Sales Officer)
   * Used when editing a PR to reassign it from one territory to another.
   */
  async getTerritories(companyId?: string) {
    if (!companyId || companyId === 'ALL') return [];
    const territories = await this.prisma.territory.findMany({
      where: {
        isActive: true,
        zone: { region: { companyId } },
      },
      include: {
        salesOfficer: { select: { id: true, firstName: true, lastName: true, email: true } },
        zone: {
          include: {
            region: { select: { id: true, code: true, name: true } },
          },
        },
        _count: { select: { dealers: true } },
      },
      orderBy: [{ name: 'asc' }],
    });

    return territories.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      zoneId: t.zoneId,
      zoneName: t.zone?.name || '',
      regionId: t.zone?.regionId || '',
      regionName: t.zone?.region?.name || '',
      managerId: t.managerId || undefined,
      salesOfficerName: t.salesOfficer
        ? `${t.salesOfficer.firstName || ''} ${t.salesOfficer.lastName || ''}`.trim() || t.salesOfficer.email
        : '',
      dealerCount: t._count?.dealers || 0,
    }));
  }

  /**
   * Edit / Reassign a Provisional Receipt (including moving from 1 Territory / Sales Officer / Dealer to another).
   * Atomically synchronizes PR header, allocation(s), Dealer Ledger, GL dealer sub-ledger,
   * linked FinancialTransactions, and recalculates running balances for both old and new dealers.
   */
  async updateProvisionalReceipt(
    prId: string,
    dto: UpdateProvisionalReceiptDto,
    _userId?: string,
    actor?: AuthUser,
  ) {
    if (actor) {
      this.geoScope?.assertFinancialMutationAllowed(actor, 'edit posted Provisional Receipts');
    }
    const updatedResult = await this.prisma.$transaction(async (tx) => {
      const pr = await tx.provisionalReceipt.findUnique({
        where: { id: prId },
        include: {
          allocations: { include: { dealer: true } },
          dealer: true,
        },
      });
      if (!pr) throw new NotFoundException('Provisional Receipt not found');
      if (pr.status === 'REVERSED' || pr.status === 'CANCELLED') {
        throw new BadRequestException(`Cannot edit ${pr.status.toLowerCase()} Provisional Receipt ${pr.prNumber}.`);
      }

      const oldTotalAmount = Number(pr.totalAmount || 0);
      const newTotalAmount =
        dto.totalAmount !== undefined && !isNaN(Number(dto.totalAmount)) && Number(dto.totalAmount) > 0
          ? Math.round(Number(dto.totalAmount) * 100) / 100
          : oldTotalAmount;

      // Resolve updated Scheme snapshot (if schemeId explicitly provided in edit)
      let nextSchemeId: string | null = (pr as any).schemeId || null;
      let nextSchemeName: string | null = (pr as any).schemeName || null;
      if (dto.schemeId !== undefined) {
        if (!dto.schemeId) {
          nextSchemeId = null;
          nextSchemeName = dto.schemeName || null;
        } else {
          const sc = await tx.pricingScheme.findUnique({
            where: { id: dto.schemeId },
            select: { id: true, shortCode: true, code: true, name: true },
          });
          nextSchemeId = dto.schemeId;
          nextSchemeName =
            dto.schemeName ||
            (sc
              ? sc.shortCode && sc.name && sc.shortCode !== sc.name
                ? `${sc.shortCode} — ${sc.name}`
                : sc.shortCode || sc.name || sc.code
              : nextSchemeName);
        }
      } else if (dto.schemeName !== undefined) {
        nextSchemeName = dto.schemeName || null;
      }

      // Resolve target Dealer if changed
      let targetDealer: any = pr.dealer;
      let targetDealerId: string | null = pr.partyDealerId || null;
      if (dto.partyDealerId !== undefined && dto.partyDealerId !== pr.partyDealerId) {
        if (dto.partyDealerId) {
          const d = await tx.dealer.findFirst({
            where: { id: dto.partyDealerId, companyId: pr.companyId, deletedAt: null },
            include: { territory: { include: { zone: true } } },
          });
          if (!d) {
            throw new NotFoundException('Selected target Dealer was not found in this company.');
          }
          targetDealer = d;
          targetDealerId = d.id;
        }
      }

      // Resolve target Territory & Region (explicit territoryId takes precedence; otherwise derive from target dealer)
      let targetTerritoryId: string | null = pr.territoryId || null;
      let targetRegionId: string | null = pr.regionId || null;
      let resolvedTerritoryManagerId: string | null = null;

      if (dto.territoryId !== undefined && dto.territoryId) {
        const terr = await tx.territory.findFirst({
          where: { id: dto.territoryId, zone: { region: { companyId: pr.companyId } } },
          include: { zone: true },
        });
        if (!terr) {
          throw new NotFoundException('Selected target Territory was not found in this company.');
        }
        targetTerritoryId = terr.id;
        targetRegionId = terr.zone?.regionId || targetRegionId;
        resolvedTerritoryManagerId = terr.managerId || null;
      } else if (targetDealer && targetDealerId !== pr.partyDealerId) {
        targetTerritoryId = targetDealer.territoryId || targetTerritoryId;
        targetRegionId = targetDealer.territory?.zone?.regionId || targetRegionId;
      } else if (dto.regionId !== undefined) {
        targetRegionId = dto.regionId || null;
      }

      // Resolve target Sales Officer
      let targetSalesOfficerId: string | null = pr.salesOfficerId || null;
      if (dto.salesOfficerId !== undefined) {
        targetSalesOfficerId = dto.salesOfficerId || null;
      } else if (dto.territoryId && dto.territoryId !== pr.territoryId && resolvedTerritoryManagerId) {
        targetSalesOfficerId = resolvedTerritoryManagerId;
      }

      const newReceiptDate = dto.receiptDate ? new Date(dto.receiptDate) : pr.receiptDate;
      const newIssueDate = dto.issueDate ? new Date(dto.issueDate) : pr.issueDate;
      const newPaymentMethod = dto.paymentMethod
        ? String(dto.paymentMethod).trim().toUpperCase()
        : pr.paymentMethod;
      const newReferenceNumber =
        dto.paymentReferenceNumber !== undefined
          ? dto.paymentReferenceNumber || null
          : pr.paymentReferenceNumber;
      const newBankName =
        dto.bankName !== undefined ? dto.bankName || null : pr.bankName;
      const newBranchName =
        dto.branchName !== undefined ? dto.branchName || null : pr.branchName;
      const newRemarks = dto.remarks !== undefined ? dto.remarks || null : pr.remarks;
      const newReceivedFrom =
        dto.receivedFrom !== undefined && dto.receivedFrom.trim()
          ? dto.receivedFrom.trim()
          : targetDealer && targetDealerId !== pr.partyDealerId
          ? targetDealer.name
          : pr.receivedFrom;
      const newPartyCode =
        targetDealer && targetDealerId !== pr.partyDealerId
          ? targetDealer.code
          : pr.partyCode;
      const newAddress =
        targetDealer && targetDealerId !== pr.partyDealerId
          ? targetDealer.address || pr.address
          : pr.address;

      const updatedPr = await tx.provisionalReceipt.update({
        where: { id: pr.id },
        data: {
          receiptDate: newReceiptDate,
          issueDate: newIssueDate,
          salesOfficerId: targetSalesOfficerId,
          territoryId: targetTerritoryId,
          regionId: targetRegionId,
          partyDealerId: targetDealerId,
          partyCode: newPartyCode,
          receivedFrom: newReceivedFrom,
          address: newAddress,
          paymentMethod: newPaymentMethod,
          paymentReferenceNumber: newReferenceNumber,
          bankName: newBankName,
          branchName: newBranchName,
          schemeId: nextSchemeId,
          schemeName: nextSchemeName,
          totalAmount: newTotalAmount,
          totalAmountInWords: this.numberToWords(newTotalAmount),
          allocatedAmount: pr.allocations.length > 0 ? newTotalAmount : pr.allocatedAmount,
          unallocatedAmount: pr.allocations.length > 0 ? 0 : newTotalAmount,
          remarks: newRemarks,
        },
      });

      const affectedDealerIds = new Set<string>();
      if (pr.partyDealerId) affectedDealerIds.add(pr.partyDealerId);
      if (targetDealerId) affectedDealerIds.add(targetDealerId);

      const firstAlloc = pr.allocations[0];
      if (pr.allocations.length === 1 && firstAlloc) {
        const oldAllocDealerId = firstAlloc.dealerId;
        const nextAllocDealerId = targetDealerId || oldAllocDealerId;
        affectedDealerIds.add(oldAllocDealerId);
        affectedDealerIds.add(nextAllocDealerId);

        const dealerLabel =
          (targetDealerId === nextAllocDealerId ? targetDealer?.name : firstAlloc.dealer?.name) ||
          newReceivedFrom;

        await tx.provisionalReceiptAllocation.update({
          where: { id: firstAlloc.id },
          data: {
            dealerId: nextAllocDealerId,
            partyCode: targetDealerId === nextAllocDealerId ? newPartyCode : firstAlloc.partyCode,
            dealerName: dealerLabel,
            territoryId: targetTerritoryId,
            regionId: targetRegionId,
            allocatedAmount: newTotalAmount,
            remarks: newRemarks,
          },
        });

        await tx.dealerLedgerEntry.updateMany({
          where: {
            dealerId: oldAllocDealerId,
            OR: [
              { provisionalReceiptAllocationId: firstAlloc.id },
              { referenceId: pr.id, entryType: 'PR_ALLOCATION' },
              { voucherNumber: pr.prNumber, companyId: pr.companyId, entryType: 'PR_ALLOCATION' },
            ],
          },
          data: {
            dealerId: nextAllocDealerId,
            credit: newTotalAmount,
            entryDate: newReceiptDate,
            description: `PR Allocation [${pr.prNumber}] - ${newRemarks || dealerLabel}`,
          },
        });

        if (firstAlloc.journalEntryId) {
          if (Math.abs(newTotalAmount - oldTotalAmount) > 0.001 || newReceiptDate.getTime() !== pr.receiptDate.getTime()) {
            await tx.journalEntry.update({
              where: { id: firstAlloc.journalEntryId },
              data: { entryDate: newReceiptDate },
            });
          }
          if (Math.abs(newTotalAmount - oldTotalAmount) > 0.001) {
            await tx.journalEntryLine.updateMany({
              where: { journalEntryId: firstAlloc.journalEntryId, debit: { gt: 0 } },
              data: { debit: newTotalAmount },
            });
            await tx.journalEntryLine.updateMany({
              where: { journalEntryId: firstAlloc.journalEntryId, credit: { gt: 0 } },
              data: { credit: newTotalAmount },
            });
          }
          if (nextAllocDealerId !== oldAllocDealerId) {
            await tx.journalEntryLine.updateMany({
              where: { journalEntryId: firstAlloc.journalEntryId, dealerId: oldAllocDealerId },
              data: { dealerId: nextAllocDealerId },
            });
          }
        }
      } else if (pr.allocations.length > 1) {
        const allocIds = pr.allocations.map((a) => a.id);
        for (const alloc of pr.allocations) {
          affectedDealerIds.add(alloc.dealerId);
        }
        await tx.provisionalReceiptAllocation.updateMany({
          where: { id: { in: allocIds } },
          data: {
            territoryId: targetTerritoryId,
            regionId: targetRegionId,
          },
        });
        await tx.dealerLedgerEntry.updateMany({
          where: {
            OR: [
              { provisionalReceiptAllocationId: { in: allocIds } },
              { referenceId: pr.id, entryType: 'PR_ALLOCATION' },
            ],
          },
          data: { entryDate: newReceiptDate },
        });
      } else if (pr.partyDealerId || targetDealerId) {
        const oldDealerId = pr.partyDealerId || targetDealerId!;
        const nextDealerId = targetDealerId || oldDealerId;
        await tx.dealerLedgerEntry.updateMany({
          where: {
            dealerId: oldDealerId,
            OR: [
              { referenceId: pr.id },
              { voucherNumber: pr.prNumber, companyId: pr.companyId },
            ],
          },
          data: {
            dealerId: nextDealerId,
            credit: newTotalAmount,
            entryDate: newReceiptDate,
            description: `PR Allocation [${pr.prNumber}] - ${newRemarks || newReceivedFrom}`,
          },
        });
      }

      // Synchronize linked FinancialTransaction records
      const isBank = ['BANK', 'CHEQUE', 'DD', 'ONLINE'].includes(newPaymentMethod);
      await tx.financialTransaction.updateMany({
        where: {
          companyId: pr.companyId,
          voucherNumber: `PR-TX-${pr.prNumber}`,
        },
        data: {
          partyId: targetDealerId || pr.partyDealerId,
          partyName: newReceivedFrom,
          amount: newTotalAmount,
          paymentMethod: newPaymentMethod,
          transactionType: isBank ? 'BANK_RECEIPT' : 'CASH_RECEIPT',
          transactionDate: newReceiptDate,
          bankName: newBankName,
          branchName: newBranchName,
          remarks: `Provisional Receipt [${pr.prNumber}] - ${newRemarks || ''}`.trim(),
        },
      });

      await tx.financialTransaction.updateMany({
        where: {
          companyId: pr.companyId,
          voucherNumber: `${pr.prNumber}-EXP`,
        },
        data: {
          partyId: targetDealerId || targetSalesOfficerId || pr.partyDealerId,
          partyName: newReceivedFrom,
          transactionDate: newReceiptDate,
        },
      });

      if (pr.journalEntryId && (Math.abs(newTotalAmount - oldTotalAmount) > 0.001 || newReceiptDate.getTime() !== pr.receiptDate.getTime())) {
        await tx.journalEntry.update({
          where: { id: pr.journalEntryId },
          data: { entryDate: newReceiptDate },
        });
        if (Math.abs(newTotalAmount - oldTotalAmount) > 0.001) {
          await tx.journalEntryLine.updateMany({
            where: { journalEntryId: pr.journalEntryId, debit: { gt: 0 } },
            data: { debit: newTotalAmount },
          });
          await tx.journalEntryLine.updateMany({
            where: { journalEntryId: pr.journalEntryId, credit: { gt: 0 } },
            data: { credit: newTotalAmount },
          });
        }
      }

      const delta = Math.round((newTotalAmount - oldTotalAmount) * 100) / 100;
      if (pr.bankAccountId && isBank && Math.abs(delta) > 0.001) {
        await tx.bankAccount.update({
          where: { id: pr.bankAccountId },
          data: { currentBalance: { increment: delta } },
        });
      }

      // Chronologically recalculate running balance & currentBalance for ALL affected dealers (old + new)
      for (const dealerId of affectedDealerIds) {
        await this.recalculateDealerLedgerInTx(tx, dealerId);
      }

      this.logger.log(
        `Updated PR ${pr.prNumber} (territory=${targetTerritoryId}, officer=${targetSalesOfficerId}, dealer=${targetDealerId}, amount=${newTotalAmount})`,
      );
      return this.getProvisionalReceiptById(updatedPr.id, tx);
    });

    await this.syncToSalesOfficerReconciliationSafe(prId, 'PR_UPDATED', actor);
    return updatedResult;
  }

  /**
   * Reverse a Posted Provisional Receipt:
   * 1. Reverses dealer ledger credits (writes `PR_REVERSAL`, debit: amount) -> Restores dealer outstanding
   * 2. Reverses GL accounting entries
   * 3. Automatically reinstates credit exposure
   * 4. Updates PR status to REVERSED with audit reason
   */
  async reverseProvisionalReceipt(
    prId: string,
    reversalReason: string,
    userId?: string,
    actor?: AuthUser,
  ) {
    if (actor) {
      this.geoScope?.assertFinancialMutationAllowed(actor, 'reverse Provisional Receipts');
    }
    const reversedResult = await this.prisma.$transaction(async (tx) => {
      const pr = await tx.provisionalReceipt.findUnique({
        where: { id: prId },
        include: { allocations: true },
      });

      if (!pr) throw new NotFoundException('Provisional Receipt not found');

      if (pr.status === 'REVERSED') {
        throw new BadRequestException('This Provisional Receipt has already been reversed');
      }

      const revReason = reversalReason?.trim() || 'Management PR Reversal';

      // 1. Reverse each active allocation in Dealer Ledger and GL
      for (const alloc of pr.allocations) {
        if (alloc.status === 'POSTED') {
          // Add reversing ledger entry (debit increases what dealer owes back to previous balance)
          await this.dealerLedgerService.postEntry(tx, {
            organizationId: pr.organizationId,
            companyId: pr.companyId,
            dealerId: alloc.dealerId,
            entryType: 'PR_REVERSAL',
            referenceId: pr.id,
            voucherNumber: `REV-${pr.prNumber}`,
            description: `Reversal of PR [${pr.prNumber}]: ${revReason}`,
            debit: Number(alloc.allocatedAmount),
            credit: 0,
            entryDate: new Date(),
            provisionalReceiptAllocationId: alloc.id,
          });

          // Post reversing GL entry: Debit AR (103000), Credit Collection Clearing (103500)
          await this.financeService.postJournalEntry(tx, {
            organizationId: pr.organizationId,
            companyId: pr.companyId,
            sourceType: 'DEALER_PAYMENT',
            sourceId: alloc.id,
            referenceType: 'PR_ALLOCATION_REVERSAL',
            referenceNumber: `REV-${pr.prNumber}`,
            isReversal: true,
            description: `Reversal of PR [${pr.prNumber}] allocation for dealer ${alloc.dealerName || alloc.dealerId}`,
            entryDate: new Date(),
            createdById: userId,
            lines: [
              {
                accountCode: '103000',
                debit: Number(alloc.allocatedAmount),
                credit: 0,
                dealerId: alloc.dealerId,
                description: `Restore receivable for reversed PR ${pr.prNumber}`,
              },
              {
                accountCode: '103500',
                debit: 0,
                credit: Number(alloc.allocatedAmount),
                description: `Restore clearing for reversed PR ${pr.prNumber}`,
              },
            ],
          });

          // Mark allocation as REVERSED
          await tx.provisionalReceiptAllocation.update({
            where: { id: alloc.id },
            data: { status: 'REVERSED' },
          });
        }
      }

      // 2. Reverse initial receipt GL entry if it was posted (Debit Clearing 103500, Credit Cash/Bank 101000/102000)
      if (pr.journalEntryId) {
        const isBank = ['BANK', 'CHEQUE', 'DD', 'ONLINE'].includes(pr.paymentMethod);
        const cashOrBankCode = isBank ? '102000' : '101000';

        await this.financeService.postJournalEntry(tx, {
          organizationId: pr.organizationId,
          companyId: pr.companyId,
          sourceType: 'DEALER_PAYMENT',
          sourceId: pr.id,
          referenceType: 'PR_RECEIPT_REVERSAL',
          referenceNumber: `REV-${pr.prNumber}`,
          isReversal: true,
          description: `Total Reversal of PR [${pr.prNumber}]: ${revReason}`,
          entryDate: new Date(),
          createdById: userId,
          lines: [
            {
              accountCode: '103500',
              debit: Number(pr.totalAmount),
              credit: 0,
              description: `Reverse collection clearing for PR ${pr.prNumber}`,
            },
            {
              accountCode: cashOrBankCode,
              debit: 0,
              credit: Number(pr.totalAmount),
              description: `Reverse cash/bank receipt for PR ${pr.prNumber}`,
            },
          ],
        });

        // Reversal of Bank Balance and FinancialTransaction
        if (isBank && pr.bankAccountId) {
          await tx.bankAccount.update({
            where: { id: pr.bankAccountId },
            data: {
              currentBalance: {
                decrement: Number(pr.totalAmount),
              },
            },
          });
        }

        await tx.financialTransaction.updateMany({
          where: {
            OR: [
              { voucherNumber: `PR-TX-${pr.prNumber}` },
              { referenceNumber: pr.prNumber },
            ],
          },
          data: { status: 'REVERSED' },
        });
      }

      // 3. Update PR status
      await tx.provisionalReceipt.update({
        where: { id: prId },
        data: {
          status: 'REVERSED',
          reversedById: userId || null,
          reversedAt: new Date(),
          reversalReason: revReason,
        },
      });

      this.logger.log(`PR ${pr.prNumber} reversed. Reason: ${revReason}`);
      return this.getProvisionalReceiptById(prId, tx);
    });

    await this.syncToSalesOfficerReconciliationSafe(prId, 'PR_REVERSED', actor);
    return reversedResult;
  }

  /**
   * Permanently Delete a Provisional Receipt completely from everywhere in ONE atomic transaction:
   * 1. Removes all Dealer Ledger entries (`PR_ALLOCATION`, `PR_REVERSAL`, `PROVISIONAL_RECEIPT`)
   *    and chronologically recalculates running balance + `dealer.currentBalance` for every affected dealer.
   * 2. Removes all linked Cash/Bank & Expense `FinancialTransaction` rows and restores `bankAccount.currentBalance`
   *    (without double-decrementing if the PR was already reversed).
   * 3. Removes all linked General Ledger `JournalEntry` rows (cascading `JournalEntryLine`).
   * 4. Removes all linked Sales Officer Payment & PR Reconciliation entries and recalculates officer running balances.
   * 5. Removes linked `DocumentAttachment` rows (and unlinks disk files post-commit) and PR notifications.
   * 6. Deletes the `ProvisionalReceipt` itself (cascading `ProvisionalReceiptProduct` & `ProvisionalReceiptAllocation`),
   *    making the PR number available again if re-entry is needed.
   */
  async deleteProvisionalReceipt(
    prId: string,
    reason?: string,
    userId?: string,
    actor?: AuthUser,
    expectedCompanyId?: string,
  ) {
    if (actor) {
      this.geoScope?.assertFinancialMutationAllowed(actor, 'permanently delete Provisional Receipts');
    }

    const attachmentPathsToUnlink: string[] = [];

    const result = await this.prisma.$transaction(async (tx) => {
      const pr = await tx.provisionalReceipt.findUnique({
        where: { id: prId },
        include: {
          allocations: true,
          products: true,
          attachments: true,
        },
      });

      if (!pr) {
        throw new NotFoundException('Provisional Receipt not found');
      }

      if (expectedCompanyId && pr.companyId !== expectedCompanyId) {
        throw new ForbiddenException('Access denied: cannot delete a Provisional Receipt belonging to another company.');
      }

      const allocationIds = pr.allocations.map((a) => a.id);
      const productIds = pr.products.map((p) => p.id);
      const affectedDealerIds = new Set<string>();
      if (pr.partyDealerId) affectedDealerIds.add(pr.partyDealerId);
      for (const a of pr.allocations) {
        if (a.dealerId) affectedDealerIds.add(a.dealerId);
      }

      // 1. Collect & delete all Dealer Ledger entries referencing this PR
      const dlOrClauses: any[] = [
        { referenceId: pr.id },
        {
          voucherNumber: { in: [pr.prNumber, `REV-${pr.prNumber}`] },
          entryType: { in: ['PR_ALLOCATION', 'PR_REVERSAL', 'PROVISIONAL_RECEIPT'] },
        },
      ];
      if (allocationIds.length > 0) {
        dlOrClauses.push({ provisionalReceiptAllocationId: { in: allocationIds } });
      }
      const linkedDealerLedger = await tx.dealerLedgerEntry.findMany({
        where: {
          companyId: pr.companyId,
          OR: dlOrClauses,
        },
        select: { id: true, dealerId: true },
      });
      for (const row of linkedDealerLedger) {
        if (row.dealerId) affectedDealerIds.add(row.dealerId);
      }
      const deletedLedger =
        linkedDealerLedger.length > 0
          ? await tx.dealerLedgerEntry.deleteMany({
              where: { id: { in: linkedDealerLedger.map((r) => r.id) } },
            })
          : { count: 0 };

      // 2. Collect & delete all FinancialTransaction entries (Cash/Bank Receipt + PR Expense lines)
      const linkedFts = await tx.financialTransaction.findMany({
        where: {
          companyId: pr.companyId,
          OR: [
            { voucherNumber: `PR-TX-${pr.prNumber}` },
            { voucherNumber: `${pr.prNumber}-EXP` },
            ...(pr.journalEntryId ? [{ journalEntryId: pr.journalEntryId }] : []),
            {
              referenceNumber: pr.prNumber,
              voucherNumber: { startsWith: 'PR-TX-' },
            },
          ],
        },
        select: { id: true, journalEntryId: true },
      });
      const ftIds = linkedFts.map((f) => f.id);
      const ftJournalIds = linkedFts.map((f) => f.journalEntryId).filter(Boolean) as string[];

      // Restore Bank Account balance ONLY if initial receipt had incremented it and PR was NOT already reversed
      const isBank = ['BANK', 'CHEQUE', 'DD', 'ONLINE'].includes(String(pr.paymentMethod || '').toUpperCase());
      if (pr.journalEntryId && isBank && pr.bankAccountId && pr.status !== 'REVERSED') {
        const bankAcc = await tx.bankAccount.findUnique({ where: { id: pr.bankAccountId } });
        if (bankAcc) {
          await tx.bankAccount.update({
            where: { id: bankAcc.id },
            data: { currentBalance: { decrement: Number(pr.totalAmount) } },
          });
        }
      }

      const deletedFts =
        ftIds.length > 0
          ? await tx.financialTransaction.deleteMany({ where: { id: { in: ftIds } } })
          : { count: 0 };

      // 3. Collect & delete ALL General Ledger Journal Entries (lines cascade automatically)
      const explicitJeIds = new Set<string>();
      if (pr.journalEntryId) explicitJeIds.add(pr.journalEntryId);
      for (const a of pr.allocations) {
        if (a.journalEntryId) explicitJeIds.add(a.journalEntryId);
      }
      for (const jid of ftJournalIds) explicitJeIds.add(jid);

      const sourceIds = [pr.id, ...allocationIds, ...productIds];
      const matchingJournals = await tx.journalEntry.findMany({
        where: {
          companyId: pr.companyId,
          OR: [
            ...(explicitJeIds.size > 0 ? [{ id: { in: Array.from(explicitJeIds) } }] : []),
            { sourceId: { in: sourceIds } },
            {
              referenceNumber: { in: [pr.prNumber, `REV-${pr.prNumber}`, `${pr.prNumber}-EXP`] },
              sourceType: { in: ['DEALER_PAYMENT', 'EXPENSE'] },
            },
          ],
        },
        select: { id: true },
      });
      const jeIds = matchingJournals.map((j) => j.id);
      const deletedJournals =
        jeIds.length > 0
          ? await tx.journalEntry.deleteMany({ where: { id: { in: jeIds } } })
          : { count: 0 };

      // 4. Remove all linked Sales Officer Payment & PR Reconciliation entries and recalculate officer balances
      let reconCleanup = { deletedCount: 0, recalculatedOfficers: [] as string[] };
      if (this.soReconciliationService) {
        reconCleanup = await this.soReconciliationService.removeEntriesForProvisionalReceiptInTx(
          tx,
          pr.companyId,
          pr.id,
          pr.prNumber,
          ftIds,
        );
      }

      // 5. Remove all linked DocumentAttachment rows & gather disk paths to clean after commit
      const linkedAttachments = await tx.documentAttachment.findMany({
        where: {
          companyId: pr.companyId,
          OR: [
            { provisionalReceiptId: pr.id },
            { entityType: 'PROVISIONAL_RECEIPT', entityId: pr.id },
          ],
        },
        select: { id: true, storagePath: true },
      });
      for (const att of linkedAttachments) {
        if (att.storagePath) attachmentPathsToUnlink.push(att.storagePath);
      }
      const deletedAttachments =
        linkedAttachments.length > 0
          ? await tx.documentAttachment.deleteMany({
              where: { id: { in: linkedAttachments.map((a) => a.id) } },
            })
          : { count: 0 };

      // 6. Remove notifications referencing this PR ID
      await tx.userNotification.deleteMany({
        where: { linkUrl: { contains: pr.id } },
      });

      // 7. Permanently delete ProvisionalReceipt (cascades products & allocations)
      await tx.provisionalReceipt.delete({ where: { id: pr.id } });

      // 8. Chronologically recalculate Dealer Ledger running balance & Dealer.currentBalance for every affected dealer
      const recalculatedDealers: string[] = [];
      for (const dealerId of affectedDealerIds) {
        await this.recalculateDealerLedgerInTx(tx, dealerId);
        recalculatedDealers.push(dealerId);
      }

      this.logger.warn(
        `Permanently deleted PR ${pr.prNumber} (${pr.id}) by ${actor?.email || userId || 'system'}. Reason: ${reason?.trim() || 'Admin permanent deletion'}. Cleaned DL=${deletedLedger.count}, GL=${deletedJournals.count}, FT=${deletedFts.count}, Recon=${reconCleanup.deletedCount}, Att=${deletedAttachments.count}.`,
      );

      return {
        deleted: true,
        id: pr.id,
        prNumber: pr.prNumber,
        companyId: pr.companyId,
        deletedLedgerEntries: deletedLedger.count,
        deletedJournalEntries: deletedJournals.count,
        deletedFinancialTransactions: deletedFts.count,
        deletedReconciliationEntries: reconCleanup.deletedCount,
        deletedAttachments: deletedAttachments.count,
        recalculatedDealers,
        recalculatedOfficers: reconCleanup.recalculatedOfficers,
      };
    });

    // Clean up physical attachment files after DB transaction commits safely
    for (const filePath of attachmentPathsToUnlink) {
      try {
        await fs.promises.unlink(filePath);
      } catch {
        // File already absent or inaccessible — ignore safely
      }
    }

    return result;
  }

  /**
   * PR Drill-Down Detail:
   * Returns header, products, allocations, dealer ledger impact, credit impact
   */
  async getProvisionalReceiptById(id: string, customTx?: any, actor?: AuthUser) {
    const client = customTx || this.prisma;
    const pr = await client.provisionalReceipt.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, code: true, name: true, legalName: true, logoUrl: true, taxId: true, strnId: true, address: true, phone: true } },
        dealer: {
          select: {
            id: true,
            code: true,
            name: true,
            businessName: true,
            address: true,
            currentBalance: true,
            creditLimit: true,
            territory: {
              select: {
                id: true,
                code: true,
                name: true,
                zone: {
                  select: {
                    id: true,
                    code: true,
                    name: true,
                    region: { select: { id: true, code: true, name: true } },
                  },
                },
              },
            },
          },
        },
        region: { select: { id: true, code: true, name: true } },
        territory: { select: { id: true, code: true, name: true } },
        products: { orderBy: { srNo: 'asc' } },
        attachments: { orderBy: { createdAt: 'desc' } },
        allocations: {
          include: {
            dealer: {
              select: {
                id: true,
                code: true,
                name: true,
                businessName: true,
                currentBalance: true,
                creditLimit: true,
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!pr) throw new NotFoundException('Provisional Receipt not found');

    // Enforce Geo-RBAC on single PR lookup when called with an actor
    if (actor && this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, pr.companyId);
      if (!scope.isCompanyWide) {
        const allowed =
          pr.salesOfficerId === actor.id ||
          pr.createdById === actor.id ||
          (pr.partyDealerId && scope.allowedDealerIds?.includes(pr.partyDealerId)) ||
          (pr.regionId && scope.allowedRegionIds?.includes(pr.regionId)) ||
          (pr.territoryId && scope.allowedTerritoryIds?.includes(pr.territoryId));
        if (!allowed) {
          throw new ForbiddenException('Access denied: this Provisional Receipt is outside your authorized geographical scope.');
        }
      }
    }

    // Look up Sales Officer details if available
    let salesOfficer: any = null;
    if (pr.salesOfficerId) {
      salesOfficer = await client.user.findUnique({
        where: { id: pr.salesOfficerId },
        select: { id: true, firstName: true, lastName: true, email: true },
      });
      if (!salesOfficer) {
        salesOfficer = await client.employee.findUnique({
          where: { id: pr.salesOfficerId },
          select: { id: true, firstName: true, lastName: true, employeeCode: true },
        });
      }
    }

    const unifiedAllocations = [
      ...pr.allocations.map((a: any, idx: number) => ({
        id: a.id,
        srNo: idx + 1,
        type: 'DEALER',
        dealerId: a.dealerId,
        targetName: a.dealerName || a.dealer?.name,
        targetCode: a.partyCode || a.dealer?.code,
        description: a.remarks || 'Dealer Collection',
        amount: Number(a.allocatedAmount),
        status: a.status,
      })),
      ...pr.products
        .filter((p: any) => p.packSize === 'EXPENSE')
        .map((p: any, idx: number) => ({
          id: p.id,
          srNo: pr.allocations.length + idx + 1,
          type: 'EXPENSE',
          targetName: p.productName,
          targetCode: 'EXPENSE',
          description: p.productName || 'Operational Expense',
          amount: Number(p.amount),
          status: pr.status,
        })),
    ];

    return {
      ...pr,
      attachments: (pr.attachments || []).map((a: any) => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        sizeBytes: a.sizeBytes,
        url: `/api/v1/attachments/${a.id}/file`,
        createdAt: a.createdAt,
      })),
      salesOfficer: salesOfficer
        ? {
            id: salesOfficer.id,
            name: `${salesOfficer.firstName || ''} ${salesOfficer.lastName || ''}`.trim() || salesOfficer.email || salesOfficer.employeeCode,
            code: salesOfficer.employeeCode || salesOfficer.email,
          }
        : null,
      unifiedAllocations,
    };
  }

  /**
   * List Provisional Receipts with filters
   */
  async getProvisionalReceipts(
    filters: {
      companyId?: string;
      status?: string;
      allocationStatus?: string;
      paymentMethod?: string;
      salesOfficerId?: string;
      dealerId?: string;
      schemeId?: string;
      scheme?: string;
      fromDate?: string;
      toDate?: string;
      search?: string;
    },
    actor?: AuthUser,
  ) {
    const where: any = {};
    if (filters.companyId && filters.companyId !== 'ALL') where.companyId = filters.companyId;
    if (filters.status && filters.status !== 'ALL') {
      const statuses = String(filters.status)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      where.status = statuses.length > 1 ? { in: statuses } : statuses[0];
    }
    if (filters.allocationStatus && filters.allocationStatus !== 'ALL') {
      where.allocationStatus = filters.allocationStatus;
    }
    if (filters.paymentMethod && filters.paymentMethod !== 'ALL') {
      where.paymentMethod = filters.paymentMethod;
    }
    if (filters.salesOfficerId) where.salesOfficerId = filters.salesOfficerId;
    if (filters.dealerId) where.partyDealerId = filters.dealerId;

    // Scheme filter: supports specific schemeId UUID, scheme code/name, or 'UNASSIGNED' for legacy PRs without a scheme
    const rawScheme = (filters.schemeId || filters.scheme || '').trim();
    if (rawScheme && rawScheme.toUpperCase() !== 'ALL') {
      if (rawScheme.toUpperCase() === 'UNASSIGNED' || rawScheme.toUpperCase() === 'UNALLOCATED') {
        where.AND = [
          ...(where.AND || []),
          { schemeId: null },
          { OR: [{ schemeName: null }, { schemeName: '' }] },
        ];
      } else if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawScheme)) {
        where.schemeId = rawScheme;
      } else {
        where.schemeName = { contains: rawScheme, mode: 'insensitive' };
      }
    }

    // Enforce Geo-RBAC on PR listing
    if (actor && this.geoScope) {
      const scope = await this.geoScope.resolveScope(actor, where.companyId || actor.companyId);
      if (!scope.isCompanyWide) {
        if (scope.roleTier === 'SALES_OFFICER') {
          const allowedDealers = scope.allowedDealerIds || [];
          where.AND = [
            ...(where.AND || []),
            {
              OR: [
                { salesOfficerId: actor.id },
                { createdById: actor.id },
                ...(allowedDealers.length > 0 ? [{ partyDealerId: { in: allowedDealers } }] : []),
              ],
            },
          ];
        } else {
          const geoOr: any[] = [];
          if (scope.allowedRegionIds?.length) geoOr.push({ regionId: { in: scope.allowedRegionIds } });
          if (scope.allowedTerritoryIds?.length) geoOr.push({ territoryId: { in: scope.allowedTerritoryIds } });
          if (scope.allowedDealerIds?.length) geoOr.push({ partyDealerId: { in: scope.allowedDealerIds } });
          if (scope.allowedOfficerIds?.length) geoOr.push({ salesOfficerId: { in: scope.allowedOfficerIds } });
          where.AND = [
            ...(where.AND || []),
            geoOr.length > 0 ? { OR: geoOr } : { id: '00000000-0000-0000-0000-000000000000' },
          ];
        }
      }
    }

    if (filters.fromDate || filters.toDate) {
      where.receiptDate = {};
      if (filters.fromDate) where.receiptDate.gte = new Date(filters.fromDate);
      if (filters.toDate) where.receiptDate.lte = new Date(filters.toDate);
    }

    if (filters.search?.trim()) {
      where.OR = [
        { prNumber: { contains: filters.search.trim(), mode: 'insensitive' } },
        { receivedFrom: { contains: filters.search.trim(), mode: 'insensitive' } },
        { partyCode: { contains: filters.search.trim(), mode: 'insensitive' } },
        { paymentReferenceNumber: { contains: filters.search.trim(), mode: 'insensitive' } },
        { remarks: { contains: filters.search.trim(), mode: 'insensitive' } },
      ];
    }

    return this.prisma.provisionalReceipt.findMany({
      where,
      include: {
        company: { select: { id: true, code: true, name: true, legalName: true, logoUrl: true, taxId: true, strnId: true, address: true, phone: true } },
        dealer: { select: { id: true, code: true, name: true } },
        region: { select: { id: true, code: true, name: true } },
        territory: { select: { id: true, code: true, name: true } },
        attachments: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true, createdAt: true } },
        _count: { select: { products: true, allocations: true, attachments: true } },
      },
      orderBy: { receiptDate: 'desc' },
      take: 200,
    });
  }

  /**
   * PR Dashboard Cards:
   * Total PR, Pending Allocation, Partially Allocated, Fully Allocated, Posted, Cancelled, Amounts
   */
  async getPrDashboard(companyId?: string) {
    const where: any = {};
    if (companyId && companyId !== 'ALL') where.companyId = companyId;

    const prs = await this.prisma.provisionalReceipt.findMany({
      where,
      select: {
        status: true,
        allocationStatus: true,
        totalAmount: true,
        allocatedAmount: true,
        unallocatedAmount: true,
      },
    });

    let totalPrCount = prs.length;
    let pendingCount = 0;
    let partialCount = 0;
    let fullyAllocatedCount = 0;
    let postedCount = 0;
    let reversedCount = 0;
    let cancelledCount = 0;
    let totalAmount = 0;
    let allocatedAmount = 0;
    let unallocatedAmount = 0;

    for (const p of prs) {
      const tot = Number(p.totalAmount);
      const alloc = Number(p.allocatedAmount);
      const unalloc = Number(p.unallocatedAmount);

      totalAmount += tot;
      allocatedAmount += alloc;
      unallocatedAmount += unalloc;

      if (p.status === 'POSTED') postedCount++;
      if (p.status === 'REVERSED') reversedCount++;
      if (p.status === 'CANCELLED') cancelledCount++;

      if (p.allocationStatus === 'UNALLOCATED') pendingCount++;
      else if (p.allocationStatus === 'PARTIALLY_ALLOCATED') partialCount++;
      else if (p.allocationStatus === 'FULLY_ALLOCATED') fullyAllocatedCount++;
    }

    return {
      totalPr: totalPrCount,
      pendingAllocation: pendingCount,
      partiallyAllocated: partialCount,
      fullyAllocated: fullyAllocatedCount,
      posted: postedCount,
      reversed: reversedCount,
      cancelled: cancelledCount,
      totalAmount: Math.round(totalAmount * 100) / 100,
      allocatedAmount: Math.round(allocatedAmount * 100) / 100,
      unallocatedAmount: Math.round(unallocatedAmount * 100) / 100,
    };
  }

  /**
   * PR Audit History
   */
  async getPrAudit(id: string) {
    const pr = await this.prisma.provisionalReceipt.findUnique({
      where: { id },
      include: {
        allocations: {
          include: { dealer: { select: { code: true, name: true } } },
        },
      },
    });
    if (!pr) throw new NotFoundException('Provisional Receipt not found');

    const auditSteps: Array<{
      action: string;
      timestamp: Date;
      user: string;
      details: string;
    }> = [
      {
        action: 'PR Created',
        timestamp: pr.createdAt,
        user: pr.createdById || 'System',
        details: `PR ${pr.prNumber} created for PKR ${pr.totalAmount} from ${pr.receivedFrom}`,
      },
    ];

    if (pr.postedAt) {
      auditSteps.push({
        action: 'PR Posted & Collection Cleared',
        timestamp: pr.postedAt,
        user: pr.postedById || pr.createdById || 'System',
        details: `Receipt posted to Cash/Bank and Collection Clearing (103500)`,
      });
    }

    for (const a of pr.allocations) {
      auditSteps.push({
        action: `Dealer Allocation (${a.status})`,
        timestamp: a.createdAt,
        user: 'System',
        details: `Allocated PKR ${a.allocatedAmount} to ${a.dealer.name} (${a.dealer.code}). Dealer outstanding reduced.`,
      });
    }

    if (pr.reversedAt) {
      auditSteps.push({
        action: 'PR Reversed',
        timestamp: pr.reversedAt,
        user: pr.reversedById || 'Management',
        details: `Reversed: ${pr.reversalReason || 'No reason specified'}. Dealer outstanding & credit restored.`,
      });
    }

    return auditSteps;
  }

  /**
   * Suggest Next Sequential PR Number within Company Scope
   */
  async getNextPrNumber(companyId?: string) {
    if (!companyId || companyId === 'ALL') {
      return { prNumber: `PR-${new Date().getFullYear()}-0001` };
    }

    const latestPr = await this.prisma.provisionalReceipt.findFirst({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      select: { prNumber: true },
    });

    if (!latestPr) {
      return { prNumber: `PR-${new Date().getFullYear()}-0001` };
    }

    const match = latestPr.prNumber.match(/^(.*?)(\d+)$/);
    if (match && match[1] !== undefined && match[2] !== undefined) {
      const nextSeq = parseInt(match[2], 10) + 1;
      return { prNumber: `${match[1]}${String(nextSeq).padStart(match[2].length, '0')}` };
    }

    return { prNumber: `PR-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}` };
  }

  /**
   * Check if PR Number already exists in Company Scope
   */
  async checkPrNumber(companyId: string, prNumber: string) {
    const cleanPr = prNumber?.trim().toUpperCase();
    if (!cleanPr || !companyId || companyId === 'ALL') return { exists: false };

    const existing = await this.prisma.provisionalReceipt.findUnique({
      where: {
        companyId_prNumber: {
          companyId,
          prNumber: cleanPr,
        },
      },
      select: { id: true, prNumber: true },
    });

    return { exists: !!existing };
  }

  /**
   * Fetch active Sales Officers in company scope
   */
  async getSalesOfficers(companyId?: string) {
    const company = await this.prisma.company.findFirst({
      where: companyId && companyId !== 'ALL' ? { id: companyId } : {},
      orderBy: [{ isParent: 'desc' }, { createdAt: 'asc' }],
    });
    if (!company) return [];

    // 1. Fetch users with sales/field roles or assignments
    const users = await this.prisma.user.findMany({
      where: {
        organizationId: company.organizationId,
        isActive: true,
        OR: [
          { companyId: company.id },
          { assignedDealers: { some: { companyId: company.id } } },
          { managedTerritories: { some: { zone: { region: { companyId: company.id } } } } },
          { marketAssignments: { some: { companyId: company.id } } },
        ],
      },
      include: {
        employee: true,
        userRoles: { include: { role: true } },
        assignedDealers: { where: { companyId: company.id }, select: { id: true } },
        managedTerritories: { select: { id: true } },
        marketAssignments: { where: { companyId: company.id } },
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });

    // 2. Also fetch employees with field/sales position in that company
    const employees = await this.prisma.employee.findMany({
      where: {
        companyId: company.id,
        status: 'ACTIVE',
      },
      include: {
        users: true,
        marketAssignments: true,
      },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    });

    const officerMap = new Map<string, any>();

    // Add matching users
    for (const u of users) {
      const isSales =
        u.userRoles.some((ur) => /sales|field|officer|agent|so/i.test(ur.role.name || ur.role.code)) ||
        u.assignedDealers.length > 0 ||
        u.managedTerritories.length > 0 ||
        u.marketAssignments.some((ma) => /sales|so/i.test(ma.roleScope)) ||
        (u.employee && /sales|field|officer/i.test(u.employee.position || ''));

      if (isSales || users.length <= 15) {
        const name = `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email;
        const code = u.employee?.employeeCode || u.email.split('@')[0];
        officerMap.set(u.id, {
          id: u.id,
          userId: u.id,
          employeeId: u.employeeId || undefined,
          name,
          code,
          email: u.email,
          phone: u.phone || u.employee?.phone || '',
          position: u.employee?.position || 'Sales Officer',
          dealerCount: u.assignedDealers.length,
        });
      }
    }

    // Add matching employees who might not have user accounts yet
    for (const e of employees) {
      const hasExisting = Array.from(officerMap.values()).some(
        (o) => o.employeeId === e.id || (e.users.length > 0 && e.users.some((u) => u.id === o.id)),
      );
      if (!hasExisting) {
        const isSales =
          /sales|field|officer|rep|agent/i.test(e.position || '') ||
          e.marketAssignments.length > 0;
        if (isSales || employees.length <= 10) {
          const name = `${e.firstName} ${e.lastName}`.trim();
          officerMap.set(e.id, {
            id: e.users[0]?.id || e.id,
            userId: e.users[0]?.id || undefined,
            employeeId: e.id,
            name,
            code: e.employeeCode,
            email: e.email || '',
            phone: e.phone || '',
            position: e.position || 'Sales Officer',
            dealerCount: 0,
          });
        }
      }
    }

    return Array.from(officerMap.values());
  }

  /**
   * Fetch only dealers assigned to selected Sales Officer in company
   * Shows complete market hierarchy: Dealer Code, Name, Shop, Territory, Zone, Region, Province
   */
  async getDealersByOfficer(companyId: string, officerId?: string, search?: string) {
    if (!companyId || companyId === 'ALL') return [];

    let targetUserId = officerId;
    let targetEmployeeId: string | undefined;

    if (officerId) {
      const user = await this.prisma.user.findUnique({
        where: { id: officerId },
        select: { id: true, employeeId: true },
      });
      if (user) {
        targetUserId = user.id;
        targetEmployeeId = user.employeeId || undefined;
      } else {
        const emp = await this.prisma.employee.findUnique({
          where: { id: officerId },
          include: { users: { select: { id: true } } },
        });
        if (emp) {
          targetEmployeeId = emp.id;
          targetUserId = emp.users[0]?.id;
        }
      }
    }

    // Find assigned territories for this officer
    const assignedTerritoryIds = new Set<string>();

    if (targetUserId) {
      const territories = await this.prisma.territory.findMany({
        where: { managerId: targetUserId },
        select: { id: true },
      });
      territories.forEach((t) => assignedTerritoryIds.add(t.id));

      const marketAssignments = await this.prisma.userMarketAssignment.findMany({
        where: {
          OR: [
            { userId: targetUserId },
            ...(targetEmployeeId ? [{ employeeId: targetEmployeeId }] : []),
          ],
          territoryId: { not: null },
        },
        select: { territoryId: true },
      });
      marketAssignments.forEach((ma) => {
        if (ma.territoryId) assignedTerritoryIds.add(ma.territoryId);
      });
    }

    const whereClause: any = {
      companyId,
      status: 'ACTIVE',
    };

    if (targetUserId) {
      whereClause.OR = [
        { assignedFieldOfficerId: targetUserId },
        { officerAssignments: { some: { userId: targetUserId } } },
        ...(assignedTerritoryIds.size > 0
          ? [{ territoryId: { in: Array.from(assignedTerritoryIds) } }]
          : []),
      ];
    }

    const dealers = await this.prisma.dealer.findMany({
      where: whereClause,
      include: {
        assignedOfficer: { select: { id: true, firstName: true, lastName: true } },
        territory: {
          include: {
            salesOfficer: { select: { id: true, firstName: true, lastName: true } },
            zone: {
              include: {
                region: true,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    // Strict Sales Officer scoping (Requirement 1): NEVER fall back to unrelated company dealers
    // when the selected Sales Officer has no assigned dealers.
    const formatted = dealers.map((d: any) => {
      const soUser = d.assignedOfficer || d.territory?.salesOfficer;
      const salesOfficerName = soUser ? `${soUser.firstName || ''} ${soUser.lastName || ''}`.trim() : '';
      return {
        id: d.id,
        code: d.code,
        name: d.name,
        businessName: d.businessName || d.name,
        contactPerson: d.contactPerson || '',
        phone: d.phone || '',
        address: d.address || '',
        city: d.city || '',
        creditLimit: Number(d.creditLimit || 0),
        currentBalance: Number(d.currentBalance || 0),
        territoryId: d.territoryId,
        territoryCode: d.territory?.code || '',
        territoryName: d.territory?.name || '',
        zoneId: d.territory?.zoneId,
        zoneCode: d.territory?.zone?.code || '',
        zoneName: d.territory?.zone?.name || '',
        regionId: d.territory?.zone?.regionId,
        regionCode: d.territory?.zone?.region?.code || '',
        regionName: d.territory?.zone?.region?.name || '',
        provinceName: d.territory?.zone?.region?.name?.includes('Sindh') ? 'Sindh' : 'Punjab',
        salesOfficerName,
      };
    });

    return search ? filterDealersByFuzzyQuery(formatted, search) : formatted;
  }

  /**
   * Fetch available Other Expense Products and standard Expense Heads
   */
  async getExpenseProducts(companyId?: string) {
    const fps = await this.prisma.finishedProduct.findMany({
      where: {
        ...(companyId && companyId !== 'ALL' ? { companyId } : {}),
        status: 'ACTIVE',
        OR: [
          { productType: { contains: 'other', mode: 'insensitive' } },
          { productType: { contains: 'expense', mode: 'insensitive' } },
          { mType: { contains: 'other', mode: 'insensitive' } },
          { productName: { contains: 'expense', mode: 'insensitive' } },
          { productName: { contains: 'bilty', mode: 'insensitive' } },
          { productName: { contains: 'freight', mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        productCode: true,
        productName: true,
        productType: true,
      },
      take: 20,
    });

    const expenseHeads = await this.prisma.expenseHead.findMany({
      where: {
        ...(companyId && companyId !== 'ALL' ? { companyId } : {}),
        isActive: true,
      },
      include: {
        items: { where: { isActive: true }, select: { id: true, code: true, name: true } },
      },
      orderBy: { name: 'asc' },
    });

    const list: Array<{
      id: string;
      code: string;
      name: string;
      category: string;
      expenseHeadId?: string;
      expenseItemId?: string;
      mainDivision?: string;
    }> = [];

    for (const fp of fps) {
      list.push({
        id: fp.id,
        code: fp.productCode,
        name: fp.productName,
        category: 'Product',
        mainDivision: 'SALES_EXPENSE',
      });
    }

    const standardCommon = [
      { name: 'Bilty Expense', code: 'EXP-BLT', division: 'SALES_EXPENSE' },
      { name: 'Freight Expense', code: 'EXP-FRT', division: 'SALES_EXPENSE' },
      { name: 'Field Travel & Fuel', code: 'EXP-FUEL', division: 'SALES_EXPENSE' },
      { name: 'Sales TA / DA Allowance', code: 'EXP-TADA', division: 'SALES_EXPENSE' },
      { name: 'Vehicle Maintenance & Repair', code: 'EXP-VMR', division: 'SALES_EXPENSE' },
      { name: 'Office Supplies & Stationery', code: 'EXP-SUP', division: 'GENERAL_EXPENSE' },
      { name: 'Miscellaneous Operational Expense', code: 'EXP-MISC', division: 'MISCELLANEOUS_EXPENSE' },
    ];

    for (const sc of standardCommon) {
      if (!list.some((it) => it.name.toLowerCase() === sc.name.toLowerCase())) {
        list.push({
          id: `STD-${sc.code}`,
          code: sc.code,
          name: sc.name,
          category: 'Standard Expense',
          mainDivision: sc.division,
        });
      }
    }

    for (const eh of expenseHeads) {
      if (!list.some((it) => it.name.toLowerCase() === eh.name.toLowerCase())) {
        list.push({
          id: eh.id,
          code: eh.code,
          name: eh.name,
          category: 'Expense Head',
          expenseHeadId: eh.id,
          mainDivision: eh.mainDivision,
        });
      }
      for (const item of eh.items) {
        if (!list.some((it) => it.name.toLowerCase() === item.name.toLowerCase())) {
          list.push({
            id: item.id,
            code: item.code,
            name: `${eh.name} — ${item.name}`,
            category: 'Expense Item',
            expenseHeadId: eh.id,
            expenseItemId: item.id,
            mainDivision: eh.mainDivision,
          });
        }
      }
    }

    return list;
  }

  /**
   * Get real Expense Head -> Sub-Category -> Item hierarchy for PR allocation
   */
  async getExpenseHierarchy(companyId?: string) {
    return this.prisma.expenseHead.findMany({
      where: {
        ...(companyId && companyId !== 'ALL' ? { companyId } : {}),
        isActive: true,
      },
      include: {
        subCategories: {
          where: { isActive: true },
          orderBy: { name: 'asc' },
          include: {
            items: {
              where: { isActive: true },
              orderBy: { name: 'asc' },
            },
          },
        },
        items: {
          where: { isActive: true },
          orderBy: { name: 'asc' },
        },
      },
      orderBy: [{ mainDivision: 'asc' }, { name: 'asc' }],
    });
  }
}
