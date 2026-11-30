-- Security audit remediation: server-side object scope for meetings, references,
-- ICPC APIs, and a chat-bound Web Projects lookup for the Telegram bot.
-- Forward-only: never edit already-applied migrations.

-- ---------------------------------------------------------------------------
-- 1) Inactive internal teams must not remain in meeting audiences.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.meeting_audience_members(p_audience JSONB)
RETURNS TABLE (member_id BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.id
  FROM public.members AS m
  WHERE m.work_status = 'active'
    AND CASE COALESCE(p_audience ->> 'type', 'all')
      WHEN 'all' THEN TRUE
      WHEN 'teams' THEN EXISTS (
        SELECT 1
        FROM public.team_memberships AS tm
        JOIN public.teams AS t ON t.id = tm.team_id
        WHERE tm.member_id = m.id
          AND tm.status = 'active'
          AND t.is_active IS TRUE
          AND t.slug IN (
            SELECT slug.value
            FROM jsonb_array_elements_text(COALESCE(p_audience -> 'teams', '[]'::JSONB)) AS slug(value)
          )
      )
      WHEN 'members' THEN m.id IN (
        SELECT candidate.value::BIGINT
        FROM jsonb_array_elements_text(COALESCE(p_audience -> 'member_ids', '[]'::JSONB)) AS candidate(value)
        WHERE candidate.value ~ '^[0-9]+$'
      )
      WHEN 'leaders' THEN EXISTS (
        SELECT 1
        FROM public.member_auth_bindings AS b
        JOIN public.team_admin_assignments AS a ON a.user_id = b.auth_user_id
        JOIN public.teams AS lt ON lt.id = a.team_id AND lt.is_active IS TRUE
        WHERE b.member_id = m.id
      )
      ELSE FALSE
    END
$$;
REVOKE ALL ON FUNCTION public.meeting_audience_members(JSONB) FROM PUBLIC, anon, authenticated, service_role;

-- Reject new/updated meetings that target a deactivated team slug.
CREATE OR REPLACE FUNCTION public.reject_inactive_meeting_audience()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(NEW.audience ->> 'type', 'all') = 'teams' AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements_text(COALESCE(NEW.audience -> 'teams', '[]'::JSONB)) AS slug(value)
    LEFT JOIN public.teams AS t ON t.slug = slug.value
    WHERE t.id IS NULL OR t.is_active IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'INVALID_AUDIENCE: التيم غير موجود أو غير نشط.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reject_inactive_meeting_audience() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS meetings_reject_inactive_audience ON public.meetings;
CREATE TRIGGER meetings_reject_inactive_audience
  BEFORE INSERT OR UPDATE OF audience ON public.meetings
  FOR EACH ROW EXECUTE FUNCTION public.reject_inactive_meeting_audience();

-- ---------------------------------------------------------------------------
-- 2) Member reference links must not expose deactivated-team content.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_references()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member_id BIGINT := public.web_current_member_id();
  v_links JSONB;
  v_teams JSONB;
BEGIN
  IF v_member_id IS NULL THEN
    RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED: المصادر متاحة لأعضاء الفريق فقط.';
  END IF;
  SELECT COALESCE(jsonb_agg(entry ORDER BY entry ->> 'title'), '[]'::JSONB)
    INTO v_links
  FROM (
    SELECT jsonb_build_object(
             'id', r.id,
             'title', r.title,
             'url', r.url,
             'description', r.description,
             'category', r.category,
             'team_slug', t.slug,
             'team_name', t.name,
             'created_at', r.created_at,
             'updated_at', r.updated_at
           ) AS entry
    FROM public.reference_links AS r
    LEFT JOIN public.teams AS t ON t.id = r.team_id
    WHERE r.team_id IS NULL
       OR (t.is_active IS TRUE AND r.team_id IN (
         SELECT tm.team_id
         FROM public.team_memberships AS tm
         WHERE tm.member_id = v_member_id
           AND tm.status = 'active'
       ))
  ) AS rows;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name) ORDER BY t.name), '[]'::JSONB)
    INTO v_teams
  FROM public.teams AS t
  WHERE t.is_active
    AND t.id IN (
      SELECT tm.team_id
      FROM public.team_memberships AS tm
      WHERE tm.member_id = v_member_id
        AND tm.status = 'active'
    );
  RETURN jsonb_build_object(
    'links', v_links,
    'teams', v_teams,
    'total', jsonb_array_length(v_links)
  );
