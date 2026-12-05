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
  ORDER_CANCELLED:
    'No se pueden modificar órdenes canceladas.',
  ITEM_ALREADY_CANCELLED:
    'Esta línea de la orden ya fue cancelada previamente.',
};

/** Traduce un `error_code` del RPC `orders_create_v1` a un mensaje claro en español para el cajero. */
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
