'use client';

/**
 * SHEHSWAR ONE360 — Sales Officer Mobile Workspace
 *
 * Powered 100% by canonical Web ERP endpoints (zero duplicated business logic):
 * - GET  /api/v1/market-performance/officer/:id (personal sales, collection, recovery, dealers)
 * - GET  /api/v1/dealers?search=... (territory-aware fuzzy dealer search)
 * - GET  /api/v1/dealers/:id/ledger (official dealer ledger)
 * - GET/POST /api/v1/sales-orders + /:id/resubmit + /:id/approval-history
 * - GET/POST /api/v1/provisional-receipts + /:id/resubmit + /api/v1/attachments/upload
 * - GET  /api/v1/sales-officer-reconciliation/ledger/:ownId (independent Excel-style reconciliation ledger)
 * - GET  /api/v1/notifications
 */
import React, { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useToast } from '../../context/toast-context';
import { stripEntityCode as stripInternalEntityCode } from '../../lib/display-cleanup';
import { useDealerSearch, requestCreditOverrideApi } from '../../hooks/erp';
import { MobileSalesOrderForm } from './MobileSalesOrderForm';
import { MobileProvisionalReceiptForm } from './MobileProvisionalReceiptForm';
import { MobileDealerLedgerSheet } from './MobileDealerLedgerSheet';
import {
  fmtPkr,
  fmtDate,
  getSalesOrderStatusMeta,
  getPrStatusMeta,
  fetchAuthenticatedAttachmentUrl,
} from './mobile-helpers';

type SoTab = 'home' | 'dealers' | 'orders' | 'prs' | 'ledger';
type OrdersSubTab = 'orders' | 'invoices' | 'returns' | 'stock';

export interface MobileSalesOfficerWorkspaceProps {
  companyId?: string;
  refreshSignal: number;
}

