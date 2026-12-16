#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 - Targeted Migration Safety & Preflight Verification Suite
 *
 * Strictly executes against isolated LOCAL test PostgreSQL database only
 * (`shehswar_one360_local_test`). Never connects to production.
 *
 * Covers Requirements 1-8:
 *   1. Complete baseline schema verification (all 122 tables, columns & enums;
 *      existence of `sales_invoices` alone or drifted columns must block baseline mark).
 *   2. Explicit BEGIN / COMMIT transaction boundaries in additive migration SQL
 *      causing full atomic rollback if duplicate exception triggers.
 *   3. Blocking exceptions (RAISE EXCEPTION) replacing warnings when duplicates
 *      prevent required partial unique indexes, preserving all existing duplicate rows.
 *   4. Read-only preflight mode reporting DB identity, schema compatibility,
 *      duplicate blockers, and legacy posting inconsistencies with zero mutations.
 *   5. Verification of actual legacy transaction types, intercompany records, and
 *      prior REV-/reversals behavior.
 *   6. Explicit authorization gate (--apply --authorize-migration=<dbName>)
 *      preventing un-authorized automatic migration execution.
 *   7. Previous-release (e0002f7 baseline column set) compatibility validation.
 *   8. Verification that historical financial posting never runs during migration.
 */
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const { PrismaClient } = require('@prisma/client');

const LOCAL_DB_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://postgres@localhost:5432/shehswar_one360_local_test';

const parsed = new URL(LOCAL_DB_URL);
if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) {
  throw new Error(`SAFETY ABORT: Refusing to run against non-local database host: ${parsed.hostname}`);
}
const DB_NAME = parsed.pathname.replace(/^\//, '');
const PSQL_EXE = 'C:\\Program Files\\PostgreSQL\\18\\bin\\psql.exe';

function resetLocalDb() {
  execSync(
    `"${PSQL_EXE}" -h localhost -U postgres -c "DROP DATABASE IF EXISTS ${DB_NAME};" -c "CREATE DATABASE ${DB_NAME};"`,
    { stdio: 'pipe' },
  );
}

function runGate(args, expectZero = true) {
  const repoRoot = path.resolve(__dirname, '..');
  const res = spawnSync('node', ['scripts/deploy-migrate-gate.cjs', ...args], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: LOCAL_DB_URL },
    encoding: 'utf8',
  });
  if (expectZero && res.status !== 0) {
    throw new Error(`Expected deploy-migrate-gate [${args.join(' ')}] to exit 0, got ${res.status}:\n${res.stdout}\n${res.stderr}`);
  }
  if (!expectZero && res.status === 0) {
    throw new Error(`Expected deploy-migrate-gate [${args.join(' ')}] to FAIL (non-zero), but exited 0:\n${res.stdout}`);
  }
  return res;
}

