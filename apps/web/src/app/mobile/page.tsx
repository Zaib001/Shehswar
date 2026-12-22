'use client';

/**
 * SHEHSWAR ONE360 — Unified Mobile Workspace Route (/mobile)
 *
 * Role-aware mobile-optimized presentation layer over the EXACT SAME canonical
 * /api/v1/* backend endpoints, business logic, permissions, and database as Web ERP.
 */
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useAuth } from '../../context/auth-context';
import { useCompany } from '../../context/company-context';
import LoginPage from '../login/page';
import { MobileRegionalManagerWorkspace } from '../../components/mobile/MobileRegionalManagerWorkspace';
import { MobileSalesOfficerWorkspace } from '../../components/mobile/MobileSalesOfficerWorkspace';

export default function MobileWorkspacePage() {
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  const { activeCompanyId, activeCompanyName, isLoading: isCompanyLoading } = useCompany();
  const [refreshSignal, setRefreshSignal] = useState(0);

  const roles = (user?.roles || []).map((r) => String(r).toUpperCase());
  const isAdmin = Boolean(
    user?.isSuperAdmin ||
      roles.includes('ROLE_SUPER_ADMIN') ||
      roles.includes('ROLE_COMPANY_ADMIN'),
  );
  const isRegionalManager = roles.some((r) =>
    ['ROLE_BUSINESS_MANAGER', 'ROLE_REGIONAL_MANAGER'].includes(r),
  );
  const isSalesOfficer = roles.includes('ROLE_SALES_OFFICER');

  const [persona, setPersona] = useState<'RM' | 'SO'>('SO');

  useEffect(() => {
    if (isRegionalManager && !isSalesOfficer) {
      setPersona('RM');
    } else if (isSalesOfficer && !isRegionalManager) {
      setPersona('SO');
    } else if (isAdmin) {
      setPersona('RM');
    }
  }, [isRegionalManager, isSalesOfficer, isAdmin]);

  if (isLoading || (isAuthenticated && isCompanyLoading && !activeCompanyId)) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F8FAFC', color: '#475569', fontSize: '14px', fontWeight: 600 }}>
        {isLoading ? 'Loading Shehswar ONE360 Mobile...' : 'Initializing Active Company Workspace...'}
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return <LoginPage />;
  }

  return (
    <div style={{ minHeight: '100vh', background: '#F1F5F9', maxWidth: '560px', margin: '0 auto', position: 'relative' }}>
      {/* Mobile Top Bar */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 900,
          background: '#FFFFFF',
          borderBottom: '1px solid #E2E8F0',
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '14px', fontWeight: 900, color: '#0F172A', letterSpacing: '-0.02em' }}>
            SHEHSWAR <span style={{ color: '#0D9488' }}>ONE360</span>
          </div>
          <div style={{ fontSize: '11px', color: '#64748B', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeCompanyName || user.company?.name || 'Active Company'}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {(isAdmin || (isRegionalManager && isSalesOfficer)) && (
            <select
              value={persona}
              onChange={(e) => setPersona(e.target.value as 'RM' | 'SO')}
              aria-label="Mobile Role View"
              style={{
                padding: '6px 8px',
                borderRadius: '8px',
                border: '1px solid #CBD5E1',
                background: '#F8FAFC',
                fontSize: '11.5px',
                fontWeight: 700,
                color: '#0F172A',
              }}
            >
              <option value="RM">Regional Mgr</option>
              <option value="SO">Sales Officer</option>
            </select>
          )}
          <button
            type="button"
            onClick={() => setRefreshSignal((s) => s + 1)}
            title="Refresh live data"
            style={{
              padding: '6px 9px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              fontSize: '11.5px',
              fontWeight: 700,
              color: '#0F766E',
              cursor: 'pointer',
            }}
          >
            Sync
          </button>
          <Link
            href="/?desktop=1"
            style={{
              padding: '6px 9px',
              borderRadius: '8px',
              border: '1px solid #CBD5E1',
              background: '#F8FAFC',
              fontSize: '11.5px',
              fontWeight: 700,
              color: '#334155',
              textDecoration: 'none',
            }}
          >
            Web
          </Link>
          <button
            type="button"
            onClick={() => logout()}
            style={{
              padding: '6px 9px',
              borderRadius: '8px',
              border: '1px solid #FECACA',
              background: '#FEF2F2',
              fontSize: '11.5px',
              fontWeight: 700,
              color: '#DC2626',
              cursor: 'pointer',
            }}
          >
            Out
          </button>
        </div>
      </header>

      {/* Main Role Workspace */}
      <main style={{ padding: '12px' }}>
        {persona === 'RM' ? (
          <MobileRegionalManagerWorkspace companyId={activeCompanyId} refreshSignal={refreshSignal} />
        ) : (
          <MobileSalesOfficerWorkspace companyId={activeCompanyId} refreshSignal={refreshSignal} />
        )}
      </main>
    </div>
  );
}
