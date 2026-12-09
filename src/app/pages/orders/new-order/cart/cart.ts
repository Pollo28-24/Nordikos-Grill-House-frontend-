import { Component, ChangeDetectionStrategy, inject, signal, computed } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { OrdersService } from '../../../../core/services/orders.service';
import { ProductsService } from '../../../../core/services/products.service';
import { OrderCreateDto, PaymentMethod, ServiceType, Client } from '../../../../core/models/order.model';
import { ToastService } from '../../../../core/services/toast.service';
import { LoggerService } from '../../../../core/services/logger.service';
import { translateOrderCreateError } from '../../../../core/utils/order-error.utils';

@Component({
  selector: 'app-new-order-cart',
  standalone: true,
  imports: [DecimalPipe, ReactiveFormsModule, LucideAngularModule],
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
  private router = inject(Router);
  private logger = inject(LoggerService);

  cart = this.ordersService.cart;
  creating = this.ordersService.creating;
  editingOrderId = this.ordersService.editingOrderId;
  isEditingOrder = computed(() => this.ordersService.editingOrderId() !== null);

  propina = signal(0);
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
    numero_mesa: this.fb.control<string>(''),
    direccion_entrega: this.fb.control<string>(''),
    referencias: this.fb.control<string>(''),
  });

  selectedServiceTypeId = toSignal(this.form.controls.tipo_servicio_id.valueChanges, {
    initialValue: this.form.controls.tipo_servicio_id.value,
  });

  constructor() {
    this.loadCatalogs().then(() => {
      this.loadExistingOrderData();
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
          numero_mesa: order.numero_mesa || '',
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
    const numeroMesa = tipoServicioId === 1 ? (this.form.value.numero_mesa?.trim() || null) : null;
    const direccionEntrega = tipoServicioId === 3 ? (this.form.value.direccion_entrega?.trim() || null) : null;
    const referencias = tipoServicioId === 3 ? (this.form.value.referencias?.trim() || null) : null;

    const dto: OrderCreateDto = {
      cliente_id: this.form.value.cliente_id || null,
      metodo_pago_id: Number(this.form.value.metodo_pago_id || 1),
      tipo_servicio_id: tipoServicioId,
      turno_id: null,
      propina: 0,
      nota_general: this.form.value.nota_general || null,
      numero_mesa: numeroMesa,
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
