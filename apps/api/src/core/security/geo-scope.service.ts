/**
 * SHEHSWAR ONE360 — Centralized Geographical Access Scope & Role Governance Service
 *
 * Single authoritative resolver shared across Web ERP and Mobile endpoints:
 * - Resolves all 6 geo-assignment sources (Region/Zone/Territory managerId,
 *   UserMarketAssignment, Dealer.assignedFieldOfficerId, SalesOfficerDealerAssignment)
 * - Expands Region -> Zone -> Territory -> Dealer hierarchies cleanly without duplicates
 * - Enforces separation of duties across Sales Officer, Regional/Business Manager, and Admin/Finance
 */
import { Injectable, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthUser } from '@shehswar/types';

export interface UnifiedGeoScope {
  isCompanyWide: boolean;
  roleTier: 'ADMIN' | 'FINANCE' | 'REGIONAL_MANAGER' | 'AREA_MANAGER' | 'SALES_OFFICER' | 'RESTRICTED';
  roleLabel: string;
  allowedRegionIds: string[] | null;
  allowedZoneIds: string[] | null;
  allowedTerritoryIds: string[] | null;
  allowedDealerIds: string[] | null;
  allowedOfficerIds: string[] | null;
}

@Injectable()
export class GeoScopeService {
  constructor(private readonly prisma: PrismaService) {}

  getNormalizedRoles(user?: AuthUser | null): string[] {
    return (user?.roles || []).map((r) => String(r).toUpperCase());
  }

  getNormalizedPermissions(user?: AuthUser | null): string[] {
    return (user?.permissions || []).map((p) => String(p).toLowerCase());
  }

  isAdminOrSuper(user?: AuthUser | null): boolean {
    if (!user) return false;
    const roles = this.getNormalizedRoles(user);
    return Boolean(
      user.isSuperAdmin ||
        roles.some((r) =>
          ['ROLE_SUPER_ADMIN', 'SUPER_ADMIN', 'ROLE_COMPANY_ADMIN', 'COMPANY_ADMIN', 'ADMIN'].includes(r),
        ),
    );
  }

  isFinanceOrAccountant(user?: AuthUser | null): boolean {
    if (!user) return false;
    const roles = this.getNormalizedRoles(user);
    const perms = this.getNormalizedPermissions(user);
    return Boolean(
      roles.some((r) =>
        /FINANCE|ACCOUNTANT|CFO|AUDIT|DIRECTOR|CEO|OWNER/i.test(r),
      ) || perms.includes('accounting:view'),
    );
  }

  isCompanyWideUser(user?: AuthUser | null): boolean {
    if (!user) return false;
    const perms = this.getNormalizedPermissions(user);
    return Boolean(
      this.isAdminOrSuper(user) ||
        this.isFinanceOrAccountant(user) ||
        perms.includes('company:cross_company_view') ||
        perms.includes('reports:company_wide'),
    );
  }

  isRegionalOrBusinessManager(user?: AuthUser | null): boolean {
    if (!user) return false;
    const roles = this.getNormalizedRoles(user);
    return roles.some((r) =>
      ['ROLE_BUSINESS_MANAGER', 'BUSINESS_MANAGER', 'ROLE_REGIONAL_MANAGER', 'REGIONAL_MANAGER'].includes(r),
    );
  }

  isAreaManager(user?: AuthUser | null): boolean {
    if (!user) return false;
    const roles = this.getNormalizedRoles(user);
    return roles.some((r) => ['ROLE_AREA_MANAGER', 'AREA_MANAGER', 'ROLE_ZONAL_MANAGER'].includes(r));
  }

  isSalesOfficer(user?: AuthUser | null): boolean {
    if (!user) return false;
    const roles = this.getNormalizedRoles(user);
    return roles.some((r) => ['ROLE_SALES_OFFICER', 'SALES_OFFICER', 'FIELD_OFFICER'].includes(r));
  }

  isStrictlySalesOfficer(user?: AuthUser | null): boolean {
    return (
      this.isSalesOfficer(user) &&
      !this.isAdminOrSuper(user) &&
      !this.isFinanceOrAccountant(user) &&
      !this.isRegionalOrBusinessManager(user) &&
      !this.isAreaManager(user)
    );
  }

