import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class PdfCacheService {
  private cachedPdfBlob: Blob | null = null;
  private cachedVersion = -1;
  private cachedUpdatedAt = '';

  /**
   * Intenta obtener el PDF Blob cacheado si la versión y fecha de actualización coinciden.
   */
  getCachedPdf(version: number, updatedAt: string): Blob | null {
    if (this.cachedPdfBlob && this.cachedVersion === version && this.cachedUpdatedAt === updatedAt) {
      console.log('[PdfCacheService] Caché válida. Devolviendo PDF Blob cacheado.');
      return this.cachedPdfBlob;
    }
    console.log('[PdfCacheService] Caché inválida o inexistente.');
    return null;
  }

  /**
   * Guarda un PDF Blob recién generado en la caché.
   */
  cachePdf(version: number, updatedAt: string, pdfBlob: Blob): void {
    this.cachedPdfBlob = pdfBlob;
    this.cachedVersion = version;
    this.cachedUpdatedAt = updatedAt;
    console.log(`[PdfCacheService] PDF cacheado exitosamente (Versión: ${version}, Actualizado: ${updatedAt}).`);
  }

  /**
   * Invalida explícitamente la caché.
   */
  invalidateCache(): void {
    this.cachedPdfBlob = null;
    this.cachedVersion = -1;
    this.cachedUpdatedAt = '';
    console.log('[PdfCacheService] Caché de PDF invalidada de forma manual.');
  }
}
