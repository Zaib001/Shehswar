/**
 * SHEHSWAR ONE360 — Unified Web & Mobile Workflow End-to-End Verification Suite
 *
 * Verifies:
 * 1. Sales Officer order creation with isAcknowledged true/false -> PENDING_RM_APPROVAL
 * 2. Two-stage Sales Order approval (SO -> RM -> Admin -> APPROVED) + no self-approval / no skipped stages / no duplicate approval
 * 3. Rejection with mandatory reason + SO edit & resubmission + immutable approval history
 * 4. Provisional Receipt submission with persistent attachment -> PENDING_APPROVAL (zero premature ledger impact)
 * 5. Authorized PR approval -> single atomic posting + double-approval rejection + PR rejection/resubmission
 * 6. Field role direct payment block (createDealerPayment forbidden for SO/RM)
 * 7. Geo-RBAC isolation across Sales Officer, Regional Manager, out-of-region RM, and Attachments download
 */
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { ForbiddenException, BadRequestException, ConflictException } from '@nestjs/common';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { SalesService } from '../sales/sales.service';
import { ProvisionalReceiptsService } from '../provisional-receipts/provisional-receipts.service';
import { AttachmentsService } from '../attachments/attachments.service';

describe('Unified Web & Mobile Workflow — Security, Approvals, PR & Attachments', () => {
  const soUser: any = {
    id: 'user-so-1',
    email: 'so1@shehswar.test',
    firstName: 'Usman',
    lastName: 'Tariq',
    organizationId: 'org-1',
    companyId: 'comp-agv',
    roles: ['ROLE_SALES_OFFICER'],
    permissions: ['dealer:view', 'sales_order:view', 'sales_order:create', 'sales_order:edit', 'provisional_receipt:create', 'provisional_receipt:view'],
    isSuperAdmin: false,
  };

  const rmUser: any = {
    id: 'user-rm-1',
    email: 'rm1@shehswar.test',
    firstName: 'Ahmed',
    lastName: 'Raza',
    organizationId: 'org-1',
    companyId: 'comp-agv',
    roles: ['ROLE_BUSINESS_MANAGER'],
    permissions: ['dealer:view', 'sales_order:view', 'sales_order:approve', 'sales_order:reject', 'provisional_receipt:view', 'report:view'],
    isSuperAdmin: false,
  };

  const otherRmUser: any = {
    id: 'user-rm-other',
    email: 'rm2@shehswar.test',
    firstName: 'Other',
    lastName: 'Manager',
    organizationId: 'org-1',
    companyId: 'comp-agv',
    roles: ['ROLE_BUSINESS_MANAGER'],
    permissions: ['dealer:view', 'sales_order:view', 'sales_order:approve', 'sales_order:reject'],
    isSuperAdmin: false,
  };

  const adminUser: any = {
    id: 'user-admin',
    email: 'admin@shehswar.test',
    firstName: 'Company',
    lastName: 'Admin',
    organizationId: 'org-1',
    companyId: 'comp-agv',
    roles: ['ROLE_COMPANY_ADMIN'],
    permissions: ['sales_order:approve', 'provisional_receipt:approve', 'accounting:create', 'invoice:create'],
    isSuperAdmin: true,
  };

  function buildGeoPrisma() {
    return {
      region: {
        findMany: jest.fn().mockImplementation(async (args: any) => {
          if (args?.where?.managerId === 'user-rm-1') return [{ id: 'reg-1' }];
          if (args?.where?.managerId === 'user-rm-other') return [{ id: 'reg-2' }];
          return [];
        }),
      },
      zone: {
        findMany: jest.fn().mockImplementation(async (args: any) => {
          const rIn = args?.where?.regionId?.in as string[] | undefined;
          if (rIn?.includes('reg-1')) return [{ id: 'zone-1', regionId: 'reg-1' }];
          if (rIn?.includes('reg-2')) return [{ id: 'zone-2', regionId: 'reg-2' }];
          return [];
        }),
      },
      territory: {
        findMany: jest.fn().mockImplementation(async (args: any) => {
          if (args?.where?.managerId === 'user-so-1') return [{ id: 'terr-1', zoneId: 'zone-1', zone: { regionId: 'reg-1' } }];
          const zIn = args?.where?.zoneId?.in as string[] | undefined;
          if (zIn?.includes('zone-1')) return [{ id: 'terr-1', managerId: 'user-so-1' }];
          if (zIn?.includes('zone-2')) return [{ id: 'terr-2', managerId: 'user-so-2' }];
          return [];
        }),
      },
      userMarketAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      dealer: {
        findMany: jest.fn().mockImplementation(async (args: any) => {
          if (args?.where?.assignedFieldOfficerId === 'user-so-1') return [{ id: 'dealer-1', territoryId: 'terr-1' }];
          const tIn = args?.where?.territoryId?.in as string[] | undefined;
          if (tIn?.includes('terr-1')) return [{ id: 'dealer-1', assignedFieldOfficerId: 'user-so-1', officerAssignments: [] }];
          if (tIn?.includes('terr-2')) return [{ id: 'dealer-2', assignedFieldOfficerId: 'user-so-2', officerAssignments: [] }];
          return [];
        }),
      },
      salesOfficerDealerAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    };
  }

  it('enforces GeoScopeService isolation and separation of duties across SO, RM, and Admin', async () => {
    const geo = new GeoScopeService(buildGeoPrisma() as any);

    // Role capabilities
    expect(geo.canApproveSalesOrderRegional(soUser)).toBe(false);
    expect(geo.canApproveSalesOrderRegional(rmUser)).toBe(true);
    expect(geo.canApproveSalesOrderAdmin(rmUser)).toBe(false);
    expect(geo.canApproveSalesOrderAdmin(adminUser)).toBe(true);
    expect(geo.canApproveProvisionalReceipt(soUser)).toBe(false);
    expect(geo.canApproveProvisionalReceipt(rmUser)).toBe(false); // RM is strictly read-only on financial PR posting
    expect(geo.canApproveProvisionalReceipt(adminUser)).toBe(true);

    // SO can access own dealer-1, blocked from dealer-2
    await expect(geo.assertDealerAccess(soUser, 'comp-agv', 'dealer-1')).resolves.toBeDefined();
    await expect(geo.assertDealerAccess(soUser, 'comp-agv', 'dealer-2')).rejects.toThrow(ForbiddenException);

    // RM-1 can access reg-1 / dealer-1 / user-so-1, blocked from reg-2 / dealer-2
    await expect(geo.assertDealerAccess(rmUser, 'comp-agv', 'dealer-1')).resolves.toBeDefined();
    await expect(geo.assertOfficerAccess(rmUser, 'comp-agv', 'user-so-1')).resolves.toBeDefined();
    await expect(geo.assertDealerAccess(rmUser, 'comp-agv', 'dealer-2')).rejects.toThrow(ForbiddenException);
  });

  it('executes complete 2-stage Sales Order approval (SO -> RM -> Admin), preserves isAcknowledged, and blocks bypasses', async () => {
    const geoPrisma = buildGeoPrisma();
    const geo = new GeoScopeService(geoPrisma as any);

    const ordersStore = new Map<string, any>();
    const historyStore: any[] = [];
    const notifications: any[] = [];

    const prismaMock: any = {
      ...geoPrisma,
      company: { findUnique: jest.fn().mockResolvedValue({ id: 'comp-agv', isParent: false, childCompanies: [] }) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'user-admin' }]) },
      dealer: {
        ...geoPrisma.dealer,
        findFirst: jest.fn().mockImplementation(async (args: any) => {
          if (args?.where?.id === 'dealer-1' && args?.where?.companyId === 'comp-agv') {
            return {
              id: 'dealer-1',
              companyId: 'comp-agv',
              name: 'Hafiz Traders',
              code: 'D-001',
              assignedFieldOfficerId: 'user-so-1',
              territoryId: 'terr-1',
              territory: {
                id: 'terr-1',
                managerId: 'user-so-1',
                zoneId: 'zone-1',
                zone: {
                  id: 'zone-1',
                  managerId: null,
                  regionId: 'reg-1',
                  region: { id: 'reg-1', managerId: 'user-rm-1' },
                },
              },
            };
          }
          return null;
        }),
      },
      warehouseStock: { findFirst: jest.fn().mockResolvedValue({ quantityOnHand: 500 }) },
      salesOrderItem: { aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 0 } }) },
      productBatch: { findFirst: jest.fn().mockResolvedValue(null) },
      salesOrder: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          const rec = { ...data, items: data.items?.create || [], dealer: { id: 'dealer-1', name: 'Hafiz Traders' } };
          ordersStore.set(rec.id, rec);
          return rec;
        }),
        findFirst: jest.fn().mockImplementation(async ({ where }: any) => ordersStore.get(where.id) || null),
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => ordersStore.get(where.id) || null),
        update: jest.fn().mockImplementation(async ({ where, data }: any) => {
          const existing = ordersStore.get(where.id);
          const updated = { ...existing, ...data };
          ordersStore.set(where.id, updated);
          return updated;
        }),
      },
      salesOrderApprovalHistory: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          historyStore.push(data);
          return data;
        }),
        findMany: jest.fn().mockImplementation(async ({ where }: any) =>
          historyStore.filter((h) => h.salesOrderId === where.salesOrderId),
        ),
      },
    };

    const salesService = new SalesService(
      prismaMock,
      { runInTransaction: (fn: any) => fn(prismaMock) } as any,
      {} as any,
      {} as any,
      { getNextDocumentNumber: jest.fn().mockResolvedValue('SO-2026-0101') } as any,
      { dispatch: jest.fn().mockImplementation(async (p: any) => { notifications.push(p); }) } as any,
      {
        resolvePrice: jest.fn().mockResolvedValue({
          rateFound: true,
          baseRate: 1000,
          discountPercent: 20,
          discountAmount: 200,
          finalUnitRate: 800,
          freeQuantity: 0,
          finalAmount: 8000,
          schemeId: 'scheme-ss',
          schemeName: 'Seasonal',
        }),
      } as any,
      {} as any,
      { checkCredit: jest.fn().mockResolvedValue({ overall: { allowed: true } }) } as any,
      {} as any,
      geo,
    );

    // 1. Sales Officer creates order with isAcknowledged: true
    const created = await salesService.createOrder(
      {
        dealerId: 'dealer-1',
        warehouseId: 'wh-1',
        paymentTerm: 'CASH',
        isAcknowledged: true,
        items: [{ finishedProductId: 'prod-1', schemeId: 'scheme-ss', productName: 'Vilson 1000ML', quantity: 10 }],
      },
      soUser,
    );
    expect(created.status).toBe('PENDING_RM_APPROVAL');
    expect(created.isAcknowledged).toBe(true);
    expect(created.totalAmount).toBe(8000);
    expect(notifications.some((n) => n.recipientId === 'user-rm-1' && n.templateCode === 'SO_PENDING_RM_APPROVAL')).toBe(true);

    // 2. Sales Officer self-approval MUST fail
    await expect(salesService.approveOrder(created.id, { approved: true }, soUser)).rejects.toThrow(ForbiddenException);

    // 3. Out-of-region RM MUST fail
    await expect(salesService.approveOrder(created.id, { approved: true }, otherRmUser)).rejects.toThrow(ForbiddenException);

    // 4. Admin skipping RM stage MUST fail while RM is assigned
    await expect(salesService.approveOrder(created.id, { approved: true }, adminUser)).rejects.toThrow(BadRequestException);

    // 5. Authorized RM rejects with reason -> REJECTED_BY_RM -> SO receives reason -> SO resubmits!
    const rejected = await salesService.rejectOrder(created.id, 'Adjust quantity to 8 bags', rmUser);
    expect(rejected.status).toBe('REJECTED_BY_RM');
    expect(rejected.rejectionReason).toBe('Adjust quantity to 8 bags');

    const resubmitted = await salesService.resubmitOrder(created.id, { isAcknowledged: false, notes: 'Updated per RM' }, soUser);
    expect(resubmitted.status).toBe('PENDING_RM_APPROVAL');
    expect(resubmitted.isAcknowledged).toBe(false);
    expect(resubmitted.rejectionReason).toBeNull();

    // 6. RM approves Stage 1 -> PENDING_ADMIN_APPROVAL; second RM approve blocked!
    const rmApproved = await salesService.approveOrder(created.id, { approved: true }, rmUser);
    expect(rmApproved.status).toBe('PENDING_ADMIN_APPROVAL');
    await expect(salesService.approveOrder(created.id, { approved: true }, rmUser)).rejects.toThrow(BadRequestException);

    // 7. Admin approves Stage 2 -> APPROVED; duplicate Admin approve blocked!
    const finalApproved = await salesService.approveOrder(created.id, { approved: true }, adminUser);
    expect(finalApproved.status).toBe('APPROVED');
    await expect(salesService.approveOrder(created.id, { approved: true }, adminUser)).rejects.toThrow(BadRequestException);

    // 8. Complete audit trail recorded across all 5 transitions
    const hist = await salesService.getOrderApprovalHistory(created.id, rmUser);
    expect(hist.map((h: any) => `${h.stage}:${h.action}`)).toEqual([
      'SUBMISSION:SUBMITTED',
      'RM_APPROVAL:REJECTED',
      'RESUBMISSION:RESUBMITTED',
      'RM_APPROVAL:APPROVED',
      'ADMIN_APPROVAL:APPROVED',
    ]);

    // 9. Sales Officer can mark confirmed (APPROVED/CONVERTED_TO_SALE) order as Ack = true,
    //    but cannot revert Ack back to false or acknowledge out-of-scope orders
    const acked = await salesService.updateAcknowledgement(created.id, true, soUser);
    expect(acked.isAcknowledged).toBe(true);
    await expect(salesService.updateAcknowledgement(created.id, false, soUser)).rejects.toThrow(ForbiddenException);
    await expect(salesService.updateAcknowledgement(created.id, true, otherRmUser)).rejects.toThrow(ForbiddenException);

    // 10. Direct dealer payment by SO or RM is blocked
    await expect(salesService.createDealerPayment({ dealerId: 'dealer-1', amount: 5000, paymentType: 'CASH' }, soUser)).rejects.toThrow(ForbiddenException);
    await expect(salesService.createDealerPayment({ dealerId: 'dealer-1', amount: 5000, paymentType: 'CASH' }, rmUser)).rejects.toThrow(ForbiddenException);
  });

  it('handles PR submission with attachment (zero premature ledger impact), single-post approval, and rejection/resubmit', async () => {
    const geoPrisma = buildGeoPrisma();
    const geo = new GeoScopeService(geoPrisma as any);

    const prs = new Map<string, any>();
    const ledgerPosts: any[] = [];
    const journalPosts: any[] = [];
    const linkedAttachments: any[] = [];

    const prismaMock: any = {
      ...geoPrisma,
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'user-admin' }]),
        findUnique: jest.fn().mockResolvedValue({ id: 'user-so-1', firstName: 'Usman', lastName: 'Tariq', email: 'so1@shehswar.test' }),
      },
      dealer: {
        ...geoPrisma.dealer,
        findFirst: jest.fn().mockResolvedValue({
          id: 'dealer-1',
          companyId: 'comp-agv',
          code: 'D-001',
          name: 'Hafiz Traders',
          territoryId: 'terr-1',
          territory: { zone: { regionId: 'reg-1' } },
        }),
        findUnique: jest.fn().mockResolvedValue({ id: 'dealer-1', name: 'Hafiz Traders', code: 'D-001' }),
        update: jest.fn().mockResolvedValue({}),
      },
      provisionalReceipt: {
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
          if (where.id) return prs.get(where.id) || null;
          if (where.companyId_prNumber) {
            for (const p of prs.values()) {
              if (p.companyId === where.companyId_prNumber.companyId && p.prNumber === where.companyId_prNumber.prNumber) return p;
            }
          }
          return null;
        }),
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          const rec = { ...data, products: data.products?.create || [], allocations: [], attachments: [], dealer: { id: 'dealer-1', name: 'Hafiz Traders' } };
          prs.set(rec.id, rec);
          return rec;
        }),
        update: jest.fn().mockImplementation(async ({ where, data }: any) => {
          const existing = prs.get(where.id);
          const updated = { ...existing, ...data };
          prs.set(where.id, updated);
          return updated;
        }),
      },
      provisionalReceiptAllocation: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          const pr = prs.get(data.provisionalReceiptId);
          if (pr) pr.allocations.push(data);
          return data;
        }),
      },
      dealerLedgerEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      documentAttachment: {
        updateMany: jest.fn().mockImplementation(async ({ where, data }: any) => {
          linkedAttachments.push({ ids: where.id.in, data });
          return { count: where.id.in.length };
        }),
      },
      financialTransaction: {
        create: jest.fn().mockResolvedValue({ id: 'ft-1' }),
      },
      $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prismaMock)),
    };

    const financeMock: any = {
      resolveAccount: jest.fn().mockResolvedValue({ id: 'acc-1' }),
      postJournalEntry: jest.fn().mockImplementation(async (_tx: any, entry: any) => {
        journalPosts.push(entry);
        return { id: `je-${journalPosts.length}` };
      }),
    };
    const dealerLedgerMock: any = {
      postEntry: jest.fn().mockImplementation(async (_tx: any, entry: any) => {
        ledgerPosts.push(entry);
        return { entryId: `le-${ledgerPosts.length}`, runningBalance: -entry.credit };
      }),
    };

    const prService = new ProvisionalReceiptsService(
      prismaMock,
      financeMock,
      dealerLedgerMock,
      geo,
      { dispatch: jest.fn().mockResolvedValue(undefined) } as any,
    );

    // 1. SO submits PR with autoPost: true (attempting self-post) -> MUST be forced to PENDING_APPROVAL with ZERO ledger impact!
    const createdPr = await prService.createProvisionalReceipt(
      'org-1',
      {
        companyId: 'comp-agv',
        prNumber: 'PR-2026-0055',
        receiptDate: '2026-12-18',
        receivedFrom: 'Hafiz Traders',
        partyDealerId: 'dealer-1',
        salesOfficerId: 'user-so-1',
        paymentMethod: 'ONLINE',
        bankName: 'HBL',
        totalAmount: 150000,
        attachmentIds: ['att-1'],
        submittedFrom: 'MOBILE',
        autoPost: true, // SO cannot self-post!
      },
      'user-so-1',
      soUser,
    );

    expect(createdPr.status).toBe('PENDING_APPROVAL');
    expect(Number(createdPr.allocatedAmount)).toBe(0);
    expect(Number(createdPr.unallocatedAmount)).toBe(150000);
    expect(createdPr.allocationStatus).toBe('UNALLOCATED');
    expect(createdPr.attachmentUrl).toBe('/api/v1/attachments/att-1/file');
    expect(linkedAttachments).toHaveLength(1);
    expect(ledgerPosts).toHaveLength(0);
    expect(journalPosts).toHaveLength(0);

    // 2. SO and RM CANNOT approve/post PR
    await expect(prService.approveProvisionalReceipt(createdPr.id, soUser)).rejects.toThrow(ForbiddenException);
    await expect(prService.approveProvisionalReceipt(createdPr.id, rmUser)).rejects.toThrow(ForbiddenException);

    // 3. Admin rejects PR with reason -> SO resubmits -> Admin approves & posts ONCE
    const rejectedPr = await prService.rejectProvisionalReceipt(createdPr.id, 'Bank slip photo is blurry', adminUser);
    expect(rejectedPr.status).toBe('REJECTED');
    expect((rejectedPr as any).rejectionReason).toBe('Bank slip photo is blurry');
    expect(ledgerPosts).toHaveLength(0);

    const resubmittedPr = await prService.resubmitProvisionalReceipt(
      createdPr.id,
      { attachmentIds: ['att-2'], remarks: 'Uploaded clear slip' },
      soUser,
    );
    expect(resubmittedPr.status).toBe('PENDING_APPROVAL');
    expect((resubmittedPr as any).rejectionReason).toBeNull();

    const approvedPr = await prService.approveProvisionalReceipt(createdPr.id, adminUser);
    expect(approvedPr.status).toBe('POSTED');
    expect(Number(approvedPr.allocatedAmount)).toBe(150000);
    expect(ledgerPosts).toHaveLength(1); // Posted to Dealer Ledger exactly once
    expect(ledgerPosts[0].credit).toBe(150000);

    // 4. Duplicate approval MUST fail (prevents double posting)
    await expect(prService.approveProvisionalReceipt(createdPr.id, adminUser)).rejects.toThrow(ConflictException);
    expect(ledgerPosts).toHaveLength(1);
  });

  it('persists PR picture attachments to disk and enforces company & geo isolation on download', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shehswar-att-test-'));
    process.env.SHEHSWAR_STORAGE_DIR = tmpDir;
    const savedRows = new Map<string, any>();

    const geoPrisma = buildGeoPrisma();
    const geo = new GeoScopeService(geoPrisma as any);
    const prismaMock: any = {
      ...geoPrisma,
      documentAttachment: {
        create: jest.fn().mockImplementation(async ({ data }: any) => {
          savedRows.set(data.id, data);
          return data;
        }),
        findUnique: jest.fn().mockImplementation(async ({ where }: any) => {
          const r = savedRows.get(where.id);
          if (!r) return null;
          return {
            ...r,
            provisionalReceipt: { id: 'pr-1', companyId: 'comp-agv', partyDealerId: 'dealer-1', salesOfficerId: 'user-so-1', createdById: 'user-so-1' },
          };
        }),
      },
    };

    try {
      const attSvc = new AttachmentsService(prismaMock, geo);

      // Reject disallowed MIME type
      await expect(
        attSvc.uploadFile({
          file: { originalname: 'script.exe', mimetype: 'application/x-msdownload', size: 100, buffer: Buffer.from('bad') } as any,
          companyId: 'comp-agv',
          user: soUser,
        }),
      ).rejects.toThrow(BadRequestException);

      // Persist valid JPEG photo
      const imgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      const uploaded = await attSvc.uploadFile({
        file: { originalname: 'pr-slip.jpg', mimetype: 'image/jpeg', size: imgBuf.length, buffer: imgBuf } as any,
        entityType: 'PROVISIONAL_RECEIPT',
        companyId: 'comp-agv',
        user: soUser,
      });
      expect(uploaded.url).toBe(`/api/v1/attachments/${uploaded.id}/file`);

      // Authorized RM & Admin can download real binary bytes
      const dlRm = await attSvc.getFileForDownload(uploaded.id, rmUser);
      expect(Buffer.compare(dlRm.buffer, imgBuf)).toBe(0);

      // Out-of-region RM CANNOT download attachment
      await expect(attSvc.getFileForDownload(uploaded.id, otherRmUser)).rejects.toThrow(ForbiddenException);
    } finally {
      delete process.env.SHEHSWAR_STORAGE_DIR;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
