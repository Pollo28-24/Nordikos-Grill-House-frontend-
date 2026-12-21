import { Injectable, PLATFORM_ID, computed, inject, signal, OnDestroy } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { SupabaseService } from '@shared/data-access/supabase.service';
import type { DeliveryZone } from '@core/models/growth.model';
import {
  formatCartDeliveryFeeShort,
  formatDeliveryChipLabel,
  formatDeliveryFeeMessage,
  type DeliveryCoverageMode,
  type PublicDeliveryConfig,
} from '@core/utils/delivery-fee.utils';
import {
  evaluateStoreSchedule,
  type DayScheduleEntry,
  type StoreScheduleEvaluation,
  type WeeklySchedule,
} from '@core/utils/store-schedule.utils';

export type DaySchedule = DayScheduleEntry;

export interface PublicPaymentConfig {
  transferencia_activa: boolean;
  transferencia_beneficiario?: string | null;
  transferencia_clabe?: string | null;
  transferencia_institucion?: string | null;
  transferencia_instrucciones?: string | null;
}

export interface StoreOperationalConfig {
  sucursal_id: number;
  pedidos_web_activos: boolean;
  pedidos_qr_activos: boolean;
  mensaje_cierre_qr: string | null;
  latitud_local: number | null;
  longitud_local: number | null;
  telefono: string | null;
  whatsapp: string | null;
  direccion_local: string | null;
  horarios_json: Record<string, DaySchedule> | null;
  tiempo_estimado_llevar_min: number;
  zona_horaria: string;
}

const DAY_KEYS_ISO = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
void DAY_KEYS_ISO;

@Injectable({ providedIn: 'root' })
export class StoreConfigService implements OnDestroy {
  private readonly supabase = inject(SupabaseService).client;
  private readonly platformId = inject(PLATFORM_ID);

  private readonly _config = signal<StoreOperationalConfig | null>(null);
  private readonly _deliveryConfig = signal<PublicDeliveryConfig | null>(null);
  private readonly _paymentConfig = signal<PublicPaymentConfig | null>(null);
  private readonly _zones = signal<DeliveryZone[]>([]);
  private readonly _loaded = signal(false);
  private readonly _loading = signal(false);
  private readonly _isOnline = signal(true);

  readonly config = this._config.asReadonly();
  readonly deliveryConfig = this._deliveryConfig.asReadonly();
  readonly paymentConfig = this._paymentConfig.asReadonly();
  readonly isTransferEnabled = computed(() => this._paymentConfig()?.transferencia_activa === true);
  readonly zones = this._zones.asReadonly();
  readonly loaded = this._loaded.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly isOnline = this._isOnline.asReadonly();

  readonly deliveryMode = computed<DeliveryCoverageMode>(
    () => this._deliveryConfig()?.modo_cobertura_envio ?? 'por_zonas'
  );
  readonly isFixedFeeMode = computed(() => this.deliveryMode() === 'sin_limite_tarifa_fija');
  readonly fixedFee = computed(() => {
    const raw = this._deliveryConfig()?.tarifa_envio_fija;
    return raw != null ? Number(raw) : null;
  });
  readonly fixedMinOrder = computed(() => {
    const raw = this._deliveryConfig()?.pedido_minimo_envio_fijo;
    return raw != null ? Number(raw) : null;
  });
  readonly fixedFreeFrom = computed(() => {
    const raw = this._deliveryConfig()?.envio_gratis_desde_fijo;
    return raw != null ? Number(raw) : null;
  });
  readonly deliveryNote = computed(() => this._deliveryConfig()?.nota_envio?.trim() || null);
  readonly warnDistanceKm = computed(() => {
    const raw = this._deliveryConfig()?.avisar_distancia_mayor_km;
    return raw != null ? Number(raw) : null;
  });

  readonly deliveryMessage = computed(() => formatDeliveryFeeMessage(this._deliveryConfig()));
  readonly cartDeliveryShortMessage = computed(() => formatCartDeliveryFeeShort(this._deliveryConfig()));
  readonly deliveryChipLabel = computed(() => formatDeliveryChipLabel(this._deliveryConfig()));

  readonly isWebOrderingEnabled = computed(() => {
    const cfg = this._config();
    return cfg ? cfg.pedidos_web_activos !== false : true;
  });

