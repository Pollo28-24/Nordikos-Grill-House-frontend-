import {
  DestroyRef,
  Injectable,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '@auth/data-access/auth.services';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { LoggerService } from './logger.service';
import { ClientOrdersService } from './client-orders.service';
import { ProductsService } from './products.service';
import { ProductsApi } from '@core/api/products.api';
import { ModifiersService } from './modifiers/modifiers.service';
import { PublicCartService } from './public-cart.service';
import {
  ClientSubmittedOrder,
  ClientSubmittedOrderItem,
  OrderCreateModifier,
} from '@core/models/order.model';
import type { Modifier, Product, ProductVariant } from '@core/models/product.model';

export interface CustomerAccountProfile {
  id: number;
  usuario_id: string | null;
  nombre: string | null;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  referencias_habituales: string | null;
  fecha_nacimiento: string | null;
  puntos_disponibles: number;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface CustomerProfileUpdateInput {
  nombre: string;
  telefono?: string | null;
  direccion?: string | null;
  referencias_habituales?: string | null;
  fecha_nacimiento?: string | null;
}

export interface CustomerOrderLineModifier {
  modificador_id: number | null;
  nombre_modificador: string;
  cantidad: number;
  precio_unitario: number;
}

export interface CustomerOrderLine {
  producto_id: number | null;
  variante_id: number | null;
  nombre_producto: string;
  cantidad: number;
  precio_unitario: number;
  total: number;
  nota: string | null;
  estado?: string | null;
  modificadores: CustomerOrderLineModifier[];
}

export interface CustomerUnifiedOrder {
  key: string;
  request_id: number | null;
  request_code: string;
  order_id: number | null;
  numero_orden: number | null;
  created_at: string;
  service_name: string;
  service_code: 'mesa' | 'llevar' | 'delivery';
  payment_method: string | null;
  pago_estado?: 'pendiente' | 'por_confirmar' | 'confirmado' | null;
  total: number;
  nota_general: string | null;
  numero_mesa: string | null;
  direccion_entrega: string | null;
  referencias: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  status_code: 'pending' | 'accepted' | 'rejected' | 'expired' | 'pendiente' | 'confirmado' | 'entregado' | 'cancelado';
  status_label: string;
  status_tone: 'pending' | 'preparing' | 'delivered' | 'rejected';
  status_reason: string | null;
  items: CustomerOrderLine[];
}

interface RawRelationName {
  id?: number;
  nombre?: string | null;
  tipo?: string | null;
}

function inferServiceCode(serviceName: string | null | undefined): 'mesa' | 'llevar' | 'delivery' {
  const lower = (serviceName ?? '').toLowerCase();
  if (lower.includes('domicilio') || lower.includes('delivery')) return 'delivery';
  if (lower.includes('mesa') || lower.includes('comedor')) return 'mesa';
  return 'llevar';
}

function resolveStatusDisplay(
  reqStatus: string | null,
  orderStatus: string | null,
  numeroOrden: number | null,
  reqReason: string | null,
  orderCancelReason: string | null
): Pick<CustomerUnifiedOrder, 'status_code' | 'status_label' | 'status_tone' | 'status_reason'> {
  if (orderStatus) {
    switch (orderStatus) {
      case 'entregado':
        return {
          status_code: 'entregado',
          status_label: numeroOrden ? `Entregado · Orden #${numeroOrden}` : 'Entregado',
          status_tone: 'delivered',
          status_reason: null,
        };
      case 'cancelado':
        return {
          status_code: 'cancelado',
          status_label: numeroOrden ? `Cancelado · Orden #${numeroOrden}` : 'Cancelado',
          status_tone: 'rejected',
          status_reason: orderCancelReason ?? reqReason,
        };
      case 'confirmado':
        return {
          status_code: 'confirmado',
          status_label: numeroOrden ? `En cocina · Orden #${numeroOrden}` : 'Confirmado en cocina',
          status_tone: 'preparing',
          status_reason: null,
        };
      default:
        return {
          status_code: 'pendiente',
          status_label: numeroOrden ? `En proceso · Orden #${numeroOrden}` : 'En proceso',
          status_tone: 'preparing',
          status_reason: null,
        };
    }
  }

  switch (reqStatus) {
    case 'rejected':
      return {
        status_code: 'rejected',
        status_label: 'Solicitud rechazada',
        status_tone: 'rejected',
        status_reason: reqReason,
      };
    case 'expired':
      return {
        status_code: 'expired',
        status_label: 'Solicitud expirada',
        status_tone: 'rejected',
        status_reason: reqReason,
      };
    case 'accepted':
      return {
        status_code: 'accepted',
        status_label: 'Aceptado en restaurante',
        status_tone: 'preparing',
        status_reason: null,
      };
    default:
      return {
        status_code: 'pending',
        status_label: 'Esperando confirmación de caja',
        status_tone: 'pending',
        status_reason: null,
      };
  }
}

@Injectable({
  providedIn: 'root',
})
export class CustomerAccountService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService).supabaseClient;
  private readonly logger = inject(LoggerService);
  private readonly clientOrdersService = inject(ClientOrdersService);
  private readonly productsService = inject(ProductsService);
  private readonly productsApi = inject(ProductsApi);
  private readonly modifiersService = inject(ModifiersService);
  private readonly publicCartService = inject(PublicCartService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly _customerProfile = signal<CustomerAccountProfile | null>(null);
  private readonly _unifiedOrders = signal<CustomerUnifiedOrder[]>([]);
  private readonly _loadingProfile = signal(false);
  private readonly _loadingOrders = signal(false);
  private readonly _savingProfile = signal(false);
  private readonly _error = signal<string | null>(null);

  readonly customerProfile = this._customerProfile.asReadonly();
  readonly unifiedOrders = this._unifiedOrders.asReadonly();
  readonly loadingProfile = this._loadingProfile.asReadonly();
  readonly loadingOrders = this._loadingOrders.asReadonly();
  readonly savingProfile = this._savingProfile.asReadonly();
  readonly error = this._error.asReadonly();
  readonly hasOrders = computed(() => this._unifiedOrders().length > 0);
  readonly ordersCount = computed(() => this._unifiedOrders().length);

  readonly asClientSubmittedOrders = computed<ClientSubmittedOrder[]>(() => {
    return this._unifiedOrders().map((o) => this.toClientSubmittedOrder(o));
  });

  private realtimeChannel: RealtimeChannel | null = null;
  private realtimeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private activeCustomerId: number | null = null;

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      effect(() => {
        const isCust = this.authService.isCustomer();
        const userId = this.authService.user()?.id ?? null;

        if (isCust && userId) {
          void this.loadAll();
        } else {
          this.clearState();
        }
      });

      this.destroyRef.onDestroy(() => {
        this.unsubscribeRealtime();
      });
    }
  }

  async loadAll(): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || !this.authService.isCustomer()) {
      return;
    }
    await Promise.all([this.loadProfile(), this.refreshHistory()]);
    const cid = this._customerProfile()?.id ?? null;
    if (cid) {
      this.subscribeRealtime(cid);
    }
  }

  async loadProfile(): Promise<CustomerAccountProfile | null> {
    if (!isPlatformBrowser(this.platformId) || !this.authService.isCustomer()) {
      return null;
    }

    this._loadingProfile.set(true);
    this._error.set(null);
    try {
      const uid = this.authService.user()?.id;
      if (!uid) return null;

      const { data, error } = await this.supabase
        .from('clientes')
        .select(
          'id, usuario_id, nombre, telefono, email, direccion, referencias_habituales, fecha_nacimiento, puntos_disponibles, created_at, updated_at'
        )
        .eq('usuario_id', uid)
        .maybeSingle();

      if (error) {
        throw error;
      }

      const profile = (data as CustomerAccountProfile | null) ?? null;
      this._customerProfile.set(profile);
      return profile;
    } catch (err) {
      this.logger.error('Error cargando perfil del cliente', err, 'CustomerAccountService');
      this._error.set('No se pudo cargar tu perfil guardado.');
      return null;
    } finally {
      this._loadingProfile.set(false);
    }
  }

  async refreshHistory(): Promise<CustomerUnifiedOrder[]> {
    if (!isPlatformBrowser(this.platformId) || !this.authService.isCustomer()) {
      return [];
    }

    this._loadingOrders.set(true);
    this._error.set(null);
    try {
      const [reqRes, ordRes] = await Promise.all([
        this.supabase
          .from('order_requests')
          .select(
            'id, cliente_id, request_code, estado, total, nota_general, tipo_servicio_id, numero_mesa, direccion_entrega, motivo_rechazo, created_at, accepted_at, metodo_pago_id, pago_estado, latitude, longitude, accuracy, referencias, expira_en, tipos_servicio(id, nombre), metodos_pago(id, nombre, tipo), order_request_items(id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, order_request_item_modificadores(modificador_id, nombre_modificador, cantidad, precio_unitario))'
          )
          .order('created_at', { ascending: false })
          .limit(40),
        this.supabase
          .from('orders')
          .select(
            'id, numero_orden, cliente_id, fecha_creacion, total, estado_pedido, estado_pago, metodo_pago_id, tipo_servicio_id, client_request_id, nota_general, motivo_cancelacion, numero_mesa, direccion_entrega, latitude, longitude, accuracy, referencias, tipos_servicio(id, nombre), metodos_pago(id, nombre, tipo), order_items(id, producto_id, variante_id, nombre_producto, cantidad, precio_unitario, total, nota, estado, order_item_modificadores(modificador_id, nombre_modificador, cantidad, precio_unitario))'
          )
          .order('fecha_creacion', { ascending: false })
          .limit(40),
      ]);

      if (reqRes.error) throw reqRes.error;
      if (ordRes.error) throw ordRes.error;

      const rawRequests = (reqRes.data ?? []) as any[];
      const rawOrders = (ordRes.data ?? []) as any[];

      const ordersByReqCode = new Map<string, any>();
      for (const ord of rawOrders) {
        const code = typeof ord.client_request_id === 'string' ? ord.client_request_id.trim() : '';
        if (code) {
          ordersByReqCode.set(code, ord);
        }
      }

      const unified: CustomerUnifiedOrder[] = [];
      const consumedOrderIds = new Set<number>();

      for (const req of rawRequests) {
        const reqCode = String(req.request_code || `SOL-${req.id}`);
        const matchedOrder = ordersByReqCode.get(reqCode) ?? null;
        if (matchedOrder?.id) {
          consumedOrderIds.add(Number(matchedOrder.id));
        }

        const reqService = req.tipos_servicio as RawRelationName | null;
        const ordService = matchedOrder?.tipos_servicio as RawRelationName | null;
        const serviceName = ordService?.nombre || reqService?.nombre || 'Pedido web';

        const reqPay = req.metodos_pago as RawRelationName | null;
        const ordPay = matchedOrder?.metodos_pago as RawRelationName | null;
        const paymentName = ordPay?.nombre || reqPay?.nombre || null;

        const sourceItems =
          matchedOrder && Array.isArray(matchedOrder.order_items) && matchedOrder.order_items.length > 0
            ? matchedOrder.order_items.filter((i: any) => i.estado !== 'cancelado')
            : req.order_request_items ?? [];

        const lines: CustomerOrderLine[] = (sourceItems as any[]).map((item) => {
          const modsRaw =
            item.order_item_modificadores ?? item.order_request_item_modificadores ?? [];
          return {
            producto_id: item.producto_id !== null && item.producto_id !== undefined ? Number(item.producto_id) : null,
            variante_id: item.variante_id !== null && item.variante_id !== undefined ? Number(item.variante_id) : null,
            nombre_producto: String(item.nombre_producto || 'Producto'),
            cantidad: Number(item.cantidad || 1),
            precio_unitario: Number(item.precio_unitario || 0),
            total: Number(item.total ?? Number(item.precio_unitario || 0) * Number(item.cantidad || 1)),
            nota: item.nota ?? null,
            estado: item.estado ?? null,
            modificadores: (modsRaw as any[]).map((m) => ({
              modificador_id: m.modificador_id !== null && m.modificador_id !== undefined ? Number(m.modificador_id) : null,
              nombre_modificador: String(m.nombre_modificador || ''),
              cantidad: Number(m.cantidad || 1),
              precio_unitario: Number(m.precio_unitario || 0),
            })),
          };
        });

        const statusDisplay = resolveStatusDisplay(
          req.estado ?? null,
          matchedOrder?.estado_pedido ?? null,
          matchedOrder?.numero_orden ?? null,
          req.motivo_rechazo ?? null,
          matchedOrder?.motivo_cancelacion ?? null
        );

        unified.push({
          key: `req-${req.id}`,
          request_id: Number(req.id),
          request_code: reqCode,
          order_id: matchedOrder?.id ? Number(matchedOrder.id) : null,
          numero_orden: matchedOrder?.numero_orden ?? null,
          created_at: String(req.created_at || matchedOrder?.fecha_creacion || new Date().toISOString()),
          service_name: serviceName,
          service_code: inferServiceCode(serviceName),
          payment_method: paymentName,
          pago_estado: req.pago_estado ?? null,
          total: Number(matchedOrder?.total ?? req.total ?? 0),
          nota_general: matchedOrder?.nota_general ?? req.nota_general ?? null,
          numero_mesa: matchedOrder?.numero_mesa ?? req.numero_mesa ?? null,
          direccion_entrega: matchedOrder?.direccion_entrega ?? req.direccion_entrega ?? null,
          referencias: matchedOrder?.referencias ?? req.referencias ?? null,
          latitude:
            req.latitude !== null && req.latitude !== undefined
              ? Number(req.latitude)
              : matchedOrder?.latitude !== null && matchedOrder?.latitude !== undefined
                ? Number(matchedOrder.latitude)
                : null,
          longitude:
            req.longitude !== null && req.longitude !== undefined
              ? Number(req.longitude)
              : matchedOrder?.longitude !== null && matchedOrder?.longitude !== undefined
                ? Number(matchedOrder.longitude)
                : null,
          accuracy:
            req.accuracy !== null && req.accuracy !== undefined
              ? Number(req.accuracy)
              : matchedOrder?.accuracy !== null && matchedOrder?.accuracy !== undefined
                ? Number(matchedOrder.accuracy)
                : null,
          ...statusDisplay,
          items: lines,
        });
      }

      // Agregar órdenes históricas directas que no correspondan a un order_request ya listado
      for (const ord of rawOrders) {
        if (consumedOrderIds.has(Number(ord.id))) continue;
        const ordService = ord.tipos_servicio as RawRelationName | null;
        const ordPay = ord.metodos_pago as RawRelationName | null;
        const serviceName = ordService?.nombre || 'En restaurante';
        const lines: CustomerOrderLine[] = ((ord.order_items ?? []) as any[])
          .filter((i) => i.estado !== 'cancelado')
          .map((item) => ({
            producto_id: item.producto_id !== null && item.producto_id !== undefined ? Number(item.producto_id) : null,
            variante_id: item.variante_id !== null && item.variante_id !== undefined ? Number(item.variante_id) : null,
            nombre_producto: String(item.nombre_producto || 'Producto'),
            cantidad: Number(item.cantidad || 1),
            precio_unitario: Number(item.precio_unitario || 0),
            total: Number(item.total ?? Number(item.precio_unitario || 0) * Number(item.cantidad || 1)),
            nota: item.nota ?? null,
            estado: item.estado ?? null,
            modificadores: ((item.order_item_modificadores ?? []) as any[]).map((m) => ({
              modificador_id: m.modificador_id !== null && m.modificador_id !== undefined ? Number(m.modificador_id) : null,
              nombre_modificador: String(m.nombre_modificador || ''),
              cantidad: Number(m.cantidad || 1),
              precio_unitario: Number(m.precio_unitario || 0),
            })),
          }));

        const statusDisplay = resolveStatusDisplay(
          null,
          ord.estado_pedido ?? null,
          ord.numero_orden ?? null,
          null,
          ord.motivo_cancelacion ?? null
        );

        unified.push({
          key: `ord-${ord.id}`,
          request_id: null,
          request_code: ord.client_request_id || `ORD-${ord.numero_orden || ord.id}`,
          order_id: Number(ord.id),
          numero_orden: ord.numero_orden ?? null,
          created_at: String(ord.fecha_creacion || new Date().toISOString()),
          service_name: serviceName,
          service_code: inferServiceCode(serviceName),
          payment_method: ordPay?.nombre ?? null,
          total: Number(ord.total ?? 0),
          nota_general: ord.nota_general ?? null,
          numero_mesa: ord.numero_mesa ?? null,
          direccion_entrega: ord.direccion_entrega ?? null,
          referencias: ord.referencias ?? null,
          latitude: ord.latitude !== null && ord.latitude !== undefined ? Number(ord.latitude) : null,
          longitude: ord.longitude !== null && ord.longitude !== undefined ? Number(ord.longitude) : null,
          accuracy: ord.accuracy !== null && ord.accuracy !== undefined ? Number(ord.accuracy) : null,
          ...statusDisplay,
          items: lines,
        });
      }

      unified.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      this._unifiedOrders.set(unified);
      return unified;
    } catch (err) {
      this.logger.error('Error cargando historial persistente del cliente', err, 'CustomerAccountService');
      this._error.set('No se pudo cargar tu historial de pedidos.');
      return [];
    } finally {
      this._loadingOrders.set(false);
    }
  }

  async updateProfile(input: CustomerProfileUpdateInput): Promise<{
    success: boolean;
    error?: string;
    errorCode?: string;
  }> {
    this._savingProfile.set(true);
    try {
      const { data, error } = await this.supabase.rpc('actualizar_mi_perfil_cliente_v1', {
        p_nombre: input.nombre.trim(),
        p_telefono: input.telefono?.trim() || null,
        p_direccion: input.direccion?.trim() || null,
        p_referencias_habituales: input.referencias_habituales?.trim() || null,
        p_fecha_nacimiento: input.fecha_nacimiento?.trim() || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      const result = data as {
        status?: string;
        error_code?: string;
        message?: string;
        cliente?: CustomerAccountProfile;
      } | null;

      if (!result || result.status !== 'success') {
        return {
          success: false,
          error: result?.message || 'No se pudo actualizar tu perfil.',
          errorCode: result?.error_code,
        };
      }

      if (result.cliente) {
        this._customerProfile.set(result.cliente);
      }
      await this.authService.refreshProfile();
      return { success: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error de conexión al guardar perfil.';
      return { success: false, error: msg };
    } finally {
      this._savingProfile.set(false);
    }
  }

  toClientSubmittedOrder(o: CustomerUnifiedOrder): ClientSubmittedOrder {
    const profile = this._customerProfile();
    const authProfile = this.authService.profile();
    const fallbackName = profile?.nombre || authProfile?.nombre_completo || 'Cliente';
    const fallbackPhone = profile?.telefono || authProfile?.telefono || '';
    const fallbackEmail = profile?.email || authProfile?.email || undefined;

    return {
      request_code: o.request_code,
      created_at: o.created_at,
      service_name: o.service_name,
      service_code: o.service_code,
      total: o.total,
      metodo_pago: o.payment_method,
      pago_estado: o.pago_estado ?? null,
      nota_general: o.nota_general,
      location:
        o.latitude !== null && o.longitude !== null
          ? {
              latitude: o.latitude,
              longitude: o.longitude,
              ...(o.accuracy !== null ? { accuracy: o.accuracy } : {}),
            }
          : null,
      cliente: {
        nombre: fallbackName,
        telefono: fallbackPhone,
        email: fallbackEmail,
        direccion: o.direccion_entrega ?? undefined,
        referencias: o.referencias ?? undefined,
        numero_mesa: o.numero_mesa ?? undefined,
      },
      items: o.items.map(
        (item, idx): ClientSubmittedOrderItem => ({
          id: `${o.key}-${idx}`,
          product_id: item.producto_id ? String(item.producto_id) : '',
          nombre: item.nombre_producto,
          precio: item.precio_unitario,
          cantidad: item.cantidad,
          nota: item.nota,
          variante: item.variante_id
            ? { id: String(item.variante_id), nombre: '', precio: item.precio_unitario }
            : undefined,
          modificadores: item.modificadores.map(
            (m): OrderCreateModifier => ({
              modificador_id: m.modificador_id ?? undefined,
              nombre_modificador: m.nombre_modificador,
              cantidad: m.cantidad,
              precio_unitario: m.precio_unitario,
            })
          ),
        })
      ),
      estado_label: o.status_label,
      estado_tone: o.status_tone,
      motivo_estado: o.status_reason,
      numero_orden: o.numero_orden,
    };
  }

  getWhatsAppShareUrl(order: CustomerUnifiedOrder): string {
    return this.clientOrdersService.getWhatsAppShareUrl(this.toClientSubmittedOrder(order));
  }

  async reorderToCart(order: CustomerUnifiedOrder): Promise<{
    addedCount: number;
    skippedItems: string[];
  }> {
    let catalog: Product[] = this.productsService.products();
    if (catalog.length === 0) {
      const { data } = await this.productsApi.getAll();
      this.productsService.reload();
      catalog = ((data ?? []) as any[]).map((raw) => ({
        id: String(raw.id),
        categoria_id: raw.categoria_id,
        nombre: String(raw.nombre ?? ''),
        descripcion: raw.descripcion ?? undefined,
        precio: raw.precio ?? null,
        price_type: raw.price_type === 'variants' ? 'variants' : 'simple',
        descuento: raw.descuento ?? null,
        embalaje: raw.embalaje ?? null,
        disponible: raw.disponible !== false,
        visible: raw.visible !== false,
        orden: raw.orden ?? 0,
        imagen_url: raw.producto_fotos?.[0]?.url ?? undefined,
        variants: ((raw.producto_variantes ?? []) as any[]).map((v) => ({
          id: String(v.id),
          producto_id: String(raw.id),
          nombre: String(v.nombre ?? ''),
          precio: Number(v.precio ?? 0),
          descuento: Number(v.descuento ?? 0),
          embalaje: v.embalaje ?? undefined,
          disponible: v.disponible !== false,
          created_at: String(v.created_at ?? ''),
          updated_at: String(v.updated_at ?? ''),
        })),
        modifiers: ((raw.producto_modificadores ?? []) as any[])
          .map((pm) => pm.modificadores)
          .filter(Boolean)
          .map((m: any): Modifier => ({
            id: m.id,
            categoria_id: m.categoria_id,
            nombre: String(m.nombre ?? ''),
            precio: Number(m.precio ?? 0),
            descuento: Number(m.descuento ?? 0),
            visible: m.visible !== false,
            disponible: m.disponible !== false,
            cantidad_maxima: Number(m.cantidad_maxima ?? 1),
          })),
        created_at: String(raw.created_at ?? ''),
        updated_at: String(raw.updated_at ?? ''),
      }));
    }

    const globalMods = this.modifiersService.modifiers();
    const globalModById = new Map<string, Modifier>();
    for (const mod of globalMods) {
      globalModById.set(String(mod.id), mod);
    }

    let addedCount = 0;
    const skippedItems: string[] = [];

    for (const line of order.items) {
      if (!line.producto_id) {
        skippedItems.push(line.nombre_producto);
        continue;
      }

      const product = catalog.find(
        (p) => String(p.id) === String(line.producto_id) && p.visible !== false && p.disponible !== false
      );
      if (!product) {
        skippedItems.push(line.nombre_producto);
        continue;
      }

      let selectedVariant: ProductVariant | undefined;
      if (product.price_type === 'variants' || line.variante_id) {
        selectedVariant = (product.variants ?? []).find(
          (v) => String(v.id) === String(line.variante_id) && v.disponible !== false
        );
        if (!selectedVariant) {
          skippedItems.push(line.nombre_producto);
          continue;
        }
      }

      const productModsMap = new Map<string, Modifier>();
      for (const pm of product.modifiers ?? []) {
        productModsMap.set(String(pm.id), pm);
      }

      const activeMods: OrderCreateModifier[] = [];
      for (const m of line.modificadores) {
        if (!m.modificador_id) continue;
        const catalogMod = productModsMap.get(String(m.modificador_id)) ?? globalModById.get(String(m.modificador_id));
        if (!catalogMod || !catalogMod.visible || !catalogMod.disponible) continue;
        const currentModPrice = Math.max(0, Number(catalogMod.precio || 0) - Number(catalogMod.descuento || 0));
        activeMods.push({
          modificador_id: catalogMod.id,
          nombre_modificador: catalogMod.nombre,
          cantidad: m.cantidad,
          precio_unitario: currentModPrice,
        });
      }

      this.publicCartService.addToCart(
        product,
        selectedVariant,
        Math.max(1, line.cantidad),
        line.nota ?? undefined,
        activeMods
      );
      addedCount++;
    }

    return { addedCount, skippedItems };
  }

  private subscribeRealtime(clienteId: number): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.realtimeChannel && this.activeCustomerId === clienteId) return;

    this.unsubscribeRealtime();
    this.activeCustomerId = clienteId;

    this.realtimeChannel = this.supabase
      .channel(`customer-orders-${clienteId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'order_requests',
          filter: `cliente_id=eq.${clienteId}`,
        },
        () => {
          this.scheduleRealtimeRefresh();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `cliente_id=eq.${clienteId}`,
        },
        () => {
          this.scheduleRealtimeRefresh();
        }
      )
      .subscribe();
  }

  private scheduleRealtimeRefresh(): void {
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
    }
    this.realtimeDebounceTimer = setTimeout(() => {
      this.realtimeDebounceTimer = null;
      void this.refreshHistory();
    }, 300);
  }

  private unsubscribeRealtime(): void {
    if (this.realtimeDebounceTimer !== null) {
      clearTimeout(this.realtimeDebounceTimer);
      this.realtimeDebounceTimer = null;
    }
    if (this.realtimeChannel) {
      void this.supabase.removeChannel(this.realtimeChannel);
      this.realtimeChannel = null;
      this.activeCustomerId = null;
    }
  }

  private clearState(): void {
    this.unsubscribeRealtime();
    this._customerProfile.set(null);
    this._unifiedOrders.set([]);
    this._loadingProfile.set(false);
    this._loadingOrders.set(false);
    this._savingProfile.set(false);
    this._error.set(null);
  }
}
