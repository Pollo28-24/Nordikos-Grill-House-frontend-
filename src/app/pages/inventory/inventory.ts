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

    <div class="min-h-screen bg-[#0D0D10] text-[#F5F5F5] pb-20">
      <main class="max-w-7xl mx-auto px-3 sm:px-6 py-5 space-y-5">
        <!-- Header -->
        <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <lucide-icon name="package-search" class="w-6 h-6 text-[#FFB300]" />
            </div>
            <div class="min-w-0">
              <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-white">
                {{ canManage() ? 'Inventario, Recetas y Costos' : 'Registro de Merma Operativa' }}
              </h1>
              <p class="text-xs sm:text-sm text-zinc-400">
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
                class="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs font-extrabold tabular-nums"
              >
                {{ outOfStockCount() }} agotados
              </span>
              <span
                data-testid="inventory-low-badge"
                class="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-xs font-extrabold tabular-nums"
              >
                {{ lowStockCount() }} bajo mínimo
              </span>
            }

            <button
              type="button"
              (click)="refresh()"
              [disabled]="loading()"
              data-testid="inventory-refresh-btn"
              class="h-10 px-3.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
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
              <h2 class="text-sm font-extrabold text-amber-200">
                Módulo pendiente de promoción SQL de Fase 4
              </h2>
              <p class="text-xs text-amber-100/80">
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
              <h2 class="text-sm font-extrabold text-cyan-200">
                Modo solo lectura sin conexión
              </h2>
              <p class="text-xs text-cyan-100/80">
                Estás viendo el último snapshot local de inventario. Las escrituras (compras, conteos, recetas y mermas) requieren conexión a internet.
              </p>
            </div>
          </section>
        }

        @if (error()) {
          <div class="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {{ error() }}
          </div>
        }

        <!-- Pestañas -->
        @if (canManage()) {
          <nav
            data-testid="inventory-manager-tabs"
            class="bg-[#16161B] border border-white/10 rounded-2xl p-2 flex flex-wrap gap-1.5"
          >
            @for (tab of managerTabs; track tab.id) {
              <button
                type="button"
                (click)="activeTab.set(tab.id)"
                [attr.data-testid]="'inv-tab-' + tab.id"
                class="h-9 px-3.5 rounded-xl text-xs font-extrabold border transition cursor-pointer"
                [class]="activeTab() === tab.id
                  ? 'bg-[#FFB300] border-[#FFB300] text-zinc-950'
                  : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/[0.08]'"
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
                  <h2 class="text-xs font-black uppercase tracking-wider text-rose-200">
                    Alertas activas de stock ({{ lowStockInsumos().length }})
                  </h2>
                  <p class="text-xs text-rose-100/80 mt-0.5">
                    @for (al of lowStockInsumos().slice(0, 4); track al.id; let last = $last) {
                      <span>{{ al.nombre }} ({{ al.stock_actual }} {{ al.unidad_medida }}){{ last ? '' : ' · ' }}</span>
                    }
                  </p>
                </div>
                <button
                  type="button"
                  (click)="onlyLowStock.set(!onlyLowStock())"
                  class="h-9 px-3 rounded-xl bg-rose-500/20 border border-rose-500/40 text-xs font-bold text-rose-100 cursor-pointer shrink-0"
                >
                  {{ onlyLowStock() ? 'Ver todos los insumos' : 'Filtrar alertas' }}
                </button>
              </div>
            }

            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <!-- Lista de Insumos -->
              <div class="lg:col-span-8 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="relative flex-1 min-w-[200px]">
                    <input
                      type="text"
                      [ngModel]="insumoSearch()"
                      (ngModelChange)="insumoSearch.set($event)"
                      placeholder="Buscar insumo o SKU..."
                      class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>
                  <button
                    type="button"
                    (click)="resetInsumoForm()"
                    class="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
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
                  <div class="space-y-2">
                    @for (ins of filteredInsumos(); track ins.id) {
                      <div class="rounded-xl border border-white/10 bg-zinc-900/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div class="space-y-0.5 min-w-0">
                          <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-bold text-sm text-white">{{ ins.nombre }}</span>
                            <span
                              class="px-2 py-0.5 rounded-md text-[10px] font-black uppercase"
                              [class]="ins.estado_stock === 'agotado'
                                ? 'bg-rose-500/20 text-rose-300'
                                : ins.estado_stock === 'bajo_minimo'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-emerald-500/15 text-emerald-300'"
                            >
                              {{ ins.estado_stock }}
                            </span>
                            @if (ins.categorias_insumos?.nombre) {
                              <span class="text-[11px] text-zinc-400">
                                {{ ins.categorias_insumos?.nombre }}
                              </span>
                            }
                          </div>
                          <p class="text-xs text-zinc-400 tabular-nums">
                            Stock: <strong class="text-white">{{ ins.stock_actual | number:'1.2-2' }} {{ ins.unidad_medida }}</strong>
                            · Mín: {{ ins.stock_minimo }}
                            · CPP: <strong class="text-amber-300">&#36;{{ ins.costo_promedio_ponderado | number:'1.2-4' }}</strong>
                            · Merma std: {{ ins.merma_estandar_pct }}%
                          </p>
                        </div>

                        <button
                          type="button"
                          (click)="editInsumo(ins)"
                          class="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-bold text-zinc-200 flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <lucide-icon name="pencil" class="w-3.5 h-3.5" />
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
                class="lg:col-span-4 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3 h-fit"
              >
                <h2 class="text-xs font-black uppercase tracking-wider text-[#FFB300]">
                  {{ insumoFormId ? 'Editar Insumo' : 'Alta de Insumo' }}
                </h2>

                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Nombre *</label>
                  <input
                    type="text"
                    [(ngModel)]="insumoNombre"
                    name="insumoNombre"
                    required
                    placeholder="Ej. Carne Ribeye Choice"
                    class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                  />
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Categoría</label>
                    <select [(ngModel)]="insumoCategoriaId" name="insumoCategoriaId" class="w-full h-9 px-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white">
                      <option [ngValue]="null">Sin categoría</option>
                      @for (cat of categories(); track cat.id) {
                        <option [ngValue]="cat.id">{{ cat.nombre }}</option>
                      }
                    </select>
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Unidad</label>
                    <select [(ngModel)]="insumoUnidad" name="insumoUnidad" class="w-full h-9 px-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white">
                      @for (u of unidadesMedida; track u) {
                        <option [value]="u">{{ u }}</option>
                      }
                    </select>
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Stock actual</label>
                    <input type="number" step="0.01" [(ngModel)]="insumoStockActual" name="insumoStockActual" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Stock mínimo</label>
                    <input type="number" step="0.01" min="0" [(ngModel)]="insumoStockMinimo" name="insumoStockMinimo" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">CPP inicial ($)</label>
                    <input type="number" step="0.0001" min="0" [(ngModel)]="insumoCpp" name="insumoCpp" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Merma std (%)</label>
                    <input type="number" step="0.5" min="0" max="99" [(ngModel)]="insumoMermaPct" name="insumoMermaPct" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                  </div>
                </div>

                <div class="grid grid-cols-2 gap-2.5">
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">Proveedor pref.</label>
                    <select [(ngModel)]="insumoProveedorId" name="insumoProveedorId" class="w-full h-9 px-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white">
                      <option [ngValue]="null">Ninguno</option>
                      @for (sup of suppliers(); track sup.id) {
                        <option [ngValue]="sup.id">{{ sup.nombre }}</option>
                      }
                    </select>
                  </div>
                  <div>
                    <label class="block text-[11px] font-bold text-zinc-400 mb-1">SKU</label>
                    <input type="text" [(ngModel)]="insumoSku" name="insumoSku" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                  </div>
                </div>

                <button
                  type="submit"
                  [disabled]="saving() || usingOfflineSnapshot()"
                  class="w-full h-10 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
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
            <div class="lg:col-span-7 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-2.5">
              <div class="flex items-center justify-between">
                <h2 class="text-xs font-black uppercase tracking-wider text-white">
                  Proveedores ({{ suppliers().length }})
                </h2>
                <button
                  type="button"
                  (click)="resetSupplierForm()"
                  class="h-8 px-3 rounded-xl bg-white/[0.06] border border-white/10 text-xs font-bold text-white cursor-pointer"
                >
                  + Nuevo
                </button>
              </div>

              @for (sup of suppliers(); track sup.id) {
                <div class="rounded-xl border border-white/10 bg-zinc-900/70 p-3 flex items-center justify-between gap-2">
                  <div class="text-xs space-y-0.5">
                    <p class="font-bold text-sm text-white">{{ sup.nombre }}</p>
                    <p class="text-zinc-400">
                      {{ sup.contacto_nombre || 'Sin contacto' }}
                      @if (sup.telefono) { · {{ sup.telefono }} }
                      @if (sup.dias_credito > 0) { · Crédito {{ sup.dias_credito }}d }
                    </p>
                  </div>
                  <button
                    type="button"
                    (click)="editSupplier(sup)"
                    class="h-8 px-2.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer"
                  >
                    Editar
                  </button>
                </div>
              }
            </div>

            <form
              (ngSubmit)="submitSupplier()"
              class="lg:col-span-5 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3 h-fit"
            >
              <h2 class="text-xs font-black uppercase tracking-wider text-[#FFB300]">
                {{ supFormId ? 'Editar Proveedor' : 'Nuevo Proveedor' }}
              </h2>
              <input type="text" [(ngModel)]="supNombre" name="supNombre" required placeholder="Nombre comercial *" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
              <div class="grid grid-cols-2 gap-2.5">
                <input type="text" [(ngModel)]="supContacto" name="supContacto" placeholder="Contacto" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                <input type="text" [(ngModel)]="supTelefono" name="supTelefono" placeholder="Teléfono" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <input type="text" [(ngModel)]="supRfc" name="supRfc" placeholder="RFC" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                <input type="number" min="0" [(ngModel)]="supDiasCredito" name="supDiasCredito" placeholder="Días crédito" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
              </div>
              <button
                type="submit"
                [disabled]="saving() || usingOfflineSnapshot()"
                class="w-full h-10 rounded-xl bg-[#FFB300] text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-50"
              >
                Guardar proveedor
              </button>
            </form>
          </section>
        }

        <!-- TAB 3: RECETAS Y SUBPRODUCTOS -->
        @if (canManage() && activeTab() === 'recetas') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-7 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-4">
              <div class="flex items-center justify-between">
                <h2 class="text-xs font-black uppercase tracking-wider text-[#FFB300]">
                  Constructor de Receta / Escandallo
                </h2>
                <span class="text-xs font-bold text-emerald-300 tabular-nums">
                  Costo est. por unidad: &#36;{{ estimatedRecipeCost() | number:'1.2-4' }}
                </span>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Tipo de destino</label>
                  <select
                    [ngModel]="recipeTargetKind()"
                    (ngModelChange)="onRecipeTargetKindChange($event)"
                    class="w-full h-9 px-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                  >
                    <option value="producto">Producto simple</option>
                    <option value="variante">Variante de producto</option>
                    <option value="modificador">Modificador / Extra</option>
                    <option value="subproducto">Subproducto interno</option>
                  </select>
                </div>

                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Destino</label>
                  <select
                    [ngModel]="recipeTargetId()"
                    (ngModelChange)="onSelectRecipeTarget($event)"
                    class="w-full h-9 px-2.5 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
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
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Rendimiento del lote</label>
                  <input type="number" step="0.01" min="0.01" [(ngModel)]="recipeYield" name="recipeYield" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Notas de preparación</label>
                  <input type="text" [(ngModel)]="recipeNotes" name="recipeNotes" placeholder="Término, sellado..." class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                </div>
              </div>

              <div class="space-y-2">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold text-zinc-300">Ingredientes de la receta</span>
                  <button
                    type="button"
                    (click)="addRecipeRow()"
                    class="h-8 px-2.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs font-bold text-white cursor-pointer"
                  >
                    + Agregar ingrediente
                  </button>
                </div>

                @for (row of recipeRows(); track $index) {
                  <div class="grid grid-cols-12 gap-2 items-center bg-zinc-900/70 border border-white/10 rounded-xl p-2">
                    <select
                      [ngModel]="row.kind"
                      (ngModelChange)="updateRecipeRow($index, { kind: $event, insumo_id: null, subproducto_componente_id: null })"
                      class="col-span-3 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                    >
                      <option value="insumo">Insumo</option>
                      <option value="subproducto">Subproducto</option>
                    </select>

                    @if (row.kind === 'insumo') {
                      <select
                        [ngModel]="row.insumo_id"
                        (ngModelChange)="updateRecipeRow($index, { insumo_id: $event })"
                        class="col-span-4 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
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
                        class="col-span-4 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                      >
                        <option [ngValue]="null">Subproducto...</option>
                        @for (sp of subproductos(); track sp.id) {
                          <option [ngValue]="sp.id">{{ sp.nombre }} ({{ sp.unidad_medida }})</option>
                        }
                      </select>
                    }

                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      [ngModel]="row.cantidad_neta"
                      (ngModelChange)="updateRecipeRow($index, { cantidad_neta: $event })"
                      placeholder="Neto"
                      class="col-span-2 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                    />
                    <input
                      type="number"
                      step="1"
                      min="0"
                      max="99"
                      [ngModel]="row.merma_aplicada_pct"
                      (ngModelChange)="updateRecipeRow($index, { merma_aplicada_pct: $event })"
                      placeholder="% Merma"
                      class="col-span-2 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                    />
                    <button
                      type="button"
                      (click)="removeRecipeRow($index)"
                      class="col-span-1 h-8 flex items-center justify-center rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      <lucide-icon name="trash-2" class="w-3.5 h-3.5" />
                    </button>
                  </div>
                }
              </div>

              <button
                type="button"
                (click)="submitRecipe()"
                [disabled]="saving() || usingOfflineSnapshot() || !recipeTargetId()"
                data-testid="save-recipe-btn"
                class="w-full h-10 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-40"
              >
                Guardar receta y recalcular costo
              </button>
            </div>

            <div class="lg:col-span-5 space-y-4">
              <form
                (ngSubmit)="submitSubproducto()"
                class="bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3"
              >
                <h3 class="text-xs font-black uppercase tracking-wider text-white">
                  Nuevo Subproducto Interno
                </h3>
                <input type="text" [(ngModel)]="subNombre" name="subNombre" placeholder="Ej. Aderezo Nórdico" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                <div class="grid grid-cols-2 gap-2.5">
                  <select [(ngModel)]="subUnidad" name="subUnidad" class="w-full h-9 px-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white">
                    @for (u of unidadesMedida; track u) {
                      <option [value]="u">{{ u }}</option>
                    }
                  </select>
                  <input type="number" step="0.01" min="0.01" [(ngModel)]="subRendimiento" name="subRendimiento" placeholder="Rendimiento lote" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
                </div>
                <button
                  type="submit"
                  [disabled]="saving() || usingOfflineSnapshot()"
                  class="w-full h-9 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-xs font-bold text-white cursor-pointer"
                >
                  Crear subproducto
                </button>
              </form>

              <div class="bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-2">
                <h3 class="text-xs font-black uppercase tracking-wider text-white">
                  Recetas activas ({{ recetas().length }})
                </h3>
                @for (rec of recetas(); track rec.id) {
                  <div class="rounded-xl border border-white/10 bg-zinc-900/70 p-2.5 flex items-center justify-between text-xs">
                    <span class="font-semibold text-zinc-200 truncate">
                      {{ describeRecipeTarget(rec) }}
                    </span>
                    <span class="font-mono font-bold text-[#FFB300] shrink-0">
                      &#36;{{ rec.costo_calculado | number:'1.2-4' }}
                    </span>
                  </div>
                }
              </div>
            </div>
          </section>
        }

        <!-- TAB 4: COMPRAS -->
        @if (canManage() && activeTab() === 'compras') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-6 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3">
              <h2 class="text-xs font-black uppercase tracking-wider text-[#FFB300]">
                Registrar Compra a Proveedor
              </h2>
              <div class="grid grid-cols-2 gap-2.5">
                <select [(ngModel)]="compraProveedorId" name="compraProveedorId" class="w-full h-9 px-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white">
                  <option [ngValue]="null">Proveedor *...</option>
                  @for (sup of suppliers(); track sup.id) {
                    <option [ngValue]="sup.id">{{ sup.nombre }}</option>
                  }
                </select>
                <input type="text" [(ngModel)]="compraFolio" name="compraFolio" placeholder="Folio factura" class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />
              </div>

              <div class="space-y-2">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-bold text-zinc-300">Partidas</span>
                  <button type="button" (click)="addCompraRow()" class="h-8 px-2.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs font-bold text-white cursor-pointer">
                    + Línea
                  </button>
                </div>
                @for (line of compraRows(); track $index) {
                  <div class="grid grid-cols-12 gap-2 items-center bg-zinc-900/70 border border-white/10 rounded-xl p-2">
                    <select
                      [ngModel]="line.insumo_id"
                      (ngModelChange)="updateCompraRow($index, { insumo_id: $event })"
                      class="col-span-5 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                    >
                      <option [ngValue]="0">Insumo...</option>
                      @for (ins of insumos(); track ins.id) {
                        <option [ngValue]="ins.id">{{ ins.nombre }} ({{ ins.unidad_medida }})</option>
                      }
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      [ngModel]="line.cantidad"
                      (ngModelChange)="updateCompraRow($index, { cantidad: $event })"
                      placeholder="Cant."
                      class="col-span-3 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      [ngModel]="line.costo_unitario"
                      (ngModelChange)="updateCompraRow($index, { costo_unitario: $event })"
                      placeholder="Costo u."
                      class="col-span-3 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                    />
                    <button type="button" (click)="removeCompraRow($index)" class="col-span-1 h-8 flex items-center justify-center text-zinc-400 hover:text-rose-300 cursor-pointer">
                      <lucide-icon name="trash-2" class="w-3.5 h-3.5" />
                    </button>
                  </div>
                }
              </div>

              <button
                type="button"
                (click)="submitCompra(true)"
                [disabled]="saving() || usingOfflineSnapshot()"
                class="w-full h-10 rounded-xl bg-[#FFB300] text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-40"
              >
                Registrar y confirmar compra (actualizar CPP)
              </button>
            </div>

            <div class="lg:col-span-6 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-2.5">
              <h2 class="text-xs font-black uppercase tracking-wider text-white">
                Historial de Compras ({{ compras().length }})
              </h2>
              @for (c of compras(); track c.id) {
                <div class="rounded-xl border border-white/10 bg-zinc-900/70 p-3 flex items-center justify-between gap-2 text-xs">
                  <div>
                    <p class="font-bold text-white">
                      Compra #{{ c.id }} · {{ c.proveedores?.nombre || 'Proveedor' }}
                      @if (c.folio_factura) { · {{ c.folio_factura }} }
                    </p>
                    <p class="text-zinc-400">{{ c.fecha_compra }} · Total: &#36;{{ c.total | number:'1.2-2' }}</p>
                  </div>
                  @if (c.estado === 'borrador') {
                    <button
                      type="button"
                      (click)="confirmExistingCompra(c.id)"
                      [disabled]="saving() || usingOfflineSnapshot()"
                      class="h-8 px-2.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 font-bold cursor-pointer"
                    >
                      Confirmar
                    </button>
                  } @else {
                    <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-black uppercase">
                      {{ c.estado }}
                    </span>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- TAB 5: MERMAS OPERATIVAS (Accesible a admin/gerente Y cocinero/POS vía obtener_insumos_merma_v1) -->
        @if (!canManage() || activeTab() === 'mermas') {
          <section data-testid="inventory-merma-panel" class="max-w-2xl bg-[#16161B] border border-white/10 rounded-2xl p-5 space-y-4">
            <div>
              <h2 class="text-sm font-black uppercase tracking-wider text-[#FFB300]">
                Registrar Merma Operativa / Cocina
              </h2>
              <p class="text-xs text-zinc-400">
                Descuenta materia prima dañada, quemada o caducada generando registro en Kardex y auditoría.
              </p>
            </div>

            <form (ngSubmit)="submitWaste()" class="space-y-3">
              <div>
                <label class="block text-[11px] font-bold text-zinc-400 mb-1">Insumo *</label>
                <select
                  [(ngModel)]="wasteInsumoId"
                  name="wasteInsumoId"
                  data-testid="waste-insumo-select"
                  class="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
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
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Cantidad *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    [(ngModel)]="wasteCantidad"
                    name="wasteCantidad"
                    data-testid="waste-qty-input"
                    class="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-zinc-400 mb-1">Motivo obligatorio *</label>
                  <input
                    type="text"
                    [(ngModel)]="wasteMotivo"
                    name="wasteMotivo"
                    data-testid="waste-reason-input"
                    placeholder="Ej. Producto quemado en parrilla"
                    class="w-full h-10 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              <button
                type="submit"
                [disabled]="saving() || usingOfflineSnapshot()"
                data-testid="waste-submit-btn"
                class="h-10 px-5 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-40"
              >
                Registrar merma
              </button>
            </form>
          </section>
        }

        <!-- TAB 6: CONTEO FÍSICO -->
        @if (canManage() && activeTab() === 'conteo') {
          <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div class="lg:col-span-6 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3">
              <h2 class="text-xs font-black uppercase tracking-wider text-[#FFB300]">
                Nuevo Conteo Físico
              </h2>
              <input type="text" [(ngModel)]="conteoNotas" name="conteoNotas" placeholder="Notas del conteo semanal..." class="w-full h-9 px-3 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white" />

              <div class="flex items-center justify-between">
                <span class="text-xs font-bold text-zinc-300">Insumos contados</span>
                <button type="button" (click)="addConteoRow()" class="h-8 px-2.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs font-bold text-white cursor-pointer">
                  + Agregar
                </button>
              </div>

              @for (row of conteoRows(); track $index) {
                <div class="grid grid-cols-12 gap-2 items-center bg-zinc-900/70 border border-white/10 rounded-xl p-2">
                  <select
                    [ngModel]="row.insumo_id"
                    (ngModelChange)="updateConteoRow($index, { insumo_id: $event })"
                    class="col-span-7 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                  >
                    <option [ngValue]="0">Insumo...</option>
                    @for (ins of insumos(); track ins.id) {
                      <option [ngValue]="ins.id">{{ ins.nombre }} (Sis: {{ ins.stock_actual }} {{ ins.unidad_medida }})</option>
                    }
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    [ngModel]="row.cantidad_contada"
                    (ngModelChange)="updateConteoRow($index, { cantidad_contada: $event })"
                    placeholder="Contada"
                    class="col-span-4 h-8 px-2 rounded-lg bg-zinc-950 border border-white/10 text-[11px] text-white"
                  />
                  <button type="button" (click)="removeConteoRow($index)" class="col-span-1 h-8 flex items-center justify-center text-zinc-400 hover:text-rose-300 cursor-pointer">
                    <lucide-icon name="trash-2" class="w-3.5 h-3.5" />
                  </button>
                </div>
              }

              <button
                type="button"
                (click)="submitConteo()"
                [disabled]="saving() || usingOfflineSnapshot()"
                class="w-full h-10 rounded-xl bg-[#FFB300] text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer disabled:opacity-40"
              >
                Cerrar conteo físico y aplicar ajustes
              </button>
            </div>

            <div class="lg:col-span-6 bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-2.5">
              <h2 class="text-xs font-black uppercase tracking-wider text-white">
                Conteos Recientes ({{ conteos().length }})
              </h2>
              @for (cf of conteos(); track cf.id) {
                <div class="rounded-xl border border-white/10 bg-zinc-900/70 p-3 text-xs space-y-1">
                  <div class="flex items-center justify-between">
                    <span class="font-bold text-white">Conteo #{{ cf.id }} · {{ cf.fecha_conteo }}</span>
                    <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-black uppercase">
                      {{ cf.estado }}
                    </span>
                  </div>
                  @if (cf.notas) {
                    <p class="text-zinc-400">{{ cf.notas }}</p>
                  }
                </div>
              }
            </div>
          </section>
        }

        <!-- TAB 7: KARDEX APPEND-ONLY -->
        @if (canManage() && activeTab() === 'kardex') {
          <section class="bg-[#16161B] border border-white/10 rounded-2xl p-4 space-y-3">
            <h2 class="text-xs font-black uppercase tracking-wider text-white">
              Kardex de Movimientos (Libro Mayor Append-Only)
            </h2>
            @if (kardex().length === 0) {
              <p class="text-xs text-zinc-400 py-8 text-center">Sin movimientos de inventario.</p>
            } @else {
              <div class="space-y-2">
                @for (mov of kardex(); track mov.id) {
                  <div class="rounded-xl border border-white/10 bg-zinc-900/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="font-bold text-white">{{ mov.insumos?.nombre || 'Insumo #' + mov.insumo_id }}</span>
                        <span class="px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] font-bold uppercase text-zinc-300">
                          {{ mov.tipo_movimiento }}
                        </span>
                      </div>
                      <p class="text-zinc-400">{{ mov.motivo || 'Sin descripción' }} · {{ mov.created_at | date:'short' }}</p>
                    </div>
                    <div class="text-right font-mono">
                      <span [class]="mov.cantidad >= 0 ? 'text-emerald-300 font-bold' : 'text-rose-300 font-bold'">
                        {{ mov.cantidad >= 0 ? '+' : '' }}{{ mov.cantidad | number:'1.2-4' }} {{ mov.insumos?.unidad_medida }}
                      </span>
                      <p class="text-[11px] text-zinc-500">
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
        (i.sku || '').toLowerCase().includes(q)
      );
    });
  });

  // Form Insumo
  insumoFormId: number | undefined;
  insumoNombre = '';
  insumoCategoriaId: number | null = null;
  insumoProveedorId: number | null = null;
  insumoUnidad: UnidadMedida = 'g';
  insumoStockActual = 0;
  insumoStockMinimo = 0;
  insumoCpp = 0;
  insumoMermaPct = 0;
  insumoSku = '';

  // Form Proveedor
  supFormId: number | undefined;
  supNombre = '';
  supContacto = '';
  supTelefono = '';
  supRfc = '';
  supDiasCredito = 0;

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
    this.supRfc = '';
    this.supDiasCredito = 0;
  }

  editSupplier(sup: Proveedor): void {
    this.supFormId = sup.id;
    this.supNombre = sup.nombre;
    this.supContacto = sup.contacto_nombre || '';
    this.supTelefono = sup.telefono || '';
    this.supRfc = sup.rfc || '';
    this.supDiasCredito = sup.dias_credito;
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
      rfc: this.supRfc,
      dias_credito: this.supDiasCredito,
      activo: true,
    });
    if (!res.success) {
      this.toastService.show(res.error || 'Error guardando proveedor.', 'error');
      return;
    }
    this.resetSupplierForm();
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
