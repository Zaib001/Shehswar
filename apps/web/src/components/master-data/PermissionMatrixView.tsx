'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useToast } from '../../context/toast-context';
import { hasPermission } from '../../lib/rbac';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  Button,
  Select,
  Badge,
} from '../ui';
import { IconShield, IconCheck, IconRefresh } from '../icons';

interface DbPermission {
  id: string;
  resource: string;
  action: string;
  code: string;
  description?: string;
  isSensitive?: boolean;
}

interface DbRole {
  id: string;
  code: string;
  name: string;
  description?: string;
  isSystem?: boolean;
  rolePermissions?: { permissionId: string; permission?: DbPermission }[];
}

const STANDARD_MATRIX_ACTIONS = ['view', 'create', 'edit', 'delete', 'submit', 'approve', 'print', 'export'] as const;

const RESOURCE_LABELS: Record<string, string> = {
  finished_product: 'Finished Products Catalog',
  finished_batch: 'Product Batches & Batch Numbers',
  raw_material: 'Raw Materials',
  packing_material: 'Packing Materials',
  product_category: 'Product Categories',
  material_category: 'Material Categories',
  pack_size: 'Pack Sizes',
  unit_of_measure: 'Units of Measure',
  warehouse: 'Warehouses & Stock Records',
  warehouse_location: 'Warehouse Locations / Bins',
  goods_receipt: 'Goods Receipt Notes (GRN)',
  qc_inspection: 'QC Inspection & Quarantine',
  dispatch: 'Gate Passes & Dispatch Flow',
  intercompany_order: 'Intercompany Stock Transfers',
  purchase_order: 'Purchases & Purchase Orders',
  vendor: 'Vendors / Suppliers',
  sales_order: 'Sales Orders',
  invoice: 'Sales Invoices & Returns',
  dealer: 'Dealers & Credit Balances',
  collection: 'Dealer & Vendor Receipts',
  provisional_receipt: 'Provisional Receipts (PR)',
  accounting: 'Finance, Vouchers & Ledgers',
  expense_control: 'Expense & Liability Management',
  credit_control: 'Credit Control & Risk Limits',
  employee_cost: 'Employee Cost & Expenses',
  costing: 'Product Costing & Margins',
  formula_bom: 'BOM / Formula Recipes',
  report: 'Consolidated & Audit Reports',
  user: 'User Accounts',
  role: 'Roles & Access Policies',
  setting: 'System & Document Settings',
};

