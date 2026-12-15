'use client';

/**
 * SHEHSWAR ONE360 - Shared Independent Financial / Inventory Posting UI
 *
 * Displays independent Financial vs Inventory posting statuses, historical
 * migration tags, Admin confirmation dialogs, Reversal workflow, Posting History
 * inspection, and Historical Financial Posting Preview.
 */
import React, { useState, useEffect } from 'react';
import { Button, Input, Modal, StatusBadge } from '../ui';
import { ApiClient } from '../../lib/api-client';
import { useToast } from '../../context/toast-context';

export type PostingDocKind = 'SALES_INVOICE' | 'SALES_RETURN';
export type PostingActionKind = 'POST_FINANCIAL' | 'POST_INVENTORY' | 'POST_COMPLETE' | 'REVERSE';

export interface PostingLifecycleDoc {
  id: string;
  invoiceNumber?: string;
  voucherNumber?: string;
  invoiceDate?: string;
  returnDate?: string;
  netAmount?: number | string;
  postingStatus?: string;
  financialPostingStatus?: string;
  inventoryPostingStatus?: string;
  financialPostedAt?: string | null;
  inventoryPostedAt?: string | null;
  financialReversedAt?: string | null;
  inventoryReversedAt?: string | null;
  postingMode?: string | null;
  migrationRef?: string | null;
  postingInconsistent?: boolean;
  postingAuditNotes?: string | null;
  isDeliveryChallan?: boolean;
  dealer?: { id?: string; name?: string; businessName?: string; code?: string } | null;
}

