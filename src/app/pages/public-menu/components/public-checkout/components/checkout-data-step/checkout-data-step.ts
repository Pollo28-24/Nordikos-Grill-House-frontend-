import { Component, ElementRef, ViewChild, computed, effect, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormGroup } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { ServiceCode } from '../../public-checkout';
import { OrderRequestLocation } from '@core/models/order.model';
import { QrTableSessionContext } from '@core/services/qr-table-session.service';
import type { CustomerAddress, DeliveryQuote, DeliveryZone } from '@core/models/growth.model';
import {
  DeliveryMapPickerComponent,
  type MapPinEvent,
  type ReverseGeocodeResult
} from '../delivery-map-picker/delivery-map-picker';

@Component({
  selector: 'app-checkout-data-step',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, LucideAngularModule, DeliveryMapPickerComponent],
  template: `
    <form [formGroup]="form()" class="space-y-6 menu-step-enter" novalidate>
      <!-- Banner de sesión (Cliente / Staff / Invitado) -->
      @if (isStaffSession()) {
        <div class="bg-[#231912] border border-[#ffb300]/35 px-3.5 py-2.5 rounded-xl flex items-center gap-2 text-xs text-[#f7f0e6]">
          <lucide-icon name="shield-check" class="w-4 h-4 text-[#ffb300] shrink-0" [strokeWidth]="2"></lucide-icon>
          <span>Capturando pedido en nombre de un cliente ({{ staffRole() || 'staff' }}).</span>
        </div>
      } @else if (isCustomerSession()) {
        <div class="bg-emerald-500/12 border border-emerald-400/35 px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 text-emerald-200 font-medium min-w-0">
            <lucide-icon name="user-check" class="w-4 h-4 text-emerald-300 shrink-0" [strokeWidth]="2"></lucide-icon>
            <span class="truncate">Datos sincronizados con tu cuenta.</span>
          </div>
          <a routerLink="/mi-cuenta" class="text-xs font-bold text-emerald-300 hover:underline shrink-0">
            Mi cuenta
          </a>
        </div>
      } @else {
        <div class="bg-[#1c1612] border border-[#ffe8cc]/16 px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-xs text-[#d1c4b4]">
          <span>Pedido rápido sin cuenta.</span>
          <a
            routerLink="/auth/log-in"
            [queryParams]="{ returnUrl: '/menu' }"
            class="font-bold text-[#ffb300] hover:underline shrink-0"
          >
            Iniciar sesión
          </a>
        </div>
      }

      <!-- SUB-SECCIÓN: COMEDOR / MESA -->
      @if (serviceCode() === 'mesa') {
        @if (qrTable(); as qr) {
          <section class="space-y-3" data-testid="checkout-qr-mesa-badge">
            <div class="flex items-start gap-3">
              <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-[#ff7a14] to-[#ffb300] text-[#14100c] flex items-center justify-center shrink-0">
                <lucide-icon name="qr-code" class="w-5 h-5" [strokeWidth]="2"></lucide-icon>
              </div>
              <div class="min-w-0">
                <p class="text-sm font-bold text-[#f7f0e6]">
                  Mesa {{ qr.numero }}@if (qr.unida_a_mesa_id && qr.mesa_principal_numero) { · Unida a Mesa {{ qr.mesa_principal_numero }} }{{ qr.zona_nombre ? ' (' + qr.zona_nombre + ')' : '' }}
                </p>
                <p class="text-xs text-[#d1c4b4] mt-0.5">
                  Mesa verificada por código QR.
                </p>
              </div>
            </div>

            <button
              type="button"
              (click)="exitQrMode.emit()"
              data-testid="checkout-exit-qr-btn"
              class="menu-btn-secondary px-4 text-xs"
            >
              Cambiar a Para llevar / A domicilio
            </button>
          </section>
        } @else {
          <section class="space-y-2.5">
            <h4 class="text-base font-semibold text-[#f7f0e6]">Datos de tu mesa</h4>
            <div class="space-y-1.5">
              <label for="checkout-mesa-input" class="block text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
                Número de mesa
              </label>
              <div class="relative">
                <span class="absolute inset-y-0 left-0 w-11 flex items-center justify-center pointer-events-none text-[#a99b8b]" aria-hidden="true">
                  <lucide-icon name="utensils" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
                </span>
                <input
                  id="checkout-mesa-input"
                  type="text"
                  enterKeyHint="next"
                  formControlName="numero_mesa"
                  placeholder="Ej. Mesa 4"
                  class="menu-input pl-11 pr-3.5 text-base"
                  [ngClass]="isInvalid('numero_mesa') ? 'menu-input-error' : ''"
                />
              </div>
              @if (isInvalid('numero_mesa')) {
                <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                  <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                  <span>Indica tu número de mesa.</span>
                </p>
              }
            </div>
          </section>
        }
      }

      <!-- SUB-SECCIÓN: PARA LLEVAR (info de recolección) -->
      @if (serviceCode() === 'llevar') {
        <section class="p-3.5 rounded-xl bg-[#1c1612] border border-[#ffe8cc]/16 flex items-start gap-2.5 text-xs text-[#d1c4b4]">
          <lucide-icon name="shopping-bag" class="w-4 h-4 text-[#ffb300] shrink-0 mt-0.5" [strokeWidth]="2"></lucide-icon>
          <div class="space-y-0.5">
            <p class="font-bold text-[#f7f0e6]">Recolección en tienda · ~{{ pickupEtaMinutes() }} min</p>
            <p>{{ storeAddress() }}</p>
          </div>
        </section>
      }

      <!-- SUB-SECCIÓN: DOMICILIO (UNA SOLA COLUMNA PLANA, SIN TARJETA ANIDADA) -->
      @if (serviceCode() === 'delivery') {
        <section>
          <div class="space-y-4">
            <h4 class="text-base font-semibold text-[#f7f0e6]">
              {{ isFixedFeeMode() ? 'Ubicación en el mapa (opcional · ayuda al repartidor)' : 'Ubicación de entrega' }}
            </h4>

          <!-- Control segmentado único: Usar GPS | Elegir en mapa (44px, patrón de selección consistente) -->
          <div role="tablist" aria-label="Forma de indicar tu ubicación" class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#120e0b] border border-[#ffe8cc]/20">
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="deliveryInputMode() === 'gps'"
              (click)="selectDeliveryMode('gps')"
              class="min-h-[44px] px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition-[background-color,border-color,color] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ffb300]"
              [ngClass]="deliveryInputMode() === 'gps'
                ? 'bg-[#ffb300]/18 border-[#ffb300] text-[#f7f0e6]'
                : 'border-transparent text-[#a99b8b] hover:text-[#f7f0e6]'"
            >
              <lucide-icon name="navigation" class="w-4 h-4 shrink-0" [strokeWidth]="2"></lucide-icon>
              <span>Usar GPS</span>
            </button>

            <button
              type="button"
              role="tab"
              [attr.aria-selected]="deliveryInputMode() === 'manual'"
              (click)="selectDeliveryMode('manual')"
              class="min-h-[44px] px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition-[background-color,border-color,color] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#ffb300]"
              [ngClass]="deliveryInputMode() === 'manual'
                ? 'bg-[#ffb300]/18 border-[#ffb300] text-[#f7f0e6]'
                : 'border-transparent text-[#a99b8b] hover:text-[#f7f0e6]'"
            >
              <lucide-icon name="map-pin" class="w-4 h-4 shrink-0" [strokeWidth]="2"></lucide-icon>
              <span>Elegir en mapa</span>
            </button>
          </div>

          <!-- Acción GPS: primario si aún no hay ubicación; enlace de texto si ya fue capturada -->
          @if (deliveryInputMode() === 'gps') {
            @if (!capturedLocation()) {
              <button
                type="button"
                (click)="requestLocation.emit()"
                [disabled]="geoStatus() === 'requesting'"
                class="w-full menu-btn-primary text-sm"
              >
                @if (geoStatus() === 'requesting') {
                  <lucide-icon name="loader" class="h-5 w-5 animate-spin"></lucide-icon>
                  <span>Verificando ubicación</span>
                } @else {
                  <lucide-icon name="crosshair" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
                  <span>Obtener mi ubicación GPS</span>
                }
              </button>
            } @else {
              <div class="flex justify-end">
                <button
                  type="button"
                  (click)="requestLocation.emit()"
                  [disabled]="geoStatus() === 'requesting'"
                  class="menu-btn-tertiary !min-h-[36px] px-2.5 text-xs text-[#ffb300]"
                >
                  <lucide-icon name="crosshair" class="h-4 w-4" [strokeWidth]="2"></lucide-icon>
                  <span>{{ geoStatus() === 'requesting' ? 'Actualizando' : 'Actualizar ubicación' }}</span>
                </button>
              </div>
            }
          }

          <!-- Mini mapa interactivo Leaflet + OSM (encima del bloque de estado) -->
          @if (deliveryInputMode() === 'manual' || capturedLocation() || mapVisible()) {
            <app-delivery-map-picker
              [localLat]="localLat()"
              [localLng]="localLng()"
              [pinLat]="capturedLocation()?.latitude ?? null"
              [pinLng]="capturedLocation()?.longitude ?? null"
              [zones]="zones()"
              [showZones]="!isFixedFeeMode()"
              (pinChanged)="pinChanged.emit($event)"
              (addressResolved)="addressResolved.emit($event)"
            ></app-delivery-map-picker>
          }
          </div>

          <!-- BLOQUE COMPACTO DE ESTADO (12px debajo del mapa y 16px arriba de Calle y número) -->
          @let state = consolidatedLocationState();
          <div
            #statusBlock
            [attr.role]="state.tone === 'error' ? 'alert' : 'status'"
            [attr.aria-live]="state.tone === 'error' ? 'assertive' : 'polite'"
            class="mt-3 mb-4 min-h-[56px] rounded-2xl px-4 py-3 border text-xs space-y-2.5"
            [ngClass]="{
              'bg-emerald-500/12 border-emerald-400/40 text-emerald-100': state.tone === 'success',
              'bg-amber-500/12 border-amber-400/40 text-amber-100': state.tone === 'warning',
              'bg-red-500/14 border-red-400/45 text-red-100': state.tone === 'error',
              'bg-[#1c1612] border-[#ffe8cc]/20 text-[#d1c4b4]': state.tone === 'pending' || state.tone === 'info'
            }"
          >
            <div class="grid grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-3">
              <lucide-icon
                [name]="state.icon"
                class="w-5 h-5 shrink-0"
                [class.animate-spin]="state.spinning"
                [ngClass]="{
                  'text-emerald-300': state.tone === 'success',
                  'text-[#ffb300]': state.tone === 'warning' || state.tone === 'pending' || state.tone === 'info',
                  'text-red-300': state.tone === 'error'
                }"
                [strokeWidth]="2"
              ></lucide-icon>
              <div class="min-w-0">
                <p class="font-bold text-sm leading-tight truncate text-[#f7f0e6]">{{ state.title }}</p>
                <p class="leading-snug mt-0.5 line-clamp-2 opacity-95">{{ state.message }}</p>
              </div>
              @if (state.showToggleZones && !isFixedFeeMode()) {
                <button
                  type="button"
                  (click)="zonesModalOpen.set(!zonesModalOpen())"
                  class="text-xs font-bold text-[#ffb300] hover:underline shrink-0 whitespace-nowrap cursor-pointer min-h-[36px] px-1"
                >
                  {{ zonesModalOpen() ? 'Ocultar zonas' : 'Ver zonas' }}
                </button>
              } @else {
                <span></span>
              }
            </div>

            @if (state.showSwitchToPickup || state.showRetryGps || state.showManualSwitch || state.showLowAccuracyActions || state.showAddProducts) {
              <div class="flex flex-wrap gap-2 pl-8">
                @if (state.showSwitchToPickup) {
                  <button
                    type="button"
                    (click)="switchToPickup.emit()"
                    class="menu-btn-secondary px-3 text-xs"
                  >
                    Cambiar a Para llevar
                  </button>
                }
                @if (state.showRetryGps) {
                  <button
                    type="button"
                    (click)="requestLocation.emit()"
                    class="menu-btn-secondary px-3 text-xs"
                  >
                    Reintentar GPS
                  </button>
                }
                @if (state.showManualSwitch) {
                  <button
                    type="button"
                    (click)="selectDeliveryMode('manual')"
                    class="menu-btn-secondary px-3 text-xs"
                  >
                    Elegir en mapa
                  </button>
                }
                @if (state.showLowAccuracyActions) {
                  <button
                    type="button"
                    (click)="selectDeliveryMode('manual'); mapVisible.set(true)"
                    class="menu-btn-secondary px-3 text-xs"
                  >
                    Ajustar en mapa
                  </button>
                  <button
                    type="button"
                    (click)="ackLowAccuracy.emit()"
                    class="menu-btn-tertiary px-3 text-xs text-[#f7f0e6]"
                  >
                    Así está bien
                  </button>
                }
                @if (state.showAddProducts) {
                  <button
                    type="button"
                    (click)="addMoreProducts.emit()"
                    class="menu-btn-secondary px-3 text-xs"
                  >
                    Agregar más productos
                  </button>
                }
              </div>
            }
          </div>

          <!-- Lista de zonas de cobertura (solo modo por zonas) -->
          @if (!isFixedFeeMode() && zonesModalOpen() && zones().length > 0) {
            <div class="rounded-xl bg-[#1c1612] border border-[#ffe8cc]/18 p-3.5 space-y-2 text-xs tabular-nums">
              <p class="font-bold text-[#f7f0e6]">Zonas de reparto activas</p>
              @for (z of zones(); track z.id) {
                <div class="flex items-center justify-between gap-2 py-1 border-t border-[#ffe8cc]/10 first:border-t-0">
                  <span class="text-[#f7f0e6] font-medium">{{ z.nombre }}</span>
                  <span class="text-[#d1c4b4]">
                    Envío \${{ z.costo_envio }} · Mín \${{ z.pedido_minimo }} · ~{{ z.tiempo_estimado_min }} min
                  </span>
                </div>
              }
            </div>
          }

          <!-- Coordenadas técnicas: SOLO para staff operativo -->
          @if (isStaffSession() && capturedLocation(); as loc) {
            <details class="text-xs text-[#a99b8b]">
              <summary class="cursor-pointer hover:text-[#f7f0e6] py-1">Ver coordenadas técnicas</summary>
              <div class="pt-1 flex items-center justify-between gap-2 tabular-nums">
                <span>{{ loc.latitude.toFixed(5) }}, {{ loc.longitude.toFixed(5) }}@if (loc.accuracy) { (±{{ loc.accuracy.toFixed(0) }} m) }</span>
                <button type="button" (click)="openGoogleMaps.emit()" class="text-[#ffb300] font-semibold hover:underline cursor-pointer">
                  Abrir en Google Maps
                </button>
              </div>
            </details>
          }

          <!-- Direcciones guardadas -->
          @if (isCustomerSession() && savedAddresses().length > 0) {
            <div class="space-y-1.5">
              <span class="block text-[13px] font-medium text-[#d1c4b4]">Mis direcciones guardadas</span>
              <div class="flex flex-wrap gap-2">
                @for (addr of savedAddresses(); track addr.id) {
                  <button
                    type="button"
                    (click)="selectSavedAddress.emit(addr)"
                    class="menu-btn-secondary px-3 text-xs"
                  >
                    {{ addr.etiqueta }}{{ addr.es_principal ? ' · Principal' : '' }}
                  </button>
                }
              </div>
            </div>
          }

          @if (autoFilledAddress()) {
            <p class="text-xs text-[#ffb300] flex items-center gap-1.5 font-medium" role="status">
              <lucide-icon name="info" class="w-4 h-4 shrink-0" [strokeWidth]="2"></lucide-icon>
              <span>Completamos tu dirección; revísala antes de continuar.</span>
            </p>
          }

          <!-- Campos separados de dirección (placeholders neutros, iconos 14px, pl-11) -->
          <div class="space-y-3">
            <div class="space-y-1.5">
              <label for="checkout-calle-input" class="block text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
                Calle y número
              </label>
              <div class="relative">
                <span class="absolute inset-y-0 left-0 w-11 flex items-center justify-center pointer-events-none text-[#a99b8b]" aria-hidden="true">
                  <lucide-icon name="home" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
                </span>
                <input
                  id="checkout-calle-input"
                  type="text"
                  autocomplete="street-address"
                  autocapitalize="words"
                  enterKeyHint="next"
                  formControlName="calle"
                  placeholder="Ej. Av. Juárez 120"
                  class="menu-input pl-11 pr-3.5 text-base"
                  [ngClass]="isInvalid('calle') ? 'menu-input-error' : ''"
                />
              </div>
              @if (isInvalid('calle')) {
                <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                  <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                  <span>Ingresa tu calle y número o selecciona un punto en el mapa.</span>
                </p>
              }
            </div>

            <div class="space-y-1.5">
              <label for="checkout-colonia-input" class="block text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
                Colonia o barrio
              </label>
              <div class="relative">
                <span class="absolute inset-y-0 left-0 w-11 flex items-center justify-center pointer-events-none text-[#a99b8b]" aria-hidden="true">
                  <lucide-icon name="map-pin" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
                </span>
                <input
                  id="checkout-colonia-input"
                  type="text"
                  autocomplete="address-level2"
                  autocapitalize="words"
                  enterKeyHint="next"
                  formControlName="colonia"
                  placeholder="Ej. Col. Centro"
                  class="menu-input pl-11 pr-3.5 text-base"
                  [ngClass]="isInvalid('colonia') ? 'menu-input-error' : ''"
                />
              </div>
              @if (isInvalid('colonia')) {
                <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                  <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                  <span>Ingresa tu colonia o barrio.</span>
                </p>
              }
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <label for="checkout-referencias-input" class="text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
                  Referencias
                </label>
                <span class="text-xs text-[#a99b8b] tabular-nums">
                  {{ (form().get('referencias')?.value || '').length }}/300
                </span>
              </div>
              <textarea
                id="checkout-referencias-input"
                rows="2"
                maxlength="300"
                autocapitalize="sentences"
                enterKeyHint="next"
                formControlName="referencias"
                placeholder="Color de fachada, portón o entre calles"
                class="menu-input px-3.5 py-2.5 text-base resize-none"
                [ngClass]="isInvalid('referencias') ? 'menu-input-error' : ''"
              ></textarea>
              @if (isInvalid('referencias')) {
                <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                  <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                  <span>Agrega una referencia para ayudar al repartidor a ubicarte.</span>
                </p>
              }
            </div>
          </div>
        </section>
      }

      <!-- SUB-SECCIÓN: DATOS DE CONTACTO -->
      <section class="space-y-3 pt-4 border-t border-[#ffe8cc]/14">
        <h4 class="text-base font-semibold text-[#f7f0e6]">
          Datos de contacto
        </h4>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <label for="checkout-nombre-input" class="block text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
              Nombre completo
            </label>
            <div class="relative">
              <span class="absolute inset-y-0 left-0 w-11 flex items-center justify-center pointer-events-none text-[#a99b8b]" aria-hidden="true">
                <lucide-icon name="user" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
              </span>
              <input
                id="checkout-nombre-input"
                type="text"
                autocomplete="name"
                autocapitalize="words"
                enterKeyHint="next"
                formControlName="nombre"
                placeholder="Tu nombre"
                class="menu-input pl-11 pr-3.5 text-base"
                [ngClass]="isInvalid('nombre') ? 'menu-input-error' : ''"
              />
            </div>
            @if (isInvalid('nombre')) {
              <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                <span>Ingresa tu nombre completo.</span>
              </p>
            }
          </div>

          <div class="space-y-1.5">
            <label for="checkout-tel-input" class="block text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
              Teléfono (WhatsApp)
            </label>
            <div class="relative">
              <span class="absolute inset-y-0 left-0 w-11 flex items-center justify-center pointer-events-none text-[#a99b8b]" aria-hidden="true">
                <lucide-icon name="phone" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
              </span>
              <input
                id="checkout-tel-input"
                type="tel"
                inputmode="tel"
                autocomplete="tel"
                enterKeyHint="next"
                formControlName="telefono"
                (input)="phoneInput.emit($event)"
                placeholder="951 123 4567"
                class="menu-input pl-11 pr-3.5 text-base tabular-nums"
                [ngClass]="isInvalid('telefono') ? 'menu-input-error' : ''"
              />
            </div>
            @if (isInvalid('telefono')) {
              <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
                <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
                <span>Ingresa un número válido de 10 dígitos.</span>
              </p>
            }
          </div>
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="checkout-email-input" class="text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
              Correo electrónico
            </label>
            <span class="text-xs text-[#a99b8b]">Opcional</span>
          </div>
          <div class="relative">
            <span class="absolute inset-y-0 left-0 w-11 flex items-center justify-center pointer-events-none text-[#a99b8b]" aria-hidden="true">
              <lucide-icon name="mail" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
            </span>
            <input
              id="checkout-email-input"
              type="email"
              inputmode="email"
              autocomplete="email"
              enterKeyHint="next"
              formControlName="email"
              placeholder="correo@ejemplo.com"
              class="menu-input pl-11 pr-3.5 text-base"
              [ngClass]="isInvalid('email') ? 'menu-input-error' : ''"
            />
          </div>
          @if (isInvalid('email')) {
            <p class="text-xs text-red-300 font-medium flex items-center gap-1.5" role="alert">
              <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0"></lucide-icon>
              <span>Ingresa un correo electrónico válido.</span>
            </p>
          }
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="checkout-nota-input" class="text-[13px] sm:text-sm font-medium text-[#d1c4b4]">
              Comentarios para tu pedido
            </label>
            <span class="text-xs text-[#a99b8b] tabular-nums">
              Opcional · {{ (form().get('nota_general')?.value || '').length }}/500
            </span>
          </div>
          <textarea
            id="checkout-nota-input"
            formControlName="nota_general"
            maxlength="500"
            enterKeyHint="done"
            placeholder="Ej. traer cambio de $500"
            rows="2"
            class="menu-input px-3.5 py-2.5 text-base resize-none"
          ></textarea>
        </div>
      </section>
    </form>
  `
})
export class CheckoutDataStepComponent {
  form = input.required<FormGroup>();
  serviceCode = input.required<ServiceCode>();
  geoStatus = input.required<'idle' | 'requesting' | 'success' | 'denied' | 'error'>();
  capturedLocation = input<OrderRequestLocation | null>(null);
  manualAddressMode = input<boolean>(false);
  isCustomerSession = input<boolean>(false);
  isStaffSession = input<boolean>(false);
  staffRole = input<string | null>(null);
  qrTable = input<QrTableSessionContext | null>(null);
  savedAddresses = input<CustomerAddress[]>([]);
  deliveryQuote = input<DeliveryQuote | null>(null);
  zones = input<DeliveryZone[]>([]);
  localLat = input<number>(16.8242389);
  localLng = input<number>(-96.7835369);
  lowAccuracyAcknowledged = input<boolean>(false);
  storeAddress = input<string>('');
  pickupEtaMinutes = input<number>(25);
  isFixedFeeMode = input<boolean>(false);
  shippingFeeAmount = input<number>(0);
  fixedFeeMessage = input<string>('');
  autoFilledAddress = input<boolean>(false);

