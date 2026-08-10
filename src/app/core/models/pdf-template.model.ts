import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import type { PdfBrandingConfig, PdfGenerationConfig } from './pdf-config.model';
import type { MenuCategory, MenuProduct } from './menu-domain.model';

export interface PdfTemplateData {
  categories: MenuCategory[];
  products: MenuProduct[];
  branding: PdfBrandingConfig;
  generation: PdfGenerationConfig;
  qrBase64: string;
  imagesMap: Record<string, string>;
}

export interface PdfTemplate {
  id: string;
  name: string;
  build(data: PdfTemplateData): TDocumentDefinitions;
}
