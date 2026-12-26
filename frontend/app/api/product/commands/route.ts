import {
  failure,
  GatewayError,
  requireSameOrigin,
  rpc,
  sessionToken,
  supabaseConfig,
  uuid,
} from '../../../../src/next/server/gateway';
import { navigationItems, workspaceBase } from '../../../../src/next/server/navigation';
import {
  adminPermissionKeys,
  parseCommand,
  productCommands,
  teamPermissionKeys,
} from '../../../../src/next/server/product-commands';
import { productPage, productProject, productTeam } from '../../../../src/next/server/product-data';
import {
  assignProjectTask,
  saveProjectRecord,
  submitProjectDeliverable,
} from '../../../../src/next/server/project-storage';
import { shellData } from '../../../../src/next/server/shell';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await request.text();
    if (body.length > 40_000) throw new GatewayError(400);
    const input = JSON.parse(body) as {
      kind?: string;
      teamId?: string;
      projectId?: string;
      section?: string;
      command?: string;
      values?: unknown;
    };
    if (
      !['member', 'admin', 'team'].includes(input.kind ?? '') ||
      (input.kind === 'team' && !uuid.test(input.teamId ?? ''))
    ) {
      throw new GatewayError(400);
    }
    const access = await shellData();
    if (!access) throw new GatewayError(401);
    const workspace = access.workspaces.find(
      (w) => w.kind === input.kind && (w.kind !== 'team' || w.teamId === input.teamId),
    );
    const path = workspace && `${workspaceBase(workspace)}/${input.section}`;
    const project =
      input.section === 'project-detail' && input.projectId && input.kind !== 'team'
        ? await productProject(input.kind!, input.projectId)
        : null;
    const team =
      input.section === 'team-detail' && input.kind === 'admin' && input.teamId
        ? await productTeam(input.teamId)
        : null;
    if (
      !workspace ||
      (!project && !team && !navigationItems(workspace).some((item) => item.href === path))
    ) {
      throw new GatewayError(403);
    }
    const command = productCommands(workspace.kind, input.section ?? '').find(
      (c) => c.id === input.command,
    );
    if (!command) throw new GatewayError(403);
    if (
      ['team-create', 'team-update', 'team-seat', 'admin-permissions', 'admin-capability'].includes(
        command.id,
      ) &&
      !workspace.permissions.includes('owner')
    ) {
      throw new GatewayError(403);
    }
    if (input.section === 'team-detail' && !workspace.permissions.includes('owner')) {
      throw new GatewayError(403);
    }
    const v = parseCommand(command, input.values);
    const token = await sessionToken();

    let name: string;
    let args: object;
    switch (command.id) {
      case 'profile':
        name = 'product_update_member_profile';
        args = { p_profile: v };
        break;
      case 'idea': {
        const member = (await rpc('get_member_password_access', {}, token)) as {
          member_id?: number;
          active?: boolean;
        };
        if (!member.active || !member.member_id) throw new GatewayError(403);
        name = 'web_create_idea';
        args = {
          p_details: { ...v, submitted_by_member_id: member.member_id },
          p_contributor_member_ids: [],
        };
        break;
      }
      case 'project-accept':
        if (!uuid.test(String(v.invitation)) || Number(v.version) <= 0) throw new GatewayError(400);
        name = 'web_accept_project_agreement';
        args = { p_project_id: v.invitation, p_version: v.version };
        break;
      case 'idea-review':
        if (!uuid.test(String(v.idea))) throw new GatewayError(400);
        name = 'web_review_idea';
        args = { p_idea_id: v.idea, p_decision: v.decision, p_notes: v.notes ?? '' };
        break;
      case 'note':
        name = 'team_create_note';
        args = { p_team_id: workspace.teamId, p_text: v.text, p_target_member_id: v.member };
        break;
      case 'team-plan':
        name = 'team_plan_save';
        args = { p_team_id: workspace.teamId, p_plan: v.plan };
        break;
      case 'member-add':
        name = 'team_add_member';
        args = { p_team_id: input.teamId, p_member_id: v.member };
        break;
      case 'member-review':
        name = 'team_review_member';
        args = { p_team_id: input.teamId, p_member_id: v.member, p_decision: v.decision };
        break;
      case 'custom-field-create': {
        const options = String(v.options ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (
          String(v.label).length > 120 ||
          (v.fieldType === 'select' ? !options.length : options.length > 0) ||
          options.length > 100 ||
          new Set(options).size !== options.length
        ) {
          throw new GatewayError(400);
        }
        name = 'team_create_custom_field';
        args = {
          p_team_id: input.teamId,
          p_label: v.label,
          p_field_type: v.fieldType,
          p_options: options,
        };
        break;
      }
      case 'custom-field-value': {
        const fields = (await rpc(
          'team_list_custom_fields',
          { p_team_id: input.teamId },
          token,
        )) as Array<{ id: number; field_type: string }>;
        const field = fields.find((f) => f.id === v.customField);
        if (!field) throw new GatewayError(403);
        let value: unknown = v.value;
        if (field.field_type === 'number') {
          if (!/^-?\d{1,10}(\.\d{1,6})?$/.test(String(v.value))) throw new GatewayError(400);
          value = Number(v.value);
        } else if (field.field_type === 'yes_no') {
          if (!['yes', 'no'].includes(String(v.value))) throw new GatewayError(400);
          value = v.value === 'yes';
        }
        name = 'team_set_custom_field_value';
        args = {
          p_team_id: input.teamId,
          p_member_id: v.customMember,
          p_field_id: v.customField,
          p_value: value,
        };
        break;
      }
      case 'team-goal':
        name = 'owner_team_goal_save';
        args = {
          p_team_id: workspace.teamId,
          p_goal_id: v.goal,
          p_title: v.title,
          p_metric: v.metric,
          p_target_value: v.target,
          p_current_value: v.current,
          p_due_date: v.due,
          p_status: v.status,
        };
        break;
      case 'evaluation':
        name = 'team_create_evaluation';
        args = {
          p_team_id: workspace.teamId,
          p_member_id: v.member,
          p_title: v.title,
          p_grade: v.grade,
          p_points: v.points,
          p_feedback: v.feedback,
        };
        break;
      case 'rating':
        name = 'admin_add_member_rating';
        args = { p_member_id: v.member, p_points: v.points, p_reason: v.reason };
        break;
      case 'admin-evaluation':
        name = 'product_create_evaluation';
        args = {
          p_member_id: v.member,
          p_title: v.title,
          p_grade: v.grade,
          p_points: v.points,
          p_feedback: v.feedback,
        };
        break;
      case 'reject-deletion':
        if (!uuid.test(String(v.request))) throw new GatewayError(400);
        name = 'admin_reject_member_deletion';
        args = { p_request_id: v.request, p_note: v.note };
        break;
      case 'strike':
        name = 'admin_issue_strike';
        args = { p_member_id: v.member, p_title: v.title, p_feedback: v.feedback };
        break;
      case 'meeting': {
        if ((v.mode === 'online' && !v.online_url) || (v.mode === 'offline' && !v.location)) {
          throw new GatewayError(400);
        }
        const targets = String(v.audienceTargets ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (
          targets.length > 200 ||
          ((v.audienceType === 'teams' || v.audienceType === 'members') && !targets.length) ||
          (v.audienceType === 'teams' && targets.some((s) => !/^[a-z0-9-]{1,80}$/.test(s))) ||
          (v.audienceType === 'members' && targets.some((s) => !/^[1-9]\d{0,14}$/.test(s)))
        ) {
          throw new GatewayError(400);
        }
        const audience =
          v.audienceType === 'teams'
            ? { type: 'teams', teams: targets }
            : v.audienceType === 'members'
              ? { type: 'members', member_ids: targets.map(Number) }
              : { type: v.audienceType };
        name = 'admin_save_meeting';
        args = {
          p_payload: {
            id: v.meetingId,
            title: v.title,
            description: v.description,
            mode: v.mode,
            starts_at: v.starts_at,
            duration_minutes: v.duration_minutes,
            online_url: v.online_url,
            location: v.location,
            status: v.status,
            audience,
          },
        };
        break;
      }
      case 'attendance':
        name = 'admin_mark_attendance';
        args = { p_meeting_id: v.meeting, p_code: v.code };
        break;
      case 'publish':
      case 'announcement': {
        const raw = String(v.recipients ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (
          raw.length > 500 ||
          raw.some((s) => !/^[1-9]\d{0,14}$/.test(s)) ||
          new Set(raw).size !== raw.length
        ) {
          throw new GatewayError(400);
        }
        const recipients = raw.length ? raw.map(Number) : null;
        if (command.id === 'announcement') {
          name = 'team_create_announcement';
          args = {
            p_team_id: workspace.teamId,
            p_title: v.title,
            p_content: v.content,
            p_priority: v.priority,
            p_member_ids: recipients,
          };
        } else {
          name = recipients
            ? 'product_publish_targeted_announcement'
            : 'product_publish_announcement';
          args = {
            p_title: v.title,
            p_content: v.content,
            p_priority: v.priority,
            ...(recipients ? { p_members: recipients } : {}),
          };
        }
        break;
      }
      case 'announcement-active': {
        if (
          workspace.kind !== 'team' ||
          !Number.isSafeInteger(v.announcementId) ||
          Number(v.announcementId) <= 0
        ) {
          throw new GatewayError(400);
        }
        const changed = await rpc(
          'team_set_announcement_active',
          {
            p_team_id: workspace.teamId,
            p_announcement_id: v.announcementId,
            p_active: v.active === 'active',
          },
          token,
        );
        if (changed !== true) throw new GatewayError(404);
        return Response.json({ ok: true });
      }
      case 'announcement-update': {
        if (
          workspace.kind !== 'admin' ||
          !Number.isSafeInteger(v.announcementId) ||
          Number(v.announcementId) <= 0
        ) {
          throw new GatewayError(400);
        }
        const { base, key } = supabaseConfig();
        const response = await fetch(
          `${base}/rest/v1/announcements?id=eq.${v.announcementId}&team_id=is.null`,
          {
            method: 'PATCH',
            cache: 'no-store',
            signal: AbortSignal.timeout(15_000),
            headers: {
              apikey: key,
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              Prefer: 'return=representation',
            },
            body: JSON.stringify({
              title: v.title,
              content: v.content,
              priority: v.priority,
              is_active: v.active === 'active',
            }),
          },
        );
        const changed = (await response.json().catch(() => null)) as unknown;
        if (!response.ok || !Array.isArray(changed) || changed.length !== 1) {
          throw new GatewayError(403);
        }
        return Response.json({ ok: true });
      }
      case 'team-create':
        name = 'owner_create_team';
        args = { p_name: v.name, p_slug: v.slug };
        break;
      case 'team-update':
        name = 'owner_update_team_details';
        args = { p_team_id: input.teamId, p_name: v.name, p_slug: v.slug };
        break;
      case 'team-profile':
        name = 'owner_team_profile_set';
        args = {
          p_team_id: input.teamId,
          p_tagline: v.tagline ?? '',
          p_accent: v.accent,
          p_focus_areas: String(v.focus ?? '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
        };
        break;
      case 'team-seat': {
        const selected = String(v.permissions)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (
          !team ||
          !uuid.test(String(v.user)) ||
          !selected.length ||
          selected.some((k) => !teamPermissionKeys.includes(k))
        ) {
          throw new GatewayError(400);
        }
        name = 'owner_set_team_admin_seat';
        args = {
          p_team_id: input.teamId,
          p_role: v.role,
          p_user_id: v.user,
          p_permissions: Object.fromEntries(
            teamPermissionKeys.map((k) => [k, selected.includes(k)]),
          ),
        };
        break;
      }
      case 'admin-permissions': {
        const selected = String(v.permissions).split(',').filter(Boolean);
        if (
          !uuid.test(String(v.user)) ||
          selected.some((k) => !adminPermissionKeys.includes(k))
        ) {
          throw new GatewayError(400);
        }
        name = 'admin_update_permissions';
        args = {
          p_user_id: v.user,
          p_permissions: Object.fromEntries(
            adminPermissionKeys.map((k) => [k, selected.includes(k)]),
          ),
        };
        break;
      }
      case 'admin-capability':
        if (!uuid.test(String(v.user))) throw new GatewayError(400);
        name = 'admin_set_capability';
        args = {
          p_user_id: v.user,
          p_capability: v.capability,
          p_granted: v.granted === 'yes',
        };
        break;
      case 'reference':
        name = 'admin_save_reference';
        args = { p_payload: v };
        break;
      case 'reference-edit': {
        const { referenceId, ...reference } = v;
        name = 'admin_save_reference';
        args = { p_payload: { ...reference, id: referenceId } };
        break;
      }
      case 'payment':
        name = 'member_ledger_declare_payment';
        args = { p_payload: v };
        break;
      case 'icpc-note': {
        const { noteId, ...note } = v;
        if (noteId != null && Number(noteId) <= 0) throw new GatewayError(400);
        name = 'icpc_save_note';
        args = { p_payload: { ...note, id: noteId } };
        break;
      }
      case 'icpc-join':
        name = 'icpc_contest_join';
        args = { p_id: v.id };
        break;
      case 'icpc-progress':
        name = 'icpc_set_progress';
        args = { p_assignment_id: v.id, p_status: v.status };
        break;
      case 'icpc-topic':
        name = 'icpc_set_topic';
        args = { p_topic_id: v.id, p_status: v.status };
        break;
      case 'icpc-problem': {
        const { problemId, externalId, editorialUrl, topics, ...problem } = v;
        const tags = String(topics ?? '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        if (
          (problemId != null && Number(problemId) <= 0) ||
          tags.length > 100 ||
          new Set(tags).size !== tags.length
        ) {
          throw new GatewayError(400);
        }
        name = 'icpc_save_problem';
        args = {
          p_payload: {
            ...problem,
            id: problemId,
            external_id: externalId,
            editorial_url: editorialUrl,
            topics: tags,
          },
        };
        break;
      }
      case 'icpc-contest': {
        const { contestId, ...contest } = v;
        if (contestId != null && Number(contestId) <= 0) throw new GatewayError(400);
        name = 'icpc_save_contest';
        args = { p_payload: { ...contest, id: contestId } };
        break;
      }
      case 'icpc-link':
        name = 'icpc_link_platform';
        args = { p_payload: v };
        break;
      case 'icpc-rating':
        if (Number(v.rating) < 0 || Number(v.rating) > 10_000) throw new GatewayError(400);
        name = 'icpc_add_rating';
        args = { p_payload: v };
        break;
      case 'icpc-session': {
        const { sessionId, ...session } = v;
        if (sessionId != null && Number(sessionId) <= 0) throw new GatewayError(400);
        name = 'icpc_save_session';
        args = { p_payload: { ...session, id: sessionId } };
        break;
      }
      case 'icpc-assign':
        if (!uuid.test(String(v.user)) || Number(v.problem) <= 0) throw new GatewayError(400);
        name = 'icpc_assign_problem';
        args = { p_problem_id: v.problem, p_user_ids: [v.user], p_due: v.due };
        break;
      case 'icpc-result':
      case 'icpc-admin-result':
        if (
          Number(v.contest) <= 0 ||
          Number(v.solved) < 0 ||
          Number(v.penalty) < 0 ||
          (command.id === 'icpc-admin-result' && !uuid.test(String(v.user)))
        ) {
          throw new GatewayError(400);
        }
        name = 'icpc_contest_record';
        args = {
          p_payload: {
            contest_id: v.contest,
            solved: v.solved,
            penalty: v.penalty,
            rank: v.rank,
            rating_delta: v.rating_delta,
            ...(command.id === 'icpc-admin-result' ? { user_id: v.user } : {}),
          },
        };
        break;
      case 'project':
        name = 'web_create_project';
        args = {
          p_name: v.name,
          p_slug: v.slug,
          p_owner_member_id: v.owner,
          p_lead_member_id: v.lead,
        };
        break;
      case 'expense':
        name = 'admin_ledger_save_entry';
        args = { p_payload: { ...v, kind: 'expense' } };
        break;
      case 'expense-edit': {
        const ledger = (await rpc('admin_ledger_overview', { p_unit: null }, token)) as {
          entries?: Array<{ id: number; kind: string }>;
        };
        if (!ledger.entries?.some((e) => e.id === v.expenseId && e.kind === 'expense')) {
          throw new GatewayError(403);
        }
        name = 'admin_ledger_save_entry';
        args = {
          p_payload: {
            id: v.expenseId,
            kind: 'expense',
            title: v.title,
            amount: v.amount,
            occurred_on: v.occurred_on,
            note: v.note,
            category: v.category,
          },
        };
        break;
      }
      case 'due':
        name = 'admin_ledger_save_due';
        args = {
          p_payload: {
            member_id: v.member,
            label: v.label,
            amount: v.amount,
            due_on: v.due_on,
          },
        };
        break;
      case 'due-edit':
        name = 'admin_ledger_save_due';
        args = {
          p_payload: {
            id: v.dueId,
            member_id: v.member,
            label: v.label,
            amount: v.amount,
            due_on: v.due_on,
          },
        };
        break;
      case 'payment-decision': {
        const ledger = await productPage(workspace.kind, 'ledger', workspace.teamId);
        if (!ledger.choices.payment?.some((p) => p.value === String(v.payment))) {
          throw new GatewayError(403);
        }
        name = 'admin_ledger_decide';
        args = { p_id: v.payment, p_decision: v.decision, p_note: v.note, p_amount: null };
        break;
      }
      case 'project-status':
        if (!project) throw new GatewayError(403);
        name = 'web_set_project_status';
        args = { p_project_id: input.projectId, p_status: v.status };
        break;
      case 'project-consent':
        if (!project || input.kind !== 'member') throw new GatewayError(403);
        name = 'web_record_project_consent';
        args = {
          p_project_id: input.projectId,
          p_consent_type: v.consent,
          p_granted: v.granted === 'yes',
        };
        break;
      case 'project-member-status':
      case 'project-lead':
        if (
          !project ||
          input.kind !== 'admin' ||
          !project.choices.rosterMember.some((m) => m.value === String(v.rosterMember))
        ) {
          throw new GatewayError(403);
        }
        name = command.id === 'project-lead' ? 'web_set_project_leader' : 'web_set_project_member_status';
        args = {
          p_project_id: input.projectId,
          p_member_id: v.rosterMember,
          ...(command.id === 'project-member-status' ? { p_status: v.status } : {}),
        };
        break;
      case 'project-agreement':
        if (!project || input.kind !== 'admin') throw new GatewayError(403);
        name = 'web_amend_project_agreement';
        args = {
          p_project_id: input.projectId,
          p_ownership_model: v.ownership,
          p_ownership_notes: v.ownershipNotes ?? '',
          p_license_name: v.license,
          p_attribution_notes: v.attribution ?? '',
          p_terms: {},
        };
        break;
      case 'project-permissions':
        if (!project || input.kind !== 'admin') throw new GatewayError(403);
        name = 'web_set_project_permissions';
        args = {
          p_project_id: input.projectId,
          p_brand_use: v.brand === 'yes',
          p_public_showcase: v.showcase === 'yes',
        };
        break;
      case 'project-report-review':
        if (
          !project ||
          input.kind !== 'admin' ||
          !project.choices.report.some((r) => r.value === v.report)
        ) {
          throw new GatewayError(403);
        }
        name = 'web_review_member_report';
        args = {
          p_report_id: v.report,
          p_status: v.status,
          p_review_notes: v.notes ?? '',
          p_blocker_escalated: v.escalate === 'yes',
        };
        break;
      case 'project-task-create':
        if (
          !project ||
          input.kind !== 'admin' ||
          !input.projectId ||
          !project.choices.reporter.some((m) => m.value === String(v.reporter))
        ) {
          throw new GatewayError(403);
        }
        await saveProjectRecord(input.projectId, token, 'web_project_tasks', null, {
          title: v.title,
          description: v.description ?? '',
          priority: v.priority,
          reporter_member_id: v.reporter,
          due_date: v.due,
          status: 'backlog',
        });
        return Response.json({ ok: true });
      case 'project-task-assign':
        if (
          !project ||
          input.kind !== 'admin' ||
          !input.projectId ||
          !project.choices.task.some((t) => t.value === v.task) ||
          !project.choices.assignee.some((m) => m.value === String(v.assignee))
        ) {
          throw new GatewayError(403);
        }
        await assignProjectTask(input.projectId, String(v.task), Number(v.assignee), token);
        return Response.json({ ok: true });
      case 'project-dependency':
        if (
          !project ||
          input.kind !== 'admin' ||
          !input.projectId ||
          v.milestoneId === v.dependsOn ||
          !project.choices.milestoneId.some((m) => m.value === v.milestoneId) ||
          !project.choices.milestoneId.some((m) => m.value === v.dependsOn)
        ) {
          throw new GatewayError(403);
        }
        await saveProjectRecord(
          input.projectId,
          token,
          'web_project_milestone_dependencies',
          null,
          { milestone_id: v.milestoneId, depends_on_milestone_id: v.dependsOn },
        );
        return Response.json({ ok: true });
      case 'project-milestone':
      case 'project-resource':
      case 'project-integration': {
        if (!project || input.kind !== 'admin' || !input.projectId) throw new GatewayError(403);
        const milestone = command.id === 'project-milestone';
        const integration = command.id === 'project-integration';
        const id =
          String((milestone ? v.milestoneId : integration ? v.integrationId : v.resourceId) ?? '') ||
          null;
        const existing = milestone
          ? project.choices.milestoneId
          : integration
            ? project.choices.integrationId
            : project.choices.resourceId;
        if (id && !existing.some((item) => item.value === id)) throw new GatewayError(403);
        if (
          String(integration ? v.label : v.title).length > (integration ? 160 : 180) ||
          String(v.phase ?? '').length > 120 ||
          String(v.description ?? '').length > 10_000 ||
          (milestone && v.start && v.due && String(v.start) > String(v.due))
        ) {
          throw new GatewayError(400);
        }
        await saveProjectRecord(
          input.projectId,
          token,
          milestone
            ? 'web_project_milestones'
            : integration
              ? 'web_project_integrations'
              : 'web_resources',
          id,
          milestone
            ? {
                title: v.title,
                description: v.description ?? '',
                phase: v.phase ?? '',
                status: v.status,
                start_date: v.start,
                due_date: v.due,
              }
            : integration
              ? { label: v.label, link_url: v.url, integration_type: v.integrationType }
              : {
                  title: v.title,
                  description: v.description ?? '',
                  external_url: v.url,
                  category: v.category,
                },
        );
        return Response.json({ ok: true });
      }
      case 'project-deliverable': {
        if (!project || input.kind !== 'member' || !input.projectId) throw new GatewayError(403);
        const id = String(v.deliverableId ?? '') || null;
        if (id && !project.choices.deliverableId.some((d) => d.value === id)) {
          throw new GatewayError(403);
        }
        if (String(v.title).length > 180 || String(v.description ?? '').length > 10_000) {
          throw new GatewayError(400);
        }
        await submitProjectDeliverable(input.projectId, token, id, {
          title: v.title,
          description: v.description ?? '',
          evidence: v.evidence ? [{ url: v.evidence }] : [],
          due_date: v.due,
        });
        return Response.json({ ok: true });
      }
      case 'project-deliverable-review':
        if (
          !project ||
          input.kind !== 'admin' ||
          !input.projectId ||
          !project.choices.deliverable.some((d) => d.value === v.deliverable)
        ) {
          throw new GatewayError(403);
        }
        await saveProjectRecord(
          input.projectId,
          token,
          'web_project_deliverables',
          String(v.deliverable),
          { status: v.status, review_notes: v.notes ?? '' },
        );
        return Response.json({ ok: true });
      case 'project-member':
        if (!project || input.kind !== 'admin') throw new GatewayError(403);
        name = 'web_add_project_member';
        args = {
          p_project_id: input.projectId,
          p_member_id: v.member,
          p_role: v.role,
          p_responsibility: v.responsibility ?? '',
        };
        break;
      case 'project-task':
        if (!project || !project.choices.task.some((t) => t.value === v.task)) {
          throw new GatewayError(403);
        }
        name = 'web_transition_project_task';
        args = { p_task_id: v.task, p_to_status: v.status, p_comment: v.comment };
        break;
      case 'project-report':
        if (!project) throw new GatewayError(403);
        name = 'web_submit_member_report';
        args = {
          p_project_id: input.projectId,
          p_period_start: v.period_start,
          p_period_end: v.period_end,
          p_completed_this_week: v.completed,
          p_working_on: v.working,
          p_next_week_plan: v.next,
          p_deliverables_complete: v.complete === 'yes',
          p_blockers: v.blockers ?? '',
          p_support_needed: v.support === 'yes',
          p_references_and_attachments: [],
        };
        break;
      default:
        throw new GatewayError(403);
    }

    const result = await rpc(name, args, token);
    if (
      command.id === 'attendance' &&
      !['marked', 'duplicate'].includes((result as { status?: string })?.status ?? '')
    ) {
      throw new GatewayError(400);
    }
    return Response.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return failure(
      error instanceof TypeError || error instanceof SyntaxError ? new GatewayError(400) : error,
    );
  }
}
