import { ChangeDetectionStrategy, Component, input, output, computed, signal } from '@angular/core';
import { CommonModule, DatePipe, DecimalPipe, NgClass } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { OrderStatus, PaymentStatus, OrderListItem } from '@core/models/order.model';
import { parseLocationMetadata } from '@core/utils/order-location.utils';
import { formatServiceDisplayName } from '@core/utils/text-format.utils';

@Component({
  selector: 'app-order-card',
  standalone: true,
  imports: [CommonModule, DatePipe, DecimalPipe, NgClass, LucideAngularModule],
  templateUrl: './order-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class OrderCard {
  order = input.required<OrderListItem>();
  active = input.required<boolean>();
  currentTime = input.required<number>();

  toggleActive = output<void>();
  printTicket = output<'kitchen' | 'account'>();
  shareTicketPDF = output<void>();
  viewDetail = output<void>();
  updateStatus = output<OrderStatus>();
  updatePaymentStatus = output<PaymentStatus>();

  showTicketsMenu = signal(false);

  toggleTicketsMenu(event?: Event): void {
    event?.stopPropagation();
    this.showTicketsMenu.update((v) => !v);
  }

  closeTicketsMenu(): void {
    this.showTicketsMenu.set(false);
  }

  onPrintTicket(type: 'kitchen' | 'account'): void {
    this.showTicketsMenu.set(false);
    this.printTicket.emit(type);
  }

  onSharePdf(): void {
    this.showTicketsMenu.set(false);
    this.shareTicketPDF.emit();
  }

  get orderStatusLabel(): string {
    switch (this.order().estado_pedido) {
      case 'pendiente': return 'Pendiente';
      case 'confirmado': return 'Por entregar';
      case 'entregado': return 'Entregada';
      case 'cancelado': return 'Cancelada';
      default: return this.order().estado_pedido;
    }
  }

  get paymentStatusLabel(): string {
    switch (this.order().estado_pago) {
      case 'pendiente': return 'Por cobrar';
      case 'parcial': return 'Abonada';
      case 'pagado': return 'Pagada';
      case 'fallido': return 'Fallido';
      case 'reembolsado': return 'Reembolsada';
      default: return this.order().estado_pago;
    }
  }

  serviceInfo = computed(() => {
    const name = (this.order().tipo_servicio_nombre || '').toLowerCase();
    if (name.includes('mesa')) {
      return { type: 'mesa', icon: 'utensils', label: this.order().tipo_servicio_nombre || 'En mesa' };
    }
    if (name.includes('llevar')) {
      return { type: 'llevar', icon: 'shopping-bag', label: this.order().tipo_servicio_nombre || 'Para llevar' };
    }
    if (name.includes('delivery') || name.includes('domicilio')) {
      return { type: 'delivery', icon: 'bike', label: formatServiceDisplayName(this.order().tipo_servicio_nombre) };
    }
    return { type: 'other', icon: 'receipt', label: this.order().tipo_servicio_nombre || 'Servicio' };
  });

  cardClasses = computed(() => {
    const o = this.order();
    const isActive = this.active();
    const urgency = this.urgencyLevel;

    let classes = 'group rounded-2xl border p-4 sm:p-5 transition-colors relative w-full box-border touch-manipulation flex flex-col justify-between ';

    if (o.estado_pedido === 'cancelado') {
      classes += 'opacity-55 bg-[#121216] ';
      classes += isActive ? 'border-[#FFB300]/60' : 'border-red-500/20';
    } else if (o.estado_pago === 'pagado' && o.estado_pedido === 'entregado') {
      classes += 'opacity-75 bg-[#121216] hover:opacity-95 ';
      classes += isActive ? 'border-[#FFB300]/60' : 'border-white/8 hover:border-white/16';
    } else if (o.estado_pago === 'pagado') {
      classes += 'bg-[#191921] ';
      classes += isActive ? 'ops-card-accent' : 'border-emerald-400/40 shadow-[inset_3px_0_0_rgba(52,211,153,0.85)]';
    } else {
      classes += 'bg-[#191921] ';
      if (isActive) {
        classes += 'ops-card-accent ';
      } else if (urgency === 'critical') {
        classes += 'order-urgency-critical border-red-500/50 shadow-[inset_3px_0_0_rgba(239,68,68,0.9)] ';
      } else if (urgency === 'warning') {
        classes += 'order-urgency-warning ops-card-accent ';
      } else {
        classes += 'ops-card-accent ';
      }
    }

    return classes;
  });

  get isFinished(): boolean {
    const o = this.order();
    return o.estado_pedido === 'cancelado' || (o.estado_pago === 'pagado' && o.estado_pedido === 'entregado');
  }

  get duration(): string {
    const o = this.order();
    if (!o.fecha_creacion) return '...';

    const current = this.currentTime();
    const start = new Date(o.fecha_creacion).getTime();
    const end = o.fecha_cierre ? new Date(o.fecha_cierre).getTime() : current;

    const diffMs = Math.max(0, end - start);
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 60) {
      const diffSecs = Math.floor((diffMs % 60000) / 1000);
      return `${diffMins}m ${diffSecs}s`;
    } else {
      const diffHours = Math.floor(diffMins / 60);
      const remainingMins = diffMins % 60;
      return `${diffHours}h ${remainingMins}m`;
    }
  }

  get urgencyLevel(): 'normal' | 'warning' | 'critical' {
    const o = this.order();
    if (o.estado_pedido === 'entregado' || o.estado_pedido === 'cancelado') return 'normal';
    if (o.fecha_cierre) return 'normal';

    const current = this.currentTime();
    const start = new Date(o.fecha_creacion).getTime();
    const diffMins = Math.floor((current - start) / 60000);

    if (diffMins >= 25) return 'critical';
    if (diffMins >= 15) return 'warning';
    return 'normal';
  }

  get elapsedMins(): number {
    const o = this.order();
    if (!o.fecha_creacion) return 0;
    const current = this.currentTime();
    const start = new Date(o.fecha_creacion).getTime();
    return Math.floor((current - start) / 60000);
  }

  get cleanNote(): string | null {
    return parseLocationMetadata(this.order().nota_general).cleanNote;
  }
}
