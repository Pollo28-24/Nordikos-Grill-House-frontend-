import { Injectable, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { GrowthApi } from '@core/api/growth.api';
import {
  type CouponDiscountType,
  type CouponRecord,
  type CouponValidationResult,
  type CourierProfile,
  type CustomerAddress,
  type DeliveryOrderRow,
  type DeliveryQuote,
  type DeliveryZone,
  type LoyaltyBenefitType,
  type LoyaltyCustomerSummary,
  type LoyaltyProgram,
  type LoyaltyReward,
  type OrderReview,
  type StoreCoordinates,
  isMissingPhase5SchemaError,
} from '@core/models/growth.model';

@Injectable({ providedIn: 'root' })
export class GrowthService {
  private readonly api = inject(GrowthApi);
  private readonly platformId = inject(PLATFORM_ID);

  readonly schemaPending = signal(false);
  readonly loading = signal(false);

  // Store & Delivery Zones
  readonly storeCoordinates = signal<StoreCoordinates | null>(null);
  readonly deliveryZones = signal<DeliveryZone[]>([]);
  readonly deliveryConfig = signal<import('@core/utils/delivery-fee.utils').PublicDeliveryConfig | null>(null);
  readonly paymentConfig = signal<{
    transferencia_activa: boolean;
    transferencia_beneficiario: string | null;
    transferencia_clabe: string | null;
    transferencia_institucion: string | null;
    transferencia_instrucciones: string | null;
    updated_at?: string | null;
  } | null>(null);
  readonly couriers = signal<CourierProfile[]>([]);
  readonly deliveryOrders = signal<DeliveryOrderRow[]>([]);

  // Marketing & Loyalty
  readonly coupons = signal<CouponRecord[]>([]);
  readonly loyaltyProgram = signal<LoyaltyProgram | null>(null);
  readonly loyaltyRewards = signal<LoyaltyReward[]>([]);
  readonly reviews = signal<OrderReview[]>([]);

  // Customer Portal
  readonly customerAddresses = signal<CustomerAddress[]>([]);
  readonly customerLoyalty = signal<LoyaltyCustomerSummary | null>(null);

  readonly activeDeliveryOrdersCount = computed(
    () =>
      this.deliveryOrders().filter((o) =>
        ['pendiente_asignacion', 'asignado', 'en_camino'].includes(o.estado_entrega)
      ).length
  );

  readonly averageReviewScore = computed(() => {
    const list = this.reviews();
    if (list.length === 0) return null;
    const sum = list.reduce((acc, r) => acc + Number(r.puntuacion_general || 0), 0);
    return Number((sum / list.length).toFixed(2));
  });

  async loadMarketingOverview(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    this.loading.set(true);
    try {
      const [coordsRes, zonesRes, couponsRes, progRes, rewardsRes, reviewsRes, deliveryCfgRes, paymentCfgRes] = await Promise.all([
        this.api.getStoreCoordinates(),
        this.api.listDeliveryZones(),
        this.api.listCoupons(),
        this.api.getLoyaltyProgram(),
        this.api.listLoyaltyRewards(),
        this.api.listReviews(true),
        this.api.getPublicDeliveryConfig(),
        this.api.getAdminPaymentConfig(),
      ]);

      const anyMissing = [
        coordsRes.error,
        zonesRes.error,
        couponsRes.error,
        progRes.error,
        rewardsRes.error,
        reviewsRes.error,
      ].some((e) => e && isMissingPhase5SchemaError(e));

      if (anyMissing) {
        this.schemaPending.set(true);
        return;
      }

      this.schemaPending.set(false);
      this.storeCoordinates.set(coordsRes.data);
      this.deliveryZones.set(zonesRes.data);
      if (deliveryCfgRes?.data && !deliveryCfgRes?.error) {
        this.deliveryConfig.set(deliveryCfgRes.data);
      }
      if (paymentCfgRes?.data?.status === 'success' && paymentCfgRes.data.config) {
        this.paymentConfig.set(paymentCfgRes.data.config);
      }
      this.coupons.set(couponsRes.data);
      this.loyaltyProgram.set(progRes.data);
      this.loyaltyRewards.set(rewardsRes.data);
      this.reviews.set(reviewsRes.data);
    } finally {
      this.loading.set(false);
    }
  }

  async saveDeliveryConfig(params: {
    modo: 'por_zonas' | 'sin_limite_tarifa_fija';
    tarifaFija?: number | null;
    pedidoMinimoFijo?: number | null;
    envioGratisDesdeFijo?: number | null;
    notaEnvio?: string | null;
    avisarDistanciaMayorKm?: number | null;
    tiempoDomicilioMin?: number | null;
    tiempoDomicilioMax?: number | null;
    tiempoEstimadoLlevarMin?: number | null;
  }): Promise<{ success: boolean; message?: string }> {
    const res = await this.api.updateDeliveryConfig(params);
    if (res.error) return { success: false, message: String(res.error.message || 'Error al guardar') };
    if (res.data?.status !== 'success') {
      return { success: false, message: res.data?.message || 'Error al validar la configuración.' };
    }
    const refreshed = await this.api.getPublicDeliveryConfig();
    if (refreshed?.data && !refreshed?.error) {
      this.deliveryConfig.set(refreshed.data);
    }
    return { success: true };
  }

  async savePaymentConfig(params: {
    transferenciaActiva: boolean;
    beneficiario: string | null;
    clabe: string | null;
    institucion: string | null;
    instrucciones?: string | null;
  }): Promise<{ success: boolean; message?: string }> {
    const res = await this.api.updatePaymentConfig(params);
    if (res.error) return { success: false, message: String(res.error.message || 'Error al guardar configuración de pago') };
    if (res.data?.status !== 'success') {
      return { success: false, message: res.data?.message || 'Error al validar los datos de transferencia.' };
    }
    if (res.data.config) {
      this.paymentConfig.set(res.data.config);
    }
    return { success: true };
  }

  async saveSchedule(
    horarios: Record<string, { abierto: boolean; apertura: string; cierre: string }>,
    zonaHoraria = 'America/Mexico_City'
  ): Promise<{ success: boolean; message?: string }> {
    const res = await this.api.updateSchedule(horarios, zonaHoraria);
    if (res.error) return { success: false, message: String(res.error.message || 'Error al guardar horario') };
    if (res.data?.status !== 'success') {
      return { success: false, message: res.data?.message || 'Error al validar el horario.' };
    }
    const refreshed = await this.api.getPublicDeliveryConfig();
    if (refreshed?.data && !refreshed?.error) {
      this.deliveryConfig.set(refreshed.data);
    }
    return { success: true };
  }

  async loadDeliveryBoard(includeCourierList: boolean): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    this.loading.set(true);
    try {
      const [ordersRes, couriersRes] = await Promise.all([
        this.api.listDeliveryOrders(),
        includeCourierList ? this.api.listActiveCouriers() : Promise.resolve({ data: null, error: null }),
      ]);

      if (
        (ordersRes.error && isMissingPhase5SchemaError(ordersRes.error)) ||
        (couriersRes.error && isMissingPhase5SchemaError(couriersRes.error))
      ) {
        this.schemaPending.set(true);
        return;
      }

      this.schemaPending.set(false);
      this.deliveryOrders.set(ordersRes.data);
      if (couriersRes.data?.repartidores) {
        this.couriers.set(couriersRes.data.repartidores);
      }
    } finally {
      this.loading.set(false);
    }
  }

  async loadCustomerGrowthData(clienteId: number | null): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    const [addrRes, summaryRes, rewardsRes, reviewsRes] = await Promise.all([
      clienteId ? this.api.listCustomerAddresses(clienteId) : Promise.resolve({ data: [], error: null }),
      clienteId ? this.api.getCustomerLoyaltySummary() : Promise.resolve({ data: null, error: null }),
      this.api.listLoyaltyRewards(),
      this.api.listReviews(false),
    ]);

    if (
      (addrRes.error && isMissingPhase5SchemaError(addrRes.error)) ||
      (summaryRes.error && isMissingPhase5SchemaError(summaryRes.error)) ||
      (rewardsRes.error && isMissingPhase5SchemaError(rewardsRes.error)) ||
      (reviewsRes.error && isMissingPhase5SchemaError(reviewsRes.error))
    ) {
      this.schemaPending.set(true);
      return;
    }

    this.schemaPending.set(false);
    this.customerAddresses.set(addrRes.data);
    if (summaryRes.data && summaryRes.data.status === 'success') {
      this.customerLoyalty.set(summaryRes.data);
    }
    this.loyaltyRewards.set(rewardsRes.data.filter((r) => r.activo));
    this.reviews.set(reviewsRes.data);
  }

  async quoteDelivery(latitud: number, longitud: number, subtotal: number): Promise<DeliveryQuote | null> {
    if (!isPlatformBrowser(this.platformId)) return null;
    const { data, error } = await this.api.quoteDelivery(latitud, longitud, subtotal);
    if (error) {
      if (isMissingPhase5SchemaError(error)) {
        this.schemaPending.set(true);
      }
      return null;
    }
    return data;
  }

  async validateCoupon(params: {
    codigo: string;
    subtotal: number;
    costoEnvio?: number;
    tipoServicioId?: number | null;
    clienteId?: number | null;
  }): Promise<CouponValidationResult> {
    const { data, error } = await this.api.validateCoupon(params);
    if (error) {
      if (isMissingPhase5SchemaError(error)) {
        this.schemaPending.set(true);
        return {
          status: 'error',
          valido: false,
          error_code: 'SCHEMA_PENDING',
          message: 'Los cupones promocionales estarán disponibles cuando se complete la actualización de BD.',
        };
      }
      return {
        status: 'error',
        valido: false,
        message: 'No se pudo validar el cupón en este momento.',
      };
    }
    return data ?? { status: 'error', valido: false, message: 'Cupón inválido.' };
  }

  async updateStoreCoordinates(latitud: number, longitud: number) {
    const res = await this.api.updateStoreCoordinates(latitud, longitud);
    if (!res.error && res.data?.status === 'success') {
      this.storeCoordinates.set({
        latitud_local: res.data.latitud_local,
        longitud_local: res.data.longitud_local,
        coordenadas_actualizadas_en: res.data.coordenadas_actualizadas_en,
      });
    }
    return res;
  }

  async saveZone(params: {
    accion: 'crear' | 'actualizar' | 'toggle';
    zonaId?: number | null;
    nombre?: string | null;
    radioMinKm?: number | null;
    radioMaxKm?: number | null;
    costoEnvio?: number | null;
    pedidoMinimo?: number;
    envioGratisDesde?: number | null;
    tiempoEstimadoMin?: number;
    activa?: boolean;
  }) {
    const res = await this.api.manageDeliveryZone(params);
    if (!res.error && res.data?.status === 'success') {
      const zonesRes = await this.api.listDeliveryZones();
      if (!zonesRes.error) this.deliveryZones.set(zonesRes.data);
    }
    return res;
  }

  async createOrToggleCoupon(params: {
    accion: 'crear' | 'toggle';
    cuponId?: number | null;
    codigo?: string | null;
    nombre?: string | null;
    descripcion?: string | null;
    tipoDescuento?: CouponDiscountType | null;
    valor?: number | null;
    descuentoMaximo?: number | null;
    montoMinimoCompra?: number;
    tipoServicioId?: number | null;
    usosMaximosGlobales?: number | null;
    usosMaximosPorCliente?: number;
    soloPrimeraCompra?: boolean;
    validoHasta?: string | null;
    activo?: boolean;
  }) {
    const res = await this.api.manageCoupon(params);
    if (!res.error && res.data?.status === 'success') {
      const listRes = await this.api.listCoupons();
      if (!listRes.error) this.coupons.set(listRes.data);
    }
    return res;
  }

  async configureLoyalty(params: {
    nombre: string;
    puntosPorUnidadMonetaria: number;
    minimoCompraParaAcumular: number;
    valorMonetarioPorPunto: number;
    activo: boolean;
  }) {
    const res = await this.api.configureLoyaltyProgram(params);
    if (!res.error && res.data?.status === 'success' && res.data.programa) {
      this.loyaltyProgram.set(res.data.programa);
    }
    return res;
  }

  async createOrToggleReward(params: {
    accion: 'crear' | 'toggle';
    recompensaId?: number | null;
    nombre?: string | null;
    descripcion?: string | null;
    puntosRequeridos?: number | null;
    tipoBeneficio?: LoyaltyBenefitType | null;
    valorBeneficio?: number | null;
    stockDisponible?: number | null;
    activo?: boolean;
  }) {
    const res = await this.api.manageLoyaltyReward(params);
    if (!res.error && res.data?.status === 'success') {
      const listRes = await this.api.listLoyaltyRewards();
      if (!listRes.error) this.loyaltyRewards.set(listRes.data);
    }
    return res;
  }

  async redeemReward(recompensaId: number, clienteId: number | null) {
    const res = await this.api.redeemLoyaltyReward(recompensaId);
    if (!res.error && res.data?.status === 'success' && clienteId) {
      await this.loadCustomerGrowthData(clienteId);
    }
    return res;
  }

  async saveAddress(payload: {
    cliente_id: number;
    etiqueta: string;
    direccion_texto: string;
    referencias?: string | null;
    latitud?: number | null;
    longitud?: number | null;
    es_principal?: boolean;
  }) {
    const res = await this.api.saveCustomerAddress(payload);
    if (!res.error) {
      const addrRes = await this.api.listCustomerAddresses(payload.cliente_id);
      if (!addrRes.error) this.customerAddresses.set(addrRes.data);
    }
    return res;
  }

  async setPrincipalAddress(addressId: number, clienteId: number) {
    const res = await this.api.setPrincipalCustomerAddress(addressId);
    if (!res.error) {
      const addrRes = await this.api.listCustomerAddresses(clienteId);
      if (!addrRes.error) this.customerAddresses.set(addrRes.data);
    }
    return res;
  }

  async deleteAddress(addressId: number, clienteId: number) {
    const res = await this.api.deleteCustomerAddress(addressId);
    if (!res.error) {
      this.customerAddresses.update((list) => list.filter((a) => a.id !== addressId));
    }
    return res;
  }

  async assignCourier(orderId: number, repartidorId: string, includeCourierList: boolean) {
    const res = await this.api.assignCourier(orderId, repartidorId);
    if (!res.error && res.data?.status === 'success') {
      await this.loadDeliveryBoard(includeCourierList);
    }
    return res;
  }

  async updateDeliveryState(
    orderId: number,
    estado: 'en_camino' | 'entregado' | 'fallido',
    motivoFallo: string | null,
    includeCourierList: boolean
  ) {
    const res = await this.api.updateDeliveryState(orderId, estado, motivoFallo);
    if (!res.error && res.data?.status === 'success') {
      await this.loadDeliveryBoard(includeCourierList);
    }
    return res;
  }

  async reportCourierGps(orderId: number | null): Promise<{ ok: boolean; message: string }> {
    if (!isPlatformBrowser(this.platformId) || typeof navigator === 'undefined' || !navigator.geolocation) {
      return { ok: false, message: 'Geolocalización no disponible en este dispositivo.' };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const { data, error } = await this.api.reportCourierLocation({
            latitud: pos.coords.latitude,
            longitud: pos.coords.longitude,
            orderId,
            precision: pos.coords.accuracy ?? null,
            velocidad: pos.coords.speed ?? null,
          });
          if (error || data?.status !== 'success') {
            resolve({ ok: false, message: data?.message ?? 'No se pudo registrar tu ubicación.' });
          } else {
            resolve({ ok: true, message: 'Ubicación GPS actualizada.' });
          }
        },
        () => resolve({ ok: false, message: 'Permiso de ubicación denegado o sin señal GPS.' }),
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
  }

  async submitReview(params: {
    orderId: number;
    puntuacionGeneral: number;
    puntuacionComida?: number | null;
    puntuacionServicio?: number | null;
    puntuacionEntrega?: number | null;
    comentario?: string | null;
  }) {
    const res = await this.api.submitOrderReview(params);
    if (!res.error && res.data?.status === 'success') {
      const reviewsRes = await this.api.listReviews(false);
      if (!reviewsRes.error) this.reviews.set(reviewsRes.data);
    }
    return res;
  }

  async replyReview(calificacionId: number, respuesta: string | null, visiblePublico: boolean | null) {
    const res = await this.api.replyOrderReview(calificacionId, respuesta, visiblePublico);
    if (!res.error && res.data?.status === 'success' && res.data.calificacion) {
      this.reviews.update((list) =>
        list.map((r) => (r.id === calificacionId ? { ...r, ...res.data.calificacion } : r))
      );
    }
    return res;
  }
}
