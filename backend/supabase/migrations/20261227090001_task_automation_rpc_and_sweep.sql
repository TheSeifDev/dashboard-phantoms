-- ==========================================================
-- 20261227090001 — أتمتة المهام (الجزء 2): تطوير RPCs + فحص Deadline + تصعيد Strikes
-- يعتمد على 20261227090000. يُطبَّق بعده مباشرة في نفس نافذة النشر.
-- ==========================================================
BEGIN;

-- ----------------------------------------------------------
-- 1) submit_task_status — ختم submitted_at من السيرفر + تحديد الأول
--    (مبني حرفياً على آخر نسخة 20261120074850 مع إضافات الأتمتة فقط)
-- ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_task_status(
  p_task_id BIGINT,
  p_member_id BIGINT,
  p_device_token TEXT DEFAULT NULL,
  p_status TEXT DEFAULT 'under_review',
  p_note TEXT DEFAULT '',
  p_submission_url TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role TEXT := current_setting('role',TRUE);
  v_is_admin BOOLEAN := FALSE;
  v_tracking JSONB;
  v_assigned JSONB;
  v_team_id UUID;
  v_entry JSONB;
  v_old_status TEXT;
  v_note TEXT := COALESCE(p_note,'');
  v_url TEXT := COALESCE(p_submission_url,'');
  v_now TIMESTAMPTZ := now();
  v_is_submission BOOLEAN := (p_status = 'under_review');
  v_was_submitted BOOLEAN := FALSE;
  v_is_first BOOLEAN := FALSE;
  v_first_member BIGINT;
  v_task_title TEXT;
  v_has_deadline BOOLEAN;
  v_deadline_at TIMESTAMPTZ;
BEGIN
  IF p_task_id IS NULL OR p_task_id<=0 OR p_task_id>2147483647 THEN RAISE EXCEPTION 'INVALID_TASK_ID'; END IF;
  IF p_member_id IS NULL OR p_member_id<=0 OR p_member_id>2147483647 THEN RAISE EXCEPTION 'INVALID_MEMBER_ID'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('pending','in_progress','under_review','revision_requested') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF char_length(v_note)>2000 THEN RAISE EXCEPTION 'INVALID_NOTE'; END IF;
  IF v_url<>'' AND (char_length(v_url)>2048 OR v_url !~* '^https?://') THEN RAISE EXCEPTION 'INVALID_URL'; END IF;

  IF v_role='authenticated' THEN
    BEGIN
      SELECT public.is_admin() AND public.has_admin_permission('tasks') INTO v_is_admin;
    EXCEPTION WHEN undefined_function OR undefined_table THEN
      v_is_admin := TRUE;
    END;
  END IF;
  IF NOT COALESCE(v_is_admin,FALSE) THEN PERFORM public.assert_member_device(p_member_id,p_device_token); END IF;

  SELECT t.tracking,t.assigned_to,t.team_id,t.first_submitted_member_id,t.title,t.has_deadline,t.automation_deadline_at INTO v_tracking,v_assigned,v_team_id,v_first_member,v_task_title,v_has_deadline,v_deadline_at
  FROM public.tasks AS t WHERE t.id=p_task_id FOR UPDATE;
  IF v_tracking IS NULL AND NOT FOUND THEN RAISE EXCEPTION 'TASK_NOT_FOUND'; END IF;
  v_tracking := COALESCE(v_tracking,'{}'::JSONB);

  IF v_team_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.teams AS t WHERE t.id=v_team_id AND t.is_active) THEN
      RAISE EXCEPTION 'TEAM_NOT_FOUND_OR_DISABLED';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.team_memberships AS tm JOIN public.members AS m ON m.id=tm.member_id
      WHERE tm.team_id=v_team_id AND tm.member_id=p_member_id AND tm.status='active' AND m.work_status='active'
    ) THEN RAISE EXCEPTION 'TEAM_MEMBERSHIP_REQUIRED'; END IF;
    IF NOT COALESCE(v_is_admin,FALSE) AND NOT public.has_team_member_identity(v_team_id,p_member_id) THEN
      RAISE EXCEPTION 'TEAM_MEMBER_IDENTITY_REQUIRED';
    END IF;
    IF v_assigned IS DISTINCT FROM to_jsonb('ALL'::TEXT)
       AND NOT (jsonb_typeof(v_assigned)='array'
         AND (v_assigned ? p_member_id::TEXT OR v_assigned @> to_jsonb(p_member_id) OR v_assigned @> to_jsonb(p_member_id::TEXT))) THEN
      RAISE EXCEPTION 'NOT_ASSIGNED';
    END IF;
  ELSIF NOT COALESCE(v_is_admin,FALSE) THEN
    IF v_assigned=to_jsonb('ALL'::TEXT) THEN
      NULL;
    ELSIF jsonb_typeof(COALESCE(v_assigned,'[]'::JSONB))='array'
      AND (v_assigned ? p_member_id::TEXT OR v_assigned @> to_jsonb(p_member_id)) THEN
      NULL;
    ELSE RAISE EXCEPTION 'NOT_ASSIGNED'; END IF;
  END IF;

  v_entry := COALESCE(v_tracking -> p_member_id::TEXT,'{}'::JSONB);
  v_old_status := v_entry ->> 'status';
  v_was_submitted := (v_entry ? 'submitted_at') AND (v_entry ->> 'submitted_at') IS NOT NULL;
  IF p_status='approved' OR v_old_status='approved' THEN RAISE EXCEPTION 'ADMIN_APPROVAL_FORBIDDEN'; END IF;
  IF v_is_submission AND NOT v_was_submitted THEN
    -- أول تسليم لهذا العضو لهذه المهمة: ختم وقت السيرفر الآن
    IF v_first_member IS NULL THEN
      v_is_first := TRUE;
      UPDATE public.tasks SET first_submitted_member_id = p_member_id, first_submitted_at = v_now WHERE id = p_task_id;
    END IF;
    v_entry := v_entry || jsonb_build_object('submitted_at', v_now, 'is_first_submission', v_is_first);
  END IF;
  v_entry := v_entry || jsonb_build_object('status',p_status,'note',v_note,'submission_url',v_url,'updated_at',now());
  v_tracking := jsonb_set(v_tracking,ARRAY[p_member_id::TEXT],v_entry,TRUE);
  IF v_team_id IS NOT NULL THEN
    PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation',format('member_submit:%s:%s',p_task_id,p_member_id),TRUE);
  END IF;
  UPDATE public.tasks SET tracking=v_tracking WHERE id=p_task_id;
  IF v_team_id IS NOT NULL THEN PERFORM pg_catalog.set_config('phantoms.internal_team_task_operation','',TRUE); END IF;
  IF v_is_submission AND NOT v_was_submitted THEN
    PERFORM public.task_automation_notify(jsonb_build_object(
      'event_type', CASE WHEN v_is_first THEN 'first_submission' ELSE 'task_submitted' END,
      'task_id', p_task_id, 'task_title', v_task_title,
      'member_id', p_member_id, 'submitted_at', v_now,
      'deadline_at', v_deadline_at, 'is_first_submission', v_is_first,
      'deadline_miss_count', public.member_deadline_miss_count(p_member_id),
      'strike_level', (SELECT count(*)::INT FROM public.member_strikes s WHERE s.member_id = p_member_id)
    ));
  END IF;
  RETURN jsonb_build_object('task_id',p_task_id,'member_id',p_member_id,'status',p_status,'submitted_at',v_entry->>'submitted_at','is_first_submission',v_is_first);
