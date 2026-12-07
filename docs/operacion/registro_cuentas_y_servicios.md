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
| **GitHub** | `Pollo28-24/Nordikos-Grill-House-frontend-` | Activo | Rama protegida / flujo por PR hacia `main` (`6d8463f`, PR #7 abierto). | Acceso GitHub del propietario |
| **Vercel** | Proyecto `nordikos-grill-house-frontend` (`prj_8eRink9giK000kTl4S2KQ9SnhWCS`) | Activo (Production `READY`) | URL pública: `https://nordikos-grill-house-frontend.vercel.app`. Rama `main`. | Dashboard Vercel (cuenta `maelu080-2709`) |
| **Supabase** | Proyecto `Nordikos_Grill_House` (`dbltmjhhukhjrhyvurlo`, Org `Pollo_sueño FREE`) | Activo (26 migraciones aplicadas) | API URL: `https://dbltmjhhukhjrhyvurlo.supabase.co`. Edge Functions activas (`verify_jwt=false`): `crear-cuenta-personal`, `gestionar-personal`. | Dashboard Supabase + CLI local |
| **Gmail SMTP (Google)** | `nordicosgrillhouse@gmail.com` | **Pendiente de creación por el dueño (Etapa 2C)** | Host `smtp.gmail.com`, Puerto `465` (SSL/TLS), Username & Sender `nordicosgrillhouse@gmail.com`, Sender name `Nórdikos Grill House`. Límite gratuito sin dominio propio: ~500 correos/día. | Verificación 2FA + App Password (`Supabase Nordikos`) en Google Account -> pegado luego en Supabase `Authentication -> Emails -> SMTP Settings` |
| **Cloudflare Turnstile** | Cuenta registrada con `nordicosgrillhouse@gmail.com` | **Pendiente de creación por el dueño (Etapa 2C)** | Widget recomendado: `Nordikos Grill House Web` (Modo `Managed`, gratis). Hostnames permitidos: `nordikos-grill-house-frontend.vercel.app` y `localhost`. No requiere dominio DNS propio. | `Site Key` pública en Angular `environment*`; `Secret Key` privada SOLO en Supabase `Authentication -> Attack Protection` |
| **Brevo / Resend** | `nordicosgrillhouse@gmail.com` | **Diferido (cuando exista dominio `.com`/`.mx`)** | En espera de dominio propio verificado (`SPF` + `DKIM` + `DMARC`) para evitar marcas de Spam/DMARC al remitir desde `@gmail.com`. | — |
| **Google Cloud OAuth 2.0** | — | **Excluido de Etapa 2C** | Descartado por ahora: sin dominio propio verificable en Google Search Console, modo Testing limita a 100 testers manuales y expiración de 7 días. | — |

---

## 3. Registro de Cambios en Supabase Auth Dashboard

### Estado requerido durante Etapa 2B (antes de desplegar código 2C)
- `Sign In / Providers -> User Signups`:
  - `Allow new users to sign up`: **OFF** recomendado mientras no se despliegue 2C-2 (la Edge Function `crear-cuenta-personal` usa `service_role` y funciona igual).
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
- `Emails -> SMTP Settings`: **`Enable custom SMTP` en OFF** hasta cargar la App Password real de `nordicosgrillhouse@gmail.com`.
- `URL Configuration`:
  - `Site URL`: `https://nordikos-grill-house-frontend.vercel.app`
  - `Redirect URLs`: `https://nordikos-grill-house-frontend.vercel.app/**`, `http://localhost:4200/**`
- `Attack Protection`:
  - `Enable Captcha protection`: **OFF** **ESTRICTO** hasta desplegar el widget Turnstile en Angular (si se enciende antes, bloquea el login de los administradores).

### Estado objetivo al finalizar despliegue de Etapa 2C-2
- `SMTP Settings`: `Enable custom SMTP = ON` (`smtp.gmail.com:465`, `nordicosgrillhouse@gmail.com`).
- `User Signups`: `Allow new users to sign up = ON`, `Confirm email = ON`.
- `Email`: `Enable magic links and email OTP = ON`, `Email OTP expiration = 600` segundos (10 min), `Email OTP length = 6` u `8` dígitos (alineado con `verify-otp.ts`), plantillas con `{{ .Token }}`.
- `Attack Protection`: `Enable Captcha protection = ON` (Cloudflare Turnstile Secret Key).

---

## 4. Auditoría de Cuentas en `auth.users` / `public.perfiles` (Snapshot `2026-12-07`)

### Cuentas de Administración Activas (INTOCABLES)
1. `maelu080@gmail.com` (`ed9c43a2-914a-4bf4-9b01-c009a98d096e`) — `uriel`, `rol = 'admin'`, `activo = true`, `31` refs `registros_auditoria`, `67` refs `eventos_pedido`.
2. `mbackhoffhernandez@gmail.com` (`33a4e52c-0b2a-41be-a958-79576fdf83f7`) — `rol = 'admin'`, `activo = true`, `1` ref `registros_auditoria`, `2` refs `eventos_pedido`.

### Otras 8 Cuentas `pendiente` / `activo = false` Detectadas (`0` refs auditoría, `0` refs eventos)
- **Correos temporales desechables (5):**
  - `dayas36038@isfew.com` (`8332fc40-b74e-4698-a677-e206116bce12`, "uriel")
  - `sileper128@isfew.com` (`811670e6-befa-4856-9450-c9aab18f3308`, "")
  - `pipaki9209@duoley.com` (`bd6d98f8-03db-41ad-aebb-83165cd1a9fb`, "mary")
  - `tejiye3412@exahut.com` (`d62d974a-c527-476d-912c-332aa3c5c982`, "tomas")
  - `vapahik275@exahut.com` (`565c073c-5cfa-4aac-8fc5-9abbf1b935cb`, "mary")
- **Correos reales/institucionales (3 — confirmar antes de borrar):**
  - `lyzcaro@hotmail.com` (`e12423d5-7825-4a60-a25c-a137330efaa6`, "Liz", email no confirmado)
  - `teojomulcomuni@gmail.com` (`34d27039-a143-446d-b4d2-f63ad369374d`, "Mary", último login `2026-03-27`)
  - `utti232005@utvco.edu.mx` (`0683cfae-3b9e-45b4-be22-b10ecf806467`, "", último login `2026-03-17`)
