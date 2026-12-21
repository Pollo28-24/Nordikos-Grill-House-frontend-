const LOWER_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'en', 'el', 'al']);

/**
 * Formatea nombres o direcciones solo para visualización (Title Case legible en español).
 * No altera el dato guardado en base de datos.
 */
export function toReadableTitleCase(raw: string | null | undefined): string {
  const clean = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!clean) return '';

  return clean
    .split(' ')
    .map((word, index) => {
      const lower = word.toLocaleLowerCase('es-MX');
      if (index > 0 && LOWER_CONNECTORS.has(lower)) {
        return lower;
      }
      // Preserva siglas muy cortas con dígitos o abreviaciones tipo "M1", "N/A", "Oax."
      if (/^[a-z0-9]\.$/i.test(word)) {
        return lower.toLocaleUpperCase('es-MX');
      }
      return lower.charAt(0).toLocaleUpperCase('es-MX') + lower.slice(1);
    })
    .join(' ');
}

/**
 * Formatea una oración o referencia con inicial en mayúscula sin deformar abreviaturas.
 */
export function toReadableSentence(raw: string | null | undefined): string {
  const clean = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!clean) return '';
  return clean.charAt(0).toLocaleUpperCase('es-MX') + clean.slice(1);
}

/**
 * Normaliza etiquetas visibles del canal de servicio ("Delivery" -> "A domicilio").
 */
export function formatServiceDisplayName(name: string | null | undefined): string {
  const clean = String(name ?? '').trim();
  if (!clean) return 'Pedido';
  if (/delivery|domicilio/i.test(clean)) return 'A domicilio';
  return clean;
}
