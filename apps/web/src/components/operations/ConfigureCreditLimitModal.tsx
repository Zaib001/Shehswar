'use client';

/**
 * SHEHSWAR ONE360 — Redesigned Configure Hierarchical Credit Limit Modal
 *
 * Features:
 * - Compact, responsive, zero-clutter 3-section modal matching Shehswar ERP design system
 * - Complete Company → Region → Zone → Territory → Dealer / Sales Officer cascading hierarchy
 * - Multi-zone Sales Officer support with automatic clearing of dependent selections
 * - Authoritative live financial, parent/child allocation & audit snapshot from PostgreSQL
 * - Full mouse-free keyboard workflow: auto-focus, searchable comboboxes, Arrow/Enter/Tab/Shift+Tab,
 *   Escape (closes dropdown first, then modal), Ctrl+S save, focus trap & trigger focus return
 */
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Modal, Button, Input, Badge } from '../ui';
import { SearchableCombobox, ComboboxOption } from '../ui/SearchableCombobox';
import { DealerSearchSelect } from './DealerSearchSelect';
import { IconCheck, IconLock, IconRefresh, IconAlertTriangle } from '../icons';
import { ApiClient } from '../../lib/api-client';
import { useToast } from '../../context/toast-context';
import { stripEntityCode } from '../../lib/display-cleanup';
import { focusFirstValidId } from '../../lib/keyboard-nav';

export type CreditTierLevel = 'DEALER' | 'SALES_OFFICER' | 'TERRITORY' | 'ZONE' | 'REGION' | 'COMPANY';

export interface CreditLimitInitialTarget {
  level?: CreditTierLevel;
  entityId?: string;
  regionId?: string;
  zoneId?: string;
  territoryId?: string;
  creditLimit?: number;
  nearLimitThresholdPercent?: number;
  maxCreditPercentage?: number;
  creditControlMode?: string;
  status?: string;
  effectiveFrom?: string;
  effectiveTo?: string | null;
  approvalAuthority?: string;
  notes?: string;
}

export interface ConfigureCreditLimitModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  companyName?: string;
  initialTarget?: CreditLimitInitialTarget | null;
  onSaved?: (savedRecord: any) => void;
}

interface HierarchyOptionsResponse {
  company: { id: string; name: string; code: string; configuredLimit: number } | null;
  regions: Array<{ id: string; code: string; name: string; configuredLimit: number; limitStatus: string | null }>;
  zones: Array<{ id: string; code: string; name: string; regionId: string; regionName: string; configuredLimit: number; limitStatus: string | null }>;
  territories: Array<{
    id: string;
    code: string;
    name: string;
    zoneId: string;
    zoneName: string;
    regionId: string;
    regionName: string;
    configuredLimit: number;
    limitStatus: string | null;
  }>;
  dealers: Array<{
    id: string;
    code: string;
    name: string;
    businessName: string;
    city: string;
    address: string;
    territoryId: string;
    territoryName: string;
    territory?: any;
    zoneId: string;
    zoneName: string;
    regionId: string;
    regionName: string;
    assignedFieldOfficerId: string;
    assignedOfficer?: any;
    creditLimit: number;
    currentBalance: number;
    limitStatus: string | null;
  }>;
  salesOfficers: Array<{
    id: string;
    name: string;
    email: string;
    phone: string;
    regionIds: string[];
    zoneIds: string[];
    territoryIds: string[];
    regionNames: string[];
    zoneNames: string[];
    territoryNames: string[];
    dealerCount: number;
    configuredLimit: number;
    limitStatus: string | null;
  }>;
}

interface EntitySummaryResponse {
  entity: {
    id: string;
    level: CreditTierLevel;
    name: string;
    code: string | null;
    hierarchyPath: string;
    regionId: string | null;
    zoneId: string | null;
    territoryId: string | null;
  };
  configured: {
    id: string | null;
    creditLimit: number;
    isExplicit: boolean;
    effectiveLimit: number;
    creditControlMode: string;
    maxCreditPercentage: number;
    nearLimitThresholdPercent: number;
    status: string;
    effectiveFrom: string | null;
    effectiveTo: string | null;
    approvalAuthority: string | null;
    notes: string | null;
    lastUpdatedAt: string | null;
    updatedByName: string | null;
  };
  financials: {
    outstandingBalance: number;
    utilizedCredit: number;
    availableCredit: number;
    utilizationPercent: number;
    creditStatus: string;
    netSales: number;
    creditPercentage: number;
    maxAllowedCreditByPercentage: number;
  };
  parentContext: {
    level: CreditTierLevel;
    entityId: string;
    entityName: string;
    configuredLimit: number;
    effectiveLimit: number;
    totalAllocatedToSiblings: number;
    otherSiblingsAllocated: number;
    remainingAllocatable: number;
  } | null;
  childrenContext: {
    childLevel: CreditTierLevel;
    childCount: number;
    totalAllocatedToChildren: number;
    remainingToAllocate: number;
  } | null;
  history: Array<{
    id: string;
    creditLimit: number;
    creditControlMode: string;
    nearLimitThresholdPercent: number;
    maxCreditPercentage: number;
    status: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    approvalAuthority: string | null;
    notes: string | null;
    updatedByName: string;
    updatedAt: string;
  }>;
}

const TIER_OPTIONS: Array<{ value: CreditTierLevel; label: string; shortLabel: string }> = [
  { value: 'DEALER', label: 'Dealer', shortLabel: 'Dealer' },
  { value: 'TERRITORY', label: 'Territory', shortLabel: 'Territory' },
  { value: 'ZONE', label: 'Zone', shortLabel: 'Zone' },
  { value: 'REGION', label: 'Region', shortLabel: 'Region' },
  { value: 'SALES_OFFICER', label: 'Sales Officer', shortLabel: 'Sales Officer' },
  { value: 'COMPANY', label: 'Company', shortLabel: 'Company' },
];

const fmtPKR = (val: number | string | null | undefined): string => {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'PKR 0';
  return `PKR ${Math.round(num).toLocaleString('en-PK')}`;
};

const fmtDate = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const toIsoDateInput = (iso?: string | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
};

