import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { NgClass } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { ToastService } from '@core/services/toast.service';

@Component({
  selector: 'app-toast',
  imports: [NgClass, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="fixed top-3 inset-x-3 sm:inset-x-auto sm:top-5 sm:right-5 sm:w-96 z-[9999] mt-[env(safe-area-inset-top)] flex flex-col gap-2.5 no-print pointer-events-none">

      @for (toast of toastService.toasts(); track toast.id) {
        <div
          [attr.role]="toast.type === 'error' || toast.type === 'warning' ? 'alert' : 'status'"
          [attr.aria-live]="toast.type === 'error' || toast.type === 'warning' ? 'assertive' : 'polite'"
          aria-atomic="true"
          class="pointer-events-auto group flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-[#1c1612] border shadow-[0_14px_36px_rgba(0,0,0,0.55)] animate-toast-in"
          [ngClass]="{
            'border-emerald-500/35': toast.type === 'success',
            'border-red-500/40': toast.type === 'error',
            'border-amber-500/40': toast.type === 'warning',
            'border-white/20': toast.type === 'info'
          }"
        >
          <div
            class="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
            [ngClass]="{
              'bg-emerald-500/15 text-emerald-300': toast.type === 'success',
              'bg-red-500/15 text-red-300': toast.type === 'error',
              'bg-amber-500/15 text-amber-300': toast.type === 'warning',
              'bg-[#FFB300]/15 text-[#FFB300]': toast.type === 'info'
            }"
          >
            <lucide-icon
              [name]="
                toast.type === 'success' ? 'check-circle' :
                toast.type === 'error' ? 'x-circle' :
                toast.type === 'warning' ? 'alert-triangle' :
                'info'
              "
              class="w-4 h-4"
            />
          </div>

          <div class="flex-1 min-w-0">
            <p class="text-sm font-medium text-[#f7f0e6] leading-snug break-words">
              {{ toast.message }}
            </p>
          </div>

          @if (toast.action; as action) {
            <button
              type="button"
              (click)="toastService.runAction(toast)"
              class="min-h-[36px] px-2.5 rounded-lg bg-[#ffb300]/18 hover:bg-[#ffb300]/28 border border-[#ffb300]/45 text-xs font-bold text-[#ffb300] shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
            >
              {{ action.label }}
            </button>
          }

          <button
            type="button"
            (click)="toastService.remove(toast.id)"
            aria-label="Cerrar notificación"
            class="min-w-[44px] min-h-[44px] -my-2 -mr-2 inline-flex items-center justify-center rounded-lg text-[#d1c4b4] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffb300]"
          >
            <lucide-icon name="x" class="w-4 h-4" />
          </button>
        </div>
      }

    </div>
  `,
  styles: [`
    @keyframes toastIn {
      from {
        opacity: 0;
        transform: translateY(-8px) scale(0.97);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
    }

    .animate-toast-in {
      animation: toastIn 180ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
    }

    @media (prefers-reduced-motion: reduce) {
      .animate-toast-in {
        animation: none;
      }
    }
  `]
})
export class ToastComponent {
  protected toastService = inject(ToastService);
}
