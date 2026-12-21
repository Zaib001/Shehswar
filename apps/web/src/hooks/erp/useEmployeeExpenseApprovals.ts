'use client';

/**
 * SHEHSWAR ONE360 — Shared Canonical Employee Expense Approval Hook (Web & Mobile)
 *
 * Regional Managers approve/reject employee expenses strictly within their assigned region;
 * Admins have company-wide approval access.
 * Endpoints:
 * - GET   /api/v1/employee-cost/expenses?status=...
 * - PATCH /api/v1/employee-cost/expenses/:id/approve
 * - PATCH /api/v1/employee-cost/expenses/:id/reject
 */
import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useToast } from '../../context/toast-context';

export interface EmployeeExpenseApprovalItem {
  id: string;
  expenseType: 'GENERAL_EXPENSE' | 'VEHICLE_EXPENSE';
  voucherNumber: string;
  expenseDate: string;
  employeeId?: string | null;
  employeeName: string;
  category: string;
  description: string;
  amount: number;
  approvalStatus: string;
  overrideReason?: string | null;
}

export function useEmployeeExpenseApprovals(options?: {
  companyId?: string;
  statusFilter?: string;
  enabled?: boolean;
}) {
  const { companyId, statusFilter = 'PENDING_APPROVAL', enabled = true } = options || {};
  const { showToast } = useToast();
  const [expenses, setExpenses] = useState<EmployeeExpenseApprovalItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadExpenses = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (companyId && companyId !== 'ALL') qs.set('companyId', companyId);
      if (statusFilter) qs.set('status', statusFilter);
      const res = await ApiClient.get<any>(`/api/v1/employee-cost/expenses?${qs.toString()}`);
      const list = Array.isArray(res.data) ? res.data : (res.data as any)?.data || [];
      setExpenses(list);
    } catch {
      setExpenses([]);
    } finally {
      setLoading(false);
    }
  }, [companyId, statusFilter, enabled]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  const approveExpense = useCallback(
    async (item: EmployeeExpenseApprovalItem, remarks?: string) => {
      setBusyId(item.id);
      try {
        await ApiClient.patch(`/api/v1/employee-cost/expenses/${item.id}/approve`, {
          expenseType: item.expenseType,
          remarks,
        });
        showToast({
          type: 'success',
          title: 'Expense Approved',
          message: `${item.voucherNumber} (${item.employeeName}) approved.`,
        });
        await loadExpenses();
        return true;
      } catch (err: any) {
        showToast({
          type: 'error',
          title: 'Approval Failed',
          message: err?.message || 'Unable to approve employee expense.',
        });
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [loadExpenses, showToast],
  );

  const rejectExpense = useCallback(
    async (item: EmployeeExpenseApprovalItem, reason: string) => {
      const clean = reason.trim();
      if (!clean) {
        showToast({ type: 'error', title: 'Reason Required', message: 'Please enter a rejection reason.' });
        return false;
      }
      setBusyId(item.id);
      try {
        await ApiClient.patch(`/api/v1/employee-cost/expenses/${item.id}/reject`, {
          expenseType: item.expenseType,
          reason: clean,
        });
        showToast({
          type: 'success',
          title: 'Expense Rejected',
          message: `${item.voucherNumber} (${item.employeeName}) rejected.`,
        });
        await loadExpenses();
        return true;
      } catch (err: any) {
        showToast({
          type: 'error',
          title: 'Rejection Failed',
          message: err?.message || 'Unable to reject employee expense.',
        });
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [loadExpenses, showToast],
  );

  return {
    expenses,
    loading,
    busyId,
    approveExpense,
    rejectExpense,
    reload: loadExpenses,
  };
}
