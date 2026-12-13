import { PrintableOrder } from '../models/printable-order.model';
import { 
  TicketDocument, 
  TicketDocumentType, 
  TicketSection, 
  HeaderSection, 
  CustomerSection, 
  ItemsSection, 
  TotalsSection, 
  NotesSection, 
  FooterSection, 
  ProductItem, 
  TotalEntry 
} from '../models/ticket-document.model';
import { TicketPolicy, CustomerAccountPolicy, KitchenOrderPolicy } from '../policies/ticket.policy';
import { calculateItemPriceBreakdown } from '../utils/item-price-breakdown.utils';

export interface TicketBuildOptions {
  policy?: TicketPolicy;
  documentType?: TicketDocumentType;
  brandName?: string;
  tagline?: string;
  footerMessage?: string;
  currency?: string;
  locale?: string;
  stationTitle?: string;
  roundLabel?: string;
}

export class TicketDocumentBuilder {
  static build(order: PrintableOrder, options?: TicketBuildOptions): TicketDocument {
    const policy = options?.policy ?? (options?.documentType === 'kitchen' ? KitchenOrderPolicy : CustomerAccountPolicy);
    const documentType: TicketDocumentType = (policy.name as TicketDocumentType) || 'account';
    const sections: TicketSection[] = [];

    // 1. Sección de Encabezado (gobernada por la política)
    const header: HeaderSection = {
      id: 'section-header',
      type: 'header',
      brandName: policy.includeBranding ? (options?.brandName ?? 'Nórdicos') : undefined,
      tagline: policy.includeBranding ? (options?.tagline ?? 'Grill House') : undefined,
      orderIdentifier: order.numeroOrden ? `ORDEN #${order.numeroOrden}` : `ORDEN #${order.id}`,
      serviceType: order.tipoServicio,
      tableNumber: order.numeroMesa,
      timestamp: order.fechaCreacion,
      isKitchenBadge: policy.isKitchenBadge,
      stationTitle: options?.stationTitle,
      roundLabel: options?.roundLabel,
    };
    sections.push(header);

    // 2. Sección de Cliente (si existe)
    if (order.cliente && order.cliente.nombre) {
      const customer: CustomerSection = {
        id: 'section-customer',
        type: 'customer',
        name: order.cliente.nombre,
        phone: order.cliente.telefono
      };
      sections.push(customer);
    }

    // 3. Sección de Productos (gobernada por la política)
    const products: ProductItem[] = order.items.map(item => {
      const breakdown = calculateItemPriceBreakdown(
        item.cantidad,
        item.precioUnitario,
        item.total,
        item.modificadores
      );

      const itemModifiers = item.modificadores.map((mod, idx) => {
        const modBreakdown = breakdown.modifiers[idx];
        return Object.freeze({
          name: mod.nombre,
          quantity: modBreakdown.totalQuantity,
          unitPrice: modBreakdown.unitPrice,
          total: modBreakdown.total
        });
      });

      return Object.freeze({
        id: item.id,
        name: item.nombreProducto,
        quantity: breakdown.itemQuantity,
        unitPrice: breakdown.baseUnitPrice,
        total: breakdown.baseProductTotal,
        note: item.nota,
        variant: item.variante,
        modifiers: Object.freeze(itemModifiers)
      });
    });

    const itemsSection: ItemsSection = {
      id: 'section-items',
      type: 'items',
      items: Object.freeze(products),
      showPrices: policy.includePrices
    };
    sections.push(itemsSection);

    // 4. Sección de Totales (gobernada por la política)
    if (policy.includeTotals) {
      const entries: TotalEntry[] = [];
      const subtotalCalculado = products.reduce((acc, p) => {
        const modsSum = p.modifiers.reduce((mAcc, m) => mAcc + m.total, 0);
        return acc + p.total + modsSum;
      }, 0);
      const subtotalDisplay = order.subtotal !== undefined ? order.subtotal : subtotalCalculado;
      const descuentos = Number(order.totalDescuentos || 0);

      if (order.propina > 0 || descuentos > 0 || subtotalDisplay !== order.total) {
        entries.push({
          key: 'subtotal',
          label: 'Subtotal',
          amount: subtotalDisplay
        });
      }

      if (descuentos > 0) {
        entries.push({
          key: 'discount',
          label: 'Descuento (-)',
          amount: descuentos
        });
      }

      if (order.propina > 0) {
        entries.push({
          key: 'tip',
          label: 'Propina',
          amount: order.propina
        });
      }

      entries.push({
        key: 'total',
        label: 'TOTAL',
        amount: order.total,
        isHighlighted: true
      });

      if (order.pagos && order.pagos.length > 0) {
        let totalCambio = 0;
        for (const p of order.pagos) {
          if (p.tipoTransaccion === 'cobro') {
            const label = p.numeroComensal
              ? `Pago ${p.metodoNombre} (C${p.numeroComensal})`
              : `Pago ${p.metodoNombre}`;
            entries.push({
              key: 'paid',
              label,
              amount: p.monto + p.propina
            });
            totalCambio += Number(p.cambioEntregado || 0);
          }
        }
        if (totalCambio > 0) {
          entries.push({
            key: 'change',
            label: 'Cambio',
            amount: totalCambio
          });
        }
      }

      const neto = Math.max(0, subtotalDisplay - descuentos);
      const pagado = Number(order.totalPagado || 0);
      if (pagado > 0 && pagado < neto) {
        entries.push({
          key: 'balance',
          label: 'Saldo Pendiente',
          amount: Math.max(0, neto - pagado)
        });
      }

      const totalsSection: TotalsSection = {
        id: 'section-totals',
        type: 'totals',
        entries: Object.freeze(entries)
      };
      sections.push(totalsSection);
    }

    // 5. Sección de Notas Generales
    if (order.notaGeneral && order.notaGeneral.trim().length > 0) {
      const notesSection: NotesSection = {
        id: 'section-notes',
        type: 'notes',
        generalNote: order.notaGeneral.trim()
      };
      sections.push(notesSection);
    }

    // 6. Sección de Pie de Ticket (gobernada por la política)
    if (policy.includeFooter) {
      const footer: FooterSection = {
        id: 'section-footer',
        type: 'footer',
        message: options?.footerMessage ?? '¡Gracias por su preferencia!'
      };
      sections.push(footer);
    }

    return Object.freeze({
      metadata: Object.freeze({
        documentType,
        orderId: order.id,
        orderNumber: order.numeroOrden,
        createdAt: order.fechaCreacion,
        currency: options?.currency ?? 'MXN',
        locale: options?.locale ?? 'es-MX'
      }),
      sections: Object.freeze(sections)
    });
  }
}
