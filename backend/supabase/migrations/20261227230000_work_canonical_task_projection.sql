-- Forward-only correction to the existing v2 canonical task projection.
-- No table, score, or history rows are rewritten. Existing access checks, privacy
-- branches, SECURITY DEFINER settings, and authenticated-only grants are retained.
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
      WHEN 'pending' THEN 'assigned' WHEN 'assigned' THEN 'assigned'
      WHEN 'approved' THEN 'approved' WHEN 'under_review' THEN 'submitted' WHEN 'submitted' THEN 'submitted'
      WHEN 'reviewed' THEN 'reviewed' WHEN 'in_progress' THEN 'in_progress' WHEN 'started' THEN 'in_progress'
      WHEN 'revision_requested' THEN 'revision_requested' WHEN 'changes_requested' THEN 'changes_requested'
      WHEN 'rejected' THEN 'rejected' WHEN 'cancelled' THEN 'cancelled'
      ELSE 'unknown' END,'deadline',CASE WHEN l.has_deadline AND l.deadline_date IS NOT NULL THEN l.deadline_date::timestamptz END,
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

-- Keep the existing ranking RPC and score ledger as the only performance source.
-- History is capped; member sees only self, and team/admin need task permission.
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
    'type',history.event_type,'reason',history.reason,'occurredAt',history.occurred_at)
    ORDER BY history.occurred_at DESC,history.id DESC),'[]'::jsonb)
    INTO v_history
  FROM (
    SELECT pe.id,pe.member_id,pe.task_id,pe.points,pe.event_type,pe.reason,pe.occurred_at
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

-- Attribute newly-created immutable domain events. Existing events remain NULL:
-- their historical actor cannot be inferred without fabricating audit data.
ALTER TABLE public.work_domain_events ADD COLUMN actor_id uuid;

CREATE OR REPLACE FUNCTION public.work_emit(p_task uuid,p_assignment uuid,p_member bigint,p_version integer,p_type text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_event uuid;
BEGIN
  INSERT INTO public.work_domain_events(task_id,assignment_id,member_id,version,type,actor_id)
  VALUES(p_task,p_assignment,p_member,p_version,p_type,auth.uid()) RETURNING id INTO v_event;
  INSERT INTO public.work_notification_outbox(event_id,channel,dedup_key)
  SELECT v_event,c,v_event::text||':'||c FROM unnest(ARRAY['in_app','push','telegram']) AS c;
  RETURN v_event;
END;
$$;
REVOKE ALL ON FUNCTION public.work_emit(uuid,uuid,bigint,integer,text) FROM PUBLIC, anon, authenticated, service_role;

-- These helpers are reachable only from SECURITY DEFINER task projections.
-- They return names, never emails, and do not broaden the detail RPC's audience.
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

-- Replace the existing detail RPC in place. All authorization, assignment
-- visibility, collaborator privacy, reviewer access and authenticated grants
-- remain unchanged; only the returned history gains safe identity labels.
CREATE OR REPLACE FUNCTION public.work_task_detail_v2(p_assignment uuid,p_workspace text,p_team uuid)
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
    'events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('memberName',m.full_name,
      'actorName',CASE WHEN e.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_display_name(e.actor_id) END) ORDER BY e.version)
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
        'memberId',m.id,'memberName',m.full_name,
        'detail',CASE e.action WHEN 'edited' THEN 'Task fields updated'
          WHEN 'assignment_reviewed' THEN 'Review decision: '||coalesce(e.details->>'decision','recorded') ELSE NULL END)
        ORDER BY e.occurred_at,e.id)
        FROM public.work_task_audit e LEFT JOIN public.work_assignments ax ON ax.id=e.assignment_id
          LEFT JOIN public.members m ON m.id=ax.member_id WHERE e.task_id=t.id),'[]'::jsonb)
      ELSE '[]'::jsonb END,
    'scoreEvents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',pe.id,'assignmentId',pe.assignment_id,'memberId',pe.member_id,
      'memberName',m.full_name,'points',pe.points,'scope',pe.scope,'type',pe.event_type,'reason',pe.reason,
      'actorName',CASE WHEN pe.actor_id IS NULL THEN NULL ELSE public.work_v2_actor_display_name(pe.actor_id) END,'occurredAt',pe.occurred_at)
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
