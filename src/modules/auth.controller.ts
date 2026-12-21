import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from '../common/errors/app.error';
import { AuthService } from './auth.service';
import { CurrentUser } from './auth/decorators/current-user.decorator';
import {
  loginSchema,
  refreshTokenSchema,
  registerSchema,
} from './auth/dto/auth.schemas';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { AccessTokenPayload } from './auth/token.service';

// Exposes authentication endpoints with Zod payload validation.
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(@Body() body: unknown) {
    const input = this.parseBody(registerSchema, body);
    return this.authService.register(input);
  }

  @Post('login')
  async login(@Body() body: unknown) {
    const input = this.parseBody(loginSchema, body);
    return this.authService.login(input);
  }

  @Post('refresh')
  async refresh(@Body() body: unknown) {
    const input = this.parseBody(refreshTokenSchema, body);
    return this.authService.refresh(input);
  }

  @Post('logout')
  async logout(@Body() body: unknown) {
    const input = this.parseBody(refreshTokenSchema, body);
    return this.authService.logout(input);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: AccessTokenPayload) {
    return { user };
  }

  private parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) {
      const message = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; ');
      throw new AppError('VALIDATION_ERROR', 400, message);
    }
    return result.data;
  }
}