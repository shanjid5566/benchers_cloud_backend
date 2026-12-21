import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AppError } from '../../common/errors/app.error';
import { AuthService } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import {
  googleAuthSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  resendVerificationSchema,
  verifyEmailSchema,
} from './dto/auth.schemas';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AccessTokenPayload } from './token.service';

// Exposes authentication, email verification, and Google OAuth endpoints.
@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiOperation({ summary: 'Register a new user and send verification token' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['email', 'password'],
      properties: {
        email: { type: 'string', example: 'user@example.com' },
        password: { type: 'string', example: 'StrongPass123!' },
        name: { type: 'string', example: 'Benchers User' },
      },
    },
  })
  async register(@Body() body: unknown) {
    const input = this.parseBody(registerSchema, body);
    return this.authService.register(input);
  }

  @Post('verify-email')
  @ApiOperation({ summary: 'Verify user email with a one-time token' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['token'],
      properties: {
        token: { type: 'string', example: '<verification-token>' },
      },
    },
  })
  async verifyEmail(@Body() body: unknown) {
    const input = this.parseBody(verifyEmailSchema, body);
    return this.authService.verifyEmail(input);
  }

  @Post('resend-verification')
  @ApiOperation({ summary: 'Resend email verification token' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['email'],
      properties: {
        email: { type: 'string', example: 'user@example.com' },
      },
    },
  })
  async resendVerification(@Body() body: unknown) {
    const input = this.parseBody(resendVerificationSchema, body);
    return this.authService.resendVerification(input);
  }

  @Post('google')
  @ApiOperation({ summary: 'Sign in or register using a Google ID token' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['idToken'],
      properties: {
        idToken: { type: 'string', example: '<google-id-token>' },
      },
    },
  })
  async googleLogin(@Body() body: unknown) {
    const input = this.parseBody(googleAuthSchema, body);
    return this.authService.loginWithGoogle(input);
  }

  @Post('login')
  @ApiOperation({ summary: 'Authenticate with email and password' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['email', 'password'],
      properties: {
        email: { type: 'string', example: 'user@example.com' },
        password: { type: 'string', example: 'StrongPass123!' },
      },
    },
  })
  async login(@Body() body: unknown) {
    const input = this.parseBody(loginSchema, body);
    return this.authService.login(input);
  }

  @Post('refresh')
  @ApiOperation({ summary: 'Rotate refresh token and issue new pair' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['refreshToken'],
      properties: {
        refreshToken: { type: 'string', example: '<refresh-jwt>' },
      },
    },
  })
  async refresh(@Body() body: unknown) {
    const input = this.parseBody(refreshTokenSchema, body);
    return this.authService.refresh(input);
  }

  @Post('logout')
  @ApiOperation({ summary: 'Revoke a refresh token session' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['refreshToken'],
      properties: {
        refreshToken: { type: 'string', example: '<refresh-jwt>' },
      },
    },
  })
  async logout(@Body() body: unknown) {
    const input = this.parseBody(refreshTokenSchema, body);
    return this.authService.logout(input);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('bearer')
  @ApiOperation({ summary: 'Get current authenticated user payload' })
  me(@CurrentUser() user: AccessTokenPayload) {
    return { user };
  }

  private parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) {
      const message = result.error.issues
        .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
        .join('; ');
      throw new AppError(message, 400, 'VALIDATION_ERROR');
    }
    return result.data;
  }
}