-- Forward-only task slice. Legacy tasks and their migration history are untouched.
BEGIN;

CREATE TABLE public.work_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid REFERENCES public.teams(id),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 10000),
  deadline timestamptz,
  points integer NOT NULL CHECK (points BETWEEN 0 AND 50),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.work_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.work_tasks(id),
  member_id bigint NOT NULL REFERENCES public.members(id),
  state text NOT NULL DEFAULT 'assigned' CHECK (state IN ('assigned','in_progress','submitted','revision_requested','approved')),
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  UNIQUE(task_id, member_id)
);
CREATE TABLE public.work_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.work_assignments(id),
  version integer NOT NULL,
  note text NOT NULL CHECK (char_length(note) <= 2000),
  url text CHECK (char_length(url) <= 2048 AND url ~* '^https?://'),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(assignment_id, version)
);
CREATE TABLE public.work_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES public.work_submissions(id),
  reviewer_id uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','revision_requested')),
  feedback text NOT NULL CHECK (char_length(feedback) <= 1000),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (decision <> 'revision_requested' OR char_length(btrim(feedback)) > 0)
);
CREATE TABLE public.work_domain_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.work_tasks(id),
  assignment_id uuid NOT NULL REFERENCES public.work_assignments(id),
  member_id bigint NOT NULL REFERENCES public.members(id),
  version integer NOT NULL,
  type text NOT NULL CHECK (type IN ('task_assigned','task_started','task_submitted','task_approved','task_revision_requested')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(assignment_id, version)
);
CREATE TABLE public.work_performance_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES public.work_submissions(id),
  member_id bigint NOT NULL REFERENCES public.members(id),
  points integer NOT NULL CHECK (points BETWEEN 0 AND 50),
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.work_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.work_domain_events(id),
  channel text NOT NULL CHECK (channel IN ('in_app','push','telegram')),
  dedup_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','delivered','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error text,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX work_outbox_ready ON public.work_notification_outbox(available_at)
  WHERE status IN ('pending','failed','processing');
CREATE TABLE public.work_command_receipts (
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  request jsonb NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(actor_id, request_id)
);

-- All writes and reads go through scoped RPCs. No client table grants or write policies.
ALTER TABLE public.work_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_domain_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_performance_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_notification_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.work_command_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_tasks, public.work_assignments, public.work_submissions,
  public.work_reviews, public.work_domain_events, public.work_performance_events,
  public.work_notification_outbox, public.work_command_receipts FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_assert_access(p_workspace text, p_team uuid, p_member bigint, p_manage boolean)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint;
