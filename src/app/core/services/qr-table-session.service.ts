import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { OrdersRequestsApi } from '@core/api/orders-requests.api';
import { LoggerService } from '@core/services/logger.service';

export const QR_TABLE_SESSION_STORAGE_KEY = 'nordikos_qr_mesa_v1';

export interface QrTableSessionContext {
  token: string;
  mesa_id: number;
  numero: string;
  nombre: string;
  zona_nombre: string | null;
  unida_a_mesa_id?: number | null;
  mesa_principal_id?: number | null;
  mesa_principal_numero?: string | null;
  resolvedAt: number;
}

@Injectable({ providedIn: 'root' })
export class QrTableSessionService {
  private readonly api = inject(OrdersRequestsApi);
  private readonly logger = inject(LoggerService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly activeTable = signal<QrTableSessionContext | null>(null);
  readonly resolving = signal(false);
  readonly errorCode = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);

  constructor() {
    this.restoreFromSession();
  }

  restoreFromSession(): QrTableSessionContext | null {
    if (!isPlatformBrowser(this.platformId) || typeof sessionStorage === 'undefined') {
      return null;
    }
    try {
      const raw = sessionStorage.getItem(QR_TABLE_SESSION_STORAGE_KEY);
      if (!raw) {
        this.activeTable.set(null);
        return null;
      }
      const parsed = JSON.parse(raw) as QrTableSessionContext;
      if (!parsed?.token || !parsed?.mesa_id || !parsed?.numero) {
        sessionStorage.removeItem(QR_TABLE_SESSION_STORAGE_KEY);
        this.activeTable.set(null);
        return null;
      }
      this.activeTable.set(parsed);
      return parsed;
    } catch {
      this.activeTable.set(null);
      return null;
    }
  }

  async resolveToken(rawToken: string): Promise<QrTableSessionContext | null> {
    const token = rawToken.trim();
    if (!token) {
      this.clearSession();
      return null;
    }

    const existing = this.activeTable() ?? this.restoreFromSession();
    if (existing && existing.token === token) {
      this.errorCode.set(null);
      this.errorMessage.set(null);
      return existing;
    }

    this.resolving.set(true);
    this.errorCode.set(null);
    this.errorMessage.set(null);

    try {
      const { data, error } = await this.api.resolveTableByQrToken(token);
      if (error) {
        throw error;
      }

      const res = data as {
        status?: string;
        error_code?: string;
        message?: string;
        mesa?: {
          id: number;
          numero: string;
          nombre?: string | null;
          zona_nombre?: string | null;
          unida_a_mesa_id?: number | null;
          mesa_principal_id?: number | null;
          mesa_principal_numero?: string | null;
        };
      } | null;

      if (!res || res.status !== 'success' || !res.mesa) {
        this.removeStorage();
        this.activeTable.set(null);
        const code = res?.error_code || 'TABLE_NOT_FOUND';
        this.errorCode.set(code);
        this.errorMessage.set(
          this.mapQrResolveError(code, res?.message)
        );
        return null;
      }

      const ctx: QrTableSessionContext = {
        token,
        mesa_id: Number(res.mesa.id),
        numero: String(res.mesa.numero),
        nombre: String(res.mesa.nombre || `Mesa ${res.mesa.numero}`),
        zona_nombre: res.mesa.zona_nombre ? String(res.mesa.zona_nombre) : null,
        unida_a_mesa_id:
          res.mesa.unida_a_mesa_id !== undefined && res.mesa.unida_a_mesa_id !== null
            ? Number(res.mesa.unida_a_mesa_id)
            : null,
        mesa_principal_id:
          res.mesa.mesa_principal_id !== undefined && res.mesa.mesa_principal_id !== null
            ? Number(res.mesa.mesa_principal_id)
            : null,
        mesa_principal_numero: res.mesa.mesa_principal_numero
          ? String(res.mesa.mesa_principal_numero)
          : null,
        resolvedAt: Date.now(),
      };

      this.saveStorage(ctx);
      this.activeTable.set(ctx);
      return ctx;
    } catch (err: unknown) {
      this.logger.warn('Error al resolver código QR de mesa', err, 'QrTableSessionService');
      this.removeStorage();
      this.activeTable.set(null);
      this.errorCode.set('TABLE_NOT_FOUND');
      this.errorMessage.set(
        'No pudimos validar el código QR de la mesa. Igual podés pedir Para llevar o a Domicilio.'
      );
      return null;
    } finally {
      this.resolving.set(false);
    }
  }

  clearSession(): void {
    this.removeStorage();
    this.activeTable.set(null);
    this.errorCode.set(null);
    this.errorMessage.set(null);
  }

  clearError(): void {
    this.errorCode.set(null);
    this.errorMessage.set(null);
  }

  private mapQrResolveError(code: string, fallback?: string): string {
    switch (code) {
      case 'QR_ORDERS_DISABLED':
        return (
          fallback ||
          'Los pedidos por QR en mesa están pausados en este momento. Podés pedir Para llevar o a Domicilio.'
        );
      case 'QR_RATE_LIMITED':
        return 'Demasiados intentos seguidos al leer códigos QR. Esperá un minuto o pedí Para llevar / Domicilio.';
      case 'TABLE_NOT_FOUND':
      default:
        return 'Este código QR venció, fue rotado o la mesa no está disponible. Podés pedir normalmente Para llevar o a Domicilio.';
    }
  }

  private saveStorage(ctx: QrTableSessionContext): void {
    if (!isPlatformBrowser(this.platformId) || typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.setItem(QR_TABLE_SESSION_STORAGE_KEY, JSON.stringify(ctx));
    } catch {
      // Silencioso en caso de sessionStorage restringido
    }
  }

  private removeStorage(): void {
    if (!isPlatformBrowser(this.platformId) || typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.removeItem(QR_TABLE_SESSION_STORAGE_KEY);
    } catch {
      // Silencioso
    }
  }
}
