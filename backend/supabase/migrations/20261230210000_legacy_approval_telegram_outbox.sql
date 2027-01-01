-- Queue a Telegram approval notice when a legacy task submission transitions
-- to approved. Delivery remains owned by the existing Telegram outbox worker.
-- This is additive and does not send a message directly from the browser.
BEGIN;

CREATE OR REPLACE FUNCTION public.telegram_notify_legacy_task_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_member bigint;
  v_old jsonb;
  v_new jsonb;
  v_name text;
  v_body text;
BEGIN
  IF NOT COALESCE((SELECT notify_tasks FROM public.telegram_settings WHERE id = 1), false) THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'UPDATE' OR NEW.tracking IS NULL OR jsonb_typeof(NEW.tracking) <> 'object' THEN
    RETURN NEW;
  END IF;

  FOR v_key, v_new IN SELECT key, value FROM jsonb_each(NEW.tracking) LOOP
    IF v_key !~ '^[1-9][0-9]{0,18}$' OR jsonb_typeof(v_new) <> 'object'
      OR v_new->>'status' <> 'approved' THEN
      CONTINUE;
    END IF;
    v_old := COALESCE(OLD.tracking->v_key, '{}'::jsonb);
    IF v_old->>'status' = 'approved' THEN CONTINUE; END IF;
    v_member := v_key::bigint;
    SELECT nullif(btrim(m.full_name), '') INTO v_name FROM public.members m WHERE m.id = v_member;
    v_body := format(E'<b>تم اعتماد التسليم</b>\nالمهمة: %s\nالعضو: %s', NEW.title, COALESCE(v_name, 'عضو #' || v_key));
    PERFORM public.telegram_enqueue_member(
      v_member,
      'task_approved',
      v_body,
      jsonb_build_object('task_id', NEW.id, 'member_id', v_member, 'status', 'approved'),
      format('legacy-task-approval:%s:%s', NEW.id, v_member)
    );
  END LOOP;
  RETURN NEW;
EXCEPTION WHEN others THEN
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.telegram_notify_legacy_task_approval() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.telegram_notify_legacy_task_approval() TO service_role;

DROP TRIGGER IF EXISTS trg_telegram_legacy_task_approval ON public.tasks;
CREATE TRIGGER trg_telegram_legacy_task_approval
AFTER UPDATE OF tracking ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.telegram_notify_legacy_task_approval();

COMMIT;
