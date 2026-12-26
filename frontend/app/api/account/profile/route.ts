import { NextResponse } from 'next/server';
import {
  GatewayError,
  getMemberPasswordAccess,
  requireSameOrigin,
  restSelect,
  sessionToken,
  supabaseConfig,
} from '../../../../src/next/server/gateway';
import { sanitizeGithubHandle } from '../../../../src/next/server/team-directory-data';

function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString().slice(0, 300);
  } catch {
    return null;
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    const token = await sessionToken();
    const access = await getMemberPasswordAccess(token);
    const email = access?.email?.trim().toLowerCase();
    if (!email) {
      return NextResponse.json({ error: 'Session expired. Please sign in again.' }, { status: 401 });
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid profile payload.' }, { status: 400 });
    }

    const existing = await restSelect<{ id: number; custom_fields: Record<string, unknown> | null }>(
      token,
      'members',
      `select=id,custom_fields&email=eq.${encodeURIComponent(email)}&limit=1`,
    );
    const selfRow = existing[0];
    if (!selfRow) {
      return NextResponse.json(
        { error: 'No linked member profile exists for this account.' },
        { status: 404 },
      );
    }

    const patch: Record<string, unknown> = {};
    if (typeof body.phone === 'string') patch.phone = body.phone.trim().slice(0, 40) || null;
    if (typeof body.bio === 'string') patch.bio = body.bio.trim().slice(0, 600) || null;
    if (typeof body.specialization === 'string') {
      patch.specialization = body.specialization.trim().slice(0, 80) || null;
    }

    if (typeof body.linkedinUrl === 'string') {
      const safe = sanitizeHttpsUrl(body.linkedinUrl);
      if (safe === null) {
        return NextResponse.json({ error: 'LinkedIn URL must start with https://' }, { status: 400 });
      }
      patch.linkedin_url = safe || null;
    }

    if (typeof body.portfolioUrl === 'string') {
      const safe = sanitizeHttpsUrl(body.portfolioUrl);
      if (safe === null) {
        return NextResponse.json({ error: 'Portfolio URL must start with https://' }, { status: 400 });
      }
      patch.portfolio_url = safe || null;
    }

    if (typeof body.githubHandle === 'string') {
      const trimmed = body.githubHandle.trim();
      const validated = trimmed ? sanitizeGithubHandle(trimmed) : '';
      if (trimmed && !validated) {
        return NextResponse.json({ error: 'Enter a valid GitHub username.' }, { status: 400 });
      }
      const nextCustom = {
        ...(selfRow.custom_fields && typeof selfRow.custom_fields === 'object' ? selfRow.custom_fields : {}),
        github: validated || null,
      };
      patch.custom_fields = nextCustom;
    }

    const { base, key } = supabaseConfig();
    const res = await fetch(
      `${base}/rest/v1/members?id=eq.${encodeURIComponent(String(selfRow.id))}`,
      {
        method: 'PATCH',
        headers: {
          apikey: key,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(patch),
        cache: 'no-store',
      },
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: 'Unable to save profile changes. Check your permissions.' },
        { status: res.status === 403 ? 403 : 400 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof GatewayError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to update profile.' }, { status: 500 });
  }
}