  /**
   * True when the user is a field/management role (Sales Officer, Regional/Business Manager,
   * or Area Manager) WITHOUT explicit Admin or Finance/Accounting authority.
   */
  isFieldRoleWithoutFinanceAuthority(user?: AuthUser | null): boolean {
    if (!user) return true;
    if (this.isAdminOrSuper(user) || this.isFinanceOrAccountant(user)) return false;
    return (
      this.isSalesOfficer(user) ||
      this.isRegionalOrBusinessManager(user) ||
      this.isAreaManager(user)
    );
  }

  /**
   * Service-level defense-in-depth guard: blocks field roles (Sales Officers & Regional Managers)
   * from directly posting, editing, reversing, or deleting official financial/inventory documents,
   * even if legacy/stale permissions exist in a production database role table.
   */
  assertFinancialMutationAllowed(user: AuthUser | undefined | null, actionLabel: string): void {
    if (!user) {
      throw new ForbiddenException(`Authentication required to ${actionLabel}.`);
    }
    if (this.isFieldRoleWithoutFinanceAuthority(user)) {
      throw new ForbiddenException(
        `Access denied: Sales Officers and Regional Managers are not permitted to ${actionLabel}. Please use the approved workflow queue.`,
      );
    }
  }

  /**
   * Strict Admin-only backend guard (Credit Override Approval, Credit Limit changes,
   * Pricing Override authority, Final Sales Order Approval).
   */
  assertAdminOnly(user: AuthUser | undefined | null, actionLabel: string): void {
    if (!user || !this.isAdminOrSuper(user)) {
      throw new ForbiddenException(
        `Access denied: ${actionLabel} is restricted exclusively to Administrators.`,
      );
    }
  }

  canApproveSalesOrderRegional(user?: AuthUser | null): boolean {
    if (!user) return false;
    if (this.isStrictlySalesOfficer(user)) return false;
    if (this.isAdminOrSuper(user)) return true;
    const perms = this.getNormalizedPermissions(user);
    // Only Regional/Business Managers (or users explicitly holding sales_order:approve without being SO)
    // Do NOT auto-expand ROLE_AREA_MANAGER approval authority without explicit sales_order:approve permission.
    return Boolean(
      this.isRegionalOrBusinessManager(user) ||
        perms.includes('sales_order:approve'),
    );
  }

  canApproveSalesOrderAdmin(user?: AuthUser | null): boolean {
    if (!user) return false;
    // Final Stage-2 Sales Order approval is exclusively restricted to Administrators
    return this.isAdminOrSuper(user);
  }

  canApproveProvisionalReceipt(user?: AuthUser | null): boolean {
    if (!user) return false;
    // Sales Officers and Regional Managers are NEVER permitted to approve/post financial PRs
    if (this.isStrictlySalesOfficer(user)) return false;
    if (
      (this.isRegionalOrBusinessManager(user) || this.isAreaManager(user)) &&
      !this.isAdminOrSuper(user) &&
      !this.isFinanceOrAccountant(user)
    ) {
      return false;
    }
    const perms = this.getNormalizedPermissions(user);
    return Boolean(
      this.isAdminOrSuper(user) ||
        this.isFinanceOrAccountant(user) ||
        perms.includes('provisional_receipt:approve') ||
        perms.includes('accounting:create'),
    );
  }

