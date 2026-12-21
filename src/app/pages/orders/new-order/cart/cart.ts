import { Component, ChangeDetectionStrategy, inject, signal, computed, effect } from '@angular/core';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { OrdersService } from '../../../../core/services/orders.service';
import { ProductsService } from '../../../../core/services/products.service';
import { TablesService } from '../../../../core/services/tables.service';
import { OrderCreateDto, PaymentMethod, ServiceType, Client } from '../../../../core/models/order.model';
import { ToastService } from '../../../../core/services/toast.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { translateOrderCreateError } from '../../../../core/utils/order-error.utils';

@Component({
  selector: 'app-new-order-cart',
  standalone: true,
  imports: [DecimalPipe, ReactiveFormsModule, RouterLink, LucideAngularModule],
  templateUrl: './cart.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex-1 flex flex-col h-full min-h-0 overflow-hidden'
  }
})
export class NewOrderCart {

  public ordersService = inject(OrdersService);
  private fb = inject(FormBuilder);
  private toastService = inject(ToastService);
  private productsService = inject(ProductsService);
  private tablesService = inject(TablesService, { optional: true });
  private route = inject(ActivatedRoute, { optional: true });
  private router = inject(Router);
  private logger = inject(LoggerService);

  private prefilledMesaIdFromQuery = signal<number | null>(null);
  private prefilledComensalesFromQuery = signal<number | null>(null);

  selectableTables = computed(() => {
    const tables = this.tablesService?.tablesWithOrders() ?? [];
    return tables.filter((m) => m.activa && m.estado !== 'fuera_servicio');
  });

  tablesGroupedByZone = computed(() => {
    const groups = new Map<string, ReturnType<typeof this.selectableTables>>();
    for (const mesa of this.selectableTables()) {
      const zoneLabel = mesa.zona_nombre || 'Salón';
      const bucket = groups.get(zoneLabel) ?? [];
      bucket.push(mesa);
      groups.set(zoneLabel, bucket);
    }
    return Array.from(groups.entries()).map(([zonaNombre, mesas]) => ({ zonaNombre, mesas }));
  });

  cart = this.ordersService.cart;
  creating = this.ordersService.creating;
  editingOrderId = this.ordersService.editingOrderId;
  isEditingOrder = computed(() => this.ordersService.editingOrderId() !== null);

  propina = signal(0);
  activePanel = signal<'client' | 'note' | 'payment' | 'tip' | null>(null);
  expandedNoteTempId = signal<string | null>(null);
  submitFeedback = signal<{ type: 'error' | 'warning'; message: string } | null>(null);

  cartTotalUnits = computed(() =>
    this.cart().reduce((acc: number, item: any) => acc + (Number(item.cantidad) || 0), 0)
  );

  subtotal = computed(() => {
    const prods = this.productsService.products();
    return this.cart().reduce((acc: number, item: any) => {
      const unit = this.getUnitPrice(item, prods);
      const qty = Number(item.cantidad ?? 0);
      return acc + unit * qty;
    }, 0);
  });

  total = computed(() => {
    return this.subtotal() + this.propina();
  });

  paymentMethods = signal<PaymentMethod[]>([]);
  serviceTypes = signal<ServiceType[]>([]);
  clients = signal<Client[]>([]);

  form = this.fb.nonNullable.group({
    cliente_id: this.fb.control<number | null>(null),
    metodo_pago_id: this.fb.control<number | null>(null, { validators: [Validators.required] }),
    tipo_servicio_id: this.fb.control<number | null>(null, { validators: [Validators.required] }),
    propina: this.fb.control<number>(0, { validators: [Validators.min(0)] }),
    nota_general: this.fb.control<string>(''),
    mesa_id: this.fb.control<number | null>(null),
    numero_mesa: this.fb.control<string>(''),
    numero_comensales: this.fb.control<number | null>(null, {
      validators: [Validators.min(1), Validators.max(50)],
    }),
    direccion_entrega: this.fb.control<string>(''),
    referencias: this.fb.control<string>(''),
  });

