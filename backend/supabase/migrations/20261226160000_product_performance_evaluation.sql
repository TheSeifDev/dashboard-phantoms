-- Create the evaluation and its ranking note together. Historical rows are untouched.
BEGIN;
CREATE FUNCTION public.product_create_evaluation(
  p_member_id bigint, p_title text, p_grade text, p_points integer, p_feedback text
) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_note bigint; v_id bigint; v_kind text;
BEGIN
  PERFORM public.assert_member_live_auth_session();
  IF auth.uid() IS NULL OR NOT public.has_global_admin_permission('ranking') THEN
    RAISE EXCEPTION 'RANKING_PERMISSION_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200
     OR p_grade IS NULL OR p_grade NOT IN ('excellent','very_good','good','needs_improvement','warning')
     OR p_points IS NULL OR p_points NOT BETWEEN -5 AND 5
     OR p_feedback IS NULL OR char_length(btrim(p_feedback)) NOT BETWEEN 1 AND 3000
     OR p_feedback ~* '[[]B:[+-]?[0-9]+[]]' OR p_title ~* '[[]B:[+-]?[0-9]+[]]' THEN
    RAISE EXCEPTION 'INVALID_EVALUATION' USING ERRCODE='22023';
  END IF;
  PERFORM 1 FROM public.members WHERE id=p_member_id AND work_status='active' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MEMBER_NOT_FOUND' USING ERRCODE='P0002'; END IF;
  v_kind := CASE WHEN p_points < 0 THEN 'minus' ELSE 'stars' END;
  IF p_points <> 0 THEN
    v_note := public.admin_add_member_rating(p_member_id,p_points,
      left(btrim(p_title) || ' — ' || btrim(p_feedback),900));
  END IF;
  INSERT INTO public.member_evaluations(member_id,title,grade,kind,points,feedback,evaluator_name,bonus_note_id,created_by)
  VALUES(p_member_id,btrim(p_title),p_grade,v_kind,p_points,btrim(p_feedback),'PHANTOMS administration',v_note,auth.uid())
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.product_create_evaluation(bigint,text,text,integer,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.product_create_evaluation(bigint,text,text,integer,text) TO authenticated;
COMMIT;
