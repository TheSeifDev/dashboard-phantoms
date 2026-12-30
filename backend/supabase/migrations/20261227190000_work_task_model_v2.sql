-- Forward-only v2 work-task model. Existing rows, commands, and legacy task records
-- remain readable and are never rewritten by a client-facing RPC.
BEGIN;

ALTER TABLE public.work_tasks
  ADD COLUMN priority text NOT NULL DEFAULT 'normal',
  ADD COLUMN category text NOT NULL DEFAULT 'general',
  ADD COLUMN scope text NOT NULL DEFAULT 'global',
  ADD COLUMN reference jsonb,
  ADD COLUMN bonus integer NOT NULL DEFAULT 0,
  ADD COLUMN minus integer NOT NULL DEFAULT 0;
UPDATE public.work_tasks SET scope = CASE WHEN team_id IS NULL THEN 'global' ELSE 'team' END;
ALTER TABLE public.work_tasks
  ADD CONSTRAINT work_tasks_priority_v2_check CHECK (priority IN ('low','normal','high','urgent')),
  ADD CONSTRAINT work_tasks_category_v2_check CHECK (char_length(category) BETWEEN 1 AND 80),
  ADD CONSTRAINT work_tasks_scope_v2_check CHECK (scope IN ('global','team','members')),
  ADD CONSTRAINT work_tasks_bonus_v2_check CHECK (bonus BETWEEN 0 AND 50),
  ADD CONSTRAINT work_tasks_minus_v2_check CHECK (minus BETWEEN 0 AND 50),
  ADD CONSTRAINT work_tasks_reference_v2_object_check CHECK (reference IS NULL OR jsonb_typeof(reference) = 'object');

ALTER TABLE public.work_assignments DROP CONSTRAINT work_assignments_state_check;
ALTER TABLE public.work_assignments ADD CONSTRAINT work_assignments_state_check
  CHECK (state IN ('assigned','in_progress','submitted','revision_requested','approved','rejected','cancelled'));
ALTER TABLE public.work_reviews DROP CONSTRAINT work_reviews_decision_check;
ALTER TABLE public.work_reviews ADD CONSTRAINT work_reviews_decision_check
  CHECK (decision IN ('approved','revision_requested','rejected'));
ALTER TABLE public.work_domain_events DROP CONSTRAINT work_domain_events_type_check;
ALTER TABLE public.work_domain_events ADD CONSTRAINT work_domain_events_type_check
  CHECK (type IN ('task_assigned','task_started','task_submitted','task_approved','task_revision_requested','task_rejected','task_reassigned'));

CREATE TABLE public.work_task_collaborators (
  task_id uuid NOT NULL REFERENCES public.work_tasks(id),
  member_id bigint NOT NULL REFERENCES public.members(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, member_id)
);
CREATE INDEX work_task_collaborators_member_idx ON public.work_task_collaborators(member_id, task_id);

CREATE TABLE public.work_task_reviewers (
  task_id uuid NOT NULL REFERENCES public.work_tasks(id),
  reviewer_id uuid NOT NULL,
  reviewer_role text NOT NULL CHECK (reviewer_role IN ('owner','admin','head','monitor')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, reviewer_id)
);
CREATE INDEX work_task_reviewers_user_idx ON public.work_task_reviewers(reviewer_id, task_id);

CREATE TABLE public.work_task_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.work_tasks(id),
  actor_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('created','edited','assignment_reviewed')),
  assignment_id uuid REFERENCES public.work_assignments(id),
  details jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX work_task_audit_task_time_idx ON public.work_task_audit(task_id, occurred_at, id);
CREATE TABLE public.work_legacy_command_receipts (
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  request jsonb NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_id,request_id)
);
ALTER TABLE public.work_legacy_command_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_legacy_command_receipts FROM PUBLIC,anon,authenticated,service_role;

-- Keep one performance-event channel. Existing approval rows are backfilled into
-- the same ranked source, with a baseline adjustment where task settings changed
-- after approval. No write to members.completion_rank or team_member_metrics.
ALTER TABLE public.work_performance_events ALTER COLUMN submission_id DROP NOT NULL;
ALTER TABLE public.work_performance_events DROP CONSTRAINT work_performance_events_points_check;
ALTER TABLE public.work_performance_events ADD CONSTRAINT work_performance_events_points_v2_check
  CHECK (points BETWEEN -200 AND 200);
ALTER TABLE public.work_performance_events
  ADD COLUMN task_id uuid REFERENCES public.work_tasks(id),
  ADD COLUMN assignment_id uuid REFERENCES public.work_assignments(id),
  ADD COLUMN team_id uuid REFERENCES public.teams(id),
  ADD COLUMN scope text NOT NULL DEFAULT 'global',
  ADD COLUMN event_type text NOT NULL DEFAULT 'approval',
  ADD COLUMN actor_id uuid,
  ADD COLUMN reason text,
  ADD COLUMN source_key text;
