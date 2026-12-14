import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormGroup } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { ServiceCode } from '../../public-checkout';
import { OrderRequestLocation } from '@core/models/order.model';
import { QrTableSessionContext } from '@core/services/qr-table-session.service';
import type { CustomerAddress, DeliveryQuote } from '@core/models/growth.model';

@Component({
  selector: 'app-checkout-data-step',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink, LucideAngularModule],
  template: `
    <form [formGroup]="form()" class="space-y-4">
      @if (isCustomerSession()) {
        <div class="bg-emerald-50/80 border border-emerald-200 px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-2 text-emerald-900 font-medium">
            <lucide-icon name="user-check" class="w-4 h-4 text-emerald-600 shrink-0"></lucide-icon>
            <span>Datos sincronizados con tu cuenta Nórdicos.</span>
          </div>
          <a
            routerLink="/mi-cuenta"
            class="text-[11px] font-bold text-emerald-700 hover:underline shrink-0"
          >
            Mi Cuenta
          </a>
        </div>
      } @else {
        <div class="bg-white/70 border border-[#E2D7B7] px-3.5 py-2.5 rounded-2xl flex items-center justify-between gap-2 text-[11px] text-gray-600">
          <span>Pedido rápido sin cuenta.</span>
          <a
            routerLink="/auth/log-in"
            [queryParams]="{ returnUrl: '/menu' }"
            class="font-bold text-orange-600 hover:underline shrink-0"
          >
            ¿Tienes cuenta? Inicia sesión
          </a>
        </div>
      }
      
      <!-- SUB-SECCIÓN: COMEDOR / MESA -->
      @if (serviceCode() === 'mesa') {
        @if (qrTable(); as qr) {
          <div
            class="bg-orange-50/90 border border-orange-300 p-3.5 rounded-2xl space-y-2.5 animate-in fade-in duration-200"
            data-testid="checkout-qr-mesa-badge"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="flex items-center gap-2.5">
                <div class="w-9 h-9 rounded-xl bg-orange-500 text-white flex items-center justify-center shrink-0">
                  <lucide-icon name="qr-code" class="w-4 h-4"></lucide-icon>
                </div>
                <div>
                  <p class="text-xs font-black text-gray-900">
                    Mesa {{ qr.numero }}{{ qr.zona_nombre ? ' (' + qr.zona_nombre + ')' : '' }}
                  </p>
                  <p class="text-[11px] text-gray-600">
                    Mesa verificada por QR · Servicio En mesa bloqueado para tu seguridad.
                  </p>
                </div>
              </div>
            </div>

            <button
              type="button"
              (click)="exitQrMode.emit()"
              data-testid="checkout-exit-qr-btn"
              class="w-full py-2 px-3 rounded-xl bg-white hover:bg-orange-100 border border-orange-300 text-[11px] font-bold text-orange-800 transition cursor-pointer"
            >
              Cambiar a Para llevar / Delivery
            </button>
          </div>
        } @else {
          <div class="bg-orange-50/60 border border-orange-200/80 p-3.5 rounded-2xl space-y-2 animate-in fade-in duration-200">
            <label class="block text-xs font-bold text-gray-800">
              Número de Mesa <span class="text-orange-600">*</span>
            </label>
            <div class="relative">
              <lucide-icon name="utensils" class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"></lucide-icon>
              <input 
                type="text" 
                formControlName="numero_mesa" 
                placeholder="Ej: Mesa 4 o Barra 2" 
                class="w-full pl-11 pr-4 py-2.5 bg-white rounded-xl border text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none"
                [class.border-red-400]="form().get('numero_mesa')?.invalid && form().get('numero_mesa')?.touched"
                [class.border-[#E2D7B7]]="!form().get('numero_mesa')?.invalid || !form().get('numero_mesa')?.touched"
              />
            </div>
            @if (form().get('numero_mesa')?.invalid && form().get('numero_mesa')?.touched) {
              <p class="text-[11px] text-red-600 font-medium flex items-center gap-1.5 animate-in fade-in">
                <lucide-icon name="alert-circle" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
                <span>Por favor indica tu número de mesa.</span>
              </p>
            }
            <p class="text-[11px] text-gray-500">Indícanos en qué mesa estás sentado para llevártelo directamente.</p>
          </div>
        }
      }

      <!-- SUB-SECCIÓN: SERVICIO A DOMICILIO (GPS & DIRECCIÓN) -->
      @if (serviceCode() === 'delivery') {
        <div class="space-y-3 bg-white p-4 rounded-2xl border border-[#E2D7B7] shadow-xs animate-in fade-in duration-200">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-gray-800 flex items-center gap-1.5">
              <lucide-icon name="map-pin" class="w-4 h-4 text-orange-500"></lucide-icon>
              <span>Ubicación de Entrega <span class="text-orange-600">*</span></span>
            </span>
            @if (geoStatus() === 'success') {
              <span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                ✓ Ubicación actual capturada
              </span>
            } @else {
              <span class="text-[10px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">
                Requiere confirmar ubicación actual
              </span>
            }
          </div>

          <p class="text-[11px] text-gray-500">
            Para evitar entregas en un punto anterior, confirma tu ubicación GPS actual o elige envío solo con dirección escrita.
          </p>

          <!-- Botón de Captura GPS -->
          <button 
            type="button" 
            (click)="requestLocation.emit()" 
            [disabled]="geoStatus() === 'requesting'"
            class="w-full py-3 px-4 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition active:scale-98 cursor-pointer touch-manipulation"
            [ngClass]="{
              'bg-orange-500 hover:bg-orange-600 text-white shadow-sm': geoStatus() !== 'success',
              'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300': geoStatus() === 'success'
            }"
          >
            @if (geoStatus() === 'requesting') {
              <lucide-icon name="loader" class="h-4 w-4 animate-spin"></lucide-icon>
              <span>Obteniendo coordenadas GPS...</span>
            } @else if (geoStatus() === 'success') {
              <lucide-icon name="check" class="h-4 w-4 text-emerald-600"></lucide-icon>
              <span>Actualizar mi ubicación actual</span>
            } @else {
              <lucide-icon name="navigation" class="h-4 w-4"></lucide-icon>
              <span>Usar mi ubicación actual (GPS automático)</span>
            }
          </button>

          <!-- Feedback de Ubicación Capturada -->
          @if (capturedLocation(); as loc) {
            <div class="p-3 bg-emerald-50/50 border border-emerald-200 rounded-xl text-xs space-y-1">
              <div class="flex items-center justify-between text-emerald-800 font-semibold text-[11px]">
                <span>Coordenadas: {{ loc.latitude.toFixed(5) }}, {{ loc.longitude.toFixed(5) }}</span>
                @if (loc.accuracy) {
                  <span class="text-[10px] text-gray-500">(±{{ loc.accuracy.toFixed(0) }}m)</span>
                }
              </div>
              <button 
                type="button" 
                (click)="openGoogleMaps.emit()"
                class="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:underline pt-0.5"
              >
                <lucide-icon name="external-link" class="w-3 h-3"></lucide-icon>
                <span>Ver en Google Maps</span>
              </button>
            </div>
          }

          @if (isCustomerSession() && savedAddresses().length > 0) {
            <div class="space-y-1.5 pt-1">
              <span class="block text-[11px] font-bold text-gray-600">Mis direcciones guardadas:</span>
              <div class="flex flex-wrap gap-1.5">
                @for (addr of savedAddresses(); track addr.id) {
                  <button
                    type="button"
                    (click)="selectSavedAddress.emit(addr)"
                    class="px-2.5 py-1 rounded-full bg-orange-50 hover:bg-orange-100 border border-orange-200 text-[11px] font-bold text-orange-800 transition cursor-pointer"
                  >
                    {{ addr.etiqueta }}{{ addr.es_principal ? ' ★' : '' }}
                  </button>
                }
              </div>
            </div>
          }

          @if (deliveryQuote(); as quote) {
            <div
              class="rounded-xl p-2.5 text-[11px] border"
              [class]="quote.status === 'success' && quote.cumple_pedido_minimo
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'"
            >
              @if (quote.status === 'success') {
                <p class="font-bold">
                  {{ quote.zona_nombre }} ({{ quote.distancia_km }} km) ·
                  {{ quote.envio_gratis ? 'Envío GRATIS' : ('Envío: $' + quote.costo_envio_final) }}
                </p>
                @if (!quote.cumple_pedido_minimo) {
                  <p class="text-red-700 mt-0.5">
                    Pedido mínimo de zona: \${{ quote.pedido_minimo }} (faltan \${{ quote.faltante_pedido_minimo }}).
                  </p>
                }
              } @else if (quote.error_code === 'OUT_OF_COVERAGE') {
                <p class="font-bold">{{ quote.message }}</p>
              }
            </div>
          }

          <!-- Modo Manual o Campos de Dirección -->
          <div class="space-y-2 pt-1 border-t border-gray-100">
            <div class="flex items-center justify-between">
              <label class="block text-xs font-bold text-gray-700">
                Dirección Escrita / Referencias <span class="text-orange-600">*</span>
              </label>
              @if (!manualAddressMode() && geoStatus() !== 'success') {
                <button 
                  type="button" 
                  (click)="enableManualAddress.emit()" 
                  class="text-[11px] font-semibold text-orange-600 hover:underline cursor-pointer"
                >
                  {{ form().get('direccion')?.value ? 'Confirmar solo con dirección escrita (sin GPS)' : 'Prefiero escribir mi dirección' }}
                </button>
              } @else if (manualAddressMode() && geoStatus() !== 'success') {
                <span class="text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                  Solo dirección escrita confirmada
                </span>
              }
            </div>

            <div class="relative">
              <lucide-icon name="map-pin" class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"></lucide-icon>
              <input 
                type="text" 
                formControlName="direccion" 
                placeholder="Calle, número exterior/interior, colonia..." 
                class="w-full pl-11 pr-3.5 py-2.5 bg-white rounded-xl border text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none"
                [class.border-red-400]="form().get('direccion')?.invalid && form().get('direccion')?.touched"
                [class.border-[#E2D7B7]]="!form().get('direccion')?.invalid || !form().get('direccion')?.touched"
              />
            </div>
            @if (form().get('direccion')?.invalid && form().get('direccion')?.touched) {
              <p class="text-[11px] text-red-600 font-medium flex items-center gap-1.5 animate-in fade-in">
                <lucide-icon name="alert-circle" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
                <span>Por favor ingresa tu dirección de entrega o usa tu GPS actual.</span>
              </p>
            }

            <div class="relative">
              <lucide-icon name="info" class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"></lucide-icon>
              <input 
                type="text" 
                formControlName="referencias" 
                placeholder="Referencias (Ej: portón blanco, junto a la tienda...)" 
                class="w-full pl-11 pr-3.5 py-2.5 bg-white rounded-xl border text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none border-[#E2D7B7]"
              />
            </div>
          </div>
        </div>
      }

      <!-- SUB-SECCIÓN: DATOS DE CONTACTO GENERALES -->
      <div class="space-y-3 pt-1">
        <h4 class="text-xs font-bold text-gray-400 uppercase tracking-wider">
          Datos de Contacto
        </h4>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <!-- Nombre -->
          <div class="space-y-1">
            <label class="block text-[11px] font-bold text-gray-700">
              Nombre Completo <span class="text-orange-600">*</span>
            </label>
            <div class="relative">
              <lucide-icon name="user" class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"></lucide-icon>
              <input 
                type="text" 
                formControlName="nombre" 
                placeholder="Tu nombre completo" 
                class="w-full pl-11 pr-3.5 py-2.5 bg-white rounded-xl border text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none"
                [class.border-red-400]="form().get('nombre')?.invalid && form().get('nombre')?.touched"
                [class.border-[#E2D7B7]]="!form().get('nombre')?.invalid || !form().get('nombre')?.touched"
              />
            </div>
            @if (form().get('nombre')?.invalid && form().get('nombre')?.touched) {
              <p class="text-[11px] text-red-600 font-medium flex items-center gap-1.5 animate-in fade-in">
                <lucide-icon name="alert-circle" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
                <span>Por favor ingresa tu nombre completo.</span>
              </p>
            }
          </div>

          <!-- Teléfono / WhatsApp -->
          <div class="space-y-1">
            <label class="block text-[11px] font-bold text-gray-700">
              Teléfono (WhatsApp) <span class="text-orange-600">*</span>
            </label>
            <div class="relative">
              <lucide-icon name="phone" class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"></lucide-icon>
              <input 
                type="tel" 
                formControlName="telefono" 
                placeholder="10 dígitos (Ej: 951 123 4567)" 
                class="w-full pl-11 pr-3.5 py-2.5 bg-white rounded-xl border text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none"
                [class.border-red-400]="form().get('telefono')?.invalid && form().get('telefono')?.touched"
                [class.border-[#E2D7B7]]="!form().get('telefono')?.invalid || !form().get('telefono')?.touched"
              />
            </div>
            @if (form().get('telefono')?.invalid && form().get('telefono')?.touched) {
              <p class="text-[11px] text-red-600 font-medium flex items-center gap-1.5 animate-in fade-in">
                <lucide-icon name="alert-circle" class="w-3.5 h-3.5 shrink-0"></lucide-icon>
                <span>Ingresa un número de WhatsApp válido (10 dígitos).</span>
              </p>
            }
          </div>
        </div>

        <!-- Correo Electrónico (Opcional) -->
        <div class="space-y-1">
          <label class="block text-[11px] font-semibold text-gray-500 flex items-center justify-between">
            <span>Correo Electrónico</span>
            <span class="text-[10px] text-gray-400">Opcional</span>
          </label>
          <div class="relative">
            <lucide-icon name="mail" class="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none"></lucide-icon>
            <input 
              type="email" 
              formControlName="email" 
              placeholder="Para enviarte copia del recibo" 
              class="w-full pl-11 pr-3.5 py-2.5 bg-white rounded-xl border text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none border-[#E2D7B7]"
            />
          </div>
        </div>

        <!-- Nota General del Pedido -->
        <div class="space-y-1">
          <label class="block text-[11px] font-semibold text-gray-500 flex items-center justify-between">
            <span>Comentarios Adicionales</span>
            <span class="text-[10px] text-gray-400">Opcional</span>
          </label>
          <textarea 
            formControlName="nota_general" 
            placeholder="Ej: traer cambio de $500, tocar el timbre fuerte..." 
            rows="2"
            class="w-full p-2.5 bg-white rounded-xl border border-[#E2D7B7] text-xs focus:ring-2 focus:ring-orange-500/20 focus:border-orange-500 transition outline-none resize-none"
          ></textarea>
        </div>
      </div>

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
  qrTable = input<QrTableSessionContext | null>(null);
  savedAddresses = input<CustomerAddress[]>([]);
  deliveryQuote = input<DeliveryQuote | null>(null);

  requestLocation = output<void>();
  enableManualAddress = output<void>();
  openGoogleMaps = output<void>();
  exitQrMode = output<void>();
  selectSavedAddress = output<CustomerAddress>();
}
