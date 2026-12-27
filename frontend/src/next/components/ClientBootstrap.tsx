'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { AmbientBackdrop } from '../../components/motion/AmbientBackdrop';
import { ToastViewport } from '../../components/ui/Toast';
import { applyLocale, useLocaleStore } from '../../i18n/useLocale';
import { parseTheme, useThemeStore } from '../../store/theme';

const legacyAuthStorageKeys = new Set([
  'phantoms-member-auth',
  'phantoms_member_remember',
  'phantoms_admin_remember',
  'phantoms_member_session',
  'phantoms_device_token',
]);

function clearLegacyAuthStorage() {
  for (const storageName of ['localStorage', 'sessionStorage'] as const) {
    let storage: Storage;
    try {
      storage = window[storageName];
    } catch {
      continue;
    }
    try {
      const keys: string[] = [];
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (
          key &&
          (legacyAuthStorageKeys.has(key) || (key.startsWith('sb-') && key.includes('-auth-token')))
        ) {
          keys.push(key);
        }
      }
      for (const key of keys) storage.removeItem(key);
    } catch {
      // Browser storage can be unavailable in private or restricted contexts.
    }
  }
}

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
    clearLegacyAuthStorage();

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
