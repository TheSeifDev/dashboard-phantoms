import 'server-only';
import { cache } from 'react';
import { getCairoDate } from '../../features/dashboard/taskContributions';
import { SAFE_MEMBER_COLUMNS } from './dashboard-data';
import { isAuthError, logServerLoaderError, restSelect, sessionToken } from './gateway';
import { sanitizeGithubHandle } from './team-directory-data';

export interface AccountIdentitySnapshot {
  fullName: string;
  profileAvatarUrl: string | null;
  githubAvatarUrl: string | null;
}

export interface AccountProfileSnapshot extends AccountIdentitySnapshot {
  memberId: number | null;
  email: string;
  phone: string;
  bio: string;
  specialization: string;
  academicNumber: string | null;
  academicGroup: string | null;
  githubHandle: string;
  linkedinUrl: string;
  portfolioUrl: string;
  joinedCairo: string | null;
  timezone: 'Africa/Cairo';
  teams: string[];
  canEditMemberProfile: boolean;
}

interface RawMemberIdentity {
  id: number;
  full_name: string | null;
  email: string | null;
  custom_fields: Record<string, unknown> | null;
}

interface RawMemberProfile extends RawMemberIdentity {
  phone: string | null;
  bio: string | null;
  specialization: string | null;
  academic_number: string | null;
  academic_group: string | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  created_at: string | null;
}

const sensitiveAvatarQueryKey = /^(?:token|access_token|refresh_token|signature|sig|jwt|x-amz-signature|x-amz-credential)$/i;

function hasUnsafeAvatarCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code === 127 || value[index] === '\\') return true;
  }
  return false;
}

/** Accept only same-origin paths, official GitHub avatars, or this project's public Supabase storage. */
function safeProfileAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim();
  if (!candidate || candidate.length > 2048 || hasUnsafeAvatarCharacters(candidate)) return null;

  if (candidate.startsWith('/') && !candidate.startsWith('//') && !candidate.includes('..')) {
    try {
      const url = new URL(candidate, 'https://phantoms.invalid');
      if (url.origin !== 'https://phantoms.invalid' || url.hash) return null;
      if ([...url.searchParams.keys()].some((key) => sensitiveAvatarQueryKey.test(key))) return null;
      return `${url.pathname}${url.search}`;
    } catch {
      return null;
    }
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;
  if ([...url.searchParams.keys()].some((key) => sensitiveAvatarQueryKey.test(key))) return null;

  if (url.hostname === 'avatars.githubusercontent.com') return url.toString();
  if (url.hostname === 'github.com' && /^\/[A-Za-z0-9-]+\.png$/.test(url.pathname)) return url.toString();

  const supabaseBase = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  try {
    const supabase = new URL(supabaseBase);
    if (
      supabase.protocol === 'https:' &&
      url.hostname === supabase.hostname &&
      url.pathname.startsWith('/storage/v1/object/public/')
    ) {
      return url.toString();
    }
  } catch {
    // An unconfigured or malformed Supabase URL simply disables this remote source.
  }
  return null;
}

function profileAvatarFromCustomFields(customFields: Record<string, unknown> | null | undefined): string | null {
  if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields)) return null;
  for (const key of [
    'profile_avatar_url',
    'profileAvatarUrl',
    'avatar_url',
    'avatarUrl',
    'profile_image_url',
    'profileImageUrl',
    'avatar',
  ]) {
    const safe = safeProfileAvatarUrl(customFields[key]);
    if (safe) return safe;
  }
  return null;
}

function githubHandleFromCustomFields(customFields: Record<string, unknown> | null | undefined): string {
  const handle = sanitizeGithubHandle(
    customFields?.github ?? customFields?.github_username ?? customFields?.github_handle,
  );
  return handle ?? '';
}

function fallbackName(email: string): string {
  return email.split('@')[0] || 'PHANTOMS User';
}

async function readMemberById<T>(
  memberId: number | null,
  columns: string,
  route: string,
  loader: string,
): Promise<T | null> {
  if (memberId === null || !Number.isSafeInteger(memberId) || memberId <= 0) return null;
  const token = await sessionToken();
  if (!token) return null;
  try {
    const rows = await restSelect<T>('members', columns, token, {
      id: `eq.${memberId}`,
      limit: '1',
    });
    return rows[0] ?? null;
  } catch (error) {
    logServerLoaderError({ route, loader, operation: 'rest:members-by-id', error });
    if (isAuthError(error)) throw error;
    return null;
  }
}

