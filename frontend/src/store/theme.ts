import { create } from 'zustand';

type Theme = 'light' | 'dark';

/** قيمة سليمة فقط — أي شيء آخر من localStorage يُفهم كـ light
    بدل قسر النوع `as Theme` الكاذب على سلسلة عشوائية */
export const parseTheme = (raw: string | null): Theme => (raw === 'dark' ? 'dark' : 'light');

interface ThemeState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggle: () => void;
}

/**
 * Always initialize with 'light' so SSR HTML and initial client hydration match deterministically.
 * Persisted user theme is synced after hydration by ClientBootstrap (and main.tsx for Vite).
 */
export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: 'light',
  setTheme: (theme) => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('tms_theme', theme);
        localStorage.removeItem('theme');
      } catch { /* ignore storage errors */ }
    }
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
      if (theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
    set({ theme });
  },
  toggle: () => get().setTheme(get().theme === 'dark' ? 'light' : 'dark'),
}));