  readonly isQrOrderingEnabled = computed(() => {
    const cfg = this._config();
    return cfg ? cfg.pedidos_qr_activos !== false : true;
  });

  readonly phoneDisplay = computed(() => this._config()?.telefono?.trim() || '951 222 4034');
  readonly whatsappNumber = computed(() => {
    const raw = this._config()?.whatsapp?.trim() || '5219512224034';
    return raw.replace(/[^0-9]/g, '') || '5219512224034';
  });
  readonly storeAddress = computed(
    () =>
      this._config()?.direccion_local?.trim() ||
      'C. Zaragoza 26, Barrio de la Soledad, 71265 San Pablo Huixtepec, Oax.'
  );
  readonly pickupEtaMinutes = computed(() => {
    const raw =
      this._deliveryConfig()?.tiempo_estimado_llevar_min ??
      this._config()?.tiempo_estimado_llevar_min ??
      25;
    const min = Number(raw);
    return Number.isFinite(min) && min > 0 ? min : 25;
  });
  readonly pickupEtaLabel = computed(() => `~${this.pickupEtaMinutes()} min`);

  readonly deliveryEtaRange = computed<{ min: number; max: number }>(() => {
    const dc = this._deliveryConfig();
    const fallbackMin = Number(dc?.tiempo_domicilio_min ?? 25);
    const fallbackMax = Number(dc?.tiempo_domicilio_max ?? 45);
    const safeMin = Number.isFinite(fallbackMin) && fallbackMin > 0 ? fallbackMin : 25;
    const safeMax = Number.isFinite(fallbackMax) && fallbackMax >= safeMin ? fallbackMax : Math.max(safeMin, 45);

    if (this.isFixedFeeMode()) {
      return { min: safeMin, max: safeMax };
    }
    const zMin = Number(dc?.tiempo_zonas_min ?? this.deliverySummary().minEta ?? 0);
    const zMax = Number(dc?.tiempo_zonas_max ?? this.deliverySummary().maxEta ?? 0);
    if (Number.isFinite(zMin) && zMin > 0 && Number.isFinite(zMax) && zMax >= zMin) {
      return { min: zMin, max: zMax };
    }
    return { min: safeMin, max: safeMax };
  });

  readonly deliveryEtaLabel = computed(() => {
    const { min, max } = this.deliveryEtaRange();
    return min === max ? `~${min} min` : `~${min}–${max} min`;
  });

  readonly localCoords = computed<{ lat: number; lng: number } | null>(() => {
    const cfg = this._config();
    if (!cfg || cfg.latitud_local == null || cfg.longitud_local == null) return null;
    const lat = Number(cfg.latitud_local);
    const lng = Number(cfg.longitud_local);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  });

  readonly scheduleStatus = computed<StoreScheduleEvaluation>(() => {
    const cfg = this._config();
    const dc = this._deliveryConfig();
    const horarios = (cfg?.horarios_json ?? dc?.horarios_json ?? null) as WeeklySchedule | null;
    const tz = cfg?.zona_horaria || dc?.zona_horaria || 'America/Mexico_City';
    return evaluateStoreSchedule(horarios, new Date(), tz);
  });

  readonly hasConfiguredSchedule = computed(() => this.scheduleStatus().state !== 'unknown');
  readonly isStoreOpen = computed(() => this.scheduleStatus().state !== 'closed');
  readonly scheduleChipLabel = computed(() => this.scheduleStatus().chipLabel);
  readonly nextOpenSentence = computed(() => this.scheduleStatus().nextOpenSentence);

