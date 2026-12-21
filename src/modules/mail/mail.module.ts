import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service';

// Provides shared SMTP/transactional mail delivery across modules.
@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
