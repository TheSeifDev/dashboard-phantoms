import dotenv from 'dotenv';

// .env.local أولاً (أسرار التطوير المحلية غير المتتبعة)، ثم .env للقيم المشتركة.
// متغيرات البيئة الفعلية تسبق الاثنين دائماً.
dotenv.config({ path: '.env.local' });
dotenv.config();

export interface AppConfig {
  port: number;
  host: string;
  tlsTerminated: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  corsOrigins: string[];
  nodeEnv: string;
  isDev: boolean;
  isTest: boolean;
  allowDevBypass: boolean;
  isMock: boolean;
}

function parseOrigins(raw?: string): string[] {
  if (!raw) return ['http://localhost:5173', 'http://127.0.0.1:5173'];
  return raw
    .split(',')
    .map((origin) => origin.trim().toLowerCase())
    .filter(Boolean);
}

export const config: AppConfig = {
  port: Number(process.env.PORT) || 3030,
  host: process.env.WHATSAPP_SERVICE_HOST || '127.0.0.1',
  tlsTerminated: process.env.WHATSAPP_SERVICE_TLS_TERMINATED === 'true',
  // لا قيمة افتراضية ولا fallback لمشروع بعيد: عنوان الخادم يجب أن يكون صريحاً.
  supabaseUrl: process.env.SUPABASE_URL || '',
  // لا قيمة افتراضية مضمّنة للمفتاح — يُقرأ من البيئة فقط ويفشل مغلقاً عند غيابه.
  supabaseAnonKey:
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '',
  corsOrigins: parseOrigins(
    process.env.CORS_ORIGIN || process.env.WHATSAPP_BRIDGE_ORIGINS
  ),
  nodeEnv: process.env.NODE_ENV || 'development',
  isDev: (process.env.NODE_ENV || 'development') === 'development',
  isTest: (process.env.NODE_ENV || '') === 'test',
  // تجاوز التطوير صريح فقط — لا يُفعّل ضمنياً في أي بيئة.
  allowDevBypass: process.env.ALLOW_DEV_BYPASS === 'true',
  isMock: true,
};

if (!config.supabaseAnonKey && config.nodeEnv === 'production') {
  console.warn('[WhatsApp Service] SUPABASE_ANON_KEY missing — auth verification will fail closed.');
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

/** Called only when this module is the direct entry point, never during tests/imports. */
export function assertRuntimeConfig(): void {
  if (!config.supabaseUrl) throw new Error('SUPABASE_URL is required (no remote fallback is allowed).');
  const url = new URL(config.supabaseUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('SUPABASE_URL must use HTTP(S).');
  if (config.nodeEnv === 'production' && url.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must use HTTPS in production.');
  }
  if (!isLoopbackHost(config.host) && !config.tlsTerminated) {
    throw new Error('Refusing to expose the WhatsApp service on a non-loopback host without WHATSAPP_SERVICE_TLS_TERMINATED=true.');
  }
}
