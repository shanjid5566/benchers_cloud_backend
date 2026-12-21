import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import nodemailer from 'nodemailer';
import { AppError } from '../../common/errors/app.error';
import { mailConfig } from '../../config/app.config';

export interface VerificationEmailPayload {
  to: string;
  token: string;
  expiresAt: Date;
}

// Sends verification emails using SMTP, or logs them through the dev mail provider.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: ReturnType<typeof nodemailer.createTransport> | undefined;

  constructor(
    @Inject(mailConfig.KEY)
    private readonly mail: ConfigType<typeof mailConfig>,
  ) {}

  async sendVerificationEmail(
    payload: VerificationEmailPayload,
  ): Promise<void> {
    const verifyUrl = new URL('/verify-email', this.mail.appWebUrl);
    verifyUrl.searchParams.set('token', payload.token);

    const text = [
      'Verify your Branchers Cloud account.',
      '',
      `Token: ${payload.token}`,
      `Link: ${verifyUrl.toString()}`,
      `Expires at: ${payload.expiresAt.toISOString()}`,
    ].join('\n');

    if (this.mail.provider === 'log') {
      if (process.env.NODE_ENV !== 'production') {
        this.logger.log(
          `[MAIL_PROVIDER=log] Verification email for ${payload.to}:\n${text}`,
        );
      }
      return;
    }

    const transporter = this.getTransporter();
    try {
      await transporter.sendMail({
        from: this.mail.from,
        to: payload.to,
        subject: 'Verify your Benchers Cloud email',
        text,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Failed to send verification email to ${payload.to}: ${message}`,
      );
      throw new AppError(
        'Unable to send verification email right now',
        502,
        'MAIL_DELIVERY_FAILED',
      );
    }
  }

  private getTransporter(): ReturnType<typeof nodemailer.createTransport> {
    if (this.transporter) {
      return this.transporter;
    }

    const { host, port, secure, user, pass } = this.mail.smtp;
    if (!host) {
      throw new AppError(
        'SMTP_HOST is required when MAIL_PROVIDER=smtp',
        500,
        'MAIL_CONFIG_MISSING',
      );
    }

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user && pass ? { user, pass } : undefined,
    });

    return this.transporter;
  }
}
