import { jest } from '@jest/globals';
import { MailService } from '../mail/mail.service';
import type { VerificationEmailPayload } from '../mail/mail.service';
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
      update: jest.fn<() => Promise<unknown>>(),
    },
    emailVerificationToken: {
      findUnique: jest.fn<() => Promise<unknown>>(),
      findFirst: jest.fn<() => Promise<unknown>>(),
      create: jest.fn<() => Promise<unknown>>(),
      update: jest.fn<() => Promise<unknown>>(),
      updateMany: jest.fn<() => Promise<unknown>>(),
    },
    mailOutbox: {
      updateMany: jest.fn<() => Promise<unknown>>(),
    },
    refreshToken: {
      findUnique: jest.fn<() => Promise<unknown>>(),
      create: jest.fn<() => Promise<unknown>>(),
      update: jest.fn<() => Promise<unknown>>(),
      updateMany: jest.fn<() => Promise<unknown>>(),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  });

  const createMailMock = () => ({
    enqueueVerificationEmail: jest
      .fn<(payload: VerificationEmailPayload) => Promise<void>>()
      .mockResolvedValue(),
  });

  it('registers a pending user and creates a verification token without issuing session tokens', async () => {
    const prisma = createPrismaMock();
    const mail = createMailMock();
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({
      id: 'u-1',
      email: 'dev@branchers.cloud',
      fullName: 'Dev',
      role: 'USER',
      status: 'PENDING_VERIFICATION',
    });
    prisma.emailVerificationToken.create.mockResolvedValue({});

    const service = new AuthService(
      prisma as unknown as PrismaService,
      tokenService,
      mail as unknown as MailService,
    );
    const res = await service.register({
      email: 'DEV@BRANCHERS.CLOUD',
      password: 'Password123!',
      name: 'Dev',
    });

    expect(res.user.email).toBe('dev@branchers.cloud');
    expect(res.user.status).toBe('PENDING_VERIFICATION');
    expect(res.verificationRequired).toBe(true);
    expect(prisma.emailVerificationToken.create).toHaveBeenCalledTimes(1);
    expect(mail.enqueueVerificationEmail).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction.mock.calls[0][0]).toHaveLength(3);
    const emailPayload = mail.enqueueVerificationEmail.mock.calls[0][0];
    expect(emailPayload.to).toBe('dev@branchers.cloud');
    expect(emailPayload.token).toMatch(/^[a-f0-9]{64}$/);
    expect(emailPayload.otp).toMatch(/^\d{6}$/);
    expect(emailPayload.expiresAt).toBeInstanceOf(Date);
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('blocks login for unverified accounts', async () => {
    const prisma = createPrismaMock();
    const mail = createMailMock();
    const service = new AuthService(
      prisma as unknown as PrismaService,
      tokenService,
      mail as unknown as MailService,
    );
    const passwordHash = tokenService.hashPassword('Password123!');

    prisma.user.findUnique.mockResolvedValue({
      id: 'u-1',
      email: 'dev@branchers.cloud',
      fullName: 'Dev',
      role: 'USER',
      status: 'PENDING_VERIFICATION',
      passwordHash,
    });

    await expect(
      service.login({
        email: 'dev@branchers.cloud',
        password: 'Password123!',
      }),
    ).rejects.toThrow('Account is not active');
  });

  it('verifies email with a valid unused token and marks user ACTIVE', async () => {
    const prisma = createPrismaMock();
    const mail = createMailMock();
    const service = new AuthService(
      prisma as unknown as PrismaService,
      tokenService,
      mail as unknown as MailService,
    );

    prisma.emailVerificationToken.findUnique.mockResolvedValue({
      id: 'vt-1',
      userId: 'u-1',
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      failedAttempts: 0,
    });
    prisma.emailVerificationToken.update.mockResolvedValue({});
    prisma.user.update.mockResolvedValue({});

    const res = await service.verifyEmail({ token: 'raw-verification-token' });

    expect(res).toEqual({ verified: true });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('verifies email with the six-digit OTP', async () => {
    const prisma = createPrismaMock();
    const mail = createMailMock();
    const service = new AuthService(
      prisma as unknown as PrismaService,
      tokenService,
      mail as unknown as MailService,
    );
    prisma.emailVerificationToken.findUnique.mockResolvedValue({
      id: 'vt-otp',
      userId: 'u-1',
      expiresAt: new Date(Date.now() + 60_000),
      usedAt: null,
      failedAttempts: 0,
    });
    prisma.emailVerificationToken.update.mockResolvedValue({});
    prisma.user.update.mockResolvedValue({});

    const result = await service.verifyEmail({
      email: 'dev@branchers.cloud',
      otp: '039271',
    });

    expect(result).toEqual({ verified: true });
    expect(prisma.emailVerificationToken.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          otpHash: tokenService.hashVerificationOtp(
            'dev@branchers.cloud',
            '039271',
          ),
        },
      }),
    );
  });

  it('counts incorrect OTP attempts for the active verification token', async () => {
    const prisma = createPrismaMock();
    const mail = createMailMock();
    const service = new AuthService(
      prisma as unknown as PrismaService,
      tokenService,
      mail as unknown as MailService,
    );
    prisma.emailVerificationToken.findUnique.mockResolvedValue(null);
    prisma.emailVerificationToken.findFirst.mockResolvedValue({
      id: 'vt-otp',
      failedAttempts: 0,
    });
    prisma.emailVerificationToken.updateMany.mockResolvedValue({ count: 1 });

    await expect(
      service.verifyEmail({
        email: 'dev@branchers.cloud',
        otp: '123456',
      }),
    ).rejects.toThrow('Invalid or already used verification code');
    expect(prisma.emailVerificationToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'vt-otp' }),
        data: { failedAttempts: { increment: 1 } },
      }),
    );
  });

  it('revokes token family when a revoked refresh token is reused', async () => {
    const prisma = createPrismaMock();
    const mail = createMailMock();
    const service = new AuthService(
      prisma as unknown as PrismaService,
      tokenService,
      mail as unknown as MailService,
    );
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
        fullName: null,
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