/**
 * SHEHSWAR ONE360 - RBAC Guard
 */
import { Injectable, CanActivate, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY, ANY_PERMISSIONS_KEY } from '../decorators/require-permissions.decorator';
import { AuthUser } from '@shehswar/types';

@Injectable()
export class RbacGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const anyPermissions = this.reflector.getAllAndOverride<string[]>(ANY_PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const hasAllConstraint = Boolean(requiredPermissions && requiredPermissions.length > 0);
    const hasAnyConstraint = Boolean(anyPermissions && anyPermissions.length > 0);

    if (!hasAllConstraint && !hasAnyConstraint) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user as AuthUser | undefined;

    if (!user) {
      throw new ForbiddenException('User context missing');
    }

    // Super Admin has unrestricted bypass
    if (user.isSuperAdmin || user.roles?.includes('ROLE_SUPER_ADMIN')) {
      return true;
    }

    const userPermissions = Array.isArray(user.permissions) ? user.permissions : [];

    if (hasAllConstraint) {
      const hasAll = requiredPermissions!.every((perm) => userPermissions.includes(perm));
      if (!hasAll) {
        throw new ForbiddenException(
          `Insufficient permissions. Required: [${requiredPermissions!.join(', ')}]`,
        );
      }
    }

    if (hasAnyConstraint) {
      const hasAny = anyPermissions!.some((perm) => userPermissions.includes(perm));
      if (!hasAny) {
        throw new ForbiddenException(
          `Insufficient permissions. Required one of: [${anyPermissions!.join(', ')}]`,
        );
      }
    }

    return true;
  }
}
