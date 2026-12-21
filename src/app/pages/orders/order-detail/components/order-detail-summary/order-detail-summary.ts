import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { OrderRequestLocation } from '@core/models/order.model';
import { parseLocationMetadata, getGoogleMapsUrl, getDeliveryWhatsAppShareUrl } from '@core/utils/order-location.utils';
import { formatServiceDisplayName } from '@core/utils/text-format.utils';
import { OrderPolicy } from '@core/domain/order/order.policy';
import { ServiceTypeCode, UserRole } from '@core/domain/order/order.types';
import { validateServiceTypePrerequisites } from '@core/domain/order/order.state-machine';
import { TablesService } from '@core/services/tables.service';

export interface ServiceTypeChangeEvent {
  serviceTypeId: number;
  serviceCode: ServiceTypeCode;
  serviceName: string;
  mesaId?: number | null;
  numeroMesa?: string | null;
  numeroComensales?: number | null;
  direccionEntrega?: string | null;
  referencias?: string | null;
}

export interface OrderClientUpdateEvent {
  clientId: number;
  nombre: string;
  telefono?: string | null;
  email?: string | null;
  direccion?: string | null;
}

@Component({
  selector: 'app-order-detail-summary',
  standalone: true,
  imports: [CommonModule, DatePipe, DecimalPipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rounded-2xl ops-surface divide-y divide-white/8 overflow-hidden">

      <!-- Banda 1: Cliente (editorial, sin cajas anidadas) -->
      <section class="p-4 sm:p-5">
        <div class="flex items-center justify-between gap-2 mb-3">
          <h3 class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Cliente</h3>
          @if (canEditClient() && !isEditingClient()) {
            <button
              type="button"
              (click)="startEditingClient()"
              class="ops-btn-secondary min-h-[36px] px-3 text-xs"
              title="Editar datos del cliente"
            >
              <lucide-icon name="edit-3" class="w-3.5 h-3.5 text-[#FFB300]" />
              <span>Editar</span>
            </button>
          }
        </div>

        @if (!isEditingClient()) {
          <div class="flex items-start gap-3">
            <div class="w-11 h-11 rounded-full bg-[#FFB300]/14 border border-[#FFB300]/30 flex items-center justify-center shrink-0">
              <lucide-icon name="user" class="w-5 h-5 text-[#FFB300]" />
            </div>

            <div class="min-w-0 flex-1 space-y-1">
              <p class="text-base sm:text-lg font-bold text-zinc-100 leading-tight truncate">
                {{ order()?.clientes?.nombre || order()?.cliente_nombre || 'Consumidor Final' }}
              </p>

              @if (order()?.clientes?.telefono || order()?.cliente_telefono) {
                <a
                  [href]="'tel:' + (order()?.clientes?.telefono || order()?.cliente_telefono)"
                  class="inline-flex items-center gap-1.5 text-[#FFB300] hover:underline text-xs sm:text-sm font-semibold ops-tabular"
                >
                  <lucide-icon name="phone" class="w-3.5 h-3.5 shrink-0" />
                  <span>{{ order()?.clientes?.telefono || order()?.cliente_telefono }}</span>
                </a>
              } @else if (!order()?.cliente_id) {
                <p class="text-xs text-zinc-500">Venta directa sin ficha</p>
              }

              @if (order()?.clientes?.email || order()?.cliente_email) {
                <p class="text-xs text-zinc-400 break-all">
                  Correo: <span class="text-zinc-200">{{ order()?.clientes?.email || order()?.cliente_email }}</span>
                </p>
              }

              @if (clientRegisteredAddress && clientRegisteredAddress !== deliveryAddress) {
                <p class="text-xs text-zinc-400 break-words">
                  Dir. ficha: <span class="text-zinc-200">{{ clientRegisteredAddress }}</span>
                </p>
              }
            </div>
          </div>
        } @else {
          <div class="rounded-xl bg-[#101016] border border-[#FFB300]/30 p-3.5 sm:p-4 space-y-3.5">
            <span class="block text-xs font-bold uppercase text-[#FFB300] tracking-wider">Editar datos del cliente</span>

            <div class="space-y-3">
              <div>
                <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Nombre *</label>
                <input
                  type="text"
                  [value]="clientNameInput()"
                  (input)="clientNameInput.set($any($event.target).value)"
                  placeholder="Nombre del cliente"
                  class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors"
                />
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Teléfono</label>
                  <input
                    type="tel"
                    [value]="clientPhoneInput()"
                    (input)="clientPhoneInput.set($any($event.target).value)"
                    placeholder="10 dígitos"
                    class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 ops-tabular focus:border-[#FFB300] focus:outline-none transition-colors"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Correo electrónico</label>
                  <input
                    type="email"
                    [value]="clientEmailInput()"
                    (input)="clientEmailInput.set($any($event.target).value)"
                    placeholder="Opcional"
                    class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div>
                <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Dirección de ficha</label>
                <input
                  type="text"
                  [value]="clientAddressInput()"
                  (input)="clientAddressInput.set($any($event.target).value)"
                  placeholder="Dirección predeterminada"
                  class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors"
                />
              </div>
            </div>

            @if (clientValidationError()) {
              <p class="text-xs text-red-400 font-medium">{{ clientValidationError() }}</p>
            }

            <div class="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                (click)="isEditingClient.set(false)"
                class="ops-btn-secondary w-full text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                (click)="saveClientUpdate()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Guardar cliente
              </button>
            </div>
          </div>
        }
      </section>

      <!-- Banda 2: Detalles del servicio (grid 2x2 equilibrado, tipografía + color sin cajitas) -->
      <section class="p-4 sm:p-5">
        <div class="flex items-center justify-between gap-2 mb-3.5">
          <h3 class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Detalles del servicio</h3>
          @if (canChangeService() && !isEditingService()) {
            <button
              type="button"
              (click)="startEditingService()"
              class="ops-btn-secondary min-h-[36px] px-3 text-xs"
              title="Cambiar tipo de servicio (Mesa / Llevar / Domicilio)"
            >
              <lucide-icon name="edit-3" class="w-3.5 h-3.5 text-[#FFB300]" />
              <span>Cambiar</span>
            </button>
          }
        </div>

        @if (!isEditingService()) {
          <div class="grid grid-cols-2 gap-x-5 gap-y-4">
            <!-- Celda 1: Servicio / Mesa / Comensales -->
            <div class="min-w-0 space-y-1">
              <span class="text-[11px] font-medium text-zinc-500 uppercase tracking-wide block">Servicio</span>
              <div class="flex items-center gap-1.5 min-w-0">
                <lucide-icon [name]="serviceVisual.icon" class="w-4 h-4 shrink-0" [class]="serviceVisual.colorClass" />
                <span class="text-sm font-bold truncate" [class]="serviceVisual.colorClass">
                  {{ formatServiceName(order()?.tipos_servicio?.nombre || order()?.tipo_servicio_nombre) }}
                </span>
              </div>
              @if (order()?.numero_mesa || order()?.numero_comensales) {
                <p class="text-xs font-medium ops-tabular text-zinc-300">
                  @if (order()?.numero_mesa) {
                    <span class="text-[#FFB300] font-semibold">Mesa {{ order().numero_mesa }}</span>
                  }
                  @if (order()?.numero_mesa && order()?.numero_comensales) {
                    <span class="text-zinc-500"> · </span>
                  }
                  @if (order()?.numero_comensales) {
                    <span>{{ order().numero_comensales }} pers.</span>
                  }
                </p>
              }
            </div>

            <!-- Celda 2: Método de pago -->
            <div class="min-w-0 space-y-1">
              <span class="text-[11px] font-medium text-zinc-500 uppercase tracking-wide block">Método de pago</span>
              <div class="flex items-center gap-1.5 min-w-0">
                <lucide-icon name="dollar-sign" class="w-4 h-4 text-emerald-400 shrink-0" />
                <span class="text-sm font-bold text-emerald-300 truncate">
                  {{ order()?.metodos_pago?.nombre || order()?.metodo_pago_nombre || 'N/A' }}
                </span>
              </div>
            </div>

            <!-- Celda 3: Turno y caja -->
            <div class="min-w-0 space-y-1">
              <span class="text-[11px] font-medium text-zinc-500 uppercase tracking-wide block">Turno y caja</span>
              <p class="text-sm font-semibold text-zinc-100 truncate">
                {{ order()?.turnos?.nombre || order()?.turno_nombre || (order()?.turno_id ? 'Turno #' + order()?.turno_id : 'General') }}
              </p>
              @if (order()?.turno_caja_id) {
                <p class="text-xs text-zinc-400 ops-tabular">Caja #{{ order()?.turno_caja_id }}</p>
              }
            </div>

            <!-- Celda 4: Horario y tiempo -->
            <div class="min-w-0 space-y-1">
              <span class="text-[11px] font-medium text-zinc-500 uppercase tracking-wide block">Horario y tiempo</span>
              <p class="text-sm font-semibold text-zinc-200 ops-tabular leading-tight">
                {{ order()?.fecha_creacion | date:'dd/MM/yy · hh:mm a' }}
              </p>
              @if (!order()?.fecha_cierre) {
                <p class="text-xs font-bold text-[#FFB300] ops-tabular inline-flex items-center gap-1">
                  <lucide-icon name="clock" class="w-3.5 h-3.5 shrink-0" />
                  <span>En curso · {{ duration }}</span>
                </p>
              } @else {
                <p class="text-xs text-zinc-400 ops-tabular inline-flex items-center gap-1">
                  <lucide-icon name="clock" class="w-3.5 h-3.5 shrink-0" />
                  <span>Cerrado {{ order()?.fecha_cierre | date:'hh:mm a' }} ({{ duration }})</span>
                </p>
              }
            </div>
          </div>
        } @else {
          <div class="rounded-xl bg-[#101016] border border-[#FFB300]/30 p-3.5 sm:p-4 space-y-3.5">
            <div>
              <span class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Tipo de servicio</span>
              <div class="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#181820] border border-white/12">
                <button
                  type="button"
                  (click)="selectedServiceCode.set('comedor')"
                  class="min-h-[42px] px-2 rounded-lg text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  [class]="selectedServiceCode() === 'comedor'
                    ? 'bg-[#FFB300] text-[#09090B] font-bold'
                    : 'text-zinc-300 hover:bg-white/6 hover:text-white font-semibold'"
                >
                  <lucide-icon name="utensils" class="w-3.5 h-3.5 shrink-0" />
                  <span class="truncate">Comedor</span>
                </button>

                <button
                  type="button"
                  (click)="selectedServiceCode.set('llevar')"
                  class="min-h-[42px] px-2 rounded-lg text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  [class]="selectedServiceCode() === 'llevar'
                    ? 'bg-[#FFB300] text-[#09090B] font-bold'
                    : 'text-zinc-300 hover:bg-white/6 hover:text-white font-semibold'"
                >
                  <lucide-icon name="shopping-bag" class="w-3.5 h-3.5 shrink-0" />
                  <span class="truncate">Para llevar</span>
                </button>

                <button
                  type="button"
                  (click)="selectedServiceCode.set('domicilio')"
                  class="min-h-[42px] px-2 rounded-lg text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  [class]="selectedServiceCode() === 'domicilio'
                    ? 'bg-[#FFB300] text-[#09090B] font-bold'
                    : 'text-zinc-300 hover:bg-white/6 hover:text-white font-semibold'"
                >
                  <lucide-icon name="bike" class="w-3.5 h-3.5 shrink-0" />
                  <span class="truncate">Domicilio</span>
                </button>
              </div>
            </div>

            @if (selectedServiceCode() === 'comedor') {
              <div class="space-y-3">
                @if (selectableTables().length > 0) {
                  <div>
                    <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Mesa del salón</label>
                    <select
                      [value]="selectedMesaId() ?? ''"
                      (change)="onSelectMesa($any($event.target).value)"
                      data-testid="order-detail-mesa-select"
                      class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 focus:border-[#FFB300] focus:outline-none transition-colors cursor-pointer"
                    >
                      <option value="" class="bg-zinc-900 text-zinc-400">Seleccionar mesa del salón...</option>
                      @for (m of selectableTables(); track m.id) {
                        <option [value]="m.id" class="bg-zinc-900 text-zinc-100">
                          {{ m.numero }} · {{ m.nombre || 'Mesa ' + m.numero }} ({{ m.zona_nombre || 'Salón' }} · {{ m.estado === 'disponible' ? 'Libre' : m.estado }})
                        </option>
                      }
                    </select>
                  </div>
                }

                <div class="grid grid-cols-12 gap-2.5">
                  <div class="col-span-7">
                    <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Mesa</label>
                    <input
                      type="text"
                      [value]="tableInput()"
                      (input)="onManualTableInput($any($event.target).value)"
                      placeholder="Ej. M1, Terraza"
                      data-testid="order-detail-mesa-input"
                      class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors"
                    />
                  </div>
                  <div class="col-span-5">
                    <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Personas</label>
                    <input
                      type="number"
                      inputmode="numeric"
                      min="1"
                      max="50"
                      [value]="guestCountInput()"
                      (input)="guestCountInput.set($any($event.target).value)"
                      placeholder="Ej. 4"
                      class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 ops-tabular focus:border-[#FFB300] focus:outline-none transition-colors"
                    />
                  </div>
                </div>
              </div>
            }

            @if (selectedServiceCode() === 'llevar') {
              <div class="rounded-xl bg-[#181820]/70 border border-white/8 px-3.5 py-2.5 text-xs text-zinc-400 leading-relaxed">
                El pedido se preparará para recoger en mostrador sin mesa ni envío asignado.
              </div>
            }

            @if (selectedServiceCode() === 'domicilio') {
              <div class="space-y-3">
                <div>
                  <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Dirección de entrega *</label>
                  <input
                    type="text"
                    [value]="addressInput()"
                    (input)="addressInput.set($any($event.target).value)"
                    placeholder="Calle, número, colonia..."
                    class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Referencias del domicilio</label>
                  <input
                    type="text"
                    [value]="referencesInput()"
                    (input)="referencesInput.set($any($event.target).value)"
                    placeholder="Ej. Portón negro, entre calles A y B..."
                    class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors"
                  />
                </div>
              </div>
            }

            @if (validationError()) {
              <p class="text-xs text-red-400 font-medium">{{ validationError() }}</p>
            }

            <div class="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                (click)="isEditingService.set(false)"
                class="ops-btn-secondary w-full text-xs"
              >
                Cancelar
              </button>
              <button
                type="button"
                (click)="saveServiceTypeChange()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Guardar servicio
              </button>
            </div>
          </div>
        }
      </section>

      <!-- Banda 3: Entrega a domicilio (separada con línea, sin card anidada) -->
      @if (deliveryAddress || location || isDeliveryService) {
        <section class="p-4 sm:p-5 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div class="flex items-start gap-2.5 min-w-0">
              <lucide-icon name="map-pin" class="w-4 h-4 text-[#FFB300] shrink-0 mt-0.5" />
              <div class="flex flex-col min-w-0 space-y-1">
                <span class="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Entrega a domicilio</span>
                <span class="text-sm font-semibold text-zinc-100 break-words leading-snug">
                  {{ deliveryAddress || (location ? 'Ubicación GPS registrada' : 'Sin dirección registrada') }}
                </span>
                @if (deliveryReferences) {
                  <span class="text-xs text-amber-300 font-medium">
                    <span class="font-semibold">Ref:</span> {{ deliveryReferences }}
                  </span>
                }
                @if (order()?.instrucciones_entrega) {
                  <span class="text-xs text-sky-300 font-medium">
                    <span class="font-semibold">Instrucciones:</span> {{ order().instrucciones_entrega }}
                  </span>
                }
                @if (location; as loc) {
                  <span class="text-xs text-emerald-400 font-mono ops-tabular">
                    GPS: {{ loc.latitude | number:'1.4-4' }}, {{ loc.longitude | number:'1.4-4' }}
                    @if (loc.accuracy) {
                      <span class="text-zinc-400">(±{{ loc.accuracy | number:'1.0-0' }}m)</span>
                    }
                  </span>
                }
                @if (order()?.hora_asignacion_reparto || order()?.hora_salida_reparto || order()?.hora_entrega_real) {
                  <div class="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-400 ops-tabular pt-0.5">
                    @if (order()?.hora_asignacion_reparto) {
                      <span>Asignado: {{ order().hora_asignacion_reparto | date:'hh:mm a' }}</span>
                    }
                    @if (order()?.hora_salida_reparto) {
                      <span>En camino: {{ order().hora_salida_reparto | date:'hh:mm a' }}</span>
                    }
                    @if (order()?.hora_entrega_real) {
                      <span class="text-emerald-300">Entregado: {{ order().hora_entrega_real | date:'hh:mm a' }}</span>
                    }
                  </div>
                }
                @if (order()?.motivo_fallo_entrega) {
                  <p class="text-xs text-red-300 font-medium pt-0.5">
                    Fallo de entrega: {{ order().motivo_fallo_entrega }}
                  </p>
                }
              </div>
            </div>

            <div class="flex items-center gap-2 self-start sm:self-center shrink-0">
              @if (mapsUrl) {
                <a
                  [href]="mapsUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="min-h-[44px] px-3.5 rounded-xl bg-sky-500/12 hover:bg-sky-500/20 text-sky-300 border border-sky-500/25 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer select-none"
                  title="Abrir ubicación en Google Maps"
                >
                  <lucide-icon name="map-pin" class="w-4 h-4" />
                  <span>Ver en Maps</span>
                </a>
              }

              <a
                [href]="deliveryWhatsAppUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="min-h-[44px] px-3.5 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/25 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer select-none"
                title="Compartir entrega por WhatsApp con repartidor"
              >
                <lucide-icon name="share-2" class="w-4 h-4" />
                <span>WhatsApp</span>
              </a>
            </div>
          </div>
        </section>
      }

      <!-- Banda 4: Nota general (ancho completo con línea de acento izquierda, sin card anidada) -->
      @if (cleanNote || canChangeService()) {
        <section class="p-4 sm:p-5">
          @if (!isEditingNote()) {
            <div class="flex items-center justify-between gap-2 mb-2">
              <span class="text-[11px] font-bold text-[#FFB300] uppercase tracking-wider">Nota general</span>
              @if (canChangeService()) {
                <button
                  type="button"
                  (click)="startEditingNote()"
                  class="ops-btn-secondary min-h-[36px] px-3 text-xs shrink-0"
                >
                  <lucide-icon name="edit-3" class="w-3.5 h-3.5 text-[#FFB300]" />
                  <span>{{ cleanNote ? 'Editar nota' : 'Agregar nota' }}</span>
                </button>
              }
            </div>
            @if (cleanNote) {
              <p class="border-l-2 border-[#FFB300]/65 pl-3 text-sm text-amber-100/95 italic leading-relaxed break-words">
                "{{ cleanNote }}"
              </p>
            } @else {
              <p class="text-xs text-zinc-500">Sin nota general</p>
            }
          } @else {
            <div class="rounded-xl bg-[#101016] border border-[#FFB300]/30 p-3.5 sm:p-4 space-y-3.5">
              <div>
                <label class="block text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1.5">Nota general</label>
                <textarea
                  rows="2"
                  [value]="noteInput()"
                  (input)="noteInput.set($any($event.target).value)"
                  placeholder="Ej. Alergia a nueces, servir bebidas al final..."
                  class="w-full p-3.5 rounded-xl bg-[#181820] border border-white/14 text-base sm:text-sm font-normal text-zinc-100 placeholder:text-zinc-500 focus:border-[#FFB300] focus:outline-none transition-colors resize-none"
                ></textarea>
              </div>
              <div class="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  (click)="isEditingNote.set(false)"
                  class="ops-btn-secondary w-full text-xs"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  (click)="saveNoteUpdate()"
                  class="ops-btn-primary w-full text-xs uppercase tracking-wider"
                >
                  Guardar nota
                </button>
              </div>
            </div>
          }
        </section>
      }
    </div>
  `,
})
export class OrderDetailSummary {
  private readonly tablesService = inject(TablesService, { optional: true });

  order = input.required<any>();
  currentTime = input.required<number>();
  role = input<UserRole>('mesero');

  changeServiceType = output<ServiceTypeChangeEvent>();
  updateNote = output<string | null>();
  updateClient = output<OrderClientUpdateEvent>();

  isEditingService = signal(false);
  selectedServiceCode = signal<ServiceTypeCode>('comedor');
  selectedMesaId = signal<number | null>(null);
  tableInput = signal('');
  guestCountInput = signal('');
  addressInput = signal('');
  referencesInput = signal('');
  validationError = signal<string | null>(null);

  isEditingNote = signal(false);
  noteInput = signal('');

  isEditingClient = signal(false);
  clientNameInput = signal('');
  clientPhoneInput = signal('');
  clientEmailInput = signal('');
  clientAddressInput = signal('');
  clientValidationError = signal<string | null>(null);

  readonly selectableTables = computed(() => {
    const tables = this.tablesService?.tablesWithOrders?.() ?? [];
    const currentMesaId = this.order()?.mesa_id ? Number(this.order().mesa_id) : null;
    return tables.filter(
      (m) => (m.activa && m.estado !== 'fuera_servicio') || (currentMesaId !== null && m.id === currentMesaId)
    );
  });

  canChangeService(): boolean {
    const o = this.order();
    if (!o) return false;
    return OrderPolicy.canChangeServiceType(o, this.role());
  }

  canEditClient(): boolean {
    const o = this.order();
    if (!o || !o.cliente_id) return false;
    return OrderPolicy.canChangeServiceType(o, this.role());
  }

  startEditingClient(): void {
    const o = this.order();
    this.clientNameInput.set(o?.clientes?.nombre || o?.cliente_nombre || '');
    this.clientPhoneInput.set(o?.clientes?.telefono || o?.cliente_telefono || '');
    this.clientEmailInput.set(o?.clientes?.email || o?.cliente_email || '');
    this.clientAddressInput.set(this.clientRegisteredAddress || '');
    this.clientValidationError.set(null);
    this.isEditingClient.set(true);
  }

  saveClientUpdate(): void {
    const o = this.order();
    const clientId = o?.cliente_id ? Number(o.cliente_id) : null;
    const nombre = this.clientNameInput().trim();
    if (!clientId) return;
    if (nombre.length < 2) {
      this.clientValidationError.set('El nombre del cliente debe tener al menos 2 caracteres.');
      return;
    }
    this.updateClient.emit({
      clientId,
      nombre,
      telefono: this.clientPhoneInput().trim() || null,
      email: this.clientEmailInput().trim() || null,
      direccion: this.clientAddressInput().trim() || null,
    });
    this.isEditingClient.set(false);
  }

  startEditingNote(): void {
    this.noteInput.set(this.cleanNote || '');
    this.isEditingNote.set(true);
  }

  saveNoteUpdate(): void {
    const cleaned = this.noteInput().trim();
    this.updateNote.emit(cleaned || null);
    this.isEditingNote.set(false);
  }

  startEditingService() {
    const o = this.order();
    const rawCode = (o?.tipos_servicio?.nombre || o?.tipo_servicio_codigo || '').toLowerCase();
    let currentCode: ServiceTypeCode = 'comedor';
    if (rawCode.includes('llevar') || rawCode.includes('take')) currentCode = 'llevar';
    else if (rawCode.includes('domicilio') || rawCode.includes('delivery')) currentCode = 'domicilio';

    const loadedCount =
      this.tablesService?.tables?.()?.length ??
      this.tablesService?.tablesWithOrders?.()?.length ??
      0;
    if (this.tablesService && loadedCount === 0) {
      void this.tablesService.loadBoard();
    }

    const orderMesaId = o?.mesa_id !== null && o?.mesa_id !== undefined ? Number(o.mesa_id) : null;
    this.selectedServiceCode.set(currentCode);
    this.selectedMesaId.set(orderMesaId && Number.isFinite(orderMesaId) ? orderMesaId : null);
    this.tableInput.set(o?.numero_mesa || '');
    this.guestCountInput.set(
      o?.numero_comensales !== null && o?.numero_comensales !== undefined
        ? String(o.numero_comensales)
        : ''
    );
    this.addressInput.set(this.deliveryAddress || '');
    this.referencesInput.set(this.deliveryReferences || '');
    this.validationError.set(null);
    this.isEditingService.set(true);
  }

  onSelectMesa(rawMesaId: string) {
    const parsed = Number(rawMesaId);
    if (!rawMesaId || !Number.isFinite(parsed) || parsed <= 0) {
      this.selectedMesaId.set(null);
      return;
    }
    this.selectedMesaId.set(parsed);
    const matched = this.selectableTables().find((m) => m.id === parsed);
    if (matched) {
      this.tableInput.set(matched.numero);
    }
  }

  onManualTableInput(value: string) {
    this.tableInput.set(value);
    const trimmed = value.trim().toLowerCase();
    const matched = this.selectableTables().find(
      (m) => m.numero.toLowerCase() === trimmed
    );
    this.selectedMesaId.set(matched ? matched.id : null);
  }

  saveServiceTypeChange() {
    const targetCode = this.selectedServiceCode();
    const mesa = targetCode === 'comedor' ? this.tableInput().trim() : null;
    const mesaId = targetCode === 'comedor' ? this.selectedMesaId() : null;
    const rawGuests = this.guestCountInput().trim();
    const parsedGuests =
      targetCode === 'comedor' && rawGuests !== '' ? Number(rawGuests) : null;
    const direccion = targetCode === 'domicilio' ? this.addressInput().trim() : null;
    const referencias = targetCode === 'domicilio' ? (this.referencesInput().trim() || null) : null;

    if (parsedGuests !== null && (!Number.isInteger(parsedGuests) || parsedGuests < 1 || parsedGuests > 50)) {
      this.validationError.set('El número de comensales debe estar entre 1 y 50.');
      return;
    }

    const validation = validateServiceTypePrerequisites(targetCode, mesa, direccion);
    if (!validation.valid) {
      this.validationError.set(validation.error || 'Datos incompletos');
      return;
    }

    let typeId = 1;
    let name = 'Comedor';
    if (targetCode === 'llevar') {
      typeId = 2;
      name = 'Para Llevar';
    } else if (targetCode === 'domicilio') {
      typeId = 3;
      name = 'Domicilio';
    }

    this.changeServiceType.emit({
      serviceTypeId: typeId,
      serviceCode: targetCode,
      serviceName: name,
      mesaId,
      numeroMesa: mesa,
      numeroComensales: parsedGuests,
      direccionEntrega: direccion,
      referencias,
    });

    this.isEditingService.set(false);
  }

  get duration(): string {
    const o = this.order();
    if (!o?.fecha_creacion) return '...';
    
    const start = new Date(o.fecha_creacion).getTime();
    const end = o.fecha_cierre ? new Date(o.fecha_cierre).getTime() : this.currentTime();
    
    const diffMs = Math.max(0, end - start);
    const diffMins = Math.floor(diffMs / 60000);
    
    if (diffMins < 60) {
      const diffSecs = Math.floor((diffMs % 60000) / 1000);
      return `${diffMins}m ${diffSecs}s`;
    } else {
      const diffHours = Math.floor(diffMins / 60);
      const remainingMins = diffMins % 60;
      return `${diffHours}h ${remainingMins}m`;
    }
  }

  // Location and Note helpers
  get parsedNote() {
    return parseLocationMetadata(this.order()?.nota_general);
  }

  get cleanNote(): string | null {
    return this.parsedNote.cleanNote;
  }

  get location(): OrderRequestLocation | null {
    const o = this.order();
    if (o?.latitude !== null && o?.latitude !== undefined && o?.longitude !== null && o?.longitude !== undefined) {
      return {
        latitude: Number(o.latitude),
        longitude: Number(o.longitude),
        accuracy: o.accuracy ? Number(o.accuracy) : undefined
      };
    }
    return this.parsedNote.location;
  }

  get serviceVisual(): { icon: 'utensils' | 'shopping-bag' | 'bike'; colorClass: string } {
    const o = this.order();
    const raw = (o?.tipos_servicio?.nombre || o?.tipo_servicio_codigo || o?.tipo_servicio_nombre || '').toLowerCase();
    if (raw.includes('domicilio') || raw.includes('delivery')) {
      return { icon: 'bike', colorClass: 'text-sky-300' };
    }
    if (raw.includes('llevar') || raw.includes('take')) {
      return { icon: 'shopping-bag', colorClass: 'text-purple-300' };
    }
    return { icon: 'utensils', colorClass: 'text-[#FFB300]' };
  }

  get isDeliveryService(): boolean {
    const o = this.order();
    const rawCode = (o?.tipos_servicio?.nombre || o?.tipo_servicio_codigo || o?.tipo_servicio_nombre || '').toLowerCase();
    return rawCode.includes('domicilio') || rawCode.includes('delivery');
  }

  get clientRegisteredAddress(): string | null {
    const o = this.order();
    return o?.clientes?.direccion || o?.cliente_direccion || null;
  }

  get rawAddress(): string | null {
    const o = this.order();
    return o?.direccion_entrega || this.clientRegisteredAddress || null;
  }

  get deliveryReferences(): string | null {
    const o = this.order();
    if (o?.referencias) return o.referencias;
    const raw = this.rawAddress;
    if (raw && raw.includes('(Ref:')) {
      const match = raw.match(/\(Ref:\s*([^)]+)\)/i);
      return match ? match[1].trim() : null;
    }
    return null;
  }

  get deliveryAddress(): string | null {
    const raw = this.rawAddress;
    if (!raw) return null;
    if (raw.includes('(Ref:')) {
      return raw.replace(/\s*\(Ref:\s*[^)]+\)/i, '').trim();
    }
    return raw;
  }

  get mapsUrl(): string | null {
    return getGoogleMapsUrl(this.location, this.deliveryAddress);
  }

  formatServiceName(name: string | null | undefined): string {
    return formatServiceDisplayName(name);
  }

  get deliveryWhatsAppUrl(): string {
    const o = this.order();
    return getDeliveryWhatsAppShareUrl({
      orderCode: o?.numero_orden || o?.id || '',
      clientName: o?.clientes?.nombre || o?.cliente_nombre,
      phone: o?.clientes?.telefono || o?.cliente_telefono,
      address: this.deliveryAddress,
      references: this.deliveryReferences,
      location: this.location,
      note: this.cleanNote,
      total: o?.total,
    });
  }
}
