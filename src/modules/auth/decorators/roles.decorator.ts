import { SetMetadata } from '@nestjs/common';
import { UserRole } from '../token.service';

export const ROLES_KEY = 'roles';

// Attaches required roles to a route handler or controller.
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);