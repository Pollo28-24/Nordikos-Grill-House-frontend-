import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import { MesaEstado, MesaEstadoCambioResponse } from '@core/models/table.model';
import { unwrapOrderRpcResult } from '@core/utils/order-error.utils';

@Injectable({ providedIn: 'root' })
export class TablesApi {
  private readonly supabase = inject(SupabaseService).client;

  getZones() {
    return this.supabase
      .from('zonas')
      .select('id, sucursal_id, nombre, descripcion, orden_visual, activa')
      .eq('sucursal_id', 1)
      .eq('activa', true)
      .order('orden_visual', { ascending: true })
      .order('id', { ascending: true });
  }

  /**
   * Lista mesas activas sin incluir token_qr (excluido explícitamente por ACL de columnas).
   */
  getTables() {
    return this.supabase
      .from('mesas')
      .select(
        'id, sucursal_id, zona_id, numero, nombre, capacidad, estado, orden_actual_id, unida_a_mesa_id, activa, qr_generado_en, updated_at'
      )
      .eq('sucursal_id', 1)
      .eq('activa', true)
      .order('numero', { ascending: true })
      .order('id', { ascending: true });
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
