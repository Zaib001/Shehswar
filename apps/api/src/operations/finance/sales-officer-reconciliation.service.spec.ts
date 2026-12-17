import { ConflictException, BadRequestException } from '@nestjs/common';
import {
  SalesOfficerReconciliationService,
  classifyReconciliationBalance,
  isEligibleOfficerRemittance,
} from './sales-officer-reconciliation.service';

describe('SalesOfficerReconciliationService — Independent Payment & PR Reconciliation', () => {
  const ORG_ID = '66857117-1a92-46b3-bc30-2056da2b4661';
  const COMP_A = '01a23059-0d78-7185-888d-b26fa6c97820';
  const COMP_B = '01a23059-0d78-7185-888d-b26fa6c97999';
  const OFFICER_1 = '11111111-1111-1111-1111-111111111111';
  const OFFICER_2 = '22222222-2222-2222-2222-222222222222';
  const DEALER_HAFIZ = '33333333-3333-3333-3333-333333333331';
  const DEALER_TARAR = '33333333-3333-3333-3333-333333333332';
  const DEALER_SULTAN = '33333333-3333-3333-3333-333333333333';
  const DEALER_OTHER_CO = '33333333-3333-3333-3333-333333333399';
  const BANK_UBL = '44444444-4444-4444-4444-444444444441';
  const BANK_HBL = '44444444-4444-4444-4444-444444444442';
  const BANK_MCB = '44444444-4444-4444-4444-444444444443';

  function createInMemoryHarness() {
    const entries: any[] = [];
    const audits: any[] = [];
    let seq = 1;

    const companies = [
      { id: COMP_A, organizationId: ORG_ID, name: 'Agriventure Pakistan', code: 'AGV' },
      { id: COMP_B, organizationId: ORG_ID, name: 'Nectar Agro', code: 'NEC' },
    ];
    const banks = [
      { id: BANK_UBL, companyId: COMP_A, bankName: 'UBL', accountTitle: 'AGV UBL Main', accountNumber: '111', isActive: true },
      { id: BANK_HBL, companyId: COMP_A, bankName: 'HBL', accountTitle: 'AGV HBL Main', accountNumber: '222', isActive: true },
      { id: BANK_MCB, companyId: COMP_A, bankName: 'MCB', accountTitle: 'AGV MCB Main', accountNumber: '333', isActive: true },
    ];
    const users = [
      {
        id: OFFICER_1,
        organizationId: ORG_ID,
        companyId: COMP_A,
        isActive: true,
        firstName: 'Tariq',
        lastName: 'Mehmood',
        email: 'tariq@agv.pk',
        phone: '0300',
        employeeId: null,
        employee: { position: 'Sales Officer', phone: '0300' },
        userRoles: [{ role: { name: 'Sales Officer', code: 'SO' } }],
        assignedDealers: [
          { id: DEALER_HAFIZ, territory: { name: 'Sheikhupura' } },
          { id: DEALER_TARAR, territory: { name: 'Sheikhupura' } },
          { id: DEALER_SULTAN, territory: { name: 'Chiniot' } },
        ],
        managedTerritories: [{ id: 'terr-1', name: 'Sheikhupura' }],
        marketAssignments: [],
      },
      {
        id: OFFICER_2,
        organizationId: ORG_ID,
        companyId: COMP_B,
        isActive: true,
        firstName: 'Kamran',
        lastName: 'Ali',
        email: 'kamran@nec.pk',
        phone: '0301',
        employeeId: null,
        employee: { position: 'Sales Officer', phone: '0301' },
        userRoles: [{ role: { name: 'Sales Officer', code: 'SO' } }],
        assignedDealers: [{ id: DEALER_OTHER_CO, territory: { name: 'Multan' } }],
        managedTerritories: [{ id: 'terr-2', name: 'Multan' }],
        marketAssignments: [],
      },
    ];
    const dealers = [
      { id: DEALER_HAFIZ, companyId: COMP_A, deletedAt: null, status: 'ACTIVE', code: 'SHP-01', name: 'Hafiz Traders', assignedFieldOfficerId: OFFICER_1, territory: { id: 'terr-1', code: 'SHP', name: 'Sheikhupura', zone: { id: 'z1', name: 'Sheikhupura', region: { id: 'r1', name: 'Central Punjab' } } }, assignedOfficer: { id: OFFICER_1, firstName: 'Tariq', lastName: 'Mehmood' } },
      { id: DEALER_TARAR, companyId: COMP_A, deletedAt: null, status: 'ACTIVE', code: 'SHP-02', name: 'Tarar Traders', assignedFieldOfficerId: OFFICER_1, territory: { id: 'terr-1', code: 'SHP', name: 'Sheikhupura', zone: { id: 'z1', name: 'Sheikhupura', region: { id: 'r1', name: 'Central Punjab' } } }, assignedOfficer: { id: OFFICER_1, firstName: 'Tariq', lastName: 'Mehmood' } },
      { id: DEALER_SULTAN, companyId: COMP_A, deletedAt: null, status: 'ACTIVE', code: 'CH-01', name: 'Sultan Traders', assignedFieldOfficerId: OFFICER_1, territory: { id: 'terr-1', code: 'CH', name: 'Chiniot', zone: { id: 'z1', name: 'Faisalabad', region: { id: 'r1', name: 'Central Punjab' } } }, assignedOfficer: { id: OFFICER_1, firstName: 'Tariq', lastName: 'Mehmood' } },
      { id: DEALER_OTHER_CO, companyId: COMP_B, deletedAt: null, status: 'ACTIVE', code: 'MLT-01', name: 'Multan Agro', assignedFieldOfficerId: OFFICER_2, territory: { id: 'terr-2', code: 'MLT', name: 'Multan', zone: { id: 'z2', name: 'Multan', region: { id: 'r2', name: 'South Punjab' } } }, assignedOfficer: { id: OFFICER_2, firstName: 'Kamran', lastName: 'Ali' } },
    ];

    const matchWhere = (row: any, where: any): boolean => {
      if (!where) return true;
      for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (k === 'id' && typeof v === 'object' && v && 'not' in (v as any)) {
          if (row.id === (v as any).not) return false;
          continue;
        }
        if (typeof v === 'object' && v !== null && 'in' in (v as any)) {
          if (!(v as any).in.includes(row[k])) return false;
          continue;
        }
        if (typeof v === 'object' && v !== null && 'equals' in (v as any)) {
          const mode = (v as any).mode;
          const a = String(row[k] ?? '');
          const b = String((v as any).equals ?? '');
          if (mode === 'insensitive' ? a.toLowerCase() !== b.toLowerCase() : a !== b) return false;
          continue;
        }
        if (row[k] !== v) return false;
      }
      return true;
    };

    const prismaMock: any = {
      company: {
        findUnique: async ({ where }: any) => companies.find((c) => c.id === where.id) || null,
      },
      user: {
        findMany: async ({ where }: any) => users.filter((u) => !where?.OR || where.OR.some((c: any) => c.companyId === u.companyId)),
        findUnique: async ({ where }: any) => users.find((u) => u.id === where.id) || null,
      },
      employee: {
        findMany: async () => [],
        findUnique: async () => null,
      },
      territory: {
        findMany: async () => [],
      },
      dealer: {
        findMany: async ({ where }: any) =>
          dealers.filter((d) => {
            if (where.companyId && d.companyId !== where.companyId) return false;
            if (where.OR) {
              return where.OR.some((cond: any) => cond.assignedFieldOfficerId?.in?.includes(d.assignedFieldOfficerId));
            }
            return true;
          }),
      },
      bankAccount: {
        findMany: async ({ where }: any) => banks.filter((b) => b.companyId === where.companyId && b.isActive),
        findFirst: async ({ where }: any) => banks.find((b) => b.id === where.id && b.companyId === where.companyId) || null,
      },
      salesOfficerReconciliationEntry: {
        findMany: async ({ where }: any) => entries.filter((e) => matchWhere(e, where)).map((e) => ({ ...e })),
        findFirst: async ({ where, include }: any) => {
          const found = entries.find((e) => matchWhere(e, where));
          if (!found) return null;
          return include?.audits
            ? { ...found, audits: audits.filter((a) => a.entryId === found.id) }
            : { ...found };
        },
        findUnique: async ({ where }: any) => {
          const found = entries.find((e) => e.id === where.id);
          return found ? { ...found } : null;
        },
        create: async ({ data }: any) => {
          const row = {
            ...data,
            isDeleted: data.isDeleted ?? false,
            createdAt: new Date(Date.now() + seq++ * 1000),
            updatedAt: new Date(),
          };
          entries.push(row);
          return { ...row };
        },
        update: async ({ where, data }: any) => {
          const idx = entries.findIndex((e) => e.id === where.id);
          if (idx === -1) throw new Error('Entry not found');
          entries[idx] = { ...entries[idx], ...data, updatedAt: new Date() };
          return { ...entries[idx] };
        },
      },
      salesOfficerReconciliationAudit: {
        create: async ({ data }: any) => {
          const row = { ...data, createdAt: new Date() };
          audits.push(row);
          return row;
        },
      },
      $transaction: async (fn: any) => fn(prismaMock),
    };

    const service = new SalesOfficerReconciliationService(prismaMock);
    return { service, entries, audits, prismaMock };
  }

  it('matches the exact reference calculation: multiple payments, multiple PRs, partial PRs, running balance & PR Pending status', async () => {
    const { service } = createInMemoryHarness();

    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-11', paymentMethod: 'BANK', bankAccountId: BANK_UBL, amount: 1000000 });
    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-13', paymentMethod: 'BANK', bankAccountId: BANK_HBL, amount: 750000 });
    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-15', paymentMethod: 'BANK', bankAccountId: BANK_MCB, amount: 500000 });

    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-16', prIssueDate: '2026-12-16', prNumber: 'PR-101', dealerId: DEALER_HAFIZ, amount: 500000 });
    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-16', prIssueDate: '2026-12-16', prNumber: 'PR-102', dealerId: DEALER_TARAR, amount: 750000 });
    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-17', prIssueDate: '2026-12-17', prNumber: 'PR-103', dealerId: DEALER_SULTAN, amount: 500000 });

    const ledger = await service.getOfficerLedger(COMP_A, OFFICER_1);
    expect(ledger.summary.totalPayments).toBe(2250000);
    expect(ledger.summary.totalPrs).toBe(1750000);
    expect(ledger.summary.closingBalance).toBe(500000);
    expect(ledger.summary.status).toBe('PR_PENDING');
    expect(ledger.entries.map((e) => e.runningBalance)).toEqual([
      1000000, 1750000, 2250000, 1750000, 1000000, 500000,
    ]);
    expect(ledger.entries[0].displayParty).toBe('Payment');
    expect(ledger.entries[0].displayRefOrBank).toBe('UBL');
    expect(ledger.entries[3].displayParty).toBe('Hafiz Traders');
    expect(ledger.entries[3].displayRefOrBank).toBe('PR-101');
  });

  it('supports PR submitted before payment (negative balance preserved -> Payment Pending) and settling to zero (Fully Reconciled)', async () => {
    const { service } = createInMemoryHarness();

    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-10', prIssueDate: '2026-12-10', prNumber: 'PR-201', dealerId: DEALER_HAFIZ, amount: 300000 });

    const beforePay = await service.getOfficerLedger(COMP_A, OFFICER_1);
    expect(beforePay.summary.closingBalance).toBe(-300000);
    expect(beforePay.summary.status).toBe('PAYMENT_PENDING');
    expect(classifyReconciliationBalance(-300000).label).toBe('Payment Pending');

    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-12', paymentMethod: 'CASH', amount: 300000 });
    const afterPay = await service.getOfficerLedger(COMP_A, OFFICER_1);
    expect(afterPay.summary.closingBalance).toBe(0);
    expect(afterPay.summary.status).toBe('FULLY_RECONCILED');
    expect(afterPay.entries[1].displayRefOrBank).toBe('Cash');
  });

  it('handles historical opening balances, date-range opening balance calculation, and backdated transactions', async () => {
    const { service } = createInMemoryHarness();

    await service.setOpeningBalance(ORG_ID, COMP_A, {
      salesOfficerId: OFFICER_1,
      entryDate: '2026-11-01',
      amount: 200000,
      remarks: 'Brought forward from Nov Excel',
    });
    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-11-15', paymentMethod: 'CASH', amount: 100000 });
    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-10', paymentMethod: 'BANK', bankAccountId: BANK_HBL, amount: 400000 });
    // Backdated PR inserted chronologically BEFORE Dec 10 payment
    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-05', prIssueDate: '2026-12-05', prNumber: 'PR-301', dealerId: DEALER_SULTAN, amount: 150000 });

    const decLedger = await service.getOfficerLedger(COMP_A, OFFICER_1, { startDate: '2026-12-01', endDate: '2026-12-31' });
    expect(decLedger.summary.openingBalance).toBe(300000); // 200k opening + 100k Nov payment
    expect(decLedger.summary.totalPayments).toBe(400000);
    expect(decLedger.summary.totalPrs).toBe(150000);
    expect(decLedger.summary.closingBalance).toBe(550000);
    expect(decLedger.entries[0].prNumber).toBe('PR-301');
    expect(decLedger.entries[0].runningBalance).toBe(150000); // 300k - 150k
    expect(decLedger.entries[1].runningBalance).toBe(550000); // 150k + 400k
  });

  it('enforces duplicate PR protection, duplicate payment ref protection, company isolation, and officer dealer scope', async () => {
    const { service } = createInMemoryHarness();

    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-10', prIssueDate: '2026-12-10', prNumber: 'PR-DUP', dealerId: DEALER_HAFIZ, amount: 100000 });
    await expect(
      service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-11', prIssueDate: '2026-12-11', prNumber: 'pr-dup', dealerId: DEALER_TARAR, amount: 50000 }),
    ).rejects.toThrow(ConflictException);

    // Dealer from Company B rejected for Company A officer
    await expect(
      service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-11', prIssueDate: '2026-12-11', prNumber: 'PR-CROSS', dealerId: DEALER_OTHER_CO, amount: 50000 }),
    ).rejects.toThrow(BadRequestException);

    // Duplicate payment reference rejected
    await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-10', paymentMethod: 'BANK', bankAccountId: BANK_UBL, amount: 250000, referenceNumber: 'DEP-999' });
    await expect(
      service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-11', paymentMethod: 'BANK', bankAccountId: BANK_UBL, amount: 250000, referenceNumber: 'dep-999' }),
    ).rejects.toThrow(ConflictException);

    // Company B overview must NOT see Company A transactions
    const compBOverview = await service.getOverview(COMP_B);
    expect(compBOverview.totals.totalPayments).toBe(0);
    expect(compBOverview.totals.totalPrs).toBe(0);
  });

  it('strictly excludes salary, fuel, vehicle maintenance, freight, bilty, office bills & travel while mirroring explicit officer remittances once', async () => {
    const { service, prismaMock } = createInMemoryHarness();

    // Excluded expenses & payments
    expect(isEligibleOfficerRemittance({ transactionType: 'CASH_PAYMENT', amount: 50000, salesOfficerId: OFFICER_1, isSalesOfficerRemittance: true, remarks: 'Sales Officer salary' }).eligible).toBe(false);
    expect(isEligibleOfficerRemittance({ transactionType: 'BANK_PAYMENT', amount: 15000, salesOfficerId: OFFICER_1, isSalesOfficerRemittance: true, remarks: 'Car repairing and vehicle maintenance' }).eligible).toBe(false);
    expect(isEligibleOfficerRemittance({ transactionType: 'CASH_PAYMENT', amount: 8000, remarks: 'Fuel & travelling expenses' }).eligible).toBe(false);
    expect(isEligibleOfficerRemittance({ transactionType: 'CASH_PAYMENT', amount: 4500, remarks: 'Freight and bilty expenses' }).eligible).toBe(false);
    expect(isEligibleOfficerRemittance({ transactionType: 'CASH_RECEIPT', amount: 10000, salesOfficerId: OFFICER_1, isSalesOfficerRemittance: true, expenseHeadId: 'exp-1', remarks: 'Office expenses bill' }).eligible).toBe(false);
    expect(isEligibleOfficerRemittance({ transactionType: 'BANK_RECEIPT', amount: 200000, partyType: 'DEALER', partyId: DEALER_HAFIZ, remarks: 'Direct dealer transfer' }).eligible).toBe(false);

    // Qualifying explicit Sales Officer Bank Remittance
    const receipt = {
      id: '55555555-5555-5555-5555-555555555555',
      organizationId: ORG_ID,
      companyId: COMP_A,
      voucherNumber: 'BR-00051',
      transactionType: 'BANK_RECEIPT',
      transactionDate: new Date('2026-12-14T00:00:00Z'),
      amount: 450000,
      bankAccountId: BANK_HBL,
      bankName: 'HBL',
      referenceNumber: 'SLIP-51',
      remarks: `[SO-REMITTANCE:${OFFICER_1}] Field remittance deposit`,
      status: 'POSTED',
    };
    const first = await service.mirrorFinancialReceiptIfEligible(prismaMock, receipt, { isSalesOfficerRemittance: true, salesOfficerId: OFFICER_1 });
    expect(first.mirrored).toBe(true);

    // Duplicate mirror attempt must be blocked idempotently
    const second = await service.mirrorFinancialReceiptIfEligible(prismaMock, receipt, { isSalesOfficerRemittance: true, salesOfficerId: OFFICER_1 });
    expect(second.mirrored).toBe(false);

    const ledger = await service.getOfficerLedger(COMP_A, OFFICER_1);
    expect(ledger.summary.totalPayments).toBe(450000);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0].sourceType).toBe('FINANCIAL_TRANSACTION');
  });

  it('recalculates all subsequent running balances and logs audit trail on authorized correction and void', async () => {
    const { service } = createInMemoryHarness();

    const p1 = await service.addPayment(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, entryDate: '2026-12-10', paymentMethod: 'CASH', amount: 500000 });
    await service.addPr(ORG_ID, COMP_A, { salesOfficerId: OFFICER_1, prSubmissionDate: '2026-12-12', prIssueDate: '2026-12-12', prNumber: 'PR-501', dealerId: DEALER_HAFIZ, amount: 200000 });

    // Correct payment from 500,000 -> 600,000
    await service.updateEntry(COMP_A, p1.entry!.id, { amount: 600000, reason: 'Slip amount correction' });
    const afterEdit = await service.getOfficerLedger(COMP_A, OFFICER_1);
    expect(afterEdit.summary.closingBalance).toBe(400000);
    expect(afterEdit.entries[0].runningBalance).toBe(600000);
    expect(afterEdit.entries[1].runningBalance).toBe(400000);

    const detail = await service.getEntryWithAudit(COMP_A, p1.entry!.id);
    expect(detail.audits.map((a: any) => a.action)).toContain('UPDATED');

    // Void payment -> balance drops to -200,000 (Payment Pending)
    await service.deleteEntry(COMP_A, p1.entry!.id, 'Duplicate entry');
    const afterVoid = await service.getOfficerLedger(COMP_A, OFFICER_1);
    expect(afterVoid.summary.closingBalance).toBe(-200000);
    expect(afterVoid.summary.status).toBe('PAYMENT_PENDING');
  });
});
