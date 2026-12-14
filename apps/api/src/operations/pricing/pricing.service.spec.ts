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
        findMany: jest.fn(),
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
});
