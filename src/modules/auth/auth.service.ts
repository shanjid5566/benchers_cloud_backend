import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomInt, randomUUID } from 'crypto';
import { PrismaService } from '../../db/prisma.service';
import { AppError } from '../../common/errors/app.error';
import { MailService } from '../mail/mail.service';
import type { VerificationEmailPayload } from '../mail/mail.service';
import {
  LoginInput,
  RefreshTokenInput,
  RegisterInput,
  ResendVerificationInput,
  VerifyEmailInput,
} from './dto/auth.schemas';
import { TokenService, UserRole } from './token.service';

const MAX_VERIFICATION_OTP_ATTEMPTS = 5;

interface VerificationRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
  failedAttempts: number;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
}

export interface AuthUserSummary {
  id: string;
  email: string;
  name: string | null;
  role: UserRole;
  status: string;
}

export interface AuthSessionResponse {
  user: AuthUserSummary;
  tokens: AuthTokens;
}

export interface RegisterResponse {
  user: AuthUserSummary;
  verificationRequired: true;
  message: string;
}

// Handles registration, email verification, credential login, refresh rotation, and revocation.
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenService: TokenService,
    private readonly mailService: MailService,
  ) {}

  async register(input: RegisterInput): Promise<RegisterResponse> {
    const email = input.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new AppError('Email is already registered', 409, 'CONFLICT');
    }

    const passwordHash = this.tokenService.hashPassword(input.password);

    const userId = randomUUID();
    const verification = this.buildVerificationPayload(userId, email);
    const [user] = await this.prisma.$transaction([
      this.prisma.user.create({
        data: {
          id: userId,
          email,
          passwordHash,
          fullName: input.name?.trim() || '',
          role: 'USER',
          status: 'PENDING_VERIFICATION',
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
        },
      }),
      this.prisma.emailVerificationToken.create({
        data: verification.tokenRecord,
      }),
      this.mailService.enqueueVerificationEmail(verification.email),
    ]);

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.fullName || null,
        role: user.role as UserRole,
        status: user.status,
      },
      verificationRequired: true,
      message: 'Verification email queued for delivery',
    };
  }

  async verifyEmail(input: VerifyEmailInput): Promise<{ verified: boolean }> {
    const now = new Date();
    let record: VerificationRecord | null;
    let isOtpVerification = false;

    if (input.token) {
      const tokenHash = this.tokenService.hashToken(input.token.trim());
      record = await this.prisma.emailVerificationToken.findUnique({
        where: { tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
          failedAttempts: true,
        },
      });
    } else if (input.email && input.otp) {
      isOtpVerification = true;
      const email = input.email.trim().toLowerCase();
      const otpHash = this.tokenService.hashVerificationOtp(email, input.otp);
      record = await this.prisma.emailVerificationToken.findUnique({
        where: { otpHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
          failedAttempts: true,
        },
      });

      if (!record) {
        const activeRecord = await this.prisma.emailVerificationToken.findFirst({
          where: {
            user: { email },
            usedAt: null,
            expiresAt: { gt: now },
          },
          orderBy: { createdAt: 'desc' },
          select: { id: true, failedAttempts: true },
        });

        if (
          activeRecord &&
          activeRecord.failedAttempts < MAX_VERIFICATION_OTP_ATTEMPTS
        ) {
          await this.prisma.emailVerificationToken.updateMany({
            where: {
              id: activeRecord.id,
              usedAt: null,
              failedAttempts: { lt: MAX_VERIFICATION_OTP_ATTEMPTS },
            },
            data: { failedAttempts: { increment: 1 } },
          });
        }
      }
    } else {
      throw new AppError('Invalid verification request', 400, 'BAD_REQUEST');
    }

    if (!record || record.usedAt) {
      throw new AppError(
        'Invalid or already used verification code',
        400,
        'BAD_REQUEST',
      );
    }

    if (record.expiresAt.getTime() <= Date.now()) {
      throw new AppError(
        'Verification token has expired',
        400,
        'BAD_REQUEST',
      );
    }

    if (
      isOtpVerification &&
      record.failedAttempts >= MAX_VERIFICATION_OTP_ATTEMPTS
    ) {
      throw new AppError(
        'Too many incorrect OTP attempts; request a new verification email',
        400,
        'BAD_REQUEST',
      );
    }

    await this.prisma.$transaction([
      this.prisma.emailVerificationToken.update({
        where: { id: record.id },
        data: { usedAt: now },
      }),
      this.prisma.user.update({
        where: { id: record.userId },
        data: {
          status: 'ACTIVE',
          emailVerifiedAt: now,
        },
      }),
    ]);

    return { verified: true };
  }

  async resendVerification(
    input: ResendVerificationInput,
  ): Promise<{ sent: boolean; message: string }> {
    const email = input.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        status: true,
        emailVerifiedAt: true,
      },
    });

    if (!user || user.emailVerifiedAt || user.status === 'ACTIVE') {
      return {
        sent: true,
        message: 'If the account is pending verification, an email was queued',
      };
    }

    if (user.status !== 'PENDING_VERIFICATION') {
      throw new AppError(
        `Account cannot be verified (status: ${user.status})`,
        403,
        'FORBIDDEN',
      );
    }

    const verification = this.buildVerificationPayload(user.id, user.email);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.emailVerificationToken.updateMany({
        where: {
          userId: user.id,
          usedAt: null,
        },
        data: {
          usedAt: now,
        },
      }),
      this.prisma.mailOutbox.updateMany({
        where: {
          userId: user.id,
          status: { in: ['PENDING', 'PROCESSING'] },
        },
        data: {
          status: 'CANCELLED',
          lockedAt: null,
          verificationTokenEncrypted: null,
          lastError: 'SUPERSEDED',
        },
      }),
      this.prisma.emailVerificationToken.create({
        data: verification.tokenRecord,
      }),
      this.mailService.enqueueVerificationEmail(verification.email),
    ]);

    return {
      sent: true,
      message: 'If the account is pending verification, an email was queued',
    };
  }

  async login(input: LoginInput): Promise<AuthSessionResponse> {
    const email = input.email.trim().toLowerCase();

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
        passwordHash: true,
      },
    });

    if (!user || !user.passwordHash) {
      throw new AppError('Invalid email or password', 401, 'UNAUTHORIZED');
    }

    const isValid = this.tokenService.verifyPassword(
      input.password,
      user.passwordHash,
    );
    if (!isValid) {
      throw new AppError('Invalid email or password', 401, 'UNAUTHORIZED');
    }

    this.assertActiveUser(user.status);

    const tokens = await this.issueSessionTokens(user.id, user.role as UserRole);

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.fullName || null,
        role: user.role as UserRole,
        status: user.status,
      },
      tokens,
    };
  }

  async refresh(input: RefreshTokenInput): Promise<AuthSessionResponse> {
    const payload = this.tokenService.verifyRefreshToken(input.refreshToken);
    const tokenHash = this.tokenService.hashToken(input.refreshToken);

    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
            status: true,
          },
        },
      },
    });

    if (!stored || stored.userId !== payload.sub) {
      throw new AppError('Invalid refresh token', 401, 'UNAUTHORIZED');
    }

    if (stored.revokedAt) {
      await this.revokeTokenFamily(stored.userId, stored.familyId);
      throw new AppError(
        'Refresh token reuse detected; session revoked',
        401,
        'UNAUTHORIZED',
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await this.prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
      throw new AppError('Refresh token has expired', 401, 'UNAUTHORIZED');
    }

    this.assertActiveUser(stored.user.status);

    const nextRefresh = this.tokenService.signRefreshToken(stored.user.id);
    const accessToken = this.tokenService.signAccessToken(
      stored.user.id,
      stored.user.role as UserRole,
    );

    await this.prisma.$transaction([
      this.prisma.refreshToken.update({
        where: { id: stored.id },
        data: {
          revokedAt: new Date(),
          replacedByHash: nextRefresh.tokenHash,
        },
      }),
      this.prisma.refreshToken.create({
        data: {
          userId: stored.user.id,
          familyId: stored.familyId,
          tokenHash: nextRefresh.tokenHash,
          expiresAt: nextRefresh.expiresAt,
        },
      }),
    ]);

    return {
      user: {
        id: stored.user.id,
        email: stored.user.email,
        name: stored.user.fullName || null,
        role: stored.user.role as UserRole,
        status: stored.user.status,
      },
      tokens: {
        accessToken,
        refreshToken: nextRefresh.token,
        expiresAt: nextRefresh.expiresAt.toISOString(),
      },
    };
  }

  async logout(input: RefreshTokenInput): Promise<{ loggedOut: boolean }> {
    const tokenHash = this.tokenService.hashToken(input.refreshToken);

    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      select: { id: true, revokedAt: true },
    });

    if (stored && !stored.revokedAt) {
      await this.prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
    }

    return { loggedOut: true };
  }

  private assertActiveUser(status: string): void {
    if (status !== 'ACTIVE') {
      throw new AppError(
        `Account is not active (status: ${status})`,
        403,
        'FORBIDDEN',
      );
    }
  }

  private buildVerificationPayload(
    userId: string,
    email: string,
  ): {
    tokenRecord: {
      userId: string;
      tokenHash: string;
      otpHash: string;
      expiresAt: Date;
    };
    email: VerificationEmailPayload;
  } {
    const rawToken = randomBytes(32).toString('hex');
    const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const tokenHash = this.tokenService.hashToken(rawToken);
    const otpHash = this.tokenService.hashVerificationOtp(email, otp);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    return {
      tokenRecord: {
        userId,
        tokenHash,
        otpHash,
        expiresAt,
      },
      email: {
        userId,
        to: email,
        token: rawToken,
        otp,
        expiresAt,
      },
    };
  }

  private async issueSessionTokens(
    userId: string,
    role: UserRole,
  ): Promise<AuthTokens> {
    const accessToken = this.tokenService.signAccessToken(userId, role);
    const refresh = this.tokenService.signRefreshToken(userId);
    const familyId = createHash('sha256')
      .update(`${userId}:${refresh.tokenHash}`)
      .digest('hex')
      .slice(0, 32);

    await this.prisma.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: refresh.tokenHash,
        expiresAt: refresh.expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken: refresh.token,
      expiresAt: refresh.expiresAt.toISOString(),
    };
  }

  private async revokeTokenFamily(
    userId: string,
    familyId: string,
  ): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        familyId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
}