import { Injectable, OnDestroy, PLATFORM_ID, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

@Injectable()
export class TickService implements OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  readonly currentTime = signal(Date.now());
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      this.timer = setInterval(() => this.currentTime.set(Date.now()), 1000);
    }
  }

  ngOnDestroy() {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
