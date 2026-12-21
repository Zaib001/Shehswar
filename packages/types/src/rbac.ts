/**
 * SHEHSWAR ONE360 - Canonical RBAC Catalog & Standard Role Definitions
 *
 * Shared across @shehswar/database (seeds), apps/api (bootstrap + guards),
 * and apps/web (role management, route visibility, and UI action guards).
 */
import { Action, Resource } from './enums.js';

export const RBAC_STANDARD_ACTIONS: Action[] = [
  Action.VIEW,
  Action.CREATE,
  Action.EDIT,
  Action.DELETE,
  Action.SUBMIT,
  Action.APPROVE,
  Action.REJECT,
  Action.PRINT,
  Action.EXPORT,
  Action.IMPORT,
];

export interface SensitivePermissionDef {
  resource: Resource;
  action: Action | string;
  code: string;
  description: string;
}

export const SENSITIVE_PERMISSION_DEFINITIONS: SensitivePermissionDef[] = [
  {
    resource: Resource.COMPANY,
    action: 'cross_company_view',
    code: 'company:cross_company_view',
    description: 'Can view consolidated multi-company transactions',
  },
  {
    resource: Resource.COSTING,
    action: Action.VIEW_COST,
    code: 'costing:view_cost',
    description: 'Can view parent manufacturing cost',
  },
  {
    resource: Resource.COSTING,
    action: Action.VIEW_MARGIN,
    code: 'costing:view_margin',
    description: 'Can view parent margins and profit breakdown',
  },
  {
    resource: Resource.FORMULA_BOM,
    action: Action.EDIT_FORMULA,
    code: 'formula_bom:edit_formula',
    description: 'Can create or modify production formulas',
  },
  {
    resource: Resource.FORMULA_BOM,
    action: Action.APPROVE_FORMULA,
    code: 'formula_bom:approve_formula',
    description: 'Can approve and lock production formulas',
  },
  {
    resource: Resource.SALES_ORDER,
    action: Action.MODIFY_PRICE,
    code: 'sales_order:modify_price',
    description: 'Can override base price list',
  },
  {
    resource: Resource.DEALER,
    action: Action.MODIFY_CREDIT_LIMIT,
    code: 'dealer:modify_credit_limit',
    description: 'Can modify dealer credit limits',
  },
  {
    resource: Resource.DEALER,
    action: Action.APPROVE_CREDIT_OVERRIDE,
    code: 'dealer:approve_credit_override',
    description: 'Can approve sales order exceeding credit limit',
  },
  {
    resource: Resource.FINISHED_BATCH,
    action: Action.RELEASE_BATCH,
    code: 'finished_batch:release_batch',
    description: 'Can release finished product batch for dispatch',
  },
  {
    resource: Resource.FINISHED_BATCH,
    action: Action.RECALL_BATCH,
    code: 'finished_batch:recall_batch',
    description: 'Can recall batch from distribution',
  },
  {
    resource: Resource.WAREHOUSE,
    action: Action.ADJUST_STOCK,
    code: 'warehouse:adjust_stock',
    description: 'Can manually adjust or reconcile physical warehouse stock',
  },
  {
    resource: Resource.AUDIT_LOG,
    action: Action.VIEW_AUDIT_LOGS,
    code: 'audit_log:view_audit_logs',
    description: 'Can view immutable security audit logs',
  },
];

export interface StandardRoleDefinition {
  code: string;
  name: string;
  description: string;
  isSystem: boolean;
  /** Grants every non-tenant permission (or all for Super Admin). */
  grantAllNonTenant?: boolean;
  grantAll?: boolean;
  permissionCodes: string[];
}

function permsFor(resource: Resource | string, actions: Array<Action | string>): string[] {
  return actions.map((action) => `${resource}:${action}`);
}

const ENTRY_ADD_PRINT_EXPORT = [
  Action.VIEW,
  Action.CREATE,
  Action.SUBMIT,
  Action.PRINT,
  Action.EXPORT,
];

const VIEW_PRINT_EXPORT = [Action.VIEW, Action.PRINT, Action.EXPORT];

