import { PdfTemplateDataBuilder } from './pdf-template-data.builder';
import { PdfBrandingConfig, PdfGenerationConfig } from '../models/pdf-config.model';

describe('PdfTemplateDataBuilder', () => {
  let builder: PdfTemplateDataBuilder;

  const mockBranding: PdfBrandingConfig = {
    version: 1,
    updatedAt: '2026-07-06T12:00:00Z',
    logoUrl: 'logo.jpg',
    coverImageUrl: 'cover.jpg',
    accentColor: '#FBBF24',
    heroQuote: 'Quote',
    footerText: 'Footer'
  };

  const mockGeneration: PdfGenerationConfig = {
    pageSize: 'A4',
    pageOrientation: 'portrait',
    imageMaxWidth: 800,
    imageQuality: 0.8,
    showChefRecommendations: true,
    showQrOnFooter: true,
    currency: 'MXN',
    locale: 'es-MX',
    language: 'es',
    dateFormat: 'dd/MM/yyyy'
  };

  beforeEach(() => {
    builder = new PdfTemplateDataBuilder();
  });

  it('should throw error if build is called without categories', () => {
    expect(() => {
      builder
        .setProducts([])
        .setBranding(mockBranding)
        .setGeneration(mockGeneration)
        .setQrBase64('data:image/png;base64,...')
        .build();
    }).toThrowError(/Categorías/);
  });

  it('should throw error if build is called without products', () => {
    expect(() => {
      builder
        .setCategories([])
        .setBranding(mockBranding)
        .setGeneration(mockGeneration)
        .setQrBase64('data:image/png;base64,...')
        .build();
    }).toThrowError(/Productos/);
  });

  it('should throw error if build is called without branding config', () => {
    expect(() => {
      builder
        .setCategories([])
        .setProducts([])
        .setGeneration(mockGeneration)
        .setQrBase64('data:image/png;base64,...')
        .build();
    }).toThrowError(/configuración visual/);
  });

  it('should throw error if build is called without qrBase64', () => {
    expect(() => {
      builder
        .setCategories([])
        .setProducts([])
        .setBranding(mockBranding)
        .setGeneration(mockGeneration)
        .build();
    }).toThrowError(/QR base64/);
  });

  it('should successfully build if all data is set', () => {
    const data = builder
      .setCategories([])
      .setProducts([])
      .setBranding(mockBranding)
      .setGeneration(mockGeneration)
      .setQrBase64('data:image/png;base64,123')
      .setImagesMap({ 'key': 'val' })
      .build();

    expect(data).toBeTruthy();
    expect(data.categories.length).toBe(0);
    expect(data.branding.accentColor).toBe('#FBBF24');
    expect(data.qrBase64).toBe('data:image/png;base64,123');
    expect(data.imagesMap['key']).toBe('val');
  });
});
