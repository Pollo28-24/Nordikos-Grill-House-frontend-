import { Injectable, inject } from '@angular/core';
import { PdfTemplate } from '../models/pdf-template.model';
import { NordikosMenuTemplate } from '../templates/nordikos-menu.template';

@Injectable({ providedIn: 'root' })
export class PdfTemplateRegistry {
  private templates: Map<string, PdfTemplate> = new Map();

  constructor() {
    // Registramos la plantilla por defecto de Nórdicos Grill House
    const defaultTemplate = inject(NordikosMenuTemplate);
    this.register(defaultTemplate);
  }

  register(template: PdfTemplate) {
    this.templates.set(template.id, template);
    console.log(`[PdfTemplateRegistry] Plantilla "${template.name}" (${template.id}) registrada.`);
  }

  get(id: string): PdfTemplate {
    const template = this.templates.get(id);
    if (!template) {
      const def = this.templates.get('default');
      if (!def) {
        throw new Error('[PdfTemplateRegistry] No se encontró ninguna plantilla por defecto registrada.');
      }
      console.warn(`[PdfTemplateRegistry] Plantilla "${id}" no encontrada. Utilizando la plantilla por defecto.`);
      return def;
    }
    return template;
  }

  getAll(): PdfTemplate[] {
    return Array.from(this.templates.values());
  }
}
