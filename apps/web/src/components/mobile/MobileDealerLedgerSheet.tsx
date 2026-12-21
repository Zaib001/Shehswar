'use client';

/**
 * SHEHSWAR ONE360 — Reusable Mobile Dealer Ledger Drawer/Sheet
 *
 * Shared by both Regional Manager and Sales Officer mobile workspaces.
 * Fetches directly from canonical GET /api/v1/dealers/:id/ledger (Geo-RBAC enforced).
 * Strictly read-only — produces identical balances to Web ERP DealerLedgerModal.
 */
import React, { useState } from 'react';
import { stripEntityCode as stripInternalEntityCode } from '../../lib/display-cleanup';
import { useDealerLedger } from '../../hooks/erp';
import { fmtPkr, fmtDate } from './mobile-helpers';

export interface MobileDealerLedgerSheetProps {
  dealerId: string;
  dealerName?: string;
  readOnlyAck?: boolean;
  onClose: () => void;
}

export const MobileDealerLedgerSheet: React.FC<MobileDealerLedgerSheetProps> = ({
  dealerId,
  dealerName,
  readOnlyAck = false,
  onClose,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const {
    ledgerData: ledger,
    entries,
    summary,
    loading,
    error,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    canConfirmAck: canAckConfirmed,
    ackingOrderId,
    confirmOrderAcknowledgement,
  } = useDealerLedger({ dealerId, readOnlyAck, enabled: true });

  const handleConfirmAck = async (ev: React.MouseEvent, salesOrderId: string) => {
    ev.stopPropagation();
    await confirmOrderAcknowledgement(salesOrderId);
  };

  const dealerTitle =
    stripInternalEntityCode(ledger?.dealer?.name || dealerName) || dealerName || 'Dealer Ledger';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        background: '#F8FAFC',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: '14px 16px',
          background: '#0F172A',
          color: '#FFFFFF',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '15px', fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {dealerTitle}
          </div>
          <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>
            Official Dealer Ledger (Read-Only)
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          style={{
            padding: '7px 12px',
            borderRadius: '9px',
            border: '1px solid rgba(255,255,255,0.2)',
            background: 'rgba(255,255,255,0.08)',
            color: '#FFFFFF',
            fontSize: '12.5px',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          Close
        </button>
      </div>

      {/* Date Filters */}
      <div style={{ padding: '10px 14px', background: '#FFFFFF', borderBottom: '1px solid #E2E8F0', display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px', alignItems: 'center' }}>
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12.5px' }}
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          style={{ padding: '8px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '12.5px' }}
        />
        {(startDate || endDate) && (
          <button
            type="button"
            onClick={() => {
              setStartDate('');
              setEndDate('');
            }}
            style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#F8FAFC', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
          >
            Clear
          </button>
        )}
      </div>

      {/* Scrollable Content */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {loading && <div style={{ padding: '24px', textAlign: 'center', color: '#64748B', fontSize: '13px' }}>Loading official ledger...</div>}
        {error && (
          <div style={{ padding: '14px', borderRadius: '12px', background: '#FEF2F2', color: '#DC2626', fontSize: '13px', fontWeight: 600 }}>
            {error}
          </div>
        )}

        {!loading && !error && ledger && (
          <>
            {/* Summary KPI Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <div style={{ background: '#FFFFFF', borderRadius: '12px', padding: '11px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Opening Balance</div>
                <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#0F172A' }}>
                  {fmtPkr(summary.openingBalance ?? ledger.openingBalance)}
                </div>
              </div>
              <div style={{ background: '#FFFFFF', borderRadius: '12px', padding: '11px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Closing Outstanding</div>
                <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#DC2626' }}>
                  {fmtPkr(summary.closingBalance ?? ledger.closingBalance ?? ledger.currentBalance)}
                </div>
              </div>
              <div style={{ background: '#FFFFFF', borderRadius: '12px', padding: '11px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Posted Sales</div>
                <div style={{ fontSize: '14px', fontWeight: 800, color: '#1D4ED8' }}>
                  {fmtPkr(summary.totalSales ?? ledger.totalDebits)}
                </div>
              </div>
              <div style={{ background: '#FFFFFF', borderRadius: '12px', padding: '11px', border: '1px solid #E2E8F0' }}>
                <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600 }}>Actual Collection</div>
                <div style={{ fontSize: '14px', fontWeight: 800, color: '#047857' }}>
                  {fmtPkr(summary.totalCollection ?? ledger.totalCredits)}
                </div>
              </div>
            </div>

            {/* Transactions */}
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#475569' }}>
              Transactions ({entries.length}) · Tap any row for item details
            </div>
            {entries.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', background: '#FFFFFF', borderRadius: '12px', color: '#94A3B8', fontSize: '13px' }}>
                No ledger entries for the selected period.
              </div>
            ) : (
              entries.map((e: any) => {
                const isExpanded = expandedId === e.id;
                const debit = Number(e.debit || 0);
                const credit = Number(e.credit || 0);
                const items = Array.isArray(e.items) ? e.items : [];
                return (
                  <div
                    key={e.id}
                    onClick={() => setExpandedId(isExpanded ? null : e.id)}
                    style={{
                      background: '#FFFFFF',
                      borderRadius: '12px',
                      padding: '12px',
                      border: '1px solid #E2E8F0',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
                          {e.voucherNumber || e.sourceNumber || e.entryType}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                          {fmtDate(e.entryDate)} {e.schemeCode ? `· ${e.schemeCode}` : ''}
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        {debit > 0 && <div style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>+{fmtPkr(debit)} Dr</div>}
                        {credit > 0 && <div style={{ fontSize: '13px', fontWeight: 800, color: '#047857' }}>-{fmtPkr(credit)} Cr</div>}
                        <div style={{ fontSize: '11px', color: '#475569', fontWeight: 600 }}>
                          Bal: {fmtPkr(e.runningBalance)}
                        </div>
                      </div>
                    </div>

                    {e.description && (
                      <div style={{ fontSize: '12px', color: '#475569', marginTop: '6px' }}>{e.description}</div>
                    )}

                    {/* Confirmed Order Acknowledgement Status & One-Tap Action for Sales Officer */}
                    {(e.entryType === 'SALE_INVOICE' || e.entryType === 'SALES_INVOICE' || e.salesInvoiceId) &&
                      !String(e.entryType || '').includes('RETURN') &&
                      !String(e.entryType || '').includes('REVERSAL') && (
                        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: '99px',
                              background: e.isAcknowledged ? '#DCFCE7' : '#FEF3C7',
                              color: e.isAcknowledged ? '#15803D' : '#B45309',
                              border: `1px solid ${e.isAcknowledged ? '#86EFAC' : '#FDE68A'}`,
                            }}
                          >
                            Ack: {e.isAcknowledged ? '✓ Received' : 'Pending'}
                          </span>
                          {canAckConfirmed && e.salesOrderId && !e.isAcknowledged && (
                            <button
                              type="button"
                              disabled={ackingOrderId === e.salesOrderId}
                              onClick={(ev) => handleConfirmAck(ev, e.salesOrderId)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '8px',
                                border: '1px solid #0D9488',
                                background: '#F0FDFA',
                                color: '#0F766E',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: 'pointer',
                              }}
                            >
                              {ackingOrderId === e.salesOrderId ? 'Saving...' : 'Mark Ack ✓'}
                            </button>
                          )}
                        </div>
                      )}

                    {isExpanded && items.length > 0 && (
                      <div style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px dashed #E2E8F0', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {items.map((it: any, idx: number) => (
                          <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#334155' }}>
                            <div>
                              <span style={{ fontWeight: 700 }}>{stripInternalEntityCode(it.productName) || it.productName}</span>
                              {it.packSize ? ` (${it.packSize})` : ''}
                              <div style={{ fontSize: '11px', color: '#64748B' }}>
                                Qty {it.quantity} × {Number(it.price || it.rate || 0).toLocaleString()}
                                {Number(it.discountPercent || 0) > 0 ? ` · Disc ${it.discountPercent}%` : ''}
                              </div>
                            </div>
                            <div style={{ fontWeight: 700 }}>{fmtPkr(it.netAmount)}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </>
        )}
      </div>
    </div>
  );
};
