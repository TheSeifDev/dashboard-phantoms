import { createClient } from '@supabase/supabase-js';
import type { SupabaseIdentityGateway } from '../../../../packages/api/src/supabase-identity-resolver.ts';

export interface SessionQuery {
  /** Trusted server database connection. Query auth.sessions by both id and user_id. */
  isLive(sessionId: string, userId: string): Promise<boolean>;
}

/** Server-only factory. Supply the trusted database query from a server runtime. */
export function createSupabaseIdentityGateway(
  supabaseUrl: string,
  publishableKey: string,
  sessions: SessionQuery,
): SupabaseIdentityGateway {
  if (!supabaseUrl || !publishableKey) throw new TypeError('Supabase configuration required');
  const auth = createClient(supabaseUrl, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const scoped = (token: string) => createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  return {
    async getUser(token) {
      const { data, error } = await auth.auth.getUser(token);
      if (error || !data.user) return null;
      return { id: data.user.id };
    },
    isSessionLive: (sessionId, userId) => sessions.isLive(sessionId, userId),
    async getAdminAccess(token) {
      const { data, error } = await scoped(token).rpc('get_admin_access');
      if (error || !data) throw error ?? new Error('Missing admin access result');
      return data;
    },
    async getMemberAccess(token) {
      const { data, error } = await scoped(token).rpc('get_member_password_access');
      if (error) throw error;
      return data;
    },
  };
}

