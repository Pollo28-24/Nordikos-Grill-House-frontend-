import {
  computeMinimumOrderShortfall,
  formatCartDeliveryFeeShort,
  formatDeliveryChipLabel,
  formatDeliveryFeeMessage,
} from './delivery-fee.utils';

describe('delivery-fee.utils', () => {
  it('formatea tarifa fija mayor a 0', () => {
    expect(
      formatDeliveryFeeMessage({ modo_cobertura_envio: 'sin_limite_tarifa_fija', tarifa_envio_fija: 10 })
    ).toBe('El envío a domicilio tiene un costo adicional de $10.00, que se suma al total de tu pedido.');
  });

  it('formatea tarifa fija en 0 como sin costo', () => {
    expect(
      formatDeliveryFeeMessage({ modo_cobertura_envio: 'sin_limite_tarifa_fija', tarifa_envio_fija: 0 })
    ).toBe('Envío a domicilio sin costo.');
  });

  it('agrega envío gratis desde y nota_envio en tarifa fija', () => {
    expect(
      formatDeliveryFeeMessage({
        modo_cobertura_envio: 'sin_limite_tarifa_fija',
        tarifa_envio_fija: 20,
        envio_gratis_desde_fijo: 450,
        nota_envio: 'Solo efectivo en zonas lejanas.',
      })
    ).toBe(
      'El envío a domicilio tiene un costo adicional de $20.00, que se suma al total de tu pedido. ¡Envío gratis en pedidos desde $450! Solo efectivo en zonas lejanas.'
    );
  });

  it('formatea modo por zonas con rango min-max', () => {
    expect(
      formatDeliveryFeeMessage({
        modo_cobertura_envio: 'por_zonas',
        tarifa_zonas_min: 35,
        tarifa_zonas_max: 80,
      })
    ).toBe(
      'El envío a domicilio tiene un costo adicional según tu zona (desde $35 hasta $80). Lo calculamos al confirmar tu ubicación.'
    );
  });

  it('genera chip corto para ambos modos', () => {
    expect(formatDeliveryChipLabel({ modo_cobertura_envio: 'sin_limite_tarifa_fija', tarifa_envio_fija: 10 })).toBe('Domicilio $10');
    expect(formatDeliveryChipLabel({ modo_cobertura_envio: 'sin_limite_tarifa_fija', tarifa_envio_fija: 0 })).toBe('Domicilio gratis');
    expect(formatDeliveryChipLabel({ modo_cobertura_envio: 'por_zonas', tarifa_zonas_min: 35 })).toBe('Domicilio desde $35');
  });

  it('genera versión corta del mensaje de envío para el pie del carrito', () => {
    expect(formatCartDeliveryFeeShort({ modo_cobertura_envio: 'sin_limite_tarifa_fija', tarifa_envio_fija: 20 }))
      .toBe('Si eliges a domicilio, se suman $20.00 de envío.');
    expect(formatCartDeliveryFeeShort({ modo_cobertura_envio: 'sin_limite_tarifa_fija', tarifa_envio_fija: 0 }))
      .toBe('Si eliges a domicilio, el envío es sin costo.');
    expect(formatCartDeliveryFeeShort({ modo_cobertura_envio: 'por_zonas', tarifa_zonas_min: 35, tarifa_zonas_max: 80 }))
      .toBe('Si eliges a domicilio, el envío va de $35 a $80 según tu zona.');
    expect(formatCartDeliveryFeeShort({ modo_cobertura_envio: 'por_zonas', tarifa_zonas_min: null, tarifa_zonas_max: null }))
      .toBe('Si eliges a domicilio, el envío se calcula según tu zona.');
  });

  it('calcula el pedido mínimo siempre contra el SUBTOTAL de productos (sin envío)', () => {
    // Caso reportado: $55 subtotal + $35 envío = $90 total -> faltan $95 para mínimo de $150 (NO $60)
    expect(computeMinimumOrderShortfall(55, 150)).toEqual({
      meetsMinimum: false,
      minOrder: 150,
      shortfall: 95,
    });
    expect(computeMinimumOrderShortfall(90, 150)).toEqual({
      meetsMinimum: false,
      minOrder: 150,
      shortfall: 60,
    });
    expect(computeMinimumOrderShortfall(150, 150)).toEqual({
      meetsMinimum: true,
      minOrder: 150,
      shortfall: 0,
    });
  });
});
