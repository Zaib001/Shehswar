#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 — 9-Scenario Real Local PostgreSQL + Live HTTP E2E Acceptance Suite
 *
 * Covers:
 *   1. PR Scheme Selection, Historical Scheme Snapshot Preservation, Unassigned Filter,
 *      Dealer Ledger, Scheme-Wise Ledger & Area Reports (zero double counting)
 *   2. Automatic Market Hierarchy Filter Inheritance across all 4 Area Report Categories
 *      (Collection, Sales, Ledgers, Others) & upward level clearing
 *   3. Complete Unpaginated Export (`exportAll=true`, >50 rows) & Expandable Child Rows
 *   4. Daily & Consolidated Sales Officer Payment & PR Reconciliation Reports
 *      (Today/Yesterday/Custom/All, Geo/Method/Bank/Status filters, exact Closing formula)
 *   5. Web PR Auto-Sync attributed to Collecting Sales Officer (never Admin), zero GL side effects
 *   6. Mobile PR Auto-Sync (immediate Pending operational visibility, excluded from official posted collections until approved)
 *   7. Full PR Lifecycle Sync (Reject -> exclude, Resubmit -> re-include, Edit, Approve -> POSTED, Reverse -> exclude)
 *   8. Duplicate Prevention (409), Idempotent Bulk Sync (`sync-prs`), and Ambiguous Manual Match Review (`AMBIGUOUS_REVIEW`)
 *   9. Strict Multi-Company Isolation (Parent vs Child Company) & Geographic/Role RBAC
 *
 * SAFETY GUARANTEE:
 *   - Connects ONLY to localhost/127.0.0.1 PostgreSQL. Hard-aborts otherwise.
 *   - Creates & drops an isolated temporary DB `shehswar_pr_recon_e2e_test` (NEVER touches production/dev DB).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execSync, spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TEST_DB_NAME = 'shehswar_pr_recon_e2e_test';
const TEST_PORT = Number(process.env.E2E_API_PORT || 4098);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

function readLocalPgUrl() {
  const candidates = [path.join(ROOT, 'packages/database/.env'), path.join(ROOT, '.env')];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const line = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DATABASE_URL='));
    if (!line) continue;
    const raw = line.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
    const u = new URL(raw);
    if (!['localhost', '127.0.0.1'].includes(u.hostname)) {
      throw new Error(`SAFETY ABORT: Refusing non-local host "${u.hostname}" in ${file}`);
    }
    return u;
  }
  throw new Error('Could not locate a local PostgreSQL DATABASE_URL in packages/database/.env or .env');
}

function buildDbUrl(baseUri, dbName) {
  const u = new URL(baseUri.toString());
  u.pathname = `/${dbName}`;
  u.search = '';
  return u.toString();
}

async function waitForHealth(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/v1/health`);
      if (res.ok) return true;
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
    results.push({ name, pass: true, ms, detail: detail || '' });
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
  const storageDir = path.join(os.tmpdir(), `shehswar_pr_recon_e2e_${Date.now()}`);
  fs.mkdirSync(storageDir, { recursive: true });

  console.log(`\n========================================================================`);
  console.log(` SHEHSWAR ONE360 — 9-Scenario PR Scheme, Reporting & Reconciliation E2E`);
  console.log(`========================================================================`);
  console.log(` Local Host  : ${baseUri.hostname}:${baseUri.port || 5432}`);
  console.log(` Temp DB     : ${TEST_DB_NAME}`);
  console.log(` API Port    : ${TEST_PORT}\n`);

  const { PrismaClient } = require(path.join(ROOT, 'node_modules/@prisma/client'));
  let bcrypt;
  for (const mod of ['bcryptjs', 'bcrypt']) {
    try {
      bcrypt = require(path.join(ROOT, 'node_modules', mod));
      break;
    } catch {
      try {
        bcrypt = require(path.join(ROOT, 'apps/api/node_modules', mod));
        break;
      } catch {
        // next
      }
    }
  }
  if (!bcrypt) throw new Error('Neither bcryptjs nor bcrypt found');

  const pgAdmin = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  let apiProc = null;

  try {
    await runStep('00a. Create clean isolated local PostgreSQL database', async () => {
      await pgAdmin.$executeRawUnsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEST_DB_NAME}' AND pid <> pg_backend_pid()`,
      );
      await pgAdmin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}"`);
      await pgAdmin.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}"`);
      return TEST_DB_NAME;
    });

    await runStep('00b. Deploy ALL Prisma migrations (including 20261221120000_so_reconciliation_pr_sync_and_daily_reports)', async () => {
      const out = execSync('npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma', {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: testDbUrl },
        encoding: 'utf8',
      });
      assert(
        out.includes('20261221120000_so_reconciliation_pr_sync_and_daily_reports') ||
          out.includes('migrations have been successfully applied'),
        `Unexpected migrate output: ${out}`,
      );
      return 'All migrations applied cleanly';
    });

    const todayIso = new Date().toISOString().slice(0, 10);
    const yesterdayDate = new Date(Date.now() - 86400000);
    const yesterdayIso = yesterdayDate.toISOString().slice(0, 10);

    const seed = {};
    await runStep('00c. Seed multi-company, multi-region hierarchy, schemes, dealers & 58 invoices', async () => {
      const tenantId = crypto.randomUUID();
      const orgId = crypto.randomUUID();
      const companyA = crypto.randomUUID();
      const companyB = crypto.randomUUID();
      const passHash = await bcrypt.hash('TestPass@2026!', 10);

      await prisma.platformTenant.create({ data: { id: tenantId, code: 'TEN-PR', name: 'Shehswar PR E2E' } });
      await prisma.organization.create({ data: { id: orgId, tenantId, code: 'ORG-PR', name: 'Shehswar Org E2E' } });
      await prisma.company.create({
        data: { id: companyA, organizationId: orgId, code: 'AGV-A', name: 'Agriventure Pakistan', isParent: true },
      });
      await prisma.company.create({
        data: { id: companyB, organizationId: orgId, code: 'NEC-B', name: 'Nectar Agro Child', isParent: false, parentCompanyId: companyA },
      });

      const permCodes = [
        'dealer:view', 'dealer:create', 'dealer:edit',
        'sales_order:view', 'sales_order:create', 'sales_order:approve',
        'invoice:view', 'invoice:create',
        'collection:view', 'collection:create', 'collection:edit', 'collection:delete',
        'provisional_receipt:view', 'provisional_receipt:create', 'provisional_receipt:edit',
        'provisional_receipt:submit', 'provisional_receipt:approve', 'provisional_receipt:delete',
        'accounting:view', 'accounting:create', 'accounting:edit', 'accounting:delete',
        'report:view', 'report:print', 'report:export', 'company:cross_company_view',
      ];
      const permMap = {};
      for (const code of permCodes) {
        const [resource, action] = code.split(':');
        const p = await prisma.permission.create({
          data: { id: crypto.randomUUID(), code, resource, action, description: code },
        });
        permMap[code] = p.id;
      }

      const createRole = async (code, name, codes) => {
        const r = await prisma.role.create({
          data: { id: crypto.randomUUID(), organizationId: orgId, code, name, isSystem: true },
        });
        await prisma.rolePermission.createMany({
          data: codes.map((c) => ({ roleId: r.id, permissionId: permMap[c] })),
        });
        return r;
      };

      const roleAdmin = await createRole('ROLE_COMPANY_ADMIN', 'Company Admin', permCodes);
      const roleChildAdmin = await createRole(
        'ROLE_CHILD_ADMIN',
        'Child Admin',
        permCodes.filter((c) => c !== 'company:cross_company_view'),
      );
      const roleRM = await createRole('ROLE_BUSINESS_MANAGER', 'Regional Manager', [
        'dealer:view', 'invoice:view', 'collection:view', 'provisional_receipt:view',
        'report:view', 'report:print', 'report:export',
      ]);
      const roleSO = await createRole('ROLE_SALES_OFFICER', 'Sales Officer', [
        'dealer:view', 'invoice:view', 'collection:view',
        'provisional_receipt:view', 'provisional_receipt:create', 'provisional_receipt:submit',
        'report:view',
      ]);

      const createUser = async (email, firstName, lastName, roleId, compId) => {
        const u = await prisma.user.create({
          data: {
            id: crypto.randomUUID(),
            organizationId: orgId,
            companyId: compId,
            email,
            passwordHash: passHash,
            firstName,
            lastName,
            isActive: true,
          },
        });
        await prisma.userRole.create({ data: { userId: u.id, roleId } });
        return u;
      };

      const adminA = await createUser('admin@agv.local', 'System', 'Admin', roleAdmin.id, companyA);
      const childAdminB = await createUser('admin@nectar.local', 'Nectar', 'Admin', roleChildAdmin.id, companyB);
      const rmSouth = await createUser('rm.south@agv.local', 'Tariq', 'SouthRM', roleRM.id, companyA);
      const rmCentral = await createUser('rm.central@agv.local', 'Bilal', 'CentralRM', roleRM.id, companyA);
      const so1 = await createUser('so1@agv.local', 'Usman', 'ShujabadSO', roleSO.id, companyA);
      const so2 = await createUser('so2@agv.local', 'Hamza', 'KhanewalSO', roleSO.id, companyA);
      const so3 = await createUser('so3@agv.local', 'Waqas', 'CentralSO', roleSO.id, companyA);

      // Chart of accounts for Company A & B
      const coaDefs = [
        { accountCode: '101000', accountName: 'Cash in Hand', accountType: 'ASSET', category: 'CURRENT_ASSET' },
        { accountCode: '102000', accountName: 'Bank Accounts', accountType: 'ASSET', category: 'CURRENT_ASSET' },
        { accountCode: '1100', accountName: 'Accounts Receivable', accountType: 'ASSET', category: 'CURRENT_ASSET' },
        { accountCode: '110000', accountName: 'Trade Receivables', accountType: 'ASSET', category: 'CURRENT_ASSET' },
        { accountCode: '120000', accountName: 'Collection Clearing', accountType: 'ASSET', category: 'CURRENT_ASSET' },
        { accountCode: '4000', accountName: 'Sales Revenue', accountType: 'REVENUE', category: 'OPERATING_REVENUE' },
        { accountCode: '5100', accountName: 'Operating Expenses', accountType: 'EXPENSE', category: 'OPERATING_EXPENSE' },
      ];
      for (const acc of coaDefs) {
        await prisma.account.create({ data: { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, ...acc } });
      }

      const bankA = await prisma.bankAccount.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          bankName: 'HBL',
          accountTitle: 'Agriventure Collection',
          accountNumber: '1122334455',
        },
      });

      // Hierarchy for Company A:
      // Region South -> Zone Multan -> Territory Shujabad (SO-1, Dealer Shujabad) & Territory Khanewal (SO-2, Dealer Khanewal)
      // Region Central -> Zone Sheikhupura -> Territory Sheikhupura (SO-3, Dealer Central)
      const regSouth = await prisma.region.create({
        data: { id: crypto.randomUUID(), companyId: companyA, code: 'REG-S', name: 'South', managerId: rmSouth.id },
      });
      const zoneMultan = await prisma.zone.create({
        data: { id: crypto.randomUUID(), regionId: regSouth.id, code: 'ZN-MLT', name: 'Multan' },
      });
      const terrShujabad = await prisma.territory.create({
        data: { id: crypto.randomUUID(), zoneId: zoneMultan.id, code: 'SHJ', name: 'Shujabad', managerId: so1.id },
      });
      const terrKhanewal = await prisma.territory.create({
        data: { id: crypto.randomUUID(), zoneId: zoneMultan.id, code: 'KWL', name: 'Khanewal', managerId: so2.id },
      });

      const regCentral = await prisma.region.create({
        data: { id: crypto.randomUUID(), companyId: companyA, code: 'REG-C', name: 'Central Punjab', managerId: rmCentral.id },
      });
      const zoneShp = await prisma.zone.create({
        data: { id: crypto.randomUUID(), regionId: regCentral.id, code: 'ZN-SHP', name: 'Sheikhupura Zone' },
      });
      const terrShp = await prisma.territory.create({
        data: { id: crypto.randomUUID(), zoneId: zoneShp.id, code: 'SHP', name: 'Sheikhupura', managerId: so3.id },
      });

      await prisma.userMarketAssignment.createMany({
        data: [
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: rmSouth.id, regionId: regSouth.id, roleScope: 'REGIONAL', status: 'ACTIVE' },
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: rmCentral.id, regionId: regCentral.id, roleScope: 'REGIONAL', status: 'ACTIVE' },
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: so1.id, regionId: regSouth.id, zoneId: zoneMultan.id, territoryId: terrShujabad.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: so2.id, regionId: regSouth.id, zoneId: zoneMultan.id, territoryId: terrKhanewal.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
          { id: crypto.randomUUID(), organizationId: orgId, companyId: companyA, userId: so3.id, regionId: regCentral.id, zoneId: zoneShp.id, territoryId: terrShp.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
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
          phone: '0300-1000001',
          city: 'Shujabad',
          address: 'Main Multan Road, Shujabad',
          territoryId: terrShujabad.id,
          assignedFieldOfficerId: so1.id,
          creditLimit: 5000000,
          status: 'ACTIVE',
        },
      });
      const dealerKwl = await prisma.dealer.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          code: 'KWL-001',
          name: 'Bilal Agro Center',
          businessName: 'Bilal Agro Shop',
          phone: '0300-1000002',
          city: 'Khanewal',
          territoryId: terrKhanewal.id,
          assignedFieldOfficerId: so2.id,
          creditLimit: 5000000,
          status: 'ACTIVE',
        },
      });
      const dealerShp = await prisma.dealer.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          code: 'SHP-001',
          name: 'Hafiz Traders',
          businessName: 'Hafiz Agro Store',
          phone: '0300-1000003',
          city: 'Sheikhupura',
          territoryId: terrShp.id,
          assignedFieldOfficerId: so3.id,
          creditLimit: 5000000,
          status: 'ACTIVE',
        },
      });

      // Company B hierarchy & dealer
      const regB = await prisma.region.create({
        data: { id: crypto.randomUUID(), companyId: companyB, code: 'REG-B', name: 'Nectar Region' },
      });
      const zoneB = await prisma.zone.create({
        data: { id: crypto.randomUUID(), regionId: regB.id, code: 'ZN-B', name: 'Nectar Zone' },
      });
      const terrB = await prisma.territory.create({
        data: { id: crypto.randomUUID(), zoneId: zoneB.id, code: 'TB', name: 'Nectar Territory' },
      });
      const dealerB = await prisma.dealer.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyB,
          code: 'NB-001',
          name: 'Nectar Dealer One',
          businessName: 'Nectar Shop',
          phone: '0300-1000004',
          territoryId: terrB.id,
          creditLimit: 2000000,
          status: 'ACTIVE',
        },
      });

      // Schemes for Company A
      const schemeCA = await prisma.pricingScheme.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          code: 'CA',
          shortCode: 'CA',
          name: 'Cash Scheme 15%',
          schemeType: 'CASH',
          calculationMethod: 'ADDITIVE',
          discountComponents: [{ name: 'Cash Discount', type: 'PERCENTAGE', value: 15 }],
          paymentTerm: 'CASH',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveTo: new Date('2027-12-31T00:00:00Z'),
          status: 'ACTIVE',
          isMobileVisible: true,
        },
      });
      const schemeSR = await prisma.pricingScheme.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          code: 'SR',
          shortCode: 'SR',
          name: 'Seasonal Credit Scheme',
          schemeType: 'SEASONAL',
          calculationMethod: 'ADDITIVE',
          discountComponents: [{ name: 'Seasonal Discount', type: 'PERCENTAGE', value: 10 }],
          paymentTerm: 'CREDIT',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          effectiveTo: new Date('2027-12-31T00:00:00Z'),
          status: 'ACTIVE',
          isMobileVisible: true,
        },
      });

      // Product & Warehouse for invoices
      const whA = await prisma.warehouse.create({
        data: { id: crypto.randomUUID(), companyId: companyA, code: 'WH-A', name: 'Multan Warehouse', type: 'FINISHED_GOODS', isActive: true },
      });
      const prodA = await prisma.finishedProduct.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId: companyA,
          productCode: 'FG-001',
          productName: 'Vilson 1000ML',
          packingUnit: '1000ML',
          ppc: 12,
          defaultSellingPrice: 1000,
          status: 'ACTIVE',
        },
      });

      // Seed 58 posted Sales Invoices for Shujabad (56 CA + 2 SR), plus 1 for Khanewal & 1 for Sheikhupura
      const invoiceRows = [];
      for (let i = 1; i <= 58; i++) {
        const isCA = i <= 56;
        const invId = crypto.randomUUID();
        const invNum = `INV-SHJ-${String(i).padStart(4, '0')}`;
        const invDate = new Date(`${todayIso}T06:00:00.000Z`);
        const amount = 10000;
        await prisma.salesInvoice.create({
          data: {
            id: invId,
            organizationId: orgId,
            companyId: companyA,
            invoiceNumber: invNum,
            dealerId: dealerShj.id,
            warehouseId: whA.id,
            salesOfficerId: so1.id,
            territoryId: terrShujabad.id,
            zoneId: zoneMultan.id,
            regionId: regSouth.id,
            invoiceDate: invDate,
            grossAmount: amount,
            discountAmount: 0,
            netAmount: amount,
            postingStatus: 'POSTED',
            financialPostingStatus: 'POSTED',
            inventoryPostingStatus: 'POSTED',
            schemeDescription: isCA ? 'CA' : 'SR',
            items: {
              create: {
                id: crypto.randomUUID(),
                finishedProductId: prodA.id,
                productName: 'Vilson 1000ML',
                packing: '1000ML',
                quantity: 10,
                rate: 1000,
                grossAmount: amount,
                discountAmount: 0,
                netAmount: amount,
              },
            },
          },
        });
        invoiceRows.push({ invId, invNum, amount });
      }
      // 1 posted invoice for Khanewal & 1 for Sheikhupura
      for (const extra of [
        { dealer: dealerKwl, so: so2, terr: terrKhanewal, zone: zoneMultan, reg: regSouth, invNum: 'INV-KWL-0001', amount: 25000, schemeName: 'SR' },
        { dealer: dealerShp, so: so3, terr: terrShp, zone: zoneShp, reg: regCentral, invNum: 'INV-SHP-0001', amount: 30000, schemeName: 'CA' },
      ]) {
        await prisma.salesInvoice.create({
          data: {
            id: crypto.randomUUID(),
            organizationId: orgId,
            companyId: companyA,
            invoiceNumber: extra.invNum,
            dealerId: extra.dealer.id,
            warehouseId: whA.id,
            salesOfficerId: extra.so.id,
            territoryId: extra.terr.id,
            zoneId: extra.zone.id,
            regionId: extra.reg.id,
            invoiceDate: new Date(`${todayIso}T06:00:00.000Z`),
            grossAmount: extra.amount,
            discountAmount: 0,
            netAmount: extra.amount,
            postingStatus: 'POSTED',
            financialPostingStatus: 'POSTED',
            inventoryPostingStatus: 'POSTED',
            schemeDescription: extra.schemeName,
            items: {
              create: {
                id: crypto.randomUUID(),
                finishedProductId: prodA.id,
                productName: 'Vilson 1000ML',
                packing: '1000ML',
                quantity: 25,
                rate: extra.amount / 25,
                grossAmount: extra.amount,
                discountAmount: 0,
                netAmount: extra.amount,
              },
            },
          },
        });
      }

      Object.assign(seed, {
        orgId, companyA, companyB,
        adminA, childAdminB, rmSouth, rmCentral, so1, so2, so3,
        bankA,
        regSouth, zoneMultan, terrShujabad, terrKhanewal,
        regCentral, zoneShp, terrShp,
        dealerShj, dealerKwl, dealerShp, dealerB,
        schemeCA, schemeSR,
      });
      return 'Seeded 2 companies, 2 regions, 3 territories, 7 users, 2 schemes, 60 posted invoices';
    });

    // Boot compiled NestJS API against the isolated test DB
    await runStep('00d. Boot live NestJS API against isolated local test DB', async () => {
      apiProc = spawn(process.execPath, [path.join(ROOT, 'apps/api/dist/main.js')], {
        cwd: ROOT,
        env: {
          ...process.env,
          DATABASE_URL: testDbUrl,
          PORT: String(TEST_PORT),
          NODE_ENV: 'test',
          SHEHSWAR_STORAGE_DIR: storageDir,
          JWT_SECRET: 'e2e-test-jwt-secret-key-2026',
          JWT_REFRESH_SECRET: 'e2e-test-jwt-refresh-secret-key-2026',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let bootLogs = '';
      apiProc.stdout.on('data', (d) => { bootLogs += d.toString(); });
      apiProc.stderr.on('data', (d) => { bootLogs += d.toString(); });
      try {
        await waitForHealth(BASE_URL, 45000);
      } catch (e) {
        throw new Error(`${e.message}\nLOGS: ${bootLogs.slice(-1500)}`);
      }
      return `Healthy on ${BASE_URL}`;
    });

    // Login helper
    const login = async (email) => {
      const res = await apiJson('POST', '/api/v1/auth/login', {
        body: { email, password: 'TestPass@2026!' },
      });
      const tok = res.data?.tokens?.accessToken || res.data?.accessToken;
      assert(res.ok && tok, `Login failed for ${email}: ${JSON.stringify(res.raw)}`);
      return tok;
    };

    const tokAdminA = await login('admin@agv.local');
    const tokChildB = await login('admin@nectar.local');
    const tokRmSouth = await login('rm.south@agv.local');
    const tokSo1 = await login('so1@agv.local');
    const tokSo2 = await login('so2@agv.local');

    // =========================================================================
    // SCENARIO 1: PR Scheme Selection + Historical Snapshot + Ledger & Reports
    // =========================================================================
    let prCaId = '';
    let prUnassignedId = '';
    await runStep('Scenario 1: PR Scheme selection, posting, historical scheme preservation & scheme-wise reports', async () => {
      // 1a. Create PR with Scheme CA
      const createCa = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          prNumber: 'PR-SC1-CA',
          receiptDate: todayIso,
          issueDate: todayIso,
          partyDealerId: seed.dealerShj.id,
          receivedFrom: seed.dealerShj.name,
          salesOfficerId: seed.so1.id,
          schemeId: seed.schemeCA.id,
          schemeName: 'CA',
          paymentMethod: 'BANK',
          bankAccountId: seed.bankA.id,
          bankName: 'HBL',
          paymentReferenceNumber: 'SLIP-CA-101',
          totalAmount: 120000,
          remarks: 'CA scheme dealer recovery',
          submittedFrom: 'WEB',
          autoPost: false,
        },
      });
      assert(createCa.ok, `Create CA PR failed: ${JSON.stringify(createCa.raw)}`);
      prCaId = createCa.data.id;
      assert(createCa.data.schemeId === seed.schemeCA.id, 'PR schemeId not saved');
      assert(createCa.data.schemeName === 'CA', `Expected schemeName CA, got ${createCa.data.schemeName}`);

      // Approve/Post CA PR
      const appCa = await apiJson('POST', `/api/v1/provisional-receipts/${prCaId}/approve`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { remarks: 'Verified bank credit' },
      });
      assert(appCa.ok, `Approve CA PR failed: ${JSON.stringify(appCa.raw)}`);

      // 1b. Create PR without scheme (Unassigned) & approve
      const createUn = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          prNumber: 'PR-SC1-UN',
          receiptDate: todayIso,
          issueDate: todayIso,
          partyDealerId: seed.dealerShj.id,
          receivedFrom: seed.dealerShj.name,
          salesOfficerId: seed.so1.id,
          paymentMethod: 'CASH',
          totalAmount: 30000,
          remarks: 'General recovery without scheme',
          submittedFrom: 'WEB',
          autoPost: false,
        },
      });
      assert(createUn.ok, `Create Unassigned PR failed: ${JSON.stringify(createUn.raw)}`);
      prUnassignedId = createUn.data.id;
      const appUn = await apiJson('POST', `/api/v1/provisional-receipts/${prUnassignedId}/approve`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {},
      });
      assert(appUn.ok, `Approve Unassigned PR failed: ${JSON.stringify(appUn.raw)}`);

      // 1c. Mutate/Expire Scheme CA to verify historical schemeName snapshot on PR is preserved!
      await prisma.pricingScheme.update({
        where: { id: seed.schemeCA.id },
        data: { name: 'Expired Cash Scheme Renamed', status: 'EXPIRED' },
      });

      // Verify PR list filtering by schemeId, UNASSIGNED, and date range
      const listCa = await apiJson(
        'GET',
        `/api/v1/provisional-receipts?companyId=${seed.companyA}&schemeId=${seed.schemeCA.id}&fromDate=${todayIso}&toDate=${todayIso}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      const caRows = Array.isArray(listCa.data) ? listCa.data : listCa.data?.data || [];
      assert(caRows.length === 1 && caRows[0].prNumber === 'PR-SC1-CA', `Expected 1 CA PR, got ${caRows.length}`);
      assert(caRows[0].schemeName === 'CA', `Historical schemeName mutated! Got ${caRows[0].schemeName}`);

      const listUn = await apiJson(
        'GET',
        `/api/v1/provisional-receipts?companyId=${seed.companyA}&schemeId=UNASSIGNED`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      const unRows = Array.isArray(listUn.data) ? listUn.data : listUn.data?.data || [];
      assert(unRows.length === 1 && unRows[0].prNumber === 'PR-SC1-UN', `Expected 1 UNASSIGNED PR, got ${unRows.length}`);

      // Verify Dealer Ledger shows schemeCode = CA on PR allocation row
      const dLedger = await apiJson('GET', `/api/v1/dealers/${seed.dealerShj.id}/ledger`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      assert(dLedger.ok, `Dealer ledger fetch failed: ${JSON.stringify(dLedger.raw)}`);
      const prLedgerRow = (dLedger.data.entries || []).find((e) => e.sourceNumber === 'PR-SC1-CA' || e.voucherNumber === 'PR-SC1-CA');
      assert(prLedgerRow && prLedgerRow.schemeCode === 'CA', `Expected Dealer Ledger PR row schemeCode=CA, got ${JSON.stringify(prLedgerRow)}`);

      // Verify Scheme-Wise Ledger includes CA PR collection
      const schLedger = await apiJson('GET', `/api/v1/market-performance/scheme-ledger?companyId=${seed.companyA}&scheme=CA`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      assert(schLedger.ok, `Scheme ledger failed: ${JSON.stringify(schLedger.raw)}`);
      assert(Number(schLedger.data.totals?.totalCollections || 0) === 120000, `Expected 120000 CA PR collection, got ${schLedger.data.totals?.totalCollections}`);
      assert((schLedger.data.entries || []).some((e) => e.sourceType === 'PROVISIONAL_RECEIPT' && e.voucherNumber === 'PR-SC1-CA'), 'PR entry missing from scheme-wise ledger');

      // Verify Area Reports: COLL_PR_SCHEMEWISE & LEDGER_SCHEMES_SUMMARY (zero double counting)
      const repPrScheme = await apiJson('GET', `/api/v1/area-reporting/reports/COLL_PR_SCHEMEWISE?companyId=${seed.companyA}&exportAll=true`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      assert(repPrScheme.ok, `COLL_PR_SCHEMEWISE failed`);
      const caGroup = (repPrScheme.data.rows || []).find((r) => r.cells?.scheme === 'CA');
      const unGroup = (repPrScheme.data.rows || []).find((r) =>
        ['unassigned', 'unallocated'].includes(String(r.cells?.scheme || '').toLowerCase()),
      );
      assert(caGroup && Number(caGroup.cells?.actualCollection) === 120000, `Expected CA group collection 120000, got ${JSON.stringify(caGroup)}`);
      assert(unGroup && Number(unGroup.cells?.actualCollection) === 30000, `Expected Unassigned collection 30000, got ${JSON.stringify(unGroup)}`);

      const repSchSummary = await apiJson('GET', `/api/v1/area-reporting/reports/LEDGER_SCHEMES_SUMMARY?companyId=${seed.companyA}&exportAll=true`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      assert(repSchSummary.ok, `LEDGER_SCHEMES_SUMMARY failed`);
      const totalSchemeColl = (repSchSummary.data.rows || []).reduce((s, r) => s + Number(r.cells?.collection || 0), 0);
      assert(Math.abs(totalSchemeColl - 150000) < 1, `Expected total scheme collection 150000 with zero double counting, got ${totalSchemeColl}`);

      // Restore Scheme CA to ACTIVE for later steps
      await prisma.pricingScheme.update({
        where: { id: seed.schemeCA.id },
        data: { name: 'Cash Scheme 15%', status: 'ACTIVE' },
      });
      return 'CA PR (120k) + Unassigned PR (30k) verified across PR API, Dealer Ledger, Scheme Ledger & Area Reports';
    });

    // =========================================================================
    // SCENARIO 2: Hierarchy Filter Inheritance Across ALL 4 Report Categories
    // =========================================================================
    await runStep('Scenario 2: Hierarchy filter inheritance (South -> Multan -> Shujabad) across all 4 report categories', async () => {
      // Create a posted PR in Khanewal & Sheikhupura so every territory has both sales and collections
      for (const item of [
        { prNumber: 'PR-KWL-01', dealer: seed.dealerKwl, so: seed.so2, amount: 15000, scheme: seed.schemeSR, schemeName: 'SR' },
        { prNumber: 'PR-SHP-01', dealer: seed.dealerShp, so: seed.so3, amount: 20000, scheme: seed.schemeCA, schemeName: 'CA' },
      ]) {
        const cr = await apiJson('POST', '/api/v1/provisional-receipts', {
          token: tokAdminA,
          companyId: seed.companyA,
          body: {
            prNumber: item.prNumber,
            receiptDate: todayIso,
            issueDate: todayIso,
            partyDealerId: item.dealer.id,
            receivedFrom: item.dealer.name,
            salesOfficerId: item.so.id,
            schemeId: item.scheme.id,
            schemeName: item.schemeName,
            paymentMethod: 'CASH',
            totalAmount: item.amount,
            submittedFrom: 'WEB',
            autoPost: false,
          },
        });
        assert(cr.ok, `Failed seeding ${item.prNumber}`);
        const ap = await apiJson('POST', `/api/v1/provisional-receipts/${cr.data.id}/approve`, {
          token: tokAdminA,
          companyId: seed.companyA,
          body: {},
        });
        assert(ap.ok, `Failed approving ${item.prNumber}`);
      }

      const shjQuery = `companyId=${seed.companyA}&regionIds=${seed.regSouth.id}&zoneIds=${seed.zoneMultan.id}&territoryIds=${seed.terrShujabad.id}&exportAll=true`;
      const [rColl, rSales, rLedger, rOther] = await Promise.all([
        apiJson('GET', `/api/v1/area-reporting/reports/COLL_PR_LIST?${shjQuery}`, { token: tokAdminA, companyId: seed.companyA }),
        apiJson('GET', `/api/v1/area-reporting/reports/SALES_INVOICE_LIST?${shjQuery}`, { token: tokAdminA, companyId: seed.companyA }),
        apiJson('GET', `/api/v1/area-reporting/reports/LEDGER_ACCOUNTS_SUMMARY?${shjQuery}`, { token: tokAdminA, companyId: seed.companyA }),
        apiJson('GET', `/api/v1/area-reporting/reports/OTHER_DEALERS_LIST?${shjQuery}`, { token: tokAdminA, companyId: seed.companyA }),
      ]);
      assert(rColl.ok && rSales.ok && rLedger.ok && rOther.ok, `One of the 4 category reports failed: ${rColl.status}/${rSales.status}/${rLedger.status}/${rOther.status}`);
      assert(rColl.data.rows.every((r) => r.cells?.dealerName === 'Al-Karam Traders'), `COLL_PR_LIST leaked non-Shujabad dealer`);
      assert(rSales.data.rows.length === 58 && rSales.data.rows.every((r) => r.cells?.territoryName === 'Shujabad'), `SALES_INVOICE_LIST expected 58 Shujabad rows, got ${rSales.data.rows.length}`);
      assert(rLedger.data.rows.length === 1 && (rLedger.data.rows[0].cells?.areaName === 'Al-Karam Traders' || rLedger.data.rows[0].cells?.name === 'Al-Karam Traders' || rLedger.data.rows[0].cells?.dealerName === 'Al-Karam Traders'), `LEDGER_ACCOUNTS_SUMMARY leaked other dealer: ${JSON.stringify(rLedger.data.rows[0]?.cells)}`);
      assert(rOther.data.rows.length === 1 && (rOther.data.rows[0].cells?.dealerName === 'Al-Karam Traders' || rOther.data.rows[0].cells?.name === 'Al-Karam Traders'), `OTHER_DEALERS_LIST leaked other dealer: ${JSON.stringify(rOther.data.rows[0]?.cells)}`);

      // Navigate UP to Zone Multan (clear territoryIds): must include Shujabad + Khanewal, exclude Sheikhupura
      const mltQuery = `companyId=${seed.companyA}&regionIds=${seed.regSouth.id}&zoneIds=${seed.zoneMultan.id}&exportAll=true`;
      const rZoneDealers = await apiJson('GET', `/api/v1/area-reporting/reports/OTHER_DEALERS_LIST?${mltQuery}`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      const zoneNames = rZoneDealers.data.rows.map((r) => r.cells?.dealerName || r.cells?.name);
      assert(zoneNames.includes('Al-Karam Traders') && zoneNames.includes('Bilal Agro Center') && !zoneNames.includes('Hafiz Traders'), `Multan zone scope mismatch: ${zoneNames.join(', ')}`);
      return 'All 4 report categories inherit South->Multan->Shujabad strictly and expand cleanly on upward navigation';
    });

    // =========================================================================
    // SCENARIO 3: Unpaginated Complete Dataset (exportAll=true) & Expandable Children
    // =========================================================================
    await runStep('Scenario 3: Complete unpaginated dataset (exportAll=true > 50 rows) & expandable child rows for PDF', async () => {
      const page1 = await apiJson(
        'GET',
        `/api/v1/area-reporting/reports/SALES_INVOICE_LIST?companyId=${seed.companyA}&page=1&pageSize=50`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      const exportAll = await apiJson(
        'GET',
        `/api/v1/area-reporting/reports/SALES_INVOICE_LIST?companyId=${seed.companyA}&exportAll=true`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      const totalRows = page1.data.pagination?.totalRows ?? page1.data.totalRows;
      assert(page1.data.rows.length === 50 && totalRows === 60, `Expected page1=50/60, got ${page1.data.rows.length}/${totalRows}`);
      assert(exportAll.data.rows.length === 60, `Expected exportAll=60 rows, got ${exportAll.data.rows.length}`);

      const partyPr = await apiJson(
        'GET',
        `/api/v1/area-reporting/reports/COLL_PR_PARTYWISE?companyId=${seed.companyA}&exportAll=true`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(partyPr.ok && partyPr.data.rows.length >= 3, 'COLL_PR_PARTYWISE missing groups');
      const shjGroup = partyPr.data.rows.find((r) => r.cells?.dealerName === 'Al-Karam Traders');
      assert(shjGroup && Array.isArray(shjGroup.children) && shjGroup.children.length === 2, `Expected 2 nested PR children for Al-Karam Traders, got ${shjGroup?.children?.length}`);
      assert(Array.isArray(shjGroup.childColumns) && shjGroup.childColumns.length > 0, 'Missing childColumns metadata for nested PDF tables');
      return `Paginated=50/60 vs exportAll=60/60 + nested child rows (${shjGroup.children.length} children) verified`;
    });

    // =========================================================================
    // SCENARIO 4 & 5: Daily SO Recon Reports + Web PR Auto-Attribution (Collecting SO, NOT Admin)
    // =========================================================================
    await runStep('Scenario 4 & 5: SO payments, Web PR auto-sync to collecting SO (never Admin), zero GL side effects & Daily Reports', async () => {
      const glBefore = await prisma.journalEntry.count({ where: { companyId: seed.companyA } });
      const dlBefore = await prisma.dealerLedgerEntry.count({ where: { companyId: seed.companyA } });

      // Verify Scenario 1's Web PRs (created by Admin on behalf of SO-1) auto-synced to SO-1 (NOT Admin!)
      const adminReconCount = await prisma.salesOfficerReconciliationEntry.count({
        where: { companyId: seed.companyA, salesOfficerId: seed.adminA.id, isDeleted: false },
      });
      assert(adminReconCount === 0, `Admin should NEVER receive SO reconciliation entries, found ${adminReconCount}`);

      const so1EntriesBeforePay = await prisma.salesOfficerReconciliationEntry.findMany({
        where: { companyId: seed.companyA, salesOfficerId: seed.so1.id, isDeleted: false },
      });
      assert(so1EntriesBeforePay.length === 2, `Expected 2 auto-synced PR entries for SO-1, got ${so1EntriesBeforePay.length}`);
      assert(so1EntriesBeforePay.every((e) => e.sourceProvisionalReceiptId && e.prStatus === 'POSTED'), 'Auto-synced PRs missing sourceProvisionalReceiptId or POSTED status');

      // Record Yesterday Opening Payment (PKR 50,000) & Today Bank Payment (PKR 200,000) for SO-1
      const payYest = await apiJson('POST', '/api/v1/sales-officer-reconciliation/payments', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          companyId: seed.companyA,
          salesOfficerId: seed.so1.id,
          entryDate: yesterdayIso,
          paymentMethod: 'CASH',
          amount: 50000,
          remarks: 'Yesterday opening cash deposit',
        },
      });
      assert(payYest.ok, `Yesterday payment failed: ${JSON.stringify(payYest.raw)}`);

      const payToday = await apiJson('POST', '/api/v1/sales-officer-reconciliation/payments', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          companyId: seed.companyA,
          salesOfficerId: seed.so1.id,
          entryDate: todayIso,
          paymentMethod: 'BANK',
          bankName: 'UBL',
          amount: 200000,
          referenceNumber: 'UBL-9988',
          remarks: 'Today UBL remittance',
        },
      });
      assert(payToday.ok, `Today payment failed: ${JSON.stringify(payToday.raw)}`);

      // Zero GL / Dealer Ledger side effects from reconciliation payments!
      const glAfter = await prisma.journalEntry.count({ where: { companyId: seed.companyA } });
      const dlAfter = await prisma.dealerLedgerEntry.count({ where: { companyId: seed.companyA } });
      assert(glAfter === glBefore && dlAfter === dlBefore, `Reconciliation altered official ledgers! GL ${glBefore}->${glAfter}, DL ${dlBefore}->${dlAfter}`);

      // Individual SO-1 Daily Report for TODAY:
      // Opening = 50,000 (yesterday cash)
      // Payments Today = 200,000
      // Eligible PRs Today = 120,000 + 30,000 = 150,000
      // Closing = 50,000 + 200,000 - 150,000 = 100,000
      const repToday = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(repToday.ok, `Daily report TODAY failed: ${JSON.stringify(repToday.raw)}`);
      const gt = repToday.data.grandTotals;
      assert(gt.openingBalance === 50000, `Expected opening=50000, got ${gt.openingBalance}`);
      assert(gt.totalPaymentsReceived === 200000, `Expected payments=200000, got ${gt.totalPaymentsReceived}`);
      assert(gt.totalPrsSubmitted === 150000, `Expected totalPrsSubmitted=150000, got ${gt.totalPrsSubmitted}`);
      assert(gt.approvedPrAmount === 150000, `Expected approvedPrAmount=150000, got ${gt.approvedPrAmount}`);
      assert(gt.closingBalance === 100000, `Expected closing=100000, got ${gt.closingBalance}`);

      // Consolidated ALL officers report with Region=South filter
      const repConsolidated = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=ALL&regionId=${seed.regSouth.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(repConsolidated.ok, 'Consolidated daily report failed');
      const officerIds = repConsolidated.data.officers.map((o) => o.salesOfficerId);
      assert(officerIds.includes(seed.so1.id) && officerIds.includes(seed.so2.id) && !officerIds.includes(seed.so3.id), `South consolidated officer list mismatch: ${officerIds.length}`);
      return 'Opening(50k) + Pay(200k) - PR(150k) = Closing(100k), Admin=0 entries, zero GL/DL side effects';
    });

    // =========================================================================
    // SCENARIO 6 & 7: Mobile PR Immediate Pending Sync + Full Lifecycle (Reject, Resubmit, Approve, Reverse)
    // =========================================================================
    let mobPrId = '';
    await runStep('Scenario 6 & 7: Mobile PR immediate pending sync + Reject/Resubmit/Edit/Approve/Reverse reconciliation sync', async () => {
      // 6. SO-1 submits a Mobile PR (PKR 40,000, SR scheme)
      const createMob = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokSo1,
        companyId: seed.companyA,
        body: {
          prNumber: 'PR-MOB-001',
          receiptDate: todayIso,
          issueDate: todayIso,
          partyDealerId: seed.dealerShj.id,
          receivedFrom: seed.dealerShj.name,
          schemeId: seed.schemeSR.id,
          schemeName: 'SR',
          paymentMethod: 'CASH',
          totalAmount: 40000,
          remarks: 'Field mobile PR submission',
          submittedFrom: 'MOBILE',
          autoPost: false,
        },
      });
      assert(createMob.ok, `Mobile PR create failed: ${JSON.stringify(createMob.raw)}`);
      mobPrId = createMob.data.id;
      assert(createMob.data.status === 'PENDING_APPROVAL', `Expected PENDING_APPROVAL, got ${createMob.data.status}`);

      // Operational SO recon IMMEDIATELY shows PKR 40,000 as PENDING_APPROVAL (Closing drops 100k -> 60k)
      let daily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(daily.data.grandTotals.pendingPrAmount === 40000, `Expected pendingPrAmount=40000, got ${daily.data.grandTotals.pendingPrAmount}`);
      assert(daily.data.grandTotals.closingBalance === 60000, `Expected closing=60000 with pending mobile PR, got ${daily.data.grandTotals.closingBalance}`);

      // Official Dealer Ledger must NOT include the pending mobile PR yet!
      let dl = await apiJson('GET', `/api/v1/dealers/${seed.dealerShj.id}/ledger`, { token: tokAdminA, companyId: seed.companyA });
      assert(!(dl.data.entries || []).some((e) => e.sourceNumber === 'PR-MOB-001'), 'Pending Mobile PR leaked into official Dealer Ledger!');

      // 7a. Reject Mobile PR -> excluded from active reconciliation balance (back to 100k), shown in rejectedPrAmount=40k
      const rej = await apiJson('POST', `/api/v1/provisional-receipts/${mobPrId}/reject`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { rejectionReason: 'Amount mismatch on physical slip' },
      });
      assert(rej.ok, `Reject Mobile PR failed: ${JSON.stringify(rej.raw)}`);
      daily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(daily.data.grandTotals.rejectedPrAmount === 40000 && daily.data.grandTotals.pendingPrAmount === 0 && daily.data.grandTotals.closingBalance === 100000,
        `Rejected PR math wrong: ${JSON.stringify(daily.data.grandTotals)}`);

      // 7b. SO-1 Resubmits with corrected amount PKR 35,000 & scheme CA -> re-included (closing = 65k)
      const resub = await apiJson('POST', `/api/v1/provisional-receipts/${mobPrId}/resubmit`, {
        token: tokSo1,
        companyId: seed.companyA,
        body: {
          totalAmount: 35000,
          schemeId: seed.schemeCA.id,
          schemeName: 'CA',
          remarks: 'Corrected slip amount',
        },
      });
      assert(resub.ok, `Resubmit Mobile PR failed: ${JSON.stringify(resub.raw)}`);
      daily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(daily.data.grandTotals.pendingPrAmount === 35000 && daily.data.grandTotals.closingBalance === 65000,
        `Resubmitted PR math wrong: ${JSON.stringify(daily.data.grandTotals)}`);

      // 7c. Admin edits PR amount to PKR 36,000 before approval -> syncs to 36k (closing = 64k)
      const upd = await apiJson('PUT', `/api/v1/provisional-receipts/${mobPrId}`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { totalAmount: 36000, schemeId: seed.schemeCA.id, schemeName: 'CA' },
      });
      assert(upd.ok, `Edit PR failed: ${JSON.stringify(upd.raw)}`);
      daily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(daily.data.grandTotals.pendingPrAmount === 36000 && daily.data.grandTotals.closingBalance === 64000,
        `Edited PR math wrong: ${JSON.stringify(daily.data.grandTotals)}`);

      // 7d. Admin approves Mobile PR -> official Dealer Ledger credits ONCE, recon moves to approvedPrAmount (no duplicate!)
      const app = await apiJson('POST', `/api/v1/provisional-receipts/${mobPrId}/approve`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { remarks: 'Approved after correction' },
      });
      assert(app.ok, `Approve Mobile PR failed: ${JSON.stringify(app.raw)}`);
      daily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(daily.data.grandTotals.approvedPrAmount === 186000 && daily.data.grandTotals.pendingPrAmount === 0 && daily.data.grandTotals.closingBalance === 64000,
        `Approved PR math wrong: ${JSON.stringify(daily.data.grandTotals)}`);

      dl = await apiJson('GET', `/api/v1/dealers/${seed.dealerShj.id}/ledger`, { token: tokAdminA, companyId: seed.companyA });
      const mobDlRows = (dl.data.entries || []).filter((e) => e.sourceNumber === 'PR-MOB-001');
      assert(mobDlRows.length === 1 && Number(mobDlRows[0].credit) === 36000, `Expected 1 Dealer Ledger row of 36k, got ${mobDlRows.length}`);

      // 7e. Admin reverses Mobile PR -> recon moves to reversedPrAmount=36k, closing back to 100k!
      const rev = await apiJson('POST', `/api/v1/provisional-receipts/${mobPrId}/reverse`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { reason: 'Cheque bounced / entry reversal test' },
      });
      assert(rev.ok, `Reverse Mobile PR failed: ${JSON.stringify(rev.raw)}`);
      daily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(daily.data.grandTotals.reversedPrAmount === 36000 && daily.data.grandTotals.approvedPrAmount === 150000 && daily.data.grandTotals.closingBalance === 100000,
        `Reversed PR math wrong: ${JSON.stringify(daily.data.grandTotals)}`);
      return 'Pending(40k) -> Reject(0) -> Resubmit(35k) -> Edit(36k) -> Approve(36k, DL=1) -> Reverse(0, reversed=36k) all synchronized';
    });

    // =========================================================================
    // SCENARIO 8: Duplicate Prevention, Idempotent Sync & Ambiguous Manual Match
    // =========================================================================
    await runStep('Scenario 8: Duplicate PR prevention (409), idempotent sync-prs & ambiguous manual match flagging', async () => {
      // 8a. Duplicate PR number blocked with 409
      const dupPr = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          prNumber: 'PR-SC1-CA',
          receiptDate: todayIso,
          partyDealerId: seed.dealerShj.id,
          receivedFrom: seed.dealerShj.name,
          salesOfficerId: seed.so1.id,
          paymentMethod: 'CASH',
          totalAmount: 10000,
          submittedFrom: 'WEB',
        },
      });
      assert(dupPr.status === 409, `Expected 409 on duplicate PR #, got ${dupPr.status}`);

      // 8b. Idempotent bulk sync-prs does NOT create duplicates
      const countBefore = await prisma.salesOfficerReconciliationEntry.count({ where: { companyId: seed.companyA, isDeleted: false } });
      const sync1 = await apiJson('POST', `/api/v1/sales-officer-reconciliation/sync-prs?companyId=${seed.companyA}`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      assert(sync1.ok, `sync-prs failed: ${JSON.stringify(sync1.raw)}`);
      const countAfter = await prisma.salesOfficerReconciliationEntry.count({ where: { companyId: seed.companyA, isDeleted: false } });
      assert(countAfter === countBefore, `sync-prs created unexpected entries: ${countBefore} -> ${countAfter}`);

      // 8c. Ambiguous historical manual PR safeguard:
      // Pre-record a manual reconciliation PR for PR-AMBIG-99 with amount 70,000,
      // then submit official PR PR-AMBIG-99 with amount 75,000 -> must flag AMBIGUOUS_REVIEW without overwriting or duplicating!
      const manualAmbig = await apiJson('POST', '/api/v1/sales-officer-reconciliation/prs', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          companyId: seed.companyA,
          salesOfficerId: seed.so1.id,
          dealerId: seed.dealerShj.id,
          prSubmissionDate: todayIso,
          prIssueDate: todayIso,
          prNumber: 'PR-AMBIG-99',
          amount: 70000,
          remarks: 'Pre-existing manual Excel PR',
        },
      });
      assert(manualAmbig.ok, `Manual PR create failed: ${JSON.stringify(manualAmbig.raw)}`);

      const officialAmbig = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          prNumber: 'PR-AMBIG-99',
          receiptDate: todayIso,
          issueDate: todayIso,
          partyDealerId: seed.dealerShj.id,
          receivedFrom: seed.dealerShj.name,
          salesOfficerId: seed.so1.id,
          paymentMethod: 'CASH',
          totalAmount: 75000,
          submittedFrom: 'WEB',
          autoPost: false,
        },
      });
      assert(officialAmbig.ok, `Official ambig PR create failed: ${JSON.stringify(officialAmbig.raw)}`);

      const ambigRows = await prisma.salesOfficerReconciliationEntry.findMany({
        where: { companyId: seed.companyA, prNumber: 'PR-AMBIG-99', isDeleted: false },
      });
      assert(ambigRows.length === 1, `Expected 1 row (no duplicate!), got ${ambigRows.length}`);
      assert(Number(ambigRows[0].prAmount) === 70000, `Manual PR amount overwritten! Expected 70000, got ${ambigRows[0].prAmount}`);
      assert(ambigRows[0].reconciliationMatchStatus === 'AMBIGUOUS_REVIEW', `Expected AMBIGUOUS_REVIEW flag, got ${ambigRows[0].reconciliationMatchStatus}`);
      return 'Duplicate PR blocked (409), sync-prs 100% idempotent, ambiguous manual match flagged AMBIGUOUS_REVIEW safely';
    });

    // =========================================================================
    // SCENARIO 9: Strict Company Isolation & Geographic / Role RBAC
    // =========================================================================
    await runStep('Scenario 9: Strict parent/child company isolation & geographic/SO RBAC', async () => {
      // 9a. Child Company B user requesting Company A data must be blocked or strictly isolated to Company B
      const crossPr = await apiJson('GET', `/api/v1/provisional-receipts?companyId=${seed.companyA}`, {
        token: tokChildB,
        companyId: seed.companyA,
      });
      const crossPrRows = Array.isArray(crossPr.data) ? crossPr.data : crossPr.data?.data || [];
      assert(crossPr.status === 403 || crossPrRows.length === 0, `Child Company B saw Company A PRs! status=${crossPr.status}, rows=${crossPrRows.length}`);

      const crossDaily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=ALL`,
        { token: tokChildB, companyId: seed.companyA },
      );
      assert(
        crossDaily.status === 403 || (crossDaily.data?.officers || []).length === 0,
        `Child Company B saw Company A SO reconciliation! status=${crossDaily.status}`,
      );

      // 9b. SO-1 attempting to view SO-2's reconciliation ledger or daily report -> 403 Forbidden
      const soCrossLedger = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/ledger/${seed.so2.id}?companyId=${seed.companyA}`,
        { token: tokSo1, companyId: seed.companyA },
      );
      assert(soCrossLedger.status === 403, `Expected 403 when SO-1 reads SO-2 ledger, got ${soCrossLedger.status}`);

      const soCrossDaily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=ALL&salesOfficerId=${seed.so2.id}`,
        { token: tokSo1, companyId: seed.companyA },
      );
      assert(soCrossDaily.status === 403, `Expected 403 when SO-1 reads SO-2 daily report, got ${soCrossDaily.status}`);

      // 9c. RM-South attempting to query Central Punjab in Area Reports & Daily SO Reconciliation -> strictly scoped to South
      const rmArea = await apiJson(
        'GET',
        `/api/v1/area-reporting/reports/OTHER_DEALERS_LIST?companyId=${seed.companyA}&exportAll=true`,
        { token: tokRmSouth, companyId: seed.companyA },
      );
      assert(rmArea.ok, `RM South area report failed: ${JSON.stringify(rmArea.raw)}`);
      const rmDealers = (rmArea.data.rows || []).map((r) => r.cells?.dealerName || r.cells?.name);
      assert(!rmDealers.includes('Hafiz Traders'), `RM South leaked Central Punjab dealer Hafiz Traders!`);

      const rmDaily = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=ALL`,
        { token: tokRmSouth, companyId: seed.companyA },
      );
      assert(rmDaily.ok, `RM South daily recon failed: ${JSON.stringify(rmDaily.raw)}`);
      const rmOfficers = (rmDaily.data.officers || []).map((o) => o.salesOfficerId);
      assert(!rmOfficers.includes(seed.so3.id), `RM South leaked Central Punjab officer SO-3!`);
      return 'Company B isolated, SO-1 blocked from SO-2 (403), RM-South strictly scoped to South region';
    });

    // =========================================================================
    // SCENARIO 10: Permanent Delete PR Completely From Everywhere
    // =========================================================================
    await runStep('Scenario 10: Permanent Delete PR completely from everywhere (PR, DL, Bank, GL, FT, Recon, Reports) + RBAC', async () => {
      // 10a. Unauthorized Sales Officer & Child Company B user MUST be blocked (403)
      const soDelAttempt = await apiJson('DELETE', `/api/v1/provisional-receipts/${prCaId}`, {
        token: tokSo1,
        companyId: seed.companyA,
        body: { reason: 'Unauthorized SO delete' },
      });
      assert(soDelAttempt.status === 403, `Expected 403 for SO delete PR, got ${soDelAttempt.status}`);

      const childDelAttempt = await apiJson('DELETE', `/api/v1/provisional-receipts/${prCaId}`, {
        token: tokChildB,
        companyId: seed.companyA,
        body: { reason: 'Cross-company delete' },
      });
      assert(childDelAttempt.status === 403, `Expected 403 for Child Company B delete PR, got ${childDelAttempt.status}`);

      // Snapshot balances BEFORE deleting posted Bank PR PR-SC1-CA (PKR 120,000)
      const bankBefore = await prisma.bankAccount.findUnique({ where: { id: seed.bankA.id } });
      const dealerBefore = await prisma.dealer.findUnique({ where: { id: seed.dealerShj.id } });

      // 10b. Admin permanently deletes posted Bank PR PR-SC1-CA
      const delCa = await apiJson('DELETE', `/api/v1/provisional-receipts/${prCaId}`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { reason: 'Entered by mistake — permanent delete test' },
      });
      assert(delCa.ok && delCa.data?.deleted === true, `Permanent delete CA PR failed: ${JSON.stringify(delCa.raw)}`);
      assert(delCa.data.deletedLedgerEntries >= 1, `Expected deletedLedgerEntries >= 1, got ${delCa.data.deletedLedgerEntries}`);
      assert(delCa.data.deletedJournalEntries >= 1, `Expected deletedJournalEntries >= 1, got ${delCa.data.deletedJournalEntries}`);
      assert(delCa.data.deletedFinancialTransactions >= 1, `Expected deletedFinancialTransactions >= 1, got ${delCa.data.deletedFinancialTransactions}`);
      assert(delCa.data.deletedReconciliationEntries >= 1, `Expected deletedReconciliationEntries >= 1, got ${delCa.data.deletedReconciliationEntries}`);

      // Verify zero traces across ALL tables
      const prRowAfter = await prisma.provisionalReceipt.findUnique({ where: { id: prCaId } });
      const dlRowsAfter = await prisma.dealerLedgerEntry.count({ where: { companyId: seed.companyA, voucherNumber: 'PR-SC1-CA' } });
      const ftRowsAfter = await prisma.financialTransaction.count({ where: { companyId: seed.companyA, voucherNumber: 'PR-TX-PR-SC1-CA' } });
      const jeRowsAfter = await prisma.journalEntry.count({ where: { companyId: seed.companyA, referenceNumber: 'PR-SC1-CA' } });
      const reconRowsAfter = await prisma.salesOfficerReconciliationEntry.count({ where: { companyId: seed.companyA, sourceProvisionalReceiptId: prCaId } });
      assert(!prRowAfter && dlRowsAfter === 0 && ftRowsAfter === 0 && jeRowsAfter === 0 && reconRowsAfter === 0,
        `Orphaned records remain! pr=${!!prRowAfter} dl=${dlRowsAfter} ft=${ftRowsAfter} je=${jeRowsAfter} recon=${reconRowsAfter}`);

      // Verify Bank Account balance decremented by 120,000 and Dealer balance increased by 120,000
      const bankAfter = await prisma.bankAccount.findUnique({ where: { id: seed.bankA.id } });
      const dealerAfter = await prisma.dealer.findUnique({ where: { id: seed.dealerShj.id } });
      assert(Math.abs((Number(bankBefore.currentBalance) - 120000) - Number(bankAfter.currentBalance)) < 0.01,
        `Bank balance mismatch: before=${bankBefore.currentBalance}, after=${bankAfter.currentBalance}`);
      assert(Math.abs((Number(dealerBefore.currentBalance) + 120000) - Number(dealerAfter.currentBalance)) < 0.01,
        `Dealer balance mismatch: before=${dealerBefore.currentBalance}, after=${dealerAfter.currentBalance}`);

      // Verify SO-1 Reconciliation daily report recalculated cleanly (120k PR-SC1-CA gone; remaining = 30k PR-SC1-UN + 70k manual PR-AMBIG-99 = 100k)
      const dailyAfterDel = await apiJson(
        'GET',
        `/api/v1/sales-officer-reconciliation/daily-report?companyId=${seed.companyA}&datePreset=TODAY&salesOfficerId=${seed.so1.id}`,
        { token: tokAdminA, companyId: seed.companyA },
      );
      assert(dailyAfterDel.data.grandTotals.approvedPrAmount === 100000, `Expected approvedPrAmount=100000 after deleting 120k CA PR, got ${dailyAfterDel.data.grandTotals.approvedPrAmount}`);
      assert(!(dailyAfterDel.data.officers?.[0]?.entries || []).some((e) => e.prNumber === 'PR-SC1-CA'), 'Deleted PR-SC1-CA still present in SO reconciliation entries!');

      // Verify Area Reports no longer include PR-SC1-CA
      const prListAfter = await apiJson('GET', `/api/v1/area-reporting/reports/COLL_PR_LIST?companyId=${seed.companyA}&exportAll=true`, {
        token: tokAdminA,
        companyId: seed.companyA,
      });
      assert(!(prListAfter.data.rows || []).some((r) => r.cells?.prNumber === 'PR-SC1-CA'), 'Deleted PR still appeared in Area Reports!');

      // 10c. Delete ALREADY-REVERSED PR (mobPrId) -> bank balance unchanged (no double-decrement), all REV-* entries wiped!
      const delMobRev = await apiJson('DELETE', `/api/v1/provisional-receipts/${mobPrId}`, {
        token: tokAdminA,
        companyId: seed.companyA,
        body: { reason: 'Purge reversed test PR' },
      });
      assert(delMobRev.ok && delMobRev.data?.deleted === true, `Permanent delete reversed PR failed: ${JSON.stringify(delMobRev.raw)}`);
      const revDlRemain = await prisma.dealerLedgerEntry.count({
        where: { companyId: seed.companyA, voucherNumber: { in: ['PR-MOB-001', 'REV-PR-MOB-001'] } },
      });
      const revReconRemain = await prisma.salesOfficerReconciliationEntry.count({
        where: { companyId: seed.companyA, sourceProvisionalReceiptId: mobPrId },
      });
      assert(revDlRemain === 0 && revReconRemain === 0, `Reversed PR traces remain: dl=${revDlRemain}, recon=${revReconRemain}`);

      // 10d. Verify deleted PR number PR-SC1-CA can now be cleanly re-used
      const recreate = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokAdminA,
        companyId: seed.companyA,
        body: {
          prNumber: 'PR-SC1-CA',
          receiptDate: todayIso,
          partyDealerId: seed.dealerShj.id,
          receivedFrom: seed.dealerShj.name,
          salesOfficerId: seed.so1.id,
          paymentMethod: 'CASH',
          totalAmount: 10000,
          submittedFrom: 'WEB',
          autoPost: false,
        },
      });
      assert(recreate.ok, `Reusing deleted PR number failed: ${JSON.stringify(recreate.raw)}`);
      return 'Posted Bank PR & Reversed PR wiped across all tables, balances restored accurately, unauthorized deletes blocked (403), PR# reusable';
    });

    console.log(`\n========================================================================`);
    console.log(` ALL ${results.length}/${results.length} E2E ACCEPTANCE CHECKS PASSED!`);
    console.log(`========================================================================\n`);
  } finally {
    if (apiProc && !apiProc.killed) {
      apiProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 600));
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
      console.warn(`  [WARN] Cleanup DB drop failed: ${e.message}`);
    }
    await pgAdmin.$disconnect().catch(() => {});
    fs.rmSync(storageDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('\nE2E SUITE FAILED:', err);
  process.exit(1);
});