  @ViewChild('statusBlock') statusBlock?: ElementRef<HTMLElement>;

  requestLocation = output<void>();
  enableManualAddress = output<void>();
  selectMode = output<'gps' | 'manual'>();
  openGoogleMaps = output<void>();
  exitQrMode = output<void>();
  selectSavedAddress = output<CustomerAddress>();
  pinChanged = output<MapPinEvent>();
  addressResolved = output<ReverseGeocodeResult>();
  switchToPickup = output<void>();
  ackLowAccuracy = output<void>();
  addMoreProducts = output<void>();
  phoneInput = output<Event>();

  readonly zonesModalOpen = signal(false);
  readonly mapVisible = signal(false);

  private lastStatusTitle = '';

  constructor() {
    effect(() => {
      const s = this.consolidatedLocationState();
      if (this.lastStatusTitle && s.title !== this.lastStatusTitle) {
        const el = this.statusBlock?.nativeElement;
        if (el && typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
      }
      this.lastStatusTitle = s.title;
    });
  }

  protected readonly deliveryInputMode = computed<'gps' | 'manual'>(() =>
    this.manualAddressMode() ? 'manual' : 'gps'
  );

  protected readonly consolidatedLocationState = computed(() => {
    const status = this.geoStatus();
    const loc = this.capturedLocation();
    const quote = this.deliveryQuote();
    const manual = this.manualAddressMode();
    const accuracy = loc?.accuracy ?? 0;
    const fixedMode = this.isFixedFeeMode();

    if (fixedMode) {
      const fee = Math.max(0, Number(this.shippingFeeAmount() || 0));
      const feeLabel = fee === 0 ? 'Sin costo' : `$${fee.toFixed(2)}`;
      if (quote?.cumple_pedido_minimo === false) {
        return {
          tone: 'warning' as const,
          icon: 'alert-triangle',
          spinning: false,
          title: 'Pedido mínimo no alcanzado',
          message: `Te faltan $${Number(quote.faltante_pedido_minimo ?? 0).toFixed(2)} en productos para pedir a domicilio.`,
          showSwitchToPickup: true,
          showRetryGps: false,
          showManualSwitch: false,
          showToggleZones: false,
          showLowAccuracyActions: false,
          showAddProducts: true
        };
      }
      if (quote?.aviso_distancia_lejana && quote.distancia_km != null) {
        return {
          tone: 'warning' as const,
          icon: 'alert-triangle',
          spinning: false,
          title: `Ubicación a ${quote.distancia_km} km`,
          message: `Envío a domicilio · ${feeLabel}. Tu pedido puede tardar más por la distancia.`,
          showSwitchToPickup: false,
          showRetryGps: false,
          showManualSwitch: false,
          showToggleZones: false,
          showLowAccuracyActions: false,
          showAddProducts: false
        };
      }
      if (loc) {
        return {
          tone: 'success' as const,
          icon: 'check-circle',
          spinning: false,
          title: 'Ubicación marcada',
          message: fee === 0
            ? 'Envío gratis aplicado a tu pedido.'
            : `Envío a domicilio · ${feeLabel}, se suma a tu total.`,
          showSwitchToPickup: false,
          showRetryGps: false,
          showManualSwitch: false,
          showToggleZones: false,
          showLowAccuracyActions: false,
          showAddProducts: false
        };
      }
      return {
        tone: 'pending' as const,
        icon: 'info',
        spinning: false,
        title: `Envío a domicilio · ${feeLabel}`,
        message: fee === 0
          ? 'Tu pedido no tiene costo de envío.'
          : 'Es un costo adicional que se suma al total de tu pedido.',
        showSwitchToPickup: false,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: false,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (status === 'requesting') {
      return {
        tone: 'info' as const,
        icon: 'loader',
        spinning: true,
        title: 'Verificando ubicación',
        message: 'Calculando si llegamos a tu dirección.',
        showSwitchToPickup: false,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: false,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (status === 'denied') {
      return {
        tone: 'warning' as const,
        icon: 'alert-triangle',
        spinning: false,
        title: 'Sin permiso de ubicación',
        message: 'Activa el permiso o elige tu ubicación en el mapa.',
        showSwitchToPickup: false,
        showRetryGps: true,
        showManualSwitch: !manual,
        showToggleZones: false,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (status === 'error') {
      return {
        tone: 'warning' as const,
        icon: 'alert-triangle',
        spinning: false,
        title: 'No logramos ubicarte',
        message: 'Intenta de nuevo o ajusta tu pin en el mapa.',
        showSwitchToPickup: false,
        showRetryGps: true,
        showManualSwitch: !manual,
        showToggleZones: false,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (quote?.error_code === 'OUT_OF_COVERAGE') {
      return {
        tone: 'error' as const,
        icon: 'x-circle',
        spinning: false,
        title: 'Fuera de cobertura',
        message: `Aún no llegamos a esta ubicación (${quote.distancia_km ?? '?'} km del local).`,
        showSwitchToPickup: true,
        showRetryGps: false,
        showManualSwitch: true,
        showToggleZones: true,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (quote?.status === 'success' && quote.cumple_pedido_minimo === false) {
      return {
        tone: 'warning' as const,
        icon: 'alert-triangle',
        spinning: false,
        title: 'Pedido mínimo no alcanzado',
        message: `Te faltan $${Number(quote.faltante_pedido_minimo ?? 0).toFixed(2)} en productos para ${quote.zona_nombre}.`,
        showSwitchToPickup: true,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: false,
        showLowAccuracyActions: false,
        showAddProducts: true
      };
    }

    if (quote?.status === 'success' && accuracy > 100 && !this.lowAccuracyAcknowledged()) {
      return {
        tone: 'warning' as const,
        icon: 'alert-triangle',
        spinning: false,
        title: 'Ubicación aproximada',
        message: `Tu señal es aproximada (±${Math.round(accuracy)} m). Confírmala o ajusta el pin.`,
        showSwitchToPickup: false,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: false,
        showLowAccuracyActions: true,
        showAddProducts: false
      };
    }

    if (quote?.status === 'success' && quote.en_borde_cobertura) {
      return {
        tone: 'warning' as const,
        icon: 'alert-triangle',
        spinning: false,
        title: 'Al límite de nuestra zona',
        message: `${quote.distancia_km} km · Envío ${quote.envio_gratis ? 'gratis' : '$' + quote.costo_envio_final} · ~${quote.tiempo_estimado_min} min.`,
        showSwitchToPickup: false,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: true,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (quote?.status === 'success') {
      return {
        tone: 'success' as const,
        icon: 'check-circle',
        spinning: false,
        title: 'Dentro de cobertura',
        message: `${quote.envio_gratis ? 'Envío gratis' : 'Envío $' + quote.costo_envio_final} · ~${quote.tiempo_estimado_min} min (${quote.zona_nombre}).`,
        showSwitchToPickup: false,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: true,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    if (manual && !loc) {
      return {
        tone: 'pending' as const,
        icon: 'info',
        spinning: false,
        title: 'Envío por confirmar',
        message: 'Ajusta el pin en el mapa o confirmaremos el envío por WhatsApp.',
        showSwitchToPickup: false,
        showRetryGps: false,
        showManualSwitch: false,
        showToggleZones: true,
        showLowAccuracyActions: false,
        showAddProducts: false
      };
    }

    return {
      tone: 'pending' as const,
      icon: 'map-pin',
      spinning: false,
      title: 'Falta confirmar',
      message: 'Comparte tu GPS o elige tu ubicación en el mapa para cotizar el envío.',
      showSwitchToPickup: false,
      showRetryGps: false,
      showManualSwitch: false,
      showToggleZones: true,
      showLowAccuracyActions: false,
      showAddProducts: false
    };
  });

  selectDeliveryMode(mode: 'gps' | 'manual'): void {
    this.selectMode.emit(mode);
    if (mode === 'manual') {
      this.enableManualAddress.emit();
      this.mapVisible.set(true);
    }
  }

  isInvalid(controlName: string): boolean {
    const ctrl = this.form().get(controlName);
    return Boolean(ctrl && ctrl.invalid && ctrl.touched);
  }
}
