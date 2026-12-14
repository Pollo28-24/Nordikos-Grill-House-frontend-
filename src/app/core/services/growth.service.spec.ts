import { TestBed } from '@angular/core/testing';
import { PLATFORM_ID, provideZonelessChangeDetection } from '@angular/core';
import { GrowthService } from './growth.service';
import { GrowthApi } from '@core/api/growth.api';

describe('GrowthService', () => {
  let service: GrowthService;
  let apiSpy: jasmine.SpyObj<GrowthApi>;

  beforeEach(() => {
    apiSpy = jasmine.createSpyObj<GrowthApi>('GrowthApi', [
      'getStoreCoordinates',
      'listDeliveryZones',
      'listCoupons',
      'getLoyaltyProgram',
      'listLoyaltyRewards',
      'listReviews',
      'listDeliveryOrders',
      'listActiveCouriers',
      'quoteDelivery',
      'validateCoupon',
      'redeemLoyaltyReward',
      'listCustomerAddresses',
      'getCustomerLoyaltySummary',
    ]);

    apiSpy.getStoreCoordinates.and.resolveTo({
      data: { latitud_local: 19.4326, longitud_local: -99.1332, coordenadas_actualizadas_en: null },
      error: null,
    });
    apiSpy.listDeliveryZones.and.resolveTo({ data: [], error: null });
    apiSpy.listCoupons.and.resolveTo({ data: [], error: null });
    apiSpy.getLoyaltyProgram.and.resolveTo({ data: null, error: null });
    apiSpy.listLoyaltyRewards.and.resolveTo({ data: [], error: null });
    apiSpy.listReviews.and.resolveTo({ data: [], error: null });
    apiSpy.listDeliveryOrders.and.resolveTo({ data: [], error: null });
    apiSpy.listActiveCouriers.and.resolveTo({ data: { status: 'success', repartidores: [] }, error: null });
    apiSpy.listCustomerAddresses.and.resolveTo({ data: [], error: null });
    apiSpy.getCustomerLoyaltySummary.and.resolveTo({ data: null, error: null });

    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: GrowthApi, useValue: apiSpy },
      ],
    });
    service = TestBed.inject(GrowthService);
  });

  it('degrada limpiamente a schemaPending=true si las migraciones Fase 5 no están en remoto', async () => {
    apiSpy.listDeliveryZones.and.resolveTo({
      data: [],
      error: { code: 'PGRST205', message: "Could not find the table 'public.zonas_entrega' in the schema cache" },
    });

    await service.loadMarketingOverview();

    expect(service.schemaPending()).toBeTrue();
    expect(service.loading()).toBeFalse();
  });

  it('validateCoupon retorna SCHEMA_PENDING amigable cuando PGRST202 aparece antes de promover BD', async () => {
    apiSpy.validateCoupon.and.resolveTo({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function validar_cupon_v1' },
    });

    const res = await service.validateCoupon({ codigo: 'NORDIKOS10', subtotal: 300 });

    expect(res.valido).toBeFalse();
    expect(res.error_code).toBe('SCHEMA_PENDING');
    expect(service.schemaPending()).toBeTrue();
  });

  it('quoteDelivery retorna cotización Haversine cuando la RPC responde success', async () => {
    apiSpy.quoteDelivery.and.resolveTo({
      data: {
        status: 'success',
        cobertura: true,
        zona_entrega_id: 1,
        zona_nombre: 'Zona 1 (0 - 3 km)',
        distancia_km: 1.4,
        costo_envio_final: 35,
        envio_gratis: false,
        cumple_pedido_minimo: true,
      },
      error: null,
    });

    const q = await service.quoteDelivery(19.445, -99.133, 250);

    expect(q?.status).toBe('success');
    expect(q?.costo_envio_final).toBe(35);
    expect(q?.zona_nombre).toBe('Zona 1 (0 - 3 km)');
  });
});
