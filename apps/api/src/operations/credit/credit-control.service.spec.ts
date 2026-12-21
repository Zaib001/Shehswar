import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CreditControlService } from './credit-control.service';

describe('CreditControlService — Hierarchical Credit Limit Validation & Audit', () => {
  const ORG_ID = '66857117-1a92-46b3-bc30-2056da2b4661';
  const COMP_A = '01a23059-0d78-7185-888d-b26fa6c97820';
  const COMP_B = '01a23059-0d78-7185-888d-b26fa6c97999';
  const REG_1 = '11111111-1111-1111-1111-111111111111';
  const ZONE_1 = '22222222-2222-2222-2222-222222222221';
  const ZONE_2 = '22222222-2222-2222-2222-222222222222';
  const TERR_1 = '33333333-3333-3333-3333-333333333331';
  const DEALER_1 = '44444444-4444-4444-4444-444444444441';
  const ADMIN_A: any = {
    id: '99999999-9999-9999-9999-999999999991',
    organizationId: ORG_ID,
    companyId: COMP_A,
    email: 'admin@agv.pk',
    roles: ['ROLE_COMPANY_ADMIN'],
    permissions: ['credit_control:create', 'dealer:modify_credit_limit'],
    isSuperAdmin: false,
    company: { id: COMP_A, isParent: false },
  };

  function createHarness() {
    const limits: any[] = [];
    const dealers = [
      {
        id: DEALER_1,
        companyId: COMP_A,
        code: 'SHJ-001',
        name: 'Al-Karam Traders',
        creditLimit: 500000,
        currentBalance: 350000,
        status: 'ACTIVE',
        territoryId: TERR_1,
        territory: {
          id: TERR_1,
          name: 'Shujabad',
          zoneId: ZONE_1,
          zone: {
            id: ZONE_1,
            name: 'Multan',
            regionId: REG_1,
            region: { id: REG_1, name: 'South' },
          },
        },
      },
    ];

    const prismaMock: any = {
      company: {
        findUnique: async ({ where }: any) =>
          where.id === COMP_A ? { id: COMP_A, name: 'Agriventure Pakistan', code: 'AGV' } : null,
      },
      region: {
        findFirst: async ({ where }: any) =>
          where.id === REG_1 && where.companyId === COMP_A ? { id: REG_1, name: 'South', code: 'REG-S' } : null,
        findUnique: async ({ where }: any) =>
          where.id === REG_1 ? { id: REG_1, name: 'South', code: 'REG-S' } : null,
        findMany: async () => [{ id: REG_1, name: 'South' }],
      },
      zone: {
        findFirst: async ({ where }: any) =>
          where.id === ZONE_1
            ? { id: ZONE_1, name: 'Multan', code: 'ZN-MLT', regionId: REG_1, region: { id: REG_1, name: 'South' } }
            : null,
        findUnique: async ({ where }: any) =>
          where.id === ZONE_1 ? { id: ZONE_1, name: 'Multan', regionId: REG_1 } : null,
        findMany: async () => [{ id: ZONE_1 }],
      },
      territory: {
        findFirst: async ({ where }: any) =>
          where.id === TERR_1
            ? {
                id: TERR_1,
                name: 'Shujabad',
                code: 'SHJ',
                zoneId: ZONE_1,
                zone: { id: ZONE_1, name: 'Multan', regionId: REG_1, region: { id: REG_1, name: 'South' } },
              }
            : null,
        findUnique: async ({ where }: any) =>
          where.id === TERR_1 ? { id: TERR_1, name: 'Shujabad', zoneId: ZONE_1, managerId: null } : null,
        findMany: async () => [{ id: TERR_1 }],
      },
      dealer: {
        findFirst: async ({ where }: any) =>
          dealers.find((d) => d.id === where.id && (!where.companyId || d.companyId === where.companyId)) || null,
        findUnique: async ({ where }: any) => dealers.find((d) => d.id === where.id) || null,
        findMany: async () => dealers,
        update: async ({ where, data }: any) => {
          const d = dealers.find((x) => x.id === where.id);
          if (d) Object.assign(d, data);
          return d;
        },
      },
      user: {
        findMany: async () => [{ id: ADMIN_A.id, firstName: 'System', lastName: 'Admin', email: ADMIN_A.email }],
      },
      userMarketAssignment: { findMany: async () => [] },
      salesInvoice: { findMany: async () => [{ netAmount: 2000000 }] },
      creditLimit: {
        findFirst: async ({ where }: any) =>
          limits
            .filter(
              (l) =>
                l.companyId === where.companyId &&
                l.level === where.level &&
                l.entityId === where.entityId &&
                (typeof where.status === 'string'
                  ? l.status === where.status
                  : where.status?.in
                    ? where.status.in.includes(l.status)
                    : true),
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] || null,
        findMany: async ({ where }: any) =>
          limits
            .filter(
              (l) =>
                l.companyId === where.companyId &&
                (!where.level || l.level === where.level) &&
                (!where.entityId ||
                  (typeof where.entityId === 'string'
                    ? l.entityId === where.entityId
                    : where.entityId.in?.includes(l.entityId))) &&
                (!where.status ||
                  (typeof where.status === 'string'
                    ? l.status === where.status
                    : where.status.in?.includes(l.status))),
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
        updateMany: async ({ where, data }: any) => {
          let count = 0;
          for (const l of limits) {
            const statusMatch =
              typeof where.status === 'string' ? l.status === where.status : where.status?.in?.includes(l.status);
            if (l.companyId === where.companyId && l.level === where.level && l.entityId === where.entityId && statusMatch) {
              Object.assign(l, data);
              count++;
            }
          }
          return { count };
        },
        create: async ({ data }: any) => {
          const row = { createdAt: new Date(Date.now() + limits.length * 1000), updatedAt: new Date(), ...data };
          limits.push(row);
          return row;
        },
      },
      $transaction: async (cb: any) => cb(prismaMock),
    };

    const collectionMock: any = { getDealerCollections: async () => ({ byDealerId: new Map() }) };
    const service = new CreditControlService(prismaMock, collectionMock);
    return { service, limits, dealers };
  }

  it('rejects negative credit limits, invalid thresholds, and cross-company writes', async () => {
    const { service } = createHarness();
    await expect(
      service.setCreditLimit({ level: 'DEALER', entityId: DEALER_1, creditLimit: -500 }, ADMIN_A),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.setCreditLimit({ level: 'DEALER', entityId: DEALER_1, creditLimit: 100000, nearLimitThresholdPercent: 150 }, ADMIN_A),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.setCreditLimit({ companyId: COMP_B, level: 'DEALER', entityId: DEALER_1, creditLimit: 100000 }, ADMIN_A, COMP_B),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects hierarchy mismatch when selected dealer does not belong to selected zone', async () => {
    const { service } = createHarness();
    await expect(
      service.setCreditLimit(
        { level: 'DEALER', entityId: DEALER_1, zoneId: ZONE_2, creditLimit: 600000 },
        ADMIN_A,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents duplicate active limits, preserves audit history, syncs Dealer Master, and preserves existing dealer balance', async () => {
    const { service, limits, dealers } = createHarness();

    const first = await service.setCreditLimit(
      {
        level: 'DEALER',
        entityId: DEALER_1,
        regionId: REG_1,
        zoneId: ZONE_1,
        territoryId: TERR_1,
        creditLimit: 800000,
        warningThresholdPct: 80,
        creditControlMode: 'BOTH',
        maxCreditPercentage: 25,
        approvalAuthority: 'CFO',
        notes: 'Initial seasonal allocation',
      },
      ADMIN_A,
    );

    expect(first.creditLimit).toBe(800000);
    expect(first.nearLimitThresholdPercent).toBe(80);
    expect(dealers[0]!.creditLimit).toBe(800000);
    expect(dealers[0]!.currentBalance).toBe(350000); // untouched!

    const second = await service.setCreditLimit(
      {
        level: 'DEALER',
        entityId: DEALER_1,
        creditLimit: 1200000,
        nearLimitThresholdPercent: 90,
        notes: 'Increased for peak Rabi',
      },
      ADMIN_A,
    );

    expect(second.creditLimit).toBe(1200000);
    expect(dealers[0]!.creditLimit).toBe(1200000);
    expect(dealers[0]!.currentBalance).toBe(350000); // still untouched!
    expect(limits.filter((l) => l.status === 'ACTIVE')).toHaveLength(1);
    expect(limits.filter((l) => l.status === 'INACTIVE')).toHaveLength(1);
    expect(second.summary.history).toHaveLength(2);
    expect(second.summary.financials.availableCredit).toBe(850000);
  });
});
