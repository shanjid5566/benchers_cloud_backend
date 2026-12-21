import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { MailOutbox, Prisma } from '@prisma/client';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'crypto';
import nodemailer from 'nodemailer';
import { AppError } from '../../common/errors/app.error';
import { mailConfig } from '../../config/app.config';
import { PrismaService } from '../../db/prisma.service';

export interface VerificationEmailPayload {
  userId: string;
  to: string;
  token: string;
  otp: string;
  expiresAt: Date;
}

@Injectable()
export class MailService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private transporter: ReturnType<typeof nodemailer.createTransport> | undefined;
  private pollHandle: NodeJS.Timeout | undefined;
  private processing = false;

  constructor(
    @Inject(mailConfig.KEY)
    private readonly mail: ConfigType<typeof mailConfig>,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.pollHandle = setInterval(() => {
      void this.processOutbox();
    }, 1000);
    this.pollHandle.unref();
    void this.processOutbox();
  }

  onModuleDestroy(): void {
    if (this.pollHandle) {
      clearInterval(this.pollHandle);
    }
    this.transporter?.close();
  }

  enqueueVerificationEmail(
    payload: VerificationEmailPayload,
  ): Prisma.PrismaPromise<MailOutbox> {
    return this.prisma.mailOutbox.create({
      data: {
        userId: payload.userId,
        recipient: payload.to,
        verificationTokenEncrypted: this.encryptToken(payload.token),
        verificationOtpEncrypted: this.encryptToken(payload.otp),
        tokenExpiresAt: payload.expiresAt,
      },
    });
  }

  private async sendVerificationEmail(
    payload: VerificationEmailPayload,
  ): Promise<void> {
    const verifyUrl = new URL('/verify-email', this.mail.appWebUrl);
    verifyUrl.searchParams.set('token', payload.token);

    const text = [
      'Verify your Branchers Cloud account.',
      '',
      `OTP: ${payload.otp}`,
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
        subject: 'Verify your Branchers Cloud email',
        text,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`SMTP delivery failed: ${message}`);
      throw new AppError(
        'Unable to send verification email right now',
        502,
        'MAIL_DELIVERY_FAILED',
      );
    }
  }

  private async processOutbox(): Promise<void> {
    if (this.processing) {
      return;
    }

    this.processing = true;
    try {
      const now = new Date();
      await this.prisma.mailOutbox.updateMany({
        where: {
          status: 'PROCESSING',
          lockedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) },
        },
        data: {
          status: 'PENDING',
          lockedAt: null,
          availableAt: now,
        },
      });

      const jobs = await this.prisma.mailOutbox.findMany({
        where: {
          status: 'PENDING',
          availableAt: { lte: now },
          verificationTokenEncrypted: { not: null },
        },
        orderBy: { createdAt: 'asc' },
        take: 10,
      });

      for (const job of jobs) {
        await this.processJob(job);
      }
    } catch (error: unknown) {
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error('Failed to poll the mail outbox', stack);
    } finally {
      this.processing = false;
    }
  }

  private async processJob(job: MailOutbox): Promise<void> {
    const claim = await this.prisma.mailOutbox.updateMany({
      where: {
        id: job.id,
        status: 'PENDING',
        availableAt: { lte: new Date() },
      },
      data: {
        status: 'PROCESSING',
        lockedAt: new Date(),
        attempts: { increment: 1 },
      },
    });

    if (claim.count === 0) {
      return;
    }

    const attempt = job.attempts + 1;
    try {
      if (job.tokenExpiresAt.getTime() <= Date.now()) {
        this.logger.warn(
          `Mail outbox job ${job.id} skipped because its verification token expired`,
        );
        await this.prisma.mailOutbox.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            verificationTokenEncrypted: null,
            lockedAt: null,
            lastError: 'VERIFICATION_TOKEN_EXPIRED',
          },
        });
        return;
      }

      if (
        !job.verificationTokenEncrypted ||
        !job.verificationOtpEncrypted
      ) {
        this.logger.warn(
          `Mail outbox job ${job.id} has incomplete verification data and will be discarded`,
        );
        await this.prisma.mailOutbox.update({
          where: { id: job.id },
          data: {
            status: 'FAILED',
            verificationTokenEncrypted: null,
            verificationOtpEncrypted: null,
            lockedAt: null,
            lastError: 'VERIFICATION_DATA_INCOMPLETE',
          },
        });
        return;
      }

      await this.sendVerificationEmail({
        userId: job.userId,
        to: job.recipient,
        token: this.decryptToken(job.verificationTokenEncrypted),
        otp: this.decryptToken(job.verificationOtpEncrypted),
        expiresAt: job.tokenExpiresAt,
      });

      await this.prisma.mailOutbox.update({
        where: { id: job.id },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          lockedAt: null,
          verificationTokenEncrypted: null,
          verificationOtpEncrypted: null,
          lastError: null,
        },
      });
    } catch (error: unknown) {
      const failedPermanently = attempt >= 5;
      const retryDelayMs = Math.min(5000 * 2 ** (attempt - 1), 15 * 60 * 1000);
      const lastError = error instanceof AppError ? error.code : 'MAIL_DELIVERY_FAILED';

      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(
        `Mail outbox job ${job.id} failed on attempt ${attempt}`,
        stack,
      );

      await this.prisma.mailOutbox.update({
        where: { id: job.id },
        data: {
          status: failedPermanently ? 'FAILED' : 'PENDING',
          availableAt: new Date(Date.now() + retryDelayMs),
          lockedAt: null,
          verificationTokenEncrypted: failedPermanently
            ? null
            : job.verificationTokenEncrypted,
          verificationOtpEncrypted: failedPermanently
            ? null
            : job.verificationOtpEncrypted,
          lastError,
        },
      });
    }
  }

  private encryptToken(token: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv(
      'aes-256-gcm',
      Buffer.from(this.mail.tokenEncryptionKey, 'hex'),
      iv,
    );
    const encrypted = Buffer.concat([
      cipher.update(token, 'utf8'),
      cipher.final(),
    ]);

    return [
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      encrypted.toString('base64url'),
    ].join('.');
  }

  private decryptToken(value: string): string {
    const [ivValue, tagValue, encryptedValue] = value.split('.');
    if (!ivValue || !tagValue || encryptedValue === undefined) {
      throw new Error('Invalid encrypted verification token');
    }

    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(this.mail.tokenEncryptionKey, 'hex'),
      Buffer.from(ivValue, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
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