  readonly deliverySummary = computed<{
    hasZones: boolean;
    minCost: number | null;
    minOrder: number | null;
    minEta: number | null;
    maxEta: number | null;
    maxRadiusKm: number | null;
  }>(() => {
    const dc = this._deliveryConfig();
    const active = this._zones().filter(z => z.activa !== false);
    if (dc && dc.zonas_activas_count > 0) {
      return {
        hasZones: true,
        minCost: dc.tarifa_zonas_min != null ? Number(dc.tarifa_zonas_min) : null,
        minOrder: dc.pedido_minimo_zonas_min != null ? Number(dc.pedido_minimo_zonas_min) : null,
        minEta: dc.tiempo_zonas_min != null ? Number(dc.tiempo_zonas_min) : null,
        maxEta: dc.tiempo_zonas_max != null ? Number(dc.tiempo_zonas_max) : null,
        maxRadiusKm: dc.radio_max_km != null ? Number(dc.radio_max_km) : null,
      };
    }
    if (active.length === 0) {
      return { hasZones: false, minCost: null, minOrder: null, minEta: null, maxEta: null, maxRadiusKm: null };
    }
    return {
      hasZones: true,
      minCost: Math.min(...active.map(z => Number(z.costo_envio ?? 0))),
      minOrder: Math.min(...active.map(z => Number(z.pedido_minimo ?? 0))),
      minEta: Math.min(...active.map(z => Number(z.tiempo_estimado_min ?? 30))),
      maxEta: Math.max(...active.map(z => Number(z.tiempo_estimado_min ?? 30))),
      maxRadiusKm: Math.max(...active.map(z => Number(z.radio_max_km ?? 0))),
    };
  });

  private readonly onOnline = () => this._isOnline.set(true);
  private readonly onOffline = () => this._isOnline.set(false);

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this._isOnline.set(navigator.onLine);
      window.addEventListener('online', this.onOnline);
      window.addEventListener('offline', this.onOffline);
    }
  }

  ngOnDestroy(): void {
    if (isPlatformBrowser(this.platformId)) {
      window.removeEventListener('online', this.onOnline);
      window.removeEventListener('offline', this.onOffline);
    }
  }

  async load(force = false): Promise<void> {
    if (this._loading() || (this._loaded() && !force)) return;
    this._loading.set(true);
    try {
      const [cfgRes, delivRes, payRes, zonesRes] = await Promise.all([
        (this.supabase as any)
          .from('configuracion_operativa')
          .select(
            'sucursal_id, pedidos_web_activos, pedidos_qr_activos, mensaje_cierre_qr, latitud_local, longitud_local, telefono, whatsapp, direccion_local, horarios_json, tiempo_estimado_llevar_min, zona_horaria'
          )
          .eq('sucursal_id', 1)
          .maybeSingle(),
        (this.supabase as any).rpc('get_public_delivery_config'),
        (this.supabase as any).rpc('get_public_payment_config'),
        (this.supabase as any)
          .from('zonas_entrega')
          .select(
            'id, sucursal_id, nombre, radio_min_km, radio_max_km, costo_envio, pedido_minimo, envio_gratis_desde, tiempo_estimado_min, poligono_geojson, orden, activa'
          )
          .eq('activa', true)
          .order('radio_min_km', { ascending: true }),
      ]);

      if (!cfgRes.error && cfgRes.data) {
        this._config.set({
          sucursal_id: Number(cfgRes.data.sucursal_id ?? 1),
          pedidos_web_activos: cfgRes.data.pedidos_web_activos !== false,
          pedidos_qr_activos: cfgRes.data.pedidos_qr_activos !== false,
          mensaje_cierre_qr: cfgRes.data.mensaje_cierre_qr ?? null,
          latitud_local: cfgRes.data.latitud_local != null ? Number(cfgRes.data.latitud_local) : null,
          longitud_local: cfgRes.data.longitud_local != null ? Number(cfgRes.data.longitud_local) : null,
          telefono: cfgRes.data.telefono ?? null,
          whatsapp: cfgRes.data.whatsapp ?? null,
          direccion_local: cfgRes.data.direccion_local ?? null,
          horarios_json: cfgRes.data.horarios_json ?? null,
          tiempo_estimado_llevar_min: Number(cfgRes.data.tiempo_estimado_llevar_min ?? 25),
          zona_horaria: cfgRes.data.zona_horaria || 'America/Mexico_City',
        });
      }

      if (!delivRes.error && delivRes.data) {
        this._deliveryConfig.set(delivRes.data as PublicDeliveryConfig);
      }

      if (!payRes.error && payRes.data) {
        this._paymentConfig.set(payRes.data as PublicPaymentConfig);
      }

      if (!zonesRes.error && Array.isArray(zonesRes.data)) {
        this._zones.set(zonesRes.data as DeliveryZone[]);
      }

      this._loaded.set(true);
    } catch {
      // Fail gracefully
    } finally {
      this._loading.set(false);
    }
  }
}
