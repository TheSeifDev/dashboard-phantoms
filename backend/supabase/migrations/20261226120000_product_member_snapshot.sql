-- Read-only canonical-session projections for the Next workspace.
BEGIN;
CREATE FUNCTION public.product_member_snapshot()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_access jsonb; v_member bigint; v_result jsonb;
BEGIN
  v_access := public.get_member_password_access();
  v_member := (v_access ->> 'member_id')::bigint;
  IF v_member IS NULL THEN RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object(
    'profile', public.member_profile_settings_payload(v_member),
    'teams', coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name,'status',tm.status) ORDER BY t.name)
      FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id AND t.is_active
      WHERE tm.member_id=v_member AND tm.status='active'),'[]'::jsonb),
    'evaluations', coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'grade',e.grade,
      'points',e.points,'feedback',e.feedback,'kind',e.kind,'created_at',e.created_at) ORDER BY e.created_at DESC,e.id DESC)
      FROM public.member_evaluations e WHERE e.member_id=v_member AND (e.team_id IS NULL OR EXISTS (
        SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id AND t.is_active
        WHERE tm.member_id=v_member AND tm.team_id=e.team_id AND tm.status='active'))),'[]'::jsonb),
    'notes', coalesce((SELECT jsonb_agg(jsonb_build_object('id',n.id,'text',n.text,'created_at',n.created_at)
      ORDER BY n.created_at DESC,n.id DESC) FROM public.notes n WHERE n.target_member_id=v_member
      AND EXISTS (SELECT 1 FROM public.member_evaluations e WHERE e.bonus_note_id=n.id AND e.member_id=v_member)
      AND (n.team_id IS NULL OR EXISTS (SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id AND t.is_active
        WHERE tm.member_id=v_member AND tm.team_id=n.team_id AND tm.status='active'))),'[]'::jsonb),
    'ranking', coalesce((WITH bonuses AS (
      SELECT target_member_id AS id, sum((regexp_match(text,'\[B:([+-]?[0-9]{1,18})\]'))[1]::bigint) AS bonus
      FROM public.notes WHERE target_member_id IS NOT NULL AND text ~ '\[B:[+-]?[0-9]{1,18}\]' GROUP BY target_member_id
    ), ranked AS (
      SELECT m.id,m.full_name,m.bonus_infinite,coalesce(b.bonus,0) AS bonus,
        row_number() OVER (ORDER BY m.bonus_infinite DESC, (CASE WHEN m.bonus_infinite THEN NULL ELSE coalesce(b.bonus,0) END) DESC NULLS LAST,
          (coalesce(m.completion_rank,0)=0),m.completion_rank ASC,m.created_at DESC,m.id ASC) AS rank
      FROM public.members m LEFT JOIN bonuses b ON b.id=m.id
    ) SELECT jsonb_agg(jsonb_build_object('id',r.id,'name',r.full_name,'rank',r.rank,'bonus',r.bonus,
      'infinite',r.bonus_infinite,'is_me',r.id=v_member) ORDER BY r.rank)
      FROM ranked r WHERE r.rank<=500 OR r.id=v_member),'[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.product_member_snapshot() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.product_member_snapshot() TO authenticated;

CREATE FUNCTION public.product_update_member_profile(p_profile jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint; v_profile jsonb;
BEGIN
  v_member := (public.get_member_password_access() ->> 'member_id')::bigint;
  IF v_member IS NULL THEN RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
  v_profile := public.member_profile_validate(p_profile);
  IF v_profile IS NULL THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
  UPDATE public.members SET full_name=v_profile->>'fullName',phone=v_profile->>'phone',
    residence=v_profile->>'residence',work_conditions=v_profile->>'workConditions',bio=v_profile->>'bio',
    device=v_profile->>'device',gender=v_profile->>'gender',academic_number=v_profile->>'academicNumber',
    academic_group=v_profile->>'academicGroup',specialization=v_profile->>'specialization',
    linkedin_url=v_profile->>'linkedinUrl',portfolio_url=v_profile->>'portfolioUrl'
  WHERE id=v_member AND work_status='active';
  IF NOT FOUND THEN RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN public.member_profile_settings_payload(v_member);
END;
$$;
REVOKE ALL ON FUNCTION public.product_update_member_profile(jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.product_update_member_profile(jsonb) TO authenticated;
COMMIT;
