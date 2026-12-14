import { Component, ChangeDetectionStrategy, inject, signal, computed, effect, input, output, OnInit, PLATFORM_ID, DestroyRef } from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { OrdersRequestsApi } from '@core/api/orders-requests.api';
import { ToastService } from '@core/services/toast.service';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { CartItem } from '@core/services/public-cart.service';
import { OrderRequestLocation, CheckoutDraft, ClientSubmittedOrder, CustomerProfile } from '@core/models/order.model';
import { getGoogleMapsUrl } from '@core/utils/order-location.utils';
import { ClientOrdersService } from '@core/services/client-orders.service';
import { OverlayLockService } from '@core/services/overlay-lock.service';
import { AuthService } from '@auth/data-access/auth.services';
import { CustomerAccountService } from '@core/services/customer-account.service';
import { QrTableSessionService } from '@core/services/qr-table-session.service';
import { GrowthService } from '@core/services/growth.service';
import {
  computeCheckoutFinalTotal,
  type CouponValidationResult,
  type CustomerAddress,
  type DeliveryQuote,
} from '@core/models/growth.model';

export function mexicanPhoneValidator(control: AbstractControl): ValidationErrors | null {
  if (!control.value) return null;
  const digits = String(control.value).replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return { invalidPhone: true };
  }
  return null;
}

import { CheckoutHeaderComponent } from './components/checkout-header/checkout-header';
import { CheckoutSummaryAccordionComponent } from './components/checkout-summary-accordion/checkout-summary-accordion';
import { CheckoutServiceStepComponent } from './components/checkout-service-step/checkout-service-step';
import { CheckoutDataStepComponent } from './components/checkout-data-step/checkout-data-step';
import { CheckoutPaymentStepComponent } from './components/checkout-payment-step/checkout-payment-step';
import { CheckoutSuccessStepComponent } from './components/checkout-success-step/checkout-success-step';

export type CheckoutStep = 'service' | 'data' | 'payment' | 'success';
export type ServiceCode = 'mesa' | 'llevar' | 'delivery';