UPDATE public.work_performance_events e
SET assignment_id = s.assignment_id,
    task_id = a.task_id,
    team_id = t.team_id,
    scope = CASE WHEN t.team_id IS NULL THEN 'global' ELSE t.scope END,
    source_key = 'work:backfill:' || e.id::text
FROM public.work_submissions s
JOIN public.work_assignments a ON a.id = s.assignment_id
JOIN public.work_tasks t ON t.id = a.task_id
WHERE e.submission_id = s.id;
CREATE UNIQUE INDEX work_performance_events_source_key_uidx
  ON public.work_performance_events(source_key) WHERE source_key IS NOT NULL;
CREATE INDEX work_performance_events_v2_team_member_idx
  ON public.work_performance_events(team_id,member_id) WHERE source_key LIKE 'work:%';
CREATE INDEX work_performance_events_v2_assignment_idx
  ON public.work_performance_events(assignment_id) WHERE source_key LIKE 'work:%';
CREATE INDEX work_performance_events_v2_task_idx
  ON public.work_performance_events(task_id) WHERE source_key LIKE 'work:%';
CREATE INDEX work_assignments_v2_task_state_idx ON public.work_assignments(task_id,state,member_id);

-- Reconcile the historical ledger total to each already-terminal assignment's
-- current task configuration without rewriting any old performance event.
WITH baseline AS (
  SELECT a.id AS assignment_id,a.member_id,t.id AS task_id,t.team_id,t.scope,t.created_by,
    CASE WHEN a.state='approved' THEN t.points+t.bonus-t.minus ELSE -t.minus END AS target_points,
    coalesce(sum(pe.points),0)::integer AS booked_points
  FROM public.work_assignments a JOIN public.work_tasks t ON t.id=a.task_id
  LEFT JOIN public.work_performance_events pe ON pe.assignment_id=a.id AND pe.source_key LIKE 'work:%'
  WHERE a.state IN ('approved','rejected')
  GROUP BY a.id,a.member_id,t.id,t.team_id,t.scope,t.created_by,t.points,t.bonus,t.minus
), deltas AS (
  SELECT *,target_points-booked_points AS delta FROM baseline
)
INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,
  scope,event_type,actor_id,reason,source_key)
SELECT NULL,member_id,delta,task_id,assignment_id,team_id,scope,'adjustment',created_by,
  'Historical score baseline normalized to current task settings','work:baseline:'||assignment_id::text
FROM deltas WHERE delta<>0;

ALTER TABLE public.work_performance_events
  ADD CONSTRAINT work_performance_events_scope_v2_check CHECK (scope IN ('global','team','members','legacy')),
  ADD CONSTRAINT work_performance_events_type_v2_check CHECK (event_type IN ('approval','rejection','adjustment')),
  ADD CONSTRAINT work_performance_events_reason_v2_check CHECK (reason IS NULL OR char_length(reason) <= 1000);

ALTER TABLE public.work_task_collaborators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_task_reviewers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_task_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_task_collaborators, public.work_task_reviewers, public.work_task_audit
  FROM PUBLIC, anon, authenticated, service_role;

-- Histories/events are immutable even to a privileged SQL caller. The task's
-- current configuration can change only through the versioned command RPC.
CREATE FUNCTION public.work_v2_prevent_history_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'WORK_HISTORY_APPEND_ONLY' USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_prevent_history_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER work_task_audit_no_mutation BEFORE UPDATE OR DELETE ON public.work_task_audit
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_task_audit_no_truncate BEFORE TRUNCATE ON public.work_task_audit
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_command_receipts_no_mutation BEFORE UPDATE OR DELETE ON public.work_command_receipts
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_command_receipts_no_truncate BEFORE TRUNCATE ON public.work_command_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_legacy_command_receipts_no_mutation BEFORE UPDATE OR DELETE ON public.work_legacy_command_receipts
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_legacy_command_receipts_no_truncate BEFORE TRUNCATE ON public.work_legacy_command_receipts
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_task_edits_no_mutation BEFORE UPDATE OR DELETE ON public.work_task_edits
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_task_edits_no_truncate BEFORE TRUNCATE ON public.work_task_edits
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_submissions_no_mutation BEFORE UPDATE OR DELETE ON public.work_submissions
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_submissions_no_truncate BEFORE TRUNCATE ON public.work_submissions
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_reviews_no_mutation BEFORE UPDATE OR DELETE ON public.work_reviews
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_reviews_no_truncate BEFORE TRUNCATE ON public.work_reviews
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_domain_events_no_mutation BEFORE UPDATE OR DELETE ON public.work_domain_events
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_domain_events_no_truncate BEFORE TRUNCATE ON public.work_domain_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_performance_events_no_mutation BEFORE UPDATE OR DELETE ON public.work_performance_events
  FOR EACH ROW EXECUTE FUNCTION public.work_v2_prevent_history_mutation();