export const ConfigureCreditLimitModal: React.FC<ConfigureCreditLimitModalProps> = ({
  isOpen,
  onClose,
  companyId,
  companyName,
  initialTarget,
  onSaved,
}) => {
  const { showToast } = useToast();
  const isEditMode = Boolean(initialTarget?.entityId);

  const [hierarchy, setHierarchy] = useState<HierarchyOptionsResponse | null>(null);
  const [loadingHierarchy, setLoadingHierarchy] = useState(false);

  // Scope & Cascading Hierarchy State
  const [level, setLevel] = useState<CreditTierLevel>('DEALER');
  const [regionId, setRegionId] = useState<string>('');
  const [zoneId, setZoneId] = useState<string>('');
  const [territoryId, setTerritoryId] = useState<string>('');
  const [entityId, setEntityId] = useState<string>('');

  // Form Fields
  const [creditLimit, setCreditLimit] = useState<string>('');
  const [creditControlMode, setCreditControlMode] = useState<'BOTH' | 'FIXED' | 'PERCENTAGE'>('BOTH');
  const [warningThresholdPct, setWarningThresholdPct] = useState<string>('85');
  const [maxCreditPercentage, setMaxCreditPercentage] = useState<string>('20');
  const [status, setStatus] = useState<'ACTIVE' | 'SUSPENDED' | 'INACTIVE'>('ACTIVE');
  const [effectiveFrom, setEffectiveFrom] = useState<string>(new Date().toISOString().slice(0, 10));
  const [effectiveTo, setEffectiveTo] = useState<string>('');
  const [approvalAuthority, setApprovalAuthority] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  // Live Summary & UI Feedback State
  const [entitySummary, setEntitySummary] = useState<EntitySummaryResponse | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [validationError, setValidationError] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);
  const isSavingRef = useRef(false);
  const hydratedEntityRef = useRef<string>('');

  // Load company-scoped hierarchy options when modal opens
  useEffect(() => {
    if (!isOpen || !companyId) return;
    let active = true;
    setLoadingHierarchy(true);
    setValidationError('');
    setShowHistory(false);

    ApiClient.get<HierarchyOptionsResponse>(
      `/api/v1/credit/hierarchy-options?companyId=${encodeURIComponent(companyId)}`,
    )
      .then((res) => {
        if (!active) return;
        const data = (res as any)?.data || res;
        setHierarchy(data || null);
      })
      .catch((err: any) => {
        if (!active) return;
        setValidationError(err?.message || 'Failed to load company market hierarchy.');
      })
      .finally(() => {
        if (active) setLoadingHierarchy(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, companyId]);

  // Initialize form state when modal opens (Create vs Edit)
  useEffect(() => {
    if (!isOpen) {
      hydratedEntityRef.current = '';
      return;
    }

    const initLevel: CreditTierLevel = initialTarget?.level || 'DEALER';
    setLevel(initLevel);
    setRegionId(initialTarget?.regionId || '');
    setZoneId(initialTarget?.zoneId || '');
    setTerritoryId(initialTarget?.territoryId || '');
    setEntityId(initLevel === 'COMPANY' ? companyId : initialTarget?.entityId || '');
    setCreditLimit(
      initialTarget?.creditLimit !== undefined && initialTarget?.creditLimit !== null
        ? String(initialTarget.creditLimit)
        : '',
    );
    setCreditControlMode(((initialTarget?.creditControlMode || 'BOTH').toUpperCase() as any) || 'BOTH');
    setWarningThresholdPct(String(initialTarget?.nearLimitThresholdPercent ?? 85));
    setMaxCreditPercentage(String(initialTarget?.maxCreditPercentage ?? 20));
    setStatus(((initialTarget?.status || 'ACTIVE').toUpperCase() as any) || 'ACTIVE');
    setEffectiveFrom(toIsoDateInput(initialTarget?.effectiveFrom) || new Date().toISOString().slice(0, 10));
    setEffectiveTo(toIsoDateInput(initialTarget?.effectiveTo));
    setApprovalAuthority(initialTarget?.approvalAuthority || '');
    setNotes(initialTarget?.notes || '');
    setValidationError('');
    setEntitySummary(null);

    // Auto-focus first applicable field
    const timer = setTimeout(() => {
      if (initialTarget?.entityId || initLevel === 'COMPANY') {
        focusFirstValidId(['cl-credit-limit']);
      } else {
        focusFirstValidId(['cl-region', 'cl-officer', 'cl-dealer', 'cl-credit-limit']);
      }
    }, 80);

    return () => clearTimeout(timer);
  }, [isOpen, initialTarget, companyId]);

  // Ensure Create Mode focuses #cl-region right after hierarchy dropdowns finish loading
  const didPostLoadFocusRef = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      didPostLoadFocusRef.current = false;
      return;
    }
    if (!loadingHierarchy && hierarchy && !didPostLoadFocusRef.current) {
      didPostLoadFocusRef.current = true;
      if (!initialTarget?.entityId && level !== 'COMPANY') {
        requestAnimationFrame(() => {
          focusFirstValidId(['cl-region', 'cl-officer', 'cl-dealer', 'cl-credit-limit']);
        });
      }
    }
  }, [isOpen, loadingHierarchy, hierarchy, initialTarget, level]);

  // Back-fill parent hierarchy (regionId/zoneId/territoryId) from loaded hierarchy if Edit Mode only passed entityId
  useEffect(() => {
    if (!isOpen || !hierarchy || !entityId) return;
    if (level === 'REGION' && !regionId) {
      setRegionId(entityId);
    } else if (level === 'ZONE' && !zoneId) {
      const z = hierarchy.zones.find((x) => x.id === entityId);
      if (z) {
        setRegionId(z.regionId);
        setZoneId(z.id);
      }
    } else if (level === 'TERRITORY' && !territoryId) {
      const t = hierarchy.territories.find((x) => x.id === entityId);
      if (t) {
        setRegionId(t.regionId);
        setZoneId(t.zoneId);
        setTerritoryId(t.id);
      }
    } else if (level === 'DEALER' && !territoryId) {
      const d = hierarchy.dealers.find((x) => x.id === entityId);
      if (d) {
        if (d.regionId) setRegionId(d.regionId);
        if (d.zoneId) setZoneId(d.zoneId);
        if (d.territoryId) setTerritoryId(d.territoryId);
      }
    } else if (level === 'SALES_OFFICER') {
      const o = hierarchy.salesOfficers.find((x) => x.id === entityId);
      if (o) {
        if (!regionId && o.regionIds[0]) setRegionId(o.regionIds[0]);
        if (o.zoneIds.length > 1) {
          if (zoneId) setZoneId('');
          if (territoryId) setTerritoryId('');
        } else {
          if (!zoneId && o.zoneIds[0]) setZoneId(o.zoneIds[0]);
          if (!territoryId && o.territoryIds.length === 1 && o.territoryIds[0]) setTerritoryId(o.territoryIds[0]);
        }
      }
    }
  }, [isOpen, hierarchy, level, entityId, regionId, zoneId, territoryId]);

  // Resolved target entity ID based on active tier
  const resolvedEntityId = useMemo(() => {
    if (level === 'COMPANY') return companyId;
    if (level === 'REGION') return regionId;
    if (level === 'ZONE') return zoneId;
    if (level === 'TERRITORY') return territoryId;
    return entityId;
  }, [level, companyId, regionId, zoneId, territoryId, entityId]);

  // Fetch authoritative live entity summary whenever resolvedEntityId changes
  useEffect(() => {
    if (!isOpen || !companyId || !resolvedEntityId) {
      setEntitySummary(null);
      return;
    }
    let active = true;
    setLoadingSummary(true);

    ApiClient.get<EntitySummaryResponse>(
      `/api/v1/credit/entity-summary?companyId=${encodeURIComponent(companyId)}&level=${encodeURIComponent(level)}&entityId=${encodeURIComponent(resolvedEntityId)}`,
    )
      .then((res) => {
        if (!active) return;
        const data: EntitySummaryResponse = (res as any)?.data || res;
        setEntitySummary(data);

        const hydrateKey = `${level}:${resolvedEntityId}`;
        if (hydratedEntityRef.current !== hydrateKey) {
          hydratedEntityRef.current = hydrateKey;
          // Auto-hydrate form fields from authoritative backend record
          if (data?.configured) {
            const cfg = data.configured;
            setCreditLimit(cfg.creditLimit > 0 || cfg.isExplicit ? String(cfg.creditLimit) : '');
            setCreditControlMode(((cfg.creditControlMode || 'BOTH').toUpperCase() as any) || 'BOTH');
            setWarningThresholdPct(String(cfg.nearLimitThresholdPercent ?? 85));
            setMaxCreditPercentage(String(cfg.maxCreditPercentage ?? 20));
            setStatus(
              cfg.status === 'SUSPENDED' || cfg.status === 'INACTIVE' ? (cfg.status as any) : 'ACTIVE',
            );
            if (cfg.effectiveFrom) setEffectiveFrom(toIsoDateInput(cfg.effectiveFrom));
            setEffectiveTo(toIsoDateInput(cfg.effectiveTo));
            setApprovalAuthority(cfg.approvalAuthority || '');
            setNotes(cfg.notes || '');
          }
        }
      })
      .catch(() => {
        if (active) setEntitySummary(null);
      })
      .finally(() => {
        if (active) setLoadingSummary(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, companyId, level, resolvedEntityId]);

  // Dependent filtered dropdown lists
  const regionOptions: ComboboxOption[] = useMemo(
    () =>
      (hierarchy?.regions || []).map((r) => ({
        value: r.id,
        label: r.name,
        subtext: r.configuredLimit > 0 ? `Configured: ${fmtPKR(r.configuredLimit)}` : 'No explicit region cap',
        searchTerms: `${r.code || ''} ${r.name}`,
      })),
    [hierarchy],
  );

  const filteredZones = useMemo(() => {
    const all = hierarchy?.zones || [];
    if (!regionId) return all;
    return all.filter((z) => z.regionId === regionId);
  }, [hierarchy, regionId]);

  const zoneOptions: ComboboxOption[] = useMemo(
    () =>
      filteredZones.map((z) => ({
        value: z.id,
        label: z.name,
        subtext: `${z.regionName}${z.configuredLimit > 0 ? ` • Cap: ${fmtPKR(z.configuredLimit)}` : ''}`,
        searchTerms: `${z.code || ''} ${z.name} ${z.regionName}`,
      })),
    [filteredZones],
  );

  const filteredTerritories = useMemo(() => {
    const all = hierarchy?.territories || [];
    if (zoneId) return all.filter((t) => t.zoneId === zoneId);
    if (regionId) return all.filter((t) => t.regionId === regionId);
    return all;
  }, [hierarchy, regionId, zoneId]);

  const territoryOptions: ComboboxOption[] = useMemo(
    () =>
      filteredTerritories.map((t) => ({
        value: t.id,
        label: t.name,
        subtext: `${t.zoneName}${t.regionName ? ` • ${t.regionName}` : ''}${t.configuredLimit > 0 ? ` • Cap: ${fmtPKR(t.configuredLimit)}` : ''}`,
        searchTerms: `${t.code || ''} ${t.name} ${t.zoneName} ${t.regionName}`,
      })),
    [filteredTerritories],
  );

  const filteredDealers = useMemo(() => {
    const all = hierarchy?.dealers || [];
    if (territoryId) return all.filter((d) => d.territoryId === territoryId);
    if (zoneId) return all.filter((d) => d.zoneId === zoneId);
    if (regionId) return all.filter((d) => d.regionId === regionId);
    return all;
  }, [hierarchy, regionId, zoneId, territoryId]);

  const filteredOfficers = useMemo(() => {
    const all = hierarchy?.salesOfficers || [];
    return all.filter((o) => {
      if (territoryId && !o.territoryIds.includes(territoryId)) return false;
      if (zoneId && !o.zoneIds.includes(zoneId)) return false;
      if (regionId && !o.regionIds.includes(regionId)) return false;
      return true;
    });
  }, [hierarchy, regionId, zoneId, territoryId]);

  const officerOptions: ComboboxOption[] = useMemo(
    () =>
      filteredOfficers.map((o) => {
        const zonesLabel = o.zoneNames.length > 0 ? o.zoneNames.join(', ') : '';
        const terrLabel = o.territoryNames.length > 0 ? o.territoryNames.join(', ') : '';
        const multiZoneTag = o.zoneIds.length > 1 ? `Multi-Zone (${o.zoneIds.length})` : '';
        return {
          value: o.id,
          label: o.name,
          subtext: [terrLabel || zonesLabel || o.email, multiZoneTag, o.dealerCount ? `${o.dealerCount} Dealers` : '']
            .filter(Boolean)
            .join(' • '),
          badge: o.configuredLimit > 0 ? fmtPKR(o.configuredLimit) : undefined,
          badgeTone: o.configuredLimit > 0 ? 'neutral' : undefined,
          searchTerms: `${o.name} ${o.email} ${o.zoneNames.join(' ')} ${o.territoryNames.join(' ')} ${o.regionNames.join(' ')}`,
        };
      }),
    [filteredOfficers],
  );

  // Cascading Hierarchy Handlers (auto-clear dependent children when parent changes)
  const handleLevelChange = (nextLevel: CreditTierLevel) => {
    setLevel(nextLevel);
    setValidationError('');
    hydratedEntityRef.current = '';
    if (nextLevel === 'COMPANY') {
      setRegionId('');
      setZoneId('');
      setTerritoryId('');
      setEntityId(companyId);
      requestAnimationFrame(() => focusFirstValidId(['cl-credit-limit']));
    } else if (nextLevel === 'REGION') {
      setZoneId('');
      setTerritoryId('');
      setEntityId(regionId);
      requestAnimationFrame(() => focusFirstValidId(['cl-region', 'cl-credit-limit']));
    } else if (nextLevel === 'ZONE') {
      setTerritoryId('');
      setEntityId(zoneId);
      requestAnimationFrame(() => focusFirstValidId([regionId ? 'cl-zone' : 'cl-region']));
    } else if (nextLevel === 'TERRITORY') {
      setEntityId(territoryId);
      requestAnimationFrame(() => focusFirstValidId([zoneId ? 'cl-territory' : regionId ? 'cl-zone' : 'cl-region']));
    } else if (nextLevel === 'SALES_OFFICER') {
      setEntityId('');
      requestAnimationFrame(() => focusFirstValidId(['cl-officer', 'cl-region']));
    } else {
      setEntityId('');
      requestAnimationFrame(() =>
        focusFirstValidId([territoryId ? 'cl-dealer' : zoneId ? 'cl-territory' : regionId ? 'cl-zone' : 'cl-region']),
      );
    }
  };

  const handleRegionChange = (nextRegionId: string) => {
    setRegionId(nextRegionId);
    setZoneId('');
    setTerritoryId('');
    setEntityId(level === 'REGION' ? nextRegionId : '');
    setValidationError('');
    hydratedEntityRef.current = '';
  };

  const handleZoneChange = (nextZoneId: string) => {
    setZoneId(nextZoneId);
    if (nextZoneId) {
      const z = hierarchy?.zones.find((x) => x.id === nextZoneId);
      if (z && z.regionId !== regionId) setRegionId(z.regionId);
    }
    setTerritoryId('');
    setEntityId(level === 'ZONE' ? nextZoneId : '');
    setValidationError('');
    hydratedEntityRef.current = '';
  };

  const handleTerritoryChange = (nextTerritoryId: string) => {
    setTerritoryId(nextTerritoryId);
    if (nextTerritoryId) {
      const t = hierarchy?.territories.find((x) => x.id === nextTerritoryId);
      if (t) {
        if (t.regionId && t.regionId !== regionId) setRegionId(t.regionId);
        if (t.zoneId && t.zoneId !== zoneId) setZoneId(t.zoneId);
      }
    }
    setEntityId(level === 'TERRITORY' ? nextTerritoryId : '');
    setValidationError('');
    hydratedEntityRef.current = '';
  };

  const handleDealerChange = (nextDealerId: string) => {
    setEntityId(nextDealerId);
    if (nextDealerId) {
      const d = hierarchy?.dealers.find((x) => x.id === nextDealerId);
      if (d) {
        if (d.regionId) setRegionId(d.regionId);
        if (d.zoneId) setZoneId(d.zoneId);
        if (d.territoryId) setTerritoryId(d.territoryId);
      }
    }
    setValidationError('');
    hydratedEntityRef.current = '';
  };

  const handleOfficerChange = (nextOfficerId: string) => {
    setEntityId(nextOfficerId);
    setValidationError('');
    hydratedEntityRef.current = '';
  };

  // Live Projected Calculations as user types new limit
  const parsedInputLimit = creditLimit.trim() === '' ? null : Number(creditLimit);
  const outstandingVal = entitySummary?.financials.outstandingBalance ?? 0;
  const activeDisplayLimit =
    parsedInputLimit !== null && Number.isFinite(parsedInputLimit) && parsedInputLimit >= 0
      ? parsedInputLimit
      : entitySummary?.configured.creditLimit ?? 0;
  const projectedAvailable = activeDisplayLimit > 0 ? Math.max(0, activeDisplayLimit - outstandingVal) : 0;
  const projectedUtilization =
    activeDisplayLimit > 0 ? Math.round((outstandingVal / activeDisplayLimit) * 10000) / 100 : 0;

  const thresholdNum = Number(warningThresholdPct || 85);
  const projectedStatus: 'CREDIT_HOLD' | 'NEAR_LIMIT' | 'WITHIN_LIMIT' | 'UNCONFIGURED' =
    activeDisplayLimit <= 0
      ? 'UNCONFIGURED'
      : outstandingVal >= activeDisplayLimit
        ? 'CREDIT_HOLD'
        : projectedUtilization >= thresholdNum
          ? 'NEAR_LIMIT'
          : 'WITHIN_LIMIT';

  // Parent capacity advisory (non-blocking — matches established business rules)
  const parentCtx = entitySummary?.parentContext || null;
  const projectedSiblingsAllocated = parentCtx
    ? Math.max(0, parentCtx.otherSiblingsAllocated + activeDisplayLimit)
    : 0;
  const projectedParentRemaining =
    parentCtx && parentCtx.configuredLimit > 0
      ? Math.max(0, parentCtx.configuredLimit - projectedSiblingsAllocated)
      : 0;
  const parentExceededBy =
    parentCtx && parentCtx.configuredLimit > 0 && parsedInputLimit !== null && Number.isFinite(parsedInputLimit)
      ? Math.max(0, parentCtx.otherSiblingsAllocated + parsedInputLimit - parentCtx.configuredLimit)
      : 0;
  const belowCurrentExposure =
    parsedInputLimit !== null && Number.isFinite(parsedInputLimit) && parsedInputLimit > 0 && parsedInputLimit < outstandingVal;

  const selectedOfficerMeta = useMemo(
    () => (level === 'SALES_OFFICER' && entityId ? hierarchy?.salesOfficers.find((o) => o.id === entityId) || null : null),
    [level, entityId, hierarchy],
  );

  // Validate & Submit Handler
  const handleSave = useCallback(
    async (e?: React.FormEvent) => {
      if (e) e.preventDefault();
      if (isSavingRef.current) return;

      if (!companyId) {
        setValidationError('Active company context is required.');
        return;
      }
      if (!resolvedEntityId) {
        const labelMap: Record<CreditTierLevel, string> = {
          DEALER: 'Dealer',
          SALES_OFFICER: 'Sales Officer',
          TERRITORY: 'Territory',
          ZONE: 'Zone',
          REGION: 'Region',
          COMPANY: 'Company',
        };
        setValidationError(`Please select a ${labelMap[level]} before saving.`);
        return;
      }
      if (creditLimit.trim() === '' || !Number.isFinite(Number(creditLimit)) || Number(creditLimit) < 0) {
        setValidationError('Enter a valid non-negative Credit Limit amount in PKR (0 or greater).');
        focusFirstValidId(['cl-credit-limit']);
        return;
      }
      const thresh = Number(warningThresholdPct);
      if (!Number.isFinite(thresh) || thresh < 1 || thresh > 100) {
        setValidationError('Near-limit warning threshold must be between 1% and 100%.');
        focusFirstValidId(['cl-warning-threshold']);
        return;
      }
      const maxPct = Number(maxCreditPercentage);
      if (creditControlMode !== 'FIXED' && (!Number.isFinite(maxPct) || maxPct < 0 || maxPct > 100)) {
        setValidationError('Max Credit % of Sales must be between 0% and 100%.');
        focusFirstValidId(['cl-max-pct']);
        return;
      }
      if (effectiveFrom && effectiveTo && new Date(effectiveTo) < new Date(effectiveFrom)) {
        setValidationError('Effective To date cannot be earlier than Effective From date.');
        focusFirstValidId(['cl-effective-to']);
        return;
      }

      setValidationError('');
      isSavingRef.current = true;
      setIsSaving(true);

      try {
        const res = await ApiClient.post<any>('/api/v1/credit/limits', {
          companyId,
          level,
          entityId: resolvedEntityId,
          creditLimit: Number(creditLimit),
          nearLimitThresholdPercent: thresh,
          maxCreditPercentage: creditControlMode === 'FIXED' ? 20 : maxPct,
          creditControlMode,
          status,
          effectiveFrom: effectiveFrom || undefined,
          effectiveTo: effectiveTo || null,
          approvalAuthority: approvalAuthority.trim() || undefined,
          notes: notes.trim() || undefined,
          regionId: regionId || undefined,
          zoneId: zoneId || undefined,
          territoryId: territoryId || undefined,
        });

        const saved = (res as any)?.data || res;
        const warnings: string[] = Array.isArray(saved?.warnings) ? saved.warnings : [];

        showToast({
          type: warnings.length > 0 ? 'warning' : 'success',
          title: isEditMode ? 'Credit Limit Updated' : 'Credit Limit Configured',
          message:
            warnings.length > 0
              ? `${saved?.entityName || level} limit saved (${fmtPKR(Number(creditLimit))}). Note: ${warnings[0]}`
              : `${saved?.entityName || level} limit set to ${fmtPKR(Number(creditLimit))}${level === 'DEALER' ? ' & synchronized with Dealer Master' : ''}.`,
        });

        // Notify other open modules (Dealer Master, Sales Orders, Market Performance) immediately
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('shehswar:credit-limit-updated', { detail: saved }));
        }

        onSaved?.(saved);
        onClose();
      } catch (err: any) {
        const msg = err?.message || 'Failed to save credit limit configuration.';
        setValidationError(msg);
        showToast({ type: 'error', title: 'Configuration Failed', message: msg });
      } finally {
        isSavingRef.current = false;
        setIsSaving(false);
      }
    },
    [
      companyId,
      resolvedEntityId,
      level,
      creditLimit,
      warningThresholdPct,
      maxCreditPercentage,
      creditControlMode,
      status,
      effectiveFrom,
      effectiveTo,
      approvalAuthority,
      notes,
      regionId,
      zoneId,
      territoryId,
      isEditMode,
      onSaved,
      onClose,
      showToast,
    ],
  );

  // Global Ctrl+S shortcut inside open modal
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, handleSave]);

  const activeCompanyDisplay = hierarchy?.company?.name || companyName || 'Active Company';

  // Build active hierarchy path breadcrumb
  const breadcrumbParts = useMemo(() => {
    const parts: string[] = [activeCompanyDisplay];
    const r = hierarchy?.regions.find((x) => x.id === regionId);
    const z = hierarchy?.zones.find((x) => x.id === zoneId);
    const t = hierarchy?.territories.find((x) => x.id === territoryId);
    if (r) parts.push(r.name);
    if (z) parts.push(z.name);
    if (t) parts.push(t.name);
    if (level === 'DEALER' && entityId) {
      const d = hierarchy?.dealers.find((x) => x.id === entityId);
      if (d) parts.push(d.name);
    } else if (level === 'SALES_OFFICER' && entityId) {
      const o = hierarchy?.salesOfficers.find((x) => x.id === entityId);
      if (o) parts.push(o.name);
    }
    return parts;
  }, [activeCompanyDisplay, hierarchy, regionId, zoneId, territoryId, level, entityId]);

  const showRegionField = level !== 'COMPANY';
  const showZoneField = ['ZONE', 'TERRITORY', 'DEALER', 'SALES_OFFICER'].includes(level);
  const showTerritoryField = ['TERRITORY', 'DEALER', 'SALES_OFFICER'].includes(level);
  const showDealerField = level === 'DEALER';
  const showOfficerField = level === 'SALES_OFFICER';

  const selectStyle: React.CSSProperties = {
    width: '100%',
    height: '40px',
    padding: '0 12px',
    borderRadius: '10px',
    border: '1.5px solid #E2E8F0',
    fontSize: '13px',
    fontWeight: 500,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
    outline: 'none',
    transition: 'border-color 150ms ease, box-shadow 150ms ease',
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEditMode ? 'Update Hierarchical Credit Limit' : 'Configure Hierarchical Credit Limit'}
      description={`Company: ${activeCompanyDisplay} • Live exposure & risk control across Region, Zone, Territory, Sales Officer & Dealer`}
      size="lg"
      footer={
        <div
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <span style={{ fontSize: '11.5px', color: '#64748B' }}>
            <strong>Tab / Enter</strong> navigate • <strong>Esc</strong> close • <strong>Ctrl + S</strong> save
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <Button type="button" variant="outline" onClick={onClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              id="cl-submit-btn"
              type="button"
              variant="primary"
              disabled={isSaving || loadingHierarchy}
              onClick={() => handleSave()}
            >
              <IconCheck size={14} />{' '}
              {isSaving
                ? 'Saving...'
                : isEditMode || entitySummary?.configured.isExplicit
                  ? 'Update Credit Limit'
                  : 'Save Credit Limit'}
            </Button>
          </div>
        </div>
      }
    >
      <form
        onSubmit={handleSave}
        onKeyDown={(e) => {
          // Prevent accidental submit when pressing Enter inside regular inputs unless explicitly on submit button
          if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'INPUT') {
            e.preventDefault();
          }
        }}
        style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
      >
        {/* Validation Error Banner */}
        {validationError && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 12px',
              borderRadius: '8px',
              backgroundColor: '#FEF2F2',
              border: '1px solid #FECACA',
              color: '#B91C1C',
              fontSize: '12.5px',
              fontWeight: 600,
            }}
          >
            <IconAlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>{validationError}</span>
          </div>
        )}

        {/* SECTION 1: SCOPE & CASCADING MARKET HIERARCHY */}
        <div
          style={{
            padding: '11px 13px',
            borderRadius: '10px',
            border: '1px solid #E2E8F0',
            backgroundColor: '#F8FAFC',
            display: 'flex',
            flexDirection: 'column',
            gap: '9px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              1. Hierarchy Scope &amp; Target Entity
            </div>
            <div
              style={{
                fontSize: '11.5px',
                color: '#1E40AF',
                backgroundColor: '#EFF6FF',
                border: '1px solid #BFDBFE',
                padding: '3px 9px',
                borderRadius: '999px',
                fontWeight: 600,
                maxWidth: '100%',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={breadcrumbParts.join(' → ')}
            >
              {breadcrumbParts.join(' → ')}
            </div>
          </div>

          {/* Tier Segmented Selector */}
          <div
            role="radiogroup"
            aria-label="Credit Limit Hierarchy Tier"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))',
              gap: '6px',
            }}
          >
            {TIER_OPTIONS.map((opt) => {
              const active = level === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleLevelChange(opt.value)}
                  style={{
                    padding: '7px 10px',
                    borderRadius: '8px',
                    border: active ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                    backgroundColor: active ? '#2563EB' : '#FFFFFF',
                    color: active ? '#FFFFFF' : '#334155',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    transition: 'all 140ms ease',
                  }}
                >
                  {opt.shortLabel}
                </button>
              );
            })}
          </div>

          {/* Cascading Dependent Dropdowns */}
          {loadingHierarchy ? (
            <div style={{ padding: '12px', textAlign: 'center', fontSize: '12.5px', color: '#64748B' }}>
              Loading company market hierarchy...
            </div>
          ) : level === 'COMPANY' ? (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: '#FFFFFF',
                border: '1px solid #CBD5E1',
                fontSize: '13px',
                color: '#0F172A',
                fontWeight: 600,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>Target Company: {activeCompanyDisplay}</span>
              <Badge variant="primary">Company Cap</Badge>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
              {showRegionField && (
                <SearchableCombobox
                  id="cl-region"
                  label={level === 'REGION' ? 'Region' : 'Region (Filter)'}
                  required={level === 'REGION'}
                  openOnHover={false}
                  compact
                  placeholder="Search region..."
                  value={regionId}
                  options={regionOptions}
                  onChange={(val) => handleRegionChange(val)}
                  nextFocusIds={[
                    showZoneField ? 'cl-zone' : null,
                    showOfficerField ? 'cl-officer' : null,
                    'cl-credit-limit',
                  ]}
                />
              )}

              {showZoneField && (
                <SearchableCombobox
                  id="cl-zone"
                  label={level === 'ZONE' ? 'Zone' : 'Zone (Filter)'}
                  required={level === 'ZONE'}
                  openOnHover={false}
                  compact
                  placeholder={regionId ? 'Search zone in region...' : 'Search zone...'}
                  value={zoneId}
                  options={zoneOptions}
                  onChange={(val) => handleZoneChange(val)}
                  nextFocusIds={[
                    showTerritoryField ? 'cl-territory' : null,
                    showOfficerField ? 'cl-officer' : null,
                    'cl-credit-limit',
                  ]}
                />
              )}

              {showTerritoryField && (
                <SearchableCombobox
                  id="cl-territory"
                  label={level === 'TERRITORY' ? 'Territory' : 'Territory (Filter)'}
                  required={level === 'TERRITORY'}
                  openOnHover={false}
                  compact
                  placeholder={zoneId ? 'Search territory in zone...' : 'Search territory...'}
                  value={territoryId}
                  options={territoryOptions}
                  onChange={(val) => handleTerritoryChange(val)}
                  nextFocusIds={[
                    showDealerField ? 'cl-dealer' : null,
                    showOfficerField ? 'cl-officer' : null,
                    'cl-credit-limit',
                  ]}
                />
              )}

              {showDealerField && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <DealerSearchSelect
                    id="cl-dealer"
                    label="Dealer"
                    required
                    dealers={filteredDealers}
                    value={entityId}
                    showBalanceBadge
                    placeholder={
                      territoryId
                        ? `Search ${filteredDealers.length} dealer(s) in territory...`
                        : 'Search dealer by name, shop, territory or zone...'
                    }
                    onChange={handleDealerChange}
                    nextFocusId="cl-credit-limit"
                  />
                </div>
              )}

              {showOfficerField && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <SearchableCombobox
                    id="cl-officer"
                    label="Sales Officer (Supports Multi-Zone Assignments)"
                    required
                    openOnHover={false}
                    compact
                    placeholder={`Search ${filteredOfficers.length} sales officer(s) by name or zone...`}
                    value={entityId}
                    options={officerOptions}
                    onChange={(val) => handleOfficerChange(val)}
                    nextFocusIds={['cl-credit-limit']}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* SECTION 2: LIVE FINANCIAL & HIERARCHICAL ALLOCATION SNAPSHOT */}
        {resolvedEntityId && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: '10px',
              border: '1px solid #BFDBFE',
              backgroundColor: '#F0F9FF',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '13px', fontWeight: 800, color: '#0F172A' }}>
                  {entitySummary?.entity.name || stripEntityCode(breadcrumbParts[breadcrumbParts.length - 1])}
                </span>
                {selectedOfficerMeta && selectedOfficerMeta.zoneNames.length > 1 && (
                  <span
                    style={{
                      fontSize: '10.5px',
                      fontWeight: 700,
                      color: '#1D4ED8',
                      backgroundColor: '#DBEAFE',
                      padding: '2px 7px',
                      borderRadius: '999px',
                    }}
                  >
                    Multi-Zone: {selectedOfficerMeta.zoneNames.join(', ')}
                  </span>
                )}
                {entitySummary && (
                  <span style={{ fontSize: '11px', color: '#475569' }}>
                    {entitySummary.configured.isExplicit
                      ? 'Explicit Limit'
                      : entitySummary.configured.effectiveLimit > 0
                        ? 'Inherited Rollup'
                        : 'Not Yet Configured'}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {loadingSummary && (
                  <span style={{ fontSize: '11px', color: '#2563EB', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <IconRefresh size={12} /> Syncing live figures...
                  </span>
                )}
                {!loadingSummary && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 8px',
                      borderRadius: '999px',
                      fontSize: '11px',
                      fontWeight: 700,
                      backgroundColor:
                        projectedStatus === 'CREDIT_HOLD'
                          ? '#FEE2E2'
                          : projectedStatus === 'NEAR_LIMIT'
                            ? '#FEF3C7'
                            : projectedStatus === 'WITHIN_LIMIT'
                              ? '#DCFCE7'
                              : '#E2E8F0',
                      color:
                        projectedStatus === 'CREDIT_HOLD'
                          ? '#B91C1C'
                          : projectedStatus === 'NEAR_LIMIT'
                            ? '#B45309'
                            : projectedStatus === 'WITHIN_LIMIT'
                              ? '#047857'
                              : '#475569',
                    }}
                  >
                    {projectedStatus === 'CREDIT_HOLD' && <IconLock size={11} />}
                    {projectedStatus === 'CREDIT_HOLD'
                      ? 'CREDIT HOLD'
                      : projectedStatus === 'NEAR_LIMIT'
                        ? 'NEAR LIMIT'
                        : projectedStatus === 'WITHIN_LIMIT'
                          ? 'WITHIN LIMIT'
                          : 'NO FIXED CAP'}
                  </span>
                )}
              </div>
            </div>

            {/* 4-Metric Financial Bar */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: '8px',
              }}
            >
              <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '8px 10px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                  {parsedInputLimit !== null && parsedInputLimit !== entitySummary?.configured.creditLimit
                    ? 'Projected Limit'
                    : 'Configured Limit'}
                </div>
                <div style={{ fontSize: '14px', fontWeight: 800, color: '#1E40AF', fontFamily: 'monospace', marginTop: '2px' }}>
                  {fmtPKR(activeDisplayLimit)}
                </div>
              </div>

              <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '8px 10px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                  Outstanding / Utilized
                </div>
                <div style={{ fontSize: '14px', fontWeight: 800, color: '#EA580C', fontFamily: 'monospace', marginTop: '2px' }}>
                  {fmtPKR(outstandingVal)}
                </div>
              </div>

              <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '8px 10px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                  Available Credit
                </div>
                <div
                  style={{
                    fontSize: '14px',
                    fontWeight: 800,
                    color: projectedAvailable > 0 ? '#047857' : '#DC2626',
                    fontFamily: 'monospace',
                    marginTop: '2px',
                  }}
                >
                  {activeDisplayLimit > 0 ? fmtPKR(projectedAvailable) : '—'}
                </div>
              </div>

              <div style={{ background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '8px 10px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748B', textTransform: 'uppercase' }}>
                  Utilization %
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '4px' }}>
                  <div style={{ flex: 1, height: '6px', borderRadius: '999px', backgroundColor: '#E2E8F0', overflow: 'hidden' }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.min(100, projectedUtilization)}%`,
                        backgroundColor:
                          projectedUtilization >= 100 ? '#DC2626' : projectedUtilization >= thresholdNum ? '#F59E0B' : '#10B981',
                        transition: 'width 180ms ease',
                      }}
                    />
                  </div>
                  <span style={{ fontSize: '12px', fontWeight: 800, fontFamily: 'monospace', color: '#0F172A' }}>
                    {activeDisplayLimit > 0 ? `${projectedUtilization.toFixed(1)}%` : '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Parent & Child Allocation Breakdown */}
            {(parentCtx || entitySummary?.childrenContext) && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '12px',
                  justifyContent: 'space-between',
                  fontSize: '11.5px',
                  color: '#334155',
                  paddingTop: '4px',
                  borderTop: '1px dashed #BAE6FD',
                }}
              >
                {parentCtx && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                    <span>
                      Parent ({parentCtx.entityName}):{' '}
                      <strong>{parentCtx.configuredLimit > 0 ? fmtPKR(parentCtx.configuredLimit) : 'No Explicit Cap'}</strong>
                    </span>
                    <span>
                      Allocated to Siblings: <strong>{fmtPKR(projectedSiblingsAllocated)}</strong>
                    </span>
                    {parentCtx.configuredLimit > 0 && (
                      <span>
                        Remaining Allocatable:{' '}
                        <strong style={{ color: projectedParentRemaining > 0 ? '#047857' : '#DC2626' }}>
                          {fmtPKR(projectedParentRemaining)}
                        </strong>
                      </span>
                    )}
                  </div>
                )}

                {entitySummary?.childrenContext && entitySummary.childrenContext.childCount > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                    <span>
                      Subordinate {entitySummary.childrenContext.childLevel.toLowerCase()}s ({entitySummary.childrenContext.childCount}):{' '}
                      <strong>{fmtPKR(entitySummary.childrenContext.totalAllocatedToChildren)}</strong> allocated
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Non-blocking Risk Advisories */}
            {(belowCurrentExposure || parentExceededBy > 0) && (
              <div
                style={{
                  padding: '7px 10px',
                  borderRadius: '6px',
                  backgroundColor: '#FFFBEB',
                  border: '1px solid #FDE68A',
                  color: '#92400E',
                  fontSize: '11.5px',
                  fontWeight: 600,
                }}
              >
                {belowCurrentExposure && (
                  <div>
                    New limit ({fmtPKR(parsedInputLimit)}) is below current outstanding ({fmtPKR(outstandingVal)}) — new credit sales orders will require a Credit Override.
                  </div>
                )}
                {parentExceededBy > 0 && (
                  <div>
                    Combined sibling allocations will exceed parent {parentCtx?.entityName} cap by {fmtPKR(parentExceededBy)}.
                  </div>
                )}
              </div>
            )}

            {/* Audit Metadata & Collapsible History */}
            {entitySummary?.configured.lastUpdatedAt && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: '11px',
                  color: '#475569',
                }}
              >
                <span>
                  Last updated: <strong>{fmtDate(entitySummary.configured.lastUpdatedAt)}</strong> by{' '}
                  <strong>{entitySummary.configured.updatedByName || 'System'}</strong> • Status:{' '}
                  <strong>{entitySummary.configured.status}</strong>
                </span>
                {entitySummary.history.length > 1 && (
                  <button
                    type="button"
                    tabIndex={-1}
                    data-skip-tab="true"
                    onClick={() => setShowHistory((prev) => !prev)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#2563EB',
                      fontWeight: 700,
                      fontSize: '11px',
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    {showHistory ? 'Hide History' : `Audit History (${entitySummary.history.length})`}
                  </button>
                )}
              </div>
            )}

            {showHistory && entitySummary && entitySummary.history.length > 0 && (
              <div
                style={{
                  maxHeight: '110px',
                  overflowY: 'auto',
                  background: '#FFFFFF',
                  border: '1px solid #CBD5E1',
                  borderRadius: '6px',
                  fontSize: '11px',
                }}
              >
                {entitySummary.history.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '5px 8px',
                      borderBottom: '1px solid #F1F5F9',
                      gap: '8px',
                    }}
                  >
                    <span>
                      <strong>{fmtPKR(h.creditLimit)}</strong> ({h.creditControlMode}, {h.status})
                      {h.notes ? ` — ${h.notes}` : ''}
                    </span>
                    <span style={{ color: '#64748B', whiteSpace: 'nowrap' }}>
                      {fmtDate(h.updatedAt)} • {h.updatedByName}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SECTION 3: CREDIT POLICY CONFIGURATION */}
        <div
          style={{
            padding: '11px 13px',
            borderRadius: '10px',
            border: '1px solid #E2E8F0',
            backgroundColor: '#FFFFFF',
            display: 'flex',
            flexDirection: 'column',
            gap: '9px',
          }}
        >
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            2. Credit Limit Policy &amp; Governance
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '9px' }}>
            <Input
              id="cl-credit-limit"
              label="Credit Limit (PKR)"
              required
              type="number"
              min="0"
              step="any"
              placeholder="e.g. 1500000"
              value={creditLimit}
              onChange={(e) => {
                setCreditLimit(e.target.value);
                if (validationError) setValidationError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  focusFirstValidId(['cl-control-mode', 'cl-warning-threshold']);
                }
              }}
            />

            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <label htmlFor="cl-control-mode" style={{ fontSize: '12.5px', fontWeight: 600, color: '#334155' }}>
                Control Mode
              </label>
              <select
                id="cl-control-mode"
                value={creditControlMode}
                onChange={(e) => setCreditControlMode(e.target.value as any)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    focusFirstValidId(['cl-warning-threshold']);
                  }
                }}
                style={selectStyle}
              >
                <option value="BOTH">Both (Fixed PKR &amp; % of Sales)</option>
                <option value="FIXED">Fixed PKR Limit Only</option>
                <option value="PERCENTAGE">Percentage of Sales Only</option>
              </select>
            </div>

            <Input
              id="cl-warning-threshold"
              label="Warning Threshold (%)"
              type="number"
              min="1"
              max="100"
              step="1"
              value={warningThresholdPct}
              onChange={(e) => setWarningThresholdPct(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId([creditControlMode !== 'FIXED' ? 'cl-max-pct' : null, 'cl-status']);
                }
              }}
            />

            {creditControlMode !== 'FIXED' && (
              <Input
                id="cl-max-pct"
                label="Max Credit % of Sales"
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={maxCreditPercentage}
                onChange={(e) => setMaxCreditPercentage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    focusFirstValidId(['cl-status']);
                  }
                }}
              />
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
              <label htmlFor="cl-status" style={{ fontSize: '12.5px', fontWeight: 600, color: '#334155' }}>
                Limit Status
              </label>
              <select
                id="cl-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    focusFirstValidId(['cl-effective-from']);
                  }
                }}
                style={selectStyle}
              >
                <option value="ACTIVE">Active (Enforced)</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="INACTIVE">Inactive</option>
              </select>
            </div>

            <Input
              id="cl-effective-from"
              label="Effective From"
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId(['cl-effective-to']);
                }
              }}
            />

            <Input
              id="cl-effective-to"
              label="Effective To (Optional)"
              type="date"
              value={effectiveTo}
              onChange={(e) => setEffectiveTo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId(['cl-authority', 'cl-notes']);
                }
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '9px' }}>
            <Input
              id="cl-authority"
              label="Approval Authority"
              placeholder="e.g. CFO / Director"
              value={approvalAuthority}
              onChange={(e) => setApprovalAuthority(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  focusFirstValidId(['cl-notes']);
                }
              }}
            />

            <Input
              id="cl-notes"
              label="Policy Notes / Justification (Optional)"
              placeholder="e.g. Approved seasonal exposure review for Kharif / Rabi"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  focusFirstValidId(['cl-submit-btn']);
                }
              }}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
};
