'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Modal, Button, Input, TableSkeleton } from '../ui';
import { IconRefresh, IconDownload } from '../icons';
import { useToast } from '../../context/toast-context';
import { useAuth } from '../../context/auth-context';
import { ApiClient } from '../../lib/api-client';
import { useCompany } from '../../context/company-context';
import { resolveCompanyBranding } from '../../lib/company-branding';
import { exportDealerLedgerToPdf } from '../../lib/pdf-export';
import { stripEntityCode, formatDisplayRemarks } from '../../lib/display-cleanup';
import { useDealerLedger } from '../../hooks/erp';
import { SourceDocumentDrillDownModal } from './SourceDocumentDrillDownModal';

export interface DealerLedgerModalProps {
  isOpen: boolean;
  onClose: () => void;
  dealer: {
    id: string;
    name: string;
    code: string;
    phone?: string;
    city?: string;
    address?: string;
    creditLimit?: number;
    currentBalance?: number;
    usedCredit?: number;
    pendingCredit?: number;
  } | null;
  initialViewMode?: 'ALL' | 'SCHEME_ONLY';
  initialScheme?: string;
}

export interface LedgerEntryItem {
  productName: string;
  productCode?: string;
  description?: string;
  packSize?: string;
  ppc?: number;
  ctn?: number | string;
  batchNumber?: string;
  quantity: number | string;
  price: number | string;
  grossAmount?: number;
  discountPercent?: number;
  discountRupees?: number;
  returnCommissionPercent?: number;
  returnCommissionAmount?: number;
  netAmount?: number;
  schemeCode?: string;
}

export interface LedgerEntryRecord {
  id: string;
  entryDate: string;
  entryType: string;
  voucherNumber: string;
  description?: string;
  debit: number;
  credit: number;
  collection?: number;
  collectionClassification?: string;
  runningBalance: number;
  sourceType?: string;
  sourceId?: string;
  sourceNumber?: string;
  referenceId?: string;
  salesInvoiceId?: string;
  dealerPaymentId?: string;
  salesReturnId?: string;
  provisionalReceiptAllocationId?: string;
  isAcknowledged?: boolean;
  acknowledgement?: string;
  salesOrderId?: string | null;
  salesOrderNumber?: string;
  salesOrderStatus?: string | null;
  // Product commercial attributes
  items?: LedgerEntryItem[];
  productName?: string;
  descriptionSummary?: string;
  packSize?: string;
  ctn?: number | string;
  batchNumber?: string;
  quantity?: number | string;
  price?: number | string;
  schemeCode?: string;
  discountPercent?: number;
  discountRupees?: number;
  returnCommissionPercent?: number;
  returnCommissionAmount?: number;
  grossBeforeCommission?: number;
  postingMode?: string;
  migrationRef?: string | null;
  isReversed?: boolean;
  reversedAt?: string | null;
}

/**
 * Shortens long voucher / reference codes into compact codes (e.g. SI-0001, PR-0002, IC-7719, #9830)
 * while preserving full voucher number on hover tooltip & drill-down.
 */
export function formatSmallVoucherCode(voucher?: string | null): string {
  if (!voucher) return '—';
  const clean = String(voucher).trim();
  if (clean.length <= 10) return clean;

  // Check if it's a UUID
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(clean)) {
    return `#${clean.slice(-6).toUpperCase()}`;
  }

  // Intercompany transfer pattern
  if (/^IC/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `IC-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }

  // Sales Invoice pattern
  if (/SI|INV|SALE/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `SI-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }

  // Payment / Receipt pattern
  if (/PR|RCP|PAY|PMT/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `PR-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }

  // Sales Order pattern
  if (/SO|ORD/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `SO-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }

  // Return pattern
  if (/SR|RET/i.test(clean)) {
    const digits = clean.match(/\d+$/);
    return digits ? `SR-${digits[0].slice(-4)}` : clean.slice(0, 8);
  }

  // Fallback: if ends with digits
  const lastDigits = clean.match(/\d+$/);
  if (lastDigits) {
    const prefix = clean.replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase() || 'VCH';
    return `${prefix}-${lastDigits[0].slice(-4)}`;
  }

  return clean.slice(0, 10);
}

