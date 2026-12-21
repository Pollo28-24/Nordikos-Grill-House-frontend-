import { evaluateStoreSchedule, formatTime12hEsMx, isStoreOpen, type WeeklySchedule } from './store-schedule.utils';

const DAILY_19_23: WeeklySchedule = {
  mon: { abierto: true, apertura: '19:00', cierre: '23:00' },
  tue: { abierto: true, apertura: '19:00', cierre: '23:00' },
  wed: { abierto: true, apertura: '19:00', cierre: '23:00' },
  thu: { abierto: true, apertura: '19:00', cierre: '23:00' },
  fri: { abierto: true, apertura: '19:00', cierre: '23:00' },
  sat: { abierto: true, apertura: '19:00', cierre: '23:00' },
  sun: { abierto: true, apertura: '19:00', cierre: '23:00' },
};

// America/Mexico_City es UTC-6 permanente (sin horario de verano desde 2022)
const mxTime = (hh: number, mm: number) =>
  new Date(Date.UTC(2026, 11, 20, hh + 6, mm, 0));

describe('store-schedule.utils', () => {
  it('formatea horas en español de México 12 h', () => {
    expect(formatTime12hEsMx('19:00')).toBe('7:00 p. m.');
    expect(formatTime12hEsMx('23:00')).toBe('11:00 p. m.');
    expect(formatTime12hEsMx('00:00')).toBe('12:00 a. m.');
    expect(formatTime12hEsMx('12:30')).toBe('12:30 p. m.');
  });

  it('respeta los límites exactos [19:00, 23:00) en America/Mexico_City', () => {
    expect(isStoreOpen(DAILY_19_23, mxTime(18, 59), 'America/Mexico_City')).toBe('closed');
    expect(isStoreOpen(DAILY_19_23, mxTime(19, 0), 'America/Mexico_City')).toBe('open');
    expect(isStoreOpen(DAILY_19_23, mxTime(22, 59), 'America/Mexico_City')).toBe('open');
    expect(isStoreOpen(DAILY_19_23, mxTime(23, 0), 'America/Mexico_City')).toBe('closed');
  });

  it('genera textos exactos para abierto, antes de abrir y después del cierre', () => {
    const before = evaluateStoreSchedule(DAILY_19_23, mxTime(18, 59), 'America/Mexico_City');
    expect(before.chipLabel).toBe('Cerrado · Abrimos hoy a las 7:00 p. m.');

    const during = evaluateStoreSchedule(DAILY_19_23, mxTime(19, 0), 'America/Mexico_City');
    expect(during.chipLabel).toBe('Abierto · Cierra a las 11:00 p. m.');

    const after = evaluateStoreSchedule(DAILY_19_23, mxTime(23, 0), 'America/Mexico_City');
    expect(after.chipLabel).toBe('Cerrado · Abrimos mañana a las 7:00 p. m.');
  });

  it('soporta rangos que cruzan medianoche (20:00–02:00)', () => {
    const overnight: WeeklySchedule = {
      mon: { abierto: true, apertura: '20:00', cierre: '02:00' },
      tue: { abierto: true, apertura: '20:00', cierre: '02:00' },
      wed: { abierto: true, apertura: '20:00', cierre: '02:00' },
      thu: { abierto: true, apertura: '20:00', cierre: '02:00' },
      fri: { abierto: true, apertura: '20:00', cierre: '02:00' },
      sat: { abierto: true, apertura: '20:00', cierre: '02:00' },
      sun: { abierto: true, apertura: '20:00', cierre: '02:00' },
    };
    expect(isStoreOpen(overnight, mxTime(19, 59), 'America/Mexico_City')).toBe('closed');
    expect(isStoreOpen(overnight, mxTime(20, 0), 'America/Mexico_City')).toBe('open');
    expect(isStoreOpen(overnight, mxTime(1, 59), 'America/Mexico_City')).toBe('open');
    expect(isStoreOpen(overnight, mxTime(2, 0), 'America/Mexico_City')).toBe('closed');
  });

  it('trata horarios null o vacíos como unknown (nunca Abierto)', () => {
    expect(isStoreOpen(null, mxTime(20, 0), 'America/Mexico_City')).toBe('unknown');
    expect(evaluateStoreSchedule(null, mxTime(20, 0), 'America/Mexico_City').chipLabel).not.toContain('Abierto');
    expect(isStoreOpen({}, mxTime(20, 0), 'America/Mexico_City')).toBe('unknown');
  });
});
