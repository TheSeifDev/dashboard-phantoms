-- الحضور بالرقم الأكاديمي: حالات (حاضر/متأخر/غائب/بعذر) + مزامنة أوفلاين idempotent.
--
-- تصميم:
--   • meeting_attendance بتضيف status (present/late/absent/excused)، source (online/offline)،
--     client_ref (معرّف فريد لكل عملية من المتصفح لمنع التكرار وقت المزامنة).
--   • meeting_attendance_receipts بتخزن رد كل عملية بمفتاح client_ref (idempotency key)
--     فلو نفس العملية اتبعتت تاني (retry) بيرجع نفس الرد بدون تكرار أو تغيير.
--   • admin_resolve_attendance: بيحوّل الرقم الأكاديمي لعضو بدون تسجيل (للعرض والتأكيد).
--   • admin_record_attendance: تسجيل مؤكد بعد موافقة المنظم + منع التكرار + كشف التعارض.
--   • member_attendance_card: بيانات كود حضور العضو (رقم أكاديمي + فرقه).
--
-- كل الدوال SECURITY DEFINER ومقفولة، والتحقق من صلاحية المنظم server-side دايماً.
-- forward-only: إضافات فقط، مفيش حذف أو إعادة كتابة بيانات.
BEGIN;

ALTER TABLE public.meeting_attendance ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'present';
ALTER TABLE public.meeting_attendance ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'online';
ALTER TABLE public.meeting_attendance ADD COLUMN IF NOT EXISTS client_ref UUID;

ALTER TABLE public.meeting_attendance DROP CONSTRAINT IF EXISTS meeting_attendance_method_check;
ALTER TABLE public.meeting_attendance ADD CONSTRAINT meeting_attendance_method_check
  CHECK (method IN ('scan', 'manual', 'offline_scan', 'offline_manual'));
ALTER TABLE public.meeting_attendance DROP CONSTRAINT IF EXISTS meeting_attendance_status_check;
ALTER TABLE public.meeting_attendance ADD CONSTRAINT meeting_attendance_status_check
  CHECK (status IN ('present', 'late', 'absent', 'excused'));
ALTER TABLE public.meeting_attendance DROP CONSTRAINT IF EXISTS meeting_attendance_source_check;
ALTER TABLE public.meeting_attendance ADD CONSTRAINT meeting_attendance_source_check
  CHECK (source IN ('online', 'offline'));
