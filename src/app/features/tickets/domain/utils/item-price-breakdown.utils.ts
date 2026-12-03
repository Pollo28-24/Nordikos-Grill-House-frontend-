export interface BreakdownModifierInput {
  readonly cantidad?: number | null;
  readonly precioUnitario?: number | null;
}

export interface ModifierPriceBreakdown {
  readonly unitQuantity: number;
  readonly totalQuantity: number;
  readonly unitPrice: number;
  readonly total: number;
}

export interface ItemPriceBreakdown {
  readonly itemQuantity: number;
  readonly lineTotal: number;
  readonly baseUnitPrice: number;
  readonly baseProductTotal: number;
  readonly totalModifiersCost: number;
  readonly modifiers: readonly ModifierPriceBreakdown[];
}

/**
 * Desglosa el total de una linea de orden en precio base del producto y costo de modificadores.
 * Alineado con M2 (`orders_create_v1` / `accept_order_request`):
 * - `order_item_modificadores.cantidad` es por unidad de producto.
 * - `order_items.total` ya incluye el costo total de modificadores multiplicado por `item.cantidad`.
 */
export function calculateItemPriceBreakdown(
  itemQuantity: number | null | undefined,
  fallbackUnitPrice: number | null | undefined,
  lineTotal: number | null | undefined,
  modifiers: readonly BreakdownModifierInput[] | null | undefined
): ItemPriceBreakdown {
  const qty = Number.isFinite(Number(itemQuantity)) && Number(itemQuantity) > 0
    ? Number(itemQuantity)
    : 1;
  const fallbackUnit = Number.isFinite(Number(fallbackUnitPrice)) ? Number(fallbackUnitPrice) : 0;

  const computedModifiers: ModifierPriceBreakdown[] = (modifiers ?? []).map((mod) => {
    const unitQty = Number.isFinite(Number(mod?.cantidad)) && Number(mod?.cantidad) > 0
      ? Number(mod?.cantidad)
      : 1;
    const unitPrice = Number.isFinite(Number(mod?.precioUnitario)) && Number(mod?.precioUnitario) > 0
      ? Number(mod?.precioUnitario)
      : 0;
    const totalQuantity = unitQty * qty;
    const total = totalQuantity * unitPrice;

    return Object.freeze({
      unitQuantity: unitQty,
      totalQuantity,
      unitPrice,
      total,
    });
  });

  const totalModifiersCost = computedModifiers.reduce((sum, m) => sum + m.total, 0);
  const resolvedLineTotal = lineTotal !== null && lineTotal !== undefined && Number.isFinite(Number(lineTotal))
    ? Number(lineTotal)
    : qty * fallbackUnit;
  const baseProductTotal = Math.max(0, resolvedLineTotal - totalModifiersCost);
  const baseUnitPrice = qty > 0 ? baseProductTotal / qty : fallbackUnit;

  return Object.freeze({
    itemQuantity: qty,
    lineTotal: resolvedLineTotal,
    baseUnitPrice,
    baseProductTotal,
    totalModifiersCost,
    modifiers: Object.freeze(computedModifiers),
  });
}
