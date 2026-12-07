/**
 * SHEHSWAR ONE360 - Production Core Credentials Seed Script
 *
 * Seeds strictly:
 *   1. Super Administrator (admin@shehswar.com)
 *   2. Sales Officer (sales.officer@shehswar.com)
 *
 * Credentials:
 *   Admin:         admin@shehswar.com          / Shehswar@2026!
 *   Sales Officer: sales.officer@shehswar.com  / Shehswar@2026!
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { v7 as uuidv7 } from 'uuid';
import { STANDARD_ROLE_DEFINITIONS } from '@shehswar/types';
import { seedSystem } from './seeds/system.seed';

const prisma = new PrismaClient();

export async function seedAdmin() {
  console.log('🔐 Seeding Production Credentials (Admin & Sales Officer)...');

  const defaultPassword = process.env.INITIAL_ADMIN_PASSWORD || 'Shehswar@2026!';
  const passwordHash = await bcrypt.hash(defaultPassword, 10);

  // 1. Ensure Foundational Tenant, Organization & Primary Company (Shehswar Parent ONLY)
  let tenant = await prisma.platformTenant.findFirst({
    where: { code: 'TENANT-SHEHSWAR' },
  });
  if (!tenant) {
    tenant = await prisma.platformTenant.create({
      data: {
        code: 'TENANT-SHEHSWAR',
        name: 'Shehswar Enterprise Platform Tenant',
        isActive: true,
      },
    });
  }

  let org = await prisma.organization.findFirst({
    where: { code: 'ORG-SHEHSWAR-GRP' },
  });
  if (!org) {
    org = await prisma.organization.create({
      data: {
        tenantId: tenant.id,
        code: 'ORG-SHEHSWAR-GRP',
        name: 'Shehswar Group',
        legalName: 'Shehswar Group of Companies (Pvt) Ltd',
        taxId: '3124567-9',
        currency: 'PKR',
        country: 'Pakistan',
        isActive: true,
      },
    });
  }

  let company = await prisma.company.findFirst({
    where: { code: 'COMP-SHEHSWAR' },
  });
  if (!company) {
    company = await prisma.company.create({
      data: {
        organizationId: org.id,
        code: 'COMP-SHEHSWAR',
        name: 'Shehswar Group (Parent)',
        currency: 'PKR',
        country: 'Pakistan',
        isParent: true,
        isActive: true,
      },
    });
  }

  // Always ensure universal permissions exist cleanly (idempotent upsert)
  await seedSystem(prisma);

  const permissions = await prisma.permission.findMany();
  const permByCode = new Map(permissions.map((p) => [p.code, p]));

  // Ensure all standard RBAC roles exist (Admin, Accountant, Warehouse Master, Sales Officer, etc.)
  const roleByCode = new Map<string, any>();
  for (const roleDef of STANDARD_ROLE_DEFINITIONS) {
    let role = await prisma.role.findFirst({
      where: { organizationId: org.id, code: roleDef.code },
    });
    const isNewRole = !role;
    if (!role) {
      role = await prisma.role.create({
        data: {
          id: uuidv7(),
          organizationId: org.id,
          code: roleDef.code,
          name: roleDef.name,
          description: roleDef.description,
          isSystem: roleDef.isSystem,
        },
      });
    }
    roleByCode.set(roleDef.code, role);

    const existingLinksCount = await prisma.rolePermission.count({ where: { roleId: role.id } });
    // Populate permissions if newly created, currently empty, or full-access Admin/SuperAdmin role
    if (isNewRole || existingLinksCount === 0 || roleDef.grantAll || roleDef.grantAllNonTenant) {
      const targetPerms = roleDef.grantAll
        ? permissions
        : roleDef.grantAllNonTenant
          ? permissions.filter((p) => !p.code.startsWith('tenant:'))
          : roleDef.permissionCodes
              .map((code) => permByCode.get(code))
              .filter((p): p is NonNullable<typeof p> => Boolean(p));

      for (const perm of targetPerms) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
          update: {},
          create: { roleId: role.id, permissionId: perm.id },
        });
      }
    }
  }

  const superAdminRole = roleByCode.get('ROLE_SUPER_ADMIN')!;
  const salesOfficerRole = roleByCode.get('ROLE_SALES_OFFICER')!;

  // 3. Upsert Admin User
  const adminEmail = 'admin@shehswar.com';
  let adminUser = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (adminUser) {
    adminUser = await prisma.user.update({
      where: { email: adminEmail },
      data: {
        passwordHash,
        firstName: 'System',
        lastName: 'Administrator',
        isSuperAdmin: true,
        isActive: true,
        status: 'ACTIVE',
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    console.log(`✅ Admin user [${adminEmail}] updated and active.`);
  } else {
    adminUser = await prisma.user.create({
      data: {
        id: uuidv7(),
        organizationId: org.id,
        companyId: company.id,
        email: adminEmail,
        passwordHash,
        firstName: 'System',
        lastName: 'Administrator',
        isSuperAdmin: true,
        isActive: true,
        status: 'ACTIVE',
        failedLoginAttempts: 0,
      },
    });
    console.log(`✅ Admin user [${adminEmail}] created.`);
  }

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: adminUser.id, roleId: superAdminRole.id } },
    update: { companyId: company.id },
    create: { userId: adminUser.id, roleId: superAdminRole.id, companyId: company.id },
  });

  // 4. Upsert Sales Officer User
  const soEmail = 'sales.officer@shehswar.com';
  let soUser = await prisma.user.findUnique({ where: { email: soEmail } });
  if (soUser) {
    soUser = await prisma.user.update({
      where: { email: soEmail },
      data: {
        passwordHash,
        firstName: 'Sales',
        lastName: 'Officer',
        isSuperAdmin: false,
        isActive: true,
        status: 'ACTIVE',
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    console.log(`✅ Sales Officer user [${soEmail}] updated and active.`);
  } else {
    soUser = await prisma.user.create({
      data: {
        id: uuidv7(),
        organizationId: org.id,
        companyId: company.id,
        email: soEmail,
        passwordHash,
        firstName: 'Sales',
        lastName: 'Officer',
        isSuperAdmin: false,
        isActive: true,
        status: 'ACTIVE',
        failedLoginAttempts: 0,
      },
    });
    console.log(`✅ Sales Officer user [${soEmail}] created.`);
  }

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: soUser.id, roleId: salesOfficerRole.id } },
    update: { companyId: company.id },
    create: { userId: soUser.id, roleId: salesOfficerRole.id, companyId: company.id },
  });

  console.log('\n======================================================');
  console.log('🔑 PRODUCTION USERS SEEDED');
  console.log('======================================================');
  console.log(`1. Super Admin:   ${adminEmail}         | ${defaultPassword}`);
  console.log(`2. Sales Officer: ${soEmail} | ${defaultPassword}`);
  console.log('======================================================\n');
}

seedAdmin()
  .catch((e) => {
    console.error('❌ Failed to seed production credentials:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
