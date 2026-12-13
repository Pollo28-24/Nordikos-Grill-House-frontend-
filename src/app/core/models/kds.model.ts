import { KitchenStation } from './category.model';

export type KdsEstadoCocina = 'pendiente' | 'en_preparacion' | 'listo' | 'servido';

export type KdsSlaStatus = 'normal' | 'warning' | 'urgent';

export type KdsSignalEventType =
  | 'nueva_ronda'
  | 'item_estado'
  | 'item_cancelado'
  | 'orden_cerrada';

export interface KdsModifierSummary {
  nombre: string;
  cantidad: number;
}

export interface KdsQueueItem {
  item_id: number;
  order_id: number;
  numero_orden: number | null;
  tipo_servicio_id: number;
  tipo_servicio_nombre: string;
  mesa_id: number | null;
  mesa_numero: string | null;
  mesa_nombre: string | null;
  zona_nombre: string | null;
  numero_mesa: string | null;
  nota_general: string | null;
  fecha_creacion: string;
  ronda: number;
  adicional: boolean;
  producto_id: number | null;
  nombre_producto: string;
  cantidad: number;
  nota: string | null;
  estacion_cocina_id: number | null;
  estacion_codigo: string;
  estacion_nombre: string;
  estacion_color: string;
  estado_cocina: KdsEstadoCocina;
  iniciado_en: string | null;
  listo_en: string | null;
  servido_en: string | null;
  tiempo_preparacion_min: number | null;
  modificadores: KdsModifierSummary[];
}

export interface KdsCardGroup {
  key: string;
  order_id: number;
  numero_orden: number | null;
  ronda: number;
  adicional: boolean;
  estacion_cocina_id: number | null;
  estacion_codigo: string;
  estacion_nombre: string;
  estacion_color: string;
  tipo_servicio_nombre: string;
  mesa_etiqueta: string;
  nota_general: string | null;
  fecha_creacion: string;
  elapsedMinutes: number;
  slaMinutes: number | null;
  slaStatus: KdsSlaStatus;
  items: KdsQueueItem[];
  hasPending: boolean;
  hasInPrep: boolean;
  allReady: boolean;
  allServed: boolean;
}

export interface KdsSenalRow {
  order_id: number;
  ronda: number;
  estacion_cocina_id: number | null;
  tipo_evento: KdsSignalEventType;
  actualizado_en: string;
}

export type KdsStation = KitchenStation;
