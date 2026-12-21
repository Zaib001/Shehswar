import {
  SalesOfficerReconciliationService,
  isReconciliationPrExcluded,
  normalizeReconciliationPrStatus,
} from './sales-officer-reconciliation.service';

describe('SalesOfficerReconciliationService — Automatic PR Sync & Daily Reports', () => {
  const ORG_ID = '66857117-1a92-46b3-bc30-2056da2b4661';
  const COMP_A = '01a23059-0d78-7185-888d-b26fa6c97820';
  const ADMIN_ID = '00000000-0000-0000-0000-000000000001';
  const OFFICER_1 = '11111111-1111-1111-1111-111111111111';
  const OFFICER_2 = '22222222-2222-2222-2222-222222222222';
  const DEALER_1 = '33333333-3333-3333-3333-333333333331';
  const DEALER_2 = '33333333-3333-3333-3333-333333333332';

  function createHarness() {
    const entries: any[] = [];
    const audits: any[] = [];
    const prs: any[] = [];
    let seq = 1;

    const users = [
      {
        id: OFFICER_1,
        organizationId: ORG_ID,
        companyId: COMP_A,
        isActive: true,
        firstName: 'Usman',
        lastName: 'Tariq',
        email: 'usman@agv.pk',
        phone: '03001111111',
        employee: { position: 'Sales Officer', phone: '03001111111' },
        userRoles: [{ role: { name: 'Sales Officer', code: 'ROLE_SALES_OFFICER' } }],
        assignedDealers: [{ id: DEALER_1, territory: { id: 't1', name: 'Shujabad' } }],
        managedTerritories: [{ id: 't1', name: 'Shujabad' }],
        marketAssignments: [
          {
            companyId: COMP_A,
            status: 'ACTIVE',
            regionId: 'r1',
            zoneId: 'z1',
            territoryId: 't1',
            region: { id: 'r1', name: 'South' },
            zone: { id: 'z1', name: 'Multan' },
            territory: { id: 't1', name: 'Shujabad' },
          },
        ],
      },
      {
        id: OFFICER_2,
        organizationId: ORG_ID,
        companyId: COMP_A,
        isActive: true,
        firstName: 'Hamza',
        lastName: 'Akram',
        email: 'hamza@agv.pk',
        phone: '03002222222',
        employee: { position: 'Sales Officer', phone: '03002222222' },
        userRoles: [{ role: { name: 'Sales Officer', code: 'ROLE_SALES_OFFICER' } }],
        assignedDealers: [{ id: DEALER_2, territory: { id: 't2', name: 'Khanewal' } }],
        managedTerritories: [{ id: 't2', name: 'Khanewal' }],
        marketAssignments: [
          {
            companyId: COMP_A,
            status: 'ACTIVE',
            regionId: 'r1',
            zoneId: 'z1',
            territoryId: 't2',
            region: { id: 'r1', name: 'South' },
            zone: { id: 'z1', name: 'Multan' },
            territory: { id: 't2', name: 'Khanewal' },
          },
        ],
      },
    ];

    const dealers = [
      {
        id: DEALER_1,
        companyId: COMP_A,
        code: 'SHJ-01',
        name: 'Al-Karam Agro',
        shopName: 'Al-Karam Traders',
        assignedFieldOfficerId: OFFICER_1,
        territory: {
          id: 't1',
          code: 'SHJ',
          name: 'Shujabad',
          managerId: OFFICER_1,
          zone: { id: 'z1', name: 'Multan', region: { id: 'r1', name: 'South' } },
        },
      },
      {
        id: DEALER_2,
        companyId: COMP_A,
        code: 'KWL-01',
        name: 'Bilal Agro',
        shopName: 'Bilal Zari Markaz',
        assignedFieldOfficerId: OFFICER_2,
        territory: {
          id: 't2',
          code: 'KWL',
          name: 'Khanewal',
          managerId: OFFICER_2,
          zone: { id: 'z1', name: 'Multan', region: { id: 'r1', name: 'South' } },
        },
      },
    ];

    const matchWhere = (row: any, where: any): boolean => {
      if (!where) return true;
      for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (k === 'AND' && Array.isArray(v)) {
          if (!v.every((sub) => matchWhere(row, sub))) return false;
          continue;
        }
        if (k === 'OR' && Array.isArray(v)) {
          if (!v.some((sub) => matchWhere(row, sub))) return false;
          continue;
        }
        if (typeof v === 'object' && v !== null) {
          if ('in' in (v as any)) {
            if (!(v as any).in.includes(row[k])) return false;
            continue;
          }
          if ('not' in (v as any)) {
            if (row[k] === (v as any).not) return false;
            continue;
          }
          if ('equals' in (v as any)) {
            const a = String(row[k] ?? '');
            const b = String((v as any).equals ?? '');
            if ((v as any).mode === 'insensitive' ? a.toLowerCase() !== b.toLowerCase() : a !== b) {
              return false;
            }
            continue;
          }
          if ('contains' in (v as any)) {
            const a = String(row[k] ?? '').toLowerCase();
            const b = String((v as any).contains ?? '').toLowerCase();
            if (!a.includes(b)) return false;
            continue;
          }
          if ('gte' in (v as any) || 'lte' in (v as any) || 'lt' in (v as any)) {
            const d = new Date(row[k]).getTime();
            if ((v as any).gte && d < new Date((v as any).gte).getTime()) return false;
            if ((v as any).lte && d > new Date((v as any).lte).getTime()) return false;
            if ((v as any).lt && d >= new Date((v as any).lt).getTime()) return false;
            continue;
          }
        }
        if (row[k] !== v) return false;
      }
      return true;
    };

    const prismaMock: any = {
      company: {
        findUnique: async ({ where }: any) =>
          where.id === COMP_A ? { id: COMP_A, organizationId: ORG_ID, name: 'Agriventure Pakistan' } : null,
      },
      user: {
        findMany: async () => users,
        findUnique: async ({ where }: any) => users.find((u) => u.id === where.id) || null,
      },
      employee: { findMany: async () => [], findUnique: async () => null },
      territory: { findMany: async () => [] },
      region: { findMany: async () => [{ id: 'r1', name: 'South' }] },
      zone: { findMany: async () => [{ id: 'z1', name: 'Multan', regionId: 'r1' }] },
      dealer: {
        findMany: async ({ where }: any) => dealers.filter((d) => matchWhere(d, where)),
        findFirst: async ({ where }: any) => dealers.find((d) => matchWhere(d, where)) || null,
      },
      bankAccount: { findMany: async () => [], findFirst: async () => null },
      provisionalReceipt: {
        findUnique: async ({ where }: any) => prs.find((p) => p.id === where.id) || null,
        findMany: async ({ where }: any) => prs.filter((p) => matchWhere(p, where)),
      },
      salesOfficerReconciliationEntry: {
        findMany: async ({ where }: any) =>
          entries.filter((e) => matchWhere(e, where)).map((e) => ({ ...e })),
        findFirst: async ({ where }: any) =>
          entries.find((e) => matchWhere(e, where)) || null,
        create: async ({ data }: any) => {
          const row = {
            id: `entry-${seq++}`,
            createdAt: new Date(Date.now() + seq * 1000),
            updatedAt: new Date(),
            isDeleted: false,
            ...data,
          };
          entries.push(row);
          return { ...row };
        },
        update: async ({ where, data }: any) => {
          const idx = entries.findIndex((e) => e.id === where.id);
          if (idx < 0) throw new Error('Entry not found');
          entries[idx] = { ...entries[idx], ...data, updatedAt: new Date() };
          return { ...entries[idx] };
        },
      },
      salesOfficerReconciliationAudit: {
        create: async ({ data }: any) => {
          const a = { id: `audit-${seq++}`, createdAt: new Date(), ...data };
          audits.push(a);
          return a;
        },
      },
      journalEntry: {
        create: jest.fn(),
      },
      dealerLedgerEntry: {
        create: jest.fn(),
      },
      $executeRawUnsafe: async () => 1,
      $transaction: async (cb: any) => cb(prismaMock),
    };

    const service = new SalesOfficerReconciliationService(prismaMock);
    return { service, prismaMock, entries, audits, prs, dealers };
  }

  it('correctly identifies excluded PR statuses and normalizes statuses', () => {
    expect(isReconciliationPrExcluded('REJECTED')).toBe(true);
    expect(isReconciliationPrExcluded('REVERSED')).toBe(true);
    expect(isReconciliationPrExcluded('CANCELLED')).toBe(true);
    expect(isReconciliationPrExcluded('PENDING_APPROVAL')).toBe(false);
    expect(isReconciliationPrExcluded('POSTED')).toBe(false);
    expect(normalizeReconciliationPrStatus('ALLOCATED')).toBe('ALLOCATED');
    expect(normalizeReconciliationPrStatus('APPROVED')).toBe('APPROVED');
    expect(normalizeReconciliationPrStatus('PENDING_APPROVAL')).toBe('PENDING_APPROVAL');
  });

  it('auto-syncs PR created by Admin to the collecting Sales Officer (never Admin) with zero GL side effects', async () => {
    const { service, prismaMock, entries, prs, dealers } = createHarness();
    prs.push({
      id: 'pr-web-1',
      organizationId: ORG_ID,
      companyId: COMP_A,
      prNumber: 'PR-2026-1001',
      receiptDate: new Date('2026-12-21T00:00:00Z'),
      issueDate: new Date('2026-12-20T00:00:00Z'),
      salesOfficerId: OFFICER_1,
      partyDealerId: DEALER_1,
      dealer: dealers[0],
      schemeId: 'sch-ca',
      schemeName: 'CA',
      paymentMethod: 'BANK',
      bankName: 'HBL',
      paymentReferenceNumber: 'SLIP-88',
      totalAmount: 250000,
      status: 'PENDING_APPROVAL',
      remarks: 'Cash scheme collection',
    });

    const res = await service.syncFromProvisionalReceipt('pr-web-1', 'PR_CREATED', {
      id: ADMIN_ID,
      firstName: 'System',
      lastName: 'Admin',
    });

    expect(res.synced).toBe(true);
    expect(res.status).toBe('CREATED');
    expect(entries).toHaveLength(1);
    expect(entries[0].salesOfficerId).toBe(OFFICER_1);
    expect(entries[0].salesOfficerId).not.toBe(ADMIN_ID);
    expect(entries[0].sourceProvisionalReceiptId).toBe('pr-web-1');
    expect(entries[0].schemeName).toBe('CA');
    expect(entries[0].prStatus).toBe('PENDING_APPROVAL');
    expect(entries[0].runningBalance).toBe(-250000);
    // Strict financial isolation: no GL or Dealer Ledger writes
    expect(prismaMock.journalEntry.create).not.toHaveBeenCalled();
    expect(prismaMock.dealerLedgerEntry.create).not.toHaveBeenCalled();

    // Re-syncing the same PR is strictly idempotent (zero duplicates)
    const second = await service.syncFromProvisionalReceipt('pr-web-1', 'PR_UPDATED');
    expect(second.status).toBe('UPDATED');
    expect(entries).toHaveLength(1);
  });

  it('excludes rejected/reversed PRs from active balance and re-includes on resubmission', async () => {
    const { service, entries, prs, dealers } = createHarness();

    // First record a PKR 500,000 payment for OFFICER_1
    entries.push({
      id: 'pay-1',
      organizationId: ORG_ID,
      companyId: COMP_A,
      salesOfficerId: OFFICER_1,
      salesOfficerName: 'Usman Tariq',
      entryType: 'PAYMENT',
      entryDate: new Date('2026-12-21T00:00:00Z'),
      paymentMethod: 'BANK',
      bankName: 'UBL',
      receivedAmount: 500000,
      prAmount: 0,
      runningBalance: 500000,
      sourceType: 'MANUAL',
      isDeleted: false,
      createdAt: new Date('2026-12-21T08:00:00Z'),
    });

    prs.push({
      id: 'pr-mob-1',
      organizationId: ORG_ID,
      companyId: COMP_A,
      prNumber: 'PR-2026-2001',
      receiptDate: new Date('2026-12-21T00:00:00Z'),
      issueDate: new Date('2026-12-21T00:00:00Z'),
      salesOfficerId: OFFICER_1,
      partyDealerId: DEALER_1,
      dealer: dealers[0],
      schemeId: 'sch-sr',
      schemeName: 'SR',
      paymentMethod: 'CASH',
      totalAmount: 200000,
      status: 'PENDING_APPROVAL',
      remarks: 'Mobile PR',
    });

    await service.syncFromProvisionalReceipt('pr-mob-1', 'PR_CREATED');
    let syncedRow = entries.find((e) => e.sourceProvisionalReceiptId === 'pr-mob-1');
    expect(syncedRow.runningBalance).toBe(300000); // 500k - 200k

    // Reject PR -> excluded from running balance (back to 500k)
    prs[0].status = 'REJECTED';
    await service.syncFromProvisionalReceipt('pr-mob-1', 'PR_REJECTED');
    syncedRow = entries.find((e) => e.sourceProvisionalReceiptId === 'pr-mob-1');
    expect(syncedRow.prStatus).toBe('REJECTED');
    expect(syncedRow.runningBalance).toBe(500000);

    // Daily report reflects rejected PR separately without deducting from closing balance
    const dailyRejected = await service.getDailyReport(COMP_A, {
      datePreset: 'CUSTOM',
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      salesOfficerId: OFFICER_1,
    });
    expect(dailyRejected.grandTotals.totalPaymentsReceived).toBe(500000);
    expect(dailyRejected.grandTotals.totalPrsSubmitted).toBe(0);
    expect(dailyRejected.grandTotals.rejectedPrAmount).toBe(200000);
    expect(dailyRejected.grandTotals.closingBalance).toBe(500000);

    // Resubmit PR with updated amount (PKR 150,000) -> re-included!
    prs[0].status = 'PENDING_APPROVAL';
    prs[0].totalAmount = 150000;
    await service.syncFromProvisionalReceipt('pr-mob-1', 'PR_RESUBMITTED');
    syncedRow = entries.find((e) => e.sourceProvisionalReceiptId === 'pr-mob-1');
    expect(syncedRow.runningBalance).toBe(350000);

    // Approve/Post -> still 350,000, now counted under approvedPrAmount
    prs[0].status = 'POSTED';
    await service.syncFromProvisionalReceipt('pr-mob-1', 'PR_APPROVED');
    const dailyApproved = await service.getDailyReport(COMP_A, {
      datePreset: 'CUSTOM',
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      salesOfficerId: OFFICER_1,
    });
    expect(dailyApproved.grandTotals.approvedPrAmount).toBe(150000);
    expect(dailyApproved.grandTotals.pendingPrAmount).toBe(0);
    expect(dailyApproved.grandTotals.closingBalance).toBe(350000);

    // Reverse PR -> excluded again (closing back to 500,000, reversedPrAmount = 150,000)
    prs[0].status = 'REVERSED';
    await service.syncFromProvisionalReceipt('pr-mob-1', 'PR_REVERSED');
    const dailyReversed = await service.getDailyReport(COMP_A, {
      datePreset: 'CUSTOM',
      startDate: '2026-12-21',
      endDate: '2026-12-21',
      salesOfficerId: OFFICER_1,
    });
    expect(dailyReversed.grandTotals.reversedPrAmount).toBe(150000);
    expect(dailyReversed.grandTotals.totalPrsSubmitted).toBe(0);
    expect(dailyReversed.grandTotals.closingBalance).toBe(500000);
  });

  it('links unambiguous manual PR cleanly and flags ambiguous historical manual PR without duplicating', async () => {
    const { service, entries, prs, dealers } = createHarness();

    // Exact match manual PR
    entries.push({
      id: 'manual-exact',
      organizationId: ORG_ID,
      companyId: COMP_A,
      salesOfficerId: OFFICER_1,
      salesOfficerName: 'Usman Tariq',
      entryType: 'PR',
      entryDate: new Date('2026-12-21T00:00:00Z'),
      dealerId: DEALER_1,
      dealerName: 'Al-Karam Agro',
      prNumber: 'PR-EXACT-01',
      prAmount: 100000,
      receivedAmount: 0,
      runningBalance: -100000,
      sourceType: 'MANUAL',
      sourceProvisionalReceiptId: null,
      isDeleted: false,
      createdAt: new Date('2026-12-21T08:00:00Z'),
    });

    prs.push({
      id: 'pr-exact-01',
      organizationId: ORG_ID,
      companyId: COMP_A,
      prNumber: 'PR-EXACT-01',
      receiptDate: new Date('2026-12-21T00:00:00Z'),
      salesOfficerId: OFFICER_1,
      partyDealerId: DEALER_1,
      dealer: dealers[0],
      totalAmount: 100000,
      status: 'POSTED',
      schemeName: 'CA',
    });

    const exactRes = await service.syncFromProvisionalReceipt('pr-exact-01', 'PR_APPROVED');
    expect(exactRes.status).toBe('LINKED_MANUAL');
    expect(entries).toHaveLength(1);
    expect(entries[0].sourceProvisionalReceiptId).toBe('pr-exact-01');
    expect(entries[0].reconciliationMatchStatus).toBe('LINKED');

    // Ambiguous manual PR (same PR #, different amount -> must flag AMBIGUOUS_REVIEW, not overwrite or duplicate)
    entries.push({
      id: 'manual-ambig',
      organizationId: ORG_ID,
      companyId: COMP_A,
      salesOfficerId: OFFICER_1,
      salesOfficerName: 'Usman Tariq',
      entryType: 'PR',
      entryDate: new Date('2026-12-21T00:00:00Z'),
      dealerId: DEALER_1,
      dealerName: 'Al-Karam Agro',
      prNumber: 'PR-AMBIG-02',
      prAmount: 90000, // different from official PR 95,000
      receivedAmount: 0,
      runningBalance: -190000,
      sourceType: 'MANUAL',
      sourceProvisionalReceiptId: null,
      isDeleted: false,
      createdAt: new Date('2026-12-21T09:00:00Z'),
    });

    prs.push({
      id: 'pr-ambig-02',
      organizationId: ORG_ID,
      companyId: COMP_A,
      prNumber: 'PR-AMBIG-02',
      receiptDate: new Date('2026-12-21T00:00:00Z'),
      salesOfficerId: OFFICER_1,
      partyDealerId: DEALER_1,
      dealer: dealers[0],
      totalAmount: 95000,
      status: 'PENDING_APPROVAL',
    });

    const ambigRes = await service.syncFromProvisionalReceipt('pr-ambig-02', 'PR_CREATED');
    expect(ambigRes.status).toBe('AMBIGUOUS_REVIEW');
    expect(entries).toHaveLength(2); // NO duplicate created!
    const ambigEntry = entries.find((e) => e.id === 'manual-ambig');
    expect(ambigEntry.prAmount).toBe(90000); // Original manual record preserved untouched!
    expect(ambigEntry.reconciliationMatchStatus).toBe('AMBIGUOUS_REVIEW');
  });
});
