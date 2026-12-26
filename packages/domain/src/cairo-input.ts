import { PHANTOMS_TIME_ZONE } from './date-time.ts';

/** Convert a Cairo wall-clock input using the timezone rules in the runtime. */
export function cairoInputToInstant(input: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) throw new TypeError('INVALID_CAIRO_TIME');
  const target = Date.parse(input + ':00Z');
  if (!Number.isFinite(target)) throw new TypeError('INVALID_CAIRO_TIME');
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: PHANTOMS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const matches: number[] = [];
  for (let offset = 2; offset <= 3; offset++) {
    const candidate = target - offset * 3600000;
    const parts = Object.fromEntries(formatter.formatToParts(candidate).map(p => [p.type, p.value]));
    if (`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}` === input) matches.push(candidate);
  }
  // Reject skipped and repeated local times so users can choose an unambiguous time.
  if (matches.length !== 1) throw new TypeError('INVALID_CAIRO_TIME');
  return new Date(matches[0]!).toISOString();
}
