'use client';

/**
 * SHEHSWAR ONE360 — Shared Canonical Dealer Ledger Hook (Web & Mobile)
 *
 * Powers BOTH Desktop DealerLedgerModal and MobileDealerLedgerSheet from a single
 * implementation:
 * - GET   /api/v1/dealers/:id/ledger?startDate=&endDate=
 * - PATCH /api/v1/sales-orders/:id/acknowledgement ({ isAcknowledged: true })
 */
import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useToast } from '../../context/toast-context';

export interface UseDealerLedgerOptions {
  dealerId?: string | null;
  companyId?: string;
  limit?: number;
  enabled?: boolean;
  readOnlyAck?: boolean;
  initialStartDate?: string;
  initialEndDate?: string;
}

export function useDealerLedger(options: UseDealerLedgerOptions) {
  const {
    dealerId,
    companyId,
    limit,
    enabled = true,
    readOnlyAck = false,
    initialStartDate = '',
    initialEndDate = '',
  } = options;

  const { user } = useAuth();
  const { showToast } = useToast();

  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ledgerData, setLedgerData] = useState<any | null>(null);
  const [ackingOrderId, setAckingOrderId] = useState<string | null>(null);

  const roles = (user?.roles || []).map((r) => String(r).toUpperCase());
  const canConfirmAck =
    !readOnlyAck &&
    Boolean(
      user?.isSuperAdmin ||
        roles.includes('ROLE_SUPER_ADMIN') ||
        roles.includes('ROLE_COMPANY_ADMIN') ||
        roles.includes('ROLE_SALES_OFFICER'),
    );

  const loadLedger = useCallback(async () => {
    if (!enabled || !dealerId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (limit) qs.set('limit', String(limit));
      if (companyId && companyId !== 'ALL') qs.set('companyId', companyId);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      const q = qs.toString() ? `?${qs.toString()}` : '';
      const res = await ApiClient.get<any>(`/api/v1/dealers/${dealerId}/ledger${q}`);
      setLedgerData(res.data?.data || res.data || null);
    } catch (err: any) {
      setError(err?.message || 'Unable to load dealer ledger');
    } finally {
      setLoading(false);
    }
  }, [dealerId, companyId, limit, startDate, endDate, enabled]);

  useEffect(() => {
    loadLedger();
  }, [loadLedger]);

  const confirmOrderAcknowledgement = useCallback(
    async (salesOrderId: string): Promise<boolean> => {
      if (!salesOrderId) return false;
      setAckingOrderId(salesOrderId);
      try {
        await ApiClient.patch(`/api/v1/sales-orders/${salesOrderId}/acknowledgement`, {
          isAcknowledged: true,
        });
        showToast({
          type: 'success',
          title: 'Order Acknowledged',
          message: 'Confirmed order marked as Ack: Received in the Dealer Ledger.',
        });
        await loadLedger();
        return true;
      } catch (err: any) {
        showToast({
          type: 'error',
          title: 'Acknowledgement Failed',
          message: err?.message || 'Unable to mark order as acknowledged.',
        });
        return false;
      } finally {
        setAckingOrderId(null);
      }
    },
    [loadLedger, showToast],
  );

  return {
    ledgerData,
    entries: (ledgerData?.entries || []) as any[],
    summary: (ledgerData?.summary || {}) as Record<string, any>,
    dealer: ledgerData?.dealer || null,
    loading,
    error,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    canConfirmAck,
    ackingOrderId,
    confirmOrderAcknowledgement,
    reload: loadLedger,
  };
}
