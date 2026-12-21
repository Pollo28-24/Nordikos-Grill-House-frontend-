import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { Navbar } from '@shared/components/navbar/navbar';
import { InventoryService } from '@core/services/inventory.service';
import { ProductsService } from '@core/services/products.service';
import { ModifiersService } from '@core/services/modifiers/modifiers.service';
import { ToastService } from '@core/services/toast.service';
import {
  Insumo,
  ItemCompraInsumo,
  ItemConteoFisico,
  ItemRecetaInput,
  Proveedor,
  UnidadMedida,
} from '@core/models/inventory.model';

type InventoryTab =
  | 'insumos'
  | 'proveedores'
  | 'recetas'
  | 'compras'
  | 'mermas'
  | 'conteo'
  | 'kardex';

type RecipeTargetKind = 'producto' | 'variante' | 'modificador' | 'subproducto';

@Component({
  selector: 'app-inventory',
  standalone: true,
  imports: [CommonModule, DatePipe, DecimalPipe, FormsModule, LucideAngularModule, Navbar],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-navbar />

    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-14">
      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4 sm:space-y-5">
        <!-- Header -->
        <section class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <lucide-icon name="package-search" class="w-6 h-6 text-[#FFB300]" />
            </div>
            <div class="min-w-0">
              <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-white">
                {{ canManage() ? 'Inventario, Recetas y Costos' : 'Registro de Merma Operativa' }}
              </h1>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                {{ canManage()
                  ? 'Control de materia prima, escandallos con merma, compras CPP, conteo físico y kardex inmutable.'
                  : 'Reporta mermas de cocina o barra con motivo obligatorio (sin visibilidad de costos).' }}
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @if (canManage()) {
              <span
                data-testid="inventory-out-badge"
                class="min-h-[36px] px-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs font-bold ops-tabular inline-flex items-center"
              >
                {{ outOfStockCount() }} agotados
              </span>
              <span
                data-testid="inventory-low-badge"
                class="min-h-[36px] px-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-xs font-bold ops-tabular inline-flex items-center"
              >
                {{ lowStockCount() }} bajo mínimo
              </span>
            }

            <button
              type="button"
              (click)="refresh()"
              [disabled]="loading()"
              data-testid="inventory-refresh-btn"
              class="ops-btn-secondary px-3.5 text-xs"
            >
              <lucide-icon
                name="refresh-cw"
                class="w-4 h-4 text-[#FFB300]"
                [class.animate-spin]="loading()"
              />
              <span>Actualizar</span>
            </button>
          </div>
        </section>

        <!-- Banners de estado -->
        @if (schemaPending()) {
          <section
            data-testid="inventory-schema-pending-banner"
            class="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3"
          >
            <lucide-icon name="alert-triangle" class="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div class="space-y-1">
              <h2 class="text-sm font-bold text-amber-200">
                Módulo pendiente de promoción SQL de Fase 4
              </h2>
              <p class="text-xs text-amber-100/85 leading-relaxed">
                Las tablas y RPCs de inventario/recetas (F4-M1..M3) aún no están activas en esta base de datos. Una vez aplicadas en ventana de mantenimiento, recarga esta pantalla.
              </p>
            </div>
          </section>
        }

        @if (usingOfflineSnapshot()) {
          <section
            data-testid="inventory-offline-banner"
            class="rounded-2xl border border-cyan-500/35 bg-cyan-500/10 p-4 flex items-start gap-3"
          >
            <lucide-icon name="wifi-off" class="w-5 h-5 text-cyan-300 shrink-0 mt-0.5" />
            <div class="space-y-0.5">
              <h2 class="text-sm font-bold text-cyan-200">
                Modo solo lectura sin conexión
              </h2>
              <p class="text-xs text-cyan-100/85 leading-relaxed">
                Estás viendo el último snapshot local de inventario. Las escrituras (compras, conteos, recetas y mermas) requieren conexión a internet.
              </p>
            </div>
          </section>
        }

        @if (error()) {
          <div class="rounded-2xl border border-rose-500/35 bg-rose-500/12 px-4 py-3 text-xs text-rose-200 font-medium">
            {{ error() }}
          </div>
        }

        <!-- Pestañas (scroll horizontal limpio en móvil) -->
        @if (canManage()) {
          <nav
            data-testid="inventory-manager-tabs"
            class="ops-surface rounded-2xl p-1.5 flex items-center gap-1.5 overflow-x-auto scrollbar-hide"
          >
            @for (tab of managerTabs; track tab.id) {
              <button
                type="button"
                (click)="activeTab.set(tab.id)"
                [attr.data-testid]="'inv-tab-' + tab.id"
                class="min-h-[44px] px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0 whitespace-nowrap"
                [class]="activeTab() === tab.id
                  ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]'
                  : 'bg-[#1B1B20] border-white/10 text-zinc-200 hover:text-white'"
              >
                {{ tab.label }}
              </button>
            }
          </nav>
        }

        <!-- TAB 1: INSUMOS Y ALERTAS -->
        @if (canManage() && activeTab() === 'insumos') {
          <section data-testid="inventory-insumos-panel" class="space-y-4">
            @if (lowStockInsumos().length > 0) {
              <div
                data-testid="inventory-alerts-banner"
                class="rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <h2 class="text-xs font-bold uppercase tracking-wider text-rose-200 ops-tabular">
                    Alertas activas de stock ({{ lowStockInsumos().length }})
                  </h2>
                  <p class="text-xs text-rose-100/85 mt-0.5 ops-tabular">
                    @for (al of lowStockInsumos().slice(0, 4); track al.id; let last = $last) {
                      <span>{{ al.nombre }} ({{ al.stock_actual }} {{ al.unidad_medida }}){{ last ? '' : ' · ' }}</span>
                    }
                  </p>
                </div>
                <button
                  type="button"
                  (click)="onlyLowStock.set(!onlyLowStock())"
                  class="min-h-[44px] px-3.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-bold text-rose-100 cursor-pointer shrink-0"
                >
                  {{ onlyLowStock() ? 'Ver todos los insumos' : 'Filtrar alertas' }}
                </button>
              </div>
            }

            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <!-- Lista de Insumos -->
              <div class="lg:col-span-8 ops-surface rounded-2xl p-4 space-y-3">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div class="relative flex-1 min-w-0">
                    <input
                      type="text"
                      [ngModel]="insumoSearch()"
                      (ngModelChange)="insumoSearch.set($event)"
                      placeholder="Buscar insumo, SKU o proveedor..."
                      class="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>
                  <button
                    type="button"
                    (click)="resetInsumoForm()"
                    class="ops-btn-secondary px-3.5 text-xs shrink-0"
                  >
                    <lucide-icon name="plus" class="w-4 h-4 text-[#FFB300]" />
                    <span>Nuevo insumo</span>
                  </button>
                </div>

                @if (filteredInsumos().length === 0) {
                  <p class="text-xs text-zinc-400 py-8 text-center">
                    No hay insumos registrados para el filtro actual.
                  </p>
                } @else {
                  <div class="space-y-2.5">
                    @for (ins of filteredInsumos(); track ins.id) {
                      <div class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="space-y-1 min-w-0">
                          <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-bold text-sm text-white">{{ ins.nombre }}</span>
                            <span
                              class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase"
                              [class]="ins.estado_stock === 'agotado'
                                ? 'bg-rose-500/20 border border-rose-500/35 text-rose-200'
                                : ins.estado_stock === 'bajo_minimo'
                                  ? 'bg-amber-500/20 border border-amber-500/35 text-amber-200'
                                  : 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'"
                            >
                              {{ ins.estado_stock }}
                            </span>
                            @if (ins.sku) {
                              <span class="px-2 py-0.5 rounded-md bg-[#0B0B0D] border border-white/10 text-[10px] font-mono text-zinc-300">
                                {{ ins.sku }}
                              </span>
                            }
                            @if (ins.categorias_insumos?.nombre) {
                              <span class="text-[11px] text-zinc-400">
                                {{ ins.categorias_insumos?.nombre }}
                              </span>
                            }
                            @if (ins.proveedores?.nombre) {
                              <span class="text-[11px] text-cyan-300">
                                · Prov: {{ ins.proveedores?.nombre }}
                              </span>
                            }
                          </div>
                          <p class="text-xs text-zinc-300 ops-tabular">
                            Stock: <strong class="text-white">{{ ins.stock_actual | number:'1.2-2' }} {{ ins.unidad_medida }}</strong>
                            · Mín: {{ ins.stock_minimo }}
                            @if (ins.stock_optimo !== null && ins.stock_optimo !== undefined) {
                              · Ópt: {{ ins.stock_optimo }}
                            }
                          </p>
                          <p class="text-[11px] text-zinc-400 ops-tabular">
                            CPP: <strong class="text-[#FFB300]">&#36;{{ ins.costo_promedio_ponderado | number:'1.2-4' }}</strong>
                            @if (ins.ultimo_costo_compra > 0) {
                              · Últ. compra: &#36;{{ ins.ultimo_costo_compra | number:'1.2-4' }}
                            }
                            · Merma std: {{ ins.merma_estandar_pct }}%
                          </p>
                        </div>

                        <button
                          type="button"
                          (click)="editInsumo(ins)"
                          class="ops-btn-secondary px-3 text-xs shrink-0"
                        >
                          <lucide-icon name="pencil" class="w-3.5 h-3.5 text-[#FFB300]" />
                          <span>Editar</span>
                        </button>
                      </div>
                    }
                  </div>
                }
              </div>

              <!-- Formulario Insumo -->
              <form
                (ngSubmit)="submitInsumo()"
                class="lg:col-span-4 ops-surface rounded-2xl p-4 space-y-3 h-fit"
              >
                <h2 class="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
                  {{ insumoFormId ? 'Editar Insumo' : 'Alta de Insumo' }}
                </h2>

                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Nombre *</label>
                  <input
                    type="text"
                    [(ngModel)]="insumoNombre"
                    name="insumoNombre"
                    required
                    placeholder="Ej. Carne Ribeye Choice"
                    class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Categoría</label>
                    <select [(ngModel)]="insumoCategoriaId" name="insumoCategoriaId" class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]">
                      <option [ngValue]="null">Sin categoría</option>
                      @for (cat of categories(); track cat.id) {
                        <option [ngValue]="cat.id">{{ cat.nombre }}</option>
                      }
                    </select>
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Unidad</label>
                    <select [(ngModel)]="insumoUnidad" name="insumoUnidad" class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]">
                      @for (u of unidadesMedida; track u) {
                        <option [value]="u">{{ u }}</option>
                      }
                    </select>
                  </div>
                </div>

                <div class="grid grid-cols-3 gap-2">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Stock</label>
                    <input type="number" inputmode="decimal" step="0.01" [(ngModel)]="insumoStockActual" name="insumoStockActual" class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Mínimo</label>
                    <input type="number" inputmode="decimal" step="0.01" min="0" [(ngModel)]="insumoStockMinimo" name="insumoStockMinimo" class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Óptimo</label>
                    <input type="number" inputmode="decimal" step="0.01" min="0" [(ngModel)]="insumoStockOptimo" name="insumoStockOptimo" placeholder="Opc." class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">CPP inicial ($)</label>
                    <input type="number" inputmode="decimal" step="0.0001" min="0" [(ngModel)]="insumoCpp" name="insumoCpp" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Merma std (%)</label>
                    <input type="number" inputmode="decimal" step="0.5" min="0" max="99" [(ngModel)]="insumoMermaPct" name="insumoMermaPct" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Proveedor pref.</label>
                    <select [(ngModel)]="insumoProveedorId" name="insumoProveedorId" class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]">
                      <option [ngValue]="null">Ninguno</option>
                      @for (sup of suppliers(); track sup.id) {
                        <option [ngValue]="sup.id">{{ sup.nombre }}</option>
                      }
                    </select>
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">SKU</label>
                    <input type="text" [(ngModel)]="insumoSku" name="insumoSku" placeholder="Ej. RIB-01" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
                  </div>
                </div>

                <button
                  type="submit"
                  [disabled]="saving() || usingOfflineSnapshot()"
                  class="ops-btn-primary w-full text-xs uppercase tracking-wider"
                >
                  {{ insumoFormId ? 'Actualizar insumo' : 'Crear insumo' }}
                </button>
              </form>
            </div>
          </section>
        }

        <!-- TAB 2: PROVEEDORES -->
        @if (canManage() && activeTab() === 'proveedores') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-7 ops-surface rounded-2xl p-4 space-y-3">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-xs font-bold uppercase tracking-wider text-white ops-tabular">
                  Proveedores ({{ suppliers().length }})
                </h2>
                <button
                  type="button"
                  (click)="resetSupplierForm()"
                  class="ops-btn-secondary px-3 text-xs"
                >
                  <lucide-icon name="plus" class="w-4 h-4 text-[#FFB300]" />
                  <span>Nuevo</span>
                </button>
              </div>

              @if (suppliers().length === 0) {
                <p class="text-xs text-zinc-400 py-8 text-center">No hay proveedores registrados aún.</p>
              } @else {
                <div class="space-y-2.5">
                  @for (sup of suppliers(); track sup.id) {
                    <div class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div class="text-xs space-y-1 min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <p class="font-bold text-sm text-white">{{ sup.nombre }}</p>
                          <span
                            class="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase"
                            [class]="sup.activo ? 'bg-emerald-500/15 text-emerald-300' : 'bg-zinc-800 text-zinc-400'"
                          >
                            {{ sup.activo ? 'Activo' : 'Inactivo' }}
                          </span>
                          @if (sup.dias_credito > 0) {
                            <span class="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-bold ops-tabular">
                              Crédito {{ sup.dias_credito }}d
                            </span>
                          }
                        </div>
                        @if (sup.razon_social || sup.rfc) {
                          <p class="text-zinc-300 ops-tabular">
                            @if (sup.razon_social) { <span>{{ sup.razon_social }}</span> }
                            @if (sup.rfc) { <span> · RFC: {{ sup.rfc }}</span> }
                          </p>
                        }
                        <p class="text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>{{ sup.contacto_nombre || 'Sin contacto' }}</span>
                          @if (sup.telefono) {
                            <a [href]="'tel:' + sup.telefono" class="text-[#FFB300] hover:underline font-semibold ops-tabular">
                              · {{ sup.telefono }}
                            </a>
                          }
                          @if (sup.email) {
                            <span>· {{ sup.email }}</span>
                          }
                        </p>
                        @if (sup.notas) {
                          <p class="text-[11px] text-zinc-400 italic">{{ sup.notas }}</p>
                        }
                      </div>
                      <button
                        type="button"
                        (click)="editSupplier(sup)"
                        class="ops-btn-secondary px-3 text-xs shrink-0"
                      >
                        <lucide-icon name="pencil" class="w-3.5 h-3.5 text-[#FFB300]" />
                        <span>Editar</span>
                      </button>
                    </div>
                  }
                </div>
              }
            </div>

            <form
              (ngSubmit)="submitSupplier()"
              class="lg:col-span-5 ops-surface rounded-2xl p-4 space-y-3 h-fit"
            >
              <h2 class="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
                {{ supFormId ? 'Editar Proveedor' : 'Nuevo Proveedor' }}
              </h2>
              <div>
                <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Nombre comercial *</label>
                <input type="text" [(ngModel)]="supNombre" name="supNombre" required placeholder="Ej. Carnes Selectas del Norte" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Contacto</label>
                  <input type="text" [(ngModel)]="supContacto" name="supContacto" placeholder="Nombre de contacto" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Teléfono</label>
                  <input type="tel" [(ngModel)]="supTelefono" name="supTelefono" placeholder="9511234567" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Correo electrónico</label>
                  <input type="email" [(ngModel)]="supEmail" name="supEmail" placeholder="ventas@proveedor.com" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">RFC</label>
                  <input type="text" [(ngModel)]="supRfc" name="supRfc" placeholder="XAXX010101000" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white uppercase focus:outline-none focus:border-[#FFB300]" />
                </div>
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Días de crédito</label>
                  <input type="number" inputmode="numeric" min="0" [(ngModel)]="supDiasCredito" name="supDiasCredito" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Notas</label>
                  <input type="text" [(ngModel)]="supNotas" name="supNotas" placeholder="Entrega martes/jueves..." class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
                </div>
              </div>
              <button
                type="submit"
                [disabled]="saving() || usingOfflineSnapshot()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                {{ supFormId ? 'Actualizar proveedor' : 'Guardar proveedor' }}
              </button>
            </form>
          </section>
        }

        <!-- TAB 3: RECETAS Y SUBPRODUCTOS -->
        @if (canManage() && activeTab() === 'recetas') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-7 ops-surface rounded-2xl p-4 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
                  Constructor de Receta / Escandallo
                </h2>
                <span class="px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-xs font-bold text-emerald-300 ops-tabular">
                  Costo est. unidad: &#36;{{ estimatedRecipeCost() | number:'1.2-4' }}
                </span>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Tipo de destino</label>
                  <select
                    [ngModel]="recipeTargetKind()"
                    (ngModelChange)="onRecipeTargetKindChange($event)"
                    class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                  >
                    <option value="producto">Producto simple</option>
                    <option value="variante">Variante de producto</option>
                    <option value="modificador">Modificador / Extra</option>
                    <option value="subproducto">Subproducto interno</option>
                  </select>
                </div>

                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Destino</label>
                  <select
                    [ngModel]="recipeTargetId()"
                    (ngModelChange)="onSelectRecipeTarget($event)"
                    class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]"
                  >
                    <option [ngValue]="null">Seleccionar...</option>
                    @for (opt of recipeTargetOptions(); track opt.id) {
                      <option [ngValue]="opt.id">{{ opt.label }}</option>
                    }
                  </select>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Rendimiento del lote</label>
                  <input type="number" inputmode="decimal" step="0.01" min="0.01" [(ngModel)]="recipeYield" name="recipeYield" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular focus:outline-none focus:border-[#FFB300]" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Notas de preparación</label>
                  <input type="text" [(ngModel)]="recipeNotes" name="recipeNotes" placeholder="Término, sellado..." class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white focus:outline-none focus:border-[#FFB300]" />
                </div>
              </div>

              <div class="space-y-2.5">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold text-zinc-300">Ingredientes de la receta</span>
                  <button
                    type="button"
                    (click)="addRecipeRow()"
                    class="ops-btn-secondary px-3 text-xs"
                  >
                    <lucide-icon name="plus" class="w-3.5 h-3.5 text-[#FFB300]" />
                    <span>Agregar ingrediente</span>
                  </button>
                </div>

                @for (row of recipeRows(); track $index) {
                  <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-[#1B1B20]/70 border border-white/10 rounded-xl p-2.5">
                    <select
                      [ngModel]="row.kind"
                      (ngModelChange)="updateRecipeRow($index, { kind: $event, insumo_id: null, subproducto_componente_id: null })"
                      class="sm:col-span-3 min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white"
                    >
                      <option value="insumo">Insumo</option>
                      <option value="subproducto">Subproducto</option>
                    </select>

                    @if (row.kind === 'insumo') {
                      <select
                        [ngModel]="row.insumo_id"
                        (ngModelChange)="updateRecipeRow($index, { insumo_id: $event })"
                        class="sm:col-span-4 min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white"
                      >
                        <option [ngValue]="null">Insumo...</option>
                        @for (ins of insumos(); track ins.id) {
                          <option [ngValue]="ins.id">{{ ins.nombre }} ({{ ins.unidad_medida }})</option>
                        }
                      </select>
                    } @else {
                      <select
                        [ngModel]="row.subproducto_componente_id"
                        (ngModelChange)="updateRecipeRow($index, { subproducto_componente_id: $event })"
                        class="sm:col-span-4 min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white"
                      >
                        <option [ngValue]="null">Subproducto...</option>
                        @for (sp of subproductos(); track sp.id) {
                          <option [ngValue]="sp.id">{{ sp.nombre }} ({{ sp.unidad_medida }})</option>
                        }
                      </select>
                    }

                    <div class="grid grid-cols-2 sm:col-span-4 gap-2">
                      <input
                        type="number"
                        inputmode="decimal"
                        step="0.01"
                        min="0.01"
                        [ngModel]="row.cantidad_neta"
                        (ngModelChange)="updateRecipeRow($index, { cantidad_neta: $event })"
                        placeholder="Neto"
                        class="min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white ops-tabular"
                      />
                      <input
                        type="number"
                        inputmode="decimal"
                        step="1"
                        min="0"
                        max="99"
                        [ngModel]="row.merma_aplicada_pct"
                        (ngModelChange)="updateRecipeRow($index, { merma_aplicada_pct: $event })"
                        placeholder="% Merma"
                        class="min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white ops-tabular"
                      />
                    </div>
                    <button
                      type="button"
                      (click)="removeRecipeRow($index)"
                      aria-label="Quitar ingrediente"
                      class="sm:col-span-1 w-full sm:w-11 h-11 flex items-center justify-center rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      <lucide-icon name="trash-2" class="w-4 h-4" />
                    </button>
                  </div>
                }
              </div>

              <button
                type="button"
                (click)="submitRecipe()"
                [disabled]="saving() || usingOfflineSnapshot() || !recipeTargetId()"
                data-testid="save-recipe-btn"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Guardar receta y recalcular costo
              </button>
            </div>

            <div class="lg:col-span-5 space-y-4">
              <form
                (ngSubmit)="submitSubproducto()"
                class="ops-surface rounded-2xl p-4 space-y-3"
              >
                <h3 class="text-xs font-bold uppercase tracking-wider text-white">
                  Nuevo Subproducto Interno
                </h3>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Nombre *</label>
                  <input type="text" [(ngModel)]="subNombre" name="subNombre" placeholder="Ej. Aderezo Nórdico" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white" />
                </div>
                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Unidad</label>
                    <select [(ngModel)]="subUnidad" name="subUnidad" class="w-full min-h-[44px] px-2.5 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white">
                      @for (u of unidadesMedida; track u) {
                        <option [value]="u">{{ u }}</option>
                      }
                    </select>
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Rendimiento lote</label>
                    <input type="number" inputmode="decimal" step="0.01" min="0.01" [(ngModel)]="subRendimiento" name="subRendimiento" placeholder="Rendimiento" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular" />
                  </div>
                </div>
                <button
                  type="submit"
                  [disabled]="saving() || usingOfflineSnapshot()"
                  class="ops-btn-secondary w-full text-xs"
                >
                  Crear subproducto
                </button>
              </form>

              @if (subproductos().length > 0) {
                <div class="ops-surface rounded-2xl p-4 space-y-2.5">
                  <h3 class="text-xs font-bold uppercase tracking-wider text-white ops-tabular">
                    Subproductos ({{ subproductos().length }})
                  </h3>
                  <div class="space-y-2 max-h-48 overflow-y-auto custom-scrollbar">
                    @for (sp of subproductos(); track sp.id) {
                      <div class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-2.5 flex items-center justify-between gap-2 text-xs">
                        <div class="min-w-0">
                          <p class="font-semibold text-zinc-100 truncate">{{ sp.nombre }}</p>
                          <p class="text-[11px] text-zinc-400 ops-tabular">
                            Stock: {{ sp.stock_actual }} {{ sp.unidad_medida }} · Lote: {{ sp.rendimiento_lote }} · Mín: {{ sp.stock_minimo }}
                          </p>
                        </div>
                        <span class="font-bold text-emerald-300 ops-tabular shrink-0">
                          &#36;{{ sp.costo_unitario | number:'1.2-4' }}
                        </span>
                      </div>
                    }
                  </div>
                </div>
              }

              <div class="ops-surface rounded-2xl p-4 space-y-2.5">
                <h3 class="text-xs font-bold uppercase tracking-wider text-white ops-tabular">
                  Recetas activas ({{ recetas().length }})
                </h3>
                @if (recetas().length === 0) {
                  <p class="text-xs text-zinc-400 py-4 text-center">Sin recetas cargadas.</p>
                } @else {
                  <div class="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                    @for (rec of recetas(); track rec.id) {
                      <button
                        type="button"
                        (click)="loadRecipeIntoBuilder(rec)"
                        class="w-full text-left rounded-xl border border-white/10 bg-[#1B1B20]/70 hover:border-[#FFB300]/50 p-3 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                      >
                        <div class="min-w-0">
                          <span class="font-semibold text-zinc-100 block truncate">
                            {{ describeRecipeTarget(rec) }}
                          </span>
                          <span class="text-[11px] text-zinc-400 ops-tabular block mt-0.5">
                            {{ rec.items_receta?.length || 0 }} ing. · Rinde {{ rec.cantidad_rendimiento }}
                            @if (rec.notas_preparacion) {
                              · "{{ rec.notas_preparacion }}"
                            }
                          </span>
                        </div>
                        <span class="ops-tabular font-bold text-[#FFB300] shrink-0">
                          &#36;{{ rec.costo_calculado | number:'1.2-4' }}
                        </span>
                      </button>
                    }
                  </div>
                }
              </div>
            </div>
          </section>
        }

        <!-- TAB 4: COMPRAS -->
        @if (canManage() && activeTab() === 'compras') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-6 ops-surface rounded-2xl p-4 space-y-3">
              <div class="flex items-center justify-between gap-2">
                <h2 class="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
                  Registrar Compra a Proveedor
                </h2>
                <span class="text-xs font-bold text-white ops-tabular">
                  Total est.: <strong class="text-[#FFB300]">&#36;{{ compraEstimatedTotal() | number:'1.2-2' }}</strong>
                </span>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Proveedor *</label>
                  <select [(ngModel)]="compraProveedorId" name="compraProveedorId" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white">
                    <option [ngValue]="null">Proveedor *...</option>
                    @for (sup of suppliers(); track sup.id) {
                      <option [ngValue]="sup.id">{{ sup.nombre }}</option>
                    }
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Folio factura</label>
                  <input type="text" [(ngModel)]="compraFolio" name="compraFolio" placeholder="Ej. FAC-2026-01" class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white" />
                </div>
              </div>

              <div class="space-y-2.5">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold text-zinc-300">Partidas</span>
                  <button type="button" (click)="addCompraRow()" class="ops-btn-secondary px-3 text-xs">
                    <lucide-icon name="plus" class="w-3.5 h-3.5 text-[#FFB300]" />
                    <span>Línea</span>
                  </button>
                </div>
                @for (line of compraRows(); track $index) {
                  <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center bg-[#1B1B20]/70 border border-white/10 rounded-xl p-2.5">
                    <select
                      [ngModel]="line.insumo_id"
                      (ngModelChange)="updateCompraRow($index, { insumo_id: $event })"
                      class="sm:col-span-5 min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white"
                    >
                      <option [ngValue]="0">Insumo...</option>
                      @for (ins of insumos(); track ins.id) {
                        <option [ngValue]="ins.id">{{ ins.nombre }} ({{ ins.unidad_medida }})</option>
                      }
                    </select>
                    <div class="grid grid-cols-2 sm:col-span-6 gap-2">
                      <input
                        type="number"
                        inputmode="decimal"
                        step="0.01"
                        min="0.01"
                        [ngModel]="line.cantidad"
                        (ngModelChange)="updateCompraRow($index, { cantidad: $event })"
                        placeholder="Cant."
                        class="min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white ops-tabular"
                      />
                      <input
                        type="number"
                        inputmode="decimal"
                        step="0.01"
                        min="0"
                        [ngModel]="line.costo_unitario"
                        (ngModelChange)="updateCompraRow($index, { costo_unitario: $event })"
                        placeholder="Costo u."
                        class="min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white ops-tabular"
                      />
                    </div>
                    <button type="button" (click)="removeCompraRow($index)" aria-label="Quitar línea" class="sm:col-span-1 w-full sm:w-11 h-11 flex items-center justify-center text-zinc-400 hover:text-rose-300 cursor-pointer">
                      <lucide-icon name="trash-2" class="w-4 h-4" />
                    </button>
                  </div>
                }
              </div>

              <button
                type="button"
                (click)="submitCompra(true)"
                [disabled]="saving() || usingOfflineSnapshot()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Registrar y confirmar compra (actualizar CPP)
              </button>
            </div>

            <div class="lg:col-span-6 ops-surface rounded-2xl p-4 space-y-2.5">
              <h2 class="text-xs font-bold uppercase tracking-wider text-white ops-tabular">
                Historial de Compras ({{ compras().length }})
              </h2>
              @if (compras().length === 0) {
                <p class="text-xs text-zinc-400 py-8 text-center">No hay compras registradas aún.</p>
              } @else {
                <div class="space-y-2.5">
                  @for (c of compras(); track c.id) {
                    <div class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                      <div class="space-y-1 min-w-0">
                        <p class="font-bold text-white ops-tabular">
                          Compra #{{ c.id }} · {{ c.proveedores?.nombre || 'Proveedor' }}
                          @if (c.folio_factura) { · {{ c.folio_factura }} }
                        </p>
                        <p class="text-zinc-300 ops-tabular">
                          {{ c.fecha_compra }} · Sub: &#36;{{ c.subtotal | number:'1.2-2' }} · Imp: &#36;{{ c.impuestos | number:'1.2-2' }} · Total: <strong class="text-[#FFB300]">&#36;{{ c.total | number:'1.2-2' }}</strong>
                        </p>
                        <p class="text-[11px] text-zinc-400 ops-tabular">
                          {{ c.items_compra_insumo?.length || 0 }} partidas
                          @if (c.confirmado_en) { · Confirmada {{ c.confirmado_en | date:'short' }} }
                        </p>
                        @if (c.notas) {
                          <p class="text-[11px] text-zinc-400 italic">{{ c.notas }}</p>
                        }
                      </div>
                      @if (c.estado === 'borrador') {
                        <button
                          type="button"
                          (click)="confirmExistingCompra(c.id)"
                          [disabled]="saving() || usingOfflineSnapshot()"
                          class="min-h-[44px] px-3.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 font-bold cursor-pointer shrink-0"
                        >
                          Confirmar
                        </button>
                      } @else {
                        <span class="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold uppercase shrink-0 self-start sm:self-center">
                          {{ c.estado }}
                        </span>
                      }
                    </div>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- TAB 5: MERMAS OPERATIVAS -->
        @if (!canManage() || activeTab() === 'mermas') {
          <section data-testid="inventory-merma-panel" class="max-w-2xl ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
            <div>
              <h2 class="text-sm font-bold uppercase tracking-wider text-[#FFB300]">
                Registrar Merma Operativa / Cocina
              </h2>
              <p class="text-xs text-zinc-400 mt-0.5">
                Descuenta materia prima dañada, quemada o caducada generando registro en Kardex y auditoría.
              </p>
            </div>

            <form (ngSubmit)="submitWaste()" class="space-y-3">
              <div>
                <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Insumo *</label>
                <select
                  [(ngModel)]="wasteInsumoId"
                  name="wasteInsumoId"
                  data-testid="waste-insumo-select"
                  class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white"
                >
                  <option [ngValue]="null">Seleccionar insumo...</option>
                  @for (wi of wasteInsumos(); track wi.id) {
                    <option [ngValue]="wi.id">
                      {{ wi.nombre }} (Disp: {{ wi.stock_actual }} {{ wi.unidad_medida }})
                    </option>
                  }
                </select>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Cantidad *</label>
                  <input
                    type="number"
                    inputmode="decimal"
                    step="0.01"
                    min="0.01"
                    [(ngModel)]="wasteCantidad"
                    name="wasteCantidad"
                    data-testid="waste-qty-input"
                    class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white ops-tabular"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Motivo obligatorio *</label>
                  <input
                    type="text"
                    [(ngModel)]="wasteMotivo"
                    name="wasteMotivo"
                    data-testid="waste-reason-input"
                    placeholder="Ej. Producto quemado en parrilla"
                    class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                [disabled]="saving() || usingOfflineSnapshot()"
                data-testid="waste-submit-btn"
                class="ops-btn-primary w-full sm:w-auto px-5 text-xs uppercase tracking-wider"
              >
                Registrar merma
              </button>
            </form>
          </section>
        }

        <!-- TAB 6: CONTEO FÍSICO -->
        @if (canManage() && activeTab() === 'conteo') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-6 ops-surface rounded-2xl p-4 space-y-3">
              <h2 class="text-xs font-bold uppercase tracking-wider text-[#FFB300]">
                Nuevo Conteo Físico
              </h2>
              <div>
                <label class="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Notas del conteo</label>
                <input type="text" [(ngModel)]="conteoNotas" name="conteoNotas" placeholder="Notas del conteo semanal..." class="w-full min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-white" />
              </div>

              <div class="flex items-center justify-between">
                <span class="text-xs font-bold text-zinc-300">Insumos contados</span>
                <button type="button" (click)="addConteoRow()" class="ops-btn-secondary px-3 text-xs">
                  <lucide-icon name="plus" class="w-3.5 h-3.5 text-[#FFB300]" />
                  <span>Agregar</span>
                </button>
              </div>

              @for (row of conteoRows(); track $index) {
                @let sysInsumo = getInsumoById(row.insumo_id);
                <div class="bg-[#1B1B20]/70 border border-white/10 rounded-xl p-2.5 space-y-1.5">
                  <div class="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <select
                      [ngModel]="row.insumo_id"
                      (ngModelChange)="updateConteoRow($index, { insumo_id: $event })"
                      class="sm:col-span-7 min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white"
                    >
                      <option [ngValue]="0">Insumo...</option>
                      @for (ins of insumos(); track ins.id) {
                        <option [ngValue]="ins.id">{{ ins.nombre }} (Sis: {{ ins.stock_actual }} {{ ins.unidad_medida }})</option>
                      }
                    </select>
                    <input
                      type="number"
                      inputmode="decimal"
                      step="0.01"
                      min="0"
                      [ngModel]="row.cantidad_contada"
                      (ngModelChange)="updateConteoRow($index, { cantidad_contada: $event })"
                      placeholder="Contada"
                      class="sm:col-span-4 min-h-[44px] px-2.5 rounded-lg bg-[#0B0B0D] border border-white/12 text-base sm:text-xs text-white ops-tabular"
                    />
                    <button type="button" (click)="removeConteoRow($index)" aria-label="Quitar insumo" class="sm:col-span-1 w-full sm:w-11 h-11 flex items-center justify-center text-zinc-400 hover:text-rose-300 cursor-pointer">
                      <lucide-icon name="trash-2" class="w-4 h-4" />
                    </button>
                  </div>
                  @if (sysInsumo) {
                    @let diff = (row.cantidad_contada || 0) - sysInsumo.stock_actual;
                    <p class="text-[11px] ops-tabular px-1 text-zinc-400">
                      Sistema: {{ sysInsumo.stock_actual | number:'1.2-2' }} {{ sysInsumo.unidad_medida }} · Diferencia:
                      <strong [class]="diff === 0 ? 'text-emerald-300' : diff > 0 ? 'text-cyan-300' : 'text-rose-300'">
                        {{ diff >= 0 ? '+' : '' }}{{ diff | number:'1.2-2' }} {{ sysInsumo.unidad_medida }}
                      </strong>
                    </p>
                  }
                </div>
              }

              <button
                type="button"
                (click)="submitConteo()"
                [disabled]="saving() || usingOfflineSnapshot()"
                class="ops-btn-primary w-full text-xs uppercase tracking-wider"
              >
                Cerrar conteo físico y aplicar ajustes
              </button>
            </div>

            <div class="lg:col-span-6 ops-surface rounded-2xl p-4 space-y-2.5">
              <h2 class="text-xs font-bold uppercase tracking-wider text-white ops-tabular">
                Conteos Recientes ({{ conteos().length }})
              </h2>
              @if (conteos().length === 0) {
                <p class="text-xs text-zinc-400 py-8 text-center">Sin conteos registrados aún.</p>
              } @else {
                <div class="space-y-2.5">
                  @for (cf of conteos(); track cf.id) {
                    @let impact = conteoImpactTotal(cf);
                    <div class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-3.5 text-xs space-y-1">
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-bold text-white ops-tabular">Conteo #{{ cf.id }} · {{ cf.fecha_conteo }}</span>
                        <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold uppercase">
                          {{ cf.estado }}
                        </span>
                      </div>
                      <p class="text-[11px] text-zinc-400 ops-tabular">
                        {{ cf.items_conteo_fisico?.length || 0 }} insumos
                        @if (cf.cerrado_en) { · Cerrado {{ cf.cerrado_en | date:'short' }} }
                        @if (impact !== null) {
                          · Impacto: <strong [class]="impact >= 0 ? 'text-emerald-300' : 'text-rose-300'">{{ impact >= 0 ? '+' : '' }}&#36;{{ impact | number:'1.2-2' }}</strong>
                        }
                      </p>
                      @if (cf.notas) {
                        <p class="text-zinc-300 italic">{{ cf.notas }}</p>
                      }
                    </div>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- TAB 7: KARDEX APPEND-ONLY -->
        @if (canManage() && activeTab() === 'kardex') {
          <section class="ops-surface rounded-2xl p-4 space-y-3.5">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h2 class="text-xs font-bold uppercase tracking-wider text-white ops-tabular">
                Kardex de Movimientos ({{ filteredKardex().length }})
              </h2>
              <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-hide pb-0.5">
                @for (kf of kardexFilters; track kf.id) {
                  <button
                    type="button"
                    (click)="kardexTypeFilter.set(kf.id)"
                    class="min-h-[40px] px-3 rounded-xl text-xs font-bold border transition-colors cursor-pointer shrink-0"
                    [class]="kardexTypeFilter() === kf.id ? 'bg-[#FFB300] border-[#FFB300] text-[#09090B]' : 'bg-[#1B1B20] border-white/10 text-zinc-200'"
                  >
                    {{ kf.label }}
                  </button>
                }
              </div>
            </div>

            @if (filteredKardex().length === 0) {
              <p class="text-xs text-zinc-400 py-8 text-center">Sin movimientos de inventario para este filtro.</p>
            } @else {
              <div class="space-y-2">
                @for (mov of filteredKardex(); track mov.id) {
                  <div class="rounded-xl border border-white/10 bg-[#1B1B20]/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div class="space-y-0.5 min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-bold text-white">{{ mov.insumos?.nombre || 'Insumo #' + mov.insumo_id }}</span>
                        <span class="px-2 py-0.5 rounded-md bg-white/8 text-[10px] font-bold uppercase text-zinc-200">
                          {{ mov.tipo_movimiento }}
                        </span>
                        @if (mov.referencia_tabla) {
                          <span class="text-[11px] text-zinc-400 font-mono">
                            {{ mov.referencia_tabla }}{{ mov.referencia_id ? ' #' + mov.referencia_id : '' }}
                          </span>
                        }
                      </div>
                      <p class="text-zinc-400 ops-tabular">
                        {{ mov.motivo || 'Sin descripción' }} · {{ mov.created_at | date:'short' }}
                        @if (mov.costo_unitario > 0) {
                          · Costo u.: &#36;{{ mov.costo_unitario | number:'1.2-4' }}
                        }
                      </p>
                    </div>
                    <div class="sm:text-right ops-tabular shrink-0">
                      <span [class]="mov.cantidad >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'">
                        {{ mov.cantidad >= 0 ? '+' : '' }}{{ mov.cantidad | number:'1.2-4' }} {{ mov.insumos?.unidad_medida }}
                      </span>
                      <p class="text-[11px] text-zinc-400">
                        {{ mov.stock_anterior | number:'1.2-2' }} → {{ mov.stock_posterior | number:'1.2-2' }}
                      </p>
                    </div>
                  </div>
                }
              </div>
            }
          </section>
        }
      </main>
    </div>
  `,
})
export class InventoryPage implements OnInit {
  private readonly inventoryService = inject(InventoryService);
  private readonly productsService = inject(ProductsService);
  private readonly modifiersService = inject(ModifiersService);
  private readonly toastService = inject(ToastService);

  readonly categories = this.inventoryService.categories;
  readonly suppliers = this.inventoryService.suppliers;
  readonly insumos = this.inventoryService.insumos;
  readonly subproductos = this.inventoryService.subproductos;
  readonly recetas = this.inventoryService.recetas;
  readonly compras = this.inventoryService.compras;
  readonly kardex = this.inventoryService.kardex;
  readonly conteos = this.inventoryService.conteos;
  readonly wasteInsumos = this.inventoryService.wasteInsumos;

  readonly loading = this.inventoryService.loading;
  readonly saving = this.inventoryService.saving;
  readonly error = this.inventoryService.error;
  readonly schemaPending = this.inventoryService.schemaPending;
  readonly usingOfflineSnapshot = this.inventoryService.usingOfflineSnapshot;
  readonly canManage = this.inventoryService.canManageInventory;
  readonly lowStockInsumos = this.inventoryService.lowStockInsumos;
  readonly outOfStockCount = this.inventoryService.outOfStockCount;
  readonly lowStockCount = this.inventoryService.lowStockCount;

  readonly activeTab = signal<InventoryTab>('insumos');
  readonly insumoSearch = signal('');
  readonly onlyLowStock = signal(false);

  readonly managerTabs: readonly { id: InventoryTab; label: string }[] = [
    { id: 'insumos', label: 'Insumos y Alertas' },
    { id: 'proveedores', label: 'Proveedores' },
    { id: 'recetas', label: 'Recetas / Merma' },
    { id: 'compras', label: 'Compras CPP' },
    { id: 'mermas', label: 'Mermas Operativas' },
    { id: 'conteo', label: 'Conteo Físico' },
    { id: 'kardex', label: 'Kardex' },
  ];

  readonly unidadesMedida: readonly UnidadMedida[] = ['g', 'kg', 'ml', 'l', 'pza', 'porcion'];

  readonly filteredInsumos = computed(() => {
    const q = this.insumoSearch().trim().toLowerCase();
    const lowOnly = this.onlyLowStock();
    return this.insumos().filter((i) => {
      if (lowOnly && i.estado_stock === 'disponible') return false;
      if (!q) return true;
      return (
        i.nombre.toLowerCase().includes(q) ||
        (i.sku || '').toLowerCase().includes(q) ||
        (i.proveedores?.nombre || '').toLowerCase().includes(q)
      );
    });
  });

  readonly kardexTypeFilter = signal<'all' | 'entrada_compra' | 'salida_venta' | 'merma_operativa' | 'ajuste_conteo'>('all');
  readonly kardexFilters = [
    { id: 'all', label: 'Todos' },
    { id: 'entrada_compra', label: 'Compras' },
    { id: 'salida_venta', label: 'Ventas' },
    { id: 'merma_operativa', label: 'Mermas' },
    { id: 'ajuste_conteo', label: 'Conteos' },
  ] as const;

  readonly filteredKardex = computed(() => {
    const type = this.kardexTypeFilter();
    const list = this.kardex();
    if (type === 'all') return list;
    return list.filter((m) => m.tipo_movimiento === type);
  });

  // Form Insumo
  insumoFormId: number | undefined;
  insumoNombre = '';
  insumoCategoriaId: number | null = null;
  insumoProveedorId: number | null = null;
  insumoUnidad: UnidadMedida = 'g';
  insumoStockActual = 0;
  insumoStockMinimo = 0;
  insumoStockOptimo: number | null = null;
  insumoCpp = 0;
  insumoMermaPct = 0;
  insumoSku = '';

  // Form Proveedor
  supFormId: number | undefined;
  supNombre = '';
  supContacto = '';
  supTelefono = '';
  supEmail = '';
  supRfc = '';
  supDiasCredito = 0;
  supNotas = '';

  // Constructor Recetas
  readonly recipeTargetKind = signal<RecipeTargetKind>('producto');
  readonly recipeTargetId = signal<number | null>(null);
  recipeYield = 1;
  recipeNotes = '';
  readonly recipeRows = signal<
    {
      kind: 'insumo' | 'subproducto';
      insumo_id: number | null;
      subproducto_componente_id: number | null;
      cantidad_neta: number;
      merma_aplicada_pct: number | null;
    }[]
  >([]);

  readonly recipeTargetOptions = computed<{ id: number; label: string }[]>(() => {
    const kind = this.recipeTargetKind();
    if (kind === 'producto') {
      return this.productsService
        .products()
        .filter((p) => p.price_type === 'simple')
        .map((p) => ({ id: Number(p.id), label: p.nombre }));
    }
    if (kind === 'variante') {
      const list: { id: number; label: string }[] = [];
      for (const p of this.productsService.products()) {
        for (const v of p.variants ?? []) {
          list.push({ id: Number(v.id), label: `${p.nombre} · ${v.nombre}` });
        }
      }
      return list;
    }
    if (kind === 'modificador') {
      return this.modifiersService.modifiers().map((m) => ({
        id: Number(m.id),
        label: m.nombre,
      }));
    }
    return this.subproductos().map((s) => ({
      id: s.id,
      label: `${s.nombre} (${s.unidad_medida})`,
    }));
  });

  readonly estimatedRecipeCost = computed(() => {
    const insMap = new Map(this.insumos().map((i) => [i.id, i]));
    const subMap = new Map(this.subproductos().map((s) => [s.id, s]));
    let total = 0;
    for (const r of this.recipeRows()) {
      if (!r.cantidad_neta || r.cantidad_neta <= 0) continue;
      if (r.kind === 'insumo' && r.insumo_id) {
        const ins = insMap.get(Number(r.insumo_id));
        if (!ins) continue;
        const merma = Math.min(99.99, Math.max(0, r.merma_aplicada_pct ?? ins.merma_estandar_pct ?? 0));
        total += (Number(r.cantidad_neta) / (1 - merma / 100)) * ins.costo_promedio_ponderado;
      } else if (r.kind === 'subproducto' && r.subproducto_componente_id) {
        const sp = subMap.get(Number(r.subproducto_componente_id));
        if (!sp) continue;
        const merma = Math.min(99.99, Math.max(0, r.merma_aplicada_pct ?? 0));
        total += (Number(r.cantidad_neta) / (1 - merma / 100)) * sp.costo_unitario;
      }
    }
    const yieldNum = this.recipeYield > 0 ? this.recipeYield : 1;
    return total / yieldNum;
  });

  // Subproducto rápido
  subNombre = '';
  subUnidad: UnidadMedida = 'g';
  subRendimiento = 1;

  // Compras
  compraProveedorId: number | null = null;
  compraFolio = '';
  readonly compraRows = signal<ItemCompraInsumo[]>([{ insumo_id: 0, cantidad: 1, costo_unitario: 0 }]);
  readonly compraEstimatedTotal = computed(() =>
    this.compraRows().reduce((acc, r) => acc + Number(r.cantidad || 0) * Number(r.costo_unitario || 0), 0)
  );

  // Mermas
  wasteInsumoId: number | null = null;
  wasteCantidad = 1;
  wasteMotivo = '';

  // Conteos
  conteoNotas = '';
  readonly conteoRows = signal<ItemConteoFisico[]>([{ insumo_id: 0, cantidad_contada: 0 }]);

  constructor() {
    effect(() => {
      if (!this.canManage() && this.activeTab() !== 'mermas') {
        this.activeTab.set('mermas');
      }
    });
  }

  ngOnInit(): void {
    void this.inventoryService.loadDashboard();
    if (this.canManage()) {
      this.modifiersService.reloadAll?.();
    }
  }

  refresh(): void {
    void this.inventoryService.loadDashboard();
  }

  resetInsumoForm(): void {
    this.insumoFormId = undefined;
    this.insumoNombre = '';
    this.insumoCategoriaId = null;
    this.insumoProveedorId = null;
    this.insumoUnidad = 'g';
    this.insumoStockActual = 0;
    this.insumoStockMinimo = 0;
    this.insumoStockOptimo = null;
    this.insumoCpp = 0;
    this.insumoMermaPct = 0;
    this.insumoSku = '';
  }

  editInsumo(ins: Insumo): void {
    this.insumoFormId = ins.id;
    this.insumoNombre = ins.nombre;
    this.insumoCategoriaId = ins.categoria_id;
    this.insumoProveedorId = ins.proveedor_preferido_id;
    this.insumoUnidad = ins.unidad_medida;
    this.insumoStockActual = ins.stock_actual;
    this.insumoStockMinimo = ins.stock_minimo;
    this.insumoStockOptimo = ins.stock_optimo ?? null;
    this.insumoCpp = ins.costo_promedio_ponderado;
    this.insumoMermaPct = ins.merma_estandar_pct;
    this.insumoSku = ins.sku || '';
  }

  async submitInsumo(): Promise<void> {
    if (!this.insumoNombre.trim()) {
      this.toastService.show('El nombre del insumo es obligatorio.', 'error');
      return;
    }
    const res = await this.inventoryService.saveInsumo({
      id: this.insumoFormId,
      nombre: this.insumoNombre,
      categoria_id: this.insumoCategoriaId,
      proveedor_preferido_id: this.insumoProveedorId,
      unidad_medida: this.insumoUnidad,
      stock_actual: this.insumoStockActual,
      stock_minimo: this.insumoStockMinimo,
      stock_optimo: this.insumoStockOptimo,
      costo_promedio_ponderado: this.insumoCpp,
      merma_estandar_pct: this.insumoMermaPct,
      sku: this.insumoSku,
      activo: true,
    });
    if (!res.success) {
      this.toastService.show(res.error || 'Error guardando insumo.', 'error');
      return;
    }
    this.resetInsumoForm();
  }

  resetSupplierForm(): void {
    this.supFormId = undefined;
    this.supNombre = '';
    this.supContacto = '';
    this.supTelefono = '';
    this.supEmail = '';
    this.supRfc = '';
    this.supDiasCredito = 0;
    this.supNotas = '';
  }

  editSupplier(sup: Proveedor): void {
    this.supFormId = sup.id;
    this.supNombre = sup.nombre;
    this.supContacto = sup.contacto_nombre || '';
    this.supTelefono = sup.telefono || '';
    this.supEmail = sup.email || '';
    this.supRfc = sup.rfc || '';
    this.supDiasCredito = sup.dias_credito;
    this.supNotas = sup.notas || '';
  }

  async submitSupplier(): Promise<void> {
    if (!this.supNombre.trim()) {
      this.toastService.show('El nombre del proveedor es obligatorio.', 'error');
      return;
    }
    const res = await this.inventoryService.saveSupplier({
      id: this.supFormId,
      nombre: this.supNombre,
      contacto_nombre: this.supContacto,
      telefono: this.supTelefono,
      email: this.supEmail || null,
      rfc: this.supRfc,
      dias_credito: this.supDiasCredito,
      notas: this.supNotas || null,
      activo: true,
    });
    if (!res.success) {
      this.toastService.show(res.error || 'Error guardando proveedor.', 'error');
      return;
    }
    this.resetSupplierForm();
  }

  loadRecipeIntoBuilder(rec: {
    producto_id: number | null;
    variante_id: number | null;
    modificador_id: number | null;
    subproducto_id: number | null;
  }): void {
    if (rec.producto_id) {
      this.recipeTargetKind.set('producto');
      this.onSelectRecipeTarget(rec.producto_id);
    } else if (rec.variante_id) {
      this.recipeTargetKind.set('variante');
      this.onSelectRecipeTarget(rec.variante_id);
    } else if (rec.modificador_id) {
      this.recipeTargetKind.set('modificador');
      this.onSelectRecipeTarget(rec.modificador_id);
    } else if (rec.subproducto_id) {
      this.recipeTargetKind.set('subproducto');
      this.onSelectRecipeTarget(rec.subproducto_id);
    }
  }

  getInsumoById(id: number): Insumo | undefined {
    const numId = Number(id);
    if (!numId) return undefined;
    return this.insumos().find((i) => i.id === numId);
  }

  conteoImpactTotal(cf: { items_conteo_fisico?: ItemConteoFisico[] }): number | null {
    const items = cf.items_conteo_fisico;
    if (!items || items.length === 0) return null;
    let hasValue = false;
    let total = 0;
    for (const it of items) {
      if (it.impacto_monetario !== undefined && it.impacto_monetario !== null) {
        hasValue = true;
        total += Number(it.impacto_monetario);
      }
    }
    return hasValue ? total : null;
  }

  onRecipeTargetKindChange(kind: RecipeTargetKind): void {
    this.recipeTargetKind.set(kind);
    this.recipeTargetId.set(null);
    this.recipeRows.set([]);
  }

  onSelectRecipeTarget(id: number | null): void {
    this.recipeTargetId.set(id);
    if (!id) {
      this.recipeRows.set([]);
      return;
    }
    const kind = this.recipeTargetKind();
    const existing = this.recetas().find(
      (r) =>
        (kind === 'producto' && r.producto_id === id) ||
        (kind === 'variante' && r.variante_id === id) ||
        (kind === 'modificador' && r.modificador_id === id) ||
        (kind === 'subproducto' && r.subproducto_id === id)
    );
    if (existing) {
      this.recipeYield = existing.cantidad_rendimiento;
      this.recipeNotes = existing.notas_preparacion || '';
      this.recipeRows.set(
        (existing.items_receta ?? []).map((it) => ({
          kind: it.subproducto_componente_id ? 'subproducto' : 'insumo',
          insumo_id: it.insumo_id,
          subproducto_componente_id: it.subproducto_componente_id,
          cantidad_neta: it.cantidad_neta,
          merma_aplicada_pct: it.merma_aplicada_pct,
        }))
      );
    } else {
      this.recipeYield = 1;
      this.recipeNotes = '';
      this.recipeRows.set([
        { kind: 'insumo', insumo_id: null, subproducto_componente_id: null, cantidad_neta: 1, merma_aplicada_pct: null },
      ]);
    }
  }

  addRecipeRow(): void {
    this.recipeRows.update((rows) => [
      ...rows,
      { kind: 'insumo', insumo_id: null, subproducto_componente_id: null, cantidad_neta: 1, merma_aplicada_pct: null },
    ]);
  }

  updateRecipeRow(
    idx: number,
    patch: Partial<{
      kind: 'insumo' | 'subproducto';
      insumo_id: number | null;
      subproducto_componente_id: number | null;
      cantidad_neta: number;
      merma_aplicada_pct: number | null;
    }>
  ): void {
    this.recipeRows.update((rows) =>
      rows.map((r, i) => (i === idx ? { ...r, ...patch } : r))
    );
  }

  removeRecipeRow(idx: number): void {
    this.recipeRows.update((rows) => rows.filter((_, i) => i !== idx));
  }

  async submitRecipe(): Promise<void> {
    const targetId = this.recipeTargetId();
    if (!targetId) return;

    const kind = this.recipeTargetKind();
    const items: ItemRecetaInput[] = this.recipeRows()
      .filter((r) => (r.insumo_id || r.subproducto_componente_id) && r.cantidad_neta > 0)
      .map((r) => ({
        insumo_id: r.kind === 'insumo' ? Number(r.insumo_id) : null,
        subproducto_componente_id: r.kind === 'subproducto' ? Number(r.subproducto_componente_id) : null,
        cantidad_neta: Number(r.cantidad_neta),
        merma_aplicada_pct:
          r.merma_aplicada_pct !== null && r.merma_aplicada_pct !== undefined
            ? Number(r.merma_aplicada_pct)
            : null,
      }));

    const payload = {
      producto_id: kind === 'producto' ? targetId : null,
      variante_id: kind === 'variante' ? targetId : null,
      modificador_id: kind === 'modificador' ? targetId : null,
      subproducto_id: kind === 'subproducto' ? targetId : null,
      cantidad_rendimiento: Math.max(0.0001, Number(this.recipeYield || 1)),
      notas_preparacion: this.recipeNotes || null,
      activo: true,
    };

    const res = await this.inventoryService.saveReceta(payload, items);
    if (!res.success) {
      this.toastService.show(res.error || 'Error guardando receta.', 'error');
    }
  }

  async submitSubproducto(): Promise<void> {
    if (!this.subNombre.trim()) {
      this.toastService.show('El nombre del subproducto es obligatorio.', 'error');
      return;
    }
    const res = await this.inventoryService.saveSubproducto({
      nombre: this.subNombre,
      unidad_medida: this.subUnidad,
      rendimiento_lote: this.subRendimiento,
      stock_minimo: 0,
      activo: true,
    });
    if (!res.success) {
      this.toastService.show(res.error || 'Error guardando subproducto.', 'error');
      return;
    }
    this.subNombre = '';
    this.subRendimiento = 1;
  }

  describeRecipeTarget(rec: { producto_id: number | null; variante_id: number | null; modificador_id: number | null; subproducto_id: number | null }): string {
    if (rec.producto_id) {
      const p = this.productsService.products().find((x) => Number(x.id) === rec.producto_id);
      return `Producto: ${p?.nombre || '#' + rec.producto_id}`;
    }
    if (rec.variante_id) {
      return `Variante #${rec.variante_id}`;
    }
    if (rec.modificador_id) {
      const m = this.modifiersService.modifiers().find((x) => Number(x.id) === rec.modificador_id);
      return `Extra: ${m?.nombre || '#' + rec.modificador_id}`;
    }
    const s = this.subproductos().find((x) => x.id === rec.subproducto_id);
    return `Subproducto: ${s?.nombre || '#' + rec.subproducto_id}`;
  }

  addCompraRow(): void {
    this.compraRows.update((rows) => [...rows, { insumo_id: 0, cantidad: 1, costo_unitario: 0 }]);
  }

  updateCompraRow(idx: number, patch: Partial<ItemCompraInsumo>): void {
    this.compraRows.update((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  removeCompraRow(idx: number): void {
    this.compraRows.update((rows) => rows.filter((_, i) => i !== idx));
  }

  async submitCompra(confirm: boolean): Promise<void> {
    if (!this.compraProveedorId) {
      this.toastService.show('Seleccioná un proveedor.', 'error');
      return;
    }
    const items = this.compraRows().filter((r) => Number(r.insumo_id) > 0 && Number(r.cantidad) > 0);
    if (items.length === 0) {
      this.toastService.show('Agregá al menos un insumo con cantidad positiva.', 'error');
      return;
    }
    const res = await this.inventoryService.createAndConfirmCompra(
      { proveedor_id: this.compraProveedorId, folio_factura: this.compraFolio || null },
      items,
      confirm
    );
    if (!res.success) {
      this.toastService.show(res.error || 'Error registrando compra.', 'error');
      return;
    }
    this.compraFolio = '';
    this.compraRows.set([{ insumo_id: 0, cantidad: 1, costo_unitario: 0 }]);
  }

  async confirmExistingCompra(compraId: number): Promise<void> {
    const res = await this.inventoryService.confirmCompra(compraId);
    if (!res.success) {
      this.toastService.show(res.error || 'Error confirmando compra.', 'error');
    }
  }

  async submitWaste(): Promise<void> {
    if (!this.wasteInsumoId || this.wasteCantidad <= 0 || this.wasteMotivo.trim().length < 3) {
      this.toastService.show('Completá insumo, cantidad > 0 y motivo (mínimo 3 caracteres).', 'error');
      return;
    }
    const res = await this.inventoryService.registerWaste(
      this.wasteInsumoId,
      this.wasteCantidad,
      this.wasteMotivo
    );
    if (!res.success) {
      this.toastService.show(res.error || 'Error registrando merma.', 'error');
      return;
    }
    this.wasteCantidad = 1;
    this.wasteMotivo = '';
  }

  addConteoRow(): void {
    this.conteoRows.update((rows) => [...rows, { insumo_id: 0, cantidad_contada: 0 }]);
  }

  updateConteoRow(idx: number, patch: Partial<ItemConteoFisico>): void {
    this.conteoRows.update((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  removeConteoRow(idx: number): void {
    this.conteoRows.update((rows) => rows.filter((_, i) => i !== idx));
  }

  async submitConteo(): Promise<void> {
    const items = this.conteoRows().filter((r) => Number(r.insumo_id) > 0 && Number(r.cantidad_contada) >= 0);
    if (items.length === 0) {
      this.toastService.show('Agregá al menos un insumo contado.', 'error');
      return;
    }
    const res = await this.inventoryService.createAndCloseConteo(this.conteoNotas || null, items);
    if (!res.success) {
      this.toastService.show(res.error || 'Error cerrando conteo.', 'error');
      return;
    }
    this.conteoNotas = '';
    this.conteoRows.set([{ insumo_id: 0, cantidad_contada: 0 }]);
  }
}
