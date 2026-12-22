'use client';

/**
 * SHEHSWAR ONE360 - Centralized Company Context & Isolation Provider
 *
 * Guarantees:
 * - NEVER fires /api/v1/master-data/companies before authentication completes (eliminates HTTP 401 on login/boot)
 * - Hydrates immediately from authenticated user's authorizedCompanies and refreshes cleanly without stale X-Company-ID
 * - Enforces Parent vs Child and Field-Role company isolation strictly
 * - Synchronizes active company into localStorage (`X-Company-ID` header) and branding cache
 */
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  ApiClient,
  ACTIVE_COMPANY_STORAGE_KEY,
  ACTIVE_COMPANY_NAME_STORAGE_KEY,
} from '../lib/api-client';
import { useAuth } from './auth-context';
import {
  setActiveCompanyBranding,
  setAuthorizedCompaniesBranding,
} from '../lib/company-branding';

export interface CompanyRecord {
  id: string;
  code: string;
  name: string;
  legalName?: string | null;
  logoUrl?: string | null;
  taxId?: string | null;
  strnId?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  isParent?: boolean;
  companyType?: string;
  currencyCode?: string;
}

export interface CompanyContextType {
  activeCompany: CompanyRecord | null;
  activeCompanyId: string;
  activeCompanyName: string;
  isParentActive: boolean;
  authorizedCompanies: CompanyRecord[];
  isLoading: boolean;
  isSwitchingCompany: boolean;
  switchingCompanyName: string;
  switchCompany: (companyOrId: CompanyRecord | string) => Promise<void>;
  refreshCompanies: () => Promise<void>;
}

const CompanyContext = createContext<CompanyContextType | undefined>(undefined);

function isParentCompanyRecord(c?: Partial<CompanyRecord> | null): boolean {
  if (!c) return false;
  return Boolean(
    c.isParent === true ||
      c.code === 'COMP-SHEHSWAR' ||
      c.companyType === 'PARENT_MANUFACTURING',
  );
}

