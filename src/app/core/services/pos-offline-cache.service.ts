import { Injectable, PLATFORM_ID, inject } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { IDBPDatabase, openDB } from 'idb';

export interface CachedSnapshot<T = unknown> {
  key: string;
  data: T;
  updatedAt: number;
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isNetworkFailure(error: unknown): boolean {
  if (isBrowserOffline()) {
    return true;
  }
  if (!error) {
    return false;
  }

  const errObj = error as {
    name?: string;
    message?: string;
    code?: string;
    status?: number;
  };

  // Errores explícitos de negocio/autenticación HTTP/PostgREST nunca se tratan como fallo de red
  if (
    typeof errObj.status === 'number' &&
    errObj.status >= 400 &&
    errObj.status < 500
  ) {
    return false;
  }
  if (typeof errObj.code === 'string' && /^(PGRST|22|23|42|invalid_)/i.test(errObj.code)) {
    return false;
  }

  const name = String(errObj.name ?? '').toLowerCase();
  const msg = String(errObj.message ?? error ?? '').toLowerCase();

  return (
    error instanceof TypeError ||
    name.includes('fetcherror') ||
    name.includes('authretryablefetcherror') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('err_internet_disconnected') ||
    msg.includes('connection refused') ||
    msg.includes('network connection was lost')
  );
}

@Injectable({ providedIn: 'root' })
export class PosOfflineCacheService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser =
    isPlatformBrowser(this.platformId) && typeof indexedDB !== 'undefined';

  private dbPromise: Promise<IDBPDatabase | null> = Promise.resolve(null);

  constructor() {
    if (this.isBrowser) {
      this.dbPromise = openDB('nordikos-pos-cache-db', 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('snapshots')) {
            db.createObjectStore('snapshots', { keyPath: 'key' });
          }
        },
      }).catch(() => null);
    }
  }

  async getSnapshot<T>(key: string): Promise<CachedSnapshot<T> | null> {
    if (!this.isBrowser) return null;
    try {
      const db = await this.dbPromise;
      if (!db) return null;
      const entry = (await db.get('snapshots', key)) as CachedSnapshot<T> | undefined;
      return entry ?? null;
    } catch {
      return null;
    }
  }

  async saveSnapshot<T>(key: string, data: T): Promise<void> {
    if (!this.isBrowser) return;
    try {
      const db = await this.dbPromise;
      if (!db) return;
      const entry: CachedSnapshot<T> = {
        key,
        data,
        updatedAt: Date.now(),
      };
      await db.put('snapshots', entry);
    } catch {
      // Silencioso en modos privados o cuotas restringidas
    }
  }

  async removeSnapshot(key: string): Promise<void> {
    if (!this.isBrowser) return;
    try {
      const db = await this.dbPromise;
      if (!db) return;
      await db.delete('snapshots', key);
    } catch {
      // Ignore storage cleanup error
    }
  }

  async clearByPrefix(prefix: string): Promise<void> {
    if (!this.isBrowser) return;
    try {
      const db = await this.dbPromise;
      if (!db) return;
      const keys = (await db.getAllKeys('snapshots')) as string[];
      for (const key of keys) {
        if (typeof key === 'string' && key.startsWith(prefix)) {
          await db.delete('snapshots', key);
        }
      }
    } catch {
      // Ignore cleanup error
    }
  }
}
