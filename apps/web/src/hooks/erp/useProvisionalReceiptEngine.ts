'use client';

/**
 * SHEHSWAR ONE360 — Shared Canonical Provisional Receipt (PR) Engine Hook (Web & Mobile)
 *
 * Single source of truth for:
 * - Next PR number suggestion (GET /api/v1/provisional-receipts/next-number)
 * - Company bank accounts (GET /api/v1/financial-transactions/bank-accounts)
 * - Active commercial schemes (GET /api/v1/pricing/schemes/active)
 * - Persistent file/camera upload (POST /api/v1/attachments/upload) with client compression
 * - PR creation (POST /api/v1/provisional-receipts) & resubmission (POST /api/v1/provisional-receipts/:id/resubmit)
 * - PR approval & rejection actions (POST /:id/approve, POST /:id/reject)
 */
import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useAuth } from '../../context/auth-context';
import { useToast } from '../../context/toast-context';
import { stripEntityCode } from '../../lib/display-cleanup';
import { compressImageFile, fetchAuthenticatedAttachmentUrl } from '../../components/mobile/mobile-helpers';

export interface PrUploadedAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  url: string;
  previewUrl?: string;
}

export async function approveProvisionalReceiptApi(prId: string, remarks?: string) {
  return ApiClient.post(`/api/v1/provisional-receipts/${prId}/approve`, { remarks });
}

export async function rejectProvisionalReceiptApi(prId: string, rejectionReason: string) {
  return ApiClient.post(`/api/v1/provisional-receipts/${prId}/reject`, {
    rejectionReason: rejectionReason.trim(),
  });
}

export { fetchAuthenticatedAttachmentUrl };

