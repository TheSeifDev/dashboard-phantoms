-- PHANTOMS internal team project workspace (forward-only).
-- Team projects, phases, and tasks are separate from Web Projects and public.tasks.
BEGIN;

/* Explicit, opt-in team permissions. Existing seats receive false only. */
ALTER TABLE public.team_admin_assignments
  DROP CONSTRAINT IF EXISTS team_admin_permissions_valid;
ALTER TABLE public.team_admin_assignments
  ALTER COLUMN permissions SET DEFAULT '{"dashboard":false,"members":false,"tasks":false,"ranking":false,"notes":false,"announcements":false,"whatsapp":false,"ai_assistant":false,"team_projects":false,"team_performance":false}'::jsonb;

UPDATE public.team_admin_assignments
SET permissions = permissions || '{"team_projects":false,"team_performance":false}'::jsonb
WHERE NOT (permissions ? 'team_projects') OR NOT (permissions ? 'team_performance');

ALTER TABLE public.team_admin_assignments
  ADD CONSTRAINT team_admin_permissions_valid CHECK (
    jsonb_typeof(permissions) = 'object'
    AND jsonb_typeof(permissions -> 'dashboard') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'members') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'tasks') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'ranking') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'notes') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'announcements') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'whatsapp') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'ai_assistant') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'team_projects') IS NOT DISTINCT FROM 'boolean'
    AND jsonb_typeof(permissions -> 'team_performance') IS NOT DISTINCT FROM 'boolean'
    AND permissions - ARRAY[
      'dashboard','members','tasks','ranking','notes','announcements','whatsapp','ai_assistant',
      'team_projects','team_performance'
    ]::TEXT[] = '{}'::jsonb
  );

