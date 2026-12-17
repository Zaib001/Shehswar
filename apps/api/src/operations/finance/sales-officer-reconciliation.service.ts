/**
 * SHEHSWAR ONE360 — Independent Sales Officer Payment & PR Reconciliation Engine
 *
 * Strictly isolated operational reconciliation ledger matching the client's
 * manual Excel workflow:
 *   - One independent chronological ledger per Sales Officer per Company
 *   - Running Balance = Previous Balance + Received Amount - PR Amount (Prisma Decimal)
 *   - Status:
 *       > 0  -> PR_PENDING       ("PR Pending")
 *       = 0  -> FULLY_RECONCILED ("Fully Reconciled")
 *       < 0  -> PAYMENT_PENDING  ("Payment Pending" — negative balances preserved!)
 *   - ZERO side effects on Dealer Ledger, Cash/Bank GL balances, Sales Performance,
 *     Salary Ledger, Expense Ledger, Credit Control, or General Financial Ledger.
 *   - Explicit opt-in mirroring of qualifying Cash/Bank Receipts classified as
 *     Sales Officer remittances, with strict exclusion of all salaries & expenses.
 */
import {
  Injectable,
  Logger,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../core/database/prisma.service';
import { stripInternalEntityCode } from '../ledger/collection-metrics.service';
import { filterDealersByFuzzyQuery } from '../sales/dealer-search.util';
import { v7 as uuidv7 } from 'uuid';

const Decimal = Prisma.Decimal;

export type ReconciliationBalanceStatus = 'PR_PENDING' | 'FULLY_RECONCILED' | 'PAYMENT_PENDING';

export function classifyReconciliationBalance(balance: number | Prisma.Decimal): {
  status: ReconciliationBalanceStatus;
  label: string;
} {
  const num = Number(new Decimal(balance.toString()).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2));
  if (num > 0) return { status: 'PR_PENDING', label: 'PR Pending' };
  if (num < 0) return { status: 'PAYMENT_PENDING', label: 'Payment Pending' };
  return { status: 'FULLY_RECONCILED', label: 'Fully Reconciled' };
}

const EXPENSE_OR_SALARY_KEYWORD_RE =
  /\b(salary|salaries|payroll|fuel|petrol|diesel|cng|vehicle|car\s*repair|repairing|maintenance|freight|bilty|office\s*expense|utility|utilities|electric|electricity|gas\s*bill|water\s*bill|internet|ptcl|bill|bills|travel|travelling|ta\/da|staff\s*expense|rent|wages|bonus|allowance)\b/i;

const EXCLUDED_MAIN_DIVISIONS = new Set([
  'SALES_EXPENSE',
  'GENERAL_EXPENSE',
  'MISCELLANEOUS_EXPENSE',
  'LIABILITY',
]);

/**
 * Strict classifier verifying whether a FinancialTransaction qualifies to mirror
 * into the Sales Officer Payment & PR Reconciliation Ledger.
 *
 * Guarantees:
 * - Only POSTED CASH_RECEIPT or BANK_RECEIPT can qualify (never CASH_PAYMENT / BANK_PAYMENT).
 * - Never mirrors expenses, salaries, fuel, vehicle maintenance, freight, bilty, bills, travel, etc.
 * - Requires explicit Sales Officer remittance classification + identified salesOfficerId.
 */
export function isEligibleOfficerRemittance(tx: {
  transactionType?: string | null;
  status?: string | null;
  amount?: any;
  companyId?: string | null;
  partyType?: string | null;
  partyId?: string | null;
  salesOfficerId?: string | null;
  isSalesOfficerRemittance?: boolean;
  expenseHeadId?: string | null;
  expenseSubCategoryId?: string | null;
  expenseItemId?: string | null;
  mainDivision?: string | null;
  headName?: string | null;
  subCategoryName?: string | null;
  expenseItemName?: string | null;
  remarks?: string | null;
  voucherNumber?: string | null;
}): { eligible: boolean; salesOfficerId?: string; reason?: string } {
  const txType = String(tx.transactionType || '').toUpperCase();
  if (txType !== 'CASH_RECEIPT' && txType !== 'BANK_RECEIPT') {
    return { eligible: false, reason: 'Only CASH_RECEIPT and BANK_RECEIPT qualify as officer remittances.' };
  }

  const status = String(tx.status || 'POSTED').toUpperCase();
  if (status !== 'POSTED') {
    return { eligible: false, reason: 'Draft or reversed receipts are excluded.' };
  }

  if (Number(tx.amount || 0) <= 0) {
    return { eligible: false, reason: 'Receipt amount must be greater than zero.' };
  }

  // Exclude auto-generated PR clearing vouchers (already represented in PR workflow)
  if (tx.voucherNumber && /^PR-TX-/i.test(tx.voucherNumber.trim())) {
    return { eligible: false, reason: 'PR clearing transaction is excluded to prevent double counting.' };
  }

  // Strict Expense & Liability exclusion
  if (tx.expenseHeadId || tx.expenseSubCategoryId || tx.expenseItemId) {
    return { eligible: false, reason: 'Expense-classified transaction is strictly excluded.' };
  }
  const division = String(tx.mainDivision || '').toUpperCase();
  if (division && EXCLUDED_MAIN_DIVISIONS.has(division)) {
    return { eligible: false, reason: `Division ${division} is strictly excluded.` };
  }

  const textToCheck = [
    tx.headName || '',
    tx.subCategoryName || '',
    tx.expenseItemName || '',
    tx.remarks || '',
  ]
    .join(' ')
    .trim();
  if (textToCheck && EXPENSE_OR_SALARY_KEYWORD_RE.test(textToCheck)) {
    return { eligible: false, reason: 'Expense or salary transaction is strictly excluded.' };
  }

  // Require explicit Sales Officer remittance classification
  const remarksStr = String(tx.remarks || '');
  const tagMatch = remarksStr.match(/\[SO-REMITTANCE(?::([0-9a-f-]{36}))?\]/i);
  const explicitClassification =
    tx.isSalesOfficerRemittance === true ||
    String(tx.partyType || '').toUpperCase() === 'SALES_OFFICER_REMITTANCE' ||
    Boolean(tagMatch);

  if (!explicitClassification) {
    return { eligible: false, reason: 'Receipt is not explicitly classified as a Sales Officer remittance.' };
  }

  const officerId =
    (tx.salesOfficerId && tx.salesOfficerId.trim()) ||
    (tagMatch && tagMatch[1] ? tagMatch[1].trim() : '') ||
    (tx.partyId && /^[0-9a-f-]{36}$/i.test(tx.partyId.trim()) ? tx.partyId.trim() : '');

  if (!officerId) {
    return { eligible: false, reason: 'No Sales Officer ID identified on remittance receipt.' };
  }

  return { eligible: true, salesOfficerId: officerId };
}

export interface AddReconciliationPaymentDto {
  companyId?: string;
  salesOfficerId: string;
  entryDate: string | Date;
  paymentMethod: 'CASH' | 'BANK';
  bankAccountId?: string;
  bankName?: string;
  amount: number;
  referenceNumber?: string;
  remarks?: string;
}

export interface AddReconciliationPrDto {
  companyId?: string;
  salesOfficerId: string;
  prSubmissionDate: string | Date;
  prIssueDate: string | Date;
  prNumber: string;
  dealerId: string;
  amount: number;
  remarks?: string;
}

export interface SetReconciliationOpeningBalanceDto {
  companyId?: string;
  salesOfficerId: string;
  entryDate: string | Date;
  amount: number; // Positive = PR Pending, Negative = Payment Pending
  remarks?: string;
}

export interface UpdateReconciliationEntryDto {
  entryDate?: string | Date;
  prIssueDate?: string | Date | null;
  salesOfficerId?: string;
  paymentMethod?: 'CASH' | 'BANK';
  bankAccountId?: string | null;
  bankName?: string | null;
  dealerId?: string | null;
  prNumber?: string | null;
  referenceNumber?: string | null;
  amount?: number;
  remarks?: string | null;
  reason?: string;
}

