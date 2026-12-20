import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Request } from 'express';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

// Recursively convert BigInt values so JSON serialization never throws.
function serializeBigInts(value: unknown): unknown {
  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (Array.isArray(value)) {
    return value.map(serializeBigInts);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};

    for (const [key, entry] of Object.entries(record)) {
      normalized[key] = serializeBigInts(entry);
    }

    return normalized;
  }

  return value;
}

@Injectable()
export class ResponseInterceptor<T> implements NestInterceptor<T, unknown> {
  intercept(context: ExecutionContext, next: CallHandler<T>): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();

    return next.handle().pipe(
      map((payload) => {
        const serialized = serializeBigInts(payload);

        if (
          serialized !== null &&
          typeof serialized === 'object' &&
          'success' in serialized &&
          'data' in serialized
        ) {
          return serialized;
        }

        return {
          success: true,
          data: serialized,
          meta: {
            path: request.originalUrl || request.url,
            timestamp: new Date().toISOString(),
          },
        };
      }),
    );
  }
}