CREATE UNIQUE INDEX IF NOT EXISTS meeting_attendance_client_ref_key
  ON public.meeting_attendance (client_ref) WHERE client_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.meeting_attendance_receipts (
  client_ref UUID PRIMARY KEY,
  actor_id UUID NOT NULL,
  meeting_id BIGINT NOT NULL,
  member_id BIGINT NOT NULL,
  request JSONB NOT NULL,
  response JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.meeting_attendance_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.meeting_attendance_receipts FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.meeting_attendance_normalize_code(p_code TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;
REVOKE ALL ON FUNCTION public.meeting_attendance_normalize_code(TEXT) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.meeting_attendance_counts_as_present(p_status TEXT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT COALESCE(p_status, 'present') IN ('present', 'late')
$$;
REVOKE ALL ON FUNCTION public.meeting_attendance_counts_as_present(TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- بيانات العضو اللازمة لكارت الحضور (اسم، رقم أكاديمي، GitHub، الفرق، حالة الحضور في الاجتماع).
CREATE OR REPLACE FUNCTION public.meeting_attendance_member_json(p_member_id BIGINT, p_meeting_id BIGINT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member RECORD;
  v_teams JSONB;
  v_attendance JSONB;
  v_expected BOOLEAN := NULL;
  v_audience JSONB;
  v_handle TEXT;
BEGIN
  SELECT m.id, m.full_name, m.academic_number, m.work_status, m.custom_fields
    INTO v_member FROM public.members AS m WHERE m.id = p_member_id;
  IF v_member.id IS NULL THEN
    RETURN NULL;
  END IF;
  v_handle := NULLIF(btrim(COALESCE(v_member.custom_fields ->> 'github', v_member.custom_fields ->> 'github_username', v_member.custom_fields ->> 'github_handle', '')), '');
  IF v_handle IS NOT NULL AND v_handle !~ '^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$' THEN
    v_handle := NULL;
  END IF;
  SELECT COALESCE(jsonb_agg(t.name ORDER BY t.name) FILTER (WHERE t.name IS NOT NULL), '[]'::JSONB)
    INTO v_teams
  FROM public.team_memberships AS tm
  JOIN public.teams AS t ON t.id = tm.team_id
  WHERE tm.member_id = p_member_id AND tm.status = 'active' AND t.is_active IS TRUE;
  IF p_meeting_id IS NOT NULL THEN
    SELECT jsonb_build_object('status', a.status, 'method', a.method, 'source', a.source, 'marked_at', a.marked_at)
      INTO v_attendance
    FROM public.meeting_attendance AS a
    WHERE a.meeting_id = p_meeting_id AND a.member_id = p_member_id;
    SELECT audience INTO v_audience FROM public.meetings WHERE id = p_meeting_id;
    IF v_audience IS NOT NULL THEN
      v_expected := p_member_id IN (SELECT member_id FROM public.meeting_audience_members(v_audience));
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'full_name', v_member.full_name,
    'academic_number', v_member.academic_number,
    'normalized_academic_id', public.meeting_attendance_normalize_code(v_member.academic_number),
    'github', v_handle,
    'teams', v_teams,
    'work_status', v_member.work_status,
    'expected', v_expected,
    'attendance', v_attendance
  );
END;
$$;
REVOKE ALL ON FUNCTION public.meeting_attendance_member_json(BIGINT, BIGINT) FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Resolve (بدون تسجيل) — للكاميرا والإدخال اليدوي قبل التأكيد
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_resolve_attendance(p_meeting_id BIGINT, p_code TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_code TEXT := public.meeting_attendance_normalize_code(p_code);
  v_meeting RECORD;
  v_member_id BIGINT;
BEGIN
  IF NOT public.has_admin_permission('members') THEN
    RAISE EXCEPTION 'ADMIN_SCOPE_REQUIRED: تسجيل الحضور متاح للإدارة فقط.';
  END IF;
  SELECT id, status INTO v_meeting FROM public.meetings WHERE id = p_meeting_id;
  IF v_meeting.id IS NULL THEN
    RETURN jsonb_build_object('status', 'meeting_not_found');
  END IF;
  IF v_code = '' OR v_code !~ '^[A-Z0-9]{2,32}$' THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;
  SELECT m.id INTO v_member_id
  FROM public.members AS m
  WHERE public.meeting_attendance_normalize_code(m.academic_number) = v_code
    AND m.work_status = 'active'
  ORDER BY m.id
  LIMIT 1;
  IF v_member_id IS NULL THEN
    RETURN jsonb_build_object('status', 'not_found', 'code', v_code);
  END IF;
  RETURN jsonb_build_object(
    'status', CASE WHEN v_meeting.status = 'cancelled' THEN 'cancelled' ELSE 'ok' END,
    'meeting', jsonb_build_object('id', v_meeting.id, 'status', v_meeting.status),
    'member', public.meeting_attendance_member_json(v_member_id, p_meeting_id)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.admin_resolve_attendance(BIGINT, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_resolve_attendance(BIGINT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- Record (بعد التأكيد) — idempotent + منع التكرار + كشف التعارض
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_record_attendance(
  p_meeting_id BIGINT,
  p_member_id BIGINT,
  p_status TEXT,
  p_method TEXT DEFAULT 'manual',
  p_client_ref UUID DEFAULT NULL,
  p_marked_at TIMESTAMPTZ DEFAULT NULL,
  p_code TEXT DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_status TEXT := lower(btrim(COALESCE(p_status, 'present')));
  v_method TEXT := lower(btrim(COALESCE(p_method, 'manual')));
  v_source TEXT;
  v_marked_at TIMESTAMPTZ;
  v_meeting RECORD;
  v_member RECORD;
  v_request JSONB;
  v_receipt public.meeting_attendance_receipts%ROWTYPE;
  v_existing public.meeting_attendance%ROWTYPE;
  v_updated INTEGER := 0;
  v_result TEXT;
  v_response JSONB;
BEGIN
  IF NOT public.has_admin_permission('members') THEN
    RAISE EXCEPTION 'ADMIN_SCOPE_REQUIRED: تسجيل الحضور متاح للإدارة فقط.';
  END IF;
  IF v_status NOT IN ('present', 'late', 'absent', 'excused') THEN
    RAISE EXCEPTION 'INVALID_STATUS: حالة الحضور غير معروفة.';
  END IF;
  IF v_method NOT IN ('scan', 'manual', 'offline_scan', 'offline_manual') THEN
    RAISE EXCEPTION 'INVALID_METHOD: طريقة التسجيل غير معروفة.';
  END IF;
  v_source := CASE WHEN v_method LIKE 'offline%' THEN 'offline' ELSE 'online' END;

  SELECT id, status, starts_at, audience INTO v_meeting FROM public.meetings WHERE id = p_meeting_id;
  IF v_meeting.id IS NULL THEN
    RAISE EXCEPTION 'MEETING_NOT_FOUND: الاجتماع غير موجود.';
  END IF;
  IF v_meeting.status = 'cancelled' THEN
    RAISE EXCEPTION 'MEETING_CANCELLED: الاجتماع ملغي.';
  END IF;
  SELECT m.id, m.full_name, m.academic_number INTO v_member
  FROM public.members AS m
  WHERE m.id = p_member_id AND m.work_status = 'active';
  IF v_member.id IS NULL THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: العضو غير موجود أو غير نشط.';
  END IF;
  IF p_code IS NOT NULL AND btrim(p_code) <> ''
     AND public.meeting_attendance_normalize_code(p_code) <> public.meeting_attendance_normalize_code(v_member.academic_number) THEN
    RAISE EXCEPTION 'CODE_MISMATCH: الرقم الأكاديمي لا يطابق العضو.';
  END IF;

  -- وقت التسجيل: الأصل من المتصفح لو منطقي، وإلا الوقت الحالي (بدون تواريخ مستقبلية).
  v_marked_at := CASE
    WHEN p_marked_at IS NOT NULL AND p_marked_at <= now() + interval '5 minutes'
      THEN p_marked_at
    ELSE now()
  END;
  v_request := jsonb_build_object('meeting', p_meeting_id, 'member', p_member_id, 'status', v_status,
    'method', v_method, 'marked_at', v_marked_at);

  -- Idempotency: نفس العملية (نفس client_ref) بترجع نفس الرد بدون أي كتابة إضافية.
  IF p_client_ref IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_client_ref::text, 0));
    SELECT * INTO v_receipt FROM public.meeting_attendance_receipts WHERE client_ref = p_client_ref;
    IF FOUND THEN
      IF v_receipt.actor_id = auth.uid() AND v_receipt.request = v_request THEN
        RETURN v_receipt.response;
      END IF;
      RETURN jsonb_build_object('status', 'conflict', 'reason', 'idempotency_conflict',
        'attendance', jsonb_build_object('status', v_receipt.response ->> 'recorded_status', 'marked_at', v_receipt.request ->> 'marked_at'));
    END IF;
  END IF;

  INSERT INTO public.meeting_attendance (meeting_id, member_id, method, status, source, client_ref, marked_by, marked_at)
  VALUES (p_meeting_id, p_member_id, v_method, v_status, v_source, p_client_ref, auth.uid(), v_marked_at)
  ON CONFLICT (meeting_id, member_id) DO UPDATE
    SET status = EXCLUDED.status,
        method = EXCLUDED.method,
        source = EXCLUDED.source,
        client_ref = COALESCE(EXCLUDED.client_ref, public.meeting_attendance.client_ref),
        marked_by = EXCLUDED.marked_by,
        marked_at = EXCLUDED.marked_at
  WHERE public.meeting_attendance.status IS DISTINCT FROM EXCLUDED.status
  RETURNING 1 INTO v_updated;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  IF v_updated > 0 THEN
    v_result := 'recorded';
  ELSE
    SELECT * INTO v_existing FROM public.meeting_attendance
     WHERE meeting_id = p_meeting_id AND member_id = p_member_id;
    IF v_existing.status = v_status THEN
      v_result := 'duplicate';
    ELSE
      v_result := 'conflict';
    END IF;
  END IF;

  IF v_result = 'conflict' THEN
    v_response := jsonb_build_object('status', 'conflict', 'reason', 'existing_record',
      'attendance', jsonb_build_object('status', v_existing.status, 'method', v_existing.method,
        'source', v_existing.source, 'marked_at', v_existing.marked_at),
      'member', jsonb_build_object('member_id', v_member.id, 'full_name', v_member.full_name,
        'academic_number', v_member.academic_number));
  ELSE
    v_response := jsonb_build_object('status', v_result, 'recorded_status', v_status, 'member_id', p_member_id,
      'verified', TRUE, 'marked_at', v_marked_at, 'source', v_source,
      'member', jsonb_build_object('member_id', v_member.id, 'full_name', v_member.full_name,
        'academic_number', v_member.academic_number));
  END IF;
  IF p_client_ref IS NOT NULL THEN
    INSERT INTO public.meeting_attendance_receipts (client_ref, actor_id, meeting_id, member_id, request, response)
    VALUES (p_client_ref, auth.uid(), p_meeting_id, p_member_id, v_request, v_response)
    ON CONFLICT (client_ref) DO NOTHING;
  END IF;
  RETURN v_response;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_record_attendance(BIGINT, BIGINT, TEXT, TEXT, UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.admin_record_attendance(BIGINT, BIGINT, TEXT, TEXT, UUID, TIMESTAMPTZ, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- Roster: إضافة status / github / teams واعتبار حاضر/متأخر = حضور
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_meeting_roster(p_meeting_id BIGINT)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_meeting JSONB;
  v_members JSONB;
  v_expected INTEGER;
  v_present INTEGER;
BEGIN
  IF NOT public.has_admin_permission('members') THEN
    RAISE EXCEPTION 'ADMIN_SCOPE_REQUIRED: سجل الحضور متاح للإدارة فقط.';
  END IF;
  SELECT jsonb_build_object(
           'id', m.id, 'title', m.title, 'mode', m.mode, 'starts_at', m.starts_at,
           'duration_minutes', m.duration_minutes, 'location', m.location,
           'online_url', m.online_url, 'audience', m.audience, 'status', m.status
         )
    INTO v_meeting
  FROM public.meetings AS m
  WHERE m.id = p_meeting_id;
  IF v_meeting IS NULL THEN
    RAISE EXCEPTION 'MEETING_NOT_FOUND: الاجتماع غير موجود.';
  END IF;
  SELECT COALESCE(jsonb_agg(entry ORDER BY (entry ->> 'present')::BOOLEAN DESC, entry ->> 'full_name'), '[]'::JSONB)
    INTO v_members
  FROM (
    SELECT (
      public.meeting_attendance_member_json(m.id, p_meeting_id)
      || jsonb_build_object('present', a.member_id IS NOT NULL AND public.meeting_attendance_counts_as_present(a.status),
                            'method', a.method, 'marked_at', a.marked_at, 'status', a.status)
    ) AS entry
    FROM public.members AS m
    LEFT JOIN public.meeting_attendance AS a
      ON a.meeting_id = p_meeting_id AND a.member_id = m.id
    WHERE m.work_status = 'active'
      AND (a.member_id IS NOT NULL OR m.id IN (SELECT member_id FROM public.meeting_audience_members((v_meeting -> 'audience'))))
  ) AS rows;
  SELECT count(*) INTO v_expected FROM public.meeting_audience_members((v_meeting -> 'audience'));
  SELECT count(*) INTO v_present FROM public.meeting_attendance
   WHERE meeting_id = p_meeting_id AND public.meeting_attendance_counts_as_present(status);
  RETURN jsonb_build_object('meeting', v_meeting, 'members', v_members, 'expected', v_expected, 'present', v_present);
END;
$$;

-- ---------------------------------------------------------------------------
-- العضو: كارت الحضور الثابت (رقم أكاديمي + فرقه) وسجل الحضور بالحالة
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_attendance_card()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member_id BIGINT := public.web_current_member_id();
BEGIN
  IF v_member_id IS NULL THEN
    RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED: كود الحضور متاح لأعضاء الفريق فقط.';
  END IF;
  RETURN public.meeting_attendance_member_json(v_member_id, NULL);
END;
$$;
REVOKE ALL ON FUNCTION public.member_attendance_card() FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.member_attendance_card() TO authenticated;

CREATE OR REPLACE FUNCTION public.member_meetings()
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_member_id BIGINT := public.web_current_member_id();
  v_member RECORD;
  v_upcoming JSONB;
  v_history JSONB;
  v_stats JSONB;
BEGIN
  IF v_member_id IS NULL THEN
    RAISE EXCEPTION 'MEMBER_SCOPE_REQUIRED: سجل الاجتماعات متاح لأعضاء الفريق فقط.';
  END IF;
  SELECT m.id, m.full_name, m.academic_number INTO v_member FROM public.members AS m WHERE m.id = v_member_id;
  SELECT COALESCE(jsonb_agg(entry ORDER BY entry ->> 'starts_at'), '[]'::JSONB)
    INTO v_upcoming
  FROM (
    SELECT jsonb_build_object(
             'id', mt.id, 'title', mt.title, 'description', mt.description,
             'mode', mt.mode, 'starts_at', mt.starts_at, 'duration_minutes', mt.duration_minutes,
             'location', mt.location, 'online_url', mt.online_url, 'status', mt.status,
             'present', a.member_id IS NOT NULL AND public.meeting_attendance_counts_as_present(a.status),
             'attendance_status', a.status
           ) AS entry
    FROM public.meetings AS mt
    LEFT JOIN public.meeting_attendance AS a ON a.meeting_id = mt.id AND a.member_id = v_member_id
    WHERE mt.status = 'scheduled'
      AND mt.starts_at + make_interval(mins => mt.duration_minutes) >= now()
      AND v_member_id IN (SELECT member_id FROM public.meeting_audience_members(mt.audience))
    ORDER BY mt.starts_at
    LIMIT 20
  ) AS rows;
  SELECT COALESCE(jsonb_agg(entry ORDER BY entry ->> 'starts_at' DESC), '[]'::JSONB)
    INTO v_history
  FROM (
    SELECT jsonb_build_object(
             'id', mt.id, 'title', mt.title, 'mode', mt.mode, 'starts_at', mt.starts_at,
             'present', a.member_id IS NOT NULL AND public.meeting_attendance_counts_as_present(a.status),
             'attendance_status', a.status, 'marked_at', a.marked_at
           ) AS entry
    FROM public.meetings AS mt
    LEFT JOIN public.meeting_attendance AS a ON a.meeting_id = mt.id AND a.member_id = v_member_id
    WHERE mt.starts_at < now()
      AND v_member_id IN (SELECT member_id FROM public.meeting_audience_members(mt.audience))
    ORDER BY mt.starts_at DESC
    LIMIT 40
  ) AS rows;
  SELECT jsonb_build_object(
           'total', count(*)::INTEGER,
           'attended', count(*) FILTER (WHERE a.member_id IS NOT NULL AND public.meeting_attendance_counts_as_present(a.status))::INTEGER,
           'online', count(*) FILTER (WHERE mt.mode = 'online' AND a.member_id IS NOT NULL AND public.meeting_attendance_counts_as_present(a.status))::INTEGER,
           'offline', count(*) FILTER (WHERE mt.mode = 'offline' AND a.member_id IS NOT NULL AND public.meeting_attendance_counts_as_present(a.status))::INTEGER
         )
    INTO v_stats
  FROM public.meetings AS mt
  LEFT JOIN public.meeting_attendance AS a ON a.meeting_id = mt.id AND a.member_id = v_member_id
  WHERE mt.starts_at < now()
    AND v_member_id IN (SELECT member_id FROM public.meeting_audience_members(mt.audience));
  RETURN jsonb_build_object(
    'member', jsonb_build_object(
      'member_id', v_member.id,
      'full_name', v_member.full_name,
      'academic_number', v_member.academic_number,
      'normalized_academic_id', public.meeting_attendance_normalize_code(v_member.academic_number)
    ),
    'upcoming', v_upcoming,
    'history', v_history,
    'stats', v_stats
  );
END;
$$;
COMMIT;
