import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { AppError } from '../../../common/errors/app.error';
import { AccessTokenPayload, TokenService } from '../token.service';

// Validates Bearer access tokens on protected routes.
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly tokenService: TokenService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      user?: AccessTokenPayload;
    }>();

    const rawHeader = request.headers.authorization;
    const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!headerValue || !headerValue.startsWith('Bearer ')) {
      throw new AppError(
        'Missing or malformed Authorization header',
        401,
        'UNAUTHORIZED',
      );
    }

    const token = headerValue.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError('Bearer token is empty', 401, 'UNAUTHORIZED');
    }

    request.user = this.tokenService.verifyAccessToken(token);
    return true;
  }
}