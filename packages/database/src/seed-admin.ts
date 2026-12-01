/**
 * SHEHSWAR ONE360
 * Production Core Credentials Seed Script
 *
 * Creates:
 * 1. Platform Tenant
 * 2. Organization
 * 3. Parent Company
 * 4. System Permissions
 * 5. Super Administrator
 * 6. Sales Officer
 */

import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { v7 as uuidv7 } from 'uuid';

const prisma = new PrismaClient();

export async function seedAdmin() {
  console.log('Starting Shehswar ONE360 production seed...');

  const defaultPassword = process.env.INITIAL_ADMIN_PASSWORD;

  if (!defaultPassword || defaultPassword.length < 12) {
    throw new Error(
      'INITIAL_ADMIN_PASSWORD must be configured in .env and contain at least 12 characters.'
    );
  }

  const passwordHash = await bcrypt.hash(defaultPassword, 12);

  // =====================================================
  // 1. PLATFORM TENANT
  // =====================================================

  let tenant = await prisma.platformTenant.findFirst({
    where: {
      code: 'TENANT-SHEHSWAR',
    },
  });

  if (!tenant) {
    tenant = await prisma.platformTenant.create({
      data: {
        code: 'TENANT-SHEHSWAR',
        name: 'Shehswar Enterprise Platform Tenant',
        isActive: true,
      },
    });

    console.log('Platform tenant created.');
  } else {
    console.log('Platform tenant already exists.');
  }

  // =====================================================
  // 2. ORGANIZATION
  // =====================================================

  let org = await prisma.organization.findFirst({
    where: {
      code: 'ORG-SHEHSWAR-GRP',
    },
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

    console.log('Organization created.');
  } else {
    console.log('Organization already exists.');
  }

  // =====================================================
  // 3. PARENT COMPANY
  // =====================================================

  let company = await prisma.company.findFirst({
    where: {
      code: 'COMP-SHEHSWAR',
    },
  });

  if (!company) {
    company = await prisma.company.create({
      data: {
        organizationId: org.id,
        code: 'COMP-SHEHSWAR',
        name: 'Shehswar Group (Parent)',
        isParent: true,
        isActive: true,
      },
    });

    console.log('Parent company created.');
  } else {
    console.log('Parent company already exists.');
  }

  // =====================================================
  // 4. SYSTEM PERMISSIONS
  // =====================================================

  const permCount = await prisma.permission.count();

  if (permCount === 0) {
    const { seedSystem } = await import('./seeds/system.seed');

    await seedSystem(prisma);

    console.log('System permissions created.');
  } else {
    console.log('System permissions already exist.');
  }

  // =====================================================
  // 5. SUPER ADMINISTRATOR ROLE
  // =====================================================

  let superAdminRole = await prisma.role.findFirst({
    where: {
      organizationId: org.id,
      code: 'ROLE_SUPER_ADMIN',
    },
  });

  if (!superAdminRole) {
    superAdminRole = await prisma.role.create({
      data: {
        id: uuidv7(),
        organizationId: org.id,
        code: 'ROLE_SUPER_ADMIN',
        name: 'Super Administrator',
        description:
          'Complete unrestricted access across all enterprise modules',
        isSystem: true,
      },
    });

    console.log('Super Administrator role created.');
  }

  // =====================================================
  // 6. SALES OFFICER ROLE
  // =====================================================

  let salesOfficerRole = await prisma.role.findFirst({
    where: {
      organizationId: org.id,
      code: 'ROLE_SALES_OFFICER',
    },
  });

  if (!salesOfficerRole) {
    salesOfficerRole = await prisma.role.create({
      data: {
        id: uuidv7(),
        organizationId: org.id,
        code: 'ROLE_SALES_OFFICER',
        name: 'Sales Officer / Field Officer',
        description:
          'Field execution: Dealer order booking, visit logging, territory performance',
        isSystem: false,
      },
    });

    console.log('Sales Officer role created.');
  }

  // =====================================================
  // 7. SALES OFFICER PERMISSIONS
  // =====================================================

  const permissions = await prisma.permission.findMany();

  const soPermCodes = [
    'dealer:view',
    'dealer:create',
    'dealer:edit',
    'dealer:export',
    'sales_order:view',
    'sales_order:create',
    'sales_order:edit',
    'sales_order:submit',
    'sales_order:export',
    'dealer_payment:view',
    'dealer_payment:create',
    'financial_transaction:view',
    'financial_transaction:create',
    'provisional_receipt:view',
    'provisional_receipt:create',
    'credit_limit:view',
    'credit_limit:check',
  ];

  const matchingPerms = permissions.filter((p) =>
    soPermCodes.includes(p.code)
  );

  for (const perm of matchingPerms) {
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: {
          roleId: salesOfficerRole.id,
          permissionId: perm.id,
        },
      },
      update: {},
      create: {
        roleId: salesOfficerRole.id,
        permissionId: perm.id,
      },
    });
  }

  console.log('Sales Officer permissions configured.');

  // =====================================================
  // 8. SUPER ADMINISTRATOR ACCOUNT
  // =====================================================

  const adminEmail = 'admin@shehswar.com';

  let adminUser = await prisma.user.findUnique({
    where: {
      email: adminEmail,
    },
  });

  if (adminUser) {
    console.log(
      `Admin user [${adminEmail}] already exists. Password unchanged.`
    );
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

    console.log(`Admin user [${adminEmail}] created.`);
  }

  await prisma.userRole.upsert({
    where: {
      userId_roleId: {
        userId: adminUser.id,
        roleId: superAdminRole.id,
      },
    },
    update: {
      companyId: company.id,
    },
    create: {
      userId: adminUser.id,
      roleId: superAdminRole.id,
      companyId: company.id,
    },
  });

  // =====================================================
  // 9. SALES OFFICER ACCOUNT
  // =====================================================

  const soEmail = 'sales.officer@shehswar.com';

  let soUser = await prisma.user.findUnique({
    where: {
      email: soEmail,
    },
  });

  if (soUser) {
    console.log(
      `Sales Officer [${soEmail}] already exists. Password unchanged.`
    );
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

    console.log(`Sales Officer [${soEmail}] created.`);
  }

  await prisma.userRole.upsert({
    where: {
      userId_roleId: {
        userId: soUser.id,
        roleId: salesOfficerRole.id,
      },
    },
    update: {
      companyId: company.id,
    },
    create: {
      userId: soUser.id,
      roleId: salesOfficerRole.id,
      companyId: company.id,
    },
  });

  // =====================================================
  // 10. SUCCESS MESSAGE
  // =====================================================

  console.log('');
  console.log('==========================================');
  console.log('SHEHSWAR ONE360 SEED COMPLETED');
  console.log('==========================================');
  console.log(`Administrator: ${adminEmail}`);
  console.log(`Sales Officer: ${soEmail}`);
  console.log('Passwords are not displayed for security.');
  console.log('==========================================');
}

seedAdmin()
  .catch((error) => {
    console.error('Failed to seed production credentials:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });