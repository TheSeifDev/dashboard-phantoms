export interface RuntimeConfig {
  appUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  timeZone: 'Africa/Cairo';
  environment: 'development' | 'test' | 'production';
}

export interface RuntimeConfigInput {
  appUrl?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  environment?: string;
}

export function resolveRuntimeConfig(input: RuntimeConfigInput): RuntimeConfig {
  const environment = input.environment === 'production' || input.environment === 'test'
    ? input.environment
    : 'development';

  return {
    appUrl: input.appUrl?.trim() ?? '',
    supabaseUrl: input.supabaseUrl?.trim() ?? '',
    supabaseAnonKey: input.supabaseAnonKey?.trim() ?? '',
    timeZone: 'Africa/Cairo',
    environment,
  };
}

