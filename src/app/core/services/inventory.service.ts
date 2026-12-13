import {
  Injectable,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { AuthService } from '@auth/data-access/auth.services';
import { InventoryApi, isMissingInventorySchemaError } from '@core/api/inventory.api';
import { LoggerService } from '@core/services/logger.service';
import { PosOfflineCacheService, isBrowserOffline } from '@core/services/pos-offline-cache.service';
import { ToastService } from '@core/services/toast.service';
import {
  CategoriaInsumo,
  CompraInsumo,
  ConteoFisico,
  Insumo,
  InsumoInput,
  InsumoMermaOption,
  ItemCompraInsumo,
  ItemConteoFisico,
  ItemRecetaInput,
  MovimientoInventario,
  Proveedor,
  ProveedorInput,
  Receta,
  Subproducto,
  SubproductoInput,
} from '@core/models/inventory.model';

const INVENTORY_SNAPSHOT_KEY = 'inventory:snapshot:v1';

interface InventorySnapshot {
  categories: CategoriaInsumo[];
  suppliers: Proveedor[];
  insumos: Insumo[];
  subproductos: Subproducto[];
  recetas: Receta[];
  compras: CompraInsumo[];
  kardex: MovimientoInventario[];
  conteos: ConteoFisico[];
  wasteInsumos: InsumoMermaOption[];
}

@Injectable({ providedIn: 'root' })
export class InventoryService {
  private readonly api = inject(InventoryApi);
  private readonly authService = inject(AuthService);
  private readonly offlineCache = inject(PosOfflineCacheService);
  private readonly logger = inject(LoggerService);
  private readonly toastService = inject(ToastService);
  private readonly platformId = inject(PLATFORM_ID);

  readonly categories = signal<CategoriaInsumo[]>([]);
  readonly suppliers = signal<Proveedor[]>([]);
  readonly insumos = signal<Insumo[]>([]);
  readonly subproductos = signal<Subproducto[]>([]);
  readonly recetas = signal<Receta[]>([]);
  readonly compras = signal<CompraInsumo[]>([]);
  readonly kardex = signal<MovimientoInventario[]>([]);
  readonly conteos = signal<ConteoFisico[]>([]);
  readonly wasteInsumos = signal<InsumoMermaOption[]>([]);

  readonly loading = signal<boolean>(false);
  readonly saving = signal<boolean>(false);
  readonly error = signal<string | null>(null);
  readonly schemaPending = signal<boolean>(false);
  readonly usingOfflineSnapshot = signal<boolean>(false);

  readonly canManageInventory = computed(() => this.authService.isAdminOrManager());

  readonly lowStockInsumos = computed(() =>
    this.insumos().filter(
      (i) => i.activo && (i.estado_stock === 'bajo_minimo' || i.estado_stock === 'agotado')
    )
  );

  readonly outOfStockCount = computed(
    () => this.insumos().filter((i) => i.activo && i.estado_stock === 'agotado').length
  );

  readonly lowStockCount = computed(
    () => this.insumos().filter((i) => i.activo && i.estado_stock === 'bajo_minimo').length
  );

  async loadDashboard(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    this.schemaPending.set(false);
    this.usingOfflineSnapshot.set(false);

    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      await this.restoreOfflineSnapshot();
      this.loading.set(false);
      return;
    }

    try {
      if (!this.canManageInventory()) {
        const wasteRes = await this.api.getInsumosParaMerma();
        if (wasteRes.error) {
          if (isMissingInventorySchemaError(wasteRes.error)) {
            this.schemaPending.set(true);
            return;
          }
          throw wasteRes.error;
        }
        const list = (wasteRes.data?.insumos ?? []) as InsumoMermaOption[];
        this.wasteInsumos.set(list);
        await this.persistOfflineSnapshot();
        return;
      }

      const [
        catsRes,
        supRes,
        insRes,
        subRes,
        recRes,
        compRes,
        karRes,
        contRes,
        wasteRes,
      ] = await Promise.all([
        this.api.getCategories(),
        this.api.getSuppliers(),
        this.api.getInsumos(),
        this.api.getSubproductos(),
        this.api.getRecetas(),
        this.api.getCompras(),
        this.api.getKardex(),
        this.api.getConteos(),
        this.api.getInsumosParaMerma(),
      ]);

      const allErrors = [
        catsRes.error,
        supRes.error,
        insRes.error,
        subRes.error,
        recRes.error,
        compRes.error,
        karRes.error,
        contRes.error,
        wasteRes.error,
      ].filter(Boolean);

      if (allErrors.some((e) => isMissingInventorySchemaError(e))) {
        this.schemaPending.set(true);
        return;
      }

      if (allErrors.length > 0) {
        throw allErrors[0];
      }

      this.categories.set((catsRes.data as CategoriaInsumo[]) ?? []);
      this.suppliers.set((supRes.data as Proveedor[]) ?? []);
      this.insumos.set(((insRes.data as any[]) ?? []).map((row) => ({
        ...row,
        categorias_insumos: Array.isArray(row.categorias_insumos)
          ? (row.categorias_insumos[0] ?? null)
          : (row.categorias_insumos ?? null),
        proveedores: Array.isArray(row.proveedores)
          ? (row.proveedores[0] ?? null)
          : (row.proveedores ?? null),
      })));
      this.subproductos.set((subRes.data as Subproducto[]) ?? []);
      this.recetas.set((recRes.data as unknown as Receta[]) ?? []);
      this.compras.set((compRes.data as unknown as CompraInsumo[]) ?? []);
      this.kardex.set((karRes.data as unknown as MovimientoInventario[]) ?? []);
      this.conteos.set((contRes.data as unknown as ConteoFisico[]) ?? []);
      this.wasteInsumos.set((wasteRes.data?.insumos as InsumoMermaOption[]) ?? []);

      await this.persistOfflineSnapshot();
    } catch (err: unknown) {
      if (isMissingInventorySchemaError(err)) {
        this.schemaPending.set(true);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Error al cargar inventario.';
      this.error.set(msg);
      this.logger.error('Error cargando módulo inventario', err, 'InventoryService');
    } finally {
      this.loading.set(false);
    }
  }

  async saveSupplier(input: ProveedorInput): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { error } = await this.api.saveSupplier(input);
      if (error) throw error;
      this.toastService.show('Proveedor guardado correctamente.', 'success');
      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el proveedor.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async saveInsumo(input: InsumoInput): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { error } = await this.api.saveInsumo(input);
      if (error) throw error;
      this.toastService.show('Insumo guardado correctamente.', 'success');
      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el insumo.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async saveSubproducto(input: SubproductoInput): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { error } = await this.api.saveSubproducto(input);
      if (error) throw error;
      this.toastService.show('Subproducto guardado correctamente.', 'success');
      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar el subproducto.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async saveReceta(
    payload: {
      producto_id?: number | null;
      variante_id?: number | null;
      modificador_id?: number | null;
      subproducto_id?: number | null;
      cantidad_rendimiento: number;
      notas_preparacion?: string | null;
      activo: boolean;
    },
    items: ItemRecetaInput[]
  ): Promise<{ success: boolean; costo_calculado?: number; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { data, error } = await this.api.saveReceta(payload, items);
      if (error) throw error;
      this.toastService.show('Receta guardada y costos recalculados.', 'success');
      await this.loadDashboard();
      return { success: true, costo_calculado: data?.costo_calculado };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo guardar la receta.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async createAndConfirmCompra(
    header: {
      proveedor_id: number;
      folio_factura?: string | null;
      impuestos?: number;
      notas?: string | null;
    },
    items: ItemCompraInsumo[],
    confirmImmediately = true
  ): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { data: created, error } = await this.api.createDraftCompra(header, items);
      if (error || !created?.id) throw error ?? new Error('No se pudo crear la compra.');

      if (confirmImmediately) {
        const confirmRes = await this.api.confirmCompra(created.id);
        if (confirmRes.error) throw confirmRes.error;
        this.toastService.show('Compra confirmada y CPP actualizado.', 'success');
      } else {
        this.toastService.show('Borrador de compra guardado.', 'info');
      }

      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo registrar la compra.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async confirmCompra(compraId: number): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { error } = await this.api.confirmCompra(compraId);
      if (error) throw error;
      this.toastService.show('Compra confirmada y recálculo aplicado.', 'success');
      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo confirmar la compra.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async registerWaste(
    insumoId: number,
    cantidad: number,
    motivo: string
  ): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { error } = await this.api.registerKitchenWaste(insumoId, cantidad, motivo);
      if (error) throw error;
      this.toastService.show('Merma registrada en Kardex.', 'success');
      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo registrar la merma.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  async createAndCloseConteo(
    notas: string | null,
    items: ItemConteoFisico[]
  ): Promise<{ success: boolean; error?: string }> {
    const offlineErr = this.ensureOnlineWriteAllowed();
    if (offlineErr) return offlineErr;

    this.saving.set(true);
    try {
      const { data: created, error } = await this.api.createOpenConteo(notas, items);
      if (error || !created?.id) throw error ?? new Error('No se pudo crear el conteo.');

      const closeRes = await this.api.closeConteo(created.id);
      if (closeRes.error) throw closeRes.error;

      this.toastService.show('Conteo físico cerrado y ajustes aplicados.', 'success');
      await this.loadDashboard();
      return { success: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo cerrar el conteo físico.';
      return { success: false, error: msg };
    } finally {
      this.saving.set(false);
    }
  }

  private ensureOnlineWriteAllowed(): { success: false; error: string } | null {
    if (isPlatformBrowser(this.platformId) && isBrowserOffline()) {
      return {
        success: false,
        error: 'Sin conexión: el inventario está en modo solo lectura offline.',
      };
    }
    return null;
  }

  private async persistOfflineSnapshot(): Promise<void> {
    const snap: InventorySnapshot = {
      categories: this.categories(),
      suppliers: this.suppliers(),
      insumos: this.insumos(),
      subproductos: this.subproductos(),
      recetas: this.recetas(),
      compras: this.compras(),
      kardex: this.kardex(),
      conteos: this.conteos(),
      wasteInsumos: this.wasteInsumos(),
    };
    await this.offlineCache.saveSnapshot(INVENTORY_SNAPSHOT_KEY, snap);
  }

  private async restoreOfflineSnapshot(): Promise<void> {
    const snapEntry = await this.offlineCache.getSnapshot<InventorySnapshot>(INVENTORY_SNAPSHOT_KEY);
    if (!snapEntry?.data) {
      this.error.set('Sin conexión a internet y sin snapshot local de inventario.');
      return;
    }

    const d = snapEntry.data;
    this.categories.set(d.categories ?? []);
    this.suppliers.set(d.suppliers ?? []);
    this.insumos.set(d.insumos ?? []);
    this.subproductos.set(d.subproductos ?? []);
    this.recetas.set(d.recetas ?? []);
    this.compras.set(d.compras ?? []);
    this.kardex.set(d.kardex ?? []);
    this.conteos.set(d.conteos ?? []);
    this.wasteInsumos.set(d.wasteInsumos ?? []);
    this.usingOfflineSnapshot.set(true);
  }
}
