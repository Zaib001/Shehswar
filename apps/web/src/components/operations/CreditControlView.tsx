'use client';

/**
 * SHEHSWAR ONE360 - Hierarchical Credit Control Dashboard & Management
 *
 * Implements authoritative 5-Tier Credit Control:
 *   DEALER → SALES OFFICER → TERRITORY → ZONE → REGION → COMPANY
 *
 * Core Capabilities:
 * - Real-time Credit Exposure vs Limits Dashboard
 * - Dynamic, user-friendly Entity Selectors (No raw UUID entry!)
 * - Live Dealer Financial Summary with Dealer Master single source of truth
 * - Credit Lock alert when Used Credit >= Credit Limit
 * - Configurable Limit Rules (Dealer, SO, Territory, Zone, Region)
 * - Automatic Credit Hold Monitoring
 * - Credit Override Management Approval Workflow
 */
import React, { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useCompany } from '../../context/company-context';
import { useToast } from '../../context/toast-context';
import { hasPermission } from '../../lib/rbac';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  Button,
  Badge,
  TableSkeleton,
  EmptyState,
} from '../ui';
import {
  IconRefresh,
  IconPlus,
  IconDownload,
  IconFileText,
  IconEdit,
} from '../icons';
import { PercentageCreditView } from './PercentageCreditView';
import {
  ConfigureCreditLimitModal,
  CreditLimitInitialTarget,
  CreditTierLevel,
} from './ConfigureCreditLimitModal';
import {
  exportCreditDashboardReportPdf,
  exportCreditDashboardReportCsv,
  exportConfiguredLimitsReportPdf,
  exportConfiguredLimitsReportCsv,
  exportCreditOverridesReportPdf,
  exportCreditOverridesReportCsv,
} from '../../lib/executive-reports-export';

export interface CreditControlViewProps {
  defaultTab?: 'dashboard' | 'limits' | 'targets' | 'overrides' | 'percentage-credit';
}

