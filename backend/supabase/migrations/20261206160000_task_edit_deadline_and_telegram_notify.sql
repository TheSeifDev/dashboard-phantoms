-- Fix task deadline off-by-one-day (UTC 23:59:59.999Z -> Africa/Cairo end of day),
-- format Telegram task deadlines cleanly in Arabic (Africa/Cairo),
-- and add team_update_task, team_notify_task, and admin_notify_task RPCs.
BEGIN;

-- 1) Fix existing tasks created with `${YYYY-MM-DD}T23:59:59.999Z` (UTC),
--    which rendered as the next calendar day in Africa/Cairo (+02:00/+03:00).
--    tasks_guard_team_task_mutation() rejects every team-task UPDATE that has no
--    authenticated actor, so the one-off backfill suspends it for the statement
--    only. The ALTER TABLE statements are transactional: a failure restores it.
ALTER TABLE public.tasks DISABLE TRIGGER tasks_guard_team_task_mutation;
UPDATE public.tasks
SET deadline_date = pg_catalog.to_char(
  ((pg_catalog.left(deadline_date, 10) || ' 23:59:00')::timestamp AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'UTC',
  'YYYY-MM-DD"T"HH24:MI:SS"Z"'
)
WHERE has_deadline = true
  AND deadline_date IS NOT NULL
  AND deadline_date ~ '^\d{4}-\d{2}-\d{2}T23:59:59\.999Z$';
ALTER TABLE public.tasks ENABLE TRIGGER tasks_guard_team_task_mutation;

-- 2) Human-readable Arabic deadline formatter for Telegram (prevents BiDi scrambling
--    of raw ISO timestamps and converts UTC timestamps to Africa/Cairo).
CREATE OR REPLACE FUNCTION public.telegram_format_deadline(p_deadline TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_date DATE;
  v_ts TIMESTAMPTZ;
  v_cairo TIMESTAMP;
  v_months CONSTANT TEXT[] := ARRAY[
    'يناير','فبراير','مارس','أبريل','مايو','يونيو',
    'يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر'
  ];
  v_month TEXT;
  v_hour INT;
  v_minute INT;
  v_hour12 INT;
  v_period TEXT;
BEGIN
  IF p_deadline IS NULL OR pg_catalog.btrim(p_deadline) = '' THEN
    RETURN '';
  END IF;

  IF p_deadline ~ '^\d{4}-\d{2}-\d{2}$' THEN
    v_date := p_deadline::DATE;
    v_month := v_months[EXTRACT(MONTH FROM v_date)::INT];
    RETURN EXTRACT(DAY FROM v_date)::INT::TEXT || ' ' || v_month || ' ' || EXTRACT(YEAR FROM v_date)::INT::TEXT;
  END IF;

  v_ts := p_deadline::TIMESTAMPTZ;
  v_cairo := v_ts AT TIME ZONE 'Africa/Cairo';
  v_month := v_months[EXTRACT(MONTH FROM v_cairo)::INT];
  v_hour := EXTRACT(HOUR FROM v_cairo)::INT;
  v_minute := EXTRACT(MINUTE FROM v_cairo)::INT;

  -- End-of-day deadlines (23:59) don't need a noisy 11:59 PM suffix.
  IF v_hour = 23 AND v_minute = 59 THEN
    RETURN EXTRACT(DAY FROM v_cairo)::INT::TEXT || ' ' || v_month || ' ' || EXTRACT(YEAR FROM v_cairo)::INT::TEXT;
  END IF;

  v_period := CASE WHEN v_hour >= 12 THEN 'م' ELSE 'ص' END;
  v_hour12 := v_hour % 12;
  IF v_hour12 = 0 THEN v_hour12 := 12; END IF;

  RETURN EXTRACT(DAY FROM v_cairo)::INT::TEXT || ' ' || v_month || ' ' || EXTRACT(YEAR FROM v_cairo)::INT::TEXT
    || '، ' || v_hour12::TEXT || ':' || pg_catalog.lpad(v_minute::TEXT, 2, '0') || ' ' || v_period;
EXCEPTION WHEN others THEN
  RETURN p_deadline;
END;
$$;
REVOKE ALL ON FUNCTION public.telegram_format_deadline(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_format_deadline(TEXT) TO service_role;

-- Update task-created Telegram trigger to format the deadline cleanly.
CREATE OR REPLACE FUNCTION public.telegram_notify_task()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_body TEXT;
  v_deadline_label TEXT;
  v_member BIGINT;
BEGIN
  IF NOT COALESCE((SELECT notify_tasks FROM public.telegram_settings WHERE id = 1), false) THEN RETURN NEW; END IF;
  v_body := format(E'<b>مهمة جديدة</b>\n%s', NEW.title);
  IF NEW.has_deadline AND NEW.deadline_date IS NOT NULL THEN
    v_deadline_label := public.telegram_format_deadline(NEW.deadline_date);
    IF v_deadline_label <> '' THEN
      v_body := v_body || E'\nالموعد: ' || v_deadline_label;
    END IF;
  END IF;
  IF NEW.description IS NOT NULL AND btrim(NEW.description) <> '' THEN
    v_body := v_body || E'\n' || left(NEW.description, 300);
  END IF;
  IF NEW.assigned_to = to_jsonb('ALL'::text) THEN
    PERFORM public.telegram_enqueue_everyone('task', v_body, jsonb_build_object('task_id', NEW.id), NULL, NULL);
  ELSE
    FOR v_member IN SELECT (value)::bigint FROM jsonb_array_elements_text(COALESCE(NEW.assigned_to, '[]'::jsonb)) LOOP
      PERFORM public.telegram_enqueue_member(v_member, 'task', v_body,
        jsonb_build_object('task_id', NEW.id), 'task:' || NEW.id || ':' || v_member);
    END LOOP;
  END IF;
  RETURN NEW;
EXCEPTION WHEN others THEN RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.telegram_notify_task() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_notify_task() TO service_role;

-- 3) Allow scoped team task edits via guard_team_task_mutation() + team_update_task().
CREATE OR REPLACE FUNCTION public.guard_team_task_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_context TEXT := COALESCE(current_setting('phantoms.internal_team_task_operation', TRUE), '');
  v_task_id BIGINT;
  v_member_id BIGINT;
  v_action TEXT;
  v_expected_key TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.team_id IS NULL THEN RETURN NEW; END IF;
    IF auth.uid() IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.teams AS t WHERE t.id = NEW.team_id AND t.is_active)
       OR NOT (public.has_global_admin_permission('tasks') OR public.has_team_permission(NEW.team_id, 'tasks'))
       OR v_context IS DISTINCT FROM 'create:' || NEW.team_id::TEXT THEN
      RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.team_id IS NULL THEN RETURN OLD; END IF;
    IF auth.uid() IS NULL
       OR NOT EXISTS (SELECT 1 FROM public.teams AS t WHERE t.id = OLD.team_id AND t.is_active)
       OR NOT (public.has_global_admin_permission('tasks') OR public.has_team_permission(OLD.team_id, 'tasks'))
       OR v_context IS DISTINCT FROM 'delete:' || OLD.id::TEXT || ':' || OLD.team_id::TEXT THEN
      RAISE EXCEPTION 'TEAM_TASK_USE_SCOPED_DELETE_RPC';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.team_id IS NULL AND NEW.team_id IS NULL THEN RETURN NEW; END IF;
  IF OLD.team_id IS NULL OR NEW.team_id IS NULL OR OLD.team_id IS DISTINCT FROM NEW.team_id THEN
    RAISE EXCEPTION 'TEAM_TASK_SCOPE_IMMUTABLE';
  END IF;
  IF auth.uid() IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.teams AS t WHERE t.id = NEW.team_id AND t.is_active) THEN
    RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
  END IF;

  IF v_context = 'edit:' || OLD.id::TEXT || ':' || OLD.team_id::TEXT THEN
    IF NOT (public.has_global_admin_permission('tasks') OR public.has_team_permission(NEW.team_id, 'tasks')) THEN
      RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
    END IF;
    RETURN NEW;
  END IF;

  IF (to_jsonb(OLD) - 'tracking') IS DISTINCT FROM (to_jsonb(NEW) - 'tracking') THEN
    RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
  END IF;

  IF v_context LIKE 'review:' || OLD.id::TEXT || ':%' THEN
    IF NOT (public.has_global_admin_permission('tasks') OR public.has_team_permission(NEW.team_id, 'tasks'))
       OR split_part(v_context, ':', 3) !~ '^[1-9][0-9]{0,18}$'
       OR split_part(v_context, ':', 4) NOT IN ('approve', 'revoke', 'revision') THEN
      RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
    END IF;
    v_task_id := split_part(v_context, ':', 2)::BIGINT;
    v_member_id := split_part(v_context, ':', 3)::BIGINT;
    v_action := split_part(v_context, ':', 4);
    v_expected_key := v_member_id::TEXT;
    IF v_task_id IS DISTINCT FROM OLD.id
       OR (COALESCE(OLD.tracking, '{}'::JSONB) - v_expected_key)
          IS DISTINCT FROM (COALESCE(NEW.tracking, '{}'::JSONB) - v_expected_key) THEN
      RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
    END IF;
    RETURN NEW;
  ELSIF v_context LIKE 'member_submit:' || OLD.id::TEXT || ':%' THEN
    IF split_part(v_context, ':', 3) !~ '^[1-9][0-9]{0,18}$' THEN
      RAISE EXCEPTION 'TEAM_TASK_WRITE_FORBIDDEN';
    END IF;
    v_task_id := split_part(v_context, ':', 2)::BIGINT;
    v_member_id := split_part(v_context, ':', 3)::BIGINT;
    v_expected_key := v_member_id::TEXT;
    IF v_task_id IS DISTINCT FROM OLD.id
       OR (COALESCE(OLD.tracking, '{}'::JSONB) - v_expected_key)
          IS DISTINCT FROM (COALESCE(NEW.tracking, '{}'::JSONB) - v_expected_key)
       OR NOT public.has_team_member_identity(NEW.team_id, v_member_id) THEN
      RAISE EXCEPTION 'TEAM_TASK_MEMBER_SUBMISSION_FORBIDDEN';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'TEAM_TASK_USE_SCOPED_REVIEW_RPC';
