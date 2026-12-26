import { create } from 'zustand';

type Theme = 'light' | 'dark';

/** قيمة سليمة فقط — أي شيء آخر من localStorage يُفهم كـ light
    بدل قسر النوع `as Theme` الكاذب على سلسلة عشوائية */
export const parseTheme = (raw: string | null): Theme => (raw === 'dark' ? 'dark' : 'light');

function readStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  try {
    return parseTheme(localStorage.getItem('tms_theme') ?? localStorage.getItem('theme'));
  } catch {
    return 'light';
  }
}

interface ThemeState {
  theme: Theme;
  setTheme: (t: Theme) => void;
  toggle: () => void;
}

/** الثيم مطابق للأصل: data-theme="dark" على عنصر <html> */
export const useThemeStore = create<ThemeState>((set, get) => ({
  theme: readStoredTheme(),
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
