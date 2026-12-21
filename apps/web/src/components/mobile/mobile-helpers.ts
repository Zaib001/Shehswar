/**
 * SHEHSWAR ONE360 — Shared Mobile Workspace Helpers
 *
 * Uses the exact same canonical status labels, currency formatting, code stripping,
 * client-side image compression, and authenticated attachment loading across Mobile & Web.
 */

export function fmtPkr(val?: number | string | null): string {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 'PKR 0';
  return `PKR ${Math.round(n).toLocaleString('en-PK')}`;
}

export function fmtDate(val?: string | Date | null): string {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function getSalesOrderStatusMeta(status?: string | null): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  const s = String(status || '').toUpperCase();
  switch (s) {
    case 'PENDING_RM_APPROVAL':
      return { label: 'Pending RM Approval', bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' };
    case 'PENDING_ADMIN_APPROVAL':
      return { label: 'Pending Admin Approval', bg: '#EFF6FF', color: '#1D4ED8', border: '#BFDBFE' };
    case 'PENDING':
      return { label: 'Pending Approval', bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' };
    case 'CREDIT_HOLD':
      return { label: 'Credit Hold', bg: '#FEF2F2', color: '#B91C1C', border: '#FECACA' };
    case 'APPROVED':
      return { label: 'Approved', bg: '#ECFDF5', color: '#047857', border: '#A7F3D0' };
    case 'CONVERTED_TO_SALE':
      return { label: 'Invoiced / Dispatched', bg: '#F0FDFA', color: '#0F766E', border: '#99F6E4' };
    case 'REJECTED_BY_RM':
      return { label: 'Rejected by RM', bg: '#FEF2F2', color: '#DC2626', border: '#FECACA' };
    case 'REJECTED_BY_ADMIN':
      return { label: 'Rejected by Admin', bg: '#FEF2F2', color: '#DC2626', border: '#FECACA' };
    case 'REJECTED':
      return { label: 'Rejected', bg: '#FEF2F2', color: '#DC2626', border: '#FECACA' };
    default:
      return { label: s || 'Unknown', bg: '#F1F5F9', color: '#475569', border: '#CBD5E1' };
  }
}

export function getPrStatusMeta(status?: string | null): {
  label: string;
  bg: string;
  color: string;
  border: string;
} {
  const s = String(status || '').toUpperCase();
  switch (s) {
    case 'PENDING_APPROVAL':
    case 'PENDING_ALLOCATION':
    case 'DRAFT':
      return { label: 'Pending Approval', bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' };
    case 'POSTED':
      return { label: 'Approved & Posted', bg: '#ECFDF5', color: '#047857', border: '#A7F3D0' };
    case 'REJECTED':
      return { label: 'Rejected', bg: '#FEF2F2', color: '#DC2626', border: '#FECACA' };
    case 'REVERSED':
    case 'CANCELLED':
      return { label: s === 'REVERSED' ? 'Reversed' : 'Cancelled', bg: '#F1F5F9', color: '#64748B', border: '#CBD5E1' };
    default:
      return { label: s || 'Pending', bg: '#F1F5F9', color: '#475569', border: '#CBD5E1' };
  }
}

/**
 * Compresses large mobile camera photos cleanly in-browser before multipart upload.
 * Non-image files (e.g. PDFs) pass through untouched.
 */
export async function compressImageFile(file: File, maxDimension = 1600, quality = 0.8): Promise<File> {
  if (!file.type.startsWith('image/') || file.size < 350 * 1024) {
    return file;
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxDimension || height > maxDimension) {
        const ratio = Math.min(maxDimension / width, maxDimension / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) {
            resolve(file);
            return;
          }
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' }));
        },
        'image/jpeg',
        quality,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

/**
 * Fetches an authenticated attachment (JWT Bearer header) as an object URL for secure preview.
 */
export async function fetchAuthenticatedAttachmentUrl(attachmentPath: string): Promise<string | null> {
  if (!attachmentPath) return null;
  if (attachmentPath.startsWith('data:') || attachmentPath.startsWith('blob:')) return attachmentPath;
  try {
    const token = typeof window !== 'undefined' ? localStorage.getItem('shehswar_token') : null;
    const companyId = typeof window !== 'undefined' ? localStorage.getItem('shehswar_active_company') : null;
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (companyId) headers['X-Company-ID'] = companyId;
    const res = await fetch(attachmentPath, { headers });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}
