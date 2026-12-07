# Registro Operativo de Cuentas, Servicios y Configuración — Nórdikos Grill House

> **Regla de seguridad estricta:** Este documento es un inventario auditable del sistema. **NUNCA** guardar aquí contraseñas, App Passwords, tokens JWT, `service_role`, `Secret Key` de Turnstile ni secretos reales. Solo se registra qué cuenta, en qué servicio se creó, con qué parámetros públicos opera y dónde se configuran los secretos.

---

## 1. Correo Operativo Central de la Empresa

- **Correo:** `nordicosgrillhouse@gmail.com`
- **Titular / Perfil:** Hernandez Backhoff Hernandez
- **Propósito exclusivo:** Cuenta técnica del restaurante para registrar y administrar servicios externos (Gmail SMTP transaccional, Cloudflare Turnstile y futuros servicios como Brevo/Resend cuando el restaurante cuente con dominio propio). **No** se mezcla con las cuentas personales de los administradores (`maelu080@gmail.com` y `mbackhoffhernandez@gmail.com`).

---

## 2. Inventario de Servicios y Sitios Configurados

| Servicio | Cuenta / Identificador | Estado Actual | Configuración / Parámetros | Dónde viven sus secretos |
| :--- | :--- | :--- | :--- | :--- |
| **GitHub** | `Pollo28-24/Nordikos-Grill-House-frontend-` | Activo | Flujo por PR hacia `main` (`PR #10` 2C-1, `PR #11` 2C-2/2C-3, `PR #12` acceso `/menu` y cierre 2C). | Acceso GitHub del propietario |
| **Vercel** | Proyecto `nordikos-grill-house-frontend` (`prj_8eRink9giK000kTl4S2KQ9SnhWCS`) | Activo (Production `READY`) | URL pública: `https://nordikos-grill-house-frontend.vercel.app`. Rama `main`. | Dashboard Vercel (cuenta `maelu080-2709`) |
| **Supabase** | Proyecto `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, Org `Pollo_sueño FREE`) | Activo (30 migraciones al cerrar Etapa 2C) | API URL: `https://dbltmjhhukhjrhyvurlo.supabase.co`. Edge Functions activas (`verify_jwt=false`): `crear-cuenta-personal`, `gestionar-personal`. Custom Access Token Hook (`privado.custom_access_token_hook`) habilitado. | Dashboard Supabase + CLI local |
| **Gmail SMTP (Google)** | `nordicosgrillhouse@gmail.com` | **Activo en Supabase Dashboard** | Host `smtp.gmail.com`, Puerto `465` (SSL/TLS), Username & Sender `nordicosgrillhouse@gmail.com`, Sender name `Nórdikos Grill House`. Límite gratuito sin dominio propio: ~500 correos/día. *(El banner amarillo "personal SMTP" en Supabase es meramente informativo).* | Verificación 2FA + App Password en Google Account (`nordicosgrillhouse@gmail.com`) guardada en Supabase `Authentication -> Emails -> SMTP Settings` |
| **Cloudflare Turnstile** | Widget `Nordikos Grill House` (registrado con `nordicosgrillhouse@gmail.com`) | **Activo en Angular y Attack Protection** | Modo `Managed` (gratis), Pre-clearance OFF. Hostnames permitidos: `nordikos-grill-house-frontend.vercel.app`, `localhost`. **`Site Key` pública:** `0x4AAAAAAGkz3xzDuM-honLV`. Attack Protection encendido en Supabase Dashboard con proveedor `Turnstile by Cloudflare`. | `Site Key` pública en Angular `environment*`; `Secret Key` privada SOLO en Supabase `Authentication -> Attack Protection` (nunca en Git) |
| **Brevo / Resend** | `nordicosgrillhouse@gmail.com` | **Diferido (cuando exista dominio `.com`/`.mx`)** | En espera de dominio propio verificado (`SPF` + `DKIM` + `DMARC`) para evitar marcas de Spam/DMARC al remitir desde `@gmail.com`. | — |
| **Google Cloud OAuth 2.0** | — | **Excluido de Etapa 2C** | Descartado por ahora: sin dominio propio verificable en Google Search Console, modo Testing limita a 100 testers manuales y expiración de 7 días. | — |

---

## 3. Registro de Cambios en Supabase Auth Dashboard

### Estado requerido durante Etapa 2B (antes de desplegar código 2C)
- `Sign In / Providers -> User Signups`:
  - `Allow new users to sign up`: **OFF** recomendado hasta desplegar 2C-2 (la Edge Function `crear-cuenta-personal` usa `service_role` y funciona igual).
  - `Confirm email`: **ON**.
  - `Allow manual linking`: **OFF**.
  - `Allow anonymous sign-ins`: **OFF**.
