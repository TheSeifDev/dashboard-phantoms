-- Forward-only canonical task projection, lifecycle, review, and scoring remediation.
-- No existing table rows, historical scores, or legacy history are rewritten or deleted.
-- Existing access checks, privacy branches, SECURITY DEFINER settings, and authenticated-only grants are retained.
BEGIN;

-- Preserve historical rows without rewriting them; new tasks and task edits get a
-- server-owned task timestamp, and older rows fall back to created_at in projections.
ALTER TABLE public.work_tasks ADD COLUMN updated_at timestamptz;
CREATE OR REPLACE FUNCTION public.work_v2_stamp_task_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    NEW.updated_at := statement_timestamp();
  ELSE
    NEW.updated_at := coalesce(NEW.created_at,statement_timestamp());
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_stamp_task_updated_at() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER work_tasks_stamp_updated_at
BEFORE INSERT OR UPDATE ON public.work_tasks
FOR EACH ROW EXECUTE FUNCTION public.work_v2_stamp_task_updated_at();

-- Extend canonical lifecycle & audit constraints additively while keeping
-- backward compatibility with revision_requested and legacy callers.
ALTER TABLE public.work_assignments DROP CONSTRAINT IF EXISTS work_assignments_state_check;
ALTER TABLE public.work_assignments ADD CONSTRAINT work_assignments_state_check
  CHECK (state IN ('assigned','in_progress','submitted','under_review','revision_requested','changes_requested','approved','rejected','cancelled'));

ALTER TABLE public.work_reviews DROP CONSTRAINT IF EXISTS work_reviews_decision_check;
ALTER TABLE public.work_reviews ADD CONSTRAINT work_reviews_decision_check
  CHECK (decision IN ('approved','revision_requested','changes_requested','rejected'));

ALTER TABLE public.work_domain_events DROP CONSTRAINT IF EXISTS work_domain_events_type_check;
ALTER TABLE public.work_domain_events ADD CONSTRAINT work_domain_events_type_check
  CHECK (type IN (
    'task_assigned','task_started','task_submitted','task_review_started',
    'task_review_note','task_score_adjusted','task_approved',
    'task_revision_requested','task_rejected','task_reassigned'
  ));

-- Attribute newly-created immutable domain events and capture transition metadata.
-- Existing events remain NULL / '{}' so no historical attribution is fabricated.
ALTER TABLE public.work_domain_events ADD COLUMN actor_id uuid;
ALTER TABLE public.work_domain_events
  ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}'::jsonb
  CONSTRAINT work_domain_events_metadata_object_check CHECK (jsonb_typeof(metadata) = 'object');

ALTER TABLE public.work_task_audit DROP CONSTRAINT IF EXISTS work_task_audit_action_check;
ALTER TABLE public.work_task_audit ADD CONSTRAINT work_task_audit_action_check
  CHECK (action IN ('created','edited','assignment_reviewed','review_started','review_note_added','score_adjusted'));

ALTER TABLE public.work_performance_events DROP CONSTRAINT IF EXISTS work_performance_events_type_v2_check;
ALTER TABLE public.work_performance_events ADD CONSTRAINT work_performance_events_type_v2_check
  CHECK (event_type IN ('approval','rejection','adjustment','bonus','minus'));

