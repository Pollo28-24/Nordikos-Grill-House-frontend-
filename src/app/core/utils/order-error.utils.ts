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
  SHIFT_REQUIRED:
    'Debes tener un turno de caja abierto en Caja y Arqueo para registrar este cobro.',
  SHIFT_NOT_OWNED:
    'Solo puedes operar cobros o movimientos en tu propio turno de caja.',
  SHIFT_SELECTION_REQUIRED:
    'Hay varios turnos de caja abiertos; selecciona explícitamente la caja a utilizar.',
  SHIFT_NOT_FOUND:
    'El turno de caja seleccionado no existe.',
  SHIFT_ALREADY_CLOSED:
    'Este turno de caja ya fue cerrado previamente.',
  SHIFT_ID_REQUIRED:
    'Debes indicar el turno de caja.',
  CAJA_NOT_FOUND:
    'La caja seleccionada no existe.',
  CAJA_INACTIVE:
    'La caja seleccionada está desactivada.',
  CAJA_ALREADY_OPEN:
    'Esta caja ya tiene un turno abierto por otro usuario.',
  CAJA_HAS_OPEN_SHIFT:
    'No puedes desactivar la caja mientras tenga un turno abierto.',
  CAJA_CODE_REQUIRED:
    'El código de caja es obligatorio.',
  CAJA_CODE_DUPLICATE:
    'Ya existe otra caja registrada con ese código.',
  CAJA_NAME_REQUIRED:
    'El nombre de la caja es obligatorio.',
  USER_ALREADY_HAS_OPEN_SHIFT:
    'Ya tienes un turno de caja abierto; ciérralo antes de abrir otro.',
  INVALID_PIN_FORMAT:
    'El PIN de autorización debe tener entre 4 y 6 dígitos numéricos.',
  INVALID_SUPERVISOR_PIN:
    'PIN de supervisor incorrecto. Verifica e intenta de nuevo.',
  SUPERVISOR_PIN_LOCKED:
    'PIN bloqueado 5 minutos por múltiples intentos fallidos.',
  SUPERVISOR_PIN_NOT_CONFIGURED:
    'El supervisor seleccionado aún no configuró su PIN POS en Mi Perfil.',
  SUPERVISOR_INVALID:
    'El supervisor seleccionado no está activo o no tiene rol gerencial.',
  SUPERVISOR_REQUIRED:
    'Esta operación requiere seleccionar un supervisor y su PIN.',
  OVERPAYMENT_NOT_ALLOWED:
    'La suma de los pagos supera el saldo pendiente de la orden.',
  INSUFFICIENT_AMOUNT_RECEIVED:
    'El efectivo recibido es menor al monto a cobrar más propina.',
  INVALID_PAYMENT_AMOUNT:
    'El importe del pago debe ser numérico y mayor a $0.00.',
  INVALID_PAYMENT_FORMAT:
    'El formato de las líneas de pago es inválido.',
  EMPTY_PAYMENTS:
    'Debes registrar al menos una línea de pago.',
  MAX_PAYMENTS_EXCEEDED:
    'Se superó el máximo de 20 líneas de pago por operación.',
  DISCOUNT_EXCEEDS_BALANCE:
    'El descuento o cortesía supera el saldo disponible considerando lo ya cobrado.',
  INVALID_DISCOUNT_TYPE:
    'El tipo de descuento indicado es inválido.',
  INVALID_DISCOUNT_VALUE:
    'El valor del descuento es inválido.',
  DISCOUNT_LABEL_REQUIRED:
    'Debes capturar una etiqueta para el descuento.',
  DISCOUNT_REASON_REQUIRED:
    'Debes capturar un motivo válido (mínimo 5 caracteres) para el descuento.',
  DISCOUNT_NOT_FOUND:
    'El descuento seleccionado no existe.',
  DISCOUNT_ALREADY_VOIDED:
    'Este descuento ya fue anulado.',
  PAYMENT_NOT_FOUND:
    'El registro de pago no existe.',
  PAYMENT_ALREADY_VOIDED:
    'Este pago ya fue anulado previamente.',
  PAYMENT_VOID_REASON_REQUIRED:
    'Debes capturar un motivo válido para anular el pago.',
  AMOUNT_BELOW_PAID:
    'El nuevo consumo no puede quedar por debajo del monto ya cobrado sin anular pagos previos.',
  INSUFFICIENT_CASH_IN_SHIFT:
    'El turno de caja no cuenta con suficiente efectivo esperado para cubrir este egreso.',
  ORDER_PARTIAL_PAYMENT:
    'La orden tiene pagos parciales; liquídala desde el detalle de la orden.',
  MANAGER_REASON_REQUIRED:
    'Se requiere motivo y autorización gerencial para este ajuste.',
  INVALID_MOVEMENT_AMOUNT:
    'El monto del movimiento debe ser mayor a $0.00.',
  INVALID_MOVEMENT_CATEGORY:
    'La categoría de movimiento de caja es inválida o está inactiva.',
  INVALID_OPENING_AMOUNT:
    'El fondo inicial de apertura no puede ser negativo.',
  INVALID_COUNTED_AMOUNT:
    'El monto contado en el arqueo debe ser un valor válido no negativo.',
  VOID_REASON_REQUIRED:
    'Debes indicar el motivo de la anulación.',
  TABLE_NOT_AVAILABLE:
    'La mesa seleccionada no está disponible o se encuentra fuera de servicio.',
  TABLE_NOT_FOUND:
    'La mesa solicitada no existe o no está disponible.',
  TABLE_OCCUPIED:
    'La mesa seleccionada se encuentra ocupada.',
  TABLE_HAS_ACTIVE_ORDERS:
    'La mesa aún tiene cuentas activas; ciérralas o cancélalas antes de cambiar su estado.',
  SAME_TABLE:
    'No puedes unir una mesa consigo misma.',
  BRANCH_MISMATCH:
    'Las mesas deben pertenecer a la misma sucursal.',
  TABLE_INACTIVE:
    'La mesa seleccionada está inactiva y no puede unirse.',
  TABLE_OUT_OF_SERVICE:
    'La mesa está fuera de servicio; habilítala antes de unirla.',
  PRINCIPAL_IS_SECONDARY:
    'La mesa principal ya está unida a otra mesa; opera desde su mesa principal.',
  SECONDARY_ALREADY_MERGED:
    'Esta mesa secundaria ya está unida a otra mesa.',
  SECONDARY_HAS_CHILDREN:
    'Esta mesa ya tiene otras mesas unidas; sepáralas primero.',
  SECONDARY_TABLE_HAS_ACTIVE_ORDERS:
    'La mesa secundaria tiene órdenes activas; ciérralas o pásalas antes de unirla.',
  TABLE_IS_MERGED:
    'Esta mesa está unida a otra mesa principal; sepárala primero para cambiar su estado.',
  TABLE_HAS_MERGED_CHILDREN:
    'Esta mesa tiene mesas secundarias unidas; sepáralas antes de cambiar su estado.',
  INVALID_ENTITY:
    'El tipo de elemento del catálogo no es válido para el cambio rápido.',
  ITEM_NOT_FOUND:
    'No se encontró el elemento del catálogo solicitado.',
  INVALID_TABLE_STATE:
    'El estado de mesa solicitado no es válido para cambio manual.',
  INVALID_GUEST_COUNT:
    'El número de comensales debe estar entre 1 y 50.',
  ORDER_LOCKED_FOR_SERVICE_CHANGE:
    'Solo administración o gerencia pueden cambiar el servicio o mesa de órdenes cerradas o con cobros.',
  INVALID_ZONE:
    'La zona seleccionada no existe o no es válida.',
  INVALID_TABLE_NUMBER:
    'El número o código de mesa es obligatorio.',
  DUPLICATE_TABLE_NUMBER:
    'Ya existe otra mesa registrada con ese número o código.',
  INVALID_CAPACITY:
    'La capacidad de la mesa debe estar entre 1 y 40 personas.',
  INVALID_ACTION:
    'Acción administrativa no válida.',
  INVALID_PAYLOAD:
    'Los datos enviados no tienen un formato válido.',
  '23505':
    'Ya existe otro registro con ese mismo nombre o identificador.',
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
): { data: T | null; error: (Error & { error_code?: string }) | null } {
  if (result.error) {
    const code = result.error?.code ?? null;
    const msg = translateOrderCreateError(code, result.error?.message || fallbackMessage);
    const err = new Error(msg) as Error & { error_code?: string };
    if (code) err.error_code = code;
    return { data: result.data, error: err };
  }
  const payload = result.data as { status?: string; error_code?: string; message?: string } | null;
  if (payload && payload.status && payload.status !== 'success') {
    const err = new Error(
      translateOrderCreateError(payload.error_code, payload.message || fallbackMessage)
    ) as Error & { error_code?: string };
    if (payload.error_code) err.error_code = payload.error_code;
    return {
      data: result.data,
      error: err,
    };
  }
  return { data: result.data, error: null };
}