export const CompanyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isAuthenticated, isLoading: isAuthLoading } = useAuth();

  const [authorizedCompanies, setAuthorizedCompanies] = useState<CompanyRecord[]>([]);
  const [activeCompany, setActiveCompany] = useState<CompanyRecord | null>(null);
  const [activeCompanyId, setActiveCompanyId] = useState<string>('');
  const [activeCompanyName, setActiveCompanyName] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSwitchingCompany, setIsSwitchingCompany] = useState<boolean>(false);
  const [switchingCompanyName, setSwitchingCompanyName] = useState<string>('');

  const applyCompanySelection = useCallback(
    (candidateList: CompanyRecord[]) => {
      if (!user) return;

      const rolesUpper = (user.roles || []).map((r) => String(r).toUpperCase());
      const permsLower = (user.permissions || []).map((p) => String(p).toLowerCase());
      const isFieldOnlyRole =
        rolesUpper.some((r) => ['ROLE_SALES_OFFICER', 'ROLE_AREA_MANAGER', 'ROLE_BUSINESS_MANAGER'].includes(r)) &&
        !user.isSuperAdmin &&
        !rolesUpper.includes('ROLE_SUPER_ADMIN') &&
        !rolesUpper.includes('ROLE_COMPANY_ADMIN') &&
        !permsLower.includes('company:cross_company_view');

      const userCompanyId = user.companyId || user.company?.id || '';

      const isExplicitChildCompany = Boolean(
        user.company && !isParentCompanyRecord(user.company),
      );

      const isParentUser = Boolean(
        !isFieldOnlyRole &&
          (user.isSuperAdmin ||
            rolesUpper.includes('ROLE_SUPER_ADMIN') ||
            (!isExplicitChildCompany &&
              (isParentCompanyRecord(user.company) ||
                permsLower.includes('company:cross_company_view')))),
      );

      let authorized: CompanyRecord[] = [];

      if (isParentUser) {
        authorized = candidateList;
      } else if (isFieldOnlyRole) {
        authorized = candidateList.filter((c) => c.id === userCompanyId);
      } else {
        const allowedIds = new Set<string>();
        if (userCompanyId) allowedIds.add(userCompanyId);
        if (Array.isArray(user.authorizedCompanyIds)) {
          user.authorizedCompanyIds.forEach((id) => {
            if (id) allowedIds.add(id);
          });
        }

        authorized = candidateList.filter((c) => {
          if (isParentCompanyRecord(c)) return false;
          return allowedIds.has(c.id);
        });
      }

      // Safety fallback if API list was filtered unexpectedly: keep user's own company
      if (authorized.length === 0 && user.company?.id) {
        authorized = [
          {
            id: user.company.id,
            code: user.company.code || '',
            name: user.company.name,
            legalName: user.company.legalName,
            logoUrl: user.company.logoUrl,
            taxId: user.company.taxId,
            strnId: user.company.strnId,
            address: user.company.address,
            phone: user.company.phone,
            email: user.company.email,
            isParent: user.company.isParent,
            companyType: user.company.companyType,
          },
        ];
      }

      setAuthorizedCompanies(authorized);
      setAuthorizedCompaniesBranding(authorized);

      const savedId =
        typeof window !== 'undefined' ? localStorage.getItem(ACTIVE_COMPANY_STORAGE_KEY) : null;
      let targetComp: CompanyRecord | undefined;

      if (savedId && savedId !== 'ALL') {
        targetComp = authorized.find((c) => c.id === savedId);
      }

      if (!isParentUser && targetComp && isParentCompanyRecord(targetComp) && !isFieldOnlyRole) {
        targetComp = undefined;
      }

      if (!targetComp) {
        if (isParentUser) {
          targetComp =
            authorized.find((c) => isParentCompanyRecord(c)) ||
            authorized.find((c) => c.id === userCompanyId) ||
            authorized[0];
        } else {
          targetComp = authorized.find((c) => c.id === userCompanyId) || authorized[0];
        }
      }

      if (targetComp) {
        setActiveCompany(targetComp);
        setActiveCompanyId(targetComp.id);
        setActiveCompanyName(targetComp.name);
        setActiveCompanyBranding(targetComp);
        if (typeof window !== 'undefined') {
          localStorage.setItem(ACTIVE_COMPANY_STORAGE_KEY, targetComp.id);
          localStorage.setItem(ACTIVE_COMPANY_NAME_STORAGE_KEY, targetComp.name);
        }
      }
    },
    [user],
  );

  // 1. Initialize authorized companies ONLY when authenticated
  const initCompanyContext = useCallback(async () => {
    if (isAuthLoading) {
      setIsLoading(true);
      return;
    }

    if (!isAuthenticated || !user) {
      setAuthorizedCompanies([]);
      setActiveCompany(null);
      setActiveCompanyId('');
      setActiveCompanyName('');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);

    // Instant hydration from /auth/me or /auth/login payload if present
    const embeddedAuthorized = Array.isArray(user.authorizedCompanies)
      ? (user.authorizedCompanies as CompanyRecord[])
      : [];
    if (embeddedAuthorized.length > 0) {
      applyCompanySelection(embeddedAuthorized);
    }

    try {
      // Omit stale X-Company-ID header so company listing never hits cross-company 403
      const res = await ApiClient.get<CompanyRecord[]>(
        '/api/v1/master-data/companies?all=true',
        undefined,
        { omitCompanyHeader: true },
      );
      const allCompanies = Array.isArray(res.data) ? res.data : [];
      if (allCompanies.length > 0) {
        applyCompanySelection(allCompanies);
      } else if (embeddedAuthorized.length === 0 && user.company?.id) {
        applyCompanySelection([]);
      }
    } catch (err) {
      // If we already hydrated from /auth/me, keep working smoothly instead of leaving empty context
      if (embeddedAuthorized.length === 0 && user.company?.id) {
        applyCompanySelection([]);
      }
      console.error('Failed to refresh company list from master-data:', err);
    } finally {
      setIsLoading(false);
    }
  }, [isAuthLoading, isAuthenticated, user, applyCompanySelection]);

  useEffect(() => {
    void initCompanyContext();
  }, [initCompanyContext]);

  // 2. Centralized Company Switcher with Transition State
  const switchCompany = async (companyOrId: CompanyRecord | string) => {
    let target: CompanyRecord | undefined;
    if (typeof companyOrId === 'string') {
      target = authorizedCompanies.find((c) => c.id === companyOrId);
    } else {
      target = companyOrId;
    }

    if (!target) return;
    if (target.id === activeCompanyId) return;

    const rolesUpper = (user?.roles || []).map((r) => String(r).toUpperCase());
    const permsLower = (user?.permissions || []).map((p) => String(p).toLowerCase());
    const isParentUser = Boolean(
      user?.isSuperAdmin ||
        rolesUpper.includes('ROLE_SUPER_ADMIN') ||
        isParentCompanyRecord(user?.company) ||
        permsLower.includes('company:cross_company_view'),
    );

    if (!isParentUser && isParentCompanyRecord(target)) {
      alert('Access Denied: Child company users cannot access parent company data.');
      return;
    }

    setSwitchingCompanyName(target.name);
    setIsSwitchingCompany(true);

    try {
      setActiveCompany(target);
      setActiveCompanyId(target.id);
      setActiveCompanyName(target.name);
      setActiveCompanyBranding(target);

      if (typeof window !== 'undefined') {
        localStorage.setItem(ACTIVE_COMPANY_STORAGE_KEY, target.id);
        localStorage.setItem(ACTIVE_COMPANY_NAME_STORAGE_KEY, target.name);

        sessionStorage.removeItem('shehswar_active_warehouse');
        sessionStorage.removeItem('shehswar_stock_filter');

        window.dispatchEvent(
          new CustomEvent('shehswar-company-context-changed', { detail: target }),
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 400));
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    } finally {
      setIsSwitchingCompany(false);
    }
  };

  const isParentActive = Boolean(
    isParentCompanyRecord(activeCompany) ||
      (!activeCompany && Boolean(user?.isSuperAdmin || isParentCompanyRecord(user?.company))),
  );

  return (
    <CompanyContext.Provider
      value={{
        activeCompany,
        activeCompanyId,
        activeCompanyName,
        isParentActive,
        authorizedCompanies,
        isLoading,
        isSwitchingCompany,
        switchingCompanyName,
        switchCompany,
        refreshCompanies: initCompanyContext,
      }}
    >
      {isSwitchingCompany && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999999,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#ffffff',
            fontFamily: 'inherit',
          }}
        >
          <div
            style={{
              background: 'var(--surface-primary, #ffffff)',
              color: 'var(--text-primary, #0f172a)',
              padding: '28px 36px',
              borderRadius: '14px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3)',
              textAlign: 'center',
              maxWidth: '420px',
              width: '90%',
            }}
          >
            <div
              style={{
                width: '40px',
                height: '40px',
                border: '3px solid var(--border-color, #e2e8f0)',
                borderTopColor: 'var(--brand-primary, #0d9488)',
                borderRadius: '50%',
                animation: 'spin 0.8s linear infinite',
                margin: '0 auto 16px',
              }}
            />
            <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '6px' }}>
              Switching Company Context...
            </div>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary, #64748b)' }}>
              Loading <strong>{switchingCompanyName}</strong> workspace and isolated records.
            </div>
          </div>
        </div>
      )}
      {children}
    </CompanyContext.Provider>
  );
};

export const useCompany = (): CompanyContextType => {
  const context = useContext(CompanyContext);
  if (!context) {
    throw new Error('useCompany must be used within a CompanyProvider');
  }
  return context;
};
