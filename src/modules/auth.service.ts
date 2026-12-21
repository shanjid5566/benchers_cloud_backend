import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../db/prisma.service';
import { AppError } from '../common/errors/app.error';
import {
  LoginInput,
  RefreshTokenInput,
  RegisterInput,
} from './auth/dto/auth.schemas';
import { TokenService, UserRole } from './auth/token.service';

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

// Handles registration, credential login, refresh token rotation, and session revocation.
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokenService: TokenService,
  ) {}

  async register(input: RegisterInput): Promise<AuthSessionResponse> {
    const email = input.email.trim().toLowerCase();

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existing) {
      throw new AppError('CONFLICT', 409, 'Email is already registered');
    }

    const passwordHash = this.tokenService.hashPassword(input.password);

    const user = await this.prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: input.name?.trim() || '',
        role: 'USER',
        status: 'ACTIVE',
      },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        status: true,
      },
    });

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
      throw new AppError('UNAUTHORIZED', 401, 'Invalid email or password');
    }

    const isValid = this.tokenService.verifyPassword(
      input.password,
      user.passwordHash,
    );
    if (!isValid) {
      throw new AppError('UNAUTHORIZED', 401, 'Invalid email or password');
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
      throw new AppError('UNAUTHORIZED', 401, 'Invalid refresh token');
    }

    // Reuse of a revoked or already-rotated token triggers family revocation.
    if (stored.revokedAt) {
      await this.revokeTokenFamily(stored.userId, stored.familyId);
      throw new AppError(
        'UNAUTHORIZED',
        401,
        'Refresh token reuse detected; session revoked',
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      await this.prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
      throw new AppError('UNAUTHORIZED', 401, 'Refresh token has expired');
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
        'FORBIDDEN',
        403,
        `Account is not active (status: ${status})`,
      );
    }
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