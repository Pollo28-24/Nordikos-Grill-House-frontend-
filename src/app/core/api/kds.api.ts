import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@shared/data-access/supabase.service';
import {
  KdsEstadoCocina,
  KdsQueueItem,
  KdsSenalRow,
  KdsStation,
} from '@core/models/kds.model';
import { unwrapOrderRpcResult } from '@core/utils/order-error.utils';

@Injectable({ providedIn: 'root' })
export class KdsApi {
  private readonly supabase = inject(SupabaseService).client;

  getStations() {
    return this.supabase
      .from('estaciones_cocina')
      .select('id, sucursal_id, codigo, nombre, color_hex, imprime_comanda, orden_visual, activa')
      .eq('sucursal_id', 1)
      .eq('activa', true)
      .order('orden_visual', { ascending: true })
      .order('id', { ascending: true });
  }

  async getQueue(estacionCodigo: string | null = null, incluirServidos = false) {
    const res = await this.supabase.rpc('obtener_cola_kds_v1', {
      p_estacion_codigo: estacionCodigo,
      p_incluir_servidos: incluirServidos,
    });
    return unwrapOrderRpcResult<{
      status: string;
      items?: KdsQueueItem[];
      message?: string;
      error_code?: string;
    }>(res as any, 'No se pudo cargar la cola de cocina.');
  }

  async advanceItemStatus(
    orderItemId: number,
    nuevoEstado: KdsEstadoCocina,
    motivo: string | null = null
  ) {
    const res = await this.supabase.rpc('kds_avanzar_estado_item_v1', {
      p_order_item_id: orderItemId,
      p_nuevo_estado: nuevoEstado,
      p_motivo: motivo,
    });
    return unwrapOrderRpcResult<{
      status: string;
      order_item_id?: number;
      order_id?: number;
      estado_cocina?: KdsEstadoCocina;
      orden_completa_lista?: boolean;
      message?: string;
      error_code?: string;
    }>(res as any, 'No se pudo actualizar el estado del platillo.');
  }

  async advanceRoundStation(
    orderId: number,
    ronda: number,
    estacionCodigo: string | null,
    nuevoEstado: KdsEstadoCocina,
    motivo: string | null = null
  ) {
    const res = await this.supabase.rpc('kds_avanzar_ronda_estacion_v1', {
      p_order_id: orderId,
      p_ronda: ronda,
      p_estacion_codigo: estacionCodigo,
      p_nuevo_estado: nuevoEstado,
      p_motivo: motivo,
    });
    return unwrapOrderRpcResult<{
      status: string;
      order_id?: number;
      updated_ids?: number[];
      updated_count?: number;
      orden_completa_lista?: boolean;
      message?: string;
      error_code?: string;
    }>(res as any, 'No se pudo actualizar la tanda en cocina.');
  }

  createKdsSignalsChannel(
    onSignal: (row: Partial<KdsSenalRow>) => void,
    channelName = 'kds-senales-realtime'
  ) {
    return this.supabase
      .channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kds_senales' }, (payload: any) => {
        const row = (payload?.new ?? payload?.old ?? {}) as Partial<KdsSenalRow>;
        onSignal(row);
      })
      .subscribe();
  }

  removeChannel(channel: any) {
    if (channel) {
      this.supabase.removeChannel(channel);
    }
  }
}