export function useProvisionalReceiptEngine(options: {
  companyId?: string;
  editingPr?: any | null;
  submittedFrom?: 'MOBILE' | 'WEB';
  onSubmitted?: () => void;
}) {
  const { companyId, editingPr, submittedFrom = 'MOBILE', onSubmitted } = options;
  const { user } = useAuth();
  const { showToast } = useToast();

  const [prNumber, setPrNumber] = useState<string>(editingPr?.prNumber || '');
  const [receiptDate, setReceiptDate] = useState<string>(
    editingPr?.receiptDate ? String(editingPr.receiptDate).slice(0, 10) : new Date().toISOString().slice(0, 10),
  );
  const [selectedDealer, setSelectedDealer] = useState<any | null>(editingPr?.dealer || null);
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CHEQUE' | 'DD' | 'ONLINE' | 'OTHER'>(
    (editingPr?.paymentMethod as any) || 'CASH',
  );
  const [banks, setBanks] = useState<any[]>([]);
  const [bankAccountId, setBankAccountId] = useState<string>(editingPr?.bankAccountId || '');
  const [bankName, setBankName] = useState<string>(editingPr?.bankName || '');
  const [referenceNumber, setReferenceNumber] = useState<string>(editingPr?.paymentReferenceNumber || '');
  const [schemes, setSchemes] = useState<any[]>([]);
  const [schemeId, setSchemeId] = useState<string>(editingPr?.schemeId || '');
  const [amount, setAmount] = useState<string>(editingPr?.totalAmount ? String(Number(editingPr.totalAmount)) : '');
  const [remarks, setRemarks] = useState<string>(editingPr?.remarks || '');

  const [attachments, setAttachments] = useState<PrUploadedAttachment[]>(() =>
    (editingPr?.attachments || []).map((a: any) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      url: a.url || `/api/v1/attachments/${a.id}/file`,
    })),
  );
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    const loadRef = async () => {
      try {
        const schemeQuery = companyId && companyId !== 'ALL' ? `?companyId=${encodeURIComponent(companyId)}` : '';
        const [numRes, bankRes, schemeRes] = await Promise.all([
          !editingPr ? ApiClient.get<any>('/api/v1/provisional-receipts/next-number') : Promise.resolve(null),
          ApiClient.get<any>('/api/v1/financial-transactions/bank-accounts').catch(() => ({ data: [] })),
          ApiClient.get<any>(`/api/v1/pricing/schemes${schemeQuery}`).catch(() =>
            ApiClient.get<any>('/api/v1/pricing/schemes/active').catch(() => ({ data: [] })),
          ),
        ]);
        if (!active) return;
        if (numRes?.data?.prNumber) setPrNumber(numRes.data.prNumber);
        const bankList = Array.isArray(bankRes?.data) ? bankRes.data : (bankRes?.data as any)?.data || [];
        setBanks(bankList);
        const scList = Array.isArray(schemeRes?.data) ? schemeRes.data : (schemeRes?.data as any)?.data || [];
        setSchemes(scList);
      } catch {
        // ignore
      }
    };
    loadRef();
    return () => {
      active = false;
    };
  }, [companyId, editingPr]);

  const uploadFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      setUploading(true);
      setUploadProgress(15);
      try {
        const files = Array.from(fileList);
        const uploaded: PrUploadedAttachment[] = [];
        for (let i = 0; i < files.length; i++) {
          const raw = files[i]!;
          const compressed = await compressImageFile(raw);
          setUploadProgress(Math.round(((i + 0.5) / files.length) * 85));
          const fd = new FormData();
          fd.append('file', compressed);
          fd.append('entityType', 'PROVISIONAL_RECEIPT');
          if (editingPr?.id) fd.append('provisionalReceiptId', editingPr.id);
          const res = await ApiClient.uploadFile<any>('/api/v1/attachments/upload', fd);
          const previewUrl = compressed.type.startsWith('image/') ? URL.createObjectURL(compressed) : undefined;
          uploaded.push({
            id: res.data.id,
            fileName: res.data.fileName,
            mimeType: res.data.mimeType,
            url: res.data.url,
            previewUrl,
          });
        }
        setUploadProgress(100);
        setAttachments((prev) => [...prev, ...uploaded]);
        showToast({
          type: 'success',
          title: 'Evidence Uploaded',
          message: `${uploaded.length} file(s) attached and persisted.`,
        });
      } catch (err: any) {
        showToast({
          type: 'error',
          title: 'Upload Failed',
          message: err?.message || 'Unable to upload attachment. Only JPG/PNG/WEBP/PDF up to 10MB allowed.',
        });
      } finally {
        setUploading(false);
        setTimeout(() => setUploadProgress(0), 500);
      }
    },
    [editingPr?.id, showToast],
  );

  const removeAttachment = useCallback(async (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
    try {
      await ApiClient.delete(`/api/v1/attachments/${id}`);
    } catch {
      // ignore if already removed
    }
  }, []);

  const submitPr = useCallback(async (): Promise<any | null> => {
    if (!selectedDealer?.id) {
      showToast({ type: 'error', title: 'Dealer Required', message: 'Please select a Dealer.' });
      return null;
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0) {
      showToast({ type: 'error', title: 'Amount Required', message: 'Enter a valid collection amount greater than zero.' });
      return null;
    }
    if (paymentMethod !== 'CASH' && !bankAccountId && !bankName.trim()) {
      showToast({
        type: 'error',
        title: 'Bank Required',
        message: 'Select a bank account or enter bank name for non-cash receipts.',
      });
      return null;
    }

    setSubmitting(true);
    try {
      const selectedBank = banks.find((b) => b.id === bankAccountId);
      const selectedScheme = schemes.find((s) => s.id === schemeId);
      const attachmentIds = attachments.map((a) => a.id);
      const payload = {
        companyId: companyId && companyId !== 'ALL' ? companyId : undefined,
        prNumber: prNumber.trim() || undefined,
        receiptDate,
        issueDate: receiptDate,
        partyDealerId: selectedDealer.id,
        receivedFrom: stripEntityCode(selectedDealer.name) || selectedDealer.name,
        salesOfficerId: user?.id,
        paymentMethod,
        bankAccountId: paymentMethod === 'CASH' ? undefined : bankAccountId || undefined,
        bankName: paymentMethod === 'CASH' ? undefined : selectedBank?.bankName || bankName.trim() || undefined,
        paymentReferenceNumber: paymentMethod === 'CASH' ? undefined : referenceNumber.trim() || undefined,
        schemeId: schemeId || undefined,
        schemeName: selectedScheme?.shortCode || selectedScheme?.code || selectedScheme?.name || (schemeId ? editingPr?.schemeName : undefined) || undefined,
        totalAmount: numAmount,
        remarks: remarks.trim() || undefined,
        attachmentIds,
        attachmentUrl: attachments[0]?.url,
        submittedFrom,
        autoPost: false,
      };

      let res: any;
      if (editingPr?.id) {
        res = await ApiClient.post(`/api/v1/provisional-receipts/${editingPr.id}/resubmit`, payload);
        showToast({
          type: 'success',
          title: 'PR Resubmitted',
          message: `PR ${editingPr.prNumber} was updated and resubmitted for Finance/Admin approval.`,
        });
      } else {
        res = await ApiClient.post('/api/v1/provisional-receipts', payload);
        showToast({
          type: 'success',
          title: 'PR Submitted for Approval',
          message:
            attachmentIds.length > 0
              ? `PR ${res.data?.prNumber || prNumber} submitted with ${attachmentIds.length} attachment(s).`
              : `PR ${res.data?.prNumber || prNumber} submitted without supporting attachment.`,
        });
      }
      onSubmitted?.();
      return res?.data || true;
    } catch (err: any) {
      showToast({
        type: 'error',
        title: 'PR Submission Failed',
        message: err?.message || 'Unable to submit Provisional Receipt.',
      });
      return null;
    } finally {
      setSubmitting(false);
    }
  }, [
    selectedDealer,
    amount,
    attachments,
    paymentMethod,
    bankAccountId,
    bankName,
    banks,
    schemes,
    schemeId,
    companyId,
    prNumber,
    receiptDate,
    user?.id,
    referenceNumber,
    remarks,
    submittedFrom,
    editingPr,
    showToast,
    onSubmitted,
  ]);

  return {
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
    uploadFiles,
    removeAttachment,
    submitting,
    submitPr,
  };
}
