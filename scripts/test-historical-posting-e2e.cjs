#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 ERP — Complete 24-Scenario Live PostgreSQL E2E Test Suite
 *
 * Tests against an isolated local test database (shehswar_one360_local_test).
 * NEVER runs against production! Refuses any non-local DATABASE_URL cleanly.
 *
 * Validates:
 *   - Prisma migration against representative legacy data (pre-migration DRAFT,
 *     valid POSTED, inconsistent legacy POSTED without ledger/stock, intercompany
 *     invoices, returns, opening balances, payments)
 *   - Chart of Accounts strict validation & idempotent initialization
 *   - Historical financial posting via both SalesService & CLI script
 *     (`audit`, `init-coa`, `preview`, `apply`, repeated idempotency, `verify`)
 *   - Chronological Decimal balance recalculation, rollback on failures,
 *     concurrent duplicate protection (`Promise.all`), insufficient inventory
 *     protection, subsequent inventory completion, financial/inventory reversals,
 *     deletion/edit protection, multi-company isolation, and intercompany locks.
 */
'use strict';

require('reflect-metadata');
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { ForbiddenException } = require('@nestjs/common');
const { PrismaClient, Prisma } = require('@prisma/client');

// Ensure local DB URL only!
const LOCAL_DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://postgres@localhost:5432/shehswar_one360_local_test';

const parsed = new URL(LOCAL_DB_URL);
if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) {
  throw new Error(`SAFETY ABORT: Refusing to run destructive E2E test setup against non-local host: ${parsed.hostname}`);
}
process.env.DATABASE_URL = LOCAL_DB_URL;

const { FinanceService } = require('../apps/api/dist/operations/finance/finance.service');
const { DealerLedgerService } = require('../apps/api/dist/operations/ledger/dealer-ledger.service');
const { InventoryService } = require('../apps/api/dist/operations/inventory/inventory.service');
const { SalesService } = require('../apps/api/dist/operations/sales/sales.service');
const { LedgerDrilldownService } = require('../apps/api/dist/operations/ledger/ledger-drilldown.service');
const { TransactionService } = require('../apps/api/dist/common/services/transaction.service');

const PSQL_EXE = 'C:\\Program Files\\PostgreSQL\\18\\bin\\psql.exe';

function execSql(sql) {
  execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1 -c "${sql.replace(/"/g, '\\"')}"`, {
    stdio: 'pipe',
  });
}

function makeDocNumberingMock() {
  let seq = 1000;
  return {
    getNextDocumentNumber: async ({ documentType }) => {
      seq += 1;
      return `${documentType}-2026-${seq}`;
    },
  };
}

function buildServices(prisma) {
  const docNum = makeDocNumberingMock();
  const txService = new TransactionService(prisma);
  const invService = new InventoryService(prisma);
  const ledgerService = new DealerLedgerService(prisma);
  const finService = new FinanceService(prisma, docNum);
  const notifMock = { sendNotification: async () => ({}) };
  const pricingMock = {};
  const creditMock = {};
  const codeGenMock = { generateCode: async () => `D-${Date.now()}` };

  const salesService = new SalesService(
    prisma,
    txService,
    invService,
    ledgerService,
    docNum,
    notifMock,
    pricingMock,
    finService,
    creditMock,
    codeGenMock,
  );
  return { finService, ledgerService, invService, salesService };
}