export const PermissionMatrixView: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const canEditRoles = hasPermission(user, 'role:edit');

  const [roles, setRoles] = useState<DbRole[]>([]);
  const [permissions, setPermissions] = useState<DbPermission[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [checkedPermissionIds, setCheckedPermissionIds] = useState<Set<string>>(new Set());
  const [resourceFilter, setResourceFilter] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  const loadMatrix = useCallback(async () => {
    setIsLoading(true);
    try {
      const [rolesData, permsData] = await Promise.all([
        ApiClient.get<DbRole[]>('/api/v1/master-data/roles'),
        ApiClient.get<DbPermission[]>('/api/v1/master-data/permissions'),
      ]);
      const loadedRoles = Array.isArray(rolesData) ? rolesData : [];
      const loadedPerms = Array.isArray(permsData) ? permsData : [];
      setRoles(loadedRoles);
      setPermissions(loadedPerms);

      setSelectedRoleId((prev) => {
        if (prev && loadedRoles.some((r) => r.id === prev)) return prev;
        const preferred =
          loadedRoles.find((r) => r.code === 'ROLE_ACCOUNTANT') ||
          loadedRoles.find((r) => r.code === 'ROLE_WAREHOUSE_MASTER') ||
          loadedRoles[0];
        return preferred?.id || '';
      });
    } catch (err: any) {
      showToast({
        title: 'Load Failed',
        message: err?.message || 'Unable to load roles and permissions matrix.',
        type: 'error',
      });
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadMatrix();
  }, [loadMatrix]);

  const currentRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) || null,
    [roles, selectedRoleId],
  );

  useEffect(() => {
    if (!currentRole) {
      setCheckedPermissionIds(new Set());
      return;
    }
    const ids = new Set<string>(
      (currentRole.rolePermissions || []).map((rp) => rp.permissionId || rp.permission?.id || '').filter(Boolean),
    );
    setCheckedPermissionIds(ids);
  }, [currentRole]);

  const permIndex = useMemo(() => {
    const map = new Map<string, DbPermission>();
    permissions.forEach((p) => {
      map.set(`${p.resource}:${p.action}`, p);
    });
    return map;
  }, [permissions]);

  const resourcesList = useMemo(() => {
    const present = new Set(permissions.map((p) => p.resource));
    const ordered = Object.keys(RESOURCE_LABELS).filter((r) => present.has(r));
    const extras = Array.from(present).filter((r) => !RESOURCE_LABELS[r]).sort();
    const combined = [...ordered, ...extras];
    if (!resourceFilter.trim()) return combined;
    const q = resourceFilter.toLowerCase();
    return combined.filter(
      (r) => r.toLowerCase().includes(q) || (RESOURCE_LABELS[r] || '').toLowerCase().includes(q),
    );
  }, [permissions, resourceFilter]);

  const sensitivePermissions = useMemo(
    () => permissions.filter((p) => p.isSensitive),
    [permissions],
  );

  const togglePermId = (permId: string) => {
    if (!canEditRoles) return;
    setCheckedPermissionIds((prev) => {
      const next = new Set(prev);
      if (next.has(permId)) next.delete(permId);
      else next.add(permId);
      return next;
    });
  };

  const toggleRow = (resource: string, grant: boolean) => {
    if (!canEditRoles) return;
    setCheckedPermissionIds((prev) => {
      const next = new Set(prev);
      permissions
        .filter((p) => p.resource === resource)
        .forEach((p) => {
          if (grant) next.add(p.id);
          else next.delete(p.id);
        });
      return next;
    });
  };

  const toggleColumn = (action: string, grant: boolean) => {
    if (!canEditRoles) return;
    setCheckedPermissionIds((prev) => {
      const next = new Set(prev);
      resourcesList.forEach((res) => {
        const perm = permIndex.get(`${res}:${action}`);
        if (perm) {
          if (grant) next.add(perm.id);
          else next.delete(perm.id);
        }
      });
      return next;
    });
  };

  const handleSave = async () => {
    if (!currentRole || !canEditRoles) return;
    setIsSaving(true);
    try {
      await ApiClient.patch(`/api/v1/master-data/roles/${currentRole.id}`, {
        permissionIds: Array.from(checkedPermissionIds),
      });
      showToast({
        title: 'Permissions Updated',
        message: `Saved ${checkedPermissionIds.size} permission(s) for ${currentRole.name}. Users take effect immediately on next login or refresh.`,
        type: 'success',
      });
      await loadMatrix();
    } catch (err: any) {
      showToast({
        title: 'Save Failed',
        message: err?.message || 'Could not update role permissions.',
        type: 'error',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleSyncDefaultRoles = async () => {
    if (!canEditRoles) return;
    setIsSyncing(true);
    try {
      await ApiClient.post('/api/v1/master-data/roles/sync-defaults', {});
      showToast({
        title: 'Default Roles Synchronized',
        message: 'Admin, Accountant, and Warehouse Master roles and canonical permissions synced with database.',
        type: 'success',
      });
      await loadMatrix();
    } catch (err: any) {
      showToast({
        title: 'Sync Failed',
        message: err?.message || 'Failed to synchronize default roles.',
        type: 'error',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <Card>
        <CardHeader style={{ paddingBottom: '0.75rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
            <div>
              <CardTitle style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <IconShield size={22} style={{ color: 'var(--color-primary)' }} />
                Enterprise RBAC Authorization Matrix
              </CardTitle>
              <CardDescription>
                Live database permissions matrix enforced at NestJS API guards and UI action controls.
              </CardDescription>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
              <div style={{ width: '260px' }}>
                <Select
                  value={selectedRoleId}
                  onChange={(e) => setSelectedRoleId(e.target.value)}
                  options={roles.map((r) => ({ value: r.id, label: `${r.name} (${r.code})` }))}
                />
              </div>
              {canEditRoles && (
                <>
                  <Button
                    variant="outline"
                    icon={<IconRefresh size={15} />}
                    onClick={handleSyncDefaultRoles}
                    disabled={isSyncing || isLoading}
                  >
                    {isSyncing ? 'Syncing...' : 'Sync Standard Roles'}
                  </Button>
                  <Button
                    variant="primary"
                    icon={<IconCheck size={16} />}
                    onClick={handleSave}
                    disabled={isSaving || !currentRole}
                  >
                    {isSaving ? 'Saving Policy...' : 'Save Permissions'}
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: '0.9rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.9rem', color: 'var(--text-muted)' }}>
                Role: <strong style={{ color: 'var(--text-primary)' }}>{currentRole?.name || '—'}</strong>
              </span>
              {currentRole && (
                <Badge variant="info">
                  {checkedPermissionIds.size} / {permissions.length} granted
                </Badge>
              )}
              {currentRole?.description && (
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  — {currentRole.description}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
              <input
                type="text"
                placeholder="Filter modules..."
                value={resourceFilter}
                onChange={(e) => setResourceFilter(e.target.value)}
                style={{
                  padding: '0.35rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-subtle)',
                  fontSize: '0.82rem',
                  background: 'var(--bg-card)',
                }}
              />
              {canEditRoles && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setCheckedPermissionIds(new Set(permissions.map((p) => p.id)))}
                  >
                    Grant All
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setCheckedPermissionIds(new Set())}>
                    Revoke All
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ background: 'var(--bg-card-subtle)', borderBottom: '2px solid var(--border-subtle)' }}>
                <th style={{ padding: '0.85rem 1rem', fontWeight: 600, color: 'var(--text-primary)', minWidth: '230px' }}>
                  ERP Module / Resource
                </th>
                {STANDARD_MATRIX_ACTIONS.map((action) => (
                  <th
                    key={action}
                    style={{
                      padding: '0.65rem',
                      textAlign: 'center',
                      fontWeight: 600,
                      fontSize: '0.82rem',
                      textTransform: 'capitalize',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <div>{action}</div>
                    {canEditRoles && (
                      <div style={{ display: 'flex', justifyContent: 'center', gap: '4px', marginTop: '2px' }}>
                        <button
                          type="button"
                          onClick={() => toggleColumn(action, true)}
                          style={{
                            fontSize: '0.65rem',
                            color: 'var(--color-primary)',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                          }}
                        >
                          All
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleColumn(action, false)}
                          style={{
                            fontSize: '0.65rem',
                            color: 'var(--text-muted)',
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                          }}
                        >
                          None
                        </button>
                      </div>
                    )}
                  </th>
                ))}
                {canEditRoles && (
                  <th style={{ padding: '0.65rem', textAlign: 'center', fontWeight: 600, fontSize: '0.82rem' }}>
                    Row
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={10} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                    Loading database permissions matrix...
                  </td>
                </tr>
              ) : (
                resourcesList.map((resource, idx) => (
                  <tr
                    key={resource}
                    style={{
                      borderBottom: '1px solid var(--border-subtle)',
                      background: idx % 2 === 0 ? 'transparent' : 'var(--bg-card-subtle)',
                    }}
                  >
                    <td style={{ padding: '0.7rem 1rem', fontWeight: 500, color: 'var(--text-primary)' }}>
                      <div>{RESOURCE_LABELS[resource] || resource.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}</div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>{resource}</div>
                    </td>
                    {STANDARD_MATRIX_ACTIONS.map((action) => {
                      const perm = permIndex.get(`${resource}:${action}`);
                      if (!perm) {
                        return (
                          <td key={action} style={{ padding: '0.65rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                            —
                          </td>
                        );
                      }
                      const checked = checkedPermissionIds.has(perm.id);
                      return (
                        <td key={action} style={{ padding: '0.65rem', textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!canEditRoles}
                            onChange={() => togglePermId(perm.id)}
                            title={perm.code}
                            style={{
                              width: '17px',
                              height: '17px',
                              cursor: canEditRoles ? 'pointer' : 'not-allowed',
                              accentColor: action === 'delete' ? '#dc2626' : 'var(--color-primary)',
                            }}
                          />
                        </td>
                      );
                    })}
                    {canEditRoles && (
                      <td style={{ padding: '0.65rem', textAlign: 'center' }}>
                        <div style={{ display: 'flex', gap: '4px', justifyContent: 'center' }}>
                          <button
                            type="button"
                            onClick={() => toggleRow(resource, true)}
                            style={{
                              fontSize: '0.7rem',
                              padding: '2px 6px',
                              background: 'var(--bg-card)',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: '4px',
                              cursor: 'pointer',
                            }}
                          >
                            All
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleRow(resource, false)}
                            style={{
                              fontSize: '0.7rem',
                              padding: '2px 6px',
                              background: 'var(--bg-card)',
                              border: '1px solid var(--border-subtle)',
                              borderRadius: '4px',
                              cursor: 'pointer',
                            }}
                          >
                            None
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {sensitivePermissions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle style={{ fontSize: '1rem' }}>Special & Sensitive Domain Authorities</CardTitle>
            <CardDescription>
              High-control permissions including batch release, price overrides, credit overrides, and stock adjustment.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: '0.65rem' }}>
              {sensitivePermissions.map((sp) => {
                const checked = checkedPermissionIds.has(sp.id);
                return (
                  <label
                    key={sp.id}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.6rem',
                      padding: '0.65rem',
                      borderRadius: '8px',
                      border: '1px solid var(--border-subtle)',
                      background: checked ? 'rgba(59, 130, 246, 0.06)' : 'var(--bg-card-subtle)',
                      cursor: canEditRoles ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!canEditRoles}
                      onChange={() => togglePermId(sp.id)}
                      style={{ marginTop: '3px', accentColor: 'var(--color-primary)' }}
                    />
                    <div>
                      <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>
                        {sp.code}
                      </div>
                      <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>{sp.description}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
