-- Narrow, live-authorized assignment picker for the Next task editor.
BEGIN;
CREATE FUNCTION public.product_task_targets(p_workspace text, p_team uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_workspace NOT IN ('admin','team') OR p_workspace IS NULL
     OR (p_workspace='team' AND p_team IS NULL) THEN
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  PERFORM public.work_assert_access(p_workspace,p_team,NULL,true);
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.full_name) ORDER BY m.full_name,m.id)
    FROM public.members m WHERE m.work_status='active' AND (p_team IS NULL OR EXISTS (
      SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id AND t.is_active
      WHERE tm.team_id=p_team AND tm.member_id=m.id AND tm.status='active'))
  ),'[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.product_task_targets(text,uuid) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.product_task_targets(text,uuid) TO authenticated;
COMMIT;
