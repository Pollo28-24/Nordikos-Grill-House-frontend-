import {
  computeCheckoutFinalTotal,
  formatDeliveryStateLabel,
  isMissingPhase5SchemaError,
} from './growth.model';

describe('growth.model pure helpers', () => {
  it('detecta errores de esquema Fase 5 pendiente sin falsos positivos', () => {
    expect(isMissingPhase5SchemaError({ code: 'PGRST202', message: 'Could not find the function cotizar_envio_entrega_v1' })).toBeTrue();
    expect(isMissingPhase5SchemaError({ code: '42P01', message: 'relation "zonas_entrega" does not exist' })).toBeTrue();
    expect(isMissingPhase5SchemaError({ code: '42883', message: 'function does not exist' })).toBeTrue();
    expect(isMissingPhase5SchemaError({ code: '23505', message: 'duplicate key value violates unique constraint' })).toBeFalse();
  });

  it('calcula total final con envío y cupón de porcentaje sin bajar de cero', () => {
    const out = computeCheckoutFinalTotal({
      subtotal: 250,
      shippingFee: 35,
      coupon: {
        status: 'success',
        valido: true,
        codigo: 'NORDIKOS10',
        descuento_productos: 25,
        descuento_envio: 0,
        descuento_total: 25,
      },
    });
    expect(out.subtotal).toBe(250);
    expect(out.shippingFee).toBe(35);
    expect(out.productDiscount).toBe(25);
    expect(out.total).toBe(260);
  });

  it('calcula total final con cupón envio_gratis cubriendo el costo de envío', () => {
    const out = computeCheckoutFinalTotal({
      subtotal: 200,
      shippingFee: 55,
      coupon: {
        status: 'success',
        valido: true,
        codigo: 'ENVIOFREE',
        descuento_productos: 0,
        descuento_envio: 55,
        descuento_total: 55,
      },
    });
    expect(out.shippingDiscount).toBe(55);
    expect(out.total).toBe(200);
  });

  it('formatea estados de entrega legibles para UI', () => {
    expect(formatDeliveryStateLabel('pendiente_asignacion')).toBe('Por asignar');
    expect(formatDeliveryStateLabel('asignado')).toBe('Asignado');
    expect(formatDeliveryStateLabel('en_camino')).toBe('En camino');
    expect(formatDeliveryStateLabel('entregado')).toBe('Entregado');
    expect(formatDeliveryStateLabel('fallido')).toBe('Fallo en entrega');
    expect(formatDeliveryStateLabel('no_aplica')).toBe('Sin reparto');
  });
});
