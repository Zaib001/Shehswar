/**
 * SHEHSWAR ONE360 - Frontend RBAC Utilities & Canonical Route Guard
 *
 * Single source of truth used by Sidebar navigation filtering, page route guards,
 * Role & Permission management screens, and UI action button visibility.
 */
import type { AuthUser } from '@shehswar/types';

export interface RoutePermissionResult {
  permitted: boolean;
  requiredPermission?: string;
}

export function isSuperOrCompanyAdmin(user?: AuthUser | null): boolean {
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const roles = user.roles || [];
  return roles.includes('ROLE_SUPER_ADMIN') || roles.includes('ROLE_COMPANY_ADMIN');
}

export function hasRole(user: AuthUser | null | undefined, ...roleCodes: string[]): boolean {
  if (!user) return false;
  const roles = user.roles || [];
  return roleCodes.some((code) => roles.includes(code));
}

export function hasPermission(user: AuthUser | null | undefined, permissionCode: string): boolean {
  if (!user) return false;
  if (isSuperOrCompanyAdmin(user) && !permissionCode.startsWith('tenant:')) return true;
  if (user.isSuperAdmin || hasRole(user, 'ROLE_SUPER_ADMIN')) return true;
  return Array.isArray(user.permissions) && user.permissions.includes(permissionCode);
}

export function hasAnyPermission(user: AuthUser | null | undefined, permissionCodes: string[]): boolean {
  if (!user) return false;
  if (user.isSuperAdmin || hasRole(user, 'ROLE_SUPER_ADMIN')) return true;
  if (isSuperOrCompanyAdmin(user) && permissionCodes.some((c) => !c.startsWith('tenant:'))) return true;
  const perms = user.permissions || [];
  return permissionCodes.some((code) => perms.includes(code));
}

