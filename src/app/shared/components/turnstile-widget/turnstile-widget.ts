import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  PLATFORM_ID,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { environment } from '../../../../environments/environment';

export type TurnstileStatus = 'loading' | 'ready' | 'verified' | 'expired' | 'error';

interface TurnstileApi {
  render(
    container: HTMLElement | string,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      language?: string;
      size?: 'normal' | 'compact' | 'flexible';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: (errorCode?: unknown) => void;
    }
  ): string;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let turnstileScriptPromise: Promise<TurnstileApi | null> | null = null;

function loadTurnstileScript(): Promise<TurnstileApi | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise((resolve) => {
    const existing = document.getElementById('cf-turnstile-script') as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        resolve(window.turnstile);
        return;
      }
      existing.addEventListener('load', () => resolve(window.turnstile ?? null), { once: true });
      existing.addEventListener('error', () => resolve(null), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = 'cf-turnstile-script';
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.turnstile ?? null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

@Component({
  selector: 'app-turnstile-widget',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="w-full space-y-1.5">
      <div
        #container
        [class]="
          status() === 'loading'
            ? theme() === 'light'
              ? 'w-full min-h-[65px] flex items-center justify-center rounded-xl bg-white border border-[#D5C7A0] px-3 overflow-hidden'
              : 'w-full min-h-[65px] flex items-center justify-center rounded-xl bg-zinc-800/60 border border-zinc-700/60 px-3 overflow-hidden'
            : 'w-full min-h-[65px] flex items-center justify-center rounded-xl overflow-hidden [&>div]:w-full'
        "
      >
        @if (status() === 'loading') {
          <span
            [class]="theme() === 'light' ? 'text-xs text-gray-500' : 'text-xs text-zinc-400'"
          >
            Cargando verificación de seguridad...
          </span>
        }
      </div>

      @if (status() === 'expired') {
        <p class="text-[11px] text-amber-500 flex items-center justify-between gap-2 px-0.5">
          <span>La verificación expiró. Por favor vuelve a confirmarla.</span>
          <button
            type="button"
            (click)="reset()"
            class="underline font-semibold hover:text-amber-400 cursor-pointer shrink-0"
          >
            Reintentar
          </button>
        </p>
      } @else if (status() === 'error') {
        <div
          [class]="
            theme() === 'light'
              ? 'text-[11px] text-gray-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2 flex items-start justify-between gap-2'
              : 'text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2 flex items-start justify-between gap-2'
          "
        >
          <span class="leading-relaxed">
            @if (isUnauthorizedDomainError()) {
              Dominio ({{ currentHostname }}) no autorizado por Cloudflare Turnstile (código {{ errorCode() }}). Entra por la URL oficial o desactiva Brave Shields para este sitio.
            } @else {
              No se pudo cargar Cloudflare Turnstile. Si usas Brave o bloqueador de anuncios, desactiva Shields para este sitio e intenta de nuevo.
            }
          </span>
          <button
            type="button"
            (click)="retryLoad()"
            class="underline text-amber-400 font-semibold hover:text-amber-300 cursor-pointer shrink-0"
          >
            Reintentar
          </button>
        </div>
      }
    </div>
  `,
})
export class TurnstileWidgetComponent implements AfterViewInit, OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly containerRef = viewChild<ElementRef<HTMLElement>>('container');

  readonly theme = input<'dark' | 'light' | 'auto'>('dark');
  readonly siteKey = input<string>(environment.turnstileSiteKey ?? '');

  readonly tokenChange = output<string | null>();
  readonly statusChange = output<TurnstileStatus>();

  readonly status = signal<TurnstileStatus>('loading');
  readonly errorCode = signal<string | null>(null);
  readonly currentHostname = isPlatformBrowser(this.platformId) ? window.location.hostname : '';
  private widgetId: string | null = null;
  private destroyed = false;

  isUnauthorizedDomainError(): boolean {
    const code = this.errorCode();
    return !!code && code.startsWith('110200');
  }

  constructor() {
    effect(() => {
      this.statusChange.emit(this.status());
    });
  }

  async ngAfterViewInit(): Promise<void> {
    await this.mountWidget();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (isPlatformBrowser(this.platformId) && window.turnstile && this.widgetId) {
      try {
        window.turnstile.remove(this.widgetId);
      } catch {
        // Ignorar si el DOM ya se desmontó
      }
      this.widgetId = null;
    }
  }

  reset(): void {
    this.tokenChange.emit(null);
    if (!isPlatformBrowser(this.platformId)) return;

    if (window.turnstile && this.widgetId) {
      this.errorCode.set(null);
      this.status.set('ready');
      try {
        window.turnstile.reset(this.widgetId);
      } catch {
        void this.retryLoad();
      }
    } else {
      void this.retryLoad();
    }
  }

  async retryLoad(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    turnstileScriptPromise = null;
    if (window.turnstile && this.widgetId) {
      try {
        window.turnstile.remove(this.widgetId);
      } catch {
        // ignore
      }
      this.widgetId = null;
    }
    this.errorCode.set(null);
    this.status.set('loading');
    this.tokenChange.emit(null);
    await this.mountWidget();
  }

  private async mountWidget(): Promise<void> {
    if (!isPlatformBrowser(this.platformId) || this.destroyed) return;
    const key = this.siteKey().trim();
    if (!key) {
      this.status.set('error');
      return;
    }

    const api = await loadTurnstileScript();
    if (this.destroyed) return;

    const host = this.containerRef()?.nativeElement;
    if (!api || !host) {
      this.status.set('error');
      return;
    }

    try {
      this.errorCode.set(null);
      this.status.set('ready');
      this.widgetId = api.render(host, {
        sitekey: key,
        theme: this.theme(),
        language: 'es',
        size: 'flexible',
        callback: (token: string) => {
          this.errorCode.set(null);
          this.status.set('verified');
          this.tokenChange.emit(token);
        },
        'expired-callback': () => {
          this.status.set('expired');
          this.tokenChange.emit(null);
        },
        'error-callback': (code?: unknown) => {
          this.errorCode.set(code !== undefined && code !== null ? String(code) : null);
          this.status.set('error');
          this.tokenChange.emit(null);
        },
      });
    } catch {
      this.status.set('error');
      this.tokenChange.emit(null);
    }
  }
}
