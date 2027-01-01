-- Task people must use the same canonical GitHub identity as the dashboard.
-- This is additive: it replaces only the projection helper and does not alter
-- member data, task data, or legacy tables.
CREATE OR REPLACE FUNCTION public.work_v2_member_avatar(p_custom_fields jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_handle text;
BEGIN
  IF p_custom_fields IS NULL OR jsonb_typeof(p_custom_fields) <> 'object' THEN
    RETURN NULL;
  END IF;

  v_handle := public.member_github_resolve(p_custom_fields, NULL);
  IF v_handle IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN 'https://github.com/' || v_handle || '.png?size=80';
END;
$$;

REVOKE ALL ON FUNCTION public.work_v2_member_avatar(jsonb) FROM PUBLIC, anon, authenticated, service_role;
