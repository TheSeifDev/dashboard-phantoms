-- Canonical task assignments: one read-only, scope-checked projection over BOTH
-- task models so the Main Dashboard and every Tasks page read the same rows.
--
--  * `work_tasks` + `work_assignments` (work task slice)         -> source 'work'
--  * legacy `public.tasks` with JSONB `tracking` per member      -> source 'legacy'
--
-- Legacy rows are projected, never copied or mutated. Authorization mirrors
-- `work_task_list` exactly (member: own rows; team: p_team with the `tasks`
-- team permission; admin: global `tasks` permission). Additive only.

BEGIN;

CREATE FUNCTION public.work_canonical_task_assignments(p_workspace text, p_team uuid)
RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member bigint;
BEGIN
  IF p_workspace = 'member' THEN
    v_member := (public.get_member_password_access() ->> 'member_id')::bigint;
    IF v_member IS NULL THEN RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501'; END IF;
  ELSIF p_workspace IN ('admin', 'team') THEN
    PERFORM public.work_assert_access(p_workspace, p_team, NULL, true);
  ELSE
    RAISE EXCEPTION 'WORK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  -- Work task slice.
  RETURN QUERY
  SELECT jsonb_build_object(
    'source', 'work',
    'assignmentId', a.id::text,
    'taskId', t.id::text,
    'title', t.title,
    'description', t.description,
    'teamId', t.team_id,
    'teamName', tm.name,
    'state', a.state,
    'deadline', t.deadline,
    'deadlineDate', NULL,
    'points', COALESCE(t.points, 0),
    'memberId', a.member_id,
    'memberName', m.full_name,
    'createdAt', t.created_at,
    'submissionUrl', NULL,
    'note', NULL,
    'updatedAt', NULL,
    'version', a.version
  )
  FROM public.work_assignments a
  JOIN public.work_tasks t ON t.id = a.task_id
  LEFT JOIN public.members m ON m.id = a.member_id
  LEFT JOIN public.teams tm ON tm.id = t.team_id
  WHERE CASE p_workspace
    WHEN 'member' THEN a.member_id = v_member AND (t.team_id IS NULL OR EXISTS (
      SELECT 1 FROM public.team_memberships x JOIN public.teams g ON g.id = x.team_id
      WHERE x.team_id = t.team_id AND x.member_id = v_member AND x.status = 'active' AND g.is_active))
    WHEN 'team' THEN t.team_id = p_team
    WHEN 'admin' THEN true
    ELSE false END;

  -- Legacy tasks, expanded to one row per assignee (and per recorded tracking entry).
  RETURN QUERY
  WITH legacy AS (
    SELECT tk.id, tk.created_at, tk.team_id, tk.title, tk.description, tk.has_deadline,
           tk.deadline_date, tk.assigned_to, tk.tracking, COALESCE(tk.bonus_points, 0) AS bonus_points
    FROM public.tasks tk
    WHERE CASE p_workspace
      WHEN 'member' THEN (
          tk.assigned_to = to_jsonb('ALL'::text)
          OR (jsonb_typeof(tk.assigned_to) = 'array' AND EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(tk.assigned_to) e WHERE e = v_member::text))
          OR (jsonb_typeof(tk.tracking) = 'object' AND tk.tracking ? v_member::text))
        AND (tk.team_id IS NULL OR EXISTS (
          SELECT 1 FROM public.team_memberships x JOIN public.teams g ON g.id = x.team_id
          WHERE x.team_id = tk.team_id AND x.member_id = v_member AND x.status = 'active' AND g.is_active))
      WHEN 'team' THEN tk.team_id = p_team
      WHEN 'admin' THEN true
      ELSE false END
  ), targets AS (
    SELECT l.id AS task_id, m.id AS member_id
    FROM legacy l
    JOIN public.members m ON CASE
      WHEN p_workspace = 'member' THEN m.id = v_member
      WHEN l.assigned_to = to_jsonb('ALL'::text) THEN
        (l.team_id IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.team_memberships x
          WHERE x.team_id = l.team_id AND x.member_id = m.id AND x.status = 'active'))
        OR (l.team_id IS NULL AND m.work_status = 'active')
      ELSE (jsonb_typeof(l.assigned_to) = 'array' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(l.assigned_to) e WHERE e = m.id::text))
        OR (jsonb_typeof(l.tracking) = 'object' AND l.tracking ? m.id::text)
    END
  )
  SELECT jsonb_build_object(
    'source', 'legacy',
    'assignmentId', 'legacy:' || l.id || ':' || tg.member_id,
    'taskId', 'legacy:' || l.id,
    'title', l.title,
    'description', l.description,
    'teamId', l.team_id,
    'teamName', tm.name,
    'state', CASE COALESCE(l.tracking -> (tg.member_id::text) ->> 'status', 'assigned')
      WHEN 'approved' THEN 'approved'
      WHEN 'under_review' THEN 'submitted'
      WHEN 'in_progress' THEN 'in_progress'
      WHEN 'started' THEN 'started'
      WHEN 'revision_requested' THEN 'revision_requested'
      WHEN 'rejected' THEN 'revision_requested'
      ELSE 'assigned' END,
    'legacyStatus', COALESCE(l.tracking -> (tg.member_id::text) ->> 'status', 'assigned'),
    'deadline', CASE WHEN l.has_deadline AND l.deadline_date IS NOT NULL
                     THEN l.deadline_date::timestamptz END,
    'deadlineDate', CASE WHEN l.has_deadline THEN l.deadline_date END,
    'points', l.bonus_points,
    'memberId', tg.member_id,
    'memberName', m.full_name,
    'createdAt', l.created_at,
    'submissionUrl', l.tracking -> (tg.member_id::text) ->> 'submission_url',
    'note', NULLIF(l.tracking -> (tg.member_id::text) ->> 'note', ''),
    'updatedAt', l.tracking -> (tg.member_id::text) ->> 'updated_at',
    'version', NULL
  )
  FROM legacy l
  JOIN targets tg ON tg.task_id = l.id
  JOIN public.members m ON m.id = tg.member_id
  LEFT JOIN public.teams tm ON tm.id = l.team_id;
END;
$$;
REVOKE ALL ON FUNCTION public.work_canonical_task_assignments(text,uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.work_canonical_task_assignments(text,uuid) TO authenticated;

COMMIT;
