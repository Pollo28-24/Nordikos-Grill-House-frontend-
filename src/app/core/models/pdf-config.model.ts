import type { PageSize, PageOrientation } from 'pdfmake/interfaces';

export interface PdfBrandingConfig {
  version: number;
  updatedAt: string;
  logoUrl: string;
  coverImageUrl: string;
  accentColor: string;
  heroQuote: string;
  footerText: string;
  theme?: 'dark' | 'light';
}

export interface PdfGenerationConfig {
  pageSize: PageSize;
  pageOrientation: PageOrientation;
  imageMaxWidth: number;
  imageQuality: number;
  showChefRecommendations: boolean;
  showQrOnFooter: boolean;
  currency: string;
  locale: string;
  language: string;
  dateFormat: string;
}
