'use client';

/**
 * SHEHSWAR ONE360 - Provisional Receipts (PR) & Collections View
 *
 * Implements enterprise field collection management matching Sales Orders design system:
 * - ListPageTemplate canonical structure
 * - KpiCard metrics with standard SVG icon components (zero hardcoded emojis)
 * - Complete physical paper receipt parity (PR #, Receipt Date, Received From M/s, Products, Dealer splits)
 * - Authoritative Unallocated Collection Clearing (Account 103500)
 * - Multi-Dealer Allocation & Real-Time Multi-Tier Credit Release
 * - Full Auditable Journal Reversal (`PR_REVERSAL`)
 * - StatusBadge and DataTable design standards
 * - Production Modal components with complete form controls and GL debit/credit annotations
 * - Professional PDF Generation
 */
import React, { useState, useEffect, useMemo } from 'react';
import { ListPageTemplate } from '../templates';
import {
  Button,
  Input,
  Select,
  Textarea,
  Card,
  CardContent,
  StatusBadge,
  KpiCard,
  Modal,
  TableSkeleton,
  EmptyState,
  SearchableCombobox,
} from '../ui';
import {
  IconPlus,
  IconRefresh,
  IconDownload,
  IconSearch,
  IconTrash,
  IconCheck,
  IconAlertTriangle,
  IconFileText,
  IconEye,
  IconEdit,
  IconTrendingUp,
  IconFinance,
} from '../icons';
import { useToast } from '../../context/toast-context';
import { useCompany } from '../../context/company-context';
import { useAuth } from '../../context/auth-context';
import { hasPermission } from '../../lib/rbac';
import { ApiClient } from '../../lib/api-client';
import { fetchAuthenticatedAttachmentUrl } from '../mobile/mobile-helpers';
import { exportProvisionalReceiptToPdf } from '../../lib/pdf-export';
import { stripEntityCode } from '../../lib/display-cleanup';
import { focusElementById, focusFirstValidId } from '../../lib/keyboard-nav';
import { DealerSearchSelect } from './DealerSearchSelect';

