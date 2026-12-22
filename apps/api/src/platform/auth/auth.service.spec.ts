/**
 * SHEHSWAR ONE360 - Authentication, Compact JWT & Refresh Token Security Unit Tests
 */
import { UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { PrismaService } from '../../core/database/prisma.service';
import { JwtService } from '@nestjs/jwt';
import { getConfig } from '@shehswar/config';
import bcrypt from 'bcryptjs';

describe('AuthService Compact JWT, DB RBAC & Refresh Token Security', () => {
  let authService: AuthService;
  let mockPrisma: any;
  let mockJwtService: any;

  beforeEach(() => {
    mockPrisma = {
      user: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      userSession: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      company: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    mockJwtService = {
      sign: jest.fn().mockReturnValue('mock-jwt-token'),
      verify: jest.fn(),
    };

    authService = new AuthService(
      mockPrisma as unknown as PrismaService,
      mockJwtService as unknown as JwtService,
    );
  });

  const validUser = {
    id: 'user-001',
    email: 'finance@shehswar.com',
    isActive: true,
    organizationId: 'org-shehswar',
    companyId: 'comp-parent',
    userRoles: [],
  };

  it('Token Rotation: should issue a new token pair and rotate hashed token in session', async () => {
    const rawRefreshToken = 'valid-refresh-token-v1';
    const hashedToken = await bcrypt.hash(rawRefreshToken, 8);

    mockJwtService.verify.mockReturnValue({
      sub: 'user-001',
      sessionId: 'sess-001',
    });

    mockPrisma.user.findUnique.mockResolvedValue(validUser);
    mockPrisma.userSession.findUnique.mockResolvedValue({
      id: 'sess-001',
      userId: 'user-001',
      tokenHash: hashedToken,
      isRevoked: false,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    mockPrisma.userSession.update.mockResolvedValue({});

    const result = await authService.refreshToken(rawRefreshToken);

    expect(result.accessToken).toBeDefined();
    expect(result.refreshToken).toBeDefined();
    expect(mockPrisma.userSession.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'sess-001' },
        data: expect.objectContaining({
          tokenHash: expect.any(String),
          lastActiveAt: expect.any(Date),
        }),
      }),
    );
  });

  it('Token Reuse Detection: should reject and immediately revoke session if old/stolen token is presented', async () => {
    const alreadyRotatedToken = 'old-stolen-token-v0';
    // Session in DB has already rotated to v1
    const currentTokenHash = await bcrypt.hash('new-active-token-v1', 8);

    mockJwtService.verify.mockReturnValue({
      sub: 'user-001',
      sessionId: 'sess-001',
    });

    mockPrisma.user.findUnique.mockResolvedValue(validUser);
    mockPrisma.userSession.findUnique.mockResolvedValue({
      id: 'sess-001',
      userId: 'user-001',
      tokenHash: currentTokenHash, // Mismatch with alreadyRotatedToken!
      isRevoked: false,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    mockPrisma.userSession.update.mockResolvedValue({});

    await expect(authService.refreshToken(alreadyRotatedToken)).rejects.toThrow(
      UnauthorizedException,
    );

    // Verify session was revoked for security
    expect(mockPrisma.userSession.update).toHaveBeenCalledWith({
      where: { id: 'sess-001' },
      data: { isRevoked: true },
    });
  });

  it('Account Deactivation: prevents refresh when user account is deactivated', async () => {
    const rawRefreshToken = 'valid-token';
    mockJwtService.verify.mockReturnValue({ sub: 'user-001', sessionId: 'sess-001' });

    mockPrisma.user.findUnique.mockResolvedValue({
      ...validUser,
      isActive: false, // DEACTIVATED
    });

    mockPrisma.userSession.findUnique.mockResolvedValue({
      id: 'sess-001',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    await expect(authService.refreshToken(rawRefreshToken)).rejects.toThrow(ForbiddenException);
  });

  it('Session Revocation: rejects refresh if session was already revoked', async () => {
    const rawRefreshToken = 'valid-token';
    mockJwtService.verify.mockReturnValue({ sub: 'user-001', sessionId: 'sess-001' });

    mockPrisma.user.findUnique.mockResolvedValue(validUser);
    mockPrisma.userSession.findUnique.mockResolvedValue({
      id: 'sess-001',
      isRevoked: true, // ALREADY REVOKED
      expiresAt: new Date(Date.now() + 86400 * 1000),
    });

    await expect(authService.refreshToken(rawRefreshToken)).rejects.toThrow(UnauthorizedException);
  });

  it('Revoke All Sessions: invalidates all user sessions on password reset or admin revoke', async () => {
    mockPrisma.userSession.updateMany.mockResolvedValue({ count: 3 });

    await authService.revokeAllUserSessions('user-001');

    expect(mockPrisma.userSession.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-001', isRevoked: false },
      data: { isRevoked: true },
    });
  });

  it('Compact JWT Issuance: login & refresh issue < 1KB JWTs with ZERO embedded permissions even for 500-permission Admin roles', async () => {
    const realJwt = new JwtService({});
    const config = getConfig();
    const realAuth = new AuthService(mockPrisma as unknown as PrismaService, realJwt);

    const passwordHash = await bcrypt.hash('AdminPass@2026!', 6);
    const fiveHundredPerms = Array.from({ length: 500 }, (_, i) => ({
      permission: { code: `module_${i}:action_extended_permission_code_${i}` },
    }));

    const adminRecord = {
      id: '66857117-1a92-46b3-bc30-2056da2b4661',
      email: 'admin@shehswar.com',
      passwordHash,
      firstName: 'System',
      lastName: 'Admin',
      isActive: true,
      isSuperAdmin: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
      organizationId: '11111111-1111-4111-8111-111111111111',
      companyId: '22222222-2222-4222-8222-222222222222',
      organization: { id: '11111111-1111-4111-8111-111111111111', code: 'ORG-1', name: 'Shehswar Group' },
      company: {
        id: '22222222-2222-4222-8222-222222222222',
        code: 'COMP-SHEHSWAR',
        name: 'Shehswar Agro',
        isParent: true,
        companyType: 'PARENT_MANUFACTURING',
      },
      userRoles: [
        { role: { code: 'ROLE_SUPER_ADMIN', rolePermissions: fiveHundredPerms } },
        { role: { code: 'ROLE_SUPER_ADMIN', rolePermissions: [] } }, // duplicate role code
      ],
    };

    mockPrisma.user.findUnique.mockResolvedValue(adminRecord);
    mockPrisma.user.update.mockResolvedValue(adminRecord);
    mockPrisma.company.findMany.mockResolvedValue([adminRecord.company]);

    let storedSession: any = null;
    mockPrisma.userSession.create.mockImplementation(async ({ data }: any) => {
      storedSession = { ...data, isRevoked: false };
      return storedSession;
    });

    const loginRes = await realAuth.login({ email: 'admin@shehswar.com', password: 'AdminPass@2026!' });

    // 1. Access & Refresh tokens must stay strictly compact (< 1 KB vs 19,501-char incident)
    expect(loginRes.tokens.accessToken.length).toBeLessThan(1000);
    expect(loginRes.tokens.refreshToken.length).toBeLessThan(600);

    // 2. Decoded JWT must NEVER contain permissions array & must deduplicate roles
    const decodedLogin = realJwt.verify(loginRes.tokens.accessToken, { secret: config.JWT_ACCESS_SECRET }) as any;
    expect(decodedLogin.permissions).toBeUndefined();
    expect(decodedLogin.roles).toEqual(['ROLE_SUPER_ADMIN']);

    // 3. Login JSON body still returns full authoritative user context & company IDs
    expect(loginRes.user.companyId).toBe(adminRecord.companyId);
    expect(loginRes.user.organizationId).toBe(adminRecord.organizationId);
    expect((loginRes.user.permissions as string[]).length).toBe(500);
    expect(loginRes.user.authorizedCompanyIds).toEqual([adminRecord.companyId]);

    // 4. Refresh token rotation produces compact tokens AND catches reuse of rotated UUID JWT
    mockPrisma.userSession.findUnique.mockImplementation(async () => storedSession);
    mockPrisma.userSession.update.mockImplementation(async ({ data }: any) => {
      storedSession = { ...storedSession, ...data };
      return storedSession;
    });

    const rotated = await realAuth.refreshToken(loginRes.tokens.refreshToken);
    expect(rotated.accessToken.length).toBeLessThan(1000);
    expect(rotated.refreshToken.length).toBeLessThan(600);
    expect(rotated.refreshToken).not.toBe(loginRes.tokens.refreshToken);

    const decodedRefresh = realJwt.verify(rotated.accessToken, { secret: config.JWT_ACCESS_SECRET }) as any;
    expect(decodedRefresh.permissions).toBeUndefined();

    // Replaying the old UUID refresh token (> 72 bytes) must be detected and revoke the session!
    await expect(realAuth.refreshToken(loginRes.tokens.refreshToken)).rejects.toThrow(UnauthorizedException);
    expect(storedSession.isRevoked).toBe(true);
  });

  it('JwtStrategy: loads authoritative permissions fresh from DB when JWT has no permissions claim', async () => {
    const strategy = new JwtStrategy(mockPrisma as unknown as PrismaService);

    mockPrisma.user.findUnique.mockResolvedValue({
      id: 'user-db-1',
      email: 'accountant@agv.local',
      firstName: 'Ali',
      lastName: 'Accountant',
      isActive: true,
      isSuperAdmin: false,
      organizationId: 'org-1',
      companyId: 'comp-agv',
      company: { id: 'comp-agv', code: 'COMP-AGV', name: 'Agriventure Pakistan', isParent: false, companyType: 'CHILD_DISTRIBUTION' },
      organization: { id: 'org-1', code: 'ORG-1', name: 'Shehswar Group' },
      userRoles: [
        {
          role: {
            code: 'ROLE_ACCOUNTANT',
            rolePermissions: [
              { permission: { code: 'accounting:create' } },
              { permission: { code: 'provisional_receipt:create' } },
            ],
          },
        },
      ],
    });

    mockPrisma.userSession.findUnique.mockResolvedValue({
      id: 'sess-db-1',
      userId: 'user-db-1',
      isRevoked: false,
      expiresAt: new Date(Date.now() + 3600_000),
    });

    const authUser = await strategy.validate({
      sub: 'user-db-1',
      email: 'accountant@agv.local',
      organizationId: 'org-1',
      companyId: 'comp-agv',
      sessionId: 'sess-db-1',
      roles: ['ROLE_ACCOUNTANT'],
      // No permissions embedded in JWT!
    });

    expect(authUser.roles).toEqual(['ROLE_ACCOUNTANT']);
    expect(authUser.permissions).toEqual(['accounting:create', 'provisional_receipt:create']);
    expect(authUser.company?.companyType).toBe('CHILD_DISTRIBUTION');
  });
});
