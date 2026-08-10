import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class FontService {
  private fontsLoaded = false;
  private fontBuffers: Record<string, string> = {}; // mapea el nombre del archivo al string base64

  async loadFonts(): Promise<Record<string, string>> {
    if (this.fontsLoaded) {
      return this.fontBuffers;
    }

    const fontsToLoad = [
      { name: 'PlayfairDisplay-Bold.ttf', url: '/assets/fonts/PlayfairDisplay-Bold.ttf' },
      { name: 'Inter-Regular.ttf', url: '/assets/fonts/Inter-Regular.ttf' },
      { name: 'Inter-SemiBold.ttf', url: '/assets/fonts/Inter-SemiBold.ttf' }
    ];

    const promises = fontsToLoad.map(async (font) => {
      try {
        const response = await fetch(font.url);
        if (!response.ok) {
          throw new Error(`Failed to fetch font from ${font.url}. HTTP status: ${response.status}`);
        }
        const blob = await response.blob();
        const base64 = await this.blobToBase64(blob);
        this.fontBuffers[font.name] = base64;
      } catch (err) {
        console.error(`[FontService] Error cargando fuente ${font.name}:`, err);
        throw err;
      }
    });

    await Promise.all(promises);
    this.fontsLoaded = true;
    return this.fontBuffers;
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string;
        // Extraemos solo el string base64 omitiendo el prefijo "data:application/octet-stream;base64,"
        const base64Data = result.split(',')[1];
        resolve(base64Data);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
}
