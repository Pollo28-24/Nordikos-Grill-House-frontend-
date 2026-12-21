import {
  Component,
  ChangeDetectionStrategy,
  inject,
  signal,
  computed,
  effect,
  input,
  output,
  OnInit,
  PLATFORM_ID,
  DestroyRef,
  HostListener,
  ElementRef,
  ViewChild
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { OrdersRequestsService } from '@core/services/orders-requests.service';
import { OrdersRequestsApi } from '@core/api/orders-requests.api';
import { ToastService } from '@core/services/toast.service';
import { ConfirmService } from '@core/services/confirm.service';
import { StoreConfigService } from '@core/services/store-config.service';
import { ProductsService } from '@core/services/products.service';
import { PublicCartService, CartItem } from '@core/services/public-cart.service';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { OrderRequestLocation, CheckoutDraft, ClientSubmittedOrder } from '@core/models/order.model';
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
import { computeMinimumOrderShortfall } from '@core/utils/delivery-fee.utils';
import { toReadableTitleCase } from '@core/utils/text-format.utils';
import { BRAND_FULL_NAME } from '@core/constants/brand.constants';

import { CheckoutHeaderComponent } from './components/checkout-header/checkout-header';
import { CheckoutSummaryAccordionComponent } from './components/checkout-summary-accordion/checkout-summary-accordion';
import { CheckoutServiceStepComponent } from './components/checkout-service-step/checkout-service-step';
import { CheckoutDataStepComponent } from './components/checkout-data-step/checkout-data-step';
import { CheckoutPaymentStepComponent } from './components/checkout-payment-step/checkout-payment-step';
import { CheckoutSuccessStepComponent } from './components/checkout-success-step/checkout-success-step';
import type { MapPinEvent, ReverseGeocodeResult } from './components/delivery-map-picker/delivery-map-picker';

export function mexicanPhoneValidator(control: AbstractControl): ValidationErrors | null {
  if (!control.value) return null;
  const digits = String(control.value).replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return { invalidPhone: true };
  }
  return null;
}

export function nonEmptyTrimValidator(control: AbstractControl): ValidationErrors | null {
  return String(control.value ?? '').trim().length > 0 ? null : { required: true };
}

export function optionalEmailValidator(control: AbstractControl): ValidationErrors | null {
  const val = String(control.value ?? '').trim();
  if (!val) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val) ? null : { invalidEmail: true };
}

