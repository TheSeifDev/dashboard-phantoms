import { create } from 'zustand';

export type Locale = 'ar' | 'en';
const STORAGE_KEY = 'phantoms_locale';
export const parseLocale = (raw: unknown): Locale => raw === 'en' ? 'en' : 'ar';

export function applyLocale(locale: Locale) {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
}

interface LocaleState {
  locale: Locale;
  setLocale: (locale: Locale) => void;
}
/**
 * Always initialize with 'ar' so SSR HTML and initial client hydration match deterministically.
 * Persisted user locale is synced after hydration by ClientBootstrap (and main.tsx for Vite).
 */
export const useLocaleStore = create<LocaleState>((set) => ({
  locale: 'ar',
  setLocale: (locale) => {
    const next = parseLocale(locale);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* preference remains usable in memory */ }
    applyLocale(next);
    set({ locale: next });
  },
}));

/** Translated UI copy is explicit; user-authored names and content must not be passed here. */
export function useLocale() {
  const { locale, setLocale } = useLocaleStore();
  const languageTag = locale === 'ar' ? 'ar-EG' : 'en-GB';
  return {
    locale,
    dir: (locale === 'ar' ? 'rtl' : 'ltr') as 'rtl' | 'ltr',
    setLocale,
    t: (arabic: string, english: string) => locale === 'ar' ? arabic : english,
    number: (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(languageTag, options).format(value),
    date: (value: Date | string, options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(languageTag, {
        calendar: 'gregory',
        timeZone: 'Africa/Cairo',
        ...options,
      }).format(new Date(value)),
  };
}
