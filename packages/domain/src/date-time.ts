export const PHANTOMS_TIME_ZONE = 'Africa/Cairo';

export type Instant = string & { readonly __brand: 'Instant' };
export type LocalDate = string & { readonly __brand: 'LocalDate' };

const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const LOCAL_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function asInstant(value: string): Instant {
  if (!INSTANT_PATTERN.test(value) || Number.isNaN(Date.parse(value))) {
    throw new TypeError('PHANTOMS_INVALID_INSTANT');
  }
  return value as Instant;
}

/** PostgreSQL can return microseconds. JavaScript dates use milliseconds. */
function instantDate(value: string): Date {
  return new Date(value.replace(/(\.\d{3})\d+(?=Z|[+-]\d{2}:?\d{2}$)/, '$1'));
}

export function asLocalDate(value: string): LocalDate {
  if (!LOCAL_DATE_PATTERN.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new TypeError('PHANTOMS_INVALID_LOCAL_DATE');
  }
  return value as LocalDate;
}

export function formatCairoDateTime(value: Instant | string, locale = 'en-GB'): string {
  const instant = asInstant(String(value));
  return new Intl.DateTimeFormat(locale, {
    timeZone: PHANTOMS_TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(instantDate(instant));
}

export function cairoDateInput(value: Instant | string): LocalDate {
  const instant = asInstant(String(value));
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PHANTOMS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instantDate(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  return asLocalDate(`${part('year')}-${part('month')}-${part('day')}`);
}

