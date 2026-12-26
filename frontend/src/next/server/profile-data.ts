import 'server-only';
import { getCairoDate } from '../../features/dashboard/taskContributions';
import { SAFE_MEMBER_COLUMNS } from './dashboard-data';
import { isAuthError, logServerLoaderError, restSelect, sessionToken } from './gateway';
import { safeGithubAvatarUrl, sanitizeGithubHandle } from './team-directory-data';

export interface AccountProfileSnapshot {
  memberId: number | null;
  fullName: string;
  email: string;
  phone: string;
  bio: string;
  specialization: string;
  academicNumber: string | null;
  academicGroup: string | null;
  githubHandle: string;
  githubAvatarUrl: string | null;
  linkedinUrl: string;
  portfolioUrl: string;
  joinedCairo: string | null;
  timezone: 'Africa/Cairo';
  teams: string[];
  canEditMemberProfile: boolean;
}

interface RawMemberProfile {
  id: number;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  bio: string | null;
  specialization: string | null;
  academic_number: string | null;
  academic_group: string | null;
  linkedin_url: string | null;
  portfolio_url: string | null;
  custom_fields: Record<string, unknown> | null;
  created_at: string | null;
}

export async function loadAccountProfile(
  email: string | null,
  workspaceLabels: string[],
): Promise<AccountProfileSnapshot> {
  const safeEmail = email ?? '';
  const token = await sessionToken();
  if (!token || !safeEmail) {
    return {
      memberId: null,
      fullName: safeEmail.split('@')[0] || 'PHANTOMS User',
      email: safeEmail,
      phone: '',
      bio: '',
      specialization: '',
      academicNumber: null,
      academicGroup: null,
      githubHandle: '',
      githubAvatarUrl: null,
      linkedinUrl: '',
      portfolioUrl: '',
      joinedCairo: null,
      timezone: 'Africa/Cairo',
      teams: workspaceLabels,
      canEditMemberProfile: false,
    };
  }

  const rows = await restSelect<RawMemberProfile>('members', SAFE_MEMBER_COLUMNS, token, {
    email: `eq.${safeEmail.toLowerCase()}`,
    limit: '1',
  }).catch((error) => {
    logServerLoaderError({
      route: '/account/settings',
      loader: 'loadAccountProfile',
      operation: 'rest:members',
      error,
    });
    if (isAuthError(error)) throw error;
    return [] as RawMemberProfile[];
  });

  const row = rows[0] ?? null;
  const cf = row?.custom_fields && typeof row.custom_fields === 'object' ? row.custom_fields : {};
  const gh = sanitizeGithubHandle(cf.github ?? cf.github_username ?? cf.github_handle) ?? '';
  const joinedDate = row?.created_at ? new Date(row.created_at) : null;
  const joinedCairo =
    joinedDate && Number.isFinite(joinedDate.getTime()) ? getCairoDate(joinedDate) : null;

  return {
    memberId: row?.id ?? null,
    fullName: row?.full_name?.trim() || safeEmail.split('@')[0] || 'PHANTOMS User',
    email: row?.email ?? safeEmail,
    phone: row?.phone ?? '',
    bio: row?.bio ?? '',
    specialization: row?.specialization ?? '',
    academicNumber: row?.academic_number ?? null,
    academicGroup: row?.academic_group ?? null,
    githubHandle: gh,
    githubAvatarUrl: safeGithubAvatarUrl(gh || null),
    linkedinUrl: row?.linkedin_url ?? '',
    portfolioUrl: row?.portfolio_url ?? '',
    joinedCairo,
    timezone: 'Africa/Cairo',
    teams: workspaceLabels,
    canEditMemberProfile: Boolean(row?.id),
  };
}
