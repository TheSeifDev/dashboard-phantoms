import { productCommands, parseCommand } from '../../../../lib/product-commands';
import { shellData } from '../../../../lib/shell-data';
import { navigationItems, workspaceBase } from '../../../../lib/workspace-navigation';
import { failure, GatewayError, requireSameOrigin, rpc, sessionToken, uuid } from '../../../../lib/task-gateway';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.text();
    if (body.length > 40000) throw new GatewayError(400);
    const input = JSON.parse(body) as { kind?: string; teamId?: string; section?: string; command?: string; values?: unknown };
    if (!['member','admin','team'].includes(input.kind ?? '') || (input.kind === 'team' && !uuid.test(input.teamId ?? ''))) throw new GatewayError(400);
    const access = await shellData();
    if (!access) throw new GatewayError(401);
    const workspace = access.workspaces.find(w => w.kind === input.kind && (w.kind !== 'team' || w.teamId === input.teamId));
    const path = workspace && `${workspaceBase(workspace)}/${input.section}`;
    if (!workspace || !navigationItems(workspace).some(item => item.href === path)) throw new GatewayError(403);
    const command = productCommands(workspace.kind, input.section ?? '').find(c => c.id === input.command);
    if (!command) throw new GatewayError(403);
    const v = parseCommand(command, input.values);
    const token = await sessionToken();
    // Each RPC performs its own live authorization and resource validation.
    let name: string;
    let args: object;
    switch (command.id) {
      case 'profile': name = 'product_update_member_profile'; args = { p_profile: v }; break;
      case 'idea': name = 'web_create_idea'; args = { p_details: v, p_contributor_member_ids: [] }; break;
      case 'note': name = 'team_create_note'; args = { p_team_id: workspace.teamId, p_text: v.text, p_target_member_id: v.member }; break;
      case 'evaluation': name = 'team_create_evaluation'; args = { p_team_id: workspace.teamId, p_member_id: v.member,
        p_title: v.title, p_grade: v.grade, p_points: v.points, p_feedback: v.feedback }; break;
      case 'rating': name = 'admin_add_member_rating'; args = { p_member_id: v.member, p_points: v.points, p_reason: v.reason }; break;
      case 'strike': name = 'admin_issue_strike'; args = { p_member_id: v.member, p_title: v.title, p_feedback: v.feedback }; break;
      case 'meeting':
        if ((v.mode === 'online' && !v.online_url) || (v.mode === 'offline' && !v.location)) throw new GatewayError(400);
        name = 'admin_save_meeting'; args = { p_payload: { ...v, audience: { type: 'all' } } }; break;
      case 'reference': name = 'admin_save_reference'; args = { p_payload: v }; break;
      case 'announcement': name = 'team_create_announcement'; args = { p_team_id: workspace.teamId,
        p_title: v.title, p_content: v.content, p_priority: v.priority, p_member_ids: null }; break;
      case 'payment': name = 'member_ledger_declare_payment'; args = { p_payload: v }; break;
      case 'icpc-note': name = 'icpc_save_note'; args = { p_payload: v }; break;
      case 'icpc-join': name = 'icpc_contest_join'; args = { p_id: v.id }; break;
      case 'icpc-progress': name = 'icpc_set_progress'; args = { p_assignment_id: v.id, p_status: v.status }; break;
      case 'project': name = 'web_create_project'; args = { p_name: v.name, p_slug: v.slug, p_owner_member_id: v.owner, p_lead_member_id: v.lead }; break;
      default: throw new GatewayError(403);
    }
    await rpc(name, args, token);
    return Response.json({ ok: true });
  } catch (error) {
    return failure(error instanceof TypeError || error instanceof SyntaxError ? new GatewayError(400) : error);
  }
}