const fmtDate = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const pillStyle = (status: string): React.CSSProperties => {
  const s = (status || 'PENDING').toUpperCase();
  if (s === 'POSTED') {
    return { backgroundColor: '#dcfce7', color: '#15803d', border: '1px solid #86efac' };
  }
  if (s === 'REVERSED') {
    return { backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #fca5a5' };
  }
  if (s === 'PARTIALLY_POSTED') {
    return { backgroundColor: '#fef3c7', color: '#b45309', border: '1px solid #fcd34d' };
  }
  return { backgroundColor: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1' };
};

export const PostingStatusSummaryCell: React.FC<{ doc: PostingLifecycleDoc }> = ({ doc }) => {
  const overall = doc.postingStatus || 'DRAFT';
  const fin = doc.financialPostingStatus || (overall === 'POSTED' ? 'POSTED' : 'PENDING');
  const inv = doc.inventoryPostingStatus || (overall === 'POSTED' ? 'POSTED' : 'PENDING');
  const finDate = fmtDate(doc.financialPostedAt);
  const invDate = fmtDate(doc.inventoryPostedAt);

  const overallVariant =
    overall === 'POSTED'
      ? 'success'
      : overall === 'REVERSED'
      ? 'danger'
      : overall === 'PARTIALLY_POSTED'
      ? 'warning'
      : 'default';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '175px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
        <StatusBadge status={overall.replace(/_/g, ' ')} variant={overallVariant as any} />
        {doc.postingMode === 'HISTORICAL' && (
          <span
            title={doc.migrationRef ? `Migration Ref: ${doc.migrationRef}` : 'Historical financial posting'}
            style={{
              padding: '2px 6px',
              borderRadius: '9999px',
              fontSize: '10px',
              fontWeight: 700,
              backgroundColor: '#ede9fe',
              color: '#6d28d9',
              border: '1px solid #c4b5fd',
            }}
          >
            HISTORICAL
          </span>
        )}
        {doc.postingInconsistent && (
          <span
            title={doc.postingAuditNotes || 'Legacy record status inconsistency flagged for review'}
            style={{
              padding: '2px 6px',
              borderRadius: '9999px',
              fontSize: '10px',
              fontWeight: 700,
              backgroundColor: '#fef2f2',
              color: '#dc2626',
              border: '1px solid #fca5a5',
            }}
          >
            CHECK AUDIT
          </span>
        )}
      </div>

      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', fontSize: '10px', fontWeight: 700 }}>
        <span
          title={finDate ? `Financial Posted: ${finDate}` : 'Financial posting status'}
          style={{
            ...pillStyle(fin),
            padding: '1px 6px',
            borderRadius: '4px',
          }}
        >
          FIN: {fin}{finDate ? ` (${finDate})` : ''}
        </span>
        <span
          title={invDate ? `Inventory Posted: ${invDate}` : 'Inventory posting status'}
          style={{
            ...pillStyle(inv),
            padding: '1px 6px',
            borderRadius: '4px',
          }}
        >
          INV: {inv}{invDate ? ` (${invDate})` : ''}
        </span>
      </div>
    </div>
  );
};

export interface PostingActionButtonsProps {
  doc: PostingLifecycleDoc;
  docKind: PostingDocKind;
  isAdmin: boolean;
  onTriggerAction: (doc: PostingLifecycleDoc, action: PostingActionKind) => void;
  onOpenHistory: (doc: PostingLifecycleDoc) => void;
}

export const PostingActionButtons: React.FC<PostingActionButtonsProps> = ({
  doc,
  docKind,
  isAdmin,
  onTriggerAction,
  onOpenHistory,
}) => {
  const fin = doc.financialPostingStatus || (doc.postingStatus === 'POSTED' ? 'POSTED' : 'PENDING');
  const inv = doc.inventoryPostingStatus || (doc.postingStatus === 'POSTED' ? 'POSTED' : 'PENDING');
  const isDc = Boolean(doc.isDeliveryChallan);
  const isIntercompany = false; // Handled on server cleanly too

  return (
    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
      {isAdmin && fin !== 'POSTED' && !isDc && !isIntercompany && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onTriggerAction(doc, 'POST_FINANCIAL')}
          style={{
            fontSize: '11px',
            fontWeight: 600,
            color: '#6d28d9',
            borderColor: '#c4b5fd',
            padding: '3px 8px',
          }}
          title="Post Financial Transaction (Dealer Ledger + GL only; leaves stock untouched)"
        >
          Post Financial
        </Button>
      )}

      {isAdmin && inv !== 'POSTED' && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onTriggerAction(doc, 'POST_INVENTORY')}
          style={{
            fontSize: '11px',
            fontWeight: 600,
            color: '#0369a1',
            borderColor: '#7dd3fc',
            padding: '3px 8px',
          }}
          title="Post Inventory Movement only"
        >
          Post Inventory
        </Button>
      )}

      {isAdmin && (fin !== 'POSTED' || inv !== 'POSTED') && (
        <Button
          variant="primary"
          size="sm"
          onClick={() => onTriggerAction(doc, 'POST_COMPLETE')}
          style={{
            fontSize: '11px',
            fontWeight: 700,
            backgroundColor: '#059669',
            borderColor: '#047857',
            padding: '3px 8px',
          }}
          title={docKind === 'SALES_INVOICE' ? 'Post Complete Invoice' : 'Post Complete Return'}
        >
          Post Complete
        </Button>
      )}

      {isAdmin && (fin === 'POSTED' || inv === 'POSTED') && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onTriggerAction(doc, 'REVERSE')}
          style={{
            fontSize: '11px',
            fontWeight: 600,
            color: '#b91c1c',
            borderColor: '#fca5a5',
            padding: '3px 8px',
          }}
          title="Reverse posted financial and/or inventory state"
        >
          Reverse
        </Button>
      )}

      <Button
        variant="secondary"
        size="sm"
        onClick={() => onOpenHistory(doc)}
        style={{
          fontSize: '11px',
          fontWeight: 600,
          padding: '3px 8px',
        }}
        title="View Posting & Audit History"
      >
        History
      </Button>
    </div>
  );
};

