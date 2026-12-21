'use client';

/**
 * SHEHSWAR ONE360 — Regional Manager (Business Manager) Mobile Workspace
 *
 * Powered 100% by canonical Web ERP endpoints (zero duplicated business logic):
 * - GET   /api/v1/area-reporting/dashboard (16 KPIs, Geo-RBAC enforced)
 * - GET   /api/v1/area-reporting/filters (cascading Region -> Zone -> Territory -> SO -> Dealer)
 * - GET   /api/v1/area-reporting/reports/:reportKey (38 authoritative geographical reports)
 * - GET   /api/v1/sales-orders (geo-scoped regional approval queue)
 * - PATCH /api/v1/sales-orders/:id/approve & /reject (Stage 1 RM approval -> Admin queue)
 * - GET   /api/v1/sales-orders/:id/approval-history
 * - GET   /api/v1/dealers/:id/ledger (read-only dealer ledger)
 * - GET   /api/v1/market-performance/officer/:id (read-only SO ledger)
 * - GET   /api/v1/provisional-receipts (read-only regional PR visibility)
 * - GET   /api/v1/notifications
 */
import React, { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useToast } from '../../context/toast-context';
import { stripEntityCode as stripInternalEntityCode } from '../../lib/display-cleanup';
import { formatAreaReportCell } from '../../lib/area-reporting-export';
import {
  useAreaReporting,
  useDealerSearch,
  useEmployeeExpenseApprovals,
  AREA_REPORT_CATEGORIES,
  approveSalesOrderApi,
  rejectSalesOrderApi,
  fetchSalesOrderApprovalHistoryApi,
  fetchAuthenticatedAttachmentUrl,
} from '../../hooks/erp';
import { MobileDealerLedgerSheet } from './MobileDealerLedgerSheet';
import { fmtPkr, fmtDate, getSalesOrderStatusMeta, getPrStatusMeta } from './mobile-helpers';

type RmTab = 'dashboard' | 'approvals' | 'hierarchy' | 'reports' | 'alerts';

export interface MobileRegionalManagerWorkspaceProps {
  companyId?: string;
  refreshSignal: number;
}