async function run() {
  const repoRoot = path.resolve(__dirname, '..');
  const baselineSqlPath = path.resolve(repoRoot, 'packages/database/prisma/migrations/20260101000000_baseline/migration.sql');
  const preflightReport = path.resolve(repoRoot, 'e2e-temp-preflight.migration-report.json');
  const applyReport = path.resolve(repoRoot, 'e2e-temp-apply.migration-report.json');
  const cleanFile = (p) => { if (fs.existsSync(p)) fs.unlinkSync(p); };
  cleanFile(preflightReport);
  cleanFile(applyReport);

  try {
    // -----------------------------------------------------------------------
    // TEST 1A: Existence of sales_invoices ALONE must NOT allow baseline mark
    // -----------------------------------------------------------------------
    console.log('\n[Test 1A] Partial schema with ONLY sales_invoices blocks baseline marking...');
    resetLocalDb();
    execSync(
      `"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1 -c "CREATE TABLE \\"sales_invoices\\" (\\"id\\" UUID PRIMARY KEY);"`,
      { stdio: 'pipe' },
    );

    runGate(['--mode=preflight', `--report=${preflightReport}`], false);
    const rep1a = JSON.parse(fs.readFileSync(preflightReport, 'utf8'));
    assert.strictEqual(rep1a.baselineVerification.state, 'INCOMPLETE_OR_DRIFTED_SCHEMA');
    assert.ok(rep1a.baselineVerification.missingTablesCount > 100, 'Must detect >100 missing baseline tables');
    assert.strictEqual(rep1a.readyToMigrate, false);

    // Even WITH explicit authorization, incomplete schema must refuse baseline marking
    const failApply1a = runGate(
      ['--mode=apply', '--apply', `--authorize-migration=${DB_NAME}`],
      false,
    );
    assert.match(String(failApply1a.stderr || '') + String(failApply1a.stdout || ''), /incomplete baseline schema|Refusing to mark/i);

    // -----------------------------------------------------------------------
    // TEST 1B: Full baseline minus ONE column (drifted column) must ALSO block
    // -----------------------------------------------------------------------
    console.log('[Test 1B] Full baseline missing a single column ("dealers"."city") blocks baseline marking...');
    resetLocalDb();
    execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1 -f "${baselineSqlPath}"`, { stdio: 'pipe' });
    execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1 -c "ALTER TABLE \\"dealers\\" DROP COLUMN \\"city\\";"`, { stdio: 'pipe' });

    runGate(['--mode=preflight', `--report=${preflightReport}`], false);
    const rep1b = JSON.parse(fs.readFileSync(preflightReport, 'utf8'));
    assert.strictEqual(rep1b.baselineVerification.state, 'INCOMPLETE_OR_DRIFTED_SCHEMA');
    assert.strictEqual(rep1b.baselineVerification.missingTablesCount, 0);
    assert.ok(rep1b.baselineVerification.missingColumns.includes('dealers.city'), 'Must catch missing dealers.city column');
    runGate(['--mode=apply', '--apply', `--authorize-migration=${DB_NAME}`], false);

    // -----------------------------------------------------------------------
    // TEST 2 & 3: Complete baseline + legacy data + read-only preflight + auth gate
    // -----------------------------------------------------------------------
    console.log('[Test 2 & 3] Seeding complete baseline with legacy tx types, IC, REV- reversals & duplicates...');
    resetLocalDb();
    execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1 -f "${baselineSqlPath}"`, { stdio: 'pipe' });

    const tenantId = crypto.randomUUID();
    const orgId = '66857117-1a92-46b3-bc30-2056da2b4661';
    const agvId = '01a23059-0d78-7185-888d-b26fa6c97820';
    const shwId = '01a23059-0d78-7185-888d-000000000001';
    const whAgv = crypto.randomUUID();
    const whShw = crypto.randomUUID();
    const dealerId = crypto.randomUUID();
    const dealerShw = crypto.randomUUID();
    const vendorId = crypto.randomUUID();
    const prodId = crypto.randomUUID();
    const prId = crypto.randomUUID();
    const allocId = crypto.randomUUID();
    const invGoodDup = crypto.randomUUID();
    const invIcId = crypto.randomUUID();
    const invDraftHist = crypto.randomUUID();
    const invBadLegacy = crypto.randomUUID();
    const dupLedger1 = crypto.randomUUID();
    const dupLedger2 = crypto.randomUUID();
    const dupJe1 = crypto.randomUUID();
    const dupJe2 = crypto.randomUUID();

    const seedSql = `
      INSERT INTO "platform_tenants" ("id","code","name","updatedAt") VALUES ('${tenantId}','SHW','Platform',NOW());
      INSERT INTO "organizations" ("id","tenantId","code","name","updatedAt") VALUES ('${orgId}','${tenantId}','SHW','Shehswar Group',NOW());
      INSERT INTO "companies" ("id","organizationId","code","name","isParent","updatedAt") VALUES
        ('${shwId}','${orgId}','SHW','Shehswar',true,NOW()),
        ('${agvId}','${orgId}','AGV','Agriventure Pakistan',false,NOW());
      INSERT INTO "warehouses" ("id","companyId","code","name","updatedAt") VALUES
        ('${whAgv}','${agvId}','WH-AGV','AGV WH',NOW()),
        ('${whShw}','${shwId}','WH-SHW','SHW WH',NOW());
      INSERT INTO "dealers" ("id","organizationId","companyId","code","name","phone","currentBalance","updatedAt") VALUES
        ('${dealerId}','${orgId}','${agvId}','D-01','Dealer One','03001234567',0,NOW()),
        ('${dealerShw}','${orgId}','${shwId}','D-IC','AGV Intercompany Dealer','03000000000',0,NOW());
      INSERT INTO "vendors" ("id","organizationId","companyId","code","name","updatedAt") VALUES
        ('${vendorId}','${orgId}','${agvId}','V-SHW','Shehswar Mfg',NOW());
      INSERT INTO "finished_products" ("id","organizationId","companyId","productCode","productName","updatedAt") VALUES
        ('${prodId}','${orgId}','${agvId}','FP-1','Test Product',NOW());
      INSERT INTO "accounts" ("id","organizationId","companyId","accountCode","accountName","accountType","category","isSystem","updatedAt") VALUES
        ('${crypto.randomUUID()}','${orgId}','${agvId}','103000','AR','ASSET','CURRENT_ASSET',true,NOW()),
        ('${crypto.randomUUID()}','${orgId}','${agvId}','401000','Sales','REVENUE','OPERATING_REVENUE',true,NOW());

      -- Historical DRAFT invoice (must stay untouched after migration!)
      INSERT INTO "sales_invoices" ("id","organizationId","companyId","invoiceNumber","dealerId","warehouseId","invoiceDate","postingStatus","grossAmount","netAmount","updatedAt") VALUES
        ('${invDraftHist}','${orgId}','${agvId}','AGV-DRAFT-1','${dealerId}','${whAgv}','2026-11-10T00:00:00Z','DRAFT',5000,5000,NOW());

      -- Legacy POSTED inconsistent invoice (no ledger/journal/stock)
      INSERT INTO "sales_invoices" ("id","organizationId","companyId","invoiceNumber","dealerId","warehouseId","invoiceDate","postingStatus","grossAmount","netAmount","postedAt","updatedAt") VALUES
        ('${invBadLegacy}','${orgId}','${agvId}','LEG-MISS-1','${dealerId}','${whAgv}','2026-10-10T00:00:00Z','POSTED',1000,1000,NOW(),NOW());

      -- Intercompany sales invoice + linked child purchase invoice + SALE stock ledger row
      INSERT INTO "sales_invoices" ("id","organizationId","companyId","invoiceNumber","dealerId","warehouseId","invoiceDate","postingStatus","grossAmount","netAmount","notes","postedAt","updatedAt") VALUES
        ('${invIcId}','${orgId}','${shwId}','IC-INV-01','${dealerShw}','${whShw}','2026-11-01T00:00:00Z','POSTED',4000,4000,'[INTERCOMPANY_TRANSFER] {"tx":1}',NOW(),NOW());
      INSERT INTO "purchase_invoices" ("id","organizationId","companyId","voucherNumber","date","vendorInvoiceNo","vendorId","warehouseId","grossAmount","netAmount","postingStatus","updatedAt") VALUES
        ('${crypto.randomUUID()}','${orgId}','${agvId}','IC-PI-01','2026-11-01T00:00:00Z','IC-INV-01','${vendorId}','${whAgv}',4000,4000,'POSTED',NOW());
      INSERT INTO "stock_ledger_entries" ("id","organizationId","companyId","warehouseId","transactionType","referenceId","referenceNumber","itemType","finishedProductId","quantityChange","quantityAfter","salesInvoiceId") VALUES
        ('${crypto.randomUUID()}','${orgId}','${shwId}','${whShw}','SALE','${invIcId}','IC-INV-01','FINISHED_PRODUCT','${prodId}',-10,90,'${invIcId}');

      -- Legacy PR + REV- reversal journal rows (valid legacy reversal behavior — must NOT be flagged as duplicate!)
      INSERT INTO "dealer_ledger_entries" ("id","organizationId","companyId","dealerId","entryType","referenceId","voucherNumber","debit","credit","runningBalance","entryDate") VALUES
        ('${crypto.randomUUID()}','${orgId}','${agvId}','${dealerId}','OPENING_BALANCE','${dealerId}','OB-1',1000,0,1000,'2026-10-01T00:00:00Z'),
        ('${crypto.randomUUID()}','${orgId}','${agvId}','${dealerId}','PR_ALLOCATION','${prId}','PR-1',0,500,500,'2026-10-02T00:00:00Z'),
        ('${crypto.randomUUID()}','${orgId}','${agvId}','${dealerId}','PR_REVERSAL','${prId}','REV-PR-1',500,0,1000,'2026-10-03T00:00:00Z');
      INSERT INTO "journal_entries" ("id","organizationId","companyId","entryNumber","entryDate","sourceType","sourceId","referenceNumber","totalDebit","totalCredit","status","updatedAt") VALUES
        ('${crypto.randomUUID()}','${orgId}','${agvId}','CR-PR-1','2026-10-02T00:00:00Z','DEALER_PAYMENT','${allocId}','PR-1-D01',500,500,'POSTED',NOW()),
        ('${crypto.randomUUID()}','${orgId}','${agvId}','REV-CR-PR-1','2026-10-03T00:00:00Z','DEALER_PAYMENT','${allocId}','REV-PR-1',500,500,'POSTED',NOW());

      -- Existing DUPLICATE entries blocking uq_dealer_ledger_active_sale_invoice & uq_journal_entry_active_source
      INSERT INTO "sales_invoices" ("id","organizationId","companyId","invoiceNumber","dealerId","warehouseId","invoiceDate","postingStatus","grossAmount","netAmount","postedAt","updatedAt") VALUES
        ('${invGoodDup}','${orgId}','${agvId}','DUP-INV-1','${dealerId}','${whAgv}','2026-10-15T00:00:00Z','POSTED',2000,2000,NOW(),NOW());
      INSERT INTO "dealer_ledger_entries" ("id","organizationId","companyId","dealerId","entryType","referenceId","voucherNumber","debit","credit","runningBalance","entryDate","salesInvoiceId") VALUES
        ('${dupLedger1}','${orgId}','${agvId}','${dealerId}','SALE_INVOICE','${invGoodDup}','DUP-INV-1',2000,0,3000,'2026-10-15T00:00:00Z','${invGoodDup}'),
        ('${dupLedger2}','${orgId}','${agvId}','${dealerId}','SALE_INVOICE','${invGoodDup}','DUP-INV-1-DUP',2000,0,5000,'2026-10-15T00:00:00Z','${invGoodDup}');
      INSERT INTO "journal_entries" ("id","organizationId","companyId","entryNumber","entryDate","sourceType","sourceId","referenceNumber","totalDebit","totalCredit","status","updatedAt") VALUES
        ('${dupJe1}','${orgId}','${agvId}','JV-DUP-1','2026-10-15T00:00:00Z','SALES_INVOICE','${invGoodDup}','DUP-INV-1',2000,2000,'POSTED',NOW()),
        ('${dupJe2}','${orgId}','${agvId}','JV-DUP-2','2026-10-15T00:00:00Z','SALES_INVOICE','${invGoodDup}','DUP-INV-1',2000,2000,'POSTED',NOW());
    `;
    execSync(`"${PSQL_EXE}" "${LOCAL_DB_URL}" -v ON_ERROR_STOP=1`, { input: seedSql, stdio: 'pipe' });

    // Read-only preflight detects complete baseline + duplicates + legacy types + IC + inconsistency
    runGate(['--mode=preflight', `--report=${preflightReport}`], false);
    const rep3 = JSON.parse(fs.readFileSync(preflightReport, 'utf8'));
    assert.strictEqual(rep3.databaseIdentity.databaseName, DB_NAME);
    assert.strictEqual(rep3.baselineVerification.state, 'UNMARKED_COMPLETE_LEGACY_SCHEMA');
    assert.strictEqual(rep3.baselineVerification.complete, true);
    assert.strictEqual(rep3.duplicateCheck.hasDuplicates, true);
    assert.strictEqual(rep3.duplicateCheck.dealerLedgerSaleInvoiceDuplicates.length, 1);
    assert.strictEqual(rep3.duplicateCheck.journalEntryActiveSourceDuplicates.length, 1);
    assert.strictEqual(rep3.legacyTransactionsReport.intercompanyInvoices.total, 1);
    assert.strictEqual(rep3.legacyTransactionsReport.intercompanyInvoices.linkedPurchaseInvoices, 1);
    assert.strictEqual(rep3.legacyTransactionsReport.intercompanyInvoices.postedWithoutStock, 0);
    assert.strictEqual(rep3.legacyTransactionsReport.reversalSummary.ledgerReversalRows, 1);
    assert.strictEqual(rep3.legacyTransactionsReport.reversalSummary.journalReversalOrRevPrefixedRows, 1);
    assert.ok(rep3.inconsistencySummary.postedInvoicesMissingLedgerOrJournal >= 1);
    assert.strictEqual(rep3.historicalPostingExecuted, false);

    // Req #6: Unauthorized apply checks MUST refuse cleanly!
    runGate([], false); // default mode with pending migration -> exits 1
    runGate(['--mode=apply'], false); // missing --apply
    runGate(['--mode=apply', '--apply'], false); // missing --authorize-migration
    runGate(['--mode=apply', '--apply', '--authorize-migration=WRONG_DB_NAME'], false);
    // Gate apply with preflight blockers MUST abort before resolving/deploying!
    runGate(['--mode=apply', '--apply', `--authorize-migration=${DB_NAME}`], false);

    // -----------------------------------------------------------------------
    // TEST 4: Direct SQL / Prisma migrate deploy WITH duplicates ->
    //         RAISE EXCEPTION blocks migration AND BEGIN/COMMIT rolls back completely!
    // -----------------------------------------------------------------------
    console.log('[Test 4] Verifying BEGIN/COMMIT atomic rollback when blocking RAISE EXCEPTION triggers on duplicates...');
    const additiveSqlPath = path.resolve(repoRoot, 'packages/database/prisma/migrations/20261215120000_historical_financial_posting_and_idempotency/migration.sql');
    // 4A. Direct SQL execution surfaces exact BLOCKING IDEMPOTENCY ERROR and rolls back BEGIN transaction
    const psqlFail = spawnSync(
      PSQL_EXE,
      [LOCAL_DB_URL, '-v', 'ON_ERROR_STOP=1', '-f', additiveSqlPath],
      { cwd: repoRoot, encoding: 'utf8' },
    );
    assert.notStrictEqual(psqlFail.status, 0, 'Direct SQL migration must abort cleanly on duplicate records');
    assert.match(String(psqlFail.stderr || '') + String(psqlFail.stdout || ''), /BLOCKING IDEMPOTENCY ERROR/i);

    // 4B. Prisma migrate deploy also aborts & rolls back atomically on duplicates
    execSync(
      `npx prisma migrate resolve --applied 20260101000000_baseline --schema=packages/database/prisma/schema.prisma`,
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, stdio: 'pipe' },
    );
    const migrateFail = spawnSync(
      'npx',
      ['prisma', 'migrate', 'deploy', '--schema=packages/database/prisma/schema.prisma'],
      { cwd: repoRoot, env: { ...process.env, DATABASE_URL: LOCAL_DB_URL }, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    assert.notStrictEqual(migrateFail.status, 0, 'prisma migrate deploy must abort cleanly on duplicate records');
    assert.match(String(migrateFail.stderr || '') + String(migrateFail.stdout || ''), /BLOCKING IDEMPOTENCY ERROR|current transaction is aborted/i);

    const prismaCheckRollback = new PrismaClient({ datasources: { db: { url: LOCAL_DB_URL } } });
    await prismaCheckRollback.$connect();
    try {
      const colsAfterRollback = await prismaCheckRollback.$queryRaw`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'sales_invoices' AND column_name = 'financialPostingStatus'
      `;
      assert.strictEqual(colsAfterRollback.length, 0, 'Rollback must remove financialPostingStatus column completely');

      const auditTableAfterRollback = await prismaCheckRollback.$queryRaw`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'document_posting_audits'
      `;
      assert.strictEqual(auditTableAfterRollback.length, 0, 'Rollback must remove document_posting_audits table completely');

      const preservedDupLedger = await prismaCheckRollback.$queryRaw`
        SELECT id FROM "dealer_ledger_entries" WHERE "id" IN (${dupLedger1}::uuid, ${dupLedger2}::uuid)
      `;
      assert.strictEqual(preservedDupLedger.length, 2, 'Existing duplicate ledger rows must be 100% preserved');

      // Remove failed _prisma_migrations entry & test duplicates manually (simulating DBA cleanup)
      await prismaCheckRollback.$executeRawUnsafe(
        `DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261215120000_historical_financial_posting_and_idempotency' AND "finished_at" IS NULL`,
      );
      await prismaCheckRollback.$executeRawUnsafe(`DELETE FROM "dealer_ledger_entries" WHERE "id" = '${dupLedger2}'`);
      await prismaCheckRollback.$executeRawUnsafe(`DELETE FROM "journal_entries" WHERE "id" = '${dupJe2}'`);
      // Add SALE stock entry for DUP-INV-1 so it's consistent
      await prismaCheckRollback.$executeRawUnsafe(
        `INSERT INTO "stock_ledger_entries" ("id","organizationId","companyId","warehouseId","transactionType","referenceId","referenceNumber","itemType","finishedProductId","quantityChange","quantityAfter","salesInvoiceId") VALUES ('${crypto.randomUUID()}','${orgId}','${agvId}','${whAgv}','SALE','${invGoodDup}','DUP-INV-1','FINISHED_PRODUCT','${prodId}',-2,98,'${invGoodDup}')`,
      );
    } finally {
      await prismaCheckRollback.$disconnect();
    }

    // -----------------------------------------------------------------------
    // TEST 5: Clean Authorized Migration + Verify Partial Unique Indexes & Reconciliations
    // -----------------------------------------------------------------------
    console.log('[Test 5] Running clean authorized migration gate apply & verifying DB state...');
    runGate(
      ['--mode=apply', '--apply', `--authorize-migration=${DB_NAME}`, `--report=${applyReport}`],
      true,
    );
    const repApply = JSON.parse(fs.readFileSync(applyReport, 'utf8'));
    assert.strictEqual(repApply.mode, 'APPLY_COMPLETED_VERIFIED');
    assert.strictEqual(repApply.schemaCompatibility.newApiReleaseReady, true);
    assert.strictEqual(repApply.schemaCompatibility.missingUniqueIndexes.length, 0);
    assert.strictEqual(repApply.historicalPostingExecuted, false);

    // -----------------------------------------------------------------------
    // TEST 6: Default read-only preflight passes + Previous-Release (e0002f7) compatibility
    // -----------------------------------------------------------------------
    console.log('[Test 6] Testing post-migration default preflight & e0002f7 previous-release SQL compatibility...');
    runGate([], true); // Now passes cleanly (exit 0) with zero flags!

    const prismaPost = new PrismaClient({ datasources: { db: { url: LOCAL_DB_URL } } });
    await prismaPost.$connect();
    try {
      // Historical DRAFT invoice MUST still be PENDING (zero auto-posting!)
      const draftInv = await prismaPost.salesInvoice.findUnique({ where: { id: invDraftHist } });
      assert.strictEqual(draftInv.postingStatus, 'DRAFT');
      assert.strictEqual(draftInv.financialPostingStatus, 'PENDING');
      assert.strictEqual(draftInv.inventoryPostingStatus, 'PENDING');
      assert.strictEqual(await prismaPost.dealerLedgerEntry.count({ where: { salesInvoiceId: invDraftHist } }), 0);

      // Legacy inconsistent POSTED invoice MUST be flagged without fabricating ledger entries
      const badInv = await prismaPost.salesInvoice.findUnique({ where: { id: invBadLegacy } });
      assert.strictEqual(badInv.financialPostingStatus, 'PENDING');
      assert.strictEqual(badInv.postingInconsistent, true);

      // Intercompany invoice with stock is cleanly reconciled without false financial inconsistency
      const icInv = await prismaPost.salesInvoice.findUnique({ where: { id: invIcId } });
      assert.strictEqual(icInv.inventoryPostingStatus, 'POSTED');
      assert.strictEqual(icInv.postingInconsistent, false);

      // Duplicate insert attempted directly via SQL (simulating race or legacy bug) MUST be rejected by partial unique index (SQLSTATE 23505)!
      await assert.rejects(
        () =>
          prismaPost.$executeRawUnsafe(
            `INSERT INTO "dealer_ledger_entries" ("id","organizationId","companyId","dealerId","entryType","referenceId","voucherNumber","debit","credit","runningBalance","salesInvoiceId") VALUES ('${crypto.randomUUID()}','${orgId}','${agvId}','${dealerId}','SALE_INVOICE','${invGoodDup}','DUP-RETRY',2000,0,5000,'${invGoodDup}')`,
          ),
        (err) => err?.meta?.code === '23505' || /23505|uq_dealer_ledger_active_sale_invoice|already exists/i.test(String(err)),
      );

      // Previous release e0002f7 INSERT omitting all additive columns uses PostgreSQL DEFAULTs cleanly
      const oldStyleInvId = crypto.randomUUID();
      await prismaPost.$executeRawUnsafe(
        `INSERT INTO "sales_invoices" ("id","organizationId","companyId","invoiceNumber","dealerId","warehouseId","invoiceDate","postingStatus","grossAmount","netAmount","updatedAt") VALUES ('${oldStyleInvId}','${orgId}','${agvId}','OLD-REL-01','${dealerId}','${whAgv}','2026-12-10T00:00:00Z','POSTED',1500,1500,NOW())`,
      );
      const oldInvFetched = await prismaPost.salesInvoice.findUnique({ where: { id: oldStyleInvId } });
      assert.strictEqual(oldInvFetched.financialPostingStatus, 'PENDING');
      assert.strictEqual(oldInvFetched.inventoryPostingStatus, 'PENDING');

      // Previous release e0002f7 Provisional Receipt reversal (REV-PR-2 without setting isReversal column) works alongside initial PR journal!
      const oldPrAllocId = crypto.randomUUID();
      await prismaPost.$executeRawUnsafe(
        `INSERT INTO "journal_entries" ("id","organizationId","companyId","entryNumber","entryDate","sourceType","sourceId","referenceNumber","totalDebit","totalCredit","status","updatedAt") VALUES ('${crypto.randomUUID()}','${orgId}','${agvId}','CR-OLD-1','2026-12-10T00:00:00Z','DEALER_PAYMENT','${oldPrAllocId}','PR-OLD-1',300,300,'POSTED',NOW())`,
      );
      await prismaPost.$executeRawUnsafe(
        `INSERT INTO "journal_entries" ("id","organizationId","companyId","entryNumber","entryDate","sourceType","sourceId","referenceNumber","totalDebit","totalCredit","status","updatedAt") VALUES ('${crypto.randomUUID()}','${orgId}','${agvId}','REV-OLD-1','2026-12-10T00:00:00Z','DEALER_PAYMENT','${oldPrAllocId}','REV-PR-OLD-1',300,300,'POSTED',NOW())`,
      );
    } finally {
      await prismaPost.$disconnect();
    }

    console.log('\n✅ ALL TARGETED MIGRATION SAFETY & COMPATIBILITY TESTS PASSED!');
  } finally {
    cleanFile(preflightReport);
    cleanFile(applyReport);
  }
}

run().catch((err) => {
  console.error('\n❌ MIGRATION SAFETY TEST SUITE FAILED:', err);
  process.exit(1);
});