@Component({
  selector: 'app-public-checkout',
  standalone: true,
  imports: [
    CommonModule, 
    ReactiveFormsModule, 
    LucideAngularModule, 
    CurrencyMxnPipe,
    CheckoutHeaderComponent,
    CheckoutSummaryAccordionComponent,
    CheckoutServiceStepComponent,
    CheckoutDataStepComponent,
    CheckoutPaymentStepComponent,
    CheckoutSuccessStepComponent
  ],
  templateUrl: './public-checkout.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublicCheckout implements OnInit {
  private fb = inject(FormBuilder);
  private requestsService = inject(OrdersRequestsService);
  private requestsApi = inject(OrdersRequestsApi);
  private toastService = inject(ToastService);
  private platformId = inject(PLATFORM_ID);
  readonly clientOrdersService = inject(ClientOrdersService);
  private readonly authService = inject(AuthService);
  private readonly customerAccountService = inject(CustomerAccountService);
  readonly qrSession = inject(QrTableSessionService);
  readonly growth = inject(GrowthService);
  private overlayLock = inject(OverlayLockService);
  private destroyRef = inject(DestroyRef);
  private isLockedBySelf = false;
  private lastPrefilledUserId: string | null = null;

  readonly isCustomer = this.authService.isCustomer;
  readonly activeQrTable = this.qrSession.activeTable;
  readonly isQrLocked = computed(() => Boolean(this.activeQrTable()));
  readonly displayedOrdersCount = computed(() =>
    this.authService.isCustomer()
      ? this.customerAccountService.ordersCount()
      : this.clientOrdersService.ordersCount()
  );

  private readonly DRAFT_STORAGE_KEY = 'nordikos_checkout_draft';

  // Inputs & Outputs
  isOpen = input<boolean>(false);
  items = input<CartItem[]>([]);
  total = input<number>(0);

  close = output<void>();
  orderSubmitted = output<{ request_code: string }>();
  openOrdersHistory = output<void>();

  // State Signals
  step = signal<CheckoutStep>('service');
  serviceTypes = signal<{ id: number; nombre: string }[]>([]);
  selectedServiceId = signal<number | null>(null);
  currentSubmittedOrder = signal<ClientSubmittedOrder | null>(null);
  
  // Geolocation state
  geoStatus = signal<'idle' | 'requesting' | 'success' | 'denied' | 'error'>('idle');
  capturedLocation = signal<OrderRequestLocation | null>(null);
  manualAddressMode = signal<boolean>(false);
  deliveryQuote = signal<DeliveryQuote | null>(null);
  appliedCoupon = signal<CouponValidationResult | null>(null);
  couponBusy = signal<boolean>(false);

  readonly shippingFee = computed<number>(() => {
    if (this.serviceCode() !== 'delivery') return 0;
    const q = this.deliveryQuote();
    return q?.status === 'success' ? Number(q.costo_envio_final ?? 0) : 0;
  });

  readonly checkoutPricing = computed(() =>
    computeCheckoutFinalTotal({
      subtotal: this.total(),
      shippingFee: this.shippingFee(),
      coupon: this.appliedCoupon(),
    })
  );

  // Submission & Confirmation
  isSubmitting = signal<boolean>(false);
  successRequestCode = signal<string>('');
  submittedTotal = signal<number>(0);
  showOrderSummary = signal<boolean>(false);

  // Selected Service Type derived
  selectedService = computed(() => {
    const id = this.selectedServiceId();
    if (!id) return null;
    return this.serviceTypes().find(t => t.id === id) || null;
  });

  serviceCode = computed<ServiceCode>(() => {
    const s = this.selectedService();
    if (!s) return 'mesa';
    const name = s.nombre.toLowerCase();
    if (name.includes('mesa') || name.includes('comedor')) return 'mesa';
    if (name.includes('domicilio') || name.includes('delivery')) return 'delivery';
    return 'llevar';
  });

  // Single Reactive Form
  checkoutForm = this.fb.nonNullable.group({
    nombre: [''],
    telefono: [''],
    email: [''],
    tipo_servicio_id: [null as number | null, Validators.required],
    numero_mesa: [''],
    direccion: [''],
    referencias: [''],
    nota_general: [''],
    metodo_pago: ['efectivo'], // Extensible para stripe / mercadopago
  });

  constructor() {
    // Escucha cambios del formulario para actualizar automáticamente el borrador en LocalStorage
    if (isPlatformBrowser(this.platformId)) {
      this.checkoutForm.valueChanges.subscribe(() => {
        this.saveDraft();
      });
    }

    // Control reactivo del bloqueo de scroll
    effect(() => {
      const open = this.isOpen();
      if (open && !this.isLockedBySelf) {
        this.overlayLock.lock();
        this.isLockedBySelf = true;
      } else if (!open && this.isLockedBySelf) {
        this.overlayLock.unlock();
        this.isLockedBySelf = false;
      }
    });

    // Prefill multi-dispositivo automático para cliente autenticado (NUNCA recicla GPS viejo)
    effect(() => {
      const isCust = this.authService.isCustomer();
      const uid = this.authService.user()?.id ?? null;
      const custProf = this.customerAccountService.customerProfile();
      const authProf = this.authService.profile();

      if (!isCust || !uid) {
        this.lastPrefilledUserId = null;
        return;
      }

      if (custProf || authProf) {
        const shouldOverride = this.lastPrefilledUserId !== uid;
        this.applyAuthenticatedCustomerPrefill(shouldOverride);
        if (custProf) {
          this.lastPrefilledUserId = uid;
          void this.growth.loadCustomerGrowthData(custProf.id);
        }
      }
    });

    // Prioridad D5: si hay mesa QR activa en sesión, forzar En mesa sobre cualquier draft previo
    effect(() => {
      const qr = this.activeQrTable();
      const types = this.serviceTypes();
      if (qr && types.length > 0) {
        this.applyQrLockIfActive();
      }
    });

    this.destroyRef.onDestroy(() => {
      if (this.isLockedBySelf) {
        this.overlayLock.unlock();
        this.isLockedBySelf = false;
      }
    });
  }

  ngOnInit() {
    this.loadServiceTypes();
  }

  async loadServiceTypes() {
    try {
      const { data, error } = await this.requestsApi.getServiceTypes();
      if (!error && data) {
        this.serviceTypes.set(data);
        // Si hay borrador guardado en localStorage, lo cargamos
        this.loadDraft();
      }
    } catch {
      this.toastService.show('Error al cargar tipos de servicio', 'error');
    }
  }

  private loadDraft() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = localStorage.getItem(this.DRAFT_STORAGE_KEY);
      if (!saved) {
        // Pre-seleccionamos el primer servicio por defecto
        const first = this.serviceTypes()[0];
        if (first) {
          this.selectedServiceId.set(first.id);
          this.checkoutForm.patchValue({ tipo_servicio_id: first.id }, { emitEvent: false });
          this.applyValidators(this.serviceCode());
        }

        // Si no hay borrador activo, precargamos el perfil guardado del cliente (SIN GPS viejo)
        if (this.authService.isCustomer()) {
          this.applyAuthenticatedCustomerPrefill(true);
        } else {
          const profile = this.clientOrdersService.getCustomerProfile();
          if (profile) {
            this.checkoutForm.patchValue({
              nombre: profile.nombre || '',
              telefono: profile.telefono || '',
              email: profile.email || '',
              direccion: profile.direccion || '',
              referencias: profile.referencias || '',
            }, { emitEvent: false });
          }
        }
        this.geoStatus.set('idle');
        this.capturedLocation.set(null);
        return;
      }

      const draft: CheckoutDraft = JSON.parse(saved);
      this.checkoutForm.patchValue({
        nombre: draft.nombre || '',
        telefono: draft.telefono || '',
        email: draft.email || '',
        tipo_servicio_id: draft.tipo_servicio_id || this.serviceTypes()[0]?.id || null,
        numero_mesa: draft.numero_mesa || '',
        direccion: draft.direccion || '',
        referencias: draft.referencias || '',
        nota_general: draft.nota_general || '',
      }, { emitEvent: false });

      if (draft.tipo_servicio_id) {
        this.selectedServiceId.set(draft.tipo_servicio_id);
      }
      // Política de frescura GPS: nunca reciclar ubicación guardada al reabrir checkout
      this.geoStatus.set('idle');
      this.capturedLocation.set(null);
      if (draft.manualAddressMode !== undefined) {
        this.manualAddressMode.set(draft.manualAddressMode);
      }

      if (this.authService.isCustomer()) {
        this.applyAuthenticatedCustomerPrefill(false);
      }

      if (this.activeQrTable()) {
        this.applyQrLockIfActive();
      } else {
        this.applyValidators(this.serviceCode());
      }
    } catch (e) {
      console.warn('No se pudo cargar el borrador del checkout:', e);
    }
  }

  private saveDraft() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const val = this.checkoutForm.getRawValue();
      const draft: CheckoutDraft = {
        nombre: val.nombre,
        telefono: val.telefono,
        email: val.email,
        tipo_servicio_id: this.selectedServiceId(),
        numero_mesa: val.numero_mesa,
        direccion: val.direccion,
        referencias: val.referencias,
        nota_general: val.nota_general,
        location: null,
        manualAddressMode: this.manualAddressMode(),
      };
      localStorage.setItem(this.DRAFT_STORAGE_KEY, JSON.stringify(draft));

      // Persistir perfil del invitado solo cuando NO hay sesión autenticada (y sin GPS)
      if (!this.authService.isCustomer() && (val.nombre.trim() || val.telefono.trim() || val.direccion.trim())) {
        this.clientOrdersService.saveCustomerProfile({
          nombre: val.nombre.trim(),
          telefono: val.telefono.trim(),
          email: val.email.trim(),
          direccion: val.direccion.trim(),
          referencias: val.referencias.trim(),
        });
      }
    } catch (e) {
      console.warn('Error guardando borrador del checkout:', e);
    }
  }

  private clearDraft() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.removeItem(this.DRAFT_STORAGE_KEY);
    } catch {}
  }

  // --- Selección de Servicio y Configuración de Validadores Dinámicos ---
  selectService(service: { id: number; nombre: string }) {
    if (this.isQrLocked() && !this.isMesaServiceName(service.nombre)) {
      this.toastService.show(
        'Para cambiar de servicio primero libera el modo QR de tu mesa.',
        'warning'
      );
      return;
    }
    this.selectedServiceId.set(service.id);
    this.checkoutForm.patchValue({ tipo_servicio_id: service.id });
    this.applyValidators(this.serviceCode());
    if (this.serviceCode() === 'delivery' && this.geoStatus() !== 'success') {
      this.capturedLocation.set(null);
    }
    this.saveDraft();
    // Avanzar al paso de datos
    this.step.set('data');
  }

  exitQrMode() {
    this.qrSession.clearSession();
    const nonMesa = this.serviceTypes().find((s) => !this.isMesaServiceName(s.nombre));
    const fallback = nonMesa ?? this.serviceTypes()[0] ?? null;
    this.selectedServiceId.set(fallback?.id ?? null);
    this.checkoutForm.patchValue(
      {
        tipo_servicio_id: fallback?.id ?? null,
        numero_mesa: '',
      },
      { emitEvent: false }
    );
    this.applyValidators(this.serviceCode());
    this.saveDraft();
    this.step.set('service');
  }

  private isMesaServiceName(name: string): boolean {
    const n = name.toLowerCase();
    return n.includes('mesa') || n.includes('comedor');
  }

  private applyQrLockIfActive(): void {
    const qr = this.activeQrTable();
    const types = this.serviceTypes();
    if (!qr || types.length === 0) return;

    const mesaService = types.find((t) => this.isMesaServiceName(t.nombre)) ?? types[0];
    this.selectedServiceId.set(mesaService.id);
    this.checkoutForm.patchValue(
      {
        tipo_servicio_id: mesaService.id,
        numero_mesa: qr.numero,
      },
      { emitEvent: false }
    );
    this.applyValidators('mesa');
    if (this.step() === 'service') {
      this.step.set('data');
    }
  }

  enableManualDeliveryMode() {
    this.manualAddressMode.set(true);
    this.saveDraft();
  }

  private applyAuthenticatedCustomerPrefill(forceOverride: boolean): void {
    const cust = this.customerAccountService.customerProfile();
    const authProf = this.authService.profile();
    const nome = cust?.nombre || authProf?.nombre_completo || '';
    const tel = cust?.telefono || authProf?.telefono || '';
    const mail = cust?.email || authProf?.email || this.authService.user()?.email || '';
    const dir = cust?.direccion || '';
    const refs = cust?.referencias_habituales || '';

    const cur = this.checkoutForm.getRawValue();
    this.checkoutForm.patchValue(
      {
        nombre: forceOverride ? nome || cur.nombre : cur.nombre || nome,
        telefono: forceOverride ? tel || cur.telefono : cur.telefono || tel,
        email: forceOverride ? mail || cur.email : cur.email || mail,
        direccion: forceOverride ? dir || cur.direccion : cur.direccion || dir,
        referencias: forceOverride ? refs || cur.referencias : cur.referencias || refs,
      },
      { emitEvent: false }
    );
  }

  applyValidators(code: ServiceCode) {
    const f = this.checkoutForm.controls;

    // Reset general de validadores
    f.numero_mesa.clearValidators();
    f.nombre.clearValidators();
    f.telefono.clearValidators();
    f.direccion.clearValidators();

    if (code === 'mesa') {
      f.numero_mesa.setValidators([Validators.required]);
      // Nombre y notas son opcionales en mesa
    } else if (code === 'llevar') {
      f.nombre.setValidators([Validators.required]);
      f.telefono.setValidators([Validators.required, mexicanPhoneValidator]);
    } else if (code === 'delivery') {
      f.nombre.setValidators([Validators.required]);
      f.telefono.setValidators([Validators.required, mexicanPhoneValidator]);
      f.direccion.setValidators([Validators.required]);
    }

    f.numero_mesa.updateValueAndValidity();
    f.nombre.updateValueAndValidity();
    f.telefono.updateValueAndValidity();
    f.direccion.updateValueAndValidity();
  }

  // --- Geolocalización Nativa Resiliente ---
  requestCurrentLocation() {
    if (!isPlatformBrowser(this.platformId) || !('geolocation' in navigator)) {
      this.geoStatus.set('denied');
      this.manualAddressMode.set(true);
      this.toastService.show('Geolocalización no soportada en este dispositivo', 'warning');
      return;
    }

    this.geoStatus.set('requesting');

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const loc: OrderRequestLocation = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
          accuracy: position.coords.accuracy ? Math.round(position.coords.accuracy) : undefined,
        };
        this.capturedLocation.set(loc);
        this.geoStatus.set('success');
        this.saveDraft();
        this.toastService.show('Ubicación capturada con éxito', 'success');
        void this.refreshDeliveryQuote(loc.latitude, loc.longitude);
      },
      (error) => {
        console.warn('Geolocation error:', error);
        if (error.code === 1) {
          this.geoStatus.set('denied');
        } else {
          this.geoStatus.set('error');
        }
        // Habilitar automáticamente edición manual para que el usuario nunca quede atrapado
        this.manualAddressMode.set(true);
        this.saveDraft();
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      }
    );
  }

  toggleManualAddress() {
    this.manualAddressMode.update(v => !v);
    this.saveDraft();
  }

  toggleSummary() {
    this.showOrderSummary.update(v => !v);
  }

  // Navegación entre Pasos
  goToStep(target: CheckoutStep) {
    this.step.set(target);
  }

  goToPaymentStep() {
    const code = this.serviceCode();
    this.applyValidators(code);

    const f = this.checkoutForm.controls;

    if (code === 'mesa') {
      if (f.numero_mesa.invalid) {
        f.numero_mesa.markAsTouched();
        this.toastService.show('Por favor indica tu número de mesa.', 'error');
        return;
      }
    }

    if (code === 'llevar' || code === 'delivery') {
      let hasError = false;
      if (f.nombre.invalid) {
        f.nombre.markAsTouched();
        hasError = true;
      }
      if (f.telefono.invalid) {
        f.telefono.markAsTouched();
        hasError = true;
      }

      if (hasError) {
        if (f.nombre.invalid) {
          this.toastService.show('Por favor ingresa tu nombre completo.', 'error');
        } else if (f.telefono.invalid) {
          this.toastService.show('Por favor ingresa un teléfono válido de 10 dígitos.', 'error');
        }
        return;
      }
    }

    if (code === 'delivery') {
      const hasGps = this.geoStatus() === 'success' && !!this.capturedLocation();
      const hasAddress = !!f.direccion.value?.trim();
      if (!hasGps && (!this.manualAddressMode() || !hasAddress)) {
        if (!hasAddress) {
          f.direccion.markAsTouched();
        }
        this.toastService.show(
          hasAddress
            ? 'Captura tu ubicación GPS actual o confirma que enviarás solo con dirección escrita.'
            : 'Para entrega a domicilio, captura tu GPS actual o ingresa tu dirección escrita.',
          'error'
        );
        return;
      }

      const quote = this.deliveryQuote();
      if (quote?.error_code === 'OUT_OF_COVERAGE') {
        this.toastService.show(quote.message || 'Tu ubicación está fuera de cobertura de entrega.', 'error');
        return;
      }
      if (quote?.status === 'success' && quote.cumple_pedido_minimo === false) {
        this.toastService.show(
          `El pedido mínimo para ${quote.zona_nombre} es de $${quote.pedido_minimo}.`,
          'error'
        );
        return;
      }
    }

    this.saveDraft();
    this.step.set('payment');
  }

  // --- Envío del Pedido ---
  async submitOrder() {
    const code = this.serviceCode();
    this.applyValidators(code);

    if (this.checkoutForm.invalid) {
      this.checkoutForm.markAllAsTouched();
      
      if (code === 'mesa' && this.checkoutForm.controls.numero_mesa.invalid) {
        this.toastService.show('Por favor ingresa tu número de mesa.', 'error');
        return;
      }
      if ((code === 'llevar' || code === 'delivery') && this.checkoutForm.controls.nombre.invalid) {
        this.toastService.show('Por favor ingresa tu nombre completo.', 'error');
        return;
      }
      if ((code === 'llevar' || code === 'delivery') && this.checkoutForm.controls.telefono.invalid) {
        this.toastService.show('Por favor ingresa un número de teléfono válido (10 dígitos).', 'error');
        return;
      }
      if (code === 'delivery' && this.checkoutForm.controls.direccion.invalid) {
        this.toastService.show('Por favor ingresa la dirección de entrega.', 'error');
        return;
      }
      this.toastService.show('Por favor revisa los campos requeridos.', 'error');
      return;
    }

    if (this.items().length === 0) {
      this.toastService.show('El carrito está vacío.', 'error');
      return;
    }

    const val = this.checkoutForm.getRawValue();
    const serviceId = this.selectedServiceId()!;

    try {
      this.isSubmitting.set(true);

      const qrCtx = this.activeQrTable();
      const res = await this.requestsService.submitRequest({
        clientInfo: {
          nombre: val.nombre.trim() || (code === 'mesa' ? 'Mesa ' + val.numero_mesa.trim() : 'Cliente'),
          telefono: val.telefono.trim(),
          email: val.email?.trim() || undefined,
          direccion: code === 'delivery' ? val.direccion.trim() : undefined,
        },
        tipo_servicio_id: serviceId,
        numero_mesa: code === 'mesa' ? (qrCtx?.numero || val.numero_mesa.trim()) : null,
        direccion_entrega: code === 'delivery' ? val.direccion.trim() : null,
        referencias: code === 'delivery' ? val.referencias.trim() : null,
        nota_general: val.nota_general.trim() || null,
        metodo_pago: val.metodo_pago || 'efectivo',
        mesa_token: code === 'mesa' && qrCtx ? qrCtx.token : null,
        codigo_cupon: this.appliedCoupon()?.valido ? (this.appliedCoupon()?.codigo ?? null) : null,
        location: code === 'delivery' ? this.capturedLocation() : null,
        items: this.items(),
      });

      if (res.success && res.request_code) {
        const finalAmount = res.total !== undefined && res.total > 0 ? res.total : this.checkoutPricing().total;
        this.submittedTotal.set(finalAmount);
        this.successRequestCode.set(res.request_code);

        const submittedOrder: ClientSubmittedOrder = {
          request_code: res.request_code,
          created_at: new Date().toISOString(),
          service_name: this.selectedService()?.nombre || 'Pedido',
          service_code: code,
          items: this.items().map(i => ({
            id: i.id,
            product_id: i.product_id,
            nombre: i.nombre,
            precio: i.precio,
            cantidad: i.cantidad,
            imagen_url: i.imagen_url,
            variante: i.variante,
            nota: i.nota ?? undefined,
            modificadores: i.modificadores,
          })),
          total: finalAmount,
          cliente: {
            nombre: val.nombre.trim() || (code === 'mesa' ? 'Mesa ' + val.numero_mesa.trim() : 'Cliente'),
            telefono: val.telefono.trim(),
            email: val.email?.trim() || undefined,
            direccion: code === 'delivery' ? val.direccion.trim() : undefined,
            referencias: code === 'delivery' ? val.referencias.trim() : undefined,
            numero_mesa: code === 'mesa' ? val.numero_mesa.trim() : undefined,
          },
          metodo_pago: val.metodo_pago || 'efectivo',
          nota_general: val.nota_general.trim() || null,
          location: code === 'delivery' ? this.capturedLocation() : null,
        };

        if (this.authService.isCustomer()) {
          void this.customerAccountService.refreshHistory();
        } else {
          // Guardar orden y perfil en historial local únicamente para invitados (sin GPS)
          this.clientOrdersService.addOrder(submittedOrder);
          this.clientOrdersService.saveCustomerProfile({
            nombre: val.nombre.trim(),
            telefono: val.telefono.trim(),
            email: val.email.trim(),
            direccion: val.direccion.trim(),
            referencias: val.referencias.trim(),
          });
        }

        this.currentSubmittedOrder.set(submittedOrder);
        this.clearDraft();
        this.toastService.show(`¡Pedido #${res.request_code} enviado con éxito! Tu comanda ha sido recibida en cocina.`, 'success', 5000);
        this.orderSubmitted.emit({ request_code: res.request_code });
        this.resetCheckout();
        this.close.emit();
        this.openOrdersHistory.emit();
      } else {
        this.toastService.show(res.error || 'No se pudo enviar el pedido. Intenta nuevamente.', 'error');
      }
    } catch (err: any) {
      this.toastService.show('Error de conexión al procesar el pedido.', 'error');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  // Reiniciar estado para permitir un nuevo pedido sin borrar los datos del cliente
  resetCheckout() {
    this.step.set('service');
    this.successRequestCode.set('');
    this.submittedTotal.set(0);
    this.isSubmitting.set(false);
    this.currentSubmittedOrder.set(null);

    // Recuperamos los datos base del cliente (NUNCA reciclamos coordenadas GPS entre pedidos)
    const currentVal = this.checkoutForm.getRawValue();
    const cust = this.authService.isCustomer() ? this.customerAccountService.customerProfile() : null;
    const authProf = this.authService.isCustomer() ? this.authService.profile() : null;
    const guestProfile = !this.authService.isCustomer()
      ? this.clientOrdersService.getCustomerProfile()
      : null;

    this.checkoutForm.reset({
      nombre: cust?.nombre || authProf?.nombre_completo || guestProfile?.nombre || currentVal.nombre || '',
      telefono: cust?.telefono || authProf?.telefono || guestProfile?.telefono || currentVal.telefono || '',
      email: cust?.email || authProf?.email || guestProfile?.email || currentVal.email || '',
      tipo_servicio_id: this.serviceTypes()[0]?.id || null,
      numero_mesa: '',
      direccion: cust?.direccion || guestProfile?.direccion || currentVal.direccion || '',
      referencias: cust?.referencias_habituales || guestProfile?.referencias || currentVal.referencias || '',
      nota_general: '',
      metodo_pago: 'efectivo',
    });

    this.geoStatus.set('idle');
    this.capturedLocation.set(null);
    this.manualAddressMode.set(false);
    this.deliveryQuote.set(null);
    this.appliedCoupon.set(null);

    if (this.serviceTypes()[0]) {
      this.selectedServiceId.set(this.serviceTypes()[0].id);
      this.applyValidators(this.serviceCode());
    }
  }

  startNewOrder() {
    this.resetCheckout();
    this.close.emit();
  }

  onHeaderBack() {
    if (this.step() === 'payment') {
      this.goToStep('data');
    } else if (this.step() === 'data' && !this.isQrLocked()) {
      this.goToStep('service');
    }
  }

  // Cierre y reanudación
  onClose() {
    if (this.step() === 'success') {
      this.resetCheckout();
    }
    this.close.emit();
  }

  getWhatsAppShareUrl(): string {
    const order = this.currentSubmittedOrder();
    if (order) {
      return this.clientOrdersService.getWhatsAppShareUrl(order);
    }

    const code = this.successRequestCode();
    const sName = this.selectedService()?.nombre || 'Pedido';
    const amount = this.submittedTotal() > 0 ? this.submittedTotal() : this.total();
    let message = `¡Hola Nórdicos Grill House! Acabo de enviar mi pedido *#${code}* (${sName}) por $${amount.toFixed(2)}. ¿Podrían confirmarme la recepción?`;

    if (this.serviceCode() === 'delivery') {
      const address = this.checkoutForm.get('direccion')?.value?.trim();
      const references = this.checkoutForm.get('referencias')?.value?.trim();
      const loc = this.capturedLocation();
      const mapsUrl = getGoogleMapsUrl(loc, address);

      if (address) {
        message += `\n📍 *Dirección:* ${address}${references ? ' (Ref: ' + references + ')' : ''}`;
      }
      if (mapsUrl) {
        message += `\n🗺️ *Ubicación GPS:* ${mapsUrl}`;
      }
    }

    return `https://wa.me/5219512224034?text=${encodeURIComponent(message)}`;
  }

  getMapsUrl(location?: OrderRequestLocation | null, address?: string | null): string | null {
    return getGoogleMapsUrl(location, address);
  }

  openGoogleMaps() {
    const url = this.getMapsUrl(this.capturedLocation(), this.checkoutForm.get('direccion')?.value);
    if (url && isPlatformBrowser(this.platformId)) {
      window.open(url, '_blank');
    }
  }

  onSelectSavedAddress(addr: CustomerAddress): void {
    this.checkoutForm.patchValue({
      direccion: addr.direccion_texto,
      referencias: addr.referencias ?? '',
    });
    this.manualAddressMode.set(true);
    this.saveDraft();
    this.toastService.show(`Dirección "${addr.etiqueta}" aplicada. Confirma tu GPS actual si estás ahí.`, 'success');
  }

  async refreshDeliveryQuote(lat: number, lng: number): Promise<void> {
    const q = await this.growth.quoteDelivery(lat, lng, this.total());
    if (!q || q.error_code === 'LOCAL_COORDS_NOT_CONFIGURED') {
      this.deliveryQuote.set(null);
      return;
    }
    this.deliveryQuote.set(q);
  }

  async onApplyCoupon(code: string): Promise<void> {
    this.couponBusy.set(true);
    try {
      const clienteId = this.customerAccountService.customerProfile()?.id ?? null;
      const res = await this.growth.validateCoupon({
        codigo: code,
        subtotal: this.total(),
        costoEnvio: this.shippingFee(),
        tipoServicioId: this.selectedServiceId(),
        clienteId,
      });
      this.appliedCoupon.set(res);
      if (res.valido) {
        this.toastService.show(`Cupón ${res.codigo} aplicado.`, 'success');
      } else {
        this.toastService.show(res.message || 'Cupón no válido.', 'error');
      }
    } finally {
      this.couponBusy.set(false);
    }
  }

  onClearCoupon(): void {
    this.appliedCoupon.set(null);
  }
}