export const MobileRegionalManagerWorkspace: React.FC<MobileRegionalManagerWorkspaceProps> = ({
  companyId,
  refreshSignal,
}) => {
  const { showToast } = useToast();
  const [tab, setTab] = useState<RmTab>('dashboard');
  const [loading, setLoading] = useState(false);

  // Shared 38-Report Area Accounts Engine (100% identical to Web AreaReportingWorkspace!)
  const areaRep = useAreaReporting({ companyIdOverride: companyId });

  // Hierarchy & Dealers state (shared dealer search hook)
  const [selectedZoneId, setSelectedZoneId] = useState<string>('');
  const [selectedTerritoryId, setSelectedTerritoryId] = useState<string>('');
  const { query: dealerSearch, setQuery: setDealerSearch, dealers: rawDealers } = useDealerSearch({
    companyId,
    limit: 100,
  });
  const dealers = rawDealers.filter((d: any) => {
    if (selectedZoneId && d.territory?.zone?.id !== selectedZoneId && d.territory?.zoneId !== selectedZoneId) return false;
    if (selectedTerritoryId && d.territoryId !== selectedTerritoryId) return false;
    return true;
  });

  const [ledgerDealer, setLedgerDealer] = useState<{ id: string; name: string } | null>(null);
  const [selectedOfficerPerf, setSelectedOfficerPerf] = useState<any | null>(null);
  const [regionalPrs, setRegionalPrs] = useState<any[]>([]);
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);
  const [expandedReportRowId, setExpandedReportRowId] = useState<string | null>(null);

  // Approvals state (Sales Orders + Regional Employee Expenses)
  const [approvalSubTab, setApprovalSubTab] = useState<'orders' | 'expenses'>('orders');
  const [expenseStatusFilter, setExpenseStatusFilter] = useState<string>('PENDING_APPROVAL');
  const [rejectingExpId, setRejectingExpId] = useState<string | null>(null);
  const [expRejectReason, setExpRejectReason] = useState<string>('');
  const empExpenses = useEmployeeExpenseApprovals({
    companyId,
    statusFilter: expenseStatusFilter,
    enabled: true,
  });

  const [orders, setOrders] = useState<any[]>([]);
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('PENDING_RM_APPROVAL,PENDING,CREDIT_HOLD');
  const [activeOrder, setActiveOrder] = useState<any | null>(null);
  const [activeOrderHistory, setActiveOrderHistory] = useState<any[]>([]);
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  // Notifications state
  const [notifications, setNotifications] = useState<any[]>([]);

  const dashboard = areaRep.dashboardData;
  const filters = areaRep.filterOptions;

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [ordRes, prRes, notifRes] = await Promise.all([
        ApiClient.get<any>(`/api/v1/sales-orders?status=${encodeURIComponent(orderStatusFilter)}&limit=50`).catch(() => ({ data: { data: [] } })),
        ApiClient.get<any>('/api/v1/provisional-receipts').catch(() => ({ data: [] })),
        ApiClient.get<any>('/api/v1/notifications').catch(() => ({ data: [] })),
      ]);
      const ordList = Array.isArray(ordRes.data) ? ordRes.data : (ordRes.data as any)?.data || [];
      setOrders(ordList);
      setRegionalPrs(Array.isArray(prRes.data) ? prRes.data : []);
      setNotifications(Array.isArray(notifRes.data) ? notifRes.data : []);
    } finally {
      setLoading(false);
    }
  }, [orderStatusFilter, companyId]);

  useEffect(() => {
    loadOverview();
    areaRep.fetchDashboard();
    if (areaRep.activeReportKey) areaRep.fetchActiveReport();
  }, [loadOverview, refreshSignal]);

  const openPrEvidence = async (url?: string) => {
    if (!url) return;
    const blobUrl = await fetchAuthenticatedAttachmentUrl(url);
    if (blobUrl) {
      setPreviewImgUrl(blobUrl);
    } else {
      showToast({ type: 'error', title: 'Preview Unavailable', message: 'Unable to load PR attachment.' });
    }
  };

  const openOrderDetails = async (order: any) => {
    setActiveOrder(order);
    setShowRejectBox(false);
    setRejectReason('');
    try {
      const [detRes, hist] = await Promise.all([
        ApiClient.get<any>(`/api/v1/sales-orders/${order.id}`),
        fetchSalesOrderApprovalHistoryApi(order.id).catch(() => []),
      ]);
      if (detRes.data) setActiveOrder(detRes.data);
      setActiveOrderHistory(hist);
    } catch {
      // keep summary order
    }
  };

  const handleApproveOrder = async (orderId: string) => {
    setActionBusy(true);
    try {
      const res: any = await approveSalesOrderApi(orderId, { approved: true, stage: 'REGIONAL' });
      showToast({
        type: 'success',
        title: 'Order Approved (Stage 1)',
        message: `Order ${res?.data?.orderNumber || ''} forwarded to Admin final approval queue.`,
      });
      setActiveOrder(null);
      loadOverview();
    } catch (err: any) {
      showToast({ type: 'error', title: 'Approval Failed', message: err?.message || 'Unable to approve order.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectOrder = async (orderId: string) => {
    if (!rejectReason.trim()) {
      showToast({ type: 'error', title: 'Reason Required', message: 'Please enter a rejection reason.' });
      return;
    }
    setActionBusy(true);
    try {
      await rejectSalesOrderApi(orderId, rejectReason.trim());
      showToast({
        type: 'success',
        title: 'Order Rejected',
        message: 'Sales Officer has been notified with your rejection reason.',
      });
      setActiveOrder(null);
      setShowRejectBox(false);
      setRejectReason('');
      loadOverview();
    } catch (err: any) {
      showToast({ type: 'error', title: 'Rejection Failed', message: err?.message || 'Unable to reject order.' });
    } finally {
      setActionBusy(false);
    }
  };

  const openOfficerLedger = async (officerId: string) => {
    try {
      const res = await ApiClient.get<any>(`/api/v1/market-performance/officer/${officerId}`);
      setSelectedOfficerPerf(res.data);
    } catch (err: any) {
      showToast({ type: 'error', title: 'Access Error', message: err?.message || 'Unable to load officer ledger.' });
    }
  };

  const markNotifRead = async (id: string) => {
    try {
      await ApiClient.patch(`/api/v1/notifications/${id}/read`);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // ignore
    }
  };

  const kpiMap = new Map<string, any>((dashboard?.kpis || []).map((k: any) => [k.key, k]));
  const pendingApprovalCount = orders.filter((o) =>
    ['PENDING_RM_APPROVAL', 'PENDING', 'CREDIT_HOLD'].includes(o.status),
  ).length;
  const unreadNotifs = notifications.filter((n) => !n.isRead).length;

  return (
    <div style={{ paddingBottom: '82px' }}>
      {/* TAB 1: DASHBOARD */}
      {tab === 'dashboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ background: 'linear-gradient(135deg, #0F172A 0%, #0F766E 100%)', borderRadius: '16px', padding: '16px', color: '#FFFFFF' }}>
            <div style={{ fontSize: '11.5px', color: '#99F6E4', fontWeight: 700, textTransform: 'uppercase' }}>
              Regional Manager Workspace · Read-Only Ledgers
            </div>
            <div style={{ fontSize: '18px', fontWeight: 800, marginTop: '4px' }}>
              {dashboard?.scopeLabel || 'Assigned Region Overview'}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '14px' }}>
              <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CBD5E1' }}>Net Sales</div>
                <div style={{ fontSize: '16px', fontWeight: 800 }}>{kpiMap.get('netSales')?.formattedValue || 'PKR 0'}</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CBD5E1' }}>Actual Collection</div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#6EE7B7' }}>{kpiMap.get('actualCollection')?.formattedValue || 'PKR 0'}</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CBD5E1' }}>Outstanding</div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#FCA5A5' }}>{kpiMap.get('closingBalance')?.formattedValue || 'PKR 0'}</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.1)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CBD5E1' }}>Recovery %</div>
                <div style={{ fontSize: '16px', fontWeight: 800 }}>{kpiMap.get('recoveryPercent')?.formattedValue || '0%'}</div>
              </div>
            </div>
          </div>

          {/* Pending Approvals Action Banner */}
          <button
            type="button"
            onClick={() => setTab('approvals')}
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '14px',
              borderRadius: '14px',
              border: '1.5px solid #FDE68A',
              background: '#FFFBEB',
              cursor: 'pointer',
              textAlign: 'left',
            }}
          >
            <div>
              <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#92400E' }}>
                Pending Sales Order Approvals ({pendingApprovalCount})
              </div>
              <div style={{ fontSize: '12px', color: '#B45309' }}>
                Tap to review, approve (forward to Admin), or reject
              </div>
            </div>
            <span style={{ fontSize: '18px', fontWeight: 800, color: '#B45309' }}>→</span>
          </button>

          {/* Assigned Sales Officers Quick Cards */}
          <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '10px' }}>
              Assigned Sales Officers ({(filters?.salesOfficers || []).length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {(filters?.salesOfficers || []).slice(0, 8).map((so: any) => (
                <button
                  key={so.id}
                  type="button"
                  onClick={() => openOfficerLedger(so.id)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    background: '#F8FAFC',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0F172A' }}>{so.name}</div>
                    <div style={{ fontSize: '11.5px', color: '#64748B' }}>Tap to inspect officer ledger & recovery</div>
                  </div>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#0F766E' }}>Ledger →</span>
                </button>
              ))}
              {(filters?.salesOfficers || []).length === 0 && (
                <div style={{ fontSize: '12.5px', color: '#94A3B8' }}>
                  {loading ? 'Loading officers...' : 'No officers assigned in your scope.'}
                </div>
              )}
            </div>
          </div>

          {/* Recent Regional PRs (Read-Only + Evidence Lightbox) */}
          <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
              Submitted PRs & Uploaded Evidence (Read-Only)
            </div>
            {regionalPrs.slice(0, 8).map((pr) => {
              const st = getPrStatusMeta(pr.status);
              const attUrl = pr.attachments?.[0]?.id
                ? `/api/v1/attachments/${pr.attachments[0].id}/file`
                : pr.attachmentUrl;
              return (
                <div key={pr.id} style={{ padding: '9px 0', borderBottom: '1px solid #F1F5F9' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>
                        {pr.prNumber} · {stripInternalEntityCode(pr.dealer?.name || pr.receivedFrom)}
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                        {fmtDate(pr.receiptDate)} · {pr.paymentMethod}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>{fmtPkr(pr.totalAmount)}</div>
                      <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 7px', borderRadius: '99px', background: st.bg, color: st.color }}>
                        {st.label}
                      </span>
                    </div>
                  </div>
                  {attUrl ? (
                    <button
                      type="button"
                      onClick={() => openPrEvidence(attUrl)}
                      style={{
                        marginTop: '6px',
                        padding: '5px 10px',
                        borderRadius: '7px',
                        border: '1px solid #BFDBFE',
                        background: '#EFF6FF',
                        color: '#1D4ED8',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        cursor: 'pointer',
                      }}
                    >
                      View Uploaded PR Picture ({(pr.attachments || []).length || 1})
                    </button>
                  ) : (
                    <div style={{ marginTop: '5px', fontSize: '11px', color: '#94A3B8', fontStyle: 'italic' }}>
                      No supporting attachment provided
                    </div>
                  )}
                </div>
              );
            })}
            {regionalPrs.length === 0 && (
              <div style={{ fontSize: '12.5px', color: '#94A3B8' }}>No provisional receipts in scope.</div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SALES ORDER & REGIONAL EMPLOYEE EXPENSE APPROVALS */}
      {tab === 'approvals' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Sub-tab toggle: Sales Orders (Stage 1) vs Regional Employee Expenses */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', background: '#E2E8F0', padding: '4px', borderRadius: '11px' }}>
            <button
              type="button"
              onClick={() => setApprovalSubTab('orders')}
              style={{
                padding: '9px',
                borderRadius: '8px',
                border: 'none',
                background: approvalSubTab === 'orders' ? '#FFFFFF' : 'transparent',
                color: approvalSubTab === 'orders' ? '#0F172A' : '#475569',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Sales Orders ({pendingApprovalCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setApprovalSubTab('expenses');
                empExpenses.reload();
              }}
              style={{
                padding: '9px',
                borderRadius: '8px',
                border: 'none',
                background: approvalSubTab === 'expenses' ? '#FFFFFF' : 'transparent',
                color: approvalSubTab === 'expenses' ? '#0F172A' : '#475569',
                fontSize: '12px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Employee Expenses ({empExpenses.expenses.filter((e) => e.approvalStatus === 'PENDING_APPROVAL').length})
            </button>
          </div>

          {approvalSubTab === 'expenses' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto' }}>
                {[
                  { id: 'PENDING_APPROVAL', label: 'Pending Review' },
                  { id: 'APPROVED', label: 'Approved' },
                  { id: 'REJECTED', label: 'Rejected' },
                ].map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setExpenseStatusFilter(pill.id)}
                    style={{
                      whiteSpace: 'nowrap',
                      padding: '7px 12px',
                      borderRadius: '999px',
                      border: expenseStatusFilter === pill.id ? '1.5px solid #0D9488' : '1px solid #CBD5E1',
                      background: expenseStatusFilter === pill.id ? '#0D9488' : '#FFFFFF',
                      color: expenseStatusFilter === pill.id ? '#FFFFFF' : '#334155',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>
              {empExpenses.loading && (
                <div style={{ padding: '20px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>
                  Loading regional employee expenses...
                </div>
              )}
              {!empExpenses.loading &&
                empExpenses.expenses.map((exp) => (
                  <div
                    key={`${exp.expenseType}-${exp.id}`}
                    style={{ background: '#FFFFFF', borderRadius: '14px', padding: '13px', border: '1px solid #E2E8F0' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>{exp.employeeName}</div>
                        <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>
                          {exp.voucherNumber} · {exp.category}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                          {fmtDate(exp.expenseDate)} {exp.description ? `· ${exp.description}` : ''}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F766E' }}>{fmtPkr(exp.amount)}</div>
                        <span
                          style={{
                            display: 'inline-block',
                            marginTop: '4px',
                            fontSize: '10.5px',
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: '99px',
                            background: exp.approvalStatus === 'APPROVED' ? '#ECFDF5' : exp.approvalStatus === 'REJECTED' ? '#FEF2F2' : '#FFFBEB',
                            color: exp.approvalStatus === 'APPROVED' ? '#047857' : exp.approvalStatus === 'REJECTED' ? '#DC2626' : '#B45309',
                          }}
                        >
                          {exp.approvalStatus}
                        </span>
                      </div>
                    </div>

                    {exp.overrideReason && (
                      <div style={{ marginTop: '6px', fontSize: '11.5px', color: '#475569' }}>
                        Note: {exp.overrideReason}
                      </div>
                    )}

                    {exp.approvalStatus === 'PENDING_APPROVAL' && (
                      <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '7px' }}>
                        {rejectingExpId === exp.id && (
                          <input
                            type="text"
                            value={expRejectReason}
                            onChange={(e) => setExpRejectReason(e.target.value)}
                            placeholder="Enter mandatory rejection reason..."
                            style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1.5px solid #FCA5A5', fontSize: '12.5px', boxSizing: 'border-box' }}
                          />
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                          <button
                            type="button"
                            disabled={empExpenses.busyId === exp.id}
                            onClick={async () => {
                              if (rejectingExpId === exp.id) {
                                const ok = await empExpenses.rejectExpense(exp, expRejectReason);
                                if (ok) {
                                  setRejectingExpId(null);
                                  setExpRejectReason('');
                                }
                              } else {
                                setRejectingExpId(exp.id);
                                setExpRejectReason('');
                              }
                            }}
                            style={{
                              padding: '9px',
                              borderRadius: '9px',
                              border: '1.5px solid #DC2626',
                              background: rejectingExpId === exp.id ? '#DC2626' : '#FEF2F2',
                              color: rejectingExpId === exp.id ? '#FFFFFF' : '#DC2626',
                              fontSize: '12.5px',
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            {rejectingExpId === exp.id ? 'Confirm Reject' : 'Reject'}
                          </button>
                          <button
                            type="button"
                            disabled={empExpenses.busyId === exp.id}
                            onClick={() => empExpenses.approveExpense(exp)}
                            style={{
                              padding: '9px',
                              borderRadius: '9px',
                              border: 'none',
                              background: '#0D9488',
                              color: '#FFFFFF',
                              fontSize: '12.5px',
                              fontWeight: 800,
                              cursor: 'pointer',
                            }}
                          >
                            {empExpenses.busyId === exp.id ? 'Saving...' : 'Approve Expense'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              {!empExpenses.loading && empExpenses.expenses.length === 0 && (
                <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '14px', color: '#94A3B8', fontSize: '13px' }}>
                  No employee expenses in this queue for your assigned region.
                </div>
              )}
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px' }}>
            {[
              { id: 'PENDING_RM_APPROVAL,PENDING,CREDIT_HOLD', label: 'Pending My Review' },
              { id: 'PENDING_ADMIN_APPROVAL', label: 'With Admin' },
              { id: 'APPROVED,CONVERTED_TO_SALE', label: 'Approved' },
              { id: 'REJECTED_BY_RM,REJECTED_BY_ADMIN,REJECTED', label: 'Rejected' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setOrderStatusFilter(pill.id)}
                style={{
                  whiteSpace: 'nowrap',
                  padding: '8px 12px',
                  borderRadius: '999px',
                  border: orderStatusFilter === pill.id ? '1.5px solid #0D9488' : '1px solid #CBD5E1',
                  background: orderStatusFilter === pill.id ? '#0D9488' : '#FFFFFF',
                  color: orderStatusFilter === pill.id ? '#FFFFFF' : '#334155',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {orders.map((ord) => {
            const st = getSalesOrderStatusMeta(ord.status);
            return (
              <div
                key={ord.id}
                onClick={() => openOrderDetails(ord)}
                style={{
                  background: '#FFFFFF',
                  borderRadius: '14px',
                  padding: '13px',
                  border: '1px solid #E2E8F0',
                  cursor: 'pointer',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>{ord.orderNumber}</div>
                    <div style={{ fontSize: '13px', fontWeight: 700, color: '#334155', marginTop: '2px' }}>
                      {stripInternalEntityCode(ord.dealer?.name) || ord.dealer?.name}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                      SO: {ord.salesOfficer ? `${ord.salesOfficer.firstName} ${ord.salesOfficer.lastName}` : '—'} · {fmtDate(ord.orderDate)}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F766E' }}>{fmtPkr(ord.totalAmount)}</div>
                    <span
                      style={{
                        display: 'inline-block',
                        marginTop: '4px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '2px 8px',
                        borderRadius: '99px',
                        background: st.bg,
                        color: st.color,
                        border: `1px solid ${st.border}`,
                      }}
                    >
                      {st.label}
                    </span>
                  </div>
                </div>
                <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#475569' }}>
                  <span>{(ord.items || []).length} product line(s) · {ord.paymentTerm || 'CASH'}</span>
                  <span style={{ fontWeight: 700, color: ord.isAcknowledged ? '#047857' : '#B45309' }}>
                    Ack: {ord.isAcknowledged ? 'Yes' : 'No'}
                  </span>
                </div>
              </div>
            );
          })}

          {orders.length === 0 && (
            <div style={{ padding: '28px', textAlign: 'center', background: '#FFFFFF', borderRadius: '14px', color: '#94A3B8', fontSize: '13px' }}>
              No sales orders in this queue.
            </div>
          )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: GEOGRAPHICAL HIERARCHY & DEALERS */}
      {tab === 'hierarchy' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '12px', border: '1px solid #E2E8F0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <select
              value={selectedZoneId}
              onChange={(e) => {
                setSelectedZoneId(e.target.value);
                setSelectedTerritoryId('');
              }}
              style={{ padding: '9px', borderRadius: '9px', border: '1px solid #CBD5E1', fontSize: '12.5px', background: '#FFFFFF' }}
            >
              <option value="">All Zones ({(filters?.zones || []).length})</option>
              {(filters?.zones || []).map((z: any) => (
                <option key={z.id} value={z.id}>{z.name}</option>
              ))}
            </select>

            <select
              value={selectedTerritoryId}
              onChange={(e) => setSelectedTerritoryId(e.target.value)}
              style={{ padding: '9px', borderRadius: '9px', border: '1px solid #CBD5E1', fontSize: '12.5px', background: '#FFFFFF' }}
            >
              <option value="">All Territories ({(filters?.territories || []).length})</option>
              {(filters?.territories || [])
                .filter((t: any) => !selectedZoneId || t.zoneId === selectedZoneId)
                .map((t: any) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
            </select>

            <input
              type="text"
              value={dealerSearch}
              onChange={(e) => setDealerSearch(e.target.value)}
              placeholder="Search dealers by name, shop, territory..."
              style={{ gridColumn: '1 / -1', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box' }}
            />
          </div>

          <div style={{ fontSize: '12px', fontWeight: 800, color: '#475569' }}>
            Dealers in Scope ({dealers.length}) · Tap any dealer for Read-Only Ledger
          </div>

          {dealers.map((d) => (
            <div
              key={d.id}
              onClick={() => setLedgerDealer({ id: d.id, name: stripInternalEntityCode(d.name) || d.name })}
              style={{
                background: '#FFFFFF',
                borderRadius: '13px',
                padding: '12px',
                border: '1px solid #E2E8F0',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>
                    {stripInternalEntityCode(d.name) || d.name}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>
                    {[stripInternalEntityCode(d.territory?.name), d.address || d.city].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: Number(d.currentBalance || 0) > 0 ? '#DC2626' : '#047857' }}>
                    {fmtPkr(d.currentBalance)}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Limit: {fmtPkr(d.creditLimit)}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: ALL 38 AREA ACCOUNTS REPORTS (SHARED ENGINE WITH WEB ERP) */}
      {tab === 'reports' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {/* Universal Cascading Filters */}
          <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '12px', border: '1px solid #E2E8F0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#0F172A' }}>
                Area Accounts Directory ({areaRep.catalog.length} Reports)
              </span>
              <button
                type="button"
                onClick={() => areaRep.resetFilters()}
                style={{ background: 'none', border: 'none', color: '#0F766E', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
              >
                Clear Filters
              </button>
            </div>
            <input
              type="date"
              value={areaRep.filters.fromDate}
              onChange={(e) => areaRep.setFilters((p) => ({ ...p, fromDate: e.target.value }))}
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12px' }}
            />
            <input
              type="date"
              value={areaRep.filters.toDate}
              onChange={(e) => areaRep.setFilters((p) => ({ ...p, toDate: e.target.value }))}
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12px' }}
            />
            <select
              value={areaRep.filters.zoneIds[0] || ''}
              onChange={(e) =>
                areaRep.setFilters((p) => ({
                  ...p,
                  zoneIds: e.target.value ? [e.target.value] : [],
                  territoryIds: [],
                  dealerIds: [],
                }))
              }
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12px', background: '#FFFFFF' }}
            >
              <option value="">All Zones</option>
              {(filters?.zones || []).map((z: any) => (
                <option key={z.id} value={z.id}>{z.name}</option>
              ))}
            </select>
            <select
              value={areaRep.filters.territoryIds[0] || ''}
              onChange={(e) =>
                areaRep.setFilters((p) => ({
                  ...p,
                  territoryIds: e.target.value ? [e.target.value] : [],
                  dealerIds: [],
                }))
              }
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12px', background: '#FFFFFF' }}
            >
              <option value="">All Territories</option>
              {(filters?.territories || []).map((t: any) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <select
              value={areaRep.filters.salesOfficerIds[0] || ''}
              onChange={(e) =>
                areaRep.setFilters((p) => ({
                  ...p,
                  salesOfficerIds: e.target.value ? [e.target.value] : [],
                }))
              }
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12px', background: '#FFFFFF' }}
            >
              <option value="">All Sales Officers</option>
              {(filters?.salesOfficers || []).map((so: any) => (
                <option key={so.id} value={so.id}>{so.name}</option>
              ))}
            </select>
            <select
              value={areaRep.filters.schemes[0] || ''}
              onChange={(e) =>
                areaRep.setFilters((p) => ({
                  ...p,
                  schemes: e.target.value ? [e.target.value] : [],
                }))
              }
              style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12px', background: '#FFFFFF' }}
            >
              <option value="">All Schemes</option>
              {(filters?.schemes || []).map((sc: any) => (
                <option key={sc.code || sc.name || sc} value={sc.code || sc.name || sc}>
                  {sc.name || sc.code || sc}
                </option>
              ))}
            </select>
          </div>

          {!areaRep.activeReportKey ? (
            <>
              {/* Search & 4 Category Menus */}
              <input
                type="text"
                value={areaRep.directorySearch}
                onChange={(e) => areaRep.setDirectorySearch(e.target.value)}
                placeholder="Search all 38 reports (e.g. Aging, Schemewise, Invoices, PR)..."
                style={{ width: '100%', padding: '10px 12px', borderRadius: '11px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', background: '#FFFFFF', boxSizing: 'border-box' }}
              />
              {!areaRep.directorySearch.trim() && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
                  {AREA_REPORT_CATEGORIES.map((cat) => {
                    const cnt = areaRep.catalog.filter((r) => r.category === cat.id).length;
                    const active = areaRep.activeCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => areaRep.setActiveCategory(cat.id)}
                        style={{
                          padding: '9px 6px',
                          borderRadius: '10px',
                          border: active ? `1.5px solid ${cat.color}` : '1px solid #CBD5E1',
                          background: active ? cat.color : '#FFFFFF',
                          color: active ? '#FFFFFF' : '#334155',
                          fontSize: '11.5px',
                          fontWeight: 800,
                          cursor: 'pointer',
                        }}
                      >
                        {cat.label} ({cnt})
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Report Cards */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                {areaRep.visibleCatalogReports.map((rep) => (
                  <button
                    key={rep.key}
                    type="button"
                    onClick={() => areaRep.openReport(rep.key, undefined, false)}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '12px',
                      borderRadius: '12px',
                      border: '1px solid #E2E8F0',
                      background: '#FFFFFF',
                      cursor: 'pointer',
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ paddingRight: '8px' }}>
                      <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>{rep.title}</div>
                      <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '2px' }}>{rep.description}</div>
                    </div>
                    <span style={{ fontSize: '14px', fontWeight: 800, color: '#0F766E' }}>→</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              {/* Active Report Header + Export Bar (PDF / Excel / Print) */}
              <div style={{ background: '#0F172A', color: '#FFFFFF', borderRadius: '14px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => areaRep.goBackHistory()}
                    style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.1)', color: '#FFFFFF', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    ← {areaRep.navHistory.length > 0 ? 'Back' : 'All 38 Reports'}
                  </button>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      disabled={areaRep.exporting}
                      onClick={() => areaRep.downloadPdf()}
                      style={{ padding: '6px 9px', borderRadius: '8px', border: 'none', background: '#0D9488', color: '#FFFFFF', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      PDF
                    </button>
                    <button
                      type="button"
                      disabled={areaRep.exporting}
                      onClick={() => areaRep.exportExcel()}
                      style={{ padding: '6px 9px', borderRadius: '8px', border: 'none', background: '#059669', color: '#FFFFFF', fontSize: '11.5px', fontWeight: 800, cursor: 'pointer' }}
                    >
                      Excel
                    </button>
                    <button
                      type="button"
                      disabled={areaRep.exporting}
                      onClick={() => areaRep.directPrint()}
                      style={{ padding: '6px 9px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.25)', background: 'transparent', color: '#FFFFFF', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      Print
                    </button>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '14.5px', fontWeight: 800 }}>{areaRep.reportData?.title || 'Loading Report...'}</div>
                  <div style={{ fontSize: '11px', color: '#94A3B8' }}>
                    {areaRep.reportData?.scopeSummary || ''} {areaRep.reportData?.periodLabel ? `· ${areaRep.reportData.periodLabel}` : ''}
                  </div>
                </div>
              </div>

              {areaRep.reportLoading && (
                <div style={{ padding: '20px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>Generating report...</div>
              )}

              {!areaRep.reportLoading && areaRep.reportData && (
                <>
                  {/* KPIs */}
                  {(areaRep.reportData.kpis || []).length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                      {(areaRep.reportData.kpis || []).slice(0, 6).map((k: any) => (
                        <div key={k.key} style={{ background: '#FFFFFF', borderRadius: '11px', padding: '10px', border: '1px solid #E2E8F0' }}>
                          <div style={{ fontSize: '10.5px', color: '#64748B', fontWeight: 600 }}>{k.label}</div>
                          <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>{k.formattedValue}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Mobile Expandable Row Cards with Hierarchical Drill-Down */}
                  {(areaRep.reportData.rows || []).map((row: any) => {
                    const cols = areaRep.reportData.columns || [];
                    const titleKey = cols[0]?.key;
                    const isExp = expandedReportRowId === row.id;
                    const displayCols = isExp ? cols.slice(1) : cols.slice(1, 5);
                    return (
                      <div
                        key={row.id}
                        onClick={() => setExpandedReportRowId(isExp ? null : row.id)}
                        style={{ background: '#FFFFFF', borderRadius: '12px', padding: '11px', border: '1px solid #E2E8F0', cursor: 'pointer' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                          <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
                            {formatAreaReportCell(row.cells?.[titleKey], cols[0]?.format)}
                          </div>
                          <span style={{ fontSize: '11px', color: '#0F766E', fontWeight: 700 }}>
                            {isExp ? 'Less ▲' : 'Details ▼'}
                          </span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                          {displayCols.map((c: any) => (
                            <div key={c.key} style={{ fontSize: '11.5px' }}>
                              <span style={{ color: '#64748B' }}>{c.label}: </span>
                              <span style={{ fontWeight: 700, color: '#0F172A' }}>
                                {formatAreaReportCell(row.cells?.[c.key], c.format)}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Expandable Children & Drill-Down */}
                        {isExp && row.children && row.children.length > 0 && (
                          <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #CBD5E1', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            {row.children.slice(0, 12).map((ch: any) => (
                              <div key={ch.id} style={{ fontSize: '11px', color: '#334155', background: '#F8FAFC', padding: '6px 8px', borderRadius: '7px' }}>
                                {(row.childColumns || []).slice(0, 4).map((cc: any) => (
                                  <span key={cc.key} style={{ marginRight: '8px' }}>
                                    <strong>{cc.label}:</strong> {formatAreaReportCell(ch.cells?.[cc.key], cc.format)}
                                  </span>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}

                        {row.drillDown && (
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              const d = row.drillDown;
                              if (d.type === 'GEO_SCOPE' && d.geoLevel === 'DEALER' && d.geoId) {
                                setLedgerDealer({ id: d.geoId, name: String(row.cells?.[titleKey] || 'Dealer') });
                              } else if (d.type === 'GEO_SCOPE' && d.geoId) {
                                const patch: any = {};
                                if (d.geoLevel === 'REGION') patch.regionIds = [d.geoId];
                                if (d.geoLevel === 'ZONE') patch.zoneIds = [d.geoId];
                                if (d.geoLevel === 'TERRITORY') patch.territoryIds = [d.geoId];
                                areaRep.openReport(areaRep.activeReportKey || 'LEDGER_ACCOUNTS_SUMMARY', patch, true);
                              } else if (d.type === 'REPORT' && d.targetReportKey) {
                                areaRep.openReport(d.targetReportKey, d.filterPatch || {}, true);
                              }
                            }}
                            style={{
                              marginTop: '8px',
                              padding: '6px 10px',
                              borderRadius: '8px',
                              border: '1px solid #99F6E4',
                              background: '#F0FDFA',
                              color: '#0F766E',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            Drill Down →
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {(areaRep.reportData.rows || []).length === 0 && (
                    <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
                      No records matched the selected filters.
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 5: ALERTS / NOTIFICATIONS */}
      {tab === 'alerts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>Notifications ({unreadNotifs} unread)</span>
            {unreadNotifs > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await ApiClient.post('/api/v1/notifications/mark-all-read', {});
                  setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                }}
                style={{ background: 'none', border: 'none', color: '#0F766E', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
              >
                Mark All Read
              </button>
            )}
          </div>
          {notifications.map((n) => (
            <div
              key={n.id}
              onClick={() => !n.isRead && markNotifRead(n.id)}
              style={{
                background: n.isRead ? '#FFFFFF' : '#F0FDFA',
                borderRadius: '12px',
                padding: '12px',
                border: `1px solid ${n.isRead ? '#E2E8F0' : '#99F6E4'}`,
                cursor: 'pointer',
              }}
            >
              <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>{n.title}</div>
              <div style={{ fontSize: '12px', color: '#475569', marginTop: '3px' }}>{n.body}</div>
              <div style={{ fontSize: '10.5px', color: '#94A3B8', marginTop: '5px' }}>{fmtDate(n.createdAt)}</div>
            </div>
          ))}
          {notifications.length === 0 && (
            <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
              No notifications yet.
            </div>
          )}
        </div>
      )}

      {/* ORDER DETAIL & RM APPROVAL MODAL */}
      {activeOrder && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1150, background: 'rgba(15,23,42,0.65)', display: 'flex', alignItems: 'flex-end' }}>
          <div style={{ width: '100%', maxHeight: '90vh', overflowY: 'auto', background: '#FFFFFF', borderRadius: '20px 20px 0 0', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>{activeOrder.orderNumber}</div>
                <div style={{ fontSize: '12px', color: '#64748B' }}>
                  {stripInternalEntityCode(activeOrder.dealer?.name)} · {fmtDate(activeOrder.orderDate)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveOrder(null)}
                style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#F8FAFC', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
              >
                Close
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', background: '#F8FAFC', padding: '10px', borderRadius: '11px', fontSize: '12px' }}>
              <div><strong>Dealer Balance:</strong> {fmtPkr(activeOrder.dealer?.currentBalance)}</div>
              <div><strong>Credit Limit:</strong> {fmtPkr(activeOrder.dealer?.creditLimit)}</div>
              <div><strong>Payment Term:</strong> {activeOrder.paymentTerm || 'CASH'}</div>
              <div><strong>Acknowledged:</strong> {activeOrder.isAcknowledged ? 'Yes (True)' : 'No (False)'}</div>
            </div>

            {/* Line items */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ fontSize: '12px', fontWeight: 800, color: '#334155' }}>Order Items</div>
              {(activeOrder.items || []).map((it: any, idx: number) => (
                <div key={idx} style={{ padding: '9px', borderRadius: '10px', border: '1px solid #E2E8F0', fontSize: '12.5px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                    <span>{stripInternalEntityCode(it.productName) || it.productName}</span>
                    <span style={{ color: '#0F766E' }}>{fmtPkr(it.totalPrice)}</span>
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748B', marginTop: '3px' }}>
                    Qty: {it.quantity} · Base: {Number(it.baseRate || it.unitPrice).toLocaleString()} · Disc: {Number(it.discountPercent || 0)}% · Net: {Number(it.unitPrice).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>

            {/* Approval History */}
            {activeOrderHistory.length > 0 && (
              <div style={{ borderTop: '1px solid #E2E8F0', paddingTop: '10px' }}>
                <div style={{ fontSize: '12px', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>Approval History</div>
                {activeOrderHistory.map((h) => (
                  <div key={h.id} style={{ fontSize: '11.5px', color: '#475569', padding: '4px 0' }}>
                    <strong>{h.action}</strong> ({h.stage}) by {h.actorName || 'User'} · {fmtDate(h.createdAt)}
                    {h.remarks ? ` — ${h.remarks}` : ''}
                  </div>
                ))}
              </div>
            )}

            {/* RM Approve / Reject Controls */}
            {['PENDING_RM_APPROVAL', 'PENDING', 'CREDIT_HOLD'].includes(activeOrder.status) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingTop: '8px', borderTop: '1px solid #E2E8F0' }}>
                {showRejectBox && (
                  <textarea
                    rows={2}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Enter mandatory rejection reason for Sales Officer..."
                    style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #FCA5A5', fontSize: '13px', boxSizing: 'border-box' }}
                  />
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => (showRejectBox ? handleRejectOrder(activeOrder.id) : setShowRejectBox(true))}
                    style={{
                      padding: '12px',
                      borderRadius: '11px',
                      border: '1.5px solid #DC2626',
                      background: showRejectBox ? '#DC2626' : '#FEF2F2',
                      color: showRejectBox ? '#FFFFFF' : '#DC2626',
                      fontSize: '13.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {showRejectBox ? 'Confirm Reject' : 'Reject Order'}
                  </button>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => handleApproveOrder(activeOrder.id)}
                    style={{
                      padding: '12px',
                      borderRadius: '11px',
                      border: 'none',
                      background: '#0D9488',
                      color: '#FFFFFF',
                      fontSize: '13.5px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {actionBusy ? 'Saving...' : 'Approve -> Admin'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SALES OFFICER LEDGER MODAL (READ-ONLY) */}
      {selectedOfficerPerf && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1180, background: '#F8FAFC', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '14px 16px', background: '#0F172A', color: '#FFFFFF', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 800 }}>
                {selectedOfficerPerf.officer?.name || 'Sales Officer Ledger'}
              </div>
              <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>Officer Performance & Dealer Breakdown</div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedOfficerPerf(null)}
              style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.2)', background: 'rgba(255,255,255,0.1)', color: '#FFFFFF', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
            >
              Close
            </button>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div style={{ background: '#FFFFFF', padding: '11px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B' }}>Total Sales</div>
                <div style={{ fontSize: '15px', fontWeight: 800 }}>{fmtPkr(selectedOfficerPerf.metrics?.totalRevenue)}</div>
              </div>
              <div style={{ background: '#FFFFFF', padding: '11px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B' }}>Collection ({Number(selectedOfficerPerf.metrics?.collectionPercent || 0).toFixed(1)}%)</div>
                <div style={{ fontSize: '15px', fontWeight: 800, color: '#047857' }}>{fmtPkr(selectedOfficerPerf.metrics?.totalCollection)}</div>
              </div>
              <div style={{ background: '#FFFFFF', padding: '11px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B' }}>Outstanding</div>
                <div style={{ fontSize: '15px', fontWeight: 800, color: '#DC2626' }}>{fmtPkr(selectedOfficerPerf.metrics?.outstandingBalance)}</div>
              </div>
              <div style={{ background: '#FFFFFF', padding: '11px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B' }}>Salary & Expense</div>
                <div style={{ fontSize: '15px', fontWeight: 800 }}>{fmtPkr((selectedOfficerPerf.metrics?.totalSalary || 0) + (selectedOfficerPerf.metrics?.totalExpenses || 0))}</div>
              </div>
            </div>
            {(selectedOfficerPerf.dealers || []).map((d: any) => (
              <div
                key={d.dealerId}
                onClick={() => setLedgerDealer({ id: d.dealerId, name: stripInternalEntityCode(d.dealerName) || d.dealerName })}
                style={{ background: '#FFFFFF', padding: '11px', borderRadius: '12px', border: '1px solid #E2E8F0', cursor: 'pointer' }}
              >
                <div style={{ fontWeight: 800, fontSize: '13.5px', color: '#0F172A' }}>
                  {stripInternalEntityCode(d.dealerName) || d.dealerName}
                </div>
                <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Sales: {fmtPkr(d.actualSales)}</span>
                  <span style={{ color: '#047857', fontWeight: 700 }}>Coll: {fmtPkr(d.totalCollection)}</span>
                  <span style={{ color: '#DC2626', fontWeight: 700 }}>Bal: {fmtPkr(d.outstandingBalance)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PR EVIDENCE IMAGE PREVIEW LIGHTBOX */}
      {previewImgUrl && (
        <div
          onClick={() => {
            URL.revokeObjectURL(previewImgUrl);
            setPreviewImgUrl(null);
          }}
          style={{ position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
        >
          <img src={previewImgUrl} alt="PR Evidence" style={{ maxWidth: '100%', maxHeight: '85vh', borderRadius: '12px' }} />
        </div>
      )}

      {/* DEALER LEDGER SHEET (Strictly Read-Only for Regional Manager) */}
      {ledgerDealer && (
        <MobileDealerLedgerSheet
          dealerId={ledgerDealer.id}
          dealerName={ledgerDealer.name}
          readOnlyAck={true}
          onClose={() => setLedgerDealer(null)}
        />
      )}

      {/* STICKY BOTTOM NAVIGATION */}
      <nav
        style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          height: '66px',
          background: '#FFFFFF',
          borderTop: '1px solid #E2E8F0',
          display: 'grid',
          gridTemplateColumns: 'repeat(5, 1fr)',
          zIndex: 1000,
          boxShadow: '0 -4px 16px rgba(15,23,42,0.06)',
        }}
      >
        {[
          { id: 'dashboard', label: 'Home' },
          { id: 'approvals', label: `Approve${pendingApprovalCount > 0 ? ` (${pendingApprovalCount})` : ''}` },
          { id: 'hierarchy', label: 'Area' },
          { id: 'reports', label: 'Reports' },
          { id: 'alerts', label: `Alerts${unreadNotifs > 0 ? ` (${unreadNotifs})` : ''}` },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as RmTab)}
              style={{
                border: 'none',
                background: 'transparent',
                color: active ? '#0D9488' : '#64748B',
                fontWeight: active ? 800 : 600,
                fontSize: '11.5px',
                cursor: 'pointer',
                borderTop: active ? '3px solid #0D9488' : '3px solid transparent',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
};
