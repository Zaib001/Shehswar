/**
 * SHEHSWAR ONE360 - RBAC Guard & Role Policy Unit Tests
 *
 * Verifies real NestJS @RequirePermissions / @RequireAnyPermission metadata
 * on actual API controllers for:
 *  - Admin (ROLE_SUPER_ADMIN & ROLE_COMPANY_ADMIN)
 *  - Accountant (add entries allowed; edit & delete strictly forbidden)
 *  - Warehouse Master (add products, add & edit batch numbers anytime,
 *    GRN/QC/Gate Pass/Dispatch/Intercompany flow allowed; edit/delete product
 *    and delete batch/stock strictly forbidden)
 */
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  AuthUser,
  Resource,
  RBAC_STANDARD_ACTIONS,
  SENSITIVE_PERMISSION_DEFINITIONS,
  ACCOUNTANT_PERMISSION_CODES,
  WAREHOUSE_MASTER_PERMISSION_CODES,
} from '@shehswar/types';
import { RbacGuard } from './rbac.guard';
import { BatchesController } from '../../operations/batches/batches.controller';
import { MasterDataController } from '../../platform/master-data/master-data.controller';
import { FinancialTransactionsController } from '../../operations/finance/financial-transactions.controller';
import { ExpenseManagementController } from '../../operations/finance/expense-management.controller';
import { ProvisionalReceiptsController } from '../../operations/provisional-receipts/provisional-receipts.controller';
import { LedgerDrilldownController } from '../../operations/ledger/ledger-drilldown.controller';
import { PurchaseController } from '../../operations/purchase/purchase.controller';
import { OperationalPoController } from '../../operations/purchase-order/purchase-order.controller';
import {
  DealersController,
  SalesOrdersController,
  SalesInvoicesController,
  WarehouseStockController,
} from '../../operations/sales/sales.controller';
import { GoodsReceiptController } from '../../procurement/goods-receipt/goods-receipt.controller';
import { GatePassController } from '../../operations/gate-pass/gate-pass.controller';
import { IntercompanyController } from '../../operations/intercompany/intercompany.controller';

function allNonTenantPermissions(): string[] {
  const perms: string[] = [];
  for (const res of Object.values(Resource)) {
    if (res === Resource.TENANT) continue;
    for (const act of RBAC_STANDARD_ACTIONS) {
      perms.push(`${res}:${act}`);
    }
  }
  for (const sp of SENSITIVE_PERMISSION_DEFINITIONS) {
    perms.push(sp.code);
  }
  return perms;
}

