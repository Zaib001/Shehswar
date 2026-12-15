/**
 * SHEHSWAR ONE360 - Financial Accounting & General Ledger Service
 *
 * Implements authoritative double-entry accounting:
 * - Transaction-driven: Automatically posts balanced journals for Sales, Purchases, Payments, Expenses
 * - General Ledger, Balance Sheet, Profit & Loss directly derived from posted transactions
 * - Reconciles with Dealer Ledger, Vendor Ledger, and Stock Ledger
 */
import { Injectable, Logger, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service';
import { Prisma } from '@shehswar/database';
import { DocumentNumberingService } from '../../platform/document-numbering/document-numbering.service';
import { v7 as uuidv7 } from 'uuid';
import { AuthUser } from '@shehswar/types';
import Decimal from 'decimal.js';

export interface JournalLineInput {
  accountId?: string;
  accountCode?: string;
  debit: number;
  credit: number;
  description?: string;
  dealerId?: string;
  vendorId?: string;
  salesOfficerId?: string;
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
}

export interface PostJournalInput {
  organizationId: string;
  companyId: string;
  sourceType?:
    | 'SALES_INVOICE'
    | 'SALES_RETURN'
    | 'PURCHASE_INVOICE'
    | 'DEALER_PAYMENT'
    | 'VENDOR_PAYMENT'
    | 'EXPENSE'
    | 'MANUAL_JOURNAL'
    | string;
  sourceId?: string;
  entryType?: string;
  referenceType?: string;
  referenceId?: string;
  referenceNumber?: string;
  entryNumber?: string;
  description?: string;
  entryDate?: Date;
  lines: JournalLineInput[];
  createdById?: string;
  strictAccountResolution?: boolean;
  postingMode?: 'NORMAL' | 'HISTORICAL' | string;
  migrationRef?: string;
  isReversal?: boolean;
  reversedEntryId?: string;
  idempotent?: boolean;
}

export interface CreateExpenseDto {
  companyId?: string;
  expenseDate: string | Date;
  expenseAccountCode?: string;
  expenseAccountId?: string;
  paymentAccountCode?: string;
  paymentAccountId?: string;
  paymentMethod?: 'CASH' | 'BANK' | 'PAYABLE';
  amount: number;
  taxAmount?: number;
  payee?: string;
  referenceNumber?: string;
  category?: string;
  description?: string;
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
}

@Injectable()
export class FinanceService {
  private readonly logger = new Logger(FinanceService.name);

  // Standard Chart of Accounts Master Blueprint
  public static readonly DEFAULT_ACCOUNTS = [
    { code: '101000', name: 'Cash on Hand', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
    { code: '102000', name: 'Operating Bank Account', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
    { code: '103000', name: 'Accounts Receivable (Trade Debtors)', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
    { code: '104000', name: 'Finished Goods Inventory', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
    { code: '105000', name: 'Raw & Packing Materials Inventory', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
    { code: '201000', name: 'Accounts Payable (Trade Creditors)', type: 'LIABILITY', category: 'CURRENT_LIABILITY', isSystem: true },
    { code: '202000', name: 'Sales Tax Payable (STRN)', type: 'LIABILITY', category: 'CURRENT_LIABILITY', isSystem: true },
    { code: '301000', name: 'Share Capital / Owner Equity', type: 'EQUITY', category: 'EQUITY', isSystem: true },
    { code: '302000', name: 'Retained Earnings', type: 'EQUITY', category: 'EQUITY', isSystem: true },
    { code: '401000', name: 'Sales Revenue - Commercial Goods', type: 'REVENUE', category: 'OPERATING_REVENUE', isSystem: true },
    { code: '402000', name: 'Sales Discounts & Trade Rebates', type: 'REVENUE', category: 'OPERATING_REVENUE', isSystem: true },
    { code: '403000', name: 'Sales Returns & Allowances', type: 'REVENUE', category: 'CONTRA_REVENUE', isSystem: true },
    { code: '501000', name: 'Cost of Goods Sold (COGS)', type: 'EXPENSE', category: 'COGS', isSystem: true },
    { code: '601000', name: 'General & Administrative Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '602000', name: 'Selling & Distribution Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '603000', name: 'Marketing & Field Schemes Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '604000', name: 'Freight & Transportation Charges', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '605000', name: 'Utilities & Communication Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '103500', name: 'Collection Clearing (Unallocated PR)', type: 'ASSET', category: 'CURRENT_ASSET', isSystem: true },
    { code: '203000', name: 'Salaries & Wages Payable', type: 'LIABILITY', category: 'CURRENT_LIABILITY', isSystem: true },
    { code: '606000', name: 'Vehicle & Fuel Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '607000', name: 'Salaries & Staff Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
    { code: '609000', name: 'Miscellaneous & Other Operating Expenses', type: 'EXPENSE', category: 'OPERATING_EXPENSE', isSystem: true },
  ];

  constructor(
    private readonly prisma: PrismaService,
    private readonly documentNumbering: DocumentNumberingService,
  ) {}

  /**
   * Ensures Standard Chart of Accounts exist for the given company
   */
  async ensureDefaultAccounts(companyId: string, organizationId: string): Promise<void> {
    for (const def of FinanceService.DEFAULT_ACCOUNTS) {
      const existing = await this.prisma.account.findFirst({
        where: {
          organizationId,
          accountCode: def.code,
        },
      });

      if (!existing) {
        await this.prisma.account.create({
          data: {
            id: uuidv7(),
            organizationId,
            companyId,
            accountCode: def.code,
            accountName: def.name,
            accountType: def.type,
            category: def.category,
            isSystem: def.isSystem,
            isActive: true,
            currentBalance: 0,
          },
        });
      }
    }
  }

  public static readonly CODE_ALIASES: Record<string, string> = {
    '1000': '101000',
    '1010': '102000',
    '1100': '103000',
    '1200': '104000',
    '2000': '201000',
    '2100': '202000',
    '3000': '301000',
    '4000': '401000',
    '4020': '402000',
    '4030': '403000',
    '4100': '403000',
    '5000': '501000',
    '6000': '601000',
    '6090': '609000',
  };

  /**
   * Look up an existing account without auto-creating it.
   * Respects both organization-level unique constraints and company-level preferences.
   */
  async findConfiguredAccount(
    tx: Prisma.TransactionClient | PrismaService,
    organizationId: string,
    companyId: string | undefined,
    codeOrId: string,
  ): Promise<any | null> {
    const targetCode = FinanceService.CODE_ALIASES[codeOrId] || codeOrId;
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(codeOrId);

    const candidates = await (tx as any).account.findMany({
      where: {
        organizationId,
        isActive: true,
        OR: isUuid
          ? [{ id: codeOrId }, { accountCode: codeOrId }, { accountCode: targetCode }]
          : [
              { accountCode: codeOrId },
              { accountCode: targetCode },
              { accountCode: { endsWith: `-${targetCode}` } },
              { accountCode: { endsWith: `-${codeOrId}` } },
            ],
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!candidates || candidates.length === 0) return null;

    if (companyId) {
      const exactCompanyMatch = candidates.find(
        (c: any) => c.companyId === companyId && (c.accountCode === codeOrId || c.accountCode === targetCode || c.accountCode.endsWith(`-${targetCode}`)),
      );
      if (exactCompanyMatch) return exactCompanyMatch;
    }

    const orgSharedMatch = candidates.find((c: any) => !c.companyId && (c.accountCode === targetCode || c.accountCode === codeOrId));
    if (orgSharedMatch) return orgSharedMatch;

    const exactOrgCode = candidates.find((c: any) => c.accountCode === targetCode || c.accountCode === codeOrId);
    return exactOrgCode || candidates[0];
  }

  /**
   * Strict account resolution without auto-creating fallback accounts.
   * Used for historical financial posting and strict accounting verification.
   */
  async resolveAccountStrict(
    tx: Prisma.TransactionClient | PrismaService,
    organizationId: string,
    companyId: string | undefined,
    codeOrId: string,
  ): Promise<any> {
    const account = await this.findConfiguredAccount(tx, organizationId, companyId, codeOrId);
    if (!account) {
      const targetCode = FinanceService.CODE_ALIASES[codeOrId] || codeOrId;
      throw new BadRequestException(
        `Missing configured financial account '${codeOrId}' (canonical '${targetCode}') for organization ${organizationId}. Configure or initialize Chart of Accounts before financial posting.`,
      );
    }
    return account;
  }

  /**
   * Read-only Chart of Accounts readiness check.
   */
  async verifyChartOfAccounts(
    organizationId: string,
    companyId?: string,
    requiredCodes: string[] = ['103000', '401000', '202000', '403000'],
    tx?: Prisma.TransactionClient | PrismaService,
  ) {
    const client = tx || this.prisma;
    const resolvedAccounts: Record<string, any> = {};
    const missingCodes: string[] = [];
    const blockers: string[] = [];

    for (const rawCode of requiredCodes) {
      const canonical = FinanceService.CODE_ALIASES[rawCode] || rawCode;
      const acct = await this.findConfiguredAccount(client, organizationId, companyId, rawCode);
      if (acct) {
        resolvedAccounts[rawCode] = {
          id: acct.id,
          accountCode: acct.accountCode,
          accountName: acct.accountName,
          accountType: acct.accountType,
          category: acct.category,
          companyId: acct.companyId,
        };
      } else {
        missingCodes.push(canonical);
        const def = FinanceService.DEFAULT_ACCOUNTS.find((d) => d.code === canonical);
        blockers.push(
          `Missing Chart of Accounts entry '${canonical}' (${def?.name || rawCode}) for org ${organizationId}${companyId ? ` / company ${companyId}` : ''}`,
        );
      }
    }

    return {
      configured: missingCodes.length === 0,
      organizationId,
      companyId: companyId || null,
      requiredCodes: requiredCodes.map((c) => FinanceService.CODE_ALIASES[c] || c),
      missingCodes: Array.from(new Set(missingCodes)),
      blockers,
      resolvedAccounts,
    };
  }

  /**
   * Idempotent Chart of Accounts initialization respecting organization uniqueness & company constraints.
   * Never overwrites or deletes existing accounts. Supports dryRun preview.
   */
  async initializeChartOfAccounts(
    organizationId: string,
    companyId: string,
    options?: { dryRun?: boolean; codes?: string[]; useCompanyPrefixOnConflict?: boolean },
  ) {
    const defsToCheck =
      options?.codes && options.codes.length > 0
        ? FinanceService.DEFAULT_ACCOUNTS.filter((d) =>
            options.codes!.some((c) => c === d.code || FinanceService.CODE_ALIASES[c] === d.code),
          )
        : FinanceService.DEFAULT_ACCOUNTS;

    const company = companyId
      ? await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, code: true, name: true } })
      : null;

    const plannedCreates: any[] = [];
    const existingAccounts: any[] = [];

    for (const def of defsToCheck) {
      const existing = await this.findConfiguredAccount(this.prisma, organizationId, companyId, def.code);
      if (existing) {
        existingAccounts.push({
          id: existing.id,
          accountCode: existing.accountCode,
          accountName: existing.accountName,
          companyId: existing.companyId,
        });
        continue;
      }

      const orgCodeTaken = await this.prisma.account.findFirst({
        where: { organizationId, accountCode: def.code },
      });

      const targetCode =
        orgCodeTaken && options?.useCompanyPrefixOnConflict && company?.code
          ? `${company.code.toUpperCase()}-${def.code}`
          : def.code;

      if (orgCodeTaken && !options?.useCompanyPrefixOnConflict) {
        existingAccounts.push({
          id: orgCodeTaken.id,
          accountCode: orgCodeTaken.accountCode,
          accountName: orgCodeTaken.accountName,
          companyId: orgCodeTaken.companyId,
        });
        continue;
      }

      plannedCreates.push({
        id: uuidv7(),
        organizationId,
        companyId: companyId || null,
        accountCode: targetCode,
        accountName: def.name,
        accountType: def.type,
        category: def.category,
        isSystem: def.isSystem,
        isActive: true,
        currentBalance: 0,
      });
    }

    if (options?.dryRun) {
      return {
        dryRun: true,
        organizationId,
        companyId,
        existingCount: existingAccounts.length,
        plannedCreateCount: plannedCreates.length,
        plannedCreates: plannedCreates.map((p) => ({
          accountCode: p.accountCode,
          accountName: p.accountName,
          accountType: p.accountType,
          category: p.category,
        })),
        existingAccounts,
      };
    }

    const createdAccounts: any[] = [];
    if (plannedCreates.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        for (const item of plannedCreates) {
          const dup = await tx.account.findFirst({
            where: { organizationId: item.organizationId, accountCode: item.accountCode },
          });
          if (!dup) {
            const created = await tx.account.create({ data: item });
            createdAccounts.push(created);
          }
        }
      });
    }

    return {
      dryRun: false,
      organizationId,
      companyId,
      existingCount: existingAccounts.length,
      createdCount: createdAccounts.length,
      createdAccounts: createdAccounts.map((a) => ({
        id: a.id,
        accountCode: a.accountCode,
        accountName: a.accountName,
        accountType: a.accountType,
      })),
    };
  }

  /**
   * Resolves an account by code or ID (auto-provisions defaults during normal runtime if permitted)
   */
  async resolveAccount(
    tx: Prisma.TransactionClient,
    organizationId: string,
    companyId: string,
    codeOrId: string,
  ): Promise<any> {
    const targetCode = FinanceService.CODE_ALIASES[codeOrId] || codeOrId;
    let account = await this.findConfiguredAccount(tx, organizationId, companyId, codeOrId);

    if (!account) {
      // Find matching default
      const defaultDef = FinanceService.DEFAULT_ACCOUNTS.find(
        (d) => d.code === targetCode || d.code === codeOrId,
      );
      if (defaultDef) {
        account = await tx.account.create({
          data: {
            id: uuidv7(),
            organizationId,
            companyId,
            accountCode: defaultDef.code,
            accountName: defaultDef.name,
            accountType: defaultDef.type,
            category: defaultDef.category,
            isSystem: defaultDef.isSystem,
            isActive: true,
            currentBalance: 0,
          },
        });
      } else {
        // Resilient auto-provisioning for any unseeded operating account
        let fallbackType: 'EXPENSE' | 'LIABILITY' | 'ASSET' | 'REVENUE' | 'EQUITY' = 'EXPENSE';
        let fallbackCategory = 'OPERATING_EXPENSE';
        let fallbackName = `Account ${targetCode}`;

        if (targetCode.startsWith('6') || targetCode.startsWith('5')) {
          fallbackType = 'EXPENSE';
          fallbackCategory = 'OPERATING_EXPENSE';
          fallbackName = targetCode === '609000' ? 'Miscellaneous & Operating Expenses' : 'Operating Expenses';
        } else if (targetCode.startsWith('2')) {
          fallbackType = 'LIABILITY';
          fallbackCategory = 'CURRENT_LIABILITY';
          fallbackName = 'Accounts Payable / Liability';
        } else if (targetCode.startsWith('1')) {
          fallbackType = 'ASSET';
          fallbackCategory = 'CURRENT_ASSET';
          fallbackName = 'Current Asset';
        }

        account = await tx.account.create({
          data: {
            id: uuidv7(),
            organizationId,
            companyId,
            accountCode: targetCode,
            accountName: fallbackName,
            accountType: fallbackType,
            category: fallbackCategory,
            isSystem: false,
            isActive: true,
            currentBalance: 0,
          },
        });
      }
    }

    return account;
  }

  /**
   * Posts an atomic, balanced Journal Entry inside an existing transaction
   */
  async postJournalEntry(
    tx: Prisma.TransactionClient,
    input: PostJournalInput,
  ): Promise<any> {
    const entryDate = input.entryDate ? new Date(input.entryDate) : new Date();

    let totalDebitDec = new Decimal(0);
    let totalCreditDec = new Decimal(0);
    const resolvedLines: Array<{
      id: string;
      accountId: string;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      description?: string;
      dealerId?: string;
      vendorId?: string;
      salesOfficerId?: string;
      regionId?: string;
      zoneId?: string;
      territoryId?: string;
    }> = [];

    for (const line of input.lines) {
      const debitDec = new Decimal(line.debit || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const creditDec = new Decimal(line.credit || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      if (debitDec.isZero() && creditDec.isZero()) continue;

      totalDebitDec = totalDebitDec.plus(debitDec);
      totalCreditDec = totalCreditDec.plus(creditDec);

      const accountIdentifier = line.accountId || line.accountCode;
      if (!accountIdentifier) {
        throw new BadRequestException('Each journal line must specify accountId or accountCode');
      }

      const account = input.strictAccountResolution
        ? await this.resolveAccountStrict(tx, input.organizationId, input.companyId, accountIdentifier)
        : await this.resolveAccount(tx, input.organizationId, input.companyId, accountIdentifier);

      resolvedLines.push({
        id: uuidv7(),
        accountId: account.id,
        debit: new Prisma.Decimal(debitDec.toFixed(2)),
        credit: new Prisma.Decimal(creditDec.toFixed(2)),
        description: line.description || input.description,
        dealerId: line.dealerId,
        vendorId: line.vendorId,
        salesOfficerId: line.salesOfficerId,
        regionId: line.regionId,
        zoneId: line.zoneId,
        territoryId: line.territoryId,
      });

      const isNormalDebit = account.accountType === 'ASSET' || account.accountType === 'EXPENSE';
      const balanceDeltaDec = isNormalDebit ? debitDec.minus(creditDec) : creditDec.minus(debitDec);

      await tx.account.update({
        where: { id: account.id },
        data: {
          currentBalance: {
            increment: new Prisma.Decimal(balanceDeltaDec.toFixed(4)),
          },
        },
      });
    }

    totalDebitDec = totalDebitDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    totalCreditDec = totalCreditDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    const diffDec = totalDebitDec.minus(totalCreditDec).abs();
    if (diffDec.greaterThan(new Decimal('0.01'))) {
      throw new BadRequestException(
        `Journal entry is unbalanced! Total Debit (PKR ${totalDebitDec.toFixed(2)}) does not equal Total Credit (PKR ${totalCreditDec.toFixed(2)}). Difference: ${diffDec.toFixed(2)}`,
      );
    }

    const totalDebit = new Prisma.Decimal(totalDebitDec.toFixed(4));
    const totalCredit = new Prisma.Decimal(totalCreditDec.toFixed(4));

    const sourceType = (input.sourceType || input.entryType || 'MANUAL_JOURNAL') as any;
    const rawSourceId = input.sourceId || input.referenceId || null;
    const isSourceUuid = rawSourceId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawSourceId);
    const sourceId = isSourceUuid ? rawSourceId : null;

    let companyId = input.companyId;
    let organizationId = input.organizationId;
    if (!companyId) {
      const defaultCompany = await tx.company.findFirst({
        where: organizationId ? { organizationId } : {},
        orderBy: [{ isParent: 'desc' }, { createdAt: 'asc' }],
      });
      if (defaultCompany) {
        companyId = defaultCompany.id;
        if (!organizationId) organizationId = defaultCompany.organizationId;
      }
    }

    const effectiveOrgId = organizationId || input.organizationId;
    const effectiveCompanyId = companyId || input.companyId;

    const effectiveIsReversal = Boolean(
      input.isReversal ||
        (input.referenceType && String(input.referenceType).toUpperCase().includes('REVERSAL')),
    );

    // Duplicate protection: block duplicate active (non-reversed, non-reversal) journal for commercial source documents
    const guardSourceTypes = [
      'SALES_INVOICE',
      'SALES_RETURN',
      'PURCHASE_INVOICE',
      'DEALER_PAYMENT',
      'PAYMENT_RECEIPT',
      'VENDOR_PAYMENT',
    ];
    if (!effectiveIsReversal && sourceId && guardSourceTypes.includes(String(sourceType))) {
      const existingActive = await tx.journalEntry.findFirst({
        where: {
          companyId: effectiveCompanyId,
          sourceType,
          sourceId,
          isReversed: false,
          isReversal: false,
          status: 'POSTED',
        },
        include: { lines: { include: { account: true } } },
      });
      if (existingActive) {
        if (input.idempotent) {
          return existingActive;
        }
        throw new ConflictException(
          `Active journal entry ${existingActive.entryNumber} already exists for ${sourceType} ${sourceId}. Reverse it first before reposting.`,
        );
      }
    }

    const docPrefix =
      sourceType === 'SALES_INVOICE'
        ? 'SJ'
        : sourceType === 'SALES_RETURN'
        ? 'SR'
        : sourceType === 'PURCHASE_INVOICE'
        ? 'PJ'
        : sourceType === 'DEALER_PAYMENT'
        ? 'CR'
        : sourceType === 'VENDOR_PAYMENT'
        ? 'CD'
        : sourceType === 'EXPENSE'
        ? 'EX'
        : 'JV';

    let entryNumber = input.entryNumber;
    if (!entryNumber) {
      entryNumber = await this.documentNumbering.getNextDocumentNumber({
        organizationId: effectiveOrgId,
        companyId: effectiveCompanyId,
        documentType: docPrefix as any,
      });
    } else if (!effectiveIsReversal) {
      // If a document was previously reversed and is now re-posted, ensure entryNumber stays unique per [companyId, entryNumber]
      const dupNumber = await tx.journalEntry.findFirst({
        where: { companyId: effectiveCompanyId, entryNumber },
      });
      if (dupNumber) {
        entryNumber = `${entryNumber}-R${Date.now().toString().slice(-4)}`;
      }
    }

    const journalEntry = await tx.journalEntry.create({
      data: {
        id: uuidv7(),
        organizationId: effectiveOrgId,
        companyId: effectiveCompanyId,
        entryNumber,
        entryDate,
        sourceType,
        sourceId,
        referenceNumber: input.referenceNumber ?? (!isSourceUuid ? rawSourceId : null),
        description: input.description ?? `${sourceType} posting`,
        totalDebit,
        totalCredit,
        isBalanced: true,
        status: 'POSTED',
        createdById: input.createdById ?? null,
        postingMode: input.postingMode ?? 'NORMAL',
        migrationRef: input.migrationRef ?? null,
        isReversal: effectiveIsReversal,
        isReversed: false,
        reversedEntryId: input.reversedEntryId ?? null,
        lines: {
          create: resolvedLines,
        },
      },
      include: {
        lines: {
          include: {
            account: true,
          },
        },
      },
    });

    this.logger.log(
      `Financial Journal posted: ${entryNumber} (${input.sourceType}) | Dr: PKR ${totalDebitDec.toFixed(2)} = Cr: PKR ${totalCreditDec.toFixed(2)}`,
    );

    return journalEntry;
  }

  /**
   * Reverse an active POSTED JournalEntry via an auditable compensating reversal journal entry.
   * Swaps debit <-> credit across all original lines without deleting the original record.
   */
  async reverseJournalEntry(
    tx: Prisma.TransactionClient,
    params: {
      organizationId: string;
      companyId: string;
      sourceType: string;
      sourceId: string;
      reversalDate?: Date;
      reversedById: string;
      reason?: string;
      postingMode?: string;
      migrationRef?: string;
    },
  ): Promise<any | null> {
    const activeEntries = await tx.journalEntry.findMany({
      where: {
        companyId: params.companyId,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        status: 'POSTED',
        isReversed: false,
        isReversal: false,
      },
      include: {
        lines: { include: { account: true } },
      },
    });

    if (activeEntries.length === 0) {
      return null;
    }

    const reversalDate = params.reversalDate ?? new Date();
    const createdReversals: any[] = [];

    for (const orig of activeEntries) {
      let revNumber = `REV-${orig.entryNumber}`.slice(0, 50);
      const dupRev = await tx.journalEntry.findFirst({
        where: { companyId: orig.companyId, entryNumber: revNumber },
      });
      if (dupRev) {
        revNumber = `REV-${Date.now().toString().slice(-6)}-${orig.entryNumber}`.slice(0, 50);
      }

      const reversal = await this.postJournalEntry(tx, {
        organizationId: params.organizationId,
        companyId: params.companyId,
        entryNumber: revNumber,
        entryDate: reversalDate,
        sourceType: orig.sourceType,
        sourceId: orig.sourceId ?? undefined,
        referenceNumber: orig.referenceNumber ?? undefined,
        description: `REVERSAL of ${orig.entryNumber}${params.reason ? `: ${params.reason}` : ''}`,
        createdById: params.reversedById,
        postingMode: params.postingMode || orig.postingMode || 'NORMAL',
        migrationRef: params.migrationRef ?? orig.migrationRef ?? undefined,
        isReversal: true,
        reversedEntryId: orig.id,
        lines: orig.lines.map((l: any) => ({
          accountId: l.accountId,
          debit: Number(l.credit || 0),
          credit: Number(l.debit || 0),
          description: `Reversal: ${l.description || orig.description || orig.entryNumber}`,
          dealerId: l.dealerId ?? undefined,
          vendorId: l.vendorId ?? undefined,
          salesOfficerId: l.salesOfficerId ?? undefined,
          regionId: l.regionId ?? undefined,
          zoneId: l.zoneId ?? undefined,
          territoryId: l.territoryId ?? undefined,
        })),
      });

      await tx.journalEntry.update({
        where: { id: orig.id },
        data: {
          status: 'REVERSED',
          isReversed: true,
          reversedAt: reversalDate,
          reversedById: params.reversedById,
          reversedEntryId: reversal.id,
        },
      });

      createdReversals.push(reversal);
    }

    return createdReversals.length === 1 ? createdReversals[0] : createdReversals;
  }

  /**
   * Create and post an operational expense entry with automatic double-entry journal
   */
  async createExpense(dto: CreateExpenseDto, actor: AuthUser) {
    let organizationId = actor.organizationId;
    let companyId = dto.companyId || actor.companyId;

    if (!companyId) {
      const defaultCompany = await this.prisma.company.findFirst({
        where: organizationId ? { organizationId } : {},
        orderBy: [{ isParent: 'desc' }, { createdAt: 'asc' }],
      });
      if (defaultCompany) {
        companyId = defaultCompany.id;
        if (!organizationId) organizationId = defaultCompany.organizationId;
      }
    }

    if (!companyId) {
      throw new BadRequestException('A valid company ID is required to record an expense.');
    }

    if (!dto.amount || Number(dto.amount) <= 0) {
      throw new BadRequestException('Expense amount must be greater than zero');
    }

    const amount = Number(dto.amount);
    const taxAmount = Number(dto.taxAmount || 0);
    const netExpense = amount - taxAmount;

    await this.ensureDefaultAccounts(companyId, organizationId);

    const expenseCode = dto.expenseAccountCode || '601000';
    const paymentCode = dto.paymentAccountCode || (dto.paymentMethod === 'CASH' ? '101000' : '102000');

    return this.prisma.$transaction(async (tx) => {
      const expenseAcc = await this.resolveAccount(tx, organizationId, companyId, dto.expenseAccountId || expenseCode);
      const paymentAcc = await this.resolveAccount(tx, organizationId, companyId, dto.paymentAccountId || paymentCode);

      const voucherNumber = await this.documentNumbering.getNextDocumentNumber({
        organizationId,
        companyId,
        documentType: 'EX' as any,
      });

      const expense = await tx.expenseEntry.create({
        data: {
          id: uuidv7(),
          organizationId,
          companyId,
          voucherNumber,
          expenseDate: dto.expenseDate ? new Date(dto.expenseDate) : new Date(),
          expenseAccountId: expenseAcc.id,
          paymentAccountId: paymentAcc.id,
          paymentMethod: dto.paymentMethod || 'BANK',
          amount,
          taxAmount,
          payee: dto.payee ?? null,
          referenceNumber: dto.referenceNumber ?? null,
          category: dto.category || expenseAcc.category,
          description: dto.description ?? `Expense: ${expenseAcc.accountName}`,
          regionId: dto.regionId ?? null,
          zoneId: dto.zoneId ?? null,
          territoryId: dto.territoryId ?? null,
          status: 'POSTED',
          createdById: actor.id,
        },
      });

      // Post General Ledger Journal:
      // Dr Expense Account (amount - tax)
      // Dr Tax Account (taxAmount if any)
      // Cr Cash / Bank Account (total amount)
      const lines: JournalLineInput[] = [
        {
          accountId: expenseAcc.id,
          debit: netExpense,
          credit: 0,
          description: dto.description || expenseAcc.accountName,
          regionId: dto.regionId,
          zoneId: dto.zoneId,
          territoryId: dto.territoryId,
        },
      ];

      if (taxAmount > 0) {
        lines.push({
          accountCode: '202000', // Tax
          debit: taxAmount,
          credit: 0,
          description: `Sales Tax on ${dto.payee || 'Expense'}`,
        });
      }

      lines.push({
        accountId: paymentAcc.id,
        debit: 0,
        credit: amount,
        description: `Payment via ${paymentAcc.accountName}`,
      });

      await this.postJournalEntry(tx, {
        organizationId,
        companyId,
        sourceType: 'EXPENSE',
        sourceId: expense.id,
        referenceNumber: voucherNumber,
        description: dto.description || `Expense payout to ${dto.payee || 'Vendor'}`,
        entryDate: dto.expenseDate ? new Date(dto.expenseDate) : new Date(),
        lines,
        createdById: actor.id,
      });

      return expense;
    });
  }

  /**
   * Authoritative Balance Sheet calculation directly from General Ledger
   * Assets = Liabilities + Equity
   */
  async getBalanceSheet(companyId: string, asOfDate?: string) {
    const dateLimit = asOfDate ? new Date(asOfDate) : new Date();
    dateLimit.setHours(23, 59, 59, 999);

    const where: any = {
      journalEntry: {
        status: 'POSTED',
        entryDate: { lte: dateLimit },
      },
    };

    if (companyId && companyId !== 'ALL') {
      where.journalEntry.companyId = companyId;
    }

    const lines = await this.prisma.journalEntryLine.findMany({
      where,
      include: {
        account: true,
      },
    });

    // Aggregate balances by base account code (strips company prefix like COMP-NECTAR-)
    const accountBalances = new Map<string, { account: any; net: number }>();

    for (const line of lines) {
      const rawCode = line.account.accountCode || '';
      const code = rawCode.includes('-') ? rawCode.split('-').pop()! : rawCode;
      const current = accountBalances.get(code) || { account: line.account, net: 0 };
      const debit = Number(line.debit || 0);
      const credit = Number(line.credit || 0);

      const isNormalDebit = line.account.accountType === 'ASSET' || line.account.accountType === 'EXPENSE';
      const delta = isNormalDebit ? (debit - credit) : (credit - debit);

      current.net += delta;
      accountBalances.set(code, current);
    }

    // Current Assets
    const cashAndBank = (accountBalances.get('101000')?.net || 0) + (accountBalances.get('102000')?.net || 0);
    const accountsReceivable = accountBalances.get('103000')?.net || 0;
    const inventory = (accountBalances.get('104000')?.net || 0) + (accountBalances.get('105000')?.net || 0);
    const otherAssets = 0;
    const totalCurrentAssets = cashAndBank + accountsReceivable + inventory + otherAssets;

    const fixedAssets = 0;
    const totalNonCurrentAssets = fixedAssets;
    const totalAssets = totalCurrentAssets + totalNonCurrentAssets;

    // Current Liabilities
    const accountsPayable = accountBalances.get('201000')?.net || 0;
    const taxesPayable = accountBalances.get('202000')?.net || 0;
    const otherLiabilities = 0;
    const totalLiabilities = accountsPayable + taxesPayable + otherLiabilities;

    // Equity & Net Income Rollup
    // Net Income = Sum(Revenues) - Sum(COGS + Expenses)
    let totalRevenue = 0;
    let totalExpense = 0;

    for (const [code, item] of accountBalances.entries()) {
      if (item.account.accountType === 'REVENUE') {
        if (code === '402000') {
          totalRevenue -= item.net; // Legacy contra revenue sign convention
        } else if (code === '403000') {
          totalRevenue += item.net; // Credit - Debit is already negative on sales return debits
        } else {
          totalRevenue += item.net;
        }
      } else if (item.account.accountType === 'EXPENSE') {
        totalExpense += item.net;
      }
    }

    const currentPeriodProfit = totalRevenue - totalExpense;
    const shareCapital = accountBalances.get('301000')?.net || 0;
    const retainedEarnings = (accountBalances.get('302000')?.net || 0) + currentPeriodProfit;
    const totalEquity = shareCapital + retainedEarnings;

    const totalLiabilitiesAndEquity = totalLiabilities + totalEquity;
    const variance = Math.round(Math.abs(totalAssets - totalLiabilitiesAndEquity) * 100) / 100;
    const isBalanced = variance < 1.0;

    return {
      asOfDate: dateLimit.toISOString(),
      companyId,
      currentAssets: {
        cashAndBank: Math.round(cashAndBank * 100) / 100,
        accountsReceivable: Math.round(accountsReceivable * 100) / 100,
        inventory: Math.round(inventory * 100) / 100,
        otherAssets: Math.round(otherAssets * 100) / 100,
        total: Math.round(totalCurrentAssets * 100) / 100,
      },
      nonCurrentAssets: {
        fixedAssets: Math.round(fixedAssets * 100) / 100,
        total: Math.round(totalNonCurrentAssets * 100) / 100,
      },
      totalAssets: Math.round(totalAssets * 100) / 100,
      currentLiabilities: {
        accountsPayable: Math.round(accountsPayable * 100) / 100,
        taxesPayable: Math.round(taxesPayable * 100) / 100,
        otherLiabilities: Math.round(otherLiabilities * 100) / 100,
        total: Math.round(totalLiabilities * 100) / 100,
      },
      totalLiabilities: Math.round(totalLiabilities * 100) / 100,
      equity: {
        shareCapital: Math.round(shareCapital * 100) / 100,
        retainedEarnings: Math.round(retainedEarnings * 100) / 100,
        currentPeriodProfit: Math.round(currentPeriodProfit * 100) / 100,
        total: Math.round(totalEquity * 100) / 100,
      },
      totalLiabilitiesAndEquity: Math.round(totalLiabilitiesAndEquity * 100) / 100,
      isBalanced,
      variance,
    };
  }

  /**
   * Authoritative Profit & Loss statement directly from General Ledger
   */
  async getProfitLoss(companyId: string, startDate?: string, endDate?: string) {
    const start = startDate ? new Date(startDate) : new Date(new Date().getFullYear(), 0, 1);
    const end = endDate ? new Date(endDate) : new Date();
    end.setHours(23, 59, 59, 999);

    const where: any = {
      journalEntry: {
        status: 'POSTED',
        entryDate: {
          gte: start,
          lte: end,
        },
      },
    };

    if (companyId && companyId !== 'ALL') {
      where.journalEntry.companyId = companyId;
    }

    const lines = await this.prisma.journalEntryLine.findMany({
      where,
      include: {
        account: true,
      },
    });

    let grossSales = 0;
    let salesDiscounts = 0;
    let cogs = 0;
    let sellingAndDistribution = 0;
    let marketingAndSchemes = 0;
    let administrative = 0;
    let otherExpenses = 0;

    for (const line of lines) {
      const rawCode = line.account.accountCode || '';
      const code = rawCode.includes('-') ? rawCode.split('-').pop()! : rawCode;
      const debit = Number(line.debit || 0);
      const credit = Number(line.credit || 0);

      if (code === '401000' || (line.account.accountType === 'REVENUE' && code !== '402000' && code !== '403000')) {
        grossSales += (credit - debit);
      } else if (code === '402000' || code === '403000') {
        salesDiscounts += (debit - credit);
      } else if (code === '501000' || line.account.category === 'COGS') {
        cogs += (debit - credit);
      } else if (code === '602000' || code === '604000') {
        sellingAndDistribution += (debit - credit);
      } else if (code === '603000') {
        marketingAndSchemes += (debit - credit);
      } else if (code === '601000') {
        administrative += (debit - credit);
      } else if (line.account.accountType === 'EXPENSE') {
        otherExpenses += (debit - credit);
      }
    }

    const netSales = grossSales - salesDiscounts;
    const grossProfit = netSales - cogs;
    const totalOperatingExpenses = sellingAndDistribution + marketingAndSchemes + administrative + otherExpenses;
    const operatingProfit = grossProfit - totalOperatingExpenses;
    const netProfit = operatingProfit;

    const grossMarginPercent = netSales > 0 ? (grossProfit / netSales) * 100 : 0;
    const netMarginPercent = netSales > 0 ? (netProfit / netSales) * 100 : 0;

    return {
      period: `${start.toLocaleDateString()} to ${end.toLocaleDateString()}`,
      startDate: start.toISOString(),
      endDate: end.toISOString(),
      companyId,
      revenue: {
        grossSales: Math.round(grossSales * 100) / 100,
        discounts: Math.round(salesDiscounts * 100) / 100,
        netSales: Math.round(netSales * 100) / 100,
      },
      costOfGoodsSold: {
        cogs: Math.round(cogs * 100) / 100,
      },
      grossProfit: Math.round(grossProfit * 100) / 100,
      grossMarginPercent: Math.round(grossMarginPercent * 100) / 100,
      operatingExpenses: {
        sellingAndDistribution: Math.round(sellingAndDistribution * 100) / 100,
        marketingAndSchemes: Math.round(marketingAndSchemes * 100) / 100,
        administrative: Math.round(administrative * 100) / 100,
        otherExpenses: Math.round(otherExpenses * 100) / 100,
        total: Math.round(totalOperatingExpenses * 100) / 100,
      },
      operatingProfit: Math.round(operatingProfit * 100) / 100,
      netProfit: Math.round(netProfit * 100) / 100,
      netMarginPercent: Math.round(netMarginPercent * 100) / 100,
    };
  }

  /**
   * Returns General Ledger entries with full drill-down
   */
  async getGeneralLedger(companyId: string, options?: { accountCode?: string; startDate?: string; endDate?: string; limit?: number }) {
    const where: any = {};
    if (companyId && companyId !== 'ALL') {
      where.companyId = companyId;
    }
    if (options?.startDate || options?.endDate) {
      where.entryDate = {};
      if (options.startDate) where.entryDate.gte = new Date(options.startDate);
      if (options.endDate) {
        const e = new Date(options.endDate);
        e.setHours(23, 59, 59, 999);
        where.entryDate.lte = e;
      }
    }

    const entries = await this.prisma.journalEntry.findMany({
      where,
      include: {
        company: { select: { id: true, name: true, code: true } },
        lines: {
          include: {
            account: true,
          },
        },
      },
      orderBy: { entryDate: 'desc' },
      take: options?.limit ?? 100,
    });

    return entries;
  }

  /**
   * Returns list of Chart of Accounts with balances
   */
  async getAccounts(companyId: string, organizationId: string) {
    await this.ensureDefaultAccounts(companyId, organizationId);

    const where: any = { organizationId };
    if (companyId && companyId !== 'ALL') {
      where.OR = [{ companyId }, { companyId: null }];
    }

    return this.prisma.account.findMany({
      where,
      orderBy: { accountCode: 'asc' },
    });
  }

  /**
   * Returns Expense entries list
   */
  async getExpenses(companyId: string, options?: { category?: string; startDate?: string; endDate?: string; limit?: number }) {
    const where: any = {};
    if (companyId && companyId !== 'ALL') {
      where.companyId = companyId;
    }
    if (options?.category) {
      where.category = options.category;
    }
    if (options?.startDate || options?.endDate) {
      where.expenseDate = {};
      if (options.startDate) where.expenseDate.gte = new Date(options.startDate);
      if (options.endDate) {
        const e = new Date(options.endDate);
        e.setHours(23, 59, 59, 999);
        where.expenseDate.lte = e;
      }
    }

    return this.prisma.expenseEntry.findMany({
      where,
      include: {
        expenseAccount: true,
        paymentAccount: true,
        company: { select: { id: true, name: true, code: true } },
      },
      orderBy: { expenseDate: 'desc' },
      take: options?.limit ?? 100,
    });
  }
}