BEGIN
  PERFORM public.assert_member_live_auth_session();
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=auth.uid() AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF p_workspace = 'member' AND NOT p_manage THEN
    v_member := (public.get_member_password_access() ->> 'member_id')::bigint;
    IF v_member IS NOT NULL AND v_member = p_member AND (p_team IS NULL OR EXISTS (
      SELECT 1 FROM public.team_memberships m JOIN public.teams t ON t.id=m.team_id
      WHERE m.team_id=p_team AND m.member_id=v_member AND m.status='active' AND t.is_active
    )) THEN RETURN; END IF;
  ELSIF p_workspace = 'team' THEN
    IF p_team IS NOT NULL AND public.has_team_permission(p_team, 'tasks') THEN RETURN; END IF;
  ELSIF p_workspace = 'admin' THEN
    IF public.has_global_admin_permission('tasks') THEN RETURN; END IF;
  END IF;
  RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION public.work_assert_access(text,uuid,bigint,boolean) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_emit(p_task uuid, p_assignment uuid, p_member bigint, p_version integer, p_type text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid;
BEGIN
  INSERT INTO public.work_domain_events(task_id, assignment_id, member_id, version, type)
  VALUES (p_task, p_assignment, p_member, p_version, p_type) RETURNING id INTO v_event;
  INSERT INTO public.work_notification_outbox(event_id, channel, dedup_key)
  SELECT v_event, c, v_event::text || ':' || c FROM unnest(ARRAY['in_app','push','telegram']) AS c;
  RETURN v_event;
END;
$$;
REVOKE ALL ON FUNCTION public.work_emit(uuid,uuid,bigint,integer,text) FROM PUBLIC, anon, authenticated, service_role;

-- The request ID is scoped to the verified actor. Replays must match the entire
-- request and still pass current authorization before the saved response is returned.
CREATE FUNCTION public.work_task_command(p_request_id uuid, p_workspace text, p_team uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_action text := p_payload ->> 'action';
  v_request jsonb := jsonb_build_object('workspace',p_workspace,'team',p_team,'payload',p_payload);
  v_saved public.work_command_receipts%ROWTYPE;
  v_task public.work_tasks%ROWTYPE;
  v_assignment public.work_assignments%ROWTYPE;
  v_member bigint;
  v_members jsonb;
  v_id uuid;
  v_submission uuid;
  v_event uuid;
  v_state text;
  v_type text;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL OR p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
  END IF;
  PERFORM public.assert_member_live_auth_session();
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_actor::text || ':' || p_request_id::text, 0));
  IF v_action = 'create' THEN
    IF p_workspace = 'member' THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
    PERFORM public.work_assert_access(p_workspace, p_team, NULL, true);
  ELSE
    SELECT * INTO v_assignment FROM public.work_assignments WHERE id = (p_payload ->> 'assignmentId')::uuid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
    SELECT * INTO STRICT v_task FROM public.work_tasks WHERE id = v_assignment.task_id;
    IF p_team IS DISTINCT FROM v_task.team_id AND p_workspace = 'team' THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF (v_action = 'review' AND p_workspace = 'member') OR
       (v_action IN ('start','submit') AND p_workspace <> 'member') THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    PERFORM public.work_assert_access(p_workspace, v_task.team_id, v_assignment.member_id, v_action = 'review');
  END IF;
  SELECT * INTO v_saved FROM public.work_command_receipts WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_saved.request IS DISTINCT FROM v_request THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505'; END IF;
    RETURN v_saved.response;
  END IF;
  IF v_action = 'create' THEN
    v_members := p_payload -> 'memberIds';
    IF p_payload ->> 'deadline' IS NOT NULL AND (p_payload ->> 'deadline') !~
      '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
      RAISE EXCEPTION 'WORK_INVALID_DEADLINE' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_members) IS DISTINCT FROM 'array' OR jsonb_array_length(v_members) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.work_tasks(team_id,title,description,deadline,points,created_by)
    VALUES (p_team,btrim(p_payload ->> 'title'),coalesce(p_payload ->> 'description',''),
      (p_payload ->> 'deadline')::timestamptz,(p_payload ->> 'points')::integer,v_actor)
    RETURNING * INTO v_task;
    FOR v_member IN SELECT value::bigint FROM jsonb_array_elements_text(v_members) LOOP
      IF NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id = v_member AND m.work_status = 'active')
        OR (p_team IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id = tm.team_id
          WHERE tm.team_id = p_team AND tm.member_id = v_member AND tm.status = 'active' AND t.is_active
        )) THEN RAISE EXCEPTION 'WORK_INVALID_TARGETS' USING ERRCODE = '22023'; END IF;
      INSERT INTO public.work_assignments(task_id,member_id) VALUES(v_task.id,v_member) RETURNING id INTO v_id;
      PERFORM public.work_emit(v_task.id,v_id,v_member,0,'task_assigned');
    END LOOP;
    v_result := jsonb_build_object('taskId',v_task.id);
  ELSE
    IF (p_payload ->> 'expectedVersion')::integer IS DISTINCT FROM v_assignment.version THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001';
    END IF;
    v_state := v_assignment.state;
    IF v_action = 'start' AND v_state = 'assigned' THEN
      v_state := 'in_progress'; v_type := 'task_started';
    ELSIF v_action = 'submit' AND v_state IN ('assigned','in_progress','revision_requested') THEN
      IF coalesce(btrim(p_payload ->> 'note'),'') = '' AND coalesce(p_payload ->> 'url','') = '' THEN
        RAISE EXCEPTION 'WORK_SUBMISSION_REQUIRED' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_submissions(assignment_id,version,note,url)
      VALUES(v_assignment.id,v_assignment.version+1,coalesce(p_payload ->> 'note',''),nullif(p_payload ->> 'url',''))
      RETURNING id INTO v_submission;
      v_state := 'submitted'; v_type := 'task_submitted';
    ELSIF v_action = 'review' AND v_state = 'submitted' THEN
      SELECT id INTO v_submission FROM public.work_submissions WHERE assignment_id = v_assignment.id ORDER BY version DESC LIMIT 1;
      IF v_submission IS NULL OR v_submission IS DISTINCT FROM (p_payload ->> 'submissionId')::uuid THEN
        RAISE EXCEPTION 'WORK_SUBMISSION_CONFLICT' USING ERRCODE = '40001';
      END IF;
      v_state := p_payload ->> 'decision';
      IF v_state IS NULL OR v_state NOT IN ('approved','revision_requested') THEN
        RAISE EXCEPTION 'WORK_INVALID_DECISION' USING ERRCODE = '22023';
      END IF;
      INSERT INTO public.work_reviews(submission_id,reviewer_id,decision,feedback)
      VALUES(v_submission,v_actor,v_state,coalesce(p_payload ->> 'feedback',''));
      IF v_state = 'approved' THEN
        INSERT INTO public.work_performance_events(submission_id,member_id,points)
        VALUES(v_submission,v_assignment.member_id,v_task.points);
        v_type := 'task_approved';
      ELSE v_type := 'task_revision_requested'; END IF;
    ELSE RAISE EXCEPTION 'WORK_INVALID_TRANSITION' USING ERRCODE = '22023'; END IF;
    UPDATE public.work_assignments SET state = v_state, version = version+1 WHERE id = v_assignment.id;
    v_event := public.work_emit(v_task.id,v_assignment.id,v_assignment.member_id,v_assignment.version+1,v_type);
    v_result := jsonb_build_object('assignmentId',v_assignment.id,'version',v_assignment.version+1,'state',v_state,'eventId',v_event);
  END IF;
  INSERT INTO public.work_command_receipts(actor_id,request_id,request,response) VALUES(v_actor,p_request_id,v_request,v_result);
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_command(uuid,text,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_task_command(uuid,text,uuid,jsonb) TO authenticated;

CREATE FUNCTION public.work_task_detail(p_assignment uuid, p_workspace text, p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a public.work_assignments%ROWTYPE; t public.work_tasks%ROWTYPE;
BEGIN
  SELECT * INTO a FROM public.work_assignments WHERE id = p_assignment;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO STRICT t FROM public.work_tasks WHERE id = a.task_id;
  IF p_workspace = 'team' AND p_team IS DISTINCT FROM t.team_id THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  PERFORM public.work_assert_access(p_workspace,t.team_id,a.member_id,false);
  RETURN jsonb_build_object('task',to_jsonb(t),'assignment',to_jsonb(a),
    'submissions',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.version) FROM public.work_submissions s WHERE s.assignment_id=a.id),'[]'::jsonb),
    'reviews',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.reviewed_at) FROM public.work_reviews r
      JOIN public.work_submissions s ON s.id=r.submission_id WHERE s.assignment_id=a.id),'[]'::jsonb),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.version) FROM public.work_domain_events e WHERE e.assignment_id=a.id),'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.work_task_detail(uuid,text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_task_detail(uuid,text,uuid) TO authenticated;

