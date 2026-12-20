import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';

// Expose CacheService globally so auth, drive pools, and file modules can share it.
@Global()
@Module({
  providers: [CacheService],
  exports: [CacheService],
})
export class CacheModule {}