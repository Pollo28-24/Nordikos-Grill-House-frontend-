import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DatePipe, DecimalPipe, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService } from '@auth/data-access/auth.services';
import { CashRegisterService } from '@core/services/cash-register.service';
import { ToastService } from '@core/services/toast.service';
import {
  MXN_DENOMINACIONES,
  type ArqueoCajaCorte,
  type CajaOperativa,
} from '@core/models/cash-register.model';
import {
  SupervisorPinModal,
  type SupervisorPinConfirmEvent,
} from '@shared/components/supervisor-pin-modal/supervisor-pin-modal';

type CashRegisterTab = 'operacion' | 'historial' | 'cajas';

@Component({
  selector: 'app-cash-register-page',
  standalone: true,
  imports: [DecimalPipe, DatePipe, FormsModule, LucideAngularModule, SupervisorPinModal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="min-h-screen bg-[#121212] text-white px-4 sm:px-6 lg:px-8 py-6 max-w-7xl mx-auto space-y-6">
      <!-- Encabezado principal -->
      <header class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-5">
        <div class="flex items-center gap-3.5">
          <div class="w-12 h-12 rounded-2xl bg-[#FFB300]/15 border border-[#FFB300]/30 flex items-center justify-center shrink-0">
            <lucide-icon name="wallet" class="w-6 h-6 text-[#FFB300]" />
          </div>
          <div>
            <h1 class="text-xl sm:text-2xl font-black tracking-tight text-white">
              Caja, Movimientos y Arqueo Ciego
            </h1>
            <p class="text-xs sm:text-sm text-zinc-400">
              Abre el turno declarando el efectivo real del cajón, registra entradas o salidas de dinero y cuenta los billetes al cerrar.
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          @if (activeShift(); as turno) {
            <span class="px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center gap-2">
              <span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              {{ turno.caja_codigo }} abierta
            </span>
          } @else {
            <span class="px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center gap-2">
              <lucide-icon name="alert-circle" class="w-4 h-4" />
              Tu caja está cerrada — ábrela para cobrar
            </span>
          }

          <button
            type="button"
            (click)="reloadAll()"
            [disabled]="loading()"
            class="h-10 px-3.5 rounded-xl bg-[#1E1E1E] hover:bg-[#252529] border border-white/10 text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
          >
            <lucide-icon name="refresh-cw" class="w-4 h-4" [class.animate-spin]="loading()" />
            <span>Actualizar</span>
          </button>
        </div>
      </header>

      <!-- Navegación por pestañas -->
      <nav class="flex flex-wrap gap-2 bg-[#181818] border border-white/10 rounded-2xl p-1.5">
        <button
          type="button"
          (click)="setTab('operacion')"
          class="flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
          [class]="activeTab() === 'operacion'
            ? 'bg-[#FFB300] text-zinc-950 shadow'
            : 'text-zinc-400 hover:text-white'"
        >
          <lucide-icon name="calculator" class="w-4 h-4" />
          <span>Operación y Corte</span>
        </button>

        @if (isSupervisor()) {
          <button
            type="button"
            (click)="setTab('historial')"
            class="flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
            [class]="activeTab() === 'historial'
              ? 'bg-[#FFB300] text-zinc-950 shadow'
              : 'text-zinc-400 hover:text-white'"
          >
            <lucide-icon name="history" class="w-4 h-4" />
            <span>Historial de Arqueos</span>
          </button>

          <button
            type="button"
            (click)="setTab('cajas')"
            class="flex-1 sm:flex-none px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
            [class]="activeTab() === 'cajas'
              ? 'bg-[#FFB300] text-zinc-950 shadow'
              : 'text-zinc-400 hover:text-white'"
          >
            <lucide-icon name="settings-2" class="w-4 h-4" />
            <span>Cajas Operativas</span>
          </button>
        }
      </nav>

      <!-- PESTAÑA 1: OPERACIÓN Y CORTE CIEGO -->
      @if (activeTab() === 'operacion') {
        <!-- Resultado reciente de corte ciego (si acaba de cerrar) -->
        @if (lastClosedCorte(); as corte) {
          <section class="bg-[#181818] border border-[#FFB300]/30 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xl">
            <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <span class="text-[11px] font-bold uppercase tracking-widest text-[#FFB300]">
                  Resultado de Arqueo Ciego #{{ corte.id }}
                </span>
                <h2 class="text-lg font-black text-white mt-0.5">
                  {{ corte.caja_codigo }} · {{ corte.caja_nombre }}
                </h2>
              </div>
              <span
                class="px-3.5 py-1.5 rounded-xl text-xs font-black uppercase tracking-wider border"
                [class]="corteBadgeClass(corte.estado)"
              >
                {{ corteEstadoLabel(corte.estado) }}
              </span>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5">
                <span class="text-zinc-500 block">Fondo + Ventas + Ingresos</span>
                <span class="text-base font-black font-mono text-white mt-1 block">
                  Esperado: \${{ corte.efectivo_esperado | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5">
                <span class="text-zinc-500 block">Efectivo declarado</span>
                <span class="text-base font-black font-mono text-[#FFB300] mt-1 block">
                  \${{ corte.efectivo_contado | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5">
                <span class="text-zinc-500 block">Diferencia de efectivo</span>
                <span
                  class="text-base font-black font-mono mt-1 block"
                  [class]="(corte.diferencia_efectivo || 0) === 0
                    ? 'text-emerald-400'
                    : (corte.diferencia_efectivo || 0) > 0
                    ? 'text-cyan-300'
                    : 'text-red-400'"
                >
                  {{ (corte.diferencia_efectivo || 0) >= 0 ? '+' : '' }}\${{ corte.diferencia_efectivo | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#121212] border border-white/10 rounded-xl p-3.5">
                <span class="text-zinc-500 block">Tarjeta + Transf. + Propinas</span>
                <span class="text-sm font-bold font-mono text-zinc-200 mt-1 block">
                  \${{ corte.total_ventas_tarjeta + corte.total_ventas_transferencia | number: '1.2-2' }} ·
                  Prop: \${{ corte.total_propinas | number: '1.2-2' }}
                </span>
              </div>
            </div>

            <div class="flex justify-end">
              <button
                type="button"
                (click)="lastClosedCorte.set(null)"
                class="h-9 px-4 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-zinc-300 cursor-pointer"
              >
                Ocultar comprobante
              </button>
            </div>
          </section>
        }

        @if (!activeShift()) {
          <!-- APERTURA DE TURNO -->
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section class="lg:col-span-2 bg-[#181818] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-5">
              <div>
                <h2 class="text-lg font-black text-white">Abrir Turno de Caja</h2>
                <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                  <strong>Paso 1:</strong> Elige una caja libre. <strong>Paso 2:</strong> Escribe cuánto efectivo físico hay en el cajón (o toca <strong>$0 (Vacía)</strong>). Por seguridad, el monto inicial queda sellado al abrir.
                </p>
              </div>

              <!-- Selector visual de Cajas -->
              <div>
                <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-2">
                  Caja Operativa
                </label>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  @for (caja of registers(); track caja.id) {
                    <button
                      type="button"
                      [disabled]="!caja.activo || Boolean(caja.turno_abierto_id)"
                      (click)="selectedCajaId.set(caja.id)"
                      class="text-left p-4 rounded-xl border transition cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                      [class]="selectedCajaId() === caja.id
                        ? 'bg-[#FFB300]/15 border-[#FFB300] text-white'
                        : 'bg-[#121212] border-white/10 hover:border-white/25'"
                    >
                      <div class="flex items-center justify-between gap-2">
                        <span class="font-black text-sm">{{ caja.codigo }}</span>
                        @if (!caja.activo) {
                          <span class="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-400 text-[10px] font-bold uppercase">
                            Inactiva
                          </span>
                        } @else if (caja.turno_abierto_id) {
                          <span class="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-bold uppercase">
                            Ocupada · {{ caja.usuario_abierto_nombre }}
                          </span>
                        } @else {
                          <span class="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[10px] font-bold uppercase">
                            Disponible
                          </span>
                        }
                      </div>
                      <p class="text-xs text-zinc-400 mt-1">{{ caja.nombre }}</p>
                    </button>
                  }
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                    Fondo Inicial en Efectivo (MXN)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    placeholder="Ej. 0 o 500"
                    [ngModel]="openingAmount()"
                    (ngModelChange)="onOpeningAmountChange($event)"
                    class="w-full bg-[#121212] border border-white/15 rounded-xl px-4 py-3 text-lg font-black font-mono text-[#FFB300] placeholder:text-zinc-600 placeholder:text-sm placeholder:font-sans focus:outline-none focus:border-[#FFB300]"
                  />
                  <div class="flex flex-wrap gap-1.5 mt-2">
                    @for (preset of [0, 500, 1000, 1500, 2000]; track preset) {
                      <button
                        type="button"
                        (click)="openingAmount.set(preset)"
                        class="px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold transition cursor-pointer"
                        [class]="openingAmount() === preset
                          ? 'bg-[#FFB300]/20 border-[#FFB300] text-[#FFB300]'
                          : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-300'"
                      >
                        {{ preset === 0 ? '$0 (Vacía)' : ('$' + preset) }}
                      </button>
                    }
                  </div>
                </div>

                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                    Turno Operativo
                  </label>
                  <select
                    [ngModel]="selectedTurnoCatalogoId()"
                    (ngModelChange)="selectedTurnoCatalogoId.set($event ? +$event : null)"
                    class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-3 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                  >
                    <option [ngValue]="null">Sin especificar</option>
                    @for (t of turnosCatalog(); track t.id) {
                      <option [ngValue]="t.id">{{ t.nombre }}</option>
                    }
                  </select>
                </div>
              </div>

              <div class="rounded-xl p-3.5 bg-amber-500/10 border border-amber-500/25 text-xs text-amber-100/90 flex items-start gap-2.5 leading-relaxed">
                <lucide-icon name="info" class="w-4 h-4 text-[#FFB300] shrink-0 mt-0.5" />
                <div>
                  <p class="font-bold text-white">¿Se puede corregir este monto después?</p>
                  <p class="text-zinc-300 mt-0.5">
                    El monto inicial queda sellado contra alteraciones. Si luego metes más cambio, usa
                    <strong class="text-white">Movimientos de Efectivo → Ingreso de cambio</strong> (sin PIN).
                    Si te equivocaste y pusiste de más antes de cobrar órdenes, cierra la caja de inmediato declarando el efectivo real con una nota y vuelve a abrirla.
                  </p>
                </div>
              </div>

              <div class="pt-1 flex justify-end">
                <button
                  type="button"
                  (click)="handleOpenShift()"
                  [disabled]="submitting() || !selectedCajaId() || !isOpeningAmountValid()"
                  class="h-12 px-6 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-black text-xs sm:text-sm uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                >
                  @if (submitting()) {
                    <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                    <span>Abriendo turno...</span>
                  } @else {
                    <lucide-icon name="check-circle" class="w-4 h-4" />
                    <span>
                      {{ isOpeningAmountValid()
                        ? ('Abrir Turno con $' + (openingAmount()! | number: '1.2-2'))
                        : 'Elige o escribe el monto inicial' }}
                    </span>
                  }
                </button>
              </div>
            </section>

            <!-- Turnos abiertos actualmente + Guía rápida -->
            <div class="space-y-4">
              <aside class="bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-4">
                <h3 class="text-xs font-black uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                  <lucide-icon name="users" class="w-4 h-4 text-[#FFB300]" />
                  Cajas Abiertas Ahora
                </h3>

                @if (openShifts().length === 0) {
                  <p class="text-xs text-zinc-500 py-4 text-center">
                    No hay ningún turno abierto en este momento.
                  </p>
                } @else {
                  <div class="space-y-2.5">
                    @for (s of openShifts(); track s.id) {
                      <div class="bg-[#121212] border border-white/10 rounded-xl p-3 text-xs space-y-1">
                        <div class="flex items-center justify-between">
                          <span class="font-black text-white">{{ s.caja_codigo }}</span>
                          <span class="text-emerald-400 font-bold">Abierta</span>
                        </div>
                        <p class="text-zinc-400">Responsable: {{ s.usuario_apertura_nombre }}</p>
                        <p class="text-zinc-500 font-mono">
                          Fondo: \${{ s.monto_apertura | number: '1.2-2' }} ·
                          {{ s.abierto_en | date: 'short' }}
                        </p>
                      </div>
                    }
                  </div>
                }
              </aside>

              <aside class="bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-2.5 text-xs">
                <h3 class="font-black uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                  <lucide-icon name="help-circle" class="w-4 h-4 text-[#FFB300]" />
                  ¿Cómo funciona?
                </h3>
                <ul class="space-y-2 text-zinc-400 leading-relaxed list-disc pl-4">
                  <li>
                    <strong class="text-zinc-200">Cajero / Mesero:</strong> quien cobra con su cuenta necesita su propia caja abierta. Si <code class="text-[#FFB300]">CAJA-01</code> está ocupada, Gerencia puede crear otra en <em>Cajas Operativas</em>.
                  </li>
                  <li>
                    <strong class="text-zinc-200">Admin / Gerente:</strong> pueden cobrar sobre la única caja abierta del turno aunque la haya abierto un cajero.
                  </li>
                  <li>
                    <strong class="text-zinc-200">PIN POS:</strong> se configura en <em>Mi Perfil → Seguridad</em> (solo Admin/Gerente) para aprobar cortesías, anulaciones o retiros sensibles.
                  </li>
                </ul>
              </aside>
            </div>
          </div>
        } @else {
          <!-- TURNO ACTIVO: MOVIMIENTOS + CORTE CIEGO -->
          @let turno = activeShift()!;

          <!-- Resumen operativo SIN exponer efectivo esperado (Arqueo Ciego estricto) -->
          <section class="bg-[#181818] border border-emerald-500/25 rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="space-y-1">
              <div class="flex items-center gap-2">
                <span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 text-xs font-black">
                  {{ turno.caja_codigo }} · {{ turno.caja_nombre }}
                </span>
                @if (turno.turno_nombre) {
                  <span class="px-2.5 py-1 rounded-lg bg-white/5 text-zinc-300 text-xs font-bold">
                    Turno {{ turno.turno_nombre }}
                  </span>
                }
              </div>
              <p class="text-xs text-zinc-400">
                Abierto por <strong class="text-white">{{ turno.usuario_apertura_nombre }}</strong> el
                {{ turno.abierto_en | date: 'short' }}
              </p>
            </div>

            <div class="flex flex-wrap gap-3 text-xs">
              <div class="bg-[#121212] border border-white/10 rounded-xl px-4 py-2.5">
                <span class="text-zinc-500 block">Fondo Inicial (Sellado)</span>
                <span class="text-sm font-black font-mono text-white">
                  \${{ turno.monto_apertura | number: '1.2-2' }}
                </span>
              </div>
              <div class="bg-[#121212] border border-white/10 rounded-xl px-4 py-2.5">
                <span class="text-zinc-500 block">Cobros en Turno</span>
                <span class="text-sm font-black font-mono text-[#FFB300]">
                  {{ turno.pagos_count || 0 }} transacciones
                </span>
              </div>
              <div class="bg-[#121212] border border-amber-500/20 rounded-xl px-4 py-2.5 flex items-center gap-2">
                <lucide-icon name="eye-off" class="w-4 h-4 text-amber-400 shrink-0" />
                <span class="text-amber-200 font-semibold">Conteo Ciego: el esperado se muestra al cerrar</span>
              </div>
            </div>
          </section>

          <div class="grid grid-cols-1 xl:grid-cols-5 gap-6">
            <!-- Columna izquierda: Movimientos de caja -->
            <section class="xl:col-span-2 bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-5">
              <div>
                <h2 class="text-base font-black text-white flex items-center gap-2">
                  <lucide-icon name="arrow-up-right" class="w-4 h-4 text-[#FFB300]" />
                  Movimientos de Efectivo
                </h2>
                <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                  Usa <strong>Ingreso de cambio</strong> para sumar efectivo sin pedir PIN. Los retiros o pagos marcados con <strong>(PIN Gerente)</strong> los autoriza Gerencia/Admin.
                </p>
              </div>

              <div class="space-y-3 bg-[#121212] border border-white/10 rounded-xl p-4">
                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                    Categoría
                  </label>
                  <select
                    [ngModel]="movementCategoryId()"
                    (ngModelChange)="movementCategoryId.set($event ? +$event : null)"
                    class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                  >
                    @for (cat of movementCategories(); track cat.id) {
                      <option [value]="cat.id">
                        [{{ cat.tipo === 'ingreso' ? 'Ingreso' : 'Egreso' }}] {{ cat.nombre }}{{
                          cat.requiere_autorizacion_gerente ? ' (PIN Gerente)' : ''
                        }}
                      </option>
                    }
                  </select>
                </div>

                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                    Monto (MXN)
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="1"
                    [ngModel]="movementAmount()"
                    (ngModelChange)="movementAmount.set(+$event || 0)"
                    class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2.5 text-sm font-black font-mono text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </div>

                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                    Descripción / Folio
                  </label>
                  <input
                    type="text"
                    maxlength="200"
                    [ngModel]="movementDescription()"
                    (ngModelChange)="movementDescription.set($event)"
                    placeholder="Ej. Metí cambio adicional / hielo / retiro a caja fuerte"
                    class="w-full bg-[#1C1C20] border border-white/15 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </div>

                <button
                  type="button"
                  (click)="initiateCashMovement()"
                  [disabled]="submitting() || !movementCategoryId() || movementAmount() <= 0 || movementDescription().trim().length < 3"
                  class="w-full h-11 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-white font-black text-xs uppercase tracking-wider cursor-pointer"
                >
                  Registrar Movimiento
                </button>
              </div>

              <!-- Historial de movimientos del turno -->
              <div class="space-y-2">
                <h3 class="text-xs font-bold text-zinc-400 uppercase tracking-wider">
                  Bitácora del Turno ({{ activeMovements().length }})
                </h3>
                @if (activeMovements().length === 0) {
                  <p class="text-xs text-zinc-500 py-4 text-center bg-[#121212] rounded-xl border border-white/5">
                    Sin movimientos manuales en este turno.
                  </p>
                } @else {
                  <div class="space-y-2 max-h-64 overflow-y-auto pr-1">
                    @for (mov of activeMovements(); track mov.id) {
                      <div class="bg-[#121212] border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div class="min-w-0">
                          <p class="font-bold text-white truncate">{{ mov.categoria_nombre }}</p>
                          <p class="text-zinc-400 truncate">{{ mov.descripcion }}</p>
                        </div>
                        <span
                          class="font-black font-mono shrink-0"
                          [class]="mov.tipo === 'ingreso' ? 'text-emerald-400' : 'text-red-400'"
                        >
                          {{ mov.tipo === 'ingreso' ? '+' : '-' }}\${{ mov.monto | number: '1.2-2' }}
                        </span>
                      </div>
                    }
                  </div>
                }
              </div>
            </section>

            <!-- Columna derecha: Calculadora MXN y Cierre Ciego -->
            <section class="xl:col-span-3 bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-5">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 class="text-base font-black text-white flex items-center gap-2">
                    <lucide-icon name="coins" class="w-4 h-4 text-[#FFB300]" />
                    Conteo Físico de Caja (Cierre de Turno)
                  </h2>
                  <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                    Al terminar tu turno, cuenta el efectivo real en el cajón. Si te equivocaste al abrir y no cobraste nada, ciérralo declarando el efectivo real con una nota y vuelve a abrirlo.
                  </p>
                </div>

                <label class="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    [ngModel]="manualCountMode()"
                    (ngModelChange)="onManualModeChange($event)"
                    class="w-4 h-4 accent-[#FFB300]"
                  />
                  <span>Escribir total directo sin contar billetes</span>
                </label>
              </div>

              @if (!manualCountMode()) {
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  @for (item of denominaciones; track item.valor) {
                    <div class="bg-[#121212] border border-white/10 rounded-xl p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span class="text-xs font-black font-mono text-white block">{{ item.etiqueta }}</span>
                        <span class="text-[10px] text-zinc-500 uppercase">{{ item.tipo }}</span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        step="1"
                        [ngModel]="denominationCounts()[denKey(item.valor)] || 0"
                        (ngModelChange)="setDenominationCount(item.valor, +$event || 0)"
                        class="w-16 bg-[#1C1C20] border border-white/15 rounded-lg px-2 py-1 text-right text-sm font-black font-mono text-[#FFB300] focus:outline-none focus:border-[#FFB300]"
                      />
                    </div>
                  }
                </div>
              } @else {
                <div>
                  <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                    Total Efectivo Contado en Cajón (MXN)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    [ngModel]="manualCashTotal()"
                    (ngModelChange)="onManualCashTotalChange($event)"
                    class="w-full bg-[#121212] border border-white/15 rounded-xl px-4 py-3 text-xl font-black font-mono text-[#FFB300] focus:outline-none focus:border-[#FFB300]"
                  />
                </div>
              }

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label class="block text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1.5">
                    Lote Terminal Tarjeta Contado (opcional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    [ngModel]="countedCard()"
                    (ngModelChange)="countedCard.set($event === '' || $event === null ? null : +$event)"
                    placeholder="0.00"
                    class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </div>
                <div>
                  <label class="block text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1.5">
                    Transferencias Verificadas (opcional)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    [ngModel]="countedTransfer()"
                    (ngModelChange)="countedTransfer.set($event === '' || $event === null ? null : +$event)"
                    placeholder="0.00"
                    class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </div>
              </div>

              <div>
                <label class="block text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1.5">
                  Observaciones de cierre
                </label>
                <textarea
                  rows="2"
                  maxlength="400"
                  [ngModel]="closingNotes()"
                  (ngModelChange)="closingNotes.set($event)"
                  placeholder="Ej. Sin novedades / error al capturar fondo inicial / billetes dañados..."
                  class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-[#FFB300] resize-none"
                ></textarea>
              </div>

              @if (confirmZeroClose()) {
                <div class="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 space-y-3">
                  <div class="flex items-start gap-2.5 text-xs text-amber-100 leading-relaxed">
                    <lucide-icon name="alert-triangle" class="w-4 h-4 text-[#FFB300] shrink-0 mt-0.5" />
                    <div>
                      <p class="font-black text-white">¿Confirmas cerrar el turno declarando $0.00 en efectivo?</p>
                      <p class="text-zinc-300 mt-0.5">
                        Si olvidaste contar billetes y monedas arriba, toca <strong>Seguir contando</strong> antes de sellar el corte.
                      </p>
                    </div>
                  </div>
                  <div class="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      (click)="confirmZeroClose.set(false)"
                      [disabled]="submitting()"
                      class="h-10 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold text-zinc-200 cursor-pointer"
                    >
                      Seguir contando
                    </button>
                    <button
                      type="button"
                      (click)="handleCloseShiftBlind()"
                      [disabled]="submitting()"
                      class="h-10 px-5 rounded-xl bg-red-500 hover:bg-red-600 disabled:bg-zinc-800 text-white font-black text-xs uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                    >
                      @if (submitting()) {
                        <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                        <span>Cerrando turno...</span>
                      } @else {
                        <lucide-icon name="lock" class="w-4 h-4" />
                        <span>Sí, cerrar en $0.00</span>
                      }
                    </button>
                  </div>
                </div>
              } @else {
                <div class="bg-[#121212] border border-[#FFB300]/30 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <span class="text-xs text-zinc-400 uppercase tracking-wider block">
                      Total Efectivo Declarado
                    </span>
                    <span class="text-2xl font-black font-mono text-[#FFB300]">
                      \${{ effectiveCountedCash() | number: '1.2-2' }}
                    </span>
                  </div>
                  <button
                    type="button"
                    (click)="requestCloseShiftBlind()"
                    [disabled]="submitting() || effectiveCountedCash() < 0"
                    class="h-12 px-6 rounded-xl bg-red-500 hover:bg-red-600 disabled:bg-zinc-800 text-white font-black text-xs sm:text-sm uppercase tracking-wider flex items-center justify-center gap-2 cursor-pointer"
                  >
                    @if (submitting()) {
                      <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                      <span>Cerrando turno...</span>
                    } @else {
                      <lucide-icon name="lock" class="w-4 h-4" />
                      <span>Cerrar Turno y Emitir Corte</span>
                    }
                  </button>
                </div>
              }
            </section>
          </div>
        }
      }

      <!-- PESTAÑA 2: HISTORIAL DE ARQUEOS (SOLO ADMIN/GERENTE) -->
      @if (activeTab() === 'historial' && isSupervisor()) {
        <section class="bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-4">
          <div class="flex items-center justify-between gap-3">
            <div>
              <h2 class="text-lg font-black text-white">Auditoría Histórica de Arqueos</h2>
              <p class="text-xs text-zinc-400">
                Revisión gerencial de efectivo esperado vs contado, diferencias, reembolsos y propinas.
              </p>
            </div>
            <button
              type="button"
              (click)="cashRegisterService.loadShiftHistory()"
              [disabled]="cashRegisterService.historyLoading()"
              class="h-9 px-3.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              <lucide-icon name="refresh-cw" class="w-3.5 h-3.5" [class.animate-spin]="cashRegisterService.historyLoading()" />
              <span>Recargar</span>
            </button>
          </div>

          @if (cashRegisterService.shiftHistory().length === 0) {
            <p class="text-sm text-zinc-500 py-8 text-center">
              Aún no hay turnos de caja registrados en el historial.
            </p>
          } @else {
            <div class="space-y-3">
              @for (corte of cashRegisterService.shiftHistory(); track corte.id) {
                <article class="bg-[#121212] border border-white/10 rounded-xl p-4 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span class="font-black text-sm text-white">
                        #{{ corte.id }} · {{ corte.caja_codigo }} ({{ corte.caja_nombre }})
                      </span>
                      <p class="text-xs text-zinc-400 mt-0.5">
                        Abrió: {{ corte.usuario_apertura_nombre }} ({{ corte.abierto_en | date: 'short' }})
                        @if (corte.cerrado_en) {
                          · Cerró: {{ corte.usuario_cierre_nombre }} ({{ corte.cerrado_en | date: 'short' }})
                        }
                      </p>
                    </div>
                    <span
                      class="px-3 py-1 rounded-lg text-[11px] font-black uppercase border"
                      [class]="corteBadgeClass(corte.estado)"
                    >
                      {{ corteEstadoLabel(corte.estado) }}
                    </span>
                  </div>

                  <div class="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs font-mono">
                    <div class="bg-[#18181A] rounded-lg p-2.5">
                      <span class="text-[10px] text-zinc-500 block font-sans">Efectivo Ventas</span>
                      <span class="font-bold text-white">\${{ corte.total_ventas_efectivo | number: '1.2-2' }}</span>
                    </div>
                    <div class="bg-[#18181A] rounded-lg p-2.5">
                      <span class="text-[10px] text-zinc-500 block font-sans">Tarjeta + Transf.</span>
                      <span class="font-bold text-cyan-300">
                        \${{ corte.total_ventas_tarjeta + corte.total_ventas_transferencia | number: '1.2-2' }}
                      </span>
                    </div>
                    <div class="bg-[#18181A] rounded-lg p-2.5">
                      <span class="text-[10px] text-zinc-500 block font-sans">Reembolsos Efec.</span>
                      <span class="font-bold text-amber-300">\${{ corte.total_reembolsos_efectivo | number: '1.2-2' }}</span>
                    </div>
                    <div class="bg-[#18181A] rounded-lg p-2.5">
                      <span class="text-[10px] text-zinc-500 block font-sans">Esperado</span>
                      <span class="font-bold text-white">\${{ corte.efectivo_esperado | number: '1.2-2' }}</span>
                    </div>
                    <div class="bg-[#18181A] rounded-lg p-2.5">
                      <span class="text-[10px] text-zinc-500 block font-sans">Contado</span>
                      <span class="font-bold text-[#FFB300]">
                        {{ corte.efectivo_contado !== null ? ('$' + (corte.efectivo_contado | number: '1.2-2')) : '—' }}
                      </span>
                    </div>
                    <div class="bg-[#18181A] rounded-lg p-2.5">
                      <span class="text-[10px] text-zinc-500 block font-sans">Diferencia</span>
                      <span
                        class="font-black"
                        [class]="(corte.diferencia_efectivo || 0) === 0
                          ? 'text-emerald-400'
                          : (corte.diferencia_efectivo || 0) > 0
                          ? 'text-cyan-300'
                          : 'text-red-400'"
                      >
                        {{ corte.diferencia_efectivo !== null ? ((corte.diferencia_efectivo >= 0 ? '+' : '') + '$' + (corte.diferencia_efectivo | number: '1.2-2')) : '—' }}
                      </span>
                    </div>
                  </div>
                </article>
              }
            </div>
          }
        </section>
      }

      <!-- PESTAÑA 3: CONFIGURACIÓN DE CAJAS OPERATIVAS (SOLO ADMIN/GERENTE) -->
      @if (activeTab() === 'cajas' && isSupervisor()) {
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <section class="bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-4">
            <h2 class="text-base font-black text-white">Nueva Caja Operativa</h2>
            <p class="text-xs text-zinc-400 leading-relaxed">
              Por defecto cuentas con <code class="text-[#FFB300]">CAJA-01</code>. Crea cajas adicionales (ej. <code class="text-[#FFB300]">BARRA-01</code> o <code class="text-[#FFB300]">CAJA-02</code>) solo si dos personas cobrarán al mismo tiempo en cajones distintos.
            </p>

            <div class="space-y-3">
              <div>
                <label class="block text-xs font-bold text-zinc-300 uppercase mb-1">Código único</label>
                <input
                  type="text"
                  maxlength="24"
                  [ngModel]="newCajaCodigo()"
                  (ngModelChange)="newCajaCodigo.set($event.toUpperCase())"
                  placeholder="Ej. BARRA-01"
                  class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase text-white focus:outline-none focus:border-[#FFB300]"
                />
              </div>

              <div>
                <label class="block text-xs font-bold text-zinc-300 uppercase mb-1">Nombre descriptivo</label>
                <input
                  type="text"
                  maxlength="60"
                  [ngModel]="newCajaNombre()"
                  (ngModelChange)="newCajaNombre.set($event)"
                  placeholder="Ej. Caja Barra Bebidas"
                  class="w-full bg-[#121212] border border-white/15 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#FFB300]"
                />
              </div>

              <button
                type="button"
                (click)="createRegister()"
                [disabled]="submitting() || !newCajaCodigo().trim() || !newCajaNombre().trim()"
                class="w-full h-11 rounded-xl bg-[#FFB300] hover:bg-[#FFB300]/90 disabled:bg-zinc-800 disabled:text-zinc-500 text-zinc-950 font-black text-xs uppercase tracking-wider cursor-pointer"
              >
                Crear Caja Operativa
              </button>
            </div>
          </section>

          <section class="lg:col-span-2 bg-[#181818] border border-white/10 rounded-2xl p-5 space-y-4">
            <h2 class="text-base font-black text-white">Cajas Registradas</h2>

            <div class="space-y-3">
              @for (caja of registers(); track caja.id) {
                <div class="bg-[#121212] border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div class="flex items-center gap-2">
                      <span class="font-mono font-black text-sm text-[#FFB300]">{{ caja.codigo }}</span>
                      <span class="font-bold text-sm text-white">{{ caja.nombre }}</span>
                    </div>
                    <p class="text-xs text-zinc-400 mt-1">
                      Estado:
                      <strong [class]="caja.activo ? 'text-emerald-400' : 'text-zinc-500'">
                        {{ caja.activo ? 'Activa' : 'Inactiva' }}
                      </strong>
                      @if (caja.turno_abierto_id) {
                        <span class="ml-2 text-amber-300">
                          · Turno #{{ caja.turno_abierto_id }} abierto ({{ caja.usuario_abierto_nombre }})
                        </span>
                      }
                    </p>
                  </div>

                  <button
                    type="button"
                    (click)="toggleRegisterActive(caja)"
                    [disabled]="submitting() || (caja.activo && Boolean(caja.turno_abierto_id))"
                    class="h-9 px-4 rounded-xl text-xs font-bold border transition cursor-pointer disabled:opacity-45"
                    [class]="caja.activo
                      ? 'bg-red-500/10 border-red-500/30 text-red-300 hover:bg-red-500/20'
                      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'"
                  >
                    {{ caja.activo ? 'Desactivar' : 'Reactivar' }}
                  </button>
                </div>
              }
            </div>
          </section>
        </div>
      }
    </div>

    <!-- Modal PIN Supervisor para movimientos protegidos -->
    <app-supervisor-pin-modal
      [isOpen]="pinModalOpen()"
      [title]="'Autorizar Movimiento de Caja'"
      [subtitle]="'Esta categoría de egreso requiere autorización de gerencia o administración.'"
      [requireReason]="false"
      [busy]="submitting()"
      [errorMessage]="pinError()"
      (cancelled)="pinModalOpen.set(false)"
      (confirmed)="confirmCashMovementWithPin($event)"
    />
  `,
})
export class CashRegisterPage implements OnInit {
  protected readonly cashRegisterService = inject(CashRegisterService);
  private readonly authService = inject(AuthService);
  private readonly toastService = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);

  protected readonly Boolean = Boolean;
  protected readonly denominaciones = MXN_DENOMINACIONES;

  readonly activeTab = signal<CashRegisterTab>('operacion');
  readonly submitting = signal(false);
  readonly lastClosedCorte = signal<ArqueoCajaCorte | null>(null);

  // Apertura (inicia vacío/null para evitar aperturas accidentales con un monto prellenado)
  readonly selectedCajaId = signal<number | null>(null);
  readonly openingAmount = signal<number | null>(null);
  readonly selectedTurnoCatalogoId = signal<number | null>(null);

  // Movimientos
  readonly movementCategoryId = signal<number | null>(null);
  readonly movementAmount = signal<number>(0);
  readonly movementDescription = signal<string>('');
  readonly pinModalOpen = signal(false);
  readonly pinError = signal<string | null>(null);

  // Cierre ciego
  readonly manualCountMode = signal(false);
  readonly denominationCounts = signal<Record<string, number>>({});
  readonly manualCashTotal = signal<number>(0);
  readonly countedCard = signal<number | null>(null);
  readonly countedTransfer = signal<number | null>(null);
  readonly closingNotes = signal<string>('');
  readonly confirmZeroClose = signal(false);

  // Gestión de cajas
  readonly newCajaCodigo = signal('');
  readonly newCajaNombre = signal('');

  readonly activeShift = this.cashRegisterService.activeShift;
  readonly openShifts = this.cashRegisterService.openShifts;
  readonly registers = this.cashRegisterService.registers;
  readonly turnosCatalog = this.cashRegisterService.turnosCatalog;
  readonly movementCategories = this.cashRegisterService.movementCategories;
  readonly activeMovements = this.cashRegisterService.activeMovements;
  readonly loading = this.cashRegisterService.loading;

  readonly isOpeningAmountValid = computed(() => {
    const amount = this.openingAmount();
    return amount !== null && Number.isFinite(amount) && amount >= 0;
  });

  readonly isSupervisor = computed(() => {
    const rol = this.authService.profile()?.rol;
    return rol === 'admin' || rol === 'gerente';
  });

  readonly calculatedDenominationsTotal = computed(() => {
    const counts = this.denominationCounts();
    let total = 0;
    for (const d of this.denominaciones) {
      const qty = Math.max(0, Number(counts[this.denKey(d.valor)] || 0));
      total += d.valor * qty;
    }
    return Math.round((total + Number.EPSILON) * 100) / 100;
  });

  readonly effectiveCountedCash = computed(() =>
    this.manualCountMode()
      ? Math.round((Math.max(0, Number(this.manualCashTotal() || 0)) + Number.EPSILON) * 100) / 100
      : this.calculatedDenominationsTotal()
  );

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      void this.reloadAll();
    }
  }

  async reloadAll(): Promise<void> {
    await this.cashRegisterService.refreshActiveState();
    const firstFree = this.registers().find((c) => c.activo && !c.turno_abierto_id);
    if (firstFree && !this.selectedCajaId()) {
      this.selectedCajaId.set(firstFree.id);
    }
    const firstCat = this.movementCategories()[0];
    if (firstCat && !this.movementCategoryId()) {
      this.movementCategoryId.set(firstCat.id);
    }
    if (this.activeTab() === 'historial' && this.isSupervisor()) {
      await this.cashRegisterService.loadShiftHistory();
    }
  }

  setTab(tab: CashRegisterTab): void {
    this.activeTab.set(tab);
    if (tab === 'historial' && this.isSupervisor()) {
      void this.cashRegisterService.loadShiftHistory();
    }
  }

  onOpeningAmountChange(rawValue: unknown): void {
    if (rawValue === '' || rawValue === null || rawValue === undefined) {
      this.openingAmount.set(null);
      return;
    }
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed < 0) {
      this.openingAmount.set(null);
      return;
    }
    this.openingAmount.set(Math.round((parsed + Number.EPSILON) * 100) / 100);
  }

  denKey(valor: number): string {
    return String(valor);
  }

  setDenominationCount(valor: number, count: number): void {
    const cleanQty = Math.max(0, Math.floor(Number(count || 0)));
    this.confirmZeroClose.set(false);
    this.denominationCounts.update((prev) => ({
      ...prev,
      [this.denKey(valor)]: cleanQty,
    }));
  }

  onManualModeChange(enabled: boolean): void {
    this.confirmZeroClose.set(false);
    this.manualCountMode.set(enabled);
  }

  onManualCashTotalChange(rawValue: unknown): void {
    this.confirmZeroClose.set(false);
    this.manualCashTotal.set(Math.max(0, Number(rawValue || 0)));
  }

  async handleOpenShift(): Promise<void> {
    const cajaId = this.selectedCajaId();
    const montoApertura = this.openingAmount();
    if (!cajaId || montoApertura === null || !Number.isFinite(montoApertura) || montoApertura < 0) {
      this.toastService.show('Elige un monto inicial (puede ser $0) antes de abrir.', 'warning');
      return;
    }

    this.submitting.set(true);
    try {
      const res = await this.cashRegisterService.openShift({
        cajaId,
        montoApertura: Math.round((montoApertura + Number.EPSILON) * 100) / 100,
        turnoCatalogoId: this.selectedTurnoCatalogoId(),
      });

      if (res.error) {
        this.toastService.show(res.error.message, 'error');
        return;
      }

      this.openingAmount.set(null);
      this.lastClosedCorte.set(null);
      this.toastService.show('Turno de caja abierto correctamente.', 'success');
    } finally {
      this.submitting.set(false);
    }
  }

  initiateCashMovement(): void {
    const catId = this.movementCategoryId();
    const category = this.movementCategories().find((c) => c.id === catId);
    if (!category) return;

    if (category.requiere_autorizacion_gerente && !this.isSupervisor()) {
      this.pinError.set(null);
      this.pinModalOpen.set(true);
      return;
    }

    void this.executeCashMovement(null, null);
  }

  confirmCashMovementWithPin(event: SupervisorPinConfirmEvent): void {
    void this.executeCashMovement(event.supervisorId, event.pin);
  }

  private async executeCashMovement(
    supervisorId: string | null,
    pin: string | null
  ): Promise<void> {
    const turno = this.activeShift();
    const catId = this.movementCategoryId();
    if (!turno || !catId) return;

    this.submitting.set(true);
    try {
      const res = await this.cashRegisterService.registerCashMovement({
        turnoCajaId: turno.id,
        categoriaId: catId,
        monto: this.movementAmount(),
        descripcion: this.movementDescription().trim(),
        supervisorId,
        pin,
      });

      if (res.error) {
        if (this.pinModalOpen()) {
          this.pinError.set(res.error.message);
        } else {
          this.toastService.show(res.error.message, 'error');
        }
        return;
      }

      this.pinModalOpen.set(false);
      this.pinError.set(null);
      this.movementAmount.set(0);
      this.movementDescription.set('');
      this.toastService.show('Movimiento registrado en caja.', 'success');
    } finally {
      this.submitting.set(false);
    }
  }

  requestCloseShiftBlind(): void {
    if (this.submitting()) return;
    if (this.effectiveCountedCash() === 0 && !this.confirmZeroClose()) {
      this.confirmZeroClose.set(true);
      return;
    }
    void this.handleCloseShiftBlind();
  }

  async handleCloseShiftBlind(): Promise<void> {
    const turno = this.activeShift();
    if (!turno) return;

    this.confirmZeroClose.set(false);
    this.submitting.set(true);
    try {
      const res = await this.cashRegisterService.closeShiftBlind({
        turnoCajaId: turno.id,
        efectivoContado: this.effectiveCountedCash(),
        tarjetaContada: this.countedCard(),
        transferenciaContada: this.countedTransfer(),
        desglose: this.manualCountMode() ? {} : this.denominationCounts(),
        observaciones: this.closingNotes().trim() || null,
      });

      if (res.error || !res.data) {
        this.toastService.show(
          res.error?.message || 'No se pudo cerrar el turno de caja.',
          'error'
        );
        return;
      }

      this.lastClosedCorte.set(res.data.corte);
      this.denominationCounts.set({});
      this.manualCashTotal.set(0);
      this.countedCard.set(null);
      this.countedTransfer.set(null);
      this.closingNotes.set('');
      this.toastService.show('Arqueo ciego cerrado y registrado.', 'success');
    } finally {
      this.submitting.set(false);
    }
  }

  async createRegister(): Promise<void> {
    const codigo = this.newCajaCodigo().trim();
    const nombre = this.newCajaNombre().trim();
    if (!codigo || !nombre) return;

    this.submitting.set(true);
    try {
      const res = await this.cashRegisterService.manageRegister({
        accion: 'crear',
        codigo,
        nombre,
        activo: true,
      });
      if (res.error) {
        this.toastService.show(res.error.message, 'error');
        return;
      }
      this.newCajaCodigo.set('');
      this.newCajaNombre.set('');
      this.toastService.show('Caja operativa creada.', 'success');
    } finally {
      this.submitting.set(false);
    }
  }

  async toggleRegisterActive(caja: CajaOperativa): Promise<void> {
    this.submitting.set(true);
    try {
      const res = await this.cashRegisterService.manageRegister({
        accion: 'toggle_activo',
        cajaId: caja.id,
        activo: !caja.activo,
      });
      if (res.error) {
        this.toastService.show(res.error.message, 'error');
        return;
      }
      this.toastService.show(
        caja.activo ? 'Caja desactivada.' : 'Caja reactivada.',
        'success'
      );
    } finally {
      this.submitting.set(false);
    }
  }

  corteEstadoLabel(estado: string): string {
    switch (estado) {
      case 'abierto':
        return 'Abierto';
      case 'cerrado_ok':
        return 'Cuadrado ✓';
      case 'cerrado_sobrante':
        return 'Con Sobrante';
      case 'cerrado_faltante':
        return 'Con Faltante';
      default:
        return estado;
    }
  }

  corteBadgeClass(estado: string): string {
    switch (estado) {
      case 'cerrado_ok':
        return 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';
      case 'cerrado_sobrante':
        return 'bg-cyan-500/15 border-cyan-500/30 text-cyan-300';
      case 'cerrado_faltante':
        return 'bg-red-500/15 border-red-500/30 text-red-300';
      default:
        return 'bg-amber-500/15 border-amber-500/30 text-amber-300';
    }
  }
}