export const CreditControlView: React.FC<CreditControlViewProps> = ({ defaultTab = 'dashboard' }) => {
  const { user } = useAuth();
  const { activeCompany, activeCompanyId } = useCompany();
  const { showToast } = useToast();

  const canConfigureLimits = Boolean(
    user?.isSuperAdmin ||
    user?.roles?.some((r) => ['ROLE_SUPER_ADMIN', 'ROLE_COMPANY_ADMIN', 'COMPANY_ADMIN', 'ADMIN'].includes(String(r).toUpperCase())) ||
    hasPermission(user, 'credit_control:create') ||
    hasPermission(user, 'dealer:modify_credit_limit'),
  );

  const [activeTab, setActiveTab] = useState<'dashboard' | 'limits' | 'targets' | 'overrides' | 'percentage-credit'>(defaultTab);
  const [loading, setLoading] = useState(false);
  const [companyId, setCompanyId] = useState<string>(
    activeCompanyId && activeCompanyId !== 'ALL' ? activeCompanyId : user?.companyId || '',
  );
  const [companies, setCompanies] = useState<any[]>([]);

  // Data States
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [limitsList, setLimitsList] = useState<any[]>([]);
  const [overrideRequests, setOverrideRequests] = useState<any[]>([]);

  // Redesigned Configure Credit Limit Modal State
  const [isConfigModalOpen, setIsConfigModalOpen] = useState(false);
  const [modalInitialTarget, setModalInitialTarget] = useState<CreditLimitInitialTarget | null>(null);

  // Sync with global header activeCompanyId whenever it changes
  useEffect(() => {
    if (activeCompanyId && activeCompanyId !== 'ALL') {
      setCompanyId(activeCompanyId);
    }
  }, [activeCompanyId]);

  // Load Companies (for parent/super-admin switcher)
  useEffect(() => {
    const fetchCompanies = async () => {
      try {
        const res = await ApiClient.get<any>('/api/v1/master-data/companies?all=true');
        const list = Array.isArray(res) ? res : (res as any)?.data || [];
        setCompanies(list);
        if (list.length > 0 && !companyId) {
          const preferred =
            list.find((c: any) => c.id === activeCompanyId) ||
            list.find((c: any) => c.id === user?.companyId) ||
            list[0];
          if (preferred) setCompanyId(preferred.id);
        }
      } catch {
        if (!companyId && user?.companyId) setCompanyId(user.companyId);
      }
    };
    fetchCompanies();
  }, [user, activeCompanyId, companyId]);

  // Fetch Dashboard, Limits & Overrides
  const fetchData = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    try {
      const [dashRes, limitsRes, overrideRes] = await Promise.all([
        ApiClient.get<any>(`/api/v1/credit/dashboard?companyId=${companyId}`).catch(() => null),
        ApiClient.get<any[]>(`/api/v1/credit/limits?companyId=${companyId}`).catch(() => []),
        activeTab === 'overrides'
          ? ApiClient.get<any[]>(`/api/v1/credit/overrides?companyId=${companyId}`).catch(() => [])
          : Promise.resolve(null),
      ]);

      if (dashRes) setDashboardData((dashRes as any)?.data || dashRes);
      if (limitsRes) setLimitsList((limitsRes as any)?.data || limitsRes || []);
      if (overrideRes) setOverrideRequests((overrideRes as any)?.data || overrideRes || []);
    } catch (err: any) {
      showToast({ type: 'error', title: err.message || 'Failed to load credit control data' });
    } finally {
      setLoading(false);
    }
  }, [companyId, activeTab, showToast]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const openConfigureModal = (target?: CreditLimitInitialTarget | null) => {
    setModalInitialTarget(target || null);
    setIsConfigModalOpen(true);
  };

  const handleOverrideDecision = async (id: string, decision: 'APPROVED' | 'REJECTED') => {
    try {
      if (decision === 'APPROVED') {
        await ApiClient.patch(`/api/v1/credit/overrides/${id}/approve`, {});
        showToast({ type: 'success', title: 'Credit override approved!' });
      } else {
        await ApiClient.patch(`/api/v1/credit/overrides/${id}/reject`, { reason: 'Credit limit cannot be overridden.' });
        showToast({ type: 'info', title: 'Credit override rejected.' });
      }
      fetchData();
    } catch (err: any) {
      showToast({ type: 'error', title: err.message || 'Action failed' });
    }
  };

  const formatPKR = (val: number | string | undefined | null) => {
    const num = Number(val || 0);
    return `PKR ${num.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  };

  const activeCompanyName =
    companies.find((c) => c.id === companyId)?.name || activeCompany?.name || 'Active Company';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
      {/* Header Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 'var(--space-md)',
          padding: '16px 20px',
          backgroundColor: 'var(--bg-surface)',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--border-default)',
        }}
      >
        <div>
          <h1 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 800, color: 'var(--text-primary)', margin: 0 }}>
            Hierarchical Credit Control & Risk Management
          </h1>
          <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--text-secondary)', margin: '4px 0 0 0' }}>
            5-Tier exposure enforcement (Dealer → Sales Officer → Territory → Zone → Region) with Dealer Master synchronization
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {companies.length > 1 && (
            <select
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              style={{
                padding: '6px 12px',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--border-default)',
                fontSize: 'var(--font-size-xs)',
                fontWeight: 600,
              }}
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const comp = companies.find((c) => c.id === companyId);
              const compName = comp ? comp.name : 'Shehswar Enterprise';
              if (activeTab === 'limits') {
                exportConfiguredLimitsReportPdf({
                  companyName: compName,
                  limits: limitsList,
                });
              } else if (activeTab === 'overrides') {
                exportCreditOverridesReportPdf({
                  companyName: compName,
                  overrides: overrideRequests,
                });
              } else {
                const dlrs = dashboardData?.dealers || dashboardData?.items || [];
                exportCreditDashboardReportPdf({
                  companyName: compName,
                  dealers: dlrs,
                  summary: dashboardData?.summary || dashboardData?.kpis,
                });
              }
            }}
          >
            <IconDownload size={14} /> Export PDF
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (activeTab === 'limits') {
                exportConfiguredLimitsReportCsv(limitsList, 'Shehswar_Configured_Credit_Limits');
              } else if (activeTab === 'overrides') {
                exportCreditOverridesReportCsv(overrideRequests, 'Shehswar_Credit_Overrides_Audit');
              } else {
                const dlrs = dashboardData?.dealers || dashboardData?.items || [];
                exportCreditDashboardReportCsv(dlrs, 'Shehswar_Credit_Limits_and_Exposure');
              }
            }}
          >
            <IconFileText size={14} /> Export CSV
          </Button>

          <Button variant="outline" size="sm" onClick={fetchData} icon={<IconRefresh size={14} />}>
            Refresh
          </Button>

          {canConfigureLimits && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => openConfigureModal(null)}
              icon={<IconPlus size={14} />}
            >
              Configure Limit
            </Button>
          )}
        </div>
      </div>

      {/* Tabs Bar */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          borderBottom: '1px solid var(--border-default)',
          paddingBottom: '8px',
        }}
      >
        {[
          { id: 'dashboard', label: 'Credit Dashboard' },
          { id: 'percentage-credit', label: 'Percentage Credit & Lock' },
          { id: 'limits', label: 'Configured Limits' },
          { id: 'targets', label: 'Target vs Limit' },
          { id: 'overrides', label: 'Override Requests' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as any)}
            style={{
              padding: '8px 16px',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              backgroundColor: activeTab === tab.id ? 'var(--color-primary)' : 'transparent',
              color: activeTab === tab.id ? '#ffffff' : 'var(--text-secondary)',
              fontWeight: 700,
              fontSize: 'var(--font-size-xs)',
              cursor: 'pointer',
              transition: 'all 0.2s ease',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 1. CREDIT DASHBOARD TAB */}
      {activeTab === 'dashboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-md)' }}>
          {/* KPI Summary Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 'var(--space-md)' }}>
            <Card>
              <CardContent style={{ padding: '16px' }}>
                <div style={{ fontSize: 'var(--font-size-2xs)', color: 'var(--text-secondary)', fontWeight: 700 }}>
                  TOTAL CREDIT LIMIT
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--text-primary)', marginTop: '4px' }}>
                  {formatPKR(dashboardData?.summary?.totalCreditLimit ?? dashboardData?.kpis?.totalLimit)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent style={{ padding: '16px' }}>
                <div style={{ fontSize: 'var(--font-size-2xs)', color: 'var(--text-secondary)', fontWeight: 700 }}>
                  CURRENT EXPOSURE
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: '#EA580C', marginTop: '4px' }}>
                  {formatPKR(dashboardData?.summary?.totalCreditExposure ?? dashboardData?.kpis?.totalExposure)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent style={{ padding: '16px' }}>
                <div style={{ fontSize: 'var(--font-size-2xs)', color: 'var(--text-secondary)', fontWeight: 700 }}>
                  PENDING / AVAILABLE CREDIT
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: '#16A34A', marginTop: '4px' }}>
                  {formatPKR(dashboardData?.summary?.availableCredit ?? dashboardData?.kpis?.availableCredit)}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent style={{ padding: '16px' }}>
                <div style={{ fontSize: 'var(--font-size-2xs)', color: 'var(--text-secondary)', fontWeight: 700 }}>
                  UTILIZATION %
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-primary)', marginTop: '4px' }}>
                  {dashboardData?.summary?.utilizationPercent ?? dashboardData?.kpis?.overallUtilization ?? 0}%
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent style={{ padding: '16px' }}>
                <div style={{ fontSize: 'var(--font-size-2xs)', color: 'var(--text-secondary)', fontWeight: 700 }}>
                  CREDIT HOLD ACCOUNTS
                </div>
                <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: '#DC2626', marginTop: '4px' }}>
                  {dashboardData?.summary?.creditHoldAccountsCount ?? dashboardData?.kpis?.creditHoldCount ?? 0}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Hierarchy Breakdown Table */}
          <Card>
            <CardHeader>
              <CardTitle>5-TIER HIERARCHICAL EXPOSURE BREAKDOWN</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <TableSkeleton columns={7} rows={6} />
              ) : !dashboardData?.dealers || dashboardData.dealers.length === 0 ? (
                <EmptyState title="No Dealers" description="No active dealer accounts found for this company." />
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                    <thead>
                      <tr style={{ backgroundColor: 'var(--bg-subtle)', textAlign: 'left', borderBottom: '2px solid var(--border-default)' }}>
                        <th style={{ padding: '10px 12px' }}>Dealer</th>
                        <th style={{ padding: '10px 12px' }}>Market Path</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>Credit Limit</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>Used Credit</th>
                        <th style={{ padding: '10px 12px', textAlign: 'right' }}>Pending Credit</th>
                        <th style={{ padding: '10px 12px', width: '140px' }}>Utilization</th>
                        <th style={{ padding: '10px 12px', textAlign: 'center' }}>Status</th>
                        {canConfigureLimits && <th style={{ padding: '10px 12px', textAlign: 'right' }}>Action</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {dashboardData.dealers.map((d: any) => {
                        const isOver = (d.exposure || 0) >= (d.limit || 0) && (d.limit || 0) > 0;
                        return (
                          <tr key={d.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                            <td style={{ padding: '10px 12px' }}>
                              <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{d.name}</div>
                              {d.officerName && (
                                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                                  SO: {d.officerName}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '10px 12px', color: 'var(--text-secondary)' }}>
                              {d.regionName} → {d.zoneName} → {d.territoryName}
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>
                              {formatPKR(d.limit)}
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: isOver ? '#DC2626' : '#EA580C' }}>
                              {formatPKR(d.exposure)}
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#16A34A' }}>
                              {formatPKR(d.available)}
                            </td>
                            <td style={{ padding: '10px 12px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div
                                  style={{
                                    flex: 1,
                                    height: '8px',
                                    borderRadius: '4px',
                                    backgroundColor: 'var(--bg-subtle)',
                                    overflow: 'hidden',
                                  }}
                                >
                                  <div
                                    style={{
                                      height: '100%',
                                      width: `${Math.min(100, d.utilization || 0)}%`,
                                      backgroundColor:
                                        d.utilization >= 100 ? '#DC2626' : d.utilization >= 85 ? '#EA580C' : '#16A34A',
                                    }}
                                  />
                                </div>
                                <span style={{ fontSize: '11px', fontWeight: 600 }}>{d.utilization}%</span>
                              </div>
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                              <Badge
                                variant={
                                  d.status === 'CREDIT_HOLD' || isOver
                                    ? 'danger'
                                    : d.status === 'NEAR_LIMIT'
                                    ? 'warning'
                                    : 'success'
                                }
                              >
                                {isOver ? 'CREDIT LOCKED' : d.status}
                              </Badge>
                            </td>
                            {canConfigureLimits && (
                              <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    openConfigureModal({
                                      level: 'DEALER',
                                      entityId: d.id,
                                      regionId: d.regionId || undefined,
                                      zoneId: d.zoneId || undefined,
                                      territoryId: d.territoryId || undefined,
                                      creditLimit: Number(d.limit || 0),
                                    })
                                  }
                                >
                                  <IconEdit size={13} /> Limit
                                </Button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 2. CONFIGURED LIMITS TAB */}
      {activeTab === 'limits' && (
        <Card>
          <CardHeader>
            <CardTitle>CONFIGURED LIMITS ACROSS HIERARCHY LEVELS</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton columns={6} rows={6} />
            ) : limitsList.length === 0 ? (
              <EmptyState title="No Configured Limits" description="Click 'Configure Limit' to set limits for Dealer, SO, Territory, Zone, or Region." />
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-subtle)', textAlign: 'left', borderBottom: '2px solid var(--border-default)' }}>
                      <th style={{ padding: '10px 12px' }}>Level</th>
                      <th style={{ padding: '10px 12px' }}>Entity &amp; Hierarchy</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Credit Limit</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Outstanding</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Available</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center' }}>Mode / Warn</th>
                      <th style={{ padding: '10px 12px' }}>Status</th>
                      <th style={{ padding: '10px 12px' }}>Last Updated</th>
                      {canConfigureLimits && <th style={{ padding: '10px 12px', textAlign: 'right' }}>Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {limitsList.map((lim) => (
                      <tr key={lim.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '10px 12px' }}>
                          <Badge variant="primary">{lim.level}</Badge>
                        </td>
                        <td style={{ padding: '10px 12px', fontWeight: 600 }}>
                          <div>{lim.entityName || lim.entityId}</div>
                          {lim.hierarchyPath && (
                            <div style={{ fontSize: '11px', color: '#64748b' }}>{lim.hierarchyPath}</div>
                          )}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: 'var(--color-primary)', whiteSpace: 'nowrap' }}>
                          {formatPKR(lim.creditLimit)}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600, color: '#EA580C', whiteSpace: 'nowrap' }}>
                          {formatPKR(lim.outstandingBalance)}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#16A34A', whiteSpace: 'nowrap' }}>
                          {formatPKR(lim.availableCredit)}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: 600 }}>
                          <div>{lim.creditControlMode || 'BOTH'}</div>
                          <div style={{ fontSize: '10.5px', color: '#64748b' }}>Warn {lim.nearLimitThresholdPercent}%</div>
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <Badge variant={lim.status === 'ACTIVE' ? 'success' : lim.status === 'SUSPENDED' ? 'warning' : 'secondary'}>
                            {lim.status}
                          </Badge>
                        </td>
                        <td style={{ padding: '10px 12px', color: 'var(--text-secondary)', fontSize: '11.5px' }}>
                          <div>{new Date(lim.updatedAt || lim.effectiveFrom).toLocaleDateString()}</div>
                          <div style={{ fontSize: '10.5px', color: '#64748b' }}>{lim.updatedByName || 'System'}</div>
                        </td>
                        {canConfigureLimits && (
                          <td style={{ padding: '10px 12px', textAlign: 'right' }}>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                openConfigureModal({
                                  level: lim.level as CreditTierLevel,
                                  entityId: lim.entityId,
                                  regionId: lim.regionId || undefined,
                                  zoneId: lim.zoneId || undefined,
                                  territoryId: lim.territoryId || undefined,
                                  creditLimit: Number(lim.creditLimit),
                                  nearLimitThresholdPercent: Number(lim.nearLimitThresholdPercent || 85),
                                  maxCreditPercentage: Number(lim.maxCreditPercentage || 20),
                                  creditControlMode: lim.creditControlMode || 'BOTH',
                                  status: lim.status || 'ACTIVE',
                                  effectiveFrom: lim.effectiveFrom,
                                  effectiveTo: lim.effectiveTo,
                                  approvalAuthority: lim.approvalAuthority || '',
                                  notes: lim.notes || '',
                                })
                              }
                            >
                              <IconEdit size={13} /> Edit
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 3. TARGET VS LIMIT TAB */}
      {activeTab === 'targets' && (
        <Card>
          <CardHeader>
            <CardTitle>SALES TARGET VS CREDIT LIMIT INDEPENDENCE AUDIT</CardTitle>
          </CardHeader>
          <CardContent>
            <div style={{ padding: '12px', backgroundColor: 'var(--bg-subtle)', borderRadius: 'var(--radius-md)', marginBottom: '16px' }}>
              <div style={{ fontWeight: 700, color: 'var(--color-primary)', marginBottom: '4px' }}>
                Core Enterprise Policy:
              </div>
              <p style={{ margin: 0, fontSize: 'var(--font-size-xs)', color: 'var(--text-secondary)' }}>
                <strong>Sales Target</strong> represents business ambition (&quot;How much revenue should this entity generate?&quot;).
                <br />
                <strong>Credit Limit</strong> represents strict risk tolerance (&quot;What maximum outstanding exposure is allowed at any moment?&quot;).
                These are stored, calculated, and tracked completely independently.
              </p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-lg)' }}>
              <Card>
                <CardHeader>
                  <CardTitle>Sales Targets (Ambition)</CardTitle>
                </CardHeader>
                <CardContent>
                  <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--text-secondary)' }}>
                    Monitored against gross sales invoices posted during active target period.
                  </p>
                  <div style={{ padding: '16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)', marginTop: '12px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Sample Sales Officer Target:</div>
                    <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: 'var(--color-primary)', marginTop: '4px' }}>
                      PKR 25,000,000 (2.5 Crore)
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>Credit Limits (Risk Exposure)</CardTitle>
                </CardHeader>
                <CardContent>
                  <p style={{ fontSize: 'var(--font-size-xs)', color: 'var(--text-secondary)' }}>
                    Monitored against current unpaid receivables and unposted pending credit exposure.
                  </p>
                  <div style={{ padding: '16px', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-default)', marginTop: '12px' }}>
                    <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Sample Sales Officer Credit Limit:</div>
                    <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 800, color: '#DC2626', marginTop: '4px' }}>
                      PKR 3,000,000 (30 Lakh)
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 4. OVERRIDE REQUESTS TAB */}
      {activeTab === 'overrides' && (
        <Card>
          <CardHeader>
            <CardTitle>CREDIT OVERRIDE REQUESTS</CardTitle>
          </CardHeader>
          <CardContent>
            {loading ? (
              <TableSkeleton columns={7} rows={4} />
            ) : overrideRequests.length === 0 ? (
              <EmptyState title="No Override Requests" description="No pending credit limit override requests at this time." />
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--font-size-xs)' }}>
                  <thead>
                    <tr style={{ backgroundColor: 'var(--bg-subtle)', textAlign: 'left', borderBottom: '2px solid var(--border-default)' }}>
                      <th style={{ padding: '10px 12px' }}>Order ID</th>
                      <th style={{ padding: '10px 12px' }}>Entity Level</th>
                      <th style={{ padding: '10px 12px' }}>Entity</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Order Amount</th>
                      <th style={{ padding: '10px 12px', textAlign: 'right' }}>Exceeded Amount</th>
                      <th style={{ padding: '10px 12px' }}>Reason</th>
                      <th style={{ padding: '10px 12px', textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overrideRequests.map((req) => (
                      <tr key={req.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '10px 12px', fontWeight: 600 }}>{req.salesOrderId?.slice(0, 8)}...</td>
                        <td style={{ padding: '10px 12px' }}>
                          <Badge variant="primary">{req.level}</Badge>
                        </td>
                        <td style={{ padding: '10px 12px' }}>{req.entityName}</td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 600 }}>
                          {formatPKR(req.orderAmount)}
                        </td>
                        <td style={{ padding: '10px 12px', textAlign: 'right', fontWeight: 700, color: '#DC2626' }}>
                          {formatPKR(req.exceededAmount)}
                        </td>
                        <td style={{ padding: '10px 12px', color: 'var(--text-secondary)' }}>{req.reason}</td>
                        <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                          {req.status === 'PENDING' ? (
                            <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => handleOverrideDecision(req.id, 'APPROVED')}
                              >
                                Approve
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                onClick={() => handleOverrideDecision(req.id, 'REJECTED')}
                              >
                                Reject
                              </Button>
                            </div>
                          ) : (
                            <Badge variant={req.status === 'APPROVED' ? 'success' : 'danger'}>{req.status}</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 5. PERCENTAGE CREDIT CONTROL & DYNAMIC LOCK EMBEDDED TAB */}
      {activeTab === 'percentage-credit' && (
        <div style={{ marginTop: 'var(--space-sm)' }}>
          <PercentageCreditView />
        </div>
      )}

      {/* REDESIGNED CONFIGURE HIERARCHICAL CREDIT LIMIT MODAL */}
      <ConfigureCreditLimitModal
        isOpen={isConfigModalOpen}
        onClose={() => {
          setIsConfigModalOpen(false);
          setModalInitialTarget(null);
        }}
        companyId={companyId}
        companyName={activeCompanyName}
        initialTarget={modalInitialTarget}
        onSaved={() => {
          fetchData();
        }}
      />
    </div>
  );
};