END;
$$;

-- Reject saving a reference under a deactivated team.
CREATE OR REPLACE FUNCTION public.reject_inactive_reference_team()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.team_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.teams AS t WHERE t.id = NEW.team_id AND t.is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'TEAM_NOT_FOUND: التيم غير موجود أو غير نشط.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.reject_inactive_reference_team() FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS reference_links_reject_inactive_team ON public.reference_links;
CREATE TRIGGER reference_links_reject_inactive_team
  BEFORE INSERT OR UPDATE OF team_id ON public.reference_links
  FOR EACH ROW EXECUTE FUNCTION public.reject_inactive_reference_team();

-- ---------------------------------------------------------------------------
-- 3) ICPC: scope activity queries, hide admin-only contests, protect drafts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.icpc_activity(p_user UUID, p_from DATE, p_to DATE)
RETURNS TABLE (day DATE, problems INT, contests INT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_scope UUID;
BEGIN
    PERFORM public.icpc_require_member(v_user);
    IF p_user IS NOT NULL AND p_user <> v_user AND NOT public.icpc_can_manage(v_user) THEN
        RAISE EXCEPTION 'ICPC_FORBIDDEN: مش مسموح تشوف نشاط عضو تاني';
    END IF;
    v_scope := COALESCE(p_user, v_user);
    RETURN QUERY
    WITH solved AS (
        SELECT (a.solved_at AT TIME ZONE 'UTC')::date AS d, count(*)::int AS total
        FROM public.icpc_assignments AS a
        WHERE a.status = 'solved' AND a.solved_at IS NOT NULL
          AND a.user_id = v_scope
          AND (a.solved_at AT TIME ZONE 'UTC')::date BETWEEN p_from AND p_to
        GROUP BY 1
    ), played AS (
        SELECT (c.starts_at AT TIME ZONE 'UTC')::date AS d, count(*)::int AS total
        FROM public.icpc_contest_participants AS p
        JOIN public.icpc_contests AS c ON c.id = p.contest_id
        WHERE p.user_id = v_scope
          AND (c.starts_at AT TIME ZONE 'UTC')::date BETWEEN p_from AND p_to
        GROUP BY 1
    ), days AS (
        SELECT d FROM solved UNION SELECT d FROM played
    )
    SELECT days.d, COALESCE(solved.total, 0), COALESCE(played.total, 0)
    FROM days
    LEFT JOIN solved ON solved.d = days.d
    LEFT JOIN played ON played.d = days.d
    ORDER BY days.d;
END $$;

CREATE OR REPLACE FUNCTION public.icpc_contest_detail(p_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_manage BOOLEAN;
BEGIN
    PERFORM public.icpc_require_member(v_user);
    v_manage := public.icpc_can_manage(v_user);
    IF NOT EXISTS (
        SELECT 1 FROM public.icpc_contests AS c
        WHERE c.id = p_id AND (v_manage OR c.visibility = 'team')
    ) THEN
        RAISE EXCEPTION 'ICPC_NOT_FOUND: المسابقة مش موجودة';
    END IF;
    RETURN jsonb_build_object(
        'contest', (SELECT to_jsonb(c) FROM public.icpc_contests AS c WHERE c.id = p_id),
        'problems', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', cp.id, 'label', cp.label, 'points', cp.points,
                'problem_id', p.id, 'title', p.title, 'url', p.url, 'difficulty', p.difficulty, 'topics', p.topics
            ) ORDER BY cp.label), '[]'::jsonb)
            FROM public.icpc_contest_problems AS cp
            JOIN public.icpc_problems AS p ON p.id = cp.problem_id
            WHERE cp.contest_id = p_id
        ),
        'scoreboard', (
            SELECT COALESCE(jsonb_agg(item ORDER BY (item->>'score')::numeric DESC, (item->>'penalty')::int), '[]'::jsonb)
            FROM (
                SELECT jsonb_build_object(
                    'user_id', pt.user_id, 'member', COALESCE(m.full_name, 'عضو'), 'team_name', pt.team_name,
                    'solved', pt.solved, 'penalty', pt.penalty, 'rank', pt.rank,
                    'rating_delta', pt.rating_delta, 'score', pt.score
                ) AS item
                FROM public.icpc_contest_participants AS pt
                LEFT JOIN public.members AS m ON m.id = public.icpc_member_id(pt.user_id)
                WHERE pt.contest_id = p_id
            ) AS rows
        ),
        'can_manage', v_manage
    );
