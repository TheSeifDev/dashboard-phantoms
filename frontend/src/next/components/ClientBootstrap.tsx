'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { AmbientBackdrop } from '../../components/motion/AmbientBackdrop';
import { ToastViewport } from '../../components/ui/Toast';
import { applyLocale, useLocaleStore } from '../../i18n/useLocale';
import { parseTheme, useThemeStore } from '../../store/theme';

export function ClientBootstrap({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  useEffect(() => {
    try {
      const storedTheme = parseTheme(
        localStorage.getItem('tms_theme') ?? localStorage.getItem('theme'),
      );
      useThemeStore.getState().setTheme(storedTheme);
    } catch {
      // Ignore storage errors
    }

    try {
      const rawLocale = localStorage.getItem('phantoms_locale');
      const locale = rawLocale === 'en' ? 'en' : 'ar';
      useLocaleStore.getState().setLocale(locale);
      applyLocale(locale);
    } catch {
      // Ignore storage errors
    }

    if (
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      window.isSecureContext
    ) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AmbientBackdrop />
      {children}
      <ToastViewport />
    </QueryClientProvider>
  );
}
