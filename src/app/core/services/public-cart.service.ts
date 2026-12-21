import { Injectable, PLATFORM_ID, inject, signal, computed, effect } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { Product, ProductVariant, CartCustomization } from '../models/product.model';
import { CartItem, normalizeCartItem, OrderCreateModifier } from '../models/order.model';

export type { CartItem };

export const PUBLIC_CART_STORAGE_KEY = 'nordikos_public_cart';
export const PUBLIC_CART_SCHEMA_VERSION = 2 as const;
export const PUBLIC_CART_MAX_ITEM_QTY = 25;
export const PUBLIC_CART_MAX_NOTE_LEN = 250;

function resolveProductImageUrl(product: Product): string | undefined {
  const fromGallery = product.images?.find(img => typeof img?.url === 'string' && img.url.trim().length > 0)?.url;
  const raw = fromGallery || product.imagen_url || undefined;
  return raw ? raw.trim() : undefined;
}

function sanitizeNote(note?: string | null): string | null {
  if (!note) return null;
  const trimmed = String(note).slice(0, PUBLIC_CART_MAX_NOTE_LEN);
  return trimmed.length > 0 ? trimmed : null;
}

export interface PersistedPublicCartV2 {
  readonly version: typeof PUBLIC_CART_SCHEMA_VERSION;
  readonly items: CartItem[];
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidCartItemV2(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const item = raw as Record<string, unknown>;
  const hasId = typeof item['cart_item_id'] === 'string' && item['cart_item_id'].length > 0;
  const hasProdId =
    (typeof item['producto_id'] === 'string' && item['producto_id'].length > 0) ||
    (typeof item['producto_id'] === 'number' && Number.isFinite(item['producto_id']));
  const hasName = typeof item['nombre_producto'] === 'string' && item['nombre_producto'].length > 0;
  const hasValidQty =
    typeof item['cantidad'] === 'number' && Number.isFinite(item['cantidad']) && item['cantidad'] >= 1;
  const hasValidMods = item['modificadores'] === undefined || Array.isArray(item['modificadores']);

  return (
    hasId &&
    hasProdId &&
    hasName &&
    hasValidQty &&
    hasValidMods &&
    isFiniteNonNegative(item['precio_base']) &&
    isFiniteNonNegative(item['precio_modificadores']) &&
    isFiniteNonNegative(item['precio_total_unitario'])
  );
}

/**
 * Parsea y valida el carrito guardado en localStorage.
 * Solo acepta el sobre versionado v2 ({ version: 2, items }) y descarta
 * carritos sin versión, con versión desconocida, JSON corrupto o ítems inválidos
 * en lugar de intentar reconstruir precios heredados.
 */
export function parsePersistedPublicCart(raw: string | null): CartItem[] {
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed) ||
      parsed['version'] !== PUBLIC_CART_SCHEMA_VERSION ||
      !Array.isArray(parsed['items'])
    ) {
      return [];
    }

    return parsed['items']
      .filter(isValidCartItemV2)
      .map(item => normalizeCartItem(item));
  } catch {
    return [];
  }
}

