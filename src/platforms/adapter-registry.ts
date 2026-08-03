import { AppError } from '../domain/errors.js';
import type { SocialPlatformAdapter } from './social-platform-adapter.js';

export class AdapterRegistry {
  private readonly adapters = new Map<string, SocialPlatformAdapter>();

  constructor(adapters: SocialPlatformAdapter[]) {
    for (const adapter of adapters) {
      const key = adapter.platform.toLowerCase();
      if (this.adapters.has(key)) {
        throw new Error(`Duplicate platform adapter: ${adapter.platform}`);
      }
      this.adapters.set(key, adapter);
    }
  }

  get(platform: string): SocialPlatformAdapter {
    const adapter = this.adapters.get(platform.toLowerCase());
    if (!adapter) {
      throw new AppError(
        'UNSUPPORTED_PLATFORM',
        `Platform '${platform}' is not configured`,
        422,
      );
    }
    return adapter;
  }
}
