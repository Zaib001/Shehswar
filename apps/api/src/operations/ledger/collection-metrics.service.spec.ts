import {
  CollectionMetricsService,
  computeAvailableCredit,
  computeCollectionPercent,
  roundMoney,
  stripInternalEntityCode,
} from './collection-metrics.service';

const UUID_PR_1 = '11111111-1111-4111-8111-111111111111';
const UUID_PR_EXP = '22222222-2222-4222-8222-222222222222';
const UUID_PR_OTHER = '33333333-3333-4333-8333-333333333333';
const UUID_PR_DRAFT = '44444444-4444-4444-8444-444444444444';
const UUID_PR_REV = '55555555-5555-4555-8555-555555555555';
const UUID_PAY_1 = '66666666-6666-4666-8666-666666666666';
const UUID_PAY_2 = '77777777-7777-4777-8777-777777777777';
const UUID_PAY_ORPHAN = '88888888-8888-4888-8888-888888888888';

describe('CollectionMetricsService & Display Helpers', () => {
  describe('Calculation Helpers', () => {
    it('computes collection percentage accurately without artificially capping above 100%', () => {
      expect(computeCollectionPercent(600000, 1000000)).toBe(60);
      expect(computeCollectionPercent(1250000, 1000000)).toBe(125); // prior-period receivables recovery
      expect(computeCollectionPercent(333333, 1000000)).toBe(33.33);
    });

    it('handles zero or negative net sales without division errors', () => {
      expect(computeCollectionPercent(50000, 0)).toBe(0);
      expect(computeCollectionPercent(50000, -10000)).toBe(0);
      expect(computeCollectionPercent(0, 0)).toBe(0);
    });

    it('computes available credit accurately (never negative)', () => {
      expect(computeAvailableCredit(500000, 200000)).toBe(300000);
      expect(computeAvailableCredit(500000, 650000)).toBe(0);
      expect(computeAvailableCredit(500000, -50000)).toBe(500000);
    });

    it('rounds money to 2 decimal places safely', () => {
      expect(roundMoney(123.456)).toBe(123.46);
      expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    });
  });

  describe('stripInternalEntityCode', () => {
    it('removes internal entity code prefixes while preserving clean names', () => {
      expect(stripInternalEntityCode('FG-000036 — Vilson 1000ML')).toBe('Vilson 1000ML');
      expect(stripInternalEntityCode('VEN-000001 — Al Nasar Fertilizer')).toBe('Al Nasar Fertilizer');
      expect(stripInternalEntityCode('CH-001 — Sultan Traders')).toBe('Sultan Traders');
      expect(stripInternalEntityCode('WH-001 — Faisalabad Warehouse')).toBe('Faisalabad Warehouse');
      expect(stripInternalEntityCode('EXP-0004 — Outward Freight Expense')).toBe('Outward Freight Expense');
      expect(stripInternalEntityCode('[FG-000036] Vilson 1000ML')).toBe('Vilson 1000ML');
      expect(stripInternalEntityCode('Sultan Traders (CH-001)')).toBe('Sultan Traders');
      expect(stripInternalEntityCode('Vilson 1000ML (FG-000036)')).toBe('Vilson 1000ML');
      expect(stripInternalEntityCode('FS-102 - Green Agro Center')).toBe('Green Agro Center');
      expect(stripInternalEntityCode('FA-005 — Punjab Seed House')).toBe('Punjab Seed House');
      expect(stripInternalEntityCode('Cash Payment from CH-001 — Sultan Traders')).toBe('Cash Payment from Sultan Traders');
      expect(stripInternalEntityCode('PR Allocation — Sultan Traders (CH-001)')).toBe('PR Allocation — Sultan Traders');
    });

    it('preserves functional business references (PR numbers, invoices, batches, schemes, pack sizes)', () => {
      expect(stripInternalEntityCode('PR-2026-0001 — Cash Collection')).toBe('PR-2026-0001 — Cash Collection');
      expect(stripInternalEntityCode('SI-2026-0142')).toBe('SI-2026-0142');
      expect(stripInternalEntityCode('Vilson 1000ML')).toBe('Vilson 1000ML');
      expect(stripInternalEntityCode('Star-70 Sulfer 70% (2kg)')).toBe('Star-70 Sulfer 70% (2kg)');
    });
  });

  describe('CollectionMetricsService.getDealerCollections', () => {
    const createService = (mocks: {
      ledgerEntries?: any[];
      provisionalReceipts?: any[];
      allocations?: any[];
      dealerPaymentReceipts?: any[];
    }) => {
      const ledgerEntries = mocks.ledgerEntries || [];
      const provisionalReceipts = mocks.provisionalReceipts || [];
      const dealerPaymentReceipts = mocks.dealerPaymentReceipts || [];

      const prismaMock: any = {
        dealerLedgerEntry: {
          findMany: jest.fn().mockImplementation((args: any) => {
            if (args?.where?.entryType === 'PR_REVERSAL') {
              const refIn = args.where.referenceId?.in || [];
              return Promise.resolve(
                ledgerEntries.filter((e) => e.entryType === 'PR_REVERSAL' && refIn.includes(e.referenceId)),
              );
            }
            return Promise.resolve(ledgerEntries);
          }),
        },
        provisionalReceipt: {
          findMany: jest.fn().mockImplementation((args: any) => {
            const ids = args?.where?.id?.in || [];
            return Promise.resolve(provisionalReceipts.filter((p) => ids.includes(p.id)));
          }),
        },
        provisionalReceiptAllocation: {
          findMany: jest.fn().mockResolvedValue(mocks.allocations || []),
        },
        dealerPaymentReceipt: {
          findMany: jest.fn().mockImplementation((args: any) => {
            const notIn = args?.where?.id?.notIn || [];
            return Promise.resolve(
              dealerPaymentReceipts.filter((r) => !notIn.includes(r.id) && !r._hasLedgerEntry),
            );
          }),
        },
      };
      return { service: new CollectionMetricsService(prismaMock), prismaMock };
    };

    it('counts posted PAYMENT_RECEIPT and eligible PR_ALLOCATION while subtracting PR expense lines', async () => {
      const { service } = createService({
        ledgerEntries: [
          {
            id: 'led-1',
            dealerId: 'dlr-1',
            companyId: 'co-1',
            entryType: 'PAYMENT_RECEIPT',
            dealerPaymentId: UUID_PAY_1,
            voucherNumber: 'DP-001',
            debit: 0,
            credit: 300000,
            entryDate: new Date('2026-05-01'),
            dealerPayment: { id: UUID_PAY_1, status: 'CONFIRMED', paymentType: 'CASH', receiptNumber: 'DP-001' },
          },
          {
            id: 'led-2',
            dealerId: 'dlr-1',
            companyId: 'co-1',
            entryType: 'PR_ALLOCATION',
            referenceId: UUID_PR_1,
            voucherNumber: 'PR-001',
            debit: 0,
            credit: 200000,
            entryDate: new Date('2026-05-02'),
          },
        ],
        provisionalReceipts: [
          {
            id: UUID_PR_1,
            prNumber: 'PR-001',
            status: 'POSTED',
            paymentMethod: 'CASH',
            totalAmount: 200000,
            products: [{ amount: 25000 }], // Expense line (query filters packSize='EXPENSE')
            allocations: [{ allocatedAmount: 200000 }],
          },
        ],
        dealerPaymentReceipts: [
          // Already reflected in led-1 -> MUST NOT double count!
          {
            id: UUID_PAY_1,
            companyId: 'co-1',
            dealerId: 'dlr-1',
            receiptNumber: 'DP-001',
            amount: 300000,
            status: 'CONFIRMED',
            paymentDate: new Date('2026-05-01'),
            _hasLedgerEntry: true,
          },
        ],
      });

      const result = await service.getDealerCollections({ companyId: 'co-1' });
      // 300,000 (cash payment) + (200,000 - 25,000 PR expense) = 475,000
      expect(result.totalCollection).toBe(475000);
      expect(result.byDealerId.get('dlr-1')).toBe(475000);
      expect(result.byLedgerEntryId.get('led-1')?.collectionAmount).toBe(300000);
      expect(result.byLedgerEntryId.get('led-2')?.collectionAmount).toBe(175000);
      expect(result.byLedgerEntryId.get('led-2')?.classification).toBe('PARTIAL_CASH_PR');
    });

    it('excludes expense-only PRs, OTHER paymentMethod PRs, and DRAFT/CANCELLED PRs from cash collections', async () => {
      const { service } = createService({
        ledgerEntries: [
          {
            id: 'led-exp',
            dealerId: 'dlr-1',
            companyId: 'co-1',
            entryType: 'PR_ALLOCATION',
            referenceId: UUID_PR_EXP,
            voucherNumber: 'PR-EXP-1',
            debit: 0,
            credit: 50000,
            entryDate: new Date('2026-05-03'),
          },
          {
            id: 'led-other',
            dealerId: 'dlr-1',
            companyId: 'co-1',
            entryType: 'PR_ALLOCATION',
            referenceId: UUID_PR_OTHER,
            voucherNumber: 'PR-OTH-1',
            debit: 0,
            credit: 80000,
            entryDate: new Date('2026-05-04'),
          },
          {
            id: 'led-draft',
            dealerId: 'dlr-1',
            companyId: 'co-1',
            entryType: 'PR_ALLOCATION',
            referenceId: UUID_PR_DRAFT,
            voucherNumber: 'PR-DRF-1',
            debit: 0,
            credit: 40000,
            entryDate: new Date('2026-05-05'),
          },
        ],
        provisionalReceipts: [
          {
            id: UUID_PR_EXP,
            prNumber: 'PR-EXP-1',
            status: 'POSTED',
            paymentMethod: 'CASH',
            totalAmount: 50000,
            products: [{ amount: 50000 }],
            allocations: [{ allocatedAmount: 50000 }],
          },
          {
            id: UUID_PR_OTHER,
            prNumber: 'PR-OTH-1',
            status: 'POSTED',
            paymentMethod: 'OTHER',
            totalAmount: 80000,
            products: [],
            allocations: [{ allocatedAmount: 80000 }],
          },
          {
            id: UUID_PR_DRAFT,
            prNumber: 'PR-DRF-1',
            status: 'DRAFT',
            paymentMethod: 'CASH',
            totalAmount: 40000,
            products: [],
            allocations: [{ allocatedAmount: 40000 }],
          },
        ],
      });

      const result = await service.getDealerCollections({ companyId: 'co-1' });
      expect(result.totalCollection).toBe(0);
      expect(result.byLedgerEntryId.get('led-exp')?.classification).toBe('EXPENSE_ONLY_PR');
      expect(result.byLedgerEntryId.get('led-other')?.classification).toBe('ADJUSTMENT_PR');
      expect(result.byLedgerEntryId.get('led-draft')?.classification).toBe('REVERSED');
    });

    it('neutralizes reversed PRs and reversed payments cleanly without double-subtracting', async () => {
      const { service } = createService({
        ledgerEntries: [
          {
            id: 'led-pr',
            dealerId: 'dlr-2',
            companyId: 'co-1',
            entryType: 'PR_ALLOCATION',
            referenceId: UUID_PR_REV,
            voucherNumber: 'PR-REV-1',
            debit: 0,
            credit: 100000,
            entryDate: new Date('2026-05-01'),
          },
          {
            id: 'led-pr-rev',
            dealerId: 'dlr-2',
            companyId: 'co-1',
            entryType: 'PR_REVERSAL',
            referenceId: UUID_PR_REV,
            voucherNumber: 'PR-REV-1',
            debit: 100000,
            credit: 0,
            entryDate: new Date('2026-05-02'),
          },
          {
            id: 'led-pay',
            dealerId: 'dlr-2',
            companyId: 'co-1',
            entryType: 'PAYMENT_RECEIPT',
            dealerPaymentId: UUID_PAY_2,
            voucherNumber: 'DP-002',
            debit: 0,
            credit: 60000,
            entryDate: new Date('2026-05-03'),
            dealerPayment: { id: UUID_PAY_2, status: 'CONFIRMED', paymentType: 'BANK_TRANSFER' },
          },
          {
            id: 'led-pay-rev',
            dealerId: 'dlr-2',
            companyId: 'co-1',
            entryType: 'PAYMENT_REVERSAL',
            dealerPaymentId: UUID_PAY_2,
            voucherNumber: 'DP-002-REV',
            debit: 60000,
            credit: 0,
            entryDate: new Date('2026-05-04'),
          },
        ],
        provisionalReceipts: [
          {
            id: UUID_PR_REV,
            prNumber: 'PR-REV-1',
            status: 'REVERSED',
            paymentMethod: 'BANK_TRANSFER',
            totalAmount: 100000,
            products: [],
            allocations: [],
          },
        ],
      });

      const result = await service.getDealerCollections({ companyId: 'co-1' });
      expect(result.totalCollection).toBe(0);
      expect(result.byDealerId.get('dlr-2')).toBe(0);
    });

    it('includes orphan historical CONFIRMED DealerPaymentReceipts without double-counting ledger-linked receipts', async () => {
      const { service } = createService({
        ledgerEntries: [
          {
            id: 'led-linked',
            dealerId: 'dlr-3',
            companyId: 'co-1',
            entryType: 'PAYMENT_RECEIPT',
            dealerPaymentId: UUID_PAY_1,
            voucherNumber: 'DP-100',
            debit: 0,
            credit: 100000,
            entryDate: new Date('2026-04-01'),
            dealerPayment: { id: UUID_PAY_1, status: 'CONFIRMED', paymentType: 'CASH' },
          },
        ],
        dealerPaymentReceipts: [
          {
            id: UUID_PAY_1,
            companyId: 'co-1',
            dealerId: 'dlr-3',
            receiptNumber: 'DP-100',
            amount: 100000,
            status: 'CONFIRMED',
            paymentDate: new Date('2026-04-01'),
            _hasLedgerEntry: true,
          },
          {
            id: UUID_PAY_ORPHAN,
            companyId: 'co-1',
            dealerId: 'dlr-3',
            receiptNumber: 'DP-OLD-001',
            amount: 45000,
            status: 'CONFIRMED',
            paymentDate: new Date('2026-03-15'),
            _hasLedgerEntry: false,
          },
        ],
      });

      const result = await service.getDealerCollections({ companyId: 'co-1' });
      expect(result.totalCollection).toBe(145000);
      expect(result.byDealerId.get('dlr-3')).toBe(145000);
    });
  });
});