export function isRoutePermittedForUser(route: string, user?: AuthUser | null): RoutePermissionResult {
  if (!user) return { permitted: false, requiredPermission: 'authenticated' };
  if (user.isSuperAdmin || hasRole(user, 'ROLE_SUPER_ADMIN')) {
    return { permitted: true };
  }

  switch (route) {
    case 'dashboard':
    case 'notifications':
      return { permitted: true };

    case 'showroom':
      return { permitted: Boolean(user.isSuperAdmin), requiredPermission: 'admin:super_admin' };

    // Enterprise Structure
    case 'organizations':
      return { permitted: hasPermission(user, 'organization:view'), requiredPermission: 'organization:view' };
    case 'companies':
      return {
        permitted: hasAnyPermission(user, ['company:create', 'company:edit', 'organization:view']),
        requiredPermission: 'company:edit',
      };
    case 'plants':
      return { permitted: hasPermission(user, 'plant:view'), requiredPermission: 'plant:view' };
    case 'branches':
      return { permitted: hasPermission(user, 'branch:view'), requiredPermission: 'branch:view' };
    case 'departments':
      return { permitted: hasPermission(user, 'department:view'), requiredPermission: 'department:view' };
    case 'employees':
      return {
        permitted: hasAnyPermission(user, ['employee:view', 'employee_cost:view']),
        requiredPermission: 'employee:view',
      };
    case 'vehicles':
      return { permitted: hasPermission(user, 'vehicle:view'), requiredPermission: 'vehicle:view' };
    case 'intercompany-pricing':
      return {
        permitted: hasAnyPermission(user, ['intercompany_pricing:view', 'intercompany_pricing:modify_intercompany_price']),
        requiredPermission: 'intercompany_pricing:view',
      };

    // Products & Items Master
    case 'all-products':
    case 'finished-products':
      return {
        permitted: hasAnyPermission(user, ['finished_product:view', 'finished_product:create', 'finished_product:edit']),
        requiredPermission: 'finished_product:view',
      };
    case 'raw-materials':
      return {
        permitted: hasAnyPermission(user, ['raw_material:view', 'raw_material:create']),
        requiredPermission: 'raw_material:view',
      };
    case 'packing-materials':
      return {
        permitted: hasAnyPermission(user, ['packing_material:view', 'packing_material:create']),
        requiredPermission: 'packing_material:view',
      };
    case 'product-categories':
      return {
        permitted: hasAnyPermission(user, ['product_category:view', 'product_category:create']),
        requiredPermission: 'product_category:view',
      };
    case 'material-categories':
      return {
        permitted: hasAnyPermission(user, ['material_category:view', 'material_category:create']),
        requiredPermission: 'material_category:view',
      };
    case 'pack-sizes':
      return {
        permitted: hasAnyPermission(user, ['pack_size:view', 'pack_size:create']),
        requiredPermission: 'pack_size:view',
      };
    case 'uoms':
      return {
        permitted: hasAnyPermission(user, ['unit_of_measure:view', 'unit_of_measure:create', 'uom:view']),
        requiredPermission: 'unit_of_measure:view',
      };

    // Costing & Formulas
    case 'product-costing':
      return {
        permitted: hasAnyPermission(user, ['costing:edit', 'costing:create', 'formula_bom:edit_formula']),
        requiredPermission: 'costing:view',
      };
    case 'formula-boms':
      return {
        permitted: hasAnyPermission(user, ['formula_bom:view', 'formula_bom:edit_formula']),
        requiredPermission: 'formula_bom:view',
      };
    case 'qc-specifications':
      return {
        permitted: hasAnyPermission(user, ['qc_specification:view', 'qc_inspection:view']),
        requiredPermission: 'qc_specification:view',
      };
    case 'production-lines':
      return { permitted: hasPermission(user, 'production_line:view'), requiredPermission: 'production_line:view' };
    case 'shifts':
      return { permitted: hasPermission(user, 'shift:view'), requiredPermission: 'shift:view' };
    case 'warehouse-locations':
      return {
        permitted: hasAnyPermission(user, ['warehouse_location:view', 'warehouse:view']),
        requiredPermission: 'warehouse_location:view',
      };
    case 'payment-terms':
      return {
        permitted: hasAnyPermission(user, ['payment_term:view', 'accounting:view']),
        requiredPermission: 'payment_term:view',
      };
    case 'tax-categories':
      return {
        permitted: hasAnyPermission(user, ['tax_category:view', 'accounting:view']),
        requiredPermission: 'tax_category:view',
      };
    case 'reason-codes':
      return { permitted: hasPermission(user, 'reason_code:view'), requiredPermission: 'reason_code:view' };

    // Procurement & Purchases
    case 'procurement-vendors':
      return { permitted: hasPermission(user, 'vendor:view'), requiredPermission: 'vendor:view' };
    case 'procurement-pr':
      return { permitted: hasPermission(user, 'purchase_requisition:view'), requiredPermission: 'purchase_requisition:view' };
    case 'procurement-rfq':
      return { permitted: hasPermission(user, 'rfq:view'), requiredPermission: 'rfq:view' };
    case 'procurement-quotations':
      return { permitted: hasPermission(user, 'quotation:view'), requiredPermission: 'quotation:view' };
    case 'procurement-comparison':
      return { permitted: hasPermission(user, 'quotation_comparison:view'), requiredPermission: 'quotation_comparison:view' };
    case 'procurement-po':
    case 'purchase-orders':
      return { permitted: hasPermission(user, 'purchase_order:view'), requiredPermission: 'purchase_order:view' };
    case 'procurement-grn':
      return {
        permitted: hasAnyPermission(user, ['goods_receipt:view', 'qc_inspection:view']),
        requiredPermission: 'goods_receipt:view',
      };
    case 'procurement-performance':
      return { permitted: hasPermission(user, 'vendor_performance:view'), requiredPermission: 'vendor_performance:view' };
    case 'purchases':
    case 'purchase-returns':
      return {
        permitted: hasAnyPermission(user, ['purchase_order:create', 'accounting:view']),
        requiredPermission: 'purchase_order:create',
      };
    case 'purchase-cash-payments':
      return {
        permitted: hasAnyPermission(user, ['accounting:view', 'collection:view']),
        requiredPermission: 'accounting:view',
      };

    // Sales & Distribution
    case 'rate-lists':
      return {
        permitted: hasAnyPermission(user, ['sales_order:modify_price', 'sales_order:edit', 'sales_order:approve']),
        requiredPermission: 'sales_order:modify_price',
      };
    case 'market-management':
    case 'market-performance':
      return {
        permitted: hasAnyPermission(user, ['region:view', 'sales_order:approve', 'dealer:edit']),
        requiredPermission: 'dealer:edit',
      };
    case 'sales-orders':
      return {
        permitted: hasAnyPermission(user, ['sales_order:view', 'dispatch:view']),
        requiredPermission: 'sales_order:view',
      };
    case 'sales-invoices':
      return {
        permitted: hasAnyPermission(user, ['invoice:view', 'dispatch:view']),
        requiredPermission: 'invoice:view',
      };
    case 'sales-returns':
      return {
        permitted: hasAnyPermission(user, ['invoice:create', 'sales_order:create', 'accounting:view']),
        requiredPermission: 'invoice:create',
      };
    case 'dealers':
      return {
        permitted: hasAnyPermission(user, ['dealer:view', 'accounting:view']),
        requiredPermission: 'dealer:view',
      };
    case 'dealer-payments':
      return {
        permitted: hasAnyPermission(user, ['collection:view', 'accounting:view']),
        requiredPermission: 'collection:view',
      };

    // Finance & Accounting
    case 'finance':
      return { permitted: hasPermission(user, 'accounting:view'), requiredPermission: 'accounting:view' };
    case 'financial-transactions':
    case 'sales-officer-reconciliation':
      return {
        permitted: hasAnyPermission(user, ['accounting:view', 'collection:view', 'provisional_receipt:view']),
        requiredPermission: 'accounting:view',
      };
    case 'expense-management':
      return { permitted: hasPermission(user, 'expense_control:view'), requiredPermission: 'expense_control:view' };
    case 'provisional-receipts':
      return {
        permitted: hasAnyPermission(user, ['provisional_receipt:view', 'collection:view', 'accounting:view']),
        requiredPermission: 'provisional_receipt:view',
      };

    // Credit, Control & Reporting
    case 'credit-control':
    case 'percentage-credit-report':
      return { permitted: hasPermission(user, 'credit_control:view'), requiredPermission: 'credit_control:view' };
    case 'employee-cost':
      return {
        permitted: hasAnyPermission(user, ['employee_cost:view', 'accounting:view']),
        requiredPermission: 'employee_cost:view',
      };
    case 'control-audit':
      return {
        permitted: hasAnyPermission(user, ['audit_log:view', 'sales_order:approve']),
        requiredPermission: 'audit_log:view',
      };
    case 'consolidated-reporting':
      return {
        permitted: hasAnyPermission(user, ['report:view', 'company:cross_company_view']),
        requiredPermission: 'report:view',
      };

    // Warehouse & Logistics
    case 'warehouses':
      return {
        permitted: hasAnyPermission(user, ['warehouse:view', 'warehouse_location:view']),
        requiredPermission: 'warehouse:view',
      };
    case 'warehouse-stock':
      return {
        permitted: hasAnyPermission(user, ['warehouse:view', 'costing:view_cost', 'warehouse:adjust_stock']),
        requiredPermission: 'warehouse:view',
      };
    case 'intercompany-transfers':
      return {
        permitted: hasAnyPermission(user, ['intercompany_order:view', 'warehouse:view']),
        requiredPermission: 'intercompany_order:view',
      };
    case 'gate-passes':
      return {
        permitted: hasAnyPermission(user, ['dispatch:view', 'warehouse:view']),
        requiredPermission: 'dispatch:view',
      };

    // Administration & Security
    case 'users':
      return { permitted: hasPermission(user, 'user:view'), requiredPermission: 'user:view' };
    case 'roles':
    case 'permissions':
      return { permitted: hasPermission(user, 'role:view'), requiredPermission: 'role:view' };
    case 'document-numbering':
      return {
        permitted: hasAnyPermission(user, ['document_sequence:view', 'setting:view']),
        requiredPermission: 'document_sequence:view',
      };
    case 'settings':
      return { permitted: hasPermission(user, 'setting:view'), requiredPermission: 'setting:view' };
    case 'audit-logs':
      return { permitted: hasPermission(user, 'audit_log:view'), requiredPermission: 'audit_log:view' };
    case 'approvals':
      return {
        permitted: hasAnyPermission(user, ['approval_workflow:view', 'approval_workflow:approve']),
        requiredPermission: 'approval_workflow:view',
      };

    default:
      return { permitted: false, requiredPermission: `${route}:view` };
  }
}
