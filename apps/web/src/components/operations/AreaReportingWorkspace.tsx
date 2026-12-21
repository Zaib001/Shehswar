'use client';

/**
 * SHEHSWAR ONE360 — Area Accounts & 38-Report Geographical Reporting Workspace
 *
 * Integrated directly into Market Performance with:
 * - Automatic geographical context inheritance (Company -> Province -> Region -> Zone -> Territory -> Dealer)
 * - 16-Indicator Area Accounts Dashboard (click any KPI to open underlying transactions)
 * - 4 Report Menus: Collection (6) | Sales (15) | Ledgers (14) | Others (3) + Searchable Report Directory
 * - Universal Dependent Filters (cascading Region -> Zone -> Territory -> Dealer, Select All, Clear)
 * - Expandable tables, sticky headers, sorting, pagination, column visibility controls, grand totals
 * - Hierarchical Drill-Down with preserved filter history stack + SourceDocumentDrillDownModal
 * - Print Preview, PDF Export (landscape + separate dealer pages), Direct Print & Excel Export
 */
import React, { useState } from 'react';
import {
  Button,
  Card,
  TableSkeleton,
  EmptyState,
  PdfViewerModal,
} from '../ui';
import { SourceDocumentDrillDownModal } from './SourceDocumentDrillDownModal';
import { formatAreaReportCell } from '../../lib/area-reporting-export';
import {
  useAreaReporting,
  AREA_REPORT_CATEGORIES as CATEGORY_META,
  EMPTY_AREA_REPORT_FILTER as EMPTY_FILTER,
  AreaReportCategory as ReportCategory,
  AreaReportFilterState as FilterState,
  InitialAreaGeoContext as InitialGeoContext,
} from '../../hooks/erp';
import {
  IconRefresh,
  IconEye,
  IconDownload,
  IconFileText,
  IconSearch,
  IconArrowLeft,
  IconChevronRight,
  IconFilter,
  IconPrinter,
} from '../icons';

export type { InitialGeoContext };

export interface AreaReportingWorkspaceProps {
  initialGeoContext?: InitialGeoContext;
  initialCategory?: ReportCategory;
  initialReportKey?: string | null;
}

