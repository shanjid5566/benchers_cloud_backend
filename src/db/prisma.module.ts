import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

// Make PrismaService available application-wide without re-importing in every feature module.
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}