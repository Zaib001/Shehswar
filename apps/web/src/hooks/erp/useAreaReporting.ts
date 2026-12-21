'use client';

/**
 * SHEHSWAR ONE360 — Shared Canonical 38-Report Area Accounts Engine Hook (Web & Mobile)
 *
 * Powers BOTH Desktop AreaReportingWorkspace and Mobile Regional Manager's 38-Report Directory
 * from ONE functional implementation:
 * - GET /api/v1/area-reporting/catalog (all 38 reports across Collection, Sales, Ledgers, Others)
 * - GET /api/v1/area-reporting/filters (cascading Geo-RBAC dependent filter options)
 * - GET /api/v1/area-reporting/dashboard (16-KPI Area Accounts dashboard)
 * - GET /api/v1/area-reporting/reports/:reportKey (paginated + full unpaginated export)
 * - PDF Export, Print Preview, Direct Print, and Excel Export via lib/area-reporting-export.ts
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useCompany } from '../../context/company-context';
import { resolveCompanyBranding } from '../../lib/company-branding';
import {
  directPrintAreaReport,
  exportAreaReportToExcel,
  exportAreaReportToPdf,
  generateAreaReportHtml,
  AreaReportExportPayload,
} from '../../lib/area-reporting-export';

export type AreaReportCategory = 'COLLECTION' | 'SALES' | 'LEDGERS' | 'OTHERS';

export interface AreaCatalogReport {
  key: string;
  category: AreaReportCategory;
  title: string;
  description: string;
  landscape?: boolean;
  supportsExpandable?: boolean;
  separatePagesPdf?: boolean;
}

export interface AreaReportFilterState {
  financialYear: string;
  fromDate: string;
  toDate: string;
  province: string;
  regionIds: string[];
  zoneIds: string[];
  territoryIds: string[];
  salesOfficerIds: string[];
  dealerIds: string[];
  schemes: string[];
  productIds: string[];
  productCategories: string[];
  packSizes: string[];
  warehouseIds: string[];
  paymentMethods: string[];
  bankAccountIds: string[];
  statuses: string[];
  invoiceNumber: string;
  prNumber: string;
  prNumberFrom: string;
  prNumberTo: string;
  agingBuckets: string;
  search: string;
}

export interface InitialAreaGeoContext {
  regionId?: string | null;
  regionName?: string;
  zoneId?: string | null;
  zoneName?: string;
  territoryId?: string | null;
  territoryName?: string;
  dealerId?: string | null;
  dealerName?: string;
}

export const EMPTY_AREA_REPORT_FILTER: AreaReportFilterState = {
  financialYear: 'ALL',
  fromDate: '',
  toDate: '',
  province: '',
  regionIds: [],
  zoneIds: [],
  territoryIds: [],
  salesOfficerIds: [],
  dealerIds: [],
  schemes: [],
  productIds: [],
  productCategories: [],
  packSizes: [],
  warehouseIds: [],
  paymentMethods: [],
  bankAccountIds: [],
  statuses: [],
  invoiceNumber: '',
  prNumber: '',
  prNumberFrom: '',
  prNumberTo: '',
  agingBuckets: '30,60,90,120',
  search: '',
};

export const AREA_REPORT_CATEGORIES: Array<{ id: AreaReportCategory; label: string; color: string }> = [
  { id: 'COLLECTION', label: 'Collection', color: '#059669' },
  { id: 'SALES', label: 'Sales', color: '#2563eb' },
  { id: 'LEDGERS', label: 'Ledgers', color: '#7c3aed' },
  { id: 'OTHERS', label: 'Others', color: '#475569' },
];

export function useAreaReporting(options?: {
  initialGeoContext?: InitialAreaGeoContext;
  initialCategory?: AreaReportCategory;
  initialReportKey?: string | null;
  companyIdOverride?: string;
  autoLoadDashboard?: boolean;
}) {
  const { activeCompany, activeCompanyId } = useCompany();
  const effectiveCompanyId = options?.companyIdOverride || activeCompanyId;
  const branding = resolveCompanyBranding({
    company: activeCompany,
    defaultDivision: 'Geographical Area Accounts & Reporting',
  });

  const [catalog, setCatalog] = useState<AreaCatalogReport[]>([]);
  const [activeCategory, setActiveCategory] = useState<AreaReportCategory>(options?.initialCategory || 'COLLECTION');
  const [activeReportKey, setActiveReportKey] = useState<string | null>(options?.initialReportKey ?? null);
  const [directorySearch, setDirectorySearch] = useState('');

  const [filters, setFilters] = useState<AreaReportFilterState>(() => ({
    ...EMPTY_AREA_REPORT_FILTER,
    regionIds: options?.initialGeoContext?.regionId ? [options.initialGeoContext.regionId] : [],
    zoneIds: options?.initialGeoContext?.zoneId ? [options.initialGeoContext.zoneId] : [],
    territoryIds: options?.initialGeoContext?.territoryId ? [options.initialGeoContext.territoryId] : [],
    dealerIds: options?.initialGeoContext?.dealerId ? [options.initialGeoContext.dealerId] : [],
  }));

  useEffect(() => {
    if (options?.initialCategory) {
      setActiveCategory(options.initialCategory);
    }
  }, [options?.initialCategory]);

  useEffect(() => {
    if (options?.initialReportKey !== undefined) {
      setActiveReportKey(options.initialReportKey);
    }
  }, [options?.initialReportKey]);

  useEffect(() => {
    if (!options?.initialGeoContext) return;
    setFilters((prev) => ({
      ...prev,
      regionIds: options.initialGeoContext?.regionId ? [options.initialGeoContext.regionId] : [],
      zoneIds: options.initialGeoContext?.zoneId ? [options.initialGeoContext.zoneId] : [],
      territoryIds: options.initialGeoContext?.territoryId ? [options.initialGeoContext.territoryId] : [],
      dealerIds: options.initialGeoContext?.dealerId ? [options.initialGeoContext.dealerId] : [],
    }));
    setPage(1);
  }, [
    options?.initialGeoContext?.regionId,
    options?.initialGeoContext?.zoneId,
    options?.initialGeoContext?.territoryId,
    options?.initialGeoContext?.dealerId,
  ]);

  const [filterOptions, setFilterOptions] = useState<any>(null);
  const [dashboardData, setDashboardData] = useState<any>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [reportData, setReportData] = useState<any>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [sortBy, setSortBy] = useState<string>('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});
  const [hiddenCols, setHiddenCols] = useState<Record<string, boolean>>({});
  const [navHistory, setNavHistory] = useState<
    Array<{ reportKey: string | null; filters: AreaReportFilterState; label: string }>
  >([]);

  const buildQueryParams = useCallback(
    (
      f: AreaReportFilterState,
      opts?: { exportAll?: boolean; sortByOverride?: string; sortDirOverride?: 'asc' | 'desc'; pageOverride?: number },
    ) => {
      const p = new URLSearchParams();
      if (effectiveCompanyId && effectiveCompanyId !== 'ALL') p.set('companyId', effectiveCompanyId);
      if (f.financialYear && f.financialYear !== 'ALL') p.set('financialYear', f.financialYear);
      if (f.fromDate) p.set('fromDate', f.fromDate);
      if (f.toDate) p.set('toDate', f.toDate);
      if (f.province) p.set('province', f.province);
      if (f.regionIds.length) p.set('regionIds', f.regionIds.join(','));
      if (f.zoneIds.length) p.set('zoneIds', f.zoneIds.join(','));
      if (f.territoryIds.length) p.set('territoryIds', f.territoryIds.join(','));
      if (f.salesOfficerIds.length) p.set('salesOfficerIds', f.salesOfficerIds.join(','));
      if (f.dealerIds.length) p.set('dealerIds', f.dealerIds.join(','));
      if (f.schemes.length) p.set('schemes', f.schemes.join(','));
      if (f.productIds.length) p.set('productIds', f.productIds.join(','));
      if (f.productCategories.length) p.set('productCategories', f.productCategories.join(','));
      if (f.packSizes.length) p.set('packSizes', f.packSizes.join(','));
      if (f.warehouseIds.length) p.set('warehouseIds', f.warehouseIds.join(','));
      if (f.paymentMethods.length) p.set('paymentMethods', f.paymentMethods.join(','));
      if (f.bankAccountIds.length) p.set('bankAccountIds', f.bankAccountIds.join(','));
      if (f.statuses.length) p.set('statuses', f.statuses.join(','));
      if (f.invoiceNumber.trim()) p.set('invoiceNumber', f.invoiceNumber.trim());
      if (f.prNumber.trim()) p.set('prNumber', f.prNumber.trim());
      if (f.prNumberFrom.trim()) p.set('prNumberFrom', f.prNumberFrom.trim());
      if (f.prNumberTo.trim()) p.set('prNumberTo', f.prNumberTo.trim());
      if (f.agingBuckets.trim()) p.set('agingBuckets', f.agingBuckets.trim());
      if (f.search.trim()) p.set('search', f.search.trim());
      const effSort = opts?.sortByOverride ?? sortBy;
      const effDir = opts?.sortDirOverride ?? sortDir;
      if (effSort) p.set('sortBy', effSort);
      if (effDir) p.set('sortDir', effDir);
      if (opts?.exportAll) {
        p.set('exportAll', 'true');
      } else {
        p.set('page', String(opts?.pageOverride ?? page));
        p.set('pageSize', String(pageSize));
      }
      return p.toString();
    },
    [effectiveCompanyId, sortBy, sortDir, page, pageSize],
  );

  // Load full 38-report catalog once
  useEffect(() => {
    ApiClient.get<any>('/api/v1/area-reporting/catalog')
      .then((res) => {
        const d = res.data?.data || res.data || {};
        setCatalog(Array.isArray(d.reports) ? d.reports : []);
      })
      .catch(() => setCatalog([]));
  }, []);

  // Load cascading dependent filter options
  useEffect(() => {
    const p = new URLSearchParams();
    if (effectiveCompanyId && effectiveCompanyId !== 'ALL') p.set('companyId', effectiveCompanyId);
    if (filters.province) p.set('province', filters.province);
    if (filters.regionIds.length) p.set('regionIds', filters.regionIds.join(','));
    if (filters.zoneIds.length) p.set('zoneIds', filters.zoneIds.join(','));
    if (filters.territoryIds.length) p.set('territoryIds', filters.territoryIds.join(','));
    if (filters.salesOfficerIds.length) p.set('salesOfficerIds', filters.salesOfficerIds.join(','));

    ApiClient.get<any>(`/api/v1/area-reporting/filters?${p.toString()}`)
      .then((res) => setFilterOptions(res.data?.data || res.data || null))
      .catch(() => setFilterOptions(null));
  }, [
    effectiveCompanyId,
    filters.province,
    filters.regionIds,
    filters.zoneIds,
    filters.territoryIds,
    filters.salesOfficerIds,
  ]);

  const fetchDashboard = useCallback(async () => {
    setDashboardLoading(true);
    try {
      const qs = buildQueryParams(filters);
      const res = await ApiClient.get<any>(`/api/v1/area-reporting/dashboard?${qs}`);
      setDashboardData(res.data?.data || res.data || null);
    } catch {
      setDashboardData(null);
    } finally {
      setDashboardLoading(false);
    }
  }, [buildQueryParams, filters]);

  const fetchActiveReport = useCallback(async () => {
    if (!activeReportKey) return;
    setReportLoading(true);
    try {
      const qs = buildQueryParams(filters);
      const res = await ApiClient.get<any>(`/api/v1/area-reporting/reports/${activeReportKey}?${qs}`);
      const data = res.data?.data || res.data || null;
      setReportData(data);
      setExpandedRowIds({});
      if (data?.columns) {
        const initHidden: Record<string, boolean> = {};
        for (const c of data.columns) {
          if (c.defaultHidden) initHidden[c.key] = true;
        }
        setHiddenCols(initHidden);
      }
    } catch {
      setReportData(null);
    } finally {
      setReportLoading(false);
    }
  }, [activeReportKey, buildQueryParams, filters]);

  useEffect(() => {
    if (options?.autoLoadDashboard !== false) {
      fetchDashboard();
    }
  }, [fetchDashboard, options?.autoLoadDashboard]);

  useEffect(() => {
    if (activeReportKey) {
      fetchActiveReport();
    } else {
      setReportData(null);
    }
  }, [activeReportKey, fetchActiveReport]);

  const openReport = useCallback(
    (reportKey: string, filterPatch?: Partial<AreaReportFilterState>, pushHistory = true) => {
      if (pushHistory && (activeReportKey || filterPatch)) {
        setNavHistory((prev) => [
          ...prev,
          {
            reportKey: activeReportKey,
            filters: { ...filters },
            label: reportData?.title || 'Area Accounts Dashboard',
          },
        ]);
      }
      const targetCat = catalog.find((r) => r.key === reportKey)?.category;
      if (targetCat) setActiveCategory(targetCat);
      if (filterPatch) {
        setFilters((prev) => ({ ...prev, ...filterPatch }));
      }
      setSortBy('');
      setPage(1);
      setActiveReportKey(reportKey);
    },
    [activeReportKey, catalog, filters, reportData?.title],
  );

  const goBackHistory = useCallback(() => {
    if (navHistory.length === 0) {
      setActiveReportKey(null);
      return;
    }
    const prev = navHistory[navHistory.length - 1]!;
    setNavHistory((h) => h.slice(0, -1));
    setFilters(prev.filters);
    setActiveReportKey(prev.reportKey);
    setPage(1);
  }, [navHistory]);

  const resetFilters = useCallback(() => {
    setFilters({ ...EMPTY_AREA_REPORT_FILTER });
    setPage(1);
  }, []);

  const visibleColumns = useMemo(
    () => (reportData?.columns || []).filter((c: any) => !hiddenCols[c.key]),
    [reportData?.columns, hiddenCols],
  );
  const visibleColKeys = useMemo(() => visibleColumns.map((c: any) => c.key), [visibleColumns]);

  const buildFullExportPayload = useCallback(
    async (reportKeyOverride?: string): Promise<AreaReportExportPayload | null> => {
      const targetKey = reportKeyOverride || activeReportKey || 'LEDGER_AREA_POSITION_DETAIL';
      if (!targetKey) return null;
      setExporting(true);
      try {
        const qs = buildQueryParams(filters, { exportAll: true });
        const res = await ApiClient.get<any>(`/api/v1/area-reporting/reports/${targetKey}?${qs}`);
        const full = res.data?.data || res.data;
        if (!full) return null;
        return {
          reportKey: full.reportKey,
          title: full.title,
          subtitle: full.subtitle,
          landscape: full.landscape,
          separatePagesPdf: full.separatePagesPdf,
          companyName: branding.name,
          companyLogo: branding.logo,
          scopeSummary: full.scopeSummary,
          periodLabel: full.periodLabel,
          appliedFilters: full.appliedFilters || [],
          generatedAt: full.generatedAt,
          notes: full.notes,
          kpis: full.kpis,
          columns: full.columns || [],
          rows: full.rows || [],
          totals: full.totals || {},
          separateSections: full.separateSections,
        };
      } finally {
        setExporting(false);
      }
    },
    [activeReportKey, buildQueryParams, filters, branding.name, branding.logo],
  );

  const downloadPdf = useCallback(
    async (reportKeyOverride?: string) => {
      const payload = await buildFullExportPayload(reportKeyOverride);
      if (!payload) return;
      const colsArg = !reportKeyOverride && activeReportKey ? visibleColKeys : undefined;
      exportAreaReportToPdf(payload, colsArg);
    },
    [buildFullExportPayload, activeReportKey, visibleColKeys],
  );

  const directPrint = useCallback(
    async (reportKeyOverride?: string) => {
      const payload = await buildFullExportPayload(reportKeyOverride);
      if (!payload) return;
      const colsArg = !reportKeyOverride && activeReportKey ? visibleColKeys : undefined;
      directPrintAreaReport(payload, colsArg);
    },
    [buildFullExportPayload, activeReportKey, visibleColKeys],
  );

  const exportExcel = useCallback(
    async (reportKeyOverride?: string) => {
      const payload = await buildFullExportPayload(reportKeyOverride);
      if (!payload) return;
      const colsArg = !reportKeyOverride && activeReportKey ? visibleColKeys : undefined;
      exportAreaReportToExcel(payload, colsArg);
    },
    [buildFullExportPayload, activeReportKey, visibleColKeys],
  );

  const buildPreviewHtml = useCallback(
    async (reportKeyOverride?: string) => {
      const payload = await buildFullExportPayload(reportKeyOverride);
      if (!payload) return null;
      const colsArg = !reportKeyOverride && activeReportKey ? visibleColKeys : undefined;
      return {
        title: `${payload.title} — ${payload.scopeSummary}`,
        html: generateAreaReportHtml(payload, false, colsArg),
      };
    },
    [buildFullExportPayload, activeReportKey, visibleColKeys],
  );

  // Resolved Human-Readable Hierarchy Breadcrumb Path for Synced Navigation
  const hierarchyPath = useMemo(() => {
    const path: Array<{ level: 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER'; id: string; label: string }> = [];
    const rId = filters.regionIds[0];
    if (rId) {
      const rName =
        filterOptions?.regions?.find((r: any) => r.id === rId)?.name ||
        (options?.initialGeoContext?.regionId === rId ? options?.initialGeoContext?.regionName : '') ||
        'Selected Region';
      path.push({ level: 'REGION', id: rId, label: rName });
    }
    const zId = filters.zoneIds[0];
    if (zId) {
      const zName =
        filterOptions?.zones?.find((z: any) => z.id === zId)?.name ||
        (options?.initialGeoContext?.zoneId === zId ? options?.initialGeoContext?.zoneName : '') ||
        'Selected Zone';
      path.push({ level: 'ZONE', id: zId, label: zName });
    }
    const tId = filters.territoryIds[0];
    if (tId) {
      const tName =
        filterOptions?.territories?.find((t: any) => t.id === tId)?.name ||
        (options?.initialGeoContext?.territoryId === tId ? options?.initialGeoContext?.territoryName : '') ||
        'Selected Territory';
      path.push({ level: 'TERRITORY', id: tId, label: tName });
    }
    const dId = filters.dealerIds[0];
    if (dId) {
      const dName =
        filterOptions?.dealers?.find((d: any) => d.id === dId)?.name ||
        (options?.initialGeoContext?.dealerId === dId ? options?.initialGeoContext?.dealerName : '') ||
        'Selected Dealer';
      path.push({ level: 'DEALER', id: dId, label: dName });
    }
    return path;
  }, [filters.regionIds, filters.zoneIds, filters.territoryIds, filters.dealerIds, filterOptions, options?.initialGeoContext]);

  const visibleCatalogReports = useMemo(() => {
    const q = directorySearch.trim().toLowerCase();
    if (q) {
      return catalog.filter(
        (r) => r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q),
      );
    }
    return catalog.filter((r) => r.category === activeCategory);
  }, [catalog, activeCategory, directorySearch]);

  return {
    effectiveCompanyId,
    branding,
    catalog,
    activeCategory,
    setActiveCategory,
    activeReportKey,
    setActiveReportKey,
    directorySearch,
    setDirectorySearch,
    visibleCatalogReports,
    filters,
    setFilters,
    resetFilters,
    filterOptions,
    dashboardData,
    dashboardLoading,
    fetchDashboard,
    reportData,
    reportLoading,
    fetchActiveReport,
    exporting,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    page,
    setPage,
    pageSize,
    setPageSize,
    expandedRowIds,
    setExpandedRowIds,
    hiddenCols,
    setHiddenCols,
    visibleColumns,
    visibleColKeys,
    navHistory,
    setNavHistory,
    openReport,
    goBackHistory,
    buildQueryParams,
    buildFullExportPayload,
    buildPreviewHtml,
    downloadPdf,
    directPrint,
    exportExcel,
    hierarchyPath,
  };
}
