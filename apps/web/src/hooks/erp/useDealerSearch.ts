'use client';

/**
 * SHEHSWAR ONE360 — Shared Canonical Dealer Search Hook (Web & Mobile)
 *
 * Queries GET /api/v1/dealers?search=... (territory-aware, multi-keyword fuzzy search,
 * Geo-RBAC & company-isolated on backend) and strips internal entity codes for display.
 */
import { useState, useEffect, useCallback } from 'react';
import { ApiClient } from '../../lib/api-client';
import { stripEntityCode } from '../../lib/display-cleanup';

export interface DealerSearchOptions {
  companyId?: string;
  salesOfficerId?: string;
  limit?: number;
  debounceMs?: number;
  enabled?: boolean;
}

export function formatDealerLabel(dealer: any): string {
  if (!dealer) return '';
  const name = stripEntityCode(dealer.name) || dealer.name || '';
  const shop = dealer.businessName ? stripEntityCode(dealer.businessName) : '';
  if (shop && shop.toLowerCase() !== name.toLowerCase()) {
    return `${name} — ${shop}`;
  }
  return name;
}

export function formatDealerSubline(dealer: any): string {
  if (!dealer) return '';
  return [
    dealer.territory?.name || dealer.territoryName,
    dealer.address || dealer.city,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function useDealerSearch(options: DealerSearchOptions = {}) {
  const {
    companyId,
    salesOfficerId,
    limit = 40,
    debounceMs = 180,
    enabled = true,
  } = options;

  const [query, setQuery] = useState('');
  const [dealers, setDealers] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchDealers = useCallback(
    async (searchText: string) => {
      if (!enabled) return;
      setLoading(true);
      try {
        const qs = new URLSearchParams({ limit: String(limit) });
        if (searchText.trim()) qs.set('search', searchText.trim());
        if (companyId && companyId !== 'ALL') qs.set('companyId', companyId);
        if (salesOfficerId) qs.set('salesOfficerId', salesOfficerId);
        const res = await ApiClient.get<any>(`/api/v1/dealers?${qs.toString()}`);
        const rows = Array.isArray(res.data) ? res.data : (res.data as any)?.data || [];
        setDealers(rows);
      } catch {
        setDealers([]);
      } finally {
        setLoading(false);
      }
    },
    [companyId, salesOfficerId, limit, enabled],
  );

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => {
      fetchDealers(query);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [query, debounceMs, enabled, fetchDealers]);

  return {
    query,
    setQuery,
    dealers,
    loading,
    reload: () => fetchDealers(query),
  };
}
