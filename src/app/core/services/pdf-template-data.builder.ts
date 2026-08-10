import { MenuCategory, MenuProduct } from '../models/menu-domain.model';
import { PdfBrandingConfig, PdfGenerationConfig } from '../models/pdf-config.model';
import { PdfTemplateData } from '../models/pdf-template.model';

export class PdfTemplateDataBuilder {
  private categories: MenuCategory[] = [];
  private products: MenuProduct[] = [];
  private branding?: PdfBrandingConfig;
  private generation?: PdfGenerationConfig;
  private qrBase64?: string;
  private imagesMap: Record<string, string> = {};

  setCategories(categories: MenuCategory[]): this {
    this.categories = categories;
    return this;
  }

  setProducts(products: MenuProduct[]): this {
    this.products = products;
    return this;
  }

  setBranding(branding: PdfBrandingConfig): this {
    this.branding = branding;
    return this;
  }

  setGeneration(generation: PdfGenerationConfig): this {
    this.generation = generation;
    return this;
  }

  setQrBase64(qrBase64: string): this {
    this.qrBase64 = qrBase64;
    return this;
  }

  setImagesMap(imagesMap: Record<string, string>): this {
    this.imagesMap = imagesMap;
    return this;
  }

  build(): PdfTemplateData {
    if (!this.branding) {
      throw new Error('[PdfTemplateDataBuilder] La configuración estética de branding es obligatoria.');
    }
    if (!this.generation) {
      throw new Error('[PdfTemplateDataBuilder] La configuración funcional de generación es obligatoria.');
    }
    if (!this.qrBase64) {
      throw new Error('[PdfTemplateDataBuilder] El código QR dinámico base64 es obligatorio.');
    }
    if (!this.categories || this.categories.length === 0) {
      throw new Error('[PdfTemplateDataBuilder] La lista de categorías no puede estar vacía.');
    }
    if (!this.products || this.products.length === 0) {
      throw new Error('[PdfTemplateDataBuilder] La lista de productos no puede estar vacía.');
    }

    return {
      categories: this.categories,
      products: this.products,
      branding: this.branding,
      generation: this.generation,
      qrBase64: this.qrBase64,
      imagesMap: this.imagesMap
    };
  }
}