END;
$$;

REVOKE ALL ON FUNCTION public.submit_task_status(BIGINT,BIGINT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC,authenticated;
GRANT EXECUTE ON FUNCTION public.submit_task_status(BIGINT,BIGINT,TEXT,TEXT,TEXT,TEXT) TO anon,authenticated;


-- ----------------------------------------------------------
-- 2) approve_task_submission — بونص الأول يُدفع عند الاعتماد فقط
--    (مبني حرفياً على آخر نسخة 20261114163857 مع إضافة بونص الأول)
-- ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_task_submission(
  p_task_id BIGINT,
  p_member_id BIGINT,
  p_bonus INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tracking JSONB;
  v_entry JSONB;
  v_old_rank INT;
  v_new_rank INT;
  v_rank_awarded INT;
  v_task_bonus INT := 0;
  v_bonus INT := 0;
  v_title TEXT;
  v_member_name TEXT;
  v_note_id BIGINT;
  v_total BIGINT := 0;
  v_is_first BOOLEAN := false;
  v_first_bonus INT := 0;
  v_base_bonus INT := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_admin_permission('tasks') THEN
    RAISE EXCEPTION 'TASKS_PERMISSION_REQUIRED: يلزم امتلاك صلاحية المهام لاعتماد التسليم.';
  END IF;
  IF p_task_id IS NULL OR p_task_id <= 0 OR p_member_id IS NULL OR p_member_id <= 0 THEN
    RAISE EXCEPTION 'INVALID_ID: معرّفات المهمة أو العضو غير صالحة.';
  END IF;
  IF p_bonus IS NULL OR p_bonus < 0 OR p_bonus > 50 THEN
    RAISE EXCEPTION 'INVALID_BONUS: قيمة المكافأة خارج الحد المسموح (0-50).';
  END IF;

  SELECT t.tracking, t.title, COALESCE(t.bonus_points, 0)
    INTO v_tracking, v_title, v_task_bonus
  FROM public.tasks AS t
  WHERE t.id = p_task_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'TASK_NOT_FOUND: المهمة غير موجودة.';
  END IF;

  v_tracking := COALESCE(v_tracking, '{}'::jsonb);
  v_entry := v_tracking -> p_member_id::text;
  IF v_entry IS NULL THEN
    RAISE EXCEPTION 'NOT_ASSIGNED: العضو غير مكلف بهذه المهمة.';
  END IF;
  IF v_entry ->> 'status' = 'approved' THEN
    RAISE EXCEPTION 'ALREADY_APPROVED: هذا التسليم معتمد بالفعل.';
  END IF;

  v_base_bonus := GREATEST(p_bonus, v_task_bonus);
  -- بونص "الأول": يُدفع فقط عند الاعتماد، وفقط لمن سلّم أولاً (بوقت submitted_at)
  v_is_first := COALESCE((v_entry ->> 'is_first_submission')::boolean, false)
                OR EXISTS (SELECT 1 FROM public.tasks t2 WHERE t2.id = p_task_id AND t2.first_submitted_member_id = p_member_id);
  IF v_is_first THEN
    SELECT COALESCE(c.first_submission_bonus, 10) INTO v_first_bonus FROM public.task_automation_config c WHERE c.id = 1;
    v_first_bonus := LEAST(50, GREATEST(0, COALESCE(v_first_bonus, 0)));
  END IF;
  v_bonus := LEAST(50, v_base_bonus + v_first_bonus);
  SELECT COALESCE(m.completion_rank, 0), m.full_name
    INTO v_old_rank, v_member_name
  FROM public.members AS m
  WHERE m.id = p_member_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'MEMBER_NOT_FOUND: العضو غير موجود في قاعدة البيانات.';
  END IF;

  v_new_rank := LEAST(100, v_old_rank + 5 + v_bonus);
  v_rank_awarded := v_new_rank - v_old_rank;
  UPDATE public.members SET completion_rank = v_new_rank WHERE id = p_member_id;

  IF v_bonus > 0 THEN
    INSERT INTO public.notes (text, author, author_role, date, target_member_id, target_name, source_task_id, source_member_id)
    VALUES (
      format('[B:+%s] مكافأة إنجاز مهمة: %s%s', v_bonus, pg_catalog.regexp_replace(v_title, '\[B:[+-]?[0-9]{1,9}\]', '', 'gi'), CASE WHEN v_is_first THEN ' (الأول في التسليم)' ELSE '' END),
      'اعتماد المهام', 'admin', to_char(timezone('Africa/Cairo', now()), 'YYYY-MM-DD'),
      p_member_id, v_member_name, p_task_id, p_member_id
    )
    RETURNING id INTO v_note_id;
  END IF;

  v_entry := v_entry || jsonb_build_object(
    'status', 'approved',
    'updated_at', now(),
    'bonus_awarded', v_bonus,
    'first_submission_bonus', v_first_bonus,
    'is_first_submission', v_is_first,
    'rank_awarded', v_rank_awarded,
    'bonus_note_id', v_note_id,
    'approval_reversal_reason', NULL,
    'approval_reversed_at', NULL,
    'approval_reversed_by', NULL
  );
  v_tracking := jsonb_set(v_tracking, ARRAY[p_member_id::text], v_entry, true);
  UPDATE public.tasks SET tracking = v_tracking WHERE id = p_task_id;

  SELECT COALESCE(SUM(((pg_catalog.regexp_match(n.text, '\[B:([+-]?[0-9]{1,9})\]'))[1])::BIGINT), 0)
    INTO v_total
  FROM public.notes AS n
  WHERE n.target_member_id = p_member_id;

  RETURN jsonb_build_object(
    'task_id', p_task_id, 'member_id', p_member_id, 'status', 'approved',
    'completion_rank', v_new_rank, 'bonus_awarded', v_bonus,
    'first_submission_bonus', v_first_bonus, 'is_first_submission', v_is_first,
    'rank_awarded', v_rank_awarded, 'bonus_note_id', v_note_id, 'total_bonus', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.approve_task_submission(BIGINT, BIGINT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_task_submission(BIGINT, BIGINT, INT) TO authenticated;

-- ----------------------------------------------------------
-- 3) فحص تجاوز الـ deadline — ماينص مرة واحدة لكل (مهمة، عضو) + تصعيد strikes
-- ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.task_automation_sweep_deadlines(p_limit INTEGER DEFAULT 500)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_cfg RECORD;
  v_row RECORD;
  v_processed INTEGER := 0;
  v_miss_count INTEGER;
  v_strike_count INTEGER;
  v_threshold INTEGER;
  v_new_strike INTEGER;
  v_reason TEXT;
BEGIN
  SELECT * INTO v_cfg FROM public.task_automation_config WHERE id = 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('processed', 0, 'reason', 'config_missing'); END IF;

  FOR v_row IN
    SELECT t.id AS task_id, t.title, t.tracking,
           COALESCE(t.automation_deadline_at, public.task_deadline_at(t.deadline_date)) AS deadline_at,
           m.id AS member_id, m.full_name, m.completion_rank
    FROM public.tasks AS t
    CROSS JOIN LATERAL (
      SELECT DISTINCT (k.key)::BIGINT AS mid
      FROM jsonb_object_keys(COALESCE(t.tracking, '{}'::jsonb)) AS k(key)
      WHERE k.key ~ '^[0-9]{1,18}$'
    ) AS assigned
    JOIN public.members AS m ON m.id = assigned.mid
    WHERE t.has_deadline
      AND COALESCE(t.automation_deadline_at, public.task_deadline_at(t.deadline_date)) IS NOT NULL
      AND COALESCE(t.automation_deadline_at, public.task_deadline_at(t.deadline_date)) < now()
      AND COALESCE(m.work_status, 'active') = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM public.task_automation_events e
        WHERE e.task_id = t.id AND e.member_id = m.id AND e.event_type = 'deadline_missed'
      )
      AND COALESCE(t.tracking -> m.id::text ->> 'status', 'pending')
          NOT IN ('approved', 'under_review')
    ORDER BY deadline_at ASC, t.id ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 500), 5000))
  LOOP
    -- قفل العضو لمنع سباق العدّاد عند تشغيلين متزامنين
    PERFORM pg_catalog.pg_advisory_xact_lock(v_row.member_id);

    INSERT INTO public.task_automation_events (task_id, member_id, event_type, points_delta, detail)
    VALUES (v_row.task_id, v_row.member_id, 'deadline_missed', -v_cfg.deadline_miss_minus,
            jsonb_build_object('task_title', v_row.title, 'deadline_at', v_row.deadline_at))
    ON CONFLICT (task_id, member_id) WHERE event_type = 'deadline_missed' DO NOTHING;
    IF NOT FOUND THEN CONTINUE; END IF;

    UPDATE public.members
    SET completion_rank = GREATEST(0, COALESCE(completion_rank, 0) - v_cfg.deadline_miss_minus)
    WHERE id = v_row.member_id;

    INSERT INTO public.notes (text, author, author_role, date, target_member_id, target_name, source_task_id, source_member_id)
    VALUES (
      format('[B:-%s] تجاوز مهلة مهمة: %s', v_cfg.deadline_miss_minus, v_row.title),
      'أتمتة المهام', 'system', to_char(timezone('Africa/Cairo', now()), 'YYYY-MM-DD'),
      v_row.member_id, v_row.full_name, v_row.task_id, v_row.member_id
    );

    v_processed := v_processed + 1;
    v_miss_count := public.member_deadline_miss_count(v_row.member_id);
    SELECT count(*)::INTEGER INTO v_strike_count
      FROM public.member_strikes s WHERE s.member_id = v_row.member_id;

    -- التصعيد: 3 تفويتات ← strike1 | +2 ← strike2 | +1 ← strike3 (جاهز للطرد اليدوي)
    v_threshold := CASE v_strike_count
      WHEN 0 THEN v_cfg.misses_for_strike_1
      WHEN 1 THEN v_cfg.misses_for_strike_1 + v_cfg.extra_misses_for_strike_2
      WHEN 2 THEN v_cfg.misses_for_strike_1 + v_cfg.extra_misses_for_strike_2 + v_cfg.extra_misses_for_strike_3
      ELSE NULL END;

    IF v_threshold IS NOT NULL AND v_miss_count >= v_threshold THEN
      v_new_strike := v_strike_count + 1;
      v_reason := format(
        'أتمتة المهام: %s مرات تجاوز للمهلة النهائية (آخرها مهمة «%s»).',
        v_miss_count, v_row.title);

      BEGIN
        PERFORM public.admin_issue_strike(
          p_member_id := v_row.member_id,
          p_title := format('تحذير %s — تجاوز مهلة مهام متكرر', v_new_strike),
          p_feedback := v_reason,
          p_author := 'أتمتة المهام');
      EXCEPTION WHEN OTHERS THEN
        -- تجاوز الحد الأقصى أو عضو غير نشط: لا تُفشل باقي الفحص
        v_new_strike := NULL;
      END;

      IF v_new_strike IS NOT NULL THEN
        INSERT INTO public.task_automation_events (task_id, member_id, event_type, points_delta, detail)
        VALUES (v_row.task_id, v_row.member_id, 'strike_issued', 0,
                jsonb_build_object('strike_level', v_new_strike, 'miss_count', v_miss_count));

        IF v_new_strike >= 3 THEN
          INSERT INTO public.task_automation_events (task_id, member_id, event_type, points_delta, detail)
          VALUES (v_row.task_id, v_row.member_id, 'ready_for_removal', 0,
                  jsonb_build_object('miss_count', v_miss_count,
                    'note', 'جاهز للطرد اليدوي من المالك — لن يتم أي حذف تلقائي'));
          PERFORM public.task_automation_notify(jsonb_build_object(
            'event_type', 'ready_for_removal', 'task_id', v_row.task_id,
            'task_title', v_row.title, 'member_id', v_row.member_id,
            'member_name', v_row.full_name, 'deadline_miss_count', v_miss_count,
            'strike_level', 3));
        ELSE
          PERFORM public.task_automation_notify(jsonb_build_object(
            'event_type', 'strike_issued', 'task_id', v_row.task_id,
            'task_title', v_row.title, 'member_id', v_row.member_id,
            'member_name', v_row.full_name, 'deadline_miss_count', v_miss_count,
            'strike_level', v_new_strike));
        END IF;
      END IF;
    ELSE
      PERFORM public.task_automation_notify(jsonb_build_object(
        'event_type', 'deadline_missed', 'task_id', v_row.task_id,
        'task_title', v_row.title, 'member_id', v_row.member_id,
        'member_name', v_row.full_name, 'deadline_at', v_row.deadline_at,
        'deadline_miss_count', v_miss_count, 'strike_level', v_strike_count));
    END IF;
  END LOOP;

  RETURN jsonb_build_object('processed', v_processed, 'checked_at', now());
