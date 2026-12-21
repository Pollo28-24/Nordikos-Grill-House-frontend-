import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule, DatePipe, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ConfiguracionOperativa, MesaQrAdminItem } from '@core/models/table.model';

export interface SaveOperationalConfigEvent {
  pedidos_qr_activos: boolean;
  mensaje_cierre_qr: string | null;
}

@Component({
  selector: 'app-table-qr-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, DatePipe, LucideAngularModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (open()) {
      <div
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-3 sm:p-4"
        (click)="closeModal.emit()"
        role="dialog"
        aria-modal="true"
        aria-label="Códigos QR de Mesas"
        data-testid="table-qr-modal"
      >
        <div
          class="w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl bg-[#131316] border border-white/14 shadow-[0_24px_64px_rgba(0,0,0,0.7)] overflow-hidden text-[#F4F4F5]"
          (click)="$event.stopPropagation()"
        >
          <!-- Header -->
          <div class="px-5 py-4 border-b border-white/8 bg-[#131316] flex flex-wrap items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <lucide-icon name="qr-code" class="w-5 h-5 text-[#FFB300]" />
              </div>
              <div class="min-w-0">
                <h2 class="text-lg sm:text-xl font-black text-white">Códigos QR de Mesas</h2>
                <p class="text-xs text-zinc-400">
                  Descarga QR individuales en PNG, imprime el pliego PDF o rota tokens comprometidos.
                </p>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="downloadAllPdf()"
                [disabled]="loading() || activeQrTables().length === 0 || generatingPdf()"
                data-testid="qr-download-all-pdf-btn"
                class="h-10 px-3.5 rounded-xl bg-[#FFB300] hover:bg-[#FFA000] text-zinc-950 text-xs font-black flex items-center gap-1.5 cursor-pointer transition disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <lucide-icon name="download" class="w-4 h-4" />
                <span>{{ generatingPdf() ? 'Generando PDF...' : 'Descargar PDF completo' }}</span>
              </button>

              <button
                type="button"
                (click)="closeModal.emit()"
                aria-label="Cerrar"
                class="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <lucide-icon name="x" class="w-4 h-4" />
              </button>
            </div>
          </div>

          <!-- Switch Operativo QR -->
          <div class="px-5 py-3.5 border-b border-white/10 bg-[#141417] space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p class="text-sm font-bold text-white flex items-center gap-2">
                  <span>Aceptando pedidos desde QR en mesa</span>
                  <span
                    class="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider border"
                    [class]="qrEnabledDraft()
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                      : 'bg-red-500/15 text-red-300 border-red-500/35'"
                  >
                    {{ qrEnabledDraft() ? 'Activo' : 'Pausado' }}
                  </span>
                </p>
                <p class="text-xs text-zinc-400">
                  Si se pausa, el cliente que escanee un QR verá tu aviso y podrá pedir para llevar o domicilio.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                [attr.aria-checked]="qrEnabledDraft()"
                [disabled]="savingConfig()"
                (click)="toggleQrOrdersSwitch()"
                data-testid="qr-operational-switch"
                class="h-9 px-3.5 rounded-xl text-xs font-black border transition cursor-pointer disabled:opacity-50 shrink-0"
                [class]="qrEnabledDraft()
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30'
                  : 'bg-red-500/20 border-red-400/50 text-red-200 hover:bg-red-500/30'"
              >
                {{ qrEnabledDraft() ? 'Pausar pedidos QR' : 'Activar pedidos QR' }}
              </button>
            </div>

            <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                [(ngModel)]="closureMessageDraft"
                maxlength="250"
                placeholder="Mensaje cuando los pedidos QR estén pausados (opcional)"
                data-testid="qr-closure-message-input"
                class="flex-1 min-h-[44px] px-3 rounded-xl bg-[#0B0B0D] border border-white/14 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#FFB300]"
              />
              <button
                type="button"
                [disabled]="savingConfig()"
                (click)="saveClosureMessage()"
                data-testid="qr-save-config-btn"
                class="h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer transition disabled:opacity-50"
              >
                Guardar aviso
              </button>
            </div>
          </div>

          <!-- Confirmación de Rotación -->
          @if (confirmRotateTable(); as pendingRotate) {
            <div
              class="mx-5 mt-4 p-4 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              data-testid="qr-rotate-confirm-banner"
            >
              <div class="text-xs text-amber-100 space-y-0.5">
                <p class="font-black text-amber-300">
                  ¿Rotar código QR de {{ pendingRotate.nombre || 'Mesa ' + pendingRotate.numero }}?
                </p>
                <p>
                  El QR impreso actualmente en esa mesa dejará de funcionar de inmediato y tendrás que volver a imprimirlo.
                </p>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  (click)="cancelRotate()"
                  class="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-bold text-zinc-200 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  (click)="confirmRotate()"
                  [disabled]="rotatingTableId() === pendingRotate.id"
                  data-testid="qr-rotate-confirm-btn"
                  class="h-8 px-3 rounded-lg bg-red-500 hover:bg-red-600 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {{ rotatingTableId() === pendingRotate.id ? 'Rotando...' : 'Sí, invalidar y rotar' }}
                </button>
              </div>
            </div>
          }

          <!-- Body -->
          <div class="flex-1 overflow-y-auto p-5">
            @if (errorMessage()) {
              <div class="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-200 mb-4">
                {{ errorMessage() }}
              </div>
            }

            @if (loading()) {
              <div class="py-16 flex flex-col items-center justify-center gap-3">
                <lucide-icon name="loader-2" class="w-8 h-8 text-[#FFB300] animate-spin" />
                <p class="text-xs text-zinc-400">Generando códigos QR de mesas...</p>
              </div>
            } @else if (qrTables().length === 0) {
              <div class="py-14 text-center rounded-2xl bg-black/25 border border-white/10">
                <p class="text-sm font-bold text-zinc-300">No hay mesas registradas todavía.</p>
              </div>
            } @else {
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                @for (item of qrTables(); track item.id) {
                  <article
                    class="rounded-2xl border p-4 flex flex-col gap-3 transition"
                    [class]="item.activa
                      ? 'bg-[#121216] border-white/10'
                      : 'bg-[#121216]/60 border-zinc-700/40 opacity-65'"
                    [attr.data-testid]="'qr-card-' + item.id"
                  >
                    <div class="flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <div class="flex items-center gap-2">
                          <span class="text-base font-black text-white">{{ item.numero }}</span>
                          <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-zinc-300">
                            {{ item.zona_nombre }}
                          </span>
                        </div>
                        <p class="text-xs text-zinc-400 truncate">{{ item.nombre }}</p>
                      </div>
                      @if (!item.activa) {
                        <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-zinc-700 text-zinc-200">
                          Inactiva
                        </span>
                      }
                    </div>

                    <!-- Preview QR -->
                    <div class="bg-white rounded-xl p-3 flex flex-col items-center justify-center">
                      @if (qrDataUrls()[item.id]; as qrSrc) {
                        <img
                          [src]="qrSrc"
                          [alt]="'QR ' + item.numero"
                          class="w-40 h-40 object-contain"
                        />
                      } @else {
                        <div class="w-40 h-40 flex items-center justify-center text-zinc-500 text-xs">
                          Generando QR...
                        </div>
                      }
                      <span class="text-[10px] font-extrabold tracking-wide text-zinc-800 mt-1">
                        {{ item.numero }} · {{ item.zona_nombre }}
                      </span>
                    </div>

                    <p class="text-[10px] text-zinc-500">
                      Actualizado: {{ item.qr_generado_en | date:'dd/MM/yyyy HH:mm' }}
                    </p>

                    <!-- Acciones -->
                    <div class="grid grid-cols-3 gap-1.5 pt-1">
                      <button
                        type="button"
                        (click)="downloadPng(item)"
                        [disabled]="!qrDataUrls()[item.id]"
                        [attr.data-testid]="'qr-download-png-' + item.id"
                        class="h-8 px-2 rounded-lg bg-[#FFB300]/15 hover:bg-[#FFB300]/25 border border-[#FFB300]/35 text-[#FFB300] text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45"
                      >
                        <lucide-icon name="download" class="w-3.5 h-3.5" />
                        <span>PNG</span>
                      </button>

                      <button
                        type="button"
                        (click)="copyLink(item)"
                        [attr.data-testid]="'qr-copy-link-' + item.id"
                        class="h-8 px-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <lucide-icon name="copy" class="w-3.5 h-3.5" />
                        <span>Copiar</span>
                      </button>

                      <button
                        type="button"
                        (click)="askRotate(item)"
                        [disabled]="rotatingTableId() === item.id"
                        [attr.data-testid]="'qr-rotate-btn-' + item.id"
                        class="h-8 px-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-300 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45"
                      >
                        <lucide-icon name="rotate-ccw" class="w-3.5 h-3.5" />
                        <span>Rotar</span>
                      </button>
                    </div>
                  </article>
                }
              </div>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class TableQrModal {
  private readonly platformId = inject(PLATFORM_ID);

  readonly open = input<boolean>(false);
  readonly qrTables = input<MesaQrAdminItem[]>([]);
  readonly loading = input<boolean>(false);
  readonly rotatingTableId = input<number | null>(null);
  readonly operationalConfig = input<ConfiguracionOperativa | null>(null);
  readonly savingConfig = input<boolean>(false);
  readonly errorMessage = input<string | null>(null);

  readonly closeModal = output<void>();
  readonly rotateToken = output<number>();
  readonly saveOperationalConfig = output<SaveOperationalConfigEvent>();
  readonly linkCopied = output<string>();

  readonly qrDataUrls = signal<Record<number, string>>({});
  readonly generatingPdf = signal(false);
  readonly confirmRotateTable = signal<MesaQrAdminItem | null>(null);

  readonly qrEnabledDraft = signal<boolean>(true);
  closureMessageDraft = '';

  readonly activeQrTables = computed(() => this.qrTables().filter((t) => t.activa));

  constructor() {
    effect(() => {
      const cfg = this.operationalConfig();
      if (cfg) {
        this.qrEnabledDraft.set(cfg.pedidos_qr_activos !== false);
        this.closureMessageDraft = cfg.mensaje_cierre_qr ?? '';
      }
    });

    effect(() => {
      const isOpen = this.open();
      const tables = this.qrTables();
      if (isOpen && tables.length > 0 && isPlatformBrowser(this.platformId)) {
        void this.generateAllQrPreviews(tables);
      }
      if (!isOpen) {
        this.confirmRotateTable.set(null);
      }
    });
  }

  buildMenuUrl(token: string): string {
    const origin =
      isPlatformBrowser(this.platformId) && typeof window !== 'undefined'
        ? window.location.origin
        : 'https://nordikos-grill-house-frontend.vercel.app';
    return `${origin}/menu?mesa=${encodeURIComponent(token)}`;
  }

  private async generateAllQrPreviews(tables: MesaQrAdminItem[]): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const QRCode = await import('qrcode');
      const entries = await Promise.all(
        tables.map(async (item) => {
          const url = this.buildMenuUrl(item.token_qr);
          const dataUrl = await QRCode.toDataURL(url, {
            width: 320,
            margin: 2,
            color: { dark: '#111111', light: '#FFFFFF' },
          });
          return [item.id, dataUrl] as const;
        })
      );
      const map: Record<number, string> = {};
      for (const [id, dataUrl] of entries) {
        map[id] = dataUrl;
      }
      this.qrDataUrls.set(map);
    } catch {
      // Silencioso en caso de falla puntual de renderizado canvas
    }
  }

  toggleQrOrdersSwitch(): void {
    const next = !this.qrEnabledDraft();
    this.qrEnabledDraft.set(next);
    this.saveOperationalConfig.emit({
      pedidos_qr_activos: next,
      mensaje_cierre_qr: this.closureMessageDraft.trim() || null,
    });
  }

  saveClosureMessage(): void {
    this.saveOperationalConfig.emit({
      pedidos_qr_activos: this.qrEnabledDraft(),
      mensaje_cierre_qr: this.closureMessageDraft.trim() || null,
    });
  }

  askRotate(item: MesaQrAdminItem): void {
    this.confirmRotateTable.set(item);
  }

  cancelRotate(): void {
    this.confirmRotateTable.set(null);
  }

  confirmRotate(): void {
    const target = this.confirmRotateTable();
    if (!target) return;
    this.rotateToken.emit(target.id);
    this.confirmRotateTable.set(null);
  }

  async copyLink(item: MesaQrAdminItem): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    const url = this.buildMenuUrl(item.token_qr);
    try {
      await navigator.clipboard?.writeText(url);
      this.linkCopied.emit(`Enlace QR de ${item.numero} copiado.`);
    } catch {
      this.linkCopied.emit(url);
    }
  }

  async downloadPng(item: MesaQrAdminItem): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    const qrSrc = this.qrDataUrls()[item.id];
    if (!qrSrc) return;

    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 600;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#18181B';
    ctx.fillRect(0, 0, canvas.width, 96);

    ctx.fillStyle = '#FFB300';
    ctx.font = 'bold 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NÓRDIKOS GRILL HOUSE', canvas.width / 2, 46);

    ctx.fillStyle = '#E4E4E7';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`${item.nombre || 'Mesa ' + item.numero} · ${item.zona_nombre}`, canvas.width / 2, 78);

    const img = new Image();
    await new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
      img.src = qrSrc;
    });
    ctx.drawImage(img, 80, 120, 320, 320);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 30px sans-serif';
    ctx.fillText(`MESA ${item.numero}`, canvas.width / 2, 488);

    ctx.fillStyle = '#52525B';
    ctx.font = '18px sans-serif';
    ctx.fillText('Escanea con tu celular para ver el menú y pedir', canvas.width / 2, 534);

    const pngUrl = canvas.toDataURL('image/png');
    const link = document.createElement('a');
    link.href = pngUrl;
    link.download = `QR_Mesa_${item.numero}.png`;
    link.click();
  }

  async downloadAllPdf(): Promise<void> {
    if (!isPlatformBrowser(this.platformId)) return;
    const active = this.activeQrTables();
    if (active.length === 0) return;

    this.generatingPdf.set(true);
    try {
      const [{ jsPDF }, QRCode] = await Promise.all([import('jspdf'), import('qrcode')]);
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'letter' });
      const cols = 2;
      const rows = 3;
      const perPage = cols * rows;
      const marginX = 14;
      const marginY = 14;
      const cardW = 88;
      const cardH = 80;
      const gapX = 10;
      const gapY = 6;

      for (let i = 0; i < active.length; i++) {
        if (i > 0 && i % perPage === 0) {
          doc.addPage();
        }
        const pos = i % perPage;
        const col = pos % cols;
        const row = Math.floor(pos / cols);
        const x = marginX + col * (cardW + gapX);
        const y = marginY + row * (cardH + gapY);
        const item = active[i];

        const qrData =
          this.qrDataUrls()[item.id] ??
          (await QRCode.toDataURL(this.buildMenuUrl(item.token_qr), { width: 320, margin: 1 }));

        doc.setDrawColor(180, 180, 180);
        doc.setLineDashPattern([2, 2], 0);
        doc.rect(x, y, cardW, cardH);
        doc.setLineDashPattern([], 0);

        doc.setFillColor(24, 24, 27);
        doc.rect(x, y, cardW, 13, 'F');
        doc.setTextColor(255, 179, 0);
        doc.setFontSize(10);
        doc.text('NÓRDIKOS GRILL HOUSE', x + cardW / 2, y + 6, { align: 'center' });
        doc.setTextColor(240, 240, 240);
        doc.setFontSize(8);
        doc.text(`${item.zona_nombre}`, x + cardW / 2, y + 10.5, { align: 'center' });

        doc.addImage(qrData, 'PNG', x + (cardW - 44) / 2, y + 15, 44, 44);

        doc.setTextColor(20, 20, 20);
        doc.setFontSize(13);
        doc.text(`MESA ${item.numero}`, x + cardW / 2, y + 66, { align: 'center' });
        doc.setTextColor(90, 90, 90);
        doc.setFontSize(8);
        doc.text('Escanea para ver el menú y ordenar', x + cardW / 2, y + 73, { align: 'center' });
      }

      doc.save('Nordikos_QRs_Mesas.pdf');
    } finally {
      this.generatingPdf.set(false);
    }
  }
}
