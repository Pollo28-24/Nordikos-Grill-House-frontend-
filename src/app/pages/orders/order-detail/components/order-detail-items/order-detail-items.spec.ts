import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { LucideAngularModule, Plus, Minus, Trash2, Loader2, AlertCircle } from 'lucide-angular';
import { OrderDetailItems } from './order-detail-items';

describe('OrderDetailItems (Fase 1.5 — precio de modificadores y total de línea)', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        OrderDetailItems,
        LucideAngularModule.pick({ Plus, Minus, Trash2, Loader2, AlertCircle }),
      ],
      providers: [provideZonelessChangeDetection()],
    }).compileComponents();
  });

  it('muestra el costo del modificador (+$XX.XX), total de línea y precio unitario formateado', () => {
    const fixture = TestBed.createComponent(OrderDetailItems);
    fixture.componentRef.setInput('order', { id: 1, estado_pedido: 'confirmado', estado_pago: 'pendiente' });
    fixture.componentRef.setInput('items', [
      {
        id: 10,
        nombre_producto: 'Con Piña Asada',
        cantidad: 2,
        precio_unitario: 125,
        total: 250,
        estado: 'activo',
        modificadores: [
          { id: 1, nombre_modificador: 'Carne extra', cantidad: 1, precio_unitario: 20 },
          { id: 2, nombre_modificador: 'Sin cebolla', cantidad: 1, precio_unitario: 0 },
        ],
      },
    ]);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('+ Carne extra');
    expect(text).toContain('(+$20.00)');
    expect(text).toContain('+ Sin cebolla');
    expect(text).not.toContain('(+$0.00)');
    expect(text).toContain('$250.00');
    expect(text).toContain('$125.00 c/u');
  });

  it('usa fallback precio_unitario * cantidad si item.total viene nulo y tacha ítems cancelados', () => {
    const fixture = TestBed.createComponent(OrderDetailItems);
    fixture.componentRef.setInput('order', { id: 2, estado_pedido: 'confirmado', estado_pago: 'pendiente' });
    fixture.componentRef.setInput('items', [
      {
        id: 11,
        nombre_producto: 'Papas',
        cantidad: 2,
        precio_unitario: 45,
        total: null,
        estado: 'cancelado',
        modificadores: [],
      },
    ]);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('$90.00');
    expect(el.querySelector('.line-through')).not.toBeNull();
  });
});
