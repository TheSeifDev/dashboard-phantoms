import { sendPushNotification } from '../../lib/api/push';
import { formatDeadline } from '../../lib/dateUtils';
import { supabase } from '../../lib/supabase/client';

export type TaskNotificationResult = {
  telegramQueued: number;
  telegramBotEnabled: boolean;
  pushSent: number;
  pushFailed: number;
  pushError: string | null;
};

function buildPushBody(description: string | null | undefined, deadlineDate: string | null | undefined): string {
  const parts: string[] = [];
  if (deadlineDate) {
    parts.push(`الموعد: ${formatDeadline(deadlineDate)}`);
  }
  if (description && description.trim()) {
    parts.push(description.trim());
  }
  if (parts.length === 0) {
    return 'تم إسناد مهمة ليك على بوابة PHANTOMS.';
  }
  return parts.join(' — ').slice(0, 220);
}

/** يرسل إشعار التطبيق (Push) فقط لقائمة من الأعضاء (بحد أقصى 50 عضو في الطلب). */
export async function sendTaskPushNotification(input: {
  title: string;
  description?: string | null;
  deadlineDate?: string | null;
  memberIds: number[];
  teamId?: string | null;
  prefix?: string;
}): Promise<{ sent: number; failed: number; error: string | null }> {
  const uniqueIds = [...new Set(input.memberIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (uniqueIds.length === 0) {
    return { sent: 0, failed: 0, error: null };
  }

  const pushTitle = `${input.prefix ?? 'مهمة'}: ${input.title}`.slice(0, 120);
  const pushBody = buildPushBody(input.description, input.deadlineDate);
  let sent = 0;
  let failed = 0;
  let lastError: string | null = null;

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const chunk = uniqueIds.slice(i, i + 50);
    try {
      const res = await sendPushNotification(pushTitle, pushBody, chunk, '/portal', input.teamId ?? null);
      if (res && typeof res === 'object') {
        sent += Number((res as { sent?: number }).sent ?? 0);
        failed += Number((res as { failed?: number }).failed ?? 0);
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'تعذر إرسال إشعار التطبيق.';
    }
  }

  return { sent, failed, error: lastError };
}

/** يرسل تذكير/إشعار مهمة عبر تليجرام + إشعار التطبيق معًا. */
export async function sendTaskTelegramAndPush(input: {
  taskId: number;
  teamId?: string | null;
  title: string;
  description?: string | null;
  deadlineDate?: string | null;
  memberIds: number[];
  message?: string | null;
}): Promise<TaskNotificationResult> {
  const { data: tgData, error: tgError } = input.teamId
    ? await supabase.rpc('team_notify_task', {
        p_team_id: input.teamId,
        p_task_id: input.taskId,
        p_message: input.message ?? null,
      })
    : await supabase.rpc('admin_notify_task', {
        p_task_id: input.taskId,
        p_message: input.message ?? null,
      });

  if (tgError) {
    throw tgError;
  }

  const tgResult = (tgData ?? {}) as { queued?: number; bot_enabled?: boolean };
  const pushResult = await sendTaskPushNotification({
    title: input.title,
    description: input.message ?? input.description,
    deadlineDate: input.deadlineDate,
    memberIds: input.memberIds,
    teamId: input.teamId,
    prefix: 'تذكير بمهمة',
  });

  return {
    telegramQueued: Number(tgResult.queued ?? 0),
    telegramBotEnabled: Boolean(tgResult.bot_enabled),
    pushSent: pushResult.sent,
    pushFailed: pushResult.failed,
    pushError: pushResult.error,
  };
}
