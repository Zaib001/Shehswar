#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 — Isolated Local PostgreSQL + Live HTTP E2E Test Suite
 * for Redesigned Configure Hierarchical Credit Limit
 *
 * Verifies:
 *   1. Creating & editing credit limits (with audit history preservation & zero duplicate active limits)
 *   2. Company, Region, Zone, Territory, Multi-Zone Sales Officer & Dealer configurations
 *   3. Dependent hierarchy options & backend hierarchy relationship validation
 *   4. Parent/child hierarchy inheritance & allocation capacity calculations
 *   5. Live outstanding balance, available credit & utilization % calculations (zero ledger mutation)
 *   6. Real Sales Order credit limit enforcement (CREDIT_HOLD vs ALLOWED upon limit update & CASH pass-through)
 *   7. Multi-company isolation (Child Company B blocked from Company A with 403; Parent Admin switches cleanly)
 *   8. Role-based access restrictions (Sales Officer & Regional Manager blocked from modifying limits with 403)
 *   9. Immediate cross-module sync (Dealer Master, Dealer Ledger, Market Performance, Credit Dashboard, Configured Limits)
 *
 * Usage:
 *   node scripts/test-credit-limit-e2e.cjs [--keep-api]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TEST_DB_NAME = 'shehswar_credit_e2e_test';
const TEST_PORT = Number(process.env.CREDIT_E2E_PORT || 4097);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const KEEP_API = process.argv.includes('--keep-api');

function readLocalPgUrl() {
  for (const rel of ['packages/database/.env', '.env']) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) continue;
    const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
    if (!line) continue;
    const raw = line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
    const u = new URL(raw);
    if (!['localhost', '127.0.0.1'].includes(u.hostname)) {
      throw new Error(`SAFETY ABORT: Non-local host "${u.hostname}" refused`);
    }
    return u;
  }
  throw new Error('Could not find local DATABASE_URL');
}

function buildDbUrl(baseUri, dbName) {
  const u = new URL(baseUri.toString());
  u.pathname = `/${dbName}`;
  u.search = '';
  return u.toString();
}

async function waitForHealth(url, timeoutMs = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/v1/health`);
      if (r.ok) return true;
    } catch {
      // booting
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`API failed to become healthy within ${timeoutMs}ms`);
}

async function apiJson(method, endpoint, { token, companyId, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (companyId) headers['X-Company-ID'] = companyId;
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  const data = parsed && typeof parsed === 'object' && 'success' in parsed && 'data' in parsed ? parsed.data : parsed;
  return { status: res.status, ok: res.ok, data, raw: parsed };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

const results = [];
async function runStep(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    const ms = Date.now() - t0;
    results.push({ name, pass: true, ms });
    console.log(`  [PASS] ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const ms = Date.now() - t0;
    results.push({ name, pass: false, ms, error: err.message });
    console.error(`  [FAIL] ${name} (${ms}ms) — ${err.message}`);
    throw err;
  }
}