export interface PostingConfirmModalProps {
  isOpen: boolean;
  doc: PostingLifecycleDoc | null;
  docKind: PostingDocKind;
  action: PostingActionKind | null;
  onClose: () => void;
  onCompleted: () => void;
}

export const PostingConfirmModal: React.FC<PostingConfirmModalProps> = ({
  isOpen,
  doc,
  docKind,
  action,
  onClose,
  onCompleted,
}) => {
  const { showToast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [finMode, setFinMode] = useState<'NORMAL' | 'HISTORICAL'>('HISTORICAL');
  const [migrationRef, setMigrationRef] = useState('');
  const [reverseScope, setReverseScope] = useState<'FINANCIAL' | 'INVENTORY' | 'BOTH'>('FINANCIAL');
  const [reason, setReason] = useState('');

  const fin = doc?.financialPostingStatus || (doc?.postingStatus === 'POSTED' ? 'POSTED' : 'PENDING');
  const inv = doc?.inventoryPostingStatus || (doc?.postingStatus === 'POSTED' ? 'POSTED' : 'PENDING');
  const docNo = doc?.invoiceNumber || doc?.voucherNumber || doc?.id || '';
  const baseRoute = docKind === 'SALES_INVOICE' ? '/api/v1/sales-invoices' : '/api/v1/sales-returns';

  useEffect(() => {
    if (!doc || !isOpen) return;
    setFinMode(doc.postingStatus === 'DRAFT' ? 'HISTORICAL' : 'NORMAL');
    setMigrationRef(doc.migrationRef || '');
    setReason('');
    if (fin === 'POSTED' && inv === 'POSTED') {
      setReverseScope('BOTH');
    } else if (fin === 'POSTED') {
      setReverseScope('FINANCIAL');
    } else if (inv === 'POSTED') {
      setReverseScope('INVENTORY');
    }
  }, [doc, isOpen, fin, inv]);

  if (!doc || !action) return null;

  const titleMap: Record<PostingActionKind, string> = {
    POST_FINANCIAL: `Post Financial Transaction — ${docNo}`,
    POST_INVENTORY: `Post Inventory Movement — ${docNo}`,
    POST_COMPLETE: `Post Complete Document — ${docNo}`,
    REVERSE: `Reverse Posted Transaction — ${docNo}`,
  };

  const handleConfirm = async () => {
    if (action === 'REVERSE' && !reason.trim()) {
      showToast({ title: 'Reason Required', message: 'Please enter a reversal reason for audit history.', type: 'error' });
      return;
    }
    setSubmitting(true);
    try {
      if (action === 'POST_FINANCIAL') {
        await ApiClient.post(`${baseRoute}/${doc.id}/post-financial`, {
          mode: finMode,
          migrationRef: migrationRef.trim() || undefined,
        });
        showToast({ title: 'Financial Posted', message: `${docNo} posted to Dealer Ledger & GL (${finMode} mode).`, type: 'success' });
      } else if (action === 'POST_INVENTORY') {
        await ApiClient.post(`${baseRoute}/${doc.id}/post-inventory`, {});
        showToast({ title: 'Inventory Posted', message: `Warehouse inventory updated cleanly for ${docNo}.`, type: 'success' });
      } else if (action === 'POST_COMPLETE') {
        await ApiClient.post(`${baseRoute}/${doc.id}/post-complete`, {});
        showToast({ title: 'Complete Document Posted', message: `${docNo} is now fully POSTED (skipping already-completed legs).`, type: 'success' });
      } else if (action === 'REVERSE') {
        await ApiClient.post(`${baseRoute}/${doc.id}/reverse`, {
          scope: reverseScope,
          reason: reason.trim(),
        });
        showToast({ title: 'Posting Reversed', message: `Compensating reversal recorded for ${docNo} (${reverseScope}).`, type: 'success' });
      }
      onCompleted();
      onClose();
    } catch (err: any) {
      showToast({
        title: 'Action Failed',
        message: err?.response?.data?.message || err?.message || 'Operation failed',
        type: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={titleMap[action]} size="md">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div
          style={{
            padding: '12px',
            borderRadius: '8px',
            backgroundColor: '#f8fafc',
            border: '1px solid #e2e8f0',
            fontSize: '13px',
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '8px',
          }}
        >
          <div><strong>Document:</strong> {docNo}</div>
          <div><strong>Net Amount:</strong> PKR {Number(doc.netAmount || 0).toLocaleString()}</div>
          <div><strong>Dealer:</strong> {doc.dealer?.businessName || doc.dealer?.name || '—'}</div>
          <div><strong>Current:</strong> FIN={fin} / INV={inv}</div>
        </div>

        {action === 'POST_FINANCIAL' && (
          <>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: '#f5f3ff',
                border: '1px solid #ddd6fe',
                color: '#5b21b6',
                fontSize: '12.5px',
              }}
            >
              Posts Dealer Ledger and balanced GL Journal entries using the original document date. <strong>Zero warehouse stock or product batch quantities will be altered.</strong>
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                <input
                  type="radio"
                  checked={finMode === 'HISTORICAL'}
                  onChange={() => setFinMode('HISTORICAL')}
                />
                Historical Mode (Strict COA & original date)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                <input
                  type="radio"
                  checked={finMode === 'NORMAL'}
                  onChange={() => setFinMode('NORMAL')}
                />
                Normal Financial Mode
              </label>
            </div>

            <Input
              label="Migration Batch Reference (Optional)"
              value={migrationRef}
              onChange={(e) => setMigrationRef(e.target.value)}
              placeholder="e.g. AGV-HIST-2026-12"
            />
          </>
        )}

        {action === 'POST_INVENTORY' && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1e40af',
              fontSize: '12.5px',
            }}
          >
            Executes warehouse stock movements (validating non-negative stock availability and batch quantities) without duplicating previously posted financial ledger or revenue journal entries.
          </div>
        )}

        {action === 'POST_COMPLETE' && (
          <div
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: '#ecfdf5',
              border: '1px solid #a7f3d0',
              color: '#065f46',
              fontSize: '12.5px',
            }}
          >
            Completes any pending financial and/or inventory legs in a single atomic transaction. Previously posted legs are skipped idempotently.
          </div>
        )}

        {action === 'REVERSE' && (
          <>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: '12.5px',
              }}
            >
              Generates compensating reversal entries while preserving full audit history. Pending legs will never be reversed.
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 600 }}>Select Reversal Scope *</div>
              {fin === 'POSTED' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={reverseScope === 'FINANCIAL'}
                    onChange={() => setReverseScope('FINANCIAL')}
                  />
                  Reverse Financial Posting Only (Dealer Ledger + GL)
                </label>
              )}
              {inv === 'POSTED' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={reverseScope === 'INVENTORY'}
                    onChange={() => setReverseScope('INVENTORY')}
                  />
                  Reverse Inventory Posting Only (Stock Ledger + Batches)
                </label>
              )}
              {fin === 'POSTED' && inv === 'POSTED' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', cursor: 'pointer' }}>
                  <input
                    type="radio"
                    checked={reverseScope === 'BOTH'}
                    onChange={() => setReverseScope('BOTH')}
                  />
                  Reverse Both Financial & Inventory
                </label>
              )}
            </div>

            <Input
              label="Reversal Audit Reason *"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain why this posted transaction is being reversed..."
            />
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '8px' }}>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant={action === 'REVERSE' ? 'danger' : 'primary'}
            onClick={handleConfirm}
            isLoading={submitting}
          >
            {action === 'REVERSE' ? 'Confirm Compensating Reversal' : 'Confirm & Execute'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export const PostingHistoryModal: React.FC<{
  isOpen: boolean;
  doc: PostingLifecycleDoc | null;
  docKind: PostingDocKind;
  onClose: () => void;
}> = ({ isOpen, doc, docKind, onClose }) => {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<any | null>(null);

  useEffect(() => {
    if (!isOpen || !doc?.id) return;
    setLoading(true);
    const route =
      docKind === 'SALES_INVOICE'
        ? `/api/v1/sales-invoices/${doc.id}/posting-history`
        : `/api/v1/sales-returns/${doc.id}/posting-history`;

    ApiClient.get<any>(route)
      .then((res) => setData(res.data?.data || res.data))
      .catch((err) => {
        showToast({ title: 'Error', message: err?.message || 'Failed to load posting history', type: 'error' });
      })
      .finally(() => setLoading(false));
  }, [isOpen, doc?.id, docKind, showToast]);

  const docNo = doc?.invoiceNumber || doc?.voucherNumber || '';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`Posting & Audit History — ${docNo}`} size="xl">
      {loading ? (
        <div style={{ padding: '24px', textAlign: 'center', fontSize: '13px', color: '#64748b' }}>
          Loading audit trail, ledger, journal, and stock records...
        </div>
      ) : !data ? (
        <div style={{ padding: '24px', textAlign: 'center', fontSize: '13px', color: '#64748b' }}>
          No history loaded.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '72vh', overflowY: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', fontSize: '12px' }}>
            <div style={{ padding: '10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ color: '#64748b', fontWeight: 600 }}>Financial Status</div>
              <div style={{ fontWeight: 800, marginTop: '2px' }}>{data.document?.financialPostingStatus}</div>
              <div style={{ color: '#64748b', marginTop: '2px' }}>{fmtDate(data.document?.financialPostedAt) || 'Not posted'}</div>
            </div>
            <div style={{ padding: '10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ color: '#64748b', fontWeight: 600 }}>Inventory Status</div>
              <div style={{ fontWeight: 800, marginTop: '2px' }}>{data.document?.inventoryPostingStatus}</div>
              <div style={{ color: '#64748b', marginTop: '2px' }}>{fmtDate(data.document?.inventoryPostedAt) || 'Not posted'}</div>
            </div>
            <div style={{ padding: '10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
              <div style={{ color: '#64748b', fontWeight: 600 }}>Posting Mode & Ref</div>
              <div style={{ fontWeight: 800, marginTop: '2px' }}>{data.document?.postingMode || '—'}</div>
              <div style={{ color: '#64748b', marginTop: '2px', wordBreak: 'break-all' }}>{data.document?.migrationRef || '—'}</div>
            </div>
          </div>

          {data.document?.postingInconsistent && (
            <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', fontSize: '12.5px' }}>
              <strong>Inconsistency Flagged:</strong> {data.document?.postingAuditNotes || 'Review underlying records.'}
            </div>
          )}

          <div>
            <h4 style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700 }}>Audit Timeline ({data.audits?.length || 0})</h4>
            {(data.audits || []).length === 0 ? (
              <div style={{ fontSize: '12px', color: '#64748b' }}>No posting audit events recorded yet.</div>
            ) : (
              <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>Time</th>
                    <th style={{ padding: '6px 8px' }}>Action</th>
                    <th style={{ padding: '6px 8px' }}>Mode</th>
                    <th style={{ padding: '6px 8px' }}>FIN Transition</th>
                    <th style={{ padding: '6px 8px' }}>INV Transition</th>
                    <th style={{ padding: '6px 8px' }}>Reason / Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {data.audits.map((a: any) => (
                    <tr key={a.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '6px 8px' }}>{new Date(a.createdAt).toLocaleString()}</td>
                      <td style={{ padding: '6px 8px', fontWeight: 700 }}>{a.action}</td>
                      <td style={{ padding: '6px 8px' }}>{a.postingMode}</td>
                      <td style={{ padding: '6px 8px' }}>{a.previousFinancialStatus} → {a.newFinancialStatus}</td>
                      <td style={{ padding: '6px 8px' }}>{a.previousInventoryStatus} → {a.newInventoryStatus}</td>
                      <td style={{ padding: '6px 8px' }}>{a.reason || a.migrationRef || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h4 style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700 }}>Dealer Ledger Entries ({data.ledgerEntries?.length || 0})</h4>
            {(data.ledgerEntries || []).length === 0 ? (
              <div style={{ fontSize: '12px', color: '#64748b' }}>No dealer ledger entries linked.</div>
            ) : (
              <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>Voucher</th>
                    <th style={{ padding: '6px 8px' }}>Date</th>
                    <th style={{ padding: '6px 8px' }}>Type</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right' }}>Debit</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right' }}>Credit</th>
                    <th style={{ padding: '6px 8px' }}>State</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ledgerEntries.map((e: any) => (
                    <tr key={e.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '6px 8px', fontWeight: 600 }}>{e.voucherNumber}</td>
                      <td style={{ padding: '6px 8px' }}>{fmtDate(e.entryDate)}</td>
                      <td style={{ padding: '6px 8px' }}>{e.entryType}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }}>PKR {Number(e.debit).toLocaleString()}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }}>PKR {Number(e.credit).toLocaleString()}</td>
                      <td style={{ padding: '6px 8px' }}>{e.isReversed ? 'REVERSED' : e.postingMode || 'ACTIVE'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h4 style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700 }}>GL Journal Entries ({data.journalEntries?.length || 0})</h4>
            {(data.journalEntries || []).length === 0 ? (
              <div style={{ fontSize: '12px', color: '#64748b' }}>No GL journals linked.</div>
            ) : (
              data.journalEntries.map((j: any) => (
                <div key={j.id} style={{ marginBottom: '8px', padding: '8px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>
                    {j.entryNumber} • {fmtDate(j.entryDate)} • Status: {j.status} {j.isReversal ? '(REVERSAL)' : ''}
                  </div>
                  <table style={{ width: '100%', fontSize: '11.5px', borderCollapse: 'collapse' }}>
                    <tbody>
                      {(j.lines || []).map((l: any) => (
                        <tr key={l.id}>
                          <td style={{ padding: '3px 6px' }}>{l.account?.accountCode} — {l.account?.accountName}</td>
                          <td style={{ padding: '3px 6px', textAlign: 'right' }}>{l.debit > 0 ? `Dr ${Number(l.debit).toLocaleString()}` : ''}</td>
                          <td style={{ padding: '3px 6px', textAlign: 'right' }}>{l.credit > 0 ? `Cr ${Number(l.credit).toLocaleString()}` : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            )}
          </div>

          <div>
            <h4 style={{ margin: '0 0 8px', fontSize: '13px', fontWeight: 700 }}>Stock Ledger Movements ({data.stockMovements?.length || 0})</h4>
            {(data.stockMovements || []).length === 0 ? (
              <div style={{ fontSize: '12px', color: '#64748b' }}>No stock movements recorded (zero inventory impact).</div>
            ) : (
              <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>Warehouse</th>
                    <th style={{ padding: '6px 8px' }}>Type</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right' }}>Qty Change</th>
                    <th style={{ padding: '6px 8px' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stockMovements.map((s: any) => (
                    <tr key={s.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '6px 8px' }}>{s.warehouse?.name || s.warehouseId}</td>
                      <td style={{ padding: '6px 8px' }}>{s.transactionType}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }}>{s.quantityChange}</td>
                      <td style={{ padding: '6px 8px' }}>{s.isReversed ? 'REVERSED' : 'ACTIVE'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

export const HistoricalPreviewModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
}> = ({ isOpen, onClose }) => {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<any | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLoading(true);
    ApiClient.get<any>('/api/v1/sales-invoices/historical-preview')
      .then((res) => setPreview(res.data?.data || res.data))
      .catch((err) => {
        showToast({
          title: 'Preview Failed',
          message: err?.response?.data?.message || err?.message || 'Could not load historical posting preview',
          type: 'error',
        });
      })
      .finally(() => setLoading(false));
  }, [isOpen, showToast]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Preview Historical Financial Posting (Read-Only)" size="xl">
      {loading ? (
        <div style={{ padding: '24px', textAlign: 'center', fontSize: '13px', color: '#64748b' }}>
          Auditing pending historical documents, dealer ledger links, and Chart of Accounts...
        </div>
      ) : !preview ? (
        <div style={{ padding: '24px', textAlign: 'center', fontSize: '13px', color: '#64748b' }}>
          No preview available.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '72vh', overflowY: 'auto' }}>
          <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#f5f3ff', border: '1px solid #ddd6fe', fontSize: '12.5px', color: '#5b21b6' }}>
            <strong>Company:</strong> {preview.company?.name} ({preview.company?.code}) • This preview validates all eligible pending-financial documents without modifying inventory or committing ledger rows.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
            <div style={{ padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>PENDING SALES INVOICES</div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: '#1e3a8a' }}>{preview.eligibleSalesInvoicesCount}</div>
              <div style={{ fontSize: '11px', color: '#64748b' }}>PKR {Number(preview.totalSalesDebit || 0).toLocaleString()}</div>
            </div>
            <div style={{ padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>PENDING SALES RETURNS</div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: '#7c3aed' }}>{preview.eligibleSalesReturnsCount}</div>
              <div style={{ fontSize: '11px', color: '#64748b' }}>PKR {Number(preview.totalReturnCredit || 0).toLocaleString()}</div>
            </div>
            <div style={{ padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>NET RECEIVABLE DELTA</div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: '#047857' }}>PKR {Number(preview.netReceivableMovement || 0).toLocaleString()}</div>
              <div style={{ fontSize: '11px', color: '#64748b' }}>Zero inventory change</div>
            </div>
            <div style={{ padding: '10px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>CHART OF ACCOUNTS</div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: preview.coaStatus?.configured ? '#15803d' : '#dc2626', marginTop: '4px' }}>
                {preview.coaStatus?.configured ? 'CONFIGURED' : 'MISSING ACCOUNTS'}
              </div>
              <div style={{ fontSize: '11px', color: '#64748b' }}>Blockers: {preview.blockers?.length || 0}</div>
            </div>
          </div>

          {Array.isArray(preview.blockers) && preview.blockers.length > 0 && (
            <div style={{ padding: '12px', borderRadius: '8px', background: '#fef2f2', border: '1px solid #fca5a5', color: '#991b1b', fontSize: '12px' }}>
              <strong>Migration Blockers Detected:</strong>
              <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                {preview.blockers.map((b: string, i: number) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          )}

          {Array.isArray(preview.sampleInvoices) && preview.sampleInvoices.length > 0 && (
            <div>
              <h4 style={{ margin: '0 0 6px', fontSize: '13px', fontWeight: 700 }}>Sample Eligible Invoices (first {preview.sampleInvoices.length})</h4>
              <table style={{ width: '100%', fontSize: '12px', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ background: '#f1f5f9', textAlign: 'left' }}>
                    <th style={{ padding: '6px 8px' }}>Invoice #</th>
                    <th style={{ padding: '6px 8px' }}>Original Date</th>
                    <th style={{ padding: '6px 8px' }}>Dealer</th>
                    <th style={{ padding: '6px 8px', textAlign: 'right' }}>Net Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.sampleInvoices.map((inv: any) => (
                    <tr key={inv.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '6px 8px', fontWeight: 600 }}>{inv.invoiceNumber}</td>
                      <td style={{ padding: '6px 8px' }}>{fmtDate(inv.invoiceDate)}</td>
                      <td style={{ padding: '6px 8px' }}>{inv.dealerName}</td>
                      <td style={{ padding: '6px 8px', textAlign: 'right' }}>PKR {Number(inv.netAmount).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
