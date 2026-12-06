const ORDER_CREATE_ERROR_MESSAGES: Record<string, string> = {
  PRODUCT_NOT_AVAILABLE:
    'Uno o más productos, variantes o modificadores seleccionados no están disponibles o están agotados.',
  PAYMENT_METHOD_INVALID:
    'El método de pago seleccionado no es válido o no está disponible.',
  SERVICE_TYPE_INVALID:
    'El tipo de servicio seleccionado no es válido.',
  SHIFT_INVALID:
    'El turno seleccionado no es válido o no está disponible.',
  INVALID_TIP:
    'La propina no puede ser negativa. Verifica el monto ingresado.',
  IDEMPOTENCY_CONFLICT:
    'Esta orden ya fue registrada previamente en el sistema.',
  MODIFIER_GROUP_REQUIRED:
    'Falta seleccionar una opción en un grupo de modificadores obligatorio.',
  MODIFIER_MIN_NOT_MET:
    'No se cumplió el mínimo requerido de opciones en un grupo de modificadores.',
  MODIFIER_RADIO_EXCEEDED:
    'Solo puedes elegir una opción en grupos de selección única.',
  MODIFIER_MAX_EXCEEDED:
    'La cantidad de modificadores seleccionados excede el máximo permitido.',
  MODIFIER_NOT_AVAILABLE:
    'Uno de los modificadores seleccionados no está disponible o no pertenece al producto.',
  INVALID_QUANTITY:
    'La cantidad ingresada no es válida.',
  EMPTY_ORDER:
    'La orden debe contener al menos un producto.',
  CLIENT_NOT_FOUND:
    'El cliente seleccionado no existe.',
  ORDER_ALREADY_PAID:
    'La orden ya fue cobrada; solicita apoyo de gerencia para modificarla.',
  ORDER_REFUNDED:
    'La orden fue reembolsada; solo gerencia o administración pueden modificar su estado de pago.',
  ORDER_ALREADY_DELIVERED:
    'La orden ya fue entregada; solicita apoyo de gerencia para modificarla.',
  ORDER_CANCELLED:
    'No se pueden modificar órdenes canceladas.',
  ORDER_ALREADY_CANCELLED:
    'Esta orden ya fue cancelada previamente.',
  CANCELLATION_REASON_REQUIRED:
    'Debes indicar el motivo de la cancelación.',
  ORDER_NOT_FOUND:
    'No se encontró la orden solicitada.',
  ITEM_ALREADY_CANCELLED:
    'Esta línea de la orden ya fue cancelada previamente.',
  INSUFFICIENT_ROLE_FOR_PAYMENT_STATUS:
    'Solo gerencia o administración pueden asignar ese estado de pago.',
  INVALID_PAYMENT_STATUS:
    'El estado de pago seleccionado no es válido.',
  INVALID_ORDER_STATUS:
    'El estado de pedido seleccionado no es válido.',
  USE_CANCEL_ORDER_RPC:
    'Para cancelar la orden usa la acción Cancelar Orden e indica el motivo.',
  EMPTY_ORDER_IDS:
    'Debes seleccionar al menos una orden para actualizar.',
  INVALID_ORDER_IDS:
    'La lista de órdenes seleccionada tiene un formato inválido.',
  ORDER_IDS_LIMIT_EXCEEDED:
    'La selección supera el límite máximo de órdenes por operación.',
  REQUEST_NOT_FOUND:
    'La solicitud de pedido ya no existe.',
  REQUEST_NOT_PENDING:
    'La solicitud ya fue procesada o expiró.',
  '42501':
    'No tienes permisos suficientes para realizar esta operación.',
};

/** Traduce un `error_code` (o SQLSTATE) de RPCs de órdenes a un mensaje claro en español. */
export function translateOrderCreateError(
  errorCode?: string | null,
  fallbackMessage?: string
): string {
  const normalized = typeof errorCode === 'string' ? errorCode.trim() : '';
  if (normalized && ORDER_CREATE_ERROR_MESSAGES[normalized]) {
    return ORDER_CREATE_ERROR_MESSAGES[normalized];
  }
  return fallbackMessage || 'No se pudo procesar la orden por un error de validación.';
}

/** Normaliza la respuesta `{ data, error }` de RPCs devolviendo `Error` traducido ante fallo lógico o PostgREST. */
export function unwrapOrderRpcResult<T extends Record<string, any> = Record<string, any>>(
  result: { data: T | null; error: any },
  fallbackMessage: string
): { data: T | null; error: Error | null } {
  if (result.error) {
    const code = result.error?.code ?? null;
    const msg = translateOrderCreateError(code, result.error?.message || fallbackMessage);
    return { data: result.data, error: new Error(msg) };
  }
  const payload = result.data as { status?: string; error_code?: string; message?: string } | null;
  if (payload && payload.status && payload.status !== 'success') {
    return {
      data: result.data,
      error: new Error(translateOrderCreateError(payload.error_code, payload.message || fallbackMessage)),
    };
  }
  return { data: result.data, error: null };
}
