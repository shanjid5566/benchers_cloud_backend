import { jest } from '@jest/globals';
import { PrismaService } from '../../db/prisma.service';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';

describe('AuthService', () => {
  const authCfg = {
    accessSecret: 'test-access-secret-key-at-least-32-chars',
    refreshSecret: 'test-refresh-secret-key-at-least-32-chars',
    accessTtl: '15m',
    refreshTtl: '7d',
    issuer: 'branchers-cloud',
    audience: 'branchers-clients',
    tokenEncryptionKey: '0123456789abcdef0123456789abcdef',
  } as never;

  const tokenService = new TokenService(authCfg);

  const createPrismaMock = () => ({
    user: {
      findUnique: jest.fn<() => Promise<unknown>>(),
      create: jest.fn<() => Promise<unknown>>(),
    },
    refreshToken: {
      findUnique: jest.fn<() => Promise<unknown>>(),
      create: jest.fn<() => Promise<unknown>>(),
      update: jest.fn<() => Promise<unknown>>(),
      updateMany: jest.fn<() => Promise<unknown>>(),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  });

  it('registers a new user and issues a session', async () => {
    const prisma = createPrismaMock();
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 'u-1',
      email: 'dev@branchers.cloud',
      fullName: 'Dev',
      role: 'USER',
      status: 'ACTIVE',
    });
    prisma.refreshToken.create.mockResolvedValue({});

    const service = new AuthService(prisma as unknown as PrismaService, tokenService);
    const res = await service.register({
      email: 'DEV@BRANCHERS.CLOUD',
      password: 'Password123!',
      name: 'Dev',
    });

    expect(res.user.email).toBe('dev@branchers.cloud');
    expect(res.tokens.accessToken).toBeTruthy();
    expect(res.tokens.refreshToken).toBeTruthy();
    expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
  });

  it('revokes token family when a revoked refresh token is reused', async () => {
    const prisma = createPrismaMock();
    const service = new AuthService(prisma as unknown as PrismaService, tokenService);
    const issued = tokenService.signRefreshToken('u-1');

    prisma.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'u-1',
      familyId: 'fam-1',
      tokenHash: issued.tokenHash,
      revokedAt: new Date('2026-12-01T00:00:00Z'),
      expiresAt: new Date(Date.now() + 60_000),
      user: {
        id: 'u-1',
        email: 'dev@branchers.cloud',
        fullName: 'Dev',
        role: 'USER',
        status: 'ACTIVE',
      },
    });
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.refresh({ refreshToken: issued.token }),
    ).rejects.toThrow('Refresh token reuse detected');

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledTimes(1);
  });
});