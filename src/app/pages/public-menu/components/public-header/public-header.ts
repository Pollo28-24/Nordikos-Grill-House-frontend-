import { Component, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule } from 'lucide-angular';
import { RouterLink } from '@angular/router';
import { AuthService } from '@auth/data-access/auth.services';
import { BRAND_FULL_NAME, BRAND_NAME } from '@core/constants/brand.constants';

@Component({
  selector: 'app-public-header',
  standalone: true,
  imports: [CommonModule, LucideAngularModule, RouterLink],
  templateUrl: './public-header.html',
})
export class PublicHeader {
  private authService = inject(AuthService);

  readonly brandName = BRAND_NAME;
  readonly brandFullName = BRAND_FULL_NAME;
  readonly mobileSearchOpen = signal(false);

  cartCount = input<number>(0);
  searchQuery = input<string>('');
  cartBumping = input<boolean>(false);
  dark = input<boolean>(false);

  onSearchChange = output<string>();
  onCartClick = output<void>();
  onUserClick = output<void>();

  protected headerTheme = computed(() =>
    this.dark()
      ? 'bg-[#14100c]/92 border-[#ffe8cc]/16 shadow-[0_6px_24px_rgba(0,0,0,0.35)]'
      : 'bg-[#F8F5EE]/92 border-[#E2D7B7]/60'
  );
  protected iconLinkTheme = computed(() =>
    this.dark()
      ? 'text-[#d1c4b4] hover:text-[#ffb300] hover:bg-white/10'
      : 'text-gray-700 hover:text-orange-600 hover:bg-orange-50'
  );
  protected logoTheme = computed(() =>
    this.dark() ? 'border-[#ffb300]/55 shadow-[0_4px_12px_rgba(0,0,0,0.45)]' : 'border-[#E2D7B7]/80'
  );
  protected titleTheme = computed(() => (this.dark() ? 'text-[#f7f0e6]' : 'text-gray-900'));
  protected subtitleTheme = computed(() => (this.dark() ? 'text-[#d1c4b4]' : 'text-gray-600'));
  protected searchIconTheme = computed(() => (this.dark() ? 'text-[#a99b8b]' : 'text-gray-500'));
  protected cartTheme = computed(() =>
    this.dark()
      ? 'bg-[#241c16] border-[#ffe8cc]/24 text-[#f7f0e6] hover:border-[#ffb300]/55 hover:bg-[#2e241c]'
      : 'bg-white border-[#E2D7B7]/80 hover:bg-gray-50 text-gray-800'
  );
  protected badgeBorderTheme = computed(() => (this.dark() ? 'border-[#14100c]' : 'border-[#F8F5EE]'));

  get isAuthenticated() {
    return this.authService.isAuthenticated() ?? false;
  }

  get isActiveStaff() {
    return this.authService.isActiveStaff();
  }

  get isCustomer() {
    return this.authService.isCustomer();
  }

  handleSearch(event: Event) {
    const target = event.target as HTMLInputElement;
    this.onSearchChange.emit(target.value);
  }

  clearSearch() {
    this.onSearchChange.emit('');
  }

  toggleMobileSearch() {
    this.mobileSearchOpen.update(v => !v);
  }
}