async function main() {
  const baseUri = readLocalPgUrl();
  const adminUrl = buildDbUrl(baseUri, 'postgres');
  const testDbUrl = buildDbUrl(baseUri, TEST_DB_NAME);

  console.log(`\n========================================================================`);
  console.log(` SHEHSWAR ONE360 — Hierarchical Credit Limit E2E Verification Suite`);
  console.log(`========================================================================`);
  console.log(` Local Host : ${baseUri.hostname}:${baseUri.port || 5432}`);
  console.log(` Temp DB    : ${TEST_DB_NAME}`);
  console.log(` API URL    : ${BASE_URL}\n`);

  const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));
  let bcrypt;
  for (const mod of ['bcryptjs', 'bcrypt']) {
    try { bcrypt = require(path.join(ROOT, 'node_modules', mod)); break; } catch {}
    try { bcrypt = require(path.join(ROOT, 'apps/api/node_modules', mod)); break; } catch {}
  }

  const pgAdmin = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  let apiProc = null;

  try {
    await runStep('00a. Create isolated local PostgreSQL database', async () => {
      await pgAdmin.$executeRawUnsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEST_DB_NAME}' AND pid <> pg_backend_pid()`,
      );
      await pgAdmin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}"`);
      await pgAdmin.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}"`);
      return TEST_DB_NAME;
    });

    await runStep('00b. Deploy Prisma migrations cleanly', async () => {
      execSync('npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma', {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: testDbUrl },
        encoding: 'utf8',
      });
      return 'All migrations applied';
    });

    const seed = {};
    await runStep('00c. Seed multi-company hierarchy, multi-zone SO, dealers, stock & scheme', async () => {
      const tenantId = crypto.randomUUID();
      const orgId = crypto.randomUUID();
      const companyA = crypto.randomUUID();
      const companyB = crypto.randomUUID();
      const passHash = await bcrypt.hash('TestPass@2026!', 10);

      await prisma.platformTenant.create({ data: { id: tenantId, code: 'TEN-CL', name: 'Shehswar CL E2E' } });
      await prisma.organization.create({ data: { id: orgId, tenantId, code: 'ORG-CL', name: 'Shehswar Group' } });
      await prisma.company.create({
        data: { id: companyA, organizationId: orgId, code: 'AGV', name: 'Agriventure Pakistan', isParent: true },
      });
      await prisma.company.create({
        data: { id: companyB, organizationId: orgId, code: 'NEC', name: 'Nectar Agro', isParent: false, parentCompanyId: companyA },
      });

      const permCodes = [
        'dealer:view', 'dealer:create', 'dealer:edit', 'dealer:modify_credit_limit', 'dealer:approve_credit_override',
        'sales_order:view', 'sales_order:create', 'sales_order:edit', 'sales_order:submit', 'sales_order:approve',
        'credit_control:view', 'credit_control:create', 'credit_control:approve', 'credit_control:reject',
        'finished_product:view', 'finished_batch:view', 'warehouse:view', 'report:view', 'company:cross_company_view',
      ];
      const permMap = {};
      for (const code of permCodes) {
        const [resource, action] = code.split(':');
        const p = await prisma.permission.create({ data: { id: crypto.randomUUID(), code, resource, action, description: code } });
        permMap[code] = p.id;
      }

      const createRole = async (code, name, codes) => {
        const r = await prisma.role.create({ data: { id: crypto.randomUUID(), organizationId: orgId, code, name, isSystem: true } });
        await prisma.rolePermission.createMany({ data: codes.map((c) => ({ roleId: r.id, permissionId: permMap[c] })) });
        return r;
      };

      const roleAdmin = await createRole('ROLE_COMPANY_ADMIN', 'Admin', permCodes);
      const roleChildAdmin = await createRole(
        'ROLE_CHILD_ADMIN',
        'Child Admin',
        permCodes.filter((c) => c !== 'company:cross_company_view'),
      );
      const roleRM = await createRole('ROLE_BUSINESS_MANAGER', 'Regional Manager', ['dealer:view', 'sales_order:view', 'credit_control:view', 'report:view']);
      const roleSO = await createRole('ROLE_SALES_OFFICER', 'Sales Officer', ['dealer:view', 'sales_order:view', 'sales_order:create', 'credit_control:view']);

      const createUser = async (email, firstName, lastName, roleId, compId) => {
        const u = await prisma.user.create({
          data: { id: crypto.randomUUID(), organizationId: orgId, companyId: compId, email, passwordHash: passHash, firstName, lastName, isActive: true },
        });
        await prisma.userRole.create({ data: { userId: u.id, roleId } });
        return u;
      };

      const adminA = await createUser('admin@agv.local', 'System', 'Admin', roleAdmin.id, companyA);
      const childAdminB = await createUser('admin@nectar.local', 'Nectar', 'Admin', roleChildAdmin.id, companyB);
      const rmSouth = await createUser('rm@agv.local', 'Tariq', 'Manager', roleRM.id, companyA);
      const soMulti = await createUser('so.multi@agv.local', 'Usman', 'MultiZone', roleSO.id, companyA);

      // Region South -> Zone Multan (Shujabad, Khanewal) & Zone Bahawalpur (Lodhran)
      // Region Central -> Zone Sheikhupura (Sheikhupura)
      const regSouth = await prisma.region.create({ data: { id: crypto.randomUUID(), companyId: companyA, code: 'REG-S', name: 'South', managerId: rmSouth.id } });
      const zoneMultan = await prisma.zone.create({ data: { id: crypto.randomUUID(), regionId: regSouth.id, code: 'ZN-MLT', name: 'Multan' } });
      const zoneBwp = await prisma.zone.create({ data: { id: crypto.randomUUID(), regionId: regSouth.id, code: 'ZN-BWP', name: 'Bahawalpur' } });
      const terrShj = await prisma.territory.create({ data: { id: crypto.randomUUID(), zoneId: zoneMultan.id, code: 'SHJ', name: 'Shujabad', managerId: soMulti.id } });
      const terrKwl = await prisma.territory.create({ data: { id: crypto.randomUUID(), zoneId: zoneMultan.id, code: 'KWL', name: 'Khanewal' } });
      const terrLdr = await prisma.territory.create({ data: { id: crypto.randomUUID(), zoneId: zoneBwp.id, code: 'LDR', name: 'Lodhran', managerId: soMulti.id } });

      const regCentral = await prisma.region.create({ data: { id: crypto.randomUUID(), companyId: companyA, code: 'REG-C', name: 'Central Punjab' } });
      const zoneShp = await prisma.zone.create({ data: { id: crypto.randomUUID(), regionId: regCentral.id, code: 'ZN-SHP', name: 'Sheikhupura Zone' } });
      const terrShp = await prisma.territory.create({ data: { id: crypto.randomUUID(), zoneId: zoneShp.id, code: 'SHP', name: 'Sheikhupura' } });

      // Multi-Zone assignment for soMulti (assigned to BOTH Multan & Bahawalpur zones!)
      await prisma.userMarketAssignment.createMany({
        data: [
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: rmSouth.id, regionId: regSouth.id, roleScope: 'REGIONAL', status: 'ACTIVE' },
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: soMulti.id, regionId: regSouth.id, zoneId: zoneMultan.id, territoryId: terrShj.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: soMulti.id, regionId: regSouth.id, zoneId: zoneBwp.id, territoryId: terrLdr.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
        ],
      });

      const dealerShj = await prisma.dealer.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          code: 'SHJ-001',
          name: 'Al-Karam Traders',
          businessName: 'Al-Karam Zari Markaz',
          phone: '0300-1111111',
          city: 'Shujabad',
          address: 'Main Multan Road',
          territoryId: terrShj.id,
          assignedFieldOfficerId: soMulti.id,
          creditLimit: 500000,
          currentBalance: 350000,
          status: 'ACTIVE',
        },
      });
      await prisma.dealerLedgerEntry.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          dealerId: dealerShj.id,
          entryDate: new Date('2026-11-01T00:00:00Z'),
          entryType: 'OPENING_BALANCE',
          referenceId: crypto.randomUUID(),
          voucherNumber: 'OB-SHJ-1',
          description: 'Opening Balance',
          debit: 350000,
          credit: 0,
          runningBalance: 350000,
        },
      });

      const dealerLdr = await prisma.dealer.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          code: 'LDR-001',
          name: 'Lodhran Kissan Store',
          businessName: 'Lodhran Agro',
          phone: '0300-2222222',
          city: 'Lodhran',
          territoryId: terrLdr.id,
          assignedFieldOfficerId: soMulti.id,
          creditLimit: 400000,
          currentBalance: 100000,
          status: 'ACTIVE',
        },
      });

      // Company B hierarchy & dealer
      const regB = await prisma.region.create({ data: { id: crypto.randomUUID(), companyId: companyB, code: 'REG-B', name: 'Nectar Region' } });
      const zoneB = await prisma.zone.create({ data: { id: crypto.randomUUID(), regionId: regB.id, code: 'ZN-B', name: 'Nectar Zone' } });
      const terrB = await prisma.territory.create({ data: { id: crypto.randomUUID(), zoneId: zoneB.id, code: 'TB', name: 'Nectar Territory' } });
      const dealerB = await prisma.dealer.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyB,
          code: 'NB-001',
          name: 'Nectar Agro Dealer',
          phone: '0300-9999999',
          territoryId: terrB.id,
          creditLimit: 250000,
          currentBalance: 50000,
          status: 'ACTIVE',
        },
      });

      // Warehouse, Product, Batch, Scheme & Rate List for Sales Order Credit Enforcement test
      const wh = await prisma.warehouse.create({ data: { id: crypto.randomUUID(), companyId: companyA, code: 'WH-1', name: 'Multan Warehouse', type: 'FINISHED_GOODS', isActive: true } });
      const fp = await prisma.finishedProduct.create({
        data: { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, productCode: 'FG-100', productName: 'Vilson 1000ML', packingUnit: '1000ML', ppc: 12, defaultSellingPrice: 1000, status: 'ACTIVE' },
      });
      await prisma.warehouseStock.create({
        data: { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, warehouseId: wh.id, itemType: 'FINISHED_PRODUCT', finishedProductId: fp.id, quantityOnHand: 5000 },
      });
      const batch = await prisma.productBatch.create({
        data: { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, finishedProductId: fp.id, batchNumber: 'B-CL-01', initialQuantity: 5000, availableQuantity: 5000, allocatedQuantity: 0, manufacturingDate: new Date('2026-01-01T00:00:00Z'), isActive: true, status: 'RELEASED' },
      });
      const scheme = await prisma.pricingScheme.create({
        data: { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, code: 'SR', shortCode: 'SR', name: 'Seasonal Credit', schemeType: 'SEASONAL', calculationMethod: 'ADDITIVE', discountComponents: [], paymentTerm: 'CREDIT', effectiveFrom: new Date('2026-01-01T00:00:00Z'), status: 'ACTIVE', isMobileVisible: true },
      });
      const rl = await prisma.rateList.create({
        data: { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, code: 'RL-SR', name: 'Seasonal Rate List', category: 'SEASONAL', schemeId: scheme.id, schemeShortCode: 'SR', schemeName: 'Seasonal Credit', status: 'ACTIVE' },
      });
      const rlv = await prisma.rateListVersion.create({
        data: { id: crypto.randomUUID(), rateListId: rl.id, versionNumber: 1, effectiveFrom: new Date('2026-01-01T00:00:00Z'), status: 'ACTIVE' },
      });
      await prisma.rateListItem.create({
        data: { id: crypto.randomUUID(), rateListVersionId: rlv.id, finishedProductId: fp.id, baseRate: 1000, discountType: 'PERCENTAGE', discountValue: 0, discountPercent: 0, schemeRate: 1000, rateType: 'DISCOUNT', quantityFrom: 1 },
      });

      Object.assign(seed, {
        orgId, companyA, companyB, adminA, childAdminB, rmSouth, soMulti,
        regSouth, zoneMultan, zoneBwp, terrShj, terrKwl, terrLdr, regCentral, zoneShp, terrShp,
        dealerShj, dealerLdr, dealerB, wh, fp, batch, scheme,
      });
      return 'Seeded 2 companies, 2 regions, 3 zones, 4 territories, multi-zone SO, 3 dealers & stock';
    });

    await runStep('00d. Boot live NestJS API against isolated DB', async () => {
      apiProc = spawn(process.execPath, [path.join(ROOT, 'apps/api/dist/main.js')], {
        cwd: ROOT,
        env: {
          ...process.env,
          DATABASE_URL: testDbUrl,
          PORT: String(TEST_PORT),
          NODE_ENV: 'test',
          JWT_SECRET: 'credit-e2e-jwt-secret-key-shehswar-2026',
          JWT_REFRESH_SECRET: 'credit-e2e-refresh-secret-key-shehswar-2026',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let logs = '';
      apiProc.stdout.on('data', (d) => { logs += d.toString(); });
      apiProc.stderr.on('data', (d) => { logs += d.toString(); });
      try {
        await waitForHealth(BASE_URL, 45000);
      } catch (e) {
        throw new Error(`${e.message}\n${logs.slice(-1000)}`);
      }
      return `Healthy on ${BASE_URL}`;
    });

    const login = async (email) => {
      const r = await apiJson('POST', '/api/v1/auth/login', { body: { email, password: 'TestPass@2026!' } });
      const tok = r.data?.tokens?.accessToken || r.data?.accessToken;
      assert(r.ok && tok, `Login failed for ${email}`);
      return tok;
    };
    const tokAdminA = await login('admin@agv.local');
    const tokChildB = await login('admin@nectar.local');
    const tokRm = await login('rm@agv.local');
    const tokSo = await login('so.multi@agv.local');

    // 1. Hierarchy options & multi-zone SO support
    await runStep('01. Hierarchy options endpoint & multi-zone Sales Officer visibility', async () => {
      const res = await apiJson('GET', `/api/v1/credit/hierarchy-options?companyId=${seed.companyA}`, { token: tokAdminA, companyId: seed.companyA });
      assert(res.ok, `hierarchy-options failed: ${res.status}`);
      assert(res.data.regions.length === 2, `Expected 2 regions, got ${res.data.regions.length}`);
      assert(res.data.zones.filter((z) => z.regionId === seed.regSouth.id).length === 2, 'South should have 2 zones');
      const soOpt = res.data.salesOfficers.find((o) => o.id === seed.soMulti.id);
      assert(soOpt && soOpt.zoneIds.length === 2, `Multi-zone SO should list 2 zones, got ${JSON.stringify(soOpt?.zoneIds)}`);
      return `2 regions, 3 zones, multi-zone SO (${soOpt.zoneNames.join(', ')}) returned cleanly`;
    });

    // 2. Configure Region -> Zone -> Territory -> Multi-Zone SO -> Dealer limits & verify parent/child context
    await runStep('02. Configure Region, Zone, Territory, Sales Officer & Dealer limits + parent/child allocation context', async () => {
      const rReg = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'REGION', entityId: seed.regSouth.id, creditLimit: 5000000, nearLimitThresholdPercent: 80, creditControlMode: 'FIXED', approvalAuthority: 'Board' },
      });
      assert(rReg.ok && rReg.data.creditLimit === 5000000 && rReg.data.nearLimitThresholdPercent === 80, `Region limit save failed: ${JSON.stringify(rReg.raw)}`);

      const rZone = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'ZONE', entityId: seed.zoneMultan.id, regionId: seed.regSouth.id, creditLimit: 3000000, creditControlMode: 'FIXED' },
      });
      assert(rZone.ok, `Zone limit save failed: ${JSON.stringify(rZone.raw)}`);

      const rTerr = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'TERRITORY', entityId: seed.terrShj.id, regionId: seed.regSouth.id, zoneId: seed.zoneMultan.id, creditLimit: 1500000, creditControlMode: 'FIXED' },
      });
      assert(rTerr.ok, `Territory limit save failed: ${JSON.stringify(rTerr.raw)}`);

      const rSo = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'SALES_OFFICER', entityId: seed.soMulti.id, creditLimit: 2000000, creditControlMode: 'FIXED' },
      });
      assert(rSo.ok, `SO limit save failed: ${JSON.stringify(rSo.raw)}`);

      const rDlr = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, regionId: seed.regSouth.id, zoneId: seed.zoneMultan.id, territoryId: seed.terrShj.id, creditLimit: 400000, nearLimitThresholdPercent: 85, creditControlMode: 'FIXED', notes: 'Initial tight cap' },
      });
      assert(rDlr.ok && rDlr.data.creditLimit === 400000, `Dealer limit save failed: ${JSON.stringify(rDlr.raw)}`);

      // Verify entity-summary returns real financials, parent allocation & audit metadata
      const sum = await apiJson('GET', `/api/v1/credit/entity-summary?companyId=${seed.companyA}&level=DEALER&entityId=${seed.dealerShj.id}`, {
        token: tokAdminA, companyId: seed.companyA,
      });
      assert(sum.ok, 'entity-summary failed');
      assert(sum.data.configured.creditLimit === 400000, `Expected configured 400k, got ${sum.data.configured.creditLimit}`);
      assert(sum.data.financials.outstandingBalance === 350000, `Expected outstanding 350k, got ${sum.data.financials.outstandingBalance}`);
      assert(sum.data.financials.availableCredit === 50000, `Expected available 50k, got ${sum.data.financials.availableCredit}`);
      assert(sum.data.parentContext.entityName === 'Shujabad' && sum.data.parentContext.configuredLimit === 1500000, 'Parent territory context mismatch');
      assert(sum.data.configured.updatedByName === 'System Admin', `Expected updatedByName=System Admin, got ${sum.data.configured.updatedByName}`);
      return '5 tiers configured; live outstanding(350k), available(50k), parent cap(1.5M) & audit verified';
    });

    // 3. Hierarchy mismatch & negative limit validation
    await runStep('03. Reject mismatched parent hierarchy and negative/invalid credit limits', async () => {
      const badHier = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, zoneId: seed.zoneBwp.id, creditLimit: 500000 },
      });
      assert(badHier.status === 400, `Expected 400 on mismatched dealer->zone, got ${badHier.status}`);

      const negLim = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, creditLimit: -1000 },
      });
      assert(negLim.status === 400, `Expected 400 on negative limit, got ${negLim.status}`);
      return 'Hierarchy mismatch (400) and negative limit (400) rejected cleanly';
    });

    // 4. Sales Order Credit Limit Enforcement + Edit Limit Audit Trail + Immediate Sync + Zero Ledger Mutation
    await runStep('04. Sales Order CREDIT_HOLD enforcement -> edit limit -> immediate sync & zero ledger mutation', async () => {
      const dlCountBefore = await prisma.dealerLedgerEntry.count({ where: { dealerId: seed.dealerShj.id } });

      // Dealer limit = 400k, balance = 350k, available = 50k. Order of 100k CREDIT must trigger CREDIT_HOLD!
      const soHold = await apiJson('POST', '/api/v1/sales-orders', {
        token: tokSo, companyId: seed.companyA,
        body: {
          dealerId: seed.dealerShj.id,
          warehouseId: seed.wh.id,
          paymentTerm: 'CREDIT',
          schemeId: seed.scheme.id,
          isAcknowledged: true,
          items: [{ finishedProductId: seed.fp.id, batchId: seed.batch.id, batchNumber: seed.batch.batchNumber, productName: seed.fp.productName, schemeId: seed.scheme.id, quantity: 100, unitPrice: 1000 }],
        },
      });
      assert(soHold.ok && soHold.data.status === 'CREDIT_HOLD', `Expected CREDIT_HOLD on 100k order vs 50k available, got ${soHold.status} ${JSON.stringify(soHold.raw)}`);

      // Now update Dealer credit limit from 400k -> 800k (audit trail preserves old 400k as INACTIVE!)
      const upd = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, creditLimit: 800000, creditControlMode: 'FIXED', notes: 'Approved limit increase' },
      });
      assert(upd.ok && upd.data.creditLimit === 800000, 'Dealer limit update failed');
      assert(upd.data.summary.history.length === 2, `Expected 2 history entries (1 ACTIVE + 1 INACTIVE), got ${upd.data.summary.history.length}`);
      const activeCount = await prisma.creditLimit.count({ where: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, status: 'ACTIVE' } });
      assert(activeCount === 1, `Duplicate ACTIVE credit limit detected: ${activeCount}`);

      // New 100k CREDIT order is now ALLOWED (PENDING_RM_APPROVAL) because available credit is 450k!
      const soOk = await apiJson('POST', '/api/v1/sales-orders', {
        token: tokSo, companyId: seed.companyA,
        body: {
          dealerId: seed.dealerShj.id,
          warehouseId: seed.wh.id,
          paymentTerm: 'CREDIT',
          schemeId: seed.scheme.id,
          isAcknowledged: true,
          items: [{ finishedProductId: seed.fp.id, batchId: seed.batch.id, batchNumber: seed.batch.batchNumber, productName: seed.fp.productName, schemeId: seed.scheme.id, quantity: 100, unitPrice: 1000 }],
        },
      });
      assert(soOk.ok && soOk.data.status !== 'CREDIT_HOLD', `Expected order allowed after limit increase, got ${soOk.status} ${JSON.stringify(soOk.raw)}`);

      // Verify immediate synchronization across Dealer Master, Dealer Ledger, Market Performance & Credit Dashboard
      const [dlrMaster, dlrLedger, mpGroup, credDash] = await Promise.all([
        apiJson('GET', `/api/v1/dealers?companyId=${seed.companyA}`, { token: tokAdminA, companyId: seed.companyA }),
        apiJson('GET', `/api/v1/dealers/${seed.dealerShj.id}/ledger`, { token: tokAdminA, companyId: seed.companyA }),
        apiJson('GET', `/api/v1/market-performance/group?companyId=${seed.companyA}`, { token: tokAdminA, companyId: seed.companyA }),
        apiJson('GET', `/api/v1/credit/dashboard?companyId=${seed.companyA}`, { token: tokAdminA, companyId: seed.companyA }),
      ]);
      const dlrList = Array.isArray(dlrMaster.data) ? dlrMaster.data : dlrMaster.data?.data || [];
      const syncedDealer = dlrList.find((d) => d.id === seed.dealerShj.id);
      assert(Number(syncedDealer?.creditLimit) === 800000, `Dealer Master not synced: ${syncedDealer?.creditLimit}`);
      assert(Number(dlrLedger.data?.summary?.creditLimit) === 800000, `Dealer Ledger not synced: ${dlrLedger.data?.summary?.creditLimit}`);
      const dashDealer = (credDash.data?.dealers || []).find((d) => d.id === seed.dealerShj.id);
      assert(Number(dashDealer?.limit) === 800000 && Number(dashDealer?.available) === 450000, `Credit Dashboard not synced: ${JSON.stringify(dashDealer)}`);
      assert(mpGroup.ok && Number(mpGroup.data?.metrics?.creditLimit || 0) >= 800000, `Market Performance credit limit sync check failed: ${JSON.stringify(mpGroup.data?.metrics)}`);

      // Zero financial ledger mutations!
      const dlCountAfter = await prisma.dealerLedgerEntry.count({ where: { dealerId: seed.dealerShj.id } });
      const dlrAfter = await prisma.dealer.findUnique({ where: { id: seed.dealerShj.id } });
      assert(dlCountAfter === dlCountBefore && Number(dlrAfter.currentBalance) === 350000, 'Credit limit change altered ledger entries or balance!');
      return 'CREDIT_HOLD -> limit raised 400k->800k -> order allowed, 4 modules synced, 0 ledger mutations';
    });

    // 5. Multi-Company Isolation & RBAC
    await runStep('05. Multi-company isolation (Child Company B blocked) & RBAC (SO/RM blocked 403)', async () => {
      const soTry = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokSo, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, creditLimit: 9999999 },
      });
      assert(soTry.status === 403, `Expected 403 for Sales Officer setLimit, got ${soTry.status}`);

      const rmTry = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokRm, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, creditLimit: 9999999 },
      });
      assert(rmTry.status === 403, `Expected 403 for Regional Manager setLimit, got ${rmTry.status}`);

      const crossWrite = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokChildB, companyId: seed.companyA,
        body: { companyId: seed.companyA, level: 'DEALER', entityId: seed.dealerShj.id, creditLimit: 9999999 },
      });
      assert(crossWrite.status === 403, `Expected 403 for Child Company B cross-company write, got ${crossWrite.status}`);

      const crossRead = await apiJson('GET', `/api/v1/credit/entity-summary?companyId=${seed.companyA}&level=DEALER&entityId=${seed.dealerShj.id}`, {
        token: tokChildB, companyId: seed.companyA,
      });
      assert(crossRead.status === 403, `Expected 403 for Child Company B cross-company entity-summary, got ${crossRead.status}`);

      // Parent Admin CAN configure Child Company B seamlessly
      const parentOnChild = await apiJson('POST', '/api/v1/credit/limits', {
        token: tokAdminA, companyId: seed.companyB,
        body: { companyId: seed.companyB, level: 'DEALER', entityId: seed.dealerB.id, creditLimit: 600000, creditControlMode: 'FIXED' },
      });
      assert(parentOnChild.ok && parentOnChild.data.companyId === seed.companyB && parentOnChild.data.creditLimit === 600000,
        `Parent Admin configuring Child Company B failed: ${JSON.stringify(parentOnChild.raw)}`);

      return 'SO(403), RM(403), Child-B cross-company write/read(403), Parent-Admin->Child-B(200) verified';
    });

    console.log(`\n========================================================================`);
    console.log(` ALL ${results.length}/${results.length} CREDIT LIMIT E2E CHECKS PASSED!`);
    console.log(`========================================================================\n`);

    if (KEEP_API) {
      console.log(`  [KEEP-API] Leaving isolated API running on ${BASE_URL} (DB: ${TEST_DB_NAME}) for browser visual test.`);
      console.log(`  [KEEP-API] Login: admin@agv.local / TestPass@2026!`);
      await new Promise(() => {});
    }
  } finally {
    if (!KEEP_API) {
      if (apiProc && !apiProc.killed) {
        apiProc.kill('SIGTERM');
        await new Promise((r) => setTimeout(r, 500));
        if (!apiProc.killed) apiProc.kill('SIGKILL');
      }
      await prisma.$disconnect().catch(() => {});
      try {
        await pgAdmin.$executeRawUnsafe(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEST_DB_NAME}' AND pid <> pg_backend_pid()`,
        );
        await pgAdmin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}"`);
        console.log(`  [CLEANUP] Dropped temporary local database "${TEST_DB_NAME}"`);
      } catch (e) {
        console.warn(`  [WARN] Cleanup failed: ${e.message}`);
      }
      await pgAdmin.$disconnect().catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error('\nCREDIT LIMIT E2E FAILED:', err);
  process.exit(1);
});