CREATE TABLE public.work_in_app_notifications (
  event_id uuid PRIMARY KEY REFERENCES public.work_domain_events(id),
  member_id bigint NOT NULL REFERENCES public.members(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
ALTER TABLE public.work_in_app_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_in_app_notifications FROM PUBLIC, anon, authenticated, service_role;

-- Worker-only leases prevent concurrent workers from claiming the same job.
CREATE FUNCTION public.work_outbox_claim(p_limit integer DEFAULT 50)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.work_notification_outbox SET status='failed',last_error='Delivery lease expired',
    lease_token=NULL,lease_until=NULL,updated_at=now()
  WHERE status='processing' AND lease_until < now() AND attempts >= 5;
  RETURN QUERY
  WITH candidates AS (
    SELECT id FROM public.work_notification_outbox
    WHERE attempts < 5 AND available_at <= now()
      AND (status IN ('pending','failed') OR (status = 'processing' AND lease_until < now()))
    ORDER BY available_at, id FOR UPDATE SKIP LOCKED LIMIT greatest(1,least(coalesce(p_limit,50),100))
  ), leased AS (
    UPDATE public.work_notification_outbox o SET status='processing', attempts=o.attempts+1,
      lease_token=gen_random_uuid(), lease_until=now()+interval '2 minutes', updated_at=now()
    FROM candidates c WHERE o.id=c.id RETURNING o.*
  )
  SELECT jsonb_build_object('id',l.id,'eventId',l.event_id,'channel',l.channel,'dedupKey',l.dedup_key,
    'leaseToken',l.lease_token,'attempts',l.attempts,'memberId',e.member_id,'type',e.type,'assignmentId',e.assignment_id)
  FROM leased l JOIN public.work_domain_events e ON e.id=l.event_id;
END;
$$;
CREATE FUNCTION public.work_outbox_finish(p_id uuid,p_lease uuid,p_error text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.work_notification_outbox SET
    status=CASE WHEN p_error IS NULL THEN 'delivered' ELSE 'failed' END,
    last_error=left(p_error,1000), delivered_at=CASE WHEN p_error IS NULL THEN now() ELSE NULL END,
    available_at=CASE WHEN p_error IS NULL THEN available_at ELSE now()+make_interval(secs => least(3600,30*power(2,attempts-1)::integer)) END,
    lease_token=NULL, lease_until=NULL, updated_at=now()
  WHERE id=p_id AND lease_token=p_lease AND status='processing';
  RETURN FOUND;
END;
$$;
CREATE FUNCTION public.work_deliver_in_app(p_id uuid,p_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid; v_member bigint;
BEGIN
  SELECT e.id,e.member_id INTO v_event,v_member
  FROM public.work_notification_outbox o JOIN public.work_domain_events e ON e.id=o.event_id
  WHERE o.id=p_id AND o.lease_token=p_lease AND o.status='processing' AND o.channel='in_app'
    AND o.lease_until > now() FOR UPDATE OF o;
  IF NOT FOUND THEN RETURN false; END IF;
  INSERT INTO public.work_in_app_notifications(event_id,member_id) VALUES(v_event,v_member) ON CONFLICT DO NOTHING;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.work_outbox_claim(integer), public.work_outbox_finish(uuid,uuid,text),
  public.work_deliver_in_app(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.work_outbox_claim(integer), public.work_outbox_finish(uuid,uuid,text),
  public.work_deliver_in_app(uuid,uuid) TO service_role;

CREATE FUNCTION public.work_my_notifications()
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint;
BEGIN
  v_member := (public.get_member_password_access() ->> 'member_id')::bigint;
  IF v_member IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT jsonb_build_object('eventId',n.event_id,'type',e.type,'assignmentId',e.assignment_id,
    'createdAt',n.created_at,'readAt',n.read_at)
  FROM public.work_in_app_notifications n JOIN public.work_domain_events e ON e.id=n.event_id
  WHERE n.member_id=v_member ORDER BY n.created_at DESC LIMIT 100;
END;
$$;
REVOKE ALL ON FUNCTION public.work_my_notifications() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_my_notifications() TO authenticated;

CREATE FUNCTION public.work_task_list(p_workspace text,p_team uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint;
BEGIN
  IF p_workspace='member' THEN
    v_member := (public.get_member_password_access() ->> 'member_id')::bigint;
    IF v_member IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501'; END IF;
  ELSE
    PERFORM public.work_assert_access(p_workspace,p_team,NULL,true);
  END IF;
  RETURN QUERY SELECT jsonb_build_object('assignmentId',a.id,'taskId',t.id,'teamId',t.team_id,
    'title',t.title,'state',a.state,'deadline',t.deadline)
  FROM public.work_assignments a JOIN public.work_tasks t ON t.id=a.task_id
  WHERE CASE p_workspace
    WHEN 'member' THEN a.member_id=v_member AND (t.team_id IS NULL OR EXISTS (
      SELECT 1 FROM public.team_memberships m JOIN public.teams g ON g.id=m.team_id
      WHERE m.team_id=t.team_id AND m.member_id=v_member AND m.status='active' AND g.is_active))
    WHEN 'team' THEN t.team_id=p_team
    WHEN 'admin' THEN true ELSE false END
  ORDER BY t.created_at DESC,a.id LIMIT 100;
END;
$$;
CREATE FUNCTION public.work_push_subscription(p_member bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.push_subscription FROM public.members m WHERE m.id=p_member AND m.work_status='active';
$$;
REVOKE ALL ON FUNCTION public.work_task_list(text,uuid),public.work_push_subscription(bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.work_task_list(text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.work_push_subscription(bigint) TO service_role;
CREATE FUNCTION public.work_deliver_telegram(p_id uuid,p_lease uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.work_notification_outbox%ROWTYPE; e public.work_domain_events%ROWTYPE; v_id bigint;
BEGIN
  SELECT * INTO j FROM public.work_notification_outbox WHERE id=p_id AND lease_token=p_lease
    AND status='processing' AND channel='telegram' AND lease_until > now() FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO STRICT e FROM public.work_domain_events WHERE id=j.event_id;
  IF EXISTS (SELECT 1 FROM public.telegram_outbox WHERE dedupe_key=j.dedup_key) THEN RETURN true; END IF;
  v_id := public.telegram_enqueue_member(e.member_id,'task',replace(e.type,'_',' '),
    jsonb_build_object('assignment_id',e.assignment_id,'event_id',e.id),j.dedup_key);
  RETURN v_id IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.work_deliver_telegram(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.work_deliver_telegram(uuid,uuid) TO service_role;
COMMIT;
