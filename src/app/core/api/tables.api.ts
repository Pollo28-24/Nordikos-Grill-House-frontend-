import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import {
  ConfiguracionOperativaPayload,
  MesaAdminPayload,
  MesaAdminResponse,
  MesaEstado,
  MesaEstadoCambioResponse,
  MesaMergeResponse,
  MesaQrAdminResponse,
  MesaQrRotateResponse,
  MesaSeparateResponse,
  ZonaAdminPayload,
} from '@core/models/table.model';
import { unwrapOrderRpcResult } from '@core/utils/order-error.utils';

@Injectable({ providedIn: 'root' })
export class TablesApi {
  private readonly supabase = inject(SupabaseService).client;

  getZones(includeInactive = false) {
    let query = this.supabase
      .from('zonas')
      .select('id, sucursal_id, nombre, descripcion, orden_visual, activa')
      .eq('sucursal_id', 1);

    if (!includeInactive) {
      query = query.eq('activa', true);
    }

    return query
      .order('orden_visual', { ascending: true })
      .order('id', { ascending: true });
  }

  /**
   * Lista mesas sin incluir token_qr (excluido explícitamente por ACL de columnas).
   */
  getTables(includeInactive = false) {
    let query = this.supabase
      .from('mesas')
      .select(
        'id, sucursal_id, zona_id, numero, nombre, capacidad, estado, orden_actual_id, unida_a_mesa_id, activa, qr_generado_en, updated_at'
      )
      .eq('sucursal_id', 1);

    if (!includeInactive) {
      query = query.eq('activa', true);
    }

    return query
      .order('numero', { ascending: true })
      .order('id', { ascending: true });
  }

  async manageTableAdmin(
    accion: 'crear' | 'actualizar',
    mesaId: number | null,
    payload: Partial<MesaAdminPayload>
  ) {
    const res = await this.supabase.rpc('admin_gestionar_mesa_v1', {
      p_accion: accion,
      p_mesa_id: mesaId,
      p_payload: payload,
    });
    return unwrapOrderRpcResult<MesaAdminResponse & Record<string, any>>(
      res as any,
      'No se pudo guardar la configuración de la mesa.'
    );
  }

  createZone(payload: ZonaAdminPayload) {
    return this.supabase
      .from('zonas')
      .insert({
        sucursal_id: 1,
        nombre: payload.nombre.trim(),
        descripcion: payload.descripcion?.trim() || null,
        orden_visual: payload.orden_visual ?? 0,
        activa: payload.activa ?? true,
      })
      .select('id, sucursal_id, nombre, descripcion, orden_visual, activa')
      .single();
  }

  updateZone(zonaId: number, payload: Partial<ZonaAdminPayload>) {
    const updatePayload: Record<string, unknown> = {};
    if (payload.nombre !== undefined) updatePayload['nombre'] = payload.nombre.trim();
    if (payload.descripcion !== undefined) {
      updatePayload['descripcion'] = payload.descripcion?.trim() || null;
    }
    if (payload.orden_visual !== undefined) updatePayload['orden_visual'] = payload.orden_visual;
    if (payload.activa !== undefined) updatePayload['activa'] = payload.activa;

    return this.supabase
      .from('zonas')
      .update(updatePayload)
      .eq('id', zonaId)
      .select('id, sucursal_id, nombre, descripcion, orden_visual, activa')
      .single();
  }

  /**
   * Consulta cuentas abiertas asociadas a mesas físicas (pendiente / confirmado).
   */
  getActiveTableOrders() {
    return this.supabase
      .from('orders')
      .select(`
        id, numero_orden, mesa_id, numero_mesa, numero_comensales,
        estado_pedido, estado_pago, total, total_pagado, fecha_creacion,
        nota_general, clientes (nombre)
      `)
      .not('mesa_id', 'is', null)
      .in('estado_pedido', ['pendiente', 'confirmado'])
      .order('fecha_creacion', { ascending: true })
      .order('id', { ascending: true });
  }

  async setManualState(mesaId: number, estado: MesaEstado) {
    const res = await this.supabase.rpc('cambiar_estado_mesa_manual_v1', {
      p_mesa_id: mesaId,
      p_estado: estado,
    });
    return unwrapOrderRpcResult<MesaEstadoCambioResponse & Record<string, any>>(
      res as any,
      'No se pudo actualizar el estado de la mesa.'
    );
  }

  async mergeTables(principalTableId: number, secondaryTableId: number) {
    const res = await this.supabase.rpc('unir_mesas_v1', {
      p_mesa_principal_id: principalTableId,
      p_mesa_secundaria_id: secondaryTableId,
    });
    return unwrapOrderRpcResult<MesaMergeResponse & Record<string, any>>(
      res as any,
      'No se pudieron unir las mesas.'
    );
  }

  async separateTable(tableId: number) {
    const res = await this.supabase.rpc('separar_mesa_v1', {
      p_mesa_id: tableId,
    });
    return unwrapOrderRpcResult<MesaSeparateResponse & Record<string, any>>(
      res as any,
      'No se pudo separar la mesa.'
    );
  }

  async getTablesQrAdmin(mesaId: number | null = null) {
    const res = await this.supabase.rpc(
      'obtener_qr_mesas_v1',
      mesaId === null ? {} : { p_mesa_id: mesaId }
    );
    return unwrapOrderRpcResult<MesaQrAdminResponse & Record<string, any>>(
      res as any,
      'No se pudieron obtener los códigos QR de las mesas.'
    );
  }

  async rotateTableQrToken(mesaId: number) {
    const res = await this.supabase.rpc('rotar_token_qr_mesa_v1', {
      p_mesa_id: mesaId,
    });
    return unwrapOrderRpcResult<MesaQrRotateResponse & Record<string, any>>(
      res as any,
      'No se pudo rotar el código QR de la mesa.'
    );
  }

  getOperationalConfig() {
    return this.supabase
      .from('configuracion_operativa')
      .select('sucursal_id, pedidos_web_activos, pedidos_qr_activos, mensaje_cierre_qr, updated_at, updated_by')
      .eq('sucursal_id', 1)
      .maybeSingle();
  }

  async updateOperationalConfig(payload: ConfiguracionOperativaPayload) {
    const res = await this.supabase.rpc('actualizar_configuracion_operativa_v1', {
      p_pedidos_web_activos: payload.pedidos_web_activos ?? null,
      p_pedidos_qr_activos: payload.pedidos_qr_activos ?? null,
      p_mensaje_cierre_qr:
        payload.mensaje_cierre_qr === undefined ? null : payload.mensaje_cierre_qr,
    });
    return unwrapOrderRpcResult<Record<string, any>>(
      res as any,
      'No se pudo actualizar la configuración operativa de pedidos.'
    );
  }

  /**
   * Suscripción Realtime exclusivamente sobre public.mesas (sin escuchar orders).
   */
  createTablesRealtimeChannel(onMesaChange: () => void) {
    return this.supabase
      .channel('tables-mesas-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mesas' }, () => {
        onMesaChange();
      })
      .subscribe();
  }

  removeRealtimeChannel(channel: any) {
    if (channel) {
      this.supabase.removeChannel(channel);
    }
  }
}