  selectedServiceTypeId = toSignal(this.form.controls.tipo_servicio_id.valueChanges, {
    initialValue: this.form.controls.tipo_servicio_id.value,
  });

  selectedMesaId = toSignal(this.form.controls.mesa_id.valueChanges, {
    initialValue: this.form.controls.mesa_id.value,
  });

  selectedPaymentId = toSignal(this.form.controls.metodo_pago_id.valueChanges, {
    initialValue: this.form.controls.metodo_pago_id.value,
  });

  selectedClientId = toSignal(this.form.controls.cliente_id.valueChanges, {
    initialValue: this.form.controls.cliente_id.value,
  });

  notaGeneralValue = toSignal(this.form.controls.nota_general.valueChanges, {
    initialValue: this.form.controls.nota_general.value,
  });

  selectedPaymentName = computed(() => {
    const id = this.selectedPaymentId();
    return this.paymentMethods().find((m) => Number(m.id) === Number(id))?.nombre || 'Efectivo';
  });

  selectedClientName = computed(() => {
    const id = this.selectedClientId();
    if (!id) return null;
    return this.clients().find((c) => Number(c.id) === Number(id))?.nombre || null;
  });

  selectServiceType(id: number): void {
    this.form.patchValue({ tipo_servicio_id: id });
  }

  togglePanel(panel: 'client' | 'note' | 'payment' | 'tip'): void {
    this.activePanel.update((curr) => (curr === panel ? null : panel));
  }

  toggleItemNote(tempId: string): void {
    this.expandedNoteTempId.update((curr) => (curr === tempId ? null : tempId));
  }

  selectPaymentMethod(id: number): void {
    this.form.patchValue({ metodo_pago_id: id });
  }

  serviceTypeIcon(name: string): string {
    const lower = (name || '').toLowerCase();
    if (lower.includes('mesa') || lower.includes('comedor') || lower.includes('salon') || lower.includes('salón')) {
      return 'armchair';
    }
    if (lower.includes('delivery') || lower.includes('domicilio') || lower.includes('envio') || lower.includes('envío')) {
      return 'bike';
    }
    return 'shopping-bag';
  }

  setTipPercent(pct: number): void {
    if (pct <= 0) {
      this.propina.set(0);
      this.form.patchValue({ propina: 0 });
      return;
    }
    const val = Math.round(this.subtotal() * pct) / 100;
    this.propina.set(val);
    this.form.patchValue({ propina: val });
  }

  constructor() {
    this.observeRouteTablePrefill();

    effect(() => {
      const pendingMesaId = this.prefilledMesaIdFromQuery();
      const tables = this.selectableTables();
      if (pendingMesaId !== null && tables.length > 0 && !this.ordersService.editingOrderId()) {
        const match = tables.find((t) => t.id === pendingMesaId);
        if (match && this.form.value.mesa_id === match.id && !this.form.value.numero_mesa) {
          this.form.patchValue({ numero_mesa: match.numero }, { emitEvent: false });
        }
      }
    });

    if (this.tablesService && this.tablesService.tables().length === 0) {
      void this.tablesService.loadBoard();
    }

    this.loadCatalogs().then(() => {
      this.loadExistingOrderData();
    });
  }

  private observeRouteTablePrefill(): void {
    const applyParams = (params: ParamMap | null | undefined) => {
      if (!params) return;
      const rawMesa = params.get('mesaId');
      const rawComensales = params.get('comensales');
      if (rawMesa && /^\d+$/.test(rawMesa)) {
        const mesaId = Number(rawMesa);
        if (mesaId > 0) {
          this.prefilledMesaIdFromQuery.set(mesaId);
        }
      }
      if (rawComensales && /^\d+$/.test(rawComensales)) {
        const c = Number(rawComensales);
        if (c >= 1 && c <= 50) {
          this.prefilledComensalesFromQuery.set(c);
        }
      }
      if (!this.ordersService.editingOrderId()) {
        this.applyPrefilledMesaToForm();
      }
    };

    applyParams(this.route?.snapshot?.queryParamMap ?? this.route?.parent?.snapshot?.queryParamMap);
    this.route?.queryParamMap?.pipe(takeUntilDestroyed()).subscribe(applyParams);
    this.route?.parent?.queryParamMap?.pipe(takeUntilDestroyed()).subscribe(applyParams);
  }

