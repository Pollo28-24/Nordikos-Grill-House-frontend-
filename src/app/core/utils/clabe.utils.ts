/**
 * Utilidades puras para validar y formatear CLABE interbancaria mexicana (18 dígitos).
 * Algoritmo oficial ABM / Banxico: pesos 3, 7, 1 repetidos sobre los primeros 17 dígitos.
 */
export function stripClabeSpaces(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/\D/g, '')
    .slice(0, 18);
}

export function formatClabeBlocks(raw: string | null | undefined): string {
  const digits = stripClabeSpaces(raw);
  if (!digits) return '';
  return digits.match(/.{1,4}/g)?.join(' ') ?? digits;
}

export function isValidMexicanClabe(raw: string | null | undefined): boolean {
  const digits = stripClabeSpaces(raw);
  if (!/^\d{18}$/.test(digits)) return false;

  const weights = [3, 7, 1];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const digit = Number(digits[i]);
    const weight = weights[i % 3];
    sum += (digit * weight) % 10;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === Number(digits[17]);
}
