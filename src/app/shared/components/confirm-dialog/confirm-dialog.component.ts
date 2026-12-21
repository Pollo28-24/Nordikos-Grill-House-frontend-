import {
  Component,
  inject,
  ChangeDetectionStrategy,
  HostListener,
  ViewChild,
  ElementRef,
  effect,
  PLATFORM_ID,
  OnDestroy
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ConfirmService } from '@core/services/confirm.service';

@Component({
  selector: 'app-confirm-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (confirmService.state(); as confirm) {
      <div
        class="fixed inset-0 z-[110] bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4 animate-overlay no-print"
        (click)="confirmService.close()"
      >
        <div
          #dialogPanel
          [attr.role]="confirm.isDanger ? 'alertdialog' : 'dialog'"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          aria-describedby="confirm-dialog-desc"
          tabindex="-1"
          (click)="$event.stopPropagation()"
          (keydown)="onKeydown($event)"
          class="w-full max-w-sm rounded-3xl bg-[#1c1612] border border-[#ffe8cc]/22 shadow-[0_24px_64px_rgba(0,0,0,0.75)] p-5 sm:p-6 text-center animate-modal outline-none"
        >
          <div class="flex justify-center mb-4">
            <div
              class="w-12 h-12 flex items-center justify-center rounded-xl border"
              [ngClass]="confirm.isDanger ? 'bg-red-500/12 border-red-500/30' : 'bg-amber-500/12 border-amber-500/30'"
            >
              <i-lucide
                [name]="confirm.isDanger ? 'alert-triangle' : 'info'"
                class="w-6 h-6"
                [ngClass]="confirm.isDanger ? 'text-red-400' : 'text-[#FFB300]'"
              />
            </div>
          </div>

          <h3 id="confirm-dialog-title" class="text-lg font-bold text-[#f7f0e6] tracking-tight">
            {{ confirm.title || 'Confirmar acción' }}
          </h3>

          <p id="confirm-dialog-desc" class="text-sm text-[#d1c4b4] mt-2 leading-relaxed">
            {{ confirm.message }}
          </p>

          @if (confirm.showInput) {
            <div class="mt-5">
              <textarea
                #confirmInput
                [placeholder]="confirm.inputPlaceholder || 'Escribe aquí...'"
                class="w-full bg-[#120e0b] border border-[#ffe8cc]/22 rounded-xl px-3.5 py-3 text-base sm:text-sm text-[#f7f0e6] placeholder:text-[#a99b8b] focus:outline-none focus:border-[#FFB300] transition-colors resize-none h-24"
                [ngModel]="confirmService.inputValue()"
                (ngModelChange)="confirmService.setInputValue($event)"
              ></textarea>
            </div>
          }

          <div class="grid grid-cols-2 gap-3 mt-6">
            <button
              #cancelBtn
              type="button"
              (click)="confirmService.close()"
              class="ops-btn-secondary px-4 text-sm min-h-[44px]"
            >
              {{ confirm.cancelText }}
            </button>

            <button
              type="button"
              (click)="confirmService.confirm()"
              class="px-4 text-sm min-h-[44px]"
              [ngClass]="confirm.isDanger ? 'ops-btn-danger' : 'ops-btn-primary'"
            >
              {{ confirm.confirmText }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    @keyframes overlayFade {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    @keyframes modalScale {
      from { opacity: 0; transform: scale(0.95) translateY(8px); }
      to { opacity: 1; transform: scale(1) translateY(0); }
    }

    .animate-overlay {
      animation: overlayFade 160ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
    }

    .animate-modal {
      animation: modalScale 180ms cubic-bezier(0.23, 1, 0.32, 1) forwards;
    }

    @media (prefers-reduced-motion: reduce) {
      .animate-overlay,
      .animate-modal {
        animation: none;
      }
    }
  `]
})
export class ConfirmDialogComponent implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  confirmService = inject(ConfirmService);

  private previousActiveElement: HTMLElement | null = null;
  private focusTimer: ReturnType<typeof setTimeout> | null = null;

  @ViewChild('dialogPanel') dialogPanel?: ElementRef<HTMLElement>;
  @ViewChild('cancelBtn') cancelBtn?: ElementRef<HTMLButtonElement>;
  @ViewChild('confirmInput') confirmInput?: ElementRef<HTMLTextAreaElement>;

  constructor() {
    effect(() => {
      const state = this.confirmService.state();
      if (!isPlatformBrowser(this.platformId)) return;

      if (state) {
        if (!this.previousActiveElement) {
          this.previousActiveElement = document.activeElement as HTMLElement | null;
        }
        if (this.focusTimer) clearTimeout(this.focusTimer);
        this.focusTimer = setTimeout(() => {
          if (state.showInput && this.confirmInput?.nativeElement) {
            this.confirmInput.nativeElement.focus();
          } else if (this.cancelBtn?.nativeElement) {
            this.cancelBtn.nativeElement.focus();
          } else {
            this.dialogPanel?.nativeElement?.focus();
          }
        }, 30);
      } else {
        if (this.focusTimer) {
          clearTimeout(this.focusTimer);
          this.focusTimer = null;
        }
        const prev = this.previousActiveElement;
        this.previousActiveElement = null;
        if (prev && typeof prev.focus === 'function') {
          setTimeout(() => prev.focus(), 0);
        }
      }
    });
  }

  ngOnDestroy(): void {
    if (this.focusTimer) {
      clearTimeout(this.focusTimer);
    }
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const panel = this.dialogPanel?.nativeElement;
    if (!panel) return;

    const focusables = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || active === panel) {
        event.preventDefault();
        last.focus();
      }
    } else {
      if (active === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  @HostListener('document:keydown.escape')
  onEsc() {
    if (this.confirmService.state()) {
      this.confirmService.close();
    }
  }
}