  private applyPrefilledMesaToForm(): void {
    const mesaId = this.prefilledMesaIdFromQuery();
    if (mesaId === null) return;
    const comedorType =
      this.serviceTypes().find((s) => s.nombre?.toLowerCase().includes('mesa') || s.id === 1) ??
      this.serviceTypes()[0];
    const matched = this.selectableTables().find((m) => m.id === mesaId);

    this.form.patchValue({
      tipo_servicio_id: comedorType?.id ?? 1,
      mesa_id: mesaId,
      numero_mesa: matched?.numero ?? this.form.value.numero_mesa ?? '',
      numero_comensales: this.prefilledComensalesFromQuery() ?? this.form.value.numero_comensales ?? null,
    });
  }

  onMesaSelectionChange(rawValue: string): void {
    if (!rawValue) {
      this.form.patchValue({ mesa_id: null, numero_mesa: '' });
      return;
    }
    const mesaId = Number(rawValue);
    if (!Number.isFinite(mesaId) || mesaId <= 0) {
      this.form.patchValue({ mesa_id: null, numero_mesa: '' });
      return;
    }
    const matched = this.selectableTables().find((m) => m.id === mesaId);
    this.form.patchValue({
      mesa_id: mesaId,
      numero_mesa: matched?.numero ?? '',
    });
  }

  async loadExistingOrderData() {
    const orderId = this.ordersService.editingOrderId();
    if (!orderId) return;

    try {
      const { order, orderError } = await this.ordersService.getOrderById(orderId);

      if (orderError) throw orderError;
      if (order) {
        this.form.patchValue({
          cliente_id: order.cliente_id,
          metodo_pago_id: order.metodo_pago_id,
          tipo_servicio_id: order.tipo_servicio_id,
          propina: order.propina || 0,
          nota_general: order.nota_general || '',
          mesa_id: order.mesa_id ?? null,
          numero_mesa: order.numero_mesa || '',
          numero_comensales: order.numero_comensales ?? null,
          direccion_entrega: order.direccion_entrega || '',
          referencias: order.referencias || '',
        });
        this.propina.set(order.propina || 0);
      }
    } catch (e) {
      this.logger.error('Error loading existing order data', e, 'NewOrderCart');
    }
  }

  updateTip(event: Event) {
    const value = Number((event.target as HTMLInputElement)?.value ?? 0);
    const sanitized = Number.isFinite(value) && value > 0 ? value : 0;
    this.propina.set(sanitized);
    this.form.patchValue({ propina: sanitized });
  }

  clearCart() {
    this.submitFeedback.set(null);
    this.ordersService.clearCart();
  }

  dismissFeedback() {
    this.submitFeedback.set(null);
  }

  async loadCatalogs() {
    try {
      const [
        { data: pagos },
        { data: servicios },
        { data: clientes },
      ] = await Promise.all([
        this.ordersService.getPaymentMethods(),
        this.ordersService.getServiceTypes(),
        this.ordersService.getClients(),
      ]);

      const pagosList = (pagos as PaymentMethod[]) ?? [];
      const serviciosList = (servicios as ServiceType[]) ?? [];
      const clientesList = (clientes as Client[]) ?? [];

      this.paymentMethods.set(pagosList);
      this.serviceTypes.set(serviciosList);
      this.clients.set(clientesList);

      // Por defecto asignar método de pago en Efectivo (id 1 o el primero disponible)
      const cashMethod = pagosList.find((p) => p.nombre?.toLowerCase().includes('efectivo')) || pagosList[0];

      this.form.patchValue({
        metodo_pago_id: cashMethod?.id ?? 1,
        tipo_servicio_id: serviciosList[0]?.id ?? null,
      });

      if (!this.ordersService.editingOrderId()) {
        this.applyPrefilledMesaToForm();
      }

    } catch {
      this.toastService.show('Error al cargar catálogos', 'error');
    }
  }

