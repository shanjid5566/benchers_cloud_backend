import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppError } from '../../../common/errors/app.error';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { AccessTokenPayload, UserRole } from '../token.service';

// Enforces role-based access control using metadata set by @Roles().
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<{ user?: AccessTokenPayload }>();
    const user = request.user;

    if (!user) {
      throw new AppError('UNAUTHORIZED', 401, 'Authentication required');
    }

    if (!requiredRoles.includes(user.role)) {
      throw new AppError('FORBIDDEN', 403, 'Insufficient permissions');
    }

    return true;
  }
}