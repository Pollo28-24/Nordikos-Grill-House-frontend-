# DESIGN.md — Nórdicos Grill House (Sistema Interno)

> **Modo de superficie:** `Operate` (precisión, sobriedad operativa, escaneabilidad instantánea, cero ruido decorativo).  
> **Prioridad de dispositivos:** Mobile-First (`390px` en mano durante turno / Capacitor Android) -> Tablet (`768px` barra / cocina) -> Desktop (`1440px` caja y administración).

---

## 1. Principios de Diseño Operativo

1. **Cero fricción en turno pico:** El staff opera con una mano, bajo estrés y con poca luz. Toda acción principal vive en la zona del pulgar y responde al instante.
2. **Identidad Obsidian Hearth:** Conserva la personalidad oscura y cálida de Nórdicos Grill House (`#FFB300` como único acento de acción primaria), pero reemplaza gradientes decorativos, glassmorphism innecesario y bordes multicolores por capas sólidas de alto contraste y líneas divisorias sutiles (`hairline`).
3. **Números alineados:** Todo precio, cantidad, conteo, folio, temporizador, OTP o PIN usa `font-variant-numeric: tabular-nums`. `font-mono` se reserva exclusivamente para códigos técnicos (OTP, PIN, folios).
4. **Cero regresiones:** El rediseño cambia presentación y ergonomía sin alterar la lógica de negocio, guardas RBAC, RPCs de Supabase, IndexedDB (`idb`), impresión Bluetooth ESC/POS, `isPlatformBrowser()`, la separación `visible` vs `disponible` ni los snapshots inmutables en `order_items`.

---

## 2. Sistema de Color (Obsidian Hearth)

Definidos como tokens en `@theme` dentro de `src/styles.css` (`--color-ops-*`), conviviendo sin colisión con los tokens públicos `--color-nord-*`:

| Token | Valor | Uso |
|---|---|---|
| `--color-ops-bg` | `#0B0B0D` | Lienzo base de vistas internas y auth |
| `--color-ops-surface` | `#131316` | Tarjetas principales, header, bottom-nav, formularios |
| `--color-ops-elevated` | `#1B1B20` | Dropdowns, drawers, toasts, controles secundarios |
| `--color-ops-hover` | `#222228` | Estados hover sobre superficies elevadas |
| `--color-ops-border` | `rgba(255, 255, 255, 0.08)` | Bordes hairline estándar |
| `--color-ops-border-strong` | `rgba(255, 255, 255, 0.14)` | Bordes de inputs, modales y separación de jerarquía |
| `--color-ops-text` | `#F4F4F5` | Texto principal |
| `--color-ops-text-muted` | `#A1A1AA` | Texto secundario, etiquetas de soporte |
| `--color-ops-text-subtle` | `#71717A` | Placeholders y estados deshabilitados |
| `--color-ops-accent` | `#FFB300` | Acción primaria, foco, ítem activo |
| `--color-ops-accent-hover` | `#FFC233` | Hover de acción primaria (solo puntero fino) |
| `--color-ops-accent-fg` | `#09090B` | Texto e íconos sobre fondo `#FFB300` |

### Semánticos
- **Success:** `#10B981` (superficie `emerald-500/12`, borde completo `emerald-500/25`)
- **Warning:** `#F59E0B` (superficie `amber-500/12`, borde completo `amber-500/25`)
- **Danger:** `#EF4444` (superficie `red-500/12`, borde completo `red-500/25`)
- **Info:** `#38BDF8` (superficie `sky-500/12`, borde completo `sky-500/25`)

---

## 3. Tipografía y Densidad

- **Familia única:** `Inter` (`--font-sans`) para títulos, navegación, botones, tablas y formularios.
- **Escala fija en `rem`** (ratio compacto `1.125–1.2`, evitando `clamp()` exagerados en paneles operativos).
- **Inputs anti-zoom iOS:** En dispositivos táctiles (`@media (pointer: coarse)`), todo `input`, `textarea` y `select` tiene `font-size: 16px` mínimo (`text-base sm:text-sm`).