describe('RbacGuard & Controller Role Enforcement', () => {
  let guard: RbacGuard;

  const superAdminUser: AuthUser = {
    id: 'u-super-1',
    email: 'admin@shehswar.com',
    firstName: 'Super',
    lastName: 'Admin',
    isActive: true,
    isSuperAdmin: true,
    organizationId: 'org-1',
    companyId: 'comp-parent',
    roles: ['ROLE_SUPER_ADMIN'],
    permissions: [],
    context: { organizationId: 'org-1', companyId: 'comp-parent' },
  };

  const companyAdminUser: AuthUser = {
    id: 'u-admin-1',
    email: 'company.admin@shehswar.com',
    firstName: 'Company',
    lastName: 'Admin',
    isActive: true,
    isSuperAdmin: false,
    organizationId: 'org-1',
    companyId: 'comp-parent',
    roles: ['ROLE_COMPANY_ADMIN'],
    permissions: allNonTenantPermissions(),
    context: { organizationId: 'org-1', companyId: 'comp-parent' },
  };

  const accountantUser: AuthUser = {
    id: 'u-acc-1',
    email: 'accountant@shehswar.com',
    firstName: 'Ali',
    lastName: 'Accountant',
    isActive: true,
    isSuperAdmin: false,
    organizationId: 'org-1',
    companyId: 'comp-parent',
    roles: ['ROLE_ACCOUNTANT'],
    permissions: ACCOUNTANT_PERMISSION_CODES,
    context: { organizationId: 'org-1', companyId: 'comp-parent' },
  };

  const warehouseMasterUser: AuthUser = {
    id: 'u-wm-1',
    email: 'warehouse.master@shehswar.com',
    firstName: 'Zain',
    lastName: 'Warehouse',
    isActive: true,
    isSuperAdmin: false,
    organizationId: 'org-1',
    companyId: 'comp-parent',
    roles: ['ROLE_WAREHOUSE_MASTER'],
    permissions: WAREHOUSE_MASTER_PERMISSION_CODES,
    context: { organizationId: 'org-1', companyId: 'comp-parent' },
  };

  beforeEach(() => {
    guard = new RbacGuard(new Reflector());
  });

  function checkRouteAccess(controllerClass: any, handlerName: string, user: AuthUser): boolean {
    const handler = controllerClass.prototype[handlerName];
    expect(handler).toBeDefined();

    const mockContext = {
      getHandler: () => handler,
      getClass: () => controllerClass,
      switchToHttp: () => ({
        getRequest: () => ({ user }),
      }),
    } as unknown as ExecutionContext;

    return guard.canActivate(mockContext);
  }

  describe('1. Admin (Super Admin & Company Admin) — Full Access', () => {
    it.each([
      [MasterDataController, 'createFinishedProduct'],
      [MasterDataController, 'updateFinishedProduct'],
      [MasterDataController, 'deleteFinishedProduct'],
      [MasterDataController, 'createUser'],
      [MasterDataController, 'updateRole'],
      [BatchesController, 'createBatch'],
      [BatchesController, 'updateBatch'],
      [BatchesController, 'deleteBatch'],
      [FinancialTransactionsController, 'createCashPayment'],
      [FinancialTransactionsController, 'deleteTransaction'],
      [ExpenseManagementController, 'createHead'],
      [ExpenseManagementController, 'updateHead'],
      [ExpenseManagementController, 'deleteHead'],
      [ProvisionalReceiptsController, 'reverseProvisionalReceipt'],
      [LedgerDrilldownController, 'updateSourceDocument'],
      [WarehouseStockController, 'purgeAllStock'],
      [SalesOrdersController, 'deleteOrder'],
      [SalesInvoicesController, 'deleteInvoice'],
    ])('allows %s#%s for Super Admin and Company Admin', (ctrl, method) => {
      expect(checkRouteAccess(ctrl, method, superAdminUser)).toBe(true);
      expect(checkRouteAccess(ctrl, method, companyAdminUser)).toBe(true);
    });
  });

  describe('2. Accountant — Add Entries Only, Strictly No Edit & No Delete', () => {
    it.each([
      [FinancialTransactionsController, 'createCashReceipt'],
      [FinancialTransactionsController, 'createCashPayment'],
      [FinancialTransactionsController, 'createBankReceipt'],
      [FinancialTransactionsController, 'createBankPayment'],
      [FinancialTransactionsController, 'createSalaryPayment'],
      [FinancialTransactionsController, 'createBankAccount'],
      [ExpenseManagementController, 'createHead'],
      [ExpenseManagementController, 'createSubCategory'],
      [ExpenseManagementController, 'createItem'],
      [ProvisionalReceiptsController, 'createProvisionalReceipt'],
      [ProvisionalReceiptsController, 'allocateProvisionalReceipt'],
      [PurchaseController, 'create'],
      [PurchaseController, 'post'],
      [OperationalPoController, 'createPurchaseOrder'],
      [SalesOrdersController, 'create'],
      [SalesOrdersController, 'approve'],
      [SalesInvoicesController, 'create'],
      [SalesInvoicesController, 'postInvoice'],
      [DealersController, 'create'],
    ])('allows Accountant to add entry via %s#%s', (ctrl, method) => {
      expect(checkRouteAccess(ctrl, method, accountantUser)).toBe(true);
    });

    it.each([
      [FinancialTransactionsController, 'deleteTransaction'],
      [ExpenseManagementController, 'updateHead'],
      [ExpenseManagementController, 'deleteHead'],
      [ExpenseManagementController, 'updateSubCategory'],
      [ExpenseManagementController, 'deleteSubCategory'],
      [ExpenseManagementController, 'updateItem'],
      [ExpenseManagementController, 'deleteItem'],
      [ProvisionalReceiptsController, 'reverseProvisionalReceipt'],
      [LedgerDrilldownController, 'updateSourceDocument'],
      [PurchaseController, 'update'],
      [PurchaseController, 'delete'],
      [OperationalPoController, 'updatePurchaseOrder'],
      [OperationalPoController, 'cancelPurchaseOrder'],
      [OperationalPoController, 'deletePurchaseOrder'],
      [SalesOrdersController, 'update'],
      [SalesOrdersController, 'replace'],
      [SalesOrdersController, 'deleteOrder'],
      [SalesInvoicesController, 'deleteInvoice'],
      [DealersController, 'update'],
      [DealersController, 'delete'],
      [DealersController, 'purgeAllDealers'],
      [WarehouseStockController, 'deleteStockRecord'],
      [WarehouseStockController, 'purgeAllStock'],
      [MasterDataController, 'createFinishedProduct'],
      [MasterDataController, 'updateFinishedProduct'],
      [MasterDataController, 'deleteFinishedProduct'],
      [MasterDataController, 'createUser'],
      [MasterDataController, 'updateRole'],
    ])('forbids Accountant from editing or deleting via %s#%s', (ctrl, method) => {
      expect(() => checkRouteAccess(ctrl, method, accountantUser)).toThrow(ForbiddenException);
    });
  });

  describe('3. Warehouse Master — Add Products Only, Add/Edit Batches Anytime, Full Warehouse Flow', () => {
    it.each([
      // Add products & product setup
      [MasterDataController, 'createUnifiedItem'],
      [MasterDataController, 'createFinishedProduct'],
      [MasterDataController, 'createRawMaterial'],
      [MasterDataController, 'createPackingMaterial'],
      [MasterDataController, 'createProductCategory'],
      [MasterDataController, 'createPackSize'],
      [MasterDataController, 'createUom'],
      // Add & edit batch numbers anytime
      [BatchesController, 'getBatchesForProduct'],
      [BatchesController, 'createBatch'],
      [BatchesController, 'updateBatch'],
      [BatchesController, 'setActiveBatch'],
      // Industry-standard warehouse operations
      [MasterDataController, 'createWarehouseLocation'],
      [MasterDataController, 'updateWarehouseLocation'],
      [GoodsReceiptController, 'getGoodsReceipts'],
      [GoodsReceiptController, 'createGoodsReceipt'],
      [GoodsReceiptController, 'updateQcInspection'],
      [GatePassController, 'findAll'],
      [GatePassController, 'create'],
      [IntercompanyController, 'executeTransfer'],
      [IntercompanyController, 'getSourceStock'],
      [SalesOrdersController, 'findAll'],
      [SalesOrdersController, 'toggleAcknowledgement'],
      [SalesInvoicesController, 'findAll'],
      [OperationalPoController, 'getPurchaseOrders'],
    ])('allows Warehouse Master action %s#%s', (ctrl, method) => {
      expect(checkRouteAccess(ctrl, method, warehouseMasterUser)).toBe(true);
    });

    it.each([
      // Strictly forbid product edit & delete
      [MasterDataController, 'updateFinishedProduct'],
      [MasterDataController, 'deleteFinishedProduct'],
      [MasterDataController, 'deleteBulkFinishedProducts'],
      [MasterDataController, 'purgeAllFinishedProducts'],
      [MasterDataController, 'updateRawMaterial'],
      [MasterDataController, 'deleteRawMaterial'],
      [MasterDataController, 'updatePackingMaterial'],
      [MasterDataController, 'deletePackingMaterial'],
      // Strictly forbid batch deletion
      [BatchesController, 'deleteBatch'],
      // Strictly forbid stock deletion/purge
      [WarehouseStockController, 'deleteStockRecord'],
      [WarehouseStockController, 'deleteBulkStock'],
      [WarehouseStockController, 'purgeAllStock'],
      // Strictly forbid financial/accounting & commercial price/order editing or deletion
      [FinancialTransactionsController, 'createCashPayment'],
      [FinancialTransactionsController, 'deleteTransaction'],
      [ExpenseManagementController, 'createHead'],
      [SalesOrdersController, 'create'],
      [SalesOrdersController, 'update'],
      [SalesOrdersController, 'deleteOrder'],
      [SalesInvoicesController, 'create'],
      [SalesInvoicesController, 'deleteInvoice'],
      [MasterDataController, 'createUser'],
      [MasterDataController, 'updateRole'],
    ])('forbids Warehouse Master action %s#%s', (ctrl, method) => {
      expect(() => checkRouteAccess(ctrl, method, warehouseMasterUser)).toThrow(ForbiddenException);
    });
  });
});
