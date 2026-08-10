import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ImageCacheService {
  private cache: Record<string, string> = {};

  // Placeholder PNG 1x1 transparente para fallbacks en PDF (pdfMake no admite SVG inline)
  public readonly PLACEHOLDER = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  async getOptimizedImage(url: string, maxWidth = 800, quality = 0.8): Promise<string> {
    if (!url) {
      return this.PLACEHOLDER;
    }
    if (this.cache[url]) {
      return this.cache[url];
    }

    try {
      const base64 = await this.optimizeImage(url, maxWidth, quality);
      this.cache[url] = base64;
      return base64;
    } catch (err) {
      console.warn(`[ImageCacheService] No se pudo optimizar la imagen ${url}. Usando placeholder.`, err);
      // No arrojamos error para mantener la resiliencia del PDF
      return this.PLACEHOLDER;
    }
  }

  private optimizeImage(url: string, maxWidth: number, quality: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      
      // Solo aplicamos crossOrigin para imágenes externas de otro origen
      const isExternal = url.startsWith('http://') || url.startsWith('https://');
      if (isExternal && !url.includes(window.location.host)) {
        img.crossOrigin = 'anonymous';
      }
      
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;

          // Redimensionamiento proporcional
          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }

          canvas.width = width;
          canvas.height = height;

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('No se pudo obtener el contexto 2D del Canvas');
          }

          ctx.drawImage(img, 0, 0, width, height);
          
          // Compresión de imagen a JPEG
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(dataUrl);
        } catch (e) {
          reject(e);
        }
      };

      img.onerror = () => {
        reject(new Error(`Error cargando archivo de imagen: ${url}`));
      };

      img.src = url;
    });
  }

  clearCache() {
    this.cache = {};
  }
}
