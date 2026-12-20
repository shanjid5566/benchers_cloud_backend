import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigType } from '@nestjs/config';
import { cacheConfig } from '../config/app.config';

interface MemoryCacheEntry {
  value: string;
  expiresAt: number;
}

// Provide a simple cache contract with bounded in-memory fallback when Valkey is unset.
@Injectable()
export class CacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CacheService.name);
  private readonly memoryStore = new Map<string, MemoryCacheEntry>();
  private readonly maxMemoryEntries = 1000;
  private readonly valkeyUrl: string;

  constructor(
    @Inject(cacheConfig.KEY)
    cfg: ConfigType<typeof cacheConfig>,
  ) {
    this.valkeyUrl = cfg.valkeyUrl;
  }

  async onModuleInit(): Promise<void> {
    if (!this.valkeyUrl) {
      this.logger.warn(
        'VALKEY_URL is not set; using bounded in-memory cache fallback.',
      );
      return;
    }

    // Wire a Valkey/Redis client here once connected so startup stays safe in tests.
    this.logger.log('VALKEY_URL detected; ready for Valkey client binding.');
  }

  async onModuleDestroy(): Promise<void> {
    this.memoryStore.clear();
  }

  async get(key: string): Promise<string | null> {
    const entry = this.memoryStore.get(key);
    if (!entry) {
      return null;
    }

    if (Date.now() > entry.expiresAt) {
      this.memoryStore.delete(key);
      return null;
    }

    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds = 60): Promise<void> {
    this.evictExpiredOrOldest();
    this.memoryStore.set(key, {
      value,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  async del(key: string): Promise<void> {
    this.memoryStore.delete(key);
  }

  async delByPrefix(prefix: string): Promise<void> {
    for (const key of this.memoryStore.keys()) {
      if (key.startsWith(prefix)) {
        this.memoryStore.delete(key);
      }
    }
  }

  private evictExpiredOrOldest(): void {
    const now = Date.now();
    for (const [key, entry] of this.memoryStore.entries()) {
      if (now > entry.expiresAt) {
        this.memoryStore.delete(key);
      }
    }

    while (this.memoryStore.size >= this.maxMemoryEntries) {
      const oldestKey = this.memoryStore.keys().next().value;
      if (!oldestKey) {
        break;
      }
      this.memoryStore.delete(oldestKey);
    }
  }
}
