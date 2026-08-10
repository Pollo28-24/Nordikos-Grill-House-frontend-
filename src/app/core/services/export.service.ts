import { Injectable, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import * as QRCode from 'qrcode';

// Importación de pdfMake
import pdfMake from 'pdfmake/build/pdfmake';

// Modelos y Servicios
import { FontService } from './font.service';
import { ImageCacheService } from './image-cache.service';
import { PdfCacheService } from './pdf-cache.service';
import { PdfLoggerService, PdfGenerationMetrics } from './pdf-logger.service';
import { PdfTemplateRegistry } from './pdf-template.registry';
import { PdfTemplateDataBuilder } from './pdf-template-data.builder';
import { PdfBrandingConfig, PdfGenerationConfig } from '../models/pdf-config.model';
import { MenuCategory, MenuProduct } from '../models/menu-domain.model';

@Injectable({ providedIn: 'root' })
export class ExportService {
  private readonly fontService = inject(FontService);
  private readonly imageCacheService = inject(ImageCacheService);
  private readonly pdfCacheService = inject(PdfCacheService);
  private readonly pdfLoggerService = inject(PdfLoggerService);
  private readonly templateRegistry = inject(PdfTemplateRegistry);

  // Signals para comunicar el estado y progreso a la UI
  readonly isGenerating = signal(false);
  readonly progressPercentage = signal(0); // 0 a 100%

  /**
   * Orquesta la generación y guardado/compartido del PDF de la carta.
   */
  async generateMenuPdf(
    categories: MenuCategory[],
    products: MenuProduct[],
    branding: PdfBrandingConfig,
    generation: PdfGenerationConfig,
    templateId = 'default'
  ): Promise<void> {
    const startTime = performance.now();

    // 1. Validar caché para descargas consecutivas instantáneas
    const cachedBlob = this.pdfCacheService.getCachedPdf(branding.version, branding.updatedAt);
    if (cachedBlob) {
      await this.saveOrSharePdf(cachedBlob);
      this.pdfLoggerService.logMetrics({
        productsCount: products.length,
        imagesCount: products.filter(p => p.imagenUrl).length,
        totalSizeKB: cachedBlob.size / 1024,
        fontsLoadTimeMs: 0,
        imagesLoadTimeMs: 0,
        renderingTimeMs: 0,
        totalTimeMs: Math.round(performance.now() - startTime),
        cacheHit: true
      });
      return;
    }

    // Evitar generaciones concurrentes
    if (this.isGenerating()) {
      console.warn('[ExportService] Generación en curso. Ignorando solicitud duplicada.');
      return;
    }

    try {
      this.isGenerating.set(true);
      this.progressPercentage.set(10); // Iniciado

      // --- PIPELINE DE PREPARACIÓN ---

      // Paso 1: Carga de Fuentes
      const fontsStart = performance.now();
      const fontVfs = await this.fontService.loadFonts();
      const fontsLoadTimeMs = Math.round(performance.now() - fontsStart);
      this.progressPercentage.set(30);

      // Registrar fuentes en la instancia local de pdfMake (con compatibilidad híbrida para v0.2 y v0.3+)
      if ((pdfMake as any).virtualfs && typeof (pdfMake as any).virtualfs.writeFileSync === 'function') {
        for (const [filename, base64] of Object.entries(fontVfs)) {
          (pdfMake as any).virtualfs.writeFileSync(filename, base64, 'base64');
        }
      } else {
        (pdfMake as any).vfs = fontVfs;
      }
      
      (pdfMake as any).fonts = {
        PlayfairDisplay: {
          bold: 'PlayfairDisplay-Bold.ttf'
        },
        Inter: {
          normal: 'Inter-Regular.ttf',
          bold: 'Inter-SemiBold.ttf',
          italics: 'Inter-Regular.ttf'
        }
      };

      // Paso 2: Preparar QR (Carga el estático del local y cae al dinámico si falla)
      const imagesStart = performance.now();
      let qrBase64 = '';
      try {
        qrBase64 = await this.imageCacheService.getOptimizedImage(
          '/assets/Qr/menuQR.png',
          300,
          0.9
        );
      } catch (err) {
        console.warn('[ExportService] Error cargando QR estático, usando dinámico.', err);
        const currentUrl = typeof window !== 'undefined' ? `${window.location.origin}/menu` : 'https://nordikos-grill-house.com/menu';
        qrBase64 = await QRCode.toDataURL(currentUrl, {
          margin: 1,
          color: {
            dark: '#0B0B0B',
            light: '#FFFFFF'
          }
        });
      }

      // Paso 3: Optimizar y Cachear fotos en paralelo
      const imagesMap: Record<string, string> = {};
      const uniqueImages = Array.from(
        new Set([
          branding.logoUrl,
          branding.coverImageUrl,
          ...products.map(p => p.imagenUrl).filter((url): url is string => !!url)
        ])
      );

      let loadedCount = 0;
      const imagesPromises = uniqueImages.map(async (url) => {
        try {
          const optimized = await this.imageCacheService.getOptimizedImage(
            url,
            generation.imageMaxWidth || 800,
            generation.imageQuality || 0.8
          );
          imagesMap[url] = optimized;
        } finally {
          loadedCount++;
          // Progreso intermedio de carga de imágenes (mapea de 30% a 70%)
          const pct = 30 + Math.round((loadedCount / uniqueImages.length) * 40);
          this.progressPercentage.set(pct);
        }
      });

      await Promise.all(imagesPromises);
      // Inyectar el placeholder de imagen fallback por defecto para mantener alineaciones
      imagesMap['placeholder'] = this.imageCacheService.PLACEHOLDER;
      const imagesLoadTimeMs = Math.round(performance.now() - imagesStart);
      this.progressPercentage.set(75);

      // Paso 4: Construcción y validación del modelo de datos de la plantilla (Builder Pattern)
      const templateData = new PdfTemplateDataBuilder()
        .setCategories(categories)
        .setProducts(products)
        .setBranding(branding)
        .setGeneration(generation)
        .setQrBase64(qrBase64)
        .setImagesMap(imagesMap)
        .build();
      
      this.progressPercentage.set(80);

      // Paso 5: Obtener plantilla del registro y renderizar definición (TDocumentDefinitions)
      const renderStart = performance.now();
      const template = this.templateRegistry.get(templateId);
      const docDefinition = template.build(templateData);

      // Paso 6: Compilar PDF Blob asíncronamente
      const pdfBlob = await this.compilePdfBlob(docDefinition);
      const renderingTimeMs = Math.round(performance.now() - renderStart);
      this.progressPercentage.set(95);

      // Paso 7: Guardar en Caché
      this.pdfCacheService.cachePdf(branding.version, branding.updatedAt, pdfBlob);

      // Paso 8: Guardar o compartir según plataforma
      await this.saveOrSharePdf(pdfBlob);
      this.progressPercentage.set(100);

      // Registrar métricas de telemetría
      this.pdfLoggerService.logMetrics({
        productsCount: products.length,
        imagesCount: uniqueImages.length,
        totalSizeKB: pdfBlob.size / 1024,
        fontsLoadTimeMs,
        imagesLoadTimeMs,
        renderingTimeMs,
        totalTimeMs: Math.round(performance.now() - startTime),
        cacheHit: false
      });

    } catch (error) {
      console.error('[ExportService] Error crítico generando el PDF:', error);
      throw error;
    } finally {
      // Pequeño retardo antes de ocultar el estado de carga para dar fluidez visual
      setTimeout(() => {
        this.isGenerating.set(false);
        this.progressPercentage.set(0);
      }, 400);
    }
  }

  /**
   * Envuelve la generación de pdfMake en una promesa tipada
   */
  private compilePdfBlob(docDefinition: any): Promise<Blob> {
    return pdfMake.createPdf(docDefinition).getBlob();
  }

  /**
   * Guarda localmente en Web o comparte de forma nativa en Capacitor
   */
  private async saveOrSharePdf(blob: Blob): Promise<void> {
    const fileName = 'Menu_Nordikos.pdf';

    if (Capacitor.isNativePlatform()) {
      // Flujo móvil: Guardar archivo localmente y compartir nativo
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(blob);
        reader.onloadend = async () => {
          try {
            const base64Data = (reader.result as string).split(',')[1];
            
            // Guardamos el archivo en el almacenamiento temporal (Cache) del celular
            const writeResult = await Filesystem.writeFile({
              path: fileName,
              data: base64Data,
              directory: Directory.Cache
            });

            // Compartimos la URI del archivo local de forma nativa
            await Share.share({
              title: 'Carta Nórdicos Grill House',
              text: 'Te comparto nuestra carta digital en formato PDF.',
              url: writeResult.uri,
              dialogTitle: 'Enviar Menú PDF'
            });
            resolve();
          } catch (e) {
            reject(e);
          }
        };
        reader.onerror = reject;
      });
    } else {
      // Flujo web: Descarga automática directa del navegador
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }
  }
}
