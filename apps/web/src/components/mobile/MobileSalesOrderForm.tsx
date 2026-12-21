'use client';

/**
 * SHEHSWAR ONE360 — Mobile Sales Order Creation & Resubmission Form
 *
 * Uses 100% canonical Web ERP endpoints:
 * - GET  /api/v1/dealers?search=... (territory-aware fuzzy search)
 * - GET  /api/v1/master-data/warehouses
 * - GET  /api/v1/pricing/schemes/active
 * - GET  /api/v1/sales-orders/available-products?warehouseId=...
 * - POST /api/v1/pricing/resolve (server-authoritative base rate, discount %, net unit rate)
 * - POST /api/v1/sales-orders (create) / POST /api/v1/sales-orders/:id/resubmit (resubmit rejected)
 */
import React from 'react';
import { stripEntityCode as stripInternalEntityCode } from '../../lib/display-cleanup';
import { useSalesOrderEngine, useDealerSearch } from '../../hooks/erp';
import { fmtPkr } from './mobile-helpers';

export interface MobileSalesOrderFormProps {
  companyId?: string;
  editingOrder?: any | null;
  onSubmitted: () => void;
  onCancel?: () => void;
}

export const MobileSalesOrderForm: React.FC<MobileSalesOrderFormProps> = ({
  companyId,
  editingOrder,
  onSubmitted,
  onCancel,
}) => {
  const { query: dealerQuery, setQuery: setDealerQuery, dealers } = useDealerSearch({
    companyId,
    limit: 40,
  });

  const {
    selectedDealer,
    setSelectedDealer,
    warehouses,
    warehouseId,
    setWarehouseId,
    schemes,
    products,
    paymentTerm,
    setPaymentTerm,
    orderDate,
    setOrderDate,
    isAcknowledged,
    setIsAcknowledged,
    notes,
    setNotes,
    lines,
    addLine,
    removeLine,
    updateLine,
    grandTotal,
    creditCheck,
    creditChecking,
    submitting,
    submitOrder,
  } = useSalesOrderEngine({ companyId, editingOrder, onSubmitted });

  const handleProductChange = (lineKey: string, productId: string) => {
    const prod = products.find((p) => p.id === productId);
    const activeBatch =
      (prod?.batches || []).find((b: any) => b.isActive !== false && Number(b.availableQuantity ?? 1) > 0) ||
      prod?.batches?.[0];
    const currentLine = lines.find((l) => l.key === lineKey);
    const schemeId = currentLine?.schemeId || schemes[0]?.id || '';
    updateLine(
      lineKey,
      {
        schemeId,
        finishedProductId: productId,
        productName: stripInternalEntityCode(prod?.productName) || prod?.productName || '',
        packing: prod?.packSize?.name || prod?.packingUnit || '',
        batchId: activeBatch?.id || '',
        batchNumber: activeBatch?.batchNumber || '',
      },
      Boolean(schemeId && productId),
    );
  };

  const handleSchemeChange = (lineKey: string, schemeId: string) => {
    const currentLine = lines.find((l) => l.key === lineKey);
    updateLine(lineKey, { schemeId }, Boolean(schemeId && currentLine?.finishedProductId));
  };

  const handleQtyChange = (lineKey: string, qtyVal: number) => {
    updateLine(lineKey, { quantity: Math.max(1, Number(qtyVal || 1)) }, false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    await submitOrder();
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>
          {editingOrder ? `Edit & Resubmit ${editingOrder.orderNumber}` : 'New Sales Order'}
        </h3>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            style={{ background: 'none', border: 'none', color: '#64748B', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}
          >
            Cancel
          </button>
        )}
      </div>

      {/* Dealer Search & Selection */}
      <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0' }}>
        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
          Dealer * (Search by Territory Code, Name, Shop, or Address)
        </label>
        {selectedDealer ? (
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '10px 12px',
              borderRadius: '10px',
              background: '#F0FDFA',
              border: '1px solid #99F6E4',
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#0F172A' }}>
                {stripInternalEntityCode(selectedDealer.name) || selectedDealer.name}
              </div>
              <div style={{ fontSize: '12px', color: '#475569' }}>
                {[selectedDealer.territory?.name, selectedDealer.address || selectedDealer.city].filter(Boolean).join(' · ')}
              </div>
              <div style={{ fontSize: '11.5px', color: '#0F766E', marginTop: '2px', fontWeight: 600 }}>
                Balance: {fmtPkr(selectedDealer.currentBalance)} · Limit: {fmtPkr(selectedDealer.creditLimit)}
              </div>
            </div>
            {!editingOrder && (
              <button
                type="button"
                onClick={() => setSelectedDealer(null)}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  background: '#FFFFFF',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Change
              </button>
            )}
          </div>
        ) : (
          <>
            <input
              type="text"
              value={dealerQuery}
              onChange={(e) => setDealerQuery(e.target.value)}
              placeholder="e.g. SHP Hafiz Traders..."
              style={{
                width: '100%',
                padding: '11px 12px',
                borderRadius: '10px',
                border: '1.5px solid #CBD5E1',
                fontSize: '14px',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
            <div style={{ maxHeight: '180px', overflowY: 'auto', marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {dealers.slice(0, 12).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDealer(d);
                    setDealerQuery('');
                  }}
                  style={{
                    textAlign: 'left',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    background: '#F8FAFC',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#0F172A' }}>
                    {stripInternalEntityCode(d.name) || d.name}
                    {d.businessName && d.businessName !== d.name ? ` — ${stripInternalEntityCode(d.businessName)}` : ''}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                    {[stripInternalEntityCode(d.territory?.name), d.address || d.city].filter(Boolean).join(' · ')}
                  </div>
                </button>
              ))}
              {dealers.length === 0 && (
                <div style={{ fontSize: '12px', color: '#94A3B8', padding: '8px' }}>No authorized dealers matched.</div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Order Header Controls */}
      <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <div style={{ gridColumn: '1 / -1' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
            Dispatch Warehouse *
          </label>
          <select
            value={warehouseId}
            onChange={(e) => setWarehouseId(e.target.value)}
            style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '14px', background: '#FFFFFF' }}
          >
            <option value="">Select warehouse...</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {stripInternalEntityCode(w.name) || w.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
            Order Date
          </label>
          <input
            type="date"
            value={orderDate}
            onChange={(e) => setOrderDate(e.target.value)}
            style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box' }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
            Payment Term
          </label>
          <select
            value={paymentTerm}
            onChange={(e) => setPaymentTerm(e.target.value)}
            style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', background: '#FFFFFF' }}
          >
            <option value="CREDIT">Credit</option>
            <option value="CASH">Cash</option>
            <option value="ADVANCE">Advance</option>
          </select>
        </div>

        {/* Acknowledgement Toggle (true / false) */}
        <div
          style={{
            gridColumn: '1 / -1',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '10px 12px',
            borderRadius: '10px',
            background: isAcknowledged ? '#ECFDF5' : '#F8FAFC',
            border: `1px solid ${isAcknowledged ? '#A7F3D0' : '#E2E8F0'}`,
          }}
        >
          <div>
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#0F172A' }}>Dealer Acknowledgement</div>
            <div style={{ fontSize: '11.5px', color: '#64748B' }}>
              {isAcknowledged ? 'Marked as Acknowledged (true)' : 'Pending Acknowledgement (false)'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isAcknowledged}
            onClick={() => setIsAcknowledged((v) => !v)}
            style={{
              width: '50px',
              height: '28px',
              borderRadius: '999px',
              border: 'none',
              background: isAcknowledged ? '#0D9488' : '#CBD5E1',
              position: 'relative',
              cursor: 'pointer',
              transition: 'background 150ms',
            }}
          >
            <span
              style={{
                position: 'absolute',
                top: '3px',
                left: isAcknowledged ? '25px' : '3px',
                width: '22px',
                height: '22px',
                borderRadius: '50%',
                background: '#FFFFFF',
                transition: 'left 150ms',
                boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
              }}
            />
          </button>
        </div>
      </div>

      {/* Product Lines (Server-Authoritative Scheme Pricing & Warehouse Stock) */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>Products ({lines.length})</span>
          <button
            type="button"
            onClick={addLine}
            style={{
              padding: '7px 12px',
              borderRadius: '9px',
              border: '1px solid #0D9488',
              background: '#F0FDFA',
              color: '#0F766E',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            + Add Product
          </button>
        </div>

        {lines.map((line, index) => {
          const selectedProd = products.find((p) => p.id === line.finishedProductId);
          const availStock = Number(selectedProd?.availableStock ?? selectedProd?.stockOnHand ?? 0);
          const batches = selectedProd?.batches || [];

          return (
            <div
              key={line.key}
              style={{
                background: '#FFFFFF',
                borderRadius: '14px',
                padding: '13px',
                border: line.rateError ? '1.5px solid #FCA5A5' : '1px solid #E2E8F0',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '12px', fontWeight: 800, color: '#0F766E' }}>Line #{index + 1}</span>
                {lines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeLine(line.key)}
                    style={{ background: 'none', border: 'none', color: '#DC2626', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    Remove
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                    Scheme *
                  </label>
                  <select
                    value={line.schemeId}
                    onChange={(e) => handleSchemeChange(line.key, e.target.value)}
                    style={{ width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13px', background: '#FFFFFF' }}
                  >
                    <option value="">Select scheme...</option>
                    {schemes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.shortCode || s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={line.quantity}
                    onChange={(e) => handleQtyChange(line.key, Number(e.target.value))}
                    style={{ width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', fontWeight: 700, boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  Finished Product * (Showing Live Warehouse Stock)
                </label>
                <select
                  value={line.finishedProductId}
                  onChange={(e) => handleProductChange(line.key, e.target.value)}
                  style={{ width: '100%', padding: '9px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13px', background: '#FFFFFF' }}
                >
                  <option value="">Select product...</option>
                  {products.map((p) => {
                    const stk = Number(p.availableStock ?? p.stockOnHand ?? 0);
                    return (
                      <option key={p.id} value={p.id}>
                        {stripInternalEntityCode(p.productName) || p.productName} ({stk} avail)
                      </option>
                    );
                  })}
                </select>
              </div>

              {selectedProd && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px' }}>
                  <span style={{ color: availStock > 0 ? '#047857' : '#DC2626', fontWeight: 700 }}>
                    Stock in WH: {availStock} {line.packing ? `(${line.packing})` : ''}
                  </span>
                  {batches.length > 0 && (
                    <select
                      value={line.batchId}
                      onChange={(e) => {
                        const b = batches.find((x: any) => x.id === e.target.value);
                        updateLine(line.key, { batchId: b?.id || '', batchNumber: b?.batchNumber || '' });
                      }}
                      style={{ padding: '4px 8px', borderRadius: '7px', border: '1px solid #CBD5E1', fontSize: '11.5px', background: '#F8FAFC' }}
                    >
                      {batches.map((b: any) => (
                        <option key={b.id} value={b.id}>
                          Batch {b.batchNumber} ({Number(b.availableQuantity ?? 0)})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {line.resolving && <div style={{ fontSize: '12px', color: '#0284C7' }}>Resolving scheme rate...</div>}
              {line.rateError && (
                <div style={{ fontSize: '12px', color: '#DC2626', background: '#FEF2F2', padding: '8px', borderRadius: '8px' }}>
                  {line.rateError}
                </div>
              )}

              {!line.rateError && line.unitPrice > 0 && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: '6px',
                    background: '#F8FAFC',
                    padding: '8px',
                    borderRadius: '9px',
                    fontSize: '11.5px',
                  }}
                >
                  <div>
                    <div style={{ color: '#64748B' }}>Base</div>
                    <div style={{ fontWeight: 700 }}>{line.baseRate.toLocaleString()}</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }}>Disc %</div>
                    <div style={{ fontWeight: 700, color: '#047857' }}>{line.discountPercent}%</div>
                  </div>
                  <div>
                    <div style={{ color: '#64748B' }}>Net Rate</div>
                    <div style={{ fontWeight: 700 }}>{line.unitPrice.toLocaleString()}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ color: '#64748B' }}>Total</div>
                    <div style={{ fontWeight: 800, color: '#0F766E' }}>{line.totalPrice.toLocaleString()}</div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Remarks */}
      <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0' }}>
        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
          Remarks / Delivery Instructions
        </label>
        <textarea
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional remarks..."
          style={{ width: '100%', padding: '10px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box', fontFamily: 'inherit' }}
        />
      </div>

      {/* Live Credit Pre-Check Status (Shared Engine POST /api/v1/credit/check) */}
      {paymentTerm === 'CREDIT' && selectedDealer && grandTotal > 0 && (
        <div
          style={{
            borderRadius: '12px',
            padding: '11px 13px',
            background: creditChecking
              ? '#F8FAFC'
              : creditCheck?.overall?.allowed === false
                ? '#FEF2F2'
                : '#ECFDF5',
            border: `1px solid ${
              creditChecking
                ? '#E2E8F0'
                : creditCheck?.overall?.allowed === false
                  ? '#FECACA'
                  : '#A7F3D0'
            }`,
            fontSize: '12px',
          }}
        >
          {creditChecking ? (
            <span style={{ color: '#475569', fontWeight: 600 }}>Checking dealer & tier credit availability...</span>
          ) : creditCheck?.overall?.allowed === false ? (
            <div style={{ color: '#B91C1C' }}>
              <div style={{ fontWeight: 800 }}>⚠ Credit Limit Exceeded ({creditCheck.overall.blockingLevel || 'DEALER'})</div>
              <div style={{ marginTop: '2px' }}>
                {creditCheck.overall.reason || 'Order will be saved on CREDIT_HOLD until a Credit Override is approved.'}
              </div>
            </div>
          ) : creditCheck?.overall?.allowed === true ? (
            <div style={{ color: '#047857', fontWeight: 700 }}>
              ✓ Credit Pre-Check Passed — Within approved credit limit
            </div>
          ) : null}
        </div>
      )}

      {/* Sticky Submit Footer */}
      <div
        style={{
          background: '#0F172A',
          color: '#FFFFFF',
          borderRadius: '14px',
          padding: '14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <div>
          <div style={{ fontSize: '11px', color: '#94A3B8', fontWeight: 600 }}>GRAND TOTAL</div>
          <div style={{ fontSize: '18px', fontWeight: 800 }}>{fmtPkr(grandTotal)}</div>
        </div>
        <button
          type="submit"
          disabled={submitting}
          style={{
            padding: '12px 20px',
            borderRadius: '11px',
            border: 'none',
            background: submitting ? '#475569' : '#0D9488',
            color: '#FFFFFF',
            fontSize: '14px',
            fontWeight: 800,
            cursor: submitting ? 'not-allowed' : 'pointer',
          }}
        >
          {submitting ? 'Submitting...' : editingOrder ? 'Resubmit Order' : 'Submit Order'}
        </button>
      </div>
    </form>
  );
};