---

## 4. Ergonomía Móvil, Capacitor y Motion (`emil-design-eng` + `mobile-native`)

- **Targets táctiles:** Mínimo `44x44px` en todo botón, enlace de navegación, toggle y fila interactiva.
- **Viewport y Safe Areas:** `100dvh` en shells internos/auth, `viewport-fit=cover` y padding con `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)`.
- **Touch nativo:** `-webkit-tap-highlight-color: transparent`, `overscroll-behavior-y: none`, `touch-action: manipulation`, `:hover` condicionado a puntero fino (default Tailwind v4) y feedback táctil `:active { transform: scale(0.97) }` en `100–160ms` con `--ease-out-ui: cubic-bezier(0.23, 1, 0.32, 1)`.
- **Regla estricta de animación:** CERO animaciones en clics repetitivos de POS/KDS ni atajos de teclado; cero `animate-bounce` en badges; respetar siempre `@media (prefers-reduced-motion: reduce)`.
- **Prohibiciones de superficie:** Sin kickers/eyebrows sobre títulos, sin tarjetas anidadas innecesarias, sin barras laterales de acento de un solo lado (`border-l-4` neón), sin texto gris sobre botones de color (`[gray-on-color]`), sin glassmorphism decorativo en formularios.

---

## 5. Mapa de Oleadas de Rediseño

- **Oleada 1 (Base y Shell):** `DESIGN.md`, `index.html`, `styles.css` (`--color-ops-*` y `.ops-*`), `app-navbar` (bottom nav móvil + header desktop + drawer organizado), `app-toast`, `app-confirm-dialog`, `/home`, `/mi-perfil`, `/auth/*`.
- **Oleada 2 (Operación POS en Vivo):** `/orders/new` (`browse` + `cart`), `/orders/by-service`, `/orders/requests`, `/orders/:id`, `/tables`.
- **Oleada 3 (Cocina, Impresión, Caja y Reparto):** `/kds`, `/print-station` (controles Bluetooth ESC/POS intactos), `/cash-register`, `/delivery`.
- **Oleada 4 (Administración Operativa):** `/inventory`, `/sales`, `/marketing`, `/staff`.
- **Oleada 5 (Catálogo — Diferido al final por decisión de producto):** `/products`, `/categories`, `/manageModifiers/categories`, `/manageModifiers/items`.

### Rutas y Capacidades Intocables
- **Públicas:** `/landing`, `/mi-cuenta`.
- **Técnicas:** RPCs de Supabase (ej. `accept_order_request`), persistencia offline `idb`, impresión Bluetooth ESC/POS, guards `isPlatformBrowser()`, distinción `visible` vs `disponible` e inmutabilidad de `order_items`.

---

## 6. Menú Público (`/menu` — Brasa Nocturna / Obsidian Ember)

> **Modo de superficie:** `Experience` + `Persuade` con ergonomía de pedido rápido (intuitivo para clientes no técnicos, móvil primero `390px` → `768px` → `1440px`).

### Jerarquía de 4 Superficies
| Nivel | Color | Uso |
|---|---|---|
| Lienzo base | `#14100c` | Fondo con `MenuBackground` («Brasa nocturna» CSS puro, sin JS ni imágenes) |
| Modal / Drawer | `#16110e` | Contenedores de `product-detail-modal`, `public-cart`, `public-checkout`, `public-orders-modal` |
| Superficie interactiva | `#1f1813` | Cards de producto, filas de opciones, ítems de carrito y tarjetas de paso |
| Elevado / Selección | `#292019` / `#2b1d12` | Hover en puntero fino, opción seleccionada (`border-[#ffb300]/70`) y barras internas |

