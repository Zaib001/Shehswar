'use client';

/**
 * SHEHSWAR ONE360 — Shared Canonical Sales Order Engine Hook (Web & Mobile)
 *
 * Single source of truth for:
 * - Warehouses, active commercial schemes, warehouse stock & batches
 * - Server-authoritative pricing resolution (POST /api/v1/pricing/resolve)
 * - Live credit pre-check (POST /api/v1/credit/check) & override request (POST /api/v1/credit/overrides)
 * - Sales Order creation (POST /api/v1/sales-orders) & resubmission (POST /api/v1/sales-orders/:id/resubmit)
 * - Two-stage approval actions (PATCH /:id/approve, PATCH /:id/reject, GET /:id/approval-history)
 */
import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useToast } from '../../context/toast-context';
import { stripEntityCode } from '../../lib/display-cleanup';

export interface SalesOrderLineDraft {
  key: string;
  schemeId: string;
  finishedProductId: string;
  productName: string;
  packing: string;
  batchId: string;
  batchNumber: string;
  quantity: number;
  baseRate: number;
  discountPercent: number;
  discountAmount: number;
  unitPrice: number;
  totalPrice: number;
  rateError?: string;
  resolving?: boolean;
}

export function createEmptySalesOrderLine(idx = 0): SalesOrderLineDraft {
  return {
    key: `line-${idx}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    schemeId: '',
    finishedProductId: '',
    productName: '',
    packing: '',
    batchId: '',
    batchNumber: '',
    quantity: 1,
    baseRate: 0,
    discountPercent: 0,
    discountAmount: 0,
    unitPrice: 0,
    totalPrice: 0,
  };
}

export async function approveSalesOrderApi(
  orderId: string,
  payload: { approved: boolean; stage?: 'REGIONAL' | 'ADMIN'; remarks?: string },
) {
  return ApiClient.patch(`/api/v1/sales-orders/${orderId}/approve`, payload);
}

export async function rejectSalesOrderApi(orderId: string, rejectionReason: string) {
  return ApiClient.patch(`/api/v1/sales-orders/${orderId}/reject`, {
    rejectionReason: rejectionReason.trim(),
  });
}

export async function fetchSalesOrderApprovalHistoryApi(orderId: string) {
  const res = await ApiClient.get<any>(`/api/v1/sales-orders/${orderId}/approval-history`);
  return Array.isArray(res.data) ? res.data : (res.data as any)?.data || [];
}

export async function requestCreditOverrideApi(payload: {
  salesOrderId: string;
  level: 'DEALER' | 'SALES_OFFICER' | 'TERRITORY' | 'ZONE' | 'REGION';
  entityId: string;
  entityName: string;
  orderAmount: number;
  reason: string;
}) {
  return ApiClient.post('/api/v1/credit/overrides', payload);
}

export function useSalesOrderEngine(options: {
  companyId?: string;
  editingOrder?: any | null;
  onSubmitted?: () => void;
}) {
  const { companyId, editingOrder, onSubmitted } = options;
  const { showToast } = useToast();

  const [selectedDealer, setSelectedDealer] = useState<any | null>(editingOrder?.dealer || null);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [warehouseId, setWarehouseId] = useState<string>(editingOrder?.warehouseId || '');
  const [schemes, setSchemes] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [paymentTerm, setPaymentTerm] = useState<string>(editingOrder?.paymentTerm || 'CREDIT');
  const [orderDate, setOrderDate] = useState<string>(
    editingOrder?.orderDate ? String(editingOrder.orderDate).slice(0, 10) : new Date().toISOString().slice(0, 10),
  );
  const [isAcknowledged, setIsAcknowledged] = useState<boolean>(Boolean(editingOrder?.isAcknowledged));
  const [notes, setNotes] = useState<string>(editingOrder?.notes || '');
  const [submitting, setSubmitting] = useState(false);

  // Live credit pre-check state
  const [creditCheck, setCreditCheck] = useState<any | null>(null);
  const [creditChecking, setCreditChecking] = useState(false);

  const [lines, setLines] = useState<SalesOrderLineDraft[]>(() => {
    if (editingOrder?.items?.length) {
      return editingOrder.items.map((it: any, idx: number) => ({
        key: `line-${idx}-${Date.now()}`,
        schemeId: it.schemeId || editingOrder.schemeId || '',
        finishedProductId: it.finishedProductId || '',
        productName: stripEntityCode(it.productName) || it.productName || '',
        packing: it.packing || '',
        batchId: it.batchId || '',
        batchNumber: it.batchNumber || '',
        quantity: Number(it.quantity || 1),
        baseRate: Number(it.baseRate || it.unitPrice || 0),
        discountPercent: Number(it.discountPercent || 0),
        discountAmount: Number(it.discountAmount || 0),
        unitPrice: Number(it.unitPrice || 0),
        totalPrice: Number(it.totalPrice || 0),
      }));
    }
    return [createEmptySalesOrderLine(0)];
  });

  // Load warehouses & active schemes
  useEffect(() => {
    let active = true;
    const loadRef = async () => {
      try {
        const [whRes, scRes] = await Promise.all([
          ApiClient.get<any>('/api/v1/master-data/warehouses'),
          ApiClient.get<any>('/api/v1/pricing/schemes/active'),
        ]);
        if (!active) return;
        const whList = Array.isArray(whRes.data) ? whRes.data : (whRes.data as any)?.data || [];
        const scList = Array.isArray(scRes.data) ? scRes.data : (scRes.data as any)?.data || [];
        setWarehouses(whList);
        setSchemes(scList);
        setWarehouseId((prev) => prev || (whList[0]?.id ?? ''));
      } catch {
        // leave empty
      }
    };
    loadRef();
    return () => {
      active = false;
    };
  }, [companyId]);

  // Load products & live available warehouse stock + batches
  useEffect(() => {
    let active = true;
    const loadProds = async () => {
      try {
        const q = warehouseId ? `?warehouseId=${encodeURIComponent(warehouseId)}` : '';
        const res = await ApiClient.get<any>(`/api/v1/sales-orders/available-products${q}`);
        if (!active) return;
        const list = Array.isArray(res.data) ? res.data : (res.data as any)?.data || [];
        setProducts(list);
      } catch {
        setProducts([]);
      }
    };
    loadProds();
    return () => {
      active = false;
    };
  }, [warehouseId, companyId]);

  const grandTotal = lines.reduce((sum, l) => sum + Number(l.totalPrice || 0), 0);

  // Live Credit Pre-Check when dealer + amount + CREDIT payment term are present
  const runCreditPreCheck = useCallback(async () => {
    if (!selectedDealer?.id || paymentTerm !== 'CREDIT' || grandTotal <= 0) {
      setCreditCheck(null);
      return null;
    }
    setCreditChecking(true);
    try {
      const res = await ApiClient.post<any>('/api/v1/credit/check', {
        companyId: companyId && companyId !== 'ALL' ? companyId : undefined,
        dealerId: selectedDealer.id,
        orderAmount: grandTotal,
        paymentTerm: 'CREDIT',
      });
      setCreditCheck(res.data);
      return res.data;
    } catch {
      setCreditCheck(null);
      return null;
    } finally {
      setCreditChecking(false);
    }
  }, [selectedDealer?.id, paymentTerm, grandTotal, companyId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      runCreditPreCheck();
    }, 350);
    return () => clearTimeout(timer);
  }, [runCreditPreCheck]);

  // Server-authoritative pricing resolution via POST /api/v1/pricing/resolve
  const resolveLinePricing = useCallback(
    async (lineKey: string, schemeId: string, productId: string, qty: number) => {
      if (!schemeId || !productId) return;
      setLines((prev) =>
        prev.map((l) => (l.key === lineKey ? { ...l, resolving: true, rateError: undefined } : l)),
      );
      try {
        const res = await ApiClient.post<any>('/api/v1/pricing/resolve', {
          companyId: companyId && companyId !== 'ALL' ? companyId : undefined,
          finishedProductId: productId,
          requestedSchemeId: schemeId,
          dealerId: selectedDealer?.id || undefined,
          quantity: qty > 0 ? qty : 1,
          orderDate,
          paymentTerm,
        });
        const data = res.data;
        if (!data || data.rateFound === false) {
          setLines((prev) =>
            prev.map((l) =>
              l.key === lineKey
                ? {
                    ...l,
                    resolving: false,
                    baseRate: 0,
                    discountPercent: 0,
                    discountAmount: 0,
                    unitPrice: 0,
                    totalPrice: 0,
                    rateError: data?.reason || 'No active rate found for this product under selected scheme.',
                  }
                : l,
            ),
          );
          return;
        }
        const baseRate = Number(data.baseRate || 0);
        const discountPercent = Number(data.discountPercent || 0);
        const discountAmount = Number(data.discountAmount || 0);
        const unitPrice = Number(data.finalUnitRate ?? Math.max(0, baseRate - discountAmount));
        const totalPrice = Math.round(unitPrice * Math.max(1, qty) * 100) / 100;
        setLines((prev) =>
          prev.map((l) =>
            l.key === lineKey
              ? {
                  ...l,
                  resolving: false,
                  rateError: undefined,
                  baseRate,
                  discountPercent,
                  discountAmount,
                  unitPrice,
                  totalPrice,
                }
              : l,
          ),
        );
      } catch (err: any) {
        setLines((prev) =>
          prev.map((l) =>
            l.key === lineKey
              ? { ...l, resolving: false, rateError: err?.message || 'Unable to resolve rate list price.' }
              : l,
          ),
        );
      }
    },
    [companyId, selectedDealer?.id, orderDate, paymentTerm],
  );

  const updateLine = useCallback(
    (lineKey: string, patch: Partial<SalesOrderLineDraft>, triggerPricing = false) => {
      setLines((prev) =>
        prev.map((l) => {
          if (l.key !== lineKey) return l;
          const next = { ...l, ...patch };
          if (patch.quantity !== undefined) {
            next.totalPrice = Math.round(Number(next.unitPrice || 0) * Number(next.quantity || 0) * 100) / 100;
          }
          if (triggerPricing && next.schemeId && next.finishedProductId) {
            setTimeout(() => {
              resolveLinePricing(lineKey, next.schemeId, next.finishedProductId, next.quantity || 1);
            }, 0);
          }
          return next;
        }),
      );
    },
    [resolveLinePricing],
  );

  const addLine = useCallback(() => {
    setLines((prev) => [...prev, createEmptySalesOrderLine(prev.length)]);
  }, []);

  const removeLine = useCallback((lineKey: string) => {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== lineKey) : prev));
  }, []);

  const submitOrder = useCallback(async (): Promise<any | null> => {
    if (!selectedDealer?.id) {
      showToast({ type: 'error', title: 'Dealer Required', message: 'Please select a Dealer.' });
      return null;
    }
    if (!warehouseId) {
      showToast({ type: 'error', title: 'Warehouse Required', message: 'Please select a Warehouse.' });
      return null;
    }
    const validLines = lines.filter((l) => l.finishedProductId && l.quantity > 0);
    if (validLines.length === 0) {
      showToast({ type: 'error', title: 'Products Required', message: 'Add at least one valid product line.' });
      return null;
    }
    const invalidLine = validLines.find((l) => l.rateError || l.unitPrice <= 0);
    if (invalidLine) {
      showToast({
        type: 'error',
        title: 'Pricing Incomplete',
        message: invalidLine.rateError || 'Every product line must have a valid resolved scheme price.',
      });
      return null;
    }

    setSubmitting(true);
    try {
      const itemsPayload = validLines.map((l) => ({
        schemeId: l.schemeId || undefined,
        finishedProductId: l.finishedProductId,
        productName: l.productName,
        packing: l.packing || undefined,
        batchId: l.batchId || undefined,
        batchNumber: l.batchNumber || undefined,
        quantity: Number(l.quantity),
        baseRate: Number(l.baseRate),
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent),
        discountAmount: Number(l.discountAmount),
        totalPrice: Number(l.totalPrice),
      }));

      let res: any;
      if (editingOrder?.id) {
        res = await ApiClient.post(`/api/v1/sales-orders/${editingOrder.id}/resubmit`, {
          warehouseId,
          isAcknowledged,
          notes: notes.trim() || undefined,
          items: itemsPayload,
        });
        showToast({
          type: 'success',
          title: 'Sales Order Resubmitted',
          message: `Order ${editingOrder.orderNumber} was resubmitted for Regional Manager approval.`,
        });
      } else {
        res = await ApiClient.post('/api/v1/sales-orders', {
          companyId: companyId && companyId !== 'ALL' ? companyId : undefined,
          dealerId: selectedDealer.id,
          warehouseId,
          orderDate,
          paymentTerm,
          schemeId: validLines[0]?.schemeId || undefined,
          isAcknowledged,
          notes: notes.trim() || undefined,
          items: itemsPayload,
        });
        const created = res.data;
        showToast({
          type: created?.status === 'CREDIT_HOLD' ? 'warning' : 'success',
          title: created?.status === 'CREDIT_HOLD' ? 'Order Saved on Credit Hold' : 'Sales Order Submitted',
          message:
            created?.status === 'CREDIT_HOLD'
              ? `Order ${created?.orderNumber || ''} exceeded credit limits and is on CREDIT_HOLD. You may request a Credit Override.`
              : `Order ${created?.orderNumber || ''} submitted for Regional Manager approval.`,
        });
      }
      onSubmitted?.();
      return res?.data || true;
    } catch (err: any) {
      showToast({
        type: 'error',
        title: 'Submission Failed',
        message: err?.message || 'Unable to submit Sales Order.',
      });
      return null;
    } finally {
      setSubmitting(false);
    }
  }, [
    selectedDealer?.id,
    warehouseId,
    lines,
    editingOrder,
    isAcknowledged,
    notes,
    companyId,
    orderDate,
    paymentTerm,
    showToast,
    onSubmitted,
  ]);

  return {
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
    resolveLinePricing,
    grandTotal,
    creditCheck,
    creditChecking,
    runCreditPreCheck,
    submitting,
    submitOrder,
  };
}