END;
$$;
REVOKE ALL ON FUNCTION public.task_automation_sweep_deadlines(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.task_automation_sweep_deadlines(INTEGER) TO service_role;

-- ----------------------------------------------------------
-- 4) ملخص حالة العضو (للواجهة/المالك): تفويتات + strikes + جاهزية الطرد اليدوي
-- ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_automation_status(p_member_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_misses INTEGER;
  v_strikes INTEGER;
BEGIN
  IF NOT (public.is_owner() OR public.has_admin_permission('ranking')) THEN
    RAISE EXCEPTION 'UNAUTHORIZED';
  END IF;
  v_misses := public.member_deadline_miss_count(p_member_id);
  SELECT count(*)::INTEGER INTO v_strikes FROM public.member_strikes s WHERE s.member_id = p_member_id;
  RETURN jsonb_build_object(
    'member_id', p_member_id,
    'deadline_miss_count', v_misses,
    'strike_level', v_strikes,
    'ready_for_manual_removal', v_strikes >= 3,
    'deadline_extension_days', CASE WHEN v_strikes >= 2 THEN
      COALESCE((SELECT strike_2_deadline_extension_days FROM public.task_automation_config WHERE id = 1), 1)
      ELSE 0 END
  );
END;
$$;
REVOKE ALL ON FUNCTION public.member_automation_status(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_automation_status(BIGINT) TO authenticated;

-- ----------------------------------------------------------
-- 5) جدولة الفحص كل 15 دقيقة عبر pg_cron (عند توفره؛ وإلا يُستدعى يدوياً)
-- ----------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('phantoms-task-deadline-sweep', '*/15 * * * *',
      $cron$SELECT public.task_automation_sweep_deadlines(500);$cron$);
  END IF;
END $$;

COMMIT;
