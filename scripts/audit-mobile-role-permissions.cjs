#!/usr/bin/env node
/**
 * SHEHSWAR ONE360 — Targeted Production Role Permission Audit & Update Script
 *
 * Strictly scopes changes to ONLY the two mobile roles:
 *   1. ROLE_SALES_OFFICER
 *   2. ROLE_BUSINESS_MANAGER (Regional Manager)
 *
 * NEVER touches ROLE_SUPER_ADMIN, ROLE_COMPANY_ADMIN, ROLE_ACCOUNTANT,
 * ROLE_WAREHOUSE_MASTER, ROLE_AREA_MANAGER, or any custom production roles.
 *
 * Usage:
 *   Read-only audit (default):
 *     node scripts/audit-mobile-role-permissions.cjs
 *
 *   Apply targeted changes (requires explicit DB name confirmation):
 *     node scripts/audit-mobile-role-permissions.cjs --apply --authorize-permissions=shehswar_one360
 */
'use strict';

const path = require('path');
const { PrismaClient } = require(path.resolve(__dirname, '../node_modules/@prisma/client'));

const TARGET_RULES = {
  ROLE_SALES_OFFICER: {
    mustHave: [
      'dealer:view',
      'sales_order:view',
      'sales_order:create',
      'sales_order:edit',
      'sales_order:submit',
      'invoice:view',
      'collection:view',
      'provisional_receipt:view',
      'provisional_receipt:create',
      'provisional_receipt:submit',
      'credit_control:view',
      'finished_product:view',
      'finished_batch:view',
      'warehouse:view',
      'report:view',
    ],
    mustNotHave: [
      'invoice:create',
      'invoice:edit',
      'invoice:delete',
      'collection:create',
      'collection:edit',
      'collection:delete',
      'provisional_receipt:approve',
      'provisional_receipt:edit',
      'provisional_receipt:delete',
      'sales_order:approve',
      'sales_order:reject',
      'sales_order:delete',
      'accounting:create',
      'accounting:edit',
      'accounting:delete',
    ],
  },
  ROLE_BUSINESS_MANAGER: {
    mustHave: [
      'dealer:view',
      'sales_order:view',
      'sales_order:approve',
      'sales_order:reject',
      'invoice:view',
      'collection:view',
      'provisional_receipt:view',
      'credit_control:view',
      'employee_cost:view',
      'employee_cost:approve',
      'finished_product:view',
      'finished_batch:view',
      'warehouse:view',
      'report:view',
      'report:print',
      'report:export',
    ],
    mustNotHave: [
      'dealer:modify_credit_limit',
      'dealer:approve_credit_override',
      'credit_control:approve',
      'credit_control:reject',
      'sales_order:modify_price',
      'invoice:create',
      'invoice:edit',
      'invoice:delete',
      'collection:create',
      'collection:edit',
      'collection:delete',
      'provisional_receipt:create',
      'provisional_receipt:edit',
      'provisional_receipt:delete',
      'provisional_receipt:approve',
      'accounting:create',
      'accounting:edit',
      'accounting:delete',
    ],
  },
};

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const authArg = argv.find((a) => a.startsWith('--authorize-permissions='));
  const authorizedDb = authArg ? authArg.split('=')[1] : '';
  return { apply, authorizedDb };
}

async function main() {
  const { apply, authorizedDb } = parseArgs(process.argv.slice(2));
  const prisma = new PrismaClient();
  try {
    const dbInfo = await prisma.$queryRawUnsafe('SELECT current_database() AS db');
    const currentDb = dbInfo?.[0]?.db || 'unknown';
    console.log(`\n=== SHEHSWAR ONE360 — Targeted Mobile Role Permission Audit ===`);
    console.log(`Database : ${currentDb}`);
    console.log(`Mode     : ${apply ? 'APPLY (Targeted ROLE_SALES_OFFICER + ROLE_BUSINESS_MANAGER only)' : 'READ-ONLY AUDIT'}\n`);

    if (apply && authorizedDb !== currentDb) {
      throw new Error(
        `Refusing to apply: --authorize-permissions="${authorizedDb}" does not match current_database()="${currentDb}".`,
      );
    }

    const allPerms = await prisma.permission.findMany({
      select: { id: true, code: true },
    });
    const permByCode = new Map(allPerms.map((p) => [p.code, p.id]));

    const roles = await prisma.role.findMany({
      where: { code: { in: Object.keys(TARGET_RULES) } },
      include: {
        rolePermissions: {
          include: { permission: { select: { id: true, code: true } } },
        },
      },
    });

    if (roles.length === 0) {
      console.log('No ROLE_SALES_OFFICER or ROLE_BUSINESS_MANAGER rows found in database.');
      return;
    }

    for (const role of roles) {
      const rule = TARGET_RULES[role.code];
      const existingCodes = new Set(role.rolePermissions.map((rp) => rp.permission.code));
      const toAdd = rule.mustHave.filter((c) => !existingCodes.has(c) && permByCode.has(c));
      const missingInCatalog = rule.mustHave.filter((c) => !permByCode.has(c));
      const toRemove = rule.mustNotHave.filter((c) => existingCodes.has(c));

      console.log(`Role: ${role.code} (${role.name}) [org=${role.organizationId}]`);
      console.log(`  Current permissions : ${existingCodes.size}`);
      console.log(`  Missing required    : ${toAdd.length ? toAdd.join(', ') : 'None'}`);
      if (missingInCatalog.length) {
        console.log(`  Not in Permission catalog (skip): ${missingInCatalog.join(', ')}`);
      }
      console.log(`  Excessive to revoke : ${toRemove.length ? toRemove.join(', ') : 'None'}`);

      if (apply && (toAdd.length > 0 || toRemove.length > 0)) {
        await prisma.$transaction(async (tx) => {
          if (toRemove.length > 0) {
            const removeIds = toRemove.map((c) => permByCode.get(c)).filter(Boolean);
            await tx.rolePermission.deleteMany({
              where: { roleId: role.id, permissionId: { in: removeIds } },
            });
          }
          if (toAdd.length > 0) {
            for (const code of toAdd) {
              const pid = permByCode.get(code);
              if (!pid) continue;
              await tx.rolePermission.upsert({
                where: { roleId_permissionId: { roleId: role.id, permissionId: pid } },
                create: { roleId: role.id, permissionId: pid },
                update: {},
              });
            }
          }
        });
        console.log(`  [APPLIED] Added ${toAdd.length}, revoked ${toRemove.length}.\n`);
      } else {
        console.log(`  [NO CHANGES APPLIED]\n`);
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('\n[ERROR]', err.message);
  process.exit(1);
});