const loadIdentityRow = cache(async (memberId: number | null) =>
  readMemberById<RawMemberIdentity>(memberId, 'id,full_name,email,custom_fields', '/shell', 'loadAccountIdentity'),
);

const loadProfileRow = cache(async (memberId: number | null) =>
  readMemberById<RawMemberProfile>(memberId, SAFE_MEMBER_COLUMNS, '/account/settings', 'loadAccountProfile'),
);

function githubUsersEndpoint(handle: string): URL {
  const override = process.env.PHANTOMS_ALLOW_LOCAL_GITHUB_API === 'true'
    ? process.env.PHANTOMS_GITHUB_API_BASE
    : undefined;
  if (override) {
    try {
      const base = new URL(override);
      const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
      if (base.protocol === 'http:' && loopback) {
        return new URL(encodeURIComponent(handle), `${base.href.replace(/\/?$/, '/')}`);
      }
    } catch {
      // Fall back to GitHub's fixed public API endpoint.
    }
  }
  return new URL(encodeURIComponent(handle), 'https://api.github.com/users/');
}

/** Verify that GitHub resolves the exact linked handle before accepting its official avatar URL. */
const verifiedGithubAvatar = cache(async (rawHandle: string): Promise<string | null> => {
  const handle = sanitizeGithubHandle(rawHandle);
  if (!handle) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const response = await fetch(githubUsersEndpoint(handle), {
      headers: { Accept: 'application/vnd.github+json' },
      next: { revalidate: 3600 },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const result = (await response.json()) as { login?: unknown; avatar_url?: unknown };
    if (typeof result.login !== 'string' || result.login.toLowerCase() !== handle.toLowerCase()) return null;
    const avatarUrl = safeProfileAvatarUrl(result.avatar_url);
    return avatarUrl?.startsWith('https://avatars.githubusercontent.com/') ? avatarUrl : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
});

function identityFields(row: RawMemberIdentity | RawMemberProfile | null, email: string) {
  const customFields = row?.custom_fields ?? null;
  return {
    fullName: row?.full_name?.trim() || fallbackName(email),
    profileAvatarUrl: profileAvatarFromCustomFields(customFields),
    githubHandle: githubHandleFromCustomFields(customFields),
  };
}

/** Small client-safe identity projection shared by every shell layout and Settings. */
export async function loadAccountIdentity(
  memberId: number | null,
  email: string | null,
): Promise<AccountIdentitySnapshot> {
  const safeEmail = email ?? '';
  const row = await loadIdentityRow(memberId);
  const identity = identityFields(row, safeEmail);
  return {
    fullName: identity.fullName,
    profileAvatarUrl: identity.profileAvatarUrl,
    githubAvatarUrl: identity.githubHandle ? await verifiedGithubAvatar(identity.githubHandle) : null,
  };
}

export async function loadAccountProfile(
  memberId: number | null,
  email: string | null,
  workspaceLabels: string[],
): Promise<AccountProfileSnapshot> {
  const safeEmail = email ?? '';
  const row = await loadProfileRow(memberId);
  const identity = identityFields(row, safeEmail);
  const joinedDate = row?.created_at ? new Date(row.created_at) : null;
  const joinedCairo = joinedDate && Number.isFinite(joinedDate.getTime()) ? getCairoDate(joinedDate) : null;
  const githubAvatarUrl = identity.githubHandle ? await verifiedGithubAvatar(identity.githubHandle) : null;

  return {
    memberId: row?.id ?? null,
    fullName: identity.fullName,
    profileAvatarUrl: identity.profileAvatarUrl,
    githubAvatarUrl,
    email: row?.email ?? safeEmail,
    phone: row?.phone ?? '',
    bio: row?.bio ?? '',
    specialization: row?.specialization ?? '',
    academicNumber: row?.academic_number ?? null,
    academicGroup: row?.academic_group ?? null,
    githubHandle: identity.githubHandle,
    linkedinUrl: row?.linkedin_url ?? '',
    portfolioUrl: row?.portfolio_url ?? '',
    joinedCairo,
    timezone: 'Africa/Cairo',
    teams: workspaceLabels,
    canEditMemberProfile: Boolean(row?.id),
  };
}
