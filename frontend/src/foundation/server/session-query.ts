import type { SessionQuery } from './supabase-gateway.ts';

export interface TrustedSqlExecutor {
  query<T extends Record<string, unknown>>(sql: string, parameters: readonly string[]): Promise<{ rows: T[] }>;
}

/** Use only with a server-held Postgres connection; never expose this query to the browser. */
export function createSessionQuery(database: TrustedSqlExecutor): SessionQuery {
  return {
    async isLive(sessionId, userId) {
      const result = await database.query<{ live: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM auth.sessions AS s
           JOIN auth.users AS u ON u.id = s.user_id
           WHERE s.id = $1::uuid AND s.user_id = $2::uuid
             AND (s.not_after IS NULL OR s.not_after > clock_timestamp())
             AND u.deleted_at IS NULL
             AND (u.banned_until IS NULL OR u.banned_until <= clock_timestamp())
         ) AS live`,
        [sessionId, userId],
      );
      return result.rows[0]?.live === true;
    },
  };
}

