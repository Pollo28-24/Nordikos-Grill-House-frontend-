import { AbstractControl, ValidationErrors } from '@angular/forms';

export const PASSWORD_POLICY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/;

export interface PasswordPolicyStatus {
  hasMinLength: boolean;
  hasUpperAndLower: boolean;
  hasDigit: boolean;
}

export function evaluatePasswordPolicy(password: string): PasswordPolicyStatus {
  return {
    hasMinLength: password.length >= 8,
    hasUpperAndLower: /[a-z]/.test(password) && /[A-Z]/.test(password),
    hasDigit: /\d/.test(password),
  };
}

export function passwordsMatchValidator(group: AbstractControl): ValidationErrors | null {
  const newPassword = group.get('newPassword')?.value as string | undefined;
  const confirmPassword = group.get('confirmPassword')?.value as string | undefined;
  if (!newPassword || !confirmPassword) return null;
  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

export function mapPasswordUpdateError(
  error: { message?: string } | null | undefined,
  hasNonce = false
): string {
  const lower = error?.message?.toLowerCase() ?? '';
  if (lower.includes('same password') || lower.includes('different from')) {
    return 'La nueva contraseña debe ser diferente a la actual.';
  }
  if (
    hasNonce &&
    (lower.includes('nonce') ||
      lower.includes('expired') ||
      lower.includes('invalid') ||
      lower.includes('token'))
  ) {
    return 'Código inválido o expirado. Solicita uno nuevo.';
  }
  if (
    lower.includes('current password') ||
    lower.includes('invalid login credentials') ||
    lower.includes('invalid_credentials')
  ) {
    return 'La contraseña actual es incorrecta.';
  }
  if (lower.includes('captcha')) {
    return 'La verificación de seguridad falló o expiró. Recarga el widget e intenta nuevamente.';
  }
  if (lower.includes('rate limit')) {
    return 'Demasiados intentos seguidos. Espera un momento antes de intentar de nuevo.';
  }
  return error?.message || 'No se pudo actualizar la contraseña.';
}
