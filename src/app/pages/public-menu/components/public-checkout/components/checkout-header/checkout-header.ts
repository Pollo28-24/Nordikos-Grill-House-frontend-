import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { CheckoutStep, ServiceCode } from '../../public-checkout';

@Component({
  selector: 'app-checkout-header',
  standalone: true,
  imports: [CommonModule, LucideAngularModule],
  template: `
    <div class="border-b border-[#ffe8cc]/16 bg-[#1c1612] shrink-0">
      <!-- Handle táctil visible solo en móvil (<640px) -->
      <div class="sm:hidden flex justify-center pt-2.5 pb-1" aria-hidden="true">
        <span class="w-10 h-1 rounded-full bg-[#ffe8cc]/30"></span>
      </div>

      <!-- Cabecera alineada en grid [44px][titulo][44px] -->
      <div class="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center gap-2.5 px-4 sm:px-6 py-3">
        <div class="w-11 h-11 flex items-center justify-center">
          @if (canGoBack()) {
            <button
              type="button"
              (click)="back.emit()"
              class="w-11 h-11 rounded-xl bg-[#241c16] hover:bg-[#2e241c] border border-[#ffe8cc]/22 text-[#f7f0e6] active:scale-[0.95] transition-[background-color,transform] duration-150 flex items-center justify-center cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
              aria-label="Volver al paso anterior"
            >
              <lucide-icon name="chevron-left" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
            </button>
          }
        </div>

        <div class="min-w-0 text-center sm:text-left">
          <h3 id="checkout-modal-title" class="font-serif text-[20px] sm:text-[22px] font-bold text-[#f7f0e6] tracking-tight truncate leading-tight">
            @if (step() === 'service') {
              Cómo recibir tu pedido
            } @else if (step() === 'data') {
              @if (serviceCode() === 'mesa') {
                Datos de tu mesa
              } @else if (serviceCode() === 'llevar') {
                Datos para recoger
              } @else {
                Tus datos de entrega
              }
            } @else if (step() === 'payment') {
              Método de pago
            } @else if (step() === 'error') {
              No pudimos enviar tu pedido
            } @else {
              Confirmación
            }
          </h3>
          <p class="text-xs text-[#d1c4b4] mt-0.5 truncate">
            @if (step() === 'service') {
              <span class="sr-only">Paso 1 de 3. </span>¿Cómo deseas recibirlo?
            } @else if (step() === 'data') {
              <span class="sr-only">Paso 2 de 3. </span>
              @if (serviceCode() === 'mesa') {
                ¿En qué mesa estás?
              } @else if (serviceCode() === 'llevar') {
                ¿Quién pasa por el pedido?
              } @else {
                ¿A dónde lo llevamos?
              }
            } @else if (step() === 'payment') {
              <span class="sr-only">Paso 3 de 3. </span>¿Cómo deseas pagar?
            } @else if (step() === 'error') {
              Reintenta de forma segura
            } @else {
              Resumen de tu pedido
            }
          </p>
        </div>

        <button
          type="button"
          (click)="close.emit()"
          class="w-11 h-11 rounded-xl flex items-center justify-center bg-[#241c16] hover:bg-[#2e241c] border border-[#ffe8cc]/22 text-[#f7f0e6] active:scale-[0.95] transition-[background-color,transform] duration-150 cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
          aria-label="Cerrar ventana"
        >
          <lucide-icon name="x" class="h-5 w-5" [strokeWidth]="2"></lucide-icon>
        </button>
      </div>

      <!-- Barra de progreso accesible de 3 pasos (etiquetas >= 12px y check en completados) -->
      @if (step() !== 'success' && step() !== 'error') {
        <nav aria-label="Progreso del pedido" class="grid grid-cols-3 gap-2 px-4 sm:px-6 pb-3">
          <button
            type="button"
            (click)="jumpTo('service')"
            [disabled]="!canJumpTo('service')"
            [attr.aria-current]="step() === 'service' ? 'step' : null"
            class="text-left group disabled:cursor-default cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300] rounded"
          >
            <span class="block h-1.5 rounded-full bg-gradient-to-r from-[#ff7a14] to-[#ffb300]"></span>
            <span class="mt-1.5 text-xs font-semibold flex items-center gap-1" [ngClass]="step() === 'service' ? 'text-[#ffb300]' : 'text-[#d1c4b4]'">
              @if (stepNumber() > 1) {
                <lucide-icon name="check" class="w-3.5 h-3.5 text-emerald-300 shrink-0" [strokeWidth]="2.5"></lucide-icon>
              }
              <span class="truncate">Entrega</span>
            </span>
          </button>

          <button
            type="button"
            (click)="jumpTo('data')"
            [disabled]="!canJumpTo('data')"
            [attr.aria-current]="step() === 'data' ? 'step' : null"
            class="text-left group disabled:cursor-default cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300] rounded"
          >
            <span
              class="block h-1.5 rounded-full transition-colors duration-200"
              [ngClass]="stepNumber() >= 2 ? 'bg-gradient-to-r from-[#ff7a14] to-[#ffb300]' : 'bg-[#ffe8cc]/18'"
            ></span>
            <span class="mt-1.5 text-xs font-semibold flex items-center gap-1" [ngClass]="step() === 'data' ? 'text-[#ffb300]' : stepNumber() > 2 ? 'text-[#d1c4b4]' : 'text-[#a99b8b]'">
              @if (stepNumber() > 2) {
                <lucide-icon name="check" class="w-3.5 h-3.5 text-emerald-300 shrink-0" [strokeWidth]="2.5"></lucide-icon>
              }
              <span class="truncate">Datos</span>
            </span>
          </button>

          <button
            type="button"
            (click)="jumpTo('payment')"
            [disabled]="!canJumpTo('payment')"
            [attr.aria-current]="step() === 'payment' ? 'step' : null"
            class="text-left group disabled:cursor-default cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300] rounded"
          >
            <span
              class="block h-1.5 rounded-full transition-colors duration-200"
              [ngClass]="stepNumber() >= 3 ? 'bg-gradient-to-r from-[#ff7a14] to-[#ffb300]' : 'bg-[#ffe8cc]/18'"
            ></span>
            <span class="mt-1.5 text-xs font-semibold flex items-center gap-1" [ngClass]="step() === 'payment' ? 'text-[#ffb300]' : 'text-[#a99b8b]'">
              <span class="truncate">Pago</span>
            </span>
          </button>
        </nav>
      }
    </div>
  `
})
export class CheckoutHeaderComponent {
  step = input.required<CheckoutStep>();
  serviceCode = input<ServiceCode>('delivery');
  isQrLocked = input<boolean>(false);
  back = output<void>();
  close = output<void>();
  navigateStep = output<CheckoutStep>();

  protected readonly stepNumber = computed(() => {
    const s = this.step();
    if (s === 'service') return 1;
    if (s === 'data') return 2;
    return 3;
  });

  protected readonly canGoBack = computed(() => {
    const s = this.step();
    if (s === 'payment') return true;
    if (s === 'data' && !this.isQrLocked()) return true;
    return false;
  });

  canJumpTo(target: CheckoutStep): boolean {
    if (target === 'service' && this.isQrLocked()) return false;
    const order: Record<CheckoutStep, number> = { service: 1, data: 2, payment: 3, success: 4, error: 4 };
    return order[target] < order[this.step()];
  }

  jumpTo(target: CheckoutStep): void {
    if (this.canJumpTo(target)) {
      this.navigateStep.emit(target);
    }
  }
}
