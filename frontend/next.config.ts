import type { NextConfig } from 'next';
import path from 'node:path';

function supabasePublicAvatarPattern() {
  const raw = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  try {
    const url = new URL(raw);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    return {
      protocol: url.protocol.slice(0, -1) as 'http' | 'https',
      hostname: url.hostname,
      ...(url.port ? { port: url.port } : {}),
      pathname: '/storage/v1/object/public/**',
    };
  } catch {
    return null;
  }
}

const supabaseAvatarPattern = supabasePublicAvatarPattern();

const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "object-src 'none'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data: https://fonts.googleapis.com https://fonts.gstatic.com",
  "connect-src 'self' https://*.supabase.co https://*.supabase.com wss://*.supabase.co wss://*.supabase.com https://api.github.com https://github-contributions-api.jogruber.de",
  "worker-src 'self' blob:",
  'upgrade-insecure-requests',
  'block-all-mixed-content',
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'Permissions-Policy', value: 'geolocation=(), microphone=(), camera=(), payment=()' },
];

const noStore = [{ key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' }];

const config: NextConfig = {
  poweredByHeader: false,
  compress: true,
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: 'avatars.githubusercontent.com' },
      { protocol: 'https', hostname: 'github.com' },
      ...(supabaseAvatarPattern ? [supabaseAvatarPattern] : []),
    ],
  },
  experimental: {
    optimizePackageImports: ['lucide-react', 'recharts', 'date-fns', '@tanstack/react-query'],
  },
  typescript: {
    tsconfigPath: './tsconfig.next.json',
  },
  turbopack: {
    root: path.resolve(process.cwd(), '..'),
    resolveAlias: {
      react: './frontend/node_modules/react',
      'react-dom': './frontend/node_modules/react-dom',
    },
  },
  async headers() {
    return [
      { source: '/(.*)', headers: securityHeaders },
      { source: '/version.json', headers: noStore },
      { source: '/api/(.*)', headers: noStore },
      { source: '/login', headers: noStore },
      { source: '/admin/(.*)', headers: noStore },
      { source: '/member/(.*)', headers: noStore },
      { source: '/team/(.*)', headers: noStore },
      { source: '/portal/(.*)', headers: noStore },
    ];
  },
  async redirects() {
    return [
      { source: '/dashboard', destination: '/admin/dashboard', permanent: false },
      { source: '/tasks', destination: '/admin/tasks', permanent: false },
      { source: '/members', destination: '/admin/members', permanent: false },
      { source: '/leaderboard', destination: '/admin/performance?tab=ranking', permanent: false },
      { source: '/join-requests', destination: '/admin/members?tab=requests', permanent: false },
      { source: '/meetings', destination: '/admin/meetings', permanent: false },
      { source: '/resources', destination: '/admin/resources', permanent: false },
      { source: '/treasury', destination: '/admin/treasury', permanent: false },
      { source: '/teams', destination: '/admin/teams', permanent: false },
      { source: '/web-projects', destination: '/admin/web-projects', permanent: false },
      { source: '/icpc', destination: '/admin/icpc', permanent: false },
      { source: '/settings', destination: '/account/settings', permanent: false },
      { source: '/admin/login', destination: '/login', permanent: false },
      { source: '/portal', destination: '/member', permanent: false },
      { source: '/portal/tasks', destination: '/member/tasks', permanent: false },
      { source: '/portal/leaderboard', destination: '/member/performance', permanent: false },
      { source: '/portal/profile', destination: '/member/settings', permanent: false },
      { source: '/portal/settings', destination: '/member/settings', permanent: false },
      { source: '/portal/notifications', destination: '/member/notifications', permanent: false },
      { source: '/portal/meetings', destination: '/member/meetings', permanent: false },
      { source: '/portal/ledger', destination: '/member/ledger', permanent: false },
      { source: '/portal/icpc', destination: '/member/icpc', permanent: false },
      { source: '/portal/projects', destination: '/member/projects', permanent: false },
      { source: '/admin/ranking', destination: '/admin/performance?tab=ranking', permanent: false },
      { source: '/admin/evaluations', destination: '/admin/performance?tab=evaluations', permanent: false },
      { source: '/admin/notes', destination: '/admin/performance?tab=notes', permanent: false },
      { source: '/admin/ai-assistant', destination: '/admin/assistant', permanent: false },
      { source: '/admin/whatsapp', destination: '/admin/communications', permanent: false },
      { source: '/admin/governance', destination: '/admin/access', permanent: false },
      { source: '/admin/app-usage', destination: '/admin/access', permanent: false },
      { source: '/admin/settings', destination: '/account/settings', permanent: false },
    ];
  },
};

export default config;