export const AreaReportingWorkspace: React.FC<AreaReportingWorkspaceProps> = ({
  initialGeoContext,
  initialCategory = 'COLLECTION',
  initialReportKey = null,
}) => {
  const {
    effectiveCompanyId: activeCompanyId,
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
    navHistory,
    setNavHistory,
    openReport,
    goBackHistory: handleGoBackHistory,
    buildPreviewHtml,
    downloadPdf: handleDownloadPdf,
    directPrint: handleDirectPrint,
    exportExcel: handleExportExcel,
    hierarchyPath,
  } = useAreaReporting({
    initialGeoContext,
    initialCategory,
    initialReportKey,
  });

  const [showFilters, setShowFilters] = useState(true);
  const [showColPicker, setShowColPicker] = useState(false);

  // Source document drill-down modal
  const [sourceModal, setSourceModal] = useState<{
    isOpen: boolean;
    sourceType?: string;
    sourceId?: string;
    sourceNumber?: string;
  }>({ isOpen: false });

  // In-App PDF Viewer modal
  const [pdfPreview, setPdfPreview] = useState<{ isOpen: boolean; title: string; html: string }>({
    isOpen: false,
    title: '',
    html: '',
  });

  // Row drill-down handler (Geo scope OR Report OR Source document)
  const handleRowDrillDown = (drill: any) => {
    if (!drill) return;
    if (drill.type === 'SOURCE_DOCUMENT') {
      setSourceModal({
        isOpen: true,
        sourceType: drill.sourceType,
        sourceId: drill.sourceId,
        sourceNumber: drill.sourceNumber,
      });
      return;
    }
    if (drill.type === 'GEO_SCOPE' && drill.geoId) {
      const patch: Partial<FilterState> = {};
      if (drill.geoLevel === 'REGION') {
        patch.regionIds = [drill.geoId];
        patch.zoneIds = [];
        patch.territoryIds = [];
        patch.dealerIds = [];
      } else if (drill.geoLevel === 'ZONE') {
        patch.zoneIds = [drill.geoId];
        patch.territoryIds = [];
        patch.dealerIds = [];
      } else if (drill.geoLevel === 'TERRITORY') {
        patch.territoryIds = [drill.geoId];
        patch.dealerIds = [];
      } else if (drill.geoLevel === 'DEALER') {
        patch.dealerIds = [drill.geoId];
      }
      openReport(activeReportKey || 'LEDGER_ACCOUNTS_SUMMARY', patch, true);
      return;
    }
    if (drill.type === 'REPORT' && drill.targetReportKey) {
      openReport(drill.targetReportKey, drill.filterPatch || {}, true);
    }
  };

  const handlePreviewPdf = async (reportKeyOverride?: string) => {
    const preview = await buildPreviewHtml(reportKeyOverride);
    if (!preview) return;
    setPdfPreview({
      isOpen: true,
      title: preview.title,
      html: preview.html,
    });
  };

  const handleJumpHierarchyLevel = (level: 'ALL' | 'REGION' | 'ZONE' | 'TERRITORY' | 'DEALER') => {
    setFilters((prev) => {
      if (level === 'ALL') return { ...prev, regionIds: [], zoneIds: [], territoryIds: [], dealerIds: [] };
      if (level === 'REGION') return { ...prev, zoneIds: [], territoryIds: [], dealerIds: [] };
      if (level === 'ZONE') return { ...prev, territoryIds: [], dealerIds: [] };
      if (level === 'TERRITORY') return { ...prev, dealerIds: [] };
      return prev;
    });
    setPage(1);
  };

  const handleToggleSort = (colKey: string) => {
    if (sortBy === colKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(colKey);
      setSortDir('desc');
    }
    setPage(1);
  };

  const handleClearFilters = () => {
    setFilters({ ...EMPTY_FILTER });
    setPage(1);
  };

  const toggleSingleOrClear = (field: keyof FilterState, value: string) => {
    setFilters((prev) => {
      const next: any = { ...prev, [field]: value ? [value] : [] };
      // Cascade clear dependent child geographical filters
      if (field === 'regionIds') {
        next.zoneIds = [];
        next.territoryIds = [];
        next.dealerIds = [];
      } else if (field === 'zoneIds') {
        next.territoryIds = [];
        next.dealerIds = [];
      } else if (field === 'territoryIds') {
        next.dealerIds = [];
      }
      return next;
    });
    setPage(1);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* 1. TOP 4-MENU BAR (Collection | Sales | Ledgers | Others) + Report Search */}
      <Card style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '14px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => {
                setActiveReportKey(null);
                setNavHistory([]);
              }}
              style={{
                border: !activeReportKey ? '1.5px solid #0f172a' : '1px solid #cbd5e1',
                background: !activeReportKey ? '#0f172a' : '#f8fafc',
                color: !activeReportKey ? '#ffffff' : '#334155',
                borderRadius: '8px',
                padding: '7px 14px',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Area Accounts Dashboard
            </button>

            {CATEGORY_META.map((cat) => {
              const count = catalog.filter((r) => r.category === cat.id).length;
              const isSelected = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat.id);
                    setDirectorySearch('');
                  }}
                  style={{
                    border: isSelected ? `1.5px solid ${cat.color}` : '1px solid #cbd5e1',
                    background: isSelected ? cat.color : '#ffffff',
                    color: isSelected ? '#ffffff' : '#334155',
                    borderRadius: '8px',
                    padding: '7px 14px',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <span>{cat.label}</span>
                  <span
                    style={{
                      fontSize: '10.5px',
                      padding: '1px 6px',
                      borderRadius: '999px',
                      background: isSelected ? 'rgba(255,255,255,0.22)' : '#f1f5f9',
                      color: isSelected ? '#ffffff' : '#475569',
                    }}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <div style={{ position: 'relative', width: '240px' }}>
              <IconSearch size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
              <input
                type="text"
                value={directorySearch}
                onChange={(e) => setDirectorySearch(e.target.value)}
                placeholder="Search all 38 reports..."
                style={{
                  width: '100%',
                  height: '34px',
                  padding: '0 10px 0 30px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  fontSize: '12px',
                  outline: 'none',
                }}
              />
            </div>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowFilters((v) => !v)}
              style={{ height: '34px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
            >
              <IconFilter size={13} />
              <span>{showFilters ? 'Hide Filters' : 'Show Filters'}</span>
            </Button>
          </div>
        </div>

        {/* Searchable Report Directory Chips for the Selected Menu */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #f1f5f9' }}>
          {visibleCatalogReports.map((rep) => {
            const isCurrent = activeReportKey === rep.key;
            return (
              <button
                key={rep.key}
                type="button"
                onClick={() => openReport(rep.key, undefined, false)}
                title={rep.description}
                style={{
                  border: isCurrent ? '1.5px solid #1d4ed8' : '1px solid #e2e8f0',
                  background: isCurrent ? '#eff6ff' : '#f8fafc',
                  color: isCurrent ? '#1d4ed8' : '#334155',
                  borderRadius: '7px',
                  padding: '5px 10px',
                  fontSize: '11.5px',
                  fontWeight: isCurrent ? 700 : 600,
                  cursor: 'pointer',
                  transition: 'all 120ms ease',
                }}
              >
                {rep.title}
              </button>
            );
          })}
        </div>

        {/* Active Market Hierarchy Breadcrumb Path (Auto-Inherited & Synchronized) */}
        <div
          style={{
            marginTop: '10px',
            padding: '8px 12px',
            borderRadius: '8px',
            background: hierarchyPath.length > 0 ? '#ecfdf5' : '#f8fafc',
            border: hierarchyPath.length > 0 ? '1px solid #a7f3d0' : '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            fontSize: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
            <span style={{ fontWeight: 700, color: '#475569', fontSize: '11px', textTransform: 'uppercase' }}>
              Active Hierarchy:
            </span>
            <button
              type="button"
              onClick={() => handleJumpHierarchyLevel('ALL')}
              style={{
                border: 'none',
                background: hierarchyPath.length === 0 ? '#0f172a' : '#ffffff',
                color: hierarchyPath.length === 0 ? '#ffffff' : '#334155',
                padding: '2px 8px',
                borderRadius: '5px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {branding.name}
            </button>
            {hierarchyPath.map((node, idx) => {
              const isLast = idx === hierarchyPath.length - 1;
              return (
                <React.Fragment key={`${node.level}-${node.id}`}>
                  <IconChevronRight size={12} style={{ color: '#94a3b8' }} />
                  <button
                    type="button"
                    onClick={() => handleJumpHierarchyLevel(node.level)}
                    title={`Click to scope to ${node.level.toLowerCase()} ${node.label} and clear lower filters`}
                    style={{
                      border: isLast ? '1px solid #059669' : '1px solid #cbd5e1',
                      background: isLast ? '#059669' : '#ffffff',
                      color: isLast ? '#ffffff' : '#0f172a',
                      padding: '2px 9px',
                      borderRadius: '5px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    <span style={{ opacity: 0.78, marginRight: '4px', fontSize: '10px' }}>{node.level}:</span>
                    {node.label}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
          {hierarchyPath.length > 0 && (
            <span style={{ fontSize: '11px', color: '#047857', fontWeight: 600 }}>
              Inherited automatically across all 4 report categories &amp; PDF/Excel exports
            </span>
          )}
        </div>
      </Card>

      {/* 2. UNIVERSAL DEPENDENT REPORTING FILTERS */}
      {showFilters && (
        <Card style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 18px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: '10px' }}>
            {/* Financial Year */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Financial Year
              </label>
              <select
                value={filters.financialYear}
                onChange={(e) => {
                  setFilters((p) => ({ ...p, financialYear: e.target.value, fromDate: '', toDate: '' }));
                  setPage(1);
                }}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="ALL">All Years</option>
                {(filterOptions?.financialYears || []).map((fy: string) => (
                  <option key={fy} value={fy}>FY {fy}</option>
                ))}
              </select>
            </div>

            {/* From Date */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                From Date
              </label>
              <input
                type="date"
                value={filters.fromDate}
                onChange={(e) => { setFilters((p) => ({ ...p, fromDate: e.target.value })); setPage(1); }}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              />
            </div>

            {/* To Date */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                To Date
              </label>
              <input
                type="date"
                value={filters.toDate}
                onChange={(e) => { setFilters((p) => ({ ...p, toDate: e.target.value })); setPage(1); }}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              />
            </div>

            {/* Province */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Province
              </label>
              <select
                value={filters.province}
                onChange={(e) => {
                  setFilters((p) => ({ ...p, province: e.target.value, regionIds: [], zoneIds: [], territoryIds: [], dealerIds: [] }));
                  setPage(1);
                }}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Provinces</option>
                {(filterOptions?.provinces || []).map((pr: string) => (
                  <option key={pr} value={pr}>{pr}</option>
                ))}
              </select>
            </div>

            {/* Region */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Region
              </label>
              <select
                value={filters.regionIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('regionIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Regions</option>
                {(filterOptions?.regions || []).map((r: any) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>

            {/* Zone (dependent on Region) */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Zone
              </label>
              <select
                value={filters.zoneIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('zoneIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Zones</option>
                {(filterOptions?.zones || []).map((z: any) => (
                  <option key={z.id} value={z.id}>{z.name}</option>
                ))}
              </select>
            </div>

            {/* Territory (dependent on Zone/Region) */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Territory
              </label>
              <select
                value={filters.territoryIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('territoryIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Territories</option>
                {(filterOptions?.territories || []).map((t: any) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>

            {/* Sales Officer */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Sales Officer
              </label>
              <select
                value={filters.salesOfficerIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('salesOfficerIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Sales Officers</option>
                {(filterOptions?.salesOfficers || []).map((o: any) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </div>

            {/* Dealer / Party */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Dealer / Party
              </label>
              <select
                value={filters.dealerIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('dealerIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Dealers ({filterOptions?.dealers?.length || 0})</option>
                {(filterOptions?.dealers || []).map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.name}{d.territoryName ? ` — ${d.territoryName}` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Scheme */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Scheme
              </label>
              <select
                value={filters.schemes[0] || ''}
                onChange={(e) => toggleSingleOrClear('schemes', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Schemes</option>
                {(filterOptions?.schemes || []).map((s: any) => (
                  <option key={s.code} value={s.code}>
                    {s.code}{s.name && s.name !== s.code ? ` — ${s.name}` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Product */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Product
              </label>
              <select
                value={filters.productIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('productIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Products</option>
                {(filterOptions?.products || []).map((p: any) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>

            {/* Product Category */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Category
              </label>
              <select
                value={filters.productCategories[0] || ''}
                onChange={(e) => toggleSingleOrClear('productCategories', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Categories</option>
                {(filterOptions?.productCategories || []).map((c: string) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            {/* Pack Size */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Pack Size
              </label>
              <select
                value={filters.packSizes[0] || ''}
                onChange={(e) => toggleSingleOrClear('packSizes', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Pack Sizes</option>
                {(filterOptions?.packSizes || []).map((ps: string) => (
                  <option key={ps} value={ps}>{ps}</option>
                ))}
              </select>
            </div>

            {/* Warehouse */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Warehouse
              </label>
              <select
                value={filters.warehouseIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('warehouseIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Warehouses</option>
                {(filterOptions?.warehouses || []).map((w: any) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>

            {/* Payment Method */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Payment Method
              </label>
              <select
                value={filters.paymentMethods[0] || ''}
                onChange={(e) => toggleSingleOrClear('paymentMethods', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Methods</option>
                {(filterOptions?.paymentMethods || ['CASH', 'BANK', 'CHEQUE', 'ONLINE', 'DD', 'OTHER']).map((m: string) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>

            {/* Bank Account */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Bank Account
              </label>
              <select
                value={filters.bankAccountIds[0] || ''}
                onChange={(e) => toggleSingleOrClear('bankAccountIds', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Banks</option>
                {(filterOptions?.bankAccounts || []).map((b: any) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>

            {/* Status */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Document Status
              </label>
              <select
                value={filters.statuses[0] || ''}
                onChange={(e) => toggleSingleOrClear('statuses', e.target.value)}
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value="">All Statuses</option>
                {(filterOptions?.statuses || ['POSTED', 'DRAFT', 'REVERSED', 'CANCELLED']).map((st: string) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </div>

            {/* Invoice Number / PR Number / From-To */}
            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                Invoice #
              </label>
              <input
                type="text"
                value={filters.invoiceNumber}
                onChange={(e) => { setFilters((p) => ({ ...p, invoiceNumber: e.target.value })); setPage(1); }}
                placeholder="e.g. SLA135"
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                {activeReportKey === 'COLL_PR_FROM_TO' ? 'PR # From' : 'PR #'}
              </label>
              <input
                type="text"
                value={activeReportKey === 'COLL_PR_FROM_TO' ? filters.prNumberFrom : filters.prNumber}
                onChange={(e) => {
                  const val = e.target.value;
                  setFilters((p) =>
                    activeReportKey === 'COLL_PR_FROM_TO' ? { ...p, prNumberFrom: val } : { ...p, prNumber: val },
                  );
                  setPage(1);
                }}
                placeholder="e.g. PR-0001"
                style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              />
            </div>

            {activeReportKey === 'COLL_PR_FROM_TO' && (
              <div>
                <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                  PR # To
                </label>
                <input
                  type="text"
                  value={filters.prNumberTo}
                  onChange={(e) => { setFilters((p) => ({ ...p, prNumberTo: e.target.value })); setPage(1); }}
                  placeholder="e.g. PR-0500"
                  style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                />
              </div>
            )}

            {activeReportKey === 'LEDGER_AR_AGING' && (
              <div>
                <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '3px' }}>
                  Aging Buckets (Days)
                </label>
                <input
                  type="text"
                  value={filters.agingBuckets}
                  onChange={(e) => setFilters((p) => ({ ...p, agingBuckets: e.target.value }))}
                  placeholder="30,60,90,120"
                  style={{ width: '100%', height: '34px', padding: '0 8px', borderRadius: '7px', border: '1px solid #cbd5e1', fontSize: '12px' }}
                />
              </div>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #f1f5f9', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ fontSize: '11.5px', color: '#475569' }}>
              Scope: <strong style={{ color: '#0f172a' }}>{reportData?.scopeSummary || dashboardData?.scopeSummary || branding.name}</strong>
              {filterOptions?.geoScope && !filterOptions.geoScope.isCompanyWide && (
                <span style={{ marginLeft: '8px', padding: '2px 7px', background: '#fef3c7', color: '#b45309', borderRadius: '4px', fontSize: '10.5px', fontWeight: 700 }}>
                  RBAC Scope: {filterOptions.geoScope.roleLabel}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                Clear Filters
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  fetchDashboard();
                  if (activeReportKey) fetchActiveReport();
                }}
              >
                <IconRefresh size={13} /> Apply &amp; Refresh
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* 3. MODE A: 16-INDICATOR AREA ACCOUNTS DASHBOARD (When no specific report is selected) */}
      {!activeReportKey ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0f172a' }}>
                Area Accounts Financial Dashboard — {dashboardData?.scopeSummary || branding.name}
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#64748b' }}>
                Click any financial indicator to drill directly into its authoritative transaction report • Period: {dashboardData?.periodLabel || 'All Time'}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <Button variant="secondary" size="sm" onClick={() => handlePreviewPdf('LEDGER_AREA_POSITION_DETAIL')} disabled={dashboardLoading || exporting}>
                <IconEye size={13} /> View Complete PDF
              </Button>
              <Button variant="primary" size="sm" onClick={() => handleDownloadPdf('LEDGER_AREA_POSITION_DETAIL')} disabled={dashboardLoading || exporting}>
                <IconDownload size={13} /> Download Complete PDF
              </Button>
              <Button variant="secondary" size="sm" onClick={() => handleDirectPrint('LEDGER_AREA_POSITION_DETAIL')} disabled={dashboardLoading || exporting}>
                <IconPrinter size={13} /> Print Report
              </Button>
            </div>
          </div>

          {dashboardLoading ? (
            <TableSkeleton rows={4} columns={4} />
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '12px' }}>
              {(dashboardData?.kpis || []).map((kpi: any) => {
                const accent =
                  kpi.tone === 'success'
                    ? '#059669'
                    : kpi.tone === 'danger'
                      ? '#dc2626'
                      : kpi.tone === 'warning'
                        ? '#d97706'
                        : kpi.tone === 'primary'
                          ? '#2563eb'
                          : '#0f172a';
                return (
                  <button
                    key={kpi.key}
                    type="button"
                    onClick={() => kpi.drillDownReportKey && openReport(kpi.drillDownReportKey, kpi.drillDownFilterPatch)}
                    style={{
                      textAlign: 'left',
                      background: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderLeft: `4px solid ${accent}`,
                      borderRadius: '10px',
                      padding: '14px 16px',
                      cursor: kpi.drillDownReportKey ? 'pointer' : 'default',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                      transition: 'transform 120ms ease, box-shadow 120ms ease',
                    }}
                    className="hover:shadow-md hover:-translate-y-0.5"
                    title="Click to inspect underlying report"
                  >
                    <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span>{kpi.label}</span>
                      {kpi.drillDownReportKey && <IconChevronRight size={12} style={{ color: '#94a3b8' }} />}
                    </div>
                    <div style={{ fontSize: '18px', fontWeight: 800, color: accent, fontFamily: 'monospace', marginTop: '6px' }}>
                      {kpi.formattedValue}
                    </div>
                    {kpi.subtitle && (
                      <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '3px' }}>{kpi.subtitle}</div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Reconciliation Integrity Notice */}
          {dashboardData?.reconciliationNotes?.length > 0 && (
            <div style={{ padding: '12px 16px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '10px', fontSize: '12px', color: '#475569', lineHeight: 1.6 }}>
              <strong style={{ color: '#0f172a' }}>Accounting &amp; Reconciliation Integrity:</strong>
              {dashboardData.reconciliationNotes.map((n: string, i: number) => (
                <div key={i}>• {n}</div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* 4. MODE B: ACTIVE REPORT VIEWER (Any of the 38 Reports) */
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {/* Report Header, Breadcrumb Back Button & Export Controls */}
          <Card style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', padding: '14px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                <Button variant="outline" size="sm" onClick={handleGoBackHistory} style={{ marginTop: '2px' }}>
                  <IconArrowLeft size={13} /> {navHistory.length > 0 ? 'Back' : 'Dashboard'}
                </Button>
                <div>
                  <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0f172a' }}>
                    {reportData?.title || catalog.find((r) => r.key === activeReportKey)?.title}
                  </h2>
                  <div style={{ fontSize: '12px', color: '#64748b', marginTop: '2px' }}>
                    {reportData?.subtitle} • <strong>{reportData?.scopeSummary}</strong> • {reportData?.periodLabel}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative' }}>
                  <Button variant="secondary" size="sm" onClick={() => setShowColPicker((v) => !v)}>
                    Columns ({visibleColumns.length}/{reportData?.columns?.length || 0})
                  </Button>
                  {showColPicker && reportData?.columns && (
                    <div
                      style={{
                        position: 'absolute',
                        right: 0,
                        top: '38px',
                        zIndex: 40,
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderRadius: '8px',
                        boxShadow: '0 10px 25px rgba(15,23,42,0.16)',
                        padding: '10px',
                        minWidth: '210px',
                        maxHeight: '280px',
                        overflowY: 'auto',
                      }}
                    >
                      {reportData.columns.map((c: any) => (
                        <label
                          key={c.key}
                          style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12px', padding: '4px 2px', cursor: 'pointer' }}
                        >
                          <input
                            type="checkbox"
                            checked={!hiddenCols[c.key]}
                            onChange={() => setHiddenCols((prev) => ({ ...prev, [c.key]: !prev[c.key] }))}
                          />
                          <span>{c.label}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <Button variant="secondary" size="sm" onClick={() => handlePreviewPdf()} disabled={reportLoading || exporting || !reportData}>
                  <IconEye size={13} /> View PDF
                </Button>
                <Button variant="primary" size="sm" onClick={() => handleDownloadPdf()} disabled={reportLoading || exporting || !reportData}>
                  <IconDownload size={13} /> {reportData?.separatePagesPdf ? 'Download PDF (Separate Pages)' : 'Download PDF'}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => handleDirectPrint()} disabled={reportLoading || exporting || !reportData}>
                  <IconPrinter size={13} /> Print Report
                </Button>
                <Button variant="secondary" size="sm" onClick={() => handleExportExcel()} disabled={reportLoading || exporting || !reportData}>
                  <IconFileText size={13} /> Excel
                </Button>
              </div>
            </div>

            {/* Report KPI Summary Strip */}
            {reportData?.kpis?.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px', marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #f1f5f9' }}>
                {reportData.kpis.map((k: any) => (
                  <div key={k.key} style={{ padding: '8px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                    <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{k.label}</div>
                    <div style={{ fontSize: '15px', fontWeight: 800, fontFamily: 'monospace', color: '#0f172a', marginTop: '2px' }}>{k.formattedValue}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Report Table Search + Page Size Bar */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div style={{ position: 'relative', width: '280px' }}>
              <IconSearch size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
              <input
                type="text"
                value={filters.search}
                onChange={(e) => { setFilters((p) => ({ ...p, search: e.target.value })); setPage(1); }}
                placeholder="Search inside report rows..."
                style={{ width: '100%', height: '34px', padding: '0 10px 0 30px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12px', color: '#475569' }}>
              <span>
                Showing <strong>{reportData?.rows?.length || 0}</strong> of <strong>{reportData?.pagination?.totalRows || 0}</strong> records
              </span>
              <select
                value={pageSize}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                style={{ height: '30px', padding: '0 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px', background: '#fff' }}
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={200}>200 / page</option>
              </select>
            </div>
          </div>

          {/* Interactive Report Data Table */}
          <Card style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: '12px', overflow: 'hidden' }}>
            {reportLoading ? (
              <div style={{ padding: '20px' }}>
                <TableSkeleton rows={8} columns={Math.max(5, visibleColumns.length)} />
              </div>
            ) : !reportData || (reportData.rows || []).length === 0 ? (
              <div style={{ padding: '36px' }}>
                <EmptyState
                  title="No Records Found"
                  description="No authoritative transactions match the selected geographical scope and filters."
                />
              </div>
            ) : (
              <div style={{ overflowX: 'auto', maxHeight: '580px', overflowY: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', textAlign: 'left' }}>
                  <thead style={{ position: 'sticky', top: 0, zIndex: 2, background: '#1e293b', color: '#f8fafc' }}>
                    <tr>
                      <th style={{ padding: '10px 8px', width: '36px', textAlign: 'center' }}>#</th>
                      {visibleColumns.map((col: any) => (
                        <th
                          key={col.key}
                          onClick={() => col.sortable && handleToggleSort(col.key)}
                          style={{
                            padding: '10px 12px',
                            textAlign: col.align || 'left',
                            fontWeight: 700,
                            whiteSpace: 'nowrap',
                            cursor: col.sortable ? 'pointer' : 'default',
                            userSelect: 'none',
                          }}
                        >
                          {col.label}
                          {sortBy === col.key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(reportData.rows || []).map((row: any, idx: number) => {
                      const hasChildren = Array.isArray(row.children) && row.children.length > 0;
                      const isExpanded = Boolean(expandedRowIds[row.id]);
                      return (
                        <React.Fragment key={row.id || idx}>
                          <tr
                            onClick={() => {
                              if (hasChildren) {
                                setExpandedRowIds((prev) => ({ ...prev, [row.id]: !prev[row.id] }));
                              } else if (row.drillDown) {
                                handleRowDrillDown(row.drillDown);
                              }
                            }}
                            style={{
                              borderBottom: '1px solid #e2e8f0',
                              backgroundColor: idx % 2 === 0 ? '#ffffff' : '#f8fafc',
                              cursor: hasChildren || row.drillDown ? 'pointer' : 'default',
                            }}
                            className="hover:bg-blue-50/70 transition-colors"
                          >
                            <td style={{ padding: '8px 8px', textAlign: 'center', color: '#64748b', fontFamily: 'monospace', fontWeight: 700 }}>
                              {hasChildren ? (isExpanded ? '−' : '+') : (page - 1) * pageSize + idx + 1}
                            </td>
                            {visibleColumns.map((col: any, cIdx: number) => {
                              const rawVal = row.cells?.[col.key];
                              const displayVal = formatAreaReportCell(rawVal, col.format);
                              const isNum = col.format === 'currency' || col.format === 'number' || col.format === 'percent';
                              return (
                                <td
                                  key={col.key}
                                  style={{
                                    padding: '8px 12px',
                                    textAlign: col.align || 'left',
                                    fontFamily: isNum ? 'monospace' : undefined,
                                    whiteSpace: isNum || col.format === 'date' ? 'nowrap' : undefined,
                                    fontWeight: cIdx === 0 || col.format === 'currency' ? 600 : 400,
                                    color:
                                      cIdx === 0 && row.drillDown
                                        ? '#1d4ed8'
                                        : col.key.toLowerCase().includes('collection')
                                          ? '#047857'
                                          : col.key.toLowerCase().includes('outstanding') || col.key.toLowerCase().includes('overdue')
                                            ? '#b91c1c'
                                            : '#0f172a',
                                  }}
                                >
                                  {col.format === 'badge' ? (
                                    <span style={{ padding: '2px 7px', borderRadius: '4px', fontSize: '11px', fontWeight: 700, background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe' }}>
                                      {displayVal}
                                    </span>
                                  ) : cIdx === 0 && row.drillDown && hasChildren ? (
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        handleRowDrillDown(row.drillDown);
                                      }}
                                      className="text-blue-700 hover:underline font-bold text-left"
                                      title="Click to drill down"
                                    >
                                      {displayVal}
                                    </button>
                                  ) : (
                                    displayVal
                                  )}
                                </td>
                              );
                            })}
                          </tr>

                          {/* Expandable Child Sub-Table */}
                          {hasChildren && isExpanded && (
                            <tr>
                              <td colSpan={visibleColumns.length + 1} style={{ padding: '10px 18px', background: '#f1f5f9', borderBottom: '2px solid #cbd5e1' }}>
                                <div style={{ overflowX: 'auto', border: '1px solid #cbd5e1', borderRadius: '8px', background: '#fff' }}>
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11.5px' }}>
                                    <thead style={{ background: '#e2e8f0', color: '#1e293b' }}>
                                      <tr>
                                        {(row.childColumns || []).map((cc: any) => (
                                          <th key={cc.key} style={{ padding: '7px 10px', textAlign: cc.align || 'left', fontWeight: 700 }}>
                                            {cc.label}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {row.children.map((ch: any, chIdx: number) => (
                                        <tr
                                          key={ch.id || chIdx}
                                          onClick={() => ch.drillDown && handleRowDrillDown(ch.drillDown)}
                                          style={{ borderBottom: '1px solid #f1f5f9', cursor: ch.drillDown ? 'pointer' : 'default' }}
                                          className="hover:bg-blue-50/60"
                                        >
                                          {(row.childColumns || []).map((cc: any) => (
                                            <td
                                              key={cc.key}
                                              style={{
                                                padding: '6px 10px',
                                                textAlign: cc.align || 'left',
                                                fontFamily: cc.format === 'currency' || cc.format === 'number' || cc.format === 'percent' ? 'monospace' : undefined,
                                              }}
                                            >
                                              {formatAreaReportCell(ch.cells?.[cc.key], cc.format)}
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                  {reportData.totals && Object.keys(reportData.totals).length > 0 && (
                    <tfoot style={{ background: '#f1f5f9', borderTop: '2px solid #64748b', fontWeight: 800 }}>
                      <tr>
                        <td style={{ padding: '10px 8px' }}></td>
                        {visibleColumns.map((col: any) => {
                          const raw = reportData.totals[col.key];
                          const isNum = col.format === 'currency' || col.format === 'number' || col.format === 'percent';
                          return (
                            <td
                              key={col.key}
                              style={{
                                padding: '10px 12px',
                                textAlign: col.align || 'left',
                                fontFamily: isNum ? 'monospace' : undefined,
                                whiteSpace: isNum ? 'nowrap' : undefined,
                                color: '#0f172a',
                              }}
                            >
                              {raw !== undefined && raw !== null ? formatAreaReportCell(raw, col.format) : ''}
                            </td>
                          );
                        })}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}

            {/* Pagination Bar */}
            {reportData?.pagination && reportData.pagination.totalPages > 1 && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', borderTop: '1px solid #e2e8f0', background: '#f8fafc' }}>
                <span style={{ fontSize: '12px', color: '#475569' }}>
                  Page <strong>{reportData.pagination.page}</strong> of <strong>{reportData.pagination.totalPages}</strong>
                </span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= reportData.pagination.totalPages}
                    onClick={() => setPage((p) => Math.min(reportData.pagination.totalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Card>

          {/* Report Notes */}
          {reportData?.notes?.length > 0 && (
            <div style={{ padding: '10px 14px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '11.5px', color: '#475569' }}>
              {reportData.notes.map((n: string, i: number) => (
                <div key={i}>• {n}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Source Document Drill-Down Modal */}
      <SourceDocumentDrillDownModal
        isOpen={sourceModal.isOpen}
        onClose={() => setSourceModal({ isOpen: false })}
        sourceType={sourceModal.sourceType}
        sourceId={sourceModal.sourceId}
        sourceNumber={sourceModal.sourceNumber}
        companyId={activeCompanyId || undefined}
        onUpdated={() => {
          fetchDashboard();
          if (activeReportKey) fetchActiveReport();
        }}
      />

      {/* In-App PDF Print Preview Modal */}
      <PdfViewerModal
        isOpen={pdfPreview.isOpen}
        onClose={() => setPdfPreview({ isOpen: false, title: '', html: '' })}
        title={pdfPreview.title}
        htmlContent={pdfPreview.html}
      />
    </div>
  );
};
