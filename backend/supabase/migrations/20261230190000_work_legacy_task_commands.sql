-- Add a server-authoritative compatibility path for editing and reviewing legacy tasks.
-- Existing tasks, tracking entries, score functions, and Vite routes remain intact.
BEGIN;

CREATE FUNCTION public.work_legacy_task_snapshot_v1(p_task bigint, p_workspace text, p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_task public.tasks%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  PERFORM public.assert_member_live_auth_session();
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_task FROM public.tasks WHERE id = p_task;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF NOT coalesce((p_workspace = 'admin' AND p_team IS NULL AND public.has_global_admin_permission('tasks'))
    OR (p_workspace = 'team' AND p_team = v_task.team_id AND public.has_team_permission(p_team, 'tasks')), false) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('taskId', v_task.id, 'title', v_task.title, 'description', v_task.description,
    'deadline', CASE WHEN v_task.has_deadline THEN v_task.deadline_date ELSE NULL END,
    'bonusPoints', coalesce(v_task.bonus_points, 0), 'assignedTo', v_task.assigned_to,
    'editToken', pg_catalog.md5(to_jsonb(v_task)::text));
END;
$$;
REVOKE ALL ON FUNCTION public.work_legacy_task_snapshot_v1(bigint,text,uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_legacy_task_snapshot_v1(bigint,text,uuid) TO authenticated;

CREATE FUNCTION public.work_legacy_task_action_v1(p_request_id uuid, p_workspace text, p_team uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid := auth.uid(); v_task public.tasks%ROWTYPE; v_action text; v_task_id bigint;
  v_request jsonb; v_saved public.work_command_receipts%ROWTYPE; v_response jsonb;
  v_title text; v_description text; v_deadline text; v_bonus integer; v_assigned jsonb;
  v_target jsonb; v_member bigint; v_entry jsonb; v_feedback text; v_result jsonb; v_url text;
BEGIN
  IF v_actor IS NULL OR p_request_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
  v_action := p_payload->>'action';
  IF v_action IS NULL OR v_action NOT IN ('edit','approve','revision','submit') OR
    coalesce(p_payload->>'taskId','') !~ '^[1-9][0-9]{0,17}$' THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
  v_task_id := (p_payload->>'taskId')::bigint;
  PERFORM public.assert_member_live_auth_session();
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_actor AND u.deleted_at IS NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_task FROM public.tasks WHERE id = v_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF v_action = 'submit' THEN
    v_member := (public.get_member_password_access()->>'member_id')::bigint;
    IF p_workspace IS DISTINCT FROM 'member' OR p_team IS NOT NULL OR v_member IS NULL OR
      NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id = v_member AND m.work_status = 'active') OR
      (v_task.team_id IS NOT NULL AND NOT public.has_team_member_identity(v_task.team_id,v_member)) OR
      (v_task.assigned_to IS DISTINCT FROM to_jsonb('ALL'::text) AND NOT
        coalesce(CASE WHEN jsonb_typeof(v_task.assigned_to) = 'array' THEN
          EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_task.assigned_to) x(id) WHERE x.id = v_member::text)
          ELSE false END,false)) THEN
      RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  ELSIF NOT coalesce((p_workspace = 'admin' AND p_team IS NULL AND public.has_global_admin_permission('tasks'))
    OR (p_workspace = 'team' AND p_team = v_task.team_id AND public.has_team_permission(p_team, 'tasks')),false) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;

  v_request := jsonb_build_object('workspace',p_workspace,'team',p_team,'payload',p_payload);
  SELECT * INTO v_saved FROM public.work_command_receipts WHERE actor_id = v_actor AND request_id = p_request_id;
  IF FOUND THEN
    IF v_saved.request IS DISTINCT FROM v_request THEN
      RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505'; END IF;
    RETURN v_saved.response;
  END IF;

  IF v_action = 'edit' THEN
    IF coalesce(p_payload->>'editToken','') !~ '^[0-9a-f]{32}$' OR
      p_payload->>'editToken' <> pg_catalog.md5(to_jsonb(v_task)::text) THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001'; END IF;
    v_title := pg_catalog.btrim(p_payload->>'title');
    v_description := p_payload->>'description';
    v_assigned := p_payload->'assignedTo';
    IF v_title IS NULL OR char_length(v_title) NOT BETWEEN 1 AND 200 OR
      v_description IS NULL OR char_length(v_description) > 10000 OR
      coalesce(p_payload->>'bonusPoints','') !~ '^(0|[1-9][0-9]?)$' OR
      (p_payload->>'bonusPoints')::integer > 50 OR
      (p_payload->'deadline' IS NOT NULL AND jsonb_typeof(p_payload->'deadline') NOT IN ('null','string')) THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
    v_bonus := (p_payload->>'bonusPoints')::integer;
    v_deadline := nullif(p_payload->>'deadline','');
    IF v_deadline IS NOT NULL AND v_deadline !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$' THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
    IF v_assigned IS DISTINCT FROM to_jsonb('ALL'::text) THEN
      IF v_assigned IS NULL OR jsonb_typeof(v_assigned) IS DISTINCT FROM 'array' OR
        jsonb_array_length(v_assigned) NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
      FOR v_target IN SELECT value FROM jsonb_array_elements(v_assigned) AS x(value) LOOP
        IF jsonb_typeof(v_target) NOT IN ('string','number') OR v_target #>> '{}' !~ '^[1-9][0-9]{0,17}$' THEN
          RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
        v_member := (v_target #>> '{}')::bigint;
        IF NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id = v_member AND m.work_status = 'active'
          AND (v_task.team_id IS NULL OR EXISTS (SELECT 1 FROM public.team_memberships tm
            WHERE tm.team_id = v_task.team_id AND tm.member_id = v_member AND tm.status = 'active'))) THEN
          RAISE EXCEPTION 'WORK_INVALID_TARGET' USING ERRCODE = '22023'; END IF;
      END LOOP;
    END IF;
    IF v_task.team_id IS NOT NULL THEN
      PERFORM public.team_update_task(v_task.team_id,v_task.id,v_title,v_description,v_assigned,
        v_deadline IS NOT NULL,v_deadline::timestamptz,v_bonus);
    ELSE
      UPDATE public.tasks SET title = v_title, description = v_description,
        has_deadline = v_deadline IS NOT NULL, deadline_date = v_deadline,
        assigned_to = v_assigned, bonus_points = v_bonus WHERE id = v_task.id;
    END IF;
    v_response := jsonb_build_object('ok',true,'taskId',v_task.id,'action','edit');
  ELSIF v_action = 'submit' THEN
    v_feedback := pg_catalog.btrim(coalesce(p_payload->>'note',''));
    v_url := pg_catalog.btrim(coalesce(p_payload->>'url',''));
    v_entry := coalesce(v_task.tracking->(v_member::text),'{}'::jsonb);
    IF (v_feedback = '' AND v_url = '') OR char_length(v_feedback) > 2000 OR char_length(v_url) > 2048 OR
      (v_url <> '' AND v_url !~* '^https?://[^[:space:]]+$') OR
      coalesce(v_entry->>'status','pending') NOT IN ('pending','assigned','in_progress','started','revision_requested','changes_requested') THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001'; END IF;
    v_entry := v_entry || jsonb_build_object('status','under_review','note',v_feedback,
      'submission_url',v_url,'updated_at',now());
    IF v_task.team_id IS NOT NULL THEN
      PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation',
        format('member_submit:%s:%s',v_task.id,v_member),true);
    END IF;
    UPDATE public.tasks SET tracking = jsonb_set(coalesce(v_task.tracking,'{}'::jsonb),ARRAY[v_member::text],v_entry,true)
      WHERE id = v_task.id;
    IF v_task.team_id IS NOT NULL THEN
      PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation','',true);
    END IF;
    v_response := jsonb_build_object('ok',true,'taskId',v_task.id,'memberId',v_member,'action','submit');
  ELSE
    IF coalesce(p_payload->>'memberId','') !~ '^[1-9][0-9]{0,17}$' THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
    v_member := (p_payload->>'memberId')::bigint;
    v_feedback := pg_catalog.btrim(coalesce(p_payload->>'feedback',''));
    IF char_length(v_feedback) > 1000 OR (v_action = 'revision' AND char_length(v_feedback) < 3) OR
      (v_task.assigned_to IS DISTINCT FROM to_jsonb('ALL'::text) AND NOT
        coalesce(CASE WHEN jsonb_typeof(v_task.assigned_to) = 'array' THEN
          EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_task.assigned_to) x(id) WHERE x.id = v_member::text)
          ELSE false END,false)) OR
      NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id = v_member AND m.work_status = 'active') THEN
      RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023'; END IF;
    v_entry := v_task.tracking->(v_member::text);
    IF v_entry IS NULL OR coalesce(v_entry->>'status','') NOT IN ('under_review','submitted','reviewed') OR
      (v_task.team_id IS NOT NULL AND v_entry->>'status' <> 'under_review') THEN
      RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001'; END IF;
    IF v_task.team_id IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM public.team_memberships tm WHERE tm.team_id = v_task.team_id
        AND tm.member_id = v_member AND tm.status = 'active') THEN
        RAISE EXCEPTION 'WORK_INVALID_TARGET' USING ERRCODE = '22023'; END IF;
      v_result := public.team_review_task(v_task.team_id,v_task.id,v_member,
        CASE WHEN v_action = 'approve' THEN 'approve' ELSE 'revision' END,v_feedback);
    ELSIF v_action = 'approve' THEN
      v_result := public.approve_task_submission(v_task.id,v_member,0);
    ELSE
      v_entry := v_entry || jsonb_build_object('status','revision_requested','note',v_feedback,'updated_at',now());
      UPDATE public.tasks SET tracking = jsonb_set(coalesce(v_task.tracking,'{}'::jsonb),ARRAY[v_member::text],v_entry,true)
        WHERE id = v_task.id;
    END IF;
    v_response := jsonb_build_object('ok',true,'taskId',v_task.id,'memberId',v_member,
      'action',v_action,'result',v_result);
  END IF;
  INSERT INTO public.work_command_receipts(actor_id,request_id,request,response)
    VALUES (v_actor,p_request_id,v_request,v_response);
  RETURN v_response;
END;
$$;
REVOKE ALL ON FUNCTION public.work_legacy_task_action_v1(uuid,text,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_legacy_task_action_v1(uuid,text,uuid,jsonb) TO authenticated;

COMMIT;
