-- Make legacy approval work for team submissions that are still marked
-- submitted. The RPC advances the row to under_review inside the same
-- transaction, then uses the existing team/global approval primitives.
BEGIN;

CREATE FUNCTION public.work_legacy_task_approve_v1(p_request_id uuid, p_workspace text, p_team uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_task public.tasks%ROWTYPE;
  v_task_id bigint;
  v_member bigint;
  v_entry jsonb;
  v_request jsonb;
  v_saved public.work_command_receipts%ROWTYPE;
  v_response jsonb;
  v_result jsonb;
BEGIN
  IF v_actor IS NULL OR p_request_id IS NULL OR p_payload IS NULL
    OR p_payload->>'action' <> 'approve'
    OR coalesce(p_payload->>'taskId','') !~ '^[1-9][0-9]{0,17}$'
    OR coalesce(p_payload->>'memberId','') !~ '^[1-9][0-9]{0,17}$' THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE = '22023';
  END IF;
  v_task_id := (p_payload->>'taskId')::bigint;
  v_member := (p_payload->>'memberId')::bigint;
  PERFORM public.assert_member_live_auth_session();
  SELECT * INTO v_task FROM public.tasks WHERE id=v_task_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE = 'P0002'; END IF;
  IF NOT coalesce((p_workspace='admin' AND p_team IS NULL AND public.has_global_admin_permission('tasks'))
    OR (p_workspace='team' AND p_team=v_task.team_id AND public.has_team_permission(p_team,'tasks')), false) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.members m WHERE m.id=v_member AND m.work_status='active')
    OR (v_task.assigned_to IS DISTINCT FROM to_jsonb('ALL'::text) AND NOT coalesce(
      CASE WHEN jsonb_typeof(v_task.assigned_to)='array' THEN
        EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_task.assigned_to) x(id) WHERE x.id=v_member::text)
      ELSE false END, false)) THEN
    RAISE EXCEPTION 'WORK_INVALID_TARGET' USING ERRCODE = '22023';
  END IF;
  v_entry := v_task.tracking->v_member::text;
  IF v_entry IS NULL OR jsonb_typeof(v_entry)<>'object'
    OR coalesce(v_entry->>'status','') NOT IN ('submitted','under_review') THEN
    RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE = '40001';
  END IF;
  v_request := jsonb_build_object('workspace',p_workspace,'team',p_team,'payload',p_payload);
  SELECT * INTO v_saved FROM public.work_command_receipts WHERE actor_id=v_actor AND request_id=p_request_id;
  IF FOUND THEN
    IF v_saved.request IS DISTINCT FROM v_request THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE = '23505'; END IF;
    RETURN v_saved.response;
  END IF;
  IF v_task.team_id IS NOT NULL THEN
    IF v_entry->>'status'='submitted' THEN
      v_entry := v_entry || jsonb_build_object('status','under_review','updated_at',now());
      PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation',format('review:%s:%s:revision',v_task.id,v_member),true);
      UPDATE public.tasks SET tracking=jsonb_set(coalesce(v_task.tracking,'{}'::jsonb),ARRAY[v_member::text],v_entry,true)
        WHERE id=v_task.id;
      PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation','',true);
    END IF;
    v_result := public.team_review_task(v_task.team_id,v_task.id,v_member,'approve','');
  ELSE
    v_result := public.approve_task_submission(v_task.id,v_member,0);
  END IF;
  v_response := jsonb_build_object('ok',true,'taskId',v_task.id,'memberId',v_member,'action','approve','result',v_result);
  INSERT INTO public.work_command_receipts(actor_id,request_id,request,response) VALUES(v_actor,p_request_id,v_request,v_response);
  RETURN v_response;
END;
$$;
REVOKE ALL ON FUNCTION public.work_legacy_task_approve_v1(uuid,text,uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.work_legacy_task_approve_v1(uuid,text,uuid,jsonb) TO authenticated;

COMMIT;
