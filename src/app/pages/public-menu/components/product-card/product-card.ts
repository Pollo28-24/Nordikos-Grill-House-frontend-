import { Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { Product } from '@core/models/product.model';
import { CurrencyMxnPipe } from '@shared/pipes/currency-mxn.pipe';
import { PricingEngine } from '../product-detail-modal/domain/pricing-engine';

@Component({
  selector: 'app-product-card',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, CurrencyMxnPipe],
  templateUrl: './product-card.html',
  host: { class: 'block h-full' },
})
export class ProductCard {
  product = input.required<Product>();
  cartQuantity = input<number>(0);
  isAdded = input<boolean>(false);
  dark = input<boolean>(false);
  buttonVariant = input<'outline' | 'light' | 'charcoal'>('outline');

  readonly imageLoaded = signal(false);
  readonly imageFailed = signal(false);

  protected imageUrl = computed(() => {
    const p = this.product();
    const first = p.images?.find(img => typeof img?.url === 'string' && img.url.trim().length > 0)?.url;
    return (first || p.imagen_url || '').trim();
  });

  protected hasImage = computed(() => Boolean(this.imageUrl()) && !this.imageFailed());

  protected cardTheme = computed(() => {
    const inCart = this.cartQuantity() > 0;
    if (this.dark()) {
      return (
        'bg-[#1c1612]/95 transition-[transform,border-color,box-shadow] duration-200 ' +
        'motion-reduce:transition-none motion-reduce:hover:translate-y-0 ' +
        (inCart
          ? 'border-[#ffb300]/70 shadow-[0_8px_22px_rgba(0,0,0,0.45)] hover:border-[#ffb300]'
          : 'border-[#ffe8cc]/16 shadow-[0_8px_22px_rgba(0,0,0,0.38)] hover:border-[#ffb300]/45 hover:-translate-y-0.5')
      );
    }
    return (
      'bg-[#F8F5EE] border-[#E2D7B7]/80 shadow-sm hover:shadow-md transition-[transform,border-color,box-shadow] duration-200 ' +
      (inCart ? 'ring-1 ring-orange-500/40' : '')
    );
  });

  /** Precio calculado desde PricingEngine como única fuente de verdad. */
  protected priceInfo = computed(() => PricingEngine.getCardPriceInfo(this.product()));

  protected isUnavailable = computed(() =>
    this.product().disponible === false || this.priceInfo().allVariantsUnavailable
  );

  private readonly currencyPipe = new CurrencyMxnPipe();

  protected displayName = computed(() => {
    const raw = (this.product().nombre || '').trim().replace(/\s+/g, ' ');
    if (!raw) return '';
    // Si todo está en MAYÚSCULAS (>3 letras), pasar a formato oración legible
    if (raw.length > 3 && raw === raw.toLocaleUpperCase('es') && /[A-ZÁÉÍÓÚÑ]/.test(raw)) {
      const lower = raw.toLocaleLowerCase('es');
      return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1);
    }
    return raw;
  });

  protected buttonLabel = computed(() => {
    if (this.isAdded()) return 'Agregado';
    if (this.hasCustomizations()) return 'Personalizar';
    return 'Agregar';
  });

  /** Cumple estrictamente la regla de Label in Name para accesibilidad WCAG: "Personalizar Alitas, desde $80.00" */
  protected buttonAriaLabel = computed(() => {
    const action = this.buttonLabel();
    const name = this.displayName();
    const info = this.priceInfo();
    if (info.finalPrice === null) {
      return `${action} ${name}`;
    }
    const prefix = info.isFrom ? 'desde ' : '';
    const formattedPrice = this.currencyPipe.transform(info.finalPrice);
    return `${action} ${name}, ${prefix}${formattedPrice}`;
  });

  protected shortDescription = computed(() => {
    let raw = (this.product().descripcion || '').trim();
    if (!raw || /^sin descripci[oó]n\.?$/i.test(raw)) return '';
    // Limpiar emoticones residuales y puntos accidentales
    raw = raw.replace(/:\)|:-\)|;\)|:D/g, '').replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    // Ocultar si repite exactamente el nombre del producto
    const normDesc = raw.toLocaleLowerCase('es').replace(/[.,]/g, '').trim();
    const normName = this.displayName().toLocaleLowerCase('es').replace(/[.,]/g, '').trim();
    if (normDesc === normName) return '';
    // Si está en MAYÚSCULAS, normalizar a oración
    if (raw.length > 4 && raw === raw.toLocaleUpperCase('es')) {
      const lower = raw.toLocaleLowerCase('es');
      return lower.charAt(0).toLocaleUpperCase('es') + lower.slice(1);
    }
    return raw.charAt(0).toLocaleUpperCase('es') + raw.slice(1);
  });

  onAdd = output<Product>();
  onIncrement = output<Product>();
  onDecrement = output<Product>();
  onViewDetails = output<Product>();

  hasCustomizations(): boolean {
    const p = this.product();
    const hasVariants = p.price_type === 'variants' || Boolean(p.variants && p.variants.length > 0);
    const hasModifiers = Boolean(p.modifiers && p.modifiers.some(m => m.visible !== false));
    return Boolean(hasVariants || hasModifiers);
  }

  handleCardClick(): void {
    if (this.isUnavailable()) return;
    this.onViewDetails.emit(this.product());
  }

  handlePrimaryAction(event: MouseEvent): void {
    event.stopPropagation();
    if (this.isUnavailable()) return;
    if (this.hasCustomizations()) {
      this.onViewDetails.emit(this.product());
    } else {
      this.onAdd.emit(this.product());
    }
  }

  handleIncrement(event: MouseEvent): void {
    event.stopPropagation();
    if (this.isUnavailable()) return;
    this.onIncrement.emit(this.product());
  }

  handleDecrement(event: MouseEvent): void {
    event.stopPropagation();
    if (this.isUnavailable()) return;
    this.onDecrement.emit(this.product());
  }
}
