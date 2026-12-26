-- Canonical-session inbox for the Next workspace. Legacy device RPCs remain unchanged.
BEGIN;
CREATE FUNCTION public.product_my_announcements()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint;
BEGIN
  v_member := (public.get_member_password_access()->>'member_id')::bigint;
  IF v_member IS NULL THEN RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',q.id,'title',q.title,'content',q.content,
    'priority',q.priority,'created_at',q.created_at,'read',q.is_read) ORDER BY q.created_at DESC,q.id DESC)
    FROM (SELECT a.*, CASE WHEN a.team_id IS NULL
      THEN coalesce(a.read_receipts->v_member::text->>'read_at','')<>'' ELSE ar.read_at IS NOT NULL END AS is_read
    FROM public.announcements a LEFT JOIN public.announcement_recipients ar
      ON ar.announcement_id=a.id AND ar.team_id=a.team_id AND ar.member_id=v_member
    WHERE a.is_active AND (a.expires_at IS NULL OR a.expires_at>now()) AND (
      (a.team_id IS NULL AND (a.target_audience->>'type'='all' OR
        (a.target_audience->>'type'='specific' AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(a.target_audience->'member_ids')='array' THEN a.target_audience->'member_ids' ELSE '[]'::jsonb END
        ) x WHERE x=v_member::text))))
      OR (a.team_id IS NOT NULL AND ar.member_id IS NOT NULL AND ar.dismissed_at IS NULL AND EXISTS (
        SELECT 1 FROM public.team_memberships tm JOIN public.teams t ON t.id=tm.team_id AND t.is_active
        WHERE tm.team_id=a.team_id AND tm.member_id=v_member AND tm.status='active'))
    ) AND (a.team_id IS NOT NULL OR coalesce(a.read_receipts->v_member::text->>'dismissed_at','')='')
    ORDER BY a.created_at DESC,a.id DESC LIMIT 50) q),'[]'::jsonb);
END;
$$;
CREATE FUNCTION public.product_mark_inbox_read(p_kind text,p_id text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_member bigint; v_team uuid; v_id bigint;
BEGIN
  v_member := (public.get_member_password_access()->>'member_id')::bigint;
  IF v_member IS NULL THEN RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_kind='task' AND p_id ~ '^[0-9a-fA-F-]{36}$' THEN
    UPDATE public.work_in_app_notifications SET read_at=coalesce(read_at,now())
      WHERE event_id=p_id::uuid AND member_id=v_member;
    RETURN FOUND;
  ELSIF p_kind='announcement' AND p_id ~ '^[1-9][0-9]{0,17}$' THEN
    v_id := p_id::bigint;
    -- Require visibility in the same session before modifying a receipt.
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.product_my_announcements()) x WHERE x->>'id'=p_id) THEN RETURN false; END IF;
    SELECT team_id INTO v_team FROM public.announcements WHERE id=v_id;
    IF v_team IS NOT NULL THEN
      UPDATE public.announcement_recipients SET read_at=coalesce(read_at,now())
      WHERE announcement_id=v_id AND team_id=v_team AND member_id=v_member;
    ELSE
      UPDATE public.announcements SET read_receipts=jsonb_set(coalesce(read_receipts,'{}'::jsonb),
        ARRAY[v_member::text],coalesce(read_receipts->v_member::text,'{}'::jsonb) ||
          jsonb_build_object('read_at',now()),true) WHERE id=v_id AND team_id IS NULL;
    END IF;
    RETURN FOUND;
  END IF;
  RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023';
END;
$$;
REVOKE ALL ON FUNCTION public.product_my_announcements(),public.product_mark_inbox_read(text,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.product_my_announcements(),public.product_mark_inbox_read(text,text) TO authenticated;
COMMIT;