### Tipografía, Color y Acento
- **2 familias cargadas en `index.html`:** `Playfair Display` (`font-serif`) para el wordmark `Nórdikos`, encabezados de categoría, título del platillo en modal y confirmación de pedido; `Inter` (`font-sans`) con `tabular-nums` en todo precio, descuento, cantidad, conteo y folio.
- **Acento fuego-oro:** gradiente `from-[#ff6a00] to-[#ffb300]` con texto carbón `#14100c` en CTAs primarios y chips activos; semánticos oscuros de alto contraste (`emerald` para completo/ahorro/WhatsApp, `amber` para requerido pendiente/QR, `sky` para preparación, `red` para error/eliminación).
- **Inputs anti-zoom iOS:** `text-base sm:text-sm` (o `sm:text-xs` solo donde aplique) con `caret-[#ffb300]` y foco visible.

### Motion GPU-Only (`src/styles.css`)
- **Animaciones reales** que reemplazan clases inexistentes (`animate-in`, `zoom-in-95`, `slide-in-from-right`, `animate-slide-up`):
  - `.menu-backdrop-enter` (`200ms var(--ease-out-ui)`)
  - `.menu-sheet-enter` (bottom-sheet `translate3d(0, 100%, 0) → 0` en `300ms var(--ease-drawer)` en móvil; `scale(0.96) translateY(8px) → none` en `220ms` en escritorio)
  - `.menu-drawer-enter` (`translate3d(100%, 0, 0) → 0` en `280ms var(--ease-drawer)`)
  - `.menu-modal-enter` (`scale(0.96) translateY(8px) → none` en `220ms var(--ease-out-ui)`)
  - `.menu-step-enter` (`translateY(6px) opacity: 0 → 1` en `180ms var(--ease-out-ui)`)
- **Disciplina:** transiciones explícitas (cero `transition-all`), sombras con offset vertical real (cero halos `0 0 Xpx`), cero emojis sustituyendo íconos Lucide y degradación automática a fade de `140ms` bajo `@media (prefers-reduced-motion: reduce)`.

### Contratos Preservados en `/menu`
- Sesiones QR (`QrTableSessionService`, incluyendo `unida_a_mesa_id` / `mesa_principal_numero` en banners).
- Cuenta cliente (`/mi-cuenta`), acceso invitado sin fricción y atajo staff (`/home`).
- `PricingEngine`, `ValidationEngine`, `PublicCartService` v2 versionado SSR-safe, `visible_menu_web` y reglas de GPS/referencias/cupones/fidelidad.


## 7. Tokens Centralizados y Estándares de `/menu` (Fase 2)

- **Espaciado:** `4, 8, 12, 16, 24, 32 px` (`--menu-sp-*` en `src/styles.css`). Modales con `16px` padding en móvil y `24px` en tablet/escritorio.
- **Radios (3 únicos):** `12px` controles/chips/inputs (`--menu-radius-control`), `16px` tarjetas (`--menu-radius-card`), `24px` modales (`--menu-radius-modal`).
- **Alturas:** Controles `44px` en táctil / `40px` en escritorio (`>=1024px`). CTA principal `52px` en móvil / `48px` en escritorio.
- **Botones (3 únicos estilos):** `.menu-btn-primary` (gradiente naranja contenido `#ff7a14 → #ffb300` con sombra discreta), `.menu-btn-secondary` (contorno), `.menu-btn-tertiary` (texto).
- **Contraste AA:** Texto primario `#f7f0e6`, secundario `#d1c4b4`, ayuda/placeholder `#a99b8b`, bordes interactivos `rgba(255, 232, 204, 0.24)`.
- **Responsive unificado:** `<640px` 2 columnas + bottom sheet + barra flotante; `640–1023px` 3 columnas + diálogo centrado; `>=1024px` `max-w-[1280px]` + carrito lateral fijo derecho (`380px`).
- **Flujo de checkout:** Paso 1 con CTA explícito `Continuar`, Paso 2 sin tarjetas anidadas + un único bloque consolidado de estado de ubicación (`aria-live`) + mapa Leaflet/OSM + bloqueo real fuera de cobertura o bajo el mínimo, Paso 3 con resumen completo + revalidación + diálogo final + idempotencia, Paso 4 `CheckoutSuccessStep` reactivado y pantalla de error con reintento seguro.