/* Extend the trusted team permission allowlist without making global permissions. */
CREATE OR REPLACE FUNCTION public.has_team_permission(p_team_id UUID, p_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_team_id IS NULL OR p_permission <> ALL (
      ARRAY[
        'dashboard','members','tasks','ranking','notes','announcements','whatsapp','ai_assistant',
        'team_projects','team_performance'
      ]::TEXT[]
    ) OR auth.uid() IS NULL THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM public.team_admin_assignments AS a
      JOIN public.teams AS t ON t.id = a.team_id AND t.is_active
      JOIN auth.users AS u ON u.id = a.user_id
      WHERE a.team_id = p_team_id
        AND a.user_id = auth.uid()
        AND u.deleted_at IS NULL
        AND (u.banned_until IS NULL OR u.banned_until <= now())
        AND a.permissions @> jsonb_build_object(p_permission, TRUE)
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.has_team_permission(UUID, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.has_team_permission(UUID, TEXT) TO authenticated;

/* Keep Owner's seat editor contract in sync; do not rewrite its other checks. */
DO $migration$
DECLARE
  v_definition TEXT;
  v_old TEXT := 'ARRAY[''dashboard'',''members'',''tasks'',''ranking'',''notes'',''announcements'',''whatsapp'',''ai_assistant'']';
  v_new TEXT := 'ARRAY[''dashboard'',''members'',''tasks'',''ranking'',''notes'',''announcements'',''whatsapp'',''ai_assistant'',''team_projects'',''team_performance'']';
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'owner_set_team_admin_seat'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_team_id uuid, p_role text, p_user_id uuid, p_permissions jsonb';
  IF v_definition IS NULL OR position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'TEAM_SEAT_PERMISSION_CONTRACT_MISMATCH';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$migration$;

/* Keep Owner's team assignment RPC in sync with the explicit Team-only bits.
   Preserve the existing eligibility, owner-only, upsert and audit contracts. */
CREATE OR REPLACE FUNCTION public.owner_assign_team_admin(
  p_team_id UUID, p_user_id UUID, p_role TEXT, p_permissions JSONB
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_assignment_id UUID;
  v_previous JSONB;
  v_keys CONSTANT TEXT[] := ARRAY[
    'dashboard','members','tasks','ranking','notes','announcements','whatsapp','ai_assistant',
    'team_projects','team_performance'
  ];
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'OWNER_ONLY'; END IF;
  IF p_team_id IS NULL OR p_user_id IS NULL OR p_role IS NULL OR p_role NOT IN ('head','monitor')
     OR p_permissions IS NULL OR jsonb_typeof(p_permissions) <> 'object'
     OR NOT (p_permissions ?& v_keys) OR p_permissions - v_keys <> '{}'::jsonb
     OR EXISTS (SELECT 1 FROM unnest(v_keys) AS k WHERE jsonb_typeof(p_permissions -> k) <> 'boolean') THEN
    RAISE EXCEPTION 'INVALID_TEAM_ASSIGNMENT';
  END IF;
  PERFORM 1 FROM public.teams WHERE id=p_team_id AND is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND_OR_DISABLED'; END IF;
  PERFORM 1 FROM auth.users WHERE id=p_user_id AND email_confirmed_at IS NOT NULL
    AND deleted_at IS NULL AND (banned_until IS NULL OR banned_until <= now()) AND NOT COALESCE(is_sso_user, FALSE);
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_ADMIN_USER_NOT_ELIGIBLE'; END IF;
  SELECT jsonb_build_object('role', role, 'permissions', permissions) INTO v_previous
    FROM public.team_admin_assignments WHERE team_id=p_team_id AND user_id=p_user_id FOR UPDATE;
  INSERT INTO public.team_admin_assignments(team_id, user_id, role, permissions, created_by)
  VALUES (p_team_id, p_user_id, p_role, p_permissions, auth.uid())
  ON CONFLICT (team_id, user_id) DO UPDATE
    SET role=EXCLUDED.role, permissions=EXCLUDED.permissions, created_at=now(), created_by=auth.uid()
  RETURNING id INTO v_assignment_id;
  INSERT INTO public.team_access_audit(actor_user_id, team_id, subject_user_id, action, details)
  VALUES (auth.uid(), p_team_id, p_user_id,
    CASE WHEN v_previous IS NULL THEN 'admin_assigned' ELSE 'admin_permissions_changed' END,
    jsonb_build_object('previous', COALESCE(v_previous, '{}'::jsonb),
      'current', jsonb_build_object('role', p_role, 'permissions', p_permissions)));
  RETURN v_assignment_id;
END;
$$;

/* Global fallback is read directly from admin_accounts so team seats can never
   satisfy a global feature check, even if an older helper is too broad. */
CREATE OR REPLACE FUNCTION public.team_workspace_global_permission(p_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL
    AND p_permission = ANY (ARRAY['dashboard','members','tasks','ranking']::TEXT[])
    AND (
      public.is_owner()
      OR EXISTS (
        SELECT 1 FROM public.admin_accounts AS a
        WHERE a.user_id = auth.uid() AND a.role = 'admin'
          AND a.permissions @> jsonb_build_object(p_permission, TRUE)
      )
    );
$$;
REVOKE ALL ON FUNCTION public.team_workspace_global_permission(TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.team_workspace_global_permission(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_view_team_console(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND p_team_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team_id AND t.is_active)
    AND (
      public.team_workspace_global_permission('dashboard')
      OR public.team_workspace_global_permission('members')
      OR public.team_workspace_global_permission('tasks')
      OR public.team_workspace_global_permission('ranking')
      OR EXISTS (
        SELECT 1
        FROM public.team_admin_assignments a
        JOIN auth.users u ON u.id = a.user_id
        WHERE a.team_id = p_team_id AND a.user_id = auth.uid()
          AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until <= now())
      )
    );
$$;
REVOKE ALL ON FUNCTION public.can_view_team_console(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_team_console(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_manage_team_console(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND p_team_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team_id AND t.is_active)
    AND (
      public.team_workspace_global_permission('dashboard')
      OR public.has_team_permission(p_team_id, 'team_performance')
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_team_console(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_team_console(UUID) TO authenticated;

/* Goal and written-plan RPCs already delegate to can_manage_team_console;
   replacing that trusted predicate above extends them without rewriting their
   validation, audit, or ownership behavior. Assert that contract before use. */
DO $migration$
DECLARE
  v_definition TEXT;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'owner_team_goal_save'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid) =
      'p_team_id uuid, p_goal_id bigint, p_title text, p_metric text, p_target_value integer, p_current_value integer, p_due_date date, p_status text';
  IF v_definition IS NULL OR position('public.can_manage_team_console(p_team_id)' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'TEAM_GOAL_SAVE_PERMISSION_CONTRACT_MISMATCH';
  END IF;

  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_definition
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'owner_team_goal_delete'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_team_id uuid, p_goal_id bigint';
  IF v_definition IS NULL OR position('public.can_manage_team_console(p_team_id)' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'TEAM_GOAL_DELETE_PERMISSION_CONTRACT_MISMATCH';
  END IF;
END;
$migration$;

/* Narrow the previous broad console payload by feature permission. Never expose
   Web Projects data through a team RPC; those records stay in their own domain. */
CREATE OR REPLACE FUNCTION public.owner_team_console(p_team_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_team public.teams%ROWTYPE;
  v_can_members BOOLEAN;
  v_can_tasks BOOLEAN;
  v_can_ranking BOOLEAN;
  v_can_dashboard BOOLEAN;
  v_can_performance BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF NOT public.can_view_team_console(p_team_id) THEN RAISE EXCEPTION 'TEAM_ACCESS_DENIED'; END IF;
  SELECT * INTO v_team FROM public.teams AS t WHERE t.id = p_team_id;
  IF NOT FOUND OR NOT v_team.is_active THEN RAISE EXCEPTION 'TEAM_NOT_FOUND_OR_DISABLED'; END IF;

  v_can_dashboard := public.team_workspace_global_permission('dashboard')
    OR public.has_team_permission(p_team_id, 'dashboard');
  v_can_members := public.team_workspace_global_permission('dashboard') OR public.team_workspace_global_permission('members')
    OR public.has_team_permission(p_team_id, 'members');
  v_can_tasks := public.team_workspace_global_permission('dashboard') OR public.team_workspace_global_permission('tasks')
    OR public.has_team_permission(p_team_id, 'tasks');
  v_can_ranking := public.team_workspace_global_permission('dashboard') OR public.team_workspace_global_permission('ranking')
    OR public.has_team_permission(p_team_id, 'ranking');
  v_can_performance := public.can_manage_team_console(p_team_id);

  RETURN pg_catalog.jsonb_build_object(
    'team', pg_catalog.jsonb_build_object(
      'team_id', v_team.id, 'slug', v_team.slug, 'name', v_team.name,
      'is_active', v_team.is_active, 'created_at', v_team.created_at
    ),
    'members', CASE WHEN v_can_members THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'member_id', m.id,
        'full_name', m.full_name,
        'email', m.email,
        'membership_status', tm.status,
        'team_bonus', CASE WHEN v_can_ranking THEN COALESCE(mt.bonus_points, 0) ELSE NULL END,
        'main_bonus', CASE WHEN public.team_workspace_global_permission('dashboard') THEN COALESCE((
          SELECT pg_catalog.sum((pg_catalog.regexp_match(n.text, E'\\[B:([+-]?[0-9]{1,9})\\]'))[1]::BIGINT)
          FROM public.notes AS n WHERE n.target_member_id = m.id AND n.text ~ E'\\[B:'
        ), 0) ELSE NULL END,
        'evaluation_count', CASE WHEN v_can_ranking THEN (
          SELECT pg_catalog.count(*) FROM public.member_evaluations AS e
          WHERE e.team_id = p_team_id AND e.member_id = m.id
        ) ELSE NULL END
      ) ORDER BY m.full_name)
      FROM public.team_memberships AS tm
      JOIN public.members AS m ON m.id = tm.member_id
      LEFT JOIN public.team_member_metrics AS mt ON mt.team_id = tm.team_id AND mt.member_id = tm.member_id
      WHERE tm.team_id = p_team_id AND tm.status = 'active'
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'tasks', CASE WHEN v_can_tasks THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', t.id, 'title', t.title, 'description', t.description,
        'has_deadline', t.has_deadline, 'deadline_date', t.deadline_date,
        'bonus_points', COALESCE(t.bonus_points, 0),
        'assigned_all', t.assigned_to = pg_catalog.to_jsonb('ALL'::TEXT),
        'assignees', COALESCE((
          SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'member_id', tm2.member_id, 'full_name', m2.full_name,
            'status', COALESCE(t.tracking -> tm2.member_id::TEXT ->> 'status', 'pending')
          ) ORDER BY m2.full_name)
          FROM public.team_memberships AS tm2
          JOIN public.members AS m2 ON m2.id = tm2.member_id
          WHERE tm2.team_id = t.team_id AND tm2.status = 'active'
            AND (t.assigned_to = pg_catalog.to_jsonb('ALL'::TEXT) OR t.assigned_to ? tm2.member_id::TEXT)
        ), '[]'::JSONB),
        'state', CASE
          WHEN pg_catalog.jsonb_typeof(t.tracking) <> 'object' OR t.tracking = '{}'::JSONB THEN 'open'
          WHEN EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(t.tracking) AS e WHERE e.value ->> 'status' = 'revision') THEN 'revision'
          WHEN EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(t.tracking) AS e WHERE e.value ->> 'status' = 'under_review') THEN 'review'
          WHEN NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(t.tracking) AS e WHERE COALESCE(e.value ->> 'status', '') <> 'approved') THEN 'approved'
          ELSE 'open' END,
        'created_at', t.created_at
      ) ORDER BY t.created_at DESC, t.id DESC)
      FROM public.tasks AS t WHERE t.team_id = p_team_id
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'evaluations', CASE WHEN v_can_ranking THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', e.id, 'member_id', e.member_id, 'member_name', m.full_name,
        'title', e.title, 'grade', e.grade, 'points', e.points,
        'feedback', e.feedback, 'created_at', e.created_at
      ) ORDER BY e.created_at DESC, e.id DESC)
      FROM public.member_evaluations AS e JOIN public.members AS m ON m.id = e.member_id
      WHERE e.team_id = p_team_id
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'goals', CASE WHEN v_can_performance THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', g.id, 'title', g.title, 'metric', g.metric,
        'target_value', g.target_value, 'current_value', g.current_value,
        'due_date', g.due_date, 'status', g.status, 'updated_at', g.updated_at
      ) ORDER BY g.status, g.due_date NULLS LAST, g.id)
      FROM public.team_performance_goals AS g WHERE g.team_id = p_team_id
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'references', CASE WHEN v_can_dashboard THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', r.id, 'title', r.title, 'url', r.url, 'description', r.description,
        'category', r.category, 'team_scoped', r.team_id IS NOT NULL, 'created_at', r.created_at
      ) ORDER BY r.team_id NULLS FIRST, r.created_at DESC)
      FROM public.reference_links AS r WHERE r.team_id = p_team_id OR r.team_id IS NULL
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'project_tasks', '[]'::JSONB,
    'project_reports', '[]'::JSONB,
    'resources', '[]'::JSONB,
    'can_view_members', v_can_members,
    'can_view_tasks', v_can_tasks,
    'can_view_ranking', v_can_ranking,
    'can_view_performance', v_can_performance
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.team_plan_get(p_team_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_team public.teams%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF NOT public.can_manage_team_console(p_team_id) THEN RAISE EXCEPTION 'TEAM_PERFORMANCE_PERMISSION_REQUIRED'; END IF;
  SELECT * INTO v_team FROM public.teams AS t WHERE t.id = p_team_id AND t.is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND_OR_DISABLED'; END IF;
  RETURN (
    SELECT pg_catalog.jsonb_build_object(
      'team_id', v_team.id, 'plan', COALESCE(p.plan, ''),
      'updated_at', p.plan_updated_at, 'can_edit', TRUE
    )
    FROM (SELECT 1) AS one LEFT JOIN public.team_profiles AS p ON p.team_id = v_team.id
  );
END;
$$;

/* Separate, team-owned project domain. Composite FKs make cross-team/project
   references impossible even if a future RPC is written incorrectly. */
CREATE TABLE public.team_projects (
  id UUID PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES public.teams(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planning',
  priority TEXT NOT NULL DEFAULT 'normal',
  start_date DATE,
  due_date DATE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT team_projects_title_len CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  CONSTRAINT team_projects_description_len CHECK (char_length(description) <= 4000),
  CONSTRAINT team_projects_status_check CHECK (status IN ('planning','active','on_hold','completed','archived')),
  CONSTRAINT team_projects_priority_check CHECK (priority IN ('low','normal','high','critical')),
  CONSTRAINT team_projects_dates_check CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date),
  CONSTRAINT team_projects_team_id_id_unique UNIQUE (team_id, id)
);

CREATE TABLE public.team_project_milestones (
  id UUID PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  team_id UUID NOT NULL,
  project_id UUID NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'planned',
  start_date DATE,
  due_date DATE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT team_project_milestones_project_fk FOREIGN KEY (team_id, project_id)
    REFERENCES public.team_projects(team_id, id) ON DELETE CASCADE,
  CONSTRAINT team_project_milestones_title_len CHECK (char_length(btrim(title)) BETWEEN 1 AND 160),
  CONSTRAINT team_project_milestones_description_len CHECK (char_length(description) <= 3000),
  CONSTRAINT team_project_milestones_status_check CHECK (status IN ('planned','active','done','blocked')),
  CONSTRAINT team_project_milestones_dates_check CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date),
  CONSTRAINT team_project_milestones_sort_check CHECK (sort_order BETWEEN 0 AND 10000),
  CONSTRAINT team_project_milestones_team_project_id_unique UNIQUE (team_id, project_id, id)
);

