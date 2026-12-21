import {
  Component,
  ElementRef,
  PLATFORM_ID,
  ViewChild,
  AfterViewInit,
  OnDestroy,
  effect,
  inject,
  input,
  output,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import type { DeliveryZone } from '@core/models/growth.model';

export interface MapPinEvent {
  latitude: number;
  longitude: number;
  source: 'drag' | 'click';
}

export interface ReverseGeocodeResult {
  displayName: string;
  road?: string;
  houseNumber?: string;
  neighbourhood?: string;
}

export const DELIVERY_MAP_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

@Component({
  selector: 'app-delivery-map-picker',
  standalone: true,
  imports: [CommonModule, LucideAngularModule],
  template: `
    <div class="space-y-2">
      <div class="flex items-start justify-between gap-2 text-xs text-[#d1c4b4]">
        <div class="space-y-0.5 min-w-0">
          <span class="font-medium flex items-center gap-1.5 text-[#f7f0e6]">
            <lucide-icon name="map-pin" class="w-4 h-4 text-[#ffb300] shrink-0" [strokeWidth]="2"></lucide-icon>
            <span>{{ hasUserPin() ? 'Arrastra el pin para ajustar' : 'Toca el mapa para marcar dónde entregamos' }}</span>
          </span>
          <p class="text-[11px] text-[#a99b8b] pl-5.5">Acércate para mayor precisión</p>
        </div>
        @if (reverseGeocoding()) {
          <span class="inline-flex items-center gap-1 text-[#ffb300] shrink-0">
            <lucide-icon name="loader" class="w-3.5 h-3.5 animate-spin"></lucide-icon>
            <span>Buscando</span>
          </span>
        }
      </div>

      <div class="relative w-full rounded-2xl overflow-hidden border border-[#ffe8cc]/22 bg-[#120e0b]" style="height: clamp(200px, 32vh, 280px)">
        <div
          #mapContainer
          class="w-full h-full relative z-0"
          style="touch-action: pan-y;"
          aria-label="Mapa interactivo de ubicación de entrega"
        >
          @if (!mapReady()) {
            <div class="w-full h-full flex items-center justify-center gap-2 text-xs text-[#d1c4b4]">
              <lucide-icon name="loader" class="w-4 h-4 animate-spin text-[#ffb300]"></lucide-icon>
              <span>Cargando mapa</span>
            </div>
          }
        </div>

        @if (showTwoFingerHint()) {
          <div class="absolute inset-0 z-[450] bg-black/55 flex items-center justify-center pointer-events-none px-4 text-center">
            <span class="px-3.5 py-2 rounded-xl bg-[#14100c]/95 border border-[#ffb300]/50 text-xs font-semibold text-[#f7f0e6] shadow-lg">
              Usa dos dedos para mover el mapa
            </span>
          </div>
        }

        @if (mapReady()) {
          <button
            type="button"
            (click)="centerOnPinOrStore()"
            class="absolute bottom-7 right-2.5 z-[400] w-11 h-11 rounded-xl bg-[#1c1612]/95 border border-[#ffe8cc]/24 text-[#ffb300] hover:bg-[#2e241c] shadow-lg flex items-center justify-center cursor-pointer active:scale-[0.95] transition-[background-color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
            aria-label="Centrar en mi ubicación"
            title="Centrar en mi ubicación"
          >
            <lucide-icon name="crosshair" class="w-5 h-5" [strokeWidth]="2"></lucide-icon>
          </button>
        }
      </div>

      @if (resolvedAddress()) {
        <p class="text-xs text-[#f7f0e6] flex items-start gap-1.5 leading-snug">
          <lucide-icon name="map-pin" class="w-3.5 h-3.5 text-[#a99b8b] shrink-0 mt-0.5" [strokeWidth]="2"></lucide-icon>
          <span>{{ resolvedAddress() }}</span>
        </p>
      }
    </div>
  `
})
export class DeliveryMapPickerComponent implements AfterViewInit, OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  @ViewChild('mapContainer') mapContainer?: ElementRef<HTMLDivElement>;

  localLat = input<number>(16.8242389);
  localLng = input<number>(-96.7835369);
  pinLat = input<number | null>(null);
  pinLng = input<number | null>(null);
  zones = input<DeliveryZone[]>([]);
  showZones = input<boolean>(true);

  pinChanged = output<MapPinEvent>();
  addressResolved = output<ReverseGeocodeResult>();

  readonly mapReady = signal(false);
  readonly hasUserPin = signal(false);
  readonly reverseGeocoding = signal(false);
  readonly resolvedAddress = signal<string | null>(null);
  readonly showTwoFingerHint = signal(false);

  private L: any = null;
  private map: any = null;
  private userMarker: any = null;
  private zoneLayers: any[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private hintTimer: ReturnType<typeof setTimeout> | null = null;
  private abortController: AbortController | null = null;
  private lastGeocodeKey = '';
  private readonly geoCache = new Map<string, ReverseGeocodeResult>();
  private cleanupTouchListeners: (() => void) | null = null;

  constructor() {
    effect(() => {
      const lat = this.pinLat();
      const lng = this.pinLng();
      if (!this.map || !this.L || lat == null || lng == null) return;
      this.placeUserMarker(lat, lng, true);
      this.scheduleReverseGeocode(lat, lng);
    });

    effect(() => {
      const z = this.zones();
      const show = this.showZones();
      if (!this.map || !this.L) return;
      this.renderZones(z, show);
    });
  }

  async ngAfterViewInit(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    const container = this.mapContainer?.nativeElement;
    if (!container) return;

    try {
      const leafletMod = await import('leaflet');
      this.L = (leafletMod as any).default ?? leafletMod;
      const startLat = this.pinLat() ?? this.localLat();
      const startLng = this.pinLng() ?? this.localLng();

      const isTouchDevice =
        typeof window !== 'undefined' &&
        (window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window);

      this.map = this.L.map(container, {
        center: [startLat, startLng],
        zoom: this.pinLat() != null ? 17 : 16,
        zoomControl: true,
        scrollWheelZoom: false,
        dragging: !isTouchDevice,
        tap: false,
      });

      if (isTouchDevice) {
        let singleTouchStartY = 0;
        let onMarker = false;
        const onTouchStart = (e: TouchEvent) => {
          const target = e.target as HTMLElement | null;
          onMarker = Boolean(target?.closest('.leaflet-marker-icon'));
          if (e.touches.length >= 2 || onMarker) {
            this.map?.dragging?.enable();
            this.showTwoFingerHint.set(false);
          } else if (e.touches.length === 1) {
            singleTouchStartY = e.touches[0].clientY;
            this.map?.dragging?.disable();
          }
        };
        const onTouchMove = (e: TouchEvent) => {
          if (e.touches.length === 1 && !onMarker) {
            if (Math.abs(e.touches[0].clientY - singleTouchStartY) > 12) {
              this.showTwoFingerHint.set(true);
              if (this.hintTimer) clearTimeout(this.hintTimer);
              this.hintTimer = setTimeout(() => this.showTwoFingerHint.set(false), 1400);
            }
          }
        };
        const onTouchEnd = (e: TouchEvent) => {
          if (e.touches.length < 2) {
            onMarker = false;
            this.map?.dragging?.disable();
          }
        };
        container.addEventListener('touchstart', onTouchStart, { passive: true });
        container.addEventListener('touchmove', onTouchMove, { passive: true });
        container.addEventListener('touchend', onTouchEnd, { passive: true });
        container.addEventListener('touchcancel', onTouchEnd, { passive: true });
        this.cleanupTouchListeners = () => {
          container.removeEventListener('touchstart', onTouchStart);
          container.removeEventListener('touchmove', onTouchMove);
          container.removeEventListener('touchend', onTouchEnd);
          container.removeEventListener('touchcancel', onTouchEnd);
        };
      }

      this.L.tileLayer(DELIVERY_MAP_TILE_URL, {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
      }).addTo(this.map);

      // Pin fijo NO arrastrable del restaurante (estilo distinto relleno oscuro)
      const storeIcon = this.L.divIcon({
        className: '',
        html: '<div style="width:32px;height:32px;border-radius:9999px;background:#14100c;border:2.5px solid #ffb300;display:flex;align-items:center;justify-content:center;color:#ffb300;font-weight:900;font-size:13px;box-shadow:0 4px 12px rgba(0,0,0,0.75);">N</div>',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
      });
      this.L.marker([this.localLat(), this.localLng()], { icon: storeIcon, draggable: false, interactive: true })
        .addTo(this.map)
        .bindTooltip('Nuestro local', { direction: 'top', offset: [0, -14] })
        .bindPopup('Nuestro local');

      this.renderZones(this.zones(), this.showZones());

      if (this.pinLat() != null && this.pinLng() != null) {
        this.placeUserMarker(this.pinLat()!, this.pinLng()!, false);
        this.map.setView([this.pinLat()!, this.pinLng()!], 17, { animate: false });
        this.scheduleReverseGeocode(this.pinLat()!, this.pinLng()!);
      }

      this.map.on('click', (e: any) => {
        const lat = Number(e.latlng.lat.toFixed(6));
        const lng = Number(e.latlng.lng.toFixed(6));
        const isFirstTap = !this.userMarker;
        this.placeUserMarker(lat, lng, false);
        if (isFirstTap) {
          this.map.setView([lat, lng], 17, { animate: true });
        }
        this.pinChanged.emit({ latitude: lat, longitude: lng, source: 'click' });
        this.scheduleReverseGeocode(lat, lng);
      });

      this.mapReady.set(true);
      setTimeout(() => this.map?.invalidateSize(), 180);
    } catch {
      this.mapReady.set(false);
    }
  }

  ngOnDestroy(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.hintTimer) clearTimeout(this.hintTimer);
    if (this.abortController) this.abortController.abort();
    if (this.cleanupTouchListeners) {
      this.cleanupTouchListeners();
      this.cleanupTouchListeners = null;
    }
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
  }

  private renderZones(zones: DeliveryZone[], show: boolean): void {
    this.zoneLayers.forEach(layer => this.map?.removeLayer(layer));
    this.zoneLayers = [];
    if (!show || !this.L || !this.map) return;

    const colors = ['#10b981', '#ffb300', '#f97316'];
    const ordered = [...zones].sort((a, b) => Number(b.radio_max_km) - Number(a.radio_max_km));

    ordered.forEach((zone, idx) => {
      const color = colors[(ordered.length - 1 - idx) % colors.length];
      if (zone.poligono_geojson && typeof zone.poligono_geojson === 'object') {
        const layer = this.L.geoJSON(zone.poligono_geojson, {
          style: { color, weight: 2, opacity: 0.7, fillColor: color, fillOpacity: 0.08 }
        }).addTo(this.map);
        this.zoneLayers.push(layer);
      } else if (Number(zone.radio_max_km) > 0) {
        const circle = this.L.circle([this.localLat(), this.localLng()], {
          radius: Number(zone.radio_max_km) * 1000,
          color,
          weight: 1.5,
          opacity: 0.65,
          fillColor: color,
          fillOpacity: 0.06,
          interactive: false
        }).addTo(this.map);
        this.zoneLayers.push(circle);
      }
    });
  }

  centerOnPinOrStore(): void {
    if (!this.map) return;
    const lat = this.pinLat();
    const lng = this.pinLng();
    if (lat != null && lng != null) {
      this.map.setView([lat, lng], 17, { animate: true });
    } else {
      this.map.setView([this.localLat(), this.localLng()], 16, { animate: true });
    }
  }

  private placeUserMarker(lat: number, lng: number, pan: boolean): void {
    if (!this.L || !this.map) return;
    this.hasUserPin.set(true);
    if (!this.userMarker) {
      // Pin tipo gota limpio y arrastrable (sin globo que tape el marcador del local)
      const pinIcon = this.L.divIcon({
        className: '',
        html:
          '<div style="display:flex;align-items:center;justify-content:center;cursor:grab;">' +
          '<svg width="30" height="38" viewBox="0 0 30 38" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 5px 8px rgba(0,0,0,0.65));">' +
          '<path d="M15 0C6.716 0 0 6.716 0 15c0 10.5 15 23 15 23s15-12.5 15-23C30 6.716 23.284 0 15 0Z" fill="#ff7a14" stroke="#f7f0e6" stroke-width="2.5"/>' +
          '<circle cx="15" cy="14" r="5" fill="#14100c"/>' +
          '</svg>' +
          '</div>',
        iconSize: [30, 38],
        iconAnchor: [15, 38]
      });
      this.userMarker = this.L.marker([lat, lng], {
        draggable: true,
        icon: pinIcon,
        autoPan: true
      }).addTo(this.map);

      this.userMarker.on('dragend', () => {
        const pos = this.userMarker.getLatLng();
        const nextLat = Number(pos.lat.toFixed(6));
        const nextLng = Number(pos.lng.toFixed(6));
        this.pinChanged.emit({ latitude: nextLat, longitude: nextLng, source: 'drag' });
        this.scheduleReverseGeocode(nextLat, nextLng);
      });
    } else {
      const cur = this.userMarker.getLatLng();
      if (Math.abs(cur.lat - lat) > 0.00001 || Math.abs(cur.lng - lng) > 0.00001) {
        this.userMarker.setLatLng([lat, lng]);
      }
    }

    if (pan) {
      this.map.setView([lat, lng], 17, { animate: true });
    }
  }

  private scheduleReverseGeocode(lat: number, lng: number): void {
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (key === this.lastGeocodeKey) return;
    const cached = this.geoCache.get(key);
    if (cached) {
      this.lastGeocodeKey = key;
      this.resolvedAddress.set(cached.displayName);
      this.addressResolved.emit(cached);
      return;
    }

    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      void this.fetchReverseGeocode(lat, lng, key);
    }, 700);
  }

  private async fetchReverseGeocode(lat: number, lng: number, key: string): Promise<void> {
    if (this.abortController) this.abortController.abort();
    const ctrl = new AbortController();
    this.abortController = ctrl;
    this.reverseGeocoding.set(true);

    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1&accept-language=es-MX`;
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) return;
      const data = await res.json();
      const addr = data?.address || {};
      const road = addr.road || addr.pedestrian || addr.residential || '';
      const houseNumber = addr.house_number || '';
      const neighbourhood = addr.neighbourhood || addr.suburb || addr.quarter || addr.village || '';

      // Si Nominatim solo devuelve localidad/municipio sin calle ni colonia, no mostrarlo como resultado
      if (!road && !neighbourhood) {
        this.resolvedAddress.set(null);
        return;
      }

      const displayName = [
        [road, houseNumber].filter(Boolean).join(' '),
        neighbourhood,
        addr.town || addr.city || addr.municipality || ''
      ]
        .filter(Boolean)
        .join(', ');

      if (displayName) {
        const result: ReverseGeocodeResult = {
          displayName,
          road: road || undefined,
          houseNumber: houseNumber || undefined,
          neighbourhood: neighbourhood || undefined
        };
        this.geoCache.set(key, result);
        this.lastGeocodeKey = key;
        this.resolvedAddress.set(displayName);
        this.addressResolved.emit(result);
      }
    } catch {
      // Fallback silencioso respetando disponibilidad externa
    } finally {
      if (this.abortController === ctrl) {
        this.reverseGeocoding.set(false);
      }
    }
  }
}
