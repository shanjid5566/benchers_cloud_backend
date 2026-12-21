import { ConfigType } from '@nestjs/config';
import { authConfig } from '../../config/app.config';
import { TokenService } from './token.service';

describe('TokenService', () => {
  const mockAuthConfig = {
    accessSecret: 'test-access-secret-key-at-least-32-chars',
    refreshSecret: 'test-refresh-secret-key-at-least-32-chars',
    accessTtl: '15m',
    refreshTtl: '7d',
    issuer: 'branchers-cloud',
    audience: 'branchers-clients',
    tokenEncryptionKey: '0123456789abcdef0123456789abcdef',
  } as ConfigType<typeof authConfig>;

  const service = new TokenService(mockAuthConfig);

  it('hashes and verifies passwords with scrypt', () => {
    const hash = service.hashPassword('StrongPass123!');
    expect(hash).not.toContain('StrongPass123!');
    expect(service.verifyPassword('StrongPass123!', hash)).toBe(true);
    expect(service.verifyPassword('WrongPass', hash)).toBe(false);
  });

  it('signs and verifies access tokens', () => {
    const token = service.signAccessToken('user-1', 'USER');
    const payload = service.verifyAccessToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.role).toBe('USER');
    expect(payload.typ).toBe('access');
  });

  it('signs refresh tokens with deterministic sha256 hash', () => {
    const issued = service.signRefreshToken('user-1');
    const payload = service.verifyRefreshToken(issued.token);
    expect(payload.sub).toBe('user-1');
    expect(payload.typ).toBe('refresh');
    expect(service.hashToken(issued.token)).toBe(issued.tokenHash);
  });
});