END;
$$;
REVOKE ALL ON FUNCTION public.guard_team_task_mutation() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.team_update_task(
  p_team_id UUID,
  p_task_id BIGINT,
  p_title TEXT,
  p_description TEXT,
  p_assigned_to JSONB,
  p_has_deadline BOOLEAN,
  p_deadline_date TIMESTAMPTZ,
  p_bonus_points INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_element JSONB;
  v_target_text TEXT;
  v_target_id BIGINT;
  v_target_ids BIGINT[] := ARRAY[]::BIGINT[];
  v_normalized_targets JSONB := '[]'::JSONB;
  v_deadline_text TEXT;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF p_team_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.teams AS t WHERE t.id = p_team_id AND t.is_active
  ) THEN RAISE EXCEPTION 'TEAM_NOT_FOUND_OR_DISABLED'; END IF;
  IF NOT (public.has_global_admin_permission('tasks') OR public.has_team_permission(p_team_id, 'tasks')) THEN
    RAISE EXCEPTION 'TEAM_TASKS_PERMISSION_REQUIRED';
  END IF;
  IF p_task_id IS NULL OR p_task_id <= 0 THEN RAISE EXCEPTION 'INVALID_TASK_ID'; END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200
     OR (p_description IS NOT NULL AND char_length(p_description) > 10000)
     OR p_has_deadline IS NULL OR p_bonus_points IS NULL OR p_bonus_points NOT BETWEEN 0 AND 50
     OR (p_has_deadline AND p_deadline_date IS NULL)
     OR (NOT p_has_deadline AND p_deadline_date IS NOT NULL) THEN
    RAISE EXCEPTION 'INVALID_TEAM_TASK';
  END IF;

  IF p_assigned_to = to_jsonb('ALL'::TEXT) THEN
    v_normalized_targets := to_jsonb('ALL'::TEXT);
  ELSE
    IF p_assigned_to IS NULL OR jsonb_typeof(p_assigned_to) <> 'array'
       OR jsonb_array_length(p_assigned_to) = 0 OR jsonb_array_length(p_assigned_to) > 500 THEN
      RAISE EXCEPTION 'INVALID_TEAM_TASK_TARGETS';
    END IF;
    FOR v_element IN SELECT value FROM jsonb_array_elements(p_assigned_to) AS e(value) LOOP
      IF jsonb_typeof(v_element) NOT IN ('string', 'number') THEN RAISE EXCEPTION 'INVALID_TEAM_TASK_TARGETS'; END IF;
      v_target_text := v_element #>> '{}';
      IF v_target_text !~ '^[1-9][0-9]{0,18}$' THEN RAISE EXCEPTION 'INVALID_TEAM_TASK_TARGETS'; END IF;
      BEGIN
        v_target_id := v_target_text::BIGINT;
      EXCEPTION WHEN numeric_value_out_of_range THEN
        RAISE EXCEPTION 'INVALID_TEAM_TASK_TARGETS';
      END;
      IF v_target_id <= 0 OR v_target_id = ANY(v_target_ids) THEN RAISE EXCEPTION 'INVALID_TEAM_TASK_TARGETS'; END IF;
      IF NOT EXISTS (
        SELECT 1 FROM public.team_memberships AS tm
        JOIN public.members AS m ON m.id = tm.member_id
        WHERE tm.team_id = p_team_id AND tm.member_id = v_target_id
          AND tm.status = 'active' AND m.work_status = 'active'
      ) THEN RAISE EXCEPTION 'TEAM_TASK_TARGET_NOT_ACTIVE_MEMBER'; END IF;
      v_target_ids := array_append(v_target_ids, v_target_id);
      v_normalized_targets := v_normalized_targets || to_jsonb(v_target_id::TEXT);
    END LOOP;
  END IF;

  PERFORM 1 FROM public.tasks AS t WHERE t.id = p_task_id AND t.team_id = p_team_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'TASK_NOT_FOUND'; END IF;

  IF p_has_deadline THEN
    v_deadline_text := to_char(p_deadline_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  END IF;

  PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation', 'edit:' || p_task_id::TEXT || ':' || p_team_id::TEXT, TRUE);
  UPDATE public.tasks
  SET title = btrim(p_title),
      description = p_description,
      has_deadline = p_has_deadline,
      deadline_date = v_deadline_text,
      assigned_to = v_normalized_targets,
      bonus_points = p_bonus_points
  WHERE id = p_task_id AND team_id = p_team_id;
  PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation', '', TRUE);
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.team_update_task(UUID, BIGINT, TEXT, TEXT, JSONB, BOOLEAN, TIMESTAMPTZ, INT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.team_update_task(UUID, BIGINT, TEXT, TEXT, JSONB, BOOLEAN, TIMESTAMPTZ, INT) TO authenticated;

-- 4) On-demand Telegram notification RPCs for team tasks and global tasks.
CREATE OR REPLACE FUNCTION public.team_notify_task(
  p_team_id UUID,
  p_task_id BIGINT,
  p_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_team_slug TEXT;
  v_body TEXT;
  v_deadline_label TEXT;
  v_queued INT := 0;
  v_member BIGINT;
  v_bot_enabled BOOLEAN := public.telegram_settings_enabled();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  SELECT t.slug INTO v_team_slug FROM public.teams AS t WHERE t.id = p_team_id AND t.is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'TEAM_NOT_FOUND_OR_DISABLED'; END IF;
  IF NOT (public.has_global_admin_permission('tasks') OR public.has_team_permission(p_team_id, 'tasks')) THEN
    RAISE EXCEPTION 'TEAM_TASKS_PERMISSION_REQUIRED';
  END IF;
  IF p_task_id IS NULL OR p_task_id <= 0 THEN RAISE EXCEPTION 'INVALID_TASK_ID'; END IF;

  SELECT * INTO v_task FROM public.tasks AS tk WHERE tk.id = p_task_id AND tk.team_id = p_team_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'TASK_NOT_FOUND'; END IF;

  IF NOT v_bot_enabled THEN
    RETURN jsonb_build_object('queued', 0, 'bot_enabled', false);
  END IF;

  v_body := format(E'<b>تذكير بمهمة</b>\n%s', v_task.title);
  IF v_task.has_deadline AND v_task.deadline_date IS NOT NULL THEN
    v_deadline_label := public.telegram_format_deadline(v_task.deadline_date);
    IF v_deadline_label <> '' THEN
      v_body := v_body || E'\nالموعد: ' || v_deadline_label;
    END IF;
  END IF;
  IF p_message IS NOT NULL AND btrim(p_message) <> '' THEN
    v_body := v_body || E'\n' || left(btrim(p_message), 300);
  ELSIF v_task.description IS NOT NULL AND btrim(v_task.description) <> '' THEN
    v_body := v_body || E'\n' || left(v_task.description, 300);
  END IF;

  IF v_task.assigned_to = to_jsonb('ALL'::TEXT) THEN
    v_queued := public.telegram_enqueue_everyone('task', v_body, jsonb_build_object('task_id', v_task.id), v_team_slug, NULL);
  ELSE
    FOR v_member IN SELECT (value)::bigint FROM jsonb_array_elements_text(COALESCE(v_task.assigned_to, '[]'::jsonb)) LOOP
      IF public.telegram_enqueue_member(v_member, 'task', v_body, jsonb_build_object('task_id', v_task.id), NULL) IS NOT NULL THEN
        v_queued := v_queued + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('queued', COALESCE(v_queued, 0), 'bot_enabled', true);
END;
$$;
REVOKE ALL ON FUNCTION public.team_notify_task(UUID, BIGINT, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.team_notify_task(UUID, BIGINT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_notify_task(
  p_task_id BIGINT,
  p_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_task public.tasks%ROWTYPE;
  v_body TEXT;
  v_deadline_label TEXT;
  v_queued INT := 0;
  v_member BIGINT;
  v_bot_enabled BOOLEAN := public.telegram_settings_enabled();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'AUTHENTICATION_REQUIRED'; END IF;
  IF p_task_id IS NULL OR p_task_id <= 0 THEN RAISE EXCEPTION 'INVALID_TASK_ID'; END IF;

  SELECT * INTO v_task FROM public.tasks AS tk WHERE tk.id = p_task_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'TASK_NOT_FOUND'; END IF;

  IF v_task.team_id IS NOT NULL THEN
    RETURN public.team_notify_task(v_task.team_id, p_task_id, p_message);
  END IF;

  IF NOT public.has_global_admin_permission('tasks') THEN
    RAISE EXCEPTION 'TASKS_PERMISSION_REQUIRED';
  END IF;

  IF NOT v_bot_enabled THEN
    RETURN jsonb_build_object('queued', 0, 'bot_enabled', false);
  END IF;

  v_body := format(E'<b>تذكير بمهمة</b>\n%s', v_task.title);
  IF v_task.has_deadline AND v_task.deadline_date IS NOT NULL THEN
    v_deadline_label := public.telegram_format_deadline(v_task.deadline_date);
    IF v_deadline_label <> '' THEN
      v_body := v_body || E'\nالموعد: ' || v_deadline_label;
    END IF;
  END IF;
  IF p_message IS NOT NULL AND btrim(p_message) <> '' THEN
    v_body := v_body || E'\n' || left(btrim(p_message), 300);
  ELSIF v_task.description IS NOT NULL AND btrim(v_task.description) <> '' THEN
    v_body := v_body || E'\n' || left(v_task.description, 300);
  END IF;

  IF v_task.assigned_to = to_jsonb('ALL'::TEXT) THEN
    v_queued := public.telegram_enqueue_everyone('task', v_body, jsonb_build_object('task_id', v_task.id), NULL, NULL);
  ELSE
    FOR v_member IN SELECT (value)::bigint FROM jsonb_array_elements_text(COALESCE(v_task.assigned_to, '[]'::jsonb)) LOOP
      IF public.telegram_enqueue_member(v_member, 'task', v_body, jsonb_build_object('task_id', v_task.id), NULL) IS NOT NULL THEN
        v_queued := v_queued + 1;
      END IF;
    END LOOP;
  END IF;

  RETURN jsonb_build_object('queued', COALESCE(v_queued, 0), 'bot_enabled', true);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_notify_task(BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notify_task(BIGINT, TEXT) TO authenticated;

-- 5) Include submission_url, note, and updated_at in owner_team_console task assignees
--    so team managers can inspect member submissions before approving or requesting revision.
DO $migration$
DECLARE
  v_def TEXT;
  v_old TEXT := $sql$            'status', COALESCE(t.tracking -> tm2.member_id::TEXT ->> 'status', 'pending')$sql$;
  v_new TEXT := $sql$            'status', COALESCE(t.tracking -> tm2.member_id::TEXT ->> 'status', 'pending'),
            'submission_url', COALESCE(t.tracking -> tm2.member_id::TEXT ->> 'submission_url', ''),
            'note', COALESCE(t.tracking -> tm2.member_id::TEXT ->> 'note', ''),
            'updated_at', t.tracking -> tm2.member_id::TEXT ->> 'updated_at'$sql$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(p.oid) INTO v_def
  FROM pg_catalog.pg_proc AS p
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname = 'owner_team_console'
    AND pg_catalog.pg_get_function_identity_arguments(p.oid) = 'p_team_id uuid';
  IF v_def IS NOT NULL AND position('submission_url' IN v_def) = 0 AND position(v_old IN v_def) > 0 THEN
    v_def := replace(v_def, v_old, v_new);
    EXECUTE v_def;
  END IF;
END;
$migration$;

COMMIT;