  /**
   * Resolves the complete authorized geographical scope for the authenticated user within a company.
   */
  async resolveScope(user: AuthUser, companyId?: string): Promise<UnifiedGeoScope> {
    if (!user) {
      return {
        isCompanyWide: false,
        roleTier: 'RESTRICTED',
        roleLabel: 'Unauthenticated',
        allowedRegionIds: [],
        allowedZoneIds: [],
        allowedTerritoryIds: [],
        allowedDealerIds: [],
        allowedOfficerIds: [],
      };
    }

    if (this.isCompanyWideUser(user)) {
      return {
        isCompanyWide: true,
        roleTier: this.isAdminOrSuper(user) ? 'ADMIN' : 'FINANCE',
        roleLabel: this.isAdminOrSuper(user) ? 'Administrator' : 'Finance / Accounting',
        allowedRegionIds: null,
        allowedZoneIds: null,
        allowedTerritoryIds: null,
        allowedDealerIds: null,
        allowedOfficerIds: null,
      };
    }

    const userId = user.id;
    const effectiveCompanyId = companyId && companyId !== 'ALL' && companyId !== 'all' ? companyId : user.companyId;
    const compFilter = effectiveCompanyId ? { companyId: effectiveCompanyId } : {};

    const [
      managedRegions,
      managedZones,
      managedTerritories,
      assignments,
      directDealers,
      officerDealerLinks,
    ] = await Promise.all([
      this.prisma.region.findMany({
        where: { ...compFilter, managerId: userId, isActive: true },
        select: { id: true },
      }),
      this.prisma.zone.findMany({
        where: {
          managerId: userId,
          isActive: true,
          ...(effectiveCompanyId ? { region: { companyId: effectiveCompanyId } } : {}),
        },
        select: { id: true, regionId: true },
      }),
      this.prisma.territory.findMany({
        where: {
          managerId: userId,
          isActive: true,
          ...(effectiveCompanyId ? { zone: { region: { companyId: effectiveCompanyId } } } : {}),
        },
        select: { id: true, zoneId: true, zone: { select: { regionId: true } } },
      }),
      this.prisma.userMarketAssignment.findMany({
        where: { userId, status: 'ACTIVE', ...compFilter },
        select: { regionId: true, zoneId: true, territoryId: true, roleScope: true },
      }),
      this.prisma.dealer.findMany({
        where: { ...compFilter, assignedFieldOfficerId: userId, deletedAt: null },
        select: { id: true, territoryId: true },
      }),
      this.prisma.salesOfficerDealerAssignment.findMany({
        where: { userId, dealer: { ...compFilter, deletedAt: null } },
        select: { dealerId: true, dealer: { select: { territoryId: true } } },
      }),
    ]);

    const regionIds = new Set<string>();
    const zoneIds = new Set<string>();
    const territoryIds = new Set<string>();
    const dealerIds = new Set<string>();
    const officerIds = new Set<string>([userId]);

    managedRegions.forEach((r) => regionIds.add(r.id));
    managedZones.forEach((z) => {
      zoneIds.add(z.id);
      if (z.regionId) regionIds.add(z.regionId);
    });
    managedTerritories.forEach((t) => {
      territoryIds.add(t.id);
      if (t.zoneId) zoneIds.add(t.zoneId);
      if (t.zone?.regionId) regionIds.add(t.zone.regionId);
    });

    for (const a of assignments) {
      if (a.regionId && !a.zoneId && !a.territoryId) regionIds.add(a.regionId);
      if (a.zoneId && !a.territoryId) zoneIds.add(a.zoneId);
      if (a.territoryId) territoryIds.add(a.territoryId);
    }

    directDealers.forEach((d) => {
      dealerIds.add(d.id);
      if (d.territoryId) territoryIds.add(d.territoryId);
    });
    officerDealerLinks.forEach((l) => {
      dealerIds.add(l.dealerId);
      if (l.dealer?.territoryId) territoryIds.add(l.dealer.territoryId);
    });

    // Expand subordinate zones from assigned regions
    if (regionIds.size > 0 && (this.isRegionalOrBusinessManager(user) || managedRegions.length > 0 || assignments.some((a) => a.regionId && !a.zoneId && !a.territoryId))) {
      const subZones = await this.prisma.zone.findMany({
        where: { regionId: { in: Array.from(regionIds) }, isActive: true },
        select: { id: true },
      });
      subZones.forEach((z) => zoneIds.add(z.id));
    }

    // Expand subordinate territories from assigned zones (only if manager owns zone/region)
    if (zoneIds.size > 0 && (this.isRegionalOrBusinessManager(user) || this.isAreaManager(user) || managedRegions.length > 0 || managedZones.length > 0 || assignments.some((a) => (a.regionId || a.zoneId) && !a.territoryId))) {
      const subTerrs = await this.prisma.territory.findMany({
        where: { zoneId: { in: Array.from(zoneIds) }, isActive: true },
        select: { id: true, managerId: true },
      });
      subTerrs.forEach((t) => {
        territoryIds.add(t.id);
        if (t.managerId) officerIds.add(t.managerId);
      });
    }

    // Expand authorized dealers & subordinate officers in those territories
    if (territoryIds.size > 0) {
      const terrDealers = await this.prisma.dealer.findMany({
        where: {
          ...compFilter,
          territoryId: { in: Array.from(territoryIds) },
          deletedAt: null,
        },
        select: {
          id: true,
          assignedFieldOfficerId: true,
          officerAssignments: { select: { userId: true } },
        },
      });
      for (const td of terrDealers) {
        // For strictly Sales Officers, include territory dealers assigned to their territory or to them
        dealerIds.add(td.id);
        if (!this.isStrictlySalesOfficer(user)) {
          if (td.assignedFieldOfficerId) officerIds.add(td.assignedFieldOfficerId);
          for (const oa of td.officerAssignments || []) officerIds.add(oa.userId);
        }
      }
    }

    // For Regional/Area Managers, also include any officers assigned via UserMarketAssignment in their region/zone/territory
    if (!this.isStrictlySalesOfficer(user) && (regionIds.size > 0 || zoneIds.size > 0 || territoryIds.size > 0)) {
      const subAssignments = await this.prisma.userMarketAssignment.findMany({
        where: {
          ...compFilter,
          status: 'ACTIVE',
          OR: [
            ...(regionIds.size > 0 ? [{ regionId: { in: Array.from(regionIds) } }] : []),
            ...(zoneIds.size > 0 ? [{ zoneId: { in: Array.from(zoneIds) } }] : []),
            ...(territoryIds.size > 0 ? [{ territoryId: { in: Array.from(territoryIds) } }] : []),
          ],
        },
        select: { userId: true },
      });
      subAssignments.forEach((sa) => officerIds.add(sa.userId));
    }

    const roleTier = this.isRegionalOrBusinessManager(user)
      ? 'REGIONAL_MANAGER'
      : this.isAreaManager(user)
        ? 'AREA_MANAGER'
        : this.isSalesOfficer(user)
          ? 'SALES_OFFICER'
          : 'RESTRICTED';

    const roleLabel =
      roleTier === 'REGIONAL_MANAGER'
        ? 'Regional / Business Manager'
        : roleTier === 'AREA_MANAGER'
          ? 'Area / Zonal Manager'
          : roleTier === 'SALES_OFFICER'
            ? 'Sales Officer'
            : 'Restricted User';

    return {
      isCompanyWide: false,
      roleTier,
      roleLabel,
      allowedRegionIds: Array.from(regionIds),
      allowedZoneIds: Array.from(zoneIds),
      allowedTerritoryIds: Array.from(territoryIds),
      allowedDealerIds: Array.from(dealerIds),
      allowedOfficerIds: Array.from(officerIds),
    };
  }

