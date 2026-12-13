import { DISPLAY_TIMEZONE } from '../config/config';

export function nowUtcIso(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function getLocalHourInTimezone(
  isoUtc: string,
  timeZone: string = DISPLAY_TIMEZONE
): number {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Marca de tiempo inválida: ${isoUtc}`);
  }
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    hourCycle: 'h23',
  });
  return Number(formatter.format(date)) % 24;
}

export function formatDateTimeLocal(
  isoUtc?: string,
  timeZone: string = DISPLAY_TIMEZONE
): string {
  if (!isoUtc) return '—';
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return String(isoUtc);
  return new Intl.DateTimeFormat('es-CO', {
    timeZone,
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatShortDateLocal(
  isoUtc?: string,
  timeZone: string = DISPLAY_TIMEZONE
): string {
  if (!isoUtc) return '—';
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return String(isoUtc);
  return new Intl.DateTimeFormat('es-CO', {
    timeZone,
    day: 'numeric',
    month: 'short',
  })
    .format(date)
    .replace(/\s+de\s+/i, ' ')
    .replace(/\./g, '');
}

export function minutesSince(isoUtc: string, nowMs: number = Date.now()): number {
  const ts = Date.parse(isoUtc);
  if (Number.isNaN(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 60000));
}

export function formatRelativeMinutes(isoUtc: string, nowMs: number = Date.now()): string {
  const mins = minutesSince(isoUtc, nowMs);
  if (mins < 1) return 'hace menos de 1 min';
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hours < 24) {
    return rem > 0 ? `hace ${hours} h ${rem} min` : `hace ${hours} h`;
  }
  const days = Math.floor(hours / 24);
  return `hace ${days} d`;
}
