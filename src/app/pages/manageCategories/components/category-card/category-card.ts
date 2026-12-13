import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Category, KitchenStation } from '@core/models/category.model';
import { LucideAngularModule } from 'lucide-angular';
import { DragDropModule } from '@angular/cdk/drag-drop';

@Component({
  selector: 'app-category-card',
  standalone: true,
  imports: [LucideAngularModule, DragDropModule],
  templateUrl: './category-card.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CategoryCard {
  category = input.required<Category>();
  kitchenStations = input<KitchenStation[]>([]);
  isUpdating = input<boolean>(false);

  nameChanged = output<string>();
  descriptionChanged = output<string>();
  stationChanged = output<number | null>();
  toggleVisibility = output<void>();
  delete = output<void>();
  addProduct = output<void>();

  readonly assignedStation = computed(() => {
    const id = this.category().estacion_cocina_default_id;
    if (!id) return null;
    return this.kitchenStations().find((s) => s.id === id) ?? null;
  });

  onStationSelect(rawValue: string): void {
    const parsed = rawValue ? Number(rawValue) : null;
    this.stationChanged.emit(parsed && Number.isFinite(parsed) ? parsed : null);
  }
}