export const DealerLedgerModal: React.FC<DealerLedgerModalProps> = ({
  isOpen,
  onClose,
  dealer,
  initialViewMode = 'ALL',
  initialScheme = 'ALL',
}) => {
  const { showToast } = useToast();
  const {
    ledgerData: sharedLedgerData,
    entries: sharedEntries,
    loading: isLoading,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    ackingOrderId,
    confirmOrderAcknowledgement,
    reload: loadLedger,
  } = useDealerLedger({
    dealerId: dealer?.id,
    limit: 300,
    enabled: Boolean(isOpen && dealer?.id),
  });

  const [entries, setEntries] = useState<LedgerEntryRecord[]>([]);
  const [currentBalance, setCurrentBalance] = useState<number>(Number(dealer?.currentBalance || 0));
  const [dealerCreditLimit, setDealerCreditLimit] = useState<number>(Number(dealer?.creditLimit || 0));
  const [dealerProfile, setDealerProfile] = useState<{ address?: string; city?: string; phone?: string }>({
    address: dealer?.address,
    city: dealer?.city,
    phone: dealer?.phone,
  });
  const [ledgerSummary, setLedgerSummary] = useState<{
    openingBalance: number;
    totalSales: number;
    totalCollection: number;
    salesReturns: number;
    financialAdjustments: number;
    closingOutstandingBalance: number;
    creditLimit: number;
    availableCredit: number;
    collectionPercent: number;
  } | null>(null);

  useEffect(() => {
    if (dealer) {
      setDealerCreditLimit(Number(dealer.creditLimit || 0));
      setCurrentBalance(Number(dealer.currentBalance || 0));
      setDealerProfile({
        address: dealer.address,
        city: dealer.city,
        phone: dealer.phone,
      });
    }
  }, [dealer]);

  useEffect(() => {
    if (!sharedLedgerData) return;
    setEntries(Array.isArray(sharedEntries) ? sharedEntries : []);
    const closing = Number(
      sharedLedgerData.closingOutstandingBalance ??
        sharedLedgerData.currentBalance ??
        sharedLedgerData.dealer?.currentBalance ??
        dealer?.currentBalance ??
        0,
    );
    setCurrentBalance(closing);
    const lim = Number(sharedLedgerData.creditLimit ?? sharedLedgerData.dealer?.creditLimit ?? dealer?.creditLimit ?? 0);
    if (lim > 0) setDealerCreditLimit(lim);
    if (sharedLedgerData.dealer) {
      setDealerProfile({
        address: sharedLedgerData.dealer.address || dealer?.address,
        city: sharedLedgerData.dealer.city || dealer?.city,
        phone: sharedLedgerData.dealer.phone || dealer?.phone,
      });
    }
    setLedgerSummary(sharedLedgerData.summary || null);
  }, [sharedLedgerData, sharedEntries, dealer]);

  const [isRegenerating, setIsRegenerating] = useState<boolean>(false);
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<'ALL' | 'SCHEME_ONLY'>(initialViewMode);
  const [schemeFilter, setSchemeFilter] = useState<string>(initialScheme || 'ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setViewMode(initialViewMode);
      setSchemeFilter(initialScheme || 'ALL');
    }
  }, [isOpen, initialViewMode, initialScheme]);

  // Source Document Drill-Down state
  const [selectedSource, setSelectedSource] = useState<{
    sourceType?: string;
    sourceId?: string;
    sourceNumber?: string;
    voucherNumber?: string;
    referenceId?: string;
  } | null>(null);
  const [isDrillDownOpen, setIsDrillDownOpen] = useState<boolean>(false);
  const { user: authUser } = useAuth();

  const canMarkLedgerAck = useMemo(() => {
    const roles = (authUser?.roles || []).map((r) => String(r).toUpperCase());
    return Boolean(
      authUser?.isSuperAdmin ||
        roles.includes('ROLE_SUPER_ADMIN') ||
        roles.includes('ROLE_COMPANY_ADMIN') ||
        roles.includes('ROLE_SALES_OFFICER') ||
        roles.includes('ROLE_WAREHOUSE_MASTER'),
    );
  }, [authUser]);

  const handleMarkLedgerAck = async (ev: React.MouseEvent, salesOrderId: string) => {
    ev.stopPropagation();
    const ok = await confirmOrderAcknowledgement(salesOrderId);
    if (ok) {
      setEntries((prev) =>
        prev.map((row) =>
          row.salesOrderId === salesOrderId
            ? { ...row, isAcknowledged: true, acknowledgement: 'Received' }
            : row,
        ),
      );
    }
  };

  const handleOpenSource = (entry: LedgerEntryRecord) => {
    const isPrEntry =
      entry.entryType === 'PR_ALLOCATION' ||
      entry.entryType === 'PR_REVERSAL' ||
      entry.sourceType === 'PROVISIONAL_RECEIPT' ||
      Boolean(entry.provisionalReceiptAllocationId);

    setSelectedSource({
      sourceType: isPrEntry ? 'PROVISIONAL_RECEIPT' : (entry.sourceType || entry.entryType),
      sourceId: isPrEntry
        ? (entry.referenceId || entry.provisionalReceiptAllocationId || entry.sourceId)
        : (entry.sourceId ||
            entry.referenceId ||
            entry.salesInvoiceId ||
            entry.dealerPaymentId ||
            entry.salesReturnId ||
            entry.provisionalReceiptAllocationId),
      sourceNumber: entry.sourceNumber || entry.voucherNumber,
      voucherNumber: entry.voucherNumber,
      referenceId: entry.referenceId,
    });
    setIsDrillDownOpen(true);
  };

  // Regenerate / Recalculate Ledger from document records
  const handleRegenerateLedger = async () => {
    if (!dealer?.id) return;
    setIsRegenerating(true);
    try {
      const res = await ApiClient.post<any>(`/api/v1/dealers/${dealer.id}/ledger/regenerate`, {});
      const data = res.data?.data || res.data || {};
      const list = Array.isArray(data.entries) ? data.entries : [];
      setEntries(list);
      const newBal = Number(data.currentBalance ?? data.dealer?.currentBalance ?? 0);
      setCurrentBalance(newBal);

      showToast({
        title: 'Ledger Regenerated Successfully',
        message: `Running balance recalculated across all vouchers. Closing balance: PKR ${newBal.toLocaleString()}`,
        type: 'success',
      });
    } catch (err: any) {
      showToast({
        title: 'Regeneration Error',
        message: err.message || 'Failed to regenerate ledger running balances',
        type: 'error',
      });
    } finally {
      setIsRegenerating(false);
    }
  };

  const normalizeLedgerScheme = (raw?: string | null): string => {
    const cleaned = String(raw || '').trim();
    if (!cleaned) return '';
    const up = cleaned.toUpperCase();
    if (up === '—' || up === '-' || up === 'RETURN' || up === 'INVOICE' || up === 'NORMAL') return '';
    return up;
  };

  // Distinct commercial schemes present in this dealer's ledger (with net sales breakdown)
  const availableSchemes = useMemo(() => {
    const map = new Map<string, { code: string; lineCount: number; netAmount: number }>();
    for (const e of entries) {
      const isReturn = (e.entryType || '').toUpperCase().includes('RETURN');
      const items = Array.isArray(e.items) && e.items.length > 0 ? e.items : [];
      if (items.length > 0) {
        for (const it of items) {
          const sc = normalizeLedgerScheme(it.schemeCode);
          if (!sc) continue;
          const prev = map.get(sc) || { code: sc, lineCount: 0, netAmount: 0 };
          prev.lineCount += 1;
          const amt = Math.abs(Number(it.netAmount ?? 0));
          prev.netAmount = Math.round((prev.netAmount + (isReturn ? -amt : amt)) * 100) / 100;
          map.set(sc, prev);
        }
      } else {
        const sc = normalizeLedgerScheme(e.schemeCode);
        if (!sc) continue;
        const prev = map.get(sc) || { code: sc, lineCount: 0, netAmount: 0 };
        prev.lineCount += 1;
        prev.netAmount = Math.round((prev.netAmount + Number(e.debit || 0) - Number(e.credit || 0)) * 100) / 100;
        map.set(sc, prev);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.netAmount - a.netAmount || a.code.localeCompare(b.code));
  }, [entries]);

  // Client-side filtering by viewMode (All vs Scheme-Wise Only), specific Scheme, entry type & search query
  const filteredEntries = useMemo(() => {
    const schemeOnlyActive = viewMode === 'SCHEME_ONLY' || schemeFilter !== 'ALL';
    const targetSchemeUpper = schemeFilter.trim().toUpperCase();

    let list: LedgerEntryRecord[] = entries;

    if (schemeOnlyActive) {
      const next: LedgerEntryRecord[] = [];
      for (const e of list) {
        const items = Array.isArray(e.items) && e.items.length > 0 ? e.items : [];
        if (items.length > 0) {
          const matchingItems = items.filter((it) => {
            const sc = normalizeLedgerScheme(it.schemeCode);
            if (!sc) return false;
            return targetSchemeUpper === 'ALL' ? true : sc === targetSchemeUpper;
          });
          if (matchingItems.length === 0) continue;

          if (matchingItems.length === items.length) {
            next.push(e);
          } else {
            const matchedTotal = Math.round(
              matchingItems.reduce((s, it) => s + Math.abs(Number(it.netAmount || 0)), 0) * 100,
            ) / 100;
            const isCreditEntry = Number(e.credit || 0) > 0 && Number(e.debit || 0) === 0;
            next.push({
              ...e,
              items: matchingItems,
              debit: isCreditEntry ? 0 : matchedTotal,
              credit: isCreditEntry ? matchedTotal : 0,
            });
          }
        } else {
          const sc = normalizeLedgerScheme(e.schemeCode);
          if (!sc) continue;
          if (targetSchemeUpper === 'ALL' || sc === targetSchemeUpper) {
            next.push(e);
          }
        }
      }
      list = next;
    }

    if (typeFilter !== 'ALL') {
      list = list.filter((e) => e.entryType === typeFilter);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (e) =>
          (e.voucherNumber && e.voucherNumber.toLowerCase().includes(q)) ||
          (e.sourceNumber && e.sourceNumber.toLowerCase().includes(q)) ||
          (e.description && e.description.toLowerCase().includes(q)) ||
          (e.productName && e.productName.toLowerCase().includes(q)) ||
          (e.batchNumber && e.batchNumber.toLowerCase().includes(q)) ||
          (e.schemeCode && e.schemeCode.toLowerCase().includes(q)) ||
          (e.items && e.items.some((it) => it.productName.toLowerCase().includes(q) || (it.productCode && it.productCode.toLowerCase().includes(q)) || (it.schemeCode && it.schemeCode.toLowerCase().includes(q)))) ||
          String(e.debit).includes(q) ||
          String(e.credit).includes(q) ||
          String(e.collection ?? '').includes(q)
      );
    }
    return list;
  }, [entries, viewMode, schemeFilter, typeFilter, searchQuery]);

  const totalDebits = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + Number(e.debit || 0), 0),
    [filteredEntries],
  );

  const totalCredits = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + Number(e.credit || 0), 0),
    [filteredEntries],
  );

  const totalCollections = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + Number(e.collection || 0), 0),
    [filteredEntries],
  );

  const summaryMetrics = useMemo(() => {
    const isUnfilteredView = typeFilter === 'ALL' && viewMode === 'ALL' && schemeFilter === 'ALL' && !searchQuery.trim();
    if (ledgerSummary && isUnfilteredView) {
      return ledgerSummary;
    }
    const opening = filteredEntries
      .filter((e) => (e.entryType || '').toUpperCase() === 'OPENING_BALANCE')
      .reduce((s, e) => s + Number(e.debit || 0) - Number(e.credit || 0), 0);
    const sales = filteredEntries
      .filter((e) => ['SALE_INVOICE', 'SALES_INVOICE'].includes((e.entryType || '').toUpperCase()))
      .reduce((s, e) => s + Number(e.debit || 0), 0);
    const returns = filteredEntries
      .filter((e) => (e.entryType || '').toUpperCase() === 'SALES_RETURN')
      .reduce((s, e) => s + Number(e.credit || 0), 0);
    const coll = totalCollections;
    const adj = filteredEntries.reduce((s, e) => {
      const t = (e.entryType || '').toUpperCase();
      const d = Number(e.debit || 0);
      const c = Number(e.credit || 0);
      if (t === 'OPENING_BALANCE') return s;
      if (t === 'SALE_INVOICE' || t === 'SALES_INVOICE') return s - c;
      if (t === 'SALES_RETURN') return s + d;
      if (t === 'PAYMENT_RECEIPT' || t === 'PR_ALLOCATION') return s + d - (c - Number(e.collection || 0));
      return s + d - c;
    }, 0);
    const netSales = Math.max(0, sales - returns);
    const lim = Number(dealerCreditLimit || dealer?.creditLimit || 0);
    return {
      openingBalance: Math.round(opening * 100) / 100,
      totalSales: Math.round(sales * 100) / 100,
      totalCollection: Math.round(coll * 100) / 100,
      salesReturns: Math.round(returns * 100) / 100,
      financialAdjustments: Math.round(adj * 100) / 100,
      closingOutstandingBalance: currentBalance,
      creditLimit: lim,
      availableCredit: Math.max(0, lim - Math.max(0, currentBalance)),
      collectionPercent: netSales > 0 ? Math.round((coll / netSales) * 10000) / 100 : 0,
    };
  }, [ledgerSummary, typeFilter, viewMode, schemeFilter, searchQuery, filteredEntries, totalCollections, currentBalance, dealerCreditLimit, dealer]);

  const { activeCompany } = useCompany();
  const branding = resolveCompanyBranding({
    company: activeCompany,
    defaultDivision: 'Dealer Sub-Ledger & Statement of Account • Authoritative Accounting Records',
  });

  const handlePrintPdf = () => {
    if (!dealer) return;
    const creditLimit = Number(dealerCreditLimit || dealer.creditLimit || 0);
    const usedCredit = Math.max(0, currentBalance);
    const pendingCredit = Math.max(0, creditLimit - usedCredit);

    exportDealerLedgerToPdf({
      dealer: {
        name: stripEntityCode(dealer.name),
        code: dealer.code,
        phone: dealerProfile.phone || dealer.phone,
        city: dealerProfile.city || dealer.city,
        address: dealerProfile.address || dealer.address,
        creditLimit,
        currentBalance,
        usedCredit,
        pendingCredit,
      },
      summary: summaryMetrics,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      entries: filteredEntries,
    });
  };

  const handleQuickFilter = (range: 'ALL' | '30DAYS' | 'THIS_MONTH') => {
    const today = new Date();
    if (range === 'ALL') {
      setStartDate('');
      setEndDate('');
    } else if (range === '30DAYS') {
      const past = new Date();
      past.setDate(today.getDate() - 30);
      setStartDate(past.toISOString().split('T')[0] ?? '');
      setEndDate(today.toISOString().split('T')[0] ?? '');
    } else if (range === 'THIS_MONTH') {
      const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
      setStartDate(firstDay.toISOString().split('T')[0] ?? '');
      setEndDate(today.toISOString().split('T')[0] ?? '');
    }
  };

  if (!dealer) return null;

  const creditLimit = Number(dealerCreditLimit || dealer.creditLimit || 0);
  const usedCredit = Math.max(0, currentBalance);
  const pendingCredit = Math.max(0, creditLimit - usedCredit);
  const utilizationPct = creditLimit > 0 ? Math.min(100, Math.round((usedCredit / creditLimit) * 100)) : 0;
  const remainingPct = Math.max(0, 100 - utilizationPct);

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={`Statement of Account — ${stripEntityCode(dealer.name)}`}
        size="2xl"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Top Corporate Toolbar */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '12px',
              paddingBottom: '12px',
              borderBottom: '1px solid #e2e8f0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <img
                src={branding.logo}
                alt={branding.name}
                style={{ height: '38px', width: 'auto', maxWidth: '120px', objectFit: 'contain' }}
              />
              <div>
                <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', letterSpacing: '0.01em', textTransform: 'uppercase' }}>
                  {branding.name}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>
                  Dealer Sub-Ledger & Statement of Account • Authoritative Accounting Records
                </div>
                {(dealerProfile.address || dealerProfile.city || dealer.address || dealer.city) && (
                  <div style={{ fontSize: '11.5px', color: '#334155', fontWeight: 600, marginTop: '2px' }}>
                    Address: {(() => {
                      const addr = (dealerProfile.address || dealer.address || '').trim();
                      const cty = (dealerProfile.city || dealer.city || '').trim();
                      if (addr && cty && !addr.toLowerCase().includes(cty.toLowerCase())) {
                        return `${addr}, ${cty}`;
                      }
                      return addr || cty;
                    })()}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRegenerateLedger}
                disabled={isRegenerating || isLoading}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontWeight: 600,
                  color: '#0f172a',
                  borderColor: '#cbd5e1',
                }}
              >
                <IconRefresh size={14} />
                {isRegenerating ? 'Recalculating...' : 'Regenerate Ledger'}
              </Button>

              <Button
                variant="primary"
                size="sm"
                onClick={handlePrintPdf}
                style={{
                  background: '#0f172a',
                  color: '#ffffff',
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <IconDownload size={14} /> Print Statement / PDF
              </Button>
            </div>
          </div>

          {/* Executive Account Summary Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '10px' }}>
            {/* Card 1: Opening Balance */}
            <div style={{ padding: '10px 12px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Opening Balance
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {summaryMetrics.openingBalance.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '2px' }}>
                Period Opening Receivable
              </div>
            </div>

            {/* Card 2: Total Sales */}
            <div style={{ padding: '10px 12px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#1d4ed8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Total Sales
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#1e3a8a', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {summaryMetrics.totalSales.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#1d4ed8', marginTop: '2px' }}>
                Posted Sales Invoices
              </div>
            </div>

            {/* Card 3: Total Collection */}
            <div style={{ padding: '10px 12px', backgroundColor: '#ecfdf5', border: '1.5px solid #6ee7b7', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#047857', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Total Collection
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#047857', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {summaryMetrics.totalCollection.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#065f46', marginTop: '2px', fontWeight: 600 }}>
                {summaryMetrics.collectionPercent}% of net sales
              </div>
            </div>

            {/* Card 4: Sales Returns */}
            <div style={{ padding: '10px 12px', backgroundColor: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#b45309', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Sales Returns
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#92400e', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {summaryMetrics.salesReturns.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#b45309', marginTop: '2px' }}>
                Posted Returns Credit
              </div>
            </div>

            {/* Card 5: Financial Adjustments */}
            <div style={{ padding: '10px 12px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#475569', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Financial Adjustments
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#334155', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {summaryMetrics.financialAdjustments.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '2px' }}>
                Expense / Non-Cash / Net Adj.
              </div>
            </div>

            {/* Card 6: Closing Outstanding Balance */}
            <div style={{ padding: '10px 12px', backgroundColor: '#fef2f2', border: '1.5px solid #fecaca', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#b91c1c', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Closing Outstanding
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: currentBalance > 0 ? '#b91c1c' : '#047857', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {currentBalance.toLocaleString()} {currentBalance > 0 ? 'Dr' : 'Cr'}
              </div>
              <div style={{ fontSize: '10.5px', color: '#991b1b', marginTop: '2px', fontWeight: 600 }}>
                {currentBalance > 0 ? `${utilizationPct}% of limit` : 'Settled / In Credit'}
              </div>
            </div>

            {/* Card 7: Credit Limit */}
            <div style={{ padding: '10px 12px', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Credit Limit
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {creditLimit.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '2px' }}>
                Approved Facility
              </div>
            </div>

            {/* Card 8: Available Credit */}
            <div style={{ padding: '10px 12px', backgroundColor: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: '8px' }}>
              <div style={{ fontSize: '10px', color: '#15803d', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Available Credit
              </div>
              <div style={{ fontSize: '15px', fontWeight: 800, color: '#15803d', marginTop: '3px', fontFamily: 'monospace' }}>
                PKR {pendingCredit.toLocaleString()}
              </div>
              <div style={{ fontSize: '10.5px', color: '#166534', marginTop: '2px', fontWeight: 600 }}>
                {creditLimit > 0 ? `${remainingPct}% remaining` : 'No limit set'}
              </div>
            </div>
          </div>

          {/* Credit Status & Utilization Visual Bar */}
          <div
            style={{
              padding: '9px 14px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '11.5px', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, color: '#0f172a' }}>Credit Utilization:</span>
                <span>
                  <strong style={{ color: '#b91c1c' }}>Used:</strong> PKR {usedCredit.toLocaleString()} ({utilizationPct}%)
                </span>
                <span style={{ color: '#cbd5e1' }}>•</span>
                <span>
                  <strong style={{ color: '#15803d' }}>Pending:</strong> PKR {pendingCredit.toLocaleString()} ({remainingPct}%)
                </span>
              </div>
              <div style={{ fontFamily: 'monospace', fontWeight: 700, color: '#475569', fontSize: '11.5px' }}>
                Total Limit: PKR {creditLimit.toLocaleString()}
              </div>
            </div>
            <div
              style={{
                width: '100%',
                height: '7px',
                borderRadius: '4px',
                backgroundColor: '#e2e8f0',
                overflow: 'hidden',
                display: 'flex',
              }}
            >
              <div
                style={{
                  width: `${Math.min(100, utilizationPct)}%`,
                  backgroundColor: utilizationPct >= 90 ? '#dc2626' : utilizationPct >= 75 ? '#f59e0b' : '#3b82f6',
                  transition: 'width 0.3s ease',
                }}
                title={`Used Credit: PKR ${usedCredit.toLocaleString()} (${utilizationPct}%)`}
              />
              <div
                style={{
                  width: `${Math.max(0, remainingPct)}%`,
                  backgroundColor: '#22c55e',
                  transition: 'width 0.3s ease',
                }}
                title={`Pending Credit: PKR ${pendingCredit.toLocaleString()} (${remainingPct}%)`}
              />
            </div>
          </div>

          {/* Filter Toolbar & Search */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '10px',
              padding: '10px 14px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
            }}
          >
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', flex: 1 }}>
              <div style={{ minWidth: '180px', flex: '1 1 200px' }}>
                <Input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search voucher, particulars, amount..."
                  style={{ fontSize: '12px', padding: '5px 10px', height: '34px' }}
                />
              </div>

              <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Date:</span>
              <div style={{ width: '130px' }}>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  style={{ fontSize: '12px', padding: '4px 8px', height: '34px' }}
                />
              </div>
              <span style={{ fontSize: '12px', color: '#94a3b8' }}>to</span>
              <div style={{ width: '130px' }}>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  style={{ fontSize: '12px', padding: '4px 8px', height: '34px' }}
                />
              </div>
            </div>

            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
              {/* Full Ledger vs Scheme-Wise Only Toggle */}
              <div
                style={{
                  display: 'inline-flex',
                  backgroundColor: '#e2e8f0',
                  borderRadius: '6px',
                  padding: '2px',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('ALL');
                    setSchemeFilter('ALL');
                  }}
                  style={{
                    border: 'none',
                    borderRadius: '4px',
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    backgroundColor: viewMode === 'ALL' && schemeFilter === 'ALL' ? '#ffffff' : 'transparent',
                    color: viewMode === 'ALL' && schemeFilter === 'ALL' ? '#0f172a' : '#475569',
                    boxShadow: viewMode === 'ALL' && schemeFilter === 'ALL' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                  }}
                >
                  Full Ledger
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('SCHEME_ONLY')}
                  style={{
                    border: 'none',
                    borderRadius: '4px',
                    padding: '4px 10px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    backgroundColor: viewMode === 'SCHEME_ONLY' || schemeFilter !== 'ALL' ? '#1d4ed8' : 'transparent',
                    color: viewMode === 'SCHEME_ONLY' || schemeFilter !== 'ALL' ? '#ffffff' : '#475569',
                  }}
                >
                  Scheme-Wise Only
                </button>
              </div>

              {/* Scheme Dropdown Filter */}
              <select
                value={schemeFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setSchemeFilter(val);
                  if (val !== 'ALL') {
                    setViewMode('SCHEME_ONLY');
                  }
                }}
                style={{
                  padding: '5px 8px',
                  fontSize: '12px',
                  borderRadius: '6px',
                  border: schemeFilter !== 'ALL' ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                  backgroundColor: schemeFilter !== 'ALL' ? '#eff6ff' : '#ffffff',
                  color: schemeFilter !== 'ALL' ? '#1d4ed8' : '#0f172a',
                  outline: 'none',
                  height: '34px',
                  fontWeight: 700,
                }}
                title="Filter ledger by specific commercial scheme or all schemes"
              >
                <option value="ALL">All Schemes ({availableSchemes.length})</option>
                {availableSchemes.map((s) => (
                  <option key={s.code} value={s.code}>
                    Scheme: {s.code} (PKR {s.netAmount.toLocaleString()})
                  </option>
                ))}
              </select>

              <Button
                variant={!startDate && !endDate ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => handleQuickFilter('ALL')}
              >
                All Time
              </Button>
              <Button
                variant={startDate && !endDate ? 'primary' : 'ghost'}
                size="sm"
                onClick={() => handleQuickFilter('30DAYS')}
              >
                Last 30 Days
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => handleQuickFilter('THIS_MONTH')}
              >
                This Month
              </Button>

              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                style={{
                  padding: '5px 8px',
                  fontSize: '12px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  outline: 'none',
                  height: '34px',
                  fontWeight: 600,
                }}
              >
                <option value="ALL">All Types</option>
                <option value="SALES_INVOICE">Sale Invoices (Dr)</option>
                <option value="SALE_INVOICE">Sale Invoices (Legacy)</option>
                <option value="SALES_ORDER">Sales Orders</option>
                <option value="PROVISIONAL_RECEIPT">Provisional Receipts (Cr)</option>
                <option value="PR_ALLOCATION">PR Allocations (Cr)</option>
                <option value="PR_REVERSAL">PR Reversals (Dr)</option>
                <option value="PAYMENT_RECEIPT">Payment Receipts (Cr)</option>
                <option value="SALES_RETURN">Sales Returns (Cr)</option>
                <option value="INTERCOMPANY_TRANSFER">Intercompany Transfer</option>
                <option value="OPENING_BALANCE">Opening Balance</option>
              </select>
            </div>
          </div>

          {/* Clickable Scheme Breakdown Strip (shown when Scheme-Wise Only or any Scheme Filter is active) */}
          {(viewMode === 'SCHEME_ONLY' || schemeFilter !== 'ALL') && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                flexWrap: 'wrap',
                padding: '9px 12px',
                backgroundColor: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '8px',
              }}
            >
              <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#1e40af', marginRight: '2px' }}>
                Scheme-Wise Ledger:
              </span>
              <button
                type="button"
                onClick={() => setSchemeFilter('ALL')}
                style={{
                  border: schemeFilter === 'ALL' ? '1.5px solid #1d4ed8' : '1px solid #bfdbfe',
                  backgroundColor: schemeFilter === 'ALL' ? '#1d4ed8' : '#ffffff',
                  color: schemeFilter === 'ALL' ? '#ffffff' : '#1e40af',
                  borderRadius: '999px',
                  padding: '3px 10px',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                All Schemes ({availableSchemes.reduce((s, x) => s + x.lineCount, 0)} lines)
              </button>
              {availableSchemes.map((s) => {
                const active = schemeFilter === s.code;
                return (
                  <button
                    key={s.code}
                    type="button"
                    onClick={() => setSchemeFilter(s.code)}
                    style={{
                      border: active ? '1.5px solid #1d4ed8' : '1px solid #bfdbfe',
                      backgroundColor: active ? '#1d4ed8' : '#ffffff',
                      color: active ? '#ffffff' : '#1e3a8a',
                      borderRadius: '999px',
                      padding: '3px 10px',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {s.code} • PKR {s.netAmount.toLocaleString()}
                  </button>
                );
              })}
            </div>
          )}

          {/* Traceability Pro-Tip Banner */}
          <div className="flex items-center justify-between px-3.5 py-2 bg-blue-50/70 border border-blue-200/80 rounded-md text-xs text-blue-900 font-medium">
            <div className="flex items-center gap-2">
              <span className="text-base">💡</span>
              <span>
                <strong>Full Source Document Traceability:</strong> Double-click any transaction row or press{' '}
                <kbd className="px-1.5 py-0.5 bg-white border border-blue-200 text-blue-800 rounded font-mono text-[10px] shadow-xs">
                  Enter
                </kbd>{' '}
                to open the originating Sales Invoice, Order, Provisional Receipt, or Payment.
              </span>
            </div>
            <span className="text-blue-700 font-semibold text-[11px]">
              {filteredEntries.length} record(s)
            </span>
          </div>

          {/* Professional Ledger Table */}
          <div
            style={{
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              overflow: 'hidden',
              maxHeight: '480px',
              overflowY: 'auto',
              overflowX: 'auto',
            }}
          >
            {isLoading ? (
              <div style={{ padding: '24px' }}>
                <TableSkeleton rows={5} columns={10} />
              </div>
            ) : filteredEntries.length === 0 ? (
              <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
                <p style={{ margin: 0, fontWeight: 600 }}>No ledger transactions recorded in this period.</p>
                <p style={{ margin: '4px 0 0', fontSize: '12px' }}>
                  Transactions will appear automatically upon sales invoicing or receipt collection.
                </p>
              </div>
            ) : (
              <table style={{ width: '100%', minWidth: '1380px', borderCollapse: 'collapse', fontSize: '12px', textAlign: 'left' }}>
                <thead style={{ position: 'sticky', top: 0, zIndex: 2, background: '#1e293b', color: '#f8fafc' }}>
                  <tr>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '32px', textAlign: 'center' }}>#</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '85px' }}>Date</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '80px' }}>Voucher</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '90px' }}>Scheme</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '90px', textAlign: 'center' }}>Ack</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, minWidth: '140px' }}>Product Name</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, minWidth: '110px' }}>Description</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '75px' }}>Pack Size</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '50px', textAlign: 'center' }}>CTN</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '75px' }}>Batch</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '60px', textAlign: 'center' }}>Qty</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '80px', textAlign: 'right' }}>Price (PKR)</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '115px', textAlign: 'right' }}>Disc / Comm (%)</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '90px', textAlign: 'right' }}>Debit (PKR)</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '95px', textAlign: 'right' }}>Credit (PKR)</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '105px', textAlign: 'right' }}>Running Balance</th>
                    <th style={{ padding: '10px 10px', fontWeight: 700, width: '55px', textAlign: 'center' }}>Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEntries.map((e, idx) => {
                    const debitNum = Number(e.debit || 0);
                    const creditNum = Number(e.credit || 0);
                    const balNum = Number(e.runningBalance || 0);
                    const itemsToRender: LedgerEntryItem[] = (Array.isArray(e.items) && e.items.length > 0)
                      ? e.items
                      : [{
                          productName: e.productName || (e.entryType?.includes('PAYMENT') || e.entryType?.includes('RECEIPT') ? 'Payment Received' : 'Commercial Transaction'),
                          description: e.descriptionSummary || e.description || '—',
                          packSize: e.packSize || '—',
                          ctn: e.ctn || '—',
                          batchNumber: e.batchNumber || '—',
                          quantity: e.quantity || '—',
                          price: e.price || '—',
                          schemeCode: e.schemeCode || '—',
                          discountPercent: e.discountPercent || 0,
                          discountRupees: e.discountRupees || 0,
                        }];

                    const rowSpanCount = itemsToRender.length;
                    const rowBg = idx % 2 === 0 ? '#ffffff' : '#f8fafc';
                    const isPaymentRow =
                      e.entryType?.includes('PAYMENT') ||
                      e.entryType?.includes('RECEIPT') ||
                      e.entryType === 'PR_ALLOCATION';

                    return (
                      <React.Fragment key={e.id || idx}>
                        {itemsToRender.map((it, itemIdx) => {
                          const isFirst = itemIdx === 0;
                          const isLast = itemIdx === rowSpanCount - 1;
                          const itemBorderBottom = isLast ? '1.5px solid #cbd5e1' : '1px dashed #e2e8f0';
                          const rawScheme = (it.schemeCode || '').trim();
                          const hasExactScheme = !!rawScheme && rawScheme !== '—' && rawScheme.toUpperCase() !== 'RETURN';
                          const schemeDisplayLabel = hasExactScheme
                            ? rawScheme
                            : e.entryType?.includes('REVERSAL') || e.isReversed
                            ? 'Reversal'
                            : e.entryType?.includes('RETURN')
                            ? 'Return'
                            : isPaymentRow
                            ? 'Payment'
                            : e.entryType === 'OPENING_BALANCE'
                            ? 'Opening'
                            : e.entryType?.includes('ADJUSTMENT') || e.entryType?.includes('NOTE')
                            ? 'Adjustment'
                            : '—';
                          const discountPctNum = Number(it.discountPercent || 0);
                          const discountRsNum = Number(it.discountRupees || 0);
                          const retCommPctNum = Number(it.returnCommissionPercent || 0);
                          const retCommAmtNum = Number(it.returnCommissionAmount || 0);
                          const isReturnCommLine = retCommPctNum > 0;
                          const hasPct = discountPctNum > 0;
                          const hasRs = discountRsNum > 0;
                          const entryCommPct = Number(e.returnCommissionPercent || 0);
                          const entryCommAmt = Number(e.returnCommissionAmount || 0);
                          const entryGrossBeforeComm = Number(e.grossBeforeCommission || 0);
                          const isProductLine = Number(it.price || 0) > 0 || (!isPaymentRow && e.entryType !== 'OPENING_BALANCE');
                          const cleanDesc = formatDisplayRemarks(it.description, '—');

                          return (
                            <tr
                              key={`${e.id || idx}-item-${itemIdx}`}
                              tabIndex={isFirst ? 0 : -1}
                              onDoubleClick={() => handleOpenSource(e)}
                              onKeyDown={(ev) => {
                                if (ev.key === 'Enter') handleOpenSource(e);
                              }}
                              style={{
                                borderBottom: itemBorderBottom,
                                backgroundColor: rowBg,
                                cursor: 'pointer',
                              }}
                              className="hover:bg-blue-50/70 focus:bg-blue-50 focus:outline-none transition-colors"
                              title="Double-click or press Enter to inspect source document"
                            >
                              {isFirst && (
                                <>
                                  {/* # */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      color: '#94a3b8',
                                      fontFamily: 'monospace',
                                      textAlign: 'center',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                    }}
                                  >
                                    {idx + 1}
                                  </td>

                                  {/* Date */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      color: '#334155',
                                      fontWeight: 500,
                                      whiteSpace: 'nowrap',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                    }}
                                  >
                                    {new Date(e.entryDate).toLocaleDateString('en-GB', {
                                      day: '2-digit',
                                      month: 'short',
                                      year: 'numeric',
                                    })}
                                  </td>

                                  {/* Voucher / Ref # as Small Code */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      fontWeight: 700,
                                      fontFamily: 'monospace',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                    }}
                                  >
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        handleOpenSource(e);
                                      }}
                                      className="text-blue-700 hover:text-blue-900 hover:underline text-left font-bold"
                                      title={`Original Voucher: ${e.voucherNumber || '—'}`}
                                    >
                                      {formatSmallVoucherCode(e.voucherNumber)}
                                    </button>
                                  </td>
                                </>
                              )}

                              {/* Exact Scheme per line item (replaces generic Type column) */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                  {schemeDisplayLabel !== '—' ? (
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        padding: '2px 7px',
                                        borderRadius: '4px',
                                        fontSize: '10.5px',
                                        fontWeight: 700,
                                        whiteSpace: 'nowrap',
                                        backgroundColor:
                                          e.entryType?.includes('REVERSAL') || e.isReversed
                                            ? '#fef2f2'
                                            : e.entryType?.includes('RETURN')
                                            ? '#fef3c7'
                                            : hasExactScheme
                                            ? '#eff6ff'
                                            : isPaymentRow
                                            ? '#ecfdf5'
                                            : '#f1f5f9',
                                        color:
                                          e.entryType?.includes('REVERSAL') || e.isReversed
                                            ? '#b91c1c'
                                            : e.entryType?.includes('RETURN')
                                            ? '#b45309'
                                            : hasExactScheme
                                            ? '#1d4ed8'
                                            : isPaymentRow
                                            ? '#047857'
                                            : '#475569',
                                        border:
                                          hasExactScheme && !e.entryType?.includes('RETURN') && !e.entryType?.includes('REVERSAL')
                                            ? '1px solid #bfdbfe'
                                            : undefined,
                                      }}
                                      title={
                                        hasExactScheme
                                          ? `${e.entryType?.replace(/_/g, ' ')} • Scheme: ${schemeDisplayLabel}`
                                          : e.entryType?.replace(/_/g, ' ')
                                      }
                                    >
                                      {schemeDisplayLabel}
                                    </span>
                                  ) : (
                                    <span style={{ color: '#94a3b8', fontSize: '11px' }}>—</span>
                                  )}
                                  {isFirst && (e as any).postingMode === 'HISTORICAL' && (
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        padding: '2px 5px',
                                        borderRadius: '4px',
                                        fontSize: '9px',
                                        fontWeight: 700,
                                        backgroundColor: '#ede9fe',
                                        color: '#6d28d9',
                                      }}
                                      title={(e as any).migrationRef || 'Historical financial posting'}
                                    >
                                      HIST
                                    </span>
                                  )}
                                </div>
                              </td>

                              {isFirst && (
                                <>
                                  {/* Acknowledgement Status */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      verticalAlign: 'top',
                                      textAlign: 'center',
                                      borderBottom: '1.5px solid #cbd5e1',
                                    }}
                                  >
                                    {(e.entryType === 'SALE_INVOICE' || e.entryType === 'SALES_INVOICE' || (e.salesInvoiceId && !e.entryType?.includes('RETURN') && !e.entryType?.includes('REVERSAL'))) ? (
                                      e.isAcknowledged ? (
                                        <span
                                          style={{
                                            display: 'inline-block',
                                            padding: '2px 8px',
                                            borderRadius: '4px',
                                            fontSize: '10px',
                                            fontWeight: 700,
                                            backgroundColor: '#dcfce7',
                                            color: '#15803d',
                                            border: '1px solid #86efac',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          ✓ Received
                                        </span>
                                      ) : canMarkLedgerAck && e.salesOrderId ? (
                                        <button
                                          type="button"
                                          disabled={ackingOrderId === e.salesOrderId}
                                          onClick={(ev) => handleMarkLedgerAck(ev, e.salesOrderId!)}
                                          title="Mark confirmed order as Acknowledged (Received)"
                                          style={{
                                            display: 'inline-block',
                                            padding: '3px 8px',
                                            borderRadius: '4px',
                                            fontSize: '10px',
                                            fontWeight: 700,
                                            backgroundColor: '#fef3c7',
                                            color: '#b45309',
                                            border: '1px solid #f59e0b',
                                            cursor: ackingOrderId === e.salesOrderId ? 'wait' : 'pointer',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          {ackingOrderId === e.salesOrderId ? 'Saving...' : 'Pending · Mark ✓'}
                                        </button>
                                      ) : (
                                        <span
                                          style={{
                                            display: 'inline-block',
                                            padding: '2px 8px',
                                            borderRadius: '4px',
                                            fontSize: '10px',
                                            fontWeight: 700,
                                            backgroundColor: '#fef3c7',
                                            color: '#b45309',
                                            border: '1px solid #fde68a',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          Pending
                                        </span>
                                      )
                                    ) : (
                                      <span style={{ color: '#94a3b8', fontSize: '11px' }}>—</span>
                                    )}
                                  </td>
                                </>
                              )}

                              {/* Product Name (own row per item so long wrapping names stay aligned with every column!) */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  fontWeight: 600,
                                  color: isPaymentRow ? '#047857' : '#0f172a',
                                  wordBreak: 'break-word',
                                }}
                              >
                                {stripEntityCode(it.productName)}
                              </td>

                              {/* Description (clean formatted remarks — never raw JSON!) */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  color: '#475569',
                                  fontSize: '11.5px',
                                  wordBreak: 'break-word',
                                  maxWidth: '220px',
                                }}
                              >
                                {cleanDesc}
                              </td>

                              {/* Pack Size */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  fontFamily: 'monospace',
                                  color: '#334155',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {it.packSize || '—'}
                              </td>

                              {/* CTN */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  textAlign: 'center',
                                  fontFamily: 'monospace',
                                  fontWeight: it.ctn && it.ctn !== '—' ? 700 : 400,
                                  color: it.ctn && it.ctn !== '—' ? '#0f172a' : '#94a3b8',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {it.ctn !== undefined && it.ctn !== null && it.ctn !== '—' ? Number(it.ctn).toLocaleString() : '—'}
                              </td>

                              {/* Batch */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  fontFamily: 'monospace',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  color: it.batchNumber && it.batchNumber !== '—' ? '#0284c7' : '#94a3b8',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {it.batchNumber || '—'}
                              </td>

                              {/* Quantity */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  textAlign: 'center',
                                  fontFamily: 'monospace',
                                  fontWeight: it.quantity && it.quantity !== '—' ? 700 : 400,
                                  color: it.quantity && it.quantity !== '—' ? '#0f172a' : '#94a3b8',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {it.quantity !== undefined && it.quantity !== null && it.quantity !== '—' && !isNaN(Number(it.quantity))
                                  ? Number(it.quantity).toLocaleString()
                                  : (it.quantity || '—')}
                              </td>

                              {/* Price (PKR) */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  textAlign: 'right',
                                  fontFamily: 'monospace',
                                  fontWeight: 600,
                                  color: Number(it.price) > 0 ? '#334155' : '#94a3b8',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {Number(it.price) > 0 ? Number(it.price).toLocaleString() : '—'}
                              </td>

                              {/* Discount (%) / Return Commission (%) per line item */}
                              <td
                                style={{
                                  padding: '6px 10px',
                                  verticalAlign: 'top',
                                  textAlign: 'right',
                                  fontFamily: 'monospace',
                                  whiteSpace: 'nowrap',
                                }}
                                title={
                                  isReturnCommLine
                                    ? `Return Commission: ${retCommPctNum}% (-PKR ${retCommAmtNum.toLocaleString()} deducted)`
                                    : hasPct && hasRs
                                    ? `Discount: ${discountPctNum}% (PKR ${discountRsNum.toLocaleString()})`
                                    : hasPct
                                    ? `Discount: ${discountPctNum}%`
                                    : undefined
                                }
                              >
                                {isReturnCommLine ? (
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        fontSize: '11px',
                                        fontWeight: 700,
                                        color: '#b45309',
                                        backgroundColor: '#fef3c7',
                                        border: '1px solid #fcd34d',
                                        padding: '1px 6px',
                                        borderRadius: '4px',
                                      }}
                                    >
                                      Comm. {retCommPctNum}%
                                    </span>
                                    {retCommAmtNum > 0 && (
                                      <span style={{ fontSize: '10px', fontWeight: 700, color: '#dc2626' }}>
                                        -PKR {retCommAmtNum.toLocaleString()}
                                      </span>
                                    )}
                                  </div>
                                ) : hasPct ? (
                                  <span
                                    style={{
                                      display: 'inline-block',
                                      fontSize: '11.5px',
                                      fontWeight: 700,
                                      color: '#047857',
                                      backgroundColor: '#ecfdf5',
                                      border: '1px solid #a7f3d0',
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                    }}
                                  >
                                    {discountPctNum}%
                                  </span>
                                ) : isProductLine ? (
                                  <span style={{ color: '#94a3b8', fontSize: '11px' }}>0%</span>
                                ) : (
                                  <span style={{ color: '#94a3b8', fontSize: '11px' }}>—</span>
                                )}
                              </td>

                              {isFirst && (
                                <>
                                  {/* Debit */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      textAlign: 'right',
                                      fontFamily: 'monospace',
                                      fontWeight: debitNum > 0 ? 700 : 400,
                                      color: debitNum > 0 ? '#0f172a' : '#94a3b8',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {debitNum > 0 ? debitNum.toLocaleString() : '—'}
                                  </td>

                                  {/* Credit */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      textAlign: 'right',
                                      fontFamily: 'monospace',
                                      fontWeight: creditNum > 0 ? 700 : 400,
                                      color: creditNum > 0 ? '#047857' : '#94a3b8',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                      whiteSpace: 'nowrap',
                                    }}
                                    title={creditNum > 0 ? 'Click to open source voucher (PR / Payment / Return)' : undefined}
                                  >
                                    {creditNum > 0 ? (
                                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '2px' }}>
                                        <button
                                          type="button"
                                          onClick={(ev) => {
                                            ev.stopPropagation();
                                            handleOpenSource(e);
                                          }}
                                          className="text-emerald-700 hover:text-emerald-900 hover:underline font-bold"
                                        >
                                          {creditNum.toLocaleString()}
                                        </button>
                                        {entryCommPct > 0 && entryCommAmt > 0 && (
                                          <span
                                            style={{
                                              fontSize: '10px',
                                              fontWeight: 600,
                                              color: '#b45309',
                                              lineHeight: 1.2,
                                            }}
                                            title={`Gross Return: PKR ${entryGrossBeforeComm.toLocaleString()} − ${entryCommPct}% Commission (PKR ${entryCommAmt.toLocaleString()}) = Net Credit PKR ${creditNum.toLocaleString()}`}
                                          >
                                            Gross {entryGrossBeforeComm.toLocaleString()} − {entryCommPct}% ({entryCommAmt.toLocaleString()})
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      '—'
                                    )}
                                  </td>

                                  {/* Running Balance */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      textAlign: 'right',
                                      fontFamily: 'monospace',
                                      fontWeight: 800,
                                      color: balNum > 0 ? '#0f172a' : '#047857',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    {balNum.toLocaleString()} {balNum > 0 ? 'Dr' : 'Cr'}
                                  </td>

                                  {/* Trace */}
                                  <td
                                    rowSpan={rowSpanCount}
                                    style={{
                                      padding: '8px 10px',
                                      textAlign: 'center',
                                      verticalAlign: 'top',
                                      borderBottom: '1.5px solid #cbd5e1',
                                    }}
                                  >
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        handleOpenSource(e);
                                      }}
                                      className="px-2.5 py-1 text-[11px] font-semibold bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded transition-colors"
                                    >
                                      View
                                    </button>
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 700 }}>
                  <tr>
                    <td colSpan={13} style={{ padding: '10px 12px', textAlign: 'right', color: '#475569' }}>
                      STATEMENT TOTALS:
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: '#0f172a' }}>
                      PKR {totalDebits.toLocaleString()}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>
                      PKR {totalCredits.toLocaleString()}
                    </td>
                    <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: currentBalance > 0 ? '#b91c1c' : '#047857' }}>
                      PKR {currentBalance.toLocaleString()} {currentBalance > 0 ? 'Dr' : 'Cr'}
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          {/* Footer Notes & Close */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '6px' }}>
            <div style={{ fontSize: '11px', color: '#64748b' }}>
              Official Computer-Generated Statement of Account • Validated against immutable sub-ledger entries.
            </div>
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </Modal>

      {/* Universal Source Document Drill-Down Modal */}
      <SourceDocumentDrillDownModal
        isOpen={isDrillDownOpen}
        onClose={() => setIsDrillDownOpen(false)}
        sourceType={selectedSource?.sourceType}
        sourceId={selectedSource?.sourceId}
        sourceNumber={selectedSource?.sourceNumber}
        voucherNumber={selectedSource?.voucherNumber}
        referenceId={selectedSource?.referenceId}
        companyId={activeCompany?.id}
        onUpdated={loadLedger}
      />
    </>
  );
};