-- Safe helper functions reachable only from SECURITY DEFINER task RPCs.
-- They return display names / allow-listed GitHub avatar URLs, never emails.
CREATE FUNCTION public.work_v2_member_avatar(p_custom_fields jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_raw text; v_handle text;
BEGIN
  IF p_custom_fields IS NULL OR jsonb_typeof(p_custom_fields) <> 'object' THEN
    RETURN NULL;
  END IF;
  v_raw := btrim(coalesce(p_custom_fields->>'github', ''));
  IF v_raw = '' THEN RETURN NULL; END IF;
  v_handle := regexp_replace(v_raw, '^https?://(www\.)?github\.com/', '', 'i');
  v_handle := regexp_replace(v_handle, '^@', '');
  v_handle := split_part(v_handle, '/', 1);
  v_handle := split_part(v_handle, '?', 1);
  IF v_handle ~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$' THEN
    RETURN 'https://github.com/' || v_handle || '.png?size=80';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_member_avatar(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_actor_role(p_user uuid, p_team uuid, p_workspace text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_user IS NULL THEN NULL
    WHEN p_workspace = 'member' THEN 'member'
    ELSE coalesce(
      (SELECT CASE WHEN aa.role = 'owner' THEN 'owner' ELSE 'admin' END
       FROM public.admin_accounts aa WHERE aa.user_id = p_user LIMIT 1),
      (SELECT ta.role FROM public.team_admin_assignments ta
       WHERE ta.user_id = p_user AND (p_team IS NULL OR ta.team_id = p_team)
       ORDER BY CASE ta.role WHEN 'head' THEN 1 ELSE 2 END LIMIT 1),
      'member'
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_actor_role(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_deadline_state(p_deadline timestamptz, p_state text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE
    WHEN p_deadline IS NULL THEN 'no_deadline'
    WHEN p_state IN ('approved','rejected','cancelled') THEN 'completed'
    WHEN p_deadline < now() THEN 'overdue'
    ELSE 'on_time'
  END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_deadline_state(timestamptz,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_emit_v2(
  p_task uuid,
  p_assignment uuid,
  p_member bigint,
  p_version integer,
  p_type text,
  p_metadata jsonb
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid; v_meta jsonb;
BEGIN
  v_meta := CASE WHEN p_metadata IS NOT NULL AND jsonb_typeof(p_metadata) = 'object' THEN p_metadata ELSE '{}'::jsonb END;
  INSERT INTO public.work_domain_events(task_id,assignment_id,member_id,version,type,actor_id,metadata)
  VALUES(p_task,p_assignment,p_member,p_version,p_type,auth.uid(),v_meta) RETURNING id INTO v_event;
  INSERT INTO public.work_notification_outbox(event_id,channel,dedup_key)
  SELECT v_event,c,v_event::text||':'||c FROM unnest(ARRAY['in_app','push','telegram']) AS c;
  RETURN v_event;
END;
$$;
REVOKE ALL ON FUNCTION public.work_emit_v2(uuid,uuid,bigint,integer,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.work_emit(p_task uuid,p_assignment uuid,p_member bigint,p_version integer,p_type text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN public.work_emit_v2(p_task,p_assignment,p_member,p_version,p_type,'{}'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.work_emit(uuid,uuid,bigint,integer,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_actor_display_name(p_user uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(
    (SELECT nullif(btrim(m.full_name),'') FROM public.member_auth_bindings b
      JOIN public.members m ON m.id=b.member_id AND m.work_status='active'
      WHERE b.auth_user_id=p_user LIMIT 1),
    (SELECT nullif(btrim(u.raw_user_meta_data->>'full_name'),'') FROM auth.users u WHERE u.id=p_user),
    (SELECT nullif(btrim(u.raw_user_meta_data->>'name'),'') FROM auth.users u WHERE u.id=p_user),
    public.work_v2_reviewer_name(p_user,'admin'),
    CASE WHEN p_user IS NULL THEN NULL ELSE 'Task actor' END
  );
$$;
REVOKE ALL ON FUNCTION public.work_v2_actor_display_name(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_named_member_ids(p_ids jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(p_ids)<>'array' THEN coalesce(p_ids,'[]'::jsonb)
    ELSE coalesce((SELECT jsonb_agg(to_jsonb(coalesce(nullif(btrim(m.full_name),''),'Member #'||x.value)) ORDER BY x.ordinality)
      FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY AS x(value,ordinality)
      LEFT JOIN public.members m ON m.id::text=x.value),'[]'::jsonb) END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_named_member_ids(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_named_reviewer_ids(p_ids jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(p_ids)<>'array' THEN coalesce(p_ids,'[]'::jsonb)
    ELSE coalesce((SELECT jsonb_agg(to_jsonb(CASE WHEN x.value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN public.work_v2_actor_display_name(x.value::uuid) ELSE 'Unknown reviewer' END) ORDER BY x.ordinality)
      FROM jsonb_array_elements_text(p_ids) WITH ORDINALITY AS x(value,ordinality)),'[]'::jsonb) END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_named_reviewer_ids(jsonb) FROM PUBLIC, anon, authenticated, service_role;

-- Extend work_task_action_v2 with full lifecycle transitions (start_review,
-- changes_requested -> in_progress -> submitted -> under_review), review notes,
-- explicit immutable bonus/minus scoring events with mandatory reason, and
-- structured Africa/Cairo transition audit metadata.
CREATE OR REPLACE FUNCTION public.work_task_action_v2(p_request_id uuid, p_workspace text, p_team uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid(); v_action text; v_request jsonb; v_saved public.work_command_receipts%ROWTYPE;
  v_task public.work_tasks%ROWTYPE; v_assignment public.work_assignments%ROWTYPE;
  v_member bigint; v_member_id bigint; v_reviewer uuid; v_text_id text; v_role text;
  v_members jsonb; v_collaborators jsonb; v_reviewers jsonb; v_reference jsonb;
  v_title text; v_description text; v_deadline timestamptz; v_points integer;
  v_priority text; v_category text; v_scope text; v_bonus integer; v_minus integer;
  v_old_values jsonb; v_new_values jsonb; v_edit_id uuid; v_event uuid;
  v_new_team uuid; v_old_assignment_ids jsonb; v_reassign boolean; v_existing_assignment public.work_assignments%ROWTYPE;
  v_submission uuid; v_prev_state text; v_state text; v_type text; v_decision text; v_result jsonb;
  v_expected integer; v_old_impact integer; v_new_impact integer; v_reviewer_ok boolean;
  v_manager_ok boolean; v_count integer; v_seen integer;
  v_actor_role text; v_event_note text; v_event_bonus integer := 0; v_event_minus integer := 0;
  v_score_kind text; v_score_points integer; v_score_delta integer; v_reason text;
  v_meta jsonb;
BEGIN
  IF v_actor IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
  END IF;
  PERFORM public.assert_member_live_auth_session();
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=v_actor AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  v_action := p_payload ->> 'action';
  IF v_action NOT IN ('create','edit','start','submit','start_review','review','reject','review_note','adjust_score') THEN
    RAISE EXCEPTION 'WORK_INVALID_ACTION' USING ERRCODE = '22023';
  END IF;
  IF octet_length(p_payload::text)>32768 OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (key = ANY(CASE v_action
      WHEN 'create' THEN ARRAY['action','title','description','deadline','points','priority','category','scope','reference','bonus','minus','memberIds','collaboratorIds','reviewerIds']::text[]
      WHEN 'edit' THEN ARRAY['action','taskId','expectedVersion','teamId','title','description','deadline','points','priority','category','scope','reference','bonus','minus','memberIds','collaboratorIds','reviewerIds']::text[]
      WHEN 'start' THEN ARRAY['action','assignmentId','expectedVersion']::text[]
      WHEN 'submit' THEN ARRAY['action','assignmentId','expectedVersion','note','url']::text[]
      WHEN 'start_review' THEN ARRAY['action','assignmentId','expectedVersion','note']::text[]
      WHEN 'review' THEN ARRAY['action','assignmentId','expectedVersion','submissionId','decision','feedback']::text[]
      WHEN 'review_note' THEN ARRAY['action','assignmentId','expectedVersion','note']::text[]
      WHEN 'adjust_score' THEN ARRAY['action','assignmentId','expectedVersion','kind','points','reason']::text[]
      ELSE ARRAY['action','assignmentId','expectedVersion','submissionId','feedback']::text[] END))
  ) THEN RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text || ':' || p_request_id::text,0));

  IF v_action = 'create' THEN
    IF p_workspace NOT IN ('admin','team') OR (p_workspace='team' AND p_team IS NULL) THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    PERFORM public.work_assert_access(p_workspace,p_team,NULL,true);
  ELSIF v_action = 'edit' THEN
    IF p_workspace NOT IN ('admin','team') OR (p_workspace='team' AND p_team IS NULL)
       OR coalesce(p_payload->>'taskId','') !~* '^[0-9a-f-]{36}$' THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_task FROM public.work_tasks WHERE id=(p_payload->>'taskId')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
    IF p_workspace='team' AND p_team IS DISTINCT FROM v_task.team_id THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    PERFORM public.work_assert_access(p_workspace,v_task.team_id,NULL,true);
  ELSE
    IF coalesce(p_payload->>'assignmentId','') !~* '^[0-9a-f-]{36}$' THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_assignment FROM public.work_assignments WHERE id=(p_payload->>'assignmentId')::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO STRICT v_task FROM public.work_tasks WHERE id=v_assignment.task_id FOR UPDATE;
    SELECT * INTO v_assignment FROM public.work_assignments a WHERE a.id=v_assignment.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
    IF v_action IN ('start','submit') THEN
      IF p_workspace <> 'member' THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
      v_member := (public.get_member_password_access() ->> 'member_id')::bigint;
      IF v_member IS NULL OR v_member IS DISTINCT FROM v_assignment.member_id
         OR NOT public.work_v2_member_in_team(v_task.team_id,v_member) THEN
        RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF p_workspace NOT IN ('admin','team') OR (p_workspace='team' AND p_team IS DISTINCT FROM v_task.team_id)
        OR (p_workspace='admin' AND p_team IS NOT NULL) THEN
        RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
      END IF;
      v_manager_ok := CASE WHEN p_workspace='team' THEN public.has_team_permission(v_task.team_id,'tasks')
        ELSE public.has_global_admin_permission('tasks') END;
      v_reviewer_ok := EXISTS (SELECT 1 FROM public.work_task_reviewers r
        WHERE r.task_id=v_task.id AND r.reviewer_id=v_actor);
      IF NOT (v_manager_ok OR v_reviewer_ok) THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;

  v_request := jsonb_build_object('workspace',p_workspace,'team',p_team,'payload',p_payload);
  SELECT * INTO v_saved FROM public.work_command_receipts WHERE actor_id=v_actor AND request_id=p_request_id;
  IF FOUND THEN
    IF v_saved.request IS DISTINCT FROM v_request THEN
      RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505';
    END IF;
    RETURN v_saved.response;
  END IF;

  v_actor_role := public.work_v2_actor_role(v_actor, coalesce(v_task.team_id, p_team), p_workspace);

  IF v_action='create' THEN
    v_title := btrim(coalesce(p_payload->>'title',''));
    v_description := coalesce(p_payload->>'description','');
    v_points := CASE WHEN coalesce(p_payload->>'points','') ~ '^-?[0-9]{1,3}$' THEN (p_payload->>'points')::integer END;
    v_priority := coalesce(p_payload->>'priority','normal');
    v_category := btrim(coalesce(p_payload->>'category','general'));
    v_scope := coalesce(p_payload->>'scope',CASE WHEN p_team IS NULL THEN 'global' ELSE 'team' END);
    v_bonus := CASE WHEN coalesce(p_payload->>'bonus','0') ~ '^[0-9]{1,2}$' THEN coalesce(p_payload->>'bonus','0')::integer END;
    v_minus := CASE WHEN coalesce(p_payload->>'minus','0') ~ '^[0-9]{1,2}$' THEN coalesce(p_payload->>'minus','0')::integer END;
    v_members := p_payload->'memberIds';
    v_collaborators := coalesce(p_payload->'collaboratorIds','[]'::jsonb);
    v_reviewers := coalesce(p_payload->'reviewerIds','[]'::jsonb);
    v_reference := public.work_v2_validate_reference(p_payload->'reference');
    IF v_title IS NULL OR char_length(v_title) NOT BETWEEN 1 AND 200 OR char_length(v_description)>10000
       OR v_points IS NULL OR v_points NOT BETWEEN 0 AND 50
       OR v_priority NOT IN ('low','normal','high','urgent')
       OR char_length(v_category) NOT BETWEEN 1 AND 80 OR v_category ~ '[[:cntrl:]]'
       OR v_scope NOT IN ('global','team','members') OR v_bonus IS NULL OR v_bonus NOT BETWEEN 0 AND 50
       OR v_minus IS NULL OR v_minus NOT BETWEEN 0 AND 50 THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
    END IF;
    IF (v_scope='global' AND (p_team IS NOT NULL OR p_workspace<>'admin'))
       OR (v_scope='team' AND p_team IS NULL) THEN
      RAISE EXCEPTION 'WORK_INVALID_SCOPE' USING ERRCODE = '22023';
    END IF;
    IF p_payload ? 'deadline' AND p_payload->'deadline' <> 'null'::jsonb THEN
      IF (p_payload->>'deadline') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
        RAISE EXCEPTION 'WORK_INVALID_DEADLINE' USING ERRCODE = '22023';
      END IF;
      v_deadline := (p_payload->>'deadline')::timestamptz;
      IF NOT isfinite(v_deadline) THEN RAISE EXCEPTION 'WORK_INVALID_DEADLINE' USING ERRCODE = '22023'; END IF;
    END IF;
    IF jsonb_typeof(v_members) IS DISTINCT FROM 'array'
       OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(v_members)='array' THEN v_members ELSE '[]'::jsonb END),0) NOT BETWEEN 1 AND 500
       OR jsonb_typeof(v_collaborators) IS DISTINCT FROM 'array'
       OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(v_collaborators)='array' THEN v_collaborators ELSE '[]'::jsonb END),0)>500
       OR jsonb_typeof(v_reviewers) IS DISTINCT FROM 'array'
       OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(v_reviewers)='array' THEN v_reviewers ELSE '[]'::jsonb END),0)>100 THEN
      RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
    END IF;
    IF p_team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id=p_team AND is_active) THEN
      RAISE EXCEPTION 'WORK_INVALID_SCOPE' USING ERRCODE = '22023';
    END IF;
    SELECT count(*),count(DISTINCT value) INTO v_count,v_seen FROM jsonb_array_elements_text(v_members);
    IF v_count<>v_seen THEN RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
    SELECT count(*),count(DISTINCT value) INTO v_count,v_seen FROM jsonb_array_elements_text(v_collaborators);
    IF v_count<>v_seen THEN RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
    SELECT count(*),count(DISTINCT value) INTO v_count,v_seen FROM jsonb_array_elements_text(v_reviewers);
    IF v_count<>v_seen THEN RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;

    INSERT INTO public.work_tasks(team_id,title,description,deadline,points,created_by,priority,category,scope,reference,bonus,minus)
    VALUES (p_team,v_title,v_description,v_deadline,v_points,v_actor,v_priority,v_category,v_scope,v_reference,v_bonus,v_minus)
    RETURNING * INTO v_task;
    v_meta := jsonb_build_object(
      'actorRole', v_actor_role,
      'previousStatus', NULL,
      'nextStatus', 'assigned',
      'note', NULL,
      'bonus', v_bonus,
      'minus', v_minus,
      'deadlineState', public.work_v2_deadline_state(v_deadline, 'assigned'),
      'occurredAtCairo', to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD"T"HH24:MI:SS')
    );
    FOR v_text_id IN SELECT value FROM jsonb_array_elements_text(v_members) LOOP
      IF v_text_id !~ '^[1-9][0-9]{0,18}$' OR v_text_id::numeric>9223372036854775807 THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
      END IF;
      v_member_id := v_text_id::bigint;
      IF NOT public.work_v2_member_in_team(p_team,v_member_id) THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_assignments(task_id,member_id) VALUES(v_task.id,v_member_id) RETURNING id INTO v_event;
      PERFORM public.work_emit_v2(v_task.id,v_event,v_member_id,0,'task_assigned',v_meta);
    END LOOP;
    FOR v_text_id IN SELECT value FROM jsonb_array_elements_text(v_collaborators) LOOP
      IF v_text_id !~ '^[1-9][0-9]{0,18}$' OR v_text_id::numeric>9223372036854775807
         OR NOT public.work_v2_member_in_team(p_team,v_text_id::bigint) THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_task_collaborators(task_id,member_id) VALUES(v_task.id,v_text_id::bigint);
    END LOOP;
    FOR v_text_id IN SELECT value FROM jsonb_array_elements_text(v_reviewers) LOOP
      IF v_text_id !~* '^[0-9a-f-]{36}$' THEN RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
      v_reviewer := v_text_id::uuid;
      IF NOT public.work_v2_reviewer_eligible(p_team,v_reviewer) THEN
        RAISE EXCEPTION 'WORK_INVALID_REVIEWERS' USING ERRCODE = '22023';
      END IF;
      SELECT CASE WHEN aa.role='owner' THEN 'owner' ELSE 'admin' END INTO v_role
      FROM public.admin_accounts aa WHERE aa.user_id=v_reviewer
        AND (aa.role='owner' OR aa.permissions @> '{"tasks":true}'::jsonb);
      IF v_role IS NULL THEN SELECT ta.role INTO v_role FROM public.team_admin_assignments ta
        WHERE ta.team_id=p_team AND ta.user_id=v_reviewer AND ta.permissions @> '{"tasks":true}'::jsonb; END IF;
      INSERT INTO public.work_task_reviewers(task_id,reviewer_id,reviewer_role) VALUES(v_task.id,v_reviewer,v_role);
    END LOOP;
    INSERT INTO public.work_task_audit(task_id,actor_id,action,details)
      VALUES(v_task.id,v_actor,'created',jsonb_build_object('actorRole',v_actor_role,'scope',v_scope,'assignmentCount',jsonb_array_length(v_members),
        'memberIds',v_members,'collaboratorIds',v_collaborators,'reviewerIds',v_reviewers));
    v_result := jsonb_build_object('taskId',v_task.id,'version',v_task.edit_version);

  ELSIF v_action='edit' THEN
    v_expected := CASE WHEN coalesce(p_payload->>'expectedVersion','') ~ '^[0-9]{1,9}$' THEN (p_payload->>'expectedVersion')::integer END;
    IF v_expected IS NULL OR v_expected IS DISTINCT FROM v_task.edit_version THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001';
    END IF;
    IF p_payload ? 'teamId' THEN
      IF p_payload->'teamId'='null'::jsonb THEN v_new_team := NULL;
      ELSIF coalesce(p_payload->>'teamId','') ~* '^[0-9a-f-]{36}$' THEN v_new_team := (p_payload->>'teamId')::uuid;
      ELSE RAISE EXCEPTION 'WORK_INVALID_SCOPE' USING ERRCODE = '22023'; END IF;
    ELSE v_new_team := v_task.team_id; END IF;
    IF p_workspace='team' AND v_new_team IS DISTINCT FROM v_task.team_id THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF v_new_team IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams WHERE id=v_new_team AND is_active) THEN
      RAISE EXCEPTION 'WORK_INVALID_SCOPE' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(a.member_id ORDER BY a.member_id),'[]'::jsonb) INTO v_old_assignment_ids
      FROM public.work_assignments a WHERE a.task_id=v_task.id AND a.state<>'cancelled';
    v_members := CASE WHEN p_payload ? 'memberIds' THEN p_payload->'memberIds' ELSE v_old_assignment_ids END;
    IF jsonb_typeof(v_members) IS DISTINCT FROM 'array'
       OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(v_members)='array' THEN v_members ELSE '[]'::jsonb END),0) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
    END IF;
    SELECT count(*),count(DISTINCT x.value) INTO v_count,v_seen FROM jsonb_array_elements_text(v_members) AS x(value);
    IF v_count<>v_seen OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_members) AS x(value)
      WHERE x.value !~ '^[1-9][0-9]{0,18}$') OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_members) AS x(value)
      WHERE x.value::numeric>9223372036854775807) THEN
      RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
    END IF;
    SELECT coalesce(jsonb_agg(x.value::bigint ORDER BY x.value::bigint),'[]'::jsonb) INTO v_members
      FROM jsonb_array_elements_text(v_members) AS x(value);
    v_reassign := v_new_team IS DISTINCT FROM v_task.team_id OR v_members IS DISTINCT FROM v_old_assignment_ids;
    IF v_reassign AND (EXISTS (SELECT 1 FROM public.work_submissions s JOIN public.work_assignments a ON a.id=s.assignment_id
          WHERE a.task_id=v_task.id)
       OR EXISTS (SELECT 1 FROM public.work_reviews r JOIN public.work_submissions s ON s.id=r.submission_id
          JOIN public.work_assignments a ON a.id=s.assignment_id WHERE a.task_id=v_task.id)
       OR EXISTS (SELECT 1 FROM public.work_domain_events e WHERE e.task_id=v_task.id AND e.type='task_started')) THEN
      RAISE EXCEPTION 'WORK_ASSIGNMENTS_FROZEN' USING ERRCODE = '22023';
    END IF;
    v_old_values := jsonb_build_object('title',v_task.title,'description',v_task.description,'deadline',v_task.deadline,
      'points',v_task.points,'priority',v_task.priority,'category',v_task.category,'scope',v_task.scope,
      'teamId',v_task.team_id,'memberIds',v_old_assignment_ids,'reference',v_task.reference,'bonus',v_task.bonus,'minus',v_task.minus,
      'collaboratorIds',coalesce((SELECT jsonb_agg(c.member_id ORDER BY c.member_id) FROM public.work_task_collaborators c WHERE c.task_id=v_task.id),'[]'::jsonb),
      'reviewerIds',coalesce((SELECT jsonb_agg(r.reviewer_id ORDER BY r.reviewer_id) FROM public.work_task_reviewers r WHERE r.task_id=v_task.id),'[]'::jsonb));
    v_title := btrim(coalesce(p_payload->>'title',v_task.title));
    v_description := coalesce(p_payload->>'description',v_task.description);
    v_points := CASE WHEN coalesce(p_payload->>'points',v_task.points::text) ~ '^-?[0-9]{1,3}$' THEN coalesce(p_payload->>'points',v_task.points::text)::integer END;
    v_priority := coalesce(p_payload->>'priority',v_task.priority);
    v_category := btrim(coalesce(p_payload->>'category',v_task.category));
    v_scope := coalesce(p_payload->>'scope',v_task.scope);
    v_bonus := CASE WHEN coalesce(p_payload->>'bonus',v_task.bonus::text) ~ '^[0-9]{1,2}$' THEN coalesce(p_payload->>'bonus',v_task.bonus::text)::integer END;
    v_minus := CASE WHEN coalesce(p_payload->>'minus',v_task.minus::text) ~ '^[0-9]{1,2}$' THEN coalesce(p_payload->>'minus',v_task.minus::text)::integer END;
    v_reference := CASE WHEN p_payload ? 'reference' THEN public.work_v2_validate_reference(p_payload->'reference') ELSE v_task.reference END;
    IF p_payload ? 'deadline' THEN
      IF p_payload->'deadline'='null'::jsonb THEN v_deadline := NULL;
      ELSIF (p_payload->>'deadline') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
        v_deadline := (p_payload->>'deadline')::timestamptz;
      ELSE RAISE EXCEPTION 'WORK_INVALID_DEADLINE' USING ERRCODE = '22023'; END IF;
    ELSE v_deadline := v_task.deadline; END IF;
    IF v_title IS NULL OR char_length(v_title) NOT BETWEEN 1 AND 200 OR char_length(v_description)>10000
       OR v_points IS NULL OR v_points NOT BETWEEN 0 AND 50
       OR v_priority NOT IN ('low','normal','high','urgent') OR char_length(v_category) NOT BETWEEN 1 AND 80
       OR v_category ~ '[[:cntrl:]]' OR v_scope NOT IN ('global','team','members')
       OR v_bonus IS NULL OR v_bonus NOT BETWEEN 0 AND 50 OR v_minus IS NULL OR v_minus NOT BETWEEN 0 AND 50
       OR (v_deadline IS NOT NULL AND NOT isfinite(v_deadline))
       OR (v_scope='global' AND v_new_team IS NOT NULL) OR (v_scope='team' AND v_new_team IS NULL) THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_members) AS x(value)
      WHERE NOT public.work_v2_member_in_team(v_new_team,value::bigint)) THEN
      RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
    END IF;
    v_collaborators := p_payload->'collaboratorIds';
    IF v_collaborators IS NOT NULL THEN
      IF jsonb_typeof(v_collaborators) IS DISTINCT FROM 'array'
         OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(v_collaborators)='array' THEN v_collaborators ELSE '[]'::jsonb END),0)>500 THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
      SELECT count(*),count(DISTINCT value) INTO v_count,v_seen FROM jsonb_array_elements_text(v_collaborators);
      IF v_count<>v_seen THEN RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
      DELETE FROM public.work_task_collaborators WHERE task_id=v_task.id;
      FOR v_text_id IN SELECT value FROM jsonb_array_elements_text(v_collaborators) LOOP
        IF v_text_id !~ '^[1-9][0-9]{0,18}$' OR v_text_id::numeric>9223372036854775807
          OR NOT public.work_v2_member_in_team(v_new_team,v_text_id::bigint) THEN
          RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.work_task_collaborators(task_id,member_id) VALUES(v_task.id,v_text_id::bigint);
      END LOOP;
    ELSIF EXISTS (SELECT 1 FROM public.work_task_collaborators c
      WHERE c.task_id=v_task.id AND NOT public.work_v2_member_in_team(v_new_team,c.member_id)) THEN
      RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
    END IF;
    v_reviewers := p_payload->'reviewerIds';
    IF v_reviewers IS NOT NULL THEN
      IF jsonb_typeof(v_reviewers) IS DISTINCT FROM 'array'
         OR coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(v_reviewers)='array' THEN v_reviewers ELSE '[]'::jsonb END),0)>100 THEN
        RAISE EXCEPTION 'WORK_INVALID_REVIEWERS' USING ERRCODE = '22023'; END IF;
      SELECT count(*),count(DISTINCT value) INTO v_count,v_seen FROM jsonb_array_elements_text(v_reviewers);
      IF v_count<>v_seen THEN RAISE EXCEPTION 'WORK_INVALID_REVIEWERS' USING ERRCODE = '22023'; END IF;
      DELETE FROM public.work_task_reviewers WHERE task_id=v_task.id;
      FOR v_text_id IN SELECT value FROM jsonb_array_elements_text(v_reviewers) LOOP
        IF v_text_id !~* '^[0-9a-f-]{36}$' OR NOT public.work_v2_reviewer_eligible(v_new_team,v_text_id::uuid) THEN
          RAISE EXCEPTION 'WORK_INVALID_REVIEWERS' USING ERRCODE = '22023'; END IF;
        v_reviewer := v_text_id::uuid;
        SELECT CASE WHEN aa.role='owner' THEN 'owner' ELSE 'admin' END INTO v_role FROM public.admin_accounts aa
          WHERE aa.user_id=v_reviewer AND (aa.role='owner' OR aa.permissions @> '{"tasks":true}'::jsonb);
        IF v_role IS NULL THEN SELECT ta.role INTO v_role FROM public.team_admin_assignments ta
          WHERE ta.team_id=v_new_team AND ta.user_id=v_reviewer AND ta.permissions @> '{"tasks":true}'::jsonb; END IF;
        INSERT INTO public.work_task_reviewers(task_id,reviewer_id,reviewer_role) VALUES(v_task.id,v_reviewer,v_role);
      END LOOP;
    ELSIF EXISTS (SELECT 1 FROM public.work_task_reviewers r
      WHERE r.task_id=v_task.id AND NOT public.work_v2_reviewer_eligible(v_new_team,r.reviewer_id)) THEN
      RAISE EXCEPTION 'WORK_INVALID_REVIEWERS' USING ERRCODE = '22023';
    END IF;
    IF v_reassign THEN
      FOR v_existing_assignment IN
        SELECT * FROM public.work_assignments a WHERE a.task_id=v_task.id AND a.state<>'cancelled'
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_members) AS x(value) WHERE x.value::bigint=a.member_id)
        FOR UPDATE
      LOOP
        v_prev_state := v_existing_assignment.state;
        UPDATE public.work_assignments SET state='cancelled',version=version+1
          WHERE id=v_existing_assignment.id RETURNING * INTO v_existing_assignment;
        PERFORM public.work_emit_v2(v_task.id,v_existing_assignment.id,v_existing_assignment.member_id,
          v_existing_assignment.version,'task_reassigned',jsonb_build_object(
            'actorRole',v_actor_role,'previousStatus',v_prev_state,'nextStatus','cancelled',
            'note','Removed from task assignees','bonus',0,'minus',0,
            'deadlineState',public.work_v2_deadline_state(v_deadline,'cancelled'),
            'occurredAtCairo',to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD"T"HH24:MI:SS')));
      END LOOP;
      FOR v_text_id IN SELECT x.value FROM jsonb_array_elements_text(v_members) AS x(value) LOOP
        SELECT * INTO v_existing_assignment FROM public.work_assignments a
          WHERE a.task_id=v_task.id AND a.member_id=v_text_id::bigint FOR UPDATE;
        IF FOUND THEN
          IF v_existing_assignment.state='cancelled' THEN
            UPDATE public.work_assignments SET state='assigned',version=version+1
              WHERE id=v_existing_assignment.id RETURNING * INTO v_existing_assignment;
            PERFORM public.work_emit_v2(v_task.id,v_existing_assignment.id,v_existing_assignment.member_id,
              v_existing_assignment.version,'task_assigned',jsonb_build_object(
                'actorRole',v_actor_role,'previousStatus','cancelled','nextStatus','assigned',
                'note','Reactivated on task','bonus',0,'minus',0,
                'deadlineState',public.work_v2_deadline_state(v_deadline,'assigned'),
                'occurredAtCairo',to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD"T"HH24:MI:SS')));
          END IF;
        ELSE
          INSERT INTO public.work_assignments(task_id,member_id) VALUES(v_task.id,v_text_id::bigint)
            RETURNING * INTO v_existing_assignment;
          PERFORM public.work_emit_v2(v_task.id,v_existing_assignment.id,v_existing_assignment.member_id,0,'task_assigned',
            jsonb_build_object(
              'actorRole',v_actor_role,'previousStatus',NULL,'nextStatus','assigned',
              'note','Added to task assignees','bonus',0,'minus',0,
              'deadlineState',public.work_v2_deadline_state(v_deadline,'assigned'),
              'occurredAtCairo',to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD"T"HH24:MI:SS')));
        END IF;
      END LOOP;
    END IF;
    UPDATE public.work_tasks SET team_id=v_new_team,title=v_title,description=v_description,deadline=v_deadline,points=v_points,
      priority=v_priority,category=v_category,scope=v_scope,reference=v_reference,bonus=v_bonus,minus=v_minus,
      edit_version=edit_version+1 WHERE id=v_task.id RETURNING * INTO v_task;
    v_new_values := jsonb_build_object('title',v_task.title,'description',v_task.description,'deadline',v_task.deadline,
      'points',v_task.points,'priority',v_task.priority,'category',v_task.category,'scope',v_task.scope,
      'teamId',v_task.team_id,'memberIds',v_members,'reference',v_task.reference,'bonus',v_task.bonus,'minus',v_task.minus,
      'collaboratorIds',coalesce((SELECT jsonb_agg(c.member_id ORDER BY c.member_id) FROM public.work_task_collaborators c WHERE c.task_id=v_task.id),'[]'::jsonb),
      'reviewerIds',coalesce((SELECT jsonb_agg(r.reviewer_id ORDER BY r.reviewer_id) FROM public.work_task_reviewers r WHERE r.task_id=v_task.id),'[]'::jsonb));
    INSERT INTO public.work_task_edits(task_id,actor_id,version,previous_values,new_values)
      VALUES(v_task.id,v_actor,v_task.edit_version,v_old_values,v_new_values) RETURNING id INTO v_edit_id;
    FOR v_assignment IN SELECT * FROM public.work_assignments WHERE task_id=v_task.id AND state IN ('approved','rejected') FOR UPDATE LOOP
      v_old_impact := CASE WHEN v_assignment.state='approved'
        THEN (v_old_values->>'points')::integer+(v_old_values->>'bonus')::integer-(v_old_values->>'minus')::integer
        ELSE -((v_old_values->>'minus')::integer) END;
      v_new_impact := CASE WHEN v_assignment.state='approved' THEN v_task.points+v_task.bonus-v_task.minus ELSE -v_task.minus END;
      IF v_new_impact IS DISTINCT FROM v_old_impact THEN
        INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,actor_id,reason,source_key)
        VALUES(NULL,v_assignment.member_id,v_new_impact-v_old_impact,v_task.id,v_assignment.id,v_task.team_id,v_task.scope,
          'adjustment',v_actor,'Task score configuration edited','work:edit:'||v_edit_id::text||':'||v_assignment.id::text);
      END IF;
    END LOOP;
    INSERT INTO public.work_task_audit(task_id,actor_id,action,details)
      VALUES(v_task.id,v_actor,'edited',jsonb_build_object('actorRole',v_actor_role,'version',v_task.edit_version,'previous',v_old_values,'current',v_new_values));
    v_result := jsonb_build_object('taskId',v_task.id,'version',v_task.edit_version);

  ELSE
    v_expected := CASE WHEN coalesce(p_payload->>'expectedVersion','') ~ '^[0-9]{1,9}$' THEN (p_payload->>'expectedVersion')::integer END;
    IF v_expected IS NULL OR v_expected IS DISTINCT FROM v_assignment.version THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001';
    END IF;
    v_prev_state := v_assignment.state;
    v_state := v_assignment.state;
    IF v_action='start' AND v_state IN ('assigned','revision_requested','changes_requested') THEN
      v_state := 'in_progress';
      v_type := 'task_started';
      v_event_note := CASE WHEN v_prev_state IN ('revision_requested','changes_requested')
        THEN 'Resumed work after requested changes' ELSE 'Started working on task' END;
    ELSIF v_action='submit' AND v_state IN ('assigned','in_progress','revision_requested','changes_requested') THEN
      IF char_length(coalesce(p_payload->>'note',''))>2000 OR char_length(coalesce(p_payload->>'url',''))>2048
        OR (coalesce(p_payload->>'url','')<>'' AND (p_payload->>'url') !~* '^https?://[a-z0-9.-]+(:[0-9]{1,5})?([/?#].*)?$')
        OR (coalesce(btrim(p_payload->>'note'),'')='' AND coalesce(btrim(p_payload->>'url'),'')='') THEN
        RAISE EXCEPTION 'WORK_SUBMISSION_REQUIRED' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_submissions(assignment_id,version,note,url)
        VALUES(v_assignment.id,v_assignment.version+1,coalesce(p_payload->>'note',''),nullif(p_payload->>'url',''))
        RETURNING id INTO v_submission;
      v_state := 'submitted';
      v_type := 'task_submitted';
      v_event_note := nullif(btrim(coalesce(p_payload->>'note','')),'');
    ELSIF v_action='start_review' AND v_state='submitted' THEN
      IF char_length(coalesce(p_payload->>'note',''))>1000 THEN
        RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
      END IF;
      v_state := 'under_review';
      v_type := 'task_review_started';
      v_event_note := nullif(btrim(coalesce(p_payload->>'note','')),'');
      INSERT INTO public.work_task_audit(task_id,actor_id,action,assignment_id,details)
        VALUES(v_task.id,v_actor,'review_started',v_assignment.id,jsonb_build_object(
          'actorRole',v_actor_role,'previousStatus',v_prev_state,'nextStatus',v_state,'note',v_event_note));
    ELSIF v_action='review_note' AND v_state<>'cancelled' THEN
      v_event_note := btrim(coalesce(p_payload->>'note',''));
      IF char_length(v_event_note) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
      END IF;
      v_type := 'task_review_note';
      INSERT INTO public.work_task_audit(task_id,actor_id,action,assignment_id,details)
        VALUES(v_task.id,v_actor,'review_note_added',v_assignment.id,jsonb_build_object(
          'actorRole',v_actor_role,'previousStatus',v_prev_state,'nextStatus',v_state,'note',v_event_note));
    ELSIF v_action='adjust_score' AND v_state<>'cancelled' THEN
      v_score_kind := p_payload->>'kind';
      v_score_points := CASE WHEN coalesce(p_payload->>'points','') ~ '^[0-9]{1,2}$' THEN (p_payload->>'points')::integer END;
      v_reason := btrim(coalesce(p_payload->>'reason',''));
      IF v_score_kind NOT IN ('bonus','minus') OR v_score_points IS NULL OR v_score_points NOT BETWEEN 1 AND 50
         OR char_length(v_reason) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'WORK_INVALID_SCORE_ADJUSTMENT' USING ERRCODE = '22023';
      END IF;
      v_score_delta := CASE WHEN v_score_kind='bonus' THEN v_score_points ELSE -v_score_points END;
      v_event_bonus := CASE WHEN v_score_kind='bonus' THEN v_score_points ELSE 0 END;
      v_event_minus := CASE WHEN v_score_kind='minus' THEN v_score_points ELSE 0 END;
      v_event_note := v_reason;
      v_type := 'task_score_adjusted';
      INSERT INTO public.work_performance_events(
        submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,actor_id,reason,source_key
      ) VALUES (
        NULL,v_assignment.member_id,v_score_delta,v_task.id,v_assignment.id,v_task.team_id,v_task.scope,
        v_score_kind,v_actor,v_reason,'work:adjust:'||p_request_id::text||':'||v_assignment.id::text
      );
      INSERT INTO public.work_task_audit(task_id,actor_id,action,assignment_id,details)
        VALUES(v_task.id,v_actor,'score_adjusted',v_assignment.id,jsonb_build_object(
          'actorRole',v_actor_role,'kind',v_score_kind,'points',v_score_delta,'reason',v_reason,
          'previousStatus',v_prev_state,'nextStatus',v_state));
    ELSIF v_action IN ('review','reject') AND v_state IN ('submitted','under_review') THEN
      SELECT id INTO v_submission FROM public.work_submissions
        WHERE assignment_id=v_assignment.id ORDER BY version DESC LIMIT 1;
      IF v_submission IS NULL OR coalesce(p_payload->>'submissionId','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'WORK_SUBMISSION_CONFLICT' USING ERRCODE = '40001';
      END IF;
      IF v_submission IS DISTINCT FROM (p_payload->>'submissionId')::uuid THEN
        RAISE EXCEPTION 'WORK_SUBMISSION_CONFLICT' USING ERRCODE = '40001';
      END IF;
      IF v_action='reject' THEN
        v_decision := 'rejected';
        IF char_length(btrim(coalesce(p_payload->>'feedback','')))<1 OR char_length(p_payload->>'feedback')>1000 THEN
          RAISE EXCEPTION 'WORK_INVALID_DECISION' USING ERRCODE = '22023'; END IF;
      ELSE
        v_decision := p_payload->>'decision';
        IF v_decision IS NULL OR v_decision NOT IN ('approved','revision_requested','changes_requested')
          OR char_length(coalesce(p_payload->>'feedback',''))>1000
          OR (v_decision IN ('revision_requested','changes_requested') AND char_length(btrim(coalesce(p_payload->>'feedback','')))<1) THEN
          RAISE EXCEPTION 'WORK_INVALID_DECISION' USING ERRCODE = '22023'; END IF;
      END IF;
      INSERT INTO public.work_reviews(submission_id,reviewer_id,decision,feedback)
        VALUES(v_submission,v_actor,v_decision,coalesce(p_payload->>'feedback',''));
      v_state := v_decision;
      v_event_note := nullif(btrim(coalesce(p_payload->>'feedback','')),'');
      IF v_decision='approved' THEN
        v_type := 'task_approved';
        v_event_bonus := v_task.bonus;
        v_event_minus := v_task.minus;
        INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,actor_id,reason,source_key)
          VALUES(v_submission,v_assignment.member_id,v_task.points+v_task.bonus-v_task.minus,v_task.id,v_assignment.id,
            v_task.team_id,v_task.scope,'approval',v_actor,v_event_note,'work:approval:'||v_submission::text);
      ELSIF v_decision='rejected' THEN
        v_type := 'task_rejected';
        v_event_minus := v_task.minus;
        INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,actor_id,reason,source_key)
          VALUES(v_submission,v_assignment.member_id,-v_task.minus,v_task.id,v_assignment.id,
            v_task.team_id,v_task.scope,'rejection',v_actor,left(btrim(p_payload->>'feedback'),1000),'work:rejection:'||v_submission::text);
      ELSE v_type := 'task_revision_requested'; END IF;
      INSERT INTO public.work_task_audit(task_id,actor_id,action,assignment_id,details)
        VALUES(v_task.id,v_actor,'assignment_reviewed',v_assignment.id,jsonb_build_object(
          'actorRole',v_actor_role,'decision',v_decision,'submissionId',v_submission,
          'previousStatus',v_prev_state,'nextStatus',v_state,'feedback',v_event_note,
          'bonus',v_event_bonus,'minus',v_event_minus));
    ELSE
      RAISE EXCEPTION 'WORK_INVALID_TRANSITION' USING ERRCODE = '22023';
    END IF;
    UPDATE public.work_assignments SET state=v_state,version=version+1 WHERE id=v_assignment.id;
    v_meta := jsonb_build_object(
      'actorRole', v_actor_role,
      'previousStatus', v_prev_state,
      'nextStatus', v_state,
      'note', v_event_note,
      'bonus', v_event_bonus,
      'minus', v_event_minus,
      'deadlineState', public.work_v2_deadline_state(v_task.deadline, v_state),
      'occurredAtCairo', to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD"T"HH24:MI:SS')
    );
    v_event := public.work_emit_v2(v_task.id,v_assignment.id,v_assignment.member_id,v_assignment.version+1,v_type,v_meta);
    v_result := jsonb_build_object('assignmentId',v_assignment.id,'version',v_assignment.version+1,'state',v_state,'eventId',v_event)
      || CASE WHEN v_submission IS NOT NULL THEN jsonb_build_object('submissionId',v_submission) ELSE '{}'::jsonb END
      || CASE WHEN v_score_delta IS NOT NULL THEN jsonb_build_object('scoreDelta',v_score_delta) ELSE '{}'::jsonb END;
  END IF;

  INSERT INTO public.work_command_receipts(actor_id,request_id,request,response)
    VALUES(v_actor,p_request_id,v_request,v_result);
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_action_v2(uuid,text,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_task_action_v2(uuid,text,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.work_task_targets_v2(p_workspace text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_members jsonb; v_teams jsonb; v_reviewers jsonb;
BEGIN
  IF p_workspace NOT IN ('admin','team') OR (p_workspace='team' AND p_team IS NULL) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM public.work_assert_access(p_workspace,p_team,NULL,true);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.full_name,'avatarUrl',public.work_v2_member_avatar(m.custom_fields)) ORDER BY m.full_name,m.id),'[]'::jsonb)
    INTO v_members FROM public.members m WHERE m.work_status='active' AND (p_team IS NULL OR EXISTS (
      SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id AND t.is_active
      WHERE tm.team_id=p_team AND tm.member_id=m.id AND tm.status='active'));
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name,t.id),'[]'::jsonb)
    INTO v_teams FROM public.teams t WHERE t.is_active AND (p_team IS NULL OR t.id=p_team);
  WITH candidates AS (
    SELECT aa.user_id,aa.role AS reviewer_role FROM public.admin_accounts aa
    JOIN auth.users u ON u.id=aa.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
    WHERE (aa.role='owner' OR aa.permissions @> '{"tasks":true}'::jsonb)
      AND p_workspace='admin'
    UNION ALL
    SELECT ta.user_id,ta.role FROM public.team_admin_assignments ta
    JOIN auth.users u ON u.id=ta.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
    WHERE ta.team_id=p_team AND ta.permissions @> '{"tasks":true}'::jsonb AND p_team IS NOT NULL
    UNION ALL
    SELECT aa.user_id,aa.role FROM public.admin_accounts aa
    JOIN auth.users u ON u.id=aa.user_id AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<=now())
    WHERE (aa.role='owner' OR aa.permissions @> '{"tasks":true}'::jsonb) AND p_team IS NOT NULL
  ), chosen AS (
    SELECT DISTINCT ON (user_id) user_id,reviewer_role FROM candidates ORDER BY user_id,reviewer_role
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.user_id,'name',public.work_v2_reviewer_name(c.user_id,c.reviewer_role),
    'role',c.reviewer_role) ORDER BY c.reviewer_role,c.user_id),'[]'::jsonb) INTO v_reviewers FROM chosen c;
  RETURN jsonb_build_object('members',v_members,'teams',v_teams,'reviewers',v_reviewers);
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_targets_v2(text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_task_targets_v2(text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.work_canonical_task_assignments_v2(p_workspace text,p_team uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint;
BEGIN
  IF p_workspace='member' THEN
    v_member := (public.get_member_password_access()->>'member_id')::bigint;
    IF v_member IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELSIF p_workspace IN ('admin','team') THEN
    PERFORM public.work_assert_access(p_workspace,p_team,NULL,true);
    IF p_workspace='team' AND p_team IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELSE RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;

  RETURN QUERY
  SELECT jsonb_build_object(
    'source','work','assignmentId',a.id,'taskId',t.id,'title',t.title,'description',t.description,
    'teamId',t.team_id,'teamName',tm.name,
    'state',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN 'assigned' ELSE a.state END,
    'deadline',t.deadline,'deadlineDate',NULL,'points',t.points,
    'memberId',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE a.member_id END,
    'memberName',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE m.full_name END,
    'memberAvatarUrl',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE public.work_v2_member_avatar(m.custom_fields) END,
    'createdAt',t.created_at,
    'submissionUrl',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.url END,
    'note',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.note END,
    'latestSubmissionId',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.id END,
    'updatedAt',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.submitted_at END,
    'taskUpdatedAt',coalesce(t.updated_at,t.created_at),
    'version',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE a.version END,
    'creator',jsonb_build_object('id',t.created_by,'name',coalesce((SELECT m2.full_name FROM public.member_auth_bindings b
      JOIN public.members m2 ON m2.id=b.member_id WHERE b.auth_user_id=t.created_by AND m2.work_status='active'),'Task creator')),
    'createdById',t.created_by,'createdByName',coalesce((SELECT m2.full_name FROM public.member_auth_bindings b
      JOIN public.members m2 ON m2.id=b.member_id WHERE b.auth_user_id=t.created_by AND m2.work_status='active'),'Task creator'),
    'assignmentScope',t.scope,
    'priority',t.priority,'category',t.category,'scope',t.scope,'reference',t.reference,
    'bonus',t.bonus,'minus',t.minus,
    'scoreImpact',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN 0 ELSE
      coalesce((SELECT sum(pe.points) FROM public.work_performance_events pe
        WHERE pe.assignment_id=a.id AND pe.source_key LIKE 'work:%'),0) END,
    'collaborators',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.member_id,'name',cm.full_name,
        'avatarUrl',public.work_v2_member_avatar(cm.custom_fields)) ORDER BY cm.full_name,c.member_id)
      FROM public.work_task_collaborators c JOIN public.members cm ON cm.id=c.member_id AND cm.work_status='active'
      WHERE c.task_id=t.id AND (p_workspace<>'member' OR c.member_id=v_member OR NOT EXISTS (
        SELECT 1 FROM public.work_assignments hidden WHERE hidden.task_id=t.id AND hidden.member_id=c.member_id
          AND hidden.state<>'cancelled'))),'[]'::jsonb),
    'reviewers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.reviewer_id,'name',public.work_v2_reviewer_name(r.reviewer_id,r.reviewer_role),
      'role',r.reviewer_role) ORDER BY r.reviewer_role,r.reviewer_id) FROM public.work_task_reviewers r WHERE r.task_id=t.id),'[]'::jsonb)
  )
  FROM public.work_assignments a JOIN public.work_tasks t ON t.id=a.task_id
  JOIN public.members m ON m.id=a.member_id LEFT JOIN public.teams tm ON tm.id=t.team_id
  LEFT JOIN LATERAL (SELECT ws.id,ws.url,ws.note,ws.submitted_at FROM public.work_submissions ws
    WHERE ws.assignment_id=a.id ORDER BY ws.version DESC LIMIT 1) s ON true
  WHERE CASE p_workspace
    WHEN 'member' THEN (a.member_id=v_member OR (
      NOT EXISTS (SELECT 1 FROM public.work_assignments own WHERE own.task_id=t.id
        AND own.member_id=v_member AND own.state<>'cancelled')
      AND EXISTS (SELECT 1 FROM public.work_task_collaborators c WHERE c.task_id=t.id AND c.member_id=v_member)
      AND a.id=(SELECT other.id FROM public.work_assignments other WHERE other.task_id=t.id
        AND other.state<>'cancelled' ORDER BY other.id LIMIT 1)))
      AND (t.team_id IS NULL OR EXISTS (SELECT 1 FROM public.team_memberships x JOIN public.teams g ON g.id=x.team_id
        WHERE x.team_id=t.team_id AND x.member_id=v_member AND x.status='active' AND g.is_active))
      AND (p_team IS NULL OR t.team_id=p_team)
    WHEN 'team' THEN t.team_id=p_team
    WHEN 'admin' THEN p_team IS NULL OR t.team_id=p_team
    ELSE false END;

  -- Legacy rows are read-only projections preserving original task IDs and historical tracking.
  -- The legacy bonus_points value remains in points and is never silently re-booked as v2 score.
  RETURN QUERY
  WITH legacy AS (
    SELECT tk.id,tk.created_at,tk.team_id,tk.title,tk.description,tk.has_deadline,tk.deadline_date,
      tk.assigned_to,tk.tracking,coalesce(tk.bonus_points,0) AS legacy_points
    FROM public.tasks tk WHERE CASE p_workspace
      WHEN 'member' THEN (tk.assigned_to=to_jsonb('ALL'::text)
        OR (jsonb_typeof(tk.assigned_to)='array' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(tk.assigned_to) e WHERE e=v_member::text))
        OR (jsonb_typeof(tk.tracking)='object' AND tk.tracking ? v_member::text))
        AND (tk.team_id IS NULL OR EXISTS (SELECT 1 FROM public.team_memberships x JOIN public.teams g ON g.id=x.team_id
          WHERE x.team_id=tk.team_id AND x.member_id=v_member AND x.status='active' AND g.is_active))
      WHEN 'team' THEN tk.team_id=p_team
      WHEN 'admin' THEN p_team IS NULL OR tk.team_id=p_team ELSE false END
  ), targets AS (
    SELECT l.id AS task_id,mm.id AS member_id FROM legacy l JOIN public.members mm ON CASE
      WHEN p_workspace='member' THEN mm.id=v_member
      WHEN l.assigned_to=to_jsonb('ALL'::text) THEN (l.team_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.team_memberships x WHERE x.team_id=l.team_id AND x.member_id=mm.id AND x.status='active'))
        OR (l.team_id IS NULL AND mm.work_status='active')
      ELSE (jsonb_typeof(l.assigned_to)='array' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(l.assigned_to) e WHERE e=mm.id::text))
        OR (jsonb_typeof(l.tracking)='object' AND l.tracking ? mm.id::text) END
  )
  SELECT jsonb_build_object('source','legacy','assignmentId','legacy:'||l.id||':'||tg.member_id,
    'taskId','legacy:'||l.id,'title',l.title,'description',l.description,'teamId',l.team_id,'teamName',tm.name,
    'state',CASE coalesce(l.tracking->(tg.member_id::text)->>'status','assigned')
      WHEN 'pending' THEN 'assigned' WHEN 'assigned' THEN 'assigned'
      WHEN 'approved' THEN 'approved' WHEN 'under_review' THEN 'under_review' WHEN 'submitted' THEN 'submitted'
      WHEN 'reviewed' THEN 'under_review' WHEN 'in_progress' THEN 'in_progress' WHEN 'started' THEN 'in_progress'
      WHEN 'revision_requested' THEN 'changes_requested' WHEN 'changes_requested' THEN 'changes_requested'
      WHEN 'rejected' THEN 'rejected' WHEN 'cancelled' THEN 'cancelled'
      ELSE 'unknown' END,
    'deadline',CASE WHEN l.has_deadline AND l.deadline_date IS NOT NULL THEN l.deadline_date::timestamptz END,
    'deadlineDate',CASE WHEN l.has_deadline THEN l.deadline_date END,'points',l.legacy_points,'memberId',tg.member_id,
    'memberName',mm.full_name,'memberAvatarUrl',public.work_v2_member_avatar(mm.custom_fields),
    'createdAt',l.created_at,'submissionUrl',l.tracking->(tg.member_id::text)->>'submission_url',
    'note',nullif(l.tracking->(tg.member_id::text)->>'note',''),'updatedAt',l.tracking->(tg.member_id::text)->>'updated_at',
    'taskUpdatedAt',l.created_at,
    'version',NULL,'creator',NULL,'createdById',NULL,'createdByName',NULL,
    'priority','normal','category','legacy','scope',CASE WHEN l.team_id IS NULL THEN 'global' ELSE 'team' END,
    'assignmentScope',CASE WHEN l.team_id IS NULL THEN 'global' ELSE 'team' END,
    'reference',NULL,'bonus',0,'minus',0,'scoreImpact',0,'collaborators','[]'::jsonb,'reviewers','[]'::jsonb)
  FROM legacy l JOIN targets tg ON tg.task_id=l.id JOIN public.members mm ON mm.id=tg.member_id
  LEFT JOIN public.teams tm ON tm.id=l.team_id;