CREATE TRIGGER work_performance_events_no_truncate BEFORE TRUNCATE ON public.work_performance_events
  FOR EACH STATEMENT EXECUTE FUNCTION public.work_v2_prevent_history_mutation();

CREATE FUNCTION public.work_v2_validate_reference(p_reference jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_kind text; v_label text; v_url text; v_text text; v_host text;
BEGIN
  IF p_reference IS NULL OR p_reference = 'null'::jsonb THEN RETURN NULL; END IF;
  IF jsonb_typeof(p_reference) <> 'object'
     OR (p_reference - ARRAY['kind','label','url','text']::text[]) <> '{}'::jsonb THEN
    RAISE EXCEPTION 'WORK_INVALID_REFERENCE' USING ERRCODE = '22023';
  END IF;
  v_kind := p_reference ->> 'kind';
  v_label := p_reference ->> 'label';
  v_url := p_reference ->> 'url';
  v_text := p_reference ->> 'text';
  IF v_kind IS NULL OR v_kind NOT IN ('url','document','file','text','github','figma')
     OR jsonb_typeof(p_reference->'kind') IS DISTINCT FROM 'string'
     OR (p_reference ? 'label' AND jsonb_typeof(p_reference->'label') NOT IN ('string','null'))
     OR (p_reference ? 'url' AND jsonb_typeof(p_reference->'url') NOT IN ('string','null'))
     OR (p_reference ? 'text' AND jsonb_typeof(p_reference->'text') NOT IN ('string','null'))
     OR (v_label IS NOT NULL AND (char_length(v_label) > 120 OR v_label ~ '[[:cntrl:]]'))
     OR (v_text IS NOT NULL AND (char_length(v_text) > 1000 OR v_text ~ '[[:cntrl:]]'))
     OR (v_url IS NOT NULL AND (char_length(v_url) > 2048 OR v_url ~ '[[:space:][:cntrl:]]'
       OR v_url !~* '^https?://[a-z0-9.-]+(:[0-9]{1,5})?([/?#].*)?$'
       OR v_url ~* '[?&](access_token|token|password|secret|signature|sig|api_key)=') ) THEN
    RAISE EXCEPTION 'WORK_INVALID_REFERENCE' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('url','github','figma') AND v_url IS NULL THEN
    RAISE EXCEPTION 'WORK_INVALID_REFERENCE' USING ERRCODE = '22023';
  END IF;
  IF v_kind = 'github' OR v_kind = 'figma' THEN
    v_host := lower((regexp_match(v_url, '^https?://([^/:?#]+)', 'i'))[1]);
    IF (v_kind = 'github' AND v_host NOT IN ('github.com','www.github.com'))
       OR (v_kind = 'figma' AND v_host NOT IN ('figma.com','www.figma.com')) THEN
      RAISE EXCEPTION 'WORK_INVALID_REFERENCE' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF v_kind = 'text' AND coalesce(btrim(v_text),'') = '' THEN
    RAISE EXCEPTION 'WORK_INVALID_REFERENCE' USING ERRCODE = '22023';
  END IF;
  IF v_kind IN ('document','file') AND v_url IS NULL AND coalesce(btrim(v_text),'') = '' THEN
    RAISE EXCEPTION 'WORK_INVALID_REFERENCE' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_strip_nulls(jsonb_build_object('kind',v_kind,'label',v_label,'url',v_url,'text',v_text));
END;
$$;
REVOKE ALL ON FUNCTION public.work_v2_validate_reference(jsonb) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_member_in_team(p_team uuid, p_member bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_member IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.members m WHERE m.id = p_member AND m.work_status = 'active'
      AND (p_team IS NULL OR EXISTS (
        SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id = tm.team_id
        WHERE tm.team_id = p_team AND tm.member_id = m.id AND tm.status = 'active' AND t.is_active
      ))
  );
$$;
REVOKE ALL ON FUNCTION public.work_v2_member_in_team(uuid,bigint) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_reviewer_eligible(p_team uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = p_user AND u.deleted_at IS NULL
      AND (u.banned_until IS NULL OR u.banned_until <= now())
  ) AND (
    EXISTS (SELECT 1 FROM public.admin_accounts aa WHERE aa.user_id = p_user
      AND (aa.role = 'owner' OR (aa.role = 'admin' AND aa.permissions @> '{"tasks":true}'::jsonb)))
    OR (p_team IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.team_admin_assignments ta JOIN public.teams t ON t.id = ta.team_id AND t.is_active
      WHERE ta.team_id = p_team AND ta.user_id = p_user AND ta.permissions @> '{"tasks":true}'::jsonb
    ))
  );