  async assertDealerAccess(user: AuthUser, companyId: string | undefined, dealerId: string): Promise<UnifiedGeoScope> {
    const scope = await this.resolveScope(user, companyId);
    if (scope.isCompanyWide) return scope;
    if (!scope.allowedDealerIds?.includes(dealerId)) {
      throw new ForbiddenException(
        'Access denied: this dealer is outside your authorized geographical scope.',
      );
    }
    return scope;
  }

  async assertRegionAccess(user: AuthUser, companyId: string | undefined, regionId: string): Promise<UnifiedGeoScope> {
    const scope = await this.resolveScope(user, companyId);
    if (scope.isCompanyWide) return scope;
    if (!scope.allowedRegionIds?.includes(regionId)) {
      throw new ForbiddenException(
        'Access denied: this region is outside your authorized geographical scope.',
      );
    }
    return scope;
  }

  async assertZoneAccess(user: AuthUser, companyId: string | undefined, zoneId: string): Promise<UnifiedGeoScope> {
    const scope = await this.resolveScope(user, companyId);
    if (scope.isCompanyWide) return scope;
    if (!scope.allowedZoneIds?.includes(zoneId)) {
      throw new ForbiddenException(
        'Access denied: this zone is outside your authorized geographical scope.',
      );
    }
    return scope;
  }

  async assertTerritoryAccess(user: AuthUser, companyId: string | undefined, territoryId: string): Promise<UnifiedGeoScope> {
    const scope = await this.resolveScope(user, companyId);
    if (scope.isCompanyWide) return scope;
    if (!scope.allowedTerritoryIds?.includes(territoryId)) {
      throw new ForbiddenException(
        'Access denied: this territory is outside your authorized geographical scope.',
      );
    }
    return scope;
  }

  async assertOfficerAccess(user: AuthUser, companyId: string | undefined, officerId: string): Promise<UnifiedGeoScope> {
    const scope = await this.resolveScope(user, companyId);
    if (scope.isCompanyWide) return scope;
    if (officerId === user.id) return scope;
    if (!scope.allowedOfficerIds?.includes(officerId)) {
      throw new ForbiddenException(
        'Access denied: this Sales Officer is outside your authorized geographical scope.',
      );
    }
    return scope;
  }
}