END;
$$;
REVOKE ALL ON FUNCTION public.work_canonical_task_assignments_v2(text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_canonical_task_assignments_v2(text,uuid) TO authenticated;

-- Keep the existing ranking RPC and score ledger as the only canonical task performance source.
-- Sums approval, rejection, adjustment, bonus, and minus events under work:% keys.
CREATE OR REPLACE FUNCTION public.work_performance_ranking_v2(p_workspace text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint; v_rows jsonb; v_total integer; v_history jsonb; v_streaks jsonb;
  v_today date := (now() AT TIME ZONE 'Africa/Cairo')::date;
BEGIN
  IF p_workspace='member' THEN
    v_member := (public.get_member_password_access()->>'member_id')::bigint;
    IF v_member IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
    PERFORM public.work_assert_access('member',p_team,v_member,false);
  ELSIF p_workspace IN ('admin','team') THEN
    IF p_workspace='team' AND p_team IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
    PERFORM public.assert_member_live_auth_session();
    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=auth.uid() AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
    END IF;
    IF (p_workspace='team' AND NOT public.has_team_permission(p_team,'ranking'))
       OR (p_workspace='admin' AND NOT public.has_global_admin_permission('ranking')) THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
    END IF;
  ELSE RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;

  WITH roster AS (
    SELECT m.id,m.full_name FROM public.members m WHERE m.work_status='active'
      AND (p_team IS NULL OR EXISTS (SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id
        WHERE tm.team_id=p_team AND tm.member_id=m.id AND tm.status='active' AND t.is_active))
  ), scores AS (
    SELECT pe.member_id,sum(pe.points)::bigint AS score FROM public.work_performance_events pe
    WHERE pe.source_key LIKE 'work:%' AND ((p_team IS NULL AND pe.team_id IS NULL) OR pe.team_id=p_team)
    GROUP BY pe.member_id
  ), ranked AS (
    SELECT r.id,r.full_name,coalesce(s.score,0)::bigint AS score,
      row_number() OVER (ORDER BY coalesce(s.score,0) DESC,r.id) AS rank
    FROM roster r LEFT JOIN scores s ON s.member_id=r.id
  )
  SELECT count(*)::integer,
    coalesce(jsonb_agg(jsonb_build_object('memberId',id,'name',full_name,'score',score,'rank',rank)
      ORDER BY rank) FILTER (WHERE p_workspace='member' AND id=v_member OR p_workspace<>'member' AND rank<=500), '[]'::jsonb)
    INTO v_total,v_rows FROM ranked;

  IF p_workspace='member'
    OR (p_workspace='team' AND public.has_team_permission(p_team,'tasks'))
    OR (p_workspace='admin' AND public.has_global_admin_permission('tasks')) THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',history.id,'memberId',history.member_id,
    'memberName',m.full_name,'taskId',history.task_id,'taskTitle',t.title,'points',history.points,
    'type',history.event_type,'reason',history.reason,
    'actorName',CASE WHEN history.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_display_name(history.actor_id) END,
    'occurredAt',history.occurred_at)
    ORDER BY history.occurred_at DESC,history.id DESC),'[]'::jsonb)
    INTO v_history
  FROM (
    SELECT pe.id,pe.member_id,pe.task_id,pe.points,pe.event_type,pe.reason,pe.actor_id,pe.occurred_at
    FROM public.work_performance_events pe
    WHERE pe.source_key LIKE 'work:%'
      AND ((p_team IS NULL AND pe.team_id IS NULL) OR pe.team_id=p_team)
      AND (p_workspace<>'member' OR pe.member_id=v_member)
    ORDER BY pe.occurred_at DESC,pe.id DESC LIMIT 100
  ) history
  JOIN public.members m ON m.id=history.member_id
  LEFT JOIN public.work_tasks t ON t.id=history.task_id;

  WITH roster AS (
    SELECT m.id,m.full_name FROM public.members m WHERE m.work_status='active'
      AND (p_team IS NULL OR EXISTS (SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id
        WHERE tm.team_id=p_team AND tm.member_id=m.id AND tm.status='active' AND t.is_active))
      AND (p_workspace<>'member' OR m.id=v_member)
  ), approval_days AS (
    SELECT DISTINCT pe.member_id,(pe.occurred_at AT TIME ZONE 'Africa/Cairo')::date AS activity_day
    FROM public.work_performance_events pe
    WHERE pe.source_key LIKE 'work:%' AND pe.event_type='approval'
      AND ((p_team IS NULL AND pe.team_id IS NULL) OR pe.team_id=p_team)
      AND (p_workspace<>'member' OR pe.member_id=v_member)
  ), numbered_days AS (
    SELECT member_id,activity_day,
      activity_day-row_number() OVER (PARTITION BY member_id ORDER BY activity_day)::integer AS streak_group
    FROM approval_days
  ), streak_groups AS (
    SELECT member_id,streak_group,count(*)::integer AS streak,max(activity_day) AS last_day
    FROM numbered_days GROUP BY member_id,streak_group
  ), latest AS (
    SELECT member_id,max(activity_day) AS last_day FROM approval_days GROUP BY member_id
  ), best AS (
    SELECT member_id,max(streak)::integer AS best_streak FROM streak_groups GROUP BY member_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('memberId',r.id,'name',r.full_name,
    'currentStreak',CASE WHEN latest.last_day>=v_today-1 THEN coalesce(current.streak,0) ELSE 0 END,
    'bestStreak',coalesce(best.best_streak,0),'lastApprovalDate',latest.last_day)
    ORDER BY r.full_name,r.id),'[]'::jsonb)
    INTO v_streaks
  FROM roster r
  LEFT JOIN latest ON latest.member_id=r.id
  LEFT JOIN streak_groups current ON current.member_id=r.id AND current.last_day=latest.last_day
  LEFT JOIN best ON best.member_id=r.id;
  ELSE
    v_history := '[]'::jsonb;
    v_streaks := '[]'::jsonb;
  END IF;

  RETURN jsonb_build_object('source','work_performance_events_v2','workspace',p_workspace,
    'scope',CASE WHEN p_team IS NULL THEN 'global' ELSE 'team' END,'teamId',p_team,
    'totalRanked',v_total,'ranking',v_rows,'scoreHistory',v_history,'streaks',v_streaks);
