export type DeliveryCoverageMode = 'por_zonas' | 'sin_limite_tarifa_fija';

export interface PublicDeliveryConfig {
  modo_cobertura_envio: DeliveryCoverageMode;
  tarifa_envio_fija: number | null;
  pedido_minimo_envio_fijo: number | null;
  envio_gratis_desde_fijo: number | null;
  nota_envio: string | null;
  avisar_distancia_mayor_km: number | null;
  tarifa_zonas_min: number | null;
  tarifa_zonas_max: number | null;
  pedido_minimo_zonas_min: number | null;
  tiempo_zonas_min: number | null;
  tiempo_zonas_max: number | null;
  tiempo_domicilio_min?: number | null;
  tiempo_domicilio_max?: number | null;
  tiempo_estimado_llevar_min?: number | null;
  radio_max_km: number | null;
  zonas_activas_count: number;
  horarios_json?: Record<string, { abierto?: boolean; apertura?: string; cierre?: string; open?: string; close?: string }> | null;
  zona_horaria?: string | null;
}

function fmtMoney(amount: number): string {
  return `$${Number(amount || 0).toFixed(2)}`;
}

function fmtCompactMoney(amount: number): string {
  const n = Number(amount || 0);
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}

/**
 * Única fuente de verdad para el mensaje de costo de domicilio visible al cliente.
 */
export function formatDeliveryFeeMessage(config: Partial<PublicDeliveryConfig> | null | undefined): string {
  const mode = config?.modo_cobertura_envio ?? 'por_zonas';
  const note = config?.nota_envio?.trim() || '';
  let base: string;

  if (mode === 'sin_limite_tarifa_fija') {
    const fee = Math.max(0, Number(config?.tarifa_envio_fija ?? 0));
    if (fee === 0) {
      base = 'Envío a domicilio sin costo.';
    } else {
      base = `El envío a domicilio tiene un costo adicional de ${fmtMoney(fee)}, que se suma al total de tu pedido.`;
      if (config?.envio_gratis_desde_fijo != null && Number(config.envio_gratis_desde_fijo) > 0) {
        base += ` ¡Envío gratis en pedidos desde ${fmtCompactMoney(Number(config.envio_gratis_desde_fijo))}!`;
      }
    }
  } else {
    const min = config?.tarifa_zonas_min;
    const max = config?.tarifa_zonas_max;
    if (min != null && max != null) {
      base = min === max
        ? `El envío a domicilio tiene un costo adicional de ${fmtCompactMoney(min)}. Lo calculamos al confirmar tu ubicación.`
        : `El envío a domicilio tiene un costo adicional según tu zona (desde ${fmtCompactMoney(min)} hasta ${fmtCompactMoney(max)}). Lo calculamos al confirmar tu ubicación.`;
    } else {
      base = 'El envío a domicilio se calcula según tu zona al confirmar tu ubicación.';
    }
  }

  return note ? `${base} ${note}` : base;
}

/**
 * Versión corta del mensaje de envío para el pie del carrito.
 */
export function formatCartDeliveryFeeShort(config: Partial<PublicDeliveryConfig> | null | undefined): string {
  const mode = config?.modo_cobertura_envio ?? 'por_zonas';
  if (mode === 'sin_limite_tarifa_fija') {
    const fee = Math.max(0, Number(config?.tarifa_envio_fija ?? 0));
    if (fee === 0) {
      return 'Si eliges a domicilio, el envío es sin costo.';
    }
    return `Si eliges a domicilio, se suman ${fmtMoney(fee)} de envío.`;
  }
  const min = config?.tarifa_zonas_min;
  const max = config?.tarifa_zonas_max;
  if (min != null && max != null) {
    return min === max
      ? `Si eliges a domicilio, se suman ${fmtCompactMoney(min)} de envío.`
      : `Si eliges a domicilio, el envío va de ${fmtCompactMoney(min)} a ${fmtCompactMoney(max)} según tu zona.`;
  }
  return 'Si eliges a domicilio, el envío se calcula según tu zona.';
}

/**
 * Etiqueta corta para el chip de información del menú (ej. "Domicilio $10").
 */
export function formatDeliveryChipLabel(config: Partial<PublicDeliveryConfig> | null | undefined): string {
  if (config?.modo_cobertura_envio === 'sin_limite_tarifa_fija') {
    const fee = Math.max(0, Number(config.tarifa_envio_fija ?? 0));
    return fee === 0 ? 'Domicilio gratis' : `Domicilio ${fmtCompactMoney(fee)}`;
  }
  const min = config?.tarifa_zonas_min;
  if (min != null) {
    return min === 0 ? 'Domicilio gratis' : `Domicilio desde ${fmtCompactMoney(min)}`;
  }
  return 'Domicilio disponible';
}

/**
 * Calcula el faltante para el pedido mínimo comparando SIEMPRE contra el SUBTOTAL de productos (sin envío).
 */
export function computeMinimumOrderShortfall(subtotal: number, minOrder: number | null | undefined): {
  meetsMinimum: boolean;
  minOrder: number;
  shortfall: number;
} {
  const safeSubtotal = Math.max(0, Number(subtotal || 0));
  const safeMin = Math.max(0, Number(minOrder ?? 0));
  if (safeMin <= 0 || safeSubtotal >= safeMin) {
    return { meetsMinimum: true, minOrder: safeMin, shortfall: 0 };
  }
  return {
    meetsMinimum: false,
    minOrder: Number(safeMin.toFixed(2)),
    shortfall: Number((safeMin - safeSubtotal).toFixed(2)),
  };
}