CREATE TABLE public.team_project_tasks (
  id UUID PRIMARY KEY DEFAULT extensions.gen_random_uuid(),
  team_id UUID NOT NULL,
  project_id UUID NOT NULL,
  milestone_id UUID,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assigned_member_id BIGINT REFERENCES public.members(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'backlog',
  priority TEXT NOT NULL DEFAULT 'normal',
  start_date DATE,
  due_date DATE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT team_project_tasks_project_fk FOREIGN KEY (team_id, project_id)
    REFERENCES public.team_projects(team_id, id) ON DELETE CASCADE,
  CONSTRAINT team_project_tasks_milestone_fk FOREIGN KEY (team_id, project_id, milestone_id)
    REFERENCES public.team_project_milestones(team_id, project_id, id) ON DELETE RESTRICT,
  CONSTRAINT team_project_tasks_title_len CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  CONSTRAINT team_project_tasks_description_len CHECK (char_length(description) <= 4000),
  CONSTRAINT team_project_tasks_status_check CHECK (status IN ('backlog','todo','in_progress','in_review','done','blocked','cancelled')),
  CONSTRAINT team_project_tasks_priority_check CHECK (priority IN ('low','normal','high','critical')),
  CONSTRAINT team_project_tasks_dates_check CHECK (start_date IS NULL OR due_date IS NULL OR start_date <= due_date)
);

CREATE INDEX team_projects_team_status_idx ON public.team_projects(team_id, status, due_date);
CREATE INDEX team_project_milestones_project_order_idx ON public.team_project_milestones(team_id, project_id, sort_order, due_date);
CREATE INDEX team_project_tasks_project_status_idx ON public.team_project_tasks(team_id, project_id, status, due_date);
CREATE INDEX team_project_tasks_assignee_idx ON public.team_project_tasks(team_id, assigned_member_id, status);

ALTER TABLE public.team_projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_project_milestones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_project_tasks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_projects, public.team_project_milestones, public.team_project_tasks FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.can_manage_team_projects(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND p_team_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team_id AND t.is_active)
    AND (
      public.team_workspace_global_permission('dashboard')
      OR public.has_team_permission(p_team_id, 'team_projects')
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_team_projects(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_team_projects(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_manage_team_project_tasks(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL AND p_team_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p_team_id AND t.is_active)
    AND (
      public.team_workspace_global_permission('dashboard')
      OR (
        public.has_team_permission(p_team_id, 'team_projects')
        AND public.has_team_permission(p_team_id, 'tasks')
      )
    );
$$;
REVOKE ALL ON FUNCTION public.can_manage_team_project_tasks(UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_team_project_tasks(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.team_project_workspace_get(p_team_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF NOT public.can_manage_team_projects(p_team_id) THEN RAISE EXCEPTION 'TEAM_PROJECTS_PERMISSION_REQUIRED'; END IF;

  RETURN pg_catalog.jsonb_build_object(
    'team_id', p_team_id,
    'projects', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', p.id, 'team_id', p.team_id, 'title', p.title, 'description', p.description,
        'status', p.status, 'priority', p.priority, 'start_date', p.start_date,
        'due_date', p.due_date, 'created_at', p.created_at, 'updated_at', p.updated_at
      ) ORDER BY CASE p.status WHEN 'active' THEN 0 WHEN 'planning' THEN 1 WHEN 'on_hold' THEN 2 WHEN 'completed' THEN 3 ELSE 4 END,
        p.due_date NULLS LAST, p.title)
      FROM public.team_projects p WHERE p.team_id = p_team_id
    ), '[]'::JSONB),
    'milestones', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', m.id, 'team_id', m.team_id, 'project_id', m.project_id,
        'title', m.title, 'description', m.description, 'status', m.status,
        'start_date', m.start_date, 'due_date', m.due_date, 'sort_order', m.sort_order,
        'created_at', m.created_at, 'updated_at', m.updated_at
      ) ORDER BY m.project_id, m.sort_order, m.due_date NULLS LAST, m.title)
      FROM public.team_project_milestones m WHERE m.team_id = p_team_id
    ), '[]'::JSONB),
    'tasks', CASE WHEN public.can_manage_team_project_tasks(p_team_id) THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', t.id, 'team_id', t.team_id, 'project_id', t.project_id,
        'milestone_id', t.milestone_id, 'title', t.title, 'description', t.description,
        'assigned_member_id', t.assigned_member_id, 'assignee_name', m.full_name,
        'status', t.status, 'priority', t.priority, 'start_date', t.start_date,
        'due_date', t.due_date, 'created_at', t.created_at, 'updated_at', t.updated_at
      ) ORDER BY t.due_date NULLS LAST, t.created_at DESC)
      FROM public.team_project_tasks t
      LEFT JOIN public.members m ON m.id = t.assigned_member_id
      WHERE t.team_id = p_team_id
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'members', CASE WHEN public.can_manage_team_project_tasks(p_team_id) THEN COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'member_id', m.id, 'full_name', m.full_name
      ) ORDER BY m.full_name)
      FROM public.team_memberships tm
      JOIN public.members m ON m.id = tm.member_id AND m.work_status = 'active'
      WHERE tm.team_id = p_team_id AND tm.status = 'active'
    ), '[]'::JSONB) ELSE '[]'::JSONB END,
    'can_manage_tasks', public.can_manage_team_project_tasks(p_team_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.team_project_save(
  p_team_id UUID, p_project_id UUID, p_title TEXT, p_description TEXT,
  p_status TEXT, p_priority TEXT, p_start_date DATE, p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id UUID; v_status TEXT := COALESCE(NULLIF(btrim(p_status), ''), 'planning');
  v_priority TEXT := COALESCE(NULLIF(btrim(p_priority), ''), 'normal');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF NOT public.can_manage_team_projects(p_team_id) THEN RAISE EXCEPTION 'TEAM_PROJECTS_PERMISSION_REQUIRED'; END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 160
     OR p_description IS NULL OR char_length(p_description) > 4000
     OR v_status NOT IN ('planning','active','on_hold','completed','archived')
     OR v_priority NOT IN ('low','normal','high','critical')
     OR (p_start_date IS NOT NULL AND p_due_date IS NOT NULL AND p_start_date > p_due_date) THEN
    RAISE EXCEPTION 'INVALID_TEAM_PROJECT';
  END IF;
  IF p_project_id IS NULL THEN
    INSERT INTO public.team_projects(team_id, title, description, status, priority, start_date, due_date, created_by)
    VALUES (p_team_id, btrim(p_title), p_description, v_status, v_priority, p_start_date, p_due_date, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.team_projects p SET title = btrim(p_title), description = p_description,
      status = v_status, priority = v_priority, start_date = p_start_date, due_date = p_due_date,
      updated_at = now()
    WHERE p.id = p_project_id AND p.team_id = p_team_id
    RETURNING p.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'TEAM_PROJECT_NOT_FOUND'; END IF;
  END IF;
  RETURN (SELECT pg_catalog.jsonb_build_object(
    'id', p.id, 'team_id', p.team_id, 'title', p.title, 'description', p.description,
    'status', p.status, 'priority', p.priority, 'start_date', p.start_date,
    'due_date', p.due_date, 'created_at', p.created_at, 'updated_at', p.updated_at
  ) FROM public.team_projects p WHERE p.id = v_id AND p.team_id = p_team_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.team_project_milestone_save(
  p_team_id UUID, p_project_id UUID, p_milestone_id UUID, p_title TEXT,
  p_description TEXT, p_status TEXT, p_start_date DATE, p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id UUID; v_status TEXT := COALESCE(NULLIF(btrim(p_status), ''), 'planned');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF NOT public.can_manage_team_projects(p_team_id) THEN RAISE EXCEPTION 'TEAM_PROJECTS_PERMISSION_REQUIRED'; END IF;
  IF p_project_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.team_projects p WHERE p.id = p_project_id AND p.team_id = p_team_id
  ) THEN RAISE EXCEPTION 'TEAM_PROJECT_NOT_FOUND'; END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 160
     OR p_description IS NULL OR char_length(p_description) > 3000
     OR v_status NOT IN ('planned','active','done','blocked')
     OR (p_start_date IS NOT NULL AND p_due_date IS NOT NULL AND p_start_date > p_due_date) THEN
    RAISE EXCEPTION 'INVALID_TEAM_PROJECT_MILESTONE';
  END IF;
  IF p_milestone_id IS NULL THEN
    INSERT INTO public.team_project_milestones(team_id, project_id, title, description, status, start_date, due_date, created_by)
    VALUES (p_team_id, p_project_id, btrim(p_title), p_description, v_status, p_start_date, p_due_date, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.team_project_milestones m SET title = btrim(p_title), description = p_description,
      status = v_status, start_date = p_start_date, due_date = p_due_date, updated_at = now()
    WHERE m.id = p_milestone_id AND m.project_id = p_project_id AND m.team_id = p_team_id
    RETURNING m.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'TEAM_PROJECT_MILESTONE_NOT_FOUND'; END IF;
  END IF;
  RETURN (SELECT pg_catalog.jsonb_build_object(
    'id', m.id, 'team_id', m.team_id, 'project_id', m.project_id,
    'title', m.title, 'description', m.description, 'status', m.status,
    'start_date', m.start_date, 'due_date', m.due_date, 'sort_order', m.sort_order,
    'created_at', m.created_at, 'updated_at', m.updated_at
  ) FROM public.team_project_milestones m WHERE m.id = v_id AND m.team_id = p_team_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.team_project_task_save(
  p_team_id UUID, p_project_id UUID, p_task_id UUID, p_milestone_id UUID,
  p_title TEXT, p_description TEXT, p_assigned_member_id BIGINT,
  p_status TEXT, p_priority TEXT, p_start_date DATE, p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id UUID; v_status TEXT := COALESCE(NULLIF(btrim(p_status), ''), 'backlog');
  v_priority TEXT := COALESCE(NULLIF(btrim(p_priority), ''), 'normal');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF NOT public.can_manage_team_project_tasks(p_team_id) THEN RAISE EXCEPTION 'TEAM_PROJECT_TASKS_PERMISSION_REQUIRED'; END IF;
  IF p_project_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.team_projects p WHERE p.id = p_project_id AND p.team_id = p_team_id AND p.status <> 'archived'
  ) THEN RAISE EXCEPTION 'TEAM_PROJECT_NOT_FOUND'; END IF;
  IF p_milestone_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.team_project_milestones m
    WHERE m.id = p_milestone_id AND m.project_id = p_project_id AND m.team_id = p_team_id
  ) THEN RAISE EXCEPTION 'TEAM_PROJECT_MILESTONE_NOT_FOUND'; END IF;
  IF p_assigned_member_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.team_memberships tm
    JOIN public.members m ON m.id = tm.member_id AND m.work_status = 'active'
    WHERE tm.team_id = p_team_id AND tm.member_id = p_assigned_member_id AND tm.status = 'active'
  ) THEN RAISE EXCEPTION 'TEAM_PROJECT_ASSIGNEE_NOT_ACTIVE'; END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200
     OR p_description IS NULL OR char_length(p_description) > 4000
     OR v_status NOT IN ('backlog','todo','in_progress','in_review','done','blocked','cancelled')
     OR v_priority NOT IN ('low','normal','high','critical')
     OR (p_start_date IS NOT NULL AND p_due_date IS NOT NULL AND p_start_date > p_due_date) THEN
    RAISE EXCEPTION 'INVALID_TEAM_PROJECT_TASK';
  END IF;
  IF p_task_id IS NULL THEN
    INSERT INTO public.team_project_tasks(
      team_id, project_id, milestone_id, title, description, assigned_member_id,
      status, priority, start_date, due_date, created_by
    ) VALUES (
      p_team_id, p_project_id, p_milestone_id, btrim(p_title), p_description, p_assigned_member_id,
      v_status, v_priority, p_start_date, p_due_date, auth.uid()
    ) RETURNING id INTO v_id;
  ELSE
    UPDATE public.team_project_tasks t SET milestone_id = p_milestone_id, title = btrim(p_title),
      description = p_description, assigned_member_id = p_assigned_member_id,
      status = v_status, priority = v_priority, start_date = p_start_date, due_date = p_due_date,
      updated_at = now()
    WHERE t.id = p_task_id AND t.project_id = p_project_id AND t.team_id = p_team_id
    RETURNING t.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'TEAM_PROJECT_TASK_NOT_FOUND'; END IF;
  END IF;
  RETURN (SELECT pg_catalog.jsonb_build_object(
    'id', t.id, 'team_id', t.team_id, 'project_id', t.project_id,
    'milestone_id', t.milestone_id, 'title', t.title, 'description', t.description,
    'assigned_member_id', t.assigned_member_id, 'assignee_name', m.full_name,
    'status', t.status, 'priority', t.priority, 'start_date', t.start_date,
    'due_date', t.due_date, 'created_at', t.created_at, 'updated_at', t.updated_at
  ) FROM public.team_project_tasks t LEFT JOIN public.members m ON m.id = t.assigned_member_id
    WHERE t.id = v_id AND t.team_id = p_team_id);
END;
$$;

REVOKE ALL ON FUNCTION public.team_project_workspace_get(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.team_project_save(UUID, UUID, TEXT, TEXT, TEXT, TEXT, DATE, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.team_project_milestone_save(UUID, UUID, UUID, TEXT, TEXT, TEXT, DATE, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.team_project_task_save(UUID, UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, TEXT, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.team_project_workspace_get(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.team_project_save(UUID, UUID, TEXT, TEXT, TEXT, TEXT, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.team_project_milestone_save(UUID, UUID, UUID, TEXT, TEXT, TEXT, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.team_project_task_save(UUID, UUID, UUID, UUID, TEXT, TEXT, BIGINT, TEXT, TEXT, DATE, DATE) TO authenticated;

COMMIT;
