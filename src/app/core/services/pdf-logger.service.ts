import { Injectable } from '@angular/core';

export interface PdfGenerationMetrics {
  productsCount: number;
  imagesCount: number;
  totalSizeKB: number;
  fontsLoadTimeMs: number;
  imagesLoadTimeMs: number;
  renderingTimeMs: number;
  totalTimeMs: number;
  cacheHit: boolean;
}

@Injectable({ providedIn: 'root' })
export class PdfLoggerService {
  logMetrics(metrics: PdfGenerationMetrics) {
    console.group('%c📊 REPORTE DE RENDIMIENTO - GENERADOR PDF', 'color: #FBBF24; font-weight: bold; font-size: 13px;');
    console.log(`Productos Procesados: %c${metrics.productsCount}`, 'font-weight: bold;');
    console.log(`Imágenes Procesadas: %c${metrics.imagesCount}`, 'font-weight: bold;');
    console.log(`Peso del PDF: %c${metrics.totalSizeKB.toFixed(2)} KB (${(metrics.totalSizeKB / 1024).toFixed(2)} MB)`, 'font-weight: bold; color: #4ADE80;');
    console.log(`Caché Utilizada: %c${metrics.cacheHit ? 'SÍ (Descarga instantánea)' : 'NO (Generación completa)'}`, `font-weight: bold; color: ${metrics.cacheHit ? '#4ADE80' : '#F87171'};`);
    
    if (!metrics.cacheHit) {
      console.log(`Tiempo Carga Fuentes: %c${metrics.fontsLoadTimeMs} ms`, 'color: #60A5FA;');
      console.log(`Tiempo Carga/Optimización Fotos: %c${metrics.imagesLoadTimeMs} ms`, 'color: #60A5FA;');
      console.log(`Tiempo Compilación pdfMake: %c${metrics.renderingTimeMs} ms`, 'color: #60A5FA;');
    }
    console.log(`Tiempo Proceso Total: %c${metrics.totalTimeMs} ms`, 'font-weight: bold; color: #FBBF24;');
    console.groupEnd();
  }
}
