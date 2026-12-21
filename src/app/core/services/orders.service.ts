import { Injectable, inject, signal, PLATFORM_ID, DestroyRef } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent } from 'rxjs';

import { LoggerService } from '@core/services/logger.service';
import { ToastService } from '@core/services/toast.service';
import { LocalOrder, OrderDatabase } from '@core/services/order-db.service';
import { OrderCreateDto, OrderCreateResponse, OrderCreateItem, OrderListItem, OrderSummary, PaymentMethod, ServiceType, Client } from '@core/models/order.model';
import { translateOrderCreateError } from '@core/utils/order-error.utils';
import { isMissingPhase5SchemaError } from '@core/models/growth.model';
import { isBrowserOffline, isNetworkFailure, PosOfflineCacheService } from '@core/services/pos-offline-cache.service';

import { OrdersApi } from '@core/api/orders.api';
import { AuthService } from '@auth/data-access/auth.services';
import { CartState } from '@core/state/cart.state';
import { OrdersRepository } from '@core/repositories/orders.repository';
import { OrderAggregate } from '@core/domain/order/order.aggregate';
import {
  AdjustItemQuantityCommand,
  CancelItemCommand,
  ChangeOrderStatusCommand,
  ChangeServiceTypeCommand,
  CommandResult,
  ItemAdjustmentReason,
  RegisterPaymentCommand,
  ServiceTypeCode,
  SyncStatus,
  UserRole,
} from '@core/domain/order/order.types';

