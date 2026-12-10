import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import {
  isNetworkFailure,
  PosOfflineCacheService,
} from './pos-offline-cache.service';

describe('PosOfflineCacheService y detector isNetworkFailure', () => {
  describe('isNetworkFailure', () => {
    it('clasifica TypeError / Failed to fetch / NetworkError como fallo de red', () => {
      expect(isNetworkFailure(new TypeError('Failed to fetch'))).toBeTrue();
      expect(isNetworkFailure({ name: 'AuthRetryableFetchError', message: 'Load failed' })).toBeTrue();
      expect(isNetworkFailure({ message: 'net::ERR_INTERNET_DISCONNECTED' })).toBeTrue();
    });

    it('NO clasifica errores HTTP 4xx ni códigos PostgREST/PostgreSQL como fallo de red', () => {
      expect(isNetworkFailure({ status: 401, message: 'Failed to fetch fake' })).toBeFalse();
      expect(isNetworkFailure({ status: 403, message: 'Forbidden' })).toBeFalse();
      expect(isNetworkFailure({ code: 'PGRST116', message: 'Not found' })).toBeFalse();
      expect(isNetworkFailure({ code: '42501', message: 'Insufficient privilege' })).toBeFalse();
      expect(isNetworkFailure(null)).toBeFalse();
    });
  });

  describe('Persistencia IndexedDB en navegador', () => {
    let cache: PosOfflineCacheService;
    const keysToClean: string[] = [];

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          PosOfflineCacheService,
          { provide: PLATFORM_ID, useValue: 'browser' },
        ],
      });
      cache = TestBed.inject(PosOfflineCacheService);
    });

    afterEach(async () => {
      for (const k of keysToClean) {
        await cache.removeSnapshot(k);
      }
      keysToClean.length = 0;
    });

    it('guarda, lee y elimina snapshots por clave y por prefijo', async () => {
      const prefix = `spec-cache-${crypto.randomUUID()}:`;
      const k1 = `${prefix}one`;
      const k2 = `${prefix}two`;
      keysToClean.push(k1, k2);

      await cache.saveSnapshot(k1, { items: [1, 2, 3] });
      await cache.saveSnapshot(k2, { label: 'terraza' });

      const snap1 = await cache.getSnapshot<{ items: number[] }>(k1);
      expect(snap1).not.toBeNull();
      expect(snap1?.data.items).toEqual([1, 2, 3]);
      expect(snap1?.updatedAt).toBeGreaterThan(0);

      await cache.clearByPrefix(prefix);

      expect(await cache.getSnapshot(k1)).toBeNull();
      expect(await cache.getSnapshot(k2)).toBeNull();
    });
  });

  describe('Comportamiento seguro en SSR (server)', () => {
    it('omite IndexedDB devolviendo null sin lanzar errores', async () => {
      TestBed.configureTestingModule({
        providers: [
          provideZonelessChangeDetection(),
          PosOfflineCacheService,
          { provide: PLATFORM_ID, useValue: 'server' },
        ],
      });

      const cache = TestBed.inject(PosOfflineCacheService);
      await expectAsync(cache.saveSnapshot('ssr-key', { ok: true })).toBeResolved();
      expect(await cache.getSnapshot('ssr-key')).toBeNull();
      await expectAsync(cache.clearByPrefix('ssr-')).toBeResolved();
    });
  });
});
