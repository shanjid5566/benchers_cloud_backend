import { Inject, Injectable } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import {
  createHmac,
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'crypto';
import { authConfig } from '../../config/app.config';
import { AppError } from '../../common/errors/app.error';

export type UserRole = 'USER' | 'ADMIN';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  typ: 'access';
}

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  typ: 'refresh';
}

interface JwtHeader {
  alg: 'HS256';
  typ: 'JWT';
}

// Encapsulates password hashing, HS256 JWT signing/verification, and token hashing.
@Injectable()
export class TokenService {
  constructor(
    @Inject(authConfig.KEY)
    private readonly auth: ConfigType<typeof authConfig>,
  ) {}

  hashPassword(password: string): string {
    const salt = randomBytes(16).toString('hex');
    const derived = scryptSync(password, salt, 64).toString('hex');
    return `${salt}:${derived}`;
  }

  verifyPassword(password: string, storedHash: string): boolean {
    const parts = storedHash.split(':');
    if (parts.length !== 2) {
      return false;
    }

    const [salt, expectedHex] = parts;
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = scryptSync(password, salt, 64);

    if (expected.length !== actual.length) {
      return false;
    }

    return timingSafeEqual(expected, actual);
  }

  hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  hashVerificationOtp(email: string, otp: string): string {
    return createHmac('sha256', this.auth.tokenEncryptionKey)
      .update(`email-verification-otp:${email.trim().toLowerCase()}:${otp}`)
      .digest('hex');
  }

  signAccessToken(userId: string, role: UserRole): string {
    const payload: AccessTokenPayload = {
      sub: userId,
      role,
      typ: 'access',
    };

    return this.signJwt(
      payload,
      this.auth.accessSecret,
      this.parseTtlSeconds(this.auth.accessTtl, 900),
    );
  }

  signRefreshToken(userId: string): {
    token: string;
    tokenHash: string;
    expiresAt: Date;
  } {
    const ttlSeconds = this.parseTtlSeconds(this.auth.refreshTtl, 604800);
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
    const payload: RefreshTokenPayload = {
      sub: userId,
      jti: randomBytes(16).toString('hex'),
      typ: 'refresh',
    };

    const token = this.signJwt(payload, this.auth.refreshSecret, ttlSeconds);
    return {
      token,
      tokenHash: this.hashToken(token),
      expiresAt,
    };
  }

  verifyAccessToken(token: string): AccessTokenPayload {
    const payload = this.verifyJwt<AccessTokenPayload>(
      token,
      this.auth.accessSecret,
    );

    if (payload.typ !== 'access' || typeof payload.sub !== 'string') {
      throw this.unauthorized('Invalid access token');
    }

    return payload;
  }

  verifyRefreshToken(token: string): RefreshTokenPayload {
    const payload = this.verifyJwt<RefreshTokenPayload>(
      token,
      this.auth.refreshSecret,
    );

    if (
      payload.typ !== 'refresh' ||
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string'
    ) {
      throw this.unauthorized('Invalid refresh token');
    }

    return payload;
  }

 private unauthorized(message: string): AppError {
   return new AppError(message, 401, 'UNAUTHORIZED');
  }

  private signJwt<T extends object>(
    payload: T,
    secret: string,
    ttlSeconds: number,
  ): string {
    const header: JwtHeader = { alg: 'HS256', typ: 'JWT' };
    const nowSeconds = Math.floor(Date.now() / 1000);
    const fullPayload = {
      ...payload,
      iat: nowSeconds,
      exp: nowSeconds + ttlSeconds,
    };

    const encodedHeader = this.base64UrlEncode(JSON.stringify(header));
    const encodedPayload = this.base64UrlEncode(JSON.stringify(fullPayload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signature = this.signHmacSha256(signingInput, secret);

    return `${signingInput}.${signature}`;
  }

  private verifyJwt<T extends object>(token: string, secret: string): T {
    const segments = token.split('.');
    if (segments.length !== 3) {
      throw this.unauthorized('Malformed token');
    }

    const [encodedHeader, encodedPayload, encodedSignature] = segments;
    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const expectedSignature = this.signHmacSha256(signingInput, secret);

    const actualBuf = Buffer.from(encodedSignature, 'utf8');
    const expectedBuf = Buffer.from(expectedSignature, 'utf8');
    if (
      actualBuf.length !== expectedBuf.length ||
      !timingSafeEqual(actualBuf, expectedBuf)
    ) {
      throw this.unauthorized('Invalid token signature');
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(this.base64UrlDecode(encodedPayload)) as Record<
        string,
        unknown
      >;
    } catch {
      throw this.unauthorized('Invalid token payload');
    }

    const exp = parsed.exp;
    if (typeof exp !== 'number' || Math.floor(Date.now() / 1000) >= exp) {
      throw this.unauthorized('Token has expired');
    }

    return parsed as T;
  }

  private signHmacSha256(input: string, secret: string): string {
    const digest = createHmac('sha256', secret).update(input).digest();
    return this.base64UrlEncodeBuffer(digest);
  }

  private base64UrlEncode(value: string): string {
    return this.base64UrlEncodeBuffer(Buffer.from(value, 'utf8'));
  }

  private base64UrlEncodeBuffer(buf: Buffer): string {
    return buf
      .toString('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  }

  private base64UrlDecode(value: string): string {
    const padded = value
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(value.length + ((4 - (value.length % 4)) % 4), '=');
    return Buffer.from(padded, 'base64').toString('utf8');
  }

  private parseTtlSeconds(ttl: string | number, fallbackSeconds: number): number {
    if (typeof ttl === 'number' && Number.isFinite(ttl) && ttl > 0) {
      return Math.floor(ttl);
    }

    if (typeof ttl !== 'string') {
      return fallbackSeconds;
    }

    const trimmed = ttl.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number(trimmed);
    }

    const match = /^(\d+)([smhd])$/i.exec(trimmed);
    if (!match) {
      return fallbackSeconds;
    }

    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const multipliers: Record<string, number> = {
      s: 1,
      m: 60,
      h: 3600,
      d: 86400,
    };

    return amount * (multipliers[unit] ?? 1);
  }
}