@Injectable({ providedIn: 'root' })
export class OrdersService {
  private readonly api = inject(OrdersApi);
  private readonly authService = inject(AuthService, { optional: true });
  private readonly repository = inject(OrdersRepository);
  private readonly cartState = inject(CartState);
  private readonly db = inject(OrderDatabase);
  private readonly platformId = inject(PLATFORM_ID);
  private readonly logger = inject(LoggerService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly offlineCache = inject(PosOfflineCacheService, { optional: true });

  creating = signal(false);
  syncing = signal(false);
  error = signal<string | null>(null);
  lastOrder = signal<{ order_id: number; total: number } | null>(null);
  editingOrderId = signal<number | string | null>(null);

  // --- SEÑALES DE DOMINIO Y OPTIMISTIC UI ---
  currentOrderAggregate = signal<OrderAggregate | null>(null);
  orderSyncStatus = signal<Record<number, SyncStatus>>({});
  orderLevelSyncStatus = signal<SyncStatus>('SYNCED');

  orders = signal<OrderListItem[]>([]);
  loadingOrders = signal(false);
  loadingMoreCursor = signal(false);
  cursorHasMore = signal(false);
  private cursorNextFecha = signal<string | null>(null);
  private cursorNextId = signal<number | null>(null);

  // --- FACHADA HACIA CART STATE (CERO REGRESIONES) ---
  get cart() { return this.cartState.cart; }
  get cartCount() { return this.cartState.cartCount; }

  isOnline = signal(true);
  private channel: any = null;

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.isOnline.set(navigator.onLine);

      fromEvent(window, 'online').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        this.isOnline.set(true);
        this.cachedPaymentMethods = null;
        this.cachedServiceTypes = null;
        this.syncQueue();
        if (this.orders().length > 0 && typeof this.api.getOrdersQuery === 'function') {
          void this.loadOrders();
        }
      });

      fromEvent(window, 'offline').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        this.isOnline.set(false);
      });

      setTimeout(() => this.syncQueue(), 3000);
    }
  }

  // ==========================================
  // QUERY METHODS
  // ==========================================
  async loadOrders(dateFilter?: { start: string; end: string }): Promise<void> {
    const hasCached = this.orders().length > 0;
    if (!hasCached) {
      this.loadingOrders.set(true);
    }
    const cacheKey = dateFilter ? `orders:list:${dateFilter.start}_${dateFilter.end}` : 'orders:list:latest';
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      const query = this.api.getOrdersQuery(dateFilter);
      const { data, error } = await query;
      if (error) throw error;
      
      const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const mappedOrders: OrderListItem[] = (data || []).map((o: any) => this.mapOrderListItem(o));
      const t2 = typeof performance !== 'undefined' ? performance.now() : Date.now();

      this.orders.set(mappedOrders);
      this.error.set(null);
      void this.offlineCache?.saveSnapshot(cacheKey, mappedOrders);
      if (dateFilter) {
        void this.offlineCache?.saveSnapshot('orders:list:latest', mappedOrders);
      }
      this.logger.info(
        `Orders loaded: network=${Math.round(t1 - t0)}ms, mapping=${Math.round(t2 - t1)}ms, total=${Math.round(t2 - t0)}ms (${mappedOrders.length} orders)`,
        undefined,
        'OrdersService'
      );
    } catch (e: unknown) {
      if (isNetworkFailure(e)) {
        const specific = await this.offlineCache?.getSnapshot<OrderListItem[]>(cacheKey);
        const latest = specific ?? (await this.offlineCache?.getSnapshot<OrderListItem[]>('orders:list:latest'));
        if (latest?.data) {
          this.orders.set(latest.data);
          this.error.set(null);
          return;
        }
      }
      const errorMsg = e instanceof Error ? e.message : 'Error cargando órdenes';
      this.logger.error('Error cargando órdenes', e, 'OrdersService');
      this.error.set(errorMsg);
    } finally {
      this.loadingOrders.set(false);
    }
  }

  private mapOrderListItem(o: any): OrderSummary {
    return {
      id: o.id,
      numero_orden: o.numero_orden,
      nota_general: o.nota_general,
      fecha_creacion: o.fecha_creacion,
      fecha_cierre: o.fecha_cierre,
      subtotal: o.subtotal !== undefined && o.subtotal !== null ? Number(o.subtotal) : undefined,
      total_descuentos: Number(o.total_descuentos || 0),
      total_pagado: Number(o.total_pagado || 0),
      turno_caja_id: o.turno_caja_id ?? null,
      total: o.total,
      propina: Number(o.propina || 0),
      estado_pedido: o.estado_pedido,
      estado_pago: o.estado_pago,
      metodo_pago_id: o.metodo_pago_id,
      tipo_servicio_id: o.tipo_servicio_id,
      turno_id: o.turno_id,
      mesa_id: o.mesa_id ?? null,
      numero_mesa: o.numero_mesa ?? null,
      numero_comensales: o.numero_comensales ?? null,
      direccion_entrega: o.direccion_entrega ?? null,
      referencias: o.referencias ?? null,
      cliente_nombre: o.clientes?.nombre || 'Consumidor Final',
      cliente_telefono: o.clientes?.telefono ?? null,
      tipo_servicio_nombre: o.tipos_servicio?.nombre || 'N/A'
    };
  }

  // ==========================================
  // MUTATION METHODS
  // ==========================================
  async createOrder(dto: OrderCreateDto): Promise<OrderCreateResponse> { 
    this.creating.set(true); 
    this.error.set(null); 
  
    try {
      await this.db.save({ id: dto.client_request_id, status: 'pending', payload: dto, createdAt: Date.now() }); 
    
      if (this.isOnline()) { 
        try { 
          const res = await this.sendToServer(dto); 
          if (res?.status === 'success' || res?.status === 'conflict') { 
            await this.db.markSynced(dto.client_request_id); 
            this.lastOrder.set({ order_id: res.order_id, total: res.total }); 
            return res; 
          } 

          if (res?.status === 'validation_error') {
            await this.db.deleteOrder(dto.client_request_id);
            this.error.set(translateOrderCreateError(res.error_code, res.message));
            return res;
          }

          return res; 
        } catch (e: unknown) { 
          this.error.set('Se guardó offline. Se sincronizará automáticamente.'); 
        } 
      } 
      return { status: 'queued', client_request_id: dto.client_request_id };
    } finally {
      this.creating.set(false);
    }
  }

  async addItemsToOrder(orderId: number, items: any[], nota_general: string | null, propina: number) {
    const sanitizedItems = (items || []).map((item) => ({
      producto_id: item.producto_id ?? null,
      variante_id: item.variante_id ?? null,
      nombre_producto: item.nombre_producto,
      cantidad: item.cantidad,
      nota: item.nota ?? null,
      modificadores: (item.modificadores || []).map((m: any) => {
        const rawModId = m?.modificador_id ?? m?.id ?? null;
        const parsedModId =
          rawModId !== null && rawModId !== '' && Number.isFinite(Number(rawModId))
            ? Number(rawModId)
            : null;
        const parsedQty = Number(m?.cantidad);
        return {
          modificador_id: parsedModId,
          nombre_modificador: m.nombre_modificador,
          cantidad: Number.isFinite(parsedQty) && parsedQty > 0 ? parsedQty : 1,
        };
      }),
    }));

    const sanitizedPropina = Number.isFinite(Number(propina)) && Number(propina) > 0 ? Number(propina) : 0;
    const { data, error } = await this.api.rpcAddItemsToOrderV1({
      p_order_id: orderId,
      p_items: sanitizedItems,
      p_nota_general: nota_general,
      p_propina: sanitizedPropina,
    });

    if (error) throw error;
    const res = data as { status?: string; error_code?: string; message?: string } | null;
    if (res && res.status !== 'success') {
      throw new Error(translateOrderCreateError(res.error_code, res.message));
    }
  }

  async syncQueue() {
    if (!this.isOnline() || this.syncing()) return; 
    this.syncing.set(true); 
    try {
      const pending = await this.db.getPending(); 
      for (const order of pending) { 
        try { 
          const res = await this.sendToServer(order.payload); 
          if (res?.status === 'success' || res?.status === 'conflict') { 
            await this.db.markSynced(order.id); 
          } else if (res?.status === 'validation_error') {
            const reason = translateOrderCreateError(res.error_code, res.message);
            const message = `No se pudo enviar ${this.formatOfflineOrderLabel(order)}: ${reason}`;
            await this.db.markFailed(order.id, reason);
            this.error.set(message);
            this.logger.error('Orden offline rechazada al sincronizar', { orderId: order.id, error_code: res.error_code }, 'OrdersService');
            this.toastService.show(message, 'error', 8000);
          }
        } catch (e: any) { 
          await this.db.markFailed(order.id, e.message); 
        } 
      } 
    } finally {
      this.syncing.set(false);
    }
  }

  private formatOfflineOrderLabel(order: LocalOrder): string {
    const items = order.payload?.items ?? [];
    const summary = items
      .slice(0, 2)
      .map((item) => `${item.cantidad ?? 1}x ${item.nombre_producto || `Producto #${item.producto_id ?? ''}`}`)
      .join(', ');
    const extraCount = items.length > 2 ? ` (+${items.length - 2} más)` : '';
    const shortRef = (order.id || '').slice(0, 8);
    return summary
      ? `la orden sin conexión (${summary}${extraCount}, ref. ${shortRef})`
      : `la orden sin conexión (ref. ${shortRef})`;
  }

  async cancelItemFromOrder(orderId: number, itemId: number, _propina: number) {
    const { data, error } = await this.api.rpcCancelOrderItemV1({
      p_order_id: orderId,
      p_item_id: itemId,
      p_motivo: null,
    });
    if (error) throw error;
    const res = data as { status?: string; error_code?: string; message?: string } | null;
    if (res && res.status !== 'success') {
      throw new Error(translateOrderCreateError(res.error_code, res.message));
    }
  }

  private async sendToServer(dto: OrderCreateDto) {
    const { data, error } = await this.api.rpcCreateOrderV1({
      p_client_request_id: dto.client_request_id,
      p_cliente_id: dto.cliente_id ?? null,
      p_items: dto.items,
      p_metodo_pago_id: dto.metodo_pago_id,
      p_propina: dto.propina ?? 0,
      p_tipo_servicio_id: dto.tipo_servicio_id,
      p_turno_id: dto.turno_id ?? null,
      p_nota_general: dto.nota_general ?? null,
      p_mesa_id: dto.mesa_id ?? null,
      p_numero_mesa: dto.numero_mesa ?? null,
      p_numero_comensales: dto.numero_comensales ?? null,
      p_direccion_entrega: dto.direccion_entrega ?? null,
      p_referencias: dto.referencias ?? null,
    });
    if (error) throw error;
    return data;
  }

  // ==========================================
  // REALTIME
  // ==========================================
  subscribeRealtime() {
    if (this.channel) return;
    this.channel = this.api.getRealtimeChannel()
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, async (payload: any) => {
          if (payload.eventType === 'INSERT') {
            const newOrder = payload.new;
            try {
              const { data, error } = await this.api.getOrderListItem(newOrder.id);
              if (!error && data) {
                const mapped = this.mapOrderListItem(data);
                this.orders.update(current => {
                  const index = current.findIndex(o => o.id === mapped.id);
                  if (index >= 0) {
                    const copy = [...current];
                    copy[index] = mapped;
                    return copy;
                  }
                  return [mapped, ...current];
                });
                return;
              }
              if (error) {
                this.logger.error('Error fetching realtime order detail', error, 'OrdersService');
              }
            } catch (err) {
              this.logger.error('Unexpected error fetching realtime order detail', err, 'OrdersService');
            }

            // Fallback de contingencia: sólo si la red falla se preservan los campos reales recibidos sin duplicar
            this.orders.update(current => {
              const index = current.findIndex(o => o.id === newOrder.id);
              if (index >= 0) return current;
              return [{
                id: newOrder.id, numero_orden: newOrder.numero_orden, nota_general: newOrder.nota_general,
                fecha_creacion: newOrder.fecha_creacion, fecha_cierre: newOrder.fecha_cierre, total: newOrder.total,
                estado_pedido: newOrder.estado_pedido, estado_pago: newOrder.estado_pago,
                metodo_pago_id: newOrder.metodo_pago_id, tipo_servicio_id: newOrder.tipo_servicio_id, turno_id: newOrder.turno_id,
                cliente_nombre: 'Consumidor Final', tipo_servicio_nombre: 'N/A', order_items: []
              }, ...current];
            });
          } else if (payload.eventType === 'UPDATE') {
            const updatedOrder = payload.new;
            this.orders.update(orders => orders.map(o => o.id === updatedOrder.id ? {
                ...o,
                estado_pedido: updatedOrder.estado_pedido ?? o.estado_pedido,
                estado_pago: updatedOrder.estado_pago ?? o.estado_pago,
                total: updatedOrder.total !== undefined ? updatedOrder.total : o.total,
                subtotal: updatedOrder.subtotal !== undefined ? Number(updatedOrder.subtotal) : o.subtotal,
                total_descuentos: updatedOrder.total_descuentos !== undefined ? Number(updatedOrder.total_descuentos) : o.total_descuentos,
                total_pagado: updatedOrder.total_pagado !== undefined ? Number(updatedOrder.total_pagado) : o.total_pagado,
                turno_caja_id: updatedOrder.turno_caja_id !== undefined ? updatedOrder.turno_caja_id : o.turno_caja_id,
                fecha_cierre: updatedOrder.fecha_cierre !== undefined ? updatedOrder.fecha_cierre : o.fecha_cierre,
                nota_general: updatedOrder.nota_general !== undefined ? updatedOrder.nota_general : o.nota_general,
                metodo_pago_id: updatedOrder.metodo_pago_id ?? o.metodo_pago_id,
                tipo_servicio_id: updatedOrder.tipo_servicio_id ?? o.tipo_servicio_id,
                turno_id: updatedOrder.turno_id ?? o.turno_id
              } : o));
          } else if (payload.eventType === 'DELETE') {
            this.orders.update(orders => orders.filter(o => o.id !== payload.old?.id));
          }
      }).subscribe();
  }

  unsubscribeRealtime() {
    if (this.channel) {
      this.api.removeRealtimeChannel(this.channel);
      this.channel = null;
    }
  }

  // ==========================================
  // DOMAIN & OPTIMISTIC ORCHESTRATION
  // ==========================================
  async loadOrderAggregate(orderId: number | string): Promise<OrderAggregate | null> {
    const { aggregate, error } = await this.repository.getOrderAggregate(orderId);
    if (error || !aggregate) {
      this.logger.error('Error al cargar aggregate de orden', error, 'OrdersService');
      return null;
    }
    this.currentOrderAggregate.set(aggregate);
    this.orderSyncStatus.set({});
    this.orderLevelSyncStatus.set('SYNCED');
    return aggregate;
  }

  async adjustItemQuantity(
    orderId: number,
    itemId: number,
    options: {
      delta?: number;
      targetQuantity?: number;
      reason: ItemAdjustmentReason;
      reasonNotes?: string;
    }
  ): Promise<CommandResult<{ newQuantity: number; newTotal: number }>> {
    let aggregate = this.currentOrderAggregate();
    if (!aggregate || aggregate.id !== orderId) {
      aggregate = await this.loadOrderAggregate(orderId);
      if (!aggregate) {
        return { success: false, commandId: '', version: 0, error: 'Orden no disponible' };
      }
    }

    const previousAggregate = aggregate;
    const commandId = crypto.randomUUID();
    const cmd: AdjustItemQuantityCommand = {
      type: 'ADJUST_ITEM_QUANTITY',
      commandId,
      orderId,
      itemId,
      delta: options.delta,
      targetQuantity: options.targetQuantity,
      reason: options.reason,
      reasonNotes: options.reasonNotes,
    };

    // 1. Ejecución PURA en Aggregate (Validación de invariantes)
    const { aggregate: nextAggregate, result } = aggregate.execute<{ newQuantity: number; newTotal: number }>(
      cmd,
      this.resolveActorRole()
    );
    if (!result.success) {
      return result;
    }

    // 2. OPTIMISTIC UI: Mutación inmediata en memoria local (0ms de latencia visual)
    this.currentOrderAggregate.set(nextAggregate);
    this.orderSyncStatus.update((s) => ({ ...s, [itemId]: 'SYNCING' }));

    // 3. Persistencia asíncrona en Supabase mediante OrdersRepository
    const targetItem = nextAggregate.items.find((i) => i.id === itemId);
    const newQty = targetItem?.cantidad ?? 0;
    const newLineTotal = targetItem?.total ?? 0;

    const repoResult = await this.repository.persistItemQuantityAdjustment(
      orderId,
      itemId,
      newQty,
      newLineTotal,
      nextAggregate.total,
      options.reason,
      commandId
    );

    if (repoResult.success) {
      this.orderSyncStatus.update((s) => ({ ...s, [itemId]: 'SYNCED' }));
      return result;
    } else {
      // 4. ROLLBACK garantizado en caso de fallo remoto o conflicto 409
      this.logger.warn('Rollback ejecutado por fallo en persistencia de ajuste', repoResult.error, 'OrdersService');
      this.currentOrderAggregate.set(previousAggregate);
      this.orderSyncStatus.update((s) => ({ ...s, [itemId]: repoResult.syncStatus }));
      return {
        success: false,
        commandId,
        version: previousAggregate.version,
        error: repoResult.error,
      };
    }
  }

  async cancelOrderItem(
    orderId: number,
    itemId: number,
    reason: ItemAdjustmentReason,
    reasonNotes?: string
  ): Promise<CommandResult<{ cancelledItemId: number; newTotal: number }>> {
    let aggregate = this.currentOrderAggregate();
    if (!aggregate || aggregate.id !== orderId) {
      aggregate = await this.loadOrderAggregate(orderId);
      if (!aggregate) {
        return { success: false, commandId: '', version: 0, error: 'Orden no disponible' };
      }
    }

    const previousAggregate = aggregate;
    const commandId = crypto.randomUUID();
    const cmd: CancelItemCommand = {
      type: 'CANCEL_ITEM',
      commandId,
      orderId,
      itemId,
      reason,
      reasonNotes,
    };

    const { aggregate: nextAggregate, result } = aggregate.execute<{ cancelledItemId: number; newTotal: number }>(
      cmd,
      this.resolveActorRole()
    );
    if (!result.success) {
      return result;
    }

    this.currentOrderAggregate.set(nextAggregate);
    this.orderSyncStatus.update((s) => ({ ...s, [itemId]: 'SYNCING' }));

    const repoResult = await this.repository.persistItemCancellation(
      orderId,
      itemId,
      nextAggregate.total,
      reason,
      commandId
    );

    if (repoResult.success) {
      this.orderSyncStatus.update((s) => ({ ...s, [itemId]: 'SYNCED' }));
      return result;
    } else {
      this.currentOrderAggregate.set(previousAggregate);
      this.orderSyncStatus.update((s) => ({ ...s, [itemId]: repoResult.syncStatus }));
      return {
        success: false,
        commandId,
        version: previousAggregate.version,
        error: repoResult.error,
      };
    }
  }

  async changeOrderServiceType(
    orderId: number,
    newServiceTypeId: number,
    newServiceCode: ServiceTypeCode,
    options?: {
      mesa_id?: number | null;
      numero_mesa?: string | null;
      numero_comensales?: number | null;
      direccion_entrega?: string | null;
      referencias?: string | null;
      newServiceName?: string;
    }
  ): Promise<CommandResult<{ newServiceType: string }>> {
    let aggregate = this.currentOrderAggregate();
    if (!aggregate || aggregate.id !== orderId) {
      aggregate = await this.loadOrderAggregate(orderId);
      if (!aggregate) {
        return { success: false, commandId: '', version: 0, error: 'Orden no disponible' };
      }
    }

    const previousAggregate = aggregate;
    const commandId = crypto.randomUUID();
    const cmd: ChangeServiceTypeCommand = {
      type: 'CHANGE_SERVICE_TYPE',
      commandId,
      orderId,
      newServiceTypeId,
      newServiceCode,
      newServiceName: options?.newServiceName,
      mesa_id: options?.mesa_id,
      numero_mesa: options?.numero_mesa,
      numero_comensales: options?.numero_comensales,
      direccion_entrega: options?.direccion_entrega,
      referencias: options?.referencias,
    };

    const { aggregate: nextAggregate, result } = aggregate.execute<{ newServiceType: string }>(
      cmd,
      this.resolveActorRole()
    );
    if (!result.success) {
      return result;
    }

    this.currentOrderAggregate.set(nextAggregate);
    this.orderLevelSyncStatus.set('SYNCING');

    const repoResult = await this.repository.persistServiceTypeChange(
      orderId,
      newServiceTypeId,
      newServiceCode,
      nextAggregate.numero_mesa ?? null,
      nextAggregate.direccion_entrega ?? null,
      commandId,
      {
        mesaId: nextAggregate.mesa_id ?? null,
        numeroComensales: nextAggregate.numero_comensales ?? null,
        referencias: options?.referencias,
      }
    );

    if (repoResult.success) {
      this.orderLevelSyncStatus.set('SYNCED');
      return result;
    } else {
      this.currentOrderAggregate.set(previousAggregate);
      this.orderLevelSyncStatus.set(repoResult.syncStatus);
      return {
        success: false,
        commandId,
        version: previousAggregate.version,
        error: repoResult.error,
      };
    }
  }

  async updateOrderNote(orderId: number, notaGeneral: string | null): Promise<{ success: boolean; error?: string }> {
    try {
      const { error } = await this.api.updateOrderNote(orderId, notaGeneral);
      if (error) throw error;
      await this.loadOrderAggregate(orderId);
      return { success: true };
    } catch (err: any) {
      this.logger.error('Error actualizando nota de orden', err, 'OrdersService');
      return { success: false, error: err?.message || 'No se pudo actualizar la nota de la orden.' };
    }
  }

  async updateOrderClient(
    orderId: number,
    clientId: number,
    payload: { nombre: string; telefono?: string | null; email?: string | null; direccion?: string | null }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      if (!payload.nombre.trim()) {
        return { success: false, error: 'El nombre del cliente es obligatorio.' };
      }
      const { error } = await this.api.updateClientInfo(clientId, payload);
      if (error) throw error;
      await this.loadOrderAggregate(orderId);
      return { success: true };
    } catch (err: any) {
      this.logger.error('Error actualizando datos de cliente', err, 'OrdersService');
      return { success: false, error: err?.message || 'No se pudo actualizar el cliente.' };
    }
  }

  // ==========================================
  // UTILS & API METHODS (Retrocompatible)
  // ==========================================
  async updateOrderStatus(orderId: number, status: string, closeDate: string | null = null) { return this.api.updateOrderStatus(orderId, status, closeDate); }
  async updatePaymentStatus(orderId: number, status: string) { return this.api.updatePaymentStatus(orderId, status); }
  async bulkUpdateOrderStatus(ids: number[], status: string, closeDate: string | null = null) { return this.api.bulkUpdateOrderStatus(ids, status, closeDate); }
  async bulkUpdatePaymentStatus(ids: number[], status: string, turnoCajaId: number | null = null) {
    return this.api.bulkUpdatePaymentStatus(ids, status, turnoCajaId);
  }
  private cachedPaymentMethods: { data: any; error: any } | null = null;
  private cachedServiceTypes: { data: any; error: any } | null = null;

  async getPaymentMethods() {
    if (this.cachedPaymentMethods && !this.cachedPaymentMethods.error) {
      return this.cachedPaymentMethods;
    }
    try {
      const res = await this.api.getPaymentMethods();
      if (!res.error && res.data) {
        this.cachedPaymentMethods = res;
        void this.offlineCache?.saveSnapshot('catalog:payment_methods', res.data);
        return res;
      }
      if (isNetworkFailure(res.error)) {
        const cached = await this.offlineCache?.getSnapshot<any[]>('catalog:payment_methods');
        if (cached?.data) return { data: cached.data, error: null };
      }
      return res;
    } catch (err) {
      const cached = await this.offlineCache?.getSnapshot<any[]>('catalog:payment_methods');
      if (cached?.data) return { data: cached.data, error: null };
      return { data: null, error: err };
    }
  }

  async getServiceTypes() {
    if (this.cachedServiceTypes && !this.cachedServiceTypes.error) {
      return this.cachedServiceTypes;
    }
    try {
      const res = await this.api.getServiceTypes();
      if (!res.error && res.data) {
        this.cachedServiceTypes = res;
        void this.offlineCache?.saveSnapshot('catalog:service_types', res.data);
        return res;
      }
      if (isNetworkFailure(res.error)) {
        const cached = await this.offlineCache?.getSnapshot<any[]>('catalog:service_types');
        if (cached?.data) return { data: cached.data, error: null };
      }
      return res;
    } catch (err) {
      const cached = await this.offlineCache?.getSnapshot<any[]>('catalog:service_types');
      if (cached?.data) return { data: cached.data, error: null };
      return { data: null, error: err };
    }
  }

  async getClients(limit: number = 100) {
    try {
      const res = await this.api.getClients(limit);
      if (!res.error && res.data) {
        void this.offlineCache?.saveSnapshot('catalog:clients', res.data);
        return res;
      }
      if (isNetworkFailure(res.error)) {
        const cached = await this.offlineCache?.getSnapshot<any[]>('catalog:clients');
        if (cached?.data) return { data: cached.data, error: null };
      }
      return res;
    } catch (err) {
      const cached = await this.offlineCache?.getSnapshot<any[]>('catalog:clients');
      if (cached?.data) return { data: cached.data, error: null };
      return { data: null, error: err };
    }
  }

  async getOrderById(id: string | number) {
    const cacheKey = `orders:detail:${id}`;
    try {
      const res = await this.api.getOrderById(id);
      if (!res.orderError && res.order) {
        void this.offlineCache?.saveSnapshot(cacheKey, {
          order: res.order,
          items: res.items ?? [],
        });
        return res;
      }
      if (res.orderError && isNetworkFailure(res.orderError)) {
        const cached = await this.offlineCache?.getSnapshot<{ order: any; items: any[] }>(cacheKey);
        if (cached?.data?.order) {
          return {
            order: cached.data.order,
            orderError: null,
            items: cached.data.items ?? [],
            itemsError: null,
          };
        }
      }
      return res;
    } catch (err) {
      if (isNetworkFailure(err)) {
        const cached = await this.offlineCache?.getSnapshot<{ order: any; items: any[] }>(cacheKey);
        if (cached?.data?.order) {
          return {
            order: cached.data.order,
            orderError: null,
            items: cached.data.items ?? [],
            itemsError: null,
          };
        }
      }
      return { order: null, orderError: err, items: null, itemsError: null };
    }
  }

  async cancelOrder(orderId: number, reason: string) {
    try {
      this.creating.set(true);
      const commandId = crypto.randomUUID();
      const repoResult = await this.repository.persistOrderCancellation(orderId, reason || 'Sin motivo especificado', commandId);
      if (!repoResult.success) throw new Error(repoResult.error);
      
      const aggregate = this.currentOrderAggregate();
      if (aggregate && aggregate.id === orderId) {
        const cmd: ChangeOrderStatusCommand = {
          type: 'CHANGE_ORDER_STATUS',
          commandId,
          orderId,
          newStatus: 'cancelado',
          reason,
        };
        const { aggregate: nextAggregate } = aggregate.execute(cmd, this.resolveActorRole());
        this.currentOrderAggregate.set(nextAggregate);
      }

      this.logger.info('Orden cancelada con éxito', { orderId, reason }, 'OrdersService');
      return { success: true };
    } catch (e: any) {
      this.logger.error('Error al cancelar orden', e, 'OrdersService');
      return { success: false, error: e.message };
    } finally {
      this.creating.set(false);
    }
  }

  async incrementOrderItem(orderId: number, itemId: number, currentQty: number, unitPrice: number, propina: number) {
    const result = await this.adjustItemQuantity(orderId, itemId, { delta: 1, reason: 'courtesy_modification' });
    if (!result.success) throw new Error(result.error || 'Error al incrementar producto');
  }

  private resolveActorRole(): UserRole {
    if (this.authService?.isAuthenticated() === true && this.authService?.profileLoaded()) {
      return this.authService.role();
    }
    return 'mesero';
  }

  // ==========================================
  // CART FACHADA (Proxy)
  // ==========================================
  addProduct(p: any) { this.cartState.addProduct(p); }
  addVariant(v: any, p: any) { this.cartState.addVariant(v, p); }
  increment(i: any) { this.cartState.increment(i); }
  decrement(i: any) { this.cartState.decrement(i); }
  remove(i: any) { this.cartState.remove(i); }
  clearCart() { this.cartState.clearCart(); }

  async loadMoreOrdersKeyset(limit = 30): Promise<{ loaded: number; hasMore: boolean }> {
    if (!isPlatformBrowser(this.platformId) || this.loadingMoreCursor()) {
      return { loaded: 0, hasMore: this.cursorHasMore() };
    }
    this.loadingMoreCursor.set(true);
    try {
      const current = this.orders();
      const tail = current.length > 0 ? current[current.length - 1] : null;
      const cursorFecha = this.cursorNextFecha() ?? tail?.fecha_creacion ?? null;
      const cursorId = this.cursorNextId() ?? (tail?.id ? Number(tail.id) : null);

      const { data, error } = await this.api.listOrdersCursor({
        cursorFecha,
        cursorId,
        limit,
      });

      if (error || !data || data.status !== 'success') {
        if (error && isMissingPhase5SchemaError(error)) {
          this.cursorHasMore.set(false);
        }
        return { loaded: 0, hasMore: false };
      }

      const incoming = Array.isArray(data.items) ? data.items.map((row: any) => this.mapOrderListItem(row)) : [];
      const existingIds = new Set(current.map((o) => Number(o.id)));
      const uniqueNew = incoming.filter((o: OrderListItem) => !existingIds.has(Number(o.id)));

      if (uniqueNew.length > 0) {
        this.orders.update((list) => [...list, ...uniqueNew]);
      }

      this.cursorHasMore.set(Boolean(data.has_more));
      this.cursorNextFecha.set(data.next_cursor_fecha ?? null);
      this.cursorNextId.set(data.next_cursor_id ?? null);
      return { loaded: uniqueNew.length, hasMore: Boolean(data.has_more) };
    } finally {
      this.loadingMoreCursor.set(false);
    }
  }
}
