import { Injectable } from '@angular/core';
import type { TDocumentDefinitions, Content, ContextPageSize, Style } from 'pdfmake/interfaces';
import { PdfTemplate, PdfTemplateData } from '../models/pdf-template.model';
import { MenuCategory, MenuProduct } from '../models/menu-domain.model';
import { PdfBrandingConfig } from '../models/pdf-config.model';

@Injectable({ providedIn: 'root' })
export class NordikosMenuTemplate implements PdfTemplate {
  readonly id = 'default';
  readonly name = 'Plantilla Nórdicos Grill Carbón & Oro';

  build(data: PdfTemplateData): TDocumentDefinitions {
    const { categories, products, branding, generation, qrBase64, imagesMap } = data;

    // 1. Cargamos configuración visual y funcional con soporte de tema (claro/oscuro)
    const isLight = branding.theme === 'light';
    const accentColor = isLight ? '#B45309' : (branding.accentColor || '#FBBF24'); // Oro más oscuro para lectura en fondo claro
    const bgColor = isLight ? '#FAFAFA' : '#0B0B0B'; // Crema/Blanco vs Negro Carbón
    const textColor = isLight ? '#18181B' : '#FFFFFF'; // Zinc-900 vs Blanco
    const textMuted = isLight ? '#52525B' : '#CBD5E1'; // Zinc-600 vs Gris Muted
    const borderMuted = isLight ? '#E4E4E7' : '#27272A'; // Zinc-200 vs Zinc-800
    const emberColor = '#D97706'; // Naranja/Brasa

    const colors = {
      isLight,
      accentColor,
      bgColor,
      textColor,
      textMuted,
      borderMuted,
      emberColor
    };

    // 2. Definición del documento pdfMake
    const docDefinition: TDocumentDefinitions = {
      pageSize: generation.pageSize || 'A4',
      pageOrientation: generation.pageOrientation || 'portrait',
      pageMargins: [40, 60, 40, 60],
      
      // Metadatos profesionales
      info: {
        title: `Carta Digital - ${branding.heroQuote || 'Nórdicos Grill House'}`,
        author: 'Nórdicos Grill House',
        subject: 'Menú oficial en PDF',
        keywords: 'hamburguesas, asado, grill, nordikos, menu, pdf',
        creator: 'Sistema Nórdicos Web App'
      },

      // Fondo dinámico en todas las páginas
      background: (currentPage: number, pageSize: ContextPageSize) => {
        return {
          canvas: [
            {
              type: 'rect',
              x: 0,
              y: 0,
              w: pageSize.width,
              h: pageSize.height,
              color: bgColor
            }
          ]
        };
      },

      // Cabecera automática (se oculta en la portada)
      header: (currentPage: number) => {
        if (currentPage === 1) return null;
        return {
          text: 'NÓRDICOS GRILL HOUSE',
          alignment: 'center',
          fontSize: 9,
          font: 'PlayfairDisplay',
          bold: true,
          color: isLight ? '#71717A' : emberColor,
          margin: [0, 20, 0, 0]
        };
      },

      // Pie de página automático con paginación y mini QR (se oculta en la portada)
      footer: (currentPage: number, pageCount: number) => {
        if (currentPage === 1) return null;
        return {
          columns: [
            {
              image: qrBase64,
              fit: [30, 30],
              margin: [40, 0, 0, 0]
            },
            {
              text: `${branding.footerText}  ·  Página ${currentPage} de ${pageCount}`,
              alignment: 'center',
              fontSize: 8,
              font: 'Inter',
              color: textMuted,
              margin: [0, 10, 0, 0]
            },
            {
              text: 'Escanear para pedir online',
              alignment: 'right',
              fontSize: 7,
              font: 'Inter',
              color: accentColor,
              margin: [0, 10, 40, 0]
            }
          ],
          margin: [0, 10, 0, 20]
        };
      },

      // Contenido secuencial del documento
      content: [],

      defaultStyle: {
        font: 'Inter'
      },

      // Declaración de familias tipográficas
      styles: {
        coverSlogan: {
          font: 'Inter',
          fontSize: 12,
          color: accentColor,
          bold: true,
          alignment: 'center'
        },
        coverTitle: {
          font: 'PlayfairDisplay',
          fontSize: 28,
          color: textColor,
          bold: true,
          alignment: 'center',
          margin: [0, 10, 0, 10]
        },
        coverFooter: {
          font: 'Inter',
          fontSize: 9,
          color: textMuted,
          alignment: 'center'
        },
        sectionHeader: {
          font: 'PlayfairDisplay',
          fontSize: 18,
          bold: true,
          color: accentColor,
          margin: [0, 20, 0, 10]
        },
        productName: {
          font: 'PlayfairDisplay',
          fontSize: 12,
          bold: true,
          color: textColor
        },
        productPrice: {
          font: 'Inter',
          fontSize: 11,
          bold: true,
          color: accentColor
        },
        productDesc: {
          font: 'Inter',
          fontSize: 9,
          italics: true,
          color: textMuted
        },
        variantName: {
          font: 'Inter',
          fontSize: 9,
          color: textColor
        },
        variantPrice: {
          font: 'Inter',
          fontSize: 9,
          bold: true,
          color: accentColor
        }
      }
    };

    // 3. PASO 1: Construir Portada (Página 1)
    const coverContent = this.buildCoverPage(branding, qrBase64, imagesMap, colors);
    (docDefinition.content as Content[]).push(...coverContent);

    // 4. PASO 2: Recomendados del Chef (Página 2)
    if (generation.showChefRecommendations) {
      const chefProducts = products.filter(p => p.destacado && p.visible);
      if (chefProducts.length > 0) {
        const chefContent = this.buildChefRecommendations(chefProducts, imagesMap, colors);
        (docDefinition.content as Content[]).push(...chefContent);
      }
    }

    // 5. PASO 3: Listado de Categorías de la Carta (Páginas Siguientes)
    // Filtramos las categorías visibles
    const activeCategories = categories.filter(c => c.visible);
    
    activeCategories.forEach((category) => {
      const categoryProducts = products.filter(p => p.categoriaId === category.id && p.visible && !p.destacado);
      
      // Solo renderizamos la sección si la categoría tiene productos
      if (categoryProducts.length > 0) {
        const sectionContent = this.buildCategorySection(category, categoryProducts, imagesMap, colors);
        (docDefinition.content as Content[]).push(...sectionContent);
      }
    });

    return docDefinition;
  }