export function formatMexicanPhone(raw: string): string {
  const digits = (raw || '').replace(/\D/g, '').slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)} ${digits.slice(3)}`;
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}

export type CheckoutStep = 'service' | 'data' | 'payment' | 'success' | 'error';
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
  private confirmService = inject(ConfirmService);
  private productsService = inject(ProductsService);
  private cartService = inject(PublicCartService);
  readonly storeConfig = inject(StoreConfigService);
  private platformId = inject(PLATFORM_ID);
  readonly clientOrdersService = inject(ClientOrdersService);
  private readonly authService = inject(AuthService);
  private readonly customerAccountService = inject(CustomerAccountService);
  readonly qrSession = inject(QrTableSessionService);
  readonly growth = inject(GrowthService);
  private overlayLock = inject(OverlayLockService);
  private destroyRef = inject(DestroyRef);

  @ViewChild('modalContainer') modalContainer?: ElementRef<HTMLElement>;
  @ViewChild('stepBody') stepBody?: ElementRef<HTMLElement>;

  private isLockedBySelf = false;
  private lastPrefilledUserId: string | null = null;
  private previousFocus: HTMLElement | null = null;
  private currentIdempotencyKey: string | null = null;
  private lastCartSignature = '';

  readonly isCustomer = computed(() => this.authService.isCustomer?.() ?? false);
  readonly isStaff = computed(() => this.authService.isActiveStaff?.() ?? false);
  readonly staffRole = computed(() => this.authService.role?.() ?? null);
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
  editCart = output<void>();

  // State Signals
  step = signal<CheckoutStep>('service');
  serviceTypes = signal<{ id: number; nombre: string }[]>([]);
  selectedServiceId = signal<number | null>(null);
  currentSubmittedOrder = signal<ClientSubmittedOrder | null>(null);

  // Geolocation state
  geoStatus = signal<'idle' | 'requesting' | 'success' | 'denied' | 'error'>('idle');
  capturedLocation = signal<OrderRequestLocation | null>(null);
  manualAddressMode = signal<boolean>(false);
  lowAccuracyAcknowledged = signal<boolean>(false);
  deliveryQuote = signal<DeliveryQuote | null>(null);
  autoFilledAddress = signal<boolean>(false);
  appliedCoupon = signal<CouponValidationResult | null>(null);
  couponBusy = signal<boolean>(false);

  // Dialogs & error state
  isSubmitting = signal<boolean>(false);
  revalidatingCart = signal<boolean>(false);
  showFinalConfirm = signal<boolean>(false);
  lastErrorMessage = signal<string>('');
  successRequestCode = signal<string>('');
  submittedTotal = signal<number>(0);
  submittedShippingPending = signal<boolean>(false);
  showOrderSummary = signal<boolean>(false);
  cashPayAmount = signal<number | null>(null);
  keyboardInsetPx = signal<number>(0);
  validationAnnouncement = signal<string>('');

  readonly localLat = computed(() => this.storeConfig.localCoords()?.lat ?? 16.8242389);
  readonly localLng = computed(() => this.storeConfig.localCoords()?.lng ?? -96.7835369);

  readonly orderingBlockedReason = computed<string | null>(() => {
    if (this.isStaff()) {
      return null;
    }
    if (this.activeQrTable()) {
      return this.storeConfig.isQrOrderingEnabled()
        ? null
        : (this.storeConfig.config()?.mensaje_cierre_qr || 'Los pedidos por QR están pausados temporalmente.');
    }
    if (!this.storeConfig.isWebOrderingEnabled()) {
      return 'Los pedidos en línea están pausados temporalmente.';
    }
    if (!this.storeConfig.isStoreOpen()) {
      return this.storeConfig.scheduleChipLabel();
    }
    return null;
  });

  readonly deliveryMetaLabel = computed(() => this.storeConfig.deliveryMessage());

  readonly deliveryPendingQuote = computed<boolean>(() => {
    if (this.serviceCode() !== 'delivery') return false;
    if (this.storeConfig.isFixedFeeMode()) return false;
    const q = this.deliveryQuote();
    return !(q?.status === 'success');
  });

  readonly shippingFee = computed<number>(() => {
    if (this.serviceCode() !== 'delivery') return 0;
    if (this.storeConfig.isFixedFeeMode()) {
      const freeFrom = this.storeConfig.fixedFreeFrom();
      if (freeFrom != null && freeFrom > 0 && this.total() >= freeFrom) return 0;
      return Math.max(0, Number(this.storeConfig.fixedFee() ?? 0));
    }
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

  // Línea resumen espejada arriba del botón Continuar al pago (sin repetir "Envío $X" solo)
  readonly dataStepSummaryLine = computed<string | null>(() => {
    if (this.serviceCode() !== 'delivery') return null;
    const totalAmt = this.checkoutPricing().total.toFixed(2);
    if (this.deliveryPendingQuote()) {
      return `Total $${totalAmt} · envío por confirmar`;
    }
    const fee = this.shippingFee();
    if (fee === 0) {
      return `Total $${totalAmt} · envío gratis`;
    }
    return `Total $${totalAmt} · incluye envío $${fee.toFixed(2)}`;
  });

  // Motivo de bloqueo del botón "Continuar al pago" en Paso 2 (mínimo SIEMPRE vs SUBTOTAL de productos)
  readonly dataStepBlockReason = computed<string | null>(() => {
    if (this.serviceCode() !== 'delivery') return null;
    if (this.storeConfig.isFixedFeeMode()) {
      const minCheck = computeMinimumOrderShortfall(this.total(), this.storeConfig.fixedMinOrder());
      if (!minCheck.meetsMinimum) {
        return `Te faltan $${minCheck.shortfall.toFixed(2)} en productos para alcanzar el pedido mínimo ($${minCheck.minOrder.toFixed(2)}).`;
      }
      return null;
    }
    const quote = this.deliveryQuote();
    if (quote?.error_code === 'OUT_OF_COVERAGE') {
      return 'Esta ubicación está fuera de nuestra zona de reparto.';
    }
    if (quote?.status === 'success') {
      const minCheck = computeMinimumOrderShortfall(this.total(), quote.pedido_minimo);
      if (!minCheck.meetsMinimum) {
        return `Te faltan $${minCheck.shortfall.toFixed(2)} en productos para alcanzar el pedido mínimo ($${minCheck.minOrder.toFixed(2)}).`;
      }
    }
    return null;
  });

  readonly selectedService = computed(() => {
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

  readonly etaMessage = computed(() => {
    const code = this.serviceCode();
    if (code === 'delivery') {
      if (this.storeConfig.isFixedFeeMode()) {
        return `Tiempo estimado de entrega: ${this.storeConfig.deliveryEtaLabel()}.`;
      }
      const q = this.deliveryQuote();
      if (q?.status === 'success' && q.tiempo_estimado_min) {
        return `Tiempo estimado de entrega: ~${q.tiempo_estimado_min} min (${q.zona_nombre}).`;
      }
      return `Tiempo estimado de entrega: ${this.storeConfig.deliveryEtaLabel()}.`;
    }
    if (code === 'llevar') {
      return `Tiempo estimado para recoger: ~${this.storeConfig.pickupEtaMinutes()} min.`;
    }
    return '';
  });

  readonly serviceSummary = computed(() => {
    const code = this.serviceCode();
    const val = this.checkoutForm.getRawValue();
    if (code === 'mesa') {
      return `En mesa · ${this.activeQrTable()?.numero || val.numero_mesa || 'Por indicar'}`;
    }
    if (code === 'llevar') {
      return `Para llevar (~${this.storeConfig.pickupEtaMinutes()} min)`;
    }
    const addr = toReadableTitleCase(this.composeFullAddress());
    return addr ? `A domicilio · ${addr}` : 'A domicilio (ubicación GPS)';
  });

  readonly contactSummary = computed(() => {
    const val = this.checkoutForm.getRawValue();
    return [toReadableTitleCase(val.nombre), val.telefono.trim()].filter(Boolean).join(' · ');
  });

  readonly paymentMethodLabel = computed(() => {
    const val = (this.checkoutForm.controls.metodo_pago.value || '').toLowerCase();
    if (val === 'tarjeta') return 'Tarjeta (terminal física)';
    if (val === 'transferencia') return 'Transferencia bancaria';
    return 'Efectivo';
  });

  // Formulario reactivo unificado con updateOn: 'blur' + validación en submit
  checkoutForm = this.fb.nonNullable.group({
    nombre: [''],
    telefono: [''],
    email: ['', optionalEmailValidator],
    tipo_servicio_id: [null as number | null, Validators.required],
    numero_mesa: [''],
    calle: [''],
    colonia: [''],
    direccion: [''],
    referencias: [''],
    nota_general: [''],
    metodo_pago: ['efectivo'],
  });

  private readonly onViewportResize = () => {
    if (!isPlatformBrowser(this.platformId) || !window.visualViewport) return;
    const vv = window.visualViewport;
    const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    this.keyboardInsetPx.set(inset);
  };

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.checkoutForm.valueChanges.subscribe(() => {
        this.saveDraft();
      });
    }

    effect(() => {
      const open = this.isOpen();
      if (open && !this.isLockedBySelf) {
        this.overlayLock.lock();
        this.isLockedBySelf = true;
        if (isPlatformBrowser(this.platformId)) {
          this.previousFocus = document.activeElement as HTMLElement | null;
          setTimeout(() => this.modalContainer?.nativeElement?.focus(), 20);
          window.visualViewport?.addEventListener('resize', this.onViewportResize);
          window.visualViewport?.addEventListener('scroll', this.onViewportResize);
        }
        void this.storeConfig.load();
      } else if (!open && this.isLockedBySelf) {
        this.overlayLock.unlock();
        this.isLockedBySelf = false;
        this.showFinalConfirm.set(false);
        this.keyboardInsetPx.set(0);
        if (isPlatformBrowser(this.platformId)) {
          window.visualViewport?.removeEventListener('resize', this.onViewportResize);
          window.visualViewport?.removeEventListener('scroll', this.onViewportResize);
          const prev = this.previousFocus;
          this.previousFocus = null;
          if (prev && typeof prev.focus === 'function') {
            setTimeout(() => prev.focus(), 0);
          }
        }
      }
    });

    // Resetear idempotency_key si cambia la firma del carrito
    effect(() => {
      const sig = this.items().map(i => `${i.id}:${i.cantidad}:${i.precio}:${i.nota || ''}`).join('|');
      if (sig !== this.lastCartSignature) {
        this.lastCartSignature = sig;
        this.currentIdempotencyKey = null;
      }
    });

    // Resetear scroll del cuerpo al cambiar de paso (evita check cortado en pantalla de éxito)
    effect(() => {
      this.step();
      if (isPlatformBrowser(this.platformId)) {
        queueMicrotask(() => {
          if (this.stepBody?.nativeElement) {
            this.stepBody.nativeElement.scrollTop = 0;
          }
        });
      }
    });

    // Si transferencia bancaria está desactivada, nunca dejarla seleccionada por borrador previo
    effect(() => {
      const loaded = this.storeConfig.loaded();
      const enabled = this.storeConfig.isTransferEnabled();
      if (loaded && !enabled && this.checkoutForm.controls.metodo_pago.value === 'transferencia') {
        this.checkoutForm.controls.metodo_pago.setValue('efectivo', { emitEvent: false });
      }
    });

    // Recotizar envío si cambia el subtotal y ya hay ubicación capturada
    effect(() => {
      const sub = this.total();
      const loc = this.capturedLocation();
      if (this.isOpen() && this.serviceCode() === 'delivery' && loc && sub > 0) {
        void this.refreshDeliveryQuote(loc.latitude, loc.longitude);
      }
    });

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
      if (isPlatformBrowser(this.platformId)) {
        window.visualViewport?.removeEventListener('resize', this.onViewportResize);
        window.visualViewport?.removeEventListener('scroll', this.onViewportResize);
      }
    });
  }

  ngOnInit() {
    this.loadServiceTypes();
    void this.storeConfig.load();
  }

  @HostListener('document:keydown.escape')
  onEsc(): void {
    if (!this.isOpen() || this.confirmService.state()) return;
    if (this.showFinalConfirm()) {
      this.showFinalConfirm.set(false);
      return;
    }
    this.onClose();
  }

  onModalKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const panel = this.modalContainer?.nativeElement;
    if (!panel) return;
    const focusables = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
      )
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  onFocusIn(event: FocusEvent): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const target = event.target as HTMLElement | null;
    if (!target || !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    setTimeout(() => {
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 220);
  }

  async loadServiceTypes() {
    try {
      const { data, error } = await this.requestsApi.getServiceTypes();
      if (!error && data) {
        this.serviceTypes.set(data);
        this.loadDraft();
      }
    } catch {
      this.toastService.show('Error al cargar tipos de servicio.', 'error');
    }
  }

  private loadDraft() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = localStorage.getItem(this.DRAFT_STORAGE_KEY);
      if (!saved) {
        // NO preseleccionar silenciosamente un método si no hay borrador ni QR
        if (this.authService.isCustomer()) {
          this.applyAuthenticatedCustomerPrefill(true);
        } else if (!this.authService.isActiveStaff()) {
          const profile = this.clientOrdersService.getCustomerProfile();
          if (profile) {
            this.checkoutForm.patchValue({
              nombre: profile.nombre || '',
              telefono: formatMexicanPhone(profile.telefono || ''),
              email: profile.email || '',
              calle: profile.direccion || '',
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
      const splitDir = draft.calle || draft.direccion || '';
      this.checkoutForm.patchValue({
        nombre: draft.nombre || '',
        telefono: formatMexicanPhone(draft.telefono || ''),
        email: draft.email || '',
        tipo_servicio_id: draft.tipo_servicio_id || null,
        numero_mesa: draft.numero_mesa || '',
        calle: splitDir,
        colonia: draft.colonia || '',
        direccion: draft.direccion || splitDir,
        referencias: draft.referencias || '',
        nota_general: draft.nota_general || '',
        metodo_pago: draft.metodo_pago || 'efectivo',
      }, { emitEvent: false });

      if (draft.tipo_servicio_id) {
        this.selectedServiceId.set(draft.tipo_servicio_id);
      }
      // Política de frescura GPS: nunca reciclar ubicación vieja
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
      } else if (this.selectedServiceId()) {
        this.applyValidators(this.serviceCode());
      }
    } catch {
      // ignore corrupted draft
    }
  }

  private composeFullAddress(): string {
    const val = this.checkoutForm.getRawValue();
    const parts = [val.calle?.trim(), val.colonia?.trim()].filter(Boolean);
    return parts.join(', ') || val.direccion?.trim() || '';
  }

  private saveDraft() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const val = this.checkoutForm.getRawValue();
      const fullAddress = this.composeFullAddress();
      const draft: CheckoutDraft = {
        nombre: val.nombre,
        telefono: val.telefono,
        email: val.email,
        tipo_servicio_id: this.selectedServiceId(),
        numero_mesa: val.numero_mesa,
        calle: val.calle,
        colonia: val.colonia,
        direccion: fullAddress,
        referencias: val.referencias,
        nota_general: val.nota_general,
        metodo_pago: val.metodo_pago,
        location: null,
        manualAddressMode: this.manualAddressMode(),
      };
      localStorage.setItem(this.DRAFT_STORAGE_KEY, JSON.stringify(draft));

      if (!this.authService.isCustomer() && !this.authService.isActiveStaff() && (val.nombre.trim() || val.telefono.trim() || fullAddress)) {
        this.clientOrdersService.saveCustomerProfile({
          nombre: val.nombre.trim(),
          telefono: val.telefono.trim(),
          email: val.email.trim(),
          direccion: fullAddress,
          referencias: val.referencias.trim(),
        });
      }
    } catch {
      // ignore storage quota errors
    }
  }

  private clearDraft() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.removeItem(this.DRAFT_STORAGE_KEY);
    } catch {}
  }

  private hasCapturedData(): boolean {
    const val = this.checkoutForm.getRawValue();
    return Boolean(
      val.calle.trim() ||
      val.colonia.trim() ||
      val.referencias.trim() ||
      val.numero_mesa.trim() ||
      val.nota_general.trim() ||
      this.capturedLocation()
    );
  }

  onPhoneInput(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    const formatted = formatMexicanPhone(inputEl.value);
    if (formatted !== inputEl.value) {
      inputEl.value = formatted;
    }
    this.checkoutForm.controls.telefono.setValue(formatted);
  }

  // --- Selección de Servicio (SIN avance automático) ---
  selectService(service: { id: number; nombre: string }) {
    if (this.isQrLocked() && !this.isMesaServiceName(service.nombre)) {
      this.toastService.show('Para cambiar de servicio libera primero el modo QR de tu mesa.', 'warning');
      return;
    }

    const prevId = this.selectedServiceId();
    const prevCode = this.serviceCode();
    if (prevId && prevId !== service.id) {
      const hasDeliveryData = prevCode === 'delivery' && Boolean(
        this.checkoutForm.controls.calle.value.trim() ||
        this.checkoutForm.controls.colonia.value.trim() ||
        this.checkoutForm.controls.referencias.value.trim() ||
        this.capturedLocation()
      );
      const hasMesaData = prevCode === 'mesa' && Boolean(this.checkoutForm.controls.numero_mesa.value.trim());

      if (hasDeliveryData || hasMesaData) {
        this.confirmService.open({
          title: '¿Cambiar método de entrega?',
          message: hasDeliveryData
            ? 'Si cambias de método, se descartará la dirección y ubicación capturadas. Tus datos de contacto se conservan.'
            : 'Si cambias de método, se descartará el número de mesa capturado. Tus datos de contacto se conservan.',
          confirmText: 'Cambiar',
          cancelText: 'Cancelar',
          isDanger: true,
          onConfirm: () => this.applySelectedService(service, true)
        });
        return;
      }
    }

    this.applySelectedService(service, false);
  }

  private applySelectedService(service: { id: number; nombre: string }, clearChannelFields: boolean): void {
    this.selectedServiceId.set(service.id);
    if (clearChannelFields) {
      this.checkoutForm.patchValue({
        calle: '',
        colonia: '',
        direccion: '',
        referencias: '',
        numero_mesa: '',
      });
      this.capturedLocation.set(null);
      this.geoStatus.set('idle');
      this.deliveryQuote.set(null);
      this.lowAccuracyAcknowledged.set(false);
    }
    this.checkoutForm.patchValue({ tipo_servicio_id: service.id });
    this.applyValidators(this.serviceCode());
    this.saveDraft();
  }

  continueFromService(): void {
    if (!this.selectedServiceId()) {
      this.toastService.show('Elige cómo deseas recibir tu pedido.', 'warning');
      return;
    }
    this.applyValidators(this.serviceCode());
    this.step.set('data');
  }

  switchToPickupFromDelivery(): void {
    const pickup = this.serviceTypes().find(s => {
      const n = s.nombre.toLowerCase();
      return !n.includes('mesa') && !n.includes('comedor') && !n.includes('domicilio') && !n.includes('delivery');
    });
    if (pickup) {
      this.applySelectedService(pickup, false);
      this.deliveryQuote.set(null);
      this.toastService.show('Cambiamos tu entrega a Para llevar.', 'info');
    }
  }

  exitQrMode() {
    this.qrSession.clearSession();
    const nonMesa = this.serviceTypes().find((s) => !this.isMesaServiceName(s.nombre));
    const fallback = nonMesa ?? null;
    this.selectedServiceId.set(fallback?.id ?? null);
    this.checkoutForm.patchValue(
      { tipo_servicio_id: fallback?.id ?? null, numero_mesa: '' },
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
      { tipo_servicio_id: mesaService.id, numero_mesa: qr.numero },
      { emitEvent: false }
    );
    this.applyValidators('mesa');
    if (this.step() === 'service') {
      this.step.set('data');
    }
  }

  onSelectDeliveryMode(mode: 'gps' | 'manual'): void {
    this.manualAddressMode.set(mode === 'manual');
    this.saveDraft();
  }

  enableManualDeliveryMode() {
    this.manualAddressMode.set(true);
    this.saveDraft();
  }

  onMapPinChanged(ev: MapPinEvent): void {
    const loc: OrderRequestLocation = { latitude: ev.latitude, longitude: ev.longitude };
    this.capturedLocation.set(loc);
    this.geoStatus.set('success');
    this.lowAccuracyAcknowledged.set(true);
    this.applyValidators(this.serviceCode());
    void this.refreshDeliveryQuote(ev.latitude, ev.longitude);
  }

  onAddressResolved(res: ReverseGeocodeResult): void {
    const f = this.checkoutForm.controls;
    let filled = false;
    if (!f.calle.value.trim() && res.road) {
      f.calle.setValue([res.road, res.houseNumber].filter(Boolean).join(' '));
      filled = true;
    }
    if (!f.colonia.value.trim() && res.neighbourhood) {
      f.colonia.setValue(res.neighbourhood);
      filled = true;
    }
    if (filled) {
      this.autoFilledAddress.set(true);
    }
    f.direccion.setValue(this.composeFullAddress());
  }

  private applyAuthenticatedCustomerPrefill(forceOverride: boolean): void {
    const cust = this.customerAccountService.customerProfile();
    const authProf = this.authService.profile();
    const nome = cust?.nombre || authProf?.nombre_completo || '';
    const tel = formatMexicanPhone(cust?.telefono || authProf?.telefono || '');
    const mail = cust?.email || authProf?.email || this.authService.user()?.email || '';
    const dir = cust?.direccion || '';
    const refs = cust?.referencias_habituales || '';

    const cur = this.checkoutForm.getRawValue();
    this.checkoutForm.patchValue(
      {
        nombre: forceOverride ? nome || cur.nombre : cur.nombre || nome,
        telefono: forceOverride ? tel || cur.telefono : cur.telefono || tel,
        email: forceOverride ? mail || cur.email : cur.email || mail,
        calle: forceOverride ? dir || cur.calle : cur.calle || dir,
        direccion: forceOverride ? dir || cur.direccion : cur.direccion || dir,
        referencias: forceOverride ? refs || cur.referencias : cur.referencias || refs,
      },
      { emitEvent: false }
    );
  }

  applyValidators(code: ServiceCode) {
    const f = this.checkoutForm.controls;

    f.numero_mesa.clearValidators();
    f.nombre.clearValidators();
    f.telefono.clearValidators();
    f.calle.clearValidators();
    f.colonia.clearValidators();
    f.direccion.clearValidators();
    f.referencias.clearValidators();
    f.email.setValidators([optionalEmailValidator]);

    if (code === 'mesa') {
      f.numero_mesa.setValidators([nonEmptyTrimValidator]);
    } else if (code === 'llevar') {
      f.nombre.setValidators([nonEmptyTrimValidator]);
      f.telefono.setValidators([nonEmptyTrimValidator, mexicanPhoneValidator]);
    } else if (code === 'delivery') {
      f.nombre.setValidators([nonEmptyTrimValidator]);
      f.telefono.setValidators([nonEmptyTrimValidator, mexicanPhoneValidator]);

      if (this.storeConfig.isFixedFeeMode()) {
        // En modo tarifa fija el pin es opcional, pero calle, colonia, nombre y teléfono son obligatorios
        f.calle.setValidators([nonEmptyTrimValidator]);
        f.colonia.setValidators([nonEmptyTrimValidator]);
      } else {
        const hasGps = this.geoStatus() === 'success' && Boolean(this.capturedLocation());
        const hasAddress = Boolean(f.calle.value?.trim() || f.direccion.value?.trim());

        if (hasGps && !hasAddress) {
          f.referencias.setValidators([nonEmptyTrimValidator]);
        } else if (!hasGps) {
          f.calle.setValidators([nonEmptyTrimValidator]);
        }
      }
    }

    f.numero_mesa.updateValueAndValidity({ emitEvent: false });
    f.nombre.updateValueAndValidity({ emitEvent: false });
    f.telefono.updateValueAndValidity({ emitEvent: false });
    f.email.updateValueAndValidity({ emitEvent: false });
    f.calle.updateValueAndValidity({ emitEvent: false });
    f.colonia.updateValueAndValidity({ emitEvent: false });
    f.direccion.updateValueAndValidity({ emitEvent: false });
    f.referencias.updateValueAndValidity({ emitEvent: false });
  }

  requestCurrentLocation() {
    if (!isPlatformBrowser(this.platformId) || !('geolocation' in navigator)) {
      this.geoStatus.set('denied');
      this.manualAddressMode.set(true);
      return;
    }

    this.geoStatus.set('requesting');
    this.lowAccuracyAcknowledged.set(false);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const loc: OrderRequestLocation = {
          latitude: Number(position.coords.latitude.toFixed(6)),
          longitude: Number(position.coords.longitude.toFixed(6)),
          accuracy: position.coords.accuracy ? Math.round(position.coords.accuracy) : undefined,
        };
        this.capturedLocation.set(loc);
        this.geoStatus.set('success');
        this.applyValidators(this.serviceCode());
        this.saveDraft();
        void this.refreshDeliveryQuote(loc.latitude, loc.longitude);
      },
      (error) => {
        if (error.code === 1) {
          this.geoStatus.set('denied');
        } else {
          this.geoStatus.set('error');
        }
        this.manualAddressMode.set(true);
        this.saveDraft();
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  toggleSummary() {
    this.showOrderSummary.update(v => !v);
  }

  goToStep(target: CheckoutStep) {
    this.step.set(target);
  }

  private focusFirstInvalidField(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    setTimeout(() => {
      const firstInvalid = this.modalContainer?.nativeElement?.querySelector<HTMLElement>(
        'input.menu-input-error, textarea.menu-input-error'
      );
      if (firstInvalid) {
        firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
        firstInvalid.focus();
      }
    }, 50);
  }

  goToPaymentStep() {
    const code = this.serviceCode();
    this.checkoutForm.controls.direccion.setValue(this.composeFullAddress(), { emitEvent: false });
    this.applyValidators(code);

    if (code === 'delivery' && this.dataStepBlockReason()) {
      this.toastService.show(this.dataStepBlockReason()!, 'error');
      return;
    }

    const f = this.checkoutForm.controls;
    if (this.checkoutForm.invalid) {
      const invalidCount = Object.values(this.checkoutForm.controls).filter(c => c.invalid).length;
      this.validationAnnouncement.set(
        invalidCount === 1
          ? 'Falta 1 campo por completar.'
          : `Faltan ${invalidCount} campos por completar.`
      );
      this.checkoutForm.markAllAsTouched();
      this.focusFirstInvalidField();
      return;
    }

    if (code === 'delivery' && !this.storeConfig.isFixedFeeMode()) {
      const hasGps = this.geoStatus() === 'success' && Boolean(this.capturedLocation());
      const hasAddress = Boolean(this.composeFullAddress());
      if (!hasGps && !hasAddress) {
        this.validationAnnouncement.set('Falta 1 campo por completar.');
        f.calle.markAsTouched();
        this.focusFirstInvalidField();
        return;
      }
    }

    this.validationAnnouncement.set('');
    this.saveDraft();
    this.step.set('payment');
  }

  // --- Revalidación de catálogo pre-envío + Diálogo de confirmación final ---
  async prepareConfirmOrder(): Promise<void> {
    if (this.items().length === 0) {
      this.toastService.show('Tu carrito está vacío.', 'error');
      return;
    }

    if (this.serviceCode() === 'delivery' && this.dataStepBlockReason()) {
      this.toastService.show(this.dataStepBlockReason()!, 'error');
      this.step.set('data');
      return;
    }

    if (this.checkoutForm.controls.metodo_pago.value === 'efectivo') {
      const payAmt = this.cashPayAmount();
      const tot = this.checkoutPricing().total;
      if (payAmt != null && payAmt + 0.009 < tot) {
        this.toastService.show(`Ingresa un monto igual o mayor a $${tot.toFixed(2)}.`, 'error');
        return;
      }
    }

    this.revalidatingCart.set(true);
    try {
      this.productsService.reload();
      await new Promise(r => setTimeout(r, 250));
      const catalog = this.productsService.products();
      if (catalog.length > 0) {
        const unavailableItems: CartItem[] = [];
        let priceChanged = false;
        const catalogMap = new Map(catalog.map(p => [String(p.id), p]));

        for (const item of this.items()) {
          const prod = catalogMap.get(String(item.producto_id ?? item.product_id));
          if (!prod || prod.disponible === false || (prod.visible_menu_web ?? prod.visible) === false) {
            unavailableItems.push(item);
            continue;
          }
          if (item.variante_id) {
            const v = prod.variants?.find(vr => String(vr.id) === String(item.variante_id));
            if (!v || v.disponible === false) {
              unavailableItems.push(item);
              continue;
            }
            const latestBase = Math.max(0, Number(v.precio) - Number(v.descuento || 0));
            if (Math.abs(latestBase - Number(item.precio_base)) > 0.01) {
              priceChanged = true;
            }
          } else {
            const latestBase = Math.max(0, Number(prod.precio || 0) - Number(prod.descuento || 0));
            if (Math.abs(latestBase - Number(item.precio_base)) > 0.01) {
              priceChanged = true;
            }
          }
        }

        if (unavailableItems.length > 0 || priceChanged) {
          this.confirmService.open({
            title: 'Algunos productos cambiaron',
            message: unavailableItems.length > 0
              ? `${unavailableItems.length} producto(s) ya no están disponibles. Quítalos o revisa tu carrito antes de continuar.`
              : 'Algunos precios se actualizaron. Revisa tu carrito antes de enviar el pedido.',
            confirmText: unavailableItems.length > 0 ? 'Quitar agotados' : 'Revisar carrito',
            cancelText: 'Revisar carrito',
            isDanger: unavailableItems.length > 0,
            onConfirm: () => {
              if (unavailableItems.length > 0) {
                const removeIds = new Set(unavailableItems.map(i => i.id));
                this.cartService.replaceItems(this.items().filter(i => !removeIds.has(i.id)));
              }
              this.editCart.emit();
            }
          });
          return;
        }
      }
    } finally {
      this.revalidatingCart.set(false);
    }

    this.showFinalConfirm.set(true);
  }

  // --- Envío definitivo con Idempotencia ---
  async submitOrder(): Promise<void> {
    if (this.isSubmitting()) return;
    this.showFinalConfirm.set(false);

    const code = this.serviceCode();
    const val = this.checkoutForm.getRawValue();
    const fullAddress = this.composeFullAddress();
    const serviceId = this.selectedServiceId();
    if (!serviceId) {
      this.step.set('service');
      return;
    }

    if (!this.currentIdempotencyKey && isPlatformBrowser(this.platformId) && typeof crypto?.randomUUID === 'function') {
      this.currentIdempotencyKey = crypto.randomUUID();
    }

    try {
      this.isSubmitting.set(true);
      this.lastErrorMessage.set('');

      const qrCtx = this.activeQrTable();
      const method = val.metodo_pago || 'efectivo';
      let finalGeneralNote = val.nota_general.trim();
      if (method === 'efectivo' && this.cashPayAmount() != null) {
        const change = Math.max(0, Number(this.cashPayAmount()) - this.checkoutPricing().total);
        if (change >= 0.01) {
          const changeText = `Llevar cambio de $${change.toFixed(2)}`;
          if (!finalGeneralNote.includes(changeText)) {
            finalGeneralNote = finalGeneralNote ? `${finalGeneralNote} · ${changeText}` : changeText;
          }
        }
      }

      const res = await this.requestsService.submitRequest({
        clientInfo: {
          nombre: val.nombre.trim() || (code === 'mesa' ? 'Mesa ' + val.numero_mesa.trim() : 'Cliente'),
          telefono: val.telefono.replace(/\D/g, '').trim(),
          email: val.email?.trim() || undefined,
          direccion: code === 'delivery' ? (fullAddress || undefined) : undefined,
        },
        tipo_servicio_id: serviceId,
        numero_mesa: code === 'mesa' ? (qrCtx?.numero || val.numero_mesa.trim()) : null,
        direccion_entrega: code === 'delivery' ? (fullAddress || null) : null,
        referencias: code === 'delivery' ? (val.referencias.trim() || null) : null,
        nota_general: finalGeneralNote || null,
        metodo_pago: method,
        mesa_token: code === 'mesa' && qrCtx ? qrCtx.token : null,
        codigo_cupon: this.appliedCoupon()?.valido ? (this.appliedCoupon()?.codigo ?? null) : null,
        idempotency_key: this.currentIdempotencyKey,
        location: code === 'delivery' ? this.capturedLocation() : null,
        items: this.items(),
      });

      if (res.success && res.request_code) {
        const finalAmount = res.total !== undefined && res.total >= 0 ? res.total : this.checkoutPricing().total;
        const shippingPending = Boolean(res.requiere_confirmacion_envio);
        this.submittedTotal.set(finalAmount);
        this.submittedShippingPending.set(shippingPending);
        this.successRequestCode.set(res.request_code);
        this.currentIdempotencyKey = null;

        const submittedOrder: ClientSubmittedOrder = {
          request_code: res.request_code,
          created_at: new Date().toISOString(),
          service_name: this.selectedService()?.nombre || 'Pedido',
          service_code: code,
          items: this.items().map(i => ({
            id: i.id,
            product_id: i.product_id,
            nombre: i.nombre,
            precio: i.precio_total_unitario || i.precio,
            cantidad: i.cantidad,
            imagen_url: i.imagen_url,
            variante: i.variante,
            nota: i.nota ?? undefined,
            modificadores: i.modificadores,
          })),
          total: finalAmount,
          costo_envio: res.costo_envio ?? null,
          requiere_confirmacion_envio: shippingPending,
          cliente: {
            nombre: val.nombre.trim() || (code === 'mesa' ? 'Mesa ' + val.numero_mesa.trim() : 'Cliente'),
            telefono: val.telefono.trim(),
            email: val.email?.trim() || undefined,
            direccion: code === 'delivery' ? fullAddress : undefined,
            referencias: code === 'delivery' ? val.referencias.trim() : undefined,
            numero_mesa: code === 'mesa' ? val.numero_mesa.trim() : undefined,
          },
          metodo_pago: method,
          pago_estado: res.pago_estado ?? (method === 'transferencia' ? 'por_confirmar' : 'pendiente'),
          nota_general: finalGeneralNote || null,
          location: code === 'delivery' ? this.capturedLocation() : null,
        };

        if (this.authService.isCustomer()) {
          void this.customerAccountService.refreshHistory();
        } else if (!this.authService.isActiveStaff()) {
          this.clientOrdersService.addOrder(submittedOrder);
          this.clientOrdersService.saveCustomerProfile({
            nombre: val.nombre.trim(),
            telefono: val.telefono.trim(),
            email: val.email.trim(),
            direccion: fullAddress,
            referencias: val.referencias.trim(),
          });
        } else {
          this.clientOrdersService.addOrder(submittedOrder);
        }

        this.currentSubmittedOrder.set(submittedOrder);
        this.clearDraft();
        this.orderSubmitted.emit({ request_code: res.request_code });
        // REACTIVADO: mostramos CheckoutSuccessStep en lugar de cerrar el modal
        this.step.set('success');
      } else if (res.error_code === 'STORE_CLOSED') {
        // Carrera de cierre: conservar carrito y borrador y mostrar diálogo amable
        this.saveDraft();
        await this.storeConfig.load(true);
        const reopen = this.storeConfig.nextOpenSentence() || 'Abrimos mañana a las 7:00 p. m.';
        this.confirmService.open({
          title: 'Ya cerramos por hoy',
          message: `Ya cerramos por hoy. Tu pedido no se envió. ${reopen}.`,
          confirmText: 'Entendido',
          cancelText: 'Volver al menú',
          isDanger: false,
          onConfirm: () => {},
        });
      } else {
        this.lastErrorMessage.set(res.error || 'No pudimos enviar tu pedido. No se cobró ni se duplicó nada.');
        this.step.set('error');
      }
    } catch {
      this.lastErrorMessage.set('No pudimos enviar tu pedido por un problema de conexión. No se cobró ni se duplicó nada.');
      this.step.set('error');
    } finally {
      this.isSubmitting.set(false);
    }
  }

  retrySubmit(): void {
    void this.submitOrder();
  }

  resetCheckout() {
    this.step.set('service');
    this.successRequestCode.set('');
    this.submittedTotal.set(0);
    this.submittedShippingPending.set(false);
    this.isSubmitting.set(false);
    this.showFinalConfirm.set(false);
    this.lastErrorMessage.set('');
    this.currentSubmittedOrder.set(null);
    this.currentIdempotencyKey = null;

    const currentVal = this.checkoutForm.getRawValue();
    const cust = this.authService.isCustomer() ? this.customerAccountService.customerProfile() : null;
    const authProf = this.authService.isCustomer() ? this.authService.profile() : null;
    const guestProfile = !this.authService.isCustomer() && !this.authService.isActiveStaff()
      ? this.clientOrdersService.getCustomerProfile()
      : null;

    this.checkoutForm.reset({
      nombre: cust?.nombre || authProf?.nombre_completo || guestProfile?.nombre || currentVal.nombre || '',
      telefono: formatMexicanPhone(cust?.telefono || authProf?.telefono || guestProfile?.telefono || currentVal.telefono || ''),
      email: cust?.email || authProf?.email || guestProfile?.email || currentVal.email || '',
      tipo_servicio_id: null,
      numero_mesa: '',
      calle: cust?.direccion || guestProfile?.direccion || '',
      colonia: '',
      direccion: cust?.direccion || guestProfile?.direccion || '',
      referencias: cust?.referencias_habituales || guestProfile?.referencias || '',
      nota_general: '',
      metodo_pago: 'efectivo',
    });

    this.selectedServiceId.set(null);
    this.geoStatus.set('idle');
    this.capturedLocation.set(null);
    this.manualAddressMode.set(false);
    this.lowAccuracyAcknowledged.set(false);
    this.deliveryQuote.set(null);
    this.autoFilledAddress.set(false);
    this.appliedCoupon.set(null);
    this.cashPayAmount.set(null);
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

  onClose() {
    if (this.step() === 'success') {
      this.resetCheckout();
      this.close.emit();
      return;
    }
    if (this.hasCapturedData() && this.step() !== 'error') {
      this.confirmService.open({
        title: '¿Salir de tu pedido?',
        message: 'Guardamos tus datos para que continúes después sin perder lo que capturaste.',
        confirmText: 'Salir',
        cancelText: 'Seguir aquí',
        isDanger: false,
        onConfirm: () => {
          this.saveDraft();
          this.close.emit();
        }
      });
      return;
    }
    this.close.emit();
  }

  getWhatsAppShareUrl(): string {
    const order = this.currentSubmittedOrder();
    if (order) {
      return this.clientOrdersService.getWhatsAppShareUrl(order, this.storeConfig.whatsappNumber());
    }
    const phone = this.storeConfig.whatsappNumber();
    const message = `Hola ${BRAND_FULL_NAME}, necesito ayuda para confirmar mi pedido en línea.`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  }

  getTransferReceiptWhatsAppUrl(): string {
    const order = this.currentSubmittedOrder();
    if (!order) return this.getWhatsAppShareUrl();
    return this.clientOrdersService.getTransferReceiptWhatsAppUrl(order, this.storeConfig.whatsappNumber());
  }

  copyToClipboard(event: { value: string; toastMessage: string }): void {
    if (!isPlatformBrowser(this.platformId) || !event.value) return;
    navigator.clipboard?.writeText(event.value).then(() => {
      this.toastService.show(event.toastMessage, 'success');
    }).catch(() => {
      this.toastService.show('No se pudo copiar al portapapeles.', 'error');
    });
  }

  getMapsUrl(location?: OrderRequestLocation | null, address?: string | null): string | null {
    return getGoogleMapsUrl(location, address);
  }

  openGoogleMaps() {
    const url = this.getMapsUrl(this.capturedLocation(), this.composeFullAddress());
    if (url && isPlatformBrowser(this.platformId)) {
      window.open(url, '_blank');
    }
  }

  onSelectSavedAddress(addr: CustomerAddress): void {
    this.checkoutForm.patchValue({
      calle: addr.direccion_texto,
      colonia: '',
      direccion: addr.direccion_texto,
      referencias: addr.referencias ?? '',
    });
    this.manualAddressMode.set(true);
    if (addr.latitud != null && addr.longitud != null) {
      this.capturedLocation.set({ latitude: Number(addr.latitud), longitude: Number(addr.longitud) });
      this.geoStatus.set('success');
      void this.refreshDeliveryQuote(Number(addr.latitud), Number(addr.longitud));
    }
    this.saveDraft();
    this.toastService.show(`Dirección "${addr.etiqueta}" aplicada.`, 'success');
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
