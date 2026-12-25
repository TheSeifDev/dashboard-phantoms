import type { ReactNode } from 'react';
import '../../../packages/ui/src/tokens.css';

export const metadata = { title: 'PHANTOMS Tasks' };
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body style={{ margin: 0, background: 'var(--ph-bg)', color: 'var(--ph-text)', fontFamily: 'var(--ph-font-sans)' }}>{children}</body></html>;
}
