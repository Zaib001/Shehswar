'use client';

/**
 * SHEHSWAR ONE360 - Sales Return Management
 *
 * Mirrors the Sale Order UI & keyboard-first workflow:
 * - Multi-keyword DealerSearchSelect (no dealer codes displayed; shows address & market hierarchy)
 * - Receiving Warehouse, Return Date, optional Original Sales Invoice, Return Commission (%), Reason
 * - Per-line Scheme, Finished Product (warehouse stock visible, no product codes), Batch in WH,
 *   Qty, Base Price, Discount %, Discount PKR, Net Rate, Line Total
 * - Dynamic Return Commission (%) deduction automatically deducted from gross return subtotal
 *   to compute final Net Dealer Credit
 * - Full company isolation via useCompany() and Posting Lifecycle actions (Financial/Inventory/Reverse)
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ListPageTemplate, FormPageTemplate } from '../templates';
import {
  DataTable,
  ColumnDef,
  Button,
  Input,
  Select,
  KpiCard,
  TableSkeleton,
  EmptyState,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from '../ui';
import { SearchableCombobox } from '../ui/SearchableCombobox';
import { IconPlus, IconRefresh, IconTrash } from '../icons';
import { useToast } from '../../context/toast-context';
import { useAuth } from '../../context/auth-context';
import { useCompany } from '../../context/company-context';
import { isSuperOrCompanyAdmin } from '../../lib/rbac';
import { ApiClient } from '../../lib/api-client';
import { formatDisplayRemarks, stripEntityCode } from '../../lib/display-cleanup';
import { focusFirstValidId } from '../../lib/keyboard-nav';
import { DealerSearchSelect } from './DealerSearchSelect';
import { DealerLedgerModal } from './DealerLedgerModal';
import {
  PostingStatusSummaryCell,
  PostingActionButtons,
  PostingConfirmModal,
  PostingHistoryModal,
  PostingActionKind,
  PostingLifecycleDoc,
} from './PostingLifecycleComponents';

const getLocalTodayIso = (): string => {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const cleanPackSize = (val: any): string => {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object') return val.name || val.label || val.code || '';
  return String(val);
};

export interface SalesReturnRecord {
  id: string;
  voucherNumber: string;
  returnDate: string;
  dealer?: { id: string; name: string; address?: string; city?: string };
  warehouse?: { id: string; name: string };
  netAmount: number;
  postingStatus: string;
  financialPostingStatus?: string;
  inventoryPostingStatus?: string;
  financialPostedAt?: string | null;
  inventoryPostedAt?: string | null;
  postingMode?: string | null;
  migrationRef?: string | null;
  postingInconsistent?: boolean;
  reason?: string;
  items: Array<{ productName: string; quantity: number; rate: number; netAmount: number }>;
}

interface ReturnItemRow {
  schemeId?: string;
  schemeCode?: string;
  finishedProductId: string;
  productName: string;
  productCode?: string;
  packSize?: string;
  batchId?: string;
  batchNumber?: string;
  availableBatches?: any[];
  availableStock?: number;
  quantity: number;
  originalQuantity?: number;
  returnedQuantity?: number;
  maxQuantity?: number;
  baseRate: number;
  discountPercent: number;
  discountAmount: number;
  unitPrice: number;
  totalPrice: number;
  rateFound?: boolean;
  pricingError?: string;
  isManualOverride?: boolean;
}

const createEmptyReturnRow = (): ReturnItemRow => ({
  schemeId: '',
  schemeCode: '',
  finishedProductId: '',
  productName: '',
  batchId: '',
  batchNumber: '',
  availableBatches: [],
  quantity: 1,
  baseRate: 0,
  discountPercent: 0,
  discountAmount: 0,
  unitPrice: 0,
  totalPrice: 0,
  isManualOverride: false,
});

export const SalesReturnsView: React.FC = () => {
  const { showToast } = useToast();
  const { user } = useAuth();
  const { activeCompany } = useCompany();
  const activeCompanyId = activeCompany?.id && activeCompany.id !== 'ALL' ? activeCompany.id : undefined;
  const activeCompanyName = activeCompany?.name || '';
  const isAdminUser = isSuperOrCompanyAdmin(user);

  const [confirmDoc, setConfirmDoc] = useState<PostingLifecycleDoc | null>(null);
  const [confirmAction, setConfirmAction] = useState<PostingActionKind | null>(null);
  const [historyDoc, setHistoryDoc] = useState<PostingLifecycleDoc | null>(null);

  // Dealer Ledger quick-inspect modal
  const [isDealerLedgerModalOpen, setIsDealerLedgerModalOpen] = useState(false);
  const [dealerForLedger, setDealerForLedger] = useState<any>(null);

  const [returns, setReturns] = useState<SalesReturnRecord[]>([]);
  const [dealers, setDealers] = useState<any[]>([]);
  const [warehouses, setWarehouses] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [schemes, setSchemes] = useState<any[]>([]);
  const [salesInvoices, setSalesInvoices] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Form Mode & Header State (exact mirror of Sale Order)
  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [formDealerId, setFormDealerId] = useState<string>('');
  const [formWarehouseId, setFormWarehouseId] = useState<string>('');
  const [returnDate, setReturnDate] = useState<string>(getLocalTodayIso());
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');
  const [returnCommissionPercent, setReturnCommissionPercent] = useState<string>('0');
  const [returnReason, setReturnReason] = useState<string>('');
  const [dealerHierarchy, setDealerHierarchy] = useState<any>(null);
  const [formItems, setFormItems] = useState<ReturnItemRow[]>([createEmptyReturnRow()]);

  const companyWarehouses = useMemo(() => {
    if (!activeCompanyId) return warehouses;
    const filtered = warehouses.filter((w) => !w.companyId || w.companyId === activeCompanyId);
    return filtered.length > 0 ? filtered : warehouses;
  }, [warehouses, activeCompanyId]);

  const companyDealers = useMemo(() => {
    if (!activeCompanyId) return dealers;
    const filtered = dealers.filter((d) => !d.companyId || d.companyId === activeCompanyId);
    return filtered.length > 0 ? filtered : dealers;
  }, [dealers, activeCompanyId]);

  const activeSchemes = useMemo(() => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    return schemes.filter((s) => {
      if (activeCompanyId && s.companyId && s.companyId !== activeCompanyId) return false;
      const st = String(s.status || '').toUpperCase();
      if (st === 'INACTIVE' || st === 'DISABLED' || st === 'EXPIRED' || st === 'DRAFT') return false;
      if (s.effectiveTo) {
        const end = new Date(s.effectiveTo);
        end.setHours(23, 59, 59, 999);
        if (end < todayStart) return false;
      }
      return true;
    });
  }, [schemes, activeCompanyId]);

  const schemeOptions = useMemo(
    () =>
      activeSchemes.map((s) => {
        const short = (s.shortCode || s.code || s.name || '').trim();
        const label = s.name && s.name !== short ? `${short} — ${s.name}` : short;
        return { value: s.id, label };
      }),
    [activeSchemes],
  );

  const loadAvailableProductsForWarehouse = useCallback(
    async (warehouseId?: string) => {
      try {
        const params = new URLSearchParams();
        if (activeCompanyId) params.set('companyId', activeCompanyId);
        if (warehouseId) params.set('warehouseId', warehouseId);
        const q = params.toString() ? `?${params.toString()}` : '';
        const res = await ApiClient.get<any>(`/api/v1/sales-orders/available-products${q}`).catch(() =>
          ApiClient.get<any>(`/api/v1/master-data/finished-products${activeCompanyId ? `?companyId=${activeCompanyId}` : ''}`),
        );
        const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
        setProducts(list);
      } catch {
        // retain previous product list on transient error
      }
    },
    [activeCompanyId],
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const compQ = activeCompanyId ? `?companyId=${encodeURIComponent(activeCompanyId)}` : '';
      const [retRes, dRes, whRes, schRes, invRes] = await Promise.all([
        ApiClient.get<any>(`/api/v1/sales-returns${compQ}`).catch(() => ({ data: [] })),
        ApiClient.get<any>(`/api/v1/dealers${compQ}`).catch(() => ({ data: [] })),
        ApiClient.get<any>(`/api/v1/master-data/warehouses${compQ}`).catch(() => ({ data: [] })),
        ApiClient.get<any>(`/api/v1/pricing/schemes${compQ}`).catch(() => ({ data: [] })),
        ApiClient.get<any>(`/api/v1/sales-invoices${compQ}`).catch(() => ({ data: [] })),
      ]);

      const retList = Array.isArray(retRes.data) ? retRes.data : retRes.data?.data || [];
      const dList = Array.isArray(dRes.data) ? dRes.data : dRes.data?.data || [];
      const whList = Array.isArray(whRes.data) ? whRes.data : whRes.data?.data || [];
      const schList = Array.isArray(schRes.data) ? schRes.data : schRes.data?.data || [];
      const invList = Array.isArray(invRes.data) ? invRes.data : invRes.data?.data || [];

      const activeWhList = activeCompanyId
        ? whList.filter((w: any) => !w.companyId || w.companyId === activeCompanyId)
        : whList;
      const defaultWhId = formWarehouseId || activeWhList[0]?.id || whList[0]?.id;

      setReturns(retList);
      setDealers(dList);
      setWarehouses(whList);
      setSchemes(schList);
      setSalesInvoices(invList);

      if (defaultWhId && !formWarehouseId) {
        setFormWarehouseId(defaultWhId);
      }
      await loadAvailableProductsForWarehouse(defaultWhId);
    } catch {
      showToast({ title: 'Error', message: 'Failed to load sales returns', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  }, [showToast, activeCompanyId, formWarehouseId, loadAvailableProductsForWarehouse]);

  useEffect(() => {
    loadData();
  }, [loadData, activeCompanyId]);

  useEffect(() => {
    if (mode === 'create' && !formWarehouseId && companyWarehouses.length > 0) {
      const firstWh = companyWarehouses[0]?.id || '';
      if (firstWh) {
        setFormWarehouseId(firstWh);
        loadAvailableProductsForWarehouse(firstWh);
      }
    }
  }, [mode, formWarehouseId, companyWarehouses, loadAvailableProductsForWarehouse]);

  // Fetch dealer hierarchy & credit info when dealer changes (exact mirror of Sale Order)
  const handleDealerChange = async (dealerId: string) => {
    setFormDealerId(dealerId);
    setSelectedInvoiceId('');
    if (!dealerId) {
      setDealerHierarchy(null);
      return;
    }
    try {
      const res = await ApiClient.get<any>(`/api/v1/dealers/${dealerId}/hierarchy-info`);
      setDealerHierarchy(res.data?.data || res.data || null);
    } catch {
      const d = companyDealers.find((x) => x.id === dealerId);
      setDealerHierarchy(d ? { dealer: d } : null);
    }
  };

  // Fetch warehouse-specific batches for a return line
  const fetchBatchesForLine = async (idx: number, productId: string, warehouseId?: string) => {
    if (!productId) return;
    try {
      const wh = warehouseId || formWarehouseId || companyWarehouses[0]?.id;
      const params = new URLSearchParams();
      if (wh) params.set('warehouseId', wh);
      if (activeCompanyId) params.set('companyId', activeCompanyId);
      const q = params.toString() ? `?${params.toString()}` : '';
      const res = await ApiClient.get<any>(`/api/v1/batches/product/${productId}${q}`);
      const batchList = Array.isArray(res.data) ? res.data : res.data?.data || [];
      setFormItems((prev) => {
        const next = [...prev];
        const currentRow = next[idx];
        if (currentRow && currentRow.finishedProductId === productId) {
          const validBatches = batchList.filter((b: any) => !b.isExpired);
          const firstBatch = validBatches.find((b: any) => Number(b.availableQuantity) > 0) || validBatches[0] || batchList[0];
          const existingStillValid = Boolean(currentRow.batchId && batchList.some((b: any) => b.id === currentRow.batchId));
          next[idx] = {
            ...currentRow,
            availableBatches: batchList,
            batchId: existingStillValid ? currentRow.batchId : (firstBatch ? firstBatch.id : ''),
            batchNumber: existingStillValid ? currentRow.batchNumber : (firstBatch ? firstBatch.batchNumber : ''),
          };
        }
        return next;
      });
    } catch {
      // keep existing batches if fetch fails
    }
  };

  const handleWarehouseChange = (warehouseId: string) => {
    setFormWarehouseId(warehouseId);
    loadAvailableProductsForWarehouse(warehouseId);
    formItems.forEach((it, idx) => {
      if (it.finishedProductId) {
        fetchBatchesForLine(idx, it.finishedProductId, warehouseId);
      }
    });
  };

  // Authoritative Scheme -> Rate List price resolution (exact mirror of Sale Order)
  const resolveLinePrice = async (
    idx: number,
    prodId: string,
    qty: number,
    schemeId?: string,
  ) => {
    const effectiveSchemeId = schemeId ? String(schemeId).trim() : undefined;
    if (!prodId || !effectiveSchemeId) return;
    try {
      const selectedDealerObj = formDealerId ? dealers.find((d) => d.id === formDealerId) : undefined;
      const effectiveCompanyId =
        activeCompanyId ||
        selectedDealerObj?.companyId ||
        undefined;
      const res = await ApiClient.post<any>('/api/v1/pricing/resolve', {
        companyId: effectiveCompanyId,
        dealerId: formDealerId || undefined,
        finishedProductId: prodId,
        quantity: Number(qty) || 1,
        paymentTerm: 'CASH',
        pricingPhase: 'INVOICE',
        requestedSchemeId: effectiveSchemeId,
        orderDate: returnDate || getLocalTodayIso(),
      });
      const r = res.data?.data || res.data;
      if (!r) return;

      setFormItems((prev) => {
        const next = [...prev];
        const row = next[idx];
        if (!row || row.finishedProductId !== prodId) return prev;

        if (r.rateFound === false) {
          next[idx] = {
            ...row,
            baseRate: 0,
            unitPrice: 0,
            discountPercent: 0,
            discountAmount: 0,
            totalPrice: 0,
            rateFound: false,
            pricingError: r.reason || r.errorMessage || 'No applicable rate found for this product under the selected scheme.',
            isManualOverride: false,
          };
          return next;
        }

        const baseRate = Number(r.baseRate ?? 0);
        const discPct = Number(r.discountPercent ?? 0);
        const discPerUnit = Number(r.discountAmount ?? Math.round((baseRate * discPct / 100) * 100) / 100);
        const netUnit = Number(r.finalUnitRate ?? r.netUnitRate ?? Math.max(0, Math.round((baseRate - discPerUnit) * 100) / 100));
        const rowQty = Number(row.quantity) || 1;
        const lineTotal = Math.round((rowQty * netUnit + Number.EPSILON) * 100) / 100;

        next[idx] = {
          ...row,
          baseRate,
          discountPercent: discPct,
          discountAmount: discPerUnit,
          unitPrice: netUnit,
          totalPrice: lineTotal,
          schemeCode: r.schemeShortCode || r.schemeCode || row.schemeCode,
          rateFound: true,
          pricingError: undefined,
          isManualOverride: false,
        };
        return next;
      });
    } catch {
      // Allow manual rate entry on transient pricing error
    }
  };

  // Pre-fill products when an original sales invoice is selected
  const handleSelectOriginalInvoice = (invoiceId: string) => {
    setSelectedInvoiceId(invoiceId);
    if (!invoiceId) return;
    const inv = salesInvoices.find((x) => x.id === invoiceId);
    if (!inv) return;

    if (inv.dealerId && inv.dealerId !== formDealerId) {
      handleDealerChange(inv.dealerId);
    }
    if (inv.warehouseId) {
      setFormWarehouseId(inv.warehouseId);
      loadAvailableProductsForWarehouse(inv.warehouseId);
    }

    if (Array.isArray(inv.items) && inv.items.length > 0) {
      const mapped: ReturnItemRow[] = inv.items.map((i: any) => {
        const origQty = Number(i.quantity) || 1;
        const alreadyRet = Number(i.returnedQuantity || 0);
        const remaining =
          i.remainingQuantity !== undefined
            ? Number(i.remainingQuantity)
            : Math.max(0, origQty - alreadyRet);
        const rate = Number(i.rate || 0);
        const discAmt = Number(i.discountAmount || 0);
        const grossAmt = Number(i.grossAmount || origQty * rate);
        const discPct = grossAmt > 0 && discAmt > 0 ? Math.round((discAmt / grossAmt) * 10000) / 100 : 0;
        const discPerUnit = origQty > 0 ? Math.round((discAmt / origQty) * 100) / 100 : 0;
        const netUnit = Math.max(0, Math.round((rate - discPerUnit) * 100) / 100);
        const prod = products.find((p) => p.id === i.finishedProductId);

        return {
          schemeId: '',
          schemeCode: '',
          finishedProductId: i.finishedProductId || '',
          productName: stripEntityCode(i.productName || prod?.productName || 'Finished Product') || 'Finished Product',
          productCode: prod?.productCode,
          packSize: cleanPackSize(prod?.packSize || prod?.packingUnit || i.packing),
          batchId: i.batchId || '',
          batchNumber: i.batchNumber || '',
          availableBatches: prod?.batches || [],
          availableStock: prod ? Number(prod.availableStock ?? prod.stockOnHand ?? 0) : undefined,
          originalQuantity: origQty,
          returnedQuantity: alreadyRet,
          maxQuantity: remaining,
          quantity: remaining,
          baseRate: rate,
          discountPercent: discPct,
          discountAmount: discPerUnit,
          unitPrice: netUnit,
          totalPrice: Math.round((remaining * netUnit + Number.EPSILON) * 100) / 100,
          rateFound: true,
          isManualOverride: true,
        };
      });
      setFormItems(mapped);
      mapped.forEach((row, idx) => {
        if (row.finishedProductId) {
          fetchBatchesForLine(idx, row.finishedProductId, inv.warehouseId || formWarehouseId);
        }
      });
    }
  };

  const updateItem = (index: number, field: string, value: any) => {
    const updated = [...formItems];
    const current = updated[index];
    if (!current) return;
    const item: ReturnItemRow = { ...current, [field]: value };

    if (field === 'schemeId') {
      const sch = activeSchemes.find((s) => s.id === value);
      item.schemeId = value || '';
      item.schemeCode = sch ? (sch.shortCode || sch.code || sch.name) : '';
      item.isManualOverride = false;
      item.pricingError = undefined;
      updated[index] = item;
      setFormItems(updated);
      if (item.finishedProductId && value) {
        resolveLinePrice(index, item.finishedProductId, Number(item.quantity) || 1, value);
      }
      return;
    }

    if (field === 'finishedProductId') {
      const prod = products.find((p) => p.id === value);
      if (prod) {
        item.productName = stripEntityCode(prod.productName) || prod.productName;
        item.productCode = prod.productCode;
        item.packSize = cleanPackSize(prod.packSize || prod.packingUnit);
        item.availableStock = Number(prod.availableStock ?? prod.stockOnHand ?? 0);
      } else {
        item.productName = '';
        item.availableStock = undefined;
      }
      const initialBatches = Array.isArray(prod?.batches) ? prod.batches : [];
      const validBatches = initialBatches.filter((b: any) => !b.isExpired);
      const bestBatch = validBatches.find((b: any) => Number(b.availableQuantity) > 0) || validBatches[0] || initialBatches[0];
      item.batchId = bestBatch ? bestBatch.id : '';
      item.batchNumber = bestBatch ? bestBatch.batchNumber : '';
      item.availableBatches = initialBatches;
      item.rateFound = undefined;
      item.pricingError = undefined;
      item.isManualOverride = false;
      if (!item.schemeId) {
        const fallbackRate = Number(prod?.seasonalRate || prod?.defaultSellingPrice || 0);
        item.baseRate = fallbackRate;
        item.discountPercent = 0;
        item.discountAmount = 0;
        item.unitPrice = fallbackRate;
        item.totalPrice = Math.round(((Number(item.quantity) || 1) * fallbackRate + Number.EPSILON) * 100) / 100;
      } else {
        item.baseRate = 0;
        item.discountPercent = 0;
        item.discountAmount = 0;
        item.unitPrice = 0;
        item.totalPrice = 0;
      }
      updated[index] = item;
      setFormItems(updated);
      if (value && item.schemeId) {
        resolveLinePrice(index, value, Number(item.quantity) || 1, item.schemeId);
      }
      if (value) {
        fetchBatchesForLine(index, value, formWarehouseId || companyWarehouses[0]?.id);
      }
      return;
    }

    if (field === 'batchId') {
      const selectedBatch = item.availableBatches?.find((b: any) => b.id === value);
      if (selectedBatch) {
        item.batchId = selectedBatch.id;
        item.batchNumber = selectedBatch.batchNumber;
      } else {
        item.batchId = value;
        item.batchNumber = '';
      }
    } else if (field === 'quantity') {
      const qty = Math.max(0, Number(value) || 0);
      item.quantity = qty;
      item.totalPrice = Math.round((qty * Number(item.unitPrice || 0) + Number.EPSILON) * 100) / 100;
    } else if (field === 'baseRate') {
      const base = Math.max(0, Number(value) || 0);
      const discPct = Math.max(0, Math.min(100, Number(item.discountPercent) || 0));
      const discPerUnit = Math.round((base * discPct / 100 + Number.EPSILON) * 100) / 100;
      const netUnit = Math.max(0, Math.round((base - discPerUnit + Number.EPSILON) * 100) / 100);
      item.baseRate = base;
      item.discountAmount = discPerUnit;
      item.unitPrice = netUnit;
      item.totalPrice = Math.round(((Number(item.quantity) || 0) * netUnit + Number.EPSILON) * 100) / 100;
      item.isManualOverride = true;
      item.pricingError = undefined;
    } else if (field === 'discountPercent') {
      const discPct = Math.max(0, Math.min(100, Number(value) || 0));
      const base = Math.max(0, Number(item.baseRate) || 0);
      const discPerUnit = Math.round((base * discPct / 100 + Number.EPSILON) * 100) / 100;
      const netUnit = Math.max(0, Math.round((base - discPerUnit + Number.EPSILON) * 100) / 100);
      item.discountPercent = discPct;
      item.discountAmount = discPerUnit;
      item.unitPrice = netUnit;
      item.totalPrice = Math.round(((Number(item.quantity) || 0) * netUnit + Number.EPSILON) * 100) / 100;
      item.isManualOverride = true;
    } else if (field === 'discountAmount') {
      const discPerUnit = Math.max(0, Number(value) || 0);
      const base = Math.max(0, Number(item.baseRate) || 0);
      const discPct = base > 0 ? Math.min(100, Math.round(((discPerUnit / base) * 100 + Number.EPSILON) * 100) / 100) : 0;
      const netUnit = Math.max(0, Math.round((base - discPerUnit + Number.EPSILON) * 100) / 100);
      item.discountAmount = discPerUnit;
      item.discountPercent = discPct;
      item.unitPrice = netUnit;
      item.totalPrice = Math.round(((Number(item.quantity) || 0) * netUnit + Number.EPSILON) * 100) / 100;
      item.isManualOverride = true;
    }

    updated[index] = item;
    setFormItems(updated);
  };

  const addItemRow = () => {
    const nextIdx = formItems.length;
    setFormItems((prev) => [...prev, createEmptyReturnRow()]);
    requestAnimationFrame(() => {
      focusFirstValidId([`field-sr-scheme-${nextIdx}`, `field-sr-product-${nextIdx}`]);
    });
  };

  const removeItemRow = (idx: number) => {
    if (formItems.length === 1) return;
    setFormItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const resetCreateForm = () => {
    setFormDealerId('');
    setSelectedInvoiceId('');
    setReturnDate(getLocalTodayIso());
    setReturnCommissionPercent('0');
    setReturnReason('');
    setDealerHierarchy(null);
    setFormItems([createEmptyReturnRow()]);
  };

  // Totals & Return Commission Calculation
  const totalGrossValue = useMemo(
    () =>
      formItems.reduce(
        (sum, it) => sum + (Number(it.baseRate || 0) * Number(it.quantity || 0)),
        0,
      ),
    [formItems],
  );
  const totalSchemeDiscount = useMemo(
    () =>
      formItems.reduce(
        (sum, it) => sum + (Number(it.discountAmount || 0) * Number(it.quantity || 0)),
        0,
      ),
    [formItems],
  );
  const subtotalBeforeCommission = useMemo(
    () => Math.round((formItems.reduce((sum, it) => sum + Number(it.totalPrice || 0), 0) + Number.EPSILON) * 100) / 100,
    [formItems],
  );
  const parsedCommissionPct = useMemo(() => {
    const n = parseFloat(returnCommissionPercent);
    if (isNaN(n) || n < 0) return 0;
    return Math.min(100, n);
  }, [returnCommissionPercent]);
  const returnCommissionDeduction = useMemo(
    () => Math.round(((subtotalBeforeCommission * parsedCommissionPct) / 100 + Number.EPSILON) * 100) / 100,
    [subtotalBeforeCommission, parsedCommissionPct],
  );
  const finalNetCredit = useMemo(
    () => Math.max(0, Math.round((subtotalBeforeCommission - returnCommissionDeduction + Number.EPSILON) * 100) / 100),
    [subtotalBeforeCommission, returnCommissionDeduction],
  );

  // Filtered invoices for the selected dealer
  const dealerInvoiceOptions = useMemo(() => {
    const list = formDealerId
      ? salesInvoices.filter((inv) => inv.dealerId === formDealerId)
      : salesInvoices;
    return [
      { value: '', label: 'Direct Return (No Linked Invoice)' },
      ...list.map((inv) => ({
        value: inv.id,
        label: `${inv.invoiceNumber} — PKR ${Number(inv.netAmount || 0).toLocaleString()}`,
        subtext: inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString('en-GB') : undefined,
        searchTerms: `${inv.invoiceNumber} ${inv.dealer?.name || ''}`,
      })),
    ];
  }, [salesInvoices, formDealerId]);

  // Product dropdown options (NO product codes — shows real warehouse available stock!)
  const productOptions = useMemo(
    () =>
      products.map((p) => {
        const avail = Number(p.availableStock ?? p.stockOnHand ?? 0);
        const status = p.stockStatus || (avail <= 0 ? 'OUT_OF_STOCK' : avail <= 10 ? 'LOW_STOCK' : 'AVAILABLE');
        const pack = cleanPackSize(p.packSize || p.packingUnit);
        const cleanName = stripEntityCode(p.productName) || p.productName;
        return {
          value: p.id,
          label: cleanName,
          subtext: pack || undefined,
          badge: `Stock: ${avail.toLocaleString()}`,
          badgeTone: (status === 'OUT_OF_STOCK' ? 'danger' : status === 'LOW_STOCK' ? 'warning' : 'success') as 'danger' | 'warning' | 'success',
          searchTerms: `${cleanName} ${p.productCode || ''} ${pack}`,
        };
      }),
    [products],
  );

  const submitSalesReturn = async (postImmediately: boolean) => {
    if (isSubmitting) return;
    const effectiveWarehouseId = formWarehouseId || companyWarehouses[0]?.id || '';
    if (!formDealerId || !effectiveWarehouseId) {
      showToast({ title: 'Validation', message: 'Please select Dealer and Receiving Warehouse.', type: 'warning' });
      return;
    }

    const validItems = formItems.filter(
      (i) => (i.finishedProductId || i.productName.trim()) && Number(i.quantity) > 0,
    );
    if (validItems.length === 0) {
      showToast({ title: 'Validation', message: 'Please add at least one product with quantity > 0.', type: 'warning' });
      return;
    }

    const zeroRateItem = validItems.find((i) => Number(i.unitPrice || 0) <= 0);
    if (zeroRateItem) {
      showToast({
        title: 'Validation',
        message: `Please enter a valid Base Price / Rate (> 0) for ${zeroRateItem.productName || 'product line'}.`,
        type: 'warning',
      });
      return;
    }

    const excessiveItem = validItems.find((i) => i.maxQuantity !== undefined && Number(i.quantity) > i.maxQuantity);
    if (excessiveItem) {
      showToast({
        title: 'Validation Error',
        message: `Return quantity (${excessiveItem.quantity}) exceeds available invoiced balance (${excessiveItem.maxQuantity}) for ${excessiveItem.productName}.`,
        type: 'error',
      });
      return;
    }

    if (finalNetCredit <= 0) {
      showToast({
        title: 'Validation',
        message: 'Net Dealer Credit must be greater than PKR 0. Check Return Commission %.',
        type: 'warning',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      await ApiClient.post('/api/v1/sales-returns', {
        companyId: activeCompanyId,
        salesInvoiceId: selectedInvoiceId || undefined,
        dealerId: formDealerId,
        warehouseId: effectiveWarehouseId,
        returnDate: returnDate ? new Date(`${returnDate}T00:00:00`).toISOString() : new Date().toISOString(),
        reason: returnReason.trim() || 'Dealer sales return',
        returnCommissionPercent: parsedCommissionPct,
        returnCommissionAmount: returnCommissionDeduction,
        postImmediately,
        items: validItems.map((i) => ({
          finishedProductId: i.finishedProductId || undefined,
          batchId: i.batchId || undefined,
          batchNumber: i.batchNumber || undefined,
          schemeId: i.schemeId || undefined,
          schemeCode: i.schemeCode || undefined,
          productName: stripEntityCode(i.productName) || i.productName,
          quantity: Number(i.quantity),
          baseRate: Number(i.baseRate),
          discountPercent: Number(i.discountPercent || 0),
          discountAmount: Number(i.discountAmount || 0),
          rate: Number(i.unitPrice),
          netAmount: Number(i.totalPrice),
        })),
      });

      showToast({
        title: postImmediately ? 'Sales Return Posted' : 'Sales Return Saved as Draft',
        message: postImmediately
          ? `Net Credit PKR ${finalNetCredit.toLocaleString()} credited to dealer ledger${parsedCommissionPct > 0 ? ` after ${parsedCommissionPct}% return commission` : ''} & stock restored!`
          : `Draft sales return saved for PKR ${finalNetCredit.toLocaleString()}.`,
        type: 'success',
      });
      resetCreateForm();
      setMode('list');
      loadData();
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to save sales return', type: 'error' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalReturnValuation = returns.reduce((sum, r) => sum + Number(r.netAmount || 0), 0);

  const columns: ColumnDef<SalesReturnRecord>[] = [
    { key: 'voucherNumber', header: 'Return Voucher', render: (r) => <span style={{ fontWeight: 600 }}>{r.voucherNumber}</span> },
    { key: 'returnDate', header: 'Date', render: (r) => new Date(r.returnDate).toLocaleDateString('en-GB') },
    {
      key: 'dealer',
      header: 'Dealer',
      render: (r) => (
        <div>
          <div style={{ fontWeight: 600 }}>{stripEntityCode(r.dealer?.name) || '-'}</div>
          {(r.dealer?.address || r.dealer?.city) && (
            <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '1px' }}>
              {r.dealer.address || r.dealer.city}
            </div>
          )}
        </div>
      ),
    },
    { key: 'warehouse', header: 'Receiving Warehouse', render: (r) => stripEntityCode(r.warehouse?.name) || '-' },
    {
      key: 'netAmount',
      header: 'Net Credit (PKR)',
      render: (r) => <span style={{ fontWeight: 700, color: '#047857' }}>PKR {Number(r.netAmount || 0).toLocaleString()}</span>,
    },
    { key: 'postingStatus', header: 'Financial & Inventory Status', render: (r) => <PostingStatusSummaryCell doc={r} /> },
    { key: 'reason', header: 'Reason / Commission', render: (r) => formatDisplayRemarks(r.reason, '-') },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <PostingActionButtons
          doc={r}
          docKind="SALES_RETURN"
          isAdmin={isAdminUser}
          onTriggerAction={(doc, action) => {
            setConfirmDoc(doc);
            setConfirmAction(action);
          }}
          onOpenHistory={(doc) => setHistoryDoc(doc)}
        />
      ),
    },
  ];

  if (mode === 'create') {
    const selectedDealerObj = companyDealers.find((d) => d.id === formDealerId) || dealerHierarchy?.dealer;
    const creditLimit = Number(dealerHierarchy?.financials?.creditLimit ?? selectedDealerObj?.creditLimit ?? 0);
    const currentBalance = Number(dealerHierarchy?.financials?.currentBalance ?? selectedDealerObj?.currentBalance ?? 0);
    const projectedBalance = Math.round((currentBalance - finalNetCredit + Number.EPSILON) * 100) / 100;

    return (
      <>
        <FormPageTemplate
          title="Create Sales Return"
          subtitle="Record returned products from a dealer with optional company return commission deduction. Automatically restores warehouse stock and credits the dealer ledger."
          breadcrumbs={[{ label: 'Sales Returns', onClick: () => setMode('list') }, { label: 'New Sales Return' }]}
          onCancel={() => setMode('list')}
          onSubmit={() => submitSalesReturn(true)}
          submitLabel={isSubmitting ? 'Posting Return...' : 'POST Sales Return'}
          isSubmitting={isSubmitting}
          extraActions={
            <Button
              type="button"
              variant="secondary"
              disabled={isSubmitting}
              onClick={() => submitSalesReturn(false)}
            >
              Save as Draft
            </Button>
          }
        >
          {/* Return Header Card — Exact Sale Order 12-Column Grid */}
          <Card style={{ marginBottom: '20px' }}>
            <CardHeader>
              <CardTitle>Return Header & Commercial Context</CardTitle>
            </CardHeader>
            <CardContent>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: '16px', alignItems: 'end' }}>
                {/* Dealer Selector (No code displayed!) */}
                <div style={{ gridColumn: 'span 5' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8px' }}>
                    <div style={{ flex: 1 }}>
                      <DealerSearchSelect
                        id="field-sr-dealer"
                        label="Dealer *"
                        required
                        dealers={companyDealers}
                        value={formDealerId}
                        onChange={(val) => handleDealerChange(val)}
                        nextFocusId="field-sr-warehouse"
                        showBalanceBadge={true}
                        autoFocus={true}
                      />
                    </div>
                    {formDealerId && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        tabIndex={-1}
                        data-skip-tab="true"
                        onClick={() => {
                          if (selectedDealerObj) {
                            setDealerForLedger({
                              id: selectedDealerObj.id,
                              name: selectedDealerObj.businessName || selectedDealerObj.name,
                              code: selectedDealerObj.code || '',
                              phone: selectedDealerObj.phone,
                              city: selectedDealerObj.city,
                              address: selectedDealerObj.address,
                              creditLimit: selectedDealerObj.creditLimit,
                              currentBalance: selectedDealerObj.currentBalance,
                            });
                            setIsDealerLedgerModalOpen(true);
                          }
                        }}
                        style={{
                          marginBottom: '2px',
                          whiteSpace: 'nowrap',
                          borderColor: '#2563eb',
                          color: '#1d4ed8',
                          background: '#eff6ff',
                          fontWeight: 600,
                          fontSize: '12px',
                          padding: '7px 10px',
                        }}
                        title="View Dealer Ledger scoped to active company"
                      >
                        📋 View Ledger
                      </Button>
                    )}
                  </div>
                </div>

                {/* Receiving Warehouse */}
                <div style={{ gridColumn: 'span 4' }}>
                  <SearchableCombobox
                    id="field-sr-warehouse"
                    label="Receiving Warehouse *"
                    placeholder="Select warehouse..."
                    required
                    value={formWarehouseId || companyWarehouses[0]?.id || ''}
                    onChange={(val) => handleWarehouseChange(val)}
                    options={companyWarehouses.map((w) => ({
                      value: w.id,
                      label: stripEntityCode(w.name) || w.name,
                      subtext: w.type || undefined,
                      searchTerms: `${w.name} ${w.code || ''} ${w.type || ''}`,
                    }))}
                    nextFocusId="field-sr-return-date"
                  />
                </div>

                {/* Return Date */}
                <div style={{ gridColumn: 'span 3' }}>
                  <Input
                    id="field-sr-return-date"
                    label="Return Date *"
                    type="date"
                    required
                    value={returnDate}
                    onChange={(e) => setReturnDate(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        document.getElementById('field-sr-commission-pct')?.focus();
                      }
                    }}
                  />
                </div>

                {/* Original Sales Invoice (Optional) */}
                <div style={{ gridColumn: 'span 5' }}>
                  <SearchableCombobox
                    id="field-sr-invoice"
                    label="Original Sales Invoice (Optional)"
                    placeholder="Direct return or search invoice..."
                    value={selectedInvoiceId}
                    onChange={(val) => handleSelectOriginalInvoice(val)}
                    options={dealerInvoiceOptions}
                    nextFocusId="field-sr-commission-pct"
                  />
                </div>

                {/* Return Commission / Deduction (%) */}
                <div style={{ gridColumn: 'span 3' }}>
                  <Input
                    id="field-sr-commission-pct"
                    label="Return Commission (%)"
                    type="number"
                    min="0"
                    max="100"
                    step="any"
                    placeholder="e.g. 10"
                    value={returnCommissionPercent}
                    onChange={(e) => setReturnCommissionPercent(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        document.getElementById('field-sr-reason')?.focus();
                      }
                    }}
                  />
                </div>

                {/* Reason / Remarks */}
                <div style={{ gridColumn: 'span 4' }}>
                  <Input
                    id="field-sr-reason"
                    label="Return Reason / Remarks"
                    placeholder="e.g. Unsold stock return, transit damage, expiry recall"
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        focusFirstValidId(['field-sr-scheme-0', 'field-sr-product-0']);
                      }
                    }}
                  />
                </div>
              </div>

              {/* System-Resolved Market Hierarchy & Dealer Credit Impact Card (mirrors Sale Order) */}
              {dealerHierarchy && (
                <div
                  style={{
                    marginTop: '18px',
                    padding: '16px 20px',
                    backgroundColor: '#f8fafc',
                    border: '1px solid #bfdbfe',
                    borderRadius: '12px',
                    boxShadow: '0 2px 8px rgba(37, 99, 235, 0.06)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ backgroundColor: '#2563eb', color: '#fff', fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '10px' }}>
                        SYSTEM-RESOLVED MARKET ATTRIBUTION
                      </span>
                      <strong style={{ fontSize: '14px', color: '#0f172a' }}>
                        {stripEntityCode(dealerHierarchy.dealer?.businessName || dealerHierarchy.dealer?.name || selectedDealerObj?.name)}
                      </strong>
                      {(dealerHierarchy.dealer?.address || selectedDealerObj?.address) && (
                        <span style={{ fontSize: '12.5px', color: '#64748b' }}>
                          • {dealerHierarchy.dealer?.address || selectedDealerObj?.address}
                          {(dealerHierarchy.dealer?.city || selectedDealerObj?.city) ? `, ${dealerHierarchy.dealer?.city || selectedDealerObj?.city}` : ''}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>
                      Operating Scope: <strong style={{ color: '#0f172a' }}>{activeCompanyName || 'Active Company'}</strong>
                    </div>
                  </div>

                  {/* 4-Tier Market Hierarchy */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '14px' }}>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Province</div>
                      <div style={{ fontWeight: 700, color: '#0284c7', fontSize: '14px', marginTop: '2px' }}>
                        {dealerHierarchy.province || dealerHierarchy.hierarchy?.province || 'Punjab'}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Tier 1: Region & BM</div>
                      <div style={{ fontWeight: 700, color: '#1e40af', fontSize: '14px', marginTop: '2px' }}>
                        {dealerHierarchy.hierarchy?.region || dealerHierarchy.region?.name || 'Region'}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Tier 2: Zone & AM</div>
                      <div style={{ fontWeight: 700, color: '#047857', fontSize: '14px', marginTop: '2px' }}>
                        {dealerHierarchy.hierarchy?.zone || dealerHierarchy.zone?.name || 'Zone'}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Tier 3: Territory & SO</div>
                      <div style={{ fontWeight: 700, color: '#d97706', fontSize: '14px', marginTop: '2px' }}>
                        {stripEntityCode(dealerHierarchy.hierarchy?.territory || dealerHierarchy.territory?.name || 'Territory')}
                      </div>
                    </div>
                  </div>

                  {/* Financial Impact Strip */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Dealer Credit Limit</div>
                      <div style={{ fontWeight: 800, color: '#0f172a', fontSize: '15px', marginTop: '2px' }}>
                        PKR {creditLimit.toLocaleString()}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Current Outstanding</div>
                      <div style={{ fontWeight: 800, color: '#dc2626', fontSize: '15px', marginTop: '2px' }}>
                        PKR {currentBalance.toLocaleString()}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #86efac' }}>
                      <div style={{ fontSize: '11px', color: '#047857', textTransform: 'uppercase', fontWeight: 700 }}>Net Return Credit</div>
                      <div style={{ fontWeight: 800, color: '#047857', fontSize: '15px', marginTop: '2px' }}>
                        - PKR {finalNetCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                    <div style={{ backgroundColor: '#fff', padding: '10px 14px', borderRadius: '8px', border: '1px solid #bfdbfe' }}>
                      <div style={{ fontSize: '11px', color: '#1d4ed8', textTransform: 'uppercase', fontWeight: 700 }}>Projected Balance After Return</div>
                      <div style={{ fontWeight: 800, color: '#1d4ed8', fontSize: '15px', marginTop: '2px' }}>
                        PKR {projectedBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Returned Products Card — Exact Sale Order Table Layout */}
          <Card>
            <CardHeader>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <CardTitle>Returned Products</CardTitle>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>
                    Select scheme (optional), finished product, warehouse batch, quantity, and return pricing per line item.
                  </div>
                </div>
                <Button id="btn-sr-add-line" type="button" variant="secondary" size="sm" tabIndex={-1} data-skip-tab="true" onClick={addItemRow}>
                  <IconPlus size={16} /> Add Product Line
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflowX: 'auto', background: '#fff' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                    <tr style={{ textAlign: 'left', color: '#475569', fontSize: '11.5px' }}>
                      <th style={{ padding: '9px 8px', width: '32px', textAlign: 'center' }}>#</th>
                      <th style={{ padding: '9px 8px', minWidth: '115px' }}>Scheme</th>
                      <th style={{ padding: '9px 8px', minWidth: '210px' }}>Finished Product *</th>
                      <th style={{ padding: '9px 8px', minWidth: '155px' }}>Batch in WH</th>
                      <th style={{ padding: '9px 6px', textAlign: 'center', width: '82px' }}>Qty *</th>
                      <th style={{ padding: '9px 6px', textAlign: 'right', width: '92px' }}>Base Price *</th>
                      <th style={{ padding: '9px 6px', textAlign: 'center', width: '76px' }}>Discount %</th>
                      <th style={{ padding: '9px 6px', textAlign: 'right', width: '88px' }}>Discount PKR</th>
                      <th style={{ padding: '9px 8px', textAlign: 'right', width: '94px' }}>Net Rate</th>
                      <th style={{ padding: '9px 10px', textAlign: 'right', width: '106px' }}>Total</th>
                      <th style={{ padding: '9px 6px', textAlign: 'center', width: '36px' }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {formItems.map((item, idx) => {
                      const hasDiscount = Number(item.discountAmount || 0) > 0;
                      const isOverInvoiced = item.maxQuantity !== undefined && Number(item.quantity) > item.maxQuantity;
                      const hasPricingError = Boolean(item.pricingError && item.rateFound === false && !item.isManualOverride);
                      const nonExpiredBatches = (item.availableBatches || []).filter((b: any) => !b.isExpired);
                      const hasMultipleBatches = nonExpiredBatches.length > 1;

                      const advanceToNextRow = () => {
                        if (idx < formItems.length - 1) {
                          focusFirstValidId([`field-sr-scheme-${idx + 1}`, `field-sr-product-${idx + 1}`]);
                        } else {
                          addItemRow();
                        }
                      };

                      return (
                        <React.Fragment key={idx}>
                          <tr
                            style={{
                              borderBottom: hasPricingError ? 'none' : '1px solid #e2e8f0',
                              backgroundColor: isOverInvoiced || hasPricingError ? '#fef2f2' : undefined,
                            }}
                          >
                            <td style={{ padding: '8px 8px', textAlign: 'center', fontWeight: 600, color: '#64748b' }}>
                              {idx + 1}
                            </td>

                            {/* 1. Scheme */}
                            <td style={{ padding: '8px 6px', minWidth: '115px' }}>
                              <Select
                                id={`field-sr-scheme-${idx}`}
                                placeholder="Scheme..."
                                value={item.schemeId || ''}
                                options={[{ value: '', label: '-- No Scheme --' }, ...schemeOptions]}
                                onChange={(e: any) => updateItem(idx, 'schemeId', e?.target?.value !== undefined ? e.target.value : e)}
                                nextFocusId={`field-sr-product-${idx}`}
                                isSearchable={true}
                              />
                            </td>

                            {/* 2. Finished Product */}
                            <td style={{ padding: '8px 6px', minWidth: '210px' }}>
                              <SearchableCombobox
                                id={`field-sr-product-${idx}`}
                                placeholder="Search product name..."
                                value={item.finishedProductId || ''}
                                options={productOptions}
                                onChange={(val) => updateItem(idx, 'finishedProductId', val)}
                                nextFocusIds={[
                                  hasMultipleBatches ? `field-sr-batch-${idx}` : null,
                                  `field-sr-qty-${idx}`,
                                ]}
                                compact={true}
                              />
                            </td>

                            {/* 3. Batch in WH */}
                            <td style={{ padding: '8px 6px', minWidth: '155px' }}>
                              <SearchableCombobox
                                id={`field-sr-batch-${idx}`}
                                placeholder={
                                  item.finishedProductId
                                    ? (item.availableBatches || []).length > 0
                                      ? 'Select batch...'
                                      : 'No batches in WH'
                                    : 'Select product first'
                                }
                                value={item.batchId || ''}
                                disabled={!item.finishedProductId || (item.availableBatches || []).length === 0}
                                tabIndex={!hasMultipleBatches && item.batchId ? -1 : undefined}
                                options={(item.availableBatches || []).map((b: any) => ({
                                  value: b.id,
                                  label: b.batchNumber,
                                  badge: b.isExpired ? 'EXPIRED' : `Avail: ${Number(b.availableQuantity || 0).toLocaleString()}`,
                                  badgeTone: b.isExpired ? 'danger' : Number(b.availableQuantity || 0) <= 0 ? 'warning' : 'success',
                                  subtext: b.expiryDate ? `Exp: ${new Date(b.expiryDate).toLocaleDateString()}` : undefined,
                                  disabled: false,
                                  searchTerms: `${b.batchNumber}`,
                                }))}
                                onChange={(val) => updateItem(idx, 'batchId', val)}
                                nextFocusId={`field-sr-qty-${idx}`}
                                compact={true}
                              />
                            </td>

                            {/* 4. Quantity */}
                            <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                                <input
                                  id={`field-sr-qty-${idx}`}
                                  type="number"
                                  min="1"
                                  max={item.maxQuantity}
                                  value={item.quantity}
                                  onChange={(e) => updateItem(idx, 'quantity', e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      focusFirstValidId([`field-sr-baserate-${idx}`, `field-sr-disc-pct-${idx}`]) || advanceToNextRow();
                                    }
                                  }}
                                  style={{
                                    width: '66px',
                                    padding: '5px 6px',
                                    textAlign: 'center',
                                    borderRadius: '6px',
                                    border: isOverInvoiced ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                                    fontSize: '12.5px',
                                    fontWeight: 600,
                                  }}
                                />
                                {item.maxQuantity !== undefined && (
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => updateItem(idx, 'quantity', item.maxQuantity)}
                                    style={{
                                      fontSize: '10px',
                                      padding: '1px 5px',
                                      borderRadius: '4px',
                                      background: '#eff6ff',
                                      border: '1px solid #bfdbfe',
                                      color: '#1d4ed8',
                                      fontWeight: 700,
                                      cursor: 'pointer',
                                    }}
                                    title={`Sold: ${item.originalQuantity ?? item.maxQuantity}`}
                                  >
                                    Max: {item.maxQuantity}
                                  </button>
                                )}
                              </div>
                            </td>

                            {/* 5. Base Price */}
                            <td style={{ padding: '8px 6px', textAlign: 'right' }}>
                              <input
                                type="number"
                                id={`field-sr-baserate-${idx}`}
                                value={item.baseRate !== undefined && item.baseRate !== null ? item.baseRate : ''}
                                onChange={(e) => updateItem(idx, 'baseRate', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    focusFirstValidId([`field-sr-disc-pct-${idx}`, `field-sr-disc-pkr-${idx}`]) || advanceToNextRow();
                                  }
                                }}
                                placeholder="0"
                                min="0"
                                step="any"
                                style={{
                                  width: '82px',
                                  padding: '5px 6px',
                                  textAlign: 'right',
                                  borderRadius: '6px',
                                  border: hasPricingError ? '1.5px solid #ef4444' : '1px solid #cbd5e1',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                }}
                                title="Base Unit Rate (PKR)"
                              />
                            </td>

                            {/* 6. Discount % */}
                            <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                              <input
                                type="number"
                                id={`field-sr-disc-pct-${idx}`}
                                value={item.discountPercent !== undefined && item.discountPercent !== null ? item.discountPercent : ''}
                                onChange={(e) => updateItem(idx, 'discountPercent', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    focusFirstValidId([`field-sr-disc-pkr-${idx}`]) || advanceToNextRow();
                                  }
                                }}
                                placeholder="0"
                                min="0"
                                max="100"
                                step="any"
                                style={{
                                  width: '62px',
                                  padding: '5px 6px',
                                  textAlign: 'center',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                }}
                                title="Scheme Discount (%)"
                              />
                            </td>

                            {/* 7. Discount PKR */}
                            <td style={{ padding: '8px 6px', textAlign: 'right' }}>
                              <input
                                type="number"
                                id={`field-sr-disc-pkr-${idx}`}
                                value={item.discountAmount !== undefined && item.discountAmount !== null ? item.discountAmount : ''}
                                onChange={(e) => updateItem(idx, 'discountAmount', e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                                    e.preventDefault();
                                    advanceToNextRow();
                                  }
                                }}
                                placeholder="0"
                                min="0"
                                step="any"
                                style={{
                                  width: '78px',
                                  padding: '5px 6px',
                                  textAlign: 'right',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                }}
                                title="Discount per unit (PKR)"
                              />
                            </td>

                            {/* 8. Net Rate */}
                            <td style={{ padding: '8px 8px', textAlign: 'right', fontWeight: 700, color: hasDiscount ? '#047857' : '#0f172a', whiteSpace: 'nowrap' }}>
                              {item.unitPrice > 0
                                ? Number(item.unitPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                                : '—'}
                            </td>

                            {/* 9. Line Total */}
                            <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: '#047857', fontSize: '13px', whiteSpace: 'nowrap' }}>
                              {Number(item.totalPrice || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>

                            {/* Remove Row */}
                            <td style={{ padding: '8px 6px', textAlign: 'center' }}>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                tabIndex={-1}
                                data-skip-tab="true"
                                disabled={formItems.length === 1}
                                onClick={() => removeItemRow(idx)}
                                style={{ padding: '4px', opacity: formItems.length === 1 ? 0.3 : 1 }}
                                title="Remove row"
                              >
                                <IconTrash size={15} color="var(--color-danger)" />
                              </Button>
                            </td>
                          </tr>
                          {hasPricingError && (
                            <tr style={{ borderBottom: '1px solid #fecaca', backgroundColor: '#fef2f2' }}>
                              <td colSpan={11} style={{ padding: '4px 12px 8px 42px', fontSize: '11.5px', color: '#b91c1c', fontWeight: 600 }}>
                                ⚠ {item.pricingError} (You may also type the Base Price manually.)
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Return Summary Footer with Live Return Commission Deduction */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '16px',
                  marginTop: '20px',
                  padding: '16px 20px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                }}
              >
                <div style={{ display: 'flex', gap: '22px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Gross Total</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#334155' }}>
                      PKR {totalGrossValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>

                  {totalSchemeDiscount > 0 && (
                    <div>
                      <div style={{ fontSize: '11px', color: '#047857', textTransform: 'uppercase', fontWeight: 700 }}>Scheme Discount</div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#047857' }}>
                        - PKR {totalSchemeDiscount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                  )}

                  <div>
                    <div style={{ fontSize: '11px', color: '#475569', textTransform: 'uppercase', fontWeight: 700 }}>Return Subtotal</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                      PKR {subtotalBeforeCommission.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '8px 12px',
                      backgroundColor: parsedCommissionPct > 0 ? '#fffbeb' : '#ffffff',
                      border: `1px solid ${parsedCommissionPct > 0 ? '#fcd34d' : '#cbd5e1'}`,
                      borderRadius: '8px',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '10.5px', color: '#b45309', textTransform: 'uppercase', fontWeight: 700 }}>
                        Return Commission (%)
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="any"
                          value={returnCommissionPercent}
                          onChange={(e) => setReturnCommissionPercent(e.target.value)}
                          style={{
                            width: '68px',
                            padding: '4px 6px',
                            textAlign: 'right',
                            borderRadius: '6px',
                            border: '1.5px solid #f59e0b',
                            fontSize: '13px',
                            fontWeight: 700,
                            background: '#fff',
                          }}
                        />
                        <span style={{ fontWeight: 700, color: '#b45309', fontSize: '13px' }}>%</span>
                      </div>
                    </div>
                    <div style={{ borderLeft: '1px solid #fde68a', paddingLeft: '10px' }}>
                      <div style={{ fontSize: '10.5px', color: '#b91c1c', textTransform: 'uppercase', fontWeight: 700 }}>
                        Commission Deduction
                      </div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#b91c1c', marginTop: '2px' }}>
                        - PKR {returnCommissionDeduction.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>
                    Net Dealer Credit (Final Total)
                  </div>
                  <div style={{ fontSize: '22px', fontWeight: 900, color: '#047857' }}>
                    PKR {finalNetCredit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </FormPageTemplate>

        <DealerLedgerModal
          isOpen={isDealerLedgerModalOpen}
          onClose={() => setIsDealerLedgerModalOpen(false)}
          dealer={dealerForLedger}
        />
      </>
    );
  }

  return (
    <ListPageTemplate
      title="Sales Returns"
      subtitle="Finished products returned by dealers. Posting automatically restores warehouse stock and credits the dealer ledger balance."
      actions={
        <div style={{ display: 'flex', gap: '10px' }}>
          <Button
            variant="primary"
            onClick={() => {
              resetCreateForm();
              setMode('create');
            }}
          >
            <IconPlus size={16} /> Create Sales Return
          </Button>
          <Button variant="secondary" onClick={loadData}>
            <IconRefresh size={16} />
          </Button>
        </div>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <KpiCard title="Total Sales Returns" value={`PKR ${(totalReturnValuation / 1000000).toFixed(2)}M`} subtitle="Dealer credit notes" />
        <KpiCard title="Returns Count" value={returns.length.toString()} subtitle="Processed sales returns" />
      </div>

      {isLoading ? (
        <TableSkeleton rows={5} columns={6} />
      ) : returns.length === 0 ? (
        <EmptyState
          title="No sales returns recorded"
          description="Log dealer product returns to restore stock to warehouse and issue dealer credit."
          actionLabel="Create Return"
          onAction={() => {
            resetCreateForm();
            setMode('create');
          }}
        />
      ) : (
        <DataTable columns={columns} data={returns} keyExtractor={(r) => r.id} />
      )}

      <PostingConfirmModal
        isOpen={Boolean(confirmDoc && confirmAction)}
        doc={confirmDoc}
        docKind="SALES_RETURN"
        action={confirmAction}
        onClose={() => {
          setConfirmDoc(null);
          setConfirmAction(null);
        }}
        onCompleted={loadData}
      />

      <PostingHistoryModal
        isOpen={Boolean(historyDoc)}
        doc={historyDoc}
        docKind="SALES_RETURN"
        onClose={() => setHistoryDoc(null)}
      />
    </ListPageTemplate>
  );
};