END;
$$;
REVOKE ALL ON FUNCTION public.work_performance_ranking_v2(text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_performance_ranking_v2(text,uuid) TO authenticated;

-- Replace detail RPC in place with safe identity labels, avatars, teamName,
-- reviewer attribution, and full transition audit metadata.
CREATE OR REPLACE FUNCTION public.work_task_detail_v2(p_assignment uuid,p_workspace text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.work_assignments%ROWTYPE; t public.work_tasks%ROWTYPE; v_actor uuid:=auth.uid();
  v_member bigint; v_is_collaborator boolean:=false; v_is_reviewer boolean:=false; v_is_manager boolean:=false;
  v_visible_ids uuid[]; v_assignment jsonb; v_assignments jsonb; v_people jsonb; v_collaborators jsonb; v_reviewers jsonb;
  v_team_name text;
BEGIN
  IF v_actor IS NULL OR p_workspace NOT IN ('member','team','admin') THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
  PERFORM public.assert_member_live_auth_session();
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=v_actor AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  SELECT * INTO a FROM public.work_assignments WHERE id=p_assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT t FROM public.work_tasks WHERE id=a.task_id;
  SELECT tm.name INTO v_team_name FROM public.teams tm WHERE tm.id=t.team_id;
  IF p_workspace IN ('admin','team') AND (p_workspace<>'team' OR p_team=t.team_id)
     AND (p_workspace<>'admin' OR p_team IS NULL) THEN
    v_is_manager := CASE WHEN p_workspace='team' THEN public.has_team_permission(t.team_id,'tasks')
      ELSE public.has_global_admin_permission('tasks') END;
  END IF;
  v_is_reviewer := EXISTS(SELECT 1 FROM public.work_task_reviewers r WHERE r.task_id=t.id AND r.reviewer_id=v_actor)
    AND ((p_workspace='team' AND p_team=t.team_id) OR (p_workspace='admin' AND p_team IS NULL));
  IF p_workspace='member' THEN
    v_member := (public.get_member_password_access()->>'member_id')::bigint;
    IF v_member IS NULL OR NOT public.work_v2_member_in_team(t.team_id,v_member) THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
    v_is_collaborator := EXISTS(SELECT 1 FROM public.work_task_collaborators c WHERE c.task_id=t.id AND c.member_id=v_member);
    IF v_member<>a.member_id AND NOT v_is_collaborator THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELSIF NOT v_is_manager AND NOT v_is_reviewer THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  IF v_is_manager THEN
    SELECT coalesce(array_agg(x.id),'{}'::uuid[]) INTO v_visible_ids FROM public.work_assignments x WHERE x.task_id=t.id;
  ELSIF p_workspace='member' THEN
    SELECT coalesce(array_agg(x.id),'{}'::uuid[]) INTO v_visible_ids FROM public.work_assignments x
      WHERE x.task_id=t.id AND x.member_id=v_member;
  ELSE
    v_visible_ids := ARRAY[a.id];
  END IF;
  SELECT to_jsonb(x)||jsonb_build_object('memberName',m.full_name,'memberAvatarUrl',public.work_v2_member_avatar(m.custom_fields)) INTO v_assignment
    FROM public.work_assignments x JOIN public.members m ON m.id=x.member_id
    WHERE x.id=a.id AND x.id=ANY(v_visible_ids);
  SELECT coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('memberName',m.full_name,'memberAvatarUrl',public.work_v2_member_avatar(m.custom_fields)) ORDER BY m.full_name,x.id),'[]'::jsonb)
    INTO v_assignments FROM public.work_assignments x JOIN public.members m ON m.id=x.member_id WHERE x.id=ANY(v_visible_ids);
  SELECT coalesce(jsonb_agg(jsonb_build_object('memberId',m.id,'name',m.full_name,'avatarUrl',public.work_v2_member_avatar(m.custom_fields))
    ORDER BY m.full_name,m.id),'[]'::jsonb) INTO v_people
    FROM public.work_assignments x JOIN public.members m ON m.id=x.member_id
    WHERE x.task_id=t.id AND x.state<>'cancelled' AND m.work_status='active'
      AND (v_is_manager OR v_is_reviewer OR x.id=ANY(v_visible_ids));
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.member_id,'name',m.full_name,'avatarUrl',public.work_v2_member_avatar(m.custom_fields)) ORDER BY m.full_name,c.member_id),'[]'::jsonb)
    INTO v_collaborators FROM public.work_task_collaborators c JOIN public.members m ON m.id=c.member_id
    WHERE c.task_id=t.id AND m.work_status='active'
      AND (p_workspace<>'member' OR c.member_id=v_member OR NOT EXISTS (
        SELECT 1 FROM public.work_assignments hidden WHERE hidden.task_id=t.id AND hidden.member_id=c.member_id
          AND hidden.state<>'cancelled'));
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.reviewer_id,'name',public.work_v2_reviewer_name(r.reviewer_id,r.reviewer_role),
    'role',r.reviewer_role) ORDER BY r.reviewer_role,r.reviewer_id),'[]'::jsonb) INTO v_reviewers
    FROM public.work_task_reviewers r WHERE r.task_id=t.id;
  RETURN jsonb_build_object(
    'task',to_jsonb(t),'teamName',v_team_name,'creator',jsonb_build_object('id',t.created_by,'name',coalesce((SELECT m2.full_name
      FROM public.member_auth_bindings b JOIN public.members m2 ON m2.id=b.member_id
      WHERE b.auth_user_id=t.created_by AND m2.work_status='active'),'Task creator')),
    'createdById',t.created_by,'createdByName',coalesce((SELECT m2.full_name FROM public.member_auth_bindings b
      JOIN public.members m2 ON m2.id=b.member_id WHERE b.auth_user_id=t.created_by AND m2.work_status='active'),'Task creator'),
    'assignment',v_assignment,'assignments',v_assignments,'people',v_people,
    'collaborators',v_collaborators,'reviewers',v_reviewers,
    'scope',jsonb_build_object('workspace',p_workspace,'taskScope',t.scope,'viewerMemberId',v_member,
      'isAssignee',v_member IS NOT NULL AND v_member=a.member_id,'isCollaborator',v_is_collaborator,
      'isReviewer',v_is_reviewer,'isManager',v_is_manager,'visibleAssignmentIds',to_jsonb(v_visible_ids)),
    'submissions',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.version) FROM public.work_submissions s
      WHERE s.assignment_id=ANY(v_visible_ids)),'[]'::jsonb),
    'reviews',coalesce((SELECT jsonb_agg(to_jsonb(r)||jsonb_build_object(
      'reviewerName',public.work_v2_actor_display_name(r.reviewer_id),
      'reviewerRole',public.work_v2_actor_role(r.reviewer_id,t.team_id,'admin')) ORDER BY r.reviewed_at) FROM public.work_reviews r
      JOIN public.work_submissions s ON s.id=r.submission_id WHERE s.assignment_id=ANY(v_visible_ids)),'[]'::jsonb),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object(
      'memberName',m.full_name,
      'actorName',CASE WHEN e.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_display_name(e.actor_id) END,
      'actorRole',coalesce(e.metadata->>'actorRole',CASE WHEN e.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_role(e.actor_id,t.team_id,'admin') END))
      ORDER BY e.occurred_at,e.version)
      FROM public.work_domain_events e JOIN public.members m ON m.id=e.member_id WHERE e.assignment_id=ANY(v_visible_ids)),'[]'::jsonb),
    'edits',CASE WHEN v_is_manager OR v_is_reviewer THEN
      coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object(
        'actorName',public.work_v2_actor_display_name(e.actor_id),
        'previous_values',e.previous_values||jsonb_build_object(
          'memberIds',public.work_v2_named_member_ids(e.previous_values->'memberIds'),
          'collaboratorIds',public.work_v2_named_member_ids(e.previous_values->'collaboratorIds'),
          'reviewerIds',public.work_v2_named_reviewer_ids(e.previous_values->'reviewerIds')),
        'new_values',e.new_values||jsonb_build_object(
          'memberIds',public.work_v2_named_member_ids(e.new_values->'memberIds'),
          'collaboratorIds',public.work_v2_named_member_ids(e.new_values->'collaboratorIds'),
          'reviewerIds',public.work_v2_named_reviewer_ids(e.new_values->'reviewerIds')))
        ORDER BY e.version) FROM public.work_task_edits e WHERE e.task_id=t.id),'[]'::jsonb)
      ELSE '[]'::jsonb END,
    'audit',CASE WHEN v_is_manager OR v_is_reviewer THEN
      coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object(
        'actorName',public.work_v2_actor_display_name(e.actor_id),
        'actorRole',coalesce(e.details->>'actorRole',public.work_v2_actor_role(e.actor_id,t.team_id,'admin')),
        'memberId',m.id,'memberName',m.full_name,
        'detail',CASE e.action
          WHEN 'edited' THEN 'Task fields updated'
          WHEN 'review_started' THEN coalesce(nullif(e.details->>'note',''),'Review started')
          WHEN 'review_note_added' THEN coalesce(nullif(e.details->>'note',''),'Review note added')
          WHEN 'score_adjusted' THEN coalesce(e.details->>'kind','score')||' ('||coalesce(e.details->>'points','0')||' pts): '||coalesce(e.details->>'reason','')
          WHEN 'assignment_reviewed' THEN 'Review decision: '||coalesce(e.details->>'decision','recorded')
          ELSE NULL END)
        ORDER BY e.occurred_at,e.id)
        FROM public.work_task_audit e LEFT JOIN public.work_assignments ax ON ax.id=e.assignment_id
          LEFT JOIN public.members m ON m.id=ax.member_id WHERE e.task_id=t.id),'[]'::jsonb)
      ELSE '[]'::jsonb END,
    'scoreEvents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pe.id,'assignmentId',pe.assignment_id,'memberId',pe.member_id,
      'memberName',m.full_name,'points',pe.points,'scope',pe.scope,'type',pe.event_type,'reason',pe.reason,
      'actorName',CASE WHEN pe.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_display_name(pe.actor_id) END,
      'actorRole',CASE WHEN pe.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_role(pe.actor_id,t.team_id,'admin') END,
      'occurredAt',pe.occurred_at)
      ORDER BY pe.occurred_at,pe.id) FROM public.work_performance_events pe JOIN public.members m ON m.id=pe.member_id
      WHERE pe.task_id=t.id AND pe.source_key LIKE 'work:%'
        AND CASE WHEN p_workspace='member' THEN v_member=a.member_id AND pe.assignment_id=ANY(v_visible_ids)
          ELSE pe.assignment_id IS NULL OR pe.assignment_id=ANY(v_visible_ids) END),'[]'::jsonb),
    'scoreImpact',coalesce((SELECT sum(pe.points) FROM public.work_performance_events pe
      WHERE pe.task_id=t.id AND pe.source_key LIKE 'work:%'
        AND CASE WHEN p_workspace='member' THEN v_member=a.member_id AND pe.assignment_id=ANY(v_visible_ids)
          ELSE pe.assignment_id IS NULL OR pe.assignment_id=ANY(v_visible_ids) END),0)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_detail_v2(uuid,text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_task_detail_v2(uuid,text,uuid) TO authenticated;

COMMIT;