- `Sign In / Providers -> Email`:
  - `Enable email provider`: **ON**.
  - `Secure email change`: **ON**.
  - `Secure password change`: **ON**.
  - `Require current password when updating`: **OFF** (requerido hasta añadir campo de clave actual o flujo nonce en Angular).
  - `Prevent use of leaked passwords`: **OFF** (bloqueado por Plan `FREE` de Supabase).
  - `Minimum password length`: **`8`**.
  - `Password requirements`: **`Lowercase, uppercase letters and digits`** (sin símbolos obligatorios todavía para alinear con `change-password.ts`).
  - `Enable magic links and email OTP`: **OFF** hasta desplegar 2C-2.
- `Emails -> SMTP Settings`: **`Enable custom SMTP` en OFF** hasta cargar la App Password real de `nordicosgrillhouse@gmail.com` en 2C-2.
- `URL Configuration`:
  - `Site URL`: `https://nordikos-grill-house-frontend.vercel.app`
  - `Redirect URLs`: `https://nordikos-grill-house-frontend.vercel.app/**`, `http://localhost:4200/**`
- `Attack Protection`:
  - `Enable Captcha protection`: **OFF** **ESTRICTO** hasta desplegar el widget Turnstile en Angular (si se enciende antes, bloquea el login de los administradores).

### Estado objetivo al finalizar despliegue de Etapa 2C (Verificado en Dashboard)
1. **Emails -> SMTP Settings**: `Enable custom SMTP = ON` (`smtp.gmail.com`, puerto `465` SSL/TLS, usuario y remitente `nordicosgrillhouse@gmail.com`, `App Password` configurada).
2. **Emails -> Email Templates (Diseño Nórdikos Dark/Amber con `{{ .Token }}`)**:
   - `Confirm signup`: código OTP de 6 dígitos (`{{ .Token }}`) para `/auth/verify-otp`.
   - `Reset password`: código OTP de 6 dígitos (`{{ .Token }}`) para `/auth/forgot-password`.
   - `Reauthentication`: código OTP de 6 dígitos (`{{ .Token }}`) para respaldo ante operaciones sensibles en `/mi-perfil` y `/mi-cuenta`.
   - `Invite user`, `Magic link or OTP` y `Change email address`: plantillas HTML uniformes de marca configuradas.
3. **Sign In / Providers (`Email` + `User Signups`)**:
   - `Allow new users to sign up = ON` (toda alta pública crea `rol = 'cliente'`, `tipo_cuenta = 'cliente'` y solo vincula `public.clientes` al confirmar `email_confirmed_at`).
   - `Confirm email = ON`, `Enable magic links and email OTP = ON`, `Email OTP expiration = 600` (10 min), `Email OTP length = 6` dígitos.
   - `Require current password when updating = ON` y `Secure password change = OFF` recomendados para cambio ágil con `contraseña actual` en `/mi-perfil` y `/mi-cuenta` (con respaldo automático a `reauthenticate()` + OTP de 6 dígitos si `Secure password change` se mantiene activo).
   - `Allow anonymous sign-ins = OFF` (invitados piden directo por `/menu` sin crear usuarios auth).
4. **Attack Protection**:
   - `Enable Captcha protection = ON` con proveedor `Turnstile by Cloudflare` y `Secret Key` guardada únicamente en Dashboard.
5. **Authentication -> Hooks (Etapa 2C-3)**:
   - `Customize Access Token (JWT) Claims hook` = **ENABLED** apuntando a `privado.custom_access_token_hook` (fail-open, lee `public.perfiles`; nunca hacer `DROP FUNCTION` mientras el hook permanezca activo en Dashboard).
6. **Próximo hito en la hoja de ruta del proyecto:** **Fase 2 (Cajas, Arqueo Ciego y Split Bill)**.

---

## 4. Auditoría de Cuentas en `auth.users` / `public.perfiles` (`2026-12-07`, post-limpieza)

Con autorización explícita del propietario, el `2026-12-07` se eliminaron de `auth.users` (y por cascada de `public.perfiles`) las **8 cuentas `pendiente` viejas** (`5` correos desechables de prueba y `3` cuentas inactivas con `0` referencias en auditoría y eventos).

**Estado verificado en remoto tras la limpieza (`total_auth_users = 2`, `total_perfiles = 2`):**
1. `maelu080@gmail.com` (`ed9c43a2-914a-4bf4-9b01-c009a98d096e`) — `uriel`, `rol = 'admin'`, `activo = true`, `tipo_cuenta = 'personal'`, `debe_cambiar_clave = false`.
2. `mbackhoffhernandez@gmail.com` (`33a4e52c-0b2a-41be-a958-79576fdf83f7`) — `rol = 'admin'`, `activo = true`, `tipo_cuenta = 'personal'`, `debe_cambiar_clave = false`.