export const ACCOUNTANT_PERMISSION_CODES: string[] = Array.from(
  new Set([
    // Financial, vouchers, expenses, PR, receipts — add & print/export ONLY (NO edit, NO delete)
    ...permsFor(Resource.ACCOUNTING, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.EXPENSE_CONTROL, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.PROVISIONAL_RECEIPT, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.COLLECTION, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.INVOICE, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.PURCHASE_ORDER, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.SALES_ORDER, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.DEALER, [Action.VIEW, Action.CREATE, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.VENDOR, [Action.VIEW, Action.CREATE, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.EMPLOYEE_COST, ENTRY_ADD_PRINT_EXPORT),
    ...permsFor(Resource.PAYMENT_TERM, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.TAX_CATEGORY, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.CREDIT_CONTROL, VIEW_PRINT_EXPORT),
    ...permsFor(Resource.REPORT, VIEW_PRINT_EXPORT),
    ...permsFor(Resource.COSTING, [Action.VIEW, Action.VIEW_COST, Action.VIEW_MARGIN, Action.PRINT, Action.EXPORT]),
  ]),
);

export const WAREHOUSE_MASTER_PERMISSION_CODES: string[] = Array.from(
  new Set([
    // Products: ADD ONLY (NO finished_product:edit, NO finished_product:delete)
    ...permsFor(Resource.FINISHED_PRODUCT, [Action.VIEW, Action.CREATE, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.RAW_MATERIAL, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.PACKING_MATERIAL, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.PRODUCT_CATEGORY, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.MATERIAL_CATEGORY, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.PACK_SIZE, [Action.VIEW, Action.CREATE]),
    ...permsFor(Resource.UNIT_OF_MEASURE, [Action.VIEW, Action.CREATE]),

    // Batch numbers: ADD + EDIT ANYTIME (NO finished_batch:delete)
    ...permsFor(Resource.FINISHED_BATCH, [
      Action.VIEW,
      Action.CREATE,
      Action.EDIT,
      Action.RELEASE_BATCH,
      Action.PRINT,
      Action.EXPORT,
    ]),
    ...permsFor(Resource.PRODUCTION_BATCH, [Action.VIEW, Action.CREATE, Action.EDIT, Action.PRINT]),

    // Industry-standard warehouse flow: Stock, GRN, QC, Gate Pass/Dispatch, Intercompany Transfers
    ...permsFor(Resource.WAREHOUSE, [Action.VIEW, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.WAREHOUSE_LOCATION, [Action.VIEW, Action.CREATE, Action.EDIT]),
    ...permsFor(Resource.GOODS_RECEIPT, [Action.VIEW, Action.CREATE, Action.SUBMIT, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.QC_INSPECTION, [Action.VIEW, Action.CREATE, Action.EDIT, Action.SUBMIT, Action.PRINT]),
    ...permsFor(Resource.DISPATCH, [Action.VIEW, Action.CREATE, Action.SUBMIT, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.INTERCOMPANY_ORDER, [
      Action.VIEW,
      Action.CREATE,
      Action.SUBMIT,
      Action.PRINT,
      Action.EXPORT,
    ]),

    // Order / Delivery visibility without commercial edit/delete
    ...permsFor(Resource.PURCHASE_ORDER, [Action.VIEW, Action.PRINT]),
    ...permsFor(Resource.SALES_ORDER, [Action.VIEW, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.INVOICE, [Action.VIEW, Action.PRINT, Action.EXPORT]),
    ...permsFor(Resource.VEHICLE, [Action.VIEW, Action.PRINT]),
    ...permsFor(Resource.REASON_CODE, [Action.VIEW]),
  ]),
);

export const STANDARD_ROLE_DEFINITIONS: StandardRoleDefinition[] = [
  {
    code: 'ROLE_SUPER_ADMIN',
    name: 'Super Administrator',
    description: 'Complete unrestricted platform & tenant administration access.',
    isSystem: true,
    grantAll: true,
    permissionCodes: [],
  },
  {
    code: 'ROLE_COMPANY_ADMIN',
    name: 'Admin',
    description: 'Full unrestricted access across all modules, users, roles, entries, and settings.',
    isSystem: true,
    grantAllNonTenant: true,
    permissionCodes: [],
  },
  {
    code: 'ROLE_ACCOUNTANT',
    name: 'Accountant',
    description: 'View ledgers & reports and add new financial/purchase/sales entries, without editing or deleting records.',
    isSystem: true,
    permissionCodes: ACCOUNTANT_PERMISSION_CODES,
  },
  {
    code: 'ROLE_WAREHOUSE_MASTER',
    name: 'Warehouse Master',
    description:
      'Add products (no product edit/delete), add & edit batch numbers anytime (no batch delete), and run GRN, QC, stock, gate pass, transfer, and dispatch operations.',
    isSystem: true,
    permissionCodes: WAREHOUSE_MASTER_PERMISSION_CODES,
  },
  {
    code: 'ROLE_SALES_OFFICER',
    name: 'Sales Officer / Field Officer',
    description: 'Field execution: Dealer order booking, PR submission, visit logging, and territory performance.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.DEALER, [Action.VIEW, Action.CREATE, Action.EDIT, Action.EXPORT]),
      ...permsFor(Resource.SALES_ORDER, [Action.VIEW, Action.CREATE, Action.EDIT, Action.SUBMIT, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.INVOICE, [Action.VIEW, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.COLLECTION, [Action.VIEW, Action.PRINT]),
      ...permsFor(Resource.PROVISIONAL_RECEIPT, [Action.VIEW, Action.CREATE, Action.SUBMIT, Action.PRINT]),
      ...permsFor(Resource.CREDIT_CONTROL, [Action.VIEW]),
      ...permsFor(Resource.FINISHED_PRODUCT, [Action.VIEW]),
      ...permsFor(Resource.FINISHED_BATCH, [Action.VIEW]),
      ...permsFor(Resource.WAREHOUSE, [Action.VIEW]),
      ...permsFor(Resource.REPORT, [Action.VIEW]),
    ],
  },
  {
    code: 'ROLE_AREA_MANAGER',
    name: 'Area Manager',
    description: 'Regional supervision, order approvals, and dealer management.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.DEALER, [Action.VIEW, Action.CREATE, Action.EDIT, Action.APPROVE, Action.EXPORT]),
      ...permsFor(Resource.SALES_ORDER, [
        Action.VIEW,
        Action.CREATE,
        Action.EDIT,
        Action.SUBMIT,
        Action.APPROVE,
        Action.REJECT,
        Action.PRINT,
        Action.EXPORT,
      ]),
      ...permsFor(Resource.INVOICE, [Action.VIEW, Action.CREATE, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.COLLECTION, [Action.VIEW, Action.CREATE, Action.SUBMIT, Action.PRINT]),
      ...permsFor(Resource.PROVISIONAL_RECEIPT, [Action.VIEW, Action.CREATE, Action.SUBMIT, Action.PRINT]),
      ...permsFor(Resource.CREDIT_CONTROL, [Action.VIEW, Action.APPROVE]),
      ...permsFor(Resource.EMPLOYEE_COST, [Action.VIEW]),
      ...permsFor(Resource.FINISHED_PRODUCT, [Action.VIEW]),
      ...permsFor(Resource.FINISHED_BATCH, [Action.VIEW]),
      ...permsFor(Resource.WAREHOUSE, [Action.VIEW]),
      ...permsFor(Resource.REPORT, [Action.VIEW, Action.PRINT, Action.EXPORT]),
    ],
  },
  {
    code: 'ROLE_BUSINESS_MANAGER',
    name: 'Business Manager',
    description: 'Regional commercial oversight: Read-only financial ledgers, Stage-1 regional sales order approvals, regional employee expense approvals, and reporting.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.DEALER, [Action.VIEW, Action.CREATE, Action.EDIT, Action.APPROVE, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.SALES_ORDER, [Action.VIEW, Action.CREATE, Action.EDIT, Action.SUBMIT, Action.APPROVE, Action.REJECT, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.INVOICE, [Action.VIEW, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.COLLECTION, [Action.VIEW, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.PROVISIONAL_RECEIPT, [Action.VIEW, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.CREDIT_CONTROL, [Action.VIEW, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.EMPLOYEE_COST, [Action.VIEW, Action.APPROVE, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.FINISHED_PRODUCT, [Action.VIEW]),
      ...permsFor(Resource.FINISHED_BATCH, [Action.VIEW]),
      ...permsFor(Resource.WAREHOUSE, [Action.VIEW]),
      ...permsFor(Resource.REPORT, [Action.VIEW, Action.PRINT, Action.EXPORT]),
    ],
  },
  {
    code: 'ROLE_FINANCE_MGR',
    name: 'Finance Manager',
    description: 'Financial control, vouchers, PO/SO financial approval, costing & margin analysis.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.ACCOUNTING, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.EXPENSE_CONTROL, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.PROVISIONAL_RECEIPT, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.COLLECTION, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.INVOICE, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.PURCHASE_ORDER, [Action.VIEW, Action.APPROVE, Action.REJECT, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.SALES_ORDER, [Action.VIEW, Action.APPROVE, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.VENDOR, [Action.VIEW, Action.APPROVE]),
      ...permsFor(Resource.DEALER, [Action.VIEW, Action.APPROVE, Action.MODIFY_CREDIT_LIMIT, Action.APPROVE_CREDIT_OVERRIDE]),
      ...permsFor(Resource.CREDIT_CONTROL, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.EMPLOYEE_COST, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.PAYMENT_TERM, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.TAX_CATEGORY, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.COSTING, [Action.VIEW, Action.VIEW_COST, Action.VIEW_MARGIN, Action.PRINT, Action.EXPORT]),
      ...permsFor(Resource.REPORT, [Action.VIEW, Action.PRINT, Action.EXPORT]),
      'audit_log:view',
    ],
  },
  {
    code: 'ROLE_PROCUREMENT_MGR',
    name: 'Procurement Manager',
    description: 'Full procurement, vendor, RFQ, quotation, PO, and material receiving oversight.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.VENDOR, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.PURCHASE_REQUISITION, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.RFQ, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.QUOTATION, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.QUOTATION_COMPARISON, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.PURCHASE_ORDER, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.GOODS_RECEIPT, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.VENDOR_PERFORMANCE, [Action.VIEW, Action.EXPORT]),
      ...permsFor(Resource.RAW_MATERIAL, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.PACKING_MATERIAL, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.MATERIAL_CATEGORY, RBAC_STANDARD_ACTIONS),
      ...permsFor(Resource.UNIT_OF_MEASURE, [Action.VIEW]),
      ...permsFor(Resource.WAREHOUSE, [Action.VIEW]),
      'audit_log:view',
    ],
  },
  {
    code: 'ROLE_WAREHOUSE_USER',
    name: 'Warehouse Operator',
    description: 'Standard warehouse receiving, GRN, QC, gate pass, and dispatch execution.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.GOODS_RECEIPT, [Action.VIEW, Action.CREATE, Action.EDIT, Action.SUBMIT, Action.PRINT]),
      ...permsFor(Resource.QC_INSPECTION, [Action.VIEW, Action.CREATE, Action.EDIT, Action.SUBMIT]),
      ...permsFor(Resource.DISPATCH, [Action.VIEW, Action.CREATE, Action.SUBMIT, Action.PRINT]),
      ...permsFor(Resource.INTERCOMPANY_ORDER, [Action.VIEW, Action.CREATE, Action.PRINT]),
      ...permsFor(Resource.PURCHASE_ORDER, [Action.VIEW]),
      ...permsFor(Resource.SALES_ORDER, [Action.VIEW, Action.PRINT]),
      ...permsFor(Resource.WAREHOUSE, [Action.VIEW]),
      ...permsFor(Resource.WAREHOUSE_LOCATION, [Action.VIEW, Action.CREATE, Action.EDIT]),
      ...permsFor(Resource.FINISHED_PRODUCT, [Action.VIEW]),
      ...permsFor(Resource.FINISHED_BATCH, [Action.VIEW, Action.CREATE, Action.EDIT]),
    ],
  },
  {
    code: 'ROLE_DEPT_USER',
    name: 'Department User',
    description: 'Internal department purchase requisitions and stock requests.',
    isSystem: false,
    permissionCodes: [
      ...permsFor(Resource.PURCHASE_REQUISITION, [Action.VIEW, Action.CREATE, Action.EDIT, Action.SUBMIT]),
      ...permsFor(Resource.PURCHASE_ORDER, [Action.VIEW]),
      ...permsFor(Resource.WAREHOUSE, [Action.VIEW]),
    ],
  },
];
