import { TestBed } from '@angular/core/testing';
import { PdfCacheService } from './pdf-cache.service';

describe('PdfCacheService', () => {
  let service: PdfCacheService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(PdfCacheService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should return null when cache is empty', () => {
    const result = service.getCachedPdf(1, '2026-07-06T12:00:00Z');
    expect(result).toBeNull();
  });

  it('should return cached blob when version and updatedAt match', () => {
    const mockBlob = new Blob(['pdf content'], { type: 'application/pdf' });
    const version = 1;
    const updatedAt = '2026-07-06T12:00:00Z';

    service.cachePdf(version, updatedAt, mockBlob);

    const cached = service.getCachedPdf(version, updatedAt);
    expect(cached).toBe(mockBlob);
  });

  it('should return null when version does not match', () => {
    const mockBlob = new Blob(['pdf content'], { type: 'application/pdf' });
    const version = 1;
    const updatedAt = '2026-07-06T12:00:00Z';

    service.cachePdf(version, updatedAt, mockBlob);

    const cached = service.getCachedPdf(2, updatedAt); // Nueva versión
    expect(cached).toBeNull();
  });

  it('should return null when updatedAt does not match', () => {
    const mockBlob = new Blob(['pdf content'], { type: 'application/pdf' });
    const version = 1;
    const updatedAt = '2026-07-06T12:00:00Z';

    service.cachePdf(version, updatedAt, mockBlob);

    const cached = service.getCachedPdf(version, '2026-07-06T13:00:00Z'); // Modificado después
    expect(cached).toBeNull();
  });

  it('should clear cache when invalidateCache is called', () => {
    const mockBlob = new Blob(['pdf content'], { type: 'application/pdf' });
    const version = 1;
    const updatedAt = '2026-07-06T12:00:00Z';

    service.cachePdf(version, updatedAt, mockBlob);
    service.invalidateCache();

    const cached = service.getCachedPdf(version, updatedAt);
    expect(cached).toBeNull();
  });
});
