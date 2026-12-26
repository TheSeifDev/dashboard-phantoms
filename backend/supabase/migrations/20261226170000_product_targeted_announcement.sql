-- Targeted global announcements retain the existing inbox visibility contract.
BEGIN;
CREATE FUNCTION public.product_publish_targeted_announcement(p_title text,p_content text,p_priority text,p_members bigint[])
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id bigint;
BEGIN
  PERFORM public.assert_member_live_auth_session();
  IF NOT public.has_global_admin_permission('announcements') THEN
    RAISE EXCEPTION 'ANNOUNCEMENTS_PERMISSION_REQUIRED' USING ERRCODE='42501';
  END IF;
  IF p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 200 OR p_content IS NULL
    OR char_length(btrim(p_content)) NOT BETWEEN 1 AND 10000 OR p_priority IS NULL
    OR p_priority NOT IN ('low','normal','high','urgent') OR p_members IS NULL
    OR cardinality(p_members) NOT BETWEEN 1 AND 500
    OR EXISTS (SELECT 1 FROM unnest(p_members) AS x(id) WHERE x.id IS NULL OR x.id <= 0)
    OR (SELECT count(DISTINCT x.id) FROM unnest(p_members) AS x(id)) <> cardinality(p_members)
    OR EXISTS (SELECT 1 FROM unnest(p_members) AS x(id) WHERE NOT EXISTS (
      SELECT 1 FROM public.members m WHERE m.id=x.id AND m.work_status='active'
    )) THEN RAISE EXCEPTION 'INVALID_INPUT' USING ERRCODE='22023'; END IF;
  INSERT INTO public.announcements(title,content,priority,target_audience,send_push,send_whatsapp,created_by)
    VALUES(btrim(p_title),btrim(p_content),p_priority,jsonb_build_object('type','specific','member_ids',to_jsonb(p_members)),
      false,false,auth.uid()::text) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.product_publish_targeted_announcement(text,text,text,bigint[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.product_publish_targeted_announcement(text,text,text,bigint[]) TO authenticated;
COMMIT;
