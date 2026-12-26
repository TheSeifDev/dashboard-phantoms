import {
  getCairoDate,
  parseTaskContributions,
} from '../../../../src/features/dashboard/taskContributions';
import { failure, GatewayError, rpc, sessionToken } from '../../../../src/next/server/gateway';
import { shellData } from '../../../../src/next/server/shell';

export async function GET(request: Request) {
  try {
    const access = await shellData();
    if (!access) throw new GatewayError(401);
    const isAdmin = access.workspaces.some(
      (w) => w.kind === 'admin' && w.permissions.includes('dashboard'),
    );
    if (!isAdmin) throw new GatewayError(403);

    const query = new URL(request.url).searchParams;
    const currentYear = Number(getCairoDate().slice(0, 4));
    const yearRaw = query.get('year');
    const year = yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : currentYear;
    if (year < 2000 || year > currentYear) throw new GatewayError(400);

    const memberRaw = query.get('member');
    const memberId =
      memberRaw && /^[1-9]\d{0,15}$/.test(memberRaw) && Number.isSafeInteger(Number(memberRaw))
        ? Number(memberRaw)
        : null;

    const raw = await rpc(
      'get_task_contributions',
      { p_year: year, p_member_id: memberId },
      await sessionToken(),
    );
    const parsed = parseTaskContributions(raw, year);
    if (!parsed) throw new GatewayError(503);
    return Response.json(parsed, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return failure(error);
  }
}
