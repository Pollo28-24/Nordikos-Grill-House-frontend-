import { Injectable, signal, computed, inject, PLATFORM_ID } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { ClientSubmittedOrder, CustomerProfile, OrderRequestLocation } from '../models/order.model';
import { getGoogleMapsUrl, parseLocationMetadata } from '../utils/order-location.utils';
import { formatServiceDisplayName } from '../utils/text-format.utils';

@Injectable({
  providedIn: 'root'
})
export class ClientOrdersService {
  private platformId = inject(PLATFORM_ID);

  private readonly ORDERS_KEY = 'nordikos_client_orders';
  private readonly PROFILE_KEY = 'nordikos_customer_profile';

  private _orders = signal<ClientSubmittedOrder[]>([]);
  readonly orders = this._orders.asReadonly();
  readonly hasOrders = computed(() => this._orders().length > 0);
  readonly ordersCount = computed(() => this._orders().length);

  constructor() {
    this.loadOrders();
  }

  loadOrders() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = localStorage.getItem(this.ORDERS_KEY);
      if (saved) {
        const parsed: ClientSubmittedOrder[] = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          this._orders.set(parsed);
        }
      }
    } catch (e) {
      console.warn('Error al cargar historial de pedidos locales:', e);
    }
  }

  addOrder(order: ClientSubmittedOrder) {
    // Agregamos al inicio para que el pedido más reciente aparezca primero
    const updated = [order, ...this._orders().filter(o => o.request_code !== order.request_code)];
    // Limitamos a los últimos 30 pedidos para no saturar localStorage
    const trimmed = updated.slice(0, 30);
    this._orders.set(trimmed);

    if (isPlatformBrowser(this.platformId)) {
      try {
        localStorage.setItem(this.ORDERS_KEY, JSON.stringify(trimmed));
      } catch (e) {
        console.warn('Error al guardar pedido en historial local:', e);
      }
    }
  }

  getCustomerProfile(): CustomerProfile | null {
    if (!isPlatformBrowser(this.platformId)) return null;
    try {
      const saved = localStorage.getItem(this.PROFILE_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved) as CustomerProfile;
      // Política de seguridad/frescura: nunca reciclar GPS viejo entre sesiones/pedidos
      const { location: _discardedLocation, ...cleanProfile } = parsed;
      return cleanProfile;
    } catch {
      return null;
    }
  }

  saveCustomerProfile(profile: CustomerProfile) {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      // Nunca persistir coordenadas GPS en el perfil del cliente
      const { location: _discardedLocation, ...profileWithoutLocation } = profile;
      localStorage.setItem(this.PROFILE_KEY, JSON.stringify(profileWithoutLocation));
    } catch (e) {
      console.warn('Error al guardar datos del cliente:', e);
    }
  }

  /**
   * Genera el mensaje estructurado de comanda para enviar por WhatsApp al negocio (951 222 4034),
   * con el formato completo idéntico al sistema de solicitudes y tickets.
   */
  getWhatsAppShareUrl(order: ClientSubmittedOrder, businessPhone: string = '5219512224034'): string {
    const lines: string[] = [
      `🍽️ *Nórdicos Grill House* 🍽️`,
      `📋 *Solicitud de Pedido:* #${order.request_code}`,
      `🏷️ *Servicio:* ${formatServiceDisplayName(order.service_name)}${order.cliente.numero_mesa ? ' (Mesa ' + order.cliente.numero_mesa + ')' : ''}`,
    ];

    try {
      const fecha = new Date(order.created_at);
      lines.push(`📅 *Fecha:* ${fecha.toLocaleDateString()} ${fecha.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    } catch {}

    lines.push(`----------------------------------------`);

    if (order.cliente.nombre) {
      lines.push(`👤 *Cliente:* ${order.cliente.nombre}`);
    }
    if (order.cliente.telefono) {
      lines.push(`📞 *Teléfono:* ${order.cliente.telefono}`);
    }

    if (order.service_code === 'delivery') {
      if (order.cliente.direccion) {
        lines.push(`📍 *Dirección:* ${order.cliente.direccion}`);
      }
      if (order.cliente.referencias) {
        lines.push(`📝 *Referencias:* ${order.cliente.referencias}`);
      }
      const mapsUrl = getGoogleMapsUrl(order.location, order.cliente.direccion);
      if (mapsUrl) {
        lines.push(`🗺️ *Ubicación GPS:* ${mapsUrl}`);
      }
    }

    if (order.metodo_pago) {
      const payMap: Record<string, string> = {
        efectivo: '💵 Efectivo (Pago al recibir)',
        tarjeta: '💳 Tarjeta (Terminal bancaria)',
        transferencia: '📱 Transferencia SPEI'
      };
      const payLabel = payMap[order.metodo_pago.toLowerCase()] || order.metodo_pago;
      lines.push(`💳 *Método de Pago:* ${payLabel}`);
    }

    lines.push(`----------------------------------------`);
    lines.push(`🛒 *DETALLE DEL PEDIDO:*`);

    order.items.forEach(item => {
      const variantStr = item.variante ? ` (${item.variante.nombre})` : '';
      const subtotal = (item.precio * item.cantidad).toFixed(2);
      lines.push(`• ${item.cantidad}x ${item.nombre}${variantStr} - $${subtotal}`);

      // Desglose de extras y modificadores
      if (item.modificadores && item.modificadores.length > 0) {
        item.modificadores.forEach(m => {
          const modPrice = Number(m.precio_unitario || 0);
          const priceStr = modPrice > 0 ? ` (+$${(modPrice * m.cantidad).toFixed(2)})` : '';
          const qtyStr = m.cantidad > 1 ? `${m.cantidad}x ` : '';
          lines.push(`   + ${qtyStr}${m.nombre_modificador}${priceStr}`);
        });
      }

      if (item.nota?.trim()) {
        lines.push(`   ↳ _Nota: "${item.nota.trim()}"_`);
      }
    });

    lines.push(`----------------------------------------`);

    const parsedNote = parseLocationMetadata(order.nota_general);
    if (parsedNote.cleanNote?.trim()) {
      lines.push(`💬 *Nota General:* ${parsedNote.cleanNote.trim()}`);
      lines.push(`----------------------------------------`);
    }

    lines.push(`💰 *TOTAL:* $${order.total.toFixed(2)}`);
    lines.push(``);
    lines.push(`_¡Hola! Les comparto mi comanda enviada desde el Menú Digital para su confirmación y seguimiento._`);

    const message = lines.join('\n');
    return `https://wa.me/${businessPhone}?text=${encodeURIComponent(message)}`;
  }

  /**
   * Genera el enlace de WhatsApp prellenado para enviar el comprobante de transferencia bancaria.
   */
  getTransferReceiptWhatsAppUrl(order: ClientSubmittedOrder, businessPhone: string = '5219512224034'): string {
    const cleanPhone = (businessPhone || '5219512224034').replace(/[^0-9]/g, '') || '5219512224034';
    const message = `Hola, hice el pedido ${order.request_code} por $${Number(order.total || 0).toFixed(2)} y pagué por transferencia. Te comparto mi comprobante.`;
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
  }
}
