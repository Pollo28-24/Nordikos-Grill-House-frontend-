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
import { Navbar } from '@shared/components/navbar/navbar';
import {
  SupervisorPinModal,
  type SupervisorPinConfirmEvent,
} from '@shared/components/supervisor-pin-modal/supervisor-pin-modal';

type CashRegisterTab = 'operacion' | 'historial' | 'cajas';

@Component({
  selector: 'app-cash-register-page',
  standalone: true,
  imports: [DecimalPipe, DatePipe, FormsModule, LucideAngularModule, Navbar, SupervisorPinModal],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-navbar />

    <div class="min-h-screen bg-[var(--color-ops-bg)] text-[var(--color-ops-text)] pb-12">
      <div class="px-3 sm:px-6 lg:px-8 py-4 sm:py-6 max-w-7xl mx-auto space-y-5">
        <!-- Encabezado principal -->
        <header class="ops-surface rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div class="flex items-center gap-3.5 min-w-0">
            <div class="w-11 h-11 rounded-xl bg-[#FFB300]/15 border border-[#FFB300]/30 flex items-center justify-center shrink-0">
              <lucide-icon name="wallet" class="w-6 h-6 text-[#FFB300]" />
            </div>
            <div class="min-w-0">
              <h1 class="text-xl sm:text-2xl font-bold tracking-tight text-white">
                Caja, Movimientos y Arqueo Ciego
              </h1>
              <p class="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Declara el efectivo inicial del cajón, registra movimientos y realiza conteo ciego por denominación al cierre.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            @if (activeShift(); as turno) {
              <span class="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-bold flex items-center gap-2 ops-tabular">
                <span class="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span>{{ turno.caja_codigo }} abierta</span>
              </span>
            } @else {
              <span class="min-h-[40px] px-3.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-bold flex items-center gap-2">
                <lucide-icon name="alert-circle" class="w-4 h-4 shrink-0" />
                <span>Caja cerrada — ábrela para cobrar</span>
              </span>
            }

            <button
              type="button"
              (click)="reloadAll()"
              [disabled]="loading()"
              class="ops-btn-secondary px-3.5 text-xs"
            >
              <lucide-icon name="refresh-cw" class="w-4 h-4 text-[#FFB300]" [class.animate-spin]="loading()" />
              <span>Actualizar</span>
            </button>
          </div>
        </header>

        <!-- Navegación por pestañas -->
        <nav class="ops-surface rounded-2xl p-1.5 flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
          <button
            type="button"
            (click)="setTab('operacion')"
            class="flex-1 sm:flex-none min-h-[44px] px-4 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            [class]="activeTab() === 'operacion'
              ? 'bg-[#FFB300] text-[#09090B]'
              : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
          >
            <lucide-icon name="calculator" class="w-4 h-4" />
            <span>Operación y Corte</span>
          </button>

          @if (isSupervisor()) {
            <button
              type="button"
              (click)="setTab('historial')"
              class="flex-1 sm:flex-none min-h-[44px] px-4 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              [class]="activeTab() === 'historial'
                ? 'bg-[#FFB300] text-[#09090B]'
                : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
            >
              <lucide-icon name="history" class="w-4 h-4" />
              <span>Historial de Arqueos</span>
            </button>

            <button
              type="button"
              (click)="setTab('cajas')"
              class="flex-1 sm:flex-none min-h-[44px] px-4 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              [class]="activeTab() === 'cajas'
                ? 'bg-[#FFB300] text-[#09090B]'
                : 'text-zinc-300 hover:bg-white/6 hover:text-white'"
            >
              <lucide-icon name="settings-2" class="w-4 h-4" />
              <span>Cajas Operativas</span>
            </button>
          }
        </nav>

        <!-- PESTAÑA 1: OPERACIÓN Y CORTE CIEGO -->
        @if (activeTab() === 'operacion') {
          <!-- Resultado reciente de corte ciego (con desglose completo de modelo) -->
          @if (lastClosedCorte(); as corte) {
            <section class="ops-surface border border-[#FFB300]/35 rounded-2xl p-4 sm:p-6 space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <span class="text-[11px] font-bold uppercase tracking-widest text-[#FFB300] ops-tabular">
                    Resultado de Arqueo Ciego #{{ corte.id }}
                  </span>
                  <h2 class="text-lg font-bold text-white mt-0.5">
                    {{ corte.caja_codigo }} · {{ corte.caja_nombre }}
                    @if (corte.turno_nombre) {
                      <span class="text-xs font-semibold text-zinc-400">· Turno {{ corte.turno_nombre }}</span>
                    }
                  </h2>
                </div>
                <span
                  class="px-3 py-1.5 rounded-xl text-xs font-bold uppercase tracking-wider border"
                  [class]="corteBadgeClass(corte.estado)"
                >
                  {{ corteEstadoLabel(corte.estado) }}
                </span>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3">
                  <span class="text-zinc-400 block">Fondo Inicial</span>
                  <span class="text-sm font-bold ops-tabular text-white mt-1 block">
                    \${{ corte.monto_apertura | number: '1.2-2' }}
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3">
                  <span class="text-zinc-400 block">Esperado en Cajón</span>
                  <span class="text-sm font-bold ops-tabular text-white mt-1 block">
                    \${{ corte.efectivo_esperado | number: '1.2-2' }}
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3">
                  <span class="text-zinc-400 block">Efectivo Declarado</span>
                  <span class="text-sm font-bold ops-tabular text-[#FFB300] mt-1 block">
                    \${{ corte.efectivo_contado | number: '1.2-2' }}
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3">
                  <span class="text-zinc-400 block">Diferencia</span>
                  <span
                    class="text-sm font-bold ops-tabular mt-1 block"
                    [class]="(corte.diferencia_efectivo || 0) === 0
                      ? 'text-emerald-400'
                      : (corte.diferencia_efectivo || 0) > 0
                      ? 'text-cyan-300'
                      : 'text-red-400'"
                  >
                    {{ (corte.diferencia_efectivo || 0) >= 0 ? '+' : '' }}\${{ corte.diferencia_efectivo | number: '1.2-2' }}
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3">
                  <span class="text-zinc-400 block">Tarjeta / Transf.</span>
                  <span class="text-sm font-bold ops-tabular text-cyan-300 mt-1 block">
                    \${{ corte.total_ventas_tarjeta | number: '1.2-2' }} / \${{ corte.total_ventas_transferencia | number: '1.2-2' }}
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3">
                  <span class="text-zinc-400 block">Movs. / Propinas</span>
                  <span class="text-xs font-bold ops-tabular text-zinc-200 mt-1 block">
                    +\${{ corte.total_ingresos_manuales | number: '1.2-2' }} / -\${{ corte.total_egresos_manuales | number: '1.2-2' }} · Prop: \${{ corte.total_propinas | number: '1.2-2' }}
                  </span>
                </div>
              </div>

              @if (corte.tarjeta_contada !== null || corte.transferencia_contada !== null) {
                <div class="flex flex-wrap gap-3 text-xs text-zinc-300 ops-tabular bg-[#0B0B0D] border border-white/8 rounded-xl px-3.5 py-2.5">
                  @if (corte.tarjeta_contada !== null) {
                    <span>Lote Tarjeta declarado: <strong class="text-white">\${{ corte.tarjeta_contada | number: '1.2-2' }}</strong></span>
                  }
                  @if (corte.transferencia_contada !== null) {
                    <span>Transferencias verificadas: <strong class="text-white">\${{ corte.transferencia_contada | number: '1.2-2' }}</strong></span>
                  }
                </div>
              }

              @if (formatDesglose(corte.desglose_denominaciones).length > 0) {
                <div class="flex flex-wrap items-center gap-1.5 text-[11px] ops-tabular">
                  <span class="text-zinc-400 font-semibold mr-1">Desglose:</span>
                  @for (d of formatDesglose(corte.desglose_denominaciones); track d.etiqueta) {
                    <span class="px-2 py-0.5 rounded-md bg-[#1B1B20] border border-white/10 text-zinc-200">
                      {{ d.cantidad }}× {{ d.etiqueta }}
                    </span>
                  }
                </div>
              }

              @if (corte.observaciones_cierre) {
                <p class="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3.5 py-2.5">
                  <strong>Observaciones:</strong> {{ corte.observaciones_cierre }}
                </p>
              }

              <div class="flex justify-end">
                <button
                  type="button"
                  (click)="lastClosedCorte.set(null)"
                  class="ops-btn-secondary px-4 text-xs"
                >
                  Ocultar comprobante
                </button>
              </div>
            </section>
          }

          @if (!activeShift()) {
            <!-- APERTURA DE TURNO -->
            <div class="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <section class="lg:col-span-2 ops-surface rounded-2xl p-4 sm:p-6 space-y-5">
                <div>
                  <h2 class="text-lg font-bold text-white">Abrir Turno de Caja</h2>
                  <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                    <strong>Paso 1:</strong> Elige una caja libre. <strong>Paso 2:</strong> Declara el efectivo físico del cajón (o toca <strong>$0 (Vacía)</strong>). El monto inicial queda sellado al abrir.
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
                        class="text-left p-4 min-h-[76px] rounded-xl border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        [class]="selectedCajaId() === caja.id
                          ? 'bg-[#FFB300]/15 border-[#FFB300] text-white'
                          : 'bg-[#0B0B0D] border-white/12 hover:border-white/25'"
                      >
                        <div class="flex items-center justify-between gap-2">
                          <span class="font-bold text-sm ops-tabular">{{ caja.codigo }}</span>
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
                      inputmode="decimal"
                      min="0"
                      step="10"
                      placeholder="Ej. 0 o 500"
                      [ngModel]="openingAmount()"
                      (ngModelChange)="onOpeningAmountChange($event)"
                      class="w-full min-h-[48px] bg-[#0B0B0D] border border-white/15 rounded-xl px-4 py-2.5 text-lg font-bold ops-tabular text-[#FFB300] placeholder:text-zinc-500 placeholder:text-sm focus:outline-none focus:border-[#FFB300]"
                    />
                    <div class="flex flex-wrap gap-1.5 mt-2">
                      @for (preset of [0, 500, 1000, 1500, 2000]; track preset) {
                        <button
                          type="button"
                          (click)="openingAmount.set(preset)"
                          class="min-h-[38px] px-3 rounded-lg border text-xs ops-tabular font-bold transition-colors cursor-pointer"
                          [class]="openingAmount() === preset
                            ? 'bg-[#FFB300]/20 border-[#FFB300] text-[#FFB300]'
                            : 'bg-[#1B1B20] hover:bg-[#222228] border-white/10 text-zinc-300'"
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
                      class="w-full min-h-[48px] bg-[#0B0B0D] border border-white/15 rounded-xl px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-[#FFB300]"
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
                      Si te equivocaste antes de cobrar órdenes, cierra la caja declarando el efectivo real con una nota y vuelve a abrirla.
                    </p>
                  </div>
                </div>

                <div class="pt-1 flex justify-end">
                  <button
                    type="button"
                    (click)="handleOpenShift()"
                    [disabled]="submitting() || !selectedCajaId() || !isOpeningAmountValid()"
                    class="ops-btn-primary w-full sm:w-auto min-h-[48px] px-6 text-xs sm:text-sm uppercase tracking-wider"
                  >
                    @if (submitting()) {
                      <lucide-icon name="loader-2" class="w-4 h-4 animate-spin" />
                      <span>Abriendo turno...</span>
                    } @else {
                      <lucide-icon name="check-circle" class="w-4 h-4" />
                      <span class="ops-tabular">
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
                <aside class="ops-surface rounded-2xl p-4 sm:p-5 space-y-3.5">
                  <h3 class="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                    <lucide-icon name="users" class="w-4 h-4 text-[#FFB300]" />
                    <span>Cajas Abiertas Ahora</span>
                  </h3>

                  @if (openShifts().length === 0) {
                    <p class="text-xs text-zinc-400 py-4 text-center bg-[#0B0B0D] rounded-xl border border-white/8">
                      No hay ningún turno abierto en este momento.
                    </p>
                  } @else {
                    <div class="space-y-2.5">
                      @for (s of openShifts(); track s.id) {
                        <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-3 text-xs space-y-1">
                          <div class="flex items-center justify-between">
                            <span class="font-bold text-white ops-tabular">{{ s.caja_codigo }}</span>
                            <span class="text-emerald-400 font-bold">Abierta</span>
                          </div>
                          <p class="text-zinc-300">Responsable: {{ s.usuario_apertura_nombre }}</p>
                          <p class="text-zinc-400 ops-tabular">
                            Fondo: \${{ s.monto_apertura | number: '1.2-2' }} ·
                            {{ s.abierto_en | date: 'short' }}
                          </p>
                        </div>
                      }
                    </div>
                  }
                </aside>

                <aside class="ops-surface rounded-2xl p-4 sm:p-5 space-y-2.5 text-xs">
                  <h3 class="font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                    <lucide-icon name="help-circle" class="w-4 h-4 text-[#FFB300]" />
                    <span>¿Cómo funciona?</span>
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
            <section class="ops-surface border border-emerald-500/30 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div class="space-y-1.5">
                <div class="flex items-center gap-2 flex-wrap">
                  <span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold ops-tabular">
                    {{ turno.caja_codigo }} · {{ turno.caja_nombre }}
                  </span>
                  @if (turno.turno_nombre) {
                    <span class="px-2.5 py-1 rounded-lg bg-white/6 border border-white/10 text-zinc-200 text-xs font-semibold">
                      Turno {{ turno.turno_nombre }}
                    </span>
                  }
                </div>
                <p class="text-xs text-zinc-400 ops-tabular">
                  Abierto por <strong class="text-white">{{ turno.usuario_apertura_nombre }}</strong> el
                  {{ turno.abierto_en | date: 'short' }}
                </p>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl px-3.5 py-2.5">
                  <span class="text-zinc-400 block">Fondo Inicial (Sellado)</span>
                  <span class="text-sm font-bold ops-tabular text-white mt-0.5 block">
                    \${{ turno.monto_apertura | number: '1.2-2' }}
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl px-3.5 py-2.5">
                  <span class="text-zinc-400 block">Cobros en Turno</span>
                  <span class="text-sm font-bold ops-tabular text-[#FFB300] mt-0.5 block">
                    {{ turno.pagos_count || 0 }} pagos
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-white/10 rounded-xl px-3.5 py-2.5">
                  <span class="text-zinc-400 block">Movimientos</span>
                  <span class="text-sm font-bold ops-tabular text-zinc-100 mt-0.5 block">
                    {{ turno.movimientos_count || activeMovements().length }} registros
                  </span>
                </div>
                <div class="bg-[#0B0B0D] border border-amber-500/25 rounded-xl px-3.5 py-2.5 flex items-center gap-2">
                  <lucide-icon name="eye-off" class="w-4 h-4 text-amber-400 shrink-0" />
                  <span class="text-amber-200 font-semibold leading-tight">Conteo ciego al cerrar</span>
                </div>
              </div>
            </section>

            <div class="grid grid-cols-1 xl:grid-cols-5 gap-5">
              <!-- Columna izquierda: Movimientos de caja -->
              <section class="xl:col-span-2 ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
                <div>
                  <h2 class="text-base font-bold text-white flex items-center gap-2">
                    <lucide-icon name="arrow-up-right" class="w-4 h-4 text-[#FFB300]" />
                    <span>Movimientos de Efectivo</span>
                  </h2>
                  <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                    Usa <strong>Ingreso de cambio</strong> para sumar efectivo sin PIN. Los egresos con <strong>(PIN Gerente)</strong> los autoriza Gerencia/Admin.
                  </p>
                </div>

                <div class="space-y-3 bg-[#0B0B0D] border border-white/10 rounded-xl p-3.5 sm:p-4">
                  <div>
                    <label class="block text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1.5">
                      Categoría
                    </label>
                    <select
                      [ngModel]="movementCategoryId()"
                      (ngModelChange)="movementCategoryId.set($event ? +$event : null)"
                      class="w-full min-h-[44px] bg-[#131316] border border-white/15 rounded-xl px-3 text-base sm:text-sm text-white focus:outline-none focus:border-[#FFB300]"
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
                      inputmode="decimal"
                      min="0.01"
                      step="1"
                      [ngModel]="movementAmount()"
                      (ngModelChange)="movementAmount.set(+$event || 0)"
                      class="w-full min-h-[44px] bg-[#131316] border border-white/15 rounded-xl px-3 text-base sm:text-sm font-bold ops-tabular text-white focus:outline-none focus:border-[#FFB300]"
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
                      placeholder="Ej. Cambio adicional / hielo / retiro"
                      class="w-full min-h-[44px] bg-[#131316] border border-white/15 rounded-xl px-3 text-base sm:text-sm text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>

                  <button
                    type="button"
                    (click)="initiateCashMovement()"
                    [disabled]="submitting() || !movementCategoryId() || movementAmount() <= 0 || movementDescription().trim().length < 3"
                    class="ops-btn-secondary w-full text-xs uppercase tracking-wider"
                  >
                    Registrar Movimiento
                  </button>
                </div>

                <!-- Historial de movimientos del turno -->
                <div class="space-y-2">
                  <h3 class="text-xs font-bold text-zinc-400 uppercase tracking-wider ops-tabular">
                    Bitácora del Turno ({{ activeMovements().length }})
                  </h3>
                  @if (activeMovements().length === 0) {
                    <p class="text-xs text-zinc-400 py-4 text-center bg-[#0B0B0D] rounded-xl border border-white/8">
                      Sin movimientos manuales en este turno.
                    </p>
                  } @else {
                    <div class="space-y-2 max-h-64 overflow-y-auto pr-1 custom-scrollbar">
                      @for (mov of activeMovements(); track mov.id) {
                        <div class="bg-[#0B0B0D] border border-white/10 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                          <div class="min-w-0">
                            <div class="flex items-center gap-1.5 flex-wrap">
                              <p class="font-bold text-white truncate">{{ mov.categoria_nombre }}</p>
                              @if (mov.autorizado_por) {
                                <span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-[#FFB300] text-[10px] font-bold">
                                  Autorizado
                                </span>
                              }
                            </div>
                            <p class="text-zinc-400 truncate">{{ mov.descripcion }}</p>
                            <p class="text-[11px] text-zinc-500 ops-tabular">{{ mov.created_at | date: 'HH:mm' }}</p>
                          </div>
                          <span
                            class="font-bold ops-tabular shrink-0"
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
              <section class="xl:col-span-3 ops-surface rounded-2xl p-4 sm:p-5 space-y-5">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 class="text-base font-bold text-white flex items-center gap-2">
                      <lucide-icon name="coins" class="w-4 h-4 text-[#FFB300]" />
                      <span>Conteo Físico de Caja (Cierre de Turno)</span>
                    </h2>
                    <p class="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                      Cuenta billetes y monedas con los botones rápidos o escribe el total directo.
                    </p>
                  </div>

                  <label class="min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/12 flex items-center gap-2 text-xs text-zinc-200 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      [ngModel]="manualCountMode()"
                      (ngModelChange)="onManualModeChange($event)"
                      class="w-4 h-4 accent-[#FFB300]"
                    />
                    <span>Capturar total directo</span>
                  </label>
                </div>

                @if (!manualCountMode()) {
                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    @for (item of denominaciones; track item.valor) {
                      @let qty = denominationCounts()[denKey(item.valor)] || 0;
                      <div class="bg-[#0B0B0D] border rounded-xl p-2.5 flex items-center justify-between gap-2 transition-colors"
                           [class]="qty > 0 ? 'border-[#FFB300]/45' : 'border-white/10'">
                        <div class="min-w-0">
                          <span class="text-xs font-bold ops-tabular text-white block">{{ item.etiqueta }}</span>
                          @if (qty > 0) {
                            <span class="text-[11px] font-semibold text-[#FFB300] ops-tabular block">
                              = \${{ qty * item.valor | number: '1.2-2' }}
                            </span>
                          } @else {
                            <span class="text-[10px] text-zinc-500 uppercase">{{ item.tipo }}</span>
                          }
                        </div>
                        <div class="flex items-center bg-[#131316] border border-white/12 rounded-lg overflow-hidden shrink-0">
                          <button
                            type="button"
                            (click)="adjustDenominationCount(item.valor, -1)"
                            class="w-10 h-10 flex items-center justify-center text-zinc-300 hover:bg-white/8 active:scale-95 cursor-pointer"
                            [attr.aria-label]="'Restar ' + item.etiqueta"
                          >
                            <lucide-icon name="minus" class="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            inputmode="numeric"
                            min="0"
                            step="1"
                            [ngModel]="qty"
                            (ngModelChange)="setDenominationCount(item.valor, +$event || 0)"
                            class="w-12 h-10 bg-transparent text-center text-sm font-bold ops-tabular text-[#FFB300] focus:outline-none"
                          />
                          <button
                            type="button"
                            (click)="adjustDenominationCount(item.valor, 1)"
                            class="w-10 h-10 flex items-center justify-center text-zinc-300 hover:bg-white/8 active:scale-95 cursor-pointer"
                            [attr.aria-label]="'Sumar ' + item.etiqueta"
                          >
                            <lucide-icon name="plus" class="w-3.5 h-3.5" />
                          </button>
                        </div>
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
                      inputmode="decimal"
                      min="0"
                      step="0.5"
                      [ngModel]="manualCashTotal()"
                      (ngModelChange)="onManualCashTotalChange($event)"
                      class="w-full min-h-[52px] bg-[#0B0B0D] border border-white/15 rounded-xl px-4 py-3 text-xl font-bold ops-tabular text-[#FFB300] focus:outline-none focus:border-[#FFB300]"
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
                      inputmode="decimal"
                      min="0"
                      step="0.01"
                      [ngModel]="countedCard()"
                      (ngModelChange)="countedCard.set($event === '' || $event === null ? null : +$event)"
                      placeholder="0.00"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/15 rounded-xl px-3.5 text-base sm:text-sm ops-tabular text-white focus:outline-none focus:border-[#FFB300]"
                    />
                  </div>
                  <div>
                    <label class="block text-xs font-bold text-zinc-400 uppercase tracking-wider mb-1.5">
                      Transferencias Verificadas (opcional)
                    </label>
                    <input
                      type="number"
                      inputmode="decimal"
                      min="0"
                      step="0.01"
                      [ngModel]="countedTransfer()"
                      (ngModelChange)="countedTransfer.set($event === '' || $event === null ? null : +$event)"
                      placeholder="0.00"
                      class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/15 rounded-xl px-3.5 text-base sm:text-sm ops-tabular text-white focus:outline-none focus:border-[#FFB300]"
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
                    class="w-full bg-[#0B0B0D] border border-white/15 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-white focus:outline-none focus:border-[#FFB300] resize-none"
                  ></textarea>
                </div>

                @if (confirmZeroClose()) {
                  <div class="bg-amber-500/10 border border-amber-500/35 rounded-xl p-4 space-y-3">
                    <div class="flex items-start gap-2.5 text-xs text-amber-100 leading-relaxed">
                      <lucide-icon name="alert-triangle" class="w-4 h-4 text-[#FFB300] shrink-0 mt-0.5" />
                      <div>
                        <p class="font-bold text-white">¿Confirmas cerrar el turno declarando $0.00 en efectivo?</p>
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
                        class="ops-btn-secondary px-4 text-xs"
                      >
                        Seguir contando
                      </button>
                      <button
                        type="button"
                        (click)="handleCloseShiftBlind()"
                        [disabled]="submitting()"
                        class="ops-btn-danger px-5 text-xs uppercase tracking-wider"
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
                  <div class="bg-[#0B0B0D] border border-[#FFB300]/35 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <span class="text-xs text-zinc-400 uppercase tracking-wider block">
                        Total Efectivo Declarado
                      </span>
                      <span class="text-2xl font-bold ops-tabular text-[#FFB300]">
                        \${{ effectiveCountedCash() | number: '1.2-2' }}
                      </span>
                    </div>
                    <button
                      type="button"
                      (click)="requestCloseShiftBlind()"
                      [disabled]="submitting() || effectiveCountedCash() < 0"
                      class="ops-btn-danger min-h-[48px] px-6 text-xs sm:text-sm uppercase tracking-wider"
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
          <section class="ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 class="text-lg font-bold text-white">Auditoría Histórica de Arqueos</h2>
                <p class="text-xs text-zinc-400">
                  Efectivo esperado vs contado, diferencias, movimientos manuales, reembolsos, propinas y notas.
                </p>
              </div>
              <button
                type="button"
                (click)="cashRegisterService.loadShiftHistory()"
                [disabled]="cashRegisterService.historyLoading()"
                class="ops-btn-secondary px-3.5 text-xs"
              >
                <lucide-icon name="refresh-cw" class="w-3.5 h-3.5 text-[#FFB300]" [class.animate-spin]="cashRegisterService.historyLoading()" />
                <span>Recargar</span>
              </button>
            </div>

            @if (cashRegisterService.shiftHistory().length === 0) {
              <p class="text-sm text-zinc-400 py-8 text-center">
                Aún no hay turnos de caja registrados en el historial.
              </p>
            } @else {
              <div class="space-y-3">
                @for (corte of cashRegisterService.shiftHistory(); track corte.id) {
                  <article class="bg-[#0B0B0D] border border-white/10 rounded-xl p-4 space-y-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span class="font-bold text-sm text-white ops-tabular">
                          #{{ corte.id }} · {{ corte.caja_codigo }} ({{ corte.caja_nombre }})
                          @if (corte.turno_nombre) {
                            <span class="text-zinc-400 font-semibold">· {{ corte.turno_nombre }}</span>
                          }
                        </span>
                        <p class="text-xs text-zinc-400 mt-0.5 ops-tabular">
                          Abrió: {{ corte.usuario_apertura_nombre }} ({{ corte.abierto_en | date: 'short' }})
                          @if (corte.cerrado_en) {
                            · Cerró: {{ corte.usuario_cierre_nombre }} ({{ corte.cerrado_en | date: 'short' }})
                          }
                        </p>
                      </div>
                      <span
                        class="px-3 py-1 rounded-lg text-[11px] font-bold uppercase border"
                        [class]="corteBadgeClass(corte.estado)"
                      >
                        {{ corteEstadoLabel(corte.estado) }}
                      </span>
                    </div>

                    <div class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs ops-tabular">
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Fondo Inicial</span>
                        <span class="font-bold text-zinc-200">\${{ corte.monto_apertura | number: '1.2-2' }}</span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Efec. Ventas</span>
                        <span class="font-bold text-white">\${{ corte.total_ventas_efectivo | number: '1.2-2' }}</span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Tarj. / Transf.</span>
                        <span class="font-bold text-cyan-300">
                          \${{ corte.total_ventas_tarjeta + corte.total_ventas_transferencia | number: '1.2-2' }}
                        </span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Ing. / Egr.</span>
                        <span class="font-bold text-zinc-200">
                          +\${{ corte.total_ingresos_manuales | number: '1.0-0' }} / -\${{ corte.total_egresos_manuales | number: '1.0-0' }}
                        </span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Reemb. / Prop.</span>
                        <span class="font-bold text-amber-300">
                          -\${{ corte.total_reembolsos_efectivo | number: '1.0-0' }} / +\${{ corte.total_propinas | number: '1.0-0' }}
                        </span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Esperado</span>
                        <span class="font-bold text-white">\${{ corte.efectivo_esperado | number: '1.2-2' }}</span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Contado</span>
                        <span class="font-bold text-[#FFB300]">
                          {{ corte.efectivo_contado !== null ? ('$' + (corte.efectivo_contado | number: '1.2-2')) : '—' }}
                        </span>
                      </div>
                      <div class="bg-[#131316] border border-white/8 rounded-lg p-2.5">
                        <span class="text-[10px] text-zinc-400 block">Diferencia</span>
                        <span
                          class="font-bold"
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

                    @if (corte.observaciones_cierre) {
                      <p class="text-xs text-zinc-300 bg-[#131316] border border-white/8 rounded-lg px-3 py-2">
                        <strong class="text-zinc-400">Observaciones:</strong> {{ corte.observaciones_cierre }}
                      </p>
                    }
                  </article>
                }
              </div>
            }
          </section>
        }

        <!-- PESTAÑA 3: CONFIGURACIÓN DE CAJAS OPERATIVAS (SOLO ADMIN/GERENTE) -->
        @if (activeTab() === 'cajas' && isSupervisor()) {
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <section class="ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
              <h2 class="text-base font-bold text-white">Nueva Caja Operativa</h2>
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
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/15 rounded-xl px-3.5 text-base sm:text-sm ops-tabular uppercase text-white focus:outline-none focus:border-[#FFB300]"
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
                    class="w-full min-h-[44px] bg-[#0B0B0D] border border-white/15 rounded-xl px-3.5 text-base sm:text-sm text-white focus:outline-none focus:border-[#FFB300]"
                  />
                </div>

                <button
                  type="button"
                  (click)="createRegister()"
                  [disabled]="submitting() || !newCajaCodigo().trim() || !newCajaNombre().trim()"
                  class="ops-btn-primary w-full text-xs uppercase tracking-wider"
                >
                  Crear Caja Operativa
                </button>
              </div>
            </section>

            <section class="lg:col-span-2 ops-surface rounded-2xl p-4 sm:p-5 space-y-4">
              <h2 class="text-base font-bold text-white">Cajas Registradas</h2>

              <div class="space-y-3">
                @for (caja of registers(); track caja.id) {
                  <div class="bg-[#0B0B0D] border border-white/10 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div class="flex items-center gap-2">
                        <span class="ops-tabular font-bold text-sm text-[#FFB300]">{{ caja.codigo }}</span>
                        <span class="font-bold text-sm text-white">{{ caja.nombre }}</span>
                      </div>
                      <p class="text-xs text-zinc-400 mt-1">
                        Estado:
                        <strong [class]="caja.activo ? 'text-emerald-400' : 'text-zinc-500'">
                          {{ caja.activo ? 'Activa' : 'Inactiva' }}
                        </strong>
                        @if (caja.turno_abierto_id) {
                          <span class="ml-2 text-amber-300 ops-tabular">
                            · Turno #{{ caja.turno_abierto_id }} abierto ({{ caja.usuario_abierto_nombre }})
                          </span>
                        }
                      </p>
                    </div>

                    <button
                      type="button"
                      (click)="toggleRegisterActive(caja)"
                      [disabled]="submitting() || (caja.activo && Boolean(caja.turno_abierto_id))"
                      class="min-h-[44px] px-4 rounded-xl text-xs font-bold border transition-colors cursor-pointer disabled:opacity-45"
                      [class]="caja.activo
                        ? 'bg-red-500/12 border-red-500/35 text-red-300 hover:bg-red-500/20'
                        : 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'"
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

  adjustDenominationCount(valor: number, delta: number): void {
    const current = Number(this.denominationCounts()[this.denKey(valor)] || 0);
    this.setDenominationCount(valor, Math.max(0, current + delta));
  }

  formatDesglose(desglose: Record<string, number> | null | undefined): { etiqueta: string; cantidad: number }[] {
    if (!desglose) return [];
    return this.denominaciones
      .map((d) => ({
        etiqueta: d.etiqueta,
        cantidad: Number(desglose[String(d.valor)] || 0),
      }))
      .filter((entry) => entry.cantidad > 0);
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
