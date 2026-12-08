import { PrintableOrder, PrintableItem, PrintablePaymentLine } from '../../domain/models/printable-order.model';

export class SupabaseOrderAssembler {
  static toPrintableOrder(orderRaw: any, itemsRaw: any[], pagosRaw: any[] = []): PrintableOrder {
    const clienteRaw = Array.isArray(orderRaw?.clientes) ? orderRaw.clientes[0] : orderRaw?.clientes;
    const tipoServicioRaw = Array.isArray(orderRaw?.tipos_servicio)
      ? orderRaw.tipos_servicio[0]?.nombre
      : orderRaw?.tipos_servicio?.nombre;

    const items: PrintableItem[] = (itemsRaw || [])
      .filter(item => item.estado !== 'cancelado')
      .map(item => ({
        id: item.id,
        orderId: item.order_id,
        nombreProducto: item.nombre_producto,
        cantidad: Number(item.cantidad || 1),
        precioUnitario: Number(item.precio_unitario || 0),
        total: Number(item.total ?? (Number(item.cantidad || 1) * Number(item.precio_unitario || 0))),
        nota: item.nota,
        variante: item.variante,
        estado: item.estado,
        modificadores: (item.order_item_modificadores || []).map((m: any) => ({
          nombre: m.nombre_modificador,
          cantidad: Number(m.cantidad || 1),
          precioUnitario: Number(m.precio_unitario || 0)
        }))
      }));

    const pagos: PrintablePaymentLine[] = (pagosRaw || [])
      .filter(p => !p.estado || p.estado === 'aprobado')
      .map(p => {
        const mp = Array.isArray(p.metodos_pago) ? p.metodos_pago[0] : p.metodos_pago;
        return {
          metodoNombre: mp?.nombre || 'Pago',
          tipoTransaccion: p.tipo_transaccion || 'cobro',
          numeroComensal: p.numero_comensal ?? null,
          monto: Number(p.monto || 0),
          propina: Number(p.propina || 0),
          cambioEntregado: Number(p.cambio_entregado || 0),
        };
      });

    return {
      id: orderRaw.id,
      numeroOrden: orderRaw.numero_orden,
      numeroMesa: orderRaw.numero_mesa,
      fechaCreacion: orderRaw.fecha_creacion,
      estadoPedido: orderRaw.estado_pedido,
      estadoPago: orderRaw.estado_pago,
      subtotal: orderRaw.subtotal !== undefined && orderRaw.subtotal !== null ? Number(orderRaw.subtotal) : undefined,
      totalDescuentos: Number(orderRaw.total_descuentos || 0),
      totalPagado: Number(orderRaw.total_pagado || 0),
      total: Number(orderRaw.total || 0),
      propina: Number(orderRaw.propina || 0),
      pagos: pagos.length > 0 ? pagos : undefined,
      notaGeneral: orderRaw.nota_general,
      cliente: clienteRaw ? {
        nombre: clienteRaw.nombre,
        telefono: clienteRaw.telefono
      } : undefined,
      tipoServicio: tipoServicioRaw,
      items
    };
  }
}