$$;
REVOKE ALL ON FUNCTION public.work_v2_reviewer_eligible(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_v2_reviewer_name(p_user uuid, p_role text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(nullif(btrim(m.full_name),''), CASE p_role
    WHEN 'owner' THEN 'Owner reviewer' WHEN 'admin' THEN 'Administrator reviewer'
    WHEN 'head' THEN 'Team head' WHEN 'monitor' THEN 'Team monitor' ELSE 'Task reviewer' END)
  FROM (SELECT 1) seed
  LEFT JOIN public.member_auth_bindings b ON b.auth_user_id = p_user
  LEFT JOIN public.members m ON m.id = b.member_id AND m.work_status = 'active';
$$;
REVOKE ALL ON FUNCTION public.work_v2_reviewer_name(uuid,text) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_task_action_v2(p_request_id uuid, p_workspace text, p_team uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid(); v_action text; v_request jsonb; v_saved public.work_command_receipts%ROWTYPE;
  v_task public.work_tasks%ROWTYPE; v_assignment public.work_assignments%ROWTYPE;
  v_member bigint; v_member_id bigint; v_reviewer uuid; v_text_id text; v_role text;
  v_members jsonb; v_collaborators jsonb; v_reviewers jsonb; v_reference jsonb;
  v_title text; v_description text; v_deadline timestamptz; v_points integer;
  v_priority text; v_category text; v_scope text; v_bonus integer; v_minus integer;
  v_old_values jsonb; v_new_values jsonb; v_edit_id uuid; v_audit_id uuid; v_event uuid;
  v_new_team uuid; v_old_assignment_ids jsonb; v_reassign boolean; v_existing_assignment public.work_assignments%ROWTYPE;
  v_submission uuid; v_state text; v_type text; v_decision text; v_result jsonb;
  v_expected integer; v_old_impact integer; v_new_impact integer; v_reviewer_ok boolean;
  v_manager_ok boolean; v_count integer; v_seen integer;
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
  IF v_action NOT IN ('create','edit','start','submit','review','reject') THEN
    RAISE EXCEPTION 'WORK_INVALID_ACTION' USING ERRCODE = '22023';
  END IF;
  IF octet_length(p_payload::text)>32768 OR EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (key = ANY(CASE v_action
      WHEN 'create' THEN ARRAY['action','title','description','deadline','points','priority','category','scope','reference','bonus','minus','memberIds','collaboratorIds','reviewerIds']::text[]
      WHEN 'edit' THEN ARRAY['action','taskId','expectedVersion','teamId','title','description','deadline','points','priority','category','scope','reference','bonus','minus','memberIds','collaboratorIds','reviewerIds']::text[]
      WHEN 'start' THEN ARRAY['action','assignmentId','expectedVersion']::text[]
      WHEN 'submit' THEN ARRAY['action','assignmentId','expectedVersion','note','url']::text[]
      WHEN 'review' THEN ARRAY['action','assignmentId','expectedVersion','submissionId','decision','feedback']::text[]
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
    FOR v_text_id IN SELECT value FROM jsonb_array_elements_text(v_members) LOOP
      IF v_text_id !~ '^[1-9][0-9]{0,18}$' OR v_text_id::numeric>9223372036854775807 THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
      END IF;
      v_member_id := v_text_id::bigint;
      IF NOT public.work_v2_member_in_team(p_team,v_member_id) THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_assignments(task_id,member_id) VALUES(v_task.id,v_member_id) RETURNING id INTO v_event;
      PERFORM public.work_emit(v_task.id,v_event,v_member_id,0,'task_assigned');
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
      VALUES(v_task.id,v_actor,'created',jsonb_build_object('scope',v_scope,'assignmentCount',jsonb_array_length(v_members),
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
        UPDATE public.work_assignments SET state='cancelled',version=version+1
          WHERE id=v_existing_assignment.id RETURNING * INTO v_existing_assignment;
        PERFORM public.work_emit(v_task.id,v_existing_assignment.id,v_existing_assignment.member_id,
          v_existing_assignment.version,'task_reassigned');
      END LOOP;
      FOR v_text_id IN SELECT x.value FROM jsonb_array_elements_text(v_members) AS x(value) LOOP
        SELECT * INTO v_existing_assignment FROM public.work_assignments a
          WHERE a.task_id=v_task.id AND a.member_id=v_text_id::bigint FOR UPDATE;
        IF FOUND THEN
          IF v_existing_assignment.state='cancelled' THEN
            UPDATE public.work_assignments SET state='assigned',version=version+1
              WHERE id=v_existing_assignment.id RETURNING * INTO v_existing_assignment;
            PERFORM public.work_emit(v_task.id,v_existing_assignment.id,v_existing_assignment.member_id,
              v_existing_assignment.version,'task_assigned');
          END IF;
        ELSE
          INSERT INTO public.work_assignments(task_id,member_id) VALUES(v_task.id,v_text_id::bigint)
            RETURNING * INTO v_existing_assignment;
          PERFORM public.work_emit(v_task.id,v_existing_assignment.id,v_existing_assignment.member_id,0,'task_assigned');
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
      VALUES(v_task.id,v_actor,'edited',jsonb_build_object('version',v_task.edit_version,'previous',v_old_values,'current',v_new_values));
    v_result := jsonb_build_object('taskId',v_task.id,'version',v_task.edit_version);

  ELSE
    v_expected := CASE WHEN coalesce(p_payload->>'expectedVersion','') ~ '^[0-9]{1,9}$' THEN (p_payload->>'expectedVersion')::integer END;
    IF v_expected IS NULL OR v_expected IS DISTINCT FROM v_assignment.version THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001';
    END IF;
    v_state := v_assignment.state;
    IF v_action='start' AND v_state='assigned' THEN
      v_state := 'in_progress'; v_type := 'task_started';
    ELSIF v_action='submit' AND v_state IN ('assigned','in_progress','revision_requested') THEN
      IF char_length(coalesce(p_payload->>'note',''))>2000 OR char_length(coalesce(p_payload->>'url',''))>2048
        OR (coalesce(p_payload->>'url','')<>'' AND (p_payload->>'url') !~* '^https?://[a-z0-9.-]+(:[0-9]{1,5})?([/?#].*)?$')
        OR (coalesce(btrim(p_payload->>'note'),'')='' AND coalesce(btrim(p_payload->>'url'),'')='') THEN
        RAISE EXCEPTION 'WORK_SUBMISSION_REQUIRED' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_submissions(assignment_id,version,note,url)
        VALUES(v_assignment.id,v_assignment.version+1,coalesce(p_payload->>'note',''),nullif(p_payload->>'url',''))
        RETURNING id INTO v_submission;
      v_state := 'submitted'; v_type := 'task_submitted';
    ELSIF v_action IN ('review','reject') AND v_state='submitted' THEN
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
        IF v_decision IS NULL OR v_decision NOT IN ('approved','revision_requested')
          OR char_length(coalesce(p_payload->>'feedback',''))>1000
          OR (v_decision='revision_requested' AND char_length(btrim(coalesce(p_payload->>'feedback','')))<1) THEN
          RAISE EXCEPTION 'WORK_INVALID_DECISION' USING ERRCODE = '22023'; END IF;
      END IF;
      INSERT INTO public.work_reviews(submission_id,reviewer_id,decision,feedback)
        VALUES(v_submission,v_actor,v_decision,coalesce(p_payload->>'feedback',''));
      v_state := v_decision;
      IF v_decision='approved' THEN
        v_type := 'task_approved';
        INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,actor_id,reason,source_key)
          VALUES(v_submission,v_assignment.member_id,v_task.points+v_task.bonus-v_task.minus,v_task.id,v_assignment.id,
            v_task.team_id,v_task.scope,'approval',v_actor,NULL,'work:approval:'||v_submission::text);
      ELSIF v_decision='rejected' THEN
        v_type := 'task_rejected';
        INSERT INTO public.work_performance_events(submission_id,member_id,points,task_id,assignment_id,team_id,scope,event_type,actor_id,reason,source_key)
          VALUES(v_submission,v_assignment.member_id,-v_task.minus,v_task.id,v_assignment.id,
            v_task.team_id,v_task.scope,'rejection',v_actor,left(btrim(p_payload->>'feedback'),1000),'work:rejection:'||v_submission::text);
      ELSE v_type := 'task_revision_requested'; END IF;
      INSERT INTO public.work_task_audit(task_id,actor_id,action,assignment_id,details)
        VALUES(v_task.id,v_actor,'assignment_reviewed',v_assignment.id,jsonb_build_object('decision',v_decision,'submissionId',v_submission));
    ELSE
      RAISE EXCEPTION 'WORK_INVALID_TRANSITION' USING ERRCODE = '22023';
    END IF;
    UPDATE public.work_assignments SET state=v_state,version=version+1 WHERE id=v_assignment.id;
    v_event := public.work_emit(v_task.id,v_assignment.id,v_assignment.member_id,v_assignment.version+1,v_type);
    v_result := jsonb_build_object('assignmentId',v_assignment.id,'version',v_assignment.version+1,'state',v_state,'eventId',v_event)
      || CASE WHEN v_submission IS NOT NULL THEN jsonb_build_object('submissionId',v_submission) ELSE '{}'::jsonb END;
  END IF;

  INSERT INTO public.work_command_receipts(actor_id,request_id,request,response)
    VALUES(v_actor,p_request_id,v_request,v_result);
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_action_v2(uuid,text,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_task_action_v2(uuid,text,uuid,jsonb) TO authenticated;

CREATE FUNCTION public.work_task_targets_v2(p_workspace text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_members jsonb; v_teams jsonb; v_reviewers jsonb;
BEGIN
  IF p_workspace NOT IN ('admin','team') OR (p_workspace='team' AND p_team IS NULL) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM public.work_assert_access(p_workspace,p_team,NULL,true);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',m.full_name) ORDER BY m.full_name,m.id),'[]'::jsonb)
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

-- New work-performance ranking projection. It deliberately ranks only v2
-- source_key='work:%' events, never adds legacy notes/team metrics, and returns
-- a member's own row only in member workspace. Higher signed totals rank first.
CREATE FUNCTION public.work_performance_ranking_v2(p_workspace text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint; v_rows jsonb; v_total integer;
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
  RETURN jsonb_build_object('source','work_performance_events_v2','workspace',p_workspace,
    'scope',CASE WHEN p_team IS NULL THEN 'global' ELSE 'team' END,'teamId',p_team,
    'totalRanked',v_total,'ranking',v_rows);
END;
$$;
REVOKE ALL ON FUNCTION public.work_performance_ranking_v2(text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_performance_ranking_v2(text,uuid) TO authenticated;

CREATE FUNCTION public.work_canonical_task_assignments_v2(p_workspace text,p_team uuid)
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
    'createdAt',t.created_at,
    'submissionUrl',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.url END,
    'note',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.note END,
    'latestSubmissionId',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.id END,
    'updatedAt',CASE WHEN p_workspace='member' AND a.member_id<>v_member THEN NULL ELSE s.submitted_at END,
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
    'collaborators',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.member_id,'name',cm.full_name) ORDER BY cm.full_name,c.member_id)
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
  WHERE a.state<>'cancelled' AND CASE p_workspace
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

  -- Legacy rows are read-only. New v2-only fields receive neutral defaults;
  -- the legacy bonus_points value remains in points and is not re-booked as score.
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
      WHEN 'approved' THEN 'approved' WHEN 'under_review' THEN 'submitted' WHEN 'in_progress' THEN 'in_progress'
      WHEN 'started' THEN 'in_progress' WHEN 'revision_requested' THEN 'revision_requested' WHEN 'rejected' THEN 'rejected'
      ELSE 'assigned' END,'deadline',CASE WHEN l.has_deadline AND l.deadline_date IS NOT NULL THEN l.deadline_date::timestamptz END,
    'deadlineDate',CASE WHEN l.has_deadline THEN l.deadline_date END,'points',l.legacy_points,'memberId',tg.member_id,
    'memberName',mm.full_name,'createdAt',l.created_at,'submissionUrl',l.tracking->(tg.member_id::text)->>'submission_url',
    'note',nullif(l.tracking->(tg.member_id::text)->>'note',''),'updatedAt',l.tracking->(tg.member_id::text)->>'updated_at',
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

CREATE FUNCTION public.work_task_detail_v2(p_assignment uuid,p_workspace text,p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.work_assignments%ROWTYPE; t public.work_tasks%ROWTYPE; v_actor uuid:=auth.uid();
  v_member bigint; v_is_collaborator boolean:=false; v_is_reviewer boolean:=false; v_is_manager boolean:=false;
  v_visible_ids uuid[]; v_assignment jsonb; v_assignments jsonb; v_people jsonb; v_collaborators jsonb; v_reviewers jsonb;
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
  SELECT to_jsonb(x)||jsonb_build_object('memberName',m.full_name) INTO v_assignment
    FROM public.work_assignments x JOIN public.members m ON m.id=x.member_id
    WHERE x.id=a.id AND x.id=ANY(v_visible_ids);
  SELECT coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('memberName',m.full_name) ORDER BY m.full_name,x.id),'[]'::jsonb)
    INTO v_assignments FROM public.work_assignments x JOIN public.members m ON m.id=x.member_id WHERE x.id=ANY(v_visible_ids);
  SELECT coalesce(jsonb_agg(jsonb_build_object('memberId',m.id,'name',m.full_name)
    ORDER BY m.full_name,m.id),'[]'::jsonb) INTO v_people
    FROM public.work_assignments x JOIN public.members m ON m.id=x.member_id
    WHERE x.task_id=t.id AND x.state<>'cancelled' AND m.work_status='active'
      AND (v_is_manager OR v_is_reviewer OR x.id=ANY(v_visible_ids));
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.member_id,'name',m.full_name) ORDER BY m.full_name,c.member_id),'[]'::jsonb)
    INTO v_collaborators FROM public.work_task_collaborators c JOIN public.members m ON m.id=c.member_id
    WHERE c.task_id=t.id AND m.work_status='active'
      AND (p_workspace<>'member' OR c.member_id=v_member OR NOT EXISTS (
        SELECT 1 FROM public.work_assignments hidden WHERE hidden.task_id=t.id AND hidden.member_id=c.member_id
          AND hidden.state<>'cancelled'));
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.reviewer_id,'name',public.work_v2_reviewer_name(r.reviewer_id,r.reviewer_role),
    'role',r.reviewer_role) ORDER BY r.reviewer_role,r.reviewer_id),'[]'::jsonb) INTO v_reviewers
    FROM public.work_task_reviewers r WHERE r.task_id=t.id;
  RETURN jsonb_build_object(
    'task',to_jsonb(t),'creator',jsonb_build_object('id',t.created_by,'name',coalesce((SELECT m2.full_name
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
    'reviews',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.reviewed_at) FROM public.work_reviews r
      JOIN public.work_submissions s ON s.id=r.submission_id WHERE s.assignment_id=ANY(v_visible_ids)),'[]'::jsonb),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.version) FROM public.work_domain_events e
      WHERE e.assignment_id=ANY(v_visible_ids)),'[]'::jsonb),
    'edits',CASE WHEN v_is_manager OR v_is_reviewer THEN
      coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.version) FROM public.work_task_edits e WHERE e.task_id=t.id),'[]'::jsonb)
      ELSE '[]'::jsonb END,
    'audit',CASE WHEN v_is_manager OR v_is_reviewer THEN
      coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.occurred_at,e.id) FROM public.work_task_audit e WHERE e.task_id=t.id),'[]'::jsonb)
      ELSE '[]'::jsonb END,
    'scoreEvents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pe.id,'assignmentId',pe.assignment_id,'memberId',pe.member_id,
      'points',pe.points,'scope',pe.scope,'type',pe.event_type,'reason',pe.reason,'occurredAt',pe.occurred_at)
      ORDER BY pe.occurred_at,pe.id) FROM public.work_performance_events pe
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

