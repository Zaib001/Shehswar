/**
 * SHEHSWAR ONE360 - System Seed (Generic SaaS Reference Data)
 *
 * Seeds platform-wide permissions and required reference configurations.
 * Contains ZERO customer-specific or Shehswar-specific data.
 */
import { PrismaClient } from '@prisma/client';
import {
  Action,
  Resource,
  RBAC_STANDARD_ACTIONS,
  SENSITIVE_PERMISSION_DEFINITIONS,
} from '@shehswar/types';

export async function seedSystem(prisma: PrismaClient) {
  console.log('🔧 [System Seed] Seeding universal platform permissions & reference definitions...');

  const permissionsToSeed: {
    resource: string;
    action: string;
    code: string;
    isSensitive: boolean;
    description: string;
  }[] = [];

  // 1. Generate standard CRUD lifecycle permissions for all resources
  for (const resource of Object.values(Resource)) {
    for (const action of RBAC_STANDARD_ACTIONS) {
      permissionsToSeed.push({
        resource,
        action,
        code: `${resource}:${action}`,
        isSensitive: false,
        description: `Can ${action} ${resource}`,
      });
    }
  }

  // 2. Cross-company & sensitive domain-specific permissions
  for (const sp of SENSITIVE_PERMISSION_DEFINITIONS) {
    permissionsToSeed.push({
      resource: sp.resource,
      action: sp.action,
      code: sp.code,
      isSensitive: true,
      description: sp.description,
    });
  }

  for (const perm of permissionsToSeed) {
    await prisma.permission.upsert({
      where: { code: perm.code },
      update: {
        resource: perm.resource,
        action: perm.action,
        description: perm.description,
        isSensitive: perm.isSensitive,
      },
      create: {
        resource: perm.resource,
        action: perm.action,
        code: perm.code,
        description: perm.description,
        isSensitive: perm.isSensitive,
      },
    });
  }

  console.log(`✓ [System Seed] ${permissionsToSeed.length} permissions verified.`);
}

// Standalone runner
if (require.main === module) {
  const prisma = new PrismaClient();
  seedSystem(prisma)
    .then(async () => {
      await prisma.$disconnect();
    })
    .catch(async (e) => {
      console.error(e);
      await prisma.$disconnect();
      process.exit(1);
    });
}