  increment(item: any) {
    this.ordersService.increment(item);
  }

  decrement(item: any) {
    this.ordersService.decrement(item);
  }

  remove(item: any) {
    this.ordersService.remove(item);
  }

  updateItemNote(item: any, event: Event) {
    const note = (event.target as HTMLTextAreaElement).value;
    item.nota = note;
    this.ordersService.cart.set([...this.cart()]);
  }

  getUnitPrice(item: any, prods: any[]): number {
    const varId = item?.variante_id;
    const prodId = item?.producto_id;
    let basePrice = 0;

    if (varId != null) {
      for (const p of prods) {
        const v = (p?.variants ?? []).find((vv: any) => String(vv.id) === String(varId));
        if (v) {
          basePrice = Number(v.precio ?? 0) - Number(v.descuento ?? 0);
          break;
        }
      }
    } else if (prodId != null) {
      const p = prods.find(pp => String(pp.id) === String(prodId));
      if (p) basePrice = Number(p.precio ?? 0) - Number(p.descuento ?? 0);
    }

    const modsPrice = (item.modificadores || []).reduce((acc: number, m: any) => {
      return acc + (Number(m.precio_unitario || 0) * Number(m.cantidad || 1));
    }, 0);

    return basePrice + modsPrice;
  }

  unitPrice(item: any): number {
    return this.getUnitPrice(item, this.productsService.products());
  }

  getOriginalUnitPrice(item: any, prods: any[]): number {
    const varId = item?.variante_id;
    const prodId = item?.producto_id;
    let basePrice = 0;

    if (varId != null) {
      for (const p of prods) {
        const v = (p?.variants ?? []).find((vv: any) => String(vv.id) === String(varId));
        if (v) {
          basePrice = Number(v.precio ?? 0);
          break;
        }
      }
    } else if (prodId != null) {
      const p = prods.find(pp => String(pp.id) === String(prodId));
      if (p) basePrice = Number(p.precio ?? 0);
    }

    const modsPrice = (item.modificadores || []).reduce((acc: number, m: any) => {
      return acc + (Number(m.precio_unitario || 0) * Number(m.cantidad || 1));
    }, 0);

    return basePrice + modsPrice;
  }

  originalLineTotal(item: any): number {
    const unit = this.getOriginalUnitPrice(item, this.productsService.products());
    const qty = Number(item.cantidad ?? 0);
    return unit * qty;
  }

  lineTotal(item: any): number {
    const unit = this.unitPrice(item);
    const qty = Number(item.cantidad ?? 0);
    return unit * qty;
  }

  async submit() {
    await this.processSubmit(false);
  }

  async submitAndCharge() {
    await this.processSubmit(true);
  }

  private async processSubmit(openPaymentAfterCreate: boolean) {
    this.submitFeedback.set(null);

    if (this.form.invalid || this.cart().length === 0) {
      this.toastService.show('Formulario inválido o carrito vacío', 'error');
      return;
    }

    if (this.isEditingOrder()) {
      await this.updateExistingOrder(openPaymentAfterCreate);
    } else {
      await this.createNewOrder(openPaymentAfterCreate);
    }
  }

