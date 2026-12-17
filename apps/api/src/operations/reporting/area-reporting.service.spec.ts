import {
  AreaReportingService,
  computeFifoAgingBuckets,
  detectMissingPrNumbers,
  resolveFinancialYearRange,
} from './area-reporting.service';
import { AREA_REPORT_CATALOG } from './area-reporting.types';
import { CollectionMetricsService } from '../ledger/collection-metrics.service';

describe('AreaReportingService — 38-Report Geographical Reconciliation Suite', () => {
  const adminUser: any = {
    id: 'user-admin',
    organizationId: 'org-1',
    companyId: 'comp-agv',
    roles: ['ROLE_ADMIN'],
    permissions: ['accounting:view', 'company:cross_company_view'],
    isSuperAdmin: true,
  };

  const territoryOfficerUser: any = {
    id: 'user-so-1',
    organizationId: 'org-1',
    companyId: 'comp-agv',
    roles: ['ROLE_SALES_OFFICER'],
    permissions: ['sales:view'],
    isSuperAdmin: false,
  };

  // Representative multi-tier dataset:
  // 1 Region (Faisalabad) -> 2 Zones (Zone A, Zone B) -> 2 Territories (T1, T2) -> 3 Dealers (D1, D2 in T1; D3 in T2)
  // Officer SO-1 is assigned to BOTH T1 and T2 (tests multi-assignment zero double-counting!)
  const mockDealers = [
    {
      id: 'd-1',
      companyId: 'comp-agv',
      code: 'FS-001',
      name: 'Hafiz Traders',
      businessName: 'Hafiz Agro',
      phone: '0300-1111111',
      city: 'Faisalabad',
      address: 'Grain Market',
      status: 'ACTIVE',
      creditLimit: 500000,
      currentBalance: 150000,
      territoryId: 't-1',
      assignedFieldOfficerId: 'user-so-1',
      assignedOfficer: { id: 'user-so-1', firstName: 'Tariq', lastName: 'Imran' },
      officerAssignments: [{ userId: 'user-so-1' }],
      territory: {
        id: 't-1',
        name: 'Jaranwala',
        zoneId: 'z-1',
        managerId: 'user-so-1',
        salesOfficer: { id: 'user-so-1', firstName: 'Tariq', lastName: 'Imran' },
        zone: {
          id: 'z-1',
          name: 'Faisalabad East',
          regionId: 'r-1',
          region: { id: 'r-1', name: 'Faisalabad Region' },
        },
      },
    },
    {
      id: 'd-2',
      companyId: 'comp-agv',
      code: 'FS-002',
      name: 'Sultan Traders',
      businessName: 'Sultan Agri',
      phone: '0300-2222222',
      city: 'Faisalabad',
      address: 'Sammundri Road',
      status: 'ACTIVE',
      creditLimit: 300000,
      currentBalance: 200000,
      territoryId: 't-1',
      assignedFieldOfficerId: 'user-so-1',
      assignedOfficer: { id: 'user-so-1', firstName: 'Tariq', lastName: 'Imran' },
      officerAssignments: [{ userId: 'user-so-1' }],
      territory: {
        id: 't-1',
        name: 'Jaranwala',
        zoneId: 'z-1',
        managerId: 'user-so-1',
        salesOfficer: { id: 'user-so-1', firstName: 'Tariq', lastName: 'Imran' },
        zone: {
          id: 'z-1',
          name: 'Faisalabad East',
          regionId: 'r-1',
          region: { id: 'r-1', name: 'Faisalabad Region' },
        },
      },
    },
    {
      id: 'd-3',
      companyId: 'comp-agv',
      code: 'CH-001',
      name: 'Al-Hasnain Traders',
      businessName: 'Al-Hasnain',
      phone: '0300-3333333',
      city: 'Chiniot',
      address: 'Adda Kalowal',
      status: 'ACTIVE',
      creditLimit: 400000,
      currentBalance: 100000,
      territoryId: 't-2',
      assignedFieldOfficerId: 'user-so-1',
      assignedOfficer: { id: 'user-so-1', firstName: 'Tariq', lastName: 'Imran' },
      officerAssignments: [{ userId: 'user-so-1' }],
      territory: {
        id: 't-2',
        name: 'Chiniot',
        zoneId: 'z-2',
        managerId: 'user-so-1',
        salesOfficer: { id: 'user-so-1', firstName: 'Tariq', lastName: 'Imran' },
        zone: {
          id: 'z-2',
          name: 'Chiniot Zone',
          regionId: 'r-1',
          region: { id: 'r-1', name: 'Faisalabad Region' },
        },
      },
    },
  ];

  const mockInvoices = [
    {
      id: 'inv-1',
      companyId: 'comp-agv',
      invoiceNumber: 'SI-0001',
      dealerId: 'd-1',
      warehouseId: 'wh-1',
      invoiceDate: new Date('2026-10-01T00:00:00Z'),
      postingStatus: 'POSTED',
      financialPostingStatus: 'POSTED',
      inventoryPostingStatus: 'POSTED',
      grossAmount: 300000,
      discountAmount: 30000,
      netAmount: 270000,
      pricingPhase: 'CASH',
      commercialCondition: 'CA',
      notes: null,
      batchNumber: 'B-01',
      warehouse: { id: 'wh-1', name: 'Faisalabad Main WH' },
      salesOrder: {
        scheme: { id: 'sc-ca', code: 'CA', shortCode: 'CA', name: 'Cash 10%', schemeType: 'CASH', discountPct: 10 },
        items: [{ finishedProductId: 'fp-1', baseRate: 1000, discountAmount: 30000, scheme: { shortCode: 'CA', code: 'CA' } }],
      },
      items: [
        {
          id: 'inv-it-1',
          finishedProductId: 'fp-1',
          productName: 'Vilson 1000ML',
          packing: '1000ML',
          batchNumber: 'B-01',
          quantity: 300,
          rate: 1000,
          grossAmount: 300000,
          discountAmount: 30000,
          netAmount: 270000,
          finishedProduct: { id: 'fp-1', productName: 'Vilson 1000ML', mType: 'Herbicides', packSize: { name: '1000ML' }, category: { name: 'Herbicides' } },
          batch: { batchNumber: 'B-01' },
        },
      ],
    },
    {
      id: 'inv-2',
      companyId: 'comp-agv',
      invoiceNumber: 'SI-0002',
      dealerId: 'd-2',
      warehouseId: 'wh-1',
      invoiceDate: new Date('2026-11-15T00:00:00Z'),
      postingStatus: 'POSTED',
      financialPostingStatus: 'POSTED',
      inventoryPostingStatus: 'POSTED',
      grossAmount: 200000,
      discountAmount: 0,
      netAmount: 200000,
      pricingPhase: 'SEASONAL',
      commercialCondition: 'SR',
      notes: null,
      batchNumber: 'B-02',
      warehouse: { id: 'wh-1', name: 'Faisalabad Main WH' },
      salesOrder: {
        scheme: { id: 'sc-sr', code: 'SR', shortCode: 'SR', name: 'Seasonal', schemeType: 'SEASONAL', discountPct: 0 },
        items: [{ finishedProductId: 'fp-2', baseRate: 2000, discountAmount: 0, scheme: { shortCode: 'SR', code: 'SR' } }],
      },
      items: [
        {
          id: 'inv-it-2',
          finishedProductId: 'fp-2',
          productName: 'Sulphur 80WG',
          packing: '1kg',
          batchNumber: 'B-02',
          quantity: 100,
          rate: 2000,
          grossAmount: 200000,
          discountAmount: 0,
          netAmount: 200000,
          finishedProduct: { id: 'fp-2', productName: 'Sulphur 80WG', mType: 'Fungicides', packSize: { name: '1kg' }, category: { name: 'Fungicides' } },
          batch: { batchNumber: 'B-02' },
        },
      ],
    },
    {
      id: 'inv-3',
      companyId: 'comp-agv',
      invoiceNumber: 'SI-0003',
      dealerId: 'd-3',
      warehouseId: 'wh-2',
      invoiceDate: new Date('2026-12-05T00:00:00Z'),
      postingStatus: 'POSTED',
      financialPostingStatus: 'POSTED',
      inventoryPostingStatus: 'POSTED',
      grossAmount: 150000,
      discountAmount: 0,
      netAmount: 150000,
      pricingPhase: 'CASH',
      commercialCondition: 'CA',
      notes: null,
      batchNumber: 'B-03',
      warehouse: { id: 'wh-2', name: 'Chiniot Depot' },
      salesOrder: {
        scheme: { id: 'sc-ca', code: 'CA', shortCode: 'CA', name: 'Cash 10%', schemeType: 'CASH', discountPct: 0 },
        items: [{ finishedProductId: 'fp-1', baseRate: 1000, discountAmount: 0, scheme: { shortCode: 'CA', code: 'CA' } }],
      },
      items: [
        {
          id: 'inv-it-3',
          finishedProductId: 'fp-1',
          productName: 'Vilson 1000ML',
          packing: '1000ML',
          batchNumber: 'B-03',
          quantity: 150,
          rate: 1000,
          grossAmount: 150000,
          discountAmount: 0,
          netAmount: 150000,
          finishedProduct: { id: 'fp-1', productName: 'Vilson 1000ML', mType: 'Herbicides', packSize: { name: '1000ML' }, category: { name: 'Herbicides' } },
          batch: { batchNumber: 'B-03' },
        },
      ],
    },
  ];

  const mockReturns = [
    {
      id: 'ret-1',
      companyId: 'comp-agv',
      voucherNumber: 'SRET-001',
      dealerId: 'd-1',
      warehouseId: 'wh-1',
      returnDate: new Date('2026-10-10T00:00:00Z'),
      postingStatus: 'POSTED',
      financialPostingStatus: 'POSTED',
      netAmount: 20000,
      reason: 'Damaged packs | Return Commission: 10% (-PKR 2,222.22)',
      warehouse: { id: 'wh-1', name: 'Faisalabad Main WH' },
      salesInvoice: { id: 'inv-1', invoiceNumber: 'SI-0001', salesOrder: { scheme: { shortCode: 'CA', code: 'CA' } } },
      items: [
        {
          id: 'ret-it-1',
          finishedProductId: 'fp-1',
          productName: 'Vilson 1000ML',
          quantity: 20,
          rate: 1000,
          netAmount: 20000,
          finishedProduct: { id: 'fp-1', productName: 'Vilson 1000ML', mType: 'Herbicides', packSize: { name: '1000ML' }, category: { name: 'Herbicides' } },
        },
      ],
    },
  ];

  const mockLedgerEntries = [
    { id: 'le-1', dealerId: 'd-1', entryType: 'SALE_INVOICE', voucherNumber: 'SI-0001', debit: 270000, credit: 0, runningBalance: 270000, entryDate: new Date('2026-10-01T00:00:00Z'), createdAt: new Date('2026-10-01T00:00:00Z'), salesInvoiceId: 'inv-1' },
    { id: 'le-2', dealerId: 'd-1', entryType: 'SALES_RETURN', voucherNumber: 'SRET-001', debit: 0, credit: 20000, runningBalance: 250000, entryDate: new Date('2026-10-10T00:00:00Z'), createdAt: new Date('2026-10-10T00:00:00Z'), salesReturnId: 'ret-1' },
    { id: 'le-3', dealerId: 'd-1', entryType: 'PR_ALLOCATION', voucherNumber: 'PR-0001', debit: 0, credit: 100000, runningBalance: 150000, entryDate: new Date('2026-10-20T00:00:00Z'), createdAt: new Date('2026-10-20T00:00:00Z'), provisionalReceiptAllocationId: 'alloc-1' },
    { id: 'le-4', dealerId: 'd-2', entryType: 'SALE_INVOICE', voucherNumber: 'SI-0002', debit: 200000, credit: 0, runningBalance: 200000, entryDate: new Date('2026-11-15T00:00:00Z'), createdAt: new Date('2026-11-15T00:00:00Z'), salesInvoiceId: 'inv-2' },
    { id: 'le-5', dealerId: 'd-3', entryType: 'SALE_INVOICE', voucherNumber: 'SI-0003', debit: 150000, credit: 0, runningBalance: 150000, entryDate: new Date('2026-12-05T00:00:00Z'), createdAt: new Date('2026-12-05T00:00:00Z'), salesInvoiceId: 'inv-3' },
    { id: 'le-6', dealerId: 'd-3', entryType: 'PAYMENT_RECEIPT', voucherNumber: 'DRCPT-01', debit: 0, credit: 50000, runningBalance: 100000, entryDate: new Date('2026-12-10T00:00:00Z'), createdAt: new Date('2026-12-10T00:00:00Z'), dealerPaymentId: 'pay-1' },
  ];

  const createService = () => {
    const prismaMock: any = {
      company: { findUnique: jest.fn().mockResolvedValue({ id: 'comp-agv', name: 'Agriventure Pakistan' }) },
      dealer: {
        findMany: jest.fn().mockImplementation((args: any) => {
          // Honour the officer-direct-assignment filter used by Geo-RBAC scope resolution
          const officerId = args?.where?.assignedFieldOfficerId;
          if (officerId) {
            return Promise.resolve(mockDealers.filter((d: any) => d.assignedFieldOfficerId === officerId));
          }
          return Promise.resolve(mockDealers);
        }),
      },
      dealerLedgerEntry: {
        findMany: jest.fn().mockImplementation((args: any) => {
          const ids = args?.where?.dealerId?.in as string[] | undefined;
          return Promise.resolve(ids ? mockLedgerEntries.filter((e) => ids.includes(e.dealerId)) : mockLedgerEntries);
        }),
      },
      salesInvoice: {
        findMany: jest.fn().mockImplementation((args: any) => {
          const ids = args?.where?.dealerId?.in as string[] | undefined;
          return Promise.resolve(ids ? mockInvoices.filter((i) => ids.includes(i.dealerId)) : mockInvoices);
        }),
      },
      salesReturn: {
        findMany: jest.fn().mockImplementation((args: any) => {
          const ids = args?.where?.dealerId?.in as string[] | undefined;
          return Promise.resolve(ids ? mockReturns.filter((r) => ids.includes(r.dealerId)) : mockReturns);
        }),
      },
      salesOrder: { findMany: jest.fn().mockResolvedValue([]) },
      salesOrderItem: { findMany: jest.fn().mockResolvedValue([]) },
      provisionalReceipt: { findMany: jest.fn().mockResolvedValue([]) },
      pricingScheme: { findMany: jest.fn().mockResolvedValue([]) },
      vendor: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'v-1', name: 'Al Nasar Chemical', vendorType: 'RAW_MATERIAL', city: 'Lahore', status: 'APPROVED' },
        ]),
      },
      vendorLedgerEntry: {
        findMany: jest.fn().mockResolvedValue([
          { vendorId: 'v-1', debit: 100000, credit: 350000, entryDate: new Date('2026-11-01T00:00:00Z') },
        ]),
      },
      region: { findMany: jest.fn().mockResolvedValue([]) },
      zone: { findMany: jest.fn().mockResolvedValue([]) },
      territory: { findMany: jest.fn().mockResolvedValue([{ id: 't-1', zoneId: 'z-1', zone: { regionId: 'r-1' } }]) },
      userMarketAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      salesOfficerDealerAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };

    const collectionMetricsMock = {
      getDealerCollections: jest.fn().mockImplementation(async (params: any) => {
        const allowed = new Set<string>(params.dealerIds || ['d-1', 'd-2', 'd-3']);
        const byDealerId = new Map<string, number>();
        const byLedgerEntryId = new Map<string, any>();
        let total = 0;
        if (allowed.has('d-1')) {
          byDealerId.set('d-1', 100000);
          byLedgerEntryId.set('le-3', { collectionAmount: 100000, isCollection: true, classification: 'COLLECTION' });
          total += 100000;
        }
        if (allowed.has('d-3')) {
          byDealerId.set('d-3', 50000);
          byLedgerEntryId.set('le-6', { collectionAmount: 50000, isCollection: true, classification: 'COLLECTION' });
          total += 50000;
        }
        return { totalCollection: total, byDealerId, byLedgerEntryId, events: [] };
      }),
    } as unknown as CollectionMetricsService;

    return new AreaReportingService(prismaMock, collectionMetricsMock);
  };

  it('registers all 38 requested reports across 4 menus (6 Collection, 15 Sales, 14 Ledgers, 3 Others)', () => {
    const svc = createService();
    const catalog = svc.getCatalog();
    expect(catalog.totalReports).toBe(38);
    expect(catalog.categories.COLLECTION).toHaveLength(6);
    expect(catalog.categories.SALES).toHaveLength(15);
    expect(catalog.categories.LEDGERS).toHaveLength(14);
    expect(catalog.categories.OTHERS).toHaveLength(3);
    expect(AREA_REPORT_CATALOG.length).toBe(38);
  });

  it('detects missing sequential PR gaps while distinguishing reversed/cancelled PR numbers', () => {
    const res = detectMissingPrNumbers([
      { prNumber: 'PR-0001', status: 'POSTED' },
      { prNumber: 'PR-0002', status: 'REVERSED' },
      { prNumber: 'PR-0004', status: 'POSTED' },
      { prNumber: 'PR-0005', status: 'CANCELLED' },
      { prNumber: 'PR-0007', status: 'POSTED' },
    ]);
    expect(res).toHaveLength(1);
    expect(res[0]!.series).toBe('PR-');
    expect(res[0]!.issuedCount).toBe(3);
    expect(res[0]!.cancelledOrReversedCount).toBe(2);
    expect(res[0]!.missingCount).toBe(2);
    expect(res[0]!.missingNumbers).toEqual(['PR-0003', 'PR-0006']);
    expect(res[0]!.cancelledNumbers).toEqual(['PR-0002', 'PR-0005']);
  });

  it('computes exact FIFO AR aging buckets reconciling strictly with total outstanding balance', () => {
    const asOf = new Date('2026-12-17T00:00:00Z');
    const aging = computeFifoAgingBuckets({
      totalOutstanding: 260000,
      asOfDate: asOf,
      bucketEdges: [30, 60, 90, 120],
      invoices: [
        { invoiceDate: new Date('2026-12-10T00:00:00Z'), netAmount: 100000 }, // 7 days -> 1-30
        { invoiceDate: new Date('2026-10-25T00:00:00Z'), netAmount: 80000 },  // 53 days -> 31-60
        { invoiceDate: new Date('2026-08-01T00:00:00Z'), netAmount: 50000 },  // 138 days -> >120
      ],
    });
    expect(aging.b1_30).toBe(100000);
    expect(aging.b31_60).toBe(80000);
    // Remaining 80,000 = 50,000 from 138d invoice + 30,000 older opening balance -> 80,000 in >120
    expect(aging.over120).toBe(80000);
    expect(aging.totalOutstanding).toBe(260000);
    expect(
      aging.current + aging.b1_30 + aging.b31_60 + aging.b61_90 + aging.b91_120 + aging.over120,
    ).toBe(260000);
  });

  it('resolves Pakistani Financial Year range (1 July – 30 June)', () => {
    const fy = resolveFinancialYearRange('2026-27');
    expect(fy).not.toBeNull();
    expect(fy!.start.toISOString().slice(0, 10)).toBe('2026-07-01');
    expect(fy!.end.toISOString().slice(0, 10)).toBe('2027-06-30');
  });

  it('reconciles Region === Sum(Zones) === Sum(Territories) === Sum(Dealers) with zero double-counting for multi-territory officer', async () => {
    const svc = createService();

    // 1. Region level
    const regRep = await svc.runReport(adminUser, 'comp-agv', 'SALES_SUMMARY_AREAWISE', {});
    expect(regRep.rows).toHaveLength(1);
    expect(regRep.totals.netSales).toBe(600000); // (270k - 20k) + 200k + 150k = 600,000

    // 2. Zone level inside Region r-1
    const zoneRep = await svc.runReport(adminUser, 'comp-agv', 'SALES_SUMMARY_AREAWISE', { regionIds: ['r-1'] });
    expect(zoneRep.rows).toHaveLength(2);
    const sumZones = zoneRep.rows.reduce((s, r) => s + Number(r.cells.netSales), 0);
    expect(sumZones).toBe(600000);

    // 3. Territory level inside Zone z-1 + Zone z-2
    const tZ1 = await svc.runReport(adminUser, 'comp-agv', 'SALES_SUMMARY_AREAWISE', { zoneIds: ['z-1'] });
    const tZ2 = await svc.runReport(adminUser, 'comp-agv', 'SALES_SUMMARY_AREAWISE', { zoneIds: ['z-2'] });
    expect(tZ1.totals.netSales + tZ2.totals.netSales).toBe(600000);

    // 4. Partywise, Productwise, and Schemewise Sales ALL reconcile identically to 600,000!
    const [partyRep, prodRep, schemeRep] = await Promise.all([
      svc.runReport(adminUser, 'comp-agv', 'SALES_PARTYWISE', {}),
      svc.runReport(adminUser, 'comp-agv', 'SALES_PRODUCTWISE', {}),
      svc.runReport(adminUser, 'comp-agv', 'SALES_SCHEMEWISE', {}),
    ]);
    expect(partyRep.totals.netSales).toBe(600000);
    expect(prodRep.totals.netSales).toBe(600000);
    expect(schemeRep.totals.netSales).toBe(600000);
  });

  it('reconciles Area Accounts Dashboard 16 KPIs, Schemewise Recovery (zero double counting), and Separate Party Ledgers', async () => {
    const svc = createService();

    const dash = await svc.getAreaDashboard(adminUser, 'comp-agv', {});
    expect(dash.kpis).toHaveLength(16);
    const kpiMap = new Map(dash.kpis.map((k) => [k.key, k.value]));
    expect(kpiMap.get('netSales')).toBe(600000);
    expect(kpiMap.get('actualCollection')).toBe(150000);
    expect(kpiMap.get('closingBalance')).toBe(450000);
    expect(kpiMap.get('recoveryPercent')).toBe(25);

    const schemeRec = await svc.runReport(adminUser, 'comp-agv', 'LEDGER_SCHEMEWISE_RECOVERY', {});
    expect(schemeRec.totals.collection).toBe(150000); // Exact total collection, zero duplication
    expect(schemeRec.totals.netSales).toBe(600000);

    const sepLedgers = await svc.runReport(adminUser, 'comp-agv', 'LEDGER_PARTY_SIMPLE_SEPARATE', {});
    expect(sepLedgers.separatePagesPdf).toBe(true);
    expect(sepLedgers.separateSections).toHaveLength(3);
    expect(sepLedgers.totals.closingBalance).toBe(450000);
  });

  it('enforces Geo-RBAC isolation for Territory Officer and keeps Accounts Payable strictly company-level', async () => {
    const svc = createService();

    // Territory Manager of t-1 only (no direct dealer assignments) must NOT see d-3 in t-2
    const territoryManagerUser: any = { ...territoryOfficerUser, id: 'user-tm-1', roles: ['ROLE_TERRITORY_MANAGER'] };
    const restricted = await svc.runReport(territoryManagerUser, 'comp-agv', 'OTHER_DEALERS_LIST', {});
    expect(restricted.rows.map((r) => r.id).sort()).toEqual(['d-1', 'd-2']);

    // Directly-assigned multi-territory Sales Officer sees exactly their own dealers (no duplicates)
    const officerView = await svc.runReport(territoryOfficerUser, 'comp-agv', 'OTHER_DEALERS_LIST', {});
    expect(officerView.rows.map((r) => r.id).sort()).toEqual(['d-1', 'd-2', 'd-3']);

    // Accounts Payable remains company-level with explicit note
    const ap = await svc.runReport(adminUser, 'comp-agv', 'LEDGER_ACCOUNTS_PAYABLE', { regionIds: ['r-1'] });
    expect(ap.totals.payableBalance).toBe(250000);
    expect(ap.notes?.[0]).toMatch(/Company-Level Report/i);
  });
});
