import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { GrowthService } from '@core/services/growth.service';
import { ToastService } from '@core/services/toast.service';
import { ConfirmService } from '@core/services/confirm.service';
import type { CouponDiscountType, DeliveryQuote, LoyaltyBenefitType } from '@core/models/growth.model';
import {
  formatDeliveryFeeMessage,
  type DeliveryCoverageMode,
} from '@core/utils/delivery-fee.utils';
import {
  formatClabeBlocks,
  isValidMexicanClabe,
  stripClabeSpaces,
} from '@core/utils/clabe.utils';
import {
  SCHEDULE_DAY_KEYS_ISO,
  SCHEDULE_DAY_LABELS_ES,
  evaluateStoreSchedule,
} from '@core/utils/store-schedule.utils';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { Navbar } from '@shared/components/navbar/navbar';

type MarketingTab = 'zones' | 'coupons' | 'loyalty' | 'reviews';

@Component({
  selector: 'app-marketing-page',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule, CurrencyMxnPipe, DatePipe, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-14">
      <app-navbar />

      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-5">
        <header class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 text-[#FFB300] flex items-center justify-center shrink-0">
              <lucide-icon name="tag" class="w-5 h-5"></lucide-icon>
            </div>
            <div class="min-w-0">
              <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight">Marketing, Domicilio y Lealtad</h1>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Configura zonas de cobertura Haversine, cupones promocionales, club de puntos y reseñas.
              </p>
            </div>
          </div>

          <button
            type="button"
            (click)="reload()"
            [disabled]="growth.loading()"
            class="ops-btn-secondary px-3.5 text-xs self-start sm:self-auto"
          >
            <lucide-icon name="refresh-cw" class="w-4 h-4 text-[#FFB300]" [class.animate-spin]="growth.loading()"></lucide-icon>
            <span>Actualizar</span>
          </button>
        </header>

        @if (growth.schemaPending()) {
          <div class="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-4 flex items-start gap-3 text-xs text-amber-200">
            <lucide-icon name="shield-alert" class="w-5 h-5 text-amber-400 shrink-0 mt-0.5"></lucide-icon>
            <div>
              <p class="font-bold text-amber-300">Migraciones Fase 5 pendientes en el servidor remoto</p>
              <p class="text-amber-200/85 mt-0.5 leading-relaxed">
                Aplica F5-M1..M3 en Supabase para habilitar zonas de entrega, cupones, club de puntos y reseñas.
              </p>
            </div>
          </div>
        }

        <!-- Tabs -->
        <nav class="ops-surface p-1.5 rounded-2xl flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
          <button
            type="button"
            (click)="activeTab.set('zones')"
            class="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            [class]="activeTab() === 'zones' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
          >
            <lucide-icon name="map-pin" class="w-4 h-4"></lucide-icon>
            <span>Zonas y Local</span>
          </button>
          <button
            type="button"
            (click)="activeTab.set('coupons')"
            class="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap ops-tabular"
            [class]="activeTab() === 'coupons' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
          >
            <lucide-icon name="percent" class="w-4 h-4"></lucide-icon>
            <span>Cupones ({{ growth.coupons().length }})</span>
          </button>
          <button
            type="button"
            (click)="activeTab.set('loyalty')"
            class="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            [class]="activeTab() === 'loyalty' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
          >
            <lucide-icon name="award" class="w-4 h-4"></lucide-icon>
            <span>Lealtad</span>
          </button>
          <button
            type="button"
            (click)="activeTab.set('reviews')"
            class="min-h-[44px] flex-1 sm:flex-initial px-4 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap ops-tabular"
            [class]="activeTab() === 'reviews' ? 'bg-[#FFB300] text-[#09090B]' : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
          >
            <lucide-icon name="star" class="w-4 h-4"></lucide-icon>
            <span>Reseñas ({{ growth.reviews().length }})</span>
          </button>
        </nav>

        <!-- TAB 1: ZONAS Y LOCAL -->
        @if (activeTab() === 'zones') {
          <div class="space-y-5">
            <!-- Cobertura y costo de domicilio (por zonas vs tarifa fija sin límite) -->
            <section class="ops-surface ops-section-accent rounded-2xl p-4 sm:p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h2 class="text-base font-bold text-white flex items-center gap-2">
                    <lucide-icon name="truck" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
                    <span>Cobertura y costo de domicilio</span>
                  </h2>
                  <p class="text-xs text-zinc-400 mt-0.5">
                    Elige si cobras por zonas de distancia o una tarifa fija sin límite de cobertura.
                  </p>
                </div>
                <span
                  class="self-start sm:self-center px-2.5 py-1 rounded-full text-[11px] font-bold border"
                  [class]="cfgModo() === 'sin_limite_tarifa_fija'
                    ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                    : 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'"
                >
                  {{ cfgModo() === 'sin_limite_tarifa_fija' ? 'Tarifa fija sin límite' : 'Por zonas (límite distancia)' }}
                </span>
              </div>

              <div role="radiogroup" aria-label="Modo de cobertura de domicilio" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="cfgModo() === 'por_zonas'"
                  (click)="cfgModo.set('por_zonas')"
                  class="min-h-[60px] p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 cursor-pointer"
                  [class]="cfgModo() === 'por_zonas'
                    ? 'border-[#FFB300] bg-amber-500/12 text-white'
                    : 'border-white/12 bg-[#0B0B0D] text-zinc-300 hover:border-white/25'"
                >
                  <lucide-icon name="map-pin" class="w-5 h-5 text-[#FFB300] shrink-0 mt-0.5"></lucide-icon>
                  <div class="min-w-0">
                    <p class="text-sm font-bold leading-snug">Por zonas con límite de distancia</p>
                    <p class="text-xs text-zinc-400 mt-0.5">Cotiza por radio/polígono desde tu local.</p>
                  </div>
                </button>

                <button
                  type="button"
                  role="radio"
                  [attr.aria-checked]="cfgModo() === 'sin_limite_tarifa_fija'"
                  (click)="cfgModo.set('sin_limite_tarifa_fija')"
                  class="min-h-[60px] p-3.5 rounded-xl border text-left transition-colors flex items-start gap-3 cursor-pointer"
                  [class]="cfgModo() === 'sin_limite_tarifa_fija'
                    ? 'border-[#FFB300] bg-amber-500/12 text-white'
                    : 'border-white/12 bg-[#0B0B0D] text-zinc-300 hover:border-white/25'"
                >
                  <lucide-icon name="globe" class="w-5 h-5 text-[#FFB300] shrink-0 mt-0.5"></lucide-icon>
                  <div class="min-w-0">
                    <p class="text-sm font-bold leading-snug">Sin límite de distancia (tarifa fija)</p>
                    <p class="text-xs text-zinc-400 mt-0.5">Acepta pedidos de cualquier ubicación con tarifa única.</p>
                  </div>
                </button>
              </div>

              @if (cfgModo() === 'sin_limite_tarifa_fija') {
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                  <label class="text-xs space-y-1 block">
                    <span class="text-[11px] font-bold text-zinc-300 uppercase tracking-wider block">Costo de domicilio ($)</span>
                    <input type="number" inputmode="decimal" min="0" max="9999" step="0.01"
                      [ngModel]="cfgTarifaFija()" (ngModelChange)="cfgTarifaFija.set($event)"
                      placeholder="Ej. 10.00"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </label>

                  <label class="text-xs space-y-1 block">
                    <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Pedido mínimo ($ opc.)</span>
                    <input type="number" inputmode="decimal" min="0" step="0.01"
                      [ngModel]="cfgMinFijo()" (ngModelChange)="cfgMinFijo.set($event)"
                      placeholder="Sin mínimo"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </label>

                  <label class="text-xs space-y-1 block">
                    <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Envío gratis desde ($ opc.)</span>
                    <input type="number" inputmode="decimal" min="0" step="0.01"
                      [ngModel]="cfgGratisDesde()" (ngModelChange)="cfgGratisDesde.set($event)"
                      placeholder="Ej. 450"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </label>

                  <label class="text-xs space-y-1 block">
                    <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Avisar si supera (km opc.)</span>
                    <input type="number" inputmode="decimal" min="0.5" step="0.5"
                      [ngModel]="cfgAvisoKm()" (ngModelChange)="cfgAvisoKm.set($event)"
                      placeholder="Ej. 8"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </label>
                </div>
              }

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-white/10">
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Domicilio mín. (min)</span>
                  <input type="number" inputmode="numeric" min="5" max="240" step="1"
                    [ngModel]="cfgDomMin()" (ngModelChange)="cfgDomMin.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </label>
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Domicilio máx. (min)</span>
                  <input type="number" inputmode="numeric" min="5" max="300" step="1"
                    [ngModel]="cfgDomMax()" (ngModelChange)="cfgDomMax.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </label>
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Para llevar (min)</span>
                  <input type="number" inputmode="numeric" min="5" max="180" step="1"
                    [ngModel]="cfgLlevarMin()" (ngModelChange)="cfgLlevarMin.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </label>
              </div>

              <label class="text-xs space-y-1 block">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Nota para el cliente (opcional)</span>
                  <span class="text-[11px] text-zinc-400 ops-tabular">{{ (cfgNota() || '').length }}/160</span>
                </div>
                <input type="text" maxlength="160"
                  [ngModel]="cfgNota()" (ngModelChange)="cfgNota.set($event)"
                  placeholder="Ej. En horas pico el tiempo puede aumentar unos minutos."
                  class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
              </label>

              <div class="rounded-xl bg-[#0B0B0D] border border-white/10 p-3.5 space-y-1">
                <p class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Vista previa del mensaje al cliente</p>
                <p class="text-xs text-zinc-100 leading-relaxed">{{ deliveryPreviewMessage() }}</p>
              </div>

              <button
                type="button"
                (click)="requestSaveDeliveryConfig()"
                [disabled]="busy()"
                class="ops-btn-primary px-5 text-xs uppercase tracking-wider"
              >
                <lucide-icon name="save" class="w-4 h-4"></lucide-icon>
                <span>Guardar configuración de domicilio</span>
              </button>
            </section>

            <!-- Horario de atención por día -->
            <section class="ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h2 class="text-base font-bold text-white flex items-center gap-2">
                    <lucide-icon name="clock" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
                    <span>Horario de atención</span>
                  </h2>
                  <p class="text-xs text-zinc-400 mt-0.5">
                    Configura apertura y cierre por día (hora local America/Mexico_City). Soporta cruce de medianoche.
                  </p>
                </div>
                <span
                  class="self-start sm:self-center px-2.5 py-1 rounded-full text-[11px] font-bold border"
                  [class]="schedulePreview().state === 'open'
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-400/35 text-amber-300'"
                >
                  {{ schedulePreview().chipLabel }}
                </span>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                @for (dayKey of scheduleDayKeys; track dayKey) {
                  @let day = scheduleDraft()[dayKey];
                  <div class="rounded-xl bg-[#0B0B0D] border border-white/10 p-3 flex flex-wrap items-center justify-between gap-2">
                    <label class="flex items-center gap-2 min-w-[116px] min-h-[36px] cursor-pointer text-xs font-bold text-white">
                      <input
                        type="checkbox"
                        class="w-4 h-4 accent-[#FFB300]"
                        [ngModel]="day.abierto"
                        (ngModelChange)="updateScheduleDay(dayKey, 'abierto', $event)"
                      />
                      <span>{{ scheduleDayLabels[dayKey] }}</span>
                    </label>

                    @if (day.abierto) {
                      <div class="flex items-center gap-1.5 text-xs">
                        <input
                          type="time"
                          [attr.aria-label]="'Apertura ' + scheduleDayLabels[dayKey]"
                          [ngModel]="day.apertura"
                          (ngModelChange)="updateScheduleDay(dayKey, 'apertura', $event)"
                          class="min-h-[38px] bg-[#131316] border border-white/14 rounded-lg px-2 text-xs text-white ops-tabular"
                        />
                        <span class="text-zinc-500">–</span>
                        <input
                          type="time"
                          [attr.aria-label]="'Cierre ' + scheduleDayLabels[dayKey]"
                          [ngModel]="day.cierre"
                          (ngModelChange)="updateScheduleDay(dayKey, 'cierre', $event)"
                          class="min-h-[38px] bg-[#131316] border border-white/14 rounded-lg px-2 text-xs text-white ops-tabular"
                        />
                        @if (day.apertura > day.cierre) {
                          <span class="text-[10px] font-bold text-sky-300 bg-sky-500/15 border border-sky-400/25 px-1.5 py-0.5 rounded">
                            +1d
                          </span>
                        }
                      </div>
                    } @else {
                      <span class="text-xs font-semibold text-zinc-500">Cerrado</span>
                    }
                  </div>
                }
              </div>

              <button
                type="button"
                (click)="saveSchedule()"
                [disabled]="busy()"
                class="ops-btn-primary px-5 text-xs uppercase tracking-wider"
              >
                <lucide-icon name="save" class="w-4 h-4"></lucide-icon>
                <span>Guardar horario</span>
              </button>
            </section>

            <!-- Pago por transferencia bancaria (SPEI) -->
            <section class="ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <h2 class="text-base font-bold text-white flex items-center gap-2">
                    <lucide-icon name="smartphone" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
                    <span>Pago por transferencia</span>
                  </h2>
                  <p class="text-xs text-zinc-400 mt-0.5">
                    Configura la cuenta SPEI que verán los clientes en el checkout. La lectura y escritura pasan solo por RPC de administrador.
                  </p>
                </div>

                <label class="min-h-[44px] px-3.5 rounded-xl bg-[#0B0B0D] border border-white/14 flex items-center gap-2.5 text-xs font-bold text-white cursor-pointer shrink-0 self-start sm:self-center">
                  <input
                    type="checkbox"
                    class="w-4 h-4 accent-[#FFB300]"
                    [ngModel]="transferActiva()"
                    (ngModelChange)="transferActiva.set($event)"
                  />
                  <span>{{ transferActiva() ? 'Activa' : 'Desactivada' }}</span>
                </label>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-300 uppercase tracking-wider block">Beneficiario</span>
                  <input
                    type="text"
                    maxlength="120"
                    [ngModel]="transferBeneficiario()"
                    (ngModelChange)="transferBeneficiario.set($event)"
                    placeholder="Nombre del titular de la cuenta"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </label>

                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-300 uppercase tracking-wider block">Institución bancaria</span>
                  <input
                    type="text"
                    maxlength="80"
                    [ngModel]="transferInstitucion()"
                    (ngModelChange)="transferInstitucion.set($event)"
                    placeholder="Ej. Banco / Institución SPEI"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </label>

                <label class="text-xs space-y-1 block md:col-span-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold text-zinc-300 uppercase tracking-wider">CLABE interbancaria (18 dígitos)</span>
                    @if (transferClabeDigits().length > 0) {
                      <span
                        class="text-[11px] font-bold"
                        [class]="transferClabeValid() ? 'text-emerald-300' : 'text-red-300'"
                      >
                        {{ transferClabeValid() ? 'CLABE válida' : 'Revisa los 18 dígitos' }}
                      </span>
                    }
                  </div>
                  <input
                    type="text"
                    inputmode="numeric"
                    maxlength="22"
                    [ngModel]="transferClabeFormatted()"
                    (ngModelChange)="onTransferClabeChange($event)"
                    placeholder="0000 0000 0000 0000 00"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border rounded-xl px-3 text-base sm:text-sm font-mono text-white ops-tabular focus:outline-none focus:border-[#FFB300]"
                    [class]="transferClabeDigits().length === 0 || transferClabeValid() ? 'border-white/14' : 'border-red-500/60'"
                  />
                </label>

                <label class="text-xs space-y-1 block md:col-span-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Instrucciones opcionales</span>
                    <span class="text-[11px] text-zinc-400 ops-tabular">{{ (transferInstrucciones() || '').length }}/300</span>
                  </div>
                  <textarea
                    rows="2"
                    maxlength="300"
                    [ngModel]="transferInstrucciones()"
                    (ngModelChange)="transferInstrucciones.set($event)"
                    placeholder="Opcional: indicaciones adicionales para el cliente"
                    class="w-full bg-[#0B0B0D] border border-white/14 rounded-xl px-3 py-2.5 text-base sm:text-xs text-white resize-none focus:outline-none focus:border-[#FFB300]"
                  ></textarea>
                </label>
              </div>

              <!-- Vista previa exacta de lo que verá el cliente -->
              <div class="rounded-xl bg-[#0B0B0D] border border-white/10 p-3.5 space-y-2">
                <p class="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Vista previa para el cliente</p>
                @if (!transferActiva()) {
                  <p class="text-xs text-zinc-400">La opción "Transferencia bancaria" permanecerá oculta en el checkout.</p>
                } @else {
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div>
                      <span class="block text-[10px] uppercase text-zinc-500">Beneficiario</span>
                      <span class="font-semibold text-zinc-100">{{ transferBeneficiario() || '—' }}</span>
                    </div>
                    <div>
                      <span class="block text-[10px] uppercase text-zinc-500">Institución</span>
                      <span class="font-semibold text-zinc-100">{{ transferInstitucion() || '—' }}</span>
                    </div>
                    <div class="sm:col-span-2">
                      <span class="block text-[10px] uppercase text-zinc-500">CLABE</span>
                      <span class="font-mono font-bold text-[#FFB300] ops-tabular">{{ transferClabeFormatted() || '—' }}</span>
                    </div>
                  </div>
                  @if (transferInstrucciones().trim()) {
                    <p class="text-xs text-zinc-300 leading-relaxed">{{ transferInstrucciones().trim() }}</p>
                  }
                  <p class="text-[11px] text-amber-200/90">Tu pago se confirma cuando recibamos tu comprobante.</p>
                }
              </div>

              <button
                type="button"
                (click)="savePaymentConfig()"
                [disabled]="busy()"
                class="ops-btn-primary px-5 text-xs uppercase tracking-wider"
              >
                <lucide-icon name="save" class="w-4 h-4"></lucide-icon>
                <span>Guardar pago por transferencia</span>
              </button>
            </section>

            @if (cfgModo() === 'sin_limite_tarifa_fija') {
              <div class="rounded-2xl bg-amber-500/10 border border-amber-400/30 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
                <div class="flex items-start gap-2.5 text-amber-100">
                  <lucide-icon name="info" class="w-4 h-4 text-[#FFB300] shrink-0 mt-0.5"></lucide-icon>
                  <span>Las zonas de entrega están <strong>pausadas</strong> porque cobras una tarifa fija sin límite. Tus zonas guardadas se conservan si regresas al modo por zonas.</span>
                </div>
                <button
                  type="button"
                  (click)="showPausedZones.set(!showPausedZones())"
                  class="ops-btn-secondary px-3.5 text-xs shrink-0 self-start sm:self-center"
                >
                  {{ showPausedZones() ? 'Ocultar zonas guardadas' : 'Ver zonas guardadas (pausadas)' }}
                </button>
              </div>
            }

            @if (cfgModo() === 'por_zonas' || showPausedZones()) {
            <section class="grid grid-cols-1 lg:grid-cols-3 gap-5" [class.opacity-70]="cfgModo() === 'sin_limite_tarifa_fija'">
            <!-- Coordenadas del local + cotizador -->
            <div class="ops-surface rounded-2xl p-4 sm:p-5 space-y-4 h-fit">
              <div>
                <h2 class="text-sm font-bold text-white flex items-center gap-2">
                  <lucide-icon name="map-pin" class="w-4 h-4 text-[#FFB300]"></lucide-icon>
                  <span>Coordenadas de Sucursal (Origen)</span>
                </h2>
                @if (growth.storeCoordinates()?.coordenadas_actualizadas_en; as updAt) {
                  <p class="text-[11px] text-zinc-400 mt-1 ops-tabular">
                    Última actualización: {{ updAt | date:'dd/MM/yyyy HH:mm' }}
                  </p>
                }
              </div>

              <div class="grid grid-cols-2 gap-3">
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Latitud</span>
                  <input type="number" inputmode="decimal" step="0.000001" [ngModel]="localLat()" (ngModelChange)="localLat.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </label>
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Longitud</span>
                  <input type="number" inputmode="decimal" step="0.000001" [ngModel]="localLng()" (ngModelChange)="localLng.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </label>
              </div>
              <button
                type="button"
                (click)="saveLocalCoords()"
                [disabled]="busy()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Guardar Coordenadas del Local
              </button>

              <div class="pt-3 border-t border-white/10 space-y-2.5">
                <p class="text-xs font-bold text-zinc-200">Simulador rápido de tarifa</p>
                <div class="grid grid-cols-3 gap-2">
                  <div>
                    <label class="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Lat.</label>
                    <input type="number" inputmode="decimal" step="0.0001" [ngModel]="testLat()" (ngModelChange)="testLat.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-lg px-2 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Lng.</label>
                    <input type="number" inputmode="decimal" step="0.0001" [ngModel]="testLng()" (ngModelChange)="testLng.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-lg px-2 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[10px] font-bold text-zinc-400 uppercase block mb-1">Subtotal</label>
                    <input type="number" inputmode="decimal" [ngModel]="testSubtotal()" (ngModelChange)="testSubtotal.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-lg px-2 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                </div>
                <button
                  type="button"
                  (click)="runQuoteTest()"
                  [disabled]="busy()"
                  class="ops-btn-secondary w-full text-xs"
                >
                  Probar cotización
                </button>
                @if (testQuote(); as q) {
                  <div class="text-xs rounded-xl p-3 bg-[#0B0B0D] border border-white/10 text-zinc-200 ops-tabular space-y-1">
                    @if (q.status === 'success') {
                      <div class="flex items-center justify-between gap-2 flex-wrap">
                        <span class="font-bold text-white">{{ q.zona_nombre }} · {{ q.distancia_km }} km</span>
                        @if (q.envio_gratis) {
                          <span class="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold uppercase">
                            Envío gratis
                          </span>
                        }
                      </div>
                      <p class="text-[#FFB300] font-semibold">
                        Envío: {{ q.costo_envio_final | currencyMxn }}
                        @if (q.tiempo_estimado_min) { · ~{{ q.tiempo_estimado_min }} min }
                      </p>
                      @if (q.cumple_pedido_minimo === false && q.faltante_pedido_minimo) {
                        <p class="text-amber-300 text-[11px]">
                          Faltan {{ q.faltante_pedido_minimo | currencyMxn }} para cubrir el pedido mínimo.
                        </p>
                      }
                    } @else {
                      <p class="text-rose-300">{{ q.message }}</p>
                    }
                  </div>
                }
              </div>
            </div>

            <!-- Nueva zona + listado -->
            <div class="lg:col-span-2 space-y-4">
              <div class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3.5">
                <h2 class="text-sm font-bold text-white">Agregar Zona de Entrega</h2>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Nombre *</label>
                    <input type="text" placeholder="Ej. Zona 4" [ngModel]="zoneNombre()" (ngModelChange)="zoneNombre.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Radio mín. (km)</label>
                    <input type="number" inputmode="decimal" step="0.5" [ngModel]="zoneMinKm()" (ngModelChange)="zoneMinKm.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Radio máx. (km)</label>
                    <input type="number" inputmode="decimal" step="0.5" [ngModel]="zoneMaxKm()" (ngModelChange)="zoneMaxKm.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Costo envío ($)</label>
                    <input type="number" inputmode="decimal" [ngModel]="zoneCost()" (ngModelChange)="zoneCost.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Pedido mínimo ($)</label>
                    <input type="number" inputmode="decimal" [ngModel]="zoneMinOrder()" (ngModelChange)="zoneMinOrder.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Gratis desde $ (opc.)</label>
                    <input type="number" inputmode="decimal" placeholder="Sin umbral" [ngModel]="zoneFreeFrom()" (ngModelChange)="zoneFreeFrom.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                </div>
                <button
                  type="button"
                  (click)="createZone()"
                  [disabled]="busy() || zoneNombre().trim().length < 2"
                  class="ops-btn-primary px-5 text-xs uppercase tracking-wider"
                >
                  <lucide-icon name="plus" class="w-4 h-4"></lucide-icon>
                  <span>Crear Zona</span>
                </button>
              </div>

              @if (growth.deliveryZones().length === 0) {
                <div class="ops-surface rounded-2xl p-8 text-center text-xs text-zinc-400">
                  Aún no hay zonas de cobertura registradas.
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (z of growth.deliveryZones(); track z.id) {
                    <div class="ops-surface rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div class="space-y-1 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="px-2 py-0.5 rounded bg-[#0B0B0D] border border-white/10 text-[10px] font-bold text-zinc-400 ops-tabular">
                            #{{ z.orden }}
                          </span>
                          <span class="font-bold text-sm text-white">{{ z.nombre }}</span>
                          <span
                            class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase"
                            [class]="z.activa ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-zinc-800 text-zinc-400'"
                          >
                            {{ z.activa ? 'Activa' : 'Inactiva' }}
                          </span>
                          @if (z.tiempo_estimado_min) {
                            <span class="px-2 py-0.5 rounded-md bg-sky-500/12 border border-sky-500/25 text-sky-300 text-[10px] font-bold ops-tabular">
                              ~{{ z.tiempo_estimado_min }} min
                            </span>
                          }
                        </div>
                        <p class="text-xs text-zinc-300 ops-tabular">
                          {{ z.radio_min_km }} – {{ z.radio_max_km }} km · Envío <strong class="text-[#FFB300]">{{ z.costo_envio | currencyMxn }}</strong> · Mínimo {{ z.pedido_minimo | currencyMxn }}
                          @if (z.envio_gratis_desde) {
                            · Gratis desde {{ z.envio_gratis_desde | currencyMxn }}
                          }
                        </p>
                      </div>

                      <button
                        type="button"
                        (click)="toggleZone(z.id, !z.activa)"
                        [disabled]="busy()"
                        class="ops-btn-secondary px-4 text-xs self-start sm:self-auto shrink-0"
                      >
                        {{ z.activa ? 'Desactivar' : 'Activar' }}
                      </button>
                    </div>
                  }
                </div>
              }
            </div>
          </section>
            }
          </div>
        }

        <!-- TAB 2: CUPONES -->
        @if (activeTab() === 'coupons') {
          <section class="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3 h-fit">
              <h2 class="text-sm font-bold text-white">Nuevo Cupón Promocional</h2>
              <div>
                <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Código *</label>
                <input type="text" placeholder="Ej. PARRILLA15" [ngModel]="couponCode()" (ngModelChange)="couponCode.set($event)"
                  class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white uppercase font-mono" />
              </div>
              <div>
                <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Nombre visible *</label>
                <input type="text" placeholder="Ej. 15% en tu primer pedido" [ngModel]="couponName()" (ngModelChange)="couponName.set($event)"
                  class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white" />
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Tipo</label>
                  <select [ngModel]="couponType()" (ngModelChange)="couponType.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-2.5 text-base sm:text-xs text-white">
                    <option value="porcentaje">% Porcentaje</option>
                    <option value="monto_fijo">$ Monto fijo</option>
                    <option value="envio_gratis">Envío gratis</option>
                  </select>
                </div>
                <div>
                  <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Valor</label>
                  <input type="number" inputmode="decimal" [ngModel]="couponValue()" (ngModelChange)="couponValue.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                </div>
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Compra mín. ($)</label>
                  <input type="number" inputmode="decimal" [ngModel]="couponMinPurchase()" (ngModelChange)="couponMinPurchase.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                </div>
                <div>
                  <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Tope desc. $ (opc.)</label>
                  <input type="number" inputmode="decimal" placeholder="Sin tope" [ngModel]="couponMaxDiscount()" (ngModelChange)="couponMaxDiscount.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                </div>
              </div>
              <label class="min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/10 flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
                <input type="checkbox" class="w-4 h-4 accent-[#FFB300]" [ngModel]="couponFirstOrderOnly()" (ngModelChange)="couponFirstOrderOnly.set($event)" />
                <span>Solo primera compra</span>
              </label>
              <button
                type="button"
                (click)="createCoupon()"
                [disabled]="busy() || couponCode().trim().length < 3 || couponName().trim().length < 2"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Publicar Cupón
              </button>
            </div>

            <div class="lg:col-span-2 space-y-2.5">
              @if (growth.coupons().length === 0) {
                <div class="ops-surface rounded-2xl p-8 text-center text-xs text-zinc-400">
                  No hay cupones promocionales publicados todavía.
                </div>
              } @else {
                @for (c of growth.coupons(); track c.id) {
                  <div class="ops-surface rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div class="space-y-1 min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="px-2.5 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-[#FFB300] text-xs font-mono font-bold">
                          {{ c.codigo }}
                        </span>
                        <span class="text-sm font-bold text-white">{{ c.nombre }}</span>
                        <span
                          class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase"
                          [class]="c.activo ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-zinc-800 text-zinc-400'"
                        >
                          {{ c.activo ? 'Activo' : 'Pausado' }}
                        </span>
                        @if (c.solo_primera_compra) {
                          <span class="px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30 text-purple-300 text-[10px] font-bold uppercase">
                            Solo 1ª compra
                          </span>
                        }
                      </div>
                      @if (c.descripcion) {
                        <p class="text-xs text-zinc-300">{{ c.descripcion }}</p>
                      }
                      <p class="text-xs text-zinc-400 ops-tabular">
                        {{ c.tipo_descuento === 'porcentaje' ? (c.valor + '%') : c.tipo_descuento === 'envio_gratis' ? 'Envío gratis' : (c.valor | currencyMxn) }}
                        · Mínimo {{ c.monto_minimo_compra | currencyMxn }}
                        @if (c.descuento_maximo) { · Tope {{ c.descuento_maximo | currencyMxn }} }
                        · Usos: {{ c.usos_actuales }}{{ c.usos_maximos_globales ? '/' + c.usos_maximos_globales : '' }}
                        @if (c.usos_maximos_por_cliente) { · Máx {{ c.usos_maximos_por_cliente }}/cliente }
                      </p>
                      @if (c.valido_desde || c.valido_hasta) {
                        <p class="text-[11px] text-zinc-400 ops-tabular">
                          Vigencia: {{ c.valido_desde | date:'dd/MM/yy' }}
                          @if (c.valido_hasta) { al {{ c.valido_hasta | date:'dd/MM/yy' }} }
                        </p>
                      }
                    </div>
                    <button
                      type="button"
                      (click)="toggleCoupon(c.id, !c.activo)"
                      [disabled]="busy()"
                      class="ops-btn-secondary px-4 text-xs self-start sm:self-auto shrink-0"
                    >
                      {{ c.activo ? 'Pausar' : 'Reactivar' }}
                    </button>
                  </div>
                }
              }
            </div>
          </section>
        }

        <!-- TAB 3: LEALTAD -->
        @if (activeTab() === 'loyalty') {
          <section class="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3.5 h-fit">
              <div>
                <h2 class="text-sm font-bold text-white">Reglas del Programa de Lealtad</h2>
                @if (growth.loyaltyProgram()?.dias_expiracion; as expDays) {
                  <p class="text-[11px] text-zinc-400 mt-0.5 ops-tabular">Expiración configurada: {{ expDays }} días</p>
                }
              </div>

              <div>
                <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Nombre del programa</label>
                <input type="text" placeholder="Ej. Club Nórdikos" [ngModel]="progName()" (ngModelChange)="progName.set($event)"
                  class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white" />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Pts por cada $1</span>
                  <input type="number" inputmode="decimal" step="0.01" [ngModel]="progRate()" (ngModelChange)="progRate.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                </label>
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Compra mín. ($)</span>
                  <input type="number" inputmode="decimal" [ngModel]="progMin()" (ngModelChange)="progMin.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                </label>
                <label class="text-xs space-y-1 block">
                  <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block">Valor punto ($)</span>
                  <input type="number" inputmode="decimal" step="0.1" min="0.01" [ngModel]="progPointValue()" (ngModelChange)="progPointValue.set($event)"
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                </label>
              </div>
              <label class="min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/10 flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
                <input type="checkbox" class="w-4 h-4 accent-[#FFB300]" [ngModel]="progActive()" (ngModelChange)="progActive.set($event)" />
                <span>Programa activo</span>
              </label>
              <button
                type="button"
                (click)="saveLoyaltyConfig()"
                [disabled]="busy()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Guardar Reglas de Lealtad
              </button>
            </div>

            <div class="space-y-4">
              <div class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3">
                <h2 class="text-sm font-bold text-white">Nueva Recompensa Canjeable</h2>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div class="sm:col-span-2">
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Nombre *</label>
                    <input type="text" placeholder="Ej. Cupón $50 en consumo" [ngModel]="rewardName()" (ngModelChange)="rewardName.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Puntos requeridos</label>
                    <input type="number" inputmode="numeric" [ngModel]="rewardPoints()" (ngModelChange)="rewardPoints.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Tipo de beneficio</label>
                    <select [ngModel]="rewardType()" (ngModelChange)="rewardType.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-2.5 text-base sm:text-xs text-white">
                      <option value="descuento_fijo">$ Descuento fijo</option>
                      <option value="porcentaje">% Porcentaje</option>
                      <option value="envio_gratis">Envío gratis</option>
                    </select>
                  </div>
                  <div>
                    <label class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Valor beneficio</label>
                    <input type="number" inputmode="decimal" [ngModel]="rewardValue()" (ngModelChange)="rewardValue.set($event)"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                  <div class="flex items-end">
                    <button
                      type="button"
                      (click)="createReward()"
                      [disabled]="busy() || rewardName().trim().length < 2"
                      class="ops-btn-primary w-full text-xs uppercase tracking-wider"
                    >
                      Agregar Recompensa
                    </button>
                  </div>
                </div>
              </div>

              @if (growth.loyaltyRewards().length === 0) {
                <div class="ops-surface rounded-2xl p-8 text-center text-xs text-zinc-400">
                  No hay recompensas canjeables configuradas aún.
                </div>
              } @else {
                <div class="space-y-2.5">
                  @for (rw of growth.loyaltyRewards(); track rw.id) {
                    <div class="ops-surface rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div class="space-y-1 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <p class="text-sm font-bold text-white">{{ rw.nombre }}</p>
                          <span
                            class="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase"
                            [class]="rw.activo ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30' : 'bg-zinc-800 text-zinc-400'"
                          >
                            {{ rw.activo ? 'Activa' : 'Inactiva' }}
                          </span>
                        </div>
                        @if (rw.descripcion) {
                          <p class="text-xs text-zinc-300">{{ rw.descripcion }}</p>
                        }
                        <p class="text-xs text-zinc-400 ops-tabular">
                          <strong class="text-[#FFB300]">{{ rw.puntos_requeridos }} pts</strong> · {{ rw.tipo_beneficio }} ({{ rw.valor_beneficio }})
                          · Stock: {{ rw.stock_disponible !== null && rw.stock_disponible !== undefined ? rw.stock_disponible : 'Ilimitado' }}
                        </p>
                      </div>
                      <button
                        type="button"
                        (click)="toggleReward(rw.id, !rw.activo)"
                        [disabled]="busy()"
                        class="ops-btn-secondary px-4 text-xs self-start sm:self-auto shrink-0"
                      >
                        {{ rw.activo ? 'Desactivar' : 'Activar' }}
                      </button>
                    </div>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- TAB 4: RESEÑAS -->
        @if (activeTab() === 'reviews') {
          <section class="space-y-4">
            <div class="ops-surface rounded-2xl p-4 flex items-center justify-between gap-3">
              <span class="text-xs font-bold uppercase tracking-wider text-zinc-300">Calificación promedio general</span>
              <span class="text-lg font-bold text-[#FFB300] ops-tabular">
                {{ growth.averageReviewScore() !== null ? (growth.averageReviewScore() + ' / 5 ★') : 'Sin reseñas aún' }}
              </span>
            </div>

            @if (growth.reviews().length === 0) {
              <div class="ops-surface rounded-2xl p-10 text-center text-xs text-zinc-400">
                Aún no hay reseñas de clientes para mostrar.
              </div>
            } @else {
              @for (rv of growth.reviews(); track rv.id) {
                <article class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3">
                  <div class="flex items-start justify-between gap-3">
                    <div class="min-w-0">
                      <p class="text-sm font-bold text-white ops-tabular">
                        {{ rv.cliente?.nombre || 'Cliente verificado' }} · Orden #{{ rv.order_id }}
                      </p>
                      <p class="text-xs text-[#FFB300] font-bold mt-0.5 ops-tabular">
                        {{ '★'.repeat(rv.puntuacion_general) }} ({{ rv.puntuacion_general }}/5)
                        <span class="text-zinc-400 font-normal ml-2">{{ rv.created_at | date:'dd/MM/yyyy HH:mm' }}</span>
                      </p>
                      @if (rv.puntuacion_comida !== null || rv.puntuacion_servicio !== null || rv.puntuacion_entrega !== null) {
                        <div class="flex flex-wrap gap-1.5 mt-2 text-[11px] ops-tabular">
                          @if (rv.puntuacion_comida !== null) {
                            <span class="px-2 py-0.5 rounded bg-[#0B0B0D] border border-white/10 text-zinc-200">
                              Comida: {{ rv.puntuacion_comida }}/5
                            </span>
                          }
                          @if (rv.puntuacion_servicio !== null) {
                            <span class="px-2 py-0.5 rounded bg-[#0B0B0D] border border-white/10 text-zinc-200">
                              Servicio: {{ rv.puntuacion_servicio }}/5
                            </span>
                          }
                          @if (rv.puntuacion_entrega !== null) {
                            <span class="px-2 py-0.5 rounded bg-[#0B0B0D] border border-white/10 text-zinc-200">
                              Entrega: {{ rv.puntuacion_entrega }}/5
                            </span>
                          }
                        </div>
                      }
                    </div>
                    <button
                      type="button"
                      (click)="toggleReviewVisibility(rv.id, !rv.visible_publico)"
                      class="ops-btn-secondary px-3 text-xs shrink-0"
                    >
                      {{ rv.visible_publico ? 'Pública' : 'Oculta' }}
                    </button>
                  </div>

                  @if (rv.comentario) {
                    <p class="text-xs text-zinc-200 bg-[#0B0B0D] rounded-xl p-3.5 border border-white/10 leading-relaxed">
                      “{{ rv.comentario }}”
                    </p>
                  }

                  @if (rv.respuesta_gerencia) {
                    <div class="text-xs text-emerald-300 pl-3 border-l-2 border-emerald-500/45 space-y-0.5">
                      <p><strong>Respuesta gerencia:</strong> {{ rv.respuesta_gerencia }}</p>
                      @if (rv.respondido_en) {
                        <p class="text-[11px] text-zinc-400 ops-tabular">Respondida {{ rv.respondido_en | date:'dd/MM/yy HH:mm' }}</p>
                      }
                    </div>
                  } @else {
                    <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        [ngModel]="replyDraftByReview()[rv.id] ?? ''"
                        (ngModelChange)="setReplyDraft(rv.id, $event)"
                        placeholder="Responder reseña al cliente..."
                        class="flex-1 min-h-[44px] bg-[#0B0B0D] border border-white/14 rounded-xl px-3 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                      />
                      <button
                        type="button"
                        (click)="sendReply(rv.id)"
                        [disabled]="busy() || !(replyDraftByReview()[rv.id] ?? '').trim()"
                        class="ops-btn-primary px-4 text-xs"
                      >
                        Responder
                      </button>
                    </div>
                  }
                </article>
              }
            }
          </section>
        }
      </main>
    </div>
  `,
})
export class MarketingPage implements OnInit {
  readonly growth = inject(GrowthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly activeTab = signal<MarketingTab>('zones');
  readonly busy = signal(false);

  // Configuración de cobertura y tarifa fija
  readonly cfgModo = signal<DeliveryCoverageMode>('por_zonas');
  readonly cfgTarifaFija = signal<number>(10);
  readonly cfgMinFijo = signal<number | null>(null);
  readonly cfgGratisDesde = signal<number | null>(null);
  readonly cfgNota = signal<string>('');
  readonly cfgAvisoKm = signal<number | null>(null);
  readonly cfgDomMin = signal<number>(25);
  readonly cfgDomMax = signal<number>(45);
  readonly cfgLlevarMin = signal<number>(25);
  readonly showPausedZones = signal(false);

  // Pago por transferencia (lectura/escritura por RPC admin)
  readonly transferActiva = signal<boolean>(false);
  readonly transferBeneficiario = signal<string>('');
  readonly transferClabe = signal<string>('');
  readonly transferInstitucion = signal<string>('');
  readonly transferInstrucciones = signal<string>('');
  readonly transferClabeDigits = computed(() => stripClabeSpaces(this.transferClabe()));
  readonly transferClabeFormatted = computed(() => formatClabeBlocks(this.transferClabe()));
  readonly transferClabeValid = computed(() => isValidMexicanClabe(this.transferClabe()));

  // Horario de atención editable
  readonly scheduleDayKeys = SCHEDULE_DAY_KEYS_ISO;
  readonly scheduleDayLabels = SCHEDULE_DAY_LABELS_ES;
  readonly scheduleDraft = signal<Record<string, { abierto: boolean; apertura: string; cierre: string }>>({
    mon: { abierto: true, apertura: '19:00', cierre: '23:00' },
    tue: { abierto: true, apertura: '19:00', cierre: '23:00' },
    wed: { abierto: true, apertura: '19:00', cierre: '23:00' },
    thu: { abierto: true, apertura: '19:00', cierre: '23:00' },
    fri: { abierto: true, apertura: '19:00', cierre: '23:00' },
    sat: { abierto: true, apertura: '19:00', cierre: '23:00' },
    sun: { abierto: true, apertura: '19:00', cierre: '23:00' },
  });

  readonly schedulePreview = computed(() =>
    evaluateStoreSchedule(this.scheduleDraft(), new Date(), 'America/Mexico_City')
  );

  readonly deliveryPreviewMessage = computed(() => {
    const dc = this.growth.deliveryConfig();
    return formatDeliveryFeeMessage({
      modo_cobertura_envio: this.cfgModo(),
      tarifa_envio_fija: this.cfgModo() === 'sin_limite_tarifa_fija' ? Number(this.cfgTarifaFija() ?? 0) : null,
      pedido_minimo_envio_fijo: this.cfgMinFijo(),
      envio_gratis_desde_fijo: this.cfgGratisDesde(),
      nota_envio: this.cfgNota().trim() || null,
      avisar_distancia_mayor_km: this.cfgAvisoKm(),
      tarifa_zonas_min: dc?.tarifa_zonas_min ?? null,
      tarifa_zonas_max: dc?.tarifa_zonas_max ?? null,
    });
  });

  // Coordenadas & prueba
  readonly localLat = signal<number>(16.8242389);
  readonly localLng = signal<number>(-96.7835369);
  readonly testLat = signal<number>(16.82378);
  readonly testLng = signal<number>(-96.78355);
  readonly testSubtotal = signal<number>(300);
  readonly testQuote = signal<DeliveryQuote | null>(null);

  // Nueva zona
  readonly zoneNombre = signal('');
  readonly zoneMinKm = signal(0);
  readonly zoneMaxKm = signal(5);
  readonly zoneCost = signal(45);
  readonly zoneMinOrder = signal(180);
  readonly zoneFreeFrom = signal<number | null>(null);

  // Nuevo cupón
  readonly couponCode = signal('');
  readonly couponName = signal('');
  readonly couponType = signal<CouponDiscountType>('porcentaje');
  readonly couponValue = signal(10);
  readonly couponMinPurchase = signal(200);
  readonly couponMaxDiscount = signal<number | null>(null);
  readonly couponFirstOrderOnly = signal(false);

  // Lealtad
  readonly progName = signal('Club Nórdikos');
  readonly progRate = signal(0.1);
  readonly progMin = signal(50);
  readonly progPointValue = signal(1);
  readonly progActive = signal(true);

  readonly rewardName = signal('');
  readonly rewardPoints = signal(50);
  readonly rewardType = signal<LoyaltyBenefitType>('descuento_fijo');
  readonly rewardValue = signal(50);

  // Reseñas
  readonly replyDraftByReview = signal<Record<number, string | undefined>>({});

  constructor() {
    effect(() => {
      const coords = this.growth.storeCoordinates();
      if (coords?.latitud_local !== null && coords?.latitud_local !== undefined) {
        this.localLat.set(coords.latitud_local);
      }
      if (coords?.longitud_local !== null && coords?.longitud_local !== undefined) {
        this.localLng.set(coords.longitud_local);
      }
    });

    effect(() => {
      const dc = this.growth.deliveryConfig();
      if (dc) {
        this.cfgModo.set(dc.modo_cobertura_envio ?? 'por_zonas');
        if (dc.tarifa_envio_fija != null) this.cfgTarifaFija.set(Number(dc.tarifa_envio_fija));
        this.cfgMinFijo.set(dc.pedido_minimo_envio_fijo != null ? Number(dc.pedido_minimo_envio_fijo) : null);
        this.cfgGratisDesde.set(dc.envio_gratis_desde_fijo != null ? Number(dc.envio_gratis_desde_fijo) : null);
        this.cfgNota.set(dc.nota_envio ?? '');
        this.cfgAvisoKm.set(dc.avisar_distancia_mayor_km != null ? Number(dc.avisar_distancia_mayor_km) : null);
        if (dc.tiempo_domicilio_min != null) this.cfgDomMin.set(Number(dc.tiempo_domicilio_min));
        if (dc.tiempo_domicilio_max != null) this.cfgDomMax.set(Number(dc.tiempo_domicilio_max));
        if (dc.tiempo_estimado_llevar_min != null) this.cfgLlevarMin.set(Number(dc.tiempo_estimado_llevar_min));
        if (dc.horarios_json && typeof dc.horarios_json === 'object') {
          const next: Record<string, { abierto: boolean; apertura: string; cierre: string }> = {};
          for (const key of this.scheduleDayKeys) {
            const entry = dc.horarios_json[key];
            next[key] = {
              abierto: entry?.abierto !== false,
              apertura: (entry?.apertura || entry?.open || '19:00').trim(),
              cierre: (entry?.cierre || entry?.close || '23:00').trim(),
            };
          }
          this.scheduleDraft.set(next);
        }
      }
    });

    effect(() => {
      const pay = this.growth.paymentConfig();
      if (pay) {
        this.transferActiva.set(Boolean(pay.transferencia_activa));
        this.transferBeneficiario.set(pay.transferencia_beneficiario ?? '');
        this.transferClabe.set(stripClabeSpaces(pay.transferencia_clabe ?? ''));
        this.transferInstitucion.set(pay.transferencia_institucion ?? '');
        this.transferInstrucciones.set(pay.transferencia_instrucciones ?? '');
      }
    });

    effect(() => {
      const prog = this.growth.loyaltyProgram();
      if (prog) {
        this.progName.set(prog.nombre);
        this.progRate.set(prog.puntos_por_unidad_monetaria);
        this.progMin.set(prog.minimo_compra_para_acumular);
        this.progPointValue.set(prog.valor_monetario_por_punto || 1);
        this.progActive.set(prog.activo);
      }
    });
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      void this.reload();
    }
  }

  async reload(): Promise<void> {
    await this.growth.loadMarketingOverview();
  }

  requestSaveDeliveryConfig(): void {
    const modo = this.cfgModo();
    const fee = Number(this.cfgTarifaFija() ?? 0);
    if (modo === 'sin_limite_tarifa_fija') {
      if (!Number.isFinite(fee) || fee < 0 || fee > 9999) {
        this.toast.show('La tarifa fija debe estar entre $0 y $9,999.', 'error');
        return;
      }
      this.confirm.open({
        title: '¿Activar tarifa fija sin límite?',
        message: `Aceptarás pedidos a domicilio de cualquier ubicación con una tarifa fija de $${fee.toFixed(2)}. ¿Confirmas?`,
        confirmText: 'Confirmar y guardar',
        cancelText: 'Cancelar',
        isDanger: false,
        onConfirm: () => {
          void this.saveDeliveryConfig();
        },
      });
      return;
    }
    void this.saveDeliveryConfig();
  }

  private async saveDeliveryConfig(): Promise<void> {
    this.busy.set(true);
    try {
      const modo = this.cfgModo();
      const res = await this.growth.saveDeliveryConfig({
        modo,
        tarifaFija: modo === 'sin_limite_tarifa_fija' ? Number(Number(this.cfgTarifaFija() ?? 0).toFixed(2)) : null,
        pedidoMinimoFijo: modo === 'sin_limite_tarifa_fija' && this.cfgMinFijo() != null ? Number(this.cfgMinFijo()) : null,
        envioGratisDesdeFijo: modo === 'sin_limite_tarifa_fija' && this.cfgGratisDesde() != null ? Number(this.cfgGratisDesde()) : null,
        notaEnvio: this.cfgNota().trim() || null,
        avisarDistanciaMayorKm: this.cfgAvisoKm() != null && Number(this.cfgAvisoKm()) > 0 ? Number(this.cfgAvisoKm()) : null,
        tiempoDomicilioMin: Math.round(Number(this.cfgDomMin() || 25)),
        tiempoDomicilioMax: Math.round(Number(this.cfgDomMax() || 45)),
        tiempoEstimadoLlevarMin: Math.round(Number(this.cfgLlevarMin() || 25)),
      });
      if (!res.success) {
        this.toast.show(res.message ?? 'No se pudo guardar la configuración de domicilio.', 'error');
        return;
      }
      this.toast.show('Configuración de domicilio actualizada.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  updateScheduleDay(dayKey: string, field: 'abierto' | 'apertura' | 'cierre', value: boolean | string): void {
    this.scheduleDraft.update((prev) => ({
      ...prev,
      [dayKey]: {
        ...prev[dayKey],
        [field]: value,
      },
    }));
  }

  async saveSchedule(): Promise<void> {
    const draft = this.scheduleDraft();
    for (const key of this.scheduleDayKeys) {
      const d = draft[key];
      if (!d.apertura || !d.cierre) {
        this.toast.show(`Completa apertura y cierre en ${this.scheduleDayLabels[key]}.`, 'error');
        return;
      }
      if (d.abierto && d.apertura === d.cierre) {
        this.toast.show(`Apertura y cierre no pueden ser iguales en ${this.scheduleDayLabels[key]}.`, 'error');
        return;
      }
    }
    this.busy.set(true);
    try {
      const res = await this.growth.saveSchedule(draft, 'America/Mexico_City');
      if (!res.success) {
        this.toast.show(res.message ?? 'No se pudo guardar el horario.', 'error');
        return;
      }
      this.toast.show('Horario de atención actualizado.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  onTransferClabeChange(raw: string): void {
    this.transferClabe.set(stripClabeSpaces(raw));
  }

  async savePaymentConfig(): Promise<void> {
    const active = this.transferActiva();
    const ben = this.transferBeneficiario().trim();
    const inst = this.transferInstitucion().trim();
    const clabe = stripClabeSpaces(this.transferClabe());
    const instr = this.transferInstrucciones().trim() || null;

    if (active || ben || inst || clabe) {
      if (!ben) {
        this.toast.show('Ingresa el nombre del beneficiario.', 'error');
        return;
      }
      if (!inst) {
        this.toast.show('Ingresa la institución bancaria.', 'error');
        return;
      }
      if (!isValidMexicanClabe(clabe)) {
        this.toast.show('La CLABE debe tener 18 dígitos y dígito verificador válido.', 'error');
        return;
      }
    }

    this.busy.set(true);
    try {
      const res = await this.growth.savePaymentConfig({
        transferenciaActiva: active,
        beneficiario: ben || null,
        clabe: clabe || null,
        institucion: inst || null,
        instrucciones: instr,
      });
      if (!res.success) {
        this.toast.show(res.message ?? 'No se pudo guardar la configuración de pago.', 'error');
        return;
      }
      this.toast.show('Configuración de transferencia actualizada.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async saveLocalCoords(): Promise<void> {
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.updateStoreCoordinates(this.localLat(), this.localLng());
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudieron guardar las coordenadas.', 'error');
        return;
      }
      this.toast.show('Coordenadas del local actualizadas.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async runQuoteTest(): Promise<void> {
    this.busy.set(true);
    try {
      const q = await this.growth.quoteDelivery(this.testLat(), this.testLng(), this.testSubtotal());
      this.testQuote.set(q);
    } finally {
      this.busy.set(false);
    }
  }

  async createZone(): Promise<void> {
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.saveZone({
        accion: 'crear',
        nombre: this.zoneNombre().trim(),
        radioMinKm: this.zoneMinKm(),
        radioMaxKm: this.zoneMaxKm(),
        costoEnvio: this.zoneCost(),
        pedidoMinimo: this.zoneMinOrder(),
        envioGratisDesde: this.zoneFreeFrom(),
      });
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo crear la zona.', 'error');
        return;
      }
      this.zoneNombre.set('');
      this.toast.show('Zona de entrega creada.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleZone(zonaId: number, activa: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await this.growth.saveZone({ accion: 'toggle', zonaId, activa });
    } finally {
      this.busy.set(false);
    }
  }

  async createCoupon(): Promise<void> {
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.createOrToggleCoupon({
        accion: 'crear',
        codigo: this.couponCode().trim().toUpperCase(),
        nombre: this.couponName().trim(),
        tipoDescuento: this.couponType(),
        valor: this.couponValue(),
        montoMinimoCompra: this.couponMinPurchase(),
        descuentoMaximo: this.couponMaxDiscount(),
        soloPrimeraCompra: this.couponFirstOrderOnly(),
      });
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo crear el cupón.', 'error');
        return;
      }
      this.couponCode.set('');
      this.couponName.set('');
      this.toast.show('Cupón publicado.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleCoupon(cuponId: number, activo: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await this.growth.createOrToggleCoupon({ accion: 'toggle', cuponId, activo });
    } finally {
      this.busy.set(false);
    }
  }

  async saveLoyaltyConfig(): Promise<void> {
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.configureLoyalty({
        nombre: this.progName(),
        puntosPorUnidadMonetaria: this.progRate(),
        minimoCompraParaAcumular: this.progMin(),
        valorMonetarioPorPunto: this.progPointValue(),
        activo: this.progActive(),
      });
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo actualizar el programa.', 'error');
        return;
      }
      this.toast.show('Programa de lealtad actualizado.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async createReward(): Promise<void> {
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.createOrToggleReward({
        accion: 'crear',
        nombre: this.rewardName().trim(),
        puntosRequeridos: this.rewardPoints(),
        tipoBeneficio: this.rewardType(),
        valorBeneficio: this.rewardValue(),
      });
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo crear la recompensa.', 'error');
        return;
      }
      this.rewardName.set('');
      this.toast.show('Recompensa creada.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleReward(recompensaId: number, activo: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await this.growth.createOrToggleReward({ accion: 'toggle', recompensaId, activo });
    } finally {
      this.busy.set(false);
    }
  }

  setReplyDraft(reviewId: number, text: string): void {
    this.replyDraftByReview.update((prev) => ({ ...prev, [reviewId]: text }));
  }

  async sendReply(reviewId: number): Promise<void> {
    const resp = (this.replyDraftByReview()[reviewId] ?? '').trim();
    if (!resp) return;
    this.busy.set(true);
    try {
      const { data, error } = await this.growth.replyReview(reviewId, resp, null);
      if (error || data?.status !== 'success') {
        this.toast.show(data?.message ?? 'No se pudo publicar la respuesta.', 'error');
        return;
      }
      this.toast.show('Respuesta publicada.', 'success');
    } finally {
      this.busy.set(false);
    }
  }

  async toggleReviewVisibility(reviewId: number, visible: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await this.growth.replyReview(reviewId, null, visible);
    } finally {
      this.busy.set(false);
    }
  }
}