  async createNewOrder(openPaymentAfterCreate = false) {
    const tipoServicioId = Number(this.form.value.tipo_servicio_id);
    const rawMesaId = this.form.value.mesa_id;
    const mesaId =
      tipoServicioId === 1 && rawMesaId !== null && rawMesaId !== undefined && Number(rawMesaId) > 0
        ? Number(rawMesaId)
        : null;
    const matchedMesa = mesaId !== null ? this.selectableTables().find((m) => m.id === mesaId) : null;
    const numeroMesa =
      tipoServicioId === 1
        ? (matchedMesa?.numero || this.form.value.numero_mesa?.trim() || null)
        : null;
    const rawComensales = this.form.value.numero_comensales;
    const numeroComensales =
      tipoServicioId === 1 && rawComensales !== null && rawComensales !== undefined && Number(rawComensales) > 0
        ? Number(rawComensales)
        : null;
    const direccionEntrega = tipoServicioId === 3 ? (this.form.value.direccion_entrega?.trim() || null) : null;
    const referencias = tipoServicioId === 3 ? (this.form.value.referencias?.trim() || null) : null;

    const dto: OrderCreateDto = {
      cliente_id: this.form.value.cliente_id || null,
      metodo_pago_id: Number(this.form.value.metodo_pago_id || 1),
      tipo_servicio_id: tipoServicioId,
      turno_id: null,
      propina: this.propina(),
      nota_general: this.form.value.nota_general || null,
      mesa_id: mesaId,
      numero_mesa: numeroMesa,
      numero_comensales: numeroComensales,
      direccion_entrega: direccionEntrega,
      referencias,
      items: this.cart(),
      client_request_id: crypto.randomUUID(),
    };

    const res = await this.ordersService.createOrder(dto);
    if (res.status === 'success' || res.status === 'conflict') {
      this.submitFeedback.set(null);
      this.toastService.show(
        res.status === 'conflict' ? `Orden #${res.order_id} ya existe` : `Orden #${res.order_id} creada`,
        'success'
      );
      this.finalizeSubmit(
        `/orders/${res.order_id}`,
        openPaymentAfterCreate ? { openPayment: '1' } : undefined
      );
      return;
    }

    if (res.status === 'queued') {
      const queuedMsg = 'Orden guardada sin conexión, pendiente de envío. Se sincronizará automáticamente al recuperar la conexión.';
      this.toastService.show(queuedMsg, 'warning', 6000);
      this.ordersService.clearCart();
      this.ordersService.editingOrderId.set(null);
      this.propina.set(0);
      this.submitFeedback.set({ type: 'warning', message: queuedMsg });
      return;
    }

    if (res.status === 'validation_error') {
      const errorMsg = translateOrderCreateError(res.error_code, res.message);
      this.submitFeedback.set({ type: 'error', message: errorMsg });
      this.toastService.show(errorMsg, 'error', 6000);
      return;
    }

    const fallbackMsg = 'No se pudo crear la orden. Intenta nuevamente.';
    this.submitFeedback.set({ type: 'error', message: fallbackMsg });
    this.toastService.show(fallbackMsg, 'error');
  }

  async updateExistingOrder(openPaymentAfterSave = false) {
    const orderId = Number(this.ordersService.editingOrderId());
    this.ordersService.creating.set(true);
    
    try {
      const itemsToSave = this.cart().map(item => ({
        ...item,
        precio_unitario: this.unitPrice(item),
        total: this.lineTotal(item)
      }));

      await this.ordersService.addItemsToOrder(
        orderId, 
        itemsToSave, 
        this.form.value.nota_general ?? null, 
        this.propina()
      );

      this.toastService.show('Orden actualizada correctamente', 'success');
      this.finalizeSubmit(
        openPaymentAfterSave ? `/orders/${this.editingOrderId()}` : undefined,
        openPaymentAfterSave ? { openPayment: '1' } : undefined
      );
    } catch (e: unknown) {
      this.logger.error('Error updating order', e, 'NewOrderCart');
      const message =
        e instanceof Error && e.message.trim()
          ? e.message
          : 'Error al actualizar la orden';
      this.submitFeedback.set({ type: 'error', message });
      this.toastService.show(message, 'error', 6000);
    } finally {
      this.ordersService.creating.set(false);
    }
  }

  finalizeSubmit(target?: string, queryParams?: Record<string, string>) {
    this.ordersService.clearCart();
    this.ordersService.editingOrderId.set(null);
    this.propina.set(0);
    if (target) {
      if (queryParams) {
        this.router.navigate([target], { queryParams });
      } else {
        this.router.navigate([target]);
      }
    } else {
      this.router.navigate(['/orders/by-service']);
    }
  }

}
