export type ScheduleOpenState = 'open' | 'closed' | 'unknown';

export interface DayScheduleEntry {
  abierto?: boolean;
  apertura?: string;
  cierre?: string;
  open?: string;
  close?: string;
}

export type WeeklySchedule = Record<string, DayScheduleEntry>;

export interface StoreScheduleEvaluation {
  state: ScheduleOpenState;
  hasSchedule: boolean;
  isOpen: boolean;
  todayLabel: string | null;
  chipLabel: string;
  nextOpenSentence: string | null;
  nextOpenLabel: string | null;
}

export const SCHEDULE_DAY_KEYS_ISO = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const SCHEDULE_DAY_KEYS_ES = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'] as const;
export const SCHEDULE_DAY_LABELS_ES: Record<(typeof SCHEDULE_DAY_KEYS_ISO)[number], string> = {
  mon: 'Lunes',
  tue: 'Martes',
  wed: 'Miércoles',
  thu: 'Jueves',
  fri: 'Viernes',
  sat: 'Sábado',
  sun: 'Domingo',
};

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Formatea una hora 24h ("19:00", "23:00", "00:00") a formato 12h en español de México ("7:00 p. m.").
 */
export function formatTime12hEsMx(hhmm: string): string {
  const match = TIME_RE.exec((hhmm || '').trim());
  if (!match) return hhmm;
  const h24 = Number(match[1]);
  const min = match[2];
  const suffix = h24 >= 12 ? 'p. m.' : 'a. m.';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${min} ${suffix}`;
}

function getDayEntry(horarios: WeeklySchedule, idx: number): DayScheduleEntry | null {
  const normIdx = ((idx % 7) + 7) % 7;
  const kIso = SCHEDULE_DAY_KEYS_ISO[normIdx];
  const kEs = SCHEDULE_DAY_KEYS_ES[normIdx];
  const kNum = String(normIdx + 1);
  return horarios[kIso] || horarios[kEs] || horarios[kNum] || null;
}

function getOpenClose(entry: DayScheduleEntry | null): { open: string; close: string } | null {
  if (!entry) return null;
  const open = (entry.apertura || entry.open || '').trim();
  const close = (entry.cierre || entry.close || '').trim();
  if (!TIME_RE.test(open) || !TIME_RE.test(close)) return null;
  return { open, close };
}

function getLocalClock(now: Date, tz: string): { dayIdx: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz || 'America/Mexico_City',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const weekday = (parts.find(p => p.type === 'weekday')?.value || 'Mon').toLowerCase().slice(0, 3);
  const hour = parts.find(p => p.type === 'hour')?.value || '00';
  const minute = parts.find(p => p.type === 'minute')?.value || '00';
  const dayIdx = Math.max(0, SCHEDULE_DAY_KEYS_ISO.indexOf(weekday as (typeof SCHEDULE_DAY_KEYS_ISO)[number]));
  const hhmm = `${hour === '24' ? '00' : hour}:${minute}`;
  return { dayIdx, hhmm };
}

/**
 * Función pura que evalúa el estado del restaurante usando intervalo semiabierto [apertura, cierre).
 * Soporta rangos que cruzan medianoche y trata horarios null/vacíos como 'unknown' (nunca 'Abierto').
 */
export function isStoreOpen(
  horarios: WeeklySchedule | null | undefined,
  now: Date = new Date(),
  tz: string = 'America/Mexico_City'
): ScheduleOpenState {
  return evaluateStoreSchedule(horarios, now, tz).state;
}

export function evaluateStoreSchedule(
  horarios: WeeklySchedule | null | undefined,
  now: Date = new Date(),
  tz: string = 'America/Mexico_City'
): StoreScheduleEvaluation {
  if (!horarios || typeof horarios !== 'object' || Object.keys(horarios).length === 0) {
    return {
      state: 'unknown',
      hasSchedule: false,
      isOpen: true,
      todayLabel: null,
      chipLabel: 'Pedidos en línea activos',
      nextOpenSentence: null,
      nextOpenLabel: null,
    };
  }

  const { dayIdx, hhmm } = getLocalClock(now, tz);

  // 1) Revisar ventana de ayer que cruce medianoche
  const prevEntry = getDayEntry(horarios, dayIdx - 1);
  const prevTimes = prevEntry?.abierto === false ? null : getOpenClose(prevEntry);
  if (prevTimes && prevTimes.open > prevTimes.close && hhmm < prevTimes.close) {
    const closeFmt = formatTime12hEsMx(prevTimes.close);
    return {
      state: 'open',
      hasSchedule: true,
      isOpen: true,
      todayLabel: `${formatTime12hEsMx(prevTimes.open)} – ${closeFmt}`,
      chipLabel: `Abierto · Cierra a las ${closeFmt}`,
      nextOpenSentence: null,
      nextOpenLabel: null,
    };
  }

  // 2) Evaluar el día actual [apertura, cierre)
  const todayEntry = getDayEntry(horarios, dayIdx);
  const todayTimes = getOpenClose(todayEntry);
  const todayClosed = todayEntry?.abierto === false || !todayTimes;

  let openNow = false;
  let todayLabel: string | null = null;

  if (todayEntry?.abierto === false) {
    openNow = false;
    todayLabel = 'Hoy cerrado';
  } else if (todayTimes) {
    todayLabel = `${formatTime12hEsMx(todayTimes.open)} – ${formatTime12hEsMx(todayTimes.close)}`;
    if (todayTimes.open < todayTimes.close) {
      openNow = hhmm >= todayTimes.open && hhmm < todayTimes.close;
    } else if (todayTimes.open > todayTimes.close) {
      openNow = hhmm >= todayTimes.open;
    } else {
      openNow = false;
    }
  } else {
    return {
      state: 'unknown',
      hasSchedule: false,
      isOpen: true,
      todayLabel: null,
      chipLabel: 'Pedidos en línea activos',
      nextOpenSentence: null,
      nextOpenLabel: null,
    };
  }

  if (openNow && todayTimes) {
    const closeFmt = formatTime12hEsMx(todayTimes.close);
    return {
      state: 'open',
      hasSchedule: true,
      isOpen: true,
      todayLabel,
      chipLabel: `Abierto · Cierra a las ${closeFmt}`,
      nextOpenSentence: null,
      nextOpenLabel: null,
    };
  }

  // Calcular próxima apertura
  let nextOpenSentence: string | null = null;
  if (!todayClosed && todayTimes && hhmm < todayTimes.open) {
    nextOpenSentence = `Abrimos hoy a las ${formatTime12hEsMx(todayTimes.open)}`;
  } else {
    for (let offset = 1; offset <= 7; offset++) {
      const entry = getDayEntry(horarios, dayIdx + offset);
      const times = entry?.abierto === false ? null : getOpenClose(entry);
      if (times) {
        const dayWord = offset === 1 ? 'mañana' : `el ${SCHEDULE_DAY_KEYS_ES[(dayIdx + offset) % 7]}`;
        nextOpenSentence = `Abrimos ${dayWord} a las ${formatTime12hEsMx(times.open)}`;
        break;
      }
    }
  }

  const chipLabel = nextOpenSentence ? `Cerrado · ${nextOpenSentence}` : 'Cerrado';
  return {
    state: 'closed',
    hasSchedule: true,
    isOpen: false,
    todayLabel,
    chipLabel,
    nextOpenSentence,
    nextOpenLabel: nextOpenSentence,
  };
}
