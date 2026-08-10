import { Component, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { MenuPdfFacade } from '@core/services/menu-pdf.facade';
import { ExportService } from '@core/services/export.service';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { PdfBrandingConfig, PdfGenerationConfig } from '@core/models/pdf-config.model';

@Component({
  selector: 'app-menu-pdf',
  standalone: true,
  imports: [CommonModule, RouterLink, LucideAngularModule, CurrencyMxnPipe],
  templateUrl: './menu-pdf.html',
  styleUrls: ['./menu-pdf.css']
})
export class MenuPdfPage implements OnInit {
  readonly facade = inject(MenuPdfFacade);
  readonly exportService = inject(ExportService);

  selectedTheme: 'dark' | 'light' = 'dark';

  setTheme(theme: 'dark' | 'light') {
    this.selectedTheme = theme;
  }

  // Configuración por defecto del branding (en el futuro vendrá de Supabase)
  readonly brandingConfig: PdfBrandingConfig = {
    version: 2,
    updatedAt: '2026-07-06T13:20:00Z',
    logoUrl: '/assets/logo/logo 2 nordicos.jpg',
    coverImageUrl: '/assets/header/header 2.jpg',
    accentColor: '#FBBF24',
    heroQuote: '',
    footerText: 'Nórdicos Grill House - Sabor al norte'
  };

  // Configuración por defecto de la generación (i18n y dimensiones)
  readonly generationConfig: PdfGenerationConfig = {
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

  ngOnInit() {
    // Forzamos la precarga al iniciar para asegurar frescura
    this.facade.reload();
  }

  getProductsByCategory(categoryId: string): any[] {
    return this.facade.products().filter(p => p.categoriaId === categoryId && !p.destacado);
  }

  getChefRecommendations(): any[] {
    return this.facade.products().filter(p => p.destacado);
  }

  async downloadMenu() {
    try {
      // Inyectamos el tema seleccionado en la configuración de branding al descargar
      const brandingWithTheme: PdfBrandingConfig = {
        ...this.brandingConfig,
        theme: this.selectedTheme
      };

      await this.exportService.generateMenuPdf(
        this.facade.categories(),
        this.facade.products(),
        brandingWithTheme,
        this.generationConfig
      );
    } catch (err) {
      console.error('Error al descargar el menú:', err);
    }
  }
}