END $$;

CREATE OR REPLACE FUNCTION public.icpc_calendar(p_from DATE, p_to DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_manage BOOLEAN;
BEGIN
    PERFORM public.icpc_require_member(v_user);
    v_manage := public.icpc_can_manage(v_user);
    RETURN jsonb_build_object(
        'sessions', (
            SELECT COALESCE(jsonb_agg(to_jsonb(s) ORDER BY s.starts_at), '[]'::jsonb)
            FROM public.icpc_sessions AS s
            WHERE s.starts_at::date BETWEEN p_from AND p_to
        ),
        'contests', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', c.id, 'name', c.name, 'starts_at', c.starts_at,
                'duration_minutes', c.duration_minutes, 'kind', c.kind, 'platform', c.platform
            ) ORDER BY c.starts_at), '[]'::jsonb)
            FROM public.icpc_contests AS c
            WHERE c.starts_at::date BETWEEN p_from AND p_to
              AND (v_manage OR c.visibility = 'team')
        ),
        'deadlines', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'assignment_id', a.id, 'title', p.title, 'due_date', a.due_date, 'status', a.status
            ) ORDER BY a.due_date), '[]'::jsonb)
            FROM public.icpc_assignments AS a
            JOIN public.icpc_problems AS p ON p.id = a.problem_id
            WHERE a.due_date BETWEEN p_from AND p_to
              AND (v_manage OR a.user_id = v_user)
        ),
        'can_manage', v_manage
    );
END $$;

CREATE OR REPLACE FUNCTION public.icpc_notes(p_query TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
    v_user UUID := auth.uid();
    v_manage BOOLEAN;
    v_query TEXT := NULLIF(btrim(COALESCE(p_query, '')), '');
BEGIN
    PERFORM public.icpc_require_member(v_user);
    v_manage := public.icpc_can_manage(v_user);
    RETURN jsonb_build_object(
        'notes', (
            SELECT COALESCE(jsonb_agg(item ORDER BY item->>'updated_at' DESC), '[]'::jsonb)
            FROM (
                SELECT jsonb_build_object(
                    'id', n.id, 'title', n.title, 'category', n.category, 'tags', n.tags,
                    'content_md', n.content_md, 'links', n.links, 'status', n.status,
                    'updated_at', n.updated_at, 'created_at', n.created_at,
                    'author', COALESCE(m.full_name, 'عضو'), 'author_id', n.author_id
                ) AS item
                FROM public.icpc_notes AS n
                LEFT JOIN public.members AS m ON m.id = public.icpc_member_id(n.author_id)
                WHERE (v_manage OR n.status = 'published' OR n.author_id = v_user)
                  AND (v_query IS NULL OR n.title ILIKE '%' || v_query || '%'
                   OR n.content_md ILIKE '%' || v_query || '%'
                   OR EXISTS (SELECT 1 FROM unnest(n.tags) AS tag WHERE tag ILIKE '%' || v_query || '%'))
            ) AS rows
        ),
        'can_manage', v_manage
    );
END $$;

-- ---------------------------------------------------------------------------
-- 4) Telegram: chat-bound Web Projects lookup (service role only).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.telegram_member_projects(p_chat_id BIGINT, p_limit INTEGER DEFAULT 10)
RETURNS TABLE (name TEXT, status TEXT, priority TEXT, expected_delivery_date DATE)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.name, p.status, p.priority, p.expected_delivery_date
  FROM public.telegram_links AS l
  JOIN public.web_project_members AS m ON m.member_id = l.member_id
  JOIN public.web_projects AS p ON p.id = m.project_id
  WHERE l.chat_id = p_chat_id
    AND l.revoked_at IS NULL
    AND m.status = 'active'
    AND m.accepted_agreement_version = p.current_agreement_version
    AND m.agreement_accepted_at IS NOT NULL
  ORDER BY p.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 10), 20));
$$;
REVOKE ALL ON FUNCTION public.telegram_member_projects(BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_member_projects(BIGINT, INTEGER) TO service_role;