-- Preserve the historical RPC signatures for deployed clients, but route every
-- write through the v2 authorization, audit, immutable-ledger, and outbox path.
CREATE OR REPLACE FUNCTION public.work_task_command(p_request_id uuid,p_workspace text,p_team uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid:=auth.uid(); v_original jsonb:=jsonb_build_object('workspace',p_workspace,'team',p_team,'payload',p_payload);
  v_saved public.work_legacy_command_receipts%ROWTYPE; v_prior public.work_command_receipts%ROWTYPE;
  v_payload jsonb:=p_payload; v_action text; v_assignment_version integer; v_latest_submission uuid;
  v_decision text; v_response jsonb;
BEGIN
  IF v_actor IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE='22023';
  END IF;
  PERFORM public.assert_member_live_auth_session();
  SELECT * INTO v_saved FROM public.work_legacy_command_receipts WHERE actor_id=v_actor AND request_id=p_request_id;
  IF FOUND THEN
    SELECT * INTO v_prior FROM public.work_command_receipts WHERE actor_id=v_actor AND request_id=p_request_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    v_response:=public.work_task_action_v2(p_request_id,v_prior.request->>'workspace',
      CASE WHEN v_prior.request->'team'='null'::jsonb THEN NULL ELSE (v_prior.request->>'team')::uuid END,
      v_prior.request->'payload');
    IF v_saved.request IS DISTINCT FROM v_original THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_response;
  END IF;
  SELECT * INTO v_prior FROM public.work_command_receipts WHERE actor_id=v_actor AND request_id=p_request_id;
  IF FOUND THEN RETURN public.work_task_action_v2(p_request_id,p_workspace,p_team,p_payload); END IF;

  v_action:=p_payload->>'action';
  IF v_action='create' THEN
    v_payload:=p_payload-'teamId';
  ELSIF v_action IN ('review','approve','request_revision','revision_requested','reject') THEN
    IF coalesce(p_payload->>'assignmentId','') ~* '^[0-9a-f-]{36}$' THEN
      SELECT a.version,(SELECT s.id FROM public.work_submissions s WHERE s.assignment_id=a.id
        ORDER BY s.version DESC LIMIT 1) INTO v_assignment_version,v_latest_submission
      FROM public.work_assignments a WHERE a.id=(p_payload->>'assignmentId')::uuid;
    END IF;
    v_decision:=CASE v_action WHEN 'approve' THEN 'approved'
      WHEN 'request_revision' THEN 'revision_requested' WHEN 'revision_requested' THEN 'revision_requested'
      ELSE p_payload->>'decision' END;
    v_payload:=jsonb_build_object('action',CASE WHEN v_action='reject' THEN 'reject' ELSE 'review' END,
      'assignmentId',p_payload->'assignmentId',
      'expectedVersion',CASE WHEN p_payload ? 'expectedVersion' THEN p_payload->'expectedVersion' ELSE to_jsonb(v_assignment_version) END,
      'submissionId',CASE WHEN p_payload ? 'submissionId' THEN p_payload->'submissionId' ELSE to_jsonb(v_latest_submission) END,
      'feedback',p_payload->'feedback') || CASE WHEN v_action='reject' THEN '{}'::jsonb
        ELSE jsonb_build_object('decision',v_decision) END;
  END IF;
  v_response:=public.work_task_action_v2(p_request_id,p_workspace,p_team,v_payload);
  INSERT INTO public.work_legacy_command_receipts(actor_id,request_id,request,response)
    VALUES(v_actor,p_request_id,v_original,v_response) ON CONFLICT (actor_id,request_id) DO NOTHING;
  SELECT * INTO v_saved FROM public.work_legacy_command_receipts WHERE actor_id=v_actor AND request_id=p_request_id;
  IF v_saved.request IS DISTINCT FROM v_original THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN v_saved.response;
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_command(uuid,text,uuid,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.work_task_command(uuid,text,uuid,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.work_edit_task(p_request uuid,p_workspace text,p_team uuid,p_task uuid,
  p_version integer,p_title text,p_description text,p_deadline timestamptz,p_points integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid:=auth.uid();
  v_task public.work_tasks%ROWTYPE;
  v_original jsonb:=jsonb_build_object('action','edit_task','workspace',p_workspace,'team',p_team,'task',p_task,
    'version',p_version,'title',p_title,'description',p_description,'deadline',p_deadline,'points',p_points);
  v_saved public.work_legacy_command_receipts%ROWTYPE; v_prior public.work_command_receipts%ROWTYPE; v_response jsonb;
BEGIN
  IF v_actor IS NULL OR p_request IS NULL OR p_workspace NOT IN ('admin','team') THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM public.assert_member_live_auth_session();
  SELECT * INTO v_task FROM public.work_tasks WHERE id=p_task FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF p_workspace='team' AND p_team IS DISTINCT FROM v_task.team_id THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM public.work_assert_access(p_workspace,v_task.team_id,NULL,true);
  SELECT * INTO v_saved FROM public.work_legacy_command_receipts WHERE actor_id=v_actor AND request_id=p_request;
  IF FOUND THEN
    SELECT * INTO v_prior FROM public.work_command_receipts WHERE actor_id=v_actor AND request_id=p_request;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    v_response:=public.work_task_action_v2(p_request,v_prior.request->>'workspace',
      CASE WHEN v_prior.request->'team'='null'::jsonb THEN NULL ELSE (v_prior.request->>'team')::uuid END,
      v_prior.request->'payload');
    IF v_saved.request IS DISTINCT FROM v_original THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_response;
  END IF;
  SELECT * INTO v_prior FROM public.work_command_receipts WHERE actor_id=v_actor AND request_id=p_request;
  IF FOUND THEN
    IF v_prior.request IS DISTINCT FROM v_original THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN v_prior.response;
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200 OR p_description IS NULL
    OR char_length(p_description)>10000 OR (p_deadline IS NOT NULL AND NOT isfinite(p_deadline))
    OR p_points IS NULL OR p_points NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE='22023';
  END IF;
  v_response:=public.work_task_action_v2(p_request,p_workspace,p_team,jsonb_build_object('action','edit',
    'taskId',p_task,'expectedVersion',p_version,'title',p_title,'description',p_description,
    'deadline',p_deadline,'points',p_points));
  INSERT INTO public.work_legacy_command_receipts(actor_id,request_id,request,response)
    VALUES(v_actor,p_request,v_original,v_response) ON CONFLICT (actor_id,request_id) DO NOTHING;
  SELECT * INTO v_saved FROM public.work_legacy_command_receipts WHERE actor_id=v_actor AND request_id=p_request;
  IF v_saved.request IS DISTINCT FROM v_original THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN v_saved.response;
END;
$$;
REVOKE ALL ON FUNCTION public.work_edit_task(uuid,text,uuid,uuid,integer,text,text,timestamptz,integer)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.work_edit_task(uuid,text,uuid,uuid,integer,text,text,timestamptz,integer)
  TO authenticated;

COMMIT;