export const MobileSalesOfficerWorkspace: React.FC<MobileSalesOfficerWorkspaceProps> = ({
  companyId,
  refreshSignal,
}) => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<SoTab>('home');
  const [ordersSubTab, setOrdersSubTab] = useState<OrdersSubTab>('orders');
  const [ackingOrderId, setAckingOrderId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [perf, setPerf] = useState<any | null>(null);
  const { query: dealerSearch, setQuery: setDealerSearch, dealers } = useDealerSearch({
    companyId,
    limit: 60,
  });
  const [orders, setOrders] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [returns, setReturns] = useState<any[]>([]);
  const [targets, setTargets] = useState<any[]>([]);
  const [creditOverrides, setCreditOverrides] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [stockWarehouseId, setStockWarehouseId] = useState<string>('');
  const [stockProducts, setStockProducts] = useState<any[]>([]);
  const [stockSearch, setStockSearch] = useState('');
  const [prs, setPrs] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);

  // Credit override modal state
  const [overrideOrder, setOverrideOrder] = useState<any | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);

  // Forms & modals
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [editingOrder, setEditingOrder] = useState<any | null>(null);
  const [showPrForm, setShowPrForm] = useState(false);
  const [editingPr, setEditingPr] = useState<any | null>(null);
  const [ledgerDealer, setLedgerDealer] = useState<{ id: string; name: string } | null>(null);
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);

  // Personal ledger sub-tabs
  const [ledgerSubTab, setLedgerSubTab] = useState<'official' | 'reconciliation'>('official');
  const [reconLedger, setReconLedger] = useState<any | null>(null);
  const [reconFrom, setReconFrom] = useState('');
  const [reconTo, setReconTo] = useState('');

  const loadAll = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    try {
      const [perfRes, ordRes, invRes, retRes, prRes, notifRes, tgtRes, ovrRes, whRes] = await Promise.all([
        ApiClient.get<any>(`/api/v1/market-performance/officer/${user.id}`).catch(() => ({ data: null })),
        ApiClient.get<any>('/api/v1/sales-orders?limit=60').catch(() => ({ data: { data: [] } })),
        ApiClient.get<any>('/api/v1/sales-invoices?limit=40').catch(() => ({ data: { data: [] } })),
        ApiClient.get<any>('/api/v1/sales-returns?limit=40').catch(() => ({ data: { data: [] } })),
        ApiClient.get<any>('/api/v1/provisional-receipts').catch(() => ({ data: [] })),
        ApiClient.get<any>('/api/v1/notifications').catch(() => ({ data: [] })),
        ApiClient.get<any>('/api/v1/credit/targets').catch(() => ({ data: [] })),
        ApiClient.get<any>('/api/v1/credit/overrides').catch(() => ({ data: [] })),
        ApiClient.get<any>('/api/v1/master-data/warehouses').catch(() => ({ data: [] })),
      ]);
      setPerf(perfRes.data);
      setOrders(Array.isArray(ordRes.data) ? ordRes.data : (ordRes.data as any)?.data || []);
      setInvoices(Array.isArray(invRes.data) ? invRes.data : (invRes.data as any)?.data || []);
      setReturns(Array.isArray(retRes.data) ? retRes.data : (retRes.data as any)?.data || []);
      setPrs(Array.isArray(prRes.data) ? prRes.data : []);
      setNotifications(Array.isArray(notifRes.data) ? notifRes.data : []);
      setTargets(Array.isArray(tgtRes.data) ? tgtRes.data : (tgtRes.data as any)?.data || []);
      setCreditOverrides(Array.isArray(ovrRes.data) ? ovrRes.data : (ovrRes.data as any)?.data || []);
      const whList = Array.isArray(whRes.data) ? whRes.data : (whRes.data as any)?.data || [];
      setWarehouses(whList);
      setStockWarehouseId((prev) => prev || (whList[0]?.id ?? ''));
    } finally {
      setLoading(false);
    }
  }, [user?.id, companyId]);

  useEffect(() => {
    loadAll();
  }, [loadAll, refreshSignal]);

  // Load live warehouse stock & batches when stock sub-tab is opened
  useEffect(() => {
    if (tab !== 'orders' || ordersSubTab !== 'stock') return;
    let active = true;
    const q = stockWarehouseId ? `?warehouseId=${encodeURIComponent(stockWarehouseId)}` : '';
    ApiClient.get<any>(`/api/v1/sales-orders/available-products${q}`)
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res.data) ? res.data : (res.data as any)?.data || [];
        setStockProducts(list);
      })
      .catch(() => {
        if (active) setStockProducts([]);
      });
    return () => {
      active = false;
    };
  }, [tab, ordersSubTab, stockWarehouseId, companyId, refreshSignal]);

  const handleSubmitCreditOverride = async () => {
    if (!overrideOrder || !overrideReason.trim()) {
      showToast({ type: 'error', title: 'Justification Required', message: 'Please enter a reason for the credit override request.' });
      return;
    }
    setOverrideBusy(true);
    try {
      await requestCreditOverrideApi({
        salesOrderId: overrideOrder.id,
        level: 'DEALER',
        entityId: overrideOrder.dealerId,
        entityName: stripInternalEntityCode(overrideOrder.dealer?.name) || overrideOrder.dealer?.name || 'Dealer',
        orderAmount: Number(overrideOrder.totalAmount || 0),
        reason: overrideReason.trim(),
      });
      showToast({
        type: 'success',
        title: 'Credit Override Requested',
        message: `Override request for ${overrideOrder.orderNumber} submitted for management review.`,
      });
      setOverrideOrder(null);
      setOverrideReason('');
      loadAll();
    } catch (err: any) {
      showToast({ type: 'error', title: 'Request Failed', message: err?.message || 'Unable to submit credit override request.' });
    } finally {
      setOverrideBusy(false);
    }
  };

  // Load Independent Sales Officer Payment & PR Reconciliation Ledger (separate from official ledger!)
  useEffect(() => {
    if (tab !== 'ledger' || ledgerSubTab !== 'reconciliation' || !user?.id) return;
    let active = true;
    const loadRecon = async () => {
      try {
        const qs = new URLSearchParams();
        if (reconFrom) qs.set('startDate', reconFrom);
        if (reconTo) qs.set('endDate', reconTo);
        const q = qs.toString() ? `?${qs.toString()}` : '';
        const res = await ApiClient.get<any>(`/api/v1/sales-officer-reconciliation/ledger/${user.id}${q}`);
        if (active) setReconLedger(res.data);
      } catch {
        if (active) setReconLedger(null);
      }
    };
    loadRecon();
    return () => {
      active = false;
    };
  }, [tab, ledgerSubTab, user?.id, reconFrom, reconTo, companyId, refreshSignal]);

  const openAttachmentPreview = async (url?: string) => {
    if (!url) return;
    const blobUrl = await fetchAuthenticatedAttachmentUrl(url);
    if (blobUrl) setPreviewImgUrl(blobUrl);
  };

  const handleConfirmOrderAck = async (orderId: string, orderNumber: string) => {
    setAckingOrderId(orderId);
    try {
      await ApiClient.patch(`/api/v1/sales-orders/${orderId}/acknowledgement`, {
        isAcknowledged: true,
      });
      showToast({
        type: 'success',
        title: 'Acknowledgement Confirmed',
        message: `Confirmed order ${orderNumber} marked as Ack: Received.`,
      });
      loadAll();
    } catch (err: any) {
      showToast({
        type: 'error',
        title: 'Update Failed',
        message: err?.message || 'Unable to acknowledge order.',
      });
    } finally {
      setAckingOrderId(null);
    }
  };

  const pendingOrdersCount = orders.filter((o) =>
    ['PENDING', 'PENDING_RM_APPROVAL', 'PENDING_ADMIN_APPROVAL', 'CREDIT_HOLD'].includes(o.status),
  ).length;
  const approvedOrdersCount = orders.filter((o) => ['APPROVED', 'CONVERTED_TO_SALE'].includes(o.status)).length;
  const rejectedOrdersCount = orders.filter((o) =>
    ['REJECTED', 'REJECTED_BY_RM', 'REJECTED_BY_ADMIN'].includes(o.status),
  ).length;
  const pendingPrsCount = prs.filter((p) => ['PENDING_APPROVAL', 'PENDING_ALLOCATION', 'DRAFT'].includes(p.status)).length;

  return (
    <div style={{ paddingBottom: '82px' }}>
      {/* TAB 1: HOME DASHBOARD */}
      {tab === 'home' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ background: 'linear-gradient(135deg, #042F2E 0%, #0D9488 100%)', borderRadius: '16px', padding: '16px', color: '#FFFFFF' }}>
            <div style={{ fontSize: '11.5px', color: '#99F6E4', fontWeight: 700, textTransform: 'uppercase' }}>
              Sales Officer Field Workspace
            </div>
            <div style={{ fontSize: '18px', fontWeight: 800, marginTop: '3px' }}>
              {user ? `${user.firstName} ${user.lastName}` : 'Sales Officer'}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '9px', marginTop: '14px' }}>
              <div style={{ background: 'rgba(255,255,255,0.12)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CCFBF1' }}>My Net Sales</div>
                <div style={{ fontSize: '16px', fontWeight: 800 }}>{fmtPkr(perf?.metrics?.totalRevenue)}</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.12)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CCFBF1' }}>Actual Collection</div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#6EE7B7' }}>{fmtPkr(perf?.metrics?.totalCollection)}</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.12)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CCFBF1' }}>Outstanding Recovery</div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#FCA5A5' }}>{fmtPkr(perf?.metrics?.outstandingBalance)}</div>
              </div>
              <div style={{ background: 'rgba(255,255,255,0.12)', borderRadius: '11px', padding: '10px' }}>
                <div style={{ fontSize: '11px', color: '#CCFBF1' }}>Recovery %</div>
                <div style={{ fontSize: '16px', fontWeight: 800 }}>{Number(perf?.metrics?.collectionPercent || 0).toFixed(1)}%</div>
              </div>
            </div>
          </div>

          {/* Primary Field Quick Actions */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <button
              type="button"
              onClick={() => {
                setEditingOrder(null);
                setShowOrderForm(true);
                setTab('orders');
              }}
              style={{
                padding: '14px 12px',
                borderRadius: '14px',
                border: 'none',
                background: '#0D9488',
                color: '#FFFFFF',
                fontSize: '13.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              + New Sales Order
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingPr(null);
                setShowPrForm(true);
                setTab('prs');
              }}
              style={{
                padding: '14px 12px',
                borderRadius: '14px',
                border: 'none',
                background: '#2563EB',
                color: '#FFFFFF',
                fontSize: '13.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              + Submit PR + Photo
            </button>
          </div>

          {/* Status Summary Counters */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '7px' }}>
            <div onClick={() => setTab('orders')} style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '11px', padding: '9px', textAlign: 'center', cursor: 'pointer' }}>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#B45309' }}>{pendingOrdersCount}</div>
              <div style={{ fontSize: '10.5px', color: '#92400E', fontWeight: 700 }}>Pending SO</div>
            </div>
            <div onClick={() => setTab('orders')} style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: '11px', padding: '9px', textAlign: 'center', cursor: 'pointer' }}>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#047857' }}>{approvedOrdersCount}</div>
              <div style={{ fontSize: '10.5px', color: '#065F46', fontWeight: 700 }}>Approved SO</div>
            </div>
            <div onClick={() => setTab('orders')} style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '11px', padding: '9px', textAlign: 'center', cursor: 'pointer' }}>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#DC2626' }}>{rejectedOrdersCount}</div>
              <div style={{ fontSize: '10.5px', color: '#991B1B', fontWeight: 700 }}>Rejected SO</div>
            </div>
            <div onClick={() => setTab('prs')} style={{ background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '11px', padding: '9px', textAlign: 'center', cursor: 'pointer' }}>
              <div style={{ fontSize: '18px', fontWeight: 800, color: '#1D4ED8' }}>{pendingPrsCount}</div>
              <div style={{ fontSize: '10.5px', color: '#1E40AF', fontWeight: 700 }}>Pending PR</div>
            </div>
          </div>

          {/* Monthly & Seasonal Targets Progress */}
          <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '13px', border: '1px solid #E2E8F0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>Sales Target Achievement</span>
              <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F766E' }}>
                {(() => {
                  const totalTarget =
                    Number(perf?.metrics?.target || 0) ||
                    targets.reduce((s, t) => s + Number(t.targetAmount || 0), 0);
                  const totalSales = Number(perf?.metrics?.totalRevenue || 0);
                  return totalTarget > 0 ? `${((totalSales / totalTarget) * 100).toFixed(1)}%` : '—';
                })()}
              </span>
            </div>
            <div style={{ fontSize: '12px', color: '#475569' }}>
              Assigned Target:{' '}
              <strong>
                {fmtPkr(
                  Number(perf?.metrics?.target || 0) ||
                    targets.reduce((s, t) => s + Number(t.targetAmount || 0), 0),
                )}
              </strong>{' '}
              · Achieved: <strong>{fmtPkr(perf?.metrics?.totalRevenue)}</strong>
            </div>
            {targets.length > 0 && (
              <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {targets.slice(0, 3).map((t: any) => (
                  <div key={t.id} style={{ fontSize: '11.5px', color: '#64748B', display: 'flex', justifyContent: 'space-between' }}>
                    <span>{t.periodLabel || `${t.month || 'Season'}/${t.year || ''}`}</span>
                    <span style={{ fontWeight: 700, color: '#0F172A' }}>{fmtPkr(t.targetAmount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Live Notifications */}
          <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '13px', border: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A', marginBottom: '8px' }}>
              Recent Notifications
            </div>
            {notifications.slice(0, 5).map((n) => (
              <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid #F1F5F9' }}>
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A' }}>{n.title}</div>
                <div style={{ fontSize: '11.5px', color: '#475569' }}>{n.body}</div>
              </div>
            ))}
            {notifications.length === 0 && (
              <div style={{ fontSize: '12px', color: '#94A3B8' }}>
                {loading ? 'Loading...' : 'No recent alerts.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DEALERS */}
      {tab === 'dealers' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <input
            type="text"
            value={dealerSearch}
            onChange={(e) => setDealerSearch(e.target.value)}
            placeholder="Search assigned dealers (territory, name, shop, address)..."
            style={{ width: '100%', padding: '11px 12px', borderRadius: '11px', border: '1.5px solid #CBD5E1', fontSize: '14px', background: '#FFFFFF', boxSizing: 'border-box' }}
          />
          {dealers.map((d) => {
            const limit = Number(d.creditLimit || 0);
            const bal = Number(d.currentBalance || 0);
            const avail = Math.max(0, limit - bal);
            return (
              <div
                key={d.id}
                onClick={() => setLedgerDealer({ id: d.id, name: stripInternalEntityCode(d.name) || d.name })}
                style={{ background: '#FFFFFF', borderRadius: '13px', padding: '13px', border: '1px solid #E2E8F0', cursor: 'pointer' }}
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
                    <div style={{ fontSize: '14px', fontWeight: 800, color: bal > 0 ? '#DC2626' : '#047857' }}>{fmtPkr(bal)}</div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Avail: {fmtPkr(avail)}</div>
                  </div>
                </div>
                <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', fontSize: '11.5px', color: '#0F766E', fontWeight: 700 }}>
                  <span>{d.phone || ''}</span>
                  <span>View Official Ledger →</span>
                </div>
              </div>
            );
          })}
          {dealers.length === 0 && (
            <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
              No assigned dealers found.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SALES ORDERS, INVOICES, RETURNS & WAREHOUSE STOCK */}
      {tab === 'orders' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {showOrderForm ? (
            <MobileSalesOrderForm
              companyId={companyId}
              editingOrder={editingOrder}
              onCancel={() => {
                setShowOrderForm(false);
                setEditingOrder(null);
              }}
              onSubmitted={() => {
                setShowOrderForm(false);
                setEditingOrder(null);
                loadAll();
              }}
            />
          ) : (
            <>
              {/* Sub-Navigation Pills */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '5px', background: '#E2E8F0', padding: '4px', borderRadius: '11px' }}>
                {[
                  { id: 'orders', label: `Orders (${orders.length})` },
                  { id: 'invoices', label: `Invoices (${invoices.length})` },
                  { id: 'returns', label: `Returns (${returns.length})` },
                  { id: 'stock', label: 'Stock' },
                ].map((stTab) => (
                  <button
                    key={stTab.id}
                    type="button"
                    onClick={() => setOrdersSubTab(stTab.id as OrdersSubTab)}
                    style={{
                      padding: '8px 4px',
                      borderRadius: '8px',
                      border: 'none',
                      background: ordersSubTab === stTab.id ? '#FFFFFF' : 'transparent',
                      color: ordersSubTab === stTab.id ? '#0F172A' : '#475569',
                      fontSize: '11px',
                      fontWeight: 800,
                      cursor: 'pointer',
                    }}
                  >
                    {stTab.label}
                  </button>
                ))}
              </div>

              {ordersSubTab === 'orders' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingOrder(null);
                      setShowOrderForm(true);
                    }}
                    style={{ width: '100%', padding: '13px', borderRadius: '12px', border: 'none', background: '#0D9488', color: '#FFFFFF', fontSize: '14px', fontWeight: 800, cursor: 'pointer' }}
                  >
                    + Create New Sales Order
                  </button>

                  {orders.map((ord) => {
                    const st = getSalesOrderStatusMeta(ord.status);
                    const isRejected = ['REJECTED', 'REJECTED_BY_RM', 'REJECTED_BY_ADMIN', 'CREDIT_HOLD'].includes(ord.status);
                    const existingOverride = creditOverrides.find((o) => o.salesOrderId === ord.id);
                    return (
                      <div key={ord.id} style={{ background: '#FFFFFF', borderRadius: '14px', padding: '13px', border: '1px solid #E2E8F0' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                          <div>
                            <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>{ord.orderNumber}</div>
                            <div style={{ fontSize: '13px', fontWeight: 700, color: '#334155' }}>
                              {stripInternalEntityCode(ord.dealer?.name) || ord.dealer?.name}
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                              {fmtDate(ord.orderDate)} · {(ord.items || []).length} item(s) · Ack: {ord.isAcknowledged ? 'Yes' : 'No'}
                            </div>
                          </div>
                          <div style={{ textAlign: 'right' }}>
                            <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F766E' }}>{fmtPkr(ord.totalAmount)}</div>
                            <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '99px', background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
                              {st.label}
                            </span>
                          </div>
                        </div>

                        {ord.rejectionReason && (
                          <div style={{ marginTop: '8px', padding: '8px 10px', borderRadius: '8px', background: '#FEF2F2', color: '#B91C1C', fontSize: '12px' }}>
                            <strong>Reason:</strong> {ord.rejectionReason}
                          </div>
                        )}

                        {existingOverride && (
                          <div style={{ marginTop: '6px', padding: '6px 9px', borderRadius: '8px', background: '#EFF6FF', color: '#1D4ED8', fontSize: '11.5px', fontWeight: 700 }}>
                            Credit Override Status: {existingOverride.status}
                          </div>
                        )}

                        {ord.status === 'CREDIT_HOLD' && !existingOverride && (
                          <button
                            type="button"
                            onClick={() => {
                              setOverrideOrder(ord);
                              setOverrideReason('');
                            }}
                            style={{ marginTop: '8px', width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #D97706', background: '#FFFBEB', color: '#B45309', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer' }}
                          >
                            Request Credit Override
                          </button>
                        )}

                        {['APPROVED', 'CONVERTED_TO_SALE'].includes(ord.status) && !ord.isAcknowledged && (
                          <button
                            type="button"
                            disabled={ackingOrderId === ord.id}
                            onClick={() => handleConfirmOrderAck(ord.id, ord.orderNumber)}
                            style={{ marginTop: '8px', width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #059669', background: '#ECFDF5', color: '#047857', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer' }}
                          >
                            {ackingOrderId === ord.id ? 'Updating Ack...' : 'Mark Confirmed Order as Ack ✓'}
                          </button>
                        )}

                        {isRejected && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingOrder(ord);
                              setShowOrderForm(true);
                            }}
                            style={{ marginTop: '8px', width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #0D9488', background: '#F0FDFA', color: '#0F766E', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer' }}
                          >
                            Edit & Resubmit Order
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              )}

              {ordersSubTab === 'invoices' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '11.5px', color: '#475569', background: '#F8FAFC', padding: '8px 10px', borderRadius: '9px', border: '1px solid #E2E8F0' }}>
                    Posted Sales Invoices (Read-Only · Assigned Dealers Only)
                  </div>
                  {invoices.map((inv) => (
                    <div key={inv.id} style={{ background: '#FFFFFF', borderRadius: '13px', padding: '12px', border: '1px solid #E2E8F0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>{inv.invoiceNumber}</div>
                          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>
                            {stripInternalEntityCode(inv.dealer?.name) || inv.dealer?.name}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748B' }}>
                            {fmtDate(inv.invoiceDate)} · {(inv.items || []).length} line(s) · {inv.postingStatus}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F766E' }}>{fmtPkr(inv.netAmount)}</div>
                          <div style={{ fontSize: '10.5px', color: '#64748B' }}>Fin: {inv.financialPostingStatus || 'POSTED'}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                  {invoices.length === 0 && (
                    <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
                      No posted sales invoices found for your assigned dealers.
                    </div>
                  )}
                </div>
              )}

              {ordersSubTab === 'returns' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ fontSize: '11.5px', color: '#475569', background: '#F8FAFC', padding: '8px 10px', borderRadius: '9px', border: '1px solid #E2E8F0' }}>
                    Sales Return History (Read-Only · Assigned Dealers Only)
                  </div>
                  {returns.map((ret) => (
                    <div key={ret.id} style={{ background: '#FFFFFF', borderRadius: '13px', padding: '12px', border: '1px solid #E2E8F0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>{ret.voucherNumber}</div>
                          <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>
                            {stripInternalEntityCode(ret.dealer?.name) || ret.dealer?.name}
                          </div>
                          <div style={{ fontSize: '11px', color: '#64748B' }}>
                            {fmtDate(ret.returnDate)} · {(ret.items || []).length} line(s) · {ret.postingStatus}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '14px', fontWeight: 800, color: '#DC2626' }}>{fmtPkr(ret.netAmount)}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                  {returns.length === 0 && (
                    <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
                      No sales returns found for your assigned dealers.
                    </div>
                  )}
                </div>
              )}

              {ordersSubTab === 'stock' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <select
                    value={stockWarehouseId}
                    onChange={(e) => setStockWarehouseId(e.target.value)}
                    style={{ padding: '10px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '13px', fontWeight: 700, background: '#FFFFFF' }}
                  >
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {stripInternalEntityCode(w.name) || w.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={stockSearch}
                    onChange={(e) => setStockSearch(e.target.value)}
                    placeholder="Filter finished products or batch numbers..."
                    style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', background: '#FFFFFF', boxSizing: 'border-box' }}
                  />
                  {stockProducts
                    .filter((p) => {
                      const q = stockSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        String(p.productName || '').toLowerCase().includes(q) ||
                        (p.batches || []).some((b: any) => String(b.batchNumber || '').toLowerCase().includes(q))
                      );
                    })
                    .slice(0, 40)
                    .map((p) => (
                      <div key={p.id} style={{ background: '#FFFFFF', borderRadius: '12px', padding: '11px', border: '1px solid #E2E8F0' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>
                            {stripInternalEntityCode(p.productName) || p.productName}
                          </div>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: Number(p.availableStock || 0) > 0 ? '#047857' : '#DC2626' }}>
                            Avail: {Number(p.availableStock || 0).toLocaleString()}
                          </span>
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748B', marginTop: '3px' }}>
                          On Hand: {Number(p.onHandStock || 0).toLocaleString()} · Reserved: {Number(p.reservedStock || 0).toLocaleString()}
                        </div>
                        {(p.batches || []).length > 0 && (
                          <div style={{ marginTop: '6px', display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                            {p.batches.slice(0, 5).map((b: any) => (
                              <span key={b.id} style={{ fontSize: '10.5px', background: '#F1F5F9', color: '#334155', padding: '2px 7px', borderRadius: '6px', fontWeight: 700 }}>
                                {b.batchNumber} ({Number(b.availableQuantity ?? b.quantity ?? 0)})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 4: PROVISIONAL RECEIPTS */}
      {tab === 'prs' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {showPrForm ? (
            <MobileProvisionalReceiptForm
              companyId={companyId}
              editingPr={editingPr}
              onCancel={() => {
                setShowPrForm(false);
                setEditingPr(null);
              }}
              onSubmitted={() => {
                setShowPrForm(false);
                setEditingPr(null);
                loadAll();
              }}
            />
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditingPr(null);
                  setShowPrForm(true);
                }}
                style={{ width: '100%', padding: '13px', borderRadius: '12px', border: 'none', background: '#2563EB', color: '#FFFFFF', fontSize: '14px', fontWeight: 800, cursor: 'pointer' }}
              >
                + Submit New Provisional Receipt (PR)
              </button>

              {prs.map((pr) => {
                const st = getPrStatusMeta(pr.status);
                const attUrl = pr.attachments?.[0]?.id
                  ? `/api/v1/attachments/${pr.attachments[0].id}/file`
                  : pr.attachmentUrl;
                return (
                  <div key={pr.id} style={{ background: '#FFFFFF', borderRadius: '14px', padding: '13px', border: '1px solid #E2E8F0' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F172A' }}>{pr.prNumber}</div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#334155' }}>
                          {stripInternalEntityCode(pr.dealer?.name || pr.receivedFrom)}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                          {fmtDate(pr.receiptDate)} · {pr.paymentMethod} {pr.bankName ? `(${pr.bankName})` : ''}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '14px', fontWeight: 800, color: '#047857' }}>{fmtPkr(pr.totalAmount)}</div>
                        <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '99px', background: st.bg, color: st.color, border: `1px solid ${st.border}` }}>
                          {st.label}
                        </span>
                      </div>
                    </div>

                    {attUrl ? (
                      <button
                        type="button"
                        onClick={() => openAttachmentPreview(attUrl)}
                        style={{ marginTop: '8px', padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#F8FAFC', fontSize: '12px', fontWeight: 700, color: '#1D4ED8', cursor: 'pointer' }}
                      >
                        View Uploaded PR Picture ({(pr.attachments || []).length || 1})
                      </button>
                    ) : (
                      <div style={{ marginTop: '6px', fontSize: '11.5px', color: '#94A3B8', fontStyle: 'italic' }}>
                        No supporting attachment provided
                      </div>
                    )}

                    {pr.rejectionReason && (
                      <div style={{ marginTop: '8px', padding: '8px 10px', borderRadius: '8px', background: '#FEF2F2', color: '#B91C1C', fontSize: '12px' }}>
                        <strong>Rejected:</strong> {pr.rejectionReason}
                      </div>
                    )}

                    {pr.status === 'REJECTED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPr(pr);
                          setShowPrForm(true);
                        }}
                        style={{ marginTop: '8px', width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #2563EB', background: '#EFF6FF', color: '#1D4ED8', fontSize: '12.5px', fontWeight: 800, cursor: 'pointer' }}
                      >
                        Edit & Resubmit PR
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      )}

      {/* TAB 5: PERSONAL LEDGER (OFFICIAL + SEPARATE RECONCILIATION) */}
      {tab === 'ledger' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', background: '#E2E8F0', padding: '4px', borderRadius: '11px' }}>
            <button
              type="button"
              onClick={() => setLedgerSubTab('official')}
              style={{
                padding: '9px',
                borderRadius: '8px',
                border: 'none',
                background: ledgerSubTab === 'official' ? '#FFFFFF' : 'transparent',
                color: ledgerSubTab === 'official' ? '#0F172A' : '#475569',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Official Sales & Collection
            </button>
            <button
              type="button"
              onClick={() => setLedgerSubTab('reconciliation')}
              style={{
                padding: '9px',
                borderRadius: '8px',
                border: 'none',
                background: ledgerSubTab === 'reconciliation' ? '#FFFFFF' : 'transparent',
                color: ledgerSubTab === 'reconciliation' ? '#0F172A' : '#475569',
                fontSize: '12.5px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              Payment & PR Recon
            </button>
          </div>

          {ledgerSubTab === 'official' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div style={{ background: '#FFFFFF', padding: '12px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Target vs Sales</div>
                  <div style={{ fontSize: '14.5px', fontWeight: 800 }}>{fmtPkr(perf?.metrics?.totalRevenue)}</div>
                  <div style={{ fontSize: '11px', color: '#0F766E' }}>Target: {fmtPkr(perf?.metrics?.target)}</div>
                </div>
                <div style={{ background: '#FFFFFF', padding: '12px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Actual Collection</div>
                  <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#047857' }}>{fmtPkr(perf?.metrics?.totalCollection)}</div>
                  <div style={{ fontSize: '11px', color: '#475569' }}>Recovery: {Number(perf?.metrics?.collectionPercent || 0).toFixed(1)}%</div>
                </div>
              </div>
              {(perf?.dealers || []).map((d: any) => (
                <div
                  key={d.dealerId}
                  onClick={() => setLedgerDealer({ id: d.dealerId, name: stripInternalEntityCode(d.dealerName) || d.dealerName })}
                  style={{ background: '#FFFFFF', padding: '11px', borderRadius: '12px', border: '1px solid #E2E8F0', cursor: 'pointer' }}
                >
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#0F172A' }}>
                    {stripInternalEntityCode(d.dealerName) || d.dealerName}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginTop: '4px' }}>
                    <span>Sales: {fmtPkr(d.actualSales)}</span>
                    <span style={{ color: '#047857', fontWeight: 700 }}>Coll: {fmtPkr(d.totalCollection)}</span>
                    <span style={{ color: '#DC2626', fontWeight: 700 }}>Bal: {fmtPkr(d.outstandingBalance)}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ fontSize: '11.5px', color: '#475569', background: '#EFF6FF', padding: '9px 11px', borderRadius: '10px', border: '1px solid #BFDBFE' }}>
                Independent Sales Officer Payment & PR Reconciliation Ledger (separate from official dealer accounting).
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input type="date" value={reconFrom} onChange={(e) => setReconFrom(e.target.value)} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12.5px' }} />
                <input type="date" value={reconTo} onChange={(e) => setReconTo(e.target.value)} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12.5px' }} />
              </div>

              {reconLedger ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div style={{ background: '#FFFFFF', padding: '10px', borderRadius: '11px', border: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Opening Balance</div>
                      <div style={{ fontSize: '14px', fontWeight: 800 }}>{fmtPkr(reconLedger.summary?.openingBalance)}</div>
                    </div>
                    <div style={{ background: '#FFFFFF', padding: '10px', borderRadius: '11px', border: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Closing ({reconLedger.summary?.statusLabel || 'Reconciled'})</div>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: '#0F766E' }}>{fmtPkr(reconLedger.summary?.closingBalance)}</div>
                    </div>
                    <div style={{ background: '#FFFFFF', padding: '10px', borderRadius: '11px', border: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Received Payments</div>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: '#047857' }}>{fmtPkr(reconLedger.summary?.totalPayments)}</div>
                    </div>
                    <div style={{ background: '#FFFFFF', padding: '10px', borderRadius: '11px', border: '1px solid #E2E8F0' }}>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Submitted PRs</div>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: '#DC2626' }}>{fmtPkr(reconLedger.summary?.totalPrs)}</div>
                    </div>
                  </div>
                  {(reconLedger.entries || []).map((row: any) => (
                    <div key={row.id} style={{ background: '#FFFFFF', padding: '11px', borderRadius: '11px', border: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between' }}>
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>
                          {row.entryType === 'PAYMENT' ? `Payment (${row.bankName || 'Cash'})` : `${row.dealerName || 'Dealer'} · ${row.prNumber || 'PR'}`}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748B' }}>{fmtDate(row.entryDate)}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        {Number(row.receivedAmount || 0) > 0 && <div style={{ fontSize: '13px', fontWeight: 800, color: '#047857' }}>+{fmtPkr(row.receivedAmount)}</div>}
                        {Number(row.prAmount || 0) > 0 && <div style={{ fontSize: '13px', fontWeight: 800, color: '#DC2626' }}>-{fmtPkr(row.prAmount)}</div>}
                        <div style={{ fontSize: '11px', color: '#475569' }}>Bal: {fmtPkr(row.runningBalance)}</div>
                      </div>
                    </div>
                  ))}
                </>
              ) : (
                <div style={{ padding: '20px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
                  No reconciliation entries recorded yet.
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* CREDIT OVERRIDE REQUEST MODAL */}
      {overrideOrder && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 1250, background: 'rgba(15,23,42,0.65)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ width: '100%', maxWidth: '420px', background: '#FFFFFF', borderRadius: '16px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ fontSize: '15px', fontWeight: 800, color: '#0F172A' }}>
              Request Credit Override — {overrideOrder.orderNumber}
            </div>
            <div style={{ fontSize: '12px', color: '#475569' }}>
              Dealer: <strong>{stripInternalEntityCode(overrideOrder.dealer?.name) || overrideOrder.dealer?.name}</strong> · Amount: <strong>{fmtPkr(overrideOrder.totalAmount)}</strong>
            </div>
            <textarea
              rows={3}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Explain why credit override is justified (e.g. cheque in transit, seasonal commitment)..."
              style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '13px', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setOverrideOrder(null)}
                style={{ padding: '10px', borderRadius: '10px', border: '1px solid #CBD5E1', background: '#F8FAFC', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={overrideBusy}
                onClick={handleSubmitCreditOverride}
                style={{ padding: '10px', borderRadius: '10px', border: 'none', background: '#D97706', color: '#FFFFFF', fontSize: '13px', fontWeight: 800, cursor: 'pointer' }}
              >
                {overrideBusy ? 'Sending...' : 'Submit Request'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DEALER LEDGER SHEET */}
      {ledgerDealer && (
        <MobileDealerLedgerSheet
          dealerId={ledgerDealer.id}
          dealerName={ledgerDealer.name}
          onClose={() => setLedgerDealer(null)}
        />
      )}

      {/* IMAGE PREVIEW LIGHTBOX */}
      {previewImgUrl && (
        <div
          onClick={() => {
            URL.revokeObjectURL(previewImgUrl);
            setPreviewImgUrl(null);
          }}
          style={{ position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}
        >
          <img src={previewImgUrl} alt="PR Attachment" style={{ maxWidth: '100%', maxHeight: '85vh', borderRadius: '12px' }} />
        </div>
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
          { id: 'home', label: 'Home' },
          { id: 'dealers', label: 'Dealers' },
          { id: 'orders', label: `Orders${pendingOrdersCount > 0 ? ` (${pendingOrdersCount})` : ''}` },
          { id: 'prs', label: `PRs${pendingPrsCount > 0 ? ` (${pendingPrsCount})` : ''}` },
          { id: 'ledger', label: 'Ledger' },
        ].map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as SoTab)}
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