export const ProvisionalReceiptsView: React.FC = () => {
  const { showToast } = useToast();
  const { user } = useAuth();
  const canEditPr = hasPermission(user, 'provisional_receipt:edit') || hasPermission(user, 'accounting:edit');
  const canReversePr = hasPermission(user, 'provisional_receipt:delete');
  const notify = (message: string, type: 'success' | 'error' | 'info' | 'warning' = 'info') => {
    showToast({ title: type === 'error' ? 'Error' : type === 'success' ? 'Success' : 'Notice', message, type });
  };

  // Top header company integration
  const { activeCompany, activeCompanyId, activeCompanyName } = useCompany();

  const [prs, setPrs] = useState<any[]>([]);
  const [dashboardData, setDashboardData] = useState<any | null>(null);
  const [companies, setCompanies] = useState<any[]>([]);
  const [dealers, setDealers] = useState<any[]>([]);

  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [allocStatusFilter, setAllocStatusFilter] = useState<string>('ALL');
  const [schemeFilter, setSchemeFilter] = useState<string>('ALL');
  const [fromDateFilter, setFromDateFilter] = useState<string>('');
  const [toDateFilter, setToDateFilter] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [companySchemes, setCompanySchemes] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Effective company isolation (Active Company from Header takes priority)
  const effectiveCompanyId = useMemo(() => {
    if (activeCompanyId && activeCompanyId !== 'ALL') return activeCompanyId;
    if (selectedCompanyId && selectedCompanyId !== 'ALL') return selectedCompanyId;
    return companies[0]?.id || '';
  }, [activeCompanyId, selectedCompanyId, companies]);

  // Modals
  const [isCreatePrOpen, setIsCreatePrOpen] = useState(false);
  const [isEditPrOpen, setIsEditPrOpen] = useState(false);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isAllocateOpen, setIsAllocateOpen] = useState(false);
  const [isReverseOpen, setIsReverseOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);

  const [selectedPr, setSelectedPr] = useState<any | null>(null);
  const [prDetail, setPrDetail] = useState<any | null>(null);
  const [prAudit, setPrAudit] = useState<any[]>([]);
  const [reversalReason, setReversalReason] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  // Edit PR modal states (allows moving PR from 1 Territory / Sales Officer / Dealer to another)
  const [territories, setTerritories] = useState<any[]>([]);
  const [editPrDealers, setEditPrDealers] = useState<any[]>([]);
  const [showAllEditDealers, setShowAllEditDealers] = useState(false);
  const [editPrForm, setEditPrForm] = useState({
    id: '',
    prNumber: '',
    companyId: '',
    receiptDate: '',
    issueDate: '',
    territoryId: '',
    salesOfficerId: '',
    partyDealerId: '',
    paymentMethod: 'CASH' as 'CASH' | 'CHEQUE' | 'DD' | 'ONLINE' | 'OTHER',
    paymentReferenceNumber: '',
    bankName: '',
    branchName: '',
    schemeId: '',
    schemeName: '',
    totalAmount: '',
    remarks: '',
  });

  // Redesigned PR Workflow states
  const [salesOfficers, setSalesOfficers] = useState<any[]>([]);
  const [selectedSalesOfficer, setSelectedSalesOfficer] = useState<any | null>(null);
  const [officerDealers, setOfficerDealers] = useState<any[]>([]);
  const [selectedDealer, setSelectedDealer] = useState<any | null>(null);
  const [expenseHeads, setExpenseHeads] = useState<any[]>([]);
  const [prNumberError, setPrNumberError] = useState<string>('');
  const [isCheckingPrNumber, setIsCheckingPrNumber] = useState<boolean>(false);

  // Expense Breakdown line items
  interface PrExpenseLine {
    id: string;
    expenseHeadId: string;
    headName: string;
    subCategoryId?: string;
    subCategoryName?: string;
    expenseItemId?: string;
    itemName?: string;
    description: string;
    amount: number | '';
  }
  const [expenseLines, setExpenseLines] = useState<PrExpenseLine[]>([]);

  // Quick modals for adding Head, Sub-Category, Item inline
  const [isQuickHeadOpen, setIsQuickHeadOpen] = useState(false);
  const [quickHeadName, setQuickHeadName] = useState('');
  const [quickHeadDivision, setQuickHeadDivision] = useState<string>('SALES_EXPENSE');
  const [isSavingQuickHead, setIsSavingQuickHead] = useState(false);
  const [quickHeadRowIdx, setQuickHeadRowIdx] = useState<number | null>(null);

  const [isQuickSubCatOpen, setIsQuickSubCatOpen] = useState(false);
  const [quickSubCatHeadId, setQuickSubCatHeadId] = useState('');
  const [quickSubCatName, setQuickSubCatName] = useState('');
  const [isSavingQuickSubCat, setIsSavingQuickSubCat] = useState(false);
  const [quickSubCatRowIdx, setQuickSubCatRowIdx] = useState<number | null>(null);

  const [isQuickItemOpen, setIsQuickItemOpen] = useState(false);
  const [quickItemHeadId, setQuickItemHeadId] = useState('');
  const [quickItemSubCatId, setQuickItemSubCatId] = useState('');
  const [quickItemName, setQuickItemName] = useState('');
  const [isSavingQuickItem, setIsSavingQuickItem] = useState(false);
  const [quickItemRowIdx, setQuickItemRowIdx] = useState<number | null>(null);

  // PR Form (matches physical document & simplified workflow)
  const [prForm, setPrForm] = useState({
    companyId: '',
    prNumber: '',
    receiptDate: new Date().toISOString().split('T')[0],
    issueDate: new Date().toISOString().split('T')[0],
    receivedFrom: '',
    salesOfficerId: '',
    partyDealerId: '',
    partyCode: '',
    name: '',
    address: '',
    regionId: '',
    territoryId: '',
    paymentMethod: 'CASH',
    paymentReferenceNumber: '',
    bankName: '',
    branchName: '',
    schemeId: '',
    schemeName: '',
    totalAmount: '' as number | string,
    remarks: '',
    autoPost: true,
  });

  // Dynamic Allocation Rows in Allocate Modal
  const [allocationRows, setAllocationRows] = useState<
    Array<{
      dealerId: string;
      partyCode?: string;
      dealerName?: string;
      regionId?: string;
      territoryId?: string;
      allocatedAmount: number;
      reference?: string;
      remarks?: string;
    }>
  >([]);

  // Safe Array Extractor to handle nested API envelopes: { success: true, data: { total, data: [] } } or { data: [] } or []
  const extractArray = (res: any): any[] => {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res?.data)) return res.data;
    if (Array.isArray(res?.data?.data)) return res.data.data;
    if (Array.isArray(res?.data?.items)) return res.data.items;
    if (Array.isArray(res?.data?.dealers)) return res.data.dealers;
    if (Array.isArray(res?.items)) return res.items;
    if (Array.isArray(res?.dealers)) return res.dealers;
    return [];
  };

  // Fetch Auxiliary Master Data using ApiClient with auth headers
  const fetchAuxiliary = async (targetCompanyId?: string) => {
    try {
      const compParam = targetCompanyId && targetCompanyId !== 'ALL' ? `?companyId=${targetCompanyId}` : '';
      const [compRes, dlrRes] = await Promise.all([
        ApiClient.get<any>('/api/v1/master-data/companies?all=true').catch((err) => {
          console.error('Failed to load companies:', err);
          return [];
        }),
        ApiClient.get<any>(`/api/v1/dealers${compParam}`).catch((err) => {
          console.error('Failed to load dealers:', err);
          return [];
        }),
      ]);

      const compData = extractArray(compRes);
      let dlrData = extractArray(dlrRes);

      // If company-scoped dealers returned empty, fallback to all dealers
      if (dlrData.length === 0 && compParam) {
        try {
          const allDlrs = await ApiClient.get<any>('/api/v1/dealers').catch(() => []);
          dlrData = extractArray(allDlrs);
        } catch { }
      }

      setCompanies(compData);
      setDealers(dlrData);

      setPrForm((prev) => {
        const compId = prev.companyId || (compData.length > 0 ? compData[0].id : '');
        return { ...prev, companyId: compId };
      });
    } catch (err) {
      console.error('Error loading auxiliary master data:', err);
    }
  };

  // Fetch PR Dashboard Summary
  const fetchDashboard = async () => {
    try {
      const p = selectedCompanyId !== 'ALL' ? `?companyId=${selectedCompanyId}` : '';
      const res: any = await ApiClient.get(`/api/v1/provisional-receipts/dashboard${p}`);
      const data = res?.data || res;
      setDashboardData(data);
    } catch (err) {
      console.error('Error fetching PR dashboard:', err);
    }
  };

  // Fetch PR List
  const fetchPrs = async () => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedCompanyId !== 'ALL') params.set('companyId', selectedCompanyId);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (allocStatusFilter !== 'ALL') params.set('allocationStatus', allocStatusFilter);
      if (schemeFilter && schemeFilter !== 'ALL') params.set('schemeId', schemeFilter);
      if (fromDateFilter) params.set('fromDate', fromDateFilter);
      if (toDateFilter) params.set('toDate', toDateFilter);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());

      const res: any = await ApiClient.get(`/api/v1/provisional-receipts?${params.toString()}`);
      const data = Array.isArray(res) ? res : res?.data || res?.items || [];
      setPrs(data);
    } catch (err) {
      notify('Failed to load Provisional Receipts', 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAuxiliary();
  }, []);

  useEffect(() => {
    if (activeCompanyId && activeCompanyId !== 'ALL') {
      setSelectedCompanyId(activeCompanyId);
      loadPrAuxiliary(activeCompanyId);
    }
  }, [activeCompanyId]);

  useEffect(() => {
    fetchDashboard();
    fetchPrs();
  }, [selectedCompanyId, statusFilter, allocStatusFilter, schemeFilter, fromDateFilter, toDateFilter]);

  // Load next sequential PR number for active company
  const loadNextPrNumber = async (compId: string) => {
    if (!compId || compId === 'ALL') return;
    try {
      const res: any = await ApiClient.get(`/api/v1/provisional-receipts/next-number?companyId=${compId}`);
      const nextNum = res?.nextPrNumber || res?.data?.nextPrNumber || '';
      if (nextNum) {
        setPrForm((prev) => ({ ...prev, prNumber: nextNum }));
        setPrNumberError('');
      }
    } catch (err) {
      console.error('Failed to get next PR number:', err);
    }
  };

  // Validate PR number uniqueness within active company
  const validatePrNumber = async (num: string, compId: string) => {
    if (!num.trim() || !compId || compId === 'ALL') {
      setPrNumberError('');
      return;
    }
    setIsCheckingPrNumber(true);
    try {
      const res: any = await ApiClient.get(`/api/v1/provisional-receipts/check-number?companyId=${compId}&prNumber=${encodeURIComponent(num.trim())}`);
      const exists = res?.exists ?? res?.data?.exists ?? false;
      if (exists) {
        setPrNumberError('PR Number already exists. Please enter a different PR number.');
      } else {
        setPrNumberError('');
      }
    } catch (err) {
      console.error('Failed to check PR number uniqueness:', err);
    } finally {
      setIsCheckingPrNumber(false);
    }
  };

  // Load auxiliary data for PR creation (Sales officers, Territories & real Expense hierarchy for active company)
  const loadPrAuxiliary = async (compId: string) => {
    if (!compId || compId === 'ALL') return;
    try {
      const [officersRes, expenseHierarchyRes, territoriesRes, schemesRes]: [any, any, any, any] = await Promise.all([
        ApiClient.get(`/api/v1/provisional-receipts/sales-officers?companyId=${compId}`).catch(() => []),
        ApiClient.get(`/api/v1/provisional-receipts/expense-hierarchy?companyId=${compId}`).catch(() => []),
        ApiClient.get(`/api/v1/provisional-receipts/territories?companyId=${compId}`).catch(() => []),
        ApiClient.get(`/api/v1/pricing/schemes?companyId=${compId}`).catch(() => []),
      ]);
      const officers = extractArray(officersRes);
      const hierarchy = extractArray(expenseHierarchyRes);
      const terrs = extractArray(territoriesRes);
      const schs = extractArray(schemesRes);
      setSalesOfficers(officers);
      setExpenseHeads(hierarchy);
      setTerritories(terrs);
      setCompanySchemes(schs);
    } catch (err) {
      console.error('Failed to load PR auxiliary data:', err);
    }
  };

  // When Sales Officer changes, dynamically load only dealers assigned to that officer
  const handleOfficerChange = async (officerId: string) => {
    const officer = salesOfficers.find((o) => o.id === officerId || o.userId === officerId);
    setSelectedSalesOfficer(officer || null);
    setSelectedDealer(null);
    setPrForm((prev) => ({
      ...prev,
      salesOfficerId: officerId,
      receivedFrom: officer ? officer.name : '',
      partyDealerId: '',
      partyCode: '',
    }));

    if (!officerId) {
      setOfficerDealers([]);
      return;
    }

    const compId = effectiveCompanyId;
    try {
      const res: any = await ApiClient.get(`/api/v1/provisional-receipts/dealers-by-officer?companyId=${compId}&officerId=${officerId}`);
      const dlrs = extractArray(res);
      setOfficerDealers(dlrs);

      // If only 1 dealer is assigned, auto-select it and advance to Payment Method; otherwise focus Dealer
      if (dlrs.length === 1) {
        handleDealerChange(dlrs[0].id, dlrs);
        requestAnimationFrame(() => focusElementById('field-pr-payment-method'));
      } else if (dlrs.length > 1) {
        requestAnimationFrame(() => focusElementById('field-pr-dealer'));
      }
    } catch (err) {
      console.error('Failed to load dealers for officer:', err);
      setOfficerDealers([]);
    }
  };

  // When Dealer changes, only update selectedDealer and auto-fill hierarchy (NO auto-creation of allocation rows!)
  const handleDealerChange = (dealerId: string, currentDealers = officerDealers) => {
    const dlr = currentDealers.find((d) => d.id === dealerId);
    setSelectedDealer(dlr || null);
    setPrForm((prev) => ({
      ...prev,
      partyDealerId: dealerId,
      partyCode: dlr?.code || '',
      receivedFrom: dlr ? stripEntityCode(dlr.name) : prev.receivedFrom,
    }));
  };

  // Add Expense line to Expense Breakdown table & optionally focus its Head selector
  const handleAddExpenseLine = (autoFocusNewRow = false) => {
    const newRowIdx = expenseLines.length;
    setExpenseLines((prev) => [
      ...prev,
      {
        id: `exp-${Date.now()}-${Math.random()}`,
        expenseHeadId: '',
        headName: '',
        subCategoryId: '',
        subCategoryName: '',
        expenseItemId: '',
        itemName: '',
        description: '',
        amount: '',
      },
    ]);
    if (autoFocusNewRow) {
      requestAnimationFrame(() => {
        focusElementById(`field-pr-exp-head-${newRowIdx}`);
      });
    }
  };

  // Remove Expense line & maintain focus on adjacent row
  const handleRemoveExpenseLine = (idx: number) => {
    setExpenseLines((prev) => prev.filter((_, i) => i !== idx));
    requestAnimationFrame(() => {
      const targetIdx = Math.max(0, idx - 1);
      focusFirstValidId([`field-pr-exp-head-${targetIdx}`, 'field-pr-remarks']);
    });
  };

  // Dynamically calculate total amount from all expense lines (OTHER) or direct amount (CASH/Bank)
  const calculatedTotal = useMemo(() => {
    return expenseLines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0);
  }, [expenseLines]);

  const effectivePrTotal = useMemo(() => {
    return prForm.paymentMethod === 'OTHER' ? calculatedTotal : Number(prForm.totalAmount || 0);
  }, [prForm.paymentMethod, calculatedTotal, prForm.totalAmount]);

  // Helper to get the next logical field after Payment Method
  const getPostPaymentMethodFocusIds = (method: string): string[] => {
    if (method === 'CASH') {
      return ['field-pr-total-cash', 'field-pr-remarks', 'btn-pr-submit'];
    }
    if (['ONLINE', 'CHEQUE', 'PAY_ORDER', 'DD', 'BANK'].includes(method)) {
      return ['field-pr-ref-number', 'field-pr-bank-name', 'field-pr-branch-name', 'field-pr-total-bank', 'field-pr-remarks'];
    }
    return ['field-pr-remarks', 'field-pr-exp-head-0', 'btn-pr-submit'];
  };

  // Quick Modal: Save New Expense Head
  const handleSaveQuickHead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickHeadName.trim()) return;
    setIsSavingQuickHead(true);
    try {
      const res: any = await ApiClient.post('/api/v1/expense-management/heads', {
        companyId: effectiveCompanyId,
        name: quickHeadName.trim(),
        mainDivision: quickHeadDivision,
        description: '',
      });
      const created = res?.data || res;
      notify(`Expense Head "${quickHeadName}" created!`, 'success');
      await loadPrAuxiliary(effectiveCompanyId);
      if (quickHeadRowIdx !== null && expenseLines[quickHeadRowIdx]) {
        const cur = expenseLines[quickHeadRowIdx];
        if (cur) {
          const copy = [...expenseLines];
          copy[quickHeadRowIdx] = {
            ...cur,
            id: cur.id,
            expenseHeadId: created.id,
            headName: created.name,
            subCategoryId: '',
            subCategoryName: '',
            expenseItemId: '',
            itemName: '',
          };
          setExpenseLines(copy);
        }
      }
      setIsQuickHeadOpen(false);
      setQuickHeadName('');
    } catch (err: any) {
      notify(err?.message || 'Failed to create Expense Head', 'error');
    } finally {
      setIsSavingQuickHead(false);
    }
  };

  // Quick Modal: Save New Sub-Category
  const handleSaveQuickSubCat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickSubCatName.trim() || !quickSubCatHeadId) return;
    setIsSavingQuickSubCat(true);
    try {
      const res: any = await ApiClient.post('/api/v1/expense-management/sub-categories', {
        companyId: effectiveCompanyId,
        expenseHeadId: quickSubCatHeadId,
        name: quickSubCatName.trim(),
        description: '',
      });
      const created = res?.data || res;
      notify(`Sub-Category "${quickSubCatName}" created!`, 'success');
      await loadPrAuxiliary(effectiveCompanyId);
      if (quickSubCatRowIdx !== null && expenseLines[quickSubCatRowIdx]) {
        const cur = expenseLines[quickSubCatRowIdx];
        if (cur) {
          const copy = [...expenseLines];
          copy[quickSubCatRowIdx] = {
            ...cur,
            id: cur.id,
            subCategoryId: created.id,
            subCategoryName: created.name,
            expenseItemId: '',
            itemName: '',
          };
          setExpenseLines(copy);
        }
      }
      setIsQuickSubCatOpen(false);
      setQuickSubCatName('');
    } catch (err: any) {
      notify(err?.message || 'Failed to create Sub-Category', 'error');
    } finally {
      setIsSavingQuickSubCat(false);
    }
  };

  // Quick Modal: Save New Expense Item
  const handleSaveQuickItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickItemName.trim() || !quickItemHeadId) return;
    setIsSavingQuickItem(true);
    try {
      const res: any = await ApiClient.post('/api/v1/expense-management/items', {
        companyId: effectiveCompanyId,
        expenseHeadId: quickItemHeadId,
        subCategoryId: quickItemSubCatId || undefined,
        name: quickItemName.trim(),
        description: '',
      });
      const created = res?.data || res;
      notify(`Expense Item "${quickItemName}" created!`, 'success');
      await loadPrAuxiliary(effectiveCompanyId);
      if (quickItemRowIdx !== null && expenseLines[quickItemRowIdx]) {
        const cur = expenseLines[quickItemRowIdx];
        if (cur) {
          const copy = [...expenseLines];
          copy[quickItemRowIdx] = {
            ...cur,
            id: cur.id,
            expenseItemId: created.id,
            itemName: created.name,
          };
          setExpenseLines(copy);
        }
      }
      setIsQuickItemOpen(false);
      setQuickItemName('');
    } catch (err: any) {
      notify(err?.message || 'Failed to create Expense Item', 'error');
    } finally {
      setIsSavingQuickItem(false);
    }
  };

  // Open Create PR Modal with company pre-loaded and auto-fetched next PR number
  const handleOpenCreateModal = () => {
    const compId = effectiveCompanyId;
    loadNextPrNumber(compId);
    loadPrAuxiliary(compId);
    setSelectedSalesOfficer(null);
    setSelectedDealer(null);
    setOfficerDealers([]);
    setExpenseLines([
      {
        id: `exp-${Date.now()}`,
        expenseHeadId: '',
        headName: '',
        subCategoryId: '',
        subCategoryName: '',
        expenseItemId: '',
        itemName: '',
        description: '',
        amount: '',
      },
    ]);
    setPrNumberError('');
    setPrForm({
      companyId: compId,
      prNumber: '',
      receiptDate: new Date().toISOString().split('T')[0],
      issueDate: new Date().toISOString().split('T')[0],
      receivedFrom: '',
      salesOfficerId: '',
      partyDealerId: '',
      partyCode: '',
      name: '',
      address: '',
      regionId: '',
      territoryId: '',
      paymentMethod: 'CASH',
      paymentReferenceNumber: '',
      bankName: '',
      branchName: '',
      schemeId: '',
      schemeName: '',
      totalAmount: '',
      remarks: '',
      autoPost: true,
    });
    setIsCreatePrOpen(true);
    requestAnimationFrame(() => {
      setTimeout(() => {
        focusElementById('field-pr-number');
      }, 60);
    });
  };

  // Open PR Drill-down detail
  const handleOpenDetail = async (pr: any) => {
    setSelectedPr(pr);
    try {
      const [detailRes, auditRes]: [any, any] = await Promise.all([
        ApiClient.get(`/api/v1/provisional-receipts/${pr.id}`),
        ApiClient.get(`/api/v1/provisional-receipts/${pr.id}/audit`),
      ]);

      const detailData = detailRes?.data || detailRes;
      const auditData = Array.isArray(auditRes) ? auditRes : auditRes?.data || [];

      setPrDetail(detailData);
      setPrAudit(auditData);
      setIsDetailOpen(true);
    } catch (err) {
      notify('Failed to load PR details', 'error');
    }
  };

  // Open Allocate Modal
  const handleOpenAllocate = (pr: any) => {
    setSelectedPr(pr);
    setAllocationRows([
      {
        dealerId: '',
        allocatedAmount: Number(pr.unallocatedAmount || 0),
        remarks: 'Collection allocation',
      },
    ]);
    setIsAllocateOpen(true);
  };

  // Open Reverse Modal
  const handleOpenReverse = (pr: any) => {
    setSelectedPr(pr);
    setReversalReason('');
    setIsReverseOpen(true);
  };

  // Add Allocation Row for Modal 2 (Allocate unallocated PR)
  const handleAddAllocationRow = () => {
    setAllocationRows((prev) => [
      ...prev,
      {
        dealerId: '',
        allocatedAmount: 0,
        remarks: '',
      },
    ]);
  };

  // Remove Allocation Row
  const handleRemoveAllocationRow = (idx: number) => {
    setAllocationRows((prev) => prev.filter((_, i) => i !== idx));
  };

  // Handle Dealer Select in Allocation
  const handleDealerSelect = (idx: number, dealerId: string) => {
    const dealer = dealers.find((d) => d.id === dealerId);
    setAllocationRows((prev) => {
      const copy = [...prev];
      if (copy[idx]) {
        copy[idx] = {
          ...copy[idx],
          dealerId,
          dealerName: dealer?.name,
          partyCode: dealer?.code,
          territoryId: dealer?.territoryId,
          regionId: dealer?.territory?.zone?.regionId,
          allocatedAmount: copy[idx]?.allocatedAmount ?? 0,
        };
      }
      return copy;
    });
  };

  // Submit Create PR (Redesigned: Calculated Total, Single Dealer Header, Dynamic Expense Breakdown)
  const handleCreatePrSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isSubmitting) return;
    const effCompId = effectiveCompanyId;
    if (!effCompId) {
      notify('Active company could not be resolved. Please select a company from the top bar.', 'error');
      return;
    }

    if (!prForm.prNumber.trim()) {
      notify('Please enter a PR Number (e.g. PR-2026-0001)', 'error');
      return;
    }

    if (prNumberError) {
      notify('PR Number already exists. Please enter a different PR number.', 'error');
      return;
    }

    if (!prForm.salesOfficerId) {
      notify('Please select a Collecting / Sales Officer', 'error');
      return;
    }

    if (!prForm.partyDealerId) {
      notify('Please select a Primary Dealer / Party', 'error');
      return;
    }

    let totalAmt = 0;
    let payloadAllocations: any[] = [];

    if (prForm.paymentMethod === 'OTHER') {
      // Expense Breakdown mode
      const validLines = expenseLines.filter((l) => l.expenseHeadId && Number(l.amount) > 0);
      if (validLines.length === 0) {
        notify('Please add at least one valid expense line with an amount greater than 0', 'error');
        return;
      }

      totalAmt = validLines.reduce((sum, l) => sum + Number(l.amount || 0), 0);
      if (totalAmt <= 0) {
        notify('Total calculated PR expense amount must be greater than 0', 'error');
        return;
      }

      payloadAllocations = validLines.map((l) => ({
        type: 'EXPENSE',
        expenseHeadId: l.expenseHeadId,
        expenseSubCategoryId: l.subCategoryId || undefined,
        expenseItemId: l.expenseItemId || undefined,
        headName: l.headName || undefined,
        subCategoryName: l.subCategoryName || undefined,
        itemName: l.itemName || undefined,
        allocatedAmount: Number(l.amount),
        remarks: l.description || undefined, // Expense Line Description -> Saved in Expense Ledger
      }));
    } else {
      // Cash or Bank Mode (No Expense Breakdown)
      totalAmt = Number(prForm.totalAmount || 0);
      if (totalAmt <= 0) {
        notify(
          prForm.paymentMethod === 'CASH'
            ? 'Please enter a valid Total Cash amount greater than 0'
            : 'Please enter a valid Total Received amount greater than 0',
          'error'
        );
        return;
      }

      if (['ONLINE', 'CHEQUE', 'PAY_ORDER', 'DD', 'BANK'].includes(prForm.paymentMethod)) {
        if (!prForm.paymentReferenceNumber.trim()) {
          notify('Please enter Cheque / Reference Number', 'error');
          return;
        }
      }
      payloadAllocations = [];
    }

    setIsSubmitting(true);
    try {
      await ApiClient.post('/api/v1/provisional-receipts', {
        companyId: effCompId,
        prNumber: prForm.prNumber.trim(),
        receiptDate: prForm.receiptDate,
        issueDate: prForm.issueDate || prForm.receiptDate,
        salesOfficerId: prForm.salesOfficerId,
        receivedFrom: prForm.receivedFrom || selectedSalesOfficer?.name || selectedDealer?.name || 'Field Officer',
        partyDealerId: prForm.partyDealerId || selectedDealer?.id,
        partyCode: selectedDealer?.code || prForm.partyCode,
        totalAmount: totalAmt,
        paymentMethod: prForm.paymentMethod,
        paymentReferenceNumber: prForm.paymentReferenceNumber || undefined,
        bankName: prForm.bankName || undefined,
        branchName: prForm.branchName || undefined,
        schemeId: prForm.schemeId || undefined,
        schemeName: prForm.schemeName || undefined,
        remarks: prForm.remarks || undefined, // Main PR Description -> Saved in Dealer Ledger
        autoPost: true,
        allocations: payloadAllocations,
      });

      notify(`✓ Provisional Receipt ${prForm.prNumber.toUpperCase()} (PKR ${totalAmt.toLocaleString()}) saved and posted successfully!`, 'success');

      // RESET FORM FOR NEXT ENTRY — KEEP MODAL OPEN!
      setPrForm((prev) => ({
        ...prev,
        totalAmount: '',
        remarks: '',
        partyDealerId: '',
        partyCode: '',
        paymentReferenceNumber: '',
        bankName: '',
        branchName: '',
        // preserve salesOfficerId and date for rapid batch voucher entry
      }));
      setSelectedDealer(null);
      setExpenseLines([
        {
          id: `exp-${Date.now()}`,
          expenseHeadId: '',
          headName: '',
          subCategoryId: '',
          subCategoryName: '',
          expenseItemId: '',
          itemName: '',
          description: '',
          amount: '',
        },
      ]);

      // Auto-fetch next sequential PR number
      await loadNextPrNumber(effCompId);

      // Refresh background PR list and dashboard
      fetchDashboard();
      fetchPrs();

      // Return focus to PR Number field for rapid mouse-free continuous entry
      requestAnimationFrame(() => {
        focusElementById('field-pr-number');
      });
    } catch (err: any) {
      const errorMsg = err?.response?.data?.message || err?.message || 'Failed to save Provisional Receipt';
      notify(errorMsg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Allocate Modal
  const handleAllocateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPr) return;

    const validAllocs = allocationRows.filter((a) => a.dealerId && Number(a.allocatedAmount) > 0);
    if (validAllocs.length === 0) {
      notify('Please select at least one dealer and amount to allocate', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      await ApiClient.post(`/api/v1/provisional-receipts/${selectedPr.id}/allocate`, {
        allocations: validAllocs,
      });

      notify('PR allocated to dealers! Dealer balances updated & credit released.', 'success');
      setIsAllocateOpen(false);
      fetchDashboard();
      fetchPrs();
      if (isDetailOpen && selectedPr) {
        handleOpenDetail(selectedPr);
      }
    } catch (err: any) {
      notify(err?.message || 'Error during PR allocation', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Approve & Post pending mobile/web PR
  const handleApprovePr = async (pr: any) => {
    if (!window.confirm(`Approve and post PR ${pr.prNumber} (PKR ${Number(pr.totalAmount).toLocaleString()}) to Dealer Ledger & GL?`)) {
      return;
    }
    setIsSubmitting(true);
    try {
      await ApiClient.post(`/api/v1/provisional-receipts/${pr.id}/approve`, {});
      notify(`PR ${pr.prNumber} approved & posted! Dealer ledger updated.`, 'success');
      fetchDashboard();
      fetchPrs();
      if (isDetailOpen && prDetail?.id === pr.id) {
        handleOpenDetail(pr);
      }
    } catch (err: any) {
      notify(err?.message || 'Error approving PR', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Reject pending PR with mandatory reason
  const handleRejectPr = async (pr: any) => {
    const reason = window.prompt(`Enter rejection reason for PR ${pr.prNumber}:`);
    if (!reason || !reason.trim()) return;
    setIsSubmitting(true);
    try {
      await ApiClient.post(`/api/v1/provisional-receipts/${pr.id}/reject`, {
        rejectionReason: reason.trim(),
      });
      notify(`PR ${pr.prNumber} rejected. Sales Officer has been notified.`, 'success');
      fetchDashboard();
      fetchPrs();
      if (isDetailOpen && prDetail?.id === pr.id) {
        handleOpenDetail(pr);
      }
    } catch (err: any) {
      notify(err?.message || 'Error rejecting PR', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenAttachmentPreview = async (url?: string) => {
    if (!url) return;
    const blobUrl = await fetchAuthenticatedAttachmentUrl(url);
    if (blobUrl) {
      window.open(blobUrl, '_blank', 'noopener,noreferrer');
    } else {
      notify('Unable to load attachment file.', 'error');
    }
  };

  // Submit Reversal
  const handleReverseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPr) return;

    setIsSubmitting(true);
    try {
      await ApiClient.post(`/api/v1/provisional-receipts/${selectedPr.id}/reverse`, {
        reason: reversalReason,
      });

      notify(`PR ${selectedPr.prNumber} reversed! Dealer balances & GL restored.`, 'success');
      setIsReverseOpen(false);
      fetchDashboard();
      fetchPrs();
      if (isDetailOpen) {
        setIsDetailOpen(false);
      }
    } catch (err: any) {
      notify(err?.message || 'Error reversing PR', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Permanent Delete Modal
  const handleOpenDelete = (pr: any) => {
    setSelectedPr(pr);
    setDeleteReason('');
    setIsDeleteOpen(true);
  };

  // Permanently Delete PR Completely From Everywhere
  const handleDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPr) return;

    setIsSubmitting(true);
    try {
      await ApiClient.delete(`/api/v1/provisional-receipts/${selectedPr.id}`, {
        reason: deleteReason.trim() || 'Permanent deletion requested by authorized admin',
      });

      notify(
        `PR ${selectedPr.prNumber} permanently deleted from PRs, Dealer Ledger, Cash/Bank, GL, Reports & SO Reconciliation. All balances recalculated.`,
        'success',
      );
      setIsDeleteOpen(false);
      setSelectedPr(null);
      if (isDetailOpen) {
        setIsDetailOpen(false);
        setPrDetail(null);
      }
      fetchDashboard();
      fetchPrs();
    } catch (err: any) {
      notify(err?.message || 'Error deleting Provisional Receipt', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Edit PR Modal (move Territory 1 -> Territory 2, change Sales Officer, Dealer, Date, Amount, etc.)
  const handleOpenEditPr = async (pr: any) => {
    const compId = pr.companyId || effectiveCompanyId;
    const toDateStr = (d?: string) => {
      if (!d) return new Date().toISOString().split('T')[0] || '';
      const dt = new Date(d);
      return isNaN(dt.getTime()) ? '' : dt.toISOString().split('T')[0] || '';
    };

    const currentDealerId = pr.partyDealerId || pr.dealer?.id || pr.allocations?.[0]?.dealerId || '';
    const currentTerritoryId = pr.territoryId || pr.territory?.id || pr.dealer?.territoryId || '';
    const currentOfficerId = pr.salesOfficerId || '';

    setSelectedPr(pr);
    setShowAllEditDealers(false);
    setEditPrForm({
      id: pr.id,
      prNumber: pr.prNumber || '',
      companyId: compId,
      receiptDate: toDateStr(pr.receiptDate),
      issueDate: toDateStr(pr.issueDate || pr.receiptDate),
      territoryId: currentTerritoryId,
      salesOfficerId: currentOfficerId,
      partyDealerId: currentDealerId,
      paymentMethod: (pr.paymentMethod || 'CASH') as any,
      paymentReferenceNumber: pr.paymentReferenceNumber || '',
      bankName: pr.bankName || '',
      branchName: pr.branchName || '',
      schemeId: pr.schemeId || '',
      schemeName: pr.schemeName || '',
      totalAmount: String(Number(pr.totalAmount || 0)),
      remarks: pr.remarks || '',
    });
    setIsEditPrOpen(true);

    if (compId && compId !== 'ALL') {
      try {
        const [terrsRes, offsRes, dlrsRes]: [any, any, any] = await Promise.all([
          ApiClient.get(`/api/v1/provisional-receipts/territories?companyId=${compId}`).catch(() => []),
          ApiClient.get(`/api/v1/provisional-receipts/sales-officers?companyId=${compId}`).catch(() => []),
          ApiClient.get(`/api/v1/dealers?companyId=${compId}`).catch(() => []),
        ]);
        const terrs = extractArray(terrsRes);
        const offs = extractArray(offsRes);
        const dlrs = extractArray(dlrsRes);
        if (terrs.length > 0) setTerritories(terrs);
        if (offs.length > 0) setSalesOfficers(offs);
        setEditPrDealers(dlrs);
      } catch {
        setEditPrDealers(dealers);
      }
    } else {
      setEditPrDealers(dealers);
    }
  };

  // Filtered dealers for Edit PR modal (prioritizes selected Territory so moving Territory 1 -> Territory 2 is effortless)
  const filteredEditPrDealers = useMemo(() => {
    const base = editPrDealers.length > 0 ? editPrDealers : dealers;
    if (showAllEditDealers || !editPrForm.territoryId) return base;
    const inTerr = base.filter(
      (d) =>
        d.territoryId === editPrForm.territoryId ||
        d.territory?.id === editPrForm.territoryId ||
        d.id === editPrForm.partyDealerId,
    );
    return inTerr.length > 0 ? inTerr : base;
  }, [editPrDealers, dealers, showAllEditDealers, editPrForm.territoryId, editPrForm.partyDealerId]);

  const handleEditPrSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPrForm.id || isSubmitting) return;
    const amt = parseFloat(editPrForm.totalAmount);
    if (isNaN(amt) || amt <= 0) {
      notify('Please enter a valid Total Amount (> 0)', 'warning');
      return;
    }

    setIsSubmitting(true);
    try {
      await ApiClient.put(`/api/v1/provisional-receipts/${editPrForm.id}`, {
        receiptDate: editPrForm.receiptDate || undefined,
        issueDate: editPrForm.issueDate || undefined,
        territoryId: editPrForm.territoryId || undefined,
        salesOfficerId: editPrForm.salesOfficerId || undefined,
        partyDealerId: editPrForm.partyDealerId || undefined,
        paymentMethod: editPrForm.paymentMethod,
        paymentReferenceNumber: editPrForm.paymentReferenceNumber,
        bankName: editPrForm.bankName,
        branchName: editPrForm.branchName,
        schemeId: editPrForm.schemeId || null,
        schemeName: editPrForm.schemeName || null,
        totalAmount: amt,
        remarks: editPrForm.remarks,
      });

      notify(
        `PR ${editPrForm.prNumber} updated successfully! Territory, dealer ledger & balances synchronized.`,
        'success',
      );
      setIsEditPrOpen(false);
      fetchDashboard();
      fetchPrs();
      if (isDetailOpen && selectedPr?.id === editPrForm.id) {
        handleOpenDetail({ id: editPrForm.id });
      }
    } catch (err: any) {
      notify(err?.response?.data?.message || err?.message || 'Failed to update Provisional Receipt', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Print PDF
  const handlePrintPdf = (pr: any) => {
    try {
      exportProvisionalReceiptToPdf(pr);
      notify(`Generating official PR PDF for ${pr.prNumber}...`, 'success');
    } catch (err) {
      notify('Error generating PDF', 'error');
    }
  };

  return (
    <ListPageTemplate
      title="Provisional Receipts (PR) & Collections"
      subtitle="Controlled field staff paper collection vouchers, Account 103500 clearing, dynamic multi-dealer allocation, and automated credit limit release"
      actions={
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            variant="secondary"
            onClick={() => {
              fetchDashboard();
              fetchPrs();
            }}
          >
            <IconRefresh size={14} /> Refresh
          </Button>

          <Button
            variant="primary"
            onClick={handleOpenCreateModal}
            style={{ backgroundColor: '#f59e0b', border: 'none', color: '#fff' }}
          >
            <IconPlus size={14} /> New Provisional Receipt (PR)
          </Button>
        </div>
      }
    >
      {/* 4 Executive KPI Metrics Cards matching SalesOrdersView */}
      {dashboardData && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '16px',
            marginBottom: '24px',
          }}
        >
          <KpiCard
            title="Total PR Volume"
            value={`PKR ${dashboardData.totalAmount.toLocaleString()}`}
            subtitle={`${dashboardData.totalPr} Total Issued PRs`}
            icon={<IconFinance size={20} />}
          />
          <KpiCard
            title="Fully Allocated to Dealers"
            value={`PKR ${dashboardData.allocatedAmount.toLocaleString()}`}
            subtitle={`${dashboardData.fullyAllocated} Fully Settled PRs`}
            icon={<IconTrendingUp size={20} />}
          />
          <KpiCard
            title="Unallocated in Clearing (103500)"
            value={`PKR ${dashboardData.unallocatedAmount.toLocaleString()}`}
            subtitle={`${dashboardData.pendingAllocation + dashboardData.partiallyAllocated} PRs Pending Full Allocation`}
            icon={<IconAlertTriangle size={20} />}
          />
          <KpiCard
            title="PR Status Distribution"
            value={`${dashboardData.posted} Posted`}
            subtitle={`${dashboardData.reversed} Reversed | Double-Entry Verified`}
            icon={<IconFileText size={20} />}
          />
        </div>
      )}

      {/* Filter Toolbar matching SalesOrdersView */}
      <Card style={{ marginBottom: '20px' }}>
        <CardContent style={{ padding: '14px 18px' }}>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: '240px' }}>
              <Input
                placeholder="Search by PR Number, Received From, Party Code, Ref #..."
                startIcon={<IconSearch size={16} />}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && fetchPrs()}
              />
            </div>

            <div style={{ minWidth: '200px' }}>
              <Select
                value={selectedCompanyId}
                onChange={(e) => setSelectedCompanyId(e.target.value)}
                options={[
                  { label: 'All Group Companies', value: 'ALL' },
                  ...(Array.isArray(companies) ? companies : []).map((c) => ({
                    label: stripEntityCode(c.name),
                    value: c.id,
                    searchTerms: c.code || '',
                  })),
                ]}
              />
            </div>

            <div style={{ minWidth: '190px' }}>
              <Select
                value={allocStatusFilter}
                onChange={(e) => setAllocStatusFilter(e.target.value)}
                options={[
                  { label: 'All Allocation States', value: 'ALL' },
                  { label: 'UNALLOCATED (In Clearing)', value: 'UNALLOCATED' },
                  { label: 'PARTIALLY ALLOCATED', value: 'PARTIALLY_ALLOCATED' },
                  { label: 'FULLY ALLOCATED', value: 'FULLY_ALLOCATED' },
                ]}
              />
            </div>

            <div style={{ minWidth: '175px' }}>
              <Select
                value={schemeFilter}
                onChange={(e) => setSchemeFilter(e.target.value)}
                options={[
                  { label: 'All Schemes', value: 'ALL' },
                  { label: 'Unassigned (No Scheme)', value: 'UNASSIGNED' },
                  ...companySchemes.map((s) => ({
                    label: s.shortCode && s.name && s.shortCode !== s.name ? `${s.shortCode} — ${s.name}` : (s.shortCode || s.name || s.code),
                    value: s.id,
                  })),
                ]}
              />
            </div>

            <div style={{ width: '140px' }}>
              <Input
                type="date"
                value={fromDateFilter}
                onChange={(e) => setFromDateFilter(e.target.value)}
                title="From Receipt Date"
              />
            </div>

            <div style={{ width: '140px' }}>
              <Input
                type="date"
                value={toDateFilter}
                onChange={(e) => setToDateFilter(e.target.value)}
                title="To Receipt Date"
              />
            </div>

            <div style={{ minWidth: '160px' }}>
              <Select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={[
                  { label: 'All Statuses', value: 'ALL' },
                  { label: 'PENDING APPROVAL (Mobile/Field)', value: 'PENDING_APPROVAL' },
                  { label: 'POSTED', value: 'POSTED' },
                  { label: 'PENDING ALLOCATION', value: 'PENDING_ALLOCATION' },
                  { label: 'REJECTED', value: 'REJECTED' },
                  { label: 'REVERSED', value: 'REVERSED' },
                ]}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* PR Table Card */}
      <Card style={{ overflow: 'hidden' }}>
        <CardContent style={{ padding: 0 }}>
          {isLoading ? (
            <TableSkeleton rows={6} columns={10} />
          ) : prs.length === 0 ? (
            <EmptyState
              title="No Provisional Receipts Found"
              description="No field collection PR vouchers match your filters. Click below to issue a collection voucher."
              actionLabel="New Provisional Receipt (PR)"
              onAction={() => {
                setPrForm((prev) => ({
                  ...prev,
                  prNumber: `PR-${Math.floor(100000 + Math.random() * 900000)}`,
                }));
                setIsCreatePrOpen(true);
              }}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: 'var(--color-bg-secondary)', borderBottom: '1px solid var(--border-default)' }}>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>PR Number</th>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Date</th>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Received From / Staff</th>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Company</th>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Region / Territory</th>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Scheme</th>
                    <th style={{ padding: '12px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>Payment Method</th>
                    <th style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)' }}>Total (PKR)</th>
                    <th style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)' }}>Allocated (PKR)</th>
                    <th style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)' }}>Remaining (Clearing)</th>
                    <th style={{ padding: '12px 14px', textAlign: 'center', fontWeight: 600, color: 'var(--text-secondary)' }}>State</th>
                    <th style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 600, color: 'var(--text-secondary)', minWidth: '240px' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {prs.map((pr) => (
                    <tr
                      key={pr.id}
                      style={{ borderBottom: '1px solid var(--border-subtle)' }}
                      onClick={() => handleOpenDetail(pr)}
                      className="table-row-hover"
                    >
                      <td style={{ padding: '12px 14px', fontWeight: 700, fontFamily: 'monospace', color: '#d97706' }}>
                        {pr.prNumber}
                      </td>
                      <td style={{ padding: '12px 14px' }}>{new Date(pr.receiptDate).toLocaleDateString()}</td>
                      <td style={{ padding: '12px 14px' }}>
                        <div style={{ fontWeight: 600 }}>{stripEntityCode(pr.receivedFrom)}</div>
                      </td>
                      <td style={{ padding: '12px 14px' }}>{stripEntityCode(pr.company?.name) || '-'}</td>
                      <td style={{ padding: '12px 14px', fontSize: '12px' }}>
                        <div>{stripEntityCode(pr.region?.name) || '-'}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{stripEntityCode(pr.territory?.name) || '-'}</div>
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        {pr.schemeName ? (
                          <span style={{ padding: '3px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 700, background: '#eef2ff', color: '#3730a3', border: '1px solid #c7d2fe' }}>
                            {pr.schemeName}
                          </span>
                        ) : (
                          <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>Unassigned</span>
                        )}
                      </td>
                      <td style={{ padding: '12px 14px' }}>
                        <span style={{ padding: '3px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 600, background: 'rgba(2, 132, 199, 0.1)', color: '#0284c7' }}>
                          {pr.paymentMethod}
                        </span>
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 700 }}>
                        PKR {Number(pr.totalAmount).toLocaleString()}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 700, color: '#10b981' }}>
                        PKR {Number(pr.allocatedAmount).toLocaleString()}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right', fontWeight: 700, color: Number(pr.unallocatedAmount) > 0 ? '#ef4444' : 'var(--text-secondary)' }}>
                        PKR {Number(pr.unallocatedAmount).toLocaleString()}
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'center' }}>
                        <StatusBadge
                          status={pr.allocationStatus}
                          variant={
                            pr.allocationStatus === 'FULLY_ALLOCATED'
                              ? 'success'
                              : pr.allocationStatus === 'PARTIALLY_ALLOCATED'
                                ? 'warning'
                                : 'danger'
                          }
                        >
                          {pr.allocationStatus}
                        </StatusBadge>
                      </td>
                      <td style={{ padding: '12px 14px', textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleOpenDetail(pr)}
                            title="View Drill-Down & Audit Timeline"
                          >
                            <IconEye size={13} /> View
                          </Button>

                          {pr.status !== 'REVERSED' && pr.status !== 'CANCELLED' && canEditPr && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleOpenEditPr(pr)}
                              style={{ color: '#2563eb', borderColor: 'rgba(37, 99, 235, 0.35)' }}
                              title="Edit PR / Change Territory, Officer or Dealer"
                            >
                              <IconEdit size={13} /> Edit
                            </Button>
                          )}

                          {Number(pr.unallocatedAmount) > 0 && pr.status !== 'REVERSED' && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => handleOpenAllocate(pr)}
                              style={{ backgroundColor: '#10b981', border: 'none', color: '#fff' }}
                              title="Allocate to Dealers"
                            >
                              <IconTrendingUp size={13} /> Allocate
                            </Button>
                          )}

                          {(pr.status === 'PENDING_APPROVAL' || pr.status === 'PENDING_ALLOCATION') && (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => handleApprovePr(pr)}
                                disabled={isSubmitting}
                                title="Approve & Post PR to Dealer Ledger"
                              >
                                Approve & Post
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => handleRejectPr(pr)}
                                disabled={isSubmitting}
                                style={{ color: '#dc2626', borderColor: 'rgba(220,38,38,0.4)' }}
                                title="Reject PR with reason"
                              >
                                Reject
                              </Button>
                            </>
                          )}

                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handlePrintPdf(pr)}
                            title="Export Official PDF"
                          >
                            <IconDownload size={13} /> PDF
                          </Button>

                          {pr.status !== 'REVERSED' && canReversePr && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleOpenReverse(pr)}
                              style={{ color: '#d97706', borderColor: 'rgba(217, 119, 6, 0.4)' }}
                              title="Reverse PR (keeps audit record with REVERSED status)"
                            >
                              Reverse
                            </Button>
                          )}

                          {canReversePr && (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleOpenDelete(pr)}
                              style={{ color: '#dc2626', borderColor: 'rgba(220, 38, 38, 0.45)', backgroundColor: '#fef2f2' }}
                              title="Permanently Delete PR completely from everywhere (Dealer Ledger, GL, Cash/Bank, Reports & SO Reconciliation)"
                            >
                              <IconTrash size={13} /> Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* MODAL 1: REDESIGNED PROVISIONAL RECEIPT (PR) WORKFLOW */}
      <Modal
        isOpen={isCreatePrOpen}
        onClose={() => setIsCreatePrOpen(false)}
        title="Issue Provisional Receipt (PR)"
        size="xl"
      >
        <form
          onSubmit={handleCreatePrSubmit}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleCreatePrSubmit();
            }
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}
        >
          {/* Active Company Banner (Auto-Resolved from Header - Isolation Enforced) */}
          <div
            style={{
              padding: '10px 16px',
              background: 'rgba(13, 148, 136, 0.08)',
              border: '1px solid rgba(13, 148, 136, 0.25)',
              borderRadius: '8px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Active Company Context:</span>
              <span style={{ fontSize: '13px', fontWeight: 700, color: '#0d9488' }}>
                {stripEntityCode(activeCompanyName || activeCompany?.name) || 'Selected Company'}
              </span>
            </div>
            <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
              Child company isolation strictly enforced • Zero redundant selector
            </span>
          </div>

          {/* Header Info Panel */}
          <div style={{ padding: '16px', background: 'var(--color-bg-secondary)', borderRadius: '8px', border: '1px solid var(--border-subtle)' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
              <div>
                <label className="label">PR Number (Unique) *</label>
                <Input
                  id="field-pr-number"
                  required
                  autoFocus
                  placeholder="e.g. PR-2026-0001"
                  value={prForm.prNumber}
                  onChange={(e) => {
                    setPrForm({ ...prForm, prNumber: e.target.value });
                    if (prNumberError) setPrNumberError('');
                  }}
                  onBlur={(e) => validatePrNumber(e.target.value, effectiveCompanyId)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusElementById('field-pr-receipt-date');
                    }
                  }}
                  style={{
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    borderColor: prNumberError ? '#ef4444' : undefined,
                  }}
                />
                {prNumberError ? (
                  <div style={{ fontSize: '11px', color: '#ef4444', marginTop: '4px', fontWeight: 600 }}>
                    {prNumberError}
                  </div>
                ) : isCheckingPrNumber ? (
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    Checking uniqueness...
                  </div>
                ) : null}
              </div>

              <div>
                <label className="label">Receipt Date *</label>
                <Input
                  id="field-pr-receipt-date"
                  type="date"
                  required
                  value={prForm.receiptDate}
                  onChange={(e) => setPrForm({ ...prForm, receiptDate: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusElementById('field-pr-issue-date');
                    }
                  }}
                />
              </div>

              <div>
                <label className="label">PR Issue Date</label>
                <Input
                  id="field-pr-issue-date"
                  type="date"
                  value={prForm.issueDate}
                  onChange={(e) => setPrForm({ ...prForm, issueDate: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      focusElementById('field-pr-officer');
                    }
                  }}
                />
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '14px', marginTop: '14px' }}>
              <div>
                <label className="label">Collecting / Sales Officer *</label>
                <SearchableCombobox
                  id="field-pr-officer"
                  required
                  value={prForm.salesOfficerId}
                  onChange={handleOfficerChange}
                  nextFocusIds={['field-pr-dealer', 'field-pr-payment-method']}
                  placeholder="Search sales officer..."
                  options={salesOfficers.map((o) => ({
                    value: o.id,
                    label: stripEntityCode(o.name),
                    subtext: `${o.position || 'Sales Officer'}${o.dealerCount ? ` • ${o.dealerCount} Dealers` : ''}`,
                    searchTerms: `${o.code || ''} ${o.name || ''}`,
                  }))}
                />
              </div>

              <div>
                <label className="label">Dealer / Party *</label>
                <DealerSearchSelect
                  id="field-pr-dealer"
                  required
                  value={prForm.partyDealerId}
                  onChange={(val) => handleDealerChange(val)}
                  disabled={!prForm.salesOfficerId}
                  dealers={officerDealers}
                  showBalanceBadge={true}
                  nextFocusId="field-pr-scheme"
                  placeholder={
                    !prForm.salesOfficerId
                      ? 'Select Sales Officer first'
                      : officerDealers.length === 0
                        ? 'No assigned dealers found for this officer'
                        : 'Search by territory code, dealer, shop, zone...'
                  }
                />
              </div>

              <div>
                <label className="label">Commercial Scheme (Payment Allocation)</label>
                <SearchableCombobox
                  id="field-pr-scheme"
                  value={prForm.schemeId}
                  nextFocusIds={['field-pr-payment-method']}
                  placeholder="Optional — Search scheme (CA, SR, ABC, NNR...)"
                  options={[
                    { value: '', label: 'Unassigned (No Specific Scheme)', subtext: 'General dealer account payment', searchTerms: 'unassigned none general' },
                    ...companySchemes.map((s) => {
                      const lbl = s.shortCode && s.name && s.shortCode !== s.name ? `${s.shortCode} — ${s.name}` : (s.shortCode || s.name || s.code);
                      return {
                        value: s.id,
                        label: lbl,
                        subtext: `${s.status || 'ACTIVE'}${s.paymentType ? ` • ${s.paymentType}` : ''}`,
                        searchTerms: `${s.shortCode || ''} ${s.code || ''} ${s.name || ''}`,
                      };
                    }),
                  ]}
                  onChange={(val) => {
                    const matched = companySchemes.find((s) => s.id === val);
                    const lbl = matched
                      ? matched.shortCode && matched.name && matched.shortCode !== matched.name
                        ? `${matched.shortCode} — ${matched.name}`
                        : matched.shortCode || matched.name || matched.code
                      : '';
                    setPrForm((prev) => ({ ...prev, schemeId: val || '', schemeName: lbl }));
                  }}
                />
              </div>

              <div>
                <label className="label">Payment Method</label>
                <Select
                  id="field-pr-payment-method"
                  value={prForm.paymentMethod}
                  nextFocusIds={getPostPaymentMethodFocusIds(prForm.paymentMethod)}
                  onChange={(valOrEvent) => {
                    const val = valOrEvent?.target?.value ?? valOrEvent;
                    setPrForm((prev) => ({ ...prev, paymentMethod: val }));
                    // Re-resolve dynamic target after React renders method-specific fields
                    requestAnimationFrame(() => {
                      requestAnimationFrame(() => {
                        focusFirstValidId(getPostPaymentMethodFocusIds(val));
                      });
                    });
                  }}
                  options={[
                    { label: 'Cash Collection (CASH)', value: 'CASH' },
                    { label: 'Online / Bank Deposit', value: 'ONLINE' },
                    { label: 'Bank Cheque', value: 'CHEQUE' },
                    { label: 'Pay Order / Demand Draft', value: 'PAY_ORDER' },
                    { label: 'Other (Expense Breakdown / Settlement)', value: 'OTHER' },
                  ]}
                />
              </div>
            </div>

            {/* Total Cash Field — Only when payment method is Cash */}
            {prForm.paymentMethod === 'CASH' && (
              <div style={{ marginTop: '14px' }}>
                <label className="label" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                  Total Cash (PKR) *
                </label>
                <Input
                  id="field-pr-total-cash"
                  type="number"
                  step="0.01"
                  required
                  placeholder="Enter total cash received from dealer (e.g. 50,000)"
                  value={prForm.totalAmount}
                  onChange={(e) => setPrForm({ ...prForm, totalAmount: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      focusElementById('field-pr-remarks');
                    }
                  }}
                  style={{ fontWeight: 800, fontSize: '15px' }}
                />
              </div>
            )}

            {/* Bank details + Total Bank Amount — Only when payment method is Bank-based */}
            {['ONLINE', 'CHEQUE', 'PAY_ORDER', 'DD', 'BANK'].includes(prForm.paymentMethod) && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px', marginTop: '14px' }}>
                <div>
                  <label className="label">Cheque / Ref Number *</label>
                  <Input
                    id="field-pr-ref-number"
                    required
                    placeholder="e.g. CHQ-991203 / Dep-Slip #12"
                    value={prForm.paymentReferenceNumber}
                    onChange={(e) => setPrForm({ ...prForm, paymentReferenceNumber: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        focusElementById('field-pr-bank-name');
                      }
                    }}
                  />
                </div>

                <div>
                  <label className="label">Bank Name</label>
                  <Input
                    id="field-pr-bank-name"
                    placeholder="e.g. Habib Bank Limited"
                    value={prForm.bankName}
                    onChange={(e) => setPrForm({ ...prForm, bankName: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        focusElementById('field-pr-branch-name');
                      }
                    }}
                  />
                </div>

                <div>
                  <label className="label">Branch Name</label>
                  <Input
                    id="field-pr-branch-name"
                    placeholder="e.g. Main Boulevard Branch"
                    value={prForm.branchName}
                    onChange={(e) => setPrForm({ ...prForm, branchName: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        focusElementById('field-pr-total-bank');
                      }
                    }}
                  />
                </div>

                <div>
                  <label className="label" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                    Total Amount (PKR) *
                  </label>
                  <Input
                    id="field-pr-total-bank"
                    type="number"
                    step="0.01"
                    required
                    placeholder="Enter total amount received via bank (e.g. 50,000)"
                    value={prForm.totalAmount}
                    onChange={(e) => setPrForm({ ...prForm, totalAmount: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                        e.preventDefault();
                        focusElementById('field-pr-remarks');
                      }
                    }}
                    style={{ fontWeight: 800, fontSize: '15px' }}
                  />
                </div>
              </div>
            )}

            <div style={{ marginTop: '14px' }}>
              <label className="label">Description / Remarks (Saved in Dealer Ledger) *</label>
              <Input
                id="field-pr-remarks"
                placeholder="Description of overall dealer transaction (saved in Dealer Ledger)..."
                value={prForm.remarks}
                onChange={(e) => setPrForm({ ...prForm, remarks: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    if (prForm.paymentMethod === 'OTHER') {
                      if (expenseLines.length === 0) {
                        handleAddExpenseLine(true);
                      } else {
                        focusElementById('field-pr-exp-head-0');
                      }
                    } else {
                      focusElementById('btn-pr-submit', false);
                    }
                  }
                }}
              />
            </div>
          </div>

          {/* Auto-Filled Market Hierarchy Card (Read-Only) */}
          {selectedDealer && (
            <div
              style={{
                padding: '12px 16px',
                background: 'var(--color-bg-secondary)',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div style={{ fontSize: '11px', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: '8px' }}>
                Assigned Dealer Market Hierarchy & Outstanding Balance
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px', fontSize: '12px' }}>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Dealer / Shop</span>
                  <span style={{ fontWeight: 700 }}>{stripEntityCode(selectedDealer.businessName || selectedDealer.name)}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Territory</span>
                  <span style={{ fontWeight: 600 }}>{stripEntityCode(selectedDealer.territoryName)}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Zone</span>
                  <span style={{ fontWeight: 600 }}>{stripEntityCode(selectedDealer.zoneName)}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Region</span>
                  <span style={{ fontWeight: 600 }}>{stripEntityCode(selectedDealer.regionName)}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Province</span>
                  <span style={{ fontWeight: 600 }}>{stripEntityCode(selectedDealer.provinceName)}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Address</span>
                  <span style={{ color: 'var(--text-secondary)' }}>{selectedDealer.address || '—'}</span>
                </div>
                <div>
                  <span style={{ color: 'var(--text-secondary)', display: 'block', fontSize: '11px' }}>Current Outstanding</span>
                  <span style={{ fontWeight: 800, color: Number(selectedDealer.currentBalance) > 0 ? '#ef4444' : '#10b981' }}>
                    PKR {Number(selectedDealer.currentBalance || 0).toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Expense Breakdown Table — ONLY visible when Payment Method is 'OTHER' */}
          {prForm.paymentMethod === 'OTHER' ? (
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>
                    Expense Breakdown
                  </h3>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                    Enter all expense lines for this Provisional Receipt. Total PR Amount is calculated automatically.
                  </div>
                </div>
                <Button type="button" variant="secondary" size="sm" tabIndex={-1} data-skip-tab="true" onClick={() => handleAddExpenseLine(true)}>
                  <IconPlus size={13} /> Add Expense Line
                </Button>
              </div>

              {expenseLines.length === 0 ? (
                <div
                  style={{
                    padding: '24px',
                    textAlign: 'center',
                    background: 'var(--color-bg-secondary)',
                    borderRadius: '8px',
                    border: '1px dashed var(--border-default)',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-secondary)' }}>
                    No expense lines added yet
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    Click <strong>Add Expense Line</strong> above to enter expenses.
                  </div>
                </div>
              ) : (
                <div style={{ border: '1px solid var(--border-default)', borderRadius: '8px', overflow: 'hidden' }}>
                  <table className="table" style={{ width: '100%', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ background: 'var(--color-bg-secondary)' }}>
                        <th style={{ padding: '8px 10px', textAlign: 'center', width: '35px' }}>#</th>
                        <th style={{ padding: '8px 10px', textAlign: 'left', minWidth: '180px' }}>Expense Head *</th>
                        <th style={{ padding: '8px 10px', textAlign: 'left', minWidth: '160px' }}>Sub-Category</th>
                        <th style={{ padding: '8px 10px', textAlign: 'left', minWidth: '160px' }}>Expense Item / Target</th>
                        <th style={{ padding: '8px 10px', textAlign: 'left', minWidth: '180px' }}>Description / Remarks (Expense Ledger)</th>
                        <th style={{ padding: '8px 10px', textAlign: 'right', width: '130px' }}>Amount (PKR) *</th>
                        <th style={{ padding: '8px 10px', textAlign: 'center', width: '45px' }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {expenseLines.map((line, idx) => {
                        const curHead = expenseHeads.find((h) => h.id === line.expenseHeadId);
                        const subCats = curHead?.subCategories || [];
                        const curSub = subCats.find((s: any) => s.id === line.subCategoryId);
                        const items = curSub?.items?.length ? curSub.items : (curHead?.items || []);

                        return (
                          <tr key={line.id || idx} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                            <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 600 }}>
                              {idx + 1}
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                              <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <SearchableCombobox
                                    id={`field-pr-exp-head-${idx}`}
                                    compact
                                    required
                                    value={line.expenseHeadId || ''}
                                    placeholder="Search expense head..."
                                    options={expenseHeads.map((h) => ({
                                      value: h.id,
                                      label: stripEntityCode(h.name),
                                      searchTerms: `${h.code || ''} ${h.name || ''}`,
                                    }))}
                                    nextFocusIds={[
                                      `field-pr-exp-sub-${idx}`,
                                      `field-pr-exp-item-${idx}`,
                                      `field-pr-exp-desc-${idx}`,
                                    ]}
                                    onChange={(hId) => {
                                      const head = expenseHeads.find((h) => h.id === hId);
                                      const copy = [...expenseLines];
                                      if (copy[idx]) {
                                        copy[idx] = {
                                          ...copy[idx],
                                          expenseHeadId: hId,
                                          headName: head?.name || '',
                                          subCategoryId: '',
                                          subCategoryName: '',
                                          expenseItemId: '',
                                          itemName: '',
                                        };
                                        setExpenseLines(copy);
                                      }
                                    }}
                                  />
                                </div>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  tabIndex={-1}
                                  data-skip-tab="true"
                                  title="Quick Add Head"
                                  onClick={() => {
                                    setQuickHeadRowIdx(idx);
                                    setIsQuickHeadOpen(true);
                                  }}
                                  style={{ padding: '4px 8px', fontWeight: 700 }}
                                >
                                  +
                                </Button>
                              </div>
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                              <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <SearchableCombobox
                                    id={`field-pr-exp-sub-${idx}`}
                                    compact
                                    disabled={!line.expenseHeadId || subCats.length === 0}
                                    value={line.subCategoryId || ''}
                                    placeholder={subCats.length === 0 ? 'None' : 'Search sub-category...'}
                                    options={subCats.map((s: any) => ({
                                      value: s.id,
                                      label: stripEntityCode(s.name),
                                      searchTerms: `${s.code || ''} ${s.name || ''}`,
                                    }))}
                                    nextFocusIds={[
                                      `field-pr-exp-item-${idx}`,
                                      `field-pr-exp-desc-${idx}`,
                                    ]}
                                    onChange={(scId) => {
                                      const sub = subCats.find((s: any) => s.id === scId);
                                      const copy = [...expenseLines];
                                      if (copy[idx]) {
                                        copy[idx] = {
                                          ...copy[idx],
                                          subCategoryId: scId,
                                          subCategoryName: sub?.name || '',
                                          expenseItemId: '',
                                          itemName: '',
                                        };
                                        setExpenseLines(copy);
                                      }
                                    }}
                                  />
                                </div>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  tabIndex={-1}
                                  data-skip-tab="true"
                                  title="Quick Add Sub-Category"
                                  disabled={!line.expenseHeadId}
                                  onClick={() => {
                                    setQuickSubCatHeadId(line.expenseHeadId);
                                    setQuickSubCatRowIdx(idx);
                                    setIsQuickSubCatOpen(true);
                                  }}
                                  style={{ padding: '4px 8px', fontWeight: 700 }}
                                >
                                  +
                                </Button>
                              </div>
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                              <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <SearchableCombobox
                                    id={`field-pr-exp-item-${idx}`}
                                    compact
                                    disabled={!line.expenseHeadId || items.length === 0}
                                    value={line.expenseItemId || ''}
                                    placeholder={items.length === 0 ? 'None' : 'Search expense item...'}
                                    options={items.map((it: any) => ({
                                      value: it.id,
                                      label: stripEntityCode(it.name),
                                      searchTerms: `${it.code || ''} ${it.name || ''}`,
                                    }))}
                                    nextFocusId={`field-pr-exp-desc-${idx}`}
                                    onChange={(itId) => {
                                      const item = items.find((it: any) => it.id === itId);
                                      const copy = [...expenseLines];
                                      if (copy[idx]) {
                                        copy[idx] = {
                                          ...copy[idx],
                                          expenseItemId: itId,
                                          itemName: item?.name || '',
                                        };
                                        setExpenseLines(copy);
                                      }
                                    }}
                                  />
                                </div>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  tabIndex={-1}
                                  data-skip-tab="true"
                                  title="Quick Add Item"
                                  disabled={!line.expenseHeadId}
                                  onClick={() => {
                                    setQuickItemHeadId(line.expenseHeadId);
                                    setQuickItemSubCatId(line.subCategoryId || '');
                                    setQuickItemRowIdx(idx);
                                    setIsQuickItemOpen(true);
                                  }}
                                  style={{ padding: '4px 8px', fontWeight: 700 }}
                                >
                                  +
                                </Button>
                              </div>
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                              <Input
                                id={`field-pr-exp-desc-${idx}`}
                                placeholder="e.g. Bilty / Cartage charges"
                                value={line.description}
                                onChange={(e) => {
                                  const copy = [...expenseLines];
                                  if (copy[idx]) {
                                    copy[idx].description = e.target.value;
                                    setExpenseLines(copy);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                                    e.preventDefault();
                                    focusElementById(`field-pr-exp-amt-${idx}`);
                                  }
                                }}
                              />
                            </td>
                            <td style={{ padding: '8px 10px' }}>
                              <Input
                                id={`field-pr-exp-amt-${idx}`}
                                type="number"
                                step="0.01"
                                required
                                placeholder="0.00"
                                value={line.amount}
                                onChange={(e) => {
                                  const copy = [...expenseLines];
                                  if (copy[idx]) {
                                    copy[idx].amount = e.target.value === '' ? '' : Number(e.target.value);
                                    setExpenseLines(copy);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                                    e.preventDefault();
                                    if (idx < expenseLines.length - 1) {
                                      focusElementById(`field-pr-exp-head-${idx + 1}`);
                                    } else if (Number(line.amount) > 0) {
                                      handleAddExpenseLine(true);
                                    } else {
                                      focusElementById('btn-pr-submit', false);
                                    }
                                  }
                                }}
                                style={{ textAlign: 'right', fontWeight: 700 }}
                              />
                            </td>
                            <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                tabIndex={-1}
                                data-skip-tab="true"
                                onClick={() => handleRemoveExpenseLine(idx)}
                                style={{ color: '#ef4444', borderColor: 'transparent', padding: '4px' }}
                              >
                                <IconTrash size={14} />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Calculated Total Banner */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '14px 18px',
                  background: 'linear-gradient(135deg, rgba(217, 119, 6, 0.08) 0%, rgba(245, 158, 11, 0.12) 100%)',
                  border: '1px solid rgba(217, 119, 6, 0.3)',
                  borderRadius: '8px',
                  marginTop: '14px',
                  flexWrap: 'wrap',
                  gap: '12px',
                }}
              >
                <div>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600, letterSpacing: '0.5px' }}>
                    Total PR Amount (Calculated Automatically)
                  </span>
                  <div style={{ fontSize: '22px', fontWeight: 900, color: '#d97706' }}>
                    PKR {calculatedTotal.toLocaleString()}
                  </div>
                </div>
                <div style={{ textAlign: 'right', fontSize: '12px', color: 'var(--text-secondary)' }}>
                  <div>{expenseLines.filter((l) => Number(l.amount) > 0).length} expense item(s) entered</div>
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginTop: '2px' }}>
                    Credited to Dealer: {selectedDealer ? stripEntityCode(selectedDealer.name) : 'Selected Dealer'}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Direct Total Banner for Cash / Bank */
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '14px 18px',
                background: prForm.paymentMethod === 'CASH'
                  ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(5, 150, 105, 0.12) 100%)'
                  : 'linear-gradient(135deg, rgba(2, 132, 199, 0.08) 0%, rgba(3, 105, 161, 0.12) 100%)',
                border: prForm.paymentMethod === 'CASH'
                  ? '1px solid rgba(16, 185, 129, 0.3)'
                  : '1px solid rgba(2, 132, 199, 0.3)',
                borderRadius: '8px',
                marginTop: '14px',
                flexWrap: 'wrap',
                gap: '12px',
              }}
            >
              <div>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: 600, letterSpacing: '0.5px' }}>
                  {prForm.paymentMethod === 'CASH' ? 'Total Cash PR Amount' : `Total Bank PR Amount (${prForm.paymentMethod})`}
                </span>
                <div style={{ fontSize: '22px', fontWeight: 900, color: prForm.paymentMethod === 'CASH' ? '#059669' : '#0284c7' }}>
                  PKR {Number(prForm.totalAmount || 0).toLocaleString()}
                </div>
              </div>
              <div style={{ textAlign: 'right', fontSize: '12px', color: 'var(--text-secondary)' }}>
                <div>{prForm.paymentMethod === 'CASH' ? 'Direct Cash Collection Voucher' : `Bank Deposit / ${prForm.paymentMethod}`}</div>
                <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginTop: '2px' }}>
                  Credited to Dealer: {selectedDealer ? stripEntityCode(selectedDealer.name) : 'Selected Dealer'}
                </div>
              </div>
            </div>
          )}

          {/* GL Double-Entry Notice */}
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: 'rgba(2, 132, 199, 0.05)',
              border: '1px solid rgba(2, 132, 199, 0.2)',
              borderRadius: '8px',
              fontSize: '11px',
              color: 'var(--text-secondary)',
              lineHeight: 1.5,
            }}
          >
            <strong style={{ color: '#0284c7' }}>Double-Entry General Ledger Impact: </strong>
            {prForm.paymentMethod === 'OTHER' ? (
              <>Credit Dealer AR (103000) for PKR {calculatedTotal.toLocaleString()} (Dealer collection) &bull; Debit Operating Expenses (609000) for individual expense lines in Expense Ledger.</>
            ) : prForm.paymentMethod === 'CASH' ? (
              <>Debit Cash in Hand (101000) for PKR {Number(prForm.totalAmount || 0).toLocaleString()} &bull; Credit Dealer AR (103000) (reducing dealer outstanding balance).</>
            ) : (
              <>Debit Bank Account (102000) for PKR {Number(prForm.totalAmount || 0).toLocaleString()} &bull; Credit Dealer AR (103000) (reducing dealer outstanding balance).</>
            )}
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', flexWrap: 'wrap', gap: '10px' }}>
            <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
              💡 Keyboard-ready: Tab / Enter to navigate • Ctrl + Enter to Save &amp; Post (auto-resets for next PR).
            </span>
            <div style={{ display: 'flex', gap: '10px' }}>
              <Button type="button" variant="secondary" tabIndex={-1} data-skip-tab="true" onClick={() => setIsCreatePrOpen(false)}>
                Done / Close
              </Button>
              <Button
                id="btn-pr-submit"
                type="submit"
                variant="primary"
                disabled={isSubmitting || !!prNumberError || effectivePrTotal <= 0}
                style={{ background: '#d97706', borderColor: '#d97706', color: '#fff' }}
              >
                <IconCheck size={14} /> {isSubmitting ? 'Posting...' : 'Save & Post PR (Ctrl+Enter)'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* QUICK MODAL: ADD EXPENSE HEAD */}
      <Modal
        isOpen={isQuickHeadOpen}
        onClose={() => setIsQuickHeadOpen(false)}
        title="Quick Add Expense Head"
        size="md"
      >
        <form onSubmit={handleSaveQuickHead} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label className="label">Main Division *</label>
            <Select
              value={quickHeadDivision}
              onChange={(valOrEvt) => {
                const val = valOrEvt?.target?.value ?? valOrEvt;
                setQuickHeadDivision(val);
              }}
              options={[
                { label: 'Sales Expenses', value: 'SALES_EXPENSE' },
                { label: 'General / Head Office Expenses', value: 'GENERAL_EXPENSE' },
                { label: 'Miscellaneous Expenses', value: 'MISCELLANEOUS_EXPENSE' },
              ]}
            />
          </div>
          <div>
            <label className="label">Expense Head Name *</label>
            <Input
              required
              placeholder="e.g. Field Operation Expenses"
              value={quickHeadName}
              onChange={(e) => setQuickHeadName(e.target.value)}
              autoFocus
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <Button type="button" variant="secondary" onClick={() => setIsQuickHeadOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSavingQuickHead || !quickHeadName.trim()}>
              {isSavingQuickHead ? 'Saving...' : 'Create & Select Head'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* QUICK MODAL: ADD SUB-CATEGORY */}
      <Modal
        isOpen={isQuickSubCatOpen}
        onClose={() => setIsQuickSubCatOpen(false)}
        title="Quick Add Sub-Category"
        size="md"
      >
        <form onSubmit={handleSaveQuickSubCat} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label className="label">Expense Head *</label>
            <Select
              value={quickSubCatHeadId}
              onChange={(valOrEvt) => {
                const val = valOrEvt?.target?.value ?? valOrEvt;
                setQuickSubCatHeadId(val);
              }}
              options={expenseHeads.map((h) => ({
                label: stripEntityCode(h.name),
                value: h.id,
                searchTerms: `${h.code || ''} ${h.mainDivision || ''}`,
              }))}
            />
          </div>
          <div>
            <label className="label">Sub-Category Name *</label>
            <Input
              required
              placeholder="e.g. Fuel / Travel Reimbursement"
              value={quickSubCatName}
              onChange={(e) => setQuickSubCatName(e.target.value)}
              autoFocus
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <Button type="button" variant="secondary" onClick={() => setIsQuickSubCatOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSavingQuickSubCat || !quickSubCatName.trim()}>
              {isSavingQuickSubCat ? 'Saving...' : 'Create & Select Sub-Category'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* QUICK MODAL: ADD EXPENSE ITEM */}
      <Modal
        isOpen={isQuickItemOpen}
        onClose={() => setIsQuickItemOpen(false)}
        title="Quick Add Expense Item / Account"
        size="md"
      >
        <form onSubmit={handleSaveQuickItem} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label className="label">Expense Head *</label>
            <Select
              value={quickItemHeadId}
              onChange={(valOrEvt) => {
                const val = valOrEvt?.target?.value ?? valOrEvt;
                setQuickItemHeadId(val);
                setQuickItemSubCatId('');
              }}
              options={expenseHeads.map((h) => ({
                label: stripEntityCode(h.name),
                value: h.id,
                searchTerms: `${h.code || ''} ${h.mainDivision || ''}`,
              }))}
            />
          </div>
          <div>
            <label className="label">Sub-Category (Optional)</label>
            <Select
              value={quickItemSubCatId}
              onChange={(valOrEvt) => {
                const val = valOrEvt?.target?.value ?? valOrEvt;
                setQuickItemSubCatId(val);
              }}
              options={[
                { label: '-- None (Direct Item) --', value: '' },
                ...(expenseHeads
                  .find((h) => h.id === quickItemHeadId)
                  ?.subCategories?.map((s: any) => ({
                    label: stripEntityCode(s.name),
                    value: s.id,
                    searchTerms: s.code || '',
                  })) || []),
              ]}
            />
          </div>
          <div>
            <label className="label">Expense Item / Account Name *</label>
            <Input
              required
              placeholder="e.g. Vehicle ABC-123 or PTCL Office"
              value={quickItemName}
              onChange={(e) => setQuickItemName(e.target.value)}
              autoFocus
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <Button type="button" variant="secondary" onClick={() => setIsQuickItemOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={isSavingQuickItem || !quickItemName.trim()}>
              {isSavingQuickItem ? 'Saving...' : 'Create & Select Item'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL 2: ALLOCATE PR TO DEALERS */}
      <Modal
        isOpen={isAllocateOpen && !!selectedPr}
        onClose={() => setIsAllocateOpen(false)}
        title={`Allocate PR: ${selectedPr?.prNumber || ''}`}
        size="lg"
      >
        <form onSubmit={handleAllocateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ padding: '12px 16px', background: 'var(--color-bg-secondary)', borderRadius: '8px' }}>
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Remaining Unallocated Clearing (Account 103500):</div>
            <div style={{ fontSize: '20px', fontWeight: 800, color: '#ef4444', marginTop: '4px' }}>
              PKR {Number(selectedPr?.unallocatedAmount || 0).toLocaleString()}
            </div>
          </div>

          <div style={{ border: '1px solid var(--border-default)', borderRadius: '8px', overflow: 'hidden' }}>
            <table className="table" style={{ width: '100%', fontSize: '12px' }}>
              <thead>
                <tr style={{ background: 'var(--color-bg-secondary)' }}>
                  <th style={{ padding: '8px 12px', textAlign: 'left' }}>Dealer</th>
                  <th style={{ padding: '8px 12px', textAlign: 'right', width: '160px' }}>Amount (PKR)</th>
                  <th style={{ padding: '8px 12px', textAlign: 'left' }}>Remarks</th>
                  <th style={{ padding: '8px 12px', textAlign: 'center', width: '50px' }}></th>
                </tr>
              </thead>
              <tbody>
                {allocationRows.map((alloc, idx) => (
                  <tr key={idx} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                    <td style={{ padding: '8px 12px' }}>
                      <select
                        required
                        value={alloc.dealerId || ''}
                        onChange={(e) => handleDealerSelect(idx, e.target.value)}
                        style={{
                          width: '100%',
                          minWidth: '220px',
                          padding: '8px 10px',
                          borderRadius: '8px',
                          border: '1.5px solid var(--border-default)',
                          fontSize: '12px',
                          fontWeight: 600,
                          color: 'var(--text-primary)',
                          backgroundColor: 'var(--bg-surface)',
                          cursor: 'pointer',
                          outline: 'none',
                        }}
                      >
                        <option value="">-- Select Dealer --</option>
                        {(Array.isArray(dealers) ? dealers : []).map((d) => (
                          <option key={d.id} value={d.id}>
                            {stripEntityCode(d.name)} (Bal: PKR {Number(d.currentBalance || 0).toLocaleString()})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: '8px 12px' }}>
                      <Input
                        type="number"
                        required
                        value={alloc.allocatedAmount}
                        onChange={(e) => {
                          const copy = [...allocationRows];
                          if (copy[idx]) {
                            copy[idx].allocatedAmount = Number(e.target.value);
                            setAllocationRows(copy);
                          }
                        }}
                        style={{ textAlign: 'right', fontWeight: 700 }}
                      />
                    </td>
                    <td style={{ padding: '8px 12px' }}>
                      <Input
                        placeholder="Remarks"
                        value={alloc.remarks || ''}
                        onChange={(e) => {
                          const copy = [...allocationRows];
                          if (copy[idx]) {
                            copy[idx].remarks = e.target.value;
                            setAllocationRows(copy);
                          }
                        }}
                      />
                    </td>
                    <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleRemoveAllocationRow(idx)}
                        style={{ color: '#ef4444', borderColor: 'transparent', padding: '4px' }}
                      >
                        <IconTrash size={14} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Button type="button" variant="secondary" size="sm" onClick={handleAddAllocationRow}>
              <IconPlus size={13} /> Add Another Dealer
            </Button>
            <div style={{ display: 'flex', gap: '10px' }}>
              <Button type="button" variant="secondary" onClick={() => setIsAllocateOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={isSubmitting}
                style={{ background: '#10b981', borderColor: '#10b981', color: '#fff' }}
              >
                <IconCheck size={14} /> {isSubmitting ? 'Posting...' : 'Post Dealer Allocation'}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* MODAL 3: REVERSE PR */}
      <Modal
        isOpen={isReverseOpen && !!selectedPr}
        onClose={() => setIsReverseOpen(false)}
        title={`Reverse PR: ${selectedPr?.prNumber || ''}`}
        size="md"
      >
        <form onSubmit={handleReverseSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              padding: '14px',
              backgroundColor: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              borderRadius: '8px',
              fontSize: '12px',
            }}
          >
            <div style={{ fontWeight: 700, color: '#ef4444', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <IconAlertTriangle size={15} />
              Reversing this Provisional Receipt will:
            </div>
            <ul style={{ margin: 0, paddingLeft: '20px', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
              <li>Reverse all dealer ledger credits and restore dealer balances.</li>
              <li>Automatically reinstate multi-tier credit exposure.</li>
              <li>Post reversing double-entry journal records to the General Ledger.</li>
              <li>Preserve permanent audit trail logs.</li>
            </ul>
          </div>

          <div>
            <label className="label">Reversal Reason *</label>
            <Textarea
              required
              rows={3}
              placeholder="Enter management reason for reversal..."
              value={reversalReason}
              onChange={(e) => setReversalReason(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <Button type="button" variant="secondary" onClick={() => setIsReverseOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              disabled={isSubmitting}
            >
              <IconTrash size={14} /> {isSubmitting ? 'Reversing...' : 'Confirm Total Reversal'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL 4: PR DRILL-DOWN DETAILS & AUDIT */}
      <Modal
        isOpen={isDetailOpen && !!prDetail}
        onClose={() => setIsDetailOpen(false)}
        title={`PR Detail: ${prDetail?.prNumber || ''}`}
        size="xl"
      >
        {prDetail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {/* Top Bar Snapshot */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: '12px',
                padding: '16px',
                background: 'var(--color-bg-secondary)',
                borderRadius: '8px',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Status / State</div>
                <div style={{ fontWeight: 700, fontSize: '13px', marginTop: '2px' }}>
                  <StatusBadge status={prDetail.status} variant={prDetail.status === 'POSTED' ? 'success' : 'danger'}>
                    {prDetail.status}
                  </StatusBadge>{' '}
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>({prDetail.allocationStatus})</span>
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Total Received</div>
                <div style={{ fontWeight: 800, fontSize: '16px', color: '#d97706', marginTop: '2px' }}>
                  PKR {Number(prDetail.totalAmount).toLocaleString()}
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Allocated Amount</div>
                <div style={{ fontWeight: 800, fontSize: '16px', color: '#10b981', marginTop: '2px' }}>
                  PKR {Number(prDetail.allocatedAmount).toLocaleString()}
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Remaining in Clearing</div>
                <div style={{ fontWeight: 800, fontSize: '16px', color: '#ef4444', marginTop: '2px' }}>
                  PKR {Number(prDetail.unallocatedAmount).toLocaleString()}
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Payment Method</div>
                <div style={{ fontWeight: 600, fontSize: '13px', marginTop: '2px' }}>
                  {prDetail.paymentMethod} {prDetail.paymentReferenceNumber && `(${prDetail.paymentReferenceNumber})`}
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Bank / Branch</div>
                <div style={{ fontWeight: 600, fontSize: '13px', marginTop: '2px' }}>
                  {prDetail.bankName || '-'} {prDetail.branchName ? `(${prDetail.branchName})` : ''}
                </div>
              </div>

              <div>
                <div style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Allocated Scheme</div>
                <div style={{ fontWeight: 700, fontSize: '13px', marginTop: '2px', color: prDetail.schemeName ? '#3730a3' : '#64748b' }}>
                  {prDetail.schemeName || 'Unassigned'}
                </div>
              </div>
            </div>

            {/* Uploaded PR Pictures & Supporting Evidence */}
            {((prDetail.attachments && prDetail.attachments.length > 0) || prDetail.attachmentUrl) ? (
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  background: 'rgba(13, 148, 136, 0.06)',
                  border: '1px solid rgba(13, 148, 136, 0.25)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#0f766e' }}>
                  Uploaded PR Evidence ({prDetail.attachments?.length || 1} file(s))
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {prDetail.attachments?.length > 0 ? (
                    prDetail.attachments.map((att: any) => (
                      <Button
                        key={att.id}
                        variant="secondary"
                        size="sm"
                        onClick={() => handleOpenAttachmentPreview(att.url || `/api/v1/attachments/${att.id}/file`)}
                      >
                        View {att.fileName}
                      </Button>
                    ))
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleOpenAttachmentPreview(prDetail.attachmentUrl)}
                    >
                      View Uploaded PR Image
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: '8px',
                  background: '#F8FAFC',
                  border: '1px dashed #CBD5E1',
                  fontSize: '12.5px',
                  fontWeight: 600,
                  color: '#64748B',
                }}
              >
                No supporting attachment provided
              </div>
            )}

            {(prDetail.status === 'PENDING_APPROVAL' || prDetail.status === 'PENDING_ALLOCATION') && (
              <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
                <Button variant="danger" size="sm" disabled={isSubmitting} onClick={() => handleRejectPr(prDetail)}>
                  Reject PR
                </Button>
                <Button variant="primary" size="sm" disabled={isSubmitting} onClick={() => handleApprovePr(prDetail)}>
                  Approve & Post PR
                </Button>
              </div>
            )}

            {/* Product Lines Table */}
            {prDetail.products?.length > 0 && (
              <div>
                <h3 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '8px' }}>
                  Product Lines (Physical PR Breakdown)
                </h3>
                <div style={{ border: '1px solid var(--border-default)', borderRadius: '8px', overflow: 'hidden' }}>
                  <table className="table" style={{ width: '100%', fontSize: '12px' }}>
                    <thead>
                      <tr style={{ background: 'var(--color-bg-secondary)' }}>
                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Sr #</th>
                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Product</th>
                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Pack Size</th>
                        <th style={{ padding: '8px 12px', textAlign: 'right' }}>Quantity</th>
                        <th style={{ padding: '8px 12px', textAlign: 'right' }}>Policy Rate</th>
                        <th style={{ padding: '8px 12px', textAlign: 'right' }}>Amount (PKR)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {prDetail.products.map((p: any) => (
                        <tr key={p.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '8px 12px' }}>{p.srNo}</td>
                          <td style={{ padding: '8px 12px', fontWeight: 600 }}>{p.productName}</td>
                          <td style={{ padding: '8px 12px' }}>{p.packSize}</td>
                          <td style={{ padding: '8px 12px', textAlign: 'right' }}>{Number(p.quantity).toLocaleString()}</td>
                          <td style={{ padding: '8px 12px', textAlign: 'right' }}>PKR {Number(p.policyRate).toLocaleString()}</td>
                          <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700 }}>
                            PKR {Number(p.amount).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Dealer Allocations Table */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <h3 style={{ fontSize: '14px', fontWeight: 700, margin: 0 }}>
                  Dealer Ledger Allocations & Credit Release
                </h3>
                {Number(prDetail.unallocatedAmount) > 0 && prDetail.status !== 'REVERSED' && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setIsDetailOpen(false);
                      handleOpenAllocate(prDetail);
                    }}
                    style={{ background: '#10b981', borderColor: '#10b981', color: '#fff' }}
                  >
                    <IconPlus size={13} /> Allocate Remaining PKR {Number(prDetail.unallocatedAmount).toLocaleString()}
                  </Button>
                )}
              </div>

              <div style={{ border: '1px solid var(--border-default)', borderRadius: '8px', overflow: 'hidden' }}>
                <table className="table" style={{ width: '100%', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ background: 'var(--color-bg-secondary)' }}>
                      <th style={{ padding: '8px 12px', textAlign: 'left' }}>Dealer</th>
                      <th style={{ padding: '8px 12px', textAlign: 'right' }}>Allocated Amount</th>
                      <th style={{ padding: '8px 12px', textAlign: 'right' }}>Current Balance</th>
                      <th style={{ padding: '8px 12px', textAlign: 'right' }}>Credit Limit</th>
                      <th style={{ padding: '8px 12px', textAlign: 'center' }}>Status</th>
                      <th style={{ padding: '8px 12px', textAlign: 'left' }}>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prDetail.allocations?.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', padding: '20px', color: 'var(--text-secondary)' }}>
                          No dealer allocations performed yet. Entire amount sits in Collection Clearing (103500).
                        </td>
                      </tr>
                    ) : (
                      prDetail.allocations.map((a: any) => (
                        <tr key={a.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '8px 12px' }}>
                            <div style={{ fontWeight: 600 }}>{stripEntityCode(a.dealer?.name || a.dealerName)}</div>
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 700, color: '#10b981' }}>
                            PKR {Number(a.allocatedAmount).toLocaleString()}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right', fontWeight: 600 }}>
                            PKR {Number(a.dealer?.currentBalance || 0).toLocaleString()}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'right' }}>
                            PKR {Number(a.dealer?.creditLimit || 0).toLocaleString()}
                          </td>
                          <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                            <StatusBadge status={a.status} variant={a.status === 'POSTED' ? 'success' : 'danger'}>
                              {a.status}
                            </StatusBadge>
                          </td>
                          <td style={{ padding: '8px 12px', fontSize: '11px', color: 'var(--text-secondary)' }}>
                            {a.remarks || '-'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Audit History Timeline */}
            <div>
              <h3 style={{ fontSize: '14px', fontWeight: 700, marginBottom: '8px' }}>
                Authoritative Audit Trail
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {prAudit.map((step, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '12px 14px',
                      background: 'var(--color-bg-secondary)',
                      borderRadius: '8px',
                      border: '1px solid var(--border-subtle)',
                      fontSize: '12px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600 }}>
                      <span style={{ color: 'var(--brand-primary, #1e40af)' }}>{step.action}</span>
                      <span style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>
                        {new Date(step.timestamp).toLocaleString()} | Actor: {step.user}
                      </span>
                    </div>
                    <div style={{ marginTop: '4px', color: 'var(--text-secondary)' }}>{step.details}</div>
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button variant="secondary" onClick={() => handlePrintPdf(prDetail)}>
                  <IconDownload size={14} /> Download PDF
                </Button>
                {prDetail.status !== 'REVERSED' && prDetail.status !== 'CANCELLED' && canEditPr && (
                  <Button
                    variant="primary"
                    onClick={() => {
                      setIsDetailOpen(false);
                      handleOpenEditPr(prDetail);
                    }}
                    style={{ backgroundColor: '#2563eb', borderColor: '#2563eb', color: '#fff' }}
                  >
                    <IconEdit size={14} /> Edit / Change Territory
                  </Button>
                )}
                {canReversePr && (
                  <Button
                    variant="danger"
                    onClick={() => {
                      handleOpenDelete(prDetail);
                    }}
                    title="Permanently delete this PR completely from everywhere"
                  >
                    <IconTrash size={14} /> Delete Permanently
                  </Button>
                )}
              </div>
              <Button variant="secondary" onClick={() => setIsDetailOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL 5: EDIT PROVISIONAL RECEIPT (CHANGE TERRITORY / SALES OFFICER / DEALER / DETAILS) */}
      <Modal
        isOpen={isEditPrOpen}
        onClose={() => setIsEditPrOpen(false)}
        title={`Edit Provisional Receipt: ${editPrForm.prNumber}`}
        size="lg"
      >
        <form onSubmit={handleEditPrSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              padding: '10px 14px',
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: '8px',
              fontSize: '12px',
              color: '#1e40af',
            }}
          >
            Changing <strong>Territory</strong>, <strong>Sales Officer</strong>, or <strong>Dealer</strong> automatically updates this PR, moves its Dealer Ledger credit, and recalculates running balances for both old and new dealers.
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <SearchableCombobox
              id="edit-pr-territory"
              label="Territory"
              openOnHover={false}
              placeholder="Select target territory..."
              value={editPrForm.territoryId}
              options={territories.map((t) => ({
                value: t.id,
                label: stripEntityCode(t.name) || t.name,
                subtext: [stripEntityCode(t.zoneName), stripEntityCode(t.regionName), t.salesOfficerName ? `SO: ${stripEntityCode(t.salesOfficerName)}` : '']
                  .filter(Boolean)
                  .join(' · '),
                searchTerms: `${t.code || ''} ${t.name || ''} ${t.zoneName || ''} ${t.regionName || ''} ${t.salesOfficerName || ''}`,
              }))}
              onChange={(terrId) => {
                const terr = territories.find((t) => t.id === terrId);
                setEditPrForm((prev) => ({
                  ...prev,
                  territoryId: terrId,
                  salesOfficerId: terr?.managerId || prev.salesOfficerId,
                }));
              }}
            />

            <SearchableCombobox
              id="edit-pr-officer"
              label="Sales Officer"
              openOnHover={false}
              placeholder="Select sales officer..."
              value={editPrForm.salesOfficerId}
              options={salesOfficers.map((o) => ({
                value: o.id,
                label: stripEntityCode(o.name) || o.name,
                subtext: o.position || 'Sales Officer',
                searchTerms: `${o.code || ''} ${o.name || ''}`,
              }))}
              onChange={(offId) => setEditPrForm((prev) => ({ ...prev, salesOfficerId: offId }))}
            />
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <label className="label" style={{ marginBottom: 0 }}>
                Dealer / Party {editPrForm.territoryId && !showAllEditDealers ? '(Filtered by Territory)' : '(All Company Dealers)'}
              </label>
              {editPrForm.territoryId && (
                <button
                  type="button"
                  onClick={() => setShowAllEditDealers((v) => !v)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#2563eb',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    padding: 0,
                  }}
                >
                  {showAllEditDealers ? 'Filter by Selected Territory' : 'Show All Company Dealers'}
                </button>
              )}
            </div>
            <DealerSearchSelect
              id="edit-pr-dealer"
              dealers={filteredEditPrDealers}
              value={editPrForm.partyDealerId}
              showBalanceBadge={true}
              placeholder="Search dealer by name, shop, territory..."
              onChange={(dealerId) => {
                const chosen = (editPrDealers.length > 0 ? editPrDealers : dealers).find((d) => d.id === dealerId);
                setEditPrForm((prev) => ({
                  ...prev,
                  partyDealerId: dealerId,
                  territoryId: chosen?.territoryId || chosen?.territory?.id || prev.territoryId,
                  salesOfficerId: chosen?.assignedFieldOfficerId || prev.salesOfficerId,
                }));
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
            <Input
              label="Receipt Date"
              type="date"
              required
              value={editPrForm.receiptDate}
              onChange={(e) => setEditPrForm({ ...editPrForm, receiptDate: e.target.value })}
            />
            <Input
              label="PR Issue Date"
              type="date"
              value={editPrForm.issueDate}
              onChange={(e) => setEditPrForm({ ...editPrForm, issueDate: e.target.value })}
            />
            <Input
              label="Total Amount (PKR)"
              type="number"
              min="0.01"
              step="any"
              required
              value={editPrForm.totalAmount}
              onChange={(e) => setEditPrForm({ ...editPrForm, totalAmount: e.target.value })}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <div>
              <label className="label">Payment Method</label>
              <select
                value={editPrForm.paymentMethod}
                onChange={(e) => setEditPrForm({ ...editPrForm, paymentMethod: e.target.value as any })}
                style={{
                  width: '100%',
                  height: '40px',
                  padding: '0 10px',
                  borderRadius: '10px',
                  border: '1.5px solid #e2e8f0',
                  fontSize: '13px',
                  backgroundColor: '#fff',
                }}
              >
                <option value="CASH">CASH</option>
                <option value="CHEQUE">CHEQUE</option>
                <option value="DD">DD</option>
                <option value="ONLINE">ONLINE</option>
                <option value="OTHER">OTHER</option>
              </select>
            </div>
            <Input
              label="Reference / Slip #"
              value={editPrForm.paymentReferenceNumber}
              onChange={(e) => setEditPrForm({ ...editPrForm, paymentReferenceNumber: e.target.value })}
            />
          </div>

          <div>
            <SearchableCombobox
              id="edit-pr-scheme"
              label="Commercial Scheme (Payment Allocation)"
              openOnHover={false}
              placeholder="Select scheme or leave Unassigned..."
              value={editPrForm.schemeId}
              options={[
                { value: '', label: 'Unassigned (No Specific Scheme)', searchTerms: 'unassigned none' },
                ...(editPrForm.schemeId && editPrForm.schemeName && !companySchemes.some((s) => s.id === editPrForm.schemeId)
                  ? [{ value: editPrForm.schemeId, label: `${editPrForm.schemeName} (Historical)`, searchTerms: editPrForm.schemeName }]
                  : []),
                ...companySchemes.map((s) => {
                  const lbl = s.shortCode && s.name && s.shortCode !== s.name ? `${s.shortCode} — ${s.name}` : (s.shortCode || s.name || s.code);
                  return {
                    value: s.id,
                    label: lbl,
                    subtext: s.status || 'ACTIVE',
                    searchTerms: `${s.shortCode || ''} ${s.code || ''} ${s.name || ''}`,
                  };
                }),
              ]}
              onChange={(val) => {
                const matched = companySchemes.find((s) => s.id === val);
                const lbl = matched
                  ? matched.shortCode && matched.name && matched.shortCode !== matched.name
                    ? `${matched.shortCode} — ${matched.name}`
                    : matched.shortCode || matched.name || matched.code
                  : '';
                setEditPrForm((prev) => ({ ...prev, schemeId: val || '', schemeName: val ? (lbl || prev.schemeName) : '' }));
              }}
            />
          </div>

          {!['CASH', 'OTHER'].includes(editPrForm.paymentMethod) && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <Input
                label="Bank Name"
                value={editPrForm.bankName}
                onChange={(e) => setEditPrForm({ ...editPrForm, bankName: e.target.value })}
              />
              <Input
                label="Branch Name"
                value={editPrForm.branchName}
                onChange={(e) => setEditPrForm({ ...editPrForm, branchName: e.target.value })}
              />
            </div>
          )}

          <Input
            label="Remarks / Description"
            value={editPrForm.remarks}
            onChange={(e) => setEditPrForm({ ...editPrForm, remarks: e.target.value })}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', paddingTop: '8px', borderTop: '1px solid #e2e8f0' }}>
            <Button type="button" variant="outline" onClick={() => setIsEditPrOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={isSubmitting}
              style={{ backgroundColor: '#2563eb', borderColor: '#2563eb', color: '#fff' }}
            >
              <IconCheck size={14} /> {isSubmitting ? 'Saving...' : 'Save PR Changes'}
            </Button>
          </div>
        </form>
      </Modal>
      {/* MODAL 6: PERMANENTLY DELETE PROVISIONAL RECEIPT COMPLETELY FROM EVERYWHERE */}
      <Modal
        isOpen={isDeleteOpen && !!selectedPr}
        onClose={() => setIsDeleteOpen(false)}
        title={`Permanently Delete PR: ${selectedPr?.prNumber || ''}`}
        size="md"
      >
        <form onSubmit={handleDeleteSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              padding: '14px 16px',
              background: '#fef2f2',
              border: '1.5px solid #fca5a5',
              borderRadius: '8px',
              color: '#991b1b',
              fontSize: '13px',
              lineHeight: 1.55,
            }}
          >
            <div style={{ fontWeight: 800, marginBottom: '6px' }}>
              Permanent &amp; Complete Removal Across Entire ERP
            </div>
            <div>
              Deleting <strong>{selectedPr?.prNumber}</strong> (PKR{' '}
              <strong>{Number(selectedPr?.totalAmount || 0).toLocaleString()}</strong> —{' '}
              {stripEntityCode(selectedPr?.receivedFrom)}) will permanently remove it from:
            </div>
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              <li>Provisional Receipts &amp; Collections (PR number will become reusable)</li>
              <li>Dealer Ledger &amp; Scheme-Wise Ledger (dealer balance recalculated automatically)</li>
              <li>Cash &amp; Bank Receipts, Bank Account Balance &amp; PR Expense Entries</li>
              <li>General Ledger Journal Entries &amp; Area Accounts Reports</li>
              <li>Sales Officer Payment &amp; PR Reconciliation Ledger (running balance recalculated)</li>
              <li>Uploaded PR pictures &amp; attachments</li>
            </ul>
            <div style={{ marginTop: '8px', fontWeight: 700 }}>
              This action cannot be undone.
            </div>
          </div>

          <div>
            <label className="label">Reason for Permanent Deletion (Optional)</label>
            <Input
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="e.g., Duplicate entry / Wrong PR entered by mistake"
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
            <Button type="button" variant="secondary" onClick={() => setIsDeleteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={isSubmitting}>
              <IconTrash size={14} /> {isSubmitting ? 'Deleting Everywhere...' : 'Confirm Permanent Delete'}
            </Button>
          </div>
        </form>
      </Modal>
    </ListPageTemplate>
  );
};
