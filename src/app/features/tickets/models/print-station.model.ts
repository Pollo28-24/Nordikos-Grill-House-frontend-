export type PrintTransport = 'bluetooth' | 'rawbt' | 'web' | 'desktop';
export type TicketType = 'ticket_cocina' | 'ticket_llevar' | 'cuenta';
export type TicketPrintStatus =
  | 'pendiente'
  | 'reclamado'
  | 'enviado'
  | 'impreso'
  | 'error'
  | 'archivado_historico';

export interface PrintStationRef {
  readonly id: number;
  readonly codigo: string;
  readonly nombre: string;
  readonly color_hex?: string;
}

export interface PrintStationConfig {
  readonly id: number;
  readonly sucursal_id: number;
  readonly nombre_dispositivo: string;
  readonly transporte: PrintTransport;
  readonly estacion_cocina_id: number | null;
  readonly tipos_ticket: TicketType[];
  readonly ancho_papel_mm: 58 | 80;
  readonly auto_imprimir: boolean;
  readonly copias: number;
  readonly activo: boolean;
  readonly created_at?: string;
  readonly updated_at?: string;
  readonly estaciones_cocina?: PrintStationRef | null;
}

export interface PrintStationConfigInput {
  readonly id?: number;
  readonly nombre_dispositivo: string;
  readonly transporte: PrintTransport;
  readonly estacion_cocina_id: number | null;
  readonly tipos_ticket: TicketType[];
  readonly ancho_papel_mm: 58 | 80;
  readonly auto_imprimir: boolean;
  readonly copias: number;
  readonly activo: boolean;
}

export interface TicketPayloadResumen {
  readonly order_id?: number;
  readonly numero_orden?: number;
  readonly ronda?: number;
  readonly adicional?: boolean;
  readonly tipo_servicio_id?: number;
  readonly tipo_servicio?: string;
  readonly mesa_id?: number | null;
  readonly numero_mesa?: string | null;
  readonly mesa_nombre?: string | null;
  readonly zona_nombre?: string | null;
  readonly estacion_cocina_id?: number | null;
  readonly estacion_codigo?: string | null;
  readonly estacion_nombre?: string | null;
  readonly order_item_ids?: number[];
  readonly nota_general?: string | null;
}

export interface QueuedTicketRow {
  readonly id: number;
  readonly order_id: number;
  readonly tipo: TicketType;
  readonly impreso: boolean;
  readonly estacion_cocina_id: number | null;
  readonly estacion_codigo?: string | null;
  readonly estacion_nombre?: string | null;
  readonly ronda: number;
  readonly estado_impresion: TicketPrintStatus;
  readonly intentos_impresion: number;
  readonly transporte_usado?: PrintTransport | null;
  readonly ultimo_error?: string | null;
  readonly reclamado_en?: string | null;
  readonly reclamado_por?: string | null;
  readonly enviado_en?: string | null;
  readonly payload_resumen?: TicketPayloadResumen | null;
  readonly created_at: string;
  readonly impreso_en?: string | null;
}