function areModifiersEqual(a: OrderCreateModifier[], b: OrderCreateModifier[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort((x, y) => x.nombre_modificador.localeCompare(y.nombre_modificador));
  const sortedB = [...b].sort((x, y) => x.nombre_modificador.localeCompare(y.nombre_modificador));
  return sortedA.every((modA, i) => 
    modA.nombre_modificador === sortedB[i].nombre_modificador && 
    modA.cantidad === sortedB[i].cantidad && 
    (modA.precio_unitario || 0) === (sortedB[i].precio_unitario || 0)
  );
}

@Injectable({
  providedIn: 'root'
})
export class PublicCartService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly STORAGE_KEY = PUBLIC_CART_STORAGE_KEY;

  // Signals for state management
  private _items = signal<CartItem[]>([]);

  // Computed values
  readonly items = this._items.asReadonly();
  
  readonly totalItems = computed(() => 
    this._items().reduce((acc, item) => acc + item.cantidad, 0)
  );

  readonly totalAmount = computed(() => 
    this._items().reduce((acc, item) => acc + ((item.precio_total_unitario ?? item.precio_unitario ?? item.precio ?? 0) * item.cantidad), 0)
  );

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      const saved = localStorage.getItem(this.STORAGE_KEY);
      if (saved) {
        this._items.set(parsePersistedPublicCart(saved));
      }

      // Save versioned schema to local storage whenever items change
      effect(() => {
        const envelope: PersistedPublicCartV2 = {
          version: PUBLIC_CART_SCHEMA_VERSION,
          items: this._items(),
        };
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(envelope));
      });
    }
  }

  addCustomizedProduct(customization: CartCustomization) {
    const { product, variant, quantity, modifiers, note } = customization;
    const mods: OrderCreateModifier[] = (modifiers || []).map(m => ({
      modificador_id: m.modifierId,
      nombre_modificador: m.nombre,
      cantidad: m.cantidad,
      precio_unitario: m.precioUnitario
    }));

    const basePrice = Math.max(
      0,
      variant
        ? (variant.precio - (variant.descuento || 0))
        : ((product.precio || 0) - (product.descuento || 0))
    );
    
    const modsPrice = mods.reduce((sum, m) => sum + (Number(m.precio_unitario || 0) * Number(m.cantidad || 1)), 0);
    const unitPrice = basePrice + modsPrice;

    const items = [...this._items()];
    
    // Check if an identical item exists (same product, same variant, same note, same modifiers)
    const existingIndex = items.findIndex(i => 
      String(i.producto_id ?? i.product_id) === String(product.id) &&
      (!variant || String(i.variante_id ?? i.variante?.id) === String(variant.id)) &&
      (i.nota || null) === (note || null) &&
      areModifiersEqual(i.modificadores || [], mods)
    );

    if (existingIndex > -1) {
      const clampedQty = Math.min(PUBLIC_CART_MAX_ITEM_QTY, items[existingIndex].cantidad + quantity);
      items[existingIndex] = {
        ...items[existingIndex],
        cantidad: clampedQty,
        imagen_url: items[existingIndex].imagen_url || resolveProductImageUrl(product)
      };
    } else {
      const newItem: CartItem = normalizeCartItem({
        cart_item_id: crypto.randomUUID(),
        producto_id: product.id,
        nombre_producto: product.nombre,
        precio_base: basePrice,
        precio_modificadores: modsPrice,
        precio_total_unitario: unitPrice,
        precio_unitario: unitPrice,
        precio: unitPrice,
        precio_original: variant ? variant.precio : (product.precio || 0),
        descuento: variant ? (variant.descuento || 0) : (product.descuento || 0),
        cantidad: Math.max(1, Math.min(PUBLIC_CART_MAX_ITEM_QTY, quantity)),
        imagen_url: resolveProductImageUrl(product),
        variante_id: variant?.id,
        nombre_variante: variant?.nombre,
        variante: variant ? {
          id: String(variant.id),
          nombre: variant.nombre,
          precio: variant.precio
        } : undefined,
        nota: sanitizeNote(note),
        modificadores: mods
      });
      items.push(newItem);
    }

    this._items.set(items);
  }

  addToCart(
    product: Product,
    variant?: ProductVariant,
    cantidad: number = 1,
    nota?: string,
    modificadores: OrderCreateModifier[] = []
  ) {
    const items = [...this._items()];
    const mods = modificadores || [];

    // Check if item with same product, variant and modifiers already exists
    const existingIndex = mods.length === 0 ? items.findIndex(i => 
      String(i.producto_id ?? i.product_id) === String(product.id) && 
      (!variant || String(i.variante_id ?? i.variante?.id) === String(variant.id)) &&
      (!i.modificadores || i.modificadores.length === 0)
    ) : -1;

    if (existingIndex > -1) {
      items[existingIndex] = {
        ...items[existingIndex],
        cantidad: Math.min(PUBLIC_CART_MAX_ITEM_QTY, items[existingIndex].cantidad + cantidad),
        nota: sanitizeNote(nota) || items[existingIndex].nota,
        imagen_url: items[existingIndex].imagen_url || resolveProductImageUrl(product)
      };
    } else {
      const basePrice = Math.max(
        0,
        variant
          ? (variant.precio - (variant.descuento || 0))
          : ((product.precio || 0) - (product.descuento || 0))
      );
      const modsPrice = mods.reduce((sum, m) => sum + (Number(m.precio_unitario || 0) * Number(m.cantidad || 1)), 0);
      const unitPrice = basePrice + modsPrice;

      const newItem: CartItem = normalizeCartItem({
        cart_item_id: crypto.randomUUID(),
        producto_id: product.id,
        nombre_producto: product.nombre,
        precio_base: basePrice,
        precio_modificadores: modsPrice,
        precio_total_unitario: unitPrice,
        precio_unitario: unitPrice,
        precio: unitPrice,
        precio_original: variant ? variant.precio : (product.precio || 0),
        descuento: variant ? (variant.descuento || 0) : (product.descuento || 0),
        cantidad: Math.max(1, Math.min(PUBLIC_CART_MAX_ITEM_QTY, cantidad)),
        imagen_url: resolveProductImageUrl(product),
        variante_id: variant?.id,
        nombre_variante: variant?.nombre,
        variante: variant ? {
          id: String(variant.id),
          nombre: variant.nombre,
          precio: variant.precio
        } : undefined,
        nota: sanitizeNote(nota),
        modificadores: mods
      });
      items.push(newItem);
    }

    this._items.set(items);
  }

  updateNota(itemId: string, nota: string) {
    const items = [...this._items()];
    const index = items.findIndex(i => i.cart_item_id === itemId || i.id === itemId);
    
    if (index > -1) {
      items[index] = { ...items[index], nota: sanitizeNote(nota) };
      this._items.set(items);
    }
  }

  removeFromCart(itemId: string): { item: CartItem; index: number } | null {
    const items = this._items();
    const index = items.findIndex(i => i.cart_item_id === itemId || i.id === itemId);
    if (index === -1) return null;
    const removed = items[index];
    this._items.set(items.filter((_, idx) => idx !== index));
    return { item: removed, index };
  }

  restoreItem(item: CartItem, index?: number) {
    const items = [...this._items()];
    if (items.some(i => i.cart_item_id === item.cart_item_id)) return;
    if (index !== undefined && index >= 0 && index <= items.length) {
      items.splice(index, 0, item);
    } else {
      items.push(item);
    }
    this._items.set(items);
  }

  /** Hidrata miniaturas faltantes en carritos viejos guardados antes del fix */
  syncImagesFromCatalog(products: Product[]) {
    if (!products?.length) return;
    const byId = new Map<string, string>();
    for (const p of products) {
      const url = resolveProductImageUrl(p);
      if (url) byId.set(String(p.id), url);
    }
    let changed = false;
    const updated = this._items().map(item => {
      if (item.imagen_url) return item;
      const found = byId.get(String(item.producto_id ?? item.product_id ?? ''));
      if (found) {
        changed = true;
        return { ...item, imagen_url: found };
      }
      return item;
    });
    if (changed) {
      this._items.set(updated);
    }
  }

  updateQuantity(itemId: string, delta: number): 'updated' | 'removed' | 'max' | 'missing' {
    const items = [...this._items()];
    const index = items.findIndex(i => i.cart_item_id === itemId || i.id === itemId);
    if (index === -1) return 'missing';

    const current = items[index].cantidad;
    const newQty = current + delta;
    if (newQty <= 0) {
      items.splice(index, 1);
      this._items.set(items);
      return 'removed';
    }
    if (newQty > PUBLIC_CART_MAX_ITEM_QTY) {
      return 'max';
    }
    items[index] = { ...items[index], cantidad: newQty };
    this._items.set(items);
    return 'updated';
  }

  updateSimpleProductQuantity(productId: string | number, delta: number): 'updated' | 'removed' | 'max' | 'missing' {
    const targetId = String(productId);
    const items = this._items();
    const match = items.find(i =>
      String(i.producto_id ?? i.product_id) === targetId &&
      !i.variante_id &&
      !i.variante &&
      (!i.modificadores || i.modificadores.length === 0)
    );
    if (!match) return 'missing';
    return this.updateQuantity(match.cart_item_id || match.id, delta);
  }

  replaceItems(items: CartItem[]) {
    this._items.set(items);
  }

  clearCart() {
    this._items.set([]);
  }

  generateWhatsAppMessage(businessPhone: string = '5219512224034'): string {
    if (this._items().length === 0) return '';

    let message = `*Nuevo pedido - Nórdicos Grill House*\n\n`;
    
    this._items().forEach(item => {
      const variantStr = item.nombre_variante ? ` (${item.nombre_variante})` : (item.variante ? ` (${item.variante.nombre})` : '');
      const unit = item.precio_total_unitario ?? item.precio_unitario ?? item.precio ?? 0;
      message += `*${item.cantidad}x ${item.nombre_producto}${variantStr}* - $${(unit * item.cantidad).toFixed(2)}\n`;
      
      if (item.modificadores && item.modificadores.length > 0) {
        message += `  Extras:\n`;
        item.modificadores.forEach(m => {
          const qtyStr = m.cantidad > 1 ? ` x${m.cantidad}` : '';
          const priceStr = (m.precio_unitario && m.precio_unitario > 0) 
            ? ` (+$${(m.precio_unitario * m.cantidad).toFixed(2)})` 
            : '';
          message += `  • ${m.nombre_modificador}${qtyStr}${priceStr}\n`;
        });
      }

      if (item.nota) {
        message += `  Nota: "${item.nota}"\n`;
      }
      message += `\n`;
    });

    message += `*Total: $${this.totalAmount().toFixed(2)}*\n\n_Pedido generado desde el menú digital._`;

    const encodedMessage = encodeURIComponent(message);
    return `https://wa.me/${businessPhone}?text=${encodedMessage}`;
  }
}
