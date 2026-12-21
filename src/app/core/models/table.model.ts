export type MesaEstado = 'disponible' | 'ocupada' | 'reservada' | 'limpieza' | 'fuera_servicio';

export interface ZonaMesa {
  id: number;
  sucursal_id: number;
  nombre: string;
  descripcion: string | null;
  orden_visual: number;
  activa: boolean;
}

export interface MesaOrdenActiva {
  id: number;
  numero_orden: number | null;
  mesa_id: number;
  numero_mesa: string | null;
  numero_comensales: number | null;
  estado_pedido: string;
  estado_pago: string;
  total: number;
  total_pagado: number;
  fecha_creacion: string;
  nota_general: string | null;
  cliente_nombre: string;
  pagada_falta_entregar: boolean;
}

export interface MesaOperativa {
  id: number;
  sucursal_id: number;
  zona_id: number;
  zona_nombre?: string;
  numero: string;
  nombre: string | null;
  capacidad: number;
  estado: MesaEstado;
  orden_actual_id: number | null;
  unida_a_mesa_id: number | null;
  activa: boolean;
  qr_generado_en?: string;
  updated_at?: string;
}

export interface MesaConCuentas extends MesaOperativa {
  cuentas_activas: MesaOrdenActiva[];
  total_acumulado: number;
  tiene_pagada_sin_entregar: boolean;
}

export interface MesaEstadoCambioResponse {
  status?: string;
  error_code?: string;
  message?: string;
  mesa_id?: number;
  estado?: MesaEstado;
}

export interface MesaMergeResponse {
  status?: string;
  error_code?: string;
  message?: string;
  mesa_principal_id?: number;
  mesa_secundaria_id?: number;
  estado?: MesaEstado;
  already_merged?: boolean;
}

export interface MesaSeparateResponse {
  status?: string;
  error_code?: string;
  message?: string;
  modo?: 'secundaria' | 'principal';
  mesa_id?: number;
  mesa_principal_id?: number;
  separadas?: number;
  estado?: MesaEstado;
}

export interface MesaAdminPayload {
  zona_id: number;
  numero: string;
  nombre?: string | null;
  capacidad: number;
  activa?: boolean;
}

export interface MesaAdminResponse {
  status?: string;
  error_code?: string;
  message?: string;
  mesa?: MesaOperativa;
}

export interface ZonaAdminPayload {
  nombre: string;
  descripcion?: string | null;
  orden_visual?: number;
  activa?: boolean;
}

export interface MesaQrAdminItem {
  id: number;
  zona_id: number;
  zona_nombre: string;
  numero: string;
  nombre: string;
  capacidad: number;
  estado: MesaEstado;
  activa: boolean;
  token_qr: string;
  qr_generado_en: string;
}

export interface MesaQrAdminResponse {
  status?: string;
  error_code?: string;
  message?: string;
  mesas?: MesaQrAdminItem[];
}

export interface MesaQrRotateResponse {
  status?: string;
  error_code?: string;
  message?: string;
  mesa_id?: number;
  numero?: string;
  token_qr?: string;
  qr_generado_en?: string;
}

export interface ConfiguracionOperativa {
  sucursal_id: number;
  pedidos_web_activos: boolean;
  pedidos_qr_activos: boolean;
  mensaje_cierre_qr: string | null;
  updated_at?: string;
  updated_by?: string | null;
}

export interface ConfiguracionOperativaPayload {
  pedidos_web_activos?: boolean | null;
  pedidos_qr_activos?: boolean | null;
  mensaje_cierre_qr?: string | null;
}