@Injectable()
export class SalesOfficerReconciliationService {
  private readonly logger = new Logger(SalesOfficerReconciliationService.name);
  private tablesEnsured = false;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Idempotent DDL safety guard for the two brand-new isolated reconciliation tables.
   * Ensures automatic deployments never crash even before manual `prisma migrate deploy`.
   * Touches ZERO existing ERP tables.
   */
  async ensureTablesReady(): Promise<void> {
    if (this.tablesEnsured) return;
    try {
      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "sales_officer_reconciliation_entries" (
          "id" UUID NOT NULL,
          "organizationId" UUID NOT NULL,
          "companyId" UUID NOT NULL,
          "salesOfficerId" UUID NOT NULL,
          "salesOfficerName" VARCHAR(200) NOT NULL,
          "entryType" VARCHAR(30) NOT NULL,
          "entryDate" TIMESTAMPTZ(6) NOT NULL,
          "prIssueDate" TIMESTAMPTZ(6),
          "paymentMethod" VARCHAR(30),
          "bankAccountId" UUID,
          "bankName" VARCHAR(150),
          "dealerId" UUID,
          "dealerName" VARCHAR(200),
          "prNumber" VARCHAR(80),
          "referenceNumber" VARCHAR(120),
          "receivedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
          "prAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
          "runningBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
          "remarks" TEXT,
          "sourceType" VARCHAR(50) NOT NULL DEFAULT 'MANUAL',
          "sourceFinancialTransactionId" UUID,
          "isDeleted" BOOLEAN NOT NULL DEFAULT false,
          "deletedAt" TIMESTAMPTZ(6),
          "deletedById" VARCHAR(100),
          "createdById" VARCHAR(100),
          "updatedById" VARCHAR(100),
          "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "sales_officer_reconciliation_entries_pkey" PRIMARY KEY ("id")
        );
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS "sales_officer_reconciliation_audits" (
          "id" UUID NOT NULL,
          "entryId" UUID NOT NULL,
          "companyId" UUID NOT NULL,
          "salesOfficerId" UUID NOT NULL,
          "action" VARCHAR(40) NOT NULL,
          "previousValues" JSONB,
          "newValues" JSONB,
          "reason" TEXT,
          "actorId" VARCHAR(100),
          "actorName" VARCHAR(150),
          "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CONSTRAINT "sales_officer_reconciliation_audits_pkey" PRIMARY KEY ("id"),
          CONSTRAINT "sales_officer_reconciliation_audits_entryId_fkey"
            FOREIGN KEY ("entryId") REFERENCES "sales_officer_reconciliation_entries"("id")
            ON DELETE CASCADE ON UPDATE CASCADE
        );
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_pr_number"
          ON "sales_officer_reconciliation_entries" ("companyId", UPPER(TRIM("prNumber")))
          WHERE "entryType" = 'PR' AND "prNumber" IS NOT NULL AND TRIM("prNumber") <> '' AND "isDeleted" = false;
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_source_ft"
          ON "sales_officer_reconciliation_entries" ("companyId", "sourceFinancialTransactionId")
          WHERE "sourceFinancialTransactionId" IS NOT NULL AND "isDeleted" = false;
      `);
      await this.prisma.$executeRawUnsafe(`
        CREATE UNIQUE INDEX IF NOT EXISTS "uq_so_recon_active_payment_ref"
          ON "sales_officer_reconciliation_entries" ("companyId", "salesOfficerId", COALESCE("paymentMethod", ''), UPPER(TRIM("referenceNumber")))
          WHERE "entryType" = 'PAYMENT' AND "referenceNumber" IS NOT NULL AND TRIM("referenceNumber") <> '' AND "isDeleted" = false;
      `);
      this.tablesEnsured = true;
    } catch (err: any) {
      // Do not block tests using mocked PrismaClient without $executeRawUnsafe
      if (typeof (this.prisma as any).$executeRawUnsafe !== 'function') {
        this.tablesEnsured = true;
        return;
      }
      this.logger.warn(`ensureTablesReady warning: ${err?.message || err}`);
    }
  }

  private async resolveCompany(companyId?: string) {
    if (!companyId || companyId === 'ALL') {
      throw new BadRequestException('Please select a specific company from the top header.');
    }
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, organizationId: true, name: true, code: true },
    });
    if (!company) {
      throw new NotFoundException('Active company not found.');
    }
    return company;
  }

  /**
   * Fetch all active Sales Officers for the selected company along with their assigned territories.
   * Respects strict company isolation and hides unnecessary internal codes in display names.
   */
  async getSalesOfficers(companyId?: string) {
    if (!companyId || companyId === 'ALL') return [];
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { id: true, organizationId: true },
    });
    if (!company) return [];

    const [users, employees, territories] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          organizationId: company.organizationId,
          isActive: true,
          OR: [
            { companyId: company.id },
            { assignedDealers: { some: { companyId: company.id, deletedAt: null } } },
            { managedTerritories: { some: { zone: { region: { companyId: company.id } } } } },
            { marketAssignments: { some: { companyId: company.id, status: 'ACTIVE' } } },
          ],
        },
        include: {
          employee: true,
          userRoles: { include: { role: true } },
          assignedDealers: {
            where: { companyId: company.id, deletedAt: null },
            select: { id: true, territory: { select: { name: true } } },
          },
          managedTerritories: {
            where: { zone: { region: { companyId: company.id } } },
            select: { id: true, name: true },
          },
          marketAssignments: {
            where: { companyId: company.id, status: 'ACTIVE' },
            include: { territory: { select: { name: true } } },
          },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.employee.findMany({
        where: {
          companyId: company.id,
          status: 'ACTIVE',
        },
        include: {
          users: { select: { id: true } },
          marketAssignments: {
            where: { companyId: company.id, status: 'ACTIVE' },
            include: { territory: { select: { name: true } } },
          },
        },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      }),
      this.prisma.territory.findMany({
        where: { isActive: true, zone: { region: { companyId: company.id } } },
        select: { id: true, name: true, managerId: true },
      }),
    ]);

    const territoryByManagerId = new Map<string, Set<string>>();
    for (const t of territories) {
      if (t.managerId) {
        if (!territoryByManagerId.has(t.managerId)) territoryByManagerId.set(t.managerId, new Set());
        const cleanTerr = stripInternalEntityCode(t.name) || t.name;
        if (cleanTerr) territoryByManagerId.get(t.managerId)!.add(cleanTerr);
      }
    }

    const officerMap = new Map<
      string,
      {
        id: string;
        userId?: string;
        employeeId?: string;
        name: string;
        phone: string;
        territories: string[];
        territoryLabel: string;
        dealerCount: number;
      }
    >();

    for (const u of users) {
      const isSales =
        u.userRoles.some((ur) => /sales|field|officer|agent|so/i.test(ur.role.name || ur.role.code)) ||
        u.assignedDealers.length > 0 ||
        u.managedTerritories.length > 0 ||
        u.marketAssignments.some((ma) => /sales|so/i.test(ma.roleScope)) ||
        (u.employee && /sales|field|officer/i.test(u.employee.position || ''));

      if (isSales || users.length <= 15) {
        const terrSet = new Set<string>(territoryByManagerId.get(u.id) || []);
        for (const t of u.managedTerritories) {
          const ct = stripInternalEntityCode(t.name) || t.name;
          if (ct) terrSet.add(ct);
        }
        for (const ma of u.marketAssignments) {
          if (ma.territory?.name) {
            const ct = stripInternalEntityCode(ma.territory.name) || ma.territory.name;
            if (ct) terrSet.add(ct);
          }
        }
        for (const d of u.assignedDealers) {
          if (d.territory?.name) {
            const ct = stripInternalEntityCode(d.territory.name) || d.territory.name;
            if (ct) terrSet.add(ct);
          }
        }

        const cleanName = stripInternalEntityCode(`${u.firstName || ''} ${u.lastName || ''}`.trim()) || u.email;
        const terrArr = Array.from(terrSet).sort();
        officerMap.set(u.id, {
          id: u.id,
          userId: u.id,
          employeeId: u.employeeId || undefined,
          name: cleanName,
          phone: u.phone || u.employee?.phone || '',
          territories: terrArr,
          territoryLabel: terrArr.length > 0 ? terrArr.join(', ') : 'Unassigned',
          dealerCount: u.assignedDealers.length,
        });
      }
    }

    for (const e of employees) {
      const existing = Array.from(officerMap.values()).find(
        (o) => o.employeeId === e.id || (e.users.length > 0 && e.users.some((u) => u.id === o.id)),
      );
      if (!existing) {
        const isSales =
          /sales|field|officer|rep|agent/i.test(e.position || '') ||
          e.marketAssignments.length > 0;
        if (isSales || employees.length <= 10) {
          const terrSet = new Set<string>();
          for (const ma of e.marketAssignments) {
            if (ma.territory?.name) {
              const ct = stripInternalEntityCode(ma.territory.name) || ma.territory.name;
              if (ct) terrSet.add(ct);
            }
          }
          const cleanName = stripInternalEntityCode(`${e.firstName} ${e.lastName}`.trim()) || e.firstName;
          const terrArr = Array.from(terrSet).sort();
          const key = e.users[0]?.id || e.id;
          officerMap.set(key, {
            id: key,
            userId: e.users[0]?.id || undefined,
            employeeId: e.id,
            name: cleanName,
            phone: e.phone || '',
            territories: terrArr,
            territoryLabel: terrArr.length > 0 ? terrArr.join(', ') : 'Unassigned',
            dealerCount: 0,
          });
        }
      }
    }

    return Array.from(officerMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Resolve canonical Sales Officer identity & display name for an officer ID (User ID or Employee ID).
   */
  private async resolveOfficerMeta(companyId: string, salesOfficerId: string): Promise<{
    id: string;
    name: string;
    aliasIds: string[];
  }> {
    const officers = await this.getSalesOfficers(companyId);
    const match = officers.find(
      (o) => o.id === salesOfficerId || o.userId === salesOfficerId || o.employeeId === salesOfficerId,
    );
    if (match) {
      const aliasIds = Array.from(new Set([match.id, match.userId, match.employeeId].filter(Boolean) as string[]));
      return { id: match.id, name: match.name, aliasIds };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: salesOfficerId },
      select: { id: true, firstName: true, lastName: true, email: true, employeeId: true },
    });
    if (user) {
      const name = stripInternalEntityCode(`${user.firstName || ''} ${user.lastName || ''}`.trim()) || user.email;
      return {
        id: user.id,
        name,
        aliasIds: Array.from(new Set([user.id, user.employeeId].filter(Boolean) as string[])),
      };
    }

    const emp = await this.prisma.employee.findUnique({
      where: { id: salesOfficerId },
      select: { id: true, firstName: true, lastName: true, users: { select: { id: true } } },
    });
    if (emp) {
      const canonicalId = emp.users[0]?.id || emp.id;
      const name = stripInternalEntityCode(`${emp.firstName} ${emp.lastName}`.trim()) || emp.firstName;
      return {
        id: canonicalId,
        name,
        aliasIds: Array.from(new Set([canonicalId, emp.id, ...emp.users.map((u) => u.id)])),
      };
    }

    throw new NotFoundException('Selected Sales Officer not found in active company.');
  }

  /**
   * Fetch ONLY dealers assigned to the selected Sales Officer within the active company.
   */
  async getOfficerDealers(companyId?: string, salesOfficerId?: string, search?: string) {
    if (!companyId || companyId === 'ALL' || !salesOfficerId) return [];

    const officerMeta = await this.resolveOfficerMeta(companyId, salesOfficerId);
    const officerIds = officerMeta.aliasIds;

    const territories = await this.prisma.territory.findMany({
      where: {
        isActive: true,
        zone: { region: { companyId } },
        OR: [
          { managerId: { in: officerIds } },
          { userMarketAssignments: { some: { userId: { in: officerIds }, status: 'ACTIVE' } } },
        ],
      },
      select: { id: true },
    });
    const terrIds = territories.map((t) => t.id);

    const dealers = await this.prisma.dealer.findMany({
      where: {
        companyId,
        deletedAt: null,
        status: 'ACTIVE',
        OR: [
          { assignedFieldOfficerId: { in: officerIds } },
          { officerAssignments: { some: { userId: { in: officerIds } } } },
          ...(terrIds.length > 0 ? [{ territoryId: { in: terrIds } }] : []),
        ],
      },
      include: {
        territory: {
          include: {
            zone: {
              include: {
                region: true,
              },
            },
          },
        },
        assignedOfficer: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { name: 'asc' },
    });

    const filtered = search && search.trim() ? filterDealersByFuzzyQuery(dealers, search) : dealers;

    return filtered.map((d) => ({
      id: d.id,
      code: d.code,
      name: stripInternalEntityCode(d.name) || d.name,
      businessName: d.businessName ? stripInternalEntityCode(d.businessName) || d.businessName : undefined,
      address: d.address || undefined,
      city: d.city || undefined,
      phone: d.phone || undefined,
      territory: d.territory
        ? {
            id: d.territory.id,
            code: d.territory.code,
            name: stripInternalEntityCode(d.territory.name) || d.territory.name,
            zone: d.territory.zone
              ? {
                  id: d.territory.zone.id,
                  name: stripInternalEntityCode(d.territory.zone.name) || d.territory.zone.name,
                  region: d.territory.zone.region
                    ? {
                        id: d.territory.zone.region.id,
                        name: stripInternalEntityCode(d.territory.zone.region.name) || d.territory.zone.region.name,
                      }
                    : undefined,
                }
              : undefined,
          }
        : undefined,
      assignedOfficer: d.assignedOfficer
        ? {
            id: d.assignedOfficer.id,
            firstName: d.assignedOfficer.firstName,
            lastName: d.assignedOfficer.lastName,
          }
        : undefined,
    }));
  }

  /**
   * Dynamically fetch active company bank accounts (never hardcoded).
   */
  async getCompanyBanks(companyId?: string) {
    if (!companyId || companyId === 'ALL') return [];
    const accounts = await this.prisma.bankAccount.findMany({
      where: { companyId, isActive: true },
      orderBy: [{ bankName: 'asc' }, { accountTitle: 'asc' }],
      select: {
        id: true,
        bankName: true,
        accountTitle: true,
        accountNumber: true,
        branchName: true,
      },
    });
    return accounts;
  }

  /**
   * Deterministic chronological recalculation of runningBalance for a single Sales Officer
   * inside a single company using Prisma Decimal arithmetic.
   *
   * Formula: Running Balance = Previous Balance + Received Amount - PR Amount
   * Allows negative balances (Payment Pending) without ever clamping to zero.
   */
  async recalculateRunningBalancesInTx(tx: any, companyId: string, salesOfficerId: string): Promise<number> {
    const entries = await tx.salesOfficerReconciliationEntry.findMany({
      where: {
        companyId,
        salesOfficerId,
        isDeleted: false,
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        entryType: true,
        entryDate: true,
        createdAt: true,
        receivedAmount: true,
        prAmount: true,
        runningBalance: true,
      },
    });

    // Ensure OPENING_BALANCE appears first when sharing the exact same entryDate timestamp
    entries.sort((a: any, b: any) => {
      const da = new Date(a.entryDate).getTime();
      const db = new Date(b.entryDate).getTime();
      if (da !== db) return da - db;
      const rankA = a.entryType === 'OPENING_BALANCE' ? 0 : 1;
      const rankB = b.entryType === 'OPENING_BALANCE' ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      const ca = new Date(a.createdAt).getTime();
      const cb = new Date(b.createdAt).getTime();
      if (ca !== cb) return ca - cb;
      return String(a.id).localeCompare(String(b.id));
    });

    let running = new Decimal(0);
    for (const row of entries) {
      const recv = new Decimal(row.receivedAmount?.toString() ?? '0');
      const pr = new Decimal(row.prAmount?.toString() ?? '0');
      running = running.plus(recv).minus(pr).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      const stored = new Decimal(row.runningBalance?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (!stored.equals(running)) {
        await tx.salesOfficerReconciliationEntry.update({
          where: { id: row.id },
          data: { runningBalance: Number(running.toFixed(2)) },
        });
      }
    }

    return Number(running.toFixed(2));
  }

  /**
   * Sales Officer Overview table (strictly scoped to active company).
   * Columns: Sales Officer | Territory | Total Payments | Total PRs | Pending Balance | Status
   */
  async getOverview(
    companyId?: string,
    filters?: {
      startDate?: string;
      endDate?: string;
      status?: string;
      search?: string;
    },
  ) {
    await this.ensureTablesReady();
    if (!companyId || companyId === 'ALL') {
      return { officers: [], totals: { totalPayments: 0, totalPrs: 0, pendingBalance: 0 } };
    }

    const [officers, entries] = await Promise.all([
      this.getSalesOfficers(companyId),
      this.prisma.salesOfficerReconciliationEntry.findMany({
        where: { companyId, isDeleted: false },
        orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const startBound = filters?.startDate ? new Date(`${filters.startDate}T00:00:00.000Z`) : null;
    const endBound = filters?.endDate ? new Date(`${filters.endDate}T23:59:59.999Z`) : null;

    // Group entries by salesOfficerId
    const byOfficer = new Map<string, any[]>();
    for (const e of entries) {
      if (!byOfficer.has(e.salesOfficerId)) byOfficer.set(e.salesOfficerId, []);
      byOfficer.get(e.salesOfficerId)!.push(e);
    }

    const officerIndex = new Map<string, { id: string; name: string; territoryLabel: string; territories: string[] }>();
    for (const o of officers) {
      officerIndex.set(o.id, {
        id: o.id,
        name: o.name,
        territoryLabel: o.territoryLabel,
        territories: o.territories,
      });
    }

    // Ensure officers with historical entries always appear even if role changed
    for (const [oid, list] of byOfficer.entries()) {
      if (!officerIndex.has(oid)) {
        officerIndex.set(oid, {
          id: oid,
          name: stripInternalEntityCode(list[0]?.salesOfficerName) || list[0]?.salesOfficerName || 'Sales Officer',
          territoryLabel: 'Unassigned',
          territories: [],
        });
      }
    }

    let grandPayments = new Decimal(0);
    let grandPrs = new Decimal(0);
    let grandPending = new Decimal(0);

    let rows = Array.from(officerIndex.values()).map((off) => {
      const list = byOfficer.get(off.id) || [];
      let openingDec = new Decimal(0);
      let periodPaymentsDec = new Decimal(0);
      let periodPrsDec = new Decimal(0);
      let countInPeriod = 0;

      for (const e of list) {
        const dt = new Date(e.entryDate);
        const recv = new Decimal(e.receivedAmount?.toString() ?? '0');
        const pr = new Decimal(e.prAmount?.toString() ?? '0');

        if (startBound && dt < startBound) {
          openingDec = openingDec.plus(recv).minus(pr);
          continue;
        }
        if (endBound && dt > endBound) {
          continue;
        }

        if (e.entryType === 'OPENING_BALANCE') {
          openingDec = openingDec.plus(recv).minus(pr);
        } else if (e.entryType === 'PAYMENT') {
          periodPaymentsDec = periodPaymentsDec.plus(recv);
          countInPeriod++;
        } else if (e.entryType === 'PR') {
          periodPrsDec = periodPrsDec.plus(pr);
          countInPeriod++;
        }
      }

      const closingDec = openingDec.plus(periodPaymentsDec).minus(periodPrsDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const balanceInfo = classifyReconciliationBalance(closingDec);

      return {
        salesOfficerId: off.id,
        salesOfficerName: off.name,
        territory: off.territoryLabel,
        territories: off.territories,
        openingBalance: Number(openingDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        totalPayments: Number(periodPaymentsDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        totalPrs: Number(periodPrsDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        pendingBalance: Number(closingDec.toFixed(2)),
        status: balanceInfo.status,
        statusLabel: balanceInfo.label,
        entriesCount: countInPeriod,
      };
    });

    if (filters?.status && filters.status !== 'ALL') {
      const st = filters.status.toUpperCase();
      rows = rows.filter((r) => r.status === st);
    }

    if (filters?.search && filters.search.trim()) {
      const q = filters.search.toLowerCase().trim();
      rows = rows.filter(
        (r) =>
          r.salesOfficerName.toLowerCase().includes(q) ||
          r.territory.toLowerCase().includes(q),
      );
    }

    // Sort officers with non-zero pending balance or activity first, then alphabetically
    rows.sort((a, b) => {
      const absDiff = Math.abs(b.pendingBalance) - Math.abs(a.pendingBalance);
      if (absDiff !== 0) return absDiff;
      return a.salesOfficerName.localeCompare(b.salesOfficerName);
    });

    for (const r of rows) {
      grandPayments = grandPayments.plus(new Decimal(r.totalPayments));
      grandPrs = grandPrs.plus(new Decimal(r.totalPrs));
      grandPending = grandPending.plus(new Decimal(r.pendingBalance));
    }

    return {
      officers: rows,
      totals: {
        totalPayments: Number(grandPayments.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        totalPrs: Number(grandPrs.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        pendingBalance: Number(grandPending.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
      },
    };
  }

  /**
   * Independent Chronological Reconciliation Ledger for one Sales Officer.
   */
  async getOfficerLedger(
    companyId?: string,
    salesOfficerId?: string,
    filters?: {
      startDate?: string;
      endDate?: string;
      paymentMethod?: string;
      bankName?: string;
      dealerId?: string;
      prNumber?: string;
    },
  ) {
    await this.ensureTablesReady();
    if (!companyId || companyId === 'ALL') {
      throw new BadRequestException('Please select a specific company.');
    }
    if (!salesOfficerId) {
      throw new BadRequestException('salesOfficerId is required.');
    }

    const [officerMeta, allOfficers] = await Promise.all([
      this.resolveOfficerMeta(companyId, salesOfficerId),
      this.getSalesOfficers(companyId),
    ]);
    const officerInfo = allOfficers.find((o) => o.id === officerMeta.id);

    const allEntries = await this.prisma.salesOfficerReconciliationEntry.findMany({
      where: {
        companyId,
        salesOfficerId: { in: officerMeta.aliasIds },
        isDeleted: false,
      },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });

    allEntries.sort((a, b) => {
      const da = new Date(a.entryDate).getTime();
      const db = new Date(b.entryDate).getTime();
      if (da !== db) return da - db;
      const rankA = a.entryType === 'OPENING_BALANCE' ? 0 : 1;
      const rankB = b.entryType === 'OPENING_BALANCE' ? 0 : 1;
      if (rankA !== rankB) return rankA - rankB;
      const ca = new Date(a.createdAt).getTime();
      const cb = new Date(b.createdAt).getTime();
      if (ca !== cb) return ca - cb;
      return String(a.id).localeCompare(String(b.id));
    });

    const startBound = filters?.startDate ? new Date(`${filters.startDate}T00:00:00.000Z`) : null;
    const endBound = filters?.endDate ? new Date(`${filters.endDate}T23:59:59.999Z`) : null;

    let openingDec = new Decimal(0);
    let periodPaymentsDec = new Decimal(0);
    let periodPrsDec = new Decimal(0);
    const periodRows: any[] = [];

    // First compute true chronological running balance across all history
    let runningDec = new Decimal(0);

    for (const e of allEntries) {
      const dt = new Date(e.entryDate);
      const recv = new Decimal(e.receivedAmount?.toString() ?? '0');
      const pr = new Decimal(e.prAmount?.toString() ?? '0');

      runningDec = runningDec.plus(recv).minus(pr).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

      if (startBound && dt < startBound) {
        openingDec = runningDec;
        continue;
      }
      if (endBound && dt > endBound) {
        continue;
      }

      if (e.entryType === 'OPENING_BALANCE') {
        openingDec = openingDec.plus(recv).minus(pr);
      } else if (e.entryType === 'PAYMENT') {
        periodPaymentsDec = periodPaymentsDec.plus(recv);
      } else if (e.entryType === 'PR') {
        periodPrsDec = periodPrsDec.plus(pr);
      }

      const displayParty =
        e.entryType === 'PAYMENT'
          ? 'Payment'
          : e.entryType === 'OPENING_BALANCE'
          ? 'Opening Balance'
          : stripInternalEntityCode(e.dealerName || 'Dealer') || e.dealerName || 'Dealer';

      const displayRefOrBank =
        e.entryType === 'PAYMENT'
          ? (e.paymentMethod === 'CASH' ? 'Cash' : (e.bankName || 'Bank'))
          : e.entryType === 'OPENING_BALANCE'
          ? 'Brought Forward'
          : (e.prNumber || '—');

      periodRows.push({
        id: e.id,
        entryType: e.entryType,
        entryDate: e.entryDate.toISOString(),
        prIssueDate: e.prIssueDate ? e.prIssueDate.toISOString() : null,
        displayParty,
        displayRefOrBank,
        paymentMethod: e.paymentMethod,
        bankAccountId: e.bankAccountId,
        bankName: e.bankName,
        dealerId: e.dealerId,
        dealerName: e.dealerName ? stripInternalEntityCode(e.dealerName) || e.dealerName : null,
        prNumber: e.prNumber,
        referenceNumber: e.referenceNumber,
        prAmount: Number(pr.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        receivedAmount: Number(recv.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        runningBalance: Number(runningDec.toFixed(2)),
        remarks: e.remarks,
        sourceType: e.sourceType,
        sourceFinancialTransactionId: e.sourceFinancialTransactionId,
      });
    }

    const closingDec = openingDec.plus(periodPaymentsDec).minus(periodPrsDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const balanceInfo = classifyReconciliationBalance(closingDec);

    // Apply optional display filters (without altering true chronological running balances)
    let filteredEntries = periodRows;
    if (filters?.paymentMethod && filters.paymentMethod !== 'ALL') {
      const pm = filters.paymentMethod.toUpperCase();
      filteredEntries = filteredEntries.filter(
        (r) => r.entryType === 'PAYMENT' && String(r.paymentMethod || '').toUpperCase() === pm,
      );
    }
    if (filters?.bankName && filters.bankName.trim()) {
      const bk = filters.bankName.toLowerCase().trim();
      filteredEntries = filteredEntries.filter(
        (r) => r.entryType === 'PAYMENT' && String(r.displayRefOrBank || '').toLowerCase().includes(bk),
      );
    }
    if (filters?.dealerId && filters.dealerId.trim()) {
      filteredEntries = filteredEntries.filter(
        (r) => r.entryType === 'PR' && r.dealerId === filters.dealerId,
      );
    }
    if (filters?.prNumber && filters.prNumber.trim()) {
      const prq = filters.prNumber.toLowerCase().trim();
      filteredEntries = filteredEntries.filter(
        (r) =>
          (r.prNumber && r.prNumber.toLowerCase().includes(prq)) ||
          (r.referenceNumber && r.referenceNumber.toLowerCase().includes(prq)),
      );
    }

    return {
      officer: {
        id: officerMeta.id,
        name: officerMeta.name,
        territory: officerInfo?.territoryLabel || 'Unassigned',
        territories: officerInfo?.territories || [],
        phone: officerInfo?.phone || '',
      },
      period: {
        startDate: filters?.startDate || null,
        endDate: filters?.endDate || null,
      },
      summary: {
        openingBalance: Number(openingDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        totalPayments: Number(periodPaymentsDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        totalPrs: Number(periodPrsDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2)),
        closingBalance: Number(closingDec.toFixed(2)),
        status: balanceInfo.status,
        statusLabel: balanceInfo.label,
      },
      entries: filteredEntries,
    };
  }

  /**
   * Add a manual reconciliation Payment entry (NO GL / Cash / Bank / Dealer side effects).
   */
  async addPayment(
    organizationId: string,
    companyId: string,
    dto: AddReconciliationPaymentDto,
    actor?: { id?: string; firstName?: string; lastName?: string; email?: string },
  ) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);
    const amountDec = new Decimal(dto.amount || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (amountDec.lessThanOrEqualTo(0)) {
      throw new BadRequestException('Payment amount must be greater than zero.');
    }

    const method = String(dto.paymentMethod || '').toUpperCase();
    if (method !== 'CASH' && method !== 'BANK') {
      throw new BadRequestException('Payment method must be CASH or BANK.');
    }

    const officerMeta = await this.resolveOfficerMeta(company.id, dto.salesOfficerId);
    const entryDate = dto.entryDate ? new Date(dto.entryDate) : new Date();
    if (isNaN(entryDate.getTime())) {
      throw new BadRequestException('Invalid payment date.');
    }

    let resolvedBankId: string | null = null;
    let resolvedBankName: string | null = 'Cash';

    if (method === 'BANK') {
      if (dto.bankAccountId) {
        const bank = await this.prisma.bankAccount.findFirst({
          where: { id: dto.bankAccountId, companyId: company.id },
          select: { id: true, bankName: true, accountTitle: true },
        });
        if (!bank) {
          throw new NotFoundException('Selected bank account not found in active company.');
        }
        resolvedBankId = bank.id;
        resolvedBankName = bank.bankName;
      } else if (dto.bankName && dto.bankName.trim()) {
        resolvedBankName = dto.bankName.trim();
      } else {
        throw new BadRequestException('Please select a Bank when Payment Method is Bank.');
      }
    }

    const cleanRef = dto.referenceNumber ? dto.referenceNumber.trim() : null;
    if (cleanRef) {
      const dupRef = await this.prisma.salesOfficerReconciliationEntry.findFirst({
        where: {
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          entryType: 'PAYMENT',
          paymentMethod: method,
          referenceNumber: { equals: cleanRef, mode: 'insensitive' },
          isDeleted: false,
        },
      });
      if (dupRef) {
        throw new ConflictException(
          `Duplicate payment reference "${cleanRef}" already exists for ${officerMeta.name}.`,
        );
      }
    }

    const actorName = `${actor?.firstName || ''} ${actor?.lastName || ''}`.trim() || actor?.email || 'System';

    return this.prisma.$transaction(async (tx) => {
      const entry = await tx.salesOfficerReconciliationEntry.create({
        data: {
          id: uuidv7(),
          organizationId: company.organizationId || organizationId,
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          salesOfficerName: officerMeta.name,
          entryType: 'PAYMENT',
          entryDate,
          paymentMethod: method,
          bankAccountId: resolvedBankId,
          bankName: resolvedBankName,
          referenceNumber: cleanRef,
          receivedAmount: Number(amountDec.toFixed(2)),
          prAmount: 0,
          runningBalance: 0,
          remarks: dto.remarks?.trim() || null,
          sourceType: 'MANUAL',
          createdById: actor?.id || null,
        },
      });

      const closingBalance = await this.recalculateRunningBalancesInTx(tx, company.id, officerMeta.id);

      await tx.salesOfficerReconciliationAudit.create({
        data: {
          id: uuidv7(),
          entryId: entry.id,
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          action: 'CREATED',
          newValues: {
            entryType: 'PAYMENT',
            entryDate: entryDate.toISOString(),
            paymentMethod: method,
            bankName: resolvedBankName,
            receivedAmount: Number(amountDec.toFixed(2)),
            referenceNumber: cleanRef,
            remarks: entry.remarks,
          },
          actorId: actor?.id || null,
          actorName,
        },
      });

      const refreshed = await tx.salesOfficerReconciliationEntry.findUnique({ where: { id: entry.id } });
      return {
        entry: refreshed,
        closingBalance,
        ...classifyReconciliationBalance(closingBalance),
      };
    });
  }

  /**
   * Add a manual reconciliation PR entry (NO reposting of financial PR or Dealer Ledger credit).
   */
  async addPr(
    organizationId: string,
    companyId: string,
    dto: AddReconciliationPrDto,
    actor?: { id?: string; firstName?: string; lastName?: string; email?: string },
  ) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);
    const amountDec = new Decimal(dto.amount || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (amountDec.lessThanOrEqualTo(0)) {
      throw new BadRequestException('PR amount must be greater than zero.');
    }

    const cleanPrNumber = (dto.prNumber || '').trim().toUpperCase();
    if (!cleanPrNumber) {
      throw new BadRequestException('PR Number is required.');
    }

    const officerMeta = await this.resolveOfficerMeta(company.id, dto.salesOfficerId);
    const submissionDate = dto.prSubmissionDate ? new Date(dto.prSubmissionDate) : new Date();
    const issueDate = dto.prIssueDate ? new Date(dto.prIssueDate) : submissionDate;
    if (isNaN(submissionDate.getTime()) || isNaN(issueDate.getTime())) {
      throw new BadRequestException('Invalid PR submission or issue date.');
    }

    // Duplicate PR number protection within company scope
    const duplicatePr = await this.prisma.salesOfficerReconciliationEntry.findFirst({
      where: {
        companyId: company.id,
        entryType: 'PR',
        prNumber: { equals: cleanPrNumber, mode: 'insensitive' },
        isDeleted: false,
      },
    });
    if (duplicatePr) {
      throw new ConflictException(
        `PR Number "${cleanPrNumber}" has already been recorded in the reconciliation ledger for this company.`,
      );
    }

    // Validate dealer belongs to active company and is assigned to selected Sales Officer
    const officerDealers = await this.getOfficerDealers(company.id, officerMeta.id);
    const assignedDealer = officerDealers.find((d) => d.id === dto.dealerId);
    if (!assignedDealer) {
      throw new BadRequestException(
        'Selected dealer is not assigned to this Sales Officer in the active company.',
      );
    }

    const actorName = `${actor?.firstName || ''} ${actor?.lastName || ''}`.trim() || actor?.email || 'System';

    return this.prisma.$transaction(async (tx) => {
      const entry = await tx.salesOfficerReconciliationEntry.create({
        data: {
          id: uuidv7(),
          organizationId: company.organizationId || organizationId,
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          salesOfficerName: officerMeta.name,
          entryType: 'PR',
          entryDate: submissionDate,
          prIssueDate: issueDate,
          dealerId: assignedDealer.id,
          dealerName: assignedDealer.name,
          prNumber: cleanPrNumber,
          receivedAmount: 0,
          prAmount: Number(amountDec.toFixed(2)),
          runningBalance: 0,
          remarks: dto.remarks?.trim() || null,
          sourceType: 'MANUAL',
          createdById: actor?.id || null,
        },
      });

      const closingBalance = await this.recalculateRunningBalancesInTx(tx, company.id, officerMeta.id);

      await tx.salesOfficerReconciliationAudit.create({
        data: {
          id: uuidv7(),
          entryId: entry.id,
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          action: 'CREATED',
          newValues: {
            entryType: 'PR',
            entryDate: submissionDate.toISOString(),
            prIssueDate: issueDate.toISOString(),
            prNumber: cleanPrNumber,
            dealerId: assignedDealer.id,
            dealerName: assignedDealer.name,
            prAmount: Number(amountDec.toFixed(2)),
            remarks: entry.remarks,
          },
          actorId: actor?.id || null,
          actorName,
        },
      });

      const refreshed = await tx.salesOfficerReconciliationEntry.findUnique({ where: { id: entry.id } });
      return {
        entry: refreshed,
        closingBalance,
        ...classifyReconciliationBalance(closingBalance),
      };
    });
  }

  /**
   * Authorized Opening Balance entry for migrating existing manual Excel balances.
   * Positive amount -> PR Pending (+receivedAmount); Negative amount -> Payment Pending (+prAmount).
   */
  async setOpeningBalance(
    organizationId: string,
    companyId: string,
    dto: SetReconciliationOpeningBalanceDto,
    actor?: { id?: string; firstName?: string; lastName?: string; email?: string },
  ) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);
    const amountDec = new Decimal(dto.amount || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (amountDec.equals(0)) {
      throw new BadRequestException('Opening balance amount cannot be zero.');
    }

    const officerMeta = await this.resolveOfficerMeta(company.id, dto.salesOfficerId);
    const entryDate = dto.entryDate ? new Date(dto.entryDate) : new Date();
    if (isNaN(entryDate.getTime())) {
      throw new BadRequestException('Invalid opening balance date.');
    }

    const receivedAmount = amountDec.greaterThan(0) ? Number(amountDec.toFixed(2)) : 0;
    const prAmount = amountDec.lessThan(0) ? Number(amountDec.abs().toFixed(2)) : 0;
    const actorName = `${actor?.firstName || ''} ${actor?.lastName || ''}`.trim() || actor?.email || 'System';

    return this.prisma.$transaction(async (tx) => {
      const entry = await tx.salesOfficerReconciliationEntry.create({
        data: {
          id: uuidv7(),
          organizationId: company.organizationId || organizationId,
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          salesOfficerName: officerMeta.name,
          entryType: 'OPENING_BALANCE',
          entryDate,
          receivedAmount,
          prAmount,
          runningBalance: 0,
          remarks: dto.remarks?.trim() || 'Opening balance migrated from manual Excel reconciliation',
          sourceType: 'MANUAL',
          createdById: actor?.id || null,
        },
      });

      const closingBalance = await this.recalculateRunningBalancesInTx(tx, company.id, officerMeta.id);

      await tx.salesOfficerReconciliationAudit.create({
        data: {
          id: uuidv7(),
          entryId: entry.id,
          companyId: company.id,
          salesOfficerId: officerMeta.id,
          action: 'OPENING_BALANCE_SET',
          newValues: {
            entryType: 'OPENING_BALANCE',
            entryDate: entryDate.toISOString(),
            signedAmount: Number(amountDec.toFixed(2)),
            receivedAmount,
            prAmount,
            remarks: entry.remarks,
          },
          reason: entry.remarks,
          actorId: actor?.id || null,
          actorName,
        },
      });

      const refreshed = await tx.salesOfficerReconciliationEntry.findUnique({ where: { id: entry.id } });
      return {
        entry: refreshed,
        closingBalance,
        ...classifyReconciliationBalance(closingBalance),
      };
    });
  }

  /**
   * Authorized correction of a reconciliation entry with mandatory audit trail and
   * full chronological recalculation of all subsequent running balances.
   */
  async updateEntry(
    companyId: string,
    entryId: string,
    dto: UpdateReconciliationEntryDto,
    actor?: { id?: string; firstName?: string; lastName?: string; email?: string },
  ) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);

    const existing = await this.prisma.salesOfficerReconciliationEntry.findFirst({
      where: { id: entryId, companyId: company.id, isDeleted: false },
    });
    if (!existing) {
      throw new NotFoundException('Reconciliation entry not found in active company.');
    }

    const updateData: any = {
      updatedById: actor?.id || null,
    };

    // Support transferring an entry (PR or Payment) from 1 Sales Officer / Territory to another
    let targetOfficerId = existing.salesOfficerId;
    if (dto.salesOfficerId && dto.salesOfficerId !== existing.salesOfficerId) {
      const targetOfficer = await this.resolveOfficerMeta(company.id, dto.salesOfficerId);
      targetOfficerId = targetOfficer.id;
      updateData.salesOfficerId = targetOfficer.id;
      updateData.salesOfficerName = targetOfficer.name;
    }

    if (dto.entryDate !== undefined) {
      const dt = new Date(dto.entryDate);
      if (isNaN(dt.getTime())) throw new BadRequestException('Invalid date.');
      updateData.entryDate = dt;
    }

    if (dto.remarks !== undefined) {
      updateData.remarks = dto.remarks ? dto.remarks.trim() : null;
    }

    if (existing.entryType === 'PAYMENT') {
      if (dto.amount !== undefined) {
        const amtDec = new Decimal(dto.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        if (amtDec.lessThanOrEqualTo(0)) throw new BadRequestException('Payment amount must be greater than zero.');
        updateData.receivedAmount = Number(amtDec.toFixed(2));
        updateData.prAmount = 0;
      }
      if (dto.paymentMethod !== undefined) {
        const m = String(dto.paymentMethod).toUpperCase();
        if (m !== 'CASH' && m !== 'BANK') throw new BadRequestException('Invalid payment method.');
        updateData.paymentMethod = m;
        if (m === 'CASH') {
          updateData.bankAccountId = null;
          updateData.bankName = 'Cash';
        }
      }
      const effMethod = updateData.paymentMethod || existing.paymentMethod;
      if (effMethod === 'BANK') {
        if (dto.bankAccountId) {
          const bank = await this.prisma.bankAccount.findFirst({
            where: { id: dto.bankAccountId, companyId: company.id },
            select: { id: true, bankName: true },
          });
          if (!bank) throw new NotFoundException('Selected bank account not found.');
          updateData.bankAccountId = bank.id;
          updateData.bankName = bank.bankName;
        } else if (dto.bankName !== undefined && dto.bankName) {
          updateData.bankName = dto.bankName.trim();
        }
      }
      if (dto.referenceNumber !== undefined) {
        const cleanRef = dto.referenceNumber ? dto.referenceNumber.trim() : null;
        if (cleanRef) {
          const dup = await this.prisma.salesOfficerReconciliationEntry.findFirst({
            where: {
              id: { not: existing.id },
              companyId: company.id,
              salesOfficerId: targetOfficerId,
              entryType: 'PAYMENT',
              paymentMethod: effMethod,
              referenceNumber: { equals: cleanRef, mode: 'insensitive' },
              isDeleted: false,
            },
          });
          if (dup) throw new ConflictException(`Duplicate payment reference "${cleanRef}".`);
        }
        updateData.referenceNumber = cleanRef;
      }
    } else if (existing.entryType === 'PR') {
      if (dto.amount !== undefined) {
        const amtDec = new Decimal(dto.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        if (amtDec.lessThanOrEqualTo(0)) throw new BadRequestException('PR amount must be greater than zero.');
        updateData.prAmount = Number(amtDec.toFixed(2));
        updateData.receivedAmount = 0;
      }
      if (dto.prIssueDate !== undefined) {
        updateData.prIssueDate = dto.prIssueDate ? new Date(dto.prIssueDate) : null;
      }
      if (dto.prNumber !== undefined) {
        const cleanPr = (dto.prNumber || '').trim().toUpperCase();
        if (!cleanPr) throw new BadRequestException('PR Number cannot be empty.');
        const dup = await this.prisma.salesOfficerReconciliationEntry.findFirst({
          where: {
            id: { not: existing.id },
            companyId: company.id,
            entryType: 'PR',
            prNumber: { equals: cleanPr, mode: 'insensitive' },
            isDeleted: false,
          },
        });
        if (dup) throw new ConflictException(`PR Number "${cleanPr}" already exists in this company.`);
        updateData.prNumber = cleanPr;
      }
      const officerChanged = targetOfficerId !== existing.salesOfficerId;
      if (dto.dealerId && (dto.dealerId !== existing.dealerId || officerChanged)) {
        const officerDealers = await this.getOfficerDealers(company.id, targetOfficerId);
        const assignedDealer = officerDealers.find((d) => d.id === dto.dealerId);
        if (!assignedDealer) {
          throw new BadRequestException('Selected dealer is not assigned to the selected Sales Officer / Territory.');
        }
        updateData.dealerId = assignedDealer.id;
        updateData.dealerName = assignedDealer.name;
      } else if (officerChanged && existing.dealerId) {
        const officerDealers = await this.getOfficerDealers(company.id, targetOfficerId);
        const stillAssigned = officerDealers.find((d) => d.id === existing.dealerId);
        if (!stillAssigned) {
          throw new BadRequestException(
            'When changing the Sales Officer / Territory on a PR, please also select a Dealer assigned to the new Sales Officer.',
          );
        }
      }
    } else if (existing.entryType === 'OPENING_BALANCE') {
      if (dto.amount !== undefined) {
        const amtDec = new Decimal(dto.amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        if (amtDec.equals(0)) throw new BadRequestException('Opening balance cannot be zero.');
        updateData.receivedAmount = amtDec.greaterThan(0) ? Number(amtDec.toFixed(2)) : 0;
        updateData.prAmount = amtDec.lessThan(0) ? Number(amtDec.abs().toFixed(2)) : 0;
      }
    }

    const actorName = `${actor?.firstName || ''} ${actor?.lastName || ''}`.trim() || actor?.email || 'System';

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.salesOfficerReconciliationEntry.update({
        where: { id: existing.id },
        data: updateData,
      });

      const closingBalance = await this.recalculateRunningBalancesInTx(
        tx,
        company.id,
        targetOfficerId,
      );

      // If moved to a different Sales Officer / Territory, also recalculate the previous officer's ledger!
      if (targetOfficerId !== existing.salesOfficerId) {
        await this.recalculateRunningBalancesInTx(
          tx,
          company.id,
          existing.salesOfficerId,
        );
      }

      await tx.salesOfficerReconciliationAudit.create({
        data: {
          id: uuidv7(),
          entryId: existing.id,
          companyId: company.id,
          salesOfficerId: targetOfficerId,
          action: 'UPDATED',
          previousValues: {
            salesOfficerId: existing.salesOfficerId,
            salesOfficerName: existing.salesOfficerName,
            entryDate: existing.entryDate.toISOString(),
            prIssueDate: existing.prIssueDate ? existing.prIssueDate.toISOString() : null,
            paymentMethod: existing.paymentMethod,
            bankName: existing.bankName,
            dealerId: existing.dealerId,
            dealerName: existing.dealerName,
            prNumber: existing.prNumber,
            referenceNumber: existing.referenceNumber,
            receivedAmount: Number(existing.receivedAmount),
            prAmount: Number(existing.prAmount),
            remarks: existing.remarks,
          },
          newValues: {
            salesOfficerId: updated.salesOfficerId,
            salesOfficerName: updated.salesOfficerName,
            entryDate: updated.entryDate.toISOString(),
            prIssueDate: updated.prIssueDate ? updated.prIssueDate.toISOString() : null,
            paymentMethod: updated.paymentMethod,
            bankName: updated.bankName,
            dealerId: updated.dealerId,
            dealerName: updated.dealerName,
            prNumber: updated.prNumber,
            referenceNumber: updated.referenceNumber,
            receivedAmount: Number(updated.receivedAmount),
            prAmount: Number(updated.prAmount),
            remarks: updated.remarks,
          },
          reason: dto.reason?.trim() || 'Authorized reconciliation correction',
          actorId: actor?.id || null,
          actorName,
        },
      });

      const refreshed = await tx.salesOfficerReconciliationEntry.findUnique({ where: { id: existing.id } });
      return {
        entry: refreshed,
        closingBalance,
        ...classifyReconciliationBalance(closingBalance),
      };
    });
  }

  /**
   * Authorized soft-delete / void of a reconciliation entry (preserves audit history & recalculates balances).
   */
  async deleteEntry(
    companyId: string,
    entryId: string,
    reason?: string,
    actor?: { id?: string; firstName?: string; lastName?: string; email?: string },
  ) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);

    const existing = await this.prisma.salesOfficerReconciliationEntry.findFirst({
      where: { id: entryId, companyId: company.id, isDeleted: false },
    });
    if (!existing) {
      throw new NotFoundException('Reconciliation entry not found in active company.');
    }

    const actorName = `${actor?.firstName || ''} ${actor?.lastName || ''}`.trim() || actor?.email || 'System';

    return this.prisma.$transaction(async (tx) => {
      await tx.salesOfficerReconciliationEntry.update({
        where: { id: existing.id },
        data: {
          isDeleted: true,
          deletedAt: new Date(),
          deletedById: actor?.id || null,
        },
      });

      const closingBalance = await this.recalculateRunningBalancesInTx(
        tx,
        company.id,
        existing.salesOfficerId,
      );

      await tx.salesOfficerReconciliationAudit.create({
        data: {
          id: uuidv7(),
          entryId: existing.id,
          companyId: company.id,
          salesOfficerId: existing.salesOfficerId,
          action: 'DELETED',
          previousValues: {
            entryType: existing.entryType,
            entryDate: existing.entryDate.toISOString(),
            receivedAmount: Number(existing.receivedAmount),
            prAmount: Number(existing.prAmount),
            prNumber: existing.prNumber,
            bankName: existing.bankName,
            dealerName: existing.dealerName,
          },
          reason: reason?.trim() || 'Voided from reconciliation ledger',
          actorId: actor?.id || null,
          actorName,
        },
      });

      return {
        success: true,
        closingBalance,
        ...classifyReconciliationBalance(closingBalance),
      };
    });
  }

  /**
   * Retrieve complete details & audit history for a single reconciliation row (double-click modal).
   */
  async getEntryWithAudit(companyId: string, entryId: string) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);
    const entry = await this.prisma.salesOfficerReconciliationEntry.findFirst({
      where: { id: entryId, companyId: company.id },
      include: {
        audits: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!entry) {
      throw new NotFoundException('Reconciliation entry not found.');
    }
    return {
      ...entry,
      receivedAmount: Number(entry.receivedAmount),
      prAmount: Number(entry.prAmount),
      runningBalance: Number(entry.runningBalance),
    };
  }

  /**
   * Mirror a single qualifying Cash/Bank Receipt into the reconciliation ledger.
   * NEVER creates another financial transaction; idempotent via sourceFinancialTransactionId.
   */
  async mirrorFinancialReceiptIfEligible(
    tx: any,
    record: {
      id: string;
      organizationId: string;
      companyId: string;
      voucherNumber: string;
      transactionType: string;
      transactionDate: Date;
      partyType?: string | null;
      partyId?: string | null;
      amount: any;
      bankAccountId?: string | null;
      bankName?: string | null;
      referenceNumber?: string | null;
      remarks?: string | null;
      status?: string | null;
      expenseHeadId?: string | null;
      expenseSubCategoryId?: string | null;
      expenseItemId?: string | null;
      mainDivision?: string | null;
      headName?: string | null;
      subCategoryName?: string | null;
      expenseItemName?: string | null;
    },
    options?: {
      isSalesOfficerRemittance?: boolean;
      salesOfficerId?: string;
      actorId?: string;
      actorName?: string;
    },
  ): Promise<{ mirrored: boolean; entryId?: string; reason?: string }> {
    await this.ensureTablesReady();

    const check = isEligibleOfficerRemittance({
      ...record,
      isSalesOfficerRemittance: options?.isSalesOfficerRemittance,
      salesOfficerId: options?.salesOfficerId,
    });

    if (!check.eligible || !check.salesOfficerId) {
      return { mirrored: false, reason: check.reason };
    }

    // Duplicate prevention: never mirror the same FinancialTransaction twice
    const existing = await tx.salesOfficerReconciliationEntry.findFirst({
      where: {
        companyId: record.companyId,
        sourceFinancialTransactionId: record.id,
        isDeleted: false,
      },
    });
    if (existing) {
      return { mirrored: false, entryId: existing.id, reason: 'Already mirrored in reconciliation ledger.' };
    }

    const officerMeta = await this.resolveOfficerMeta(record.companyId, check.salesOfficerId);
    const isBank = record.transactionType === 'BANK_RECEIPT';
    const paymentMethod = isBank ? 'BANK' : 'CASH';
    const bankName = isBank ? (record.bankName || 'Bank') : 'Cash';
    const amountDec = new Decimal(record.amount?.toString() ?? '0').toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const cleanRemarks = (record.remarks || '')
      .replace(/\[SO-REMITTANCE(?::[0-9a-f-]{36})?\]\s*/gi, '')
      .trim();

    const entry = await tx.salesOfficerReconciliationEntry.create({
      data: {
        id: uuidv7(),
        organizationId: record.organizationId,
        companyId: record.companyId,
        salesOfficerId: officerMeta.id,
        salesOfficerName: officerMeta.name,
        entryType: 'PAYMENT',
        entryDate: record.transactionDate,
        paymentMethod,
        bankAccountId: isBank ? record.bankAccountId || null : null,
        bankName,
        referenceNumber: record.referenceNumber || record.voucherNumber,
        receivedAmount: Number(amountDec.toFixed(2)),
        prAmount: 0,
        runningBalance: 0,
        remarks: cleanRemarks || `Mirrored from ${record.voucherNumber}`,
        sourceType: 'FINANCIAL_TRANSACTION',
        sourceFinancialTransactionId: record.id,
        createdById: options?.actorId || null,
      },
    });

    await this.recalculateRunningBalancesInTx(tx, record.companyId, officerMeta.id);

    await tx.salesOfficerReconciliationAudit.create({
      data: {
        id: uuidv7(),
        entryId: entry.id,
        companyId: record.companyId,
        salesOfficerId: officerMeta.id,
        action: 'MIRRORED_FROM_RECEIPT',
        newValues: {
          sourceFinancialTransactionId: record.id,
          voucherNumber: record.voucherNumber,
          paymentMethod,
          bankName,
          receivedAmount: Number(amountDec.toFixed(2)),
        },
        reason: `Automatically mirrored from Cash/Bank Receipt ${record.voucherNumber}`,
        actorId: options?.actorId || null,
        actorName: options?.actorName || 'System',
      },
    });

    return { mirrored: true, entryId: entry.id };
  }

  /**
   * Idempotently scan & mirror any qualifying posted Cash/Bank Receipts explicitly classified
   * as Sales Officer remittances for the active company.
   * Strictly excludes Cash/Bank Payments, expenses, and salaries.
   */
  async syncQualifyingReceipts(
    companyId: string,
    actor?: { id?: string; firstName?: string; lastName?: string; email?: string },
  ) {
    await this.ensureTablesReady();
    const company = await this.resolveCompany(companyId);

    const candidates = await this.prisma.financialTransaction.findMany({
      where: {
        companyId: company.id,
        status: 'POSTED',
        transactionType: { in: ['CASH_RECEIPT', 'BANK_RECEIPT'] },
        expenseHeadId: null,
        expenseSubCategoryId: null,
        expenseItemId: null,
        OR: [
          { partyType: 'SALES_OFFICER_REMITTANCE' },
          { remarks: { contains: '[SO-REMITTANCE', mode: 'insensitive' } },
        ],
      },
      orderBy: [{ transactionDate: 'asc' }, { createdAt: 'asc' }],
    });

    const actorName = `${actor?.firstName || ''} ${actor?.lastName || ''}`.trim() || actor?.email || 'System';
    let mirroredCount = 0;
    let skippedCount = 0;

    for (const rec of candidates) {
      const res = await this.prisma.$transaction((tx) =>
        this.mirrorFinancialReceiptIfEligible(tx, rec, {
          actorId: actor?.id,
          actorName,
        }),
      );
      if (res.mirrored) mirroredCount++;
      else skippedCount++;
    }

    return {
      scanned: candidates.length,
      mirrored: mirroredCount,
      skipped: skippedCount,
    };
  }
}
