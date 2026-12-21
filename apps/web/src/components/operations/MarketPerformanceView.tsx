'use client';

/**
 * SHEHSWAR ONE360 - Interactive Market Performance & Hierarchical Drill-Down Dashboard
 *
 * Implements the complete 6-tier top-down and bottom-up drill-down path:
 * Tier 1: Group (Punjab Total)
 *   ↓
 * Tier 2: Region (Business Manager)
 *   ↓
 * Tier 3: Zone (Area Manager)
 *   ↓
 * Tier 4: Territory (Sales Officer)
 *   ↓
 * Tier 5: Sales Officer Network
 *   ↓
 * Tier 6: Dealer Performance Card (Targets, Credit Snapshot, Products & Invoices)
 *
 * Consistent with Enterprise Design System:
 * - Theme tokens: var(--bg-surface), var(--text-primary), var(--border-subtle), var(--brand-primary)
 * - Zero hardcoded icons / emojis -> Standardized Lucide-based Icon components
 * - Instant View & Download PDF reports across all 6 tiers with official executive formatting
 * - 100% Live DB querying with hierarchy fallback and multi-period presets (This Month, Last Month, YTD, All Time, Custom)
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { ApiClient } from '../../lib/api-client';
import { useCompany } from '../../context/company-context';
import {
  Button,
  PdfViewerModal,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
} from '../ui';
import { SalesInvoiceModal } from './SalesInvoiceModal';
import { DealerLedgerModal } from './DealerLedgerModal';
import { AreaReportingWorkspace } from './AreaReportingWorkspace';
import {
  SalesInvoiceExportData,
  exportMarketPerformancePdf,
  generateMarketPerformanceHtml,
  MarketPerformancePdfData,
} from '../../lib/pdf-export';
import { stripEntityCode, formatCollectionPercent } from '../../lib/display-cleanup';
import {
  IconTrendingUp,
  IconPackage,
  IconRefresh,
  IconShield,
  IconChevronRight,
  IconArrowLeft,
  IconArrowRight,
  IconEye,
  IconSearch,
  IconAlertTriangle,
  IconMapPin,
  IconUser,
  IconCreditCard,
  IconDownload,
  IconFileText,
} from '../icons';

interface BreadcrumbItem {
  level: 'GROUP' | 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER';
  id?: string;
  name: string;
  code?: string;
}

type PeriodPreset = 'THIS_MONTH' | 'LAST_MONTH' | 'YTD' | 'ALL_TIME' | 'CUSTOM';

export const MarketPerformanceView: React.FC = () => {
  const { activeCompanyId } = useCompany();
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Period state (Default to ALL_TIME so Sales, Collection, and Outstanding reconcile across full history)
  const now = new Date();
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('ALL_TIME');
  const [selectedMonth, setSelectedMonth] = useState<number>(now.getMonth() + 1);
  const [selectedYear, setSelectedYear] = useState<number>(now.getFullYear());

  // Search filter inside active tier table
  const [tableSearch, setTableSearch] = useState<string>('');

  // Navigation hierarchy state (Strictly 5 Tiers: Province -> Region -> Zone -> Territory -> Dealer)
  const [currentLevel, setCurrentLevel] = useState<'GROUP' | 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER'>('GROUP');
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [selectedTerritoryId, setSelectedTerritoryId] = useState<string | null>(null);
  const [selectedDealerId, setSelectedDealerId] = useState<string | null>(null);

  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([
    { level: 'GROUP', name: 'Punjab Provincial Total' },
  ]);

  // Data payload for currently active level
  const [performanceData, setPerformanceData] = useState<any>(null);

  // Invoice modal preview state
  const [activeInvoice, setActiveInvoice] = useState<SalesInvoiceExportData | null>(null);
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState<boolean>(false);

  // In-App PDF Viewer modal state
  const [isPdfViewerOpen, setIsPdfViewerOpen] = useState<boolean>(false);
  const [pdfViewerHtml, setPdfViewerHtml] = useState<string>('');
  const [pdfViewerTitle, setPdfViewerTitle] = useState<string>('Market Performance Report');

  // Dealer Ledger Modal state for direct Tier 4 inspection
  const [selectedDealerForLedger, setSelectedDealerForLedger] = useState<any | null>(null);
  const [dealerLedgerViewMode, setDealerLedgerViewMode] = useState<'ALL' | 'SCHEME_ONLY'>('ALL');
  const [dealerLedgerInitialScheme, setDealerLedgerInitialScheme] = useState<string>('ALL');

  // Separate top-level Market Performance View Mode: Hierarchy vs Area Accounts & Reports (38) vs Scheme-Wise Ledger
  const [activeMainTab, setActiveMainTab] = useState<'HIERARCHY' | 'AREA_REPORTS' | 'SCHEME_LEDGER'>('HIERARCHY');
  const [areaReportInitialCat, setAreaReportInitialCat] = useState<'COLLECTION' | 'SALES' | 'LEDGERS' | 'OTHERS'>('COLLECTION');
  const [areaReportInitialKey, setAreaReportInitialKey] = useState<string | null>(null);
  const [schemeLedgerData, setSchemeLedgerData] = useState<any | null>(null);
  const [schemeLedgerLoading, setSchemeLedgerLoading] = useState<boolean>(false);
  const [selectedSchemeCode, setSelectedSchemeCode] = useState<string>('ALL');
  const [schemeTerritoryFilter, setSchemeTerritoryFilter] = useState<string>('');
  const [schemeDealerFilter, setSchemeDealerFilter] = useState<string>('');
  const [schemeSearch, setSchemeSearch] = useState<string>('');

  // Sales Officer Ledger Drawer / Modal state
  const [officerLedgerData, setOfficerLedgerData] = useState<any | null>(null);
  const [officerLedgerLoading, setOfficerLedgerLoading] = useState<boolean>(false);

  const openOfficerLedger = async (officerId: string) => {
    if (!officerId || officerId === 'UNASSIGNED') return;
    setOfficerLedgerLoading(true);
    try {
      const periodQuery = buildPeriodParams();
      const res = await ApiClient.get<any>(`/api/v1/market-performance/officer/${officerId}?${periodQuery}`);
      setOfficerLedgerData((res as any)?.data || res);
    } catch {
      setOfficerLedgerData(null);
    } finally {
      setOfficerLedgerLoading(false);
    }
  };

  // Build query string based on active period preset
  const buildPeriodParams = useCallback(() => {
    const compParam = activeCompanyId && activeCompanyId !== 'ALL' ? `&companyId=${encodeURIComponent(activeCompanyId)}` : '';
    if (periodPreset === 'THIS_MONTH') {
      return `month=${now.getMonth() + 1}&year=${now.getFullYear()}&period=THIS_MONTH${compParam}`;
    }
    if (periodPreset === 'LAST_MONTH') {
      return `period=LAST_MONTH&year=${now.getFullYear()}${compParam}`;
    }
    if (periodPreset === 'YTD') {
      return `period=YTD&year=${selectedYear}${compParam}`;
    }
    if (periodPreset === 'ALL_TIME') {
      return `period=ALL_TIME&allTime=true${compParam}`;
    }
    return `month=${selectedMonth}&year=${selectedYear}${compParam}`;
  }, [periodPreset, selectedMonth, selectedYear, activeCompanyId]);

  // Fetch performance data depending on current level
  const fetchPerformance = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const periodQuery = buildPeriodParams();
      let endpoint = `/api/v1/market-performance/group?${periodQuery}`;

      if (currentLevel === 'REGION' && selectedRegionId) {
        endpoint = `/api/v1/market-performance/region/${selectedRegionId}?${periodQuery}`;
      } else if (currentLevel === 'ZONE' && selectedZoneId) {
        endpoint = `/api/v1/market-performance/zone/${selectedZoneId}?${periodQuery}`;
      } else if (currentLevel === 'TERRITORY' && selectedTerritoryId) {
        endpoint = `/api/v1/market-performance/territory/${selectedTerritoryId}?${periodQuery}`;
      } else if (currentLevel === 'DEALER' && selectedDealerId) {
        endpoint = `/api/v1/market-performance/dealer/${selectedDealerId}?${periodQuery}`;
      }

      const res = await ApiClient.get<any>(endpoint);
      if (res.data) {
        setPerformanceData(res.data);
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load performance metrics from server');
    } finally {
      setLoading(false);
    }
  }, [currentLevel, selectedRegionId, selectedZoneId, selectedTerritoryId, selectedDealerId, buildPeriodParams, activeCompanyId]);

  useEffect(() => {
    fetchPerformance();
  }, [fetchPerformance]);

  // Fetch Scheme-Wise Ledger whenever Scheme-Wise Ledger option is active or its filters change
  const fetchSchemeLedger = useCallback(async () => {
    setSchemeLedgerLoading(true);
    try {
      const periodQuery = buildPeriodParams();
      const extra = new URLSearchParams();
      extra.set('scheme', selectedSchemeCode || 'ALL');
      if (schemeTerritoryFilter) extra.set('territoryId', schemeTerritoryFilter);
      if (schemeDealerFilter) extra.set('dealerId', schemeDealerFilter);
      if (schemeSearch.trim()) extra.set('search', schemeSearch.trim());
      const res = await ApiClient.get<any>(
        `/api/v1/market-performance/scheme-ledger?${periodQuery}&${extra.toString()}`,
      );
      setSchemeLedgerData((res as any)?.data || res || null);
    } catch {
      setSchemeLedgerData(null);
    } finally {
      setSchemeLedgerLoading(false);
    }
  }, [buildPeriodParams, selectedSchemeCode, schemeTerritoryFilter, schemeDealerFilter, schemeSearch]);

  useEffect(() => {
    if (activeMainTab === 'SCHEME_LEDGER') {
      fetchSchemeLedger();
    }
  }, [activeMainTab, fetchSchemeLedger]);

  // Reset scheme dealer/territory filters when active company switches
  useEffect(() => {
    setSelectedSchemeCode('ALL');
    setSchemeTerritoryFilter('');
    setSchemeDealerFilter('');
  }, [activeCompanyId]);

  // Navigation Handlers
  const navigateToGroup = () => {
    setCurrentLevel('GROUP');
    setSelectedRegionId(null);
    setSelectedZoneId(null);
    setSelectedTerritoryId(null);
    setSelectedDealerId(null);
    setTableSearch('');
    setBreadcrumbs([{ level: 'GROUP', name: 'Punjab Provincial Total' }]);
  };

  const navigateToRegion = (regionId: string, regionName: string, regionCode?: string) => {
    setSelectedRegionId(regionId);
    setSelectedZoneId(null);
    setSelectedTerritoryId(null);
    setSelectedDealerId(null);
    setCurrentLevel('REGION');
    setTableSearch('');
    setBreadcrumbs([
      { level: 'GROUP', name: 'Punjab Provincial Total' },
      { level: 'REGION', id: regionId, name: regionName, code: regionCode },
    ]);
  };

  const navigateToZone = (zoneId: string, zoneName: string, zoneCode?: string) => {
    setSelectedZoneId(zoneId);
    setSelectedTerritoryId(null);
    setSelectedDealerId(null);
    setCurrentLevel('ZONE');
    setTableSearch('');
    setBreadcrumbs((prev) => [
      ...prev.slice(0, 2),
      { level: 'ZONE', id: zoneId, name: zoneName, code: zoneCode },
    ]);
  };

  const navigateToTerritory = (territoryId: string, territoryName: string, territoryCode?: string) => {
    setSelectedTerritoryId(territoryId);
    setSelectedDealerId(null);
    setCurrentLevel('TERRITORY');
    setTableSearch('');
    setBreadcrumbs((prev) => [
      ...prev.slice(0, 3),
      { level: 'TERRITORY', id: territoryId, name: territoryName, code: territoryCode },
    ]);
  };



  const navigateToDealer = (dealerId: string, dealerName: string, dealerCode?: string) => {
    setSelectedDealerId(dealerId);
    setCurrentLevel('DEALER');
    setTableSearch('');
    setBreadcrumbs((prev) => {
      const terrIdx = prev.findIndex((b) => b.level === 'TERRITORY');
      if (terrIdx !== -1) {
        return [
          ...prev.slice(0, terrIdx + 1),
          { level: 'DEALER', id: dealerId, name: dealerName, code: dealerCode },
        ];
      }
      return [
        ...prev.slice(0, 4),
        { level: 'DEALER', id: dealerId, name: dealerName, code: dealerCode },
      ];
    });
  };

  const handleBreadcrumbClick = (item: BreadcrumbItem, index: number) => {
    if (index === breadcrumbs.length - 1) return;
    setTableSearch('');
    if (item.level === 'GROUP') navigateToGroup();
    else if (item.level === 'REGION' && item.id) {
      setSelectedRegionId(item.id);
      setSelectedZoneId(null);
      setSelectedTerritoryId(null);
      setSelectedDealerId(null);
      setCurrentLevel('REGION');
      setBreadcrumbs(breadcrumbs.slice(0, 2));
    } else if (item.level === 'ZONE' && item.id) {
      setSelectedZoneId(item.id);
      setSelectedTerritoryId(null);
      setSelectedDealerId(null);
      setCurrentLevel('ZONE');
      setBreadcrumbs(breadcrumbs.slice(0, 3));
    } else if (item.level === 'TERRITORY' && item.id) {
      setSelectedTerritoryId(item.id);
      setSelectedDealerId(null);
      setCurrentLevel('TERRITORY');
      setBreadcrumbs(breadcrumbs.slice(0, 4));
    }
  };

  const canGoBack = breadcrumbs.length > 1;
  const handleGoBack = () => {
    if (canGoBack) {
      const parentItem = breadcrumbs[breadcrumbs.length - 2];
      if (parentItem) {
        handleBreadcrumbClick(parentItem, breadcrumbs.length - 2);
      }
    }
  };

  // Preview an individual invoice
  const openInvoicePreview = async (invoiceId: string) => {
    try {
      const res = await ApiClient.get<any>(`/api/v1/sales-invoices/${invoiceId}`);
      if (res.data) {
        setActiveInvoice(res.data);
        setIsInvoiceModalOpen(true);
      }
    } catch {
      alert('Could not fetch invoice details.');
    }
  };

  const metrics = useMemo(() => {
    if (performanceData?.metrics) return performanceData.metrics;
    if (currentLevel === 'DEALER' && performanceData?.targets) {
      const t = performanceData.targets;
      const c = performanceData.creditControl;
      const totalQty = (performanceData.products || []).reduce((sum: number, p: any) => sum + Number(p.quantitySold || 0), 0);
      const ordersCount = (performanceData.invoices || []).length;
      const mTarget = Number(t.monthlyTarget || 0);
      const rev = Number(t.monthlyActualSales || 0);
      return {
        totalRevenue: rev,
        totalQuantity: totalQty,
        totalOrders: ordersCount,
        activeDealers: rev > 0 ? 1 : 0,
        averageDealerSales: rev,
        target: mTarget || Number(t.annualAgreementTarget || 0),
        creditLimit: Number(c?.creditLimit || 0),
        achievementPercent: mTarget > 0 ? Number(t.monthlyAchievementPercent || 0) : (rev > 0 ? 100 : 0),
      };
    }
    return {};
  }, [performanceData, currentLevel]);

  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  // Helper: Format currency
  const fmtPKR = (amount: number | string | undefined | null) => {
    const val = Number(amount || 0);
    return `PKR ${val.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  };

  // Helper: Achievement Badge (Handles both quota-assigned and open/unassigned targets)
  const renderAchievementBadge = (pct: number, target?: number, actual?: number) => {
    const hasTarget = target !== undefined && target !== null && Number(target) > 0;
    const hasActual = actual !== undefined && actual !== null && Number(actual) > 0;

    // Case 1: When target is not assigned or zero
    if (!hasTarget) {
      if (hasActual) {
        return (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '3px 10px',
              borderRadius: '9999px',
              fontSize: '11px',
              fontWeight: 700,
              background: '#f0fdf4',
              color: '#16a34a',
              border: '1px solid #bbf7d0',
              whiteSpace: 'nowrap',
            }}
          >
            <span>Active Sales (No Quota)</span>
          </span>
        );
      }
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '3px 10px',
            borderRadius: '9999px',
            fontSize: '11px',
            fontWeight: 600,
            background: '#f8fafc',
            color: '#64748b',
            border: '1px solid #e2e8f0',
            whiteSpace: 'nowrap',
          }}
        >
          <span>No Target Set</span>
        </span>
      );
    }

    // Case 2: When target is assigned (> 0)
    let bg = '#fef2f2';
    let color = '#dc2626';
    let border = '#fecaca';
    let text = 'Needs Focus';

    if (pct >= 100) {
      bg = '#f0fdf4';
      color = '#16a34a';
      border = '#bbf7d0';
      text = 'Target Met';
    } else if (pct >= 75) {
      bg = '#f0f9ff';
      color = '#0284c7';
      border = '#bae6fd';
      text = 'On Track';
    } else if (pct >= 40) {
      bg = '#fffbeb';
      color = '#d97706';
      border = '#fde68a';
      text = 'Moderate';
    }

    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          padding: '3px 10px',
          borderRadius: '9999px',
          fontSize: '11px',
          fontWeight: 700,
          background: bg,
          color: color,
          border: `1px solid ${border}`,
          whiteSpace: 'nowrap',
        }}
      >
        <span style={{ fontFamily: 'monospace', fontWeight: 800 }}>{Number(pct || 0).toFixed(0)}%</span>
        <span style={{ opacity: 0.6 }}>•</span>
        <span>{text}</span>
      </span>
    );
  };

  // Filtered rows for Tier 1: Regions
  const filteredRegions = useMemo(() => {
    if (!performanceData?.regions) return [];
    if (!tableSearch.trim()) return performanceData.regions;
    const q = tableSearch.toLowerCase();
    return performanceData.regions.filter(
      (r: any) =>
        r.regionName?.toLowerCase().includes(q) ||
        r.regionCode?.toLowerCase().includes(q) ||
        r.businessManager?.toLowerCase().includes(q)
    );
  }, [performanceData?.regions, tableSearch]);

  // Filtered rows for Tier 2: Zones
  const filteredZones = useMemo(() => {
    if (!performanceData?.zones) return [];
    if (!tableSearch.trim()) return performanceData.zones;
    const q = tableSearch.toLowerCase();
    return performanceData.zones.filter(
      (z: any) =>
        z.zoneName?.toLowerCase().includes(q) ||
        z.zoneCode?.toLowerCase().includes(q) ||
        z.areaManager?.toLowerCase().includes(q)
    );
  }, [performanceData?.zones, tableSearch]);

  // Filtered rows for Tier 3: Territories
  const filteredTerritories = useMemo(() => {
    if (!performanceData?.territories) return [];
    if (!tableSearch.trim()) return performanceData.territories;
    const q = tableSearch.toLowerCase();
    return performanceData.territories.filter(
      (t: any) =>
        t.territoryName?.toLowerCase().includes(q) ||
        t.territoryCode?.toLowerCase().includes(q) ||
        t.primaryOfficer?.toLowerCase().includes(q)
    );
  }, [performanceData?.territories, tableSearch]);



  // Filtered rows for Tier 4: Territory Dealers Network
  const filteredDealers = useMemo(() => {
    if (!performanceData?.dealers) return [];
    if (!tableSearch.trim()) return performanceData.dealers;
    const q = tableSearch.toLowerCase();
    return performanceData.dealers.filter(
      (d: any) =>
        d.dealerName?.toLowerCase().includes(q) ||
        d.dealerCode?.toLowerCase().includes(q) ||
        d.city?.toLowerCase().includes(q) ||
        d.assignedOfficer?.toLowerCase().includes(q)
    );
  }, [performanceData?.dealers, tableSearch]);

  // Filtered products for Tier 5 formulation drill-down
  const filteredProducts = useMemo(() => {
    if (!performanceData?.products) return [];
    if (!tableSearch.trim()) return performanceData.products;
    const q = tableSearch.toLowerCase();
    return performanceData.products.filter(
      (p: any) =>
        p.productName?.toLowerCase().includes(q) ||
        p.packing?.toLowerCase().includes(q)
    );
  }, [performanceData?.products, tableSearch]);


  // Tier PDF Data Builder
  const buildCurrentTierPdfData = (): MarketPerformancePdfData | null => {
    if (!performanceData) return null;
    const periodLabel = performanceData?.period?.periodLabel || `${monthNames[selectedMonth - 1]} ${selectedYear}`;

    const colBadge = (collection: number, sales: number) => {
      const pct = sales > 0 ? Math.round((collection / sales) * 10000) / 100 : 0;
      return {
        text: `${pct.toFixed(1)}%`,
        align: 'right' as const,
        isBadge: true,
        badgeBg: pct >= 80 ? '#dcfce7' : pct >= 50 ? '#e0f2fe' : '#fef3c7',
        badgeColor: pct >= 80 ? '#166534' : pct >= 50 ? '#0369a1' : '#92400e',
      };
    };

    if (currentLevel === 'GROUP') {
      const rowsList = performanceData.regions || [];
      const grandTarget = rowsList.reduce((s: number, r: any) => s + Number(r.target || 0), 0);
      const grandSales = rowsList.reduce((s: number, r: any) => s + Number(r.actualSales || 0), 0);
      const grandCol = rowsList.reduce((s: number, r: any) => s + Number(r.totalCollection || 0), 0);
      const grandOut = rowsList.reduce((s: number, r: any) => s + Number(r.outstandingBalance || 0), 0);
      const grandLimit = rowsList.reduce((s: number, r: any) => s + Number(r.creditLimit || 0), 0);
      const grandAvail = Math.max(0, grandLimit - grandOut);

      return {
        tierName: 'Executive Group / Company Performance',
        scopeTitle: 'Operating Regions — Sales, Collection & Credit Report',
        periodLabel,
        kpis: [
          { label: 'Sales Target', value: fmtPKR(metrics.target), sub: 'Assigned Quota' },
          { label: 'Total Net Sales', value: fmtPKR(metrics.totalRevenue), sub: 'Posted Net Sales', color: 'var(--brand-primary)' },
          { label: 'Total Collection', value: fmtPKR(metrics.totalCollection), sub: `${metrics.collectionPercent || 0}% Collection`, color: '#059669' },
          { label: 'Outstanding Balance', value: fmtPKR(metrics.outstandingBalance), sub: 'Dealer Receivable', color: '#dc2626' },
          { label: 'Credit Limit', value: fmtPKR(metrics.creditLimit), sub: 'Approved Exposure' },
          { label: 'Available Credit', value: fmtPKR(metrics.availableCredit), sub: 'Remaining Limit', color: '#15803d' },
        ],
        tableTitle: 'Region Performance Breakdown',
        tableSubtitle: 'Dynamic rollup across all operating regions with Grand Total',
        headers: [
          { label: 'Region Name', align: 'left', width: '18%' },
          { label: 'Target (PKR)', align: 'right', width: '11%' },
          { label: 'Sales (PKR)', align: 'right', width: '12%' },
          { label: 'Collection (PKR)', align: 'right', width: '12%' },
          { label: 'Outstanding (PKR)', align: 'right', width: '12%' },
          { label: 'Credit Limit', align: 'right', width: '12%' },
          { label: 'Available Credit', align: 'right', width: '12%' },
          { label: 'Collection %', align: 'right', width: '11%' },
        ],
        rows: [
          ...rowsList.map((r: any) => [
            { text: stripEntityCode(r.regionName), bold: true },
            { text: fmtPKR(r.target), align: 'right' as const },
            { text: fmtPKR(r.actualSales), align: 'right' as const, bold: true },
            { text: fmtPKR(r.totalCollection), align: 'right' as const, bold: true },
            { text: fmtPKR(r.outstandingBalance), align: 'right' as const },
            { text: fmtPKR(r.creditLimit), align: 'right' as const },
            { text: fmtPKR(r.availableCredit), align: 'right' as const },
            colBadge(Number(r.totalCollection || 0), Number(r.actualSales || 0)),
          ]),
          [
            { text: 'GRAND TOTAL', bold: true },
            { text: fmtPKR(grandTarget), align: 'right' as const, bold: true },
            { text: fmtPKR(grandSales), align: 'right' as const, bold: true },
            { text: fmtPKR(grandCol), align: 'right' as const, bold: true },
            { text: fmtPKR(grandOut), align: 'right' as const, bold: true },
            { text: fmtPKR(grandLimit), align: 'right' as const, bold: true },
            { text: fmtPKR(grandAvail), align: 'right' as const, bold: true },
            colBadge(grandCol, grandSales),
          ],
        ],
      };
    } else if (currentLevel === 'REGION') {
      const reg = performanceData.region || {};
      const rowsList = performanceData.zones || [];
      const grandTarget = rowsList.reduce((s: number, z: any) => s + Number(z.target || 0), 0);
      const grandSales = rowsList.reduce((s: number, z: any) => s + Number(z.actualSales || 0), 0);
      const grandCol = rowsList.reduce((s: number, z: any) => s + Number(z.totalCollection || 0), 0);
      const grandOut = rowsList.reduce((s: number, z: any) => s + Number(z.outstandingBalance || 0), 0);
      const grandLimit = rowsList.reduce((s: number, z: any) => s + Number(z.creditLimit || 0), 0);
      const grandAvail = Math.max(0, grandLimit - grandOut);

      return {
        tierName: 'Region Performance Report',
        scopeTitle: `${stripEntityCode(reg.name)} Region`,
        periodLabel,
        metaFields: [
          { label: 'Region Name', value: stripEntityCode(reg.name) || '—' },
          { label: 'Business Manager', value: reg.businessManager || 'Unassigned' },
          { label: 'Total Zones', value: `${rowsList.length}` },
        ],
        kpis: [
          { label: 'Sales Target', value: fmtPKR(metrics.target), sub: 'Regional Quota' },
          { label: 'Total Sales', value: fmtPKR(metrics.totalRevenue), sub: 'Posted Net Sales', color: 'var(--brand-primary)' },
          { label: 'Total Collection', value: fmtPKR(metrics.totalCollection), sub: `${metrics.collectionPercent || 0}% Collection`, color: '#059669' },
          { label: 'Outstanding Balance', value: fmtPKR(metrics.outstandingBalance), sub: 'Receivable Exposure', color: '#dc2626' },
          { label: 'Credit Limit', value: fmtPKR(metrics.creditLimit), sub: 'Approved Credit' },
          { label: 'Available Credit', value: fmtPKR(metrics.availableCredit), sub: 'Remaining Credit', color: '#15803d' },
        ],
        tableTitle: 'Zone-wise Breakdown',
        tableSubtitle: `Region: ${stripEntityCode(reg.name)} • Business Manager: ${reg.businessManager || 'Unassigned'}`,
        headers: [
          { label: 'Zone Name', align: 'left', width: '18%' },
          { label: 'Target (PKR)', align: 'right', width: '11%' },
          { label: 'Sales (PKR)', align: 'right', width: '12%' },
          { label: 'Collection (PKR)', align: 'right', width: '12%' },
          { label: 'Outstanding (PKR)', align: 'right', width: '12%' },
          { label: 'Credit Limit', align: 'right', width: '12%' },
          { label: 'Available Credit', align: 'right', width: '12%' },
          { label: 'Collection %', align: 'right', width: '11%' },
        ],
        rows: [
          ...rowsList.map((z: any) => [
            { text: stripEntityCode(z.zoneName), bold: true },
            { text: fmtPKR(z.target), align: 'right' as const },
            { text: fmtPKR(z.actualSales), align: 'right' as const, bold: true },
            { text: fmtPKR(z.totalCollection), align: 'right' as const, bold: true },
            { text: fmtPKR(z.outstandingBalance), align: 'right' as const },
            { text: fmtPKR(z.creditLimit), align: 'right' as const },
            { text: fmtPKR(z.availableCredit), align: 'right' as const },
            colBadge(Number(z.totalCollection || 0), Number(z.actualSales || 0)),
          ]),
          [
            { text: 'GRAND TOTAL', bold: true },
            { text: fmtPKR(grandTarget), align: 'right' as const, bold: true },
            { text: fmtPKR(grandSales), align: 'right' as const, bold: true },
            { text: fmtPKR(grandCol), align: 'right' as const, bold: true },
            { text: fmtPKR(grandOut), align: 'right' as const, bold: true },
            { text: fmtPKR(grandLimit), align: 'right' as const, bold: true },
            { text: fmtPKR(grandAvail), align: 'right' as const, bold: true },
            colBadge(grandCol, grandSales),
          ],
        ],
      };
    } else if (currentLevel === 'ZONE') {
      const zone = performanceData.zone || {};
      const rowsList = performanceData.territories || [];
      const grandTarget = rowsList.reduce((s: number, t: any) => s + Number(t.target || 0), 0);
      const grandSales = rowsList.reduce((s: number, t: any) => s + Number(t.actualSales || 0), 0);
      const grandCol = rowsList.reduce((s: number, t: any) => s + Number(t.totalCollection || 0), 0);
      const grandOut = rowsList.reduce((s: number, t: any) => s + Number(t.outstandingBalance || 0), 0);
      const grandLimit = rowsList.reduce((s: number, t: any) => s + Number(t.creditLimit || 0), 0);
      const grandAvail = Math.max(0, grandLimit - grandOut);

      return {
        tierName: 'Zone Performance Report',
        scopeTitle: `${stripEntityCode(zone.name)} Zone`,
        periodLabel,
        metaFields: [
          { label: 'Zone Name', value: stripEntityCode(zone.name) || '—' },
          { label: 'Region Name', value: stripEntityCode(zone.regionName) || '—' },
          { label: 'Area Manager', value: zone.areaManager || 'Unassigned' },
        ],
        kpis: [
          { label: 'Sales Target', value: fmtPKR(metrics.target), sub: 'Zonal Quota' },
          { label: 'Total Sales', value: fmtPKR(metrics.totalRevenue), sub: 'Posted Net Sales', color: 'var(--brand-primary)' },
          { label: 'Total Collection', value: fmtPKR(metrics.totalCollection), sub: `${metrics.collectionPercent || 0}% Collection`, color: '#059669' },
          { label: 'Outstanding Balance', value: fmtPKR(metrics.outstandingBalance), sub: 'Receivable Exposure', color: '#dc2626' },
          { label: 'Credit Limit', value: fmtPKR(metrics.creditLimit), sub: 'Approved Credit' },
          { label: 'Available Credit', value: fmtPKR(metrics.availableCredit), sub: 'Remaining Credit', color: '#15803d' },
        ],
        tableTitle: 'Territory-wise Breakdown',
        tableSubtitle: `Zone: ${stripEntityCode(zone.name)} • Region: ${stripEntityCode(zone.regionName)}`,
        headers: [
          { label: 'Territory Name', align: 'left', width: '18%' },
          { label: 'Target (PKR)', align: 'right', width: '11%' },
          { label: 'Sales (PKR)', align: 'right', width: '12%' },
          { label: 'Collection (PKR)', align: 'right', width: '12%' },
          { label: 'Outstanding (PKR)', align: 'right', width: '12%' },
          { label: 'Credit Limit', align: 'right', width: '12%' },
          { label: 'Available Credit', align: 'right', width: '12%' },
          { label: 'Collection %', align: 'right', width: '11%' },
        ],
        rows: [
          ...rowsList.map((t: any) => [
            { text: stripEntityCode(t.territoryName), bold: true },
            { text: fmtPKR(t.target), align: 'right' as const },
            { text: fmtPKR(t.actualSales), align: 'right' as const, bold: true },
            { text: fmtPKR(t.totalCollection), align: 'right' as const, bold: true },
            { text: fmtPKR(t.outstandingBalance), align: 'right' as const },
            { text: fmtPKR(t.creditLimit), align: 'right' as const },
            { text: fmtPKR(t.availableCredit), align: 'right' as const },
            colBadge(Number(t.totalCollection || 0), Number(t.actualSales || 0)),
          ]),
          [
            { text: 'GRAND TOTAL', bold: true },
            { text: fmtPKR(grandTarget), align: 'right' as const, bold: true },
            { text: fmtPKR(grandSales), align: 'right' as const, bold: true },
            { text: fmtPKR(grandCol), align: 'right' as const, bold: true },
            { text: fmtPKR(grandOut), align: 'right' as const, bold: true },
            { text: fmtPKR(grandLimit), align: 'right' as const, bold: true },
            { text: fmtPKR(grandAvail), align: 'right' as const, bold: true },
            colBadge(grandCol, grandSales),
          ],
        ],
      };
    } else if (currentLevel === 'TERRITORY') {
      const terr = performanceData.territory || {};
      const rowsList = performanceData.dealers || [];
      const grandTarget = rowsList.reduce((s: number, d: any) => s + Number(d.target || d.monthlyTarget || 0), 0);
      const grandSales = rowsList.reduce((s: number, d: any) => s + Number(d.actualSales || 0), 0);
      const grandCol = rowsList.reduce((s: number, d: any) => s + Number(d.totalCollection || 0), 0);
      const grandOut = rowsList.reduce((s: number, d: any) => s + Number(d.outstandingBalance ?? d.usedCredit ?? 0), 0);
      const grandLimit = rowsList.reduce((s: number, d: any) => s + Number(d.creditLimit || 0), 0);
      const grandAvail = Math.max(0, grandLimit - grandOut);

      return {
        tierName: 'Territory Performance Report',
        scopeTitle: `${stripEntityCode(terr.name)} Territory`,
        periodLabel,
        metaFields: [
          { label: 'Territory Name', value: stripEntityCode(terr.name) || '—' },
          { label: 'Zone Name', value: stripEntityCode(terr.zoneName) || '—' },
          { label: 'Region Name', value: stripEntityCode(terr.regionName) || '—' },
          { label: 'Assigned Sales Officer', value: terr.assignedOfficer || terr.primaryOfficer || 'Unassigned' },
        ],
        kpis: [
          { label: 'Sales Target', value: fmtPKR(metrics.target), sub: 'Territory Quota' },
          { label: 'Total Sales', value: fmtPKR(metrics.totalRevenue), sub: 'Posted Net Sales', color: 'var(--brand-primary)' },
          { label: 'Total Collection', value: fmtPKR(metrics.totalCollection), sub: `${metrics.collectionPercent || 0}% Collection`, color: '#059669' },
          { label: 'Outstanding Balance', value: fmtPKR(metrics.outstandingBalance), sub: 'Receivable Exposure', color: '#dc2626' },
          { label: 'Credit Limit', value: fmtPKR(metrics.creditLimit), sub: 'Approved Credit' },
          { label: 'Available Credit', value: fmtPKR(metrics.availableCredit), sub: 'Remaining Credit', color: '#15803d' },
        ],
        tableTitle: 'Dealer-wise Breakdown',
        tableSubtitle: `Territory: ${stripEntityCode(terr.name)} • Assigned Sales Officer: ${terr.assignedOfficer || terr.primaryOfficer || 'Unassigned'}`,
        headers: [
          { label: 'Dealer Name', align: 'left', width: '18%' },
          { label: 'Target (PKR)', align: 'right', width: '11%' },
          { label: 'Sales (PKR)', align: 'right', width: '12%' },
          { label: 'Collection (PKR)', align: 'right', width: '12%' },
          { label: 'Outstanding (PKR)', align: 'right', width: '12%' },
          { label: 'Credit Limit', align: 'right', width: '12%' },
          { label: 'Available Credit', align: 'right', width: '12%' },
          { label: 'Collection %', align: 'right', width: '11%' },
        ],
        rows: [
          ...rowsList.map((d: any) => [
            { text: `${stripEntityCode(d.dealerName)}${d.address ? ` — ${d.address}` : d.city ? ` — ${d.city}` : ''}`, bold: true },
            { text: fmtPKR(d.target || d.monthlyTarget), align: 'right' as const },
            { text: fmtPKR(d.actualSales), align: 'right' as const, bold: true },
            { text: fmtPKR(d.totalCollection), align: 'right' as const, bold: true },
            { text: fmtPKR(d.outstandingBalance ?? d.usedCredit), align: 'right' as const },
            { text: fmtPKR(d.creditLimit), align: 'right' as const },
            { text: fmtPKR(d.availableCredit ?? d.pendingCredit), align: 'right' as const },
            colBadge(Number(d.totalCollection || 0), Number(d.actualSales || 0)),
          ]),
          [
            { text: 'GRAND TOTAL', bold: true },
            { text: fmtPKR(grandTarget), align: 'right' as const, bold: true },
            { text: fmtPKR(grandSales), align: 'right' as const, bold: true },
            { text: fmtPKR(grandCol), align: 'right' as const, bold: true },
            { text: fmtPKR(grandOut), align: 'right' as const, bold: true },
            { text: fmtPKR(grandLimit), align: 'right' as const, bold: true },
            { text: fmtPKR(grandAvail), align: 'right' as const, bold: true },
            colBadge(grandCol, grandSales),
          ],
        ],
      };
    } else if (currentLevel === 'DEALER') {
      const dlr = performanceData.dealer || {};
      const tg = performanceData.targets || {};
      const cc = performanceData.creditControl || {};
      return {
        tierName: 'Dealer Performance & Collection Card',
        scopeTitle: stripEntityCode(dlr.name),
        periodLabel,
        metaFields: [
          { label: 'Territory', value: stripEntityCode(dlr.territory) || '—' },
          { label: 'Zone', value: stripEntityCode(dlr.zone) || '—' },
          { label: 'Region', value: stripEntityCode(dlr.region) || '—' },
          { label: 'Sales Officer', value: dlr.assignedOfficer || '—' },
          { label: 'Credit Limit', value: fmtPKR(cc.creditLimit) },
          { label: 'Available Credit', value: fmtPKR(cc.availableCredit) },
        ],
        kpis: [
          { label: 'Total Sales', value: fmtPKR(tg.monthlyActualSales), color: 'var(--brand-primary)' },
          { label: 'Total Collection', value: fmtPKR(metrics.totalCollection), sub: `${metrics.collectionPercent || 0}% Collection`, color: '#059669' },
          { label: 'Outstanding Balance', value: fmtPKR(cc.usedCredit ?? cc.currentBalance), color: '#dc2626' },
          { label: 'Credit Limit', value: fmtPKR(cc.creditLimit) },
          { label: 'Available Credit', value: fmtPKR(cc.availableCredit), color: '#15803d' },
          { label: 'YTD Sales / Collection', value: `${fmtPKR(tg.ytdActualSales)} / ${fmtPKR(metrics.ytdCollection)}`, color: '#0284c7' },
        ],
        tableTitle: 'Product-Level Sales Breakdown',
        tableSubtitle: 'Commercial volume and revenue per agricultural chemical formulation',
        headers: [
          { label: 'Product Name', align: 'left', width: '38%' },
          { label: 'Pack Size', align: 'center', width: '14%' },
          { label: 'Quantity Sold', align: 'right', width: '16%' },
          { label: 'Sales Amount (PKR)', align: 'right', width: '20%' },
          { label: 'Share %', align: 'center', width: '12%' },
        ],
        rows: (performanceData.products || []).map((p: any) => [
          { text: stripEntityCode(p.productName), bold: true },
          { text: p.packing, align: 'center' },
          { text: Number(p.quantitySold).toLocaleString(), align: 'right' },
          { text: fmtPKR(p.salesAmount), align: 'right', bold: true },
          {
            text: `${p.shareOfTotalPercent}%`,
            align: 'center',
            isBadge: true,
            badgeBg: '#e0f2fe',
            badgeColor: '#0369a1',
          },
        ]),
        extraSections: [
          {
            title: 'Posted Sales Invoices in Period',
            subtitle: 'Commercial tax invoices with legal warehouse dispatch',
            headers: [
              { label: 'Invoice #', align: 'left', width: '30%' },
              { label: 'Date', align: 'center', width: '25%' },
              { label: 'Items Count', align: 'center', width: '20%' },
              { label: 'Net Amount (PKR)', align: 'right', width: '25%' },
            ],
            rows: (performanceData.invoices || []).map((inv: any) => [
              { text: inv.invoiceNumber, bold: true },
              { text: new Date(inv.invoiceDate).toLocaleDateString(), align: 'center' },
              { text: `${inv.itemsCount} Items`, align: 'center' },
              { text: fmtPKR(inv.netAmount), align: 'right', bold: true },
            ]),
          },
        ],
      };
    }
    return null;
  };

  const buildSchemeLedgerPdfData = (): MarketPerformancePdfData | null => {
    if (!schemeLedgerData) return null;
    const t = schemeLedgerData.totals || {};
    const scopeLabel =
      selectedSchemeCode === 'ALL' ? 'All Commercial Schemes (Scheme-Only Ledger)' : `Scheme: ${selectedSchemeCode}`;
    const flatRows: any[] = [];
    for (const entry of schemeLedgerData.entries || []) {
      for (const it of entry.items || []) {
        const isRet = entry.sourceType === 'SALES_RETURN';
        flatRows.push([
          { text: new Date(entry.entryDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }), align: 'center' },
          { text: entry.voucherNumber, bold: true },
          { text: `${entry.dealerName}${entry.territoryName ? ` (${entry.territoryName})` : ''}` },
          { text: it.schemeCode, align: 'center', isBadge: true, badgeBg: '#eff6ff', badgeColor: '#1d4ed8' },
          { text: `${it.productName}${it.packSize && it.packSize !== '—' ? ` (${it.packSize})` : ''}` },
          { text: Number(it.quantity || 0).toLocaleString(), align: 'right' },
          { text: Number(it.rate || 0).toLocaleString(), align: 'right' },
          {
            text:
              Number(it.returnCommissionPercent || 0) > 0
                ? `Comm. ${it.returnCommissionPercent}%`
                : `${Number(it.discountPercent || 0)}%`,
            align: 'center',
          },
          { text: isRet ? '—' : fmtPKR(it.netAmount), align: 'right', bold: !isRet },
          { text: isRet ? fmtPKR(it.netAmount) : '—', align: 'right', bold: isRet, color: '#047857' },
        ]);
      }
    }

    return {
      tierName: 'Scheme-Wise Commercial Ledger',
      scopeTitle: scopeLabel,
      periodLabel: schemeLedgerData.period?.periodLabel || 'All Time',
      kpis: [
        { label: 'Scheme Sales (Debit)', value: fmtPKR(t.totalDebits), color: '#2563eb' },
        { label: 'Scheme Returns (Credit)', value: fmtPKR(t.totalCredits), color: '#059669' },
        { label: 'Net Scheme Value', value: fmtPKR(t.netSchemeSales), color: '#0f172a' },
        { label: 'Vouchers / Lines / Dealers', value: `${t.entryCount || 0} / ${t.lineCount || 0} / ${t.dealerCount || 0}` },
      ],
      tableTitle: `Scheme-Wise Ledger Transactions (${scopeLabel})`,
      tableSubtitle: 'Posted scheme-based Sales Invoices & Sales Returns only',
      headers: [
        { label: 'Date', align: 'center', width: '9%' },
        { label: 'Voucher', align: 'left', width: '9%' },
        { label: 'Dealer / Territory', align: 'left', width: '19%' },
        { label: 'Scheme', align: 'center', width: '7%' },
        { label: 'Product', align: 'left', width: '18%' },
        { label: 'Qty', align: 'right', width: '6%' },
        { label: 'Rate', align: 'right', width: '7%' },
        { label: 'Disc/Comm', align: 'center', width: '7%' },
        { label: 'Debit (PKR)', align: 'right', width: '9%' },
        { label: 'Credit (PKR)', align: 'right', width: '9%' },
      ],
      rows: [
        ...flatRows,
        [
          { text: 'GRAND TOTAL', bold: true },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: '' },
          { text: Number(t.totalQty || 0).toLocaleString(), align: 'right' as const, bold: true },
          { text: '' },
          { text: '' },
          { text: fmtPKR(t.totalDebits), align: 'right' as const, bold: true },
          { text: fmtPKR(t.totalCredits), align: 'right' as const, bold: true },
        ],
      ],
    };
  };

  const handleExportCurrentTierPdf = () => {
    const data = activeMainTab === 'SCHEME_LEDGER' ? buildSchemeLedgerPdfData() : buildCurrentTierPdfData();
    if (data) exportMarketPerformancePdf(data);
  };

  const handleViewCurrentTierPdf = () => {
    const data = activeMainTab === 'SCHEME_LEDGER' ? buildSchemeLedgerPdfData() : buildCurrentTierPdfData();
    if (data) {
      const html = generateMarketPerformanceHtml(data);
      setPdfViewerHtml(html);
      setPdfViewerTitle(`${data.tierName || 'Market Performance'} - ${data.scopeTitle || ''}`);
      setIsPdfViewerOpen(true);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', paddingBottom: '40px' }}>
      {/* ───────────────────────────────────────────────────────── */}
      {/* 1. EXECUTIVE HEADER & CONTROLS                            */}
      {/* ───────────────────────────────────────────────────────── */}
      <div
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-lg)',
          padding: '20px 24px',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <h1 style={{ margin: 0, fontSize: '22px', fontWeight: 800, color: 'var(--text-primary)', letterSpacing: '-0.02em' }}>
                Market Structure & Sales Performance Engine
              </h1>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: 'rgba(16, 185, 129, 0.12)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  borderRadius: '999px',
                  padding: '3px 10px',
                  fontSize: '11px',
                  fontWeight: 700,
                  color: '#10b981',
                }}
              >
                <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#10b981', display: 'inline-block' }} />
                <span>Live DB Synchronized</span>
              </div>
            </div>
            <p style={{ margin: '6px 0 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
              5-Tier Canonical Structure: <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Province → Region → Zone → Territory → Dealer</span>
            </p>
          </div>

          {/* Action Buttons: View Switcher (Hierarchy vs Scheme-Wise Ledger) + Refresh + PDF */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <div
              style={{
                display: 'inline-flex',
                background: '#f1f5f9',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '3px',
              }}
            >
              <button
                type="button"
                onClick={() => setActiveMainTab('HIERARCHY')}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: activeMainTab === 'HIERARCHY' ? '#ffffff' : 'transparent',
                  color: activeMainTab === 'HIERARCHY' ? '#0f172a' : '#475569',
                  boxShadow: activeMainTab === 'HIERARCHY' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                Market Hierarchy
              </button>
              <button
                type="button"
                onClick={() => {
                  setAreaReportInitialKey(null);
                  setActiveMainTab('AREA_REPORTS');
                }}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: activeMainTab === 'AREA_REPORTS' ? '#059669' : 'transparent',
                  color: activeMainTab === 'AREA_REPORTS' ? '#ffffff' : '#047857',
                }}
              >
                Area Accounts &amp; Reports (38)
              </button>
              <button
                type="button"
                onClick={() => setActiveMainTab('SCHEME_LEDGER')}
                style={{
                  border: 'none',
                  borderRadius: '6px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  background: activeMainTab === 'SCHEME_LEDGER' ? '#1d4ed8' : 'transparent',
                  color: activeMainTab === 'SCHEME_LEDGER' ? '#ffffff' : '#1e40af',
                }}
              >
                Scheme-Wise Ledger
              </button>
            </div>

            <Button
              variant="secondary"
              onClick={activeMainTab === 'SCHEME_LEDGER' ? fetchSchemeLedger : fetchPerformance}
              disabled={activeMainTab === 'SCHEME_LEDGER' ? schemeLedgerLoading : loading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600, padding: '7px 12px' }}
            >
              <IconRefresh size={14} className={(activeMainTab === 'SCHEME_LEDGER' ? schemeLedgerLoading : loading) ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </Button>
            <Button
              variant="secondary"
              onClick={handleViewCurrentTierPdf}
              disabled={activeMainTab === 'SCHEME_LEDGER' ? (schemeLedgerLoading || !schemeLedgerData) : (loading || !performanceData)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600, padding: '7px 12px' }}
            >
              <IconEye size={14} />
              <span>View PDF</span>
            </Button>
            <Button
              variant="primary"
              onClick={handleExportCurrentTierPdf}
              disabled={activeMainTab === 'SCHEME_LEDGER' ? (schemeLedgerLoading || !schemeLedgerData) : (loading || !performanceData)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 600, padding: '7px 14px' }}
            >
              <IconDownload size={14} />
              <span>Download PDF</span>
            </Button>
          </div>
        </div>

        {/* Period Selector Segmented Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '12px',
            paddingTop: '14px',
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <div style={{ display: 'inline-flex', alignItems: 'center', background: 'var(--bg-subtle)', borderRadius: 'var(--radius-md)', padding: '3px', border: '1px solid var(--border-subtle)' }}>
            {(
              [
                { id: 'THIS_MONTH', label: 'This Month' },
                { id: 'LAST_MONTH', label: 'Last Month' },
                { id: 'YTD', label: 'YTD' },
                { id: 'ALL_TIME', label: 'All-Time' },
                { id: 'CUSTOM', label: 'Custom' },
              ] as const
            ).map((p) => {
              const active = periodPreset === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => setPeriodPreset(p.id)}
                  style={{
                    border: 'none',
                    background: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--brand-primary)' : 'var(--text-secondary)',
                    fontWeight: active ? 700 : 500,
                    fontSize: '12px',
                    padding: '6px 14px',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    boxShadow: active ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          {periodPreset === 'CUSTOM' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                style={{
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                {monthNames.map((m, idx) => (
                  <option key={m} value={idx + 1}>{m}</option>
                ))}
              </select>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                style={{
                  background: 'var(--bg-surface)',
                  color: 'var(--text-primary)',
                  border: '1px solid var(--border-subtle)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '5px 10px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                {[now.getFullYear() - 2, now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            {activeMainTab === 'HIERARCHY' && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  Area Reports:
                </span>
                {(
                  [
                    { id: 'COLLECTION', label: 'Collection (6)', color: '#059669' },
                    { id: 'SALES', label: 'Sales (15)', color: '#2563eb' },
                    { id: 'LEDGERS', label: 'Ledgers (14)', color: '#7c3aed' },
                    { id: 'OTHERS', label: 'Others (3)', color: '#475569' },
                  ] as const
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setAreaReportInitialCat(cat.id);
                      setAreaReportInitialKey(null);
                      setActiveMainTab('AREA_REPORTS');
                    }}
                    title={`Open ${cat.label} with current Market Hierarchy filters auto-applied`}
                    style={{
                      border: `1px solid ${cat.color}40`,
                      background: `${cat.color}10`,
                      color: cat.color,
                      borderRadius: '6px',
                      padding: '4px 9px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            )}
            <div style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 600 }}>
              Active Period: <span style={{ color: 'var(--brand-primary)', fontWeight: 700 }}>{performanceData?.period?.periodLabel || 'Current Period'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* ───────────────────────────────────────────────────────── */}
      {/* DEDICATED AREA ACCOUNTS & 38-REPORT WORKSPACE             */}
      {/* ───────────────────────────────────────────────────────── */}
      {activeMainTab === 'AREA_REPORTS' ? (
        <AreaReportingWorkspace
          initialGeoContext={{
            regionId: selectedRegionId,
            regionName: breadcrumbs.find((b) => b.level === 'REGION')?.name,
            zoneId: selectedZoneId,
            zoneName: breadcrumbs.find((b) => b.level === 'ZONE')?.name,
            territoryId: selectedTerritoryId,
            territoryName: breadcrumbs.find((b) => b.level === 'TERRITORY')?.name,
            dealerId: selectedDealerId,
            dealerName: breadcrumbs.find((b) => b.level === 'DEALER')?.name,
          }}
          initialCategory={areaReportInitialCat}
          initialReportKey={areaReportInitialKey}
        />
      ) : activeMainTab === 'SCHEME_LEDGER' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Scheme Filter & Quick-Switch Pills Bar */}
          <Card style={{ background: '#fff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '16px 20px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end', flex: 1 }}>
                <div style={{ minWidth: '210px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Scheme Filter
                  </label>
                  <select
                    value={selectedSchemeCode}
                    onChange={(e) => setSelectedSchemeCode(e.target.value)}
                    style={{
                      width: '100%',
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1.5px solid #2563eb',
                      backgroundColor: '#eff6ff',
                      color: '#1e3a8a',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      outline: 'none',
                    }}
                  >
                    <option value="ALL">All Schemes Ledger Only ({schemeLedgerData?.schemes?.length || 0} Schemes)</option>
                    {(schemeLedgerData?.schemes || []).map((sc: any) => (
                      <option key={sc.schemeCode} value={sc.schemeCode}>
                        {sc.schemeCode}{sc.schemeName && sc.schemeName !== sc.schemeCode ? ` — ${sc.schemeName}` : ''} (PKR {Number(sc.netSales || 0).toLocaleString()})
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ minWidth: '185px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Territory
                  </label>
                  <select
                    value={schemeTerritoryFilter}
                    onChange={(e) => {
                      setSchemeTerritoryFilter(e.target.value);
                      setSchemeDealerFilter('');
                    }}
                    style={{
                      width: '100%',
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#fff',
                      color: '#0f172a',
                      fontSize: '12.5px',
                    }}
                  >
                    <option value="">All Territories</option>
                    {(schemeLedgerData?.filters?.territories || []).map((t: any) => (
                      <option key={t.id} value={t.id}>
                        {t.name}{t.zoneName ? ` (${t.zoneName})` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ minWidth: '210px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Dealer
                  </label>
                  <select
                    value={schemeDealerFilter}
                    onChange={(e) => setSchemeDealerFilter(e.target.value)}
                    style={{
                      width: '100%',
                      height: '36px',
                      padding: '0 10px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      backgroundColor: '#fff',
                      color: '#0f172a',
                      fontSize: '12.5px',
                    }}
                  >
                    <option value="">All Dealers</option>
                    {(schemeLedgerData?.filters?.dealers || []).map((d: any) => (
                      <option key={d.id} value={d.id}>
                        {d.name}{d.territoryName ? ` — ${d.territoryName}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ minWidth: '200px', flex: '1 1 200px' }}>
                  <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', textTransform: 'uppercase', marginBottom: '4px' }}>
                    Search
                  </label>
                  <div style={{ position: 'relative' }}>
                    <IconSearch size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                    <input
                      type="text"
                      value={schemeSearch}
                      onChange={(e) => setSchemeSearch(e.target.value)}
                      placeholder="Voucher, dealer, product, batch..."
                      style={{
                        width: '100%',
                        height: '36px',
                        padding: '0 10px 0 30px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        fontSize: '12.5px',
                        outline: 'none',
                      }}
                    />
                  </div>
                </div>
              </div>

              {(selectedSchemeCode !== 'ALL' || schemeTerritoryFilter || schemeDealerFilter || schemeSearch) && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSelectedSchemeCode('ALL');
                    setSchemeTerritoryFilter('');
                    setSchemeDealerFilter('');
                    setSchemeSearch('');
                  }}
                  style={{ height: '36px' }}
                >
                  Reset Filters
                </Button>
              )}
            </div>

            {/* Clickable Per-Scheme Summary Pills */}
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #f1f5f9' }}>
              <button
                type="button"
                onClick={() => setSelectedSchemeCode('ALL')}
                style={{
                  border: selectedSchemeCode === 'ALL' ? '1.5px solid #1d4ed8' : '1px solid #cbd5e1',
                  backgroundColor: selectedSchemeCode === 'ALL' ? '#1d4ed8' : '#f8fafc',
                  color: selectedSchemeCode === 'ALL' ? '#ffffff' : '#1e293b',
                  borderRadius: '999px',
                  padding: '5px 12px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                All Schemes Only ({(schemeLedgerData?.schemes || []).reduce((s: number, x: any) => s + Number(x.lineCount || 0), 0)} lines)
              </button>
              {(schemeLedgerData?.schemes || []).map((sc: any) => {
                const active = selectedSchemeCode === sc.schemeCode;
                return (
                  <button
                    key={sc.schemeCode}
                    type="button"
                    onClick={() => setSelectedSchemeCode(sc.schemeCode)}
                    style={{
                      border: active ? '1.5px solid #1d4ed8' : '1px solid #bfdbfe',
                      backgroundColor: active ? '#1d4ed8' : '#eff6ff',
                      color: active ? '#ffffff' : '#1e40af',
                      borderRadius: '999px',
                      padding: '5px 12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                    title={`${sc.schemeName || sc.schemeCode} • ${sc.invoiceCount} Invoices, ${sc.returnCount} Returns, ${sc.dealerCount} Dealers`}
                  >
                    <span>{sc.schemeCode}</span>
                    <span style={{ opacity: 0.85, fontFamily: 'monospace' }}>{fmtPKR(sc.netSales)}</span>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* 4 Scheme-Wise KPI Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Scheme Sales (Debit)</div>
              <div style={{ fontSize: '22px', fontWeight: 800, color: '#2563eb', fontFamily: 'monospace', marginTop: '4px' }}>
                {fmtPKR(schemeLedgerData?.totals?.totalDebits)}
              </div>
              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                {selectedSchemeCode === 'ALL' ? 'Across all commercial schemes' : `Filtered to Scheme ${selectedSchemeCode}`}
              </div>
            </Card>
            <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Scheme Returns &amp; PR Collections (Credit)</div>
              <div style={{ fontSize: '22px', fontWeight: 800, color: '#059669', fontFamily: 'monospace', marginTop: '4px' }}>
                {fmtPKR(schemeLedgerData?.totals?.totalCredits)}
              </div>
              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                PR Collections: {fmtPKR(schemeLedgerData?.totals?.totalCollections || 0)} • Returns: {fmtPKR(Math.max(0, Number(schemeLedgerData?.totals?.totalCredits || 0) - Number(schemeLedgerData?.totals?.totalCollections || 0)))}
              </div>
            </Card>
            <Card style={{ background: '#fff', border: '1.5px solid #bfdbfe', borderRadius: '12px', padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#1e40af', textTransform: 'uppercase' }}>Net Scheme Ledger Total</div>
              <div style={{ fontSize: '22px', fontWeight: 900, color: '#0f172a', fontFamily: 'monospace', marginTop: '4px' }}>
                {fmtPKR(schemeLedgerData?.totals?.netSchemeSales)}
              </div>
              <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                Net Qty: {Number(schemeLedgerData?.totals?.totalQty || 0).toLocaleString()} packs
              </div>
            </Card>
            <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Ledger Coverage</div>
              <div style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', marginTop: '4px' }}>
                {schemeLedgerData?.totals?.entryCount || 0} Vouchers
              </div>
              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                {schemeLedgerData?.totals?.lineCount || 0} product lines • {schemeLedgerData?.totals?.dealerCount || 0} dealers
              </div>
            </Card>
          </div>

          {/* Scheme-Wise Ledger Table */}
          <Card style={{ border: '1px solid #cbd5e1', borderRadius: '12px', background: '#fff', overflow: 'hidden' }}>
            <CardHeader style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', background: '#f8fafc', margin: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <CardTitle style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                    {selectedSchemeCode === 'ALL'
                      ? 'All Schemes Ledger (Scheme Transactions Only)'
                      : `Scheme Ledger — ${selectedSchemeCode}`}
                  </CardTitle>
                  <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                    Click any Dealer name to open that dealer&apos;s Scheme-Wise Ledger • Click any Invoice # to preview document
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent style={{ padding: 0 }}>
              {schemeLedgerLoading ? (
                <div style={{ padding: '40px', textAlign: 'center', color: '#64748b', fontWeight: 600 }}>
                  Loading scheme-wise ledger...
                </div>
              ) : (schemeLedgerData?.entries || []).length === 0 ? (
                <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
                  <div style={{ fontWeight: 700, color: '#0f172a', fontSize: '14px' }}>No Scheme Ledger Entries Found</div>
                  <div style={{ fontSize: '12px', marginTop: '4px' }}>
                    Try selecting &quot;All Schemes&quot;, switching period to &quot;All-Time&quot;, or clearing filters.
                  </div>
                </div>
              ) : (
                <div style={{ overflowX: 'auto', maxHeight: '560px', overflowY: 'auto' }}>
                  <table style={{ width: '100%', minWidth: '1150px', borderCollapse: 'collapse', fontSize: '12.5px', textAlign: 'left' }}>
                    <thead style={{ position: 'sticky', top: 0, zIndex: 2, background: '#1e293b', color: '#f8fafc' }}>
                      <tr>
                        <th style={{ padding: '10px 10px', textAlign: 'center', width: '36px' }}>#</th>
                        <th style={{ padding: '10px 10px', width: '92px' }}>Date</th>
                        <th style={{ padding: '10px 10px', width: '95px' }}>Voucher</th>
                        <th style={{ padding: '10px 10px', minWidth: '180px' }}>Dealer &amp; Territory</th>
                        <th style={{ padding: '10px 10px', width: '80px', textAlign: 'center' }}>Scheme</th>
                        <th style={{ padding: '10px 10px', minWidth: '170px' }}>Product Name</th>
                        <th style={{ padding: '10px 10px', width: '75px' }}>Pack</th>
                        <th style={{ padding: '10px 10px', width: '65px', textAlign: 'right' }}>Qty</th>
                        <th style={{ padding: '10px 10px', width: '80px', textAlign: 'right' }}>Rate</th>
                        <th style={{ padding: '10px 10px', width: '105px', textAlign: 'right' }}>Disc / Comm (%)</th>
                        <th style={{ padding: '10px 10px', width: '105px', textAlign: 'right' }}>Debit (PKR)</th>
                        <th style={{ padding: '10px 10px', width: '105px', textAlign: 'right' }}>Credit (PKR)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(schemeLedgerData.entries || []).map((entry: any, entryIdx: number) => {
                        const items = entry.items || [];
                        const rowSpan = Math.max(1, items.length);
                        const bg = entryIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
                        const isReturn = entry.sourceType === 'SALES_RETURN';
                        const isPr = entry.sourceType === 'PROVISIONAL_RECEIPT';
                        return (
                          <React.Fragment key={entry.id}>
                            {items.map((it: any, i: number) => {
                              const isFirst = i === 0;
                              const isLast = i === rowSpan - 1;
                              return (
                                <tr
                                  key={`${entry.id}-${i}`}
                                  style={{
                                    backgroundColor: bg,
                                    borderBottom: isLast ? '1.5px solid #cbd5e1' : '1px dashed #e2e8f0',
                                  }}
                                >
                                  {isFirst && (
                                    <>
                                      <td rowSpan={rowSpan} style={{ padding: '8px 10px', textAlign: 'center', color: '#94a3b8', fontFamily: 'monospace', verticalAlign: 'top', borderBottom: '1.5px solid #cbd5e1' }}>
                                        {entryIdx + 1}
                                      </td>
                                      <td rowSpan={rowSpan} style={{ padding: '8px 10px', whiteSpace: 'nowrap', color: '#334155', verticalAlign: 'top', borderBottom: '1.5px solid #cbd5e1' }}>
                                        {new Date(entry.entryDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                                      </td>
                                      <td rowSpan={rowSpan} style={{ padding: '8px 10px', fontFamily: 'monospace', fontWeight: 700, verticalAlign: 'top', borderBottom: '1.5px solid #cbd5e1' }}>
                                        {!isReturn && !isPr ? (
                                          <button
                                            type="button"
                                            onClick={() => openInvoicePreview(entry.sourceId)}
                                            className="text-blue-700 hover:underline font-bold"
                                          >
                                            {entry.voucherNumber}
                                          </button>
                                        ) : isPr ? (
                                          <span style={{ color: '#047857' }}>{entry.voucherNumber}</span>
                                        ) : (
                                          <span style={{ color: '#b45309' }}>{entry.voucherNumber}</span>
                                        )}
                                      </td>
                                      <td rowSpan={rowSpan} style={{ padding: '8px 10px', verticalAlign: 'top', borderBottom: '1.5px solid #cbd5e1' }}>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setDealerLedgerViewMode('SCHEME_ONLY');
                                            setDealerLedgerInitialScheme(selectedSchemeCode);
                                            setSelectedDealerForLedger({
                                              id: entry.dealerId,
                                              name: entry.dealerName,
                                              code: '',
                                              address: entry.dealerAddress,
                                              city: entry.territoryName,
                                            });
                                          }}
                                          className="text-left font-bold text-slate-900 hover:text-blue-700 hover:underline"
                                          title="Open Dealer's Scheme-Wise Ledger"
                                        >
                                          {entry.dealerName}
                                        </button>
                                        <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                          {entry.territoryName}{entry.dealerAddress ? ` • ${entry.dealerAddress}` : ''}
                                        </div>
                                      </td>
                                    </>
                                  )}
                                  <td style={{ padding: '6px 10px', textAlign: 'center', verticalAlign: 'top' }}>
                                    <span
                                      style={{
                                        display: 'inline-block',
                                        padding: '2px 7px',
                                        borderRadius: '4px',
                                        fontSize: '10.5px',
                                        fontWeight: 700,
                                        backgroundColor: isReturn ? '#fef3c7' : '#eff6ff',
                                        color: isReturn ? '#b45309' : '#1d4ed8',
                                        border: isReturn ? '1px solid #fcd34d' : '1px solid #bfdbfe',
                                      }}
                                    >
                                      {it.schemeCode}
                                    </span>
                                  </td>
                                  <td style={{ padding: '6px 10px', fontWeight: 600, color: '#0f172a', verticalAlign: 'top' }}>
                                    {it.productName}
                                  </td>
                                  <td style={{ padding: '6px 10px', fontFamily: 'monospace', color: '#475569', whiteSpace: 'nowrap', verticalAlign: 'top' }}>
                                    {it.packSize}
                                  </td>
                                  <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, verticalAlign: 'top' }}>
                                    {Number(it.quantity || 0).toLocaleString()}
                                  </td>
                                  <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', color: '#334155', verticalAlign: 'top' }}>
                                    {Number(it.rate || 0).toLocaleString()}
                                  </td>
                                  <td style={{ padding: '6px 10px', textAlign: 'right', fontFamily: 'monospace', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                                    {Number(it.returnCommissionPercent || 0) > 0 ? (
                                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '1px' }}>
                                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#b45309', backgroundColor: '#fef3c7', border: '1px solid #fcd34d', padding: '1px 5px', borderRadius: '4px' }}>
                                          Comm. {it.returnCommissionPercent}%
                                        </span>
                                        {Number(it.returnCommissionAmount || 0) > 0 && (
                                          <span style={{ fontSize: '10px', fontWeight: 700, color: '#dc2626' }}>
                                            -PKR {Number(it.returnCommissionAmount).toLocaleString()}
                                          </span>
                                        )}
                                      </div>
                                    ) : Number(it.discountPercent || 0) > 0 ? (
                                      <span style={{ fontSize: '11px', fontWeight: 700, color: '#047857', backgroundColor: '#ecfdf5', border: '1px solid #a7f3d0', padding: '1px 5px', borderRadius: '4px' }}>
                                        {it.discountPercent}%
                                      </span>
                                    ) : (
                                      <span style={{ color: '#94a3b8', fontSize: '11px' }}>0%</span>
                                    )}
                                  </td>
                                  {isFirst && (
                                    <>
                                      <td rowSpan={rowSpan} style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: entry.debit > 0 ? 700 : 400, color: entry.debit > 0 ? '#0f172a' : '#94a3b8', verticalAlign: 'top', borderBottom: '1.5px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                        {entry.debit > 0 ? Number(entry.debit).toLocaleString() : '—'}
                                      </td>
                                      <td rowSpan={rowSpan} style={{ padding: '8px 10px', textAlign: 'right', fontFamily: 'monospace', fontWeight: entry.credit > 0 ? 700 : 400, color: entry.credit > 0 ? '#047857' : '#94a3b8', verticalAlign: 'top', borderBottom: '1.5px solid #cbd5e1', whiteSpace: 'nowrap' }}>
                                        {entry.credit > 0 ? Number(entry.credit).toLocaleString() : '—'}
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
                    <tfoot style={{ background: '#f1f5f9', borderTop: '2px solid #94a3b8', fontWeight: 800 }}>
                      <tr>
                        <td colSpan={7} style={{ padding: '11px 12px', textAlign: 'right', color: '#0f172a' }}>
                          SCHEME LEDGER TOTAL ({selectedSchemeCode === 'ALL' ? 'ALL SCHEMES' : selectedSchemeCode}):
                        </td>
                        <td style={{ padding: '11px 10px', textAlign: 'right', fontFamily: 'monospace', color: '#0f172a' }}>
                          {Number(schemeLedgerData?.totals?.totalQty || 0).toLocaleString()}
                        </td>
                        <td colSpan={2}></td>
                        <td style={{ padding: '11px 10px', textAlign: 'right', fontFamily: 'monospace', color: '#2563eb' }}>
                          {fmtPKR(schemeLedgerData?.totals?.totalDebits)}
                        </td>
                        <td style={{ padding: '11px 10px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>
                          {fmtPKR(schemeLedgerData?.totals?.totalCredits)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <>
      {/* ───────────────────────────────────────────────────────── */}
      {/* 2. CANONICAL 5-TIER HIERARCHY STEPPER                     */}
      {/* ───────────────────────────────────────────────────────── */}
      <div
        style={{
          background: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
          borderRadius: 'var(--radius-lg)',
          padding: '12px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          boxShadow: '0 1px 2px rgba(0, 0, 0, 0.02)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {canGoBack && (
            <button
              onClick={handleGoBack}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-md)',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-primary)',
                cursor: 'pointer',
                marginRight: '6px',
              }}
              title="Return to parent level"
            >
              <IconArrowLeft size={13} />
              <span>Back</span>
            </button>
          )}

          {/* Stepper items */}
          {[
            { level: 'GROUP', label: '1. Province', title: 'Punjab Provincial Total' },
            { level: 'REGION', label: '2. Region', title: breadcrumbs.find((b) => b.level === 'REGION')?.name || 'Region' },
            { level: 'ZONE', label: '3. Zone', title: breadcrumbs.find((b) => b.level === 'ZONE')?.name || 'Zone' },
            { level: 'TERRITORY', label: '4. Territory', title: breadcrumbs.find((b) => b.level === 'TERRITORY')?.name || 'Territory' },
            { level: 'DEALER', label: '5. Dealer', title: breadcrumbs.find((b) => b.level === 'DEALER')?.name || 'Dealer' },
          ].map((step, idx) => {
            const stepOrder = ['GROUP', 'REGION', 'ZONE', 'TERRITORY', 'DEALER'];
            const currentIdx = stepOrder.indexOf(currentLevel);
            const isCurrent = step.level === currentLevel;
            const isCompleted = idx < currentIdx;
            const isClickable = idx <= currentIdx;

            const crumbItem = breadcrumbs.find((b) => b.level === step.level);

            return (
              <React.Fragment key={step.level}>
                {idx > 0 && (
                  <IconChevronRight
                    size={13}
                    style={{
                      color: isCompleted ? 'var(--brand-primary)' : 'var(--text-muted)',
                      opacity: 0.6,
                    }}
                  />
                )}
                <div
                  onClick={() => {
                    if (isCompleted && crumbItem) {
                      handleBreadcrumbClick(crumbItem, idx);
                    }
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '5px 10px',
                    borderRadius: 'var(--radius-md)',
                    background: isCurrent
                      ? 'rgba(37, 99, 235, 0.08)'
                      : isCompleted
                      ? 'var(--bg-subtle)'
                      : 'transparent',
                    border: isCurrent
                      ? '1px solid rgba(37, 99, 235, 0.3)'
                      : isCompleted
                      ? '1px solid var(--border-subtle)'
                      : '1px dashed transparent',
                    cursor: isCompleted ? 'pointer' : isCurrent ? 'default' : 'not-allowed',
                    opacity: !isClickable ? 0.45 : 1,
                    transition: 'all 0.15s ease',
                  }}
                >
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: isCurrent
                        ? 'var(--brand-primary)'
                        : isCompleted
                        ? 'var(--text-primary)'
                        : 'var(--text-secondary)',
                    }}
                  >
                    {step.label}
                  </span>
                  {crumbItem && (
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: isCurrent ? 700 : 500,
                        color: isCurrent ? 'var(--text-primary)' : 'var(--text-secondary)',
                        maxWidth: '140px',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {crumbItem.name}
                    </span>
                  )}
                </div>
              </React.Fragment>
            );
          })}
        </div>

        {/* Current Drill-down Badge + Direct Geo-Inherited Area Reports Shortcuts */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div style={{ fontSize: '11.5px', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: '5px' }}>
            <IconMapPin size={13} style={{ color: 'var(--brand-primary)' }} />
            <span>Viewing: <strong style={{ color: 'var(--text-primary)' }}>{breadcrumbs[breadcrumbs.length - 1]?.name || 'Market Scope'}</strong></span>
          </div>
          <div style={{ display: 'inline-flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
            {(
              [
                { cat: 'COLLECTION', label: 'Collection', key: 'COLL_PR_LIST', bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' },
                { cat: 'SALES', label: 'Sales', key: 'SALES_SUMMARY_AREAWISE', bg: '#eff6ff', color: '#1d4ed8', border: '#bfdbfe' },
                { cat: 'LEDGERS', label: 'Ledgers', key: 'LEDGER_AREA_POSITION_DETAIL', bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' },
                { cat: 'OTHERS', label: 'Others', key: 'OTHER_DEALERS_LIST', bg: '#f8fafc', color: '#334155', border: '#cbd5e1' },
              ] as const
            ).map((btn) => (
              <button
                key={btn.cat}
                type="button"
                onClick={() => {
                  setAreaReportInitialCat(btn.cat);
                  setAreaReportInitialKey(btn.key);
                  setActiveMainTab('AREA_REPORTS');
                }}
                style={{
                  background: btn.bg,
                  color: btn.color,
                  border: `1px solid ${btn.border}`,
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '11px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
                title={`Open ${btn.label} Reports scoped to ${breadcrumbs[breadcrumbs.length - 1]?.name || 'current area'}`}
              >
                {btn.label} Reports
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ───────────────────────────────────────────────────────── */}
      {/* 3. EXECUTIVE KPI SCORECARDS (4 TILES)                     */}
      {/* ───────────────────────────────────────────────────────── */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '16px',
        }}
      >
        {/* Metric 1: Total Revenue */}
        <Card
          style={{
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '18px 20px',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Total Net Revenue
            </span>
            <div style={{ padding: '7px', borderRadius: '8px', background: 'rgba(37, 99, 235, 0.08)', color: '#2563eb' }}>
              <IconTrendingUp size={16} />
            </div>
          </div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', letterSpacing: '-0.02em', marginTop: '2px' }}>
            {fmtPKR(metrics.totalRevenue)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
            <span>Posted Dispatched Sales</span>
            <span style={{ color: '#10b981', fontWeight: 700 }}>100% Tax Invoices</span>
          </div>
        </Card>

        {/* Metric 2: Quota & Target */}
        <Card
          style={{
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '18px 20px',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Target & Quota
            </span>
            <div style={{ padding: '7px', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.08)', color: '#10b981' }}>
              <IconShield size={16} />
            </div>
          </div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', letterSpacing: '-0.02em', marginTop: '2px' }}>
            {Number(metrics.target || 0) > 0 ? fmtPKR(metrics.target) : (currentLevel === 'DEALER' ? 'Not Assigned' : fmtPKR(0))}
          </div>
          <div style={{ marginTop: '2px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '11.5px', color: '#64748b' }}>Achievement</span>
              {renderAchievementBadge(metrics.achievementPercent || 0, metrics.target, metrics.totalRevenue)}
            </div>
            <div style={{ width: '100%', height: '6px', background: '#e2e8f0', borderRadius: '3px', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.min(Number(metrics.target) > 0 ? (metrics.achievementPercent || 0) : (Number(metrics.totalRevenue) > 0 ? 100 : 0), 100)}%`,
                  height: '100%',
                  background: (metrics.achievementPercent || 0) >= 100 || (!metrics.target && Number(metrics.totalRevenue) > 0) ? '#10b981' : (metrics.achievementPercent || 0) >= 75 ? '#0284c7' : '#ea580c',
                  transition: 'width 0.4s ease',
                }}
              />
            </div>
          </div>
        </Card>

        {/* Metric 3: Total Collection & Collection % */}
        <Card
          style={{
            background: '#fff',
            border: '1.5px solid #bbf7d0',
            borderRadius: '12px',
            padding: '18px 20px',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#047857', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Total Collection (PKR)
            </span>
            <div style={{ padding: '7px', borderRadius: '8px', background: 'rgba(5, 150, 105, 0.1)', color: '#059669' }}>
              <IconCreditCard size={16} />
            </div>
          </div>
          <div style={{ fontSize: '24px', fontWeight: 800, color: '#047857', fontFamily: 'monospace', letterSpacing: '-0.02em', marginTop: '2px' }}>
            {fmtPKR(metrics.totalCollection)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
            <span>Posted Dealer Payments</span>
            <span style={{ color: '#059669', fontWeight: 800 }}>
              {formatCollectionPercent(Number(metrics.totalCollection || 0), Number(metrics.totalRevenue || 0))} Collection
            </span>
          </div>
        </Card>

        {/* Metric 4: Outstanding & Available Credit */}
        <Card
          style={{
            background: '#fff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '18px 20px',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Outstanding / Available Credit
            </span>
            <div style={{ padding: '7px', borderRadius: '8px', background: 'rgba(234, 88, 12, 0.08)', color: '#ea580c' }}>
              <IconPackage size={16} />
            </div>
          </div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#b91c1c', fontFamily: 'monospace', letterSpacing: '-0.02em', marginTop: '2px' }}>
            {fmtPKR(metrics.outstandingBalance)}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
            <span>Limit: {fmtPKR(metrics.creditLimit)}</span>
            <span style={{ color: '#15803d', fontWeight: 700 }}>Avail: {fmtPKR(metrics.availableCredit)}</span>
          </div>
        </Card>
      </div>

      {/* ───────────────────────────────────────────────────────── */}
      {/* 4. LOADING & ERROR STATES                                 */}
      {/* ───────────────────────────────────────────────────────── */}
      {loading && (
        <div
          style={{
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            borderRadius: 'var(--radius-lg)',
            padding: '60px 24px',
            textAlign: 'center',
          }}
        >
          <IconRefresh size={28} className="animate-spin" style={{ color: 'var(--brand-primary)', margin: '0 auto 12px' }} />
          <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary)' }}>Loading Live Market Metrics...</div>
          <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>Querying posted double-entry invoices & hierarchical structures</div>
        </div>
      )}

      {error && !loading && (
        <div
          style={{
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: 'var(--radius-lg)',
            padding: '24px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <IconAlertTriangle size={24} style={{ color: '#ef4444' }} />
            <div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#ef4444' }}>Error Loading Performance Data</div>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px' }}>{error}</div>
            </div>
          </div>
          <Button variant="secondary" onClick={fetchPerformance}>Retry</Button>
        </div>
      )}

      {/* ───────────────────────────────────────────────────────── */}
      {/* 5. ACTIVE TIER BREAKDOWN TABLES                           */}
      {/* ───────────────────────────────────────────────────────── */}
      {!loading && performanceData && (
        <>
          {/* TIER 1: PROVINCIAL GROUP (REGIONS BREAKDOWN) */}
          {currentLevel === 'GROUP' && (
            <Card style={{ border: '1px solid #e2e8f0', borderRadius: '12px', background: '#fff', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)', overflow: 'hidden' }}>
              <CardHeader
                style={{
                  padding: '16px 20px',
                  borderBottom: '1px solid #e2e8f0',
                  background: '#fff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  margin: 0,
                }}
              >
                <div>
                  <CardTitle style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                    Tier 1: Punjab Provincial Total — Operating Regions
                  </CardTitle>
                  <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                    Provincial geographic rollup across Business Manager regions • Click any Region to inspect Zones
                  </CardDescription>
                </div>
                <div style={{ position: 'relative', width: '260px' }}>
                  <IconSearch size={14} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter regions..."
                    style={{
                      width: '100%',
                      padding: '7px 12px 7px 32px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      color: '#0f172a',
                      fontSize: '12.5px',
                      outline: 'none',
                    }}
                  />
                </div>
              </CardHeader>

              <CardContent style={{ padding: 0 }}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Name</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Target</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Sales</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#b91c1c', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Outstanding</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Credit Limit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#15803d', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Available Credit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection %</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRegions.length === 0 ? (
                        <tr>
                          <td colSpan={9} style={{ padding: '36px', textAlign: 'center', color: '#64748b' }}>
                            No operating regions found.
                          </td>
                        </tr>
                      ) : (
                        filteredRegions.map((r: any) => (
                          <tr
                            key={r.regionId}
                            style={{
                              borderBottom: '1px solid #f1f5f9',
                              cursor: 'pointer',
                              transition: 'background-color 150ms ease',
                            }}
                            onClick={() => navigateToRegion(r.regionId, stripEntityCode(r.regionName), r.regionCode)}
                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                          >
                            <td style={{ padding: '12px 16px' }}>
                              <div style={{ fontWeight: 700, color: '#0f172a' }}>{stripEntityCode(r.regionName)}</div>
                              <div style={{ fontSize: '11px', color: '#64748b' }}>BM: {r.businessManager || 'Unassigned'} • {r.zonesCount} Zones</div>
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(r.target)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#2563eb', fontFamily: 'monospace' }}>
                              {fmtPKR(r.actualSales)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#047857', fontFamily: 'monospace' }}>
                              {fmtPKR(r.totalCollection)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: '#b91c1c', fontFamily: 'monospace' }}>
                              {fmtPKR(r.outstandingBalance)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(r.creditLimit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: '#15803d', fontFamily: 'monospace' }}>
                              {fmtPKR(r.availableCredit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
                              {formatCollectionPercent(Number(r.totalCollection || 0), Number(r.actualSales || 0))}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                              <Button
                                variant="secondary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigateToRegion(r.regionId, stripEntityCode(r.regionName), r.regionCode);
                                }}
                                style={{ fontSize: '12px', padding: '5px 12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                              >
                                <span>View Zones</span>
                                <IconArrowRight size={13} />
                              </Button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {filteredRegions.length > 0 && (
                      <tfoot style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 800 }}>
                        <tr>
                          <td style={{ padding: '12px 16px', color: '#0f172a' }}>GRAND TOTAL</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredRegions.reduce((s: number, r: any) => s + Number(r.target || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#2563eb' }}>{fmtPKR(filteredRegions.reduce((s: number, r: any) => s + Number(r.actualSales || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>{fmtPKR(filteredRegions.reduce((s: number, r: any) => s + Number(r.totalCollection || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c' }}>{fmtPKR(filteredRegions.reduce((s: number, r: any) => s + Number(r.outstandingBalance || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredRegions.reduce((s: number, r: any) => s + Number(r.creditLimit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#15803d' }}>{fmtPKR(filteredRegions.reduce((s: number, r: any) => s + Number(r.availableCredit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#059669' }}>{formatCollectionPercent(filteredRegions.reduce((s: number, r: any) => s + Number(r.totalCollection || 0), 0), filteredRegions.reduce((s: number, r: any) => s + Number(r.actualSales || 0), 0))}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* TIER 2: REGION SCOPE (ZONES BREAKDOWN) */}
          {currentLevel === 'REGION' && (
            <Card style={{ border: '1px solid #e2e8f0', borderRadius: '12px', background: '#fff', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)', overflow: 'hidden' }}>
              <CardHeader
                style={{
                  padding: '16px 20px',
                  borderBottom: '1px solid #e2e8f0',
                  background: '#fff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  margin: 0,
                }}
              >
                <div>
                  <CardTitle style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                    Tier 2: {performanceData.region?.name || 'Region'} — Zonal Breakdown
                  </CardTitle>
                  <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                    Supervised by Business Manager: <strong>{performanceData.region?.businessManager || 'Direct'}</strong> • Click any Zone to inspect Territories
                  </CardDescription>
                </div>
                <div style={{ position: 'relative', width: '260px' }}>
                  <IconSearch size={14} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter zones..."
                    style={{
                      width: '100%',
                      padding: '7px 12px 7px 32px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      color: '#0f172a',
                      fontSize: '12.5px',
                      outline: 'none',
                    }}
                  />
                </div>
              </CardHeader>

              <CardContent style={{ padding: 0 }}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Name</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Target</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Sales</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#b91c1c', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Outstanding</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Credit Limit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#15803d', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Available Credit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection %</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredZones.length === 0 ? (
                        <tr>
                          <td colSpan={9} style={{ padding: '36px', textAlign: 'center', color: '#64748b' }}>
                            No zones found in this region.
                          </td>
                        </tr>
                      ) : (
                        filteredZones.map((z: any) => (
                          <tr
                            key={z.zoneId}
                            style={{
                              borderBottom: '1px solid #f1f5f9',
                              cursor: 'pointer',
                              transition: 'background-color 150ms ease',
                            }}
                            onClick={() => navigateToZone(z.zoneId, stripEntityCode(z.zoneName), z.zoneCode)}
                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                          >
                            <td style={{ padding: '12px 16px' }}>
                              <div style={{ fontWeight: 700, color: '#0f172a' }}>{stripEntityCode(z.zoneName)}</div>
                              <div style={{ fontSize: '11px', color: '#64748b' }}>AM: {z.areaManager || 'Unassigned'} • {z.territoriesCount} Territories</div>
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(z.target)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#2563eb', fontFamily: 'monospace' }}>
                              {fmtPKR(z.actualSales)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#047857', fontFamily: 'monospace' }}>
                              {fmtPKR(z.totalCollection)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: '#b91c1c', fontFamily: 'monospace' }}>
                              {fmtPKR(z.outstandingBalance)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(z.creditLimit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: '#15803d', fontFamily: 'monospace' }}>
                              {fmtPKR(z.availableCredit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
                              {formatCollectionPercent(Number(z.totalCollection || 0), Number(z.actualSales || 0))}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                              <Button
                                variant="secondary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigateToZone(z.zoneId, stripEntityCode(z.zoneName), z.zoneCode);
                                }}
                                style={{ fontSize: '12px', padding: '5px 12px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                              >
                                <span>View Territories</span>
                                <IconArrowRight size={13} />
                              </Button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {filteredZones.length > 0 && (
                      <tfoot style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 800 }}>
                        <tr>
                          <td style={{ padding: '12px 16px', color: '#0f172a' }}>GRAND TOTAL</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredZones.reduce((s: number, z: any) => s + Number(z.target || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#2563eb' }}>{fmtPKR(filteredZones.reduce((s: number, z: any) => s + Number(z.actualSales || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>{fmtPKR(filteredZones.reduce((s: number, z: any) => s + Number(z.totalCollection || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c' }}>{fmtPKR(filteredZones.reduce((s: number, z: any) => s + Number(z.outstandingBalance || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredZones.reduce((s: number, z: any) => s + Number(z.creditLimit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#15803d' }}>{fmtPKR(filteredZones.reduce((s: number, z: any) => s + Number(z.availableCredit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#059669' }}>{formatCollectionPercent(filteredZones.reduce((s: number, z: any) => s + Number(z.totalCollection || 0), 0), filteredZones.reduce((s: number, z: any) => s + Number(z.actualSales || 0), 0))}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* TIER 3: ZONE SCOPE (TERRITORIES BREAKDOWN) */}
          {currentLevel === 'ZONE' && (
            <Card style={{ border: '1px solid #e2e8f0', borderRadius: '12px', background: '#fff', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)', overflow: 'hidden' }}>
              <CardHeader
                style={{
                  padding: '16px 20px',
                  borderBottom: '1px solid #e2e8f0',
                  background: '#fff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  margin: 0,
                }}
              >
                <div>
                  <CardTitle style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                    Tier 3: {performanceData.zone?.name || 'Zone'} — Territories Breakdown
                  </CardTitle>
                  <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                    Responsible Area Manager: <strong>{performanceData.zone?.areaManager || 'Direct'}</strong> • Click any Territory to inspect Dealers Network
                  </CardDescription>
                </div>
                <div style={{ position: 'relative', width: '260px' }}>
                  <IconSearch size={14} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter territories..."
                    style={{
                      width: '100%',
                      padding: '7px 12px 7px 32px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      color: '#0f172a',
                      fontSize: '12.5px',
                      outline: 'none',
                    }}
                  />
                </div>
              </CardHeader>

              <CardContent style={{ padding: 0 }}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Name</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Target</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Sales</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#b91c1c', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Outstanding</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Credit Limit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#15803d', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Available Credit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection %</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTerritories.length === 0 ? (
                        <tr>
                          <td colSpan={9} style={{ padding: '36px', textAlign: 'center', color: '#64748b' }}>
                            No territories found in this zone.
                          </td>
                        </tr>
                      ) : (
                        filteredTerritories.map((t: any) => (
                          <tr
                            key={t.territoryId}
                            style={{
                              borderBottom: '1px solid #f1f5f9',
                              cursor: 'pointer',
                              transition: 'background-color 150ms ease',
                            }}
                            onClick={() => navigateToTerritory(t.territoryId, stripEntityCode(t.territoryName), t.territoryCode)}
                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                          >
                            <td style={{ padding: '12px 16px' }}>
                              <div style={{ fontWeight: 700, color: '#0f172a' }}>{stripEntityCode(t.territoryName)}</div>
                              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                SO: {t.primaryOfficer || 'Unassigned'} • {t.assignedDealers} Dealer(s)
                              </div>
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(t.target)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#2563eb', fontFamily: 'monospace' }}>
                              {fmtPKR(t.actualSales)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#047857', fontFamily: 'monospace' }}>
                              {fmtPKR(t.totalCollection)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: '#b91c1c', fontFamily: 'monospace' }}>
                              {fmtPKR(t.outstandingBalance)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(t.creditLimit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 700, color: '#15803d', fontFamily: 'monospace' }}>
                              {fmtPKR(t.availableCredit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
                              {formatCollectionPercent(Number(t.totalCollection || 0), Number(t.actualSales || 0))}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                              <Button
                                variant="primary"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigateToTerritory(t.territoryId, stripEntityCode(t.territoryName), t.territoryCode);
                                }}
                                style={{ fontSize: '12px', padding: '5px 12px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                              >
                                <IconEye size={13} />
                                <span>View Dealers ({t.assignedDealers})</span>
                              </Button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    {filteredTerritories.length > 0 && (
                      <tfoot style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 800 }}>
                        <tr>
                          <td style={{ padding: '12px 16px', color: '#0f172a' }}>GRAND TOTAL</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredTerritories.reduce((s: number, t: any) => s + Number(t.target || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#2563eb' }}>{fmtPKR(filteredTerritories.reduce((s: number, t: any) => s + Number(t.actualSales || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>{fmtPKR(filteredTerritories.reduce((s: number, t: any) => s + Number(t.totalCollection || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c' }}>{fmtPKR(filteredTerritories.reduce((s: number, t: any) => s + Number(t.outstandingBalance || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredTerritories.reduce((s: number, t: any) => s + Number(t.creditLimit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#15803d' }}>{fmtPKR(filteredTerritories.reduce((s: number, t: any) => s + Number(t.availableCredit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#059669' }}>{formatCollectionPercent(filteredTerritories.reduce((s: number, t: any) => s + Number(t.totalCollection || 0), 0), filteredTerritories.reduce((s: number, t: any) => s + Number(t.actualSales || 0), 0))}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* TIER 4: TERRITORY SCOPE (SALES OFFICERS PERFORMANCE + DEALERS NETWORK) */}
          {currentLevel === 'TERRITORY' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Sales Officers Performance Table for this Territory */}
              {Array.isArray(performanceData.officers) && performanceData.officers.length > 0 && (
                <Card style={{ border: '1px solid #e2e8f0', borderRadius: '12px', background: '#fff', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)', overflow: 'hidden' }}>
                  <CardHeader style={{ padding: '14px 20px', borderBottom: '1px solid #e2e8f0', background: '#fff', margin: 0 }}>
                    <CardTitle style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>
                      Sales Officer Performance — {stripEntityCode(performanceData.territory?.name || 'Territory')}
                    </CardTitle>
                    <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                      Click any Sales Officer to open full Sales Officer Ledger (Target, Sales, Collection, Outstanding, Salary & Expenses)
                    </CardDescription>
                  </CardHeader>
                  <CardContent style={{ padding: 0 }}>
                    <div style={{ overflowX: 'auto' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                        <thead>
                          <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase' }}>Name</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Target</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Sales</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Collection</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#b91c1c', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Outstanding</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Credit Limit</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#15803d', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Available Credit</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', textAlign: 'right' }}>Collection %</th>
                            <th style={{ padding: '10px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', textAlign: 'center' }}>Officer Ledger</th>
                          </tr>
                        </thead>
                        <tbody>
                          {performanceData.officers.map((off: any) => (
                            <tr key={off.officerId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                              <td style={{ padding: '10px 16px', fontWeight: 700, color: '#0f172a' }}>{off.officerName}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(off.target)}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#2563eb' }}>{fmtPKR(off.actualSales)}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#047857' }}>{fmtPKR(off.totalCollection)}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#b91c1c' }}>{fmtPKR(off.outstandingBalance)}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(off.creditLimit)}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#15803d' }}>{fmtPKR(off.availableCredit)}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 800, color: '#059669' }}>{formatCollectionPercent(Number(off.totalCollection || 0), Number(off.actualSales || 0))}</td>
                              <td style={{ padding: '10px 16px', textAlign: 'center' }}>
                                {off.officerId !== 'UNASSIGNED' ? (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    onClick={() => openOfficerLedger(off.officerId)}
                                    disabled={officerLedgerLoading}
                                    style={{ fontSize: '11.5px', padding: '4px 10px' }}
                                  >
                                    Open Officer Ledger
                                  </Button>
                                ) : (
                                  <span style={{ color: '#94a3b8', fontSize: '11px' }}>—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              )}

              <Card style={{ border: '1px solid #e2e8f0', borderRadius: '12px', background: '#fff', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)', overflow: 'hidden' }}>
              <CardHeader
                style={{
                  padding: '16px 20px',
                  borderBottom: '1px solid #e2e8f0',
                  background: '#fff',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '12px',
                  margin: 0,
                }}
              >
                <div>
                  <CardTitle style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: '#0f172a' }}>
                    Tier 4: {stripEntityCode(performanceData.territory?.name || 'Territory')} — Dealers Network
                  </CardTitle>
                  <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                    Primary Sales Officer: <strong>{performanceData.territory?.assignedOfficer || performanceData.territory?.primaryOfficer || 'Assigned'}</strong> • All Dealer accounts belonging to this territory
                  </CardDescription>
                </div>
                <div style={{ position: 'relative', width: '260px' }}>
                  <IconSearch size={14} style={{ position: 'absolute', left: '11px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder="Filter dealers (name or code)..."
                    style={{
                      width: '100%',
                      padding: '7px 12px 7px 32px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#fff',
                      color: '#0f172a',
                      fontSize: '12.5px',
                      outline: 'none',
                    }}
                  />
                </div>
              </CardHeader>

              <CardContent style={{ padding: 0 }}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                    <thead>
                      <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Name</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Target</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Sales</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#b91c1c', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Outstanding</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Credit Limit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#15803d', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Available Credit</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#047857', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Collection %</th>
                        <th style={{ padding: '11px 16px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Ledger</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDealers.length === 0 ? (
                        <tr>
                          <td colSpan={9} style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
                            <IconPackage size={32} style={{ color: '#94a3b8', margin: '0 auto 8px', display: 'block' }} />
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>No Dealers Found</div>
                            <div style={{ fontSize: '12px', marginTop: '2px' }}>No dealer accounts mapped to this territory yet.</div>
                          </td>
                        </tr>
                      ) : (
                        filteredDealers.map((d: any) => {
                          const usedCr = d.outstandingBalance !== undefined ? Number(d.outstandingBalance) : (d.usedCredit !== undefined ? Number(d.usedCredit) : Math.max(0, Number(d.currentBalance ?? 0)));
                          const pendCr = d.availableCredit !== undefined ? Number(d.availableCredit) : (d.pendingCredit !== undefined ? Number(d.pendingCredit) : Math.max(0, Number(d.creditLimit || 0) - usedCr));

                          return (
                          <tr
                            key={d.dealerId}
                            style={{
                              borderBottom: '1px solid #f1f5f9',
                              cursor: 'pointer',
                              transition: 'background-color 150ms ease',
                            }}
                            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#f8fafc')}
                            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                          >
                            <td
                              style={{ padding: '12px 16px' }}
                              onClick={() => navigateToDealer(d.dealerId, stripEntityCode(d.dealerName), d.dealerCode)}
                              title="Click to view full Dealer Performance Card"
                            >
                              <div style={{ fontWeight: 700, color: '#1d4ed8' }} className="hover:underline">
                                {stripEntityCode(d.dealerName)}
                              </div>
                              {(d.address || d.city) && (
                                <div style={{ fontSize: '11px', color: '#475569', marginTop: '2px' }}>
                                  {d.address || d.city}{d.address && d.city && !d.address.toLowerCase().includes(d.city.toLowerCase()) ? `, ${d.city}` : ''}
                                </div>
                              )}
                              <div style={{ fontSize: '11px', color: '#64748b', marginTop: '1px' }}>
                                SO: {d.assignedOfficer || performanceData.territory?.assignedOfficer || 'Assigned'}
                              </div>
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(d.target)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#2563eb', fontFamily: 'monospace' }}>
                              {fmtPKR(d.actualSales)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#047857', fontFamily: 'monospace' }}>
                              {fmtPKR(d.totalCollection)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c', fontWeight: 700 }}>
                              {fmtPKR(usedCr)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#475569' }}>
                              {fmtPKR(d.creditLimit)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#15803d', fontWeight: 700 }}>
                              {fmtPKR(pendCr)}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, color: '#059669', fontFamily: 'monospace' }}>
                              {formatCollectionPercent(Number(d.totalCollection || 0), Number(d.actualSales || 0))}
                            </td>
                            <td style={{ padding: '12px 16px', textAlign: 'center' }}>
                              <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center', justifyContent: 'center' }}>
                                <Button
                                  variant="primary"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDealerLedgerViewMode('ALL');
                                    setDealerLedgerInitialScheme('ALL');
                                    setSelectedDealerForLedger({
                                      id: d.dealerId,
                                      name: stripEntityCode(d.dealerName),
                                      code: d.dealerCode,
                                      phone: d.phone,
                                      city: d.city,
                                      address: d.address,
                                      creditLimit: d.creditLimit,
                                      currentBalance: d.currentBalance ?? usedCr,
                                      usedCredit: usedCr,
                                      pendingCredit: pendCr,
                                    });
                                  }}
                                  style={{
                                    fontSize: '11.5px',
                                    padding: '5px 10px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    fontWeight: 600,
                                    background: '#0284c7',
                                    borderColor: '#0284c7',
                                    color: '#ffffff',
                                  }}
                                  title="Open Full Dealer Ledger & Statement of Account"
                                >
                                  <IconFileText size={12} />
                                  <span>Ledger</span>
                                </Button>
                                <Button
                                  variant="secondary"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDealerLedgerViewMode('SCHEME_ONLY');
                                    setDealerLedgerInitialScheme('ALL');
                                    setSelectedDealerForLedger({
                                      id: d.dealerId,
                                      name: stripEntityCode(d.dealerName),
                                      code: d.dealerCode,
                                      phone: d.phone,
                                      city: d.city,
                                      address: d.address,
                                      creditLimit: d.creditLimit,
                                      currentBalance: d.currentBalance ?? usedCr,
                                      usedCredit: usedCr,
                                      pendingCredit: pendCr,
                                    });
                                  }}
                                  style={{
                                    fontSize: '11.5px',
                                    padding: '5px 10px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    fontWeight: 700,
                                    background: '#eff6ff',
                                    borderColor: '#93c5fd',
                                    color: '#1d4ed8',
                                  }}
                                  title="Open Scheme-Wise Ledger Only (Filter by Scheme or All Schemes)"
                                >
                                  <span>Scheme Ledger</span>
                                </Button>
                              </div>
                            </td>
                          </tr>
                          );
                        })
                      )}
                    </tbody>
                    {filteredDealers.length > 0 && (
                      <tfoot style={{ background: '#f8fafc', borderTop: '2px solid #cbd5e1', fontWeight: 800 }}>
                        <tr>
                          <td style={{ padding: '12px 16px', color: '#0f172a' }}>GRAND TOTAL</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredDealers.reduce((s: number, d: any) => s + Number(d.target || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#2563eb' }}>{fmtPKR(filteredDealers.reduce((s: number, d: any) => s + Number(d.actualSales || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#047857' }}>{fmtPKR(filteredDealers.reduce((s: number, d: any) => s + Number(d.totalCollection || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#b91c1c' }}>{fmtPKR(filteredDealers.reduce((s: number, d: any) => s + Number(d.outstandingBalance ?? d.usedCredit ?? 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(filteredDealers.reduce((s: number, d: any) => s + Number(d.creditLimit || 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#15803d' }}>{fmtPKR(filteredDealers.reduce((s: number, d: any) => s + Number(d.availableCredit ?? d.pendingCredit ?? 0), 0))}</td>
                          <td style={{ padding: '12px 16px', textAlign: 'right', fontFamily: 'monospace', color: '#059669' }}>{formatCollectionPercent(filteredDealers.reduce((s: number, d: any) => s + Number(d.totalCollection || 0), 0), filteredDealers.reduce((s: number, d: any) => s + Number(d.actualSales || 0), 0))}</td>
                          <td></td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </CardContent>
            </Card>
            </div>
          )}

          {/* TIER 5: DEALER TARGET & PERFORMANCE CARD */}
          {currentLevel === 'DEALER' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Dealer Profile Card */}
              <Card
                style={{
                  background: '#fff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '12px',
                  padding: '20px 24px',
                  boxShadow: '0 1px 3px rgba(0, 0, 0, 0.04)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '16px' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
                        {stripEntityCode(performanceData.dealer?.name)}
                      </h2>
                      <span style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '12px', background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontWeight: 700 }}>
                        {performanceData.dealer?.status || 'ACTIVE'}
                      </span>
                    </div>
                    <div style={{ fontSize: '12.5px', color: '#64748b', marginTop: '6px' }}>
                      Territory: <strong style={{ color: '#0f172a' }}>{performanceData.dealer?.territory}</strong> &bull; Zone: <strong style={{ color: '#0f172a' }}>{performanceData.dealer?.zone}</strong> &bull; Region: <strong style={{ color: '#0f172a' }}>{performanceData.dealer?.region}</strong>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <Button
                      variant="primary"
                      onClick={() => {
                        setDealerLedgerViewMode('ALL');
                        setDealerLedgerInitialScheme('ALL');
                        setSelectedDealerForLedger({
                          id: selectedDealerId || performanceData.dealer?.id,
                          name: performanceData.dealer?.name,
                          code: performanceData.dealer?.code,
                          phone: performanceData.dealer?.phone,
                          city: performanceData.dealer?.city || performanceData.dealer?.territory,
                          creditLimit: performanceData.creditControl?.creditLimit,
                          currentBalance: performanceData.creditControl?.currentBalance,
                          usedCredit: performanceData.creditControl?.usedCredit ?? performanceData.creditControl?.currentBalance,
                          pendingCredit: performanceData.creditControl?.pendingCredit ?? performanceData.creditControl?.availableCredit,
                        });
                      }}
                      style={{
                        fontSize: '12.5px',
                        padding: '9px 16px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontWeight: 600,
                        background: '#0284c7',
                        borderColor: '#0284c7',
                        color: '#ffffff',
                      }}
                      title="Open Dealer Sub-Ledger Statement"
                    >
                      <IconFileText size={15} />
                      <span>Open Ledger</span>
                    </Button>

                    <Button
                      variant="secondary"
                      onClick={() => {
                        setDealerLedgerViewMode('SCHEME_ONLY');
                        setDealerLedgerInitialScheme('ALL');
                        setSelectedDealerForLedger({
                          id: selectedDealerId || performanceData.dealer?.id,
                          name: performanceData.dealer?.name,
                          code: performanceData.dealer?.code,
                          phone: performanceData.dealer?.phone,
                          city: performanceData.dealer?.city || performanceData.dealer?.territory,
                          creditLimit: performanceData.creditControl?.creditLimit,
                          currentBalance: performanceData.creditControl?.currentBalance,
                          usedCredit: performanceData.creditControl?.usedCredit ?? performanceData.creditControl?.currentBalance,
                          pendingCredit: performanceData.creditControl?.pendingCredit ?? performanceData.creditControl?.availableCredit,
                        });
                      }}
                      style={{
                        fontSize: '12.5px',
                        padding: '9px 14px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontWeight: 700,
                        background: '#eff6ff',
                        borderColor: '#93c5fd',
                        color: '#1d4ed8',
                      }}
                      title="Open Scheme-Wise Ledger Only for this Dealer"
                    >
                      <IconFileText size={15} />
                      <span>Scheme Ledger</span>
                    </Button>

                    <div style={{ textAlign: 'right', padding: '8px 14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Approved Credit Limit</div>
                      <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', marginTop: '2px' }}>
                        {fmtPKR(performanceData.creditControl?.creditLimit)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', padding: '8px 14px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: '#b91c1c', textTransform: 'uppercase', fontWeight: 700 }}>Used Credit</div>
                      <div style={{ fontSize: '16px', fontWeight: 800, color: '#b91c1c', fontFamily: 'monospace', marginTop: '2px' }}>
                        {fmtPKR(performanceData.creditControl?.usedCredit ?? performanceData.creditControl?.currentBalance)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', padding: '8px 14px', background: '#f0fdf4', border: '1.5px solid #86efac', borderRadius: '8px' }}>
                      <div style={{ fontSize: '11px', color: '#15803d', textTransform: 'uppercase', fontWeight: 700 }}>Pending Credit</div>
                      <div style={{ fontSize: '16px', fontWeight: 800, color: '#15803d', fontFamily: 'monospace', marginTop: '2px' }}>
                        {fmtPKR(performanceData.creditControl?.pendingCredit ?? performanceData.creditControl?.availableCredit)}
                      </div>
                    </div>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: '16px',
                    marginTop: '18px',
                    paddingTop: '16px',
                    borderTop: '1px solid #f1f5f9',
                  }}
                >
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Assigned Sales Officer</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                      <IconUser size={14} style={{ color: '#2563eb' }} />
                      <span>{performanceData.dealer?.assignedOfficer || 'Direct / Unassigned'}</span>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>City & Location</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '2px' }}>
                      <IconMapPin size={14} style={{ color: '#64748b' }} />
                      <span>{performanceData.dealer?.city || 'Punjab'}{performanceData.dealer?.address ? ` — ${performanceData.dealer.address}` : ''}</span>
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Contact Phone</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a', marginTop: '2px', fontFamily: 'monospace' }}>
                      {performanceData.dealer?.phone || '—'}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#b91c1c', fontWeight: 600 }}>Used Credit</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#b91c1c', marginTop: '2px', fontFamily: 'monospace' }}>
                      {fmtPKR(performanceData.creditControl?.usedCredit ?? performanceData.creditControl?.currentBalance)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#15803d', fontWeight: 600 }}>Pending Credit</div>
                    <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#15803d', marginTop: '2px', fontFamily: 'monospace' }}>
                      {fmtPKR(performanceData.creditControl?.pendingCredit ?? performanceData.creditControl?.availableCredit)}
                    </div>
                  </div>
                </div>
              </Card>

              {/* 4 Financial Target Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
                <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '18px 20px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>Period Actual Sales</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#2563eb', fontFamily: 'monospace', marginTop: '4px' }}>
                    {fmtPKR(performanceData.targets?.monthlyActualSales)}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <span style={{ fontSize: '12px', color: '#64748b' }}>
                      Target: {Number(performanceData.targets?.monthlyTarget || 0) > 0 ? fmtPKR(performanceData.targets?.monthlyTarget) : 'Not Assigned'}
                    </span>
                    {renderAchievementBadge(
                      performanceData.targets?.monthlyAchievementPercent || 0,
                      performanceData.targets?.monthlyTarget,
                      performanceData.targets?.monthlyActualSales
                    )}
                  </div>
                </Card>

                <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '18px 20px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>Annual Agreement Target</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace', marginTop: '4px' }}>
                    {Number(performanceData.targets?.annualAgreementTarget || 0) > 0 ? fmtPKR(performanceData.targets?.annualAgreementTarget) : 'No Annual Quota'}
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
                    {Number(performanceData.targets?.annualAgreementTarget || 0) > 0 ? 'Approved annual distributor agreement quota' : 'Individual distributor annual quota not set'}
                  </div>
                </Card>

                <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '18px 20px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>YTD Cumulative Sales</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#0284c7', fontFamily: 'monospace', marginTop: '4px' }}>
                    {fmtPKR(performanceData.targets?.ytdActualSales)}
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b', marginTop: '8px' }}>
                    {Number(performanceData.targets?.annualAgreementTarget || 0) > 0 ? (
                      <>
                        <strong style={{ color: '#0284c7' }}>{performanceData.targets?.ytdAchievementPercent || 0}%</strong> of Annual Agreement
                      </>
                    ) : (
                      <span style={{ color: '#16a34a', fontWeight: 600 }}>Active Fiscal Year Performance</span>
                    )}
                  </div>
                </Card>

                <Card style={{ background: '#fff', border: '1.5px solid #bbf7d0', borderRadius: '12px', padding: '18px 20px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '11px', color: '#047857', textTransform: 'uppercase', fontWeight: 700, letterSpacing: '0.05em' }}>Period Collection</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#047857', fontFamily: 'monospace', marginTop: '4px' }}>
                    {fmtPKR(metrics.totalCollection)}
                  </div>
                  <div style={{ fontSize: '12px', color: '#065f46', fontWeight: 600, marginTop: '8px' }}>
                    Collection %: {formatCollectionPercent(Number(metrics.totalCollection || 0), Number(performanceData.targets?.monthlyActualSales || 0))} • YTD: {fmtPKR(metrics.ytdCollection)}
                  </div>
                </Card>
              </div>

              {/* Product Formulation Breakdown & Recent Invoices Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(440px, 1fr))', gap: '16px' }}>
                {/* Formulation Breakdown */}
                <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <CardHeader style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', background: '#fff', margin: 0 }}>
                    <div>
                      <CardTitle style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>
                        Product-Level Formulation Breakdown
                      </CardTitle>
                      <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                        Commercial volume & revenue per agricultural formulation
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent style={{ padding: 0 }}>
                    <div style={{ overflowX: 'auto', maxHeight: '380px' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
                        <thead style={{ position: 'sticky', top: 0, background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          <tr>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Product</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Pack</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Qty</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Amount (PKR)</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Share</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredProducts.length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                                No product sales recorded in this period.
                              </td>
                            </tr>
                          ) : (
                            filteredProducts.map((p: any, idx: number) => (
                              <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '10px 14px', fontWeight: 600, color: '#0f172a' }}>{p.productName}</td>
                                <td style={{ padding: '10px 14px', textAlign: 'center', color: '#64748b' }}>{p.packing}</td>
                                <td style={{ padding: '10px 14px', textAlign: 'right', fontFamily: 'monospace', color: '#0f172a' }}>{Number(p.quantitySold).toLocaleString()}</td>
                                <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 700, fontFamily: 'monospace', color: '#2563eb' }}>{fmtPKR(p.salesAmount)}</td>
                                <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                                  <span style={{ padding: '2px 7px', borderRadius: '4px', background: '#eff6ff', color: '#1d4ed8', fontSize: '11px', fontWeight: 700, border: '1px solid #bfdbfe' }}>
                                    {p.shareOfTotalPercent}%
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>

                {/* Posted Invoices */}
                <Card style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <CardHeader style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', background: '#fff', margin: 0 }}>
                    <div>
                      <CardTitle style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#0f172a' }}>
                        Posted Sales Invoices in Period
                      </CardTitle>
                      <CardDescription style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                        Legally dispatched commercial tax invoices
                      </CardDescription>
                    </div>
                  </CardHeader>
                  <CardContent style={{ padding: 0 }}>
                    <div style={{ overflowX: 'auto', maxHeight: '380px' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
                        <thead style={{ position: 'sticky', top: 0, background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          <tr>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Invoice #</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Date</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Items</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'right' }}>Net Amount</th>
                            <th style={{ padding: '9px 14px', fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.05em', textAlign: 'center' }}>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(performanceData.invoices || []).length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                                No posted invoices found in this period.
                              </td>
                            </tr>
                          ) : (
                            (performanceData.invoices || []).map((inv: any) => (
                              <tr key={inv.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                                <td style={{ padding: '10px 14px', fontWeight: 700, fontFamily: 'monospace', color: '#0f172a' }}>
                                  {inv.invoiceNumber}
                                </td>
                                <td style={{ padding: '10px 14px', textAlign: 'center', color: '#64748b' }}>
                                  {new Date(inv.invoiceDate).toLocaleDateString()}
                                </td>
                                <td style={{ padding: '10px 14px', textAlign: 'center', color: '#475569' }}>
                                  {inv.itemsCount} lines
                                </td>
                                <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: 800, fontFamily: 'monospace', color: '#2563eb' }}>
                                  {fmtPKR(inv.netAmount)}
                                </td>
                                <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                                  <Button
                                    variant="secondary"
                                    onClick={() => openInvoicePreview(inv.id)}
                                    style={{ fontSize: '11px', padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                  >
                                    <IconEye size={12} />
                                    <span>View</span>
                                  </Button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          )}
        </>
      )}
        </>
      )}

      {/* Invoice Modal Preview */}
      <SalesInvoiceModal
        isOpen={isInvoiceModalOpen}
        onClose={() => setIsInvoiceModalOpen(false)}
        invoice={activeInvoice}
      />

      {/* In-App PDF Viewer Modal */}
      <PdfViewerModal
        isOpen={isPdfViewerOpen}
        onClose={() => setIsPdfViewerOpen(false)}
        title={pdfViewerTitle}
        htmlContent={pdfViewerHtml}
      />

      {/* Authoritative Dealer Sub-Ledger Modal */}
      <DealerLedgerModal
        isOpen={Boolean(selectedDealerForLedger)}
        onClose={() => setSelectedDealerForLedger(null)}
        dealer={selectedDealerForLedger}
        initialViewMode={dealerLedgerViewMode}
        initialScheme={dealerLedgerInitialScheme}
      />

      {/* Sales Officer Ledger Modal (Requirement 8) */}
      {officerLedgerData && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
          }}
          onClick={() => setOfficerLedgerData(null)}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: '14px',
              width: '100%',
              maxWidth: '1050px',
              maxHeight: '88vh',
              overflowY: 'auto',
              padding: '22px 24px',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
                  Sales Officer Ledger — {officerLedgerData.officer?.name || 'Sales Officer'}
                </h2>
                <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                  Period: {officerLedgerData.period?.periodLabel || 'Current Period'} • Dynamic Dealer Portfolio Performance
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const m = officerLedgerData.metrics || {};
                    const dealersList = officerLedgerData.dealers || [];
                    const pdfData: MarketPerformancePdfData = {
                      tierName: 'Sales Officer Ledger & Collection Report',
                      scopeTitle: officerLedgerData.officer?.name || 'Sales Officer',
                      periodLabel: officerLedgerData.period?.periodLabel || '',
                      metaFields: [
                        { label: 'Sales Officer', value: officerLedgerData.officer?.name || '—' },
                        { label: 'Total Salary', value: fmtPKR(m.totalSalary) },
                        { label: 'Total Expenses', value: fmtPKR(m.totalExpenses) },
                        { label: 'Salary & Expense %', value: `${m.salaryAndExpensePercent || 0}%` },
                        { label: 'Credit Exposure %', value: `${m.creditExposurePercent || 0}%` },
                      ],
                      kpis: [
                        { label: 'Sales Target', value: fmtPKR(m.target) },
                        { label: 'Total Sales', value: fmtPKR(m.totalRevenue), sub: `${m.achievementPercent || 0}% Achievement` },
                        { label: 'Total Collection', value: fmtPKR(m.totalCollection), sub: `${m.collectionPercent || 0}% Collection`, color: '#059669' },
                        { label: 'Outstanding Balance', value: fmtPKR(m.outstandingBalance), color: '#dc2626' },
                        { label: 'Credit Limit', value: fmtPKR(m.creditLimit) },
                        { label: 'Available Credit', value: fmtPKR(m.availableCredit), color: '#15803d' },
                      ],
                      tableTitle: 'Dealer-wise Collection Breakdown',
                      headers: [
                        { label: 'Dealer Name', align: 'left', width: '20%' },
                        { label: 'Target', align: 'right', width: '11%' },
                        { label: 'Sales', align: 'right', width: '12%' },
                        { label: 'Collection', align: 'right', width: '12%' },
                        { label: 'Outstanding', align: 'right', width: '12%' },
                        { label: 'Credit Limit', align: 'right', width: '11%' },
                        { label: 'Avail. Credit', align: 'right', width: '11%' },
                        { label: 'Collection %', align: 'right', width: '11%' },
                      ],
                      rows: [
                        ...dealersList.map((d: any) => [
                          { text: `${stripEntityCode(d.dealerName)}${d.address ? ` — ${d.address}` : d.city && d.city !== '—' ? ` — ${d.city}` : ''}`, bold: true },
                          { text: fmtPKR(d.target), align: 'right' as const },
                          { text: fmtPKR(d.actualSales), align: 'right' as const, bold: true },
                          { text: fmtPKR(d.totalCollection), align: 'right' as const, bold: true },
                          { text: fmtPKR(d.outstandingBalance), align: 'right' as const },
                          { text: fmtPKR(d.creditLimit), align: 'right' as const },
                          { text: fmtPKR(d.availableCredit), align: 'right' as const },
                          { text: formatCollectionPercent(Number(d.totalCollection || 0), Number(d.actualSales || 0)), align: 'right' as const, bold: true },
                        ]),
                        [
                          { text: 'GRAND TOTAL', bold: true },
                          { text: fmtPKR(dealersList.reduce((s: number, d: any) => s + Number(d.target || 0), 0)), align: 'right' as const, bold: true },
                          { text: fmtPKR(m.totalRevenue), align: 'right' as const, bold: true },
                          { text: fmtPKR(m.totalCollection), align: 'right' as const, bold: true },
                          { text: fmtPKR(m.outstandingBalance), align: 'right' as const, bold: true },
                          { text: fmtPKR(m.creditLimit), align: 'right' as const, bold: true },
                          { text: fmtPKR(m.availableCredit), align: 'right' as const, bold: true },
                          { text: `${m.collectionPercent || 0}%`, align: 'right' as const, bold: true },
                        ],
                      ],
                    };
                    exportMarketPerformancePdf(pdfData);
                  }}
                >
                  <IconDownload size={14} /> Download Officer PDF
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setOfficerLedgerData(null)}>
                  Close
                </Button>
              </div>
            </div>

            {(() => {
              const m = officerLedgerData.metrics || {};
              const dealersList = officerLedgerData.dealers || [];
              return (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '10px', marginBottom: '16px' }}>
                    <div style={{ padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Sales Target</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace' }}>{fmtPKR(m.target)}</div>
                      <div style={{ fontSize: '11px', color: '#0284c7', fontWeight: 600 }}>Ach: {m.achievementPercent || 0}%</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#1d4ed8', textTransform: 'uppercase' }}>Total Sales</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#1e3a8a', fontFamily: 'monospace' }}>{fmtPKR(m.totalRevenue)}</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#ecfdf5', border: '1.5px solid #6ee7b7', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#047857', textTransform: 'uppercase' }}>Total Collection</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#047857', fontFamily: 'monospace' }}>{fmtPKR(m.totalCollection)}</div>
                      <div style={{ fontSize: '11px', color: '#065f46', fontWeight: 700 }}>{m.collectionPercent || 0}% Collection</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#b91c1c', textTransform: 'uppercase' }}>Outstanding Balance</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#b91c1c', fontFamily: 'monospace' }}>{fmtPKR(m.outstandingBalance)}</div>
                      <div style={{ fontSize: '11px', color: '#991b1b', fontWeight: 600 }}>Exposure: {m.creditExposurePercent || 0}%</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Credit Limit</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace' }}>{fmtPKR(m.creditLimit)}</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#15803d', textTransform: 'uppercase' }}>Available Credit</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#15803d', fontFamily: 'monospace' }}>{fmtPKR(m.availableCredit)}</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Total Salary</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a', fontFamily: 'monospace' }}>{fmtPKR(m.totalSalary)}</div>
                    </div>
                    <div style={{ padding: '10px 12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '8px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 700, color: '#b45309', textTransform: 'uppercase' }}>Total Expenses</div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#92400e', fontFamily: 'monospace' }}>{fmtPKR(m.totalExpenses)}</div>
                      <div style={{ fontSize: '11px', color: '#b45309', fontWeight: 600 }}>Sal+Exp: {m.salaryAndExpensePercent || 0}%</div>
                    </div>
                  </div>

                  <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', textAlign: 'left' }}>
                      <thead>
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          <th style={{ padding: '10px 12px', fontWeight: 700 }}>Dealer</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right' }}>Target</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right' }}>Sales</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right', color: '#047857' }}>Collection</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right', color: '#b91c1c' }}>Outstanding</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right' }}>Credit Limit</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right', color: '#15803d' }}>Available Credit</th>
                          <th style={{ padding: '10px 12px', fontWeight: 700, textAlign: 'right', color: '#047857' }}>Collection %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dealersList.map((d: any) => (
                          <tr key={d.dealerId} style={{ borderBottom: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '10px 12px' }}>
                              <div style={{ fontWeight: 700, color: '#0f172a' }}>{stripEntityCode(d.dealerName)}</div>
                              {(d.address || (d.city && d.city !== '—')) && (
                                <div style={{ fontSize: '11px', color: '#64748b', marginTop: '2px' }}>
                                  {d.address || d.city}
                                </div>
                              )}
                            </td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(d.target)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#2563eb' }}>{fmtPKR(d.actualSales)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#047857' }}>{fmtPKR(d.totalCollection)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#b91c1c' }}>{fmtPKR(d.outstandingBalance)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace' }}>{fmtPKR(d.creditLimit)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#15803d' }}>{fmtPKR(d.availableCredit)}</td>
                            <td style={{ padding: '10px 12px', textAlign: 'right', fontFamily: 'monospace', fontWeight: 700, color: '#059669' }}>{formatCollectionPercent(Number(d.totalCollection || 0), Number(d.actualSales || 0))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};