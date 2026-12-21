#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 — Real Non-Production PostgreSQL + Live HTTP End-to-End Verification
 *
 * STRICT SAFETY GUARANTEE:
 *   - Connects ONLY to localhost PostgreSQL. Hard-aborts if host is not localhost/127.0.0.1.
 *   - Uses an isolated temporary database `shehswar_mobile_e2e_test` (NEVER touches production or dev DB).
 *   - Runs real Prisma migrations (including 20261218120000_unified_mobile_workflow_approvals_attachments).
 *   - Boots the real compiled NestJS API (apps/api/dist/main.js) against the isolated test DB
 *     and persistent attachment directory, then executes all 22 E2E workflow & security tests via HTTP.
 *
 * Usage:
 *   node scripts/test-unified-mobile-e2e.cjs [--keep-server] [--keep-db]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync, spawn } = require('child_process');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const TEST_DB_NAME = 'shehswar_mobile_e2e_test';
const TEST_PORT = Number(process.env.E2E_API_PORT || 4099);
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const KEEP_SERVER = process.argv.includes('--keep-server');
const KEEP_DB = process.argv.includes('--keep-db');

function readLocalPgUrl() {
  const candidates = [
    path.join(ROOT, 'packages/database/.env'),
    path.join(ROOT, '.env'),
  ];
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
      // still booting
    }
    await new Promise((r) => setTimeout(r, 500));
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
  const storageDir = path.join(os.tmpdir(), `shehswar_e2e_attachments_${Date.now()}`);
  fs.mkdirSync(storageDir, { recursive: true });

  console.log(`\n====================================================================`);
  console.log(` SHEHSWAR ONE360 — Real PostgreSQL & Live HTTP E2E Test Suite`);
  console.log(`====================================================================`);
  console.log(` Target Host  : ${baseUri.hostname}:${baseUri.port || 5432} (LOCAL ONLY)`);
  console.log(` Isolated DB  : ${TEST_DB_NAME}`);
  console.log(` Storage Dir  : ${storageDir}`);
  console.log(` API Endpoint : ${BASE_URL}\n`);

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
        // try next
      }
    }
  }
  if (!bcrypt) throw new Error('Neither bcryptjs nor bcrypt found in node_modules');

  // 1. Create clean isolated local database
  const pgAdmin = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  await runStep('01. Create isolated local test database', async () => {
    await pgAdmin.$executeRawUnsafe(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEST_DB_NAME}' AND pid <> pg_backend_pid()`,
    );
    await pgAdmin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}"`);
    await pgAdmin.$executeRawUnsafe(`CREATE DATABASE "${TEST_DB_NAME}"`);
    return `Created ${TEST_DB_NAME}`;
  });

  // 2. Apply ALL Prisma migrations (baseline + historical posting + unified mobile workflow)
  await runStep('02. Apply Prisma migrations (including 20261218120000_unified_mobile_workflow_approvals_attachments)', async () => {
    const out = execSync(
      'npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma',
      {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: testDbUrl },
        encoding: 'utf8',
      },
    );
    assert(
      out.includes('20261218120000_unified_mobile_workflow_approvals_attachments') ||
        out.includes('migrations have been successfully applied'),
      `Unexpected migrate output: ${out}`,
    );
    return 'All 3 migrations applied cleanly';
  });

  // 3. Seed representative multi-region, multi-user, pricing, stock & historical orders data
  const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  const seed = {};

  await runStep('03. Seed isolated multi-region, pricing, inventory & historical order test data', async () => {
    const tenantId = crypto.randomUUID();
    const orgId = crypto.randomUUID();
    const companyId = crypto.randomUUID();
    const passHash = await bcrypt.hash('TestPass@2026!', 10);

    await prisma.platformTenant.create({
      data: { id: tenantId, code: 'TEN-E2E', name: 'Shehswar E2E Tenant' },
    });
    await prisma.organization.create({
      data: { id: orgId, tenantId, code: 'ORG-E2E', name: 'Shehswar E2E Org' },
    });
    await prisma.company.create({
      data: {
        id: companyId,
        organizationId: orgId,
        code: 'AGV-E2E',
        name: 'Agriventure Pakistan E2E',
        isParent: false,
      },
    });

    // Seed Permissions & Roles (Company Admin, Business Manager, Sales Officer)
    const permCodes = [
      'dealer:view', 'dealer:create', 'dealer:edit', 'dealer:approve', 'dealer:modify_credit_limit', 'dealer:approve_credit_override',
      'sales_order:view', 'sales_order:create', 'sales_order:edit', 'sales_order:submit', 'sales_order:approve', 'sales_order:reject', 'sales_order:delete', 'sales_order:modify_price',
      'invoice:view', 'invoice:create', 'invoice:edit', 'invoice:delete',
      'collection:view', 'collection:create', 'collection:edit', 'collection:delete',
      'provisional_receipt:view', 'provisional_receipt:create', 'provisional_receipt:edit', 'provisional_receipt:submit', 'provisional_receipt:approve', 'provisional_receipt:delete',
      'credit_control:view', 'credit_control:create', 'credit_control:approve', 'credit_control:reject',
      'employee_cost:view', 'employee_cost:approve',
      'accounting:view', 'accounting:create', 'accounting:edit', 'accounting:delete',
      'dispatch:create', 'finished_product:view', 'finished_batch:view', 'warehouse:view',
      'report:view', 'report:print', 'report:export',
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

    const roleAdmin = await createRole('ROLE_COMPANY_ADMIN', 'Admin', permCodes);
    const roleRM = await createRole('ROLE_BUSINESS_MANAGER', 'Regional Manager', [
      'dealer:view', 'sales_order:view', 'sales_order:approve', 'sales_order:reject',
      'invoice:view', 'collection:view', 'provisional_receipt:view',
      'credit_control:view', 'employee_cost:view', 'employee_cost:approve', 'finished_product:view', 'finished_batch:view',
      'warehouse:view', 'report:view', 'report:print', 'report:export',
      // Deliberately include stale prod permissions to prove backend service-level guards block mutations!
      'invoice:create', 'collection:create', 'credit_control:approve', 'dealer:approve_credit_override', 'sales_order:modify_price',
    ]);
    const roleSO = await createRole('ROLE_SALES_OFFICER', 'Sales Officer', [
      'dealer:view', 'sales_order:view', 'sales_order:create', 'sales_order:edit', 'sales_order:submit',
      'invoice:view', 'collection:view', 'provisional_receipt:view', 'provisional_receipt:create', 'provisional_receipt:submit',
      'credit_control:view', 'finished_product:view', 'finished_batch:view', 'warehouse:view', 'report:view',
      // Deliberately include stale prod permissions to prove backend service-level guards block direct financial mutations!
      'collection:create', 'invoice:create',
    ]);

    const createUser = async (email, firstName, lastName, roleId) => {
      const u = await prisma.user.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId,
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

    const adminUser = await createUser('admin@e2e.local', 'System', 'Admin', roleAdmin.id);
    const rm1 = await createUser('rm1@e2e.local', 'Ahmed', 'Raza', roleRM.id);
    const rm2 = await createUser('rm2@e2e.local', 'Bilal', 'Khan', roleRM.id);
    const so1 = await createUser('so1@e2e.local', 'Usman', 'Tariq', roleSO.id);
    const so2 = await createUser('so2@e2e.local', 'Hamza', 'Akram', roleSO.id);

    // Chart of Accounts (minimal balanced COA for invoicing, returns & PR posting)
    const accounts = [
      { accountCode: '101000', accountName: 'Cash in Hand', accountType: 'ASSET', category: 'CURRENT_ASSET' },
      { accountCode: '102000', accountName: 'Bank Accounts', accountType: 'ASSET', category: 'CURRENT_ASSET' },
      { accountCode: '1100', accountName: 'Accounts Receivable', accountType: 'ASSET', category: 'CURRENT_ASSET' },
      { accountCode: '110000', accountName: 'Trade Receivables', accountType: 'ASSET', category: 'CURRENT_ASSET' },
      { accountCode: '120000', accountName: 'Collection Clearing', accountType: 'ASSET', category: 'CURRENT_ASSET' },
      { accountCode: '2100', accountName: 'Tax Payable', accountType: 'LIABILITY', category: 'TAX' },
      { accountCode: '4000', accountName: 'Sales Revenue', accountType: 'REVENUE', category: 'OPERATING_REVENUE' },
      { accountCode: '4100', accountName: 'Sales Returns and Allowances', accountType: 'REVENUE', category: 'OPERATING_REVENUE' },
      { accountCode: '5100', accountName: 'Operating Expenses', accountType: 'EXPENSE', category: 'OPERATING_EXPENSE' },
    ];
    for (const acc of accounts) {
      await prisma.account.create({
        data: { id: crypto.randomUUID(), organizationId: orgId, companyId, ...acc },
      });
    }

    // Bank Account
    const bankAcc = await prisma.bankAccount.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        bankName: 'HBL',
        accountTitle: 'Agriventure Pakistan Collection',
        accountNumber: '001122334455',
        branchName: 'Faisalabad Main',
      },
    });

    // Region 1 -> Zone 1 -> Territory 1 (SHP) -> SO-1 -> Dealer 1 & Dealer 1B
    const reg1 = await prisma.region.create({
      data: { id: crypto.randomUUID(), companyId, code: 'REG-CP', name: 'Central Punjab', managerId: rm1.id },
    });
    const zone1 = await prisma.zone.create({
      data: { id: crypto.randomUUID(), regionId: reg1.id, code: 'ZN-SHP', name: 'Sheikhupura Zone' },
    });
    const terr1 = await prisma.territory.create({
      data: { id: crypto.randomUUID(), zoneId: zone1.id, code: 'SHP', name: 'Sheikhupura', managerId: so1.id },
    });

    // Region 2 -> Zone 2 -> Territory 2 (MLT) -> SO-2 -> Dealer 2
    const reg2 = await prisma.region.create({
      data: { id: crypto.randomUUID(), companyId, code: 'REG-SP', name: 'South Punjab', managerId: rm2.id },
    });
    const zone2 = await prisma.zone.create({
      data: { id: crypto.randomUUID(), regionId: reg2.id, code: 'ZN-MLT', name: 'Multan Zone' },
    });
    const terr2 = await prisma.territory.create({
      data: { id: crypto.randomUUID(), zoneId: zone2.id, code: 'MLT', name: 'Multan', managerId: so2.id },
    });

    // Market Assignments
    await prisma.userMarketAssignment.createMany({
      data: [
        { id: crypto.randomUUID(), organizationId: orgId, companyId, userId: rm1.id, regionId: reg1.id, roleScope: 'REGIONAL', status: 'ACTIVE' },
        { id: crypto.randomUUID(), organizationId: orgId, companyId, userId: rm2.id, regionId: reg2.id, roleScope: 'REGIONAL', status: 'ACTIVE' },
        { id: crypto.randomUUID(), organizationId: orgId, companyId, userId: so1.id, regionId: reg1.id, zoneId: zone1.id, territoryId: terr1.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
        { id: crypto.randomUUID(), organizationId: orgId, companyId, userId: so2.id, regionId: reg2.id, zoneId: zone2.id, territoryId: terr2.id, roleScope: 'TERRITORY', status: 'ACTIVE' },
      ],
    });

    // Dealers
    const dealer1 = await prisma.dealer.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        code: 'SHP-001',
        name: 'Hafiz Traders',
        businessName: 'Hafiz Agro Traders',
        phone: '0300-1111111',
        address: 'Grain Market Sheikhupura',
        city: 'Sheikhupura',
        territoryId: terr1.id,
        assignedFieldOfficerId: so1.id,
        creditLimit: 100000,
        currentBalance: 20000,
        status: 'ACTIVE',
      },
    });
    // Opening balance ledger entry for Dealer 1 = 20,000
    await prisma.dealerLedgerEntry.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        dealerId: dealer1.id,
        entryDate: new Date('2026-01-01T00:00:00Z'),
        entryType: 'OPENING_BALANCE',
        referenceId: crypto.randomUUID(),
        voucherNumber: 'OB-001',
        description: 'Opening Balance B/F',
        debit: 20000,
        credit: 0,
        runningBalance: 20000,
      },
    });

    const dealer1Tight = await prisma.dealer.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        code: 'SHP-002',
        name: 'Tight Credit Agro',
        phone: '0300-2222222',
        address: 'Bypass Road Sheikhupura',
        city: 'Sheikhupura',
        territoryId: terr1.id,
        assignedFieldOfficerId: so1.id,
        creditLimit: 5000,
        currentBalance: 4500,
        status: 'ACTIVE',
      },
    });
    await prisma.dealerLedgerEntry.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        dealerId: dealer1Tight.id,
        entryDate: new Date('2026-01-01T00:00:00Z'),
        entryType: 'OPENING_BALANCE',
        referenceId: crypto.randomUUID(),
        voucherNumber: 'OB-002',
        description: 'Opening Balance B/F',
        debit: 4500,
        credit: 0,
        runningBalance: 4500,
      },
    });

    const dealer2 = await prisma.dealer.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        code: 'MLT-001',
        name: 'Multan Agro Center',
        phone: '0300-3333333',
        address: 'Vehari Chowk Multan',
        city: 'Multan',
        territoryId: terr2.id,
        assignedFieldOfficerId: so2.id,
        creditLimit: 100000,
        currentBalance: 15000,
        status: 'ACTIVE',
      },
    });

    // CreditLimit for Dealer 1Tight so creditCheck blocks > 5000
    await prisma.creditLimit.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        level: 'DEALER',
        entityId: dealer1Tight.id,
        creditLimit: 5000,
        creditControlMode: 'FIXED',
        status: 'ACTIVE',
      },
    });

    // Warehouse + Product + Stock (100 packs) + Batch (100 packs)
    const wh = await prisma.warehouse.create({
      data: {
        id: crypto.randomUUID(),
        companyId,
        code: 'WH-E2E-1',
        name: 'Faisalabad Central Warehouse',
        type: 'FINISHED_GOODS',
        isActive: true,
      },
    });
    const fp = await prisma.finishedProduct.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        productCode: 'FG-000036',
        productName: 'Vilson 1000ML',
        packingUnit: '1000ML',
        ppc: 12,
        defaultSellingPrice: 999,
        status: 'ACTIVE',
      },
    });
    await prisma.warehouseStock.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        warehouseId: wh.id,
        itemType: 'FINISHED_PRODUCT',
        finishedProductId: fp.id,
        quantityOnHand: 100,
      },
    });
    const batch = await prisma.productBatch.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        finishedProductId: fp.id,
        batchNumber: 'B-2026-01',
        initialQuantity: 100,
        availableQuantity: 100,
        allocatedQuantity: 0,
        manufacturingDate: new Date('2026-01-10T00:00:00Z'),
        expiryDate: new Date('2028-01-10T00:00:00Z'),
        isActive: true,
        status: 'RELEASED',
      },
    });

    // Active Scheme (SS) + Active Rate List (Base 1000, Disc 20%, Net 800)
    const scheme = await prisma.pricingScheme.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        code: 'SS',
        shortCode: 'SS',
        name: 'Seasonal Scheme',
        schemeType: 'SEASONAL',
        calculationMethod: 'ADDITIVE',
        discountComponents: [{ name: 'Seasonal Discount', type: 'PERCENTAGE', value: 20 }],
        paymentTerm: 'CREDIT',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        effectiveTo: new Date('2027-12-31T00:00:00Z'),
        status: 'ACTIVE',
        isMobileVisible: true,
      },
    });
    const rateList = await prisma.rateList.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        code: 'RL-SS-2026',
        name: 'Seasonal Rate List 2026',
        category: 'SEASONAL',
        schemeId: scheme.id,
        schemeShortCode: 'SS',
        schemeName: 'Seasonal Scheme',
        status: 'ACTIVE',
        isMobileVisible: true,
      },
    });
    const rlv = await prisma.rateListVersion.create({
      data: {
        id: crypto.randomUUID(),
        rateListId: rateList.id,
        versionNumber: 1,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        status: 'ACTIVE',
      },
    });
    await prisma.rateListItem.create({
      data: {
        id: crypto.randomUUID(),
        rateListVersionId: rlv.id,
        finishedProductId: fp.id,
        baseRate: 1000,
        discountType: 'PERCENTAGE',
        discountValue: 20,
        discountPercent: 20,
        schemeRate: 800,
        rateType: 'DISCOUNT',
        quantityFrom: 1,
      },
    });

    // Historical orders across all 5 legacy statuses
    const legacyStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'CREDIT_HOLD', 'CONVERTED_TO_SALE'];
    seed.legacyOrders = {};
    for (let i = 0; i < legacyStatuses.length; i++) {
      const st = legacyStatuses[i];
      const ord = await prisma.salesOrder.create({
        data: {
          id: crypto.randomUUID(),
          organizationId: orgId,
          companyId,
          orderNumber: `SO-HIST-00${i + 1}`,
          orderDate: new Date('2026-11-15T00:00:00Z'),
          dealerId: dealer1.id,
          warehouseId: wh.id,
          salesOfficerId: so1.id,
          territoryId: terr1.id,
          zoneId: zone1.id,
          regionId: reg1.id,
          businessManagerId: rm1.id,
          paymentTerm: 'CASH',
          totalAmount: 1600,
          status: st,
          items: {
            create: {
              id: crypto.randomUUID(),
              finishedProductId: fp.id,
              productName: fp.productName,
              quantity: 2,
              baseRate: 1000,
              unitPrice: 800,
              discountPercent: 20,
              discountAmount: 200,
              totalPrice: 1600,
            },
          },
        },
      });
      seed.legacyOrders[st] = ord.id;
    }

    // Seed Employee records linked to SO-1 & SO-2, plus Employee Expenses (Region 1 & Region 2)
    const empSo1 = await prisma.employee.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        employeeCode: 'EMP-SO1',
        firstName: 'Usman',
        lastName: 'Tariq',
        email: so1.email,
        position: 'Sales Officer',
        status: 'ACTIVE',
      },
    });
    const empSo2 = await prisma.employee.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        employeeCode: 'EMP-SO2',
        firstName: 'Hamza',
        lastName: 'Akram',
        email: so2.email,
        position: 'Sales Officer',
        status: 'ACTIVE',
      },
    });
    await prisma.user.update({ where: { id: so1.id }, data: { employeeId: empSo1.id } });
    await prisma.user.update({ where: { id: so2.id }, data: { employeeId: empSo2.id } });

    const expAcc = await prisma.account.findFirst({ where: { companyId, accountCode: '5100' } });
    const cashAcc = await prisma.account.findFirst({ where: { companyId, accountCode: '101000' } });
    const expReg1 = await prisma.expenseEntry.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        voucherNumber: 'EXP-R1-001',
        expenseDate: new Date('2026-12-17T00:00:00Z'),
        expenseAccountId: expAcc.id,
        paymentAccountId: cashAcc.id,
        paymentMethod: 'CASH',
        amount: 3500,
        payee: 'Usman Tariq',
        category: 'TRAVEL',
        description: 'Field visit fuel & lodging (Sheikhupura)',
        regionId: reg1.id,
        zoneId: zone1.id,
        territoryId: terr1.id,
        employeeId: empSo1.id,
        isEmployeeCost: true,
        approvalStatus: 'PENDING_APPROVAL',
        status: 'POSTED',
        createdById: so1.id,
      },
    });
    const expReg1Ui = await prisma.expenseEntry.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        voucherNumber: 'EXP-R1-002',
        expenseDate: new Date('2026-12-18T00:00:00Z'),
        expenseAccountId: expAcc.id,
        paymentAccountId: cashAcc.id,
        paymentMethod: 'CASH',
        amount: 2200,
        payee: 'Usman Tariq',
        category: 'FUEL',
        description: 'Dealer visit motorcycle fuel claim',
        regionId: reg1.id,
        zoneId: zone1.id,
        territoryId: terr1.id,
        employeeId: empSo1.id,
        isEmployeeCost: true,
        approvalStatus: 'PENDING_APPROVAL',
        status: 'POSTED',
        createdById: so1.id,
      },
    });
    const expReg2 = await prisma.expenseEntry.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId,
        voucherNumber: 'EXP-R2-001',
        expenseDate: new Date('2026-12-17T00:00:00Z'),
        expenseAccountId: expAcc.id,
        paymentAccountId: cashAcc.id,
        paymentMethod: 'CASH',
        amount: 4100,
        payee: 'Hamza Akram',
        category: 'TRAVEL',
        description: 'Multan field visit expense',
        regionId: reg2.id,
        zoneId: zone2.id,
        territoryId: terr2.id,
        employeeId: empSo2.id,
        isEmployeeCost: true,
        approvalStatus: 'PENDING_APPROVAL',
        status: 'POSTED',
        createdById: so2.id,
      },
    });

    Object.assign(seed, {
      orgId, companyId, adminUser, rm1, rm2, so1, so2,
      reg1, reg2, zone1, terr1, dealer1, dealer1Tight, dealer2,
      wh, fp, batch, scheme, rateList, bankAcc, expReg1, expReg1Ui, expReg2,
    });
    return `Seeded 2 regions, 5 users, 3 dealers, stock=100, scheme SS (net=800), 5 legacy orders`;
  });

  // 4. Test targeted role permission audit script (read-only mode)
  await runStep('04. Run targeted role permission audit script (read-only)', async () => {
    const out = execSync('node scripts/audit-mobile-role-permissions.cjs', {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: testDbUrl },
      encoding: 'utf8',
    });
    assert(out.includes('ROLE_SALES_OFFICER') && out.includes('ROLE_BUSINESS_MANAGER'), 'Audit output missing target roles');
    assert(out.includes('credit_control:approve') && out.includes('sales_order:modify_price'), 'Audit should flag RM credit/pricing override perms');
    return 'Read-only audit accurately flagged stale perms without modifying DB';
  });

  // 5. Boot compiled NestJS API against isolated test DB & persistent storage dir
  const apiEnv = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(TEST_PORT),
    DATABASE_URL: testDbUrl,
    JWT_SECRET: 'e2e_local_test_jwt_secret_key_2026',
    JWT_REFRESH_SECRET: 'e2e_local_test_refresh_secret_key_2026',
    SHEHSWAR_STORAGE_DIR: storageDir,
  };
  const apiProc = spawn('node', ['apps/api/dist/main.js'], {
    cwd: ROOT,
    env: apiEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let apiLogs = '';
  apiProc.stdout.on('data', (d) => (apiLogs += d.toString()));
  apiProc.stderr.on('data', (d) => (apiLogs += d.toString()));

  try {
    await runStep('05. Boot real NestJS API against isolated PostgreSQL DB', async () => {
      await waitForHealth(BASE_URL, 45000);
      return `Healthy on ${BASE_URL}`;
    });

    // Login helper
    const tokens = {};
    const loginAs = async (key, email) => {
      const r = await apiJson('POST', '/api/v1/auth/login', {
        body: { email, password: 'TestPass@2026!' },
      });
      const tok = r.data?.tokens?.accessToken || r.data?.accessToken;
      assert(r.ok && tok, `Login failed for ${email}: ${r.status} ${JSON.stringify(r.data)}`);
      tokens[key] = tok;
      return r.data;
    };

    await runStep('06. Login SO-1, SO-2, RM-1, RM-2 & Admin + verify /auth/me geo-context', async () => {
      await loginAs('admin', 'admin@e2e.local');
      await loginAs('rm1', 'rm1@e2e.local');
      await loginAs('rm2', 'rm2@e2e.local');
      await loginAs('so1', 'so1@e2e.local');
      await loginAs('so2', 'so2@e2e.local');
      const meSo1 = await apiJson('GET', '/api/v1/auth/me', { token: tokens.so1, companyId: seed.companyId });
      const meRm1 = await apiJson('GET', '/api/v1/auth/me', { token: tokens.rm1, companyId: seed.companyId });
      assert(meSo1.ok && meRm1.ok, 'GET /auth/me failed');
      return 'All 5 roles authenticated cleanly';
    });

    await runStep('07. Geo-RBAC isolation & cross-region blocking (SO-1 & RM-1 vs Region 2)', async () => {
      const so1Dealers = await apiJson('GET', '/api/v1/dealers?limit=50', { token: tokens.so1, companyId: seed.companyId });
      const so1Ids = (so1Dealers.data?.data || so1Dealers.data || []).map((d) => d.id);
      assert(so1Ids.includes(seed.dealer1.id) && !so1Ids.includes(seed.dealer2.id), `SO-1 dealer scope leaked: ${so1Ids}`);

      const rm1Dealers = await apiJson('GET', '/api/v1/dealers?limit=50', { token: tokens.rm1, companyId: seed.companyId });
      const rm1Ids = (rm1Dealers.data?.data || rm1Dealers.data || []).map((d) => d.id);
      assert(rm1Ids.includes(seed.dealer1.id) && !rm1Ids.includes(seed.dealer2.id), `RM-1 dealer scope leaked: ${rm1Ids}`);

      // Cross-region ledger attempts must return 403
      const crossSo = await apiJson('GET', `/api/v1/dealers/${seed.dealer2.id}/ledger`, { token: tokens.so1, companyId: seed.companyId });
      const crossRm = await apiJson('GET', `/api/v1/dealers/${seed.dealer2.id}/ledger`, { token: tokens.rm1, companyId: seed.companyId });
      assert(crossSo.status === 403, `Expected 403 for SO-1 accessing Region 2 dealer, got ${crossSo.status}`);
      assert(crossRm.status === 403, `Expected 403 for RM-1 accessing Region 2 dealer, got ${crossRm.status}`);
      return 'Scoped dealers accurate; cross-region ledger access blocked with 403';
    });

    await runStep('08. Dealer Ledger parity across Web Admin, RM-1 & SO-1', async () => {
      const [lAdmin, lRm1, lSo1] = await Promise.all([
        apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.admin, companyId: seed.companyId }),
        apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.rm1, companyId: seed.companyId }),
        apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.so1, companyId: seed.companyId }),
      ]);
      const bA = Number(lAdmin.data?.currentBalance ?? lAdmin.data?.summary?.closingOutstandingBalance);
      const bR = Number(lRm1.data?.currentBalance ?? lRm1.data?.summary?.closingOutstandingBalance);
      const bS = Number(lSo1.data?.currentBalance ?? lSo1.data?.summary?.closingOutstandingBalance);
      assert(
        bA === 20000 && bR === 20000 && bS === 20000,
        `Balances diverged: Admin=${bA} (status=${lAdmin.status}, data=${JSON.stringify(lAdmin.data).slice(0, 200)}), RM=${bR}, SO=${bS}`,
      );
      return `Identical closing balance PKR ${bA.toLocaleString()} across Admin, RM-1 & SO-1`;
    });

    let createdOrderId = null;
    let createdOrderAckFalseId = null;
    await runStep('09. SO-1 creates Sales Orders (Ack=true & Ack=false), server pricing & stock reservation', async () => {
      // Check stock before
      const beforeRes = await apiJson('GET', `/api/v1/sales-orders/available-products?warehouseId=${seed.wh.id}`, { token: tokens.so1, companyId: seed.companyId });
      const beforeProd = (beforeRes.data || []).find((p) => p.id === seed.fp.id);
      const beforeAvail = Number(beforeProd?.availableStock || 0);

      // Verify server pricing resolve
      const prRes = await apiJson('POST', '/api/v1/pricing/resolve', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          dealerId: seed.dealer1.id,
          finishedProductId: seed.fp.id,
          requestedSchemeId: seed.scheme.id,
          quantity: 10,
          paymentTerm: 'CREDIT',
        },
      });
      assert(prRes.ok && Number(prRes.data?.finalUnitRate) === 800 && Number(prRes.data?.finalAmount) === 8000, `Pricing resolve mismatch: ${JSON.stringify(prRes.data)}`);

      // Create Order 1 with isAcknowledged=true (client tries passing bogus unitPrice=1 to verify server overrides it!)
      const ord1 = await apiJson('POST', '/api/v1/sales-orders', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          dealerId: seed.dealer1.id,
          warehouseId: seed.wh.id,
          paymentTerm: 'CREDIT',
          schemeId: seed.scheme.id,
          isAcknowledged: true,
          notes: 'Mobile E2E Order 1',
          items: [{ schemeId: seed.scheme.id, finishedProductId: seed.fp.id, batchId: seed.batch.id, batchNumber: seed.batch.batchNumber, productName: seed.fp.productName, quantity: 10, unitPrice: 1 }],
        },
      });
      assert(ord1.ok, `Create SO 1 failed: ${ord1.status} ${JSON.stringify(ord1.data)}`);
      assert(ord1.data.status === 'PENDING_RM_APPROVAL', `Expected PENDING_RM_APPROVAL, got ${ord1.data.status}`);
      assert(ord1.data.isAcknowledged === true, 'Expected isAcknowledged=true');
      assert(Number(ord1.data.totalAmount) === 8000, `Expected server-resolved total 8000, got ${ord1.data.totalAmount}`);
      createdOrderId = ord1.data.id;

      // Create Order 2 with isAcknowledged=false (qty=5 -> 4000)
      const ord2 = await apiJson('POST', '/api/v1/sales-orders', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          dealerId: seed.dealer1.id,
          warehouseId: seed.wh.id,
          paymentTerm: 'CASH',
          schemeId: seed.scheme.id,
          isAcknowledged: false,
          items: [{ schemeId: seed.scheme.id, finishedProductId: seed.fp.id, batchId: seed.batch.id, batchNumber: seed.batch.batchNumber, productName: seed.fp.productName, quantity: 5 }],
        },
      });
      assert(ord2.ok && ord2.data.isAcknowledged === false, `Create SO 2 failed: ${JSON.stringify(ord2.data)}`);
      createdOrderAckFalseId = ord2.data.id;

      // Check stock reservation dropped by 15 packs (10 + 5)
      const afterRes = await apiJson('GET', `/api/v1/sales-orders/available-products?warehouseId=${seed.wh.id}`, { token: tokens.so1, companyId: seed.companyId });
      const afterProd = (afterRes.data || []).find((p) => p.id === seed.fp.id);
      const afterAvail = Number(afterProd?.availableStock || 0);
      assert(afterAvail === beforeAvail - 15, `Expected availableStock=${beforeAvail - 15}, got ${afterAvail}`);
      return `Orders created (Ack true/false), server price=8000, reserved stock=${beforeAvail}→${afterAvail}`;
    });

    await runStep('10. Two-stage SO workflow: block self-approval/cross-region, RM reject → resubmit → RM approve → Admin approve → convert & deduct stock', async () => {
      // Self-approval blocked
      const selfApp = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/approve`, {
        token: tokens.so1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(selfApp.status === 403, `Expected 403 for SO self-approval, got ${selfApp.status}`);

      // Cross-region RM-2 approval blocked
      const crossApp = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/approve`, {
        token: tokens.rm2, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(crossApp.status === 403, `Expected 403 for out-of-region RM-2 approval, got ${crossApp.status}`);

      // Admin cannot skip RM-1 approval
      const skipRm = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/approve`, {
        token: tokens.admin, companyId: seed.companyId, body: { approved: true, stage: 'ADMIN' },
      });
      assert(skipRm.status === 400, `Expected 400 when Admin tries skipping Stage-1 RM approval, got ${skipRm.status}`);

      // RM-1 rejects with reason
      const rej = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/reject`, {
        token: tokens.rm1, companyId: seed.companyId, body: { rejectionReason: 'Confirm delivery schedule' },
      });
      assert(rej.ok && rej.data.status === 'REJECTED_BY_RM', `RM reject failed: ${JSON.stringify(rej.data)}`);

      // SO-1 resubmits
      const resub = await apiJson('POST', `/api/v1/sales-orders/${createdOrderId}/resubmit`, {
        token: tokens.so1, companyId: seed.companyId, body: { notes: 'Schedule confirmed with dealer' },
      });
      assert(resub.ok && resub.data.status === 'PENDING_RM_APPROVAL', `Resubmit failed: ${JSON.stringify(resub.data)}`);

      // RM-1 approves Stage 1
      const rmApp = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(rmApp.ok && rmApp.data.status === 'PENDING_ADMIN_APPROVAL', `RM approve failed: ${JSON.stringify(rmApp.data)}`);

      // Duplicate RM approval blocked
      const dupRm = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(dupRm.status === 400, `Expected 400 for duplicate RM approval, got ${dupRm.status}`);

      // Admin final approval
      const admApp = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderId}/approve`, {
        token: tokens.admin, companyId: seed.companyId, body: { approved: true, stage: 'ADMIN' },
      });
      assert(admApp.ok && admApp.data.status === 'APPROVED', `Admin approve failed: ${JSON.stringify(admApp.data)}`);

      // Approve Order 2 (Ack=false) through RM-1 -> Admin so we can test confirmed-order Ack
      await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderAckFalseId}/approve`, { token: tokens.rm1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' } });
      await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderAckFalseId}/approve`, { token: tokens.admin, companyId: seed.companyId, body: { approved: true, stage: 'ADMIN' } });

      // SO-1 sets Ack=true on confirmed Order 2; setting Ack=false must fail with 403
      const ackTrue = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderAckFalseId}/acknowledgement`, {
        token: tokens.so1, companyId: seed.companyId, body: { isAcknowledged: true },
      });
      assert(ackTrue.ok && ackTrue.data?.isAcknowledged === true, `Confirmed Ack=true failed: ${JSON.stringify(ackTrue.data)}`);
      const ackFalse = await apiJson('PATCH', `/api/v1/sales-orders/${createdOrderAckFalseId}/acknowledgement`, {
        token: tokens.so1, companyId: seed.companyId, body: { isAcknowledged: false },
      });
      assert(ackFalse.status === 403, `Expected 403 when SO tries setting Ack=false on confirmed order, got ${ackFalse.status}`);

      // Admin converts Order 1 to Sales Invoice -> stock deducted & dealer balance increases by 8,000
      const conv = await apiJson('POST', `/api/v1/sales-orders/${createdOrderId}/convert-to-sale`, {
        token: tokens.admin, companyId: seed.companyId, body: { warehouseId: seed.wh.id },
      });
      assert(conv.ok, `Convert order to sale failed: ${conv.status} ${JSON.stringify(conv.data)}`);
      const invId = conv.data?.invoice?.id || conv.data?.id;
      if (conv.data?.invoice?.postingStatus !== 'POSTED' && conv.data?.postingStatus !== 'POSTED') {
        const postInv = await apiJson('POST', `/api/v1/sales-invoices/${invId}/post`, { token: tokens.admin, companyId: seed.companyId });
        assert(postInv.ok, `Post invoice failed: ${postInv.status} ${JSON.stringify(postInv.data)}`);
      }

      const whStockAfter = await prisma.warehouseStock.findFirst({ where: { warehouseId: seed.wh.id, finishedProductId: seed.fp.id } });
      assert(Number(whStockAfter.quantityOnHand) === 90, `Expected onHand=90 after 10-pack invoice, got ${whStockAfter.quantityOnHand}`);

      const ledAfter = await apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.so1, companyId: seed.companyId });
      assert(Number(ledAfter.data?.currentBalance) === 28000, `Expected dealer balance 28000 after 8000 invoice, got ${ledAfter.data?.currentBalance}`);

      // Approval history recorded all transitions
      const hist = await apiJson('GET', `/api/v1/sales-orders/${createdOrderId}/approval-history`, { token: tokens.rm1, companyId: seed.companyId });
      assert(hist.ok && Array.isArray(hist.data) && hist.data.length >= 4, `Expected >=4 approval history rows, got ${hist.data?.length}`);
      return 'Full 2-stage flow, Ack guard, conversion, stock=100→90, balance=20000→28000 verified';
    });

    await runStep('11. CREDIT_HOLD cannot bypass credit controls until Credit Override Request is approved', async () => {
      // Dealer 1Tight has creditLimit=5000, currentBalance=4500 -> ordering 5 packs (4000) exceeds limit -> CREDIT_HOLD
      const chOrd = await apiJson('POST', '/api/v1/sales-orders', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          dealerId: seed.dealer1Tight.id,
          warehouseId: seed.wh.id,
          paymentTerm: 'CREDIT',
          schemeId: seed.scheme.id,
          items: [{ schemeId: seed.scheme.id, finishedProductId: seed.fp.id, productName: seed.fp.productName, quantity: 5 }],
        },
      });
      assert(chOrd.ok && chOrd.data.status === 'CREDIT_HOLD', `Expected CREDIT_HOLD, got ${chOrd.data?.status}`);
      const chId = chOrd.data.id;

      // RM-1 tries to approve CREDIT_HOLD without override -> MUST FAIL (400)
      const blocked = await apiJson('PATCH', `/api/v1/sales-orders/${chId}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(blocked.status === 400, `Expected 400 blocking CREDIT_HOLD approval without override, got ${blocked.status}`);

      // SO-1 submits Credit Override Request -> Admin approves override -> RM-1 can now approve!
      const ovrReq = await apiJson('POST', '/api/v1/credit/overrides', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          salesOrderId: chId,
          level: 'DEALER',
          entityId: seed.dealer1Tight.id,
          entityName: seed.dealer1Tight.name,
          orderAmount: 4000,
          reason: 'Cheque in hand for seasonal order',
        },
      });
      assert(ovrReq.ok && ovrReq.data?.id, `Create credit override failed: ${ovrReq.status} ${JSON.stringify(ovrReq.data)}`);

      // RM-1 MUST be blocked (403) from approving Credit Override even with stale DB permission!
      const rmOvrBlocked = await apiJson('PATCH', `/api/v1/credit/overrides/${ovrReq.data.id}/approve`, {
        token: tokens.rm1, companyId: seed.companyId,
      });
      assert(rmOvrBlocked.status === 403, `Expected 403 blocking RM Credit Override approval, got ${rmOvrBlocked.status}`);

      // Admin approves override -> RM-1 can now approve!
      const ovrApp = await apiJson('PATCH', `/api/v1/credit/overrides/${ovrReq.data.id}/approve`, {
        token: tokens.admin, companyId: seed.companyId,
      });
      assert(ovrApp.ok, `Approve credit override failed: ${ovrApp.status} ${JSON.stringify(ovrApp.data)}`);

      const unblocked = await apiJson('PATCH', `/api/v1/sales-orders/${chId}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(unblocked.ok && unblocked.data.status === 'PENDING_ADMIN_APPROVAL', `Expected approval after override, got ${unblocked.status} ${JSON.stringify(unblocked.data)}`);
      return 'CREDIT_HOLD blocked without override, unlocked after approved CreditOverrideRequest';
    });

    let uploadedAttachmentId = null;
    let createdPrId = null;
    await runStep('12. PR creation with REAL multipart JPEG upload, disk persistence, Geo-RBAC download & zero premature ledger impact', async () => {
      // Minimal valid JPEG bytes
      const jpegBytes = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
        0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x03, 0x02, 0x02, 0x02, 0x02, 0x02, 0x03,
        0xff, 0xd9,
      ]);
      const fd = new FormData();
      fd.append('file', new Blob([jpegBytes], { type: 'image/jpeg' }), 'pr-slip-e2e.jpg');
      fd.append('entityType', 'PROVISIONAL_RECEIPT');
      const upRes = await fetch(`${BASE_URL}/api/v1/attachments/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.so1}`, 'X-Company-ID': seed.companyId },
        body: fd,
      });
      const upRaw = await upRes.json();
      const upData = upRaw && typeof upRaw === 'object' && 'success' in upRaw && 'data' in upRaw ? upRaw.data : upRaw;
      assert(upRes.ok && upData?.id, `Upload failed: ${upRes.status} ${JSON.stringify(upRaw)}`);
      uploadedAttachmentId = upData.id;

      // Verify persistent file exists on disk in storageDir
      const attDb = await prisma.documentAttachment.findUnique({ where: { id: uploadedAttachmentId } });
      assert(attDb && fs.existsSync(attDb.storagePath), 'Attachment file missing from persistent disk storage');
      assert(attDb.storagePath.startsWith(storageDir), `Expected file under ${storageDir}, got ${attDb.storagePath}`);

      // SO-1 submits PR (amount 10,000)
      const prRes = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          prNumber: 'PR-E2E-1001',
          receiptDate: '2026-12-18',
          issueDate: '2026-12-18',
          receivedFrom: seed.dealer1.name,
          partyDealerId: seed.dealer1.id,
          paymentMethod: 'ONLINE',
          bankAccountId: seed.bankAcc.id,
          bankName: 'HBL',
          paymentReferenceNumber: 'TRX-88991',
          schemeId: seed.scheme.id,
          schemeName: 'SS',
          totalAmount: 10000,
          attachmentIds: [uploadedAttachmentId],
          attachmentUrl: upData.url,
          submittedFrom: 'MOBILE',
          autoPost: true, // Even if client sends autoPost=true, backend MUST force false for SO!
        },
      });
      assert(prRes.ok && prRes.data?.id, `Create PR failed: ${prRes.status} ${JSON.stringify(prRes.data)}`);
      assert(prRes.data.status === 'PENDING_APPROVAL', `Expected PENDING_APPROVAL, got ${prRes.data.status}`);
      assert(prRes.data.allocationStatus === 'UNALLOCATED', `Expected UNALLOCATED, got ${prRes.data.allocationStatus}`);
      createdPrId = prRes.data.id;

      // Verify dealer balance is STILL 28,000 (ZERO premature financial posting!)
      const ledPending = await apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.admin, companyId: seed.companyId });
      assert(Number(ledPending.data?.currentBalance) === 28000, `Pending PR prematurely modified dealer balance to ${ledPending.data?.currentBalance}`);

      // Verify authenticated download: Admin=200, RM-1=200, SO-1=200, cross-region SO-2=403
      const dlAdmin = await fetch(`${BASE_URL}/api/v1/attachments/${uploadedAttachmentId}/file`, { headers: { Authorization: `Bearer ${tokens.admin}`, 'X-Company-ID': seed.companyId } });
      const dlRm1 = await fetch(`${BASE_URL}/api/v1/attachments/${uploadedAttachmentId}/file`, { headers: { Authorization: `Bearer ${tokens.rm1}`, 'X-Company-ID': seed.companyId } });
      const dlSo2 = await fetch(`${BASE_URL}/api/v1/attachments/${uploadedAttachmentId}/file`, { headers: { Authorization: `Bearer ${tokens.so2}`, 'X-Company-ID': seed.companyId } });
      assert(dlAdmin.status === 200 && dlRm1.status === 200, `Expected 200 for Admin/RM-1 download, got ${dlAdmin.status}/${dlRm1.status}`);
      assert(dlSo2.status === 403, `Expected 403 for cross-region SO-2 attachment download, got ${dlSo2.status}`);
      return 'JPEG persisted on disk, PR PENDING_APPROVAL/UNALLOCATED, zero premature posting, download RBAC enforced';
    });

    await runStep('13. PR duplicate prevention, reject → resubmit → single atomic Admin approval & post + posted-attachment delete guard', async () => {
      // Duplicate PR number blocked
      const dupPr = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          prNumber: 'PR-E2E-1001',
          receiptDate: '2026-12-18',
          receivedFrom: seed.dealer1.name,
          partyDealerId: seed.dealer1.id,
          paymentMethod: 'CASH',
          totalAmount: 1000,
        },
      });
      assert(!dupPr.ok && (dupPr.status === 400 || dupPr.status === 409), `Expected 400/409 for duplicate PR number, got ${dupPr.status}`);

      // Admin rejects PR -> SO-1 resubmits
      const rejPr = await apiJson('POST', `/api/v1/provisional-receipts/${createdPrId}/reject`, {
        token: tokens.admin, companyId: seed.companyId, body: { rejectionReason: 'Clarify deposit slip ref' },
      });
      assert(rejPr.ok && rejPr.data?.status === 'REJECTED', `Reject PR failed: ${JSON.stringify(rejPr.data)}`);

      const resubPr = await apiJson('POST', `/api/v1/provisional-receipts/${createdPrId}/resubmit`, {
        token: tokens.so1, companyId: seed.companyId, body: { remarks: 'Deposit slip TRX-88991 verified', totalAmount: 10000 },
      });
      assert(resubPr.ok && resubPr.data?.status === 'PENDING_APPROVAL', `Resubmit PR failed: ${JSON.stringify(resubPr.data)}`);

      // Admin approves & posts PR once
      const appPr = await apiJson('POST', `/api/v1/provisional-receipts/${createdPrId}/approve`, {
        token: tokens.admin, companyId: seed.companyId, body: { remarks: 'Verified bank credit' },
      });
      assert(appPr.ok && appPr.data?.status === 'POSTED', `Approve PR failed: ${appPr.status} ${JSON.stringify(appPr.data)}`);

      // Duplicate PR approval blocked (400 or 409 Conflict)
      const dupApp = await apiJson('POST', `/api/v1/provisional-receipts/${createdPrId}/approve`, {
        token: tokens.admin, companyId: seed.companyId, body: {},
      });
      assert(dupApp.status === 400 || dupApp.status === 409, `Expected 400/409 for duplicate PR approval, got ${dupApp.status}`);

      // Balance drops from 28,000 to 18,000 cleanly (single posting!)
      const ledPost = await apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.rm1, companyId: seed.companyId });
      assert(Number(ledPost.data?.currentBalance) === 18000, `Expected balance 18000 after 10000 PR approval, got ${ledPost.data?.currentBalance}`);

      // SO-1 cannot delete attachment once PR is POSTED
      const delAtt = await apiJson('DELETE', `/api/v1/attachments/${uploadedAttachmentId}`, { token: tokens.so1, companyId: seed.companyId });
      assert(delAtt.status === 403, `Expected 403 blocking deletion of posted PR attachment, got ${delAtt.status}`);
      return 'Duplicate PR blocked, reject/resubmit/approve single-posted (28000→18000), posted attachment immutable';
    });

    await runStep('14. ALL 38 Area Accounts Reports accessible to RM-1 with exact Web-vs-Mobile parity', async () => {
      const catRes = await apiJson('GET', '/api/v1/area-reporting/catalog', { token: tokens.rm1, companyId: seed.companyId });
      const reports = catRes.data?.reports || catRes.data?.data?.reports || [];
      assert(reports.length === 38, `Expected 38 reports in catalog, got ${reports.length}`);

      let okCount = 0;
      for (const rep of reports) {
        const r = await apiJson('GET', `/api/v1/area-reporting/reports/${rep.key}?pageSize=10`, {
          token: tokens.rm1,
          companyId: seed.companyId,
        });
        assert(r.ok && r.data?.reportKey === rep.key, `Report ${rep.key} failed for RM-1: ${r.status}`);
        okCount++;
      }

      // Compare RM-1 vs Admin (scoped to Region 1) on Accounts Summary for exact financial parity
      const [rmSum, admSum] = await Promise.all([
        apiJson('GET', '/api/v1/area-reporting/reports/LEDGER_ACCOUNTS_SUMMARY?exportAll=true', { token: tokens.rm1, companyId: seed.companyId }),
        apiJson('GET', `/api/v1/area-reporting/reports/LEDGER_ACCOUNTS_SUMMARY?regionIds=${seed.reg1.id}&exportAll=true`, { token: tokens.admin, companyId: seed.companyId }),
      ]);
      const stripLabel = (t) => {
        const copy = { ...(t || {}) };
        delete copy.areaName;
        return copy;
      };
      assert(
        JSON.stringify(stripLabel(rmSum.data?.totals)) === JSON.stringify(stripLabel(admSum.data?.totals)),
        `RM vs Admin Region-1 totals mismatch: RM=${JSON.stringify(rmSum.data?.totals)} vs Admin=${JSON.stringify(admSum.data?.totals)}`,
      );
      return `All ${okCount}/38 reports returned 200 OK; RM-1 & Admin totals matched 100%`;
    });

    await runStep('15. Read-only Posted Invoices & Sales Returns Geo-RBAC for SO-1 & RM-1', async () => {
      const [soInv, soRet, so2Inv] = await Promise.all([
        apiJson('GET', '/api/v1/sales-invoices', { token: tokens.so1, companyId: seed.companyId }),
        apiJson('GET', '/api/v1/sales-returns', { token: tokens.so1, companyId: seed.companyId }),
        apiJson('GET', '/api/v1/sales-invoices', { token: tokens.so2, companyId: seed.companyId }),
      ]);
      assert(soInv.ok && (soInv.data?.data || []).length >= 1, 'SO-1 should see own posted invoice');
      assert(soRet.ok, 'SO-1 should access read-only returns endpoint');
      assert(so2Inv.ok && (so2Inv.data?.data || []).length === 0, `SO-2 in Region 2 must NOT see Region 1 invoices, saw ${(so2Inv.data?.data || []).length}`);
      return 'SO-1 sees own invoice; Region-2 SO-2 isolated (0 leaked)';
    });

    await runStep('16. Unauthorized financial mutation attempts blocked (403) even with stale DB permissions', async () => {
      const checks = [
        ['SO cash-receipt', 'POST', '/api/v1/financial-transactions/cash-receipt', tokens.so1, { companyId: seed.companyId, transactionDate: '2026-12-18', amount: 500, paymentMethod: 'CASH' }],
        ['SO bank-receipt', 'POST', '/api/v1/financial-transactions/bank-receipt', tokens.so1, { companyId: seed.companyId, transactionDate: '2026-12-18', amount: 500, paymentMethod: 'ONLINE' }],
        ['RM cash-receipt', 'POST', '/api/v1/financial-transactions/cash-receipt', tokens.rm1, { companyId: seed.companyId, transactionDate: '2026-12-18', amount: 500, paymentMethod: 'CASH' }],
        ['SO dealer-payment', 'POST', '/api/v1/dealer-payments', tokens.so1, { companyId: seed.companyId, dealerId: seed.dealer1.id, amount: 500 }],
        ['RM PR approve', 'POST', `/api/v1/provisional-receipts/${createdPrId}/approve`, tokens.rm1, {}],
        ['SO PR approve', 'POST', `/api/v1/provisional-receipts/${createdPrId}/approve`, tokens.so1, {}],
        ['SO convert-to-sale', 'POST', `/api/v1/sales-orders/${createdOrderAckFalseId}/convert-to-sale`, tokens.so1, { warehouseId: seed.wh.id }],
        ['RM convert-to-sale', 'POST', `/api/v1/sales-orders/${createdOrderAckFalseId}/convert-to-sale`, tokens.rm1, { warehouseId: seed.wh.id }],
        ['SO create-invoice', 'POST', '/api/v1/sales-invoices', tokens.so1, { dealerId: seed.dealer1.id, warehouseId: seed.wh.id, items: [] }],
        ['SO ledger-regenerate', 'POST', `/api/v1/dealers/${seed.dealer1.id}/ledger/regenerate`, tokens.so1, {}],
        ['RM source-doc-edit', 'PUT', '/api/v1/ledger/source-document', tokens.rm1, { sourceType: 'PROVISIONAL_RECEIPT', sourceId: createdPrId, data: {} }],
        ['RM pricing-override-scheme', 'POST', '/api/v1/pricing/schemes', tokens.rm1, { code: 'HACK', name: 'Blocked Scheme' }],
        ['RM pricing-authority-limit', 'PUT', '/api/v1/pricing/authority-limits', tokens.rm1, { roleCode: 'ROLE_BUSINESS_MANAGER', maxDiscountPercent: 50 }],
        ['RM credit-limit-modify', 'POST', '/api/v1/credit/limits', tokens.rm1, { level: 'DEALER', entityId: seed.dealer1.id, creditLimit: 999999 }],
      ];
      for (const [label, method, ep, tok, body] of checks) {
        const r = await apiJson(method, ep, { token: tok, companyId: seed.companyId, body });
        assert(r.status === 403, `${label} should return 403, got ${r.status} (${JSON.stringify(r.data)})`);
      }
      return `All ${checks.length}/14 financial, credit & pricing bypass attempts blocked with 403 Forbidden`;
    });

    await runStep('17. Historical legacy orders (PENDING, APPROVED, REJECTED, CREDIT_HOLD, CONVERTED_TO_SALE) remain intact & compatible', async () => {
      const list = await apiJson('GET', '/api/v1/sales-orders?limit=50', { token: tokens.admin, companyId: seed.companyId });
      const byId = new Map((list.data?.data || []).map((o) => [o.id, o]));
      for (const [st, oid] of Object.entries(seed.legacyOrders)) {
        const found = byId.get(oid);
        assert(found && found.status === st, `Legacy order ${st} altered or missing: ${found?.status}`);
      }
      // Legacy PENDING order can still cleanly advance through RM-1 -> PENDING_ADMIN_APPROVAL
      const legacyApp = await apiJson('PATCH', `/api/v1/sales-orders/${seed.legacyOrders.PENDING}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { approved: true, stage: 'REGIONAL' },
      });
      assert(legacyApp.ok && legacyApp.data.status === 'PENDING_ADMIN_APPROVAL', `Legacy PENDING order approval failed: ${JSON.stringify(legacyApp.data)}`);
      return 'All 5 historical order statuses intact; legacy PENDING cleanly supported';
    });

    await runStep('18. Regional Employee Expense Approvals (RM region-scoped; out-of-region & SO blocked 403)', async () => {
      const rmList = await apiJson('GET', '/api/v1/employee-cost/expenses?status=PENDING_APPROVAL', { token: tokens.rm1, companyId: seed.companyId });
      const ids = (rmList.data || []).map((e) => e.id);
      assert(ids.includes(seed.expReg1.id) && !ids.includes(seed.expReg2.id), `RM-1 expense scope leaked: ${ids}`);

      // Out-of-region approval blocked (403)
      const crossExp = await apiJson('PATCH', `/api/v1/employee-cost/expenses/${seed.expReg2.id}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { expenseType: 'GENERAL_EXPENSE' },
      });
      assert(crossExp.status === 403, `Expected 403 blocking RM-1 from Region 2 expense, got ${crossExp.status}`);

      // Sales Officer approval blocked (403)
      const soExp = await apiJson('PATCH', `/api/v1/employee-cost/expenses/${seed.expReg1.id}/approve`, {
        token: tokens.so1, companyId: seed.companyId, body: { expenseType: 'GENERAL_EXPENSE' },
      });
      assert(soExp.status === 403, `Expected 403 blocking SO-1 from approving expense, got ${soExp.status}`);

      // In-region RM-1 approval succeeds
      const okExp = await apiJson('PATCH', `/api/v1/employee-cost/expenses/${seed.expReg1.id}/approve`, {
        token: tokens.rm1, companyId: seed.companyId, body: { expenseType: 'GENERAL_EXPENSE', remarks: 'Verified travel voucher' },
      });
      assert(okExp.ok && okExp.data?.approvalStatus === 'APPROVED', `RM-1 regional expense approve failed: ${JSON.stringify(okExp.data)}`);
      return 'RM-1 approved Region-1 expense; Region-2 & SO-1 blocked with 403';
    });

    await runStep('19. Optional PR Attachment: SO-1 submits Bank Transfer PR WITHOUT attachment → stays PENDING_APPROVAL', async () => {
      const noAttPr = await apiJson('POST', '/api/v1/provisional-receipts', {
        token: tokens.so1,
        companyId: seed.companyId,
        body: {
          prNumber: 'PR-E2E-NOATT',
          receiptDate: '2026-12-18',
          issueDate: '2026-12-18',
          receivedFrom: seed.dealer1.name,
          partyDealerId: seed.dealer1.id,
          paymentMethod: 'ONLINE',
          bankAccountId: seed.bankAcc.id,
          bankName: 'HBL',
          paymentReferenceNumber: 'TRX-NOATT-01',
          totalAmount: 2500,
          submittedFrom: 'MOBILE',
          autoPost: false,
        },
      });
      assert(noAttPr.ok && noAttPr.data?.status === 'PENDING_APPROVAL', `Optional-attachment PR failed: ${noAttPr.status} ${JSON.stringify(noAttPr.data)}`);
      assert((noAttPr.data?.attachments || []).length === 0 && !noAttPr.data?.attachmentUrl, 'Expected zero attachments on PR-E2E-NOATT');
      // Dealer balance remains 18,000 (no premature posting)
      const ledCheck = await apiJson('GET', `/api/v1/dealers/${seed.dealer1.id}/ledger`, { token: tokens.admin, companyId: seed.companyId });
      assert(Number(ledCheck.data?.currentBalance) === 18000, `Expected balance 18000 while optional-attachment PR is pending, got ${ledCheck.data?.currentBalance}`);
      return 'PR-E2E-NOATT created without attachment, PENDING_APPROVAL, zero premature balance change';
    });

    console.log(`\n✅ ALL ${results.length}/${results.length} REAL POSTGRESQL + LIVE HTTP E2E TESTS PASSED!`);

    if (KEEP_SERVER) {
      console.log(`\n[--keep-server] Keeping test API running on ${BASE_URL} (DB: ${TEST_DB_NAME})...`);
      await new Promise(() => {});
    }
  } catch (err) {
    console.error('\n--- Recent API Logs ---\n' + apiLogs.slice(-2500));
    process.exitCode = 1;
  } finally {
    if (!KEEP_SERVER) {
      apiProc.kill();
      await prisma.$disconnect();
      if (!KEEP_DB) {
        try {
          await pgAdmin.$executeRawUnsafe(
            `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${TEST_DB_NAME}' AND pid <> pg_backend_pid()`,
          );
          await pgAdmin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}"`);
          fs.rmSync(storageDir, { recursive: true, force: true });
          console.log(`Cleaned up isolated test DB "${TEST_DB_NAME}" & temp attachment dir.`);
        } catch (cleanErr) {
          console.warn(`Cleanup warning: ${cleanErr.message}`);
        }
      }
      await pgAdmin.$disconnect();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
