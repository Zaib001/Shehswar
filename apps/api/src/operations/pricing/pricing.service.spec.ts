/**
 * SHEHSWAR ONE360 - Pricing Service Unit Tests
 *
 * Verifies:
 *  - Adding a single finished product (or updating its pricing) anytime to any Rate List
 *  - Syncing all missing active products into a Rate List when input is empty
 *  - Adding a single finished product directly to any Pricing Scheme
 *    (reusing existing linked Rate List or auto-creating & linking one cleanly)
 */
import { PricingService } from './pricing.service';
import { AuthUser } from '@shehswar/types';

describe('PricingService — Single Product Addition to Rate Lists & Schemes', () => {
  let service: PricingService;
  let mockPrisma: any;

  const actor: AuthUser = {
    id: 'user-admin',
    email: 'admin@shehswar.com',
    firstName: 'System',
    lastName: 'Admin',
    isActive: true,
    isSuperAdmin: true,
    organizationId: 'org-1',
    companyId: 'comp-1',
    roles: ['ROLE_SUPER_ADMIN'],
    permissions: [],
    context: { organizationId: 'org-1', companyId: 'comp-1' },
  };

  beforeEach(() => {
    mockPrisma = {
      company: {
        findUnique: jest.fn().mockResolvedValue({ id: 'comp-1', isParent: true, parentCompanyId: null }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      rateList: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      rateListVersion: {
        findFirst: jest.fn(),
        create: jest.fn(),
      },
      rateListItem: {
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        update: jest.fn().mockResolvedValue({}),
      },
      finishedProduct: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
      },
      dealer: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
      },
      pricingAuthorityLimit: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([]),
      },
      pricingScheme: {
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(async (cb: any) => cb(mockPrisma)),
    };

    service = new PricingService(mockPrisma);
  });

  it('adds a single new product with explicit pricing into an existing Rate List', async () => {
    const rateListRecord = {
      id: 'rl-1',
      code: 'RL-2026',
      name: 'Seasonal Rate List',
      companyId: 'comp-1',
      organizationId: 'org-1',
      scheme: { schemeTypeCode: 'SR', defaultDiscountPct: 10 },
      versions: [
        {
          id: 'ver-1',
          versionNumber: 1,
          status: 'ACTIVE',
          items: [{ id: 'item-existing', finishedProductId: 'fp-old', baseRate: 1000, schemeRate: 900 }],
        },
      ],
    };

    mockPrisma.rateList.findFirst
      .mockResolvedValueOnce(rateListRecord)
      .mockResolvedValueOnce(rateListRecord);

    mockPrisma.finishedProduct.findMany.mockResolvedValueOnce([
      {
        id: 'fp-new',
        productName: 'Ultra Fertilizer 50KG',
        defaultSellingPrice: 2500,
        standardCost: 1800,
        packSizeId: 'ps-1',
        packingUnit: 'BAG',
        salesUom: { code: 'BAG' },
      },
    ]);

    const res = await service.addNewProductsToRateList(
      'rl-1',
      {
        finishedProductId: 'fp-new',
        baseRate: 2600,
        discountPercent: 10,
        schemeRate: 2340,
      },
      actor,
      'comp-1',
    );

    expect(mockPrisma.rateListItem.createMany).toHaveBeenCalledTimes(1);
    const createdData = mockPrisma.rateListItem.createMany.mock.calls[0][0].data;
    expect(createdData).toHaveLength(1);
    expect(createdData[0]).toMatchObject({
      rateListVersionId: 'ver-1',
      finishedProductId: 'fp-new',
      baseRate: 2600,
      discountPercent: 10,
      schemeRate: 2340,
      rateType: 'DISCOUNT',
      isActive: true,
    });
    expect(res.addedCount).toBe(1);
    expect(res.updatedCount).toBe(0);
  });

  it('updates an existing product in a Rate List when explicitly re-added with updated price', async () => {
    const rateListRecord = {
      id: 'rl-1',
      code: 'RL-2026',
      name: 'Seasonal Rate List',
      companyId: 'comp-1',
      organizationId: 'org-1',
      scheme: { schemeTypeCode: 'CA', cashDiscountPct: 15 },
      versions: [
        {
          id: 'ver-1',
          versionNumber: 1,
          status: 'ACTIVE',
          items: [{ id: 'item-existing', finishedProductId: 'fp-1', baseRate: 1000, schemeRate: 850 }],
        },
      ],
    };

    mockPrisma.rateList.findFirst
      .mockResolvedValueOnce(rateListRecord)
      .mockResolvedValueOnce(rateListRecord);

    mockPrisma.finishedProduct.findMany.mockResolvedValueOnce([
      {
        id: 'fp-1',
        productName: 'Existing Product',
        defaultSellingPrice: 1200,
        packSizeId: 'ps-1',
        packingUnit: 'BAG',
        salesUom: { code: 'BAG' },
      },
    ]);

    const res = await service.addNewProductsToRateList(
      'rl-1',
      {
        finishedProductId: 'fp-1',
        baseRate: 1500,
        discountPercent: 20,
        schemeRate: 1200,
        updateExisting: true,
      },
      actor,
      'comp-1',
    );

    expect(mockPrisma.rateListItem.update).toHaveBeenCalledWith({
      where: { id: 'item-existing' },
      data: expect.objectContaining({
        baseRate: 1500,
        discountPercent: 20,
        schemeRate: 1200,
        isActive: true,
      }),
    });
    expect(mockPrisma.rateListItem.createMany).not.toHaveBeenCalled();
    expect(res.updatedCount).toBe(1);
    expect(res.addedCount).toBe(0);
  });

  it('syncs all missing active company products when Sync All ({}) is invoked', async () => {
    const rateListRecord = {
      id: 'rl-1',
      code: 'RL-2026',
      name: 'Seasonal Rate List',
      companyId: 'comp-1',
      organizationId: 'org-1',
      scheme: null,
      versions: [
        {
          id: 'ver-1',
          versionNumber: 1,
          status: 'ACTIVE',
          items: [{ id: 'item-1', finishedProductId: 'fp-1', baseRate: 1000, schemeRate: 1000 }],
        },
      ],
    };

    mockPrisma.rateList.findFirst
      .mockResolvedValueOnce(rateListRecord)
      .mockResolvedValueOnce(rateListRecord);

    // 1st finishedProduct.findMany = discover active products for comp-1
    // 2nd finishedProduct.findMany = load full metadata for fp-2
    mockPrisma.finishedProduct.findMany
      .mockResolvedValueOnce([{ id: 'fp-1' }, { id: 'fp-2' }])
      .mockResolvedValueOnce([
        {
          id: 'fp-2',
          productName: 'Missing New SKU',
          defaultSellingPrice: 3000,
          packSizeId: null,
          packingUnit: 'BAG',
          salesUom: null,
        },
      ]);

    const res = await service.addNewProductsToRateList('rl-1', {}, actor, 'comp-1');

    expect(mockPrisma.rateListItem.createMany).toHaveBeenCalledTimes(1);
    expect(res.addedCount).toBe(1);
  });

  it('adds a single product directly to any Scheme even when no Rate List exists yet (auto-creates linked Rate List)', async () => {
    mockPrisma.pricingScheme.findFirst.mockResolvedValueOnce({
      id: 'sch-1',
      organizationId: 'org-1',
      companyId: 'comp-1',
      code: 'EID-2026',
      shortCode: 'EID26',
      name: 'Eid Bonanza',
      schemeTypeCode: 'SR',
      discountPct: 5,
      invoiceStartDate: new Date('2026-01-01'),
      invoiceEndDate: null,
    });

    // No existing linked rate list yet; second findFirst checks code collision
    mockPrisma.rateList.findMany.mockResolvedValueOnce([]);
    const createdRl = {
      id: 'rl-auto-1',
      organizationId: 'org-1',
      companyId: 'comp-1',
      code: 'RL-EID26',
      name: 'Eid Bonanza — Rate List',
      schemeId: 'sch-1',
      scheme: { schemeTypeCode: 'SR', discountPct: 5 },
      versions: [{ id: 'ver-auto-1', versionNumber: 1, status: 'ACTIVE', items: [] }],
    };
    mockPrisma.rateList.findFirst
      .mockResolvedValueOnce(null) // collision check
      .mockResolvedValueOnce(createdRl) // addNewProductsToRateList fetch
      .mockResolvedValueOnce(createdRl); // getRateListById

    mockPrisma.rateList.create.mockResolvedValueOnce(createdRl);
    mockPrisma.rateListVersion.create.mockResolvedValueOnce({ id: 'ver-auto-1', status: 'ACTIVE' });
    mockPrisma.finishedProduct.findMany.mockResolvedValueOnce([
      {
        id: 'fp-99',
        productName: 'Special Crop Booster',
        defaultSellingPrice: 4000,
        packSizeId: 'ps-9',
        packingUnit: 'LTR',
        salesUom: { code: 'LTR' },
      },
    ]);

    const res = await service.addProductToScheme(
      'sch-1',
      {
        finishedProductId: 'fp-99',
        baseRate: 4000,
        discountPercent: 5,
        schemeRate: 3800,
      },
      actor,
      'comp-1',
    );

    expect(mockPrisma.rateList.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          schemeId: 'sch-1',
          code: 'RL-EID26',
          status: 'ACTIVE',
        }),
      }),
    );
    expect(mockPrisma.rateListItem.createMany).toHaveBeenCalledTimes(1);
    expect(res.addedCount).toBe(1);
    expect(res.rateListsUpdated).toBe(1);
  });

  describe('resolvePrice — Scheme-to-Rate-List edge cases', () => {
    const sampleProduct = {
      id: 'fp-1',
      productCode: 'FG-0001',
      productName: 'Vilson 1000ML',
      companyId: 'comp-1',
    };

    it('resolves rate during invoice window when collection window already ended (and even when pricingPhase is omitted)', async () => {
      mockPrisma.finishedProduct.findFirst.mockResolvedValueOnce(sampleProduct);
      mockPrisma.pricingScheme.findFirst.mockResolvedValueOnce({
        id: 'sch-adv',
        companyId: 'comp-1',
        code: 'ABC-DEC',
        shortCode: 'ABC',
        name: 'Advance Booking Dec',
        status: 'ACTIVE',
        schemeTypeCode: 'ABC',
        discountPct: 20,
        collectionStartDate: new Date('2026-11-01T00:00:00.000Z'),
        collectionEndDate: new Date('2026-11-30T23:59:59.000Z'),
        invoiceStartDate: new Date('2026-12-01T00:00:00.000Z'),
        invoiceEndDate: new Date('2026-12-31T23:59:59.000Z'),
        startDate: new Date('2026-11-01T00:00:00.000Z'),
        endDate: new Date('2026-11-30T23:59:59.000Z'),
        effectiveFrom: new Date('2026-12-01T00:00:00.000Z'),
        effectiveTo: new Date('2026-12-31T23:59:59.000Z'),
      });
      // Legacy rate list version whose effectiveTo was auto-filled with collectionEndDate (Nov 30)
      mockPrisma.rateList.findMany.mockResolvedValueOnce([
        {
          id: 'rl-adv',
          companyId: 'comp-1',
          code: 'RL-ABC-2026',
          name: 'ABC Rate List',
          status: 'ACTIVE',
          schemeId: 'sch-adv',
          schemeShortCode: 'ABC',
          priority: 10,
          versions: [
            {
              id: 'ver-1',
              versionNumber: 1,
              status: 'ACTIVE',
              effectiveFrom: new Date('2026-11-01T00:00:00.000Z'),
              effectiveTo: new Date('2026-11-30T00:00:00.000Z'),
              items: [
                {
                  id: 'rli-1',
                  finishedProductId: 'fp-1',
                  baseRate: 1000,
                  discountPercent: 20,
                  discountType: 'PERCENTAGE',
                  discountValue: 20,
                  rateType: 'DISCOUNT',
                  quantityFrom: 1,
                  quantityTo: null,
                  isActive: true,
                },
              ],
            },
          ],
        },
      ]);

      const res = await service.resolvePrice(
        {
          companyId: 'comp-1',
          finishedProductId: 'fp-1',
          requestedSchemeId: 'sch-adv',
          quantity: 10,
          orderDate: '2026-12-16',
        },
        actor,
      );

      expect(res.rateFound).toBe(true);
      expect(res.baseRate).toBe(1000);
      expect(res.discountPercent).toBe(20);
      expect(res.finalUnitRate).toBe(800);
      expect(res.finalAmount).toBe(8000);
    });

    it('resolves same-day rate list created later in the day when orderDate is YYYY-MM-DD midnight', async () => {
      mockPrisma.finishedProduct.findFirst.mockResolvedValueOnce(sampleProduct);
      mockPrisma.pricingScheme.findFirst.mockResolvedValueOnce({
        id: 'sch-today',
        companyId: 'comp-1',
        code: 'SS',
        shortCode: 'SS',
        name: 'SS Today',
        status: 'ACTIVE',
        schemeTypeCode: 'SR',
        discountPct: 10,
        effectiveFrom: new Date('2026-12-16T14:30:00.000Z'),
        effectiveTo: null,
      });
      mockPrisma.rateList.findMany.mockResolvedValueOnce([
        {
          id: 'rl-today',
          companyId: 'comp-1',
          code: 'RL-SS-TODAY',
          name: 'SS Today RL',
          status: 'ACTIVE',
          schemeId: 'sch-today',
          schemeShortCode: 'SS',
          priority: 10,
          versions: [
            {
              id: 'ver-today',
              versionNumber: 1,
              status: 'ACTIVE',
              effectiveFrom: new Date('2026-12-16T14:30:00.000Z'),
              effectiveTo: null,
              items: [
                {
                  id: 'rli-today',
                  finishedProductId: 'fp-1',
                  baseRate: 1500,
                  discountPercent: 10,
                  discountType: 'PERCENTAGE',
                  discountValue: 10,
                  rateType: 'DISCOUNT',
                  quantityFrom: 1,
                  quantityTo: null,
                  isActive: true,
                },
              ],
            },
          ],
        },
      ]);

      const res = await service.resolvePrice(
        {
          companyId: 'comp-1',
          finishedProductId: 'fp-1',
          requestedSchemeId: 'sch-today',
          quantity: 5,
          orderDate: '2026-12-16',
        },
        actor,
      );

      expect(res.rateFound).toBe(true);
      expect(res.baseRate).toBe(1500);
      expect(res.finalUnitRate).toBe(1350);
    });

    it('falls back to same-company general base Rate List (schemeId=null) when product is absent from scheme baseRateListId', async () => {
      mockPrisma.finishedProduct.findFirst.mockResolvedValueOnce(sampleProduct);
      mockPrisma.pricingScheme.findFirst.mockResolvedValueOnce({
        id: 'sch-ss',
        companyId: 'comp-1',
        code: 'SS',
        shortCode: 'SS',
        name: 'SS Seasonal',
        status: 'ACTIVE',
        schemeTypeCode: 'SR',
        baseRateListId: 'rl-small',
        discountPct: 15,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      });
      mockPrisma.rateList.findMany.mockResolvedValueOnce([
        {
          id: 'rl-small',
          companyId: 'comp-1',
          code: 'SR-2026-001',
          name: 'Small RL',
          status: 'ACTIVE',
          schemeId: null,
          schemeShortCode: null,
          priority: 10,
          versions: [{ id: 'v1', versionNumber: 1, status: 'ACTIVE', effectiveFrom: new Date('2026-01-01'), effectiveTo: null, items: [] }],
        },
        {
          id: 'rl-general',
          companyId: 'comp-1',
          code: 'SEASONAL-2026',
          name: 'Seasonal Commercial Rate List',
          status: 'ACTIVE',
          schemeId: null,
          schemeShortCode: null,
          priority: 5,
          versions: [
            {
              id: 'v2',
              versionNumber: 1,
              status: 'ACTIVE',
              effectiveFrom: new Date('2026-01-01'),
              effectiveTo: null,
              items: [
                {
                  id: 'rli-gen',
                  finishedProductId: 'fp-1',
                  baseRate: 2000,
                  discountPercent: 0,
                  rateType: 'DIRECT',
                  quantityFrom: 1,
                  quantityTo: null,
                  isActive: true,
                },
              ],
            },
          ],
        },
      ]);

      const res = await service.resolvePrice(
        {
          companyId: 'comp-1',
          finishedProductId: 'fp-1',
          requestedSchemeId: 'sch-ss',
          quantity: 10,
          orderDate: '2026-12-17',
        },
        actor,
      );

      expect(res.rateFound).toBe(true);
      expect(res.baseRate).toBe(2000);
      expect(res.discountPercent).toBe(15);
      expect(res.finalUnitRate).toBe(1700);
      expect(res.finalAmount).toBe(17000);
    });

    it('resolves NNR item when baseRate is 0 and schemeRate > 0', async () => {
      mockPrisma.finishedProduct.findFirst.mockResolvedValueOnce(sampleProduct);
      mockPrisma.pricingScheme.findFirst.mockResolvedValueOnce({
        id: 'sch-nnr',
        companyId: 'comp-1',
        code: 'NNR',
        shortCode: 'NNR',
        name: 'Net Net Rate',
        status: 'ACTIVE',
        schemeTypeCode: 'NNR',
        discountPct: 0,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      });
      mockPrisma.rateList.findMany.mockResolvedValueOnce([
        {
          id: 'rl-nnr',
          companyId: 'comp-1',
          code: 'RL-NNR',
          name: 'NNR RL',
          status: 'ACTIVE',
          schemeId: 'sch-nnr',
          schemeShortCode: 'NNR',
          priority: 10,
          versions: [
            {
              id: 'ver-nnr',
              versionNumber: 1,
              status: 'ACTIVE',
              effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
              effectiveTo: null,
              items: [
                {
                  id: 'rli-nnr',
                  finishedProductId: 'fp-1',
                  baseRate: 0,
                  schemeRate: 850,
                  fixedNetRate: 850,
                  discountPercent: 0,
                  rateType: 'NET_NET',
                  quantityFrom: 1,
                  quantityTo: null,
                  isActive: true,
                },
              ],
            },
          ],
        },
      ]);

      const res = await service.resolvePrice(
        {
          companyId: 'comp-1',
          finishedProductId: 'fp-1',
          requestedSchemeId: 'sch-nnr',
          quantity: 10,
          orderDate: '2026-12-16',
        },
        actor,
      );

      expect(res.rateFound).toBe(true);
      expect(res.baseRate).toBe(850);
      expect(res.finalUnitRate).toBe(850);
      expect(res.finalAmount).toBe(8500);
    });
  });
});
