/**
 * SHEHSWAR ONE360 - Historical Financial Posting & Split Lifecycle Unit Tests
 *
 * Tests FinanceService COA strictness, DealerLedgerService Decimal recalculation,
 * SalesService independent financial/inventory posting, authorization, reversal
 * invariants, deletion/edit protection, multi-company isolation, and RBAC metadata.
 */
import { ForbiddenException, ConflictException, BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FinanceService } from '../finance/finance.service';
import { DealerLedgerService } from '../ledger/dealer-ledger.service';
import { SalesService } from './sales.service';
import { SalesInvoicesController, SalesReturnsController } from './sales.controller';
import { RbacGuard } from '../../core/guards/rbac.guard';
import { AuthUser } from '@shehswar/types';

describe('Historical Financial Posting & Independent Lifecycle Controls', () => {
  const adminUser: AuthUser = {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'admin@shehswar.com',
    firstName: 'System',
    lastName: 'Admin',
    isActive: true,
    isSuperAdmin: true,
    organizationId: '66857117-1a92-46b3-bc30-2056da2b4661',
    companyId: '01a23059-0d78-7185-888d-b26fa6c97820',
    roles: ['ROLE_SUPER_ADMIN'],
    permissions: [],
    context: {
      organizationId: '66857117-1a92-46b3-bc30-2056da2b4661',
      companyId: '01a23059-0d78-7185-888d-b26fa6c97820',
    },
  };

  const accountantUser: AuthUser = {
    id: '00000000-0000-0000-0000-000000000002',
    email: 'accountant@shehswar.com',
    firstName: 'Chief',
    lastName: 'Accountant',
    isActive: true,
    isSuperAdmin: false,
    organizationId: '66857117-1a92-46b3-bc30-2056da2b4661',
    companyId: '01a23059-0d78-7185-888d-b26fa6c97820',
    roles: ['ROLE_ACCOUNTANT'],
    permissions: ['accounting:view', 'accounting:create', 'invoice:create'],
    context: {
      organizationId: '66857117-1a92-46b3-bc30-2056da2b4661',
      companyId: '01a23059-0d78-7185-888d-b26fa6c97820',
    },
  };

  describe('1. Chart of Accounts Strict Verification & Idempotent Initialization', () => {
    it('flags missing financial accounts as blockers without fabricating defaults', async () => {
      const mockPrisma: any = {
        account: {
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn(),
        },
      };
      const fin = new FinanceService(mockPrisma, { getNextDocumentNumber: jest.fn() } as any);

      const status = await fin.verifyChartOfAccounts(
        adminUser.organizationId,
        adminUser.companyId,
        ['1100', '4000', '2100', '403000'],
      );

      expect(status.configured).toBe(false);
      expect(status.missingCodes).toEqual(['103000', '401000', '202000', '403000']);
      expect(status.blockers.length).toBe(4);
      expect(mockPrisma.account.create).not.toHaveBeenCalled();

      await expect(
        fin.resolveAccountStrict(mockPrisma, adminUser.organizationId, adminUser.companyId, '1100'),
      ).rejects.toThrow(BadRequestException);
    });

    it('supports dry-run COA initialization planning without DB writes', async () => {
      const mockPrisma: any = {
        company: { findUnique: jest.fn().mockResolvedValue({ id: adminUser.companyId, code: 'AGV', name: 'Agriventure' }) },
        account: {
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
        },
        $transaction: jest.fn(),
      };
      const fin = new FinanceService(mockPrisma, { getNextDocumentNumber: jest.fn() } as any);

      const preview = await fin.initializeChartOfAccounts(adminUser.organizationId, adminUser.companyId, {
        dryRun: true,
        codes: ['103000', '401000', '202000', '403000'],
      });

      expect(preview.dryRun).toBe(true);
      expect(preview.plannedCreateCount).toBe(4);
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(mockPrisma.account.create).not.toHaveBeenCalled();
    });
  });

  describe('2. Chronological Decimal Dealer Balance Recalculation', () => {
    it('preserves opening balances and payments, sorts chronologically, and uses Decimal arithmetic', async () => {
      const entries = [
        {
          id: 'e-1',
          entryType: 'OPENING_BALANCE',
          entryDate: new Date('2026-10-01T00:00:00Z'),
          createdAt: new Date('2026-10-01T00:00:00Z'),
          debit: '100000.00',
          credit: '0.00',
          runningBalance: '100000.00',
        },
        {
          id: 'e-2',
          entryType: 'SALE_INVOICE',
          entryDate: new Date('2026-11-10T00:00:00Z'),
          createdAt: new Date('2026-12-15T10:00:00Z'), // Posted later, dated earlier!
          debit: '25000.10',
          credit: '0.00',
          runningBalance: '0.00',
        },
        {
          id: 'e-3',
          entryType: 'PAYMENT_RECEIPT',
          entryDate: new Date('2026-11-20T00:00:00Z'),
          createdAt: new Date('2026-11-20T00:00:00Z'),
          debit: '0.00',
          credit: '10000.05',
          runningBalance: '90000.00',
        },
        {
          id: 'e-4',
          entryType: 'SALES_RETURN',
          entryDate: new Date('2026-12-01T00:00:00Z'),
          createdAt: new Date('2026-12-15T10:01:00Z'),
          debit: '0.00',
          credit: '5000.05',
          runningBalance: '0.00',
        },
      ];

      const updatedRows: Array<{ id: string; bal: string }> = [];
      const mockTx: any = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'dealer-1', currentBalance: '90000.00' }]),
        dealerLedgerEntry: {
          findMany: jest.fn().mockResolvedValue(entries),
          update: jest.fn().mockImplementation(({ where, data }) => {
            updatedRows.push({ id: where.id, bal: Number(data.runningBalance.toString()).toFixed(2) });
            return Promise.resolve({ id: where.id });
          }),
        },
        dealer: {
          update: jest.fn().mockResolvedValue({ id: 'dealer-1' }),
        },
      };

      const ledger = new DealerLedgerService({} as any);
      const res = await ledger.recalculateDealerBalancesInTx(mockTx, 'dealer-1', 'comp-1');

      expect(res.discrepancyDetected).toBe(true);
      expect(res.previousStoredBalance).toBe('90000.00');
      // 100000 + 25000.10 - 10000.05 - 5000.05 = 110000.00 exact (no float drift)
      expect(res.recalculatedClosingBalance).toBe('110000.00');
      expect(updatedRows).toEqual([
        { id: 'e-2', bal: '125000.10' },
        { id: 'e-3', bal: '115000.05' },
        { id: 'e-4', bal: '110000.00' },
      ]);
      expect(mockTx.dealer.update).toHaveBeenCalledWith({
        where: { id: 'dealer-1' },
        data: { currentBalance: expect.anything() },
      });
    });
  });

  describe('3. SalesService Historical Posting, Authorization, Idempotency & Reversal Guards', () => {
    const buildSalesService = (overrides?: Partial<any>) => {
      const txMock: any = {
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'inv-1' }]),
        salesInvoice: {
          findUnique: jest.fn(),
          update: jest.fn().mockImplementation(({ where, data }) =>
            Promise.resolve({
              id: where.id,
              inventoryPostingStatus: 'PENDING',
              financialPostingStatus: 'PENDING',
              items: [],
              dealer: {},
              ...data,
            }),
          ),
          delete: jest.fn(),
        },
        salesReturn: {
          findUnique: jest.fn(),
          update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'ret-1', items: [], dealer: {}, ...data })),
          delete: jest.fn(),
        },
        dealerLedgerEntry: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
        journalEntry: { findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0) },
        stockLedgerEntry: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
        purchaseInvoice: { findFirst: jest.fn().mockResolvedValue(null) },
        productBatch: { findUnique: jest.fn(), update: jest.fn() },
        documentPostingAudit: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
        ...overrides?.tx,
      };

      const prismaMock: any = {
        company: { findUnique: jest.fn().mockResolvedValue({ id: adminUser.companyId, isParent: false, parentCompanyId: null }) },
        salesInvoice: txMock.salesInvoice,
        salesReturn: txMock.salesReturn,
        ...overrides?.prisma,
      };

      const transactionService = {
        runInTransaction: jest.fn((fn: any) => fn(txMock)),
      };
      const inventoryService = {
        applyMovement: jest.fn().mockResolvedValue({ ledgerEntry: { id: 'sle-rev' } }),
        ...overrides?.inventoryService,
      };
      const dealerLedger = {
        postEntry: jest.fn().mockResolvedValue({ runningBalance: 50000 }),
        reverseEntriesForSource: jest.fn().mockResolvedValue({ reversedCount: 1, closingBalance: '0.00' }),
        ...overrides?.dealerLedger,
      };
      const financeService = {
        verifyChartOfAccounts: jest.fn().mockResolvedValue({ configured: true, blockers: [] }),
        postJournalEntry: jest.fn().mockResolvedValue({ id: 'je-1' }),
        reverseJournalEntry: jest.fn().mockResolvedValue({ id: 'je-rev' }),
        ...overrides?.financeService,
      };

      const svc = new SalesService(
        prismaMock,
        transactionService as any,
        inventoryService as any,
        dealerLedger as any,
        { getNextDocumentNumber: jest.fn().mockResolvedValue('DOC-1') } as any,
        { sendNotification: jest.fn() } as any,
        {} as any,
        financeService as any,
        {} as any,
        {} as any,
      );

      return { svc, txMock, prismaMock, inventoryService, dealerLedger, financeService };
    };

    it('denies historical financial posting to non-admin users', async () => {
      const { svc } = buildSalesService();
      await expect(
        svc.postInvoiceFinancial('inv-1', accountantUser, { mode: 'HISTORICAL' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('denies reversal to non-admin users and requires reversal reason', async () => {
      const { svc } = buildSalesService();
      await expect(
        svc.reverseInvoicePosting('inv-1', accountantUser, { scope: 'FINANCIAL', reason: 'Fix' }),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        svc.reverseInvoicePosting('inv-1', adminUser, { scope: 'FINANCIAL', reason: '   ' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('posts historical financial-only invoice using original invoiceDate and zero inventory movements', async () => {
      const originalDate = new Date('2026-11-15T00:00:00.000Z');
      const { svc, txMock, inventoryService, dealerLedger, financeService } = buildSalesService();

      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-1',
        organizationId: adminUser.organizationId,
        companyId: adminUser.companyId,
        invoiceNumber: 'AGV-1001',
        invoiceDate: originalDate,
        dealerId: 'dealer-1',
        warehouseId: 'wh-1',
        isDeliveryChallan: false,
        postingStatus: 'DRAFT',
        financialPostingStatus: 'PENDING',
        inventoryPostingStatus: 'PENDING',
        grossAmount: '15000.00',
        discountAmount: '0.00',
        taxAmount: '0.00',
        netAmount: '15000.00',
        notes: 'Historical AGV import',
        items: [{ id: 'it-1', netAmount: '15000.00', quantity: '10' }],
        dealer: { id: 'dealer-1', name: 'Al-Hasnain Traders' },
      });

      const res: any = await svc.postInvoiceFinancial('inv-1', adminUser, {
        mode: 'HISTORICAL',
        migrationRef: 'AGV-BATCH-1',
      });

      expect(inventoryService.applyMovement).not.toHaveBeenCalled();
      expect(dealerLedger.postEntry).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({
          entryType: 'SALE_INVOICE',
          debit: 15000,
          credit: 0,
          entryDate: originalDate,
          postingMode: 'HISTORICAL',
          migrationRef: 'AGV-BATCH-1',
        }),
      );
      expect(financeService.postJournalEntry).toHaveBeenCalledWith(
        txMock,
        expect.objectContaining({
          entryDate: originalDate,
          strictAccountResolution: true,
          postingMode: 'HISTORICAL',
        }),
      );
      expect(res.financialPostingStatus).toBe('POSTED');
      expect(res.inventoryPostingStatus).toBe('PENDING');
      expect(res.postingStatus).toBe('PARTIALLY_POSTED');
    });

    it('skips financial posting when completing inventory on an already financially-posted invoice', async () => {
      const { svc, txMock, inventoryService, dealerLedger, financeService } = buildSalesService();

      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-1',
        organizationId: adminUser.organizationId,
        companyId: adminUser.companyId,
        invoiceNumber: 'AGV-1001',
        invoiceDate: new Date('2026-11-15T00:00:00.000Z'),
        dealerId: 'dealer-1',
        warehouseId: 'wh-1',
        isDeliveryChallan: false,
        postingStatus: 'PARTIALLY_POSTED',
        financialPostingStatus: 'POSTED',
        inventoryPostingStatus: 'PENDING',
        financialPostedAt: new Date(),
        financialPostedById: adminUser.id,
        netAmount: '15000.00',
        items: [{ id: 'it-1', finishedProductId: 'fp-1', productName: 'Prod', quantity: '5', batchId: null }],
        dealer: { id: 'dealer-1', name: 'Dealer' },
      });

      const res: any = await svc.postInvoice('inv-1', adminUser);

      expect(inventoryService.applyMovement).toHaveBeenCalledTimes(1);
      expect(dealerLedger.postEntry).not.toHaveBeenCalled();
      expect(financeService.postJournalEntry).not.toHaveBeenCalled();
      expect(res.postingStatus).toBe('POSTED');
      expect(res.inventoryPostingStatus).toBe('POSTED');
    });

    it('prevents reversing PENDING inventory when reversing a financial-only invoice, and blocks double reversal', async () => {
      const { svc, txMock, inventoryService, dealerLedger, financeService } = buildSalesService();

      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-1',
        organizationId: adminUser.organizationId,
        companyId: adminUser.companyId,
        invoiceNumber: 'AGV-1001',
        dealerId: 'dealer-1',
        isDeliveryChallan: false,
        postingStatus: 'PARTIALLY_POSTED',
        financialPostingStatus: 'POSTED',
        inventoryPostingStatus: 'PENDING',
        items: [],
      });

      await expect(
        svc.reverseInvoicePosting('inv-1', adminUser, { scope: 'INVENTORY', reason: 'Wrong reverse' }),
      ).rejects.toThrow(ConflictException);

      const reversed = await svc.reverseInvoicePosting('inv-1', adminUser, {
        scope: 'BOTH',
        reason: 'Audit correction',
      });

      expect(dealerLedger.reverseEntriesForSource).toHaveBeenCalledTimes(1);
      expect(financeService.reverseJournalEntry).toHaveBeenCalledTimes(1);
      expect(inventoryService.applyMovement).not.toHaveBeenCalled();
      expect(reversed.financialPostingStatus).toBe('REVERSED');
      expect(reversed.inventoryPostingStatus).toBe('PENDING');

      // Second reversal attempt is rejected
      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-1',
        organizationId: adminUser.organizationId,
        companyId: adminUser.companyId,
        invoiceNumber: 'AGV-1001',
        dealerId: 'dealer-1',
        postingStatus: 'REVERSED',
        financialPostingStatus: 'REVERSED',
        inventoryPostingStatus: 'PENDING',
        items: [],
      });
      await expect(
        svc.reverseInvoicePosting('inv-1', adminUser, { scope: 'FINANCIAL', reason: 'Twice' }),
      ).rejects.toThrow(ConflictException);
    });

    it('protects posted invoices, linked intercompany invoices, and enforces multi-company isolation', async () => {
      const { svc, txMock } = buildSalesService();

      // Intercompany delete blocked
      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-ic',
        organizationId: adminUser.organizationId,
        companyId: adminUser.companyId,
        invoiceNumber: 'IC-SINV-01',
        notes: '[INTERCOMPANY_TRANSFER] {"transferTxId":"tx-1"}',
        postingStatus: 'DRAFT',
        financialPostingStatus: 'PENDING',
        inventoryPostingStatus: 'PENDING',
      });
      await expect(svc.deleteInvoice('inv-ic', adminUser)).rejects.toThrow(ForbiddenException);

      // Financially posted delete blocked
      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-fin',
        organizationId: adminUser.organizationId,
        companyId: adminUser.companyId,
        invoiceNumber: 'SINV-99',
        notes: 'Standard',
        postingStatus: 'PARTIALLY_POSTED',
        financialPostingStatus: 'POSTED',
        inventoryPostingStatus: 'PENDING',
      });
      await expect(svc.deleteInvoice('inv-fin', adminUser)).rejects.toThrow(ForbiddenException);

      // Multi-company isolation blocks cross-company access for non-super-admin
      txMock.salesInvoice.findUnique.mockResolvedValue({
        id: 'inv-other-comp',
        organizationId: adminUser.organizationId,
        companyId: 'other-company-uuid',
        invoiceNumber: 'SINV-OTHER',
        postingStatus: 'DRAFT',
        financialPostingStatus: 'PENDING',
        inventoryPostingStatus: 'PENDING',
      });
      await expect(svc.postInvoice('inv-other-comp', accountantUser)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('4. Controller RBAC Guard Metadata', () => {
    it('blocks Accountant from invoking reversal endpoints on SalesInvoicesController & SalesReturnsController', () => {
      const guard = new RbacGuard(new Reflector());
      const makeCtx = (cls: any, method: string, user: AuthUser): any => ({
        getHandler: () => cls.prototype[method],
        getClass: () => cls,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      });

      expect(() =>
        guard.canActivate(makeCtx(SalesInvoicesController, 'reverseInvoicePosting', accountantUser)),
      ).toThrow(ForbiddenException);
      expect(() =>
        guard.canActivate(makeCtx(SalesReturnsController, 'reverseReturnPosting', accountantUser)),
      ).toThrow(ForbiddenException);

      expect(guard.canActivate(makeCtx(SalesInvoicesController, 'reverseInvoicePosting', adminUser))).toBe(true);
      expect(guard.canActivate(makeCtx(SalesReturnsController, 'reverseReturnPosting', adminUser))).toBe(true);
    });
  });
});