  /**
   * Construye los elementos de la Portada (Página 1)
   */
  private buildCoverPage(
    branding: PdfBrandingConfig, 
    qrBase64: string, 
    imagesMap: Record<string, string>,
    colors: any
  ): Content[] {
    const content: Content[] = [
      { text: '\n\n' }
    ];

    // Logo de Nórdicos en la parte superior de la portada
    const logoImgBase64 = branding.logoUrl ? imagesMap[branding.logoUrl] : null;
    if (logoImgBase64) {
      content.push({
        image: logoImgBase64,
        width: 100,
        alignment: 'center',
        margin: [0, 0, 0, 15]
      });
    }

    if (branding.heroQuote && branding.heroQuote.trim()) {
      content.push({ text: branding.heroQuote.toUpperCase(), style: 'coverSlogan' });
    }

    content.push(
      { text: 'NÓRDICOS GRILL HOUSE', style: 'coverTitle' },
      {
        canvas: [{ type: 'line', x1: 150, y1: 0, x2: 300, y2: 0, lineWidth: 1.5, lineColor: '#D97706' }],
        alignment: 'center',
        margin: [0, 5, 0, 20]
      }
    );

    // Imagen de Portada Principal
    const coverImgBase64 = imagesMap[branding.coverImageUrl];
    if (coverImgBase64) {
      content.push({
        image: coverImgBase64,
        width: 320,
        alignment: 'center',
        margin: [0, 10, 0, 30]
      });
    }

    // Bloque central de QR para pedir en línea
    content.push({
      columns: [
        { width: '*', text: '' },
        {
          width: 'auto',
          stack: [
            { image: qrBase64, fit: [100, 100], alignment: 'center' },
            { 
              text: 'ESCANEA PARA ORDENAR', 
              fontSize: 8, 
              font: 'Inter', 
              bold: true, 
              color: colors.accentColor, 
              alignment: 'center', 
              margin: [0, 8, 0, 0]
            }
          ],
          margin: [0, 0, 0, 40]
        },
        { width: '*', text: '' }
      ]
    });

    // Footer de la portada
    content.push({
      text: branding.footerText,
      style: 'coverFooter',
      absolutePosition: { y: 720 },
      margin: [40, 0, 40, 0]
    });

    // Salto de página para iniciar la carta
    content.push({ text: '', pageBreak: 'after' });

    return content;
  }

