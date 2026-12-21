'use client';

/**
 * SHEHSWAR ONE360 — Mobile Provisional Receipt (PR) Form with Camera & Gallery Upload
 *
 * Uses 100% canonical Web ERP endpoints:
 * - GET  /api/v1/provisional-receipts/next-number
 * - GET  /api/v1/provisional-receipts/dealers-by-officer
 * - GET  /api/v1/financial-transactions/bank-accounts
 * - GET  /api/v1/pricing/schemes/active
 * - POST /api/v1/attachments/upload (persistent file storage with compression & progress)
 * - POST /api/v1/provisional-receipts (create PENDING_APPROVAL)
 * - POST /api/v1/provisional-receipts/:id/resubmit (resubmit REJECTED PR)
 */
import React, { useRef } from 'react';
import { stripEntityCode as stripInternalEntityCode } from '../../lib/display-cleanup';
import { useProvisionalReceiptEngine, useDealerSearch } from '../../hooks/erp';

export interface MobileProvisionalReceiptFormProps {
  companyId?: string;
  editingPr?: any | null;
  onSubmitted: () => void;
  onCancel?: () => void;
}

export const MobileProvisionalReceiptForm: React.FC<MobileProvisionalReceiptFormProps> = ({
  companyId,
  editingPr,
  onSubmitted,
  onCancel,
}) => {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  const { query: dealerSearch, setQuery: setDealerSearch, dealers } = useDealerSearch({
    companyId,
    limit: 40,
  });

  const {
    prNumber,
    setPrNumber,
    receiptDate,
    setReceiptDate,
    selectedDealer,
    setSelectedDealer,
    paymentMethod,
    setPaymentMethod,
    banks,
    bankAccountId,
    setBankAccountId,
    bankName,
    setBankName,
    referenceNumber,
    setReferenceNumber,
    schemes,
    schemeId,
    setSchemeId,
    amount,
    setAmount,
    remarks,
    setRemarks,
    attachments,
    uploading,
    uploadProgress,
    uploadFiles: handleFilesSelected,
    removeAttachment,
    submitting,
    submitPr,
  } = useProvisionalReceiptEngine({
    companyId,
    editingPr,
    submittedFrom: 'MOBILE',
    onSubmitted,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || uploading) return;
    await submitPr();
  };

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0F172A' }}>
          {editingPr ? `Edit & Resubmit PR ${editingPr.prNumber}` : 'Submit Provisional Receipt (PR)'}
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

      {/* Dealer Picker */}
      <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0' }}>
        <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
          Dealer * (Assigned Dealers Only)
        </label>
        {selectedDealer ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: '10px', background: '#F0FDFA', border: '1px solid #99F6E4' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#0F172A' }}>
                {stripInternalEntityCode(selectedDealer.name) || selectedDealer.name}
              </div>
              <div style={{ fontSize: '12px', color: '#475569' }}>
                {[stripInternalEntityCode(selectedDealer.territory?.name), selectedDealer.address || selectedDealer.city].filter(Boolean).join(' · ')}
              </div>
            </div>
            {!editingPr && (
              <button
                type="button"
                onClick={() => setSelectedDealer(null)}
                style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', background: '#FFFFFF', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
              >
                Change
              </button>
            )}
          </div>
        ) : (
          <>
            <input
              type="text"
              value={dealerSearch}
              onChange={(e) => setDealerSearch(e.target.value)}
              placeholder="Search assigned dealer..."
              style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '14px', boxSizing: 'border-box' }}
            />
            <div style={{ maxHeight: '160px', overflowY: 'auto', marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {dealers.slice(0, 12).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDealer(d);
                    setDealerSearch('');
                  }}
                  style={{ textAlign: 'left', padding: '9px 11px', borderRadius: '9px', border: '1px solid #E2E8F0', background: '#F8FAFC', cursor: 'pointer' }}
                >
                  <div style={{ fontWeight: 700, fontSize: '13.5px', color: '#0F172A' }}>
                    {stripInternalEntityCode(d.name) || d.name}
                  </div>
                  <div style={{ fontSize: '11.5px', color: '#64748B' }}>
                    {[stripInternalEntityCode(d.territory?.name), d.address || d.city].filter(Boolean).join(' · ')}
                  </div>
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Receipt Metadata */}
      <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            PR Number *
          </label>
          <input
            type="text"
            value={prNumber}
            onChange={(e) => setPrNumber(e.target.value)}
            readOnly={Boolean(editingPr)}
            placeholder="PR-2026-0001"
            style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', fontWeight: 700, boxSizing: 'border-box' }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            PR Date *
          </label>
          <input
            type="date"
            value={receiptDate}
            onChange={(e) => setReceiptDate(e.target.value)}
            style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box' }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            Payment Method *
          </label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value as any)}
            style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', background: '#FFFFFF' }}
          >
            <option value="CASH">Cash</option>
            <option value="ONLINE">Online Bank Transfer</option>
            <option value="CHEQUE">Cheque</option>
            <option value="DD">Demand Draft (DD)</option>
            <option value="OTHER">Adjustment / Other</option>
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            Amount (PKR) *
          </label>
          <input
            type="number"
            min={1}
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '14px', fontWeight: 800, boxSizing: 'border-box' }}
          />
        </div>

        {paymentMethod !== 'CASH' && (
          <>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                Bank Account / Bank Name
              </label>
              {banks.length > 0 ? (
                <select
                  value={bankAccountId}
                  onChange={(e) => {
                    setBankAccountId(e.target.value);
                    const b = banks.find((x) => x.id === e.target.value);
                    if (b) setBankName(b.bankName || b.accountTitle || '');
                  }}
                  style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', background: '#FFFFFF' }}
                >
                  <option value="">Select company bank...</option>
                  {banks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bankName} — {b.accountTitle || b.accountNumber}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Enter bank name (e.g. HBL, UBL, MCB)"
                  style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box' }}
                />
              )}
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                Slip / Cheque / Reference #
              </label>
              <input
                type="text"
                value={referenceNumber}
                onChange={(e) => setReferenceNumber(e.target.value)}
                placeholder="Deposit slip or cheque reference"
                style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>
          </>
        )}

        <div style={{ gridColumn: '1 / -1' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            Associated Scheme (Optional)
          </label>
          <select
            value={schemeId}
            onChange={(e) => setSchemeId(e.target.value)}
            style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', background: '#FFFFFF' }}
          >
            <option value="">Unallocated / General Recovery</option>
            {schemes.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shortCode || s.code} — {s.name}
              </option>
            ))}
          </select>
        </div>

        <div style={{ gridColumn: '1 / -1' }}>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
            Remarks / Adjustment Details
          </label>
          <textarea
            rows={2}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Notes for Finance reviewer..."
            style={{ width: '100%', padding: '10px', borderRadius: '9px', border: '1.5px solid #CBD5E1', fontSize: '13.5px', boxSizing: 'border-box', fontFamily: 'inherit' }}
          />
        </div>
      </div>

      {/* Camera Capture & Gallery Upload */}
      <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '14px', border: '1px solid #E2E8F0' }}>
        <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0F172A', marginBottom: '8px' }}>
          PR Picture & Supporting Evidence (Optional)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            disabled={uploading}
            style={{
              padding: '12px',
              borderRadius: '10px',
              border: '1.5px dashed #0D9488',
              background: '#F0FDFA',
              color: '#0F766E',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Take Photo
          </button>
          <button
            type="button"
            onClick={() => galleryInputRef.current?.click()}
            disabled={uploading}
            style={{
              padding: '12px',
              borderRadius: '10px',
              border: '1.5px dashed #3B82F6',
              background: '#EFF6FF',
              color: '#1D4ED8',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Gallery / PDF
          </button>
        </div>
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*,application/pdf"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        {uploading && (
          <div style={{ marginTop: '10px' }}>
            <div style={{ fontSize: '11.5px', color: '#0F766E', fontWeight: 600, marginBottom: '4px' }}>
              Compressing & uploading... {uploadProgress}%
            </div>
            <div style={{ height: '6px', background: '#E2E8F0', borderRadius: '99px', overflow: 'hidden' }}>
              <div style={{ width: `${uploadProgress}%`, height: '100%', background: '#0D9488', transition: 'width 200ms' }} />
            </div>
          </div>
        )}

        {attachments.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' }}>
            {attachments.map((att) => (
              <div
                key={att.id}
                style={{
                  position: 'relative',
                  width: '88px',
                  borderRadius: '10px',
                  border: '1px solid #CBD5E1',
                  overflow: 'hidden',
                  background: '#F8FAFC',
                }}
              >
                {att.previewUrl ? (
                  <img src={att.previewUrl} alt={att.fileName} style={{ width: '88px', height: '72px', objectFit: 'cover', display: 'block' }} />
                ) : (
                  <div style={{ height: '72px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#475569', padding: '4px', textAlign: 'center' }}>
                    {att.fileName.slice(0, 14)}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachment(att.id)}
                  style={{
                    position: 'absolute',
                    top: '3px',
                    right: '3px',
                    width: '20px',
                    height: '20px',
                    borderRadius: '50%',
                    border: 'none',
                    background: 'rgba(15,23,42,0.75)',
                    color: '#FFFFFF',
                    fontSize: '11px',
                    cursor: 'pointer',
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={submitting || uploading}
        style={{
          width: '100%',
          padding: '14px',
          borderRadius: '12px',
          border: 'none',
          background: submitting || uploading ? '#94A3B8' : '#0D9488',
          color: '#FFFFFF',
          fontSize: '15px',
          fontWeight: 800,
          cursor: submitting || uploading ? 'not-allowed' : 'pointer',
        }}
      >
        {submitting ? 'Submitting PR...' : editingPr ? 'Resubmit PR for Approval' : 'Submit PR for ERP Approval'}
      </button>
    </form>
  );
};
