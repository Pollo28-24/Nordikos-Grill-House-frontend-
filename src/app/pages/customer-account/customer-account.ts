import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import {
  PASSWORD_POLICY_REGEX,
  evaluatePasswordPolicy,
  mapPasswordUpdateError,
  passwordsMatchValidator,
} from '@auth/utils/password-policy';
import {
  CustomerAccountService,
  type CustomerUnifiedOrder,
} from '@core/services/customer-account.service';
import { GrowthService } from '@core/services/growth.service';
import { ToastService } from '@core/services/toast.service';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { getGoogleMapsUrl } from '@core/utils/order-location.utils';
import type { OrderRequestLocation } from '@core/models/order.model';
import {
  TurnstileStatus,
  TurnstileWidgetComponent,
} from '@shared/components/turnstile-widget/turnstile-widget';

type AccountTab = 'orders' | 'addresses' | 'loyalty' | 'profile' | 'security';

@Component({
  selector: 'app-customer-account',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    LucideAngularModule,
    RouterLink,
    CurrencyMxnPipe,
    TurnstileWidgetComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-[#E2D7B7] text-gray-900 pb-16">
      <!-- Header -->
      <header class="sticky top-0 z-40 bg-[#F8F5EE]/95 backdrop-blur-md border-b border-[#D5C7A0]">
        <div class="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <a
              routerLink="/menu"
              class="p-2 -ml-2 rounded-full text-gray-700 hover:text-orange-600 hover:bg-orange-50 transition"
              title="Volver al menú"
            >
              <lucide-icon name="arrow-left" class="w-5 h-5"></lucide-icon>
            </a>
            <img
              src="assets/logo/logo 2 nordicos.jpg"
              alt="Nórdicos Grill House"
              class="w-9 h-9 rounded-full object-cover border border-[#E2D7B7]"
            />
            <div class="min-w-0">
              <h1 class="text-base sm:text-lg font-extrabold tracking-tight text-gray-900 truncate">
                Mi Cuenta
              </h1>
              <p class="text-[11px] text-gray-500 truncate">{{ displayEmail() }}</p>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <a
              routerLink="/menu"
              class="px-3.5 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-bold transition flex items-center gap-1.5"
            >
              <lucide-icon name="utensils" class="w-3.5 h-3.5"></lucide-icon>
              <span>Ver Menú</span>
            </a>
            <button
              type="button"
              (click)="signOut()"
              class="px-3 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
              title="Cerrar sesión"
            >
              <lucide-icon name="log-out" class="w-3.5 h-3.5"></lucide-icon>
              <span class="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>
      </header>

      <main class="max-w-4xl mx-auto px-4 sm:px-6 mt-6 space-y-6">
        <!-- Tarjeta Resumen -->
        <section class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 sm:p-6 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div class="flex items-center gap-3.5">
            <div class="w-12 h-12 rounded-2xl bg-orange-500/15 border border-orange-500/30 text-orange-600 flex items-center justify-center shrink-0">
              <lucide-icon name="user-check" class="w-6 h-6"></lucide-icon>
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="text-lg sm:text-xl font-extrabold text-gray-900">
                  Hola, {{ displayName() }}
                </h2>
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <lucide-icon name="shield-check" class="w-3 h-3"></lucide-icon>
                  Cuenta verificada
                </span>
              </div>
              <p class="text-xs text-gray-600 mt-0.5">
                Tus datos de envío y tu historial de comandas están sincronizados en todos tus dispositivos.
              </p>
            </div>
          </div>

          <div class="flex items-center gap-3 shrink-0">
            <div class="bg-white border border-[#E2D7B7] rounded-2xl px-4 py-2.5 text-center">
              <p class="text-[10px] font-bold uppercase tracking-wider text-gray-400">Pedidos</p>
              <p class="text-lg font-black text-gray-900">{{ accountService.ordersCount() }}</p>
            </div>
            <div class="bg-white border border-[#E2D7B7] rounded-2xl px-4 py-2.5 text-center">
              <p class="text-[10px] font-bold uppercase tracking-wider text-gray-400">Puntos</p>
              <p class="text-lg font-black text-orange-600">{{ puntosDisponibles() }}</p>
            </div>
          </div>
        </section>

        <!-- Navegación Tabs -->
        <nav class="grid grid-cols-2 sm:grid-cols-5 gap-1.5 sm:gap-2 bg-[#F8F5EE] p-1.5 rounded-2xl border border-[#D5C7A0]">
          <button
            type="button"
            (click)="activeTab.set('orders')"
            class="py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer"
            [ngClass]="
              activeTab() === 'orders'
                ? 'bg-zinc-900 text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
            "
          >
            <lucide-icon name="history" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
            <span class="truncate">Mis Pedidos</span>
          </button>

          <button
            type="button"
            (click)="activeTab.set('addresses')"
            class="py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer"
            [ngClass]="
              activeTab() === 'addresses'
                ? 'bg-zinc-900 text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
            "
          >
            <lucide-icon name="map-pin" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
            <span class="truncate">Direcciones</span>
          </button>

          <button
            type="button"
            (click)="activeTab.set('loyalty')"
            class="py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer"
            [ngClass]="
              activeTab() === 'loyalty'
                ? 'bg-zinc-900 text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
            "
          >
            <lucide-icon name="award" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
            <span class="truncate">Club & Puntos</span>
          </button>

          <button
            type="button"
            (click)="activeTab.set('profile')"
            class="py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer"
            [ngClass]="
              activeTab() === 'profile'
                ? 'bg-zinc-900 text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
            "
          >
            <lucide-icon name="user" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
            <span class="truncate">Mis Datos</span>
          </button>

          <button
            type="button"
            (click)="activeTab.set('security')"
            class="col-span-2 sm:col-span-1 py-2.5 px-2 sm:px-3 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer"
            [ngClass]="
              activeTab() === 'security'
                ? 'bg-zinc-900 text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900 hover:bg-white/60'
            "
          >
            <lucide-icon name="lock" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
            <span class="truncate">Seguridad</span>
          </button>
        </nav>

        <!-- TAB 1: MIS PEDIDOS -->
        @if (activeTab() === 'orders') {
          <section class="space-y-4">
            <div class="flex items-center justify-between">
              <div>
                <h3 class="text-base font-extrabold text-gray-900">Historial y seguimiento</h3>
                <p class="text-xs text-gray-600">
                  Seguimiento en tiempo real de tus solicitudes web y órdenes confirmadas.
                </p>
              </div>
              <button
                type="button"
                (click)="refreshOrders()"
                [disabled]="accountService.loadingOrders()"
                class="px-3 py-2 rounded-xl bg-[#F8F5EE] border border-[#D5C7A0] hover:bg-white text-xs font-bold text-gray-700 flex items-center gap-1.5 transition cursor-pointer"
              >
                <lucide-icon
                  name="refresh-cw"
                  class="w-3.5 h-3.5"
                  [class.animate-spin]="accountService.loadingOrders()"
                ></lucide-icon>
                <span>Actualizar</span>
              </button>
            </div>

            @if (accountService.loadingOrders() && accountService.unifiedOrders().length === 0) {
              <div class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-8 text-center text-sm text-gray-500">
                Cargando tu historial de pedidos...
              </div>
            } @else if (accountService.unifiedOrders().length === 0) {
              <div class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-10 text-center space-y-3">
                <div class="w-14 h-14 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center mx-auto">
                  <lucide-icon name="receipt" class="w-7 h-7"></lucide-icon>
                </div>
                <h4 class="text-base font-bold text-gray-900">Aún no tienes pedidos en tu cuenta</h4>
                <p class="text-xs text-gray-600 max-w-sm mx-auto">
                  Explora nuestro menú y haz tu primer pedido para seguir su estado aquí y reordenar con un toque.
                </p>
                <a
                  routerLink="/menu"
                  class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold transition"
                >
                  <lucide-icon name="utensils" class="w-4 h-4"></lucide-icon>
                  <span>Ir al Menú Digital</span>
                </a>
              </div>
            } @else {
              <div class="space-y-4">
                @for (order of accountService.unifiedOrders(); track order.key) {
                  <article class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-4 sm:p-5 shadow-sm space-y-3.5">
                    <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 pb-3 border-b border-[#E2D7B7]">
                      <div class="space-y-1">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-xs font-black font-mono text-orange-600">
                            #{{ order.request_code }}
                          </span>
                          <span class="text-[11px] text-gray-500">
                            {{ formatDate(order.created_at) }}
                          </span>
                        </div>
                        <div class="flex items-center gap-2 flex-wrap">
                          <span
                            class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                            [ngClass]="{
                              'bg-amber-50 text-amber-800 border-amber-200': order.status_tone === 'pending',
                              'bg-blue-50 text-blue-800 border-blue-200': order.status_tone === 'preparing',
                              'bg-emerald-50 text-emerald-800 border-emerald-200': order.status_tone === 'delivered',
                              'bg-red-50 text-red-700 border-red-200': order.status_tone === 'rejected'
                            }"
                          >
                            {{ order.status_label }}
                          </span>
                          <span class="text-[11px] font-semibold text-gray-600">
                            · {{ order.service_name }}
                            @if (order.numero_mesa) { (Mesa {{ order.numero_mesa }}) }
                          </span>
                        </div>
                      </div>

                      <div class="text-left sm:text-right">
                        <p class="text-[10px] font-bold uppercase text-gray-400">Total</p>
                        <p class="text-lg font-black text-gray-900">{{ order.total | currencyMxn }}</p>
                      </div>
                    </div>

                    @if (order.status_reason) {
                      <div class="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                        <span class="font-bold">Motivo:</span> {{ order.status_reason }}
                      </div>
                    }

                    @if (order.service_code === 'delivery' && order.direccion_entrega) {
                      <div class="p-3 rounded-2xl bg-white/80 border border-[#E2D7B7] text-xs text-gray-700 space-y-1">
                        <p><span class="font-bold">Entrega:</span> {{ order.direccion_entrega }}</p>
                        @if (order.referencias) {
                          <p><span class="font-bold">Referencias:</span> {{ order.referencias }}</p>
                        }
                        @if (getOrderMapsUrl(order); as mapsUrl) {
                          <a
                            [href]="mapsUrl"
                            target="_blank"
                            class="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline"
                          >
                            <lucide-icon name="map-pin" class="w-3 h-3"></lucide-icon>
                            <span>Ver ubicación registrada</span>
                          </a>
                        }
                      </div>
                    }

                    <!-- Líneas del pedido -->
                    <div class="divide-y divide-[#E2D7B7]/60 text-xs">
                      @for (line of order.items; track $index) {
                        <div class="py-2 flex items-start justify-between gap-2">
                          <div>
                            <p class="font-bold text-gray-900">
                              {{ line.cantidad }}x {{ line.nombre_producto }}
                            </p>
                            @if (line.modificadores.length > 0) {
                              <div class="flex flex-wrap gap-1 mt-1">
                                @for (mod of line.modificadores; track $index) {
                                  <span class="text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded">
                                    + {{ mod.cantidad > 1 ? mod.cantidad + 'x ' : '' }}{{ mod.nombre_modificador }}
                                  </span>
                                }
                              </div>
                            }
                            @if (line.nota) {
                              <p class="text-[11px] italic text-amber-800 mt-0.5">
                                Nota: "{{ line.nota }}"
                              </p>
                            }
                          </div>
                          <span class="font-bold text-gray-800 shrink-0">
                            {{ line.total | currencyMxn }}
                          </span>
                        </div>
                      }
                    </div>

                    @if (order.nota_general) {
                      <div class="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/70 text-xs text-amber-900">
                        <span class="font-bold">Nota del pedido:</span> {{ order.nota_general }}
                      </div>
                    }

                    <div class="pt-3 border-t border-[#E2D7B7] space-y-3">
                      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5">
                        @if (order.order_id && order.status_code === 'entregado' && !growth.schemaPending()) {
                          @if (findOrderReview(order.order_id); as rev) {
                            <span class="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                              <lucide-icon name="star" class="w-3.5 h-3.5"></lucide-icon>
                              <span>Tu reseña: {{ rev.puntuacion_general }}/5 ★</span>
                            </span>
                          } @else {
                            <button
                              type="button"
                              (click)="toggleReviewForm(order.order_id)"
                              class="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition cursor-pointer"
                            >
                              <lucide-icon name="star" class="w-3.5 h-3.5"></lucide-icon>
                              <span>Calificar pedido</span>
                            </button>
                          }
                        }

                        <a
                          [href]="accountService.getWhatsAppShareUrl(order)"
                          target="_blank"
                          class="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
                        >
                          <lucide-icon name="share-2" class="w-3.5 h-3.5"></lucide-icon>
                          <span>Enviar / Compartir WhatsApp</span>
                        </a>

                        <button
                          type="button"
                          (click)="reorder(order)"
                          [disabled]="reorderingKey() === order.key || order.items.length === 0"
                          class="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-bold transition cursor-pointer"
                        >
                          <lucide-icon name="rotate-ccw" class="w-3.5 h-3.5"></lucide-icon>
                          <span>{{ reorderingKey() === order.key ? 'Agregando...' : 'Volver a pedir' }}</span>
                        </button>
                      </div>

                      @if (reviewingOrderId() === order.order_id && order.order_id) {
                        <div class="rounded-2xl bg-white border border-[#D5C7A0] p-3.5 space-y-2.5">
                          <div class="flex items-center gap-1.5">
                            @for (star of [1, 2, 3, 4, 5]; track star) {
                              <button
                                type="button"
                                (click)="reviewRating.set(star)"
                                class="px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer"
                                [class]="reviewRating() >= star ? 'bg-amber-500 text-white border-amber-500' : 'bg-gray-50 text-gray-500 border-gray-200'"
                              >
                                {{ star }} ★
                              </button>
                            }
                          </div>
                          <input
                            type="text"
                            [ngModel]="reviewComment()"
                            (ngModelChange)="reviewComment.set($event)"
                            placeholder="¿Qué te pareció la comida y el servicio?"
                            class="w-full px-3 py-2 rounded-xl border border-[#E2D7B7] text-xs bg-white"
                          />
                          <div class="flex justify-end gap-2">
                            <button
                              type="button"
                              (click)="reviewingOrderId.set(null)"
                              class="px-3 py-1.5 rounded-xl border border-gray-300 text-xs font-semibold text-gray-700 cursor-pointer"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              (click)="submitOrderReview(order.order_id)"
                              [disabled]="growthBusy()"
                              class="px-4 py-1.5 rounded-xl bg-zinc-900 text-white text-xs font-bold cursor-pointer"
                            >
                              Enviar reseña
                            </button>
                          </div>
                        </div>
                      }
                    </div>
                  </article>
                }
              </div>
            }
          </section>
        }

        <!-- TAB 2: LIBRETA DE DIRECCIONES -->
        @if (activeTab() === 'addresses') {
          <section class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
            <div>
              <h3 class="text-base font-extrabold text-gray-900">Libreta de Direcciones</h3>
              <p class="text-xs text-gray-600 mt-0.5">
                Guarda tus ubicaciones favoritas (Casa, Oficina) para acelerar tus envíos a domicilio.
              </p>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white p-4 rounded-2xl border border-[#E2D7B7]">
              <input
                type="text"
                [ngModel]="addrLabel()"
                (ngModelChange)="addrLabel.set($event)"
                placeholder="Etiqueta (ej. Casa, Trabajo)"
                class="px-3 py-2 rounded-xl border border-[#E2D7B7] text-xs"
              />
              <input
                type="text"
                [ngModel]="addrText()"
                (ngModelChange)="addrText.set($event)"
                placeholder="Calle, número exterior/interior, colonia..."
                class="sm:col-span-2 px-3 py-2 rounded-xl border border-[#E2D7B7] text-xs"
              />
              <input
                type="text"
                [ngModel]="addrRefs()"
                (ngModelChange)="addrRefs.set($event)"
                placeholder="Referencias (color de fachada, portón...)"
                class="sm:col-span-2 px-3 py-2 rounded-xl border border-[#E2D7B7] text-xs"
              />
              <button
                type="button"
                (click)="addSavedAddress()"
                [disabled]="growthBusy() || addrLabel().trim().length < 2 || addrText().trim().length < 5"
                class="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:bg-gray-300 text-white text-xs font-bold cursor-pointer"
              >
                Guardar dirección
              </button>
            </div>

            @if (growth.customerAddresses().length === 0) {
              <p class="text-xs text-gray-500 text-center py-4">Aún no tienes direcciones guardadas.</p>
            } @else {
              <div class="space-y-2.5">
                @for (addr of growth.customerAddresses(); track addr.id) {
                  <div class="bg-white border border-[#E2D7B7] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="text-xs font-extrabold text-gray-900">{{ addr.etiqueta }}</span>
                        @if (addr.es_principal) {
                          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-50 text-orange-700 border border-orange-200">
                            Principal
                          </span>
                        }
                      </div>
                      <p class="text-xs text-gray-700 mt-1">{{ addr.direccion_texto }}</p>
                      @if (addr.referencias) {
                        <p class="text-[11px] text-gray-500">Ref: {{ addr.referencias }}</p>
                      }
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      @if (!addr.es_principal) {
                        <button
                          type="button"
                          (click)="makePrincipalAddress(addr.id)"
                          [disabled]="growthBusy()"
                          class="px-3 py-1.5 rounded-xl border border-gray-300 text-[11px] font-bold text-gray-700 hover:bg-gray-50 cursor-pointer"
                        >
                          Principal
                        </button>
                      }
                      <button
                        type="button"
                        (click)="removeSavedAddress(addr.id)"
                        [disabled]="growthBusy()"
                        class="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-[11px] font-bold text-red-700 cursor-pointer"
                      >
                        Eliminar
                      </button>
                    </div>
                  </div>
                }
              </div>
            }
          </section>
        }

        <!-- TAB 3: CLUB NÓRDIKOS & PUNTOS -->
        @if (activeTab() === 'loyalty') {
          <section class="space-y-4">
            <div class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 sm:p-6 shadow-sm flex items-center justify-between gap-4">
              <div>
                <h3 class="text-base font-extrabold text-gray-900">
                  {{ growth.customerLoyalty()?.programa?.nombre || 'Club Nórdikos' }}
                </h3>
                <p class="text-xs text-gray-600 mt-0.5">
                  Acumula puntos en cada pedido pagado y canjéalos por cupones personales.
                </p>
              </div>
              <div class="bg-white border border-[#E2D7B7] rounded-2xl px-5 py-3 text-center shrink-0">
                <p class="text-[10px] font-bold uppercase text-gray-400">Disponibles</p>
                <p class="text-2xl font-black text-orange-600">{{ puntosDisponibles() }} pts</p>
              </div>
            </div>

            @if ((growth.customerLoyalty()?.cupones_disponibles?.length ?? 0) > 0) {
              <div class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 space-y-2.5">
                <h4 class="text-xs font-bold uppercase tracking-wider text-gray-600">Tus cupones listos para usar</h4>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  @for (cp of growth.customerLoyalty()!.cupones_disponibles; track cp.id) {
                    <div class="bg-white border border-orange-200 rounded-2xl p-3 flex items-center justify-between gap-2">
                      <div>
                        <p class="text-xs font-mono font-black text-orange-600">{{ cp.codigo }}</p>
                        <p class="text-[11px] text-gray-600">{{ cp.nombre }}</p>
                      </div>
                      <button
                        type="button"
                        (click)="copyCouponCode(cp.codigo)"
                        class="px-3 py-1.5 rounded-xl bg-zinc-900 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Copiar
                      </button>
                    </div>
                  }
                </div>
              </div>
            }

            <div class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 space-y-3">
              <h4 class="text-xs font-bold uppercase tracking-wider text-gray-600">Recompensas disponibles</h4>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                @for (rw of growth.loyaltyRewards(); track rw.id) {
                  <div class="bg-white border border-[#E2D7B7] rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div>
                      <p class="text-xs font-extrabold text-gray-900">{{ rw.nombre }}</p>
                      <p class="text-[11px] text-gray-500 mt-0.5">{{ rw.puntos_requeridos }} puntos requeridos</p>
                    </div>
                    <button
                      type="button"
                      (click)="redeemLoyaltyReward(rw.id)"
                      [disabled]="growthBusy() || puntosDisponibles() < rw.puntos_requeridos"
                      class="px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:bg-gray-300 text-white text-xs font-bold cursor-pointer shrink-0"
                    >
                      Canjear
                    </button>
                  </div>
                }
              </div>
            </div>

            @if ((growth.customerLoyalty()?.movimientos?.length ?? 0) > 0) {
              <div class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 space-y-2">
                <h4 class="text-xs font-bold uppercase tracking-wider text-gray-600">Movimientos recientes</h4>
                <div class="divide-y divide-[#E2D7B7]">
                  @for (mv of growth.customerLoyalty()!.movimientos; track mv.id) {
                    <div class="py-2 flex items-center justify-between text-xs">
                      <div>
                        <p class="font-semibold text-gray-800">{{ mv.descripcion }}</p>
                        <p class="text-[11px] text-gray-500">{{ formatDate(mv.created_at) }}</p>
                      </div>
                      <span class="font-black" [class]="mv.puntos >= 0 ? 'text-emerald-700' : 'text-red-600'">
                        {{ mv.puntos >= 0 ? '+' : '' }}{{ mv.puntos }} pts
                      </span>
                    </div>
                  }
                </div>
              </div>
            }
          </section>
        }

        <!-- TAB 4: MIS DATOS DE ENVÍO -->
        @if (activeTab() === 'profile') {
          <section class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
            <div>
              <h3 class="text-base font-extrabold text-gray-900">Mis datos y dirección habitual</h3>
              <p class="text-xs text-gray-600 mt-0.5">
                Estos datos se prellenarán automáticamente en el checkout desde cualquier dispositivo.
              </p>
            </div>

            <div class="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <lucide-icon name="navigation" class="w-4 h-4 text-amber-700 shrink-0 mt-0.5"></lucide-icon>
              <span>
                Por exactitud en entregas a domicilio, tu ubicación GPS <strong>no</strong> se guarda en tu perfil; en cada pedido delivery te pediremos confirmar tu ubicación actual.
              </span>
            </div>

            <form [formGroup]="profileForm" (ngSubmit)="saveProfile()" class="space-y-4">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label for="prof-nombre" class="block text-xs font-bold text-gray-700 mb-1">
                    Nombre completo <span class="text-orange-600">*</span>
                  </label>
                  <input
                    id="prof-nombre"
                    type="text"
                    formControlName="nombre"
                    class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#D5C7A0] text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 outline-none"
                  />
                  @if (profileForm.controls.nombre.touched && profileForm.controls.nombre.invalid) {
                    <p class="text-xs text-red-600 mt-1">Ingresa tu nombre completo (mínimo 2 caracteres).</p>
                  }
                </div>

                <div>
                  <label for="prof-telefono" class="block text-xs font-bold text-gray-700 mb-1">
                    Teléfono / WhatsApp
                  </label>
                  <input
                    id="prof-telefono"
                    type="tel"
                    formControlName="telefono"
                    placeholder="951 123 4567"
                    class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#D5C7A0] text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 outline-none"
                  />
                  @if (profileForm.controls.telefono.touched && profileForm.controls.telefono.invalid) {
                    <p class="text-xs text-red-600 mt-1">Ingresa un número telefónico válido (7 a 15 dígitos).</p>
                  }
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-bold text-gray-700 mb-1">
                    Correo verificado
                  </label>
                  <input
                    type="email"
                    [value]="displayEmail()"
                    disabled
                    class="w-full px-3.5 py-2.5 rounded-xl bg-gray-100 border border-gray-200 text-sm text-gray-500 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label for="prof-nacimiento" class="block text-xs font-bold text-gray-700 mb-1">
                    Fecha de nacimiento (opcional)
                  </label>
                  <input
                    id="prof-nacimiento"
                    type="date"
                    formControlName="fecha_nacimiento"
                    class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#D5C7A0] text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 outline-none"
                  />
                </div>
              </div>

              <div>
                <label for="prof-direccion" class="block text-xs font-bold text-gray-700 mb-1">
                  Dirección habitual de entrega
                </label>
                <input
                  id="prof-direccion"
                  type="text"
                  formControlName="direccion"
                  placeholder="Calle, número exterior/interior, colonia..."
                  class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#D5C7A0] text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 outline-none"
                />
              </div>

              <div>
                <label for="prof-referencias" class="block text-xs font-bold text-gray-700 mb-1">
                  Referencias habituales
                </label>
                <textarea
                  id="prof-referencias"
                  rows="2"
                  formControlName="referencias_habituales"
                  placeholder="Portón negro, junto a la tienda..."
                  class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#D5C7A0] text-sm focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 outline-none resize-none"
                ></textarea>
              </div>

              <div class="flex justify-end pt-2">
                <button
                  type="submit"
                  [disabled]="profileForm.invalid || accountService.savingProfile()"
                  class="w-full sm:w-auto sm:min-w-[220px] px-6 py-3 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:bg-gray-300 text-white text-xs sm:text-sm font-bold transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <lucide-icon name="save" class="w-4 h-4"></lucide-icon>
                  <span>{{ accountService.savingProfile() ? 'Guardando...' : 'Guardar cambios' }}</span>
                </button>
              </div>
            </form>
          </section>
        }

        <!-- TAB 3: SEGURIDAD -->
        @if (activeTab() === 'security') {
          <section class="bg-[#F8F5EE] border border-[#D5C7A0] rounded-3xl p-5 sm:p-6 shadow-sm space-y-5">
            <div>
              <h3 class="text-base font-extrabold text-gray-900">Cambiar mi contraseña</h3>
              <p class="text-xs text-gray-600 mt-0.5">
                Confirma tu contraseña actual y define una nueva clave segura para tu cuenta.
              </p>
            </div>

            @if (securityError()) {
              <div class="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-700 font-medium">
                {{ securityError() }}
              </div>
            }

            <form [formGroup]="securityForm" (ngSubmit)="submitPasswordChange()" class="space-y-4">
              <div>
                <label for="sec-current" class="block text-xs font-bold text-gray-700 mb-1">
                  Contraseña actual
                </label>
                <div class="flex items-center gap-2 bg-white border border-[#D5C7A0] focus-within:border-orange-500 px-3.5 py-2.5 rounded-xl transition">
                  <lucide-icon name="lock" class="w-4 h-4 text-gray-400 shrink-0"></lucide-icon>
                  <input
                    id="sec-current"
                    [type]="showCurrentPassword() ? 'text' : 'password'"
                    formControlName="currentPassword"
                    autocomplete="current-password"
                    placeholder="Ingresa tu contraseña actual"
                    [readonly]="needsReauthOtp()"
                    class="w-full bg-transparent outline-none text-sm text-gray-900 read-only:opacity-60"
                  />
                  <button
                    type="button"
                    (click)="showCurrentPassword.set(!showCurrentPassword())"
                    class="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
                  >
                    <lucide-icon [name]="showCurrentPassword() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                  </button>
                </div>
                @if (securityForm.controls.currentPassword.touched && securityForm.controls.currentPassword.invalid) {
                  <p class="text-xs text-red-600 mt-1">Ingresa tu contraseña actual.</p>
                }
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label for="sec-new" class="block text-xs font-bold text-gray-700 mb-1">
                    Nueva contraseña
                  </label>
                  <div class="flex items-center gap-2 bg-white border border-[#D5C7A0] focus-within:border-orange-500 px-3.5 py-2.5 rounded-xl transition">
                    <lucide-icon name="lock" class="w-4 h-4 text-gray-400 shrink-0"></lucide-icon>
                    <input
                      id="sec-new"
                      [type]="showNewPassword() ? 'text' : 'password'"
                      formControlName="newPassword"
                      autocomplete="new-password"
                      placeholder="Mínimo 8 caracteres"
                      [readonly]="needsReauthOtp()"
                      class="w-full bg-transparent outline-none text-sm text-gray-900 read-only:opacity-60"
                    />
                    <button
                      type="button"
                      (click)="showNewPassword.set(!showNewPassword())"
                      class="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
                    >
                      <lucide-icon [name]="showNewPassword() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                    </button>
                  </div>
                </div>

                <div>
                  <label for="sec-confirm" class="block text-xs font-bold text-gray-700 mb-1">
                    Confirmar contraseña
                  </label>
                  <div class="flex items-center gap-2 bg-white border border-[#D5C7A0] focus-within:border-orange-500 px-3.5 py-2.5 rounded-xl transition">
                    <lucide-icon name="shield" class="w-4 h-4 text-gray-400 shrink-0"></lucide-icon>
                    <input
                      id="sec-confirm"
                      [type]="showConfirmPassword() ? 'text' : 'password'"
                      formControlName="confirmPassword"
                      autocomplete="new-password"
                      placeholder="Repite tu contraseña"
                      [readonly]="needsReauthOtp()"
                      class="w-full bg-transparent outline-none text-sm text-gray-900 read-only:opacity-60"
                    />
                    <button
                      type="button"
                      (click)="showConfirmPassword.set(!showConfirmPassword())"
                      class="text-gray-400 hover:text-gray-700 cursor-pointer p-1"
                    >
                      <lucide-icon [name]="showConfirmPassword() ? 'eye-off' : 'eye'" class="w-4 h-4"></lucide-icon>
                    </button>
                  </div>
                  @if (securityForm.hasError('passwordMismatch') && securityForm.controls.confirmPassword.touched) {
                    <p class="text-xs text-red-600 mt-1">Las contraseñas no coinciden.</p>
                  }
                </div>
              </div>

              <ul class="text-xs space-y-1 bg-white border border-[#E2D7B7] rounded-xl p-3 text-gray-500">
                <li [class.text-emerald-700]="securityPolicy().hasMinLength" [class.font-semibold]="securityPolicy().hasMinLength">
                  • Al menos 8 caracteres
                </li>
                <li [class.text-emerald-700]="securityPolicy().hasUpperAndLower" [class.font-semibold]="securityPolicy().hasUpperAndLower">
                  • Mayúsculas y minúsculas
                </li>
                <li [class.text-emerald-700]="securityPolicy().hasDigit" [class.font-semibold]="securityPolicy().hasDigit">
                  • Al menos un número
                </li>
              </ul>

              @if (!needsReauthOtp()) {
                <app-turnstile-widget
                  theme="light"
                  (tokenChange)="securityCaptchaToken.set($event)"
                  (statusChange)="securityCaptchaStatus.set($event)"
                ></app-turnstile-widget>
              } @else {
                <div class="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-3">
                  <p class="text-xs text-amber-900 leading-relaxed">
                    Para completar el cambio por seguridad adicional, ingresa el código de 6 dígitos enviado a <strong>{{ displayEmail() }}</strong>.
                  </p>
                  <div class="flex flex-wrap items-center gap-3">
                    <input
                      id="sec-nonce"
                      type="text"
                      inputmode="numeric"
                      autocomplete="one-time-code"
                      maxlength="6"
                      [value]="securityNonce()"
                      (input)="onSecurityOtpInput($event)"
                      placeholder="000000"
                      class="w-44 px-4 py-2.5 rounded-xl bg-white border border-[#D5C7A0] text-center font-mono text-base tracking-[0.3em] outline-none focus:border-orange-500"
                    />
                    <button
                      type="button"
                      (click)="requestPasswordChangeCode()"
                      [disabled]="securityBusy() || securityCooldown() > 0"
                      class="px-4 py-2.5 rounded-xl border border-[#D5C7A0] bg-white text-xs font-semibold text-gray-700 disabled:opacity-50 cursor-pointer"
                    >
                      {{ securityCooldown() > 0 ? 'Reenviar en ' + securityCooldown() + 's' : 'Reenviar código' }}
                    </button>
                    <button
                      type="button"
                      (click)="cancelSecurityOtp()"
                      [disabled]="securityBusy()"
                      class="px-3 py-2 text-xs text-gray-600 hover:text-gray-900 underline cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              }

              <div class="flex justify-end pt-1">
                <button
                  type="submit"
                  [disabled]="securityForm.invalid || securityBusy() || (needsReauthOtp() && securityNonce().length !== 6)"
                  class="w-full sm:w-auto sm:min-w-[240px] px-6 py-3 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:bg-gray-300 text-white text-xs sm:text-sm font-bold transition cursor-pointer inline-flex items-center justify-center gap-2"
                >
                  <lucide-icon [name]="securityBusy() ? 'loader-2' : 'check'" class="w-4 h-4" [class.animate-spin]="securityBusy()"></lucide-icon>
                  <span>
                    {{ securityBusy() ? 'Actualizando...' : needsReauthOtp() ? 'Confirmar y actualizar contraseña' : 'Actualizar contraseña' }}
                  </span>
                </button>
              </div>
            </form>
          </section>
        }
      </main>
    </div>
  `,
})
export default class CustomerAccountPage {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  readonly accountService = inject(CustomerAccountService);
  readonly growth = inject(GrowthService);
  private readonly toastService = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly platformId = inject(PLATFORM_ID);

  private readonly turnstileWidget = viewChild(TurnstileWidgetComponent);

  readonly activeTab = signal<AccountTab>('orders');
  readonly growthBusy = signal(false);
  readonly addrLabel = signal('Casa');
  readonly addrText = signal('');
  readonly addrRefs = signal('');
  readonly reviewingOrderId = signal<number | null>(null);
  readonly reviewRating = signal<number>(5);
  readonly reviewComment = signal('');
  readonly reorderingKey = signal<string | null>(null);
  readonly needsReauthOtp = signal(false);
  readonly securityBusy = signal(false);
  readonly securityCooldown = signal(0);
  readonly securityError = signal<string | null>(null);
  readonly securityNonce = signal('');
  readonly showCurrentPassword = signal(false);
  readonly showNewPassword = signal(false);
  readonly showConfirmPassword = signal(false);
  readonly securityCaptchaToken = signal<string | null>(null);
  readonly securityCaptchaStatus = signal<TurnstileStatus>('loading');
  private readonly securityPasswordDraft = signal('');
  private securityTimer: ReturnType<typeof setInterval> | null = null;

  readonly displayName = computed(() => {
    return (
      this.accountService.customerProfile()?.nombre?.trim() ||
      this.authService.profile()?.nombre_completo?.trim() ||
      'Cliente'
    );
  });

  readonly displayEmail = computed(() => {
    return (
      this.accountService.customerProfile()?.email ||
      this.authService.profile()?.email ||
      this.authService.user()?.email ||
      ''
    );
  });

  readonly puntosDisponibles = computed(() => {
    return (
      this.growth.customerLoyalty()?.puntos_disponibles ??
      this.accountService.customerProfile()?.puntos_disponibles ??
      0
    );
  });

  readonly profileForm = this.fb.nonNullable.group({
    nombre: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    telefono: ['', [Validators.pattern(/^$|^[+0-9() -]{7,20}$/), Validators.maxLength(20)]],
    direccion: ['', [Validators.maxLength(300)]],
    referencias_habituales: ['', [Validators.maxLength(300)]],
    fecha_nacimiento: [''],
  });

  readonly securityForm = this.fb.nonNullable.group(
    {
      currentPassword: ['', [Validators.required]],
      newPassword: ['', [Validators.required, Validators.pattern(PASSWORD_POLICY_REGEX)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [passwordsMatchValidator] }
  );

  readonly securityPolicy = computed(() => evaluatePasswordPolicy(this.securityPasswordDraft()));

  constructor() {
    effect(() => {
      const prof = this.accountService.customerProfile();
      const authProf = this.authService.profile();
      if (prof) {
        void this.growth.loadCustomerGrowthData(prof.id);
        this.profileForm.patchValue(
          {
            nombre: prof.nombre || authProf?.nombre_completo || '',
            telefono: prof.telefono || authProf?.telefono || '',
            direccion: prof.direccion || '',
            referencias_habituales: prof.referencias_habituales || '',
            fecha_nacimiento: prof.fecha_nacimiento || '',
          },
          { emitEvent: false }
        );
      } else if (authProf && !this.profileForm.dirty) {
        this.profileForm.patchValue(
          {
            nombre: authProf.nombre_completo || '',
            telefono: authProf.telefono || '',
          },
          { emitEvent: false }
        );
      }
    });

    this.securityForm.controls.newPassword.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((val) => this.securityPasswordDraft.set(val));

    this.destroyRef.onDestroy(() => {
      if (this.securityTimer) {
        clearInterval(this.securityTimer);
        this.securityTimer = null;
      }
    });
  }

  formatDate(iso: string): string {
    try {
      const date = new Date(iso);
      return `${date.toLocaleDateString('es-MX', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })} · ${date.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      return iso;
    }
  }

  getOrderMapsUrl(order: CustomerUnifiedOrder): string | null {
    const loc: OrderRequestLocation | null =
      order.latitude !== null && order.longitude !== null
        ? {
            latitude: order.latitude,
            longitude: order.longitude,
            ...(order.accuracy !== null ? { accuracy: order.accuracy } : {}),
          }
        : null;
    return getGoogleMapsUrl(loc, order.direccion_entrega);
  }

  async refreshOrders(): Promise<void> {
    await this.accountService.refreshHistory();
  }

  async reorder(order: CustomerUnifiedOrder): Promise<void> {
    this.reorderingKey.set(order.key);
    try {
      const { addedCount, skippedItems } = await this.accountService.reorderToCart(order);
      if (addedCount === 0) {
        this.toastService.show(
          'Los platillos de este pedido ya no están disponibles actualmente en el menú.',
          'warning'
        );
        return;
      }

      if (skippedItems.length > 0) {
        this.toastService.show(
          `Agregamos ${addedCount} productos al carrito. No disponibles hoy: ${skippedItems.join(', ')}.`,
          'warning',
          5000
        );
      } else {
        this.toastService.show('Pedido agregado al carrito con precios vigentes.', 'success');
      }

      await this.router.navigate(['/menu'], { queryParams: { openCart: '1' } });
    } finally {
      this.reorderingKey.set(null);
    }
  }

  async saveProfile(): Promise<void> {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }
    const raw = this.profileForm.getRawValue();
    const res = await this.accountService.updateProfile({
      nombre: raw.nombre,
      telefono: raw.telefono || null,
      direccion: raw.direccion || null,
      referencias_habituales: raw.referencias_habituales || null,
      fecha_nacimiento: raw.fecha_nacimiento || null,
    });

    if (res.success) {
      this.profileForm.markAsPristine();
      this.toastService.show('Datos guardados correctamente.', 'success');
    } else {
      this.toastService.show(res.error || 'No se pudieron guardar tus cambios.', 'error');
    }
  }

  onSecurityOtpInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const clean = input.value.replace(/\D/g, '').slice(0, 6);
    input.value = clean;
    this.securityNonce.set(clean);
  }

  cancelSecurityOtp(): void {
    this.needsReauthOtp.set(false);
    this.securityNonce.set('');
    this.securityError.set(null);
    this.turnstileWidget()?.reset();
    this.securityCaptchaToken.set(null);
  }

  async requestPasswordChangeCode(): Promise<void> {
    if (this.securityBusy() || this.securityCooldown() > 0) return;
    this.securityBusy.set(true);
    this.securityError.set(null);
    try {
      const { error } = await this.authService.reauthenticateForSensitiveAction();
      if (error) {
        const msg = error.message || 'No se pudo enviar el código de verificación.';
        this.securityError.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }
      this.needsReauthOtp.set(true);
      this.toastService.show('Enviamos un código de confirmación a tu correo.', 'success');
      this.startSecurityCooldown(60);
    } finally {
      this.securityBusy.set(false);
    }
  }

  async submitPasswordChange(): Promise<void> {
    if (this.securityForm.invalid) {
      this.securityForm.markAllAsTouched();
      return;
    }

    const { currentPassword, newPassword } = this.securityForm.getRawValue();
    const usingNonce = this.needsReauthOtp();

    if (usingNonce && !/^\d{6}$/.test(this.securityNonce())) {
      this.securityError.set('Ingresa el código de 6 dígitos enviado a tu correo.');
      return;
    }

    const token = this.securityCaptchaToken();
    if (!usingNonce && !token && this.securityCaptchaStatus() !== 'error') {
      this.toastService.show('Completa la verificación de seguridad primero.', 'warning');
      return;
    }

    this.securityBusy.set(true);
    this.securityError.set(null);
    try {
      const res = await this.authService.verifyAndChangePassword({
        currentPassword,
        newPassword,
        captchaToken: token ?? undefined,
        nonce: usingNonce ? this.securityNonce() : undefined,
      });

      if (!usingNonce) {
        this.turnstileWidget()?.reset();
        this.securityCaptchaToken.set(null);
      }

      if (res.needsReauthOtp) {
        this.needsReauthOtp.set(true);
        const reauth = await this.authService.reauthenticateForSensitiveAction();
        if (reauth.error) {
          const msg = reauth.error.message || 'Se requiere código de verificación por correo.';
          this.securityError.set(msg);
          this.toastService.show(msg, 'error');
          return;
        }
        this.startSecurityCooldown(60);
        this.toastService.show('Enviamos un código de confirmación a tu correo.', 'success');
        return;
      }

      if (res.error) {
        const msg = mapPasswordUpdateError(res.error, usingNonce);
        this.securityError.set(msg);
        this.toastService.show(msg, 'error');
        return;
      }

      this.securityForm.reset();
      this.securityPasswordDraft.set('');
      this.securityNonce.set('');
      this.needsReauthOtp.set(false);
      this.toastService.show('Contraseña actualizada correctamente.', 'success');
    } finally {
      this.securityBusy.set(false);
    }
  }

  async signOut(): Promise<void> {
    await this.authService.signOut();
    this.toastService.show('Sesión cerrada.', 'success');
    await this.router.navigateByUrl('/menu');
  }

  findOrderReview(orderId: number) {
    return this.growth.reviews().find((r) => r.order_id === orderId) ?? null;
  }

  toggleReviewForm(orderId: number): void {
    this.reviewingOrderId.set(this.reviewingOrderId() === orderId ? null : orderId);
    this.reviewRating.set(5);
    this.reviewComment.set('');
  }

  async submitOrderReview(orderId: number): Promise<void> {
    this.growthBusy.set(true);
    try {
      const { data, error } = await this.growth.submitReview({
        orderId,
        puntuacionGeneral: this.reviewRating(),
        comentario: this.reviewComment().trim() || null,
      });
      if (error || data?.status !== 'success') {
        this.toastService.show(data?.message ?? 'No se pudo enviar tu reseña.', 'error');
        return;
      }
      this.reviewingOrderId.set(null);
      this.toastService.show('¡Gracias por calificar tu pedido!', 'success');
    } finally {
      this.growthBusy.set(false);
    }
  }

  async addSavedAddress(): Promise<void> {
    const clienteId = this.accountService.customerProfile()?.id;
    if (!clienteId) return;
    this.growthBusy.set(true);
    try {
      const { error } = await this.growth.saveAddress({
        cliente_id: clienteId,
        etiqueta: this.addrLabel().trim(),
        direccion_texto: this.addrText().trim(),
        referencias: this.addrRefs().trim() || null,
        es_principal: this.growth.customerAddresses().length === 0,
      });
      if (error) {
        this.toastService.show('No se pudo guardar la dirección.', 'error');
        return;
      }
      this.addrText.set('');
      this.addrRefs.set('');
      this.toastService.show('Dirección guardada.', 'success');
    } finally {
      this.growthBusy.set(false);
    }
  }

  async makePrincipalAddress(addressId: number): Promise<void> {
    const clienteId = this.accountService.customerProfile()?.id;
    if (!clienteId) return;
    this.growthBusy.set(true);
    try {
      await this.growth.setPrincipalAddress(addressId, clienteId);
      this.toastService.show('Dirección principal actualizada.', 'success');
    } finally {
      this.growthBusy.set(false);
    }
  }

  async removeSavedAddress(addressId: number): Promise<void> {
    const clienteId = this.accountService.customerProfile()?.id;
    if (!clienteId) return;
    this.growthBusy.set(true);
    try {
      await this.growth.deleteAddress(addressId, clienteId);
      this.toastService.show('Dirección eliminada.', 'success');
    } finally {
      this.growthBusy.set(false);
    }
  }

  async redeemLoyaltyReward(rewardId: number): Promise<void> {
    const clienteId = this.accountService.customerProfile()?.id ?? null;
    this.growthBusy.set(true);
    try {
      const { data, error } = await this.growth.redeemReward(rewardId, clienteId);
      if (error || data?.status !== 'success') {
        this.toastService.show(data?.message ?? 'No se pudo canjear la recompensa.', 'error');
        return;
      }
      await this.accountService.refreshHistory();
      this.toastService.show(`¡Canje listo! Cupón generado: ${data.codigo_cupon}`, 'success', 6000);
    } finally {
      this.growthBusy.set(false);
    }
  }

  async copyCouponCode(code: string): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || typeof navigator === 'undefined' || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      this.toastService.show(`Código ${code} copiado al portapapeles.`, 'success');
    } catch {}
  }

  private startSecurityCooldown(seconds: number): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.securityTimer) clearInterval(this.securityTimer);
    this.securityCooldown.set(seconds);
    this.securityTimer = setInterval(() => {
      const next = this.securityCooldown() - 1;
      this.securityCooldown.set(Math.max(0, next));
      if (next <= 0 && this.securityTimer) {
        clearInterval(this.securityTimer);
        this.securityTimer = null;
      }
    }, 1000);
  }
}