  /**
   * Construye la sección destacada de "Recomendados del Chef"
   */
  private buildChefRecommendations(
    chefProducts: MenuProduct[],
    imagesMap: Record<string, string>,
    colors: any
  ): Content[] {
    const content: Content[] = [
      { text: '🔥 RECOMENDADOS DEL CHEF', style: 'sectionHeader', color: '#D97706', margin: [0, 10, 0, 15], keepWithNext: true } as any
    ];

    chefProducts.forEach((product) => {
      const productImg = product.imagenUrl ? imagesMap[product.imagenUrl] : null;
      
      const detailsStack: Content = {
        stack: [
          {
            columns: [
              { text: product.nombre.toUpperCase(), style: 'productName' },
              { text: `$${product.precio}`, style: 'productPrice', alignment: 'right' }
            ]
          },
          { text: product.descripcion || 'Sin descripción.', style: 'productDesc', margin: [0, 4, 0, 6] }
        ]
      };

      // Si tiene variantes el recomendado, las listamos
      if (product.variants && product.variants.length > 0) {
        product.variants.forEach(variant => {
          (detailsStack.stack as Content[]).push({
            columns: [
              { text: `  • ${variant.nombre}`, style: 'variantName', margin: [10, 0, 0, 0] },
              { text: `$${variant.precio}`, style: 'variantPrice', alignment: 'right' }
            ],
            margin: [0, 2, 0, 2]
          });
        });
      }

      const displayImg = productImg || imagesMap['placeholder'];
      // Formato premium: Imagen al lado del texto
      content.push({
        unbreakable: true, // Evitar cortes de página en medio del recomendado
        columns: [
          {
            image: displayImg,
            width: 60,
            height: 60,
            fit: [60, 60]
          },
          detailsStack
        ],
        columnGap: 15,
        margin: [0, 10, 0, 15]
      });
    });

    content.push({
      canvas: [{ type: 'line', x1: 0, y1: 15, x2: 515, y2: 15, lineWidth: 0.5, lineColor: colors.borderMuted, dash: { length: 4, space: 4 } }],
      margin: [0, 0, 0, 15]
    });

    return content;
  }

  /**
   * Construye una sección estándar de categoría
   */
  private buildCategorySection(
    category: MenuCategory,
    categoryProducts: MenuProduct[],
    imagesMap: Record<string, string>,
    colors: any
  ): Content[] {
    const content: Content[] = [
      { text: category.nombre.toUpperCase(), style: 'sectionHeader', keepWithNext: true } as any
    ];

    // Estilo restaurante premium: tabla sin bordes con líneas punteadas inferiores
    const tableBody: any[][] = [];

    categoryProducts.forEach((product) => {
      const productImg = product.imagenUrl ? imagesMap[product.imagenUrl] : null;

      // Columna de información del producto (Texto)
      const infoStack: Content = {
        stack: [
          { text: product.nombre, style: 'productName' },
          { text: product.descripcion || 'Delicioso plato preparado con el toque norteño.', style: 'productDesc', margin: [0, 3, 0, 3] }
        ]
      };

      // Si tiene variantes, agregarlas
      if (product.variants && product.variants.length > 0) {
        product.variants.forEach(variant => {
          (infoStack.stack as Content[]).push({
            columns: [
              { text: `  - ${variant.nombre}`, style: 'variantName', fontSize: 8 },
              { text: `$${variant.precio}`, style: 'variantPrice', fontSize: 8, alignment: 'right' }
            ],
            margin: [0, 1, 0, 1]
          });
        });
      }

      // Estructuramos la celda izquierda con la imagen del plato (o el placeholder para mantener alineación)
      const displayImg = productImg || imagesMap['placeholder'];
      const leftCell: Content = {
        columns: [
          { image: displayImg, width: 35, height: 35, fit: [35, 35] },
          infoStack
        ],
        columnGap: 12
      };

      tableBody.push([
        leftCell,
        { text: `$${product.precio}`, style: 'productPrice', alignment: 'right', margin: [0, 2, 0, 0] }
      ]);
    });

    content.push({
      table: {
        widths: ['*', 'auto'],
        body: tableBody,
        dontBreakRows: true
      },
      layout: {
        defaultBorder: false,
        hLineColor: () => colors.borderMuted,
        hLineWidth: () => 0.5,
        hLineStyle: () => ({ dash: { length: 2, space: 2 } }), // Línea discontinua elegante
        paddingLeft: () => 0,
        paddingRight: () => 0,
        paddingTop: () => 8,
        paddingBottom: () => 8
      },
      margin: [0, 0, 0, 10]
    });

    return content;
  }
}
