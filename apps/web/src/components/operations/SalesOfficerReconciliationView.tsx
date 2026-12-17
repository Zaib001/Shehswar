'use client';

/**
 * SHEHSWAR ONE360 — Independent Sales Officer Payment & PR Reconciliation Ledger
 *
 * Dedicated operational reconciliation ledger under Cash & Bank:
 * - Completely separate from Dealer Ledger, Sales Performance, Salary, Expenses, Credit Control & GL
 * - Overview table across all Sales Officers in the active company
 * - Individual chronological Excel-like reconciliation ledger per Sales Officer:
 *     Date | Dealer Name / Payment | PR # / Bank | PR Amount | Received Amount | Running Balance
 * - Keyboard-first Add Payment, Add PR, Opening Balance, and Row Correction modals
 *   with continuous Save & Reset workflow
 * - In-app PDF Preview, Print/Download PDF, and Excel (.xls) Export
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Button,
  Input,
  Modal,
  TableSkeleton,
  EmptyState,
  PdfViewerModal,
} from '../ui';
import { SearchableCombobox } from '../ui/SearchableCombobox';
import { DealerSearchSelect } from './DealerSearchSelect';
import {
  IconPlus,
  IconRefresh,
  IconDownload,
  IconEye,
  IconEdit,
  IconTrash,
  IconArrowLeft,
  IconFileText,
} from '../icons';
import { useToast } from '../../context/toast-context';
import { useAuth } from '../../context/auth-context';
import { useCompany } from '../../context/company-context';
import { hasPermission } from '../../lib/rbac';
import { ApiClient } from '../../lib/api-client';
import { stripEntityCode } from '../../lib/display-cleanup';
import { focusFirstValidId } from '../../lib/keyboard-nav';
import {
  generateSalesOfficerReconciliationHtml,
  exportSalesOfficerReconciliationToPdf,
  exportSalesOfficerReconciliationToExcel,
  SalesOfficerReconciliationExportData,
} from '../../lib/pdf-export';

const getTodayIso = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

const formatPKR = (n: number): string =>
  Number(n || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatDateGb = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

interface OfficerOption {
  id: string;
  name: string;
  territoryLabel: string;
  territories: string[];
  phone?: string;
}

interface OverviewRow {
  salesOfficerId: string;
  salesOfficerName: string;
  territory: string;
  openingBalance: number;
  totalPayments: number;
  totalPrs: number;
  pendingBalance: number;
  status: 'PR_PENDING' | 'FULLY_RECONCILED' | 'PAYMENT_PENDING';
  statusLabel: string;
  entriesCount: number;
}

interface LedgerRow {
  id: string;
  entryType: 'OPENING_BALANCE' | 'PAYMENT' | 'PR';
  entryDate: string;
  prIssueDate?: string | null;
  displayParty: string;
  displayRefOrBank: string;
  paymentMethod?: string | null;
  bankAccountId?: string | null;
  bankName?: string | null;
  dealerId?: string | null;
  dealerName?: string | null;
  prNumber?: string | null;
  referenceNumber?: string | null;
  prAmount: number;
  receivedAmount: number;
  runningBalance: number;
  remarks?: string | null;
  sourceType?: string;
  sourceFinancialTransactionId?: string | null;
}

interface BankOption {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  branchName?: string | null;
}

const StatusBadge: React.FC<{ status: string; label: string }> = ({ status, label }) => {
  const style: React.CSSProperties =
    status === 'PR_PENDING'
      ? { backgroundColor: '#fef3c7', color: '#b45309', border: '1px solid #fde68a' }
      : status === 'PAYMENT_PENDING'
      ? { backgroundColor: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca' }
      : { backgroundColor: '#dcfce7', color: '#047857', border: '1px solid #a7f3d0' };
  return (
    <span
      style={{
        ...style,
        display: 'inline-block',
        padding: '2px 8px',
        borderRadius: '999px',
        fontSize: '11px',
        fontWeight: 700,
        whiteSpace: 'nowrap',
      }}
    >
      {label}
    </span>
  );
};

export const SalesOfficerReconciliationView: React.FC = () => {
  const { showToast } = useToast();
  const { user } = useAuth();
  const { activeCompany } = useCompany();
  const activeCompanyId = activeCompany?.id && activeCompany.id !== 'ALL' ? activeCompany.id : undefined;

  const canEdit = hasPermission(user, 'accounting:edit');
  const canDelete = hasPermission(user, 'accounting:delete');

  // Master data (strictly company-scoped)
  const [officers, setOfficers] = useState<OfficerOption[]>([]);
  const [banks, setBanks] = useState<BankOption[]>([]);
  const [officerDealers, setOfficerDealers] = useState<any[]>([]);

  // Active view: Overview (selectedOfficerId === '') vs Individual Officer Ledger
  const [selectedOfficerId, setSelectedOfficerId] = useState<string>('');
  const [overviewRows, setOverviewRows] = useState<OverviewRow[]>([]);
  const [overviewTotals, setOverviewTotals] = useState({ totalPayments: 0, totalPrs: 0, pendingBalance: 0 });
  const [ledgerData, setLedgerData] = useState<{
    officer: { id: string; name: string; territory: string; phone?: string };
    period: { startDate?: string | null; endDate?: string | null };
    summary: {
      openingBalance: number;
      totalPayments: number;
      totalPrs: number;
      closingBalance: number;
      status: 'PR_PENDING' | 'FULLY_RECONCILED' | 'PAYMENT_PENDING';
      statusLabel: string;
    };
    entries: LedgerRow[];
  } | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // Filters
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [overviewSearch, setOverviewSearch] = useState<string>('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>('ALL');
  const [bankFilter, setBankFilter] = useState<string>('');
  const [dealerFilter, setDealerFilter] = useState<string>('');
  const [prNumberFilter, setPrNumberFilter] = useState<string>('');

  // Modals
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [isPrModalOpen, setIsPrModalOpen] = useState(false);
  const [isOpeningModalOpen, setIsOpeningModalOpen] = useState(false);
  const [isPdfPreviewOpen, setIsPdfPreviewOpen] = useState(false);
  const [pdfPreviewHtml, setPdfPreviewHtml] = useState('');

  // Row detail / correction modal
  const [selectedEntryDetail, setSelectedEntryDetail] = useState<any>(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [isEditingDetail, setIsEditingDetail] = useState(false);
  const [detailEditForm, setDetailEditForm] = useState({
    entryDate: '',
    prIssueDate: '',
    salesOfficerId: '',
    paymentMethod: 'CASH' as 'CASH' | 'BANK',
    bankName: '',
    dealerId: '',
    prNumber: '',
    referenceNumber: '',
    amount: '',
    remarks: '',
    reason: '',
  });
  const [detailEditDealers, setDetailEditDealers] = useState<any[]>([]);
  const [isSavingDetail, setIsSavingDetail] = useState(false);

  // Add Payment Form
  const [paymentForm, setPaymentForm] = useState({
    entryDate: getTodayIso(),
    salesOfficerId: '',
    paymentMethod: 'BANK' as 'CASH' | 'BANK',
    bankName: '',
    amount: '',
    referenceNumber: '',
    remarks: '',
  });
  const [isSavingPayment, setIsSavingPayment] = useState(false);
  const [isPayMethodFocused, setIsPayMethodFocused] = useState(false);
  const [isBankSuggestionsOpen, setIsBankSuggestionsOpen] = useState(false);
  const [bankSuggestionIdx, setBankSuggestionIdx] = useState(-1);

  // Add PR Form
  const [prForm, setPrForm] = useState({
    prSubmissionDate: getTodayIso(),
    prIssueDate: getTodayIso(),
    prNumber: '',
    salesOfficerId: '',
    dealerId: '',
    amount: '',
    remarks: '',
  });
  const [prModalDealers, setPrModalDealers] = useState<any[]>([]);
  const [isSavingPr, setIsSavingPr] = useState(false);

  // Opening Balance Form
  const [openingForm, setOpeningForm] = useState({
    entryDate: getTodayIso(),
    salesOfficerId: '',
    direction: 'PR_PENDING' as 'PR_PENDING' | 'PAYMENT_PENDING',
    amount: '',
    remarks: 'Opening reconciliation balance from manual Excel sheet',
  });
  const [isSavingOpening, setIsSavingOpening] = useState(false);

  const compQuery = useMemo(
    () => (activeCompanyId ? `companyId=${encodeURIComponent(activeCompanyId)}` : ''),
    [activeCompanyId],
  );

  // Load company officers & banks
  const loadMasters = useCallback(async () => {
    if (!activeCompanyId) {
      setOfficers([]);
      setBanks([]);
      return;
    }
    try {
      const [offRes, bankRes] = await Promise.all([
        ApiClient.get<any>(`/api/v1/sales-officer-reconciliation/officers?${compQuery}`),
        ApiClient.get<any>(`/api/v1/sales-officer-reconciliation/banks?${compQuery}`),
      ]);
      setOfficers(Array.isArray(offRes.data) ? offRes.data : offRes.data?.data || []);
      setBanks(Array.isArray(bankRes.data) ? bankRes.data : bankRes.data?.data || []);
    } catch {
      // ignore transient error
    }
  }, [activeCompanyId, compQuery]);

  // Load Overview
  const loadOverview = useCallback(async () => {
    if (!activeCompanyId) {
      setOverviewRows([]);
      setOverviewTotals({ totalPayments: 0, totalPrs: 0, pendingBalance: 0 });
      return;
    }
    setIsLoading(true);
    try {
      const p = new URLSearchParams();
      p.set('companyId', activeCompanyId);
      if (startDate) p.set('startDate', startDate);
      if (endDate) p.set('endDate', endDate);
      if (statusFilter && statusFilter !== 'ALL') p.set('status', statusFilter);
      if (overviewSearch.trim()) p.set('search', overviewSearch.trim());
      const res = await ApiClient.get<any>(`/api/v1/sales-officer-reconciliation/overview?${p.toString()}`);
      const data = res.data?.data || res.data || {};
      setOverviewRows(Array.isArray(data.officers) ? data.officers : []);
      setOverviewTotals(data.totals || { totalPayments: 0, totalPrs: 0, pendingBalance: 0 });
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to load reconciliation overview', type: 'error' });
    } finally {
      setIsLoading(false);
    }
  }, [activeCompanyId, startDate, endDate, statusFilter, overviewSearch, showToast]);

  // Load Individual Officer Ledger
  const loadOfficerLedger = useCallback(
    async (officerId: string) => {
      if (!activeCompanyId || !officerId) return;
      setIsLoading(true);
      try {
        const p = new URLSearchParams();
        p.set('companyId', activeCompanyId);
        if (startDate) p.set('startDate', startDate);
        if (endDate) p.set('endDate', endDate);
        if (paymentMethodFilter && paymentMethodFilter !== 'ALL') p.set('paymentMethod', paymentMethodFilter);
        if (bankFilter.trim()) p.set('bankName', bankFilter.trim());
        if (dealerFilter) p.set('dealerId', dealerFilter);
        if (prNumberFilter.trim()) p.set('prNumber', prNumberFilter.trim());

        const [ledgerRes, dlrRes] = await Promise.all([
          ApiClient.get<any>(`/api/v1/sales-officer-reconciliation/ledger/${officerId}?${p.toString()}`),
          ApiClient.get<any>(`/api/v1/sales-officer-reconciliation/officers/${officerId}/dealers?${compQuery}`).catch(() => ({ data: [] })),
        ]);
        setLedgerData(ledgerRes.data?.data || ledgerRes.data || null);
        setOfficerDealers(Array.isArray(dlrRes.data) ? dlrRes.data : dlrRes.data?.data || []);
      } catch (err: any) {
        showToast({ title: 'Error', message: err?.message || 'Failed to load officer reconciliation ledger', type: 'error' });
      } finally {
        setIsLoading(false);
      }
    },
    [activeCompanyId, compQuery, startDate, endDate, paymentMethodFilter, bankFilter, dealerFilter, prNumberFilter, showToast],
  );

  // Load dealers strictly assigned to the officer selected inside Add PR modal
  const loadPrModalDealers = useCallback(
    async (officerId: string) => {
      if (!activeCompanyId || !officerId) {
        setPrModalDealers([]);
        return;
      }
      try {
        const res = await ApiClient.get<any>(
          `/api/v1/sales-officer-reconciliation/officers/${officerId}/dealers?${compQuery}`,
        );
        setPrModalDealers(Array.isArray(res.data) ? res.data : res.data?.data || []);
      } catch {
        setPrModalDealers([]);
      }
    },
    [activeCompanyId, compQuery],
  );

  useEffect(() => {
    setSelectedOfficerId('');
    setLedgerData(null);
    loadMasters();
  }, [activeCompanyId, loadMasters]);

  useEffect(() => {
    if (selectedOfficerId) {
      loadOfficerLedger(selectedOfficerId);
    } else {
      loadOverview();
    }
  }, [selectedOfficerId, loadOfficerLedger, loadOverview]);

  const refreshActiveView = useCallback(() => {
    if (selectedOfficerId) {
      loadOfficerLedger(selectedOfficerId);
    } else {
      loadOverview();
    }
  }, [selectedOfficerId, loadOfficerLedger, loadOverview]);

  // Reliably focus first field whenever Add Payment or Add PR modal opens
  useEffect(() => {
    if (!isPaymentModalOpen) return;
    const timer = window.setTimeout(() => {
      focusFirstValidId(['recon-pay-date', 'recon-pay-officer'], false);
    }, 40);
    return () => window.clearTimeout(timer);
  }, [isPaymentModalOpen]);

  useEffect(() => {
    if (!isPrModalOpen) return;
    const timer = window.setTimeout(() => {
      focusFirstValidId(['recon-pr-sub-date', 'recon-pr-number'], false);
    }, 40);
    return () => window.clearTimeout(timer);
  }, [isPrModalOpen]);

  // Open Add Payment modal
  const openPaymentModal = () => {
    setPaymentForm({
      entryDate: getTodayIso(),
      salesOfficerId: selectedOfficerId || '',
      paymentMethod: 'BANK',
      bankName: '',
      amount: '',
      referenceNumber: '',
      remarks: '',
    });
    setIsBankSuggestionsOpen(false);
    setBankSuggestionIdx(-1);
    setIsPaymentModalOpen(true);
  };

  // Open Add PR modal
  const openPrModal = () => {
    const offId = selectedOfficerId || '';
    setPrForm({
      prSubmissionDate: getTodayIso(),
      prIssueDate: getTodayIso(),
      prNumber: '',
      salesOfficerId: offId,
      dealerId: '',
      amount: '',
      remarks: '',
    });
    if (offId) {
      loadPrModalDealers(offId);
    } else {
      setPrModalDealers([]);
    }
    setIsPrModalOpen(true);
  };

  // Open Opening Balance modal
  const openOpeningModal = () => {
    setOpeningForm({
      entryDate: getTodayIso(),
      salesOfficerId: selectedOfficerId || '',
      direction: 'PR_PENDING',
      amount: '',
      remarks: 'Opening reconciliation balance from manual Excel sheet',
    });
    setIsOpeningModalOpen(true);
  };

  // Save Payment & Reset (keeps modal open & refocuses first field for continuous keyboard entry!)
  const handleSavePayment = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSavingPayment) return;
    if (!activeCompanyId) {
      showToast({ title: 'Company Required', message: 'Please select a specific company from the top header.', type: 'warning' });
      return;
    }
    if (!paymentForm.salesOfficerId) {
      showToast({ title: 'Validation', message: 'Please select a Sales Officer.', type: 'warning' });
      focusFirstValidId(['recon-pay-officer']);
      return;
    }
    if (paymentForm.paymentMethod === 'BANK' && !paymentForm.bankName.trim()) {
      showToast({ title: 'Validation', message: 'Please enter a Bank Name.', type: 'warning' });
      focusFirstValidId(['recon-pay-bank']);
      return;
    }
    const amt = parseFloat(paymentForm.amount);
    if (isNaN(amt) || amt <= 0) {
      showToast({ title: 'Validation', message: 'Please enter a valid payment amount (> 0).', type: 'warning' });
      focusFirstValidId(['recon-pay-amount']);
      return;
    }

    const cleanBankName = paymentForm.bankName.trim();
    const matchedBankAccount =
      paymentForm.paymentMethod === 'BANK'
        ? banks.find((b) => b.bankName.trim().toLowerCase() === cleanBankName.toLowerCase())
        : undefined;

    setIsSavingPayment(true);
    try {
      await ApiClient.post('/api/v1/sales-officer-reconciliation/payments', {
        companyId: activeCompanyId,
        salesOfficerId: paymentForm.salesOfficerId,
        entryDate: `${paymentForm.entryDate}T00:00:00`,
        paymentMethod: paymentForm.paymentMethod,
        bankAccountId: matchedBankAccount ? matchedBankAccount.id : undefined,
        bankName: paymentForm.paymentMethod === 'BANK' ? cleanBankName : undefined,
        amount: amt,
        referenceNumber: paymentForm.referenceNumber.trim() || undefined,
        remarks: paymentForm.remarks.trim() || undefined,
      });

      showToast({
        title: 'Payment Recorded',
        message: `PKR ${amt.toLocaleString()} added to reconciliation ledger. Ready for next entry.`,
        type: 'success',
      });

      // Reset fields while keeping modal open & officer pre-filled
      const keptOfficer = paymentForm.salesOfficerId;
      const keptDate = paymentForm.entryDate;
      setPaymentForm({
        entryDate: keptDate,
        salesOfficerId: keptOfficer,
        paymentMethod: paymentForm.paymentMethod,
        bankName: '',
        amount: '',
        referenceNumber: '',
        remarks: '',
      });
      setIsBankSuggestionsOpen(false);
      setBankSuggestionIdx(-1);
      refreshActiveView();
      window.setTimeout(() => {
        focusFirstValidId(['recon-pay-date', 'recon-pay-officer', 'recon-pay-method'], false);
      }, 40);
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to save payment entry', type: 'error' });
    } finally {
      setIsSavingPayment(false);
    }
  };

  // Save PR & Reset (keeps modal open & refocuses PR Number for continuous keyboard entry!)
  const handleSavePr = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSavingPr) return;
    if (!activeCompanyId) {
      showToast({ title: 'Company Required', message: 'Please select a specific company from the top header.', type: 'warning' });
      return;
    }
    if (!prForm.salesOfficerId) {
      showToast({ title: 'Validation', message: 'Please select a Sales Officer.', type: 'warning' });
      focusFirstValidId(['recon-pr-officer']);
      return;
    }
    if (!prForm.prNumber.trim()) {
      showToast({ title: 'Validation', message: 'PR Number is required.', type: 'warning' });
      focusFirstValidId(['recon-pr-number']);
      return;
    }
    if (!prForm.dealerId) {
      showToast({ title: 'Validation', message: 'Please select an assigned Dealer.', type: 'warning' });
      focusFirstValidId(['recon-pr-dealer']);
      return;
    }
    const amt = parseFloat(prForm.amount);
    if (isNaN(amt) || amt <= 0) {
      showToast({ title: 'Validation', message: 'Please enter a valid PR amount (> 0).', type: 'warning' });
      focusFirstValidId(['recon-pr-amount']);
      return;
    }

    setIsSavingPr(true);
    try {
      await ApiClient.post('/api/v1/sales-officer-reconciliation/prs', {
        companyId: activeCompanyId,
        salesOfficerId: prForm.salesOfficerId,
        prSubmissionDate: `${prForm.prSubmissionDate}T00:00:00`,
        prIssueDate: `${prForm.prIssueDate || prForm.prSubmissionDate}T00:00:00`,
        prNumber: prForm.prNumber.trim(),
        dealerId: prForm.dealerId,
        amount: amt,
        remarks: prForm.remarks.trim() || undefined,
      });

      showToast({
        title: 'PR Recorded',
        message: `PR ${prForm.prNumber.trim().toUpperCase()} (PKR ${amt.toLocaleString()}) deducted from officer balance. Ready for next PR.`,
        type: 'success',
      });

      // Reset fields while keeping modal open & officer/dates ready
      setPrForm((prev) => ({
        ...prev,
        prNumber: '',
        dealerId: '',
        amount: '',
        remarks: '',
      }));
      refreshActiveView();
      window.setTimeout(() => {
        focusFirstValidId(['recon-pr-number', 'recon-pr-sub-date']);
      }, 40);
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to save PR entry', type: 'error' });
    } finally {
      setIsSavingPr(false);
    }
  };

  // Save Opening Balance
  const handleSaveOpeningBalance = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSavingOpening || !activeCompanyId) return;
    if (!openingForm.salesOfficerId) {
      showToast({ title: 'Validation', message: 'Please select a Sales Officer.', type: 'warning' });
      return;
    }
    const rawAmt = parseFloat(openingForm.amount);
    if (isNaN(rawAmt) || rawAmt <= 0) {
      showToast({ title: 'Validation', message: 'Please enter a positive amount.', type: 'warning' });
      return;
    }
    const signedAmt = openingForm.direction === 'PAYMENT_PENDING' ? -rawAmt : rawAmt;

    setIsSavingOpening(true);
    try {
      await ApiClient.post('/api/v1/sales-officer-reconciliation/opening-balance', {
        companyId: activeCompanyId,
        salesOfficerId: openingForm.salesOfficerId,
        entryDate: `${openingForm.entryDate}T00:00:00`,
        amount: signedAmt,
        remarks: openingForm.remarks.trim() || undefined,
      });
      showToast({
        title: 'Opening Balance Saved',
        message: `Historical opening balance (PKR ${signedAmt.toLocaleString()}) recorded with audit trail.`,
        type: 'success',
      });
      setIsOpeningModalOpen(false);
      refreshActiveView();
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to save opening balance', type: 'error' });
    } finally {
      setIsSavingOpening(false);
    }
  };

  // Sync qualifying Cash/Bank Officer Remittances
  const handleSyncRemittances = async () => {
    if (!activeCompanyId || isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await ApiClient.post<any>(
        `/api/v1/sales-officer-reconciliation/sync-remittances?${compQuery}`,
        {},
      );
      const d = res.data?.data || res.data || {};
      showToast({
        title: 'Remittance Sync Complete',
        message: `Mirrored ${d.mirrored || 0} qualifying receipt(s) (${d.skipped || 0} already recorded). Expenses and salaries remain excluded.`,
        type: 'success',
      });
      refreshActiveView();
    } catch (err: any) {
      showToast({ title: 'Sync Error', message: err?.message || 'Failed to sync remittances', type: 'error' });
    } finally {
      setIsSyncing(false);
    }
  };

  // Open row detail & audit modal on double-click / Enter
  const handleOpenRowDetail = async (row: LedgerRow) => {
    if (!activeCompanyId) return;
    try {
      const res = await ApiClient.get<any>(
        `/api/v1/sales-officer-reconciliation/entries/${row.id}/audit?${compQuery}`,
      );
      const detail = res.data?.data || res.data;
      setSelectedEntryDetail(detail);
      setIsEditingDetail(false);
      const amtVal =
        detail.entryType === 'PAYMENT'
          ? Number(detail.receivedAmount || 0)
          : detail.entryType === 'PR'
          ? Number(detail.prAmount || 0)
          : Number(detail.receivedAmount || 0) > 0
          ? Number(detail.receivedAmount)
          : -Number(detail.prAmount || 0);
      setDetailEditForm({
        entryDate: detail.entryDate ? new Date(detail.entryDate).toISOString().slice(0, 10) : getTodayIso(),
        prIssueDate: detail.prIssueDate ? new Date(detail.prIssueDate).toISOString().slice(0, 10) : '',
        salesOfficerId: detail.salesOfficerId || '',
        paymentMethod: (detail.paymentMethod === 'CASH' ? 'CASH' : 'BANK') as 'CASH' | 'BANK',
        bankName: detail.paymentMethod === 'BANK' ? (detail.bankName || '') : '',
        dealerId: detail.dealerId || '',
        prNumber: detail.prNumber || '',
        referenceNumber: detail.referenceNumber || '',
        amount: String(amtVal),
        remarks: detail.remarks || '',
        reason: '',
      });
      if (detail.entryType === 'PR' && detail.salesOfficerId) {
        ApiClient.get<any>(
          `/api/v1/sales-officer-reconciliation/officers/${detail.salesOfficerId}/dealers?${compQuery}`,
        )
          .then((dRes) => setDetailEditDealers(Array.isArray(dRes.data) ? dRes.data : dRes.data?.data || []))
          .catch(() => setDetailEditDealers([]));
      } else {
        setDetailEditDealers([]);
      }
      setIsDetailModalOpen(true);
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to load entry audit details', type: 'error' });
    }
  };

  const handleSaveDetailCorrection = async () => {
    if (!selectedEntryDetail || !activeCompanyId || isSavingDetail) return;
    const amt = parseFloat(detailEditForm.amount);
    if (isNaN(amt) || amt === 0) {
      showToast({ title: 'Validation', message: 'Please enter a valid amount.', type: 'warning' });
      return;
    }
    if (
      selectedEntryDetail.entryType === 'PR' &&
      detailEditForm.salesOfficerId &&
      detailEditForm.salesOfficerId !== selectedEntryDetail.salesOfficerId &&
      !detailEditForm.dealerId
    ) {
      showToast({
        title: 'Dealer Required',
        message: 'Please select a Dealer assigned to the new Sales Officer / Territory.',
        type: 'warning',
      });
      return;
    }
    setIsSavingDetail(true);
    try {
      await ApiClient.put(`/api/v1/sales-officer-reconciliation/entries/${selectedEntryDetail.id}`, {
        companyId: activeCompanyId,
        entryDate: `${detailEditForm.entryDate}T00:00:00`,
        prIssueDate: detailEditForm.prIssueDate ? `${detailEditForm.prIssueDate}T00:00:00` : undefined,
        salesOfficerId: detailEditForm.salesOfficerId || undefined,
        paymentMethod: selectedEntryDetail.entryType === 'PAYMENT' ? detailEditForm.paymentMethod : undefined,
        bankAccountId: null,
        bankName:
          selectedEntryDetail.entryType === 'PAYMENT' && detailEditForm.paymentMethod === 'BANK'
            ? detailEditForm.bankName.trim() || undefined
            : null,
        dealerId: selectedEntryDetail.entryType === 'PR' ? detailEditForm.dealerId || undefined : undefined,
        prNumber: selectedEntryDetail.entryType === 'PR' ? detailEditForm.prNumber.trim() : undefined,
        referenceNumber: selectedEntryDetail.entryType === 'PAYMENT' ? detailEditForm.referenceNumber.trim() : undefined,
        amount: amt,
        remarks: detailEditForm.remarks,
        reason: detailEditForm.reason.trim() || 'Authorized reconciliation correction',
      });
      const movedOfficer =
        detailEditForm.salesOfficerId && detailEditForm.salesOfficerId !== selectedEntryDetail.salesOfficerId;
      showToast({
        title: movedOfficer ? 'Entry Reassigned & Recalculated' : 'Entry Updated',
        message: movedOfficer
          ? 'Moved to the new Territory / Sales Officer and recalculated running balances for both ledgers.'
          : 'Correction saved with audit trail and running balances recalculated.',
        type: 'success',
      });
      setIsDetailModalOpen(false);
      refreshActiveView();
    } catch (err: any) {
      showToast({ title: 'Correction Failed', message: err?.message || 'Failed to update entry', type: 'error' });
    } finally {
      setIsSavingDetail(false);
    }
  };

  const handleVoidEntry = async () => {
    if (!selectedEntryDetail || !activeCompanyId) return;
    const reason = window.prompt('Enter reason for voiding this reconciliation entry:');
    if (reason === null) return;
    try {
      await ApiClient.delete(
        `/api/v1/sales-officer-reconciliation/entries/${selectedEntryDetail.id}?${compQuery}&reason=${encodeURIComponent(reason || 'Voided by admin')}`,
      );
      showToast({
        title: 'Entry Voided',
        message: 'Entry voided with audit trail and running balances recalculated.',
        type: 'success',
      });
      setIsDetailModalOpen(false);
      refreshActiveView();
    } catch (err: any) {
      showToast({ title: 'Error', message: err?.message || 'Failed to void entry', type: 'error' });
    }
  };

  // Build Export Payload
  const buildExportData = (): SalesOfficerReconciliationExportData | null => {
    if (!ledgerData) return null;
    return {
      companyName: activeCompany?.name,
      companyLogo: (activeCompany as any)?.logoUrl,
      officer: ledgerData.officer,
      period: ledgerData.period,
      summary: ledgerData.summary,
      entries: ledgerData.entries,
    };
  };

  const handleViewPdfInApp = () => {
    const payload = buildExportData();
    if (!payload) return;
    setPdfPreviewHtml(generateSalesOfficerReconciliationHtml(payload, false));
    setIsPdfPreviewOpen(true);
  };

  const handleDownloadPrintPdf = () => {
    const payload = buildExportData();
    if (!payload) return;
    exportSalesOfficerReconciliationToPdf(payload);
  };

  const handleExportExcel = () => {
    const payload = buildExportData();
    if (!payload) return;
    exportSalesOfficerReconciliationToExcel(payload);
  };

  const officerComboboxOptions = useMemo(
    () =>
      officers.map((o) => ({
        value: o.id,
        label: stripEntityCode(o.name) || o.name,
        subtext: o.territoryLabel !== 'Unassigned' ? `Territory: ${o.territoryLabel}` : undefined,
        searchTerms: `${o.name} ${o.territoryLabel}`,
      })),
    [officers],
  );

  const bankNameSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const b of banks) {
      if (b.bankName && b.bankName.trim()) set.add(b.bankName.trim());
    }
    for (const row of ledgerData?.entries || []) {
      if (row.entryType === 'PAYMENT' && row.paymentMethod === 'BANK' && row.bankName && row.bankName.trim()) {
        set.add(row.bankName.trim());
      }
    }
    return Array.from(set).sort();
  }, [banks, ledgerData]);

  const filteredBankSuggestions = useMemo(() => {
    const q = paymentForm.bankName.trim().toLowerCase();
    if (!q) return bankNameSuggestions;
    return bankNameSuggestions.filter((bn) => bn.toLowerCase().includes(q));
  }, [bankNameSuggestions, paymentForm.bankName]);

  const visibleLedgerRows = useMemo(
    () => (ledgerData?.entries || []).filter((e) => e.entryType !== 'OPENING_BALANCE'),
    [ledgerData],
  );

  if (!activeCompanyId) {
    return (
      <div style={{ padding: '24px' }}>
        <EmptyState
          title="Select an Active Company"
          description="Choose a specific company from the top header to view and reconcile Sales Officer payments and PRs."
        />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0 24px' }}>
      {/* Header Toolbar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          padding: '16px 20px',
          backgroundColor: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
            Sales Officer Payment &amp; PR Reconciliation
          </h1>
          <p style={{ margin: '3px 0 0', fontSize: '12.5px', color: '#64748b' }}>
            Independent operational reconciliation ledger • {activeCompany?.name} • Separate from Dealer Ledger, Sales, Salary &amp; Expenses
          </p>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <Button variant="primary" size="sm" onClick={openPaymentModal} style={{ backgroundColor: '#059669', borderColor: '#059669' }}>
            <IconPlus size={14} /> Add Payment
          </Button>
          <Button variant="primary" size="sm" onClick={openPrModal} style={{ backgroundColor: '#dc2626', borderColor: '#dc2626' }}>
            <IconPlus size={14} /> Add PR
          </Button>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={openOpeningModal}>
              Opening Balance
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={handleSyncRemittances} disabled={isSyncing} title="Mirror qualifying Cash/Bank Receipts marked as Sales Officer remittances">
            <IconRefresh size={14} /> {isSyncing ? 'Syncing...' : 'Sync Remittances'}
          </Button>
        </div>
      </div>

      {/* Officer Selection & Filter Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: '12px',
          alignItems: 'flex-end',
          padding: '14px 18px',
          backgroundColor: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '10px',
        }}
      >
        <div style={{ minWidth: '280px', flex: '1 1 280px' }}>
          <SearchableCombobox
            id="recon-select-officer"
            label="Select Sales Officer (Search by Name or Territory)"
            placeholder="All Sales Officers (Overview) — or search officer..."
            value={selectedOfficerId}
            options={officerComboboxOptions}
            onChange={(val) => {
              setSelectedOfficerId(val || '');
              setPaymentMethodFilter('ALL');
              setBankFilter('');
              setDealerFilter('');
              setPrNumberFilter('');
            }}
            compact={true}
          />
        </div>

        <div style={{ width: '150px' }}>
          <Input
            label="From Date"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </div>

        <div style={{ width: '150px' }}>
          <Input
            label="To Date"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </div>

        {!selectedOfficerId ? (
          <>
            <div style={{ width: '175px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                Reconciliation Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 10px',
                  borderRadius: '7px',
                  border: '1px solid #cbd5e1',
                  fontSize: '13px',
                  backgroundColor: '#fff',
                }}
              >
                <option value="ALL">All Statuses</option>
                <option value="PR_PENDING">PR Pending (+)</option>
                <option value="FULLY_RECONCILED">Fully Reconciled (0)</option>
                <option value="PAYMENT_PENDING">Payment Pending (-)</option>
              </select>
            </div>
            <div style={{ minWidth: '180px', flex: '0 1 220px' }}>
              <Input
                label="Filter Officer / Territory"
                placeholder="Type officer or territory..."
                value={overviewSearch}
                onChange={(e) => setOverviewSearch(e.target.value)}
              />
            </div>
          </>
        ) : (
          <>
            <div style={{ width: '135px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                Payment Method
              </label>
              <select
                value={paymentMethodFilter}
                onChange={(e) => setPaymentMethodFilter(e.target.value)}
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 8px',
                  borderRadius: '7px',
                  border: '1px solid #cbd5e1',
                  fontSize: '13px',
                  backgroundColor: '#fff',
                }}
              >
                <option value="ALL">All</option>
                <option value="CASH">Cash</option>
                <option value="BANK">Bank</option>
              </select>
            </div>

            <div style={{ width: '150px' }}>
              <Input
                label="Bank"
                placeholder="Filter bank..."
                value={bankFilter}
                onChange={(e) => setBankFilter(e.target.value)}
              />
            </div>

            <div style={{ width: '180px' }}>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                Dealer
              </label>
              <select
                value={dealerFilter}
                onChange={(e) => setDealerFilter(e.target.value)}
                style={{
                  width: '100%',
                  height: '38px',
                  padding: '0 8px',
                  borderRadius: '7px',
                  border: '1px solid #cbd5e1',
                  fontSize: '13px',
                  backgroundColor: '#fff',
                }}
              >
                <option value="">All Dealers</option>
                {officerDealers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {stripEntityCode(d.name) || d.name}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ width: '140px' }}>
              <Input
                label="PR Number"
                placeholder="Search PR #..."
                value={prNumberFilter}
                onChange={(e) => setPrNumberFilter(e.target.value)}
              />
            </div>
          </>
        )}

        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setStartDate('');
            setEndDate('');
            setStatusFilter('ALL');
            setOverviewSearch('');
            setPaymentMethodFilter('ALL');
            setBankFilter('');
            setDealerFilter('');
            setPrNumberFilter('');
          }}
          style={{ height: '38px' }}
        >
          Reset
        </Button>
      </div>

      {/* MODE A: SALES OFFICER OVERVIEW TABLE */}
      {!selectedOfficerId ? (
        <div
          style={{
            backgroundColor: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '12px 18px',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: '#f8fafc',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '14px', color: '#0f172a' }}>
              Sales Officers Reconciliation Overview ({overviewRows.length})
            </div>
            <div style={{ fontSize: '12px', color: '#64748b' }}>
              Click any officer to open their independent Payment &amp; PR Reconciliation Ledger
            </div>
          </div>

          {isLoading ? (
            <div style={{ padding: '20px' }}>
              <TableSkeleton rows={6} columns={7} />
            </div>
          ) : overviewRows.length === 0 ? (
            <div style={{ padding: '36px' }}>
              <EmptyState
                title="No Sales Officers Found"
                description="No active Sales Officers match your filters in this company."
              />
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>
                  <tr>
                    <th style={{ padding: '11px 14px', textAlign: 'left', fontWeight: 700 }}>Sales Officer</th>
                    <th style={{ padding: '11px 14px', textAlign: 'left', fontWeight: 700 }}>Territory</th>
                    <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700 }}>Total Payments</th>
                    <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700 }}>Total PRs</th>
                    <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700 }}>Pending Balance</th>
                    <th style={{ padding: '11px 14px', textAlign: 'center', fontWeight: 700 }}>Status</th>
                    <th style={{ padding: '11px 14px', textAlign: 'center', fontWeight: 700 }}>View Ledger</th>
                  </tr>
                </thead>
                <tbody>
                  {overviewRows.map((row, idx) => (
                    <tr
                      key={row.salesOfficerId}
                      onClick={() => setSelectedOfficerId(row.salesOfficerId)}
                      style={{
                        borderBottom: '1px solid #e2e8f0',
                        backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                        cursor: 'pointer',
                      }}
                      className="hover:bg-blue-50/70 transition-colors"
                    >
                      <td style={{ padding: '11px 14px', fontWeight: 700, color: '#0f172a' }}>
                        {stripEntityCode(row.salesOfficerName) || row.salesOfficerName}
                      </td>
                      <td style={{ padding: '11px 14px', color: '#475569' }}>{row.territory}</td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#047857' }}>
                        PKR {formatPKR(row.totalPayments)}
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#b91c1c' }}>
                        PKR {formatPKR(row.totalPrs)}
                      </td>
                      <td
                        style={{
                          padding: '11px 14px',
                          textAlign: 'right',
                          fontFamily: 'monospace',
                          fontWeight: 800,
                          color: row.pendingBalance > 0 ? '#b45309' : row.pendingBalance < 0 ? '#b91c1c' : '#047857',
                        }}
                      >
                        PKR {formatPKR(row.pendingBalance)}
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'center' }}>
                        <StatusBadge status={row.status} label={row.statusLabel} />
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'center' }}>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setSelectedOfficerId(row.salesOfficerId);
                          }}
                        >
                          <IconEye size={13} /> Open Ledger
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #cbd5e1', fontWeight: 800 }}>
                  <tr>
                    <td colSpan={2} style={{ padding: '11px 14px', textAlign: 'right', color: '#334155', textTransform: 'uppercase' }}>
                      GRAND TOTAL:
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>
                      PKR {formatPKR(overviewTotals.totalPayments)}
                    </td>
                    <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c' }}>
                      PKR {formatPKR(overviewTotals.totalPrs)}
                    </td>
                    <td
                      style={{
                        padding: '11px 14px',
                        textAlign: 'right',
                        fontFamily: 'monospace',
                        color: overviewTotals.pendingBalance > 0 ? '#b45309' : overviewTotals.pendingBalance < 0 ? '#b91c1c' : '#047857',
                      }}
                    >
                      PKR {formatPKR(overviewTotals.pendingBalance)}
                    </td>
                    <td colSpan={2}></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* MODE B: INDIVIDUAL SALES OFFICER RECONCILIATION LEDGER */
        <>
          {/* Officer Header & Report Actions */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '12px',
              padding: '14px 18px',
              backgroundColor: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <Button variant="outline" size="sm" onClick={() => setSelectedOfficerId('')}>
                <IconArrowLeft size={14} /> All Officers
              </Button>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
                    {ledgerData?.officer?.name || 'Sales Officer'}
                  </span>
                  {ledgerData?.summary && (
                    <StatusBadge status={ledgerData.summary.status} label={ledgerData.summary.statusLabel} />
                  )}
                </div>
                <div style={{ fontSize: '12px', color: '#64748b' }}>
                  Territory: <strong>{ledgerData?.officer?.territory || 'Unassigned'}</strong> • Double-click any row or press Enter to view details &amp; audit trail
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <Button variant="outline" size="sm" onClick={handleViewPdfInApp} disabled={!ledgerData}>
                <IconEye size={14} /> View PDF
              </Button>
              <Button variant="outline" size="sm" onClick={handleDownloadPrintPdf} disabled={!ledgerData}>
                <IconDownload size={14} /> Print / PDF
              </Button>
              <Button variant="outline" size="sm" onClick={handleExportExcel} disabled={!ledgerData}>
                <IconFileText size={14} /> Export Excel
              </Button>
            </div>
          </div>

          {/* 4-Metric Balance Strip (Opening / Payments / PRs / Closing) */}
          {ledgerData?.summary && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
              <div style={{ padding: '12px 16px', backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '10px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Opening Balance</div>
                <div style={{ fontSize: '18px', fontWeight: 800, fontFamily: 'monospace', color: '#0f172a', marginTop: '4px' }}>
                  PKR {formatPKR(ledgerData.summary.openingBalance)}
                </div>
              </div>

              <div style={{ padding: '12px 16px', backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#047857', textTransform: 'uppercase' }}>Total Payments Received</div>
                <div style={{ fontSize: '18px', fontWeight: 800, fontFamily: 'monospace', color: '#047857', marginTop: '4px' }}>
                  PKR {formatPKR(ledgerData.summary.totalPayments)}
                </div>
              </div>

              <div style={{ padding: '12px 16px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#b91c1c', textTransform: 'uppercase' }}>Total PRs Submitted</div>
                <div style={{ fontSize: '18px', fontWeight: 800, fontFamily: 'monospace', color: '#b91c1c', marginTop: '4px' }}>
                  PKR {formatPKR(ledgerData.summary.totalPrs)}
                </div>
              </div>

              <div
                style={{
                  padding: '12px 16px',
                  backgroundColor:
                    ledgerData.summary.status === 'PR_PENDING'
                      ? '#fffbeb'
                      : ledgerData.summary.status === 'PAYMENT_PENDING'
                      ? '#fef2f2'
                      : '#ecfdf5',
                  border: `1.5px solid ${
                    ledgerData.summary.status === 'PR_PENDING'
                      ? '#f59e0b'
                      : ledgerData.summary.status === 'PAYMENT_PENDING'
                      ? '#ef4444'
                      : '#10b981'
                  }`,
                  borderRadius: '10px',
                }}
              >
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#334155', textTransform: 'uppercase' }}>
                  Closing Balance ({ledgerData.summary.statusLabel})
                </div>
                <div
                  style={{
                    fontSize: '18px',
                    fontWeight: 900,
                    fontFamily: 'monospace',
                    color:
                      ledgerData.summary.closingBalance > 0
                        ? '#b45309'
                        : ledgerData.summary.closingBalance < 0
                        ? '#b91c1c'
                        : '#047857',
                    marginTop: '4px',
                  }}
                >
                  PKR {formatPKR(ledgerData.summary.closingBalance)}
                </div>
              </div>
            </div>
          )}

          {/* Simple Excel-like 6-Column Reconciliation Table */}
          <div
            style={{
              backgroundColor: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              overflow: 'hidden',
            }}
          >
            {isLoading ? (
              <div style={{ padding: '20px' }}>
                <TableSkeleton rows={6} columns={6} />
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead style={{ backgroundColor: '#1e293b', color: '#f8fafc' }}>
                    <tr>
                      <th style={{ padding: '11px 14px', textAlign: 'left', fontWeight: 700, width: '125px' }}>Date</th>
                      <th style={{ padding: '11px 14px', textAlign: 'left', fontWeight: 700 }}>Dealer Name / Payment</th>
                      <th style={{ padding: '11px 14px', textAlign: 'left', fontWeight: 700, width: '180px' }}>PR # / Bank</th>
                      <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700, width: '150px' }}>PR Amount</th>
                      <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700, width: '160px' }}>Received Amount</th>
                      <th style={{ padding: '11px 14px', textAlign: 'right', fontWeight: 700, width: '165px' }}>Running Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {/* Opening Balance Row */}
                    <tr style={{ backgroundColor: '#f1f5f9', borderBottom: '1.5px solid #cbd5e1', fontWeight: 700 }}>
                      <td style={{ padding: '10px 14px', color: '#475569' }}>
                        {startDate ? formatDateGb(startDate) : 'Opening'}
                      </td>
                      <td style={{ padding: '10px 14px', color: '#334155' }}>Opening Balance Brought Forward</td>
                      <td style={{ padding: '10px 14px', color: '#64748b' }}>—</td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#94a3b8' }}>—</td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#94a3b8' }}>—</td>
                      <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#0f172a' }}>
                        {formatPKR(ledgerData?.summary?.openingBalance || 0)}
                      </td>
                    </tr>

                    {visibleLedgerRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
                          No payments or PR entries recorded in this period. Use <strong>Add Payment</strong> or <strong>Add PR</strong> above.
                        </td>
                      </tr>
                    ) : (
                      visibleLedgerRows.map((row, idx) => (
                        <tr
                          key={row.id}
                          tabIndex={0}
                          onDoubleClick={() => handleOpenRowDetail(row)}
                          onKeyDown={(ev) => {
                            if (ev.key === 'Enter') handleOpenRowDetail(row);
                          }}
                          style={{
                            borderBottom: '1px solid #e2e8f0',
                            backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                            cursor: 'pointer',
                          }}
                          className="hover:bg-blue-50/70 focus:bg-blue-50 focus:outline-none transition-colors"
                          title="Double-click or press Enter to view details / make authorized correction"
                        >
                          <td style={{ padding: '10px 14px', color: '#334155', whiteSpace: 'nowrap' }}>
                            {formatDateGb(row.entryDate)}
                          </td>
                          <td style={{ padding: '10px 14px' }}>
                            <div
                              style={{
                                fontWeight: row.entryType === 'PAYMENT' ? 700 : 600,
                                color: row.entryType === 'PAYMENT' ? '#047857' : '#0f172a',
                              }}
                            >
                              {row.displayParty}
                              {row.sourceType === 'FINANCIAL_TRANSACTION' && (
                                <span
                                  style={{
                                    marginLeft: '6px',
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '1px 5px',
                                    borderRadius: '4px',
                                    backgroundColor: '#eff6ff',
                                    color: '#1d4ed8',
                                    border: '1px solid #bfdbfe',
                                  }}
                                >
                                  Synced Receipt
                                </span>
                              )}
                            </div>
                            {row.remarks && (
                              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                                {row.remarks}
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '10px 14px', fontFamily: 'monospace', fontWeight: 600, color: '#334155' }}>
                            {row.displayRefOrBank}
                            {row.entryType === 'PAYMENT' && row.referenceNumber && (
                              <div style={{ fontSize: '10.5px', color: '#64748b', fontWeight: 400 }}>
                                Ref: {row.referenceNumber}
                              </div>
                            )}
                          </td>
                          <td
                            style={{
                              padding: '10px 14px',
                              textAlign: 'right',
                              fontFamily: 'monospace',
                              fontWeight: row.prAmount > 0 ? 700 : 400,
                              color: row.prAmount > 0 ? '#dc2626' : '#94a3b8',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {row.prAmount > 0 ? formatPKR(row.prAmount) : '—'}
                          </td>
                          <td
                            style={{
                              padding: '10px 14px',
                              textAlign: 'right',
                              fontFamily: 'monospace',
                              fontWeight: row.receivedAmount > 0 ? 700 : 400,
                              color: row.receivedAmount > 0 ? '#059669' : '#94a3b8',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {row.receivedAmount > 0 ? formatPKR(row.receivedAmount) : '—'}
                          </td>
                          <td
                            style={{
                              padding: '10px 14px',
                              textAlign: 'right',
                              fontFamily: 'monospace',
                              fontWeight: 800,
                              color: row.runningBalance > 0 ? '#b45309' : row.runningBalance < 0 ? '#dc2626' : '#047857',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {formatPKR(row.runningBalance)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  <tfoot style={{ backgroundColor: '#f1f5f9', borderTop: '2px solid #94a3b8', fontWeight: 800 }}>
                    <tr>
                      <td colSpan={3} style={{ padding: '11px 14px', textAlign: 'right', color: '#1e293b', textTransform: 'uppercase' }}>
                        PERIOD TOTALS &amp; CLOSING BALANCE:
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#dc2626' }}>
                        PKR {formatPKR(ledgerData?.summary?.totalPrs || 0)}
                      </td>
                      <td style={{ padding: '11px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#059669' }}>
                        PKR {formatPKR(ledgerData?.summary?.totalPayments || 0)}
                      </td>
                      <td
                        style={{
                          padding: '11px 14px',
                          textAlign: 'right',
                          fontFamily: 'monospace',
                          color:
                            (ledgerData?.summary?.closingBalance || 0) > 0
                              ? '#b45309'
                              : (ledgerData?.summary?.closingBalance || 0) < 0
                              ? '#dc2626'
                              : '#047857',
                        }}
                      >
                        PKR {formatPKR(ledgerData?.summary?.closingBalance || 0)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* ADD PAYMENT MODAL (Keyboard-first + Save & Reset without closing) */}
      <Modal
        isOpen={isPaymentModalOpen}
        onClose={() => setIsPaymentModalOpen(false)}
        title="Add Sales Officer Reconciliation Payment"
        size="md"
      >
        <form
          onSubmit={handleSavePayment}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              handleSavePayment();
            }
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0' }}
        >
          <div style={{ fontSize: '12px', color: '#047857', backgroundColor: '#ecfdf5', padding: '8px 12px', borderRadius: '8px', border: '1px solid #a7f3d0' }}>
            Independent operational reconciliation entry for <strong>{activeCompany?.name}</strong>. Does not alter Cash/Bank GL or Dealer Ledger balances.
          </div>

          {/* Row 1: Payment Date → Sales Officer (Exact Visual = DOM = Tab = Enter order) */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.35fr', gap: '12px', alignItems: 'start' }}>
            <Input
              id="recon-pay-date"
              label="Payment Date"
              type="date"
              required
              value={paymentForm.entryDate}
              onChange={(e) => setPaymentForm({ ...paymentForm, entryDate: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  focusFirstValidId(['recon-pay-officer', 'recon-pay-method']);
                }
              }}
            />

            <SearchableCombobox
              id="recon-pay-officer"
              label="Sales Officer"
              required
              openOnHover={false}
              placeholder="Search officer name or territory..."
              value={paymentForm.salesOfficerId}
              options={officerComboboxOptions}
              onChange={(val) => setPaymentForm({ ...paymentForm, salesOfficerId: val })}
              nextFocusIds={['recon-pay-method']}
            />
          </div>

          {/* Row 2: Payment Method → Bank Name (hidden & skipped when Cash is selected) */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: paymentForm.paymentMethod === 'BANK' ? '1fr 1.35fr' : '1fr',
              gap: '12px',
              alignItems: 'start',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <label
                htmlFor="recon-pay-method"
                style={{ fontSize: '12.5px', fontWeight: 600, color: '#334155', display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                Payment Method <span style={{ color: '#EF4444', fontWeight: 700 }}>*</span>
              </label>
              <select
                id="recon-pay-method"
                value={paymentForm.paymentMethod}
                onFocus={() => setIsPayMethodFocused(true)}
                onBlur={() => setIsPayMethodFocused(false)}
                onChange={(e) => {
                  const m = e.target.value as 'CASH' | 'BANK';
                  setPaymentForm({
                    ...paymentForm,
                    paymentMethod: m,
                    bankName: m === 'CASH' ? '' : paymentForm.bankName,
                  });
                  if (m === 'CASH') {
                    setIsBankSuggestionsOpen(false);
                    setBankSuggestionIdx(-1);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    focusFirstValidId([
                      paymentForm.paymentMethod === 'BANK' ? 'recon-pay-bank' : null,
                      'recon-pay-amount',
                    ]);
                  }
                }}
                style={{
                  width: '100%',
                  height: '40px',
                  padding: '0 12px',
                  borderRadius: '10px',
                  border: `1.5px solid ${isPayMethodFocused ? '#2563EB' : '#E2E8F0'}`,
                  boxShadow: isPayMethodFocused ? '0 0 0 3px rgba(37, 99, 235, 0.15)' : 'none',
                  outline: 'none',
                  fontSize: '13px',
                  fontWeight: 500,
                  color: '#0F172A',
                  backgroundColor: isPayMethodFocused ? '#FFFFFF' : '#F8FAFC',
                  transition: 'all 180ms ease',
                }}
              >
                <option value="BANK">Bank</option>
                <option value="CASH">Cash</option>
              </select>
            </div>

            {paymentForm.paymentMethod === 'BANK' && (
              <div style={{ position: 'relative' }}>
                <Input
                  id="recon-pay-bank"
                  label="Bank Name"
                  required
                  autoComplete="off"
                  placeholder="Type bank name (e.g. UBL, HBL, MCB, Meezan)"
                  value={paymentForm.bankName}
                  onFocus={() => {
                    setIsBankSuggestionsOpen(true);
                    setBankSuggestionIdx(-1);
                  }}
                  onBlur={() => {
                    setIsBankSuggestionsOpen(false);
                    setBankSuggestionIdx(-1);
                  }}
                  onChange={(e) => {
                    setPaymentForm({ ...paymentForm, bankName: e.target.value });
                    setIsBankSuggestionsOpen(true);
                    setBankSuggestionIdx(-1);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      if (filteredBankSuggestions.length > 0) {
                        e.preventDefault();
                        setIsBankSuggestionsOpen(true);
                        setBankSuggestionIdx((prev) =>
                          prev + 1 < filteredBankSuggestions.length ? prev + 1 : 0,
                        );
                      }
                      return;
                    }
                    if (e.key === 'ArrowUp') {
                      if (filteredBankSuggestions.length > 0) {
                        e.preventDefault();
                        setIsBankSuggestionsOpen(true);
                        setBankSuggestionIdx((prev) =>
                          prev > 0 ? prev - 1 : filteredBankSuggestions.length - 1,
                        );
                      }
                      return;
                    }
                    if (e.key === 'Escape') {
                      if (isBankSuggestionsOpen && filteredBankSuggestions.length > 0) {
                        e.preventDefault();
                        e.stopPropagation();
                        setIsBankSuggestionsOpen(false);
                        setBankSuggestionIdx(-1);
                      }
                      return;
                    }
                    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      if (
                        isBankSuggestionsOpen &&
                        bankSuggestionIdx >= 0 &&
                        filteredBankSuggestions[bankSuggestionIdx]
                      ) {
                        setPaymentForm((prev) => ({
                          ...prev,
                          bankName: filteredBankSuggestions[bankSuggestionIdx] || prev.bankName,
                        }));
                      }
                      setIsBankSuggestionsOpen(false);
                      setBankSuggestionIdx(-1);
                      focusFirstValidId(['recon-pay-amount']);
                      return;
                    }
                    if (e.key === 'Tab') {
                      if (
                        !e.shiftKey &&
                        isBankSuggestionsOpen &&
                        bankSuggestionIdx >= 0 &&
                        filteredBankSuggestions[bankSuggestionIdx]
                      ) {
                        setPaymentForm((prev) => ({
                          ...prev,
                          bankName: filteredBankSuggestions[bankSuggestionIdx] || prev.bankName,
                        }));
                      }
                      setIsBankSuggestionsOpen(false);
                      setBankSuggestionIdx(-1);
                    }
                  }}
                />
                {isBankSuggestionsOpen && filteredBankSuggestions.length > 0 && (
                  <ul
                    role="listbox"
                    onMouseDown={(e) => e.preventDefault()}
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 4px)',
                      left: 0,
                      right: 0,
                      zIndex: 10050,
                      margin: 0,
                      padding: '4px 0',
                      listStyle: 'none',
                      backgroundColor: '#FFFFFF',
                      border: '1.5px solid #CBD5E1',
                      borderRadius: '8px',
                      boxShadow: '0 10px 24px -4px rgba(15, 23, 42, 0.18)',
                      maxHeight: '190px',
                      overflowY: 'auto',
                    }}
                  >
                    {filteredBankSuggestions.map((bn, idx) => (
                      <li
                        key={bn}
                        role="option"
                        aria-selected={idx === bankSuggestionIdx}
                        onMouseEnter={() => setBankSuggestionIdx(idx)}
                        onClick={() => {
                          setPaymentForm((prev) => ({ ...prev, bankName: bn }));
                          setIsBankSuggestionsOpen(false);
                          setBankSuggestionIdx(-1);
                          focusFirstValidId(['recon-pay-amount']);
                        }}
                        style={{
                          padding: '7px 12px',
                          fontSize: '13px',
                          fontWeight: idx === bankSuggestionIdx ? 600 : 500,
                          color: idx === bankSuggestionIdx ? '#1D4ED8' : '#0F172A',
                          backgroundColor: idx === bankSuggestionIdx ? 'rgba(37, 99, 235, 0.08)' : 'transparent',
                          cursor: 'pointer',
                        }}
                      >
                        {bn}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              id="recon-pay-amount"
              label="Received Amount (PKR)"
              type="number"
              min="0.01"
              step="any"
              required
              placeholder="e.g. 500000"
              value={paymentForm.amount}
              onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  focusFirstValidId(['recon-pay-ref', 'recon-pay-remarks']);
                }
              }}
            />

            <Input
              id="recon-pay-ref"
              label="Reference Number (Optional)"
              placeholder="Slip / Deposit / Cheque #"
              value={paymentForm.referenceNumber}
              onChange={(e) => setPaymentForm({ ...paymentForm, referenceNumber: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  focusFirstValidId(['recon-pay-remarks']);
                }
              }}
            />
          </div>

          <Input
            id="recon-pay-remarks"
            label="Remarks (Optional)"
            placeholder="Optional payment remarks..."
            value={paymentForm.remarks}
            onChange={(e) => setPaymentForm({ ...paymentForm, remarks: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                handleSavePayment();
              }
            }}
          />

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
            <span style={{ fontSize: '11.5px', color: '#64748b' }}>
              <strong>Tab / Enter</strong> next field • <strong>Ctrl + Enter</strong> Save &amp; Reset
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button
                type="button"
                variant="outline"
                tabIndex={-1}
                data-skip-tab="true"
                onClick={() => setIsPaymentModalOpen(false)}
              >
                Close
              </Button>
              <Button
                id="recon-pay-submit"
                type="submit"
                variant="primary"
                disabled={isSavingPayment}
                style={{ backgroundColor: '#059669', borderColor: '#059669' }}
              >
                {isSavingPayment ? 'Saving...' : 'Save Payment'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* ADD PR MODAL (Keyboard-first + Dealer strictly scoped to officer + Save & Reset) */}
      <Modal
        isOpen={isPrModalOpen}
        onClose={() => setIsPrModalOpen(false)}
        title="Add Sales Officer Reconciliation PR"
        size="md"
      >
        <form
          onSubmit={handleSavePr}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              handleSavePr();
            }
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0' }}
        >
          <div style={{ fontSize: '12px', color: '#b91c1c', backgroundColor: '#fef2f2', padding: '8px 12px', borderRadius: '8px', border: '1px solid #fecaca' }}>
            Deducts PR amount from the Sales Officer&apos;s reconciliation balance. Does not repost official financial PRs or duplicate Dealer Ledger credits.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              id="recon-pr-sub-date"
              label="PR Submission Date *"
              type="date"
              required
              value={prForm.prSubmissionDate}
              onChange={(e) => setPrForm({ ...prForm, prSubmissionDate: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId(['recon-pr-issue-date']);
                }
              }}
            />
            <Input
              id="recon-pr-issue-date"
              label="PR Issue Date *"
              type="date"
              required
              value={prForm.prIssueDate}
              onChange={(e) => setPrForm({ ...prForm, prIssueDate: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId(['recon-pr-number']);
                }
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              id="recon-pr-number"
              label="PR Number *"
              required
              placeholder="e.g. PR-1024"
              value={prForm.prNumber}
              onChange={(e) => setPrForm({ ...prForm, prNumber: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId([prForm.salesOfficerId ? 'recon-pr-dealer' : 'recon-pr-officer']);
                }
              }}
            />

            <SearchableCombobox
              id="recon-pr-officer"
              label="Sales Officer"
              required
              openOnHover={false}
              placeholder="Search officer..."
              value={prForm.salesOfficerId}
              options={officerComboboxOptions}
              onChange={(val) => {
                setPrForm({ ...prForm, salesOfficerId: val, dealerId: '' });
                loadPrModalDealers(val);
              }}
              nextFocusId="recon-pr-dealer"
            />
          </div>

          <DealerSearchSelect
            id="recon-pr-dealer"
            label="Dealer (Assigned to Selected Sales Officer) *"
            required
            dealers={prModalDealers}
            value={prForm.dealerId}
            disabled={!prForm.salesOfficerId}
            placeholder={
              !prForm.salesOfficerId
                ? 'Select Sales Officer first...'
                : prModalDealers.length === 0
                ? 'No dealers assigned to this officer'
                : 'Search assigned dealer by name, territory, or shop...'
            }
            onChange={(val) => setPrForm({ ...prForm, dealerId: val })}
            nextFocusId="recon-pr-amount"
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              id="recon-pr-amount"
              label="PR Amount (PKR) *"
              type="number"
              min="0.01"
              step="any"
              required
              placeholder="e.g. 500000"
              value={prForm.amount}
              onChange={(e) => setPrForm({ ...prForm, amount: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId(['recon-pr-remarks']);
                }
              }}
            />
            <Input
              id="recon-pr-remarks"
              label="Remarks (Optional)"
              placeholder="Optional PR notes..."
              value={prForm.remarks}
              onChange={(e) => setPrForm({ ...prForm, remarks: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSavePr();
                }
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
            <span style={{ fontSize: '11.5px', color: '#64748b' }}>
              Press <strong>Ctrl + Enter</strong> to Save &amp; Reset for next PR
            </span>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button
                type="button"
                variant="outline"
                tabIndex={-1}
                data-skip-tab="true"
                onClick={() => setIsPrModalOpen(false)}
              >
                Close
              </Button>
              <Button
                id="recon-pr-submit"
                type="submit"
                variant="primary"
                disabled={isSavingPr}
                style={{ backgroundColor: '#dc2626', borderColor: '#dc2626' }}
              >
                {isSavingPr ? 'Saving...' : 'Save PR'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* OPENING BALANCE MODAL */}
      <Modal
        isOpen={isOpeningModalOpen}
        onClose={() => setIsOpeningModalOpen(false)}
        title="Set Historical Opening Balance"
        size="md"
      >
        <form onSubmit={handleSaveOpeningBalance} style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '4px 0' }}>
          <div style={{ fontSize: '12px', color: '#334155', backgroundColor: '#f8fafc', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
            Record an audited opening reconciliation balance carried forward from your manual Excel sheet.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              label="Opening Date *"
              type="date"
              required
              value={openingForm.entryDate}
              onChange={(e) => setOpeningForm({ ...openingForm, entryDate: e.target.value })}
            />
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '5px' }}>
                Balance Direction *
              </label>
              <select
                value={openingForm.direction}
                onChange={(e) => setOpeningForm({ ...openingForm, direction: e.target.value as any })}
                style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '13px', backgroundColor: '#fff' }}
              >
                <option value="PR_PENDING">Positive (+) — PR Pending</option>
                <option value="PAYMENT_PENDING">Negative (−) — Payment Pending</option>
              </select>
            </div>
          </div>

          <SearchableCombobox
            label="Sales Officer *"
            required
            placeholder="Select Sales Officer..."
            value={openingForm.salesOfficerId}
            options={officerComboboxOptions}
            onChange={(val) => setOpeningForm({ ...openingForm, salesOfficerId: val })}
          />

          <Input
            label="Opening Balance Amount (PKR) *"
            type="number"
            min="0.01"
            step="any"
            required
            placeholder="e.g. 250000"
            value={openingForm.amount}
            onChange={(e) => setOpeningForm({ ...openingForm, amount: e.target.value })}
          />

          <Input
            label="Audit Reason / Remarks *"
            required
            value={openingForm.remarks}
            onChange={(e) => setOpeningForm({ ...openingForm, remarks: e.target.value })}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
            <Button type="button" variant="outline" onClick={() => setIsOpeningModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={isSavingOpening}>
              {isSavingOpening ? 'Saving...' : 'Save Opening Balance'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* ENTRY DETAIL, AUTHORIZED CORRECTION & AUDIT TRAIL MODAL */}
      <Modal
        isOpen={isDetailModalOpen}
        onClose={() => setIsDetailModalOpen(false)}
        title={`Reconciliation Entry Details — ${selectedEntryDetail?.entryType?.replace(/_/g, ' ') || ''}`}
        size="lg"
      >
        {selectedEntryDetail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '4px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ fontSize: '13px', color: '#475569' }}>
                Officer: <strong style={{ color: '#0f172a' }}>{selectedEntryDetail.salesOfficerName}</strong> • Source:{' '}
                <strong>{selectedEntryDetail.sourceType === 'FINANCIAL_TRANSACTION' ? 'Mirrored Cash/Bank Receipt' : 'Manual Entry'}</strong>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                {canEdit && !isEditingDetail && (
                  <Button size="sm" variant="primary" onClick={() => setIsEditingDetail(true)}>
                    <IconEdit size={13} /> Edit / Correct
                  </Button>
                )}
                {canDelete && !isEditingDetail && (
                  <Button size="sm" variant="outline" onClick={handleVoidEntry} style={{ color: '#b91c1c', borderColor: '#fca5a5' }}>
                    <IconTrash size={13} /> Void Entry
                  </Button>
                )}
              </div>
            </div>

            {isEditingDetail ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '14px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <Input
                    label="Date *"
                    type="date"
                    value={detailEditForm.entryDate}
                    onChange={(e) => setDetailEditForm({ ...detailEditForm, entryDate: e.target.value })}
                  />
                  <Input
                    label="Amount (PKR) *"
                    type="number"
                    step="any"
                    value={detailEditForm.amount}
                    onChange={(e) => setDetailEditForm({ ...detailEditForm, amount: e.target.value })}
                  />
                </div>

                {selectedEntryDetail.entryType === 'PAYMENT' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, marginBottom: '5px' }}>Payment Method</label>
                      <select
                        value={detailEditForm.paymentMethod}
                        onChange={(e) => setDetailEditForm({ ...detailEditForm, paymentMethod: e.target.value as any })}
                        style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#fff' }}
                      >
                        <option value="BANK">Bank</option>
                        <option value="CASH">Cash</option>
                      </select>
                    </div>
                    {detailEditForm.paymentMethod === 'BANK' && (
                      <>
                        <Input
                          label="Bank Name"
                          required
                          list="recon-bank-name-suggestions"
                          placeholder="e.g. UBL, HBL, MCB"
                          value={detailEditForm.bankName}
                          onChange={(e) => setDetailEditForm({ ...detailEditForm, bankName: e.target.value })}
                        />
                        <datalist id="recon-bank-name-suggestions">
                          {bankNameSuggestions.map((bn) => (
                            <option key={bn} value={bn} />
                          ))}
                        </datalist>
                      </>
                    )}
                    <Input
                      label="Reference Number"
                      value={detailEditForm.referenceNumber}
                      onChange={(e) => setDetailEditForm({ ...detailEditForm, referenceNumber: e.target.value })}
                    />
                  </div>
                )}

                {selectedEntryDetail.entryType !== 'OPENING_BALANCE' && (
                  <SearchableCombobox
                    id="recon-edit-officer"
                    label="Sales Officer / Territory (Change Territory 1 → 2)"
                    required
                    openOnHover={false}
                    placeholder="Search officer or territory..."
                    value={detailEditForm.salesOfficerId}
                    options={officerComboboxOptions}
                    onChange={(newOffId) => {
                      setDetailEditForm((prev) => ({
                        ...prev,
                        salesOfficerId: newOffId,
                        dealerId: newOffId === prev.salesOfficerId ? prev.dealerId : '',
                      }));
                      if (selectedEntryDetail.entryType === 'PR' && newOffId) {
                        ApiClient.get<any>(
                          `/api/v1/sales-officer-reconciliation/officers/${newOffId}/dealers?${compQuery}`,
                        )
                          .then((dRes) => setDetailEditDealers(Array.isArray(dRes.data) ? dRes.data : dRes.data?.data || []))
                          .catch(() => setDetailEditDealers([]));
                      } else {
                        setDetailEditDealers([]);
                      }
                    }}
                  />
                )}

                {selectedEntryDetail.entryType === 'PR' && (
                  <>
                    <DealerSearchSelect
                      id="recon-edit-dealer"
                      label="Dealer (Assigned to Selected Sales Officer / Territory)"
                      required
                      dealers={detailEditDealers}
                      value={detailEditForm.dealerId}
                      disabled={!detailEditForm.salesOfficerId}
                      placeholder={
                        !detailEditForm.salesOfficerId
                          ? 'Select Sales Officer first...'
                          : detailEditDealers.length === 0
                          ? 'No dealers assigned to this officer'
                          : 'Search dealer in target territory...'
                      }
                      onChange={(val) => setDetailEditForm({ ...detailEditForm, dealerId: val })}
                    />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                      <Input
                        label="PR Number"
                        required
                        value={detailEditForm.prNumber}
                        onChange={(e) => setDetailEditForm({ ...detailEditForm, prNumber: e.target.value })}
                      />
                      <Input
                        label="PR Issue Date"
                        type="date"
                        value={detailEditForm.prIssueDate}
                        onChange={(e) => setDetailEditForm({ ...detailEditForm, prIssueDate: e.target.value })}
                      />
                    </div>
                  </>
                )}

                <Input
                  label="Remarks"
                  value={detailEditForm.remarks}
                  onChange={(e) => setDetailEditForm({ ...detailEditForm, remarks: e.target.value })}
                />
                <Input
                  label="Correction Audit Reason *"
                  placeholder="Why is this entry being corrected?"
                  value={detailEditForm.reason}
                  onChange={(e) => setDetailEditForm({ ...detailEditForm, reason: e.target.value })}
                />

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <Button variant="outline" size="sm" onClick={() => setIsEditingDetail(false)}>Cancel</Button>
                  <Button variant="primary" size="sm" onClick={handleSaveDetailCorrection} disabled={isSavingDetail}>
                    {isSavingDetail ? 'Saving...' : 'Save Correction & Recalculate'}
                  </Button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12.5px' }}>
                <div><div style={{ color: '#64748b', fontSize: '11px' }}>Date</div><strong>{formatDateGb(selectedEntryDetail.entryDate)}</strong></div>
                {selectedEntryDetail.prIssueDate && (
                  <div><div style={{ color: '#64748b', fontSize: '11px' }}>PR Issue Date</div><strong>{formatDateGb(selectedEntryDetail.prIssueDate)}</strong></div>
                )}
                {selectedEntryDetail.dealerName && (
                  <div><div style={{ color: '#64748b', fontSize: '11px' }}>Dealer</div><strong>{selectedEntryDetail.dealerName}</strong></div>
                )}
                {selectedEntryDetail.prNumber && (
                  <div><div style={{ color: '#64748b', fontSize: '11px' }}>PR Number</div><strong style={{ fontFamily: 'monospace' }}>{selectedEntryDetail.prNumber}</strong></div>
                )}
                {selectedEntryDetail.paymentMethod && (
                  <div><div style={{ color: '#64748b', fontSize: '11px' }}>Method / Bank</div><strong>{selectedEntryDetail.bankName || selectedEntryDetail.paymentMethod}</strong></div>
                )}
                {selectedEntryDetail.referenceNumber && (
                  <div><div style={{ color: '#64748b', fontSize: '11px' }}>Reference #</div><strong style={{ fontFamily: 'monospace' }}>{selectedEntryDetail.referenceNumber}</strong></div>
                )}
                <div><div style={{ color: '#64748b', fontSize: '11px' }}>Received Amount</div><strong style={{ color: '#047857', fontFamily: 'monospace' }}>PKR {formatPKR(selectedEntryDetail.receivedAmount)}</strong></div>
                <div><div style={{ color: '#64748b', fontSize: '11px' }}>PR Amount</div><strong style={{ color: '#b91c1c', fontFamily: 'monospace' }}>PKR {formatPKR(selectedEntryDetail.prAmount)}</strong></div>
                <div><div style={{ color: '#64748b', fontSize: '11px' }}>Running Balance</div><strong style={{ fontFamily: 'monospace' }}>PKR {formatPKR(selectedEntryDetail.runningBalance)}</strong></div>
                {selectedEntryDetail.remarks && (
                  <div style={{ gridColumn: '1 / -1' }}><div style={{ color: '#64748b', fontSize: '11px' }}>Remarks</div><span>{selectedEntryDetail.remarks}</span></div>
                )}
              </div>
            )}

            {/* Audit Trail */}
            <div>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '6px', textTransform: 'uppercase' }}>
                Audit History ({selectedEntryDetail.audits?.length || 0})
              </div>
              <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                {(selectedEntryDetail.audits || []).length === 0 ? (
                  <div style={{ padding: '12px', fontSize: '12px', color: '#94a3b8' }}>No audit records.</div>
                ) : (
                  (selectedEntryDetail.audits || []).map((a: any) => (
                    <div key={a.id} style={{ padding: '8px 12px', borderBottom: '1px solid #f1f5f9', fontSize: '12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, color: '#0f172a' }}>
                        <span>{a.action}</span>
                        <span style={{ fontWeight: 400, color: '#64748b', fontSize: '11px' }}>
                          {new Date(a.createdAt).toLocaleString()} • {a.actorName || 'System'}
                        </span>
                      </div>
                      {a.reason && <div style={{ color: '#475569', marginTop: '2px' }}>{a.reason}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* IN-APP PDF VIEWER MODAL */}
      <PdfViewerModal
        isOpen={isPdfPreviewOpen}
        onClose={() => setIsPdfPreviewOpen(false)}
        htmlContent={pdfPreviewHtml}
        title={`Sales Officer Reconciliation — ${ledgerData?.officer?.name || ''}`}
      />
    </div>
  );
};
