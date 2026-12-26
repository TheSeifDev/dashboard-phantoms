import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { ClientBootstrap } from '../src/next/components/ClientBootstrap';
import './globals.css';

export const metadata: Metadata = {
  title: 'PHANTOMS — نظام إدارة الفريق',
  description: 'منصة PHANTOMS الموحدة لإدارة المهام والفرق والأداء والمشاريع والاجتماعات.',
  manifest: '/manifest.json',
  icons: {
    icon: '/branding/phantoms-mark.png',
    apple: '/branding/phantoms-icon-192.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#7c5cff',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

const bootstrapScript = `(function(){try{var t=localStorage.getItem('tms_theme')||localStorage.getItem('theme');if(t==='dark'){document.documentElement.setAttribute('data-theme','dark');document.documentElement.classList.add('dark');}else{document.documentElement.setAttribute('data-theme','light');}var l=localStorage.getItem('phantoms_locale')==='en'?'en':'ar';document.documentElement.lang=l;document.documentElement.dir=l==='ar'?'rtl':'ltr';}catch(e){}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script dangerouslySetInnerHTML={{ __html: bootstrapScript }} />
      </head>
      <body>
        <ClientBootstrap>{children}</ClientBootstrap>
      </body>
    </html>
  );
}
