const splitList = (value: string | undefined) => (value ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);

export const config = {
  port: Number(process.env.PORT ?? 3030),
  host: process.env.WHATSAPP_BRIDGE_HOST ?? '127.0.0.1',
  tlsTerminated: process.env.WHATSAPP_BRIDGE_TLS_TERMINATED === 'true',
  supabaseUrl: process.env.SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY ?? '',
  encryptionKey: process.env.WHATSAPP_SESSION_ENCRYPTION_KEY ?? '',
  sessionFile: process.env.WHATSAPP_SESSION_FILE ?? './data/session.enc',
  origins: splitList(process.env.WHATSAPP_BRIDGE_ORIGINS),
  dryRun: process.env.WHATSAPP_BRIDGE_DRY_RUN === 'true',
};

export function isLoopbackHost(host: string) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

export function isConfigured() {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey && isEncryptionKeyValid());
}

export function isEncryptionKeyValid() {
  try {
    return Buffer.from(config.encryptionKey, 'base64').length === 32;
  } catch {
    return false;
  }
}
