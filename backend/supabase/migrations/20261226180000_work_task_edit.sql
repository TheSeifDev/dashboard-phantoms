-- Forward-only metadata editing for the new task workspace.
BEGIN;
ALTER TABLE public.work_tasks ADD COLUMN edit_version integer NOT NULL DEFAULT 0 CHECK (edit_version >= 0);
CREATE TABLE public.work_task_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL REFERENCES public.work_tasks(id),
  actor_id uuid NOT NULL,
  version integer NOT NULL,
  previous_values jsonb NOT NULL,
  new_values jsonb NOT NULL,
  edited_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(task_id, version)
);
ALTER TABLE public.work_task_edits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_task_edits FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.work_edit_task(p_request uuid,p_workspace text,p_team uuid,p_task uuid,
  p_version integer,p_title text,p_description text,p_deadline timestamptz,p_points integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.work_tasks%ROWTYPE; saved public.work_command_receipts%ROWTYPE;
  req jsonb; result jsonb; previous jsonb; updated jsonb;
BEGIN
  PERFORM public.assert_member_live_auth_session();
  IF auth.uid() IS NULL OR p_request IS NULL OR p_workspace NOT IN ('admin','team') THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(auth.uid()::text || ':' || p_request::text,0));
  SELECT * INTO t FROM public.work_tasks WHERE id=p_task FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'WORK_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  IF p_workspace='team' AND p_team IS DISTINCT FROM t.team_id THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM public.work_assert_access(p_workspace,t.team_id,NULL,true);
  req := jsonb_build_object('action','edit_task','workspace',p_workspace,'team',p_team,'task',p_task,
    'version',p_version,'title',p_title,'description',p_description,'deadline',p_deadline,'points',p_points);
  SELECT * INTO saved FROM public.work_command_receipts WHERE actor_id=auth.uid() AND request_id=p_request;
  IF FOUND THEN
    IF saved.request IS DISTINCT FROM req THEN RAISE EXCEPTION 'WORK_IDEMPOTENCY_CONFLICT' USING ERRCODE='23505'; END IF;
    RETURN saved.response;
  END IF;
  IF p_version IS DISTINCT FROM t.edit_version THEN RAISE EXCEPTION 'WORK_VERSION_CONFLICT' USING ERRCODE='40001'; END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200 OR p_description IS NULL
    OR char_length(p_description)>10000 OR (p_deadline IS NOT NULL AND NOT isfinite(p_deadline))
    OR p_points IS NULL OR p_points NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'WORK_INVALID_REQUEST' USING ERRCODE='22023';
  END IF;
  previous := jsonb_build_object('title',t.title,'description',t.description,'deadline',t.deadline,'points',t.points);
  UPDATE public.work_tasks SET title=btrim(p_title),description=p_description,deadline=p_deadline,
    points=p_points,edit_version=edit_version+1 WHERE id=p_task RETURNING * INTO t;
  updated := jsonb_build_object('title',t.title,'description',t.description,'deadline',t.deadline,'points',t.points);
  INSERT INTO public.work_task_edits(task_id,actor_id,version,previous_values,new_values)
    VALUES(t.id,auth.uid(),t.edit_version,previous,updated);
  result := jsonb_build_object('taskId',t.id,'version',t.edit_version);
  INSERT INTO public.work_command_receipts(actor_id,request_id,request,response) VALUES(auth.uid(),p_request,req,result);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.work_edit_task(uuid,text,uuid,uuid,integer,text,text,timestamptz,integer)
  FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.work_edit_task(uuid,text,uuid,uuid,integer,text,text,timestamptz,integer) TO authenticated;
COMMIT;
