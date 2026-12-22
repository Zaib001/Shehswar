/**
 * SHEHSWAR ONE360 - Passport JWT Strategy
 */
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { getConfig } from '@shehswar/config';
import { PrismaService } from '../../core/database/prisma.service';
import { AuthUser, JwtPayload } from '@shehswar/types';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly prisma: PrismaService) {
    const config = getConfig();
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.JWT_ACCESS_SECRET,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthUser> {
    // 1. Verify user exists and is active; ALWAYS fetch authoritative roles & permissions from DB
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        company: {
          select: { id: true, code: true, name: true, isParent: true, companyType: true },
        },
        organization: {
          select: { id: true, code: true, name: true },
        },
        userRoles: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('User account is inactive or no longer exists.');
    }

    // 2. Verify session is active, belongs to this user, and is not revoked
    if (!payload.sessionId) {
      throw new UnauthorizedException('Session has expired or was revoked.');
    }

    const session = await this.prisma.userSession.findUnique({
      where: { id: payload.sessionId },
    });

    if (
      !session ||
      (session.userId && session.userId !== user.id) ||
      session.isRevoked ||
      session.expiresAt < new Date()
    ) {
      throw new UnauthorizedException('Session has expired or was revoked.');
    }

    // 3. Assemble deduplicated roles and authoritative permissions fresh from PostgreSQL
    // (Never read permissions from the JWT payload)
    const rolesSet = new Set<string>();
    const permissionsSet = new Set<string>();

    for (const ur of user.userRoles) {
      rolesSet.add(ur.role.code);
      for (const rp of ur.role.rolePermissions) {
        permissionsSet.add(rp.permission.code);
      }
    }
    const roles = Array.from(rolesSet);

    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      isActive: user.isActive,
      isSuperAdmin: user.isSuperAdmin,
      organizationId: user.organizationId,
      companyId: user.companyId,
      company: user.company
        ? {
            id: user.company.id,
            code: user.company.code,
            name: user.company.name,
            isParent: user.company.isParent,
            companyType: (user.company as any).companyType,
          }
        : undefined,
      organization: user.organization
        ? {
            id: user.organization.id,
            code: user.organization.code,
            name: user.organization.name,
          }
        : undefined,
      sessionId: payload.sessionId,
      roles,
      permissions: Array.from(permissionsSet),
      context: {
        organizationId: user.organizationId,
        companyId: user.companyId,
      },
    };

    return authUser;
  }
}