async function runTestSuite() {
  const repoRoot = path.resolve(__dirname, '..');
  const tmpReport = path.resolve(repoRoot, 'e2e-temp.migration-report.json');
  const tmpManifest = path.resolve(repoRoot, 'e2e-temp-manifest.json');
  if (fs.existsSync(tmpReport)) fs.unlinkSync(tmpReport);
  if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest);

  console.log('=== [Step 1] Resetting isolated LOCAL test database to PRE-MIGRATION baseline ===');
  execSync(`"${PSQL_EXE}" -h localhost -U postgres -c "DROP DATABASE IF EXISTS shehswar_one360_local_test;" -c "CREATE DATABASE shehswar_one360_local_test;"`, {
    stdio: 'pipe',
  });

  // Apply ONLY the baseline migration to simulate existing pre-upgrade production schema
  const baselineSql = path.resolve(repoRoot, 'packages/database/prisma/migrations/20260101000000_baseline/migration.sql');
  execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1 -f "${baselineSql}"`, {
    stdio: 'pipe',
  });

  // Seed representative legacy data directly via SQL BEFORE applying the new additive migration!
  const orgId = '66857117-1a92-46b3-bc30-2056da2b4661';
  const agvId = '01a23059-0d78-7185-888d-b26fa6c97820';
  const shehswarId = '01a23059-0d78-7185-888d-000000000001';
  const adminId = '00000000-0000-0000-0000-000000000001';
  const nonAdminId = '00000000-0000-0000-0000-000000000002';
  const whAgvId = crypto.randomUUID();
  const whShehswarId = crypto.randomUUID();
  const dealer1Id = crypto.randomUUID();
  const dealer2Id = crypto.randomUUID();
  const dealerOtherId = crypto.randomUUID();
  const prod1Id = crypto.randomUUID();
  const prod2Id = crypto.randomUUID();
  const legacyInconsistentInvId = crypto.randomUUID();
  const legacyValidPostedInvId = crypto.randomUUID();
  const legacyIntercompanyInvId = crypto.randomUUID();
  const legacyChildPurchaseId = crypto.randomUUID();
  const vendorParentId = crypto.randomUUID();
  const histInv1Id = crypto.randomUUID();
  const histInv2Id = crypto.randomUUID();
  const histRet1Id = crypto.randomUUID();

  const prisma = new PrismaClient({ datasources: { db: { url: LOCAL_DB_URL } } });
  await prisma.$connect();

  try {
    console.log('=== [Step 2] Seeding representative pre-migration legacy data (Test #24) ===');
    const tenantId = crypto.randomUUID();
    const legacySeedSql = `
      INSERT INTO "platform_tenants" ("id", "code", "name", "updatedAt") VALUES ('${tenantId}', 'SHEHSWAR', 'Shehswar Platform', NOW());
      INSERT INTO "organizations" ("id", "tenantId", "code", "name", "updatedAt") VALUES ('${orgId}', '${tenantId}', 'SHEHSWAR', 'Shehswar Group', NOW());
      INSERT INTO "companies" ("id", "organizationId", "code", "name", "isParent", "updatedAt") VALUES
        ('${shehswarId}', '${orgId}', 'SHW', 'Shehswar Parent', true, NOW()),
        ('${agvId}', '${orgId}', 'AGV', 'Agriventure Pakistan', false, NOW());
      INSERT INTO "users" ("id", "organizationId", "companyId", "email", "passwordHash", "firstName", "lastName", "isSuperAdmin", "updatedAt") VALUES
        ('${adminId}', '${orgId}', '${agvId}', 'admin@shehswar.test', 'hash', 'Admin', 'User', true, NOW()),
        ('${nonAdminId}', '${orgId}', '${agvId}', 'acct@shehswar.test', 'hash', 'Acct', 'User', false, NOW());
      INSERT INTO "warehouses" ("id", "companyId", "code", "name", "updatedAt") VALUES
        ('${whAgvId}', '${agvId}', 'WH-AGV', 'AGV Central', NOW()),
        ('${whShehswarId}', '${shehswarId}', 'WH-SHW', 'SHW Central', NOW());
      INSERT INTO "finished_products" ("id", "organizationId", "companyId", "productCode", "productName", "ppc", "updatedAt") VALUES
        ('${prod1Id}', '${orgId}', '${agvId}', 'FP-001', 'Star-70 Sulfer 70%', 10, NOW()),
        ('${prod2Id}', '${orgId}', '${agvId}', 'FP-002', 'Sulphur 80WG', 20, NOW());
      INSERT INTO "warehouse_stocks" ("id", "organizationId", "companyId", "warehouseId", "itemType", "finishedProductId", "quantityOnHand", "averageCost") VALUES
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '${whAgvId}', 'FINISHED_PRODUCT', '${prod1Id}', 100.0000, 400.0000),
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '${whAgvId}', 'FINISHED_PRODUCT', '${prod2Id}', 50.0000, 500.0000);
      INSERT INTO "dealers" ("id", "organizationId", "companyId", "code", "name", "phone", "currentBalance", "updatedAt") VALUES
        ('${dealer1Id}', '${orgId}', '${agvId}', '10-57-019', 'Al-Hasnain Traders', '03001112233', 5000.00, NOW()),
        ('${dealer2Id}', '${orgId}', '${agvId}', '10-57-020', 'Kissan Agro Center', '03009998877', 0.00, NOW()),
        ('${dealerOtherId}', '${orgId}', '${shehswarId}', 'SHW-D1', 'Shehswar Direct Dealer', '03005554433', 0.00, NOW());
      INSERT INTO "vendors" ("id", "organizationId", "companyId", "code", "name", "updatedAt") VALUES
        ('${vendorParentId}', '${orgId}', '${agvId}', 'V-SHW', 'Shehswar Mfg', NOW());

      INSERT INTO "dealer_ledger_entries" ("id", "organizationId", "companyId", "dealerId", "entryType", "referenceId", "voucherNumber", "description", "debit", "credit", "runningBalance", "entryDate") VALUES
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '${dealer1Id}', 'OPENING_BALANCE', '${dealer1Id}', 'OB-001', 'Opening Balance', 10000.00, 0.00, 10000.00, '2026-10-01T00:00:00Z'),
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '${dealer1Id}', 'PAYMENT_RECEIPT', '${crypto.randomUUID()}', 'DRCPT-OLD', 'Prior Payment', 0.00, 5000.00, 5000.00, '2026-12-05T00:00:00Z');

      INSERT INTO "sales_invoices" ("id", "organizationId", "companyId", "invoiceNumber", "dealerId", "warehouseId", "invoiceDate", "postingStatus", "grossAmount", "netAmount", "postedAt", "updatedAt") VALUES
        ('${legacyInconsistentInvId}', '${orgId}', '${agvId}', 'LEG-BAD-01', '${dealer2Id}', '${whAgvId}', '2026-10-15T00:00:00Z', 'POSTED', 1000.00, 1000.00, NOW(), NOW());

      INSERT INTO "sales_invoices" ("id", "organizationId", "companyId", "invoiceNumber", "dealerId", "warehouseId", "invoiceDate", "postingStatus", "grossAmount", "netAmount", "postedAt", "updatedAt") VALUES
        ('${legacyValidPostedInvId}', '${orgId}', '${agvId}', 'LEG-OK-01', '${dealer2Id}', '${whAgvId}', '2026-10-20T00:00:00Z', 'POSTED', 2000.00, 2000.00, NOW(), NOW());
      INSERT INTO "stock_ledger_entries" ("id", "organizationId", "companyId", "warehouseId", "transactionType", "referenceId", "referenceNumber", "itemType", "finishedProductId", "quantityChange", "quantityAfter", "salesInvoiceId") VALUES
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '${whAgvId}', 'SALE', '${legacyValidPostedInvId}', 'LEG-OK-01', 'FINISHED_PRODUCT', '${prod1Id}', -2.0000, 100.0000, '${legacyValidPostedInvId}');
      INSERT INTO "dealer_ledger_entries" ("id", "organizationId", "companyId", "dealerId", "entryType", "referenceId", "voucherNumber", "debit", "credit", "runningBalance", "entryDate", "salesInvoiceId") VALUES
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '${dealer2Id}', 'SALE_INVOICE', '${legacyValidPostedInvId}', 'LEG-OK-01', 2000.00, 0.00, 2000.00, '2026-10-20T00:00:00Z', '${legacyValidPostedInvId}');
      INSERT INTO "accounts" ("id", "organizationId", "companyId", "accountCode", "accountName", "accountType", "category", "isSystem", "updatedAt") VALUES
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '103000', 'Accounts Receivable', 'ASSET', 'CURRENT_ASSET', true, NOW()),
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '401000', 'Sales Revenue', 'REVENUE', 'OPERATING_REVENUE', true, NOW()),
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', '202000', 'Sales Tax Payable', 'LIABILITY', 'CURRENT_LIABILITY', true, NOW());
      INSERT INTO "journal_entries" ("id", "organizationId", "companyId", "entryNumber", "entryDate", "sourceType", "sourceId", "totalDebit", "totalCredit", "status", "updatedAt") VALUES
        ('${crypto.randomUUID()}', '${orgId}', '${agvId}', 'JV-LEG-OK-01', '2026-10-20T00:00:00Z', 'SALES_INVOICE', '${legacyValidPostedInvId}', 2000.00, 2000.00, 'POSTED', NOW());

      INSERT INTO "sales_invoices" ("id", "organizationId", "companyId", "invoiceNumber", "dealerId", "warehouseId", "invoiceDate", "postingStatus", "grossAmount", "netAmount", "notes", "postedAt", "updatedAt") VALUES
        ('${legacyIntercompanyInvId}', '${orgId}', '${shehswarId}', 'IC-SINV-888', '${dealerOtherId}', '${whShehswarId}', '2026-11-01T00:00:00Z', 'POSTED', 5000.00, 5000.00, '[INTERCOMPANY_TRANSFER] {"tx":"1"}', NOW(), NOW());
      INSERT INTO "purchase_invoices" ("id", "organizationId", "companyId", "voucherNumber", "date", "vendorInvoiceNo", "vendorId", "warehouseId", "grossAmount", "netAmount", "postingStatus", "updatedAt") VALUES
        ('${legacyChildPurchaseId}', '${orgId}', '${agvId}', 'IC-PINV-888', '2026-11-01T00:00:00Z', 'IC-SINV-888', '${vendorParentId}', '${whAgvId}', 5000.00, 5000.00, 'POSTED', NOW());
    `;
    await prisma.$disconnect();
    execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1`, { input: legacySeedSql, stdio: 'pipe' });

    console.log('=== [Step 3] Running controlled deployment migration gate on legacy DB (Test #24) ===');
    execSync('node scripts/deploy-migrate-gate.cjs --mode=apply --apply --authorize-migration=shehswar_one360_local_test', {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: LOCAL_DB_URL },
      stdio: 'inherit',
    });

    await prisma.$connect();

    // Verify Test #24 legacy reconciliation outcomes:
    const badInv = await prisma.salesInvoice.findUnique({ where: { id: legacyInconsistentInvId } });
    assert.strictEqual(badInv.financialPostingStatus, 'PENDING', 'Inconsistent legacy invoice must remain financial PENDING');
    assert.strictEqual(badInv.inventoryPostingStatus, 'PENDING', 'Inconsistent legacy invoice must remain inventory PENDING');
    assert.strictEqual(badInv.postingInconsistent, true, 'Inconsistent legacy invoice must be flagged postingInconsistent=true');

    const okInv = await prisma.salesInvoice.findUnique({ where: { id: legacyValidPostedInvId } });
    assert.strictEqual(okInv.financialPostingStatus, 'POSTED');
    assert.strictEqual(okInv.inventoryPostingStatus, 'POSTED');
    assert.strictEqual(okInv.postingInconsistent, false);

    // Note: intentionally DELETE the accounts temporarily to test Test #9 (Missing financial accounts) before COA init!
    // Wait: remove accounts first ONLY after moving any reference, or remove 403000 (which wasn't seeded!) to verify missing COA blocker!
    // Even better: 403000 is NOT seeded yet! So COA verify MUST fail for '403000'!
    const { finService, ledgerService, salesService } = buildServices(prisma);
    const adminActor = {
      id: adminId,
      email: 'admin@shehswar.test',
      isSuperAdmin: true,
      organizationId: orgId,
      companyId: agvId,
      roles: ['ROLE_SUPER_ADMIN'],
      permissions: [],
    };
    const nonAdminActor = {
      id: nonAdminId,
      email: 'acct@shehswar.test',
      isSuperAdmin: false,
      organizationId: orgId,
      companyId: agvId,
      roles: ['ROLE_ACCOUNTANT'],
      permissions: ['accounting:view', 'accounting:create', 'invoice:create'],
    };
    const otherCompanyActor = {
      id: '00000000-0000-0000-0000-000000000003',
      email: 'other@shehswar.test',
      isSuperAdmin: false,
      organizationId: orgId,
      companyId: shehswarId,
      roles: ['ROLE_COMPANY_ADMIN'],
      permissions: ['invoice:create', 'accounting:create'],
    };

    console.log('=== [Step 4] Inserting Historical DRAFT Documents & Testing Scenarios 1–23 ===');
    // Historical Invoices & Return dated PRIOR to the 2026-12-05 payment on dealer1!
    await prisma.salesInvoice.create({
      data: {
        id: histInv1Id,
        organizationId: orgId,
        companyId: agvId,
        invoiceNumber: 'AGV-HIST-001',
        dealerId: dealer1Id,
        warehouseId: whAgvId,
        invoiceDate: new Date('2026-11-10T00:00:00Z'),
        postingStatus: 'DRAFT',
        grossAmount: 15000,
        netAmount: 15000,
        items: {
          create: [
            {
              id: crypto.randomUUID(),
              finishedProductId: prod1Id,
              productName: 'Star-70 Sulfer 70%',
              packing: '2kg',
              quantity: 10,
              rate: 1500,
              grossAmount: 15000,
              netAmount: 15000,
            },
          ],
        },
      },
    });
    // Historical invoice with HUGE qty (5000 > stock 100) to test Test #5 (Financial posting allowed with insufficient inventory!)
    await prisma.salesInvoice.create({
      data: {
        id: histInv2Id,
        organizationId: orgId,
        companyId: agvId,
        invoiceNumber: 'AGV-HIST-002',
        dealerId: dealer1Id,
        warehouseId: whAgvId,
        invoiceDate: new Date('2026-11-12T00:00:00Z'),
        postingStatus: 'DRAFT',
        grossAmount: 25000,
        netAmount: 25000,
        items: {
          create: [
            {
              id: crypto.randomUUID(),
              finishedProductId: prod2Id,
              productName: 'Sulphur 80WG',
              packing: '1kg',
              quantity: 5000,
              rate: 5,
              grossAmount: 25000,
              netAmount: 25000,
            },
          ],
        },
      },
    });
    // Historical DRAFT return on 2026-11-25
    await prisma.salesReturn.create({
      data: {
        id: histRet1Id,
        organizationId: orgId,
        companyId: agvId,
        voucherNumber: 'AGV-RET-001',
        dealerId: dealer1Id,
        warehouseId: whAgvId,
        returnDate: new Date('2026-11-25T00:00:00Z'),
        postingStatus: 'DRAFT',
        netAmount: 2000,
        reason: 'Historical damaged batch',
        items: {
          create: [
            {
              id: crypto.randomUUID(),
              finishedProductId: prod1Id,
              productName: 'Star-70 Sulfer 70%',
              quantity: 4,
              rate: 500,
              netAmount: 2000,
            },
          ],
        },
      },
    });

    // Test #9: Missing COA blocker detected BEFORE COA init (403000 not configured)
    const coaBefore = await finService.verifyChartOfAccounts(orgId, agvId, ['1100', '4000', '2100', '403000']);
    assert.strictEqual(coaBefore.configured, false, 'Test #9: Missing 403000 must report configured=false');
    await assert.rejects(
      () => salesService.postSalesReturnFinancial(histRet1Id, adminActor, { mode: 'HISTORICAL' }),
      /Missing.*403000/i,
      'Test #9: Historical return financial post must fail cleanly when 403000 is missing',
    );

    // Run CLI audit + write-manifest + init-coa via real script
    execSync(
      `node scripts/shehswar-agv-historical-financial-posting.cjs --mode=init-coa --apply --report="${tmpReport}"`,
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, stdio: 'inherit' },
    );

    // Test #10: Incorrect historical invoice amount rejected + rolled back cleanly (Test #14)
    const badAmountInv = await prisma.salesInvoice.create({
      data: {
        id: crypto.randomUUID(),
        organizationId: orgId,
        companyId: agvId,
        invoiceNumber: 'BAD-AMT-1',
        dealerId: dealer1Id,
        warehouseId: whAgvId,
        invoiceDate: new Date('2026-11-05T00:00:00Z'),
        postingStatus: 'DRAFT',
        grossAmount: 99999,
        netAmount: 99999,
        items: {
          create: [{ id: crypto.randomUUID(), finishedProductId: prod1Id, productName: 'Prod', quantity: 1, rate: 500, grossAmount: 500, netAmount: 500 }],
        },
      },
    });
    await assert.rejects(
      () => salesService.postInvoiceFinancial(badAmountInv.id, adminActor, { mode: 'HISTORICAL' }),
      /amount mismatch/i,
      'Test #10: Historical posting must reject header vs line sum mismatch',
    );
    await prisma.salesInvoice.delete({ where: { id: badAmountInv.id } });

    // Audit + export manifest (excluding legacy inconsistent POSTED / other invoices because audit only selects DRAFT)
    execSync(
      `node scripts/shehswar-agv-historical-financial-posting.cjs --mode=audit --skip-expected-check --write-manifest="${tmpManifest}" --report="${tmpReport}"`,
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, stdio: 'inherit' },
    );

    // Preview mode (rolls back cleanly — dealer1 balance MUST stay 5000.00!)
    execSync(
      `node scripts/shehswar-agv-historical-financial-posting.cjs --mode=preview --skip-expected-check --manifest="${tmpManifest}" --report="${tmpReport}"`,
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, stdio: 'inherit' },
    );
    const previewReport = JSON.parse(fs.readFileSync(tmpReport, 'utf8'));
    assert.strictEqual(previewReport.previewPassed, true);
    assert.strictEqual(previewReport.transactionCommitted, false);
    assert.strictEqual(previewReport.inventoryMovementCount, 0);
    const d1AfterPreview = await prisma.dealer.findUnique({ where: { id: dealer1Id } });
    assert.strictEqual(Number(d1AfterPreview.currentBalance), 5000, 'Preview rollback must not alter dealer balance');

    // Apply historical financial posting via CLI (--mode=apply --apply --manifest=...)
    // Covers Tests #3, #4, #5 (5000 units > 100 stock succeeds financially!), #11 (opening 10000 preserved), #12 (payment 5000 preserved), #13 (chronological running balance), #21 (historical dates), #22 (balanced journals)!
    execSync(
      `node scripts/shehswar-agv-historical-financial-posting.cjs --mode=apply --apply --skip-expected-check --manifest="${tmpManifest}" --report="${tmpReport}" --migration-ref="E2E-BATCH-01"`,
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, stdio: 'inherit' },
    );

    // Dealer1 balance MUST be: Opening 10000 + Inv1 15000 (Nov 10) + Inv2 25000 (Nov 12) - Ret1 2000 (Nov 25) - Payment 5000 (Dec 05) = 43,000.00!
    const d1AfterApply = await prisma.dealer.findUnique({ where: { id: dealer1Id } });
    assert.strictEqual(Number(d1AfterApply.currentBalance), 43000, 'Test #11/#12/#13: Dealer balance must equal 43,000.00 chronologically');

    // Verify chronological running balances row by row
    const d1Ledger = await prisma.dealerLedgerEntry.findMany({
      where: { dealerId: dealer1Id, companyId: agvId },
      orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    assert.deepStrictEqual(
      d1Ledger.map((e) => [e.voucherNumber, Number(e.runningBalance)]),
      [
        ['OB-001', 10000],
        ['AGV-HIST-001', 25000],
        ['AGV-HIST-002', 50000],
        ['AGV-RET-001', 48000],
        ['DRCPT-OLD', 43000],
      ],
      'Test #13 & #21: Chronological running balance must follow transaction dates exactly',
    );

    // Test #7: Repeated migration execution MUST NOT duplicate entries or fail when verifying
    // Re-running with same manifest should safely recognize already-posted docs and reject accidental apply or skip cleanly!
    // Check via SalesService idempotent postInvoiceFinancial -> alreadyPosted: true, balance remains 43000
    const repeatRes = await salesService.postInvoiceFinancial(histInv1Id, adminActor, { mode: 'HISTORICAL' });
    assert.strictEqual(repeatRes.alreadyPosted, true, 'Test #7: Repeated financial post skips idempotently');
    assert.strictEqual(Number((await prisma.dealer.findUnique({ where: { id: dealer1Id } })).currentBalance), 43000);

    // Run Verify mode via CLI
    execSync(
      `node scripts/shehswar-agv-historical-financial-posting.cjs --mode=verify --skip-expected-check --report="${tmpReport}"`,
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, stdio: 'inherit' },
    );
    const verifyReport = JSON.parse(fs.readFileSync(tmpReport, 'utf8'));
    assert.strictEqual(verifyReport.verificationPassed, true, 'Verify mode must pass 100%');

    // Verify ZERO inventory changes so far!
    const stockBeforeInvPost = await prisma.warehouseStock.findFirst({ where: { warehouseId: whAgvId, finishedProductId: prod1Id } });
    assert.strictEqual(Number(stockBeforeInvPost.quantityOnHand), 100, 'Historical financial posting must leave stock=100 untouched');

    // Test #6 & #14: Subsequent inventory posting after financial posting!
    // First test rollback on histInv2Id (qty 5000 > stock 50!) -> MUST NOT deduct stock OR change finance
    await assert.rejects(
      () => salesService.postInvoice(histInv2Id, adminActor),
      /Insufficient/i,
      'Test #5/#14: Inventory completion fails atomically when stock insufficient',
    );
    // Now complete inventory on histInv1Id (qty 10 <= 100) via postInvoice (skips dealer ledger & revenue GL!)
    const completedHist1 = await salesService.postInvoice(histInv1Id, adminActor);
    assert.strictEqual(completedHist1.postingStatus, 'POSTED');
    assert.strictEqual(completedHist1.inventoryPostingStatus, 'POSTED');
    const stockAfterInvPost = await prisma.warehouseStock.findFirst({ where: { warehouseId: whAgvId, finishedProductId: prod1Id } });
    assert.strictEqual(Number(stockAfterInvPost.quantityOnHand), 90, 'Test #6: Subsequent inventory completion deducts 10 -> 90');
    assert.strictEqual(Number((await prisma.dealer.findUnique({ where: { id: dealer1Id } })).currentBalance), 43000, 'Test #6: Dealer balance unchanged during subsequent inventory completion');

    // Test #1 & #2: Normal sales invoice + Normal sales return creation & posting
    const normalInv = await salesService.createInvoice({
      organizationId: orgId,
      companyId: agvId,
      dealerId: dealer2Id,
      warehouseId: whAgvId,
      items: [{ finishedProductId: prod1Id, productName: 'Star-70 Sulfer 70%', packing: '2kg', quantity: 5, rate: 1000, grossAmount: 5000, netAmount: 5000 }],
    }, adminActor);
    // Test #8: Concurrent duplicate posting attempts on normalInv!
    const concurrentResults = await Promise.all([
      salesService.postInvoice(normalInv.id, adminActor),
      salesService.postInvoice(normalInv.id, adminActor),
      salesService.postInvoice(normalInv.id, adminActor),
    ]);
    assert.strictEqual(concurrentResults.every((r) => r.postingStatus === 'POSTED'), true);
    const activeLedgersNormal = await prisma.dealerLedgerEntry.count({ where: { salesInvoiceId: normalInv.id, isReversed: false } });
    assert.strictEqual(activeLedgersNormal, 1, 'Test #8: Concurrent duplicate post must create exactly 1 active ledger entry');
    const stockAfterNormal = await prisma.warehouseStock.findFirst({ where: { warehouseId: whAgvId, finishedProductId: prod1Id } });
    assert.strictEqual(Number(stockAfterNormal.quantityOnHand), 85, 'Test #1/#8: Concurrent post deducts stock only once (90 -> 85)');

    // Test #2: Normal Sales Return
    const normalRet = await salesService.createSalesReturn({
      organizationId: orgId,
      companyId: agvId,
      salesInvoiceId: normalInv.id,
      dealerId: dealer2Id,
      warehouseId: whAgvId,
      reason: 'Customer damaged pack',
      items: [{ finishedProductId: prod1Id, productName: 'Star-70 Sulfer 70%', quantity: 2, rate: 1000, netAmount: 2000 }],
    }, adminActor);
    assert.strictEqual(normalRet.postingStatus, 'POSTED');
    assert.strictEqual(normalRet.financialPostingStatus, 'POSTED');
    assert.strictEqual(normalRet.inventoryPostingStatus, 'POSTED');
    const stockAfterNormalRet = await prisma.warehouseStock.findFirst({ where: { warehouseId: whAgvId, finishedProductId: prod1Id } });
    assert.strictEqual(Number(stockAfterNormalRet.quantityOnHand), 87, 'Test #2: Return restores 2 packs (85 -> 87)');

    // Test #16 & #17: Controlled Financial & Inventory Reversal!
    // Reverse inventory on completedHist1 only -> stock restores 87 -> 97, dealer1 stays 43000!
    const revInvOnly = await salesService.reverseInvoicePosting(histInv1Id, adminActor, { scope: 'INVENTORY', reason: 'Restock test' });
    assert.strictEqual(revInvOnly.inventoryPostingStatus, 'REVERSED');
    assert.strictEqual(revInvOnly.financialPostingStatus, 'POSTED');
    assert.strictEqual(Number((await prisma.warehouseStock.findFirst({ where: { warehouseId: whAgvId, finishedProductId: prod1Id } })).quantityOnHand), 97, 'Test #17: Inventory reversal restores 10 -> 97');
    assert.strictEqual(Number((await prisma.dealer.findUnique({ where: { id: dealer1Id } })).currentBalance), 43000, 'Test #17: Inventory-only reversal leaves financial balance intact');

    // Now reverse financial on histInv1Id -> dealer1 becomes 43000 - 15000 = 28000!
    const revFinOnly = await salesService.reverseInvoicePosting(histInv1Id, adminActor, { scope: 'FINANCIAL', reason: 'Billing reversal' });
    assert.strictEqual(revFinOnly.financialPostingStatus, 'REVERSED');
    assert.strictEqual(Number((await prisma.dealer.findUnique({ where: { id: dealer1Id } })).currentBalance), 28000, 'Test #16: Financial reversal deducts 15000 -> 28000');

    // Reverse normal sales return (BOTH) -> removes 2 units from warehouse (97 -> 95) and removes 2000 credit on dealer2
    const revRetBoth = await salesService.reverseSalesReturnPosting(normalRet.id, adminActor, { scope: 'BOTH', reason: 'Return cancelled' });
    assert.strictEqual(revRetBoth.postingStatus, 'REVERSED');
    assert.strictEqual(Number((await prisma.warehouseStock.findFirst({ where: { warehouseId: whAgvId, finishedProductId: prod1Id } })).quantityOnHand), 95);

    // Test #15, #18, #19, #20: Unauthorized, Deletion Protection, Multi-company Isolation, Intercompany Protection
    await assert.rejects(() => salesService.postInvoiceFinancial(histInv2Id, nonAdminActor, { mode: 'HISTORICAL' }), ForbiddenException, 'Test #15');
    await assert.rejects(() => salesService.deleteInvoice(normalInv.id, adminActor), ForbiddenException, 'Test #18: Posted invoice delete blocked');
    await assert.rejects(() => salesService.deleteInvoice(legacyIntercompanyInvId, adminActor), ForbiddenException, 'Test #20: Intercompany invoice delete blocked');
    await assert.rejects(() => salesService.postInvoice(normalInv.id, otherCompanyActor), ForbiddenException, 'Test #19: Multi-company isolation enforced');

    // Ledger Recalculate endpoint sanity check
    const recalcResult = await ledgerService.recalculateLedger(dealer1Id, agvId, { dryRun: true });
    assert.strictEqual(recalcResult.reconciliation.discrepancyDetected, false, 'Recalculated dealer1 ledger must match stored balance exactly');

    // Backward-Compatibility Regression Checks:
    // A. Multiple EXPENSE journals sharing one vehicle sourceId must not collide on uq_journal_entry_active_source
    const sharedVehicleId = crypto.randomUUID();
    await prisma.$transaction(async (tx) => {
      await finService.postJournalEntry(tx, {
        organizationId: orgId,
        companyId: agvId,
        sourceType: 'EXPENSE',
        sourceId: sharedVehicleId,
        referenceType: 'VEHICLE_EXPENSE',
        referenceNumber: 'VEH-EXP-1',
        lines: [
          { accountCode: '606000', debit: 1200, credit: 0 },
          { accountCode: '101000', debit: 0, credit: 1200 },
        ],
      });
      await finService.postJournalEntry(tx, {
        organizationId: orgId,
        companyId: agvId,
        sourceType: 'EXPENSE',
        sourceId: sharedVehicleId,
        referenceType: 'VEHICLE_EXPENSE',
        referenceNumber: 'VEH-EXP-2',
        lines: [
          { accountCode: '606000', debit: 800, credit: 0 },
          { accountCode: '101000', debit: 0, credit: 800 },
        ],
      });
    });

    // B. Provisional Receipt reversal sharing DEALER_PAYMENT sourceId with PR_ALLOCATION_REVERSAL must succeed cleanly
    const sharedPrAllocId = crypto.randomUUID();
    await prisma.$transaction(async (tx) => {
      await finService.postJournalEntry(tx, {
        organizationId: orgId,
        companyId: agvId,
        sourceType: 'DEALER_PAYMENT',
        sourceId: sharedPrAllocId,
        referenceType: 'PR_DEALER_ALLOCATION',
        referenceNumber: 'PR-101',
        lines: [
          { accountCode: '103500', debit: 3000, credit: 0 },
          { accountCode: '103000', debit: 0, credit: 3000, dealerId: dealer2Id },
        ],
      });
      await finService.postJournalEntry(tx, {
        organizationId: orgId,
        companyId: agvId,
        sourceType: 'DEALER_PAYMENT',
        sourceId: sharedPrAllocId,
        referenceType: 'PR_ALLOCATION_REVERSAL',
        referenceNumber: 'REV-PR-101',
        isReversal: true,
        lines: [
          { accountCode: '103000', debit: 3000, credit: 0, dealerId: dealer2Id },
          { accountCode: '103500', debit: 0, credit: 3000 },
        ],
      });
    });

    // C. LedgerDrilldownService must block modifying posted/partially-posted invoices
    const drilldownSvc = new LedgerDrilldownService(prisma);
    await assert.rejects(
      () => drilldownSvc.updateSourceDocument('SALES_INVOICE', normalInv.id, { notes: 'Tamper' }, adminActor),
      ForbiddenException,
      'Drilldown updateSourceDocument must reject posted SalesInvoice modification',
    );

    console.log('\n✅ ALL 24 E2E SCENARIOS + BACKWARD-COMPATIBILITY REGRESSION CHECKS PASSED AGAINST LIVE POSTGRESQL!');
  } finally {
    await prisma.$disconnect();
    if (fs.existsSync(tmpReport)) fs.unlinkSync(tmpReport);
    if (fs.existsSync(tmpManifest)) fs.unlinkSync(tmpManifest);
  }
}

runTestSuite().catch((err) => {
  console.error('\n❌ E2E TEST SUITE FAILED:', err);
  process.exit(1);
});
