import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  effect,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { GrowthService } from '@core/services/growth.service';
import { ToastService } from '@core/services/toast.service';
import type { CouponDiscountType, DeliveryQuote, LoyaltyBenefitType } from '@core/models/growth.model';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { Navbar } from '@shared/components/navbar/navbar';

type MarketingTab = 'zones' | 'coupons' | 'loyalty' | 'reviews';

@Component({
  selector: 'app-marketing-page',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule, CurrencyMxnPipe, DatePipe, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-zinc-950 text-zinc-100 pb-14">
      <app-navbar />

      <main class="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <header class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div class="flex items-center gap-3">
            <div class="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <lucide-icon name="tag" class="w-5 h-5"></lucide-icon>
            </div>
            <div>
              <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight">Marketing, Delivery y Lealtad</h1>
              <p class="text-xs sm:text-sm text-zinc-400">
                Configura zonas de cobertura Haversine, cupones promocionales, puntos de club y reseñas.
              </p>
            </div>
          </div>

          <button
            type="button"
            (click)="reload()"
            [disabled]="growth.loading()"
            class="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-semibold transition cursor-pointer flex items-center gap-2 self-start sm:self-auto"
          >
            <lucide-icon name="refresh-cw" class="w-4 h-4" [class.animate-spin]="growth.loading()"></lucide-icon>
            <span>Actualizar</span>
          </button>
        </header>

        @if (growth.schemaPending()) {
          <div class="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-4 flex items-start gap-3 text-xs text-amber-200">
            <lucide-icon name="shield-alert" class="w-5 h-5 text-amber-400 shrink-0 mt-0.5"></lucide-icon>
            <div>
              <p class="font-bold text-amber-300">Migraciones Fase 5 pendientes en el servidor remoto</p>
              <p class="text-amber-200/80 mt-0.5">
                Aplica F5-M1..M3 en Supabase para habilitar zonas de entrega, cupones, club de puntos y reseñas.
              </p>
            </div>
          </div>
        }

        <!-- Tabs -->
        <nav class="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-zinc-900 p-1.5 rounded-2xl border border-zinc-800">
          <button
            type="button"
            (click)="activeTab.set('zones')"
            class="py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            [class]="activeTab() === 'zones' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'"
          >
            <lucide-icon name="map-pin" class="w-4 h-4"></lucide-icon>
            <span>Zonas y Local</span>
          </button>
          <button
            type="button"
            (click)="activeTab.set('coupons')"
            class="py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            [class]="activeTab() === 'coupons' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'"
          >
            <lucide-icon name="percent" class="w-4 h-4"></lucide-icon>
            <span>Cupones ({{ growth.coupons().length }})</span>
          </button>
          <button
            type="button"
            (click)="activeTab.set('loyalty')"
            class="py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            [class]="activeTab() === 'loyalty' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'"
          >
            <lucide-icon name="award" class="w-4 h-4"></lucide-icon>
            <span>Lealtad</span>
          </button>
          <button
            type="button"
            (click)="activeTab.set('reviews')"
            class="py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
            [class]="activeTab() === 'reviews' ? 'bg-amber-500 text-zinc-950' : 'text-zinc-400 hover:text-white'"
          >
            <lucide-icon name="star" class="w-4 h-4"></lucide-icon>
            <span>Reseñas ({{ growth.reviews().length }})</span>
          </button>
        </nav>

        <!-- TAB 1: ZONAS Y LOCAL -->
        @if (activeTab() === 'zones') {
          <section class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <!-- Coordenadas del local + cotizador -->
            <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
              <h2 class="text-sm font-bold text-white flex items-center gap-2">
                <lucide-icon name="map-pin" class="w-4 h-4 text-amber-400"></lucide-icon>
                <span>Coordenadas de Sucursal (Origen Haversine)</span>
              </h2>
              <div class="grid grid-cols-2 gap-3">
                <label class="text-xs space-y-1">
                  <span class="text-zinc-400">Latitud</span>
                  <input type="number" step="0.000001" [ngModel]="localLat()" (ngModelChange)="localLat.set($event)"
                    class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                </label>
                <label class="text-xs space-y-1">
                  <span class="text-zinc-400">Longitud</span>
                  <input type="number" step="0.000001" [ngModel]="localLng()" (ngModelChange)="localLng.set($event)"
                    class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                </label>
              </div>
              <button
                type="button"
                (click)="saveLocalCoords()"
                [disabled]="busy()"
                class="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Guardar Coordenadas del Local
              </button>

              <div class="pt-3 border-t border-zinc-800 space-y-2">
                <p class="text-xs font-semibold text-zinc-300">Simulador rápido de tarifa</p>
                <div class="grid grid-cols-3 gap-2">
                  <input type="number" step="0.0001" placeholder="Lat" [ngModel]="testLat()" (ngModelChange)="testLat.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-white" />
                  <input type="number" step="0.0001" placeholder="Lng" [ngModel]="testLng()" (ngModelChange)="testLng.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-white" />
                  <input type="number" placeholder="Subtotal" [ngModel]="testSubtotal()" (ngModelChange)="testSubtotal.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-white" />
                </div>
                <button
                  type="button"
                  (click)="runQuoteTest()"
                  [disabled]="busy()"
                  class="w-full py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
                >
                  Probar cotización
                </button>
                @if (testQuote(); as q) {
                  <p class="text-xs rounded-lg p-2.5 bg-zinc-950 border border-zinc-800 text-zinc-300">
                    @if (q.status === 'success') {
                      {{ q.zona_nombre }} · {{ q.distancia_km }} km · Envío {{ q.costo_envio_final | currencyMxn }}
                    } @else {
                      {{ q.message }}
                    }
                  </p>
                }
              </div>
            </div>

            <!-- Nueva zona + listado -->
            <div class="lg:col-span-2 space-y-4">
              <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
                <h2 class="text-sm font-bold text-white">Agregar Zona de Entrega</h2>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <input type="text" placeholder="Nombre (ej. Zona 4)" [ngModel]="zoneNombre()" (ngModelChange)="zoneNombre.set($event)"
                    class="col-span-2 sm:col-span-1 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <input type="number" step="0.5" placeholder="Km mín" [ngModel]="zoneMinKm()" (ngModelChange)="zoneMinKm.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <input type="number" step="0.5" placeholder="Km máx" [ngModel]="zoneMaxKm()" (ngModelChange)="zoneMaxKm.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <input type="number" placeholder="Costo envío $" [ngModel]="zoneCost()" (ngModelChange)="zoneCost.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <input type="number" placeholder="Pedido mínimo $" [ngModel]="zoneMinOrder()" (ngModelChange)="zoneMinOrder.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <input type="number" placeholder="Gratis desde $ (opc)" [ngModel]="zoneFreeFrom()" (ngModelChange)="zoneFreeFrom.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                </div>
                <button
                  type="button"
                  (click)="createZone()"
                  [disabled]="busy() || zoneNombre().trim().length < 2"
                  class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <lucide-icon name="plus" class="w-4 h-4"></lucide-icon>
                  <span>Crear Zona</span>
                </button>
              </div>

              <div class="space-y-2.5">
                @for (z of growth.deliveryZones(); track z.id) {
                  <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="font-bold text-sm text-white">{{ z.nombre }}</span>
                        <span
                          class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                          [class]="z.activa ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'"
                        >
                          {{ z.activa ? 'Activa' : 'Inactiva' }}
                        </span>
                      </div>
                      <p class="text-xs text-zinc-400 mt-1">
                        {{ z.radio_min_km }} – {{ z.radio_max_km }} km · Envío {{ z.costo_envio | currencyMxn }} · Mínimo {{ z.pedido_minimo | currencyMxn }}
                        @if (z.envio_gratis_desde) {
                          · Gratis desde {{ z.envio_gratis_desde | currencyMxn }}
                        }
                      </p>
                    </div>

                    <button
                      type="button"
                      (click)="toggleZone(z.id, !z.activa)"
                      [disabled]="busy()"
                      class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer self-start sm:self-auto"
                    >
                      {{ z.activa ? 'Desactivar' : 'Activar' }}
                    </button>
                  </div>
                }
              </div>
            </div>
          </section>
        }

        <!-- TAB 2: CUPONES -->
        @if (activeTab() === 'coupons') {
          <section class="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3 h-fit">
              <h2 class="text-sm font-bold text-white">Nuevo Cupón Promocional</h2>
              <input type="text" placeholder="Código (ej. PARRILLA15)" [ngModel]="couponCode()" (ngModelChange)="couponCode.set($event)"
                class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white uppercase" />
              <input type="text" placeholder="Nombre visible" [ngModel]="couponName()" (ngModelChange)="couponName.set($event)"
                class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
              <div class="grid grid-cols-2 gap-2">
                <select [ngModel]="couponType()" (ngModelChange)="couponType.set($event)"
                  class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white">
                  <option value="porcentaje">% Porcentaje</option>
                  <option value="monto_fijo">$ Monto fijo</option>
                  <option value="envio_gratis">Envío gratis</option>
                </select>
                <input type="number" placeholder="Valor" [ngModel]="couponValue()" (ngModelChange)="couponValue.set($event)"
                  class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
              </div>
              <div class="grid grid-cols-2 gap-2">
                <input type="number" placeholder="Compra mín. $" [ngModel]="couponMinPurchase()" (ngModelChange)="couponMinPurchase.set($event)"
                  class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                <input type="number" placeholder="Tope desc. $ (opc)" [ngModel]="couponMaxDiscount()" (ngModelChange)="couponMaxDiscount.set($event)"
                  class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
              </div>
              <label class="flex items-center gap-2 text-xs text-zinc-300">
                <input type="checkbox" [ngModel]="couponFirstOrderOnly()" (ngModelChange)="couponFirstOrderOnly.set($event)" />
                <span>Solo primera compra</span>
              </label>
              <button
                type="button"
                (click)="createCoupon()"
                [disabled]="busy() || couponCode().trim().length < 3 || couponName().trim().length < 2"
                class="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Publicar Cupón
              </button>
            </div>

            <div class="lg:col-span-2 space-y-2.5">
              @for (c of growth.coupons(); track c.id) {
                <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div class="flex items-center gap-2 flex-wrap">
                      <span class="px-2.5 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-mono font-bold">
                        {{ c.codigo }}
                      </span>
                      <span class="text-sm font-bold text-white">{{ c.nombre }}</span>
                      <span
                        class="px-2 py-0.5 rounded-full text-[10px] font-bold"
                        [class]="c.activo ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'"
                      >
                        {{ c.activo ? 'Activo' : 'Pausado' }}
                      </span>
                    </div>
                    <p class="text-xs text-zinc-400 mt-1">
                      Tipo: {{ c.tipo_descuento }} ({{ c.valor }}) · Mínimo {{ c.monto_minimo_compra | currencyMxn }} · Usos: {{ c.usos_actuales }}{{ c.usos_maximos_globales ? '/' + c.usos_maximos_globales : '' }}
                    </p>
                  </div>
                  <button
                    type="button"
                    (click)="toggleCoupon(c.id, !c.activo)"
                    [disabled]="busy()"
                    class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer self-start sm:self-auto"
                  >
                    {{ c.activo ? 'Pausar' : 'Reactivar' }}
                  </button>
                </div>
              }
            </div>
          </section>
        }

        <!-- TAB 3: LEALTAD -->
        @if (activeTab() === 'loyalty') {
          <section class="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3 h-fit">
              <h2 class="text-sm font-bold text-white">Reglas del Programa de Lealtad</h2>
              <input type="text" placeholder="Nombre del programa" [ngModel]="progName()" (ngModelChange)="progName.set($event)"
                class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
              <div class="grid grid-cols-2 gap-3">
                <label class="text-xs space-y-1">
                  <span class="text-zinc-400">Puntos por cada $1 MXN</span>
                  <input type="number" step="0.01" [ngModel]="progRate()" (ngModelChange)="progRate.set($event)"
                    class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                </label>
                <label class="text-xs space-y-1">
                  <span class="text-zinc-400">Compra mín. acumular ($)</span>
                  <input type="number" [ngModel]="progMin()" (ngModelChange)="progMin.set($event)"
                    class="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                </label>
              </div>
              <label class="flex items-center gap-2 text-xs text-zinc-300">
                <input type="checkbox" [ngModel]="progActive()" (ngModelChange)="progActive.set($event)" />
                <span>Programa activo</span>
              </label>
              <button
                type="button"
                (click)="saveLoyaltyConfig()"
                [disabled]="busy()"
                class="w-full py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
              >
                Guardar Reglas de Lealtad
              </button>
            </div>

            <div class="space-y-4">
              <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
                <h2 class="text-sm font-bold text-white">Nueva Recompensa Canjeable</h2>
                <div class="grid grid-cols-2 gap-2">
                  <input type="text" placeholder="Nombre" [ngModel]="rewardName()" (ngModelChange)="rewardName.set($event)"
                    class="col-span-2 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <input type="number" placeholder="Puntos requeridos" [ngModel]="rewardPoints()" (ngModelChange)="rewardPoints.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <select [ngModel]="rewardType()" (ngModelChange)="rewardType.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white">
                    <option value="descuento_fijo">$ Descuento fijo</option>
                    <option value="porcentaje">% Porcentaje</option>
                    <option value="envio_gratis">Envío gratis</option>
                  </select>
                  <input type="number" placeholder="Valor beneficio" [ngModel]="rewardValue()" (ngModelChange)="rewardValue.set($event)"
                    class="bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white" />
                  <button
                    type="button"
                    (click)="createReward()"
                    [disabled]="busy() || rewardName().trim().length < 2"
                    class="rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
                  >
                    Agregar Recompensa
                  </button>
                </div>
              </div>

              <div class="space-y-2">
                @for (rw of growth.loyaltyRewards(); track rw.id) {
                  <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex items-center justify-between gap-3">
                    <div>
                      <p class="text-sm font-bold text-white">{{ rw.nombre }}</p>
                      <p class="text-xs text-zinc-400">{{ rw.puntos_requeridos }} pts · {{ rw.tipo_beneficio }} ({{ rw.valor_beneficio }})</p>
                    </div>
                    <button
                      type="button"
                      (click)="toggleReward(rw.id, !rw.activo)"
                      class="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer"
                    >
                      {{ rw.activo ? 'Desactivar' : 'Activar' }}
                    </button>
                  </div>
                }
              </div>
            </div>
          </section>
        }

        <!-- TAB 4: RESEÑAS -->
        @if (activeTab() === 'reviews') {
          <section class="space-y-4">
            <div class="rounded-2xl bg-zinc-900 border border-zinc-800 p-4 flex items-center justify-between">
              <span class="text-xs font-semibold text-zinc-400">Calificación promedio general</span>
              <span class="text-lg font-extrabold text-amber-400">
                {{ growth.averageReviewScore() !== null ? (growth.averageReviewScore() + ' / 5 ★') : 'Sin reseñas aún' }}
              </span>
            </div>

            @for (rv of growth.reviews(); track rv.id) {
              <article class="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
                <div class="flex items-start justify-between gap-3">
                  <div>
                    <p class="text-sm font-bold text-white">
                      {{ rv.cliente?.nombre || 'Cliente verificado' }} · Orden #{{ rv.order_id }}
                    </p>
                    <p class="text-xs text-amber-400 font-bold mt-0.5">
                      {{ '★'.repeat(rv.puntuacion_general) }} ({{ rv.puntuacion_general }}/5)
                      <span class="text-zinc-500 font-normal ml-2">{{ rv.created_at | date:'dd/MM/yyyy HH:mm' }}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    (click)="toggleReviewVisibility(rv.id, !rv.visible_publico)"
                    class="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-[11px] font-semibold text-zinc-300 cursor-pointer"
                  >
                    {{ rv.visible_publico ? 'Pública' : 'Oculta' }}
                  </button>
                </div>

                @if (rv.comentario) {
                  <p class="text-xs text-zinc-200 bg-zinc-950/70 rounded-xl p-3 border border-zinc-800/80">
                    “{{ rv.comentario }}”
                  </p>
                }

                @if (rv.respuesta_gerencia) {
                  <p class="text-xs text-emerald-300 pl-3 border-l-2 border-emerald-500/40">
                    Respuesta gerencia: {{ rv.respuesta_gerencia }}
                  </p>
                } @else {
                  <div class="flex items-center gap-2">
                    <input
                      type="text"
                      [ngModel]="replyDraftByReview()[rv.id] ?? ''"
                      (ngModelChange)="setReplyDraft(rv.id, $event)"
                      placeholder="Responder reseña al cliente..."
                      class="flex-1 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="button"
                      (click)="sendReply(rv.id)"
                      [disabled]="busy() || !(replyDraftByReview()[rv.id] ?? '').trim()"
                      class="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-bold cursor-pointer"
                    >
                      Responder
                    </button>
                  </div>
                }
              </article>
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
  private readonly platformId = inject(PLATFORM_ID);

  readonly activeTab = signal<MarketingTab>('zones');
  readonly busy = signal(false);

  // Coordenadas & prueba
  readonly localLat = signal<number>(19.432608);
  readonly localLng = signal<number>(-99.133209);
  readonly testLat = signal<number>(19.445);
  readonly testLng = signal<number>(-99.1332);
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
      const prog = this.growth.loyaltyProgram();
      if (prog) {
        this.progName.set(prog.nombre);
        this.progRate.set(prog.puntos_por_unidad_monetaria);
        this.progMin.set(prog.minimo_compra_para_acumular);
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
        valorMonetarioPorPunto: 1,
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
