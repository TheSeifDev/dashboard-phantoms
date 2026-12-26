'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  CloudOff,
  CloudUpload,
  Download,
  Keyboard,
  Loader2,
  QrCode,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  TriangleAlert,
  UserRound,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import type { AttendanceMember, AttendanceStatus } from '../server/attendance';
import {
  cacheRoster,
  findCachedMember,
  getCachedRoster,
  listQueued,
  newClientRef,
  putQueued,
  removeQueued,
  type QueuedAttendance,
} from '../lib/attendance-offline';

type Mode = 'scan' | 'manual';
type Verification = 'online' | 'offline';

type Candidate = {
  code: string;
  verification: Verification;
  member: AttendanceMember;
  meetingCancelled: boolean;
};

type SessionRecord = {
  key: string;
  meetingId: number;
  memberName: string;
  academicId: string;
  status: AttendanceStatus;
  source: 'online' | 'offline';
  method: string;
  markedAt: string;
  state: 'verified' | 'pending' | 'conflict';
  message: string | null;
};

type Feedback = { tone: 'success' | 'warning' | 'danger' | 'info'; text: string } | null;

const STATUSES: AttendanceStatus[] = ['present', 'late', 'absent', 'excused'];
const STATUS_TONE: Record<AttendanceStatus, 'success' | 'warning' | 'danger' | 'info'> = {
  present: 'success',
  late: 'warning',
  absent: 'danger',
  excused: 'info',
};

function normalizeCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
}

type BarcodeDetectorLike = { detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>> };
type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

function getBarcodeDetector(): BarcodeDetectorCtor | null {
  const ctor = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  return typeof ctor === 'function' ? ctor : null;
}

function avatarInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase() || 'PH'
  );
}

function toCsvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

export function MeetingsAttendanceView({
  meetingChoices,
  canRecord,
}: {
  meetingChoices: Array<{ value: string; label: string }>;
  canRecord: boolean;
}) {
  const { t, date } = useLocale();
  const [meetingId, setMeetingId] = useState(meetingChoices[0]?.value ?? '');
  const meetingNumber = Number(meetingId) || 0;

  const [mode, setMode] = useState<Mode>('manual');
  const [manualCode, setManualCode] = useState('');
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [chosenStatus, setChosenStatus] = useState<AttendanceStatus>('present');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [records, setRecords] = useState<SessionRecord[]>([]);
  const [queue, setQueue] = useState<QueuedAttendance[]>([]);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const nextSyncAtRef = useRef(0);
  const [rosterSummary, setRosterSummary] = useState<{ expected: number; present: number } | null>(null);

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const scanLoopRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const candidateRef = useRef<Candidate | null>(null);
  const meetingRef = useRef(meetingId);
  meetingRef.current = meetingId;
  busyRef.current = busy || candidate !== null;
  candidateRef.current = candidate;

  const refreshQueue = useCallback(async () => {
    setQueue(await listQueued());
  }, []);

  useEffect(() => {
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  /* ── Roster: cached for offline lookups + summary counts ─────────────── */
  const loadRoster = useCallback(async () => {
    if (!meetingNumber) return;
    try {
      const res = await fetch('/api/meetings/attendance/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meetingId: meetingNumber }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; roster?: Parameters<typeof cacheRoster>[1] }
        | null;
      if (!res.ok || !data?.ok || !data.roster) return;
      await cacheRoster(meetingNumber, data.roster);
      if (meetingRef.current === String(meetingNumber)) {
        setRosterSummary({ expected: data.roster.expected, present: data.roster.present });
      }
    } catch {
      // Offline: the previously cached roster stays in use.
    }
  }, [meetingNumber]);

  useEffect(() => {
    setRosterSummary(null);
    if (online) void loadRoster();
  }, [meetingNumber, online, loadRoster]);

  /* ── Sync queue: replays each item with its original clientRef ──────── */
  const markRecord = useCallback((key: string, patch: Partial<SessionRecord>) => {
    setRecords((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }, []);

  const syncQueue = useCallback(async () => {
    if (syncing || typeof navigator === 'undefined' || !navigator.onLine) return;
    const pending = (await listQueued()).filter((item) => item.lastError === null);
    if (pending.length === 0) return;
    setSyncing(true);
    let networkDown = false;
    try {
      for (const item of pending) {
        try {
          const res = await fetch('/api/meetings/attendance/record', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              meetingId: item.meetingId,
              memberId: item.memberId,
              status: item.status,
              method: item.method,
              clientRef: item.clientRef,
              markedAt: item.markedAt,
              code: item.code,
            }),
          });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            error?: string;
            result?:
              | { status: string }
              | { status: 'conflict'; reason: string; attendance: { status: AttendanceStatus } };
          } | null;
          if (!res.ok || !data?.ok || !data.result) {
            if (res.status >= 500 || res.status === 429) {
              await putQueued({ ...item, attempts: item.attempts + 1 });
              networkDown = true;
              break;
            }
            const message = data?.error || t('تعذّر مزامنة السجل.', 'This record could not be synced.');
            await putQueued({ ...item, attempts: item.attempts + 1, lastError: message });
            markRecord(item.clientRef, { state: 'conflict', message });
            continue;
          }
          if (data.result.status === 'conflict') {
            const conflict = data.result as { reason: string; attendance: { status: AttendanceStatus } };
            const message =
              conflict.reason === 'idempotency_conflict'
                ? t('مفتاح العملية مستخدم لسجل مختلف.', 'Idempotency key was reused for a different record.')
                : t(
                    `سُجّلت حالة أخرى على الخادم (${conflict.attendance.status}).`,
                    `A different status was already recorded (${conflict.attendance.status}).`,
                  );
            await putQueued({ ...item, attempts: item.attempts + 1, lastError: message });
            markRecord(item.clientRef, { state: 'conflict', message });
            continue;
          }
          await removeQueued(item.clientRef);
          markRecord(item.clientRef, {
            state: 'verified',
            message:
              data.result.status === 'duplicate'
                ? t('كان مسجلاً مسبقاً بنفس الحالة.', 'Already recorded with the same status.')
                : null,
          });
        } catch {
          await putQueued({ ...item, attempts: item.attempts + 1 });
          networkDown = true;
          break;
        }
      }
    } finally {
      setSyncing(false);
      // Back off after a network failure so a flapping connection cannot spin.
      nextSyncAtRef.current = networkDown ? Date.now() + 15_000 : 0;
      await refreshQueue();
      if (!networkDown) void loadRoster();
    }
  }, [syncing, t, markRecord, refreshQueue, loadRoster]);

  useEffect(() => {
    if (!online) return;
    if (!queue.some((item) => item.lastError === null)) return;
    const wait = nextSyncAtRef.current - Date.now();
    if (wait <= 0) {
      void syncQueue();
      return;
    }
    const timer = window.setTimeout(() => void syncQueue(), wait);
    return () => window.clearTimeout(timer);
  }, [online, queue, syncQueue]);

  useEffect(() => {
    if (!online) return;
    const timer = window.setInterval(() => {
      if (Date.now() >= nextSyncAtRef.current) void refreshQueue().then(() => syncQueue());
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [online, refreshQueue, syncQueue]);

  /* ── Camera scanner ───────────────────────────────────────────────────── */
  const stopCamera = useCallback(() => {
    if (scanLoopRef.current !== null) {
      window.clearTimeout(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);

  useEffect(() => {
    if (mode !== 'scan') stopCamera();
  }, [mode, stopCamera]);

  const handleCode = useCallback(
    async (raw: string) => {
      const code = normalizeCode(raw);
      if (!code) {
        setFeedback({ tone: 'danger', text: t('الرقم الأكاديمي غير صالح.', 'That academic ID is not valid.') });
        return;
      }
      if (!meetingNumber) {
        setFeedback({ tone: 'warning', text: t('اختر الاجتماع أولاً.', 'Choose a meeting first.') });
        return;
      }
      setFeedback(null);
      const isOnline = typeof navigator === 'undefined' || navigator.onLine;
      if (isOnline) {
        setBusy(true);
        try {
          const res = await fetch('/api/meetings/attendance/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ meetingId: meetingNumber, code }),
          });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            error?: string;
            result?:
              | { status: 'ok' | 'cancelled'; member: AttendanceMember }
              | { status: 'invalid_code' | 'not_found' | 'meeting_not_found' };
          } | null;
          if (!res.ok || !data?.ok || !data.result) {
            setFeedback({ tone: 'danger', text: data?.error || t('تعذّر البحث عن العضو.', 'Could not look up the member.') });
            return;
          }
          const result = data.result;
          if (result.status === 'ok' || result.status === 'cancelled') {
            setChosenStatus('present');
            setCandidate({ code, verification: 'online', member: result.member, meetingCancelled: result.status === 'cancelled' });
          } else if (result.status === 'invalid_code') {
            setFeedback({ tone: 'danger', text: t(`الرقم الأكاديمي "${code}" غير صالح.`, `"${code}" is not a valid academic ID.`) });
          } else if (result.status === 'meeting_not_found') {
            setFeedback({ tone: 'danger', text: t('الاجتماع غير موجود.', 'Meeting not found.') });
          } else {
            setFeedback({ tone: 'danger', text: t(`لا يوجد عضو بالرقم الأكاديمي ${code}.`, `No member has the academic ID ${code}.`) });
          }
          return;
        } catch {
          // Network dropped mid-request: fall back to the cached roster below.
        } finally {
          setBusy(false);
        }
      }

      const cached = await getCachedRoster(meetingNumber);
      const member = findCachedMember(cached, code);
      if (!member) {
        setFeedback({
          tone: 'warning',
          text: t(
            `لا يمكن التحقق من ${code} دون اتصال. افتح الاجتماع أثناء الاتصال أولاً لتحميل القائمة.`,
            `Can't verify ${code} offline. Open the meeting while online first so the roster is cached.`,
          ),
        });
        return;
      }
      setChosenStatus('present');
      setCandidate({ code, verification: 'offline', member, meetingCancelled: false });
    },
    [meetingNumber, t],
  );

  const scanFrame = useCallback(async () => {
    const video = videoRef.current;
    const detector = detectorRef.current;
    if (!video || !detector || streamRef.current === null) return;
    if (!busyRef.current && !candidateRef.current && video.readyState >= 2) {
      try {
        const found = await detector.detect(video);
        if (found.length > 0 && found[0].rawValue) await handleCode(found[0].rawValue);
      } catch {
        // Undecodable frames are skipped; scanning continues.
      }
    }
    scanLoopRef.current = window.setTimeout(() => void scanFrame(), 350);
  }, [handleCode]);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    const Detector = getBarcodeDetector();
    if (!Detector) {
      setCameraError(
        t(
          'هذا المتصفح لا يدعم مسح QR بالكاميرا. استخدم الإدخال اليدوي.',
          'This browser cannot scan QR codes with the camera. Use Type ID.',
        ),
      );
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(t('الكاميرا غير متاحة.', 'Camera is not available.'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      detectorRef.current = new Detector({ formats: ['qr_code'] });
      setCameraOn(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      void scanFrame();
    } catch {
      stopCamera();
      setCameraError(
        t(
          'تعذّر تشغيل الكاميرا. امنح الإذن أو استخدم الإدخال اليدوي.',
          'Could not start the camera. Allow access or use Type ID.',
        ),
      );
    }
  }, [t, scanFrame, stopCamera]);

  /* ── Confirm & record ─────────────────────────────────────────────────── */
  const cancelCandidate = useCallback(() => {
    setCandidate(null);
    setFeedback(null);
  }, []);

  const confirmCandidate = useCallback(async () => {
    if (!candidate || !meetingNumber) return;
    const member = candidate.member;
    const clientRef = newClientRef();
    const markedAt = new Date().toISOString();
    const isOnline = typeof navigator === 'undefined' || navigator.onLine;
    setBusy(true);
    try {
      if (isOnline && candidate.verification === 'online') {
        const method = mode === 'scan' ? 'scan' : 'manual';
        try {
          const res = await fetch('/api/meetings/attendance/record', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              meetingId: meetingNumber,
              memberId: member.memberId,
              status: chosenStatus,
              method,
              clientRef,
              markedAt,
              code: candidate.code,
            }),
          });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            error?: string;
            result?:
              | { status: 'recorded' | 'duplicate'; recordedStatus: AttendanceStatus; markedAt: string | null }
              | { status: 'conflict'; reason: string; attendance: { status: AttendanceStatus } };
          } | null;
          if (res.ok && data?.ok && data.result) {
            const result = data.result;
            if (result.status === 'conflict') {
              const conflict = result as { reason: string; attendance: { status: AttendanceStatus } };
              setFeedback({
                tone: 'danger',
                text:
                  conflict.reason === 'existing_record'
                    ? t(
                        `مسجّل مسبقاً بحالة ${conflict.attendance.status}. حدّث الصفحة قبل التعديل.`,
                        `Already recorded as ${conflict.attendance.status}. Refresh before changing it.`,
                      )
                    : t('تعارض في مفتاح العملية.', 'Idempotency conflict.'),
              });
            } else {
              const duplicate = result.status === 'duplicate';
              setFeedback({
                tone: duplicate ? 'warning' : 'success',
                text: duplicate
                  ? t(
                      `${member.fullName} مسجّل مسبقاً بنفس الحالة. لم يُضف سجل جديد.`,
                      `${member.fullName} is already recorded with the same status. No new record was added.`,
                    )
                  : t(`تم تسجيل ${member.fullName} — ${result.recordedStatus}.`, `Recorded ${member.fullName} — ${result.recordedStatus}.`),
              });
              const row: SessionRecord = {
                key: clientRef,
                meetingId: meetingNumber,
                memberName: member.fullName,
                academicId: member.academicNumber || candidate.code,
                status: result.recordedStatus,
                source: 'online',
                method,
                markedAt: result.markedAt ?? markedAt,
                state: 'verified',
                message: duplicate ? t('موجود مسبقاً — لم يُضف', 'Duplicate — not added') : null,
              };
              setRecords((prev) => [
                row,
                ...prev.filter((r) => !(r.meetingId === meetingNumber && r.academicId === row.academicId)),
              ]);
              void loadRoster();
            }
            setCandidate(null);
            setManualCode('');
            return;
          }
          if (res.status >= 400 && res.status < 500 && res.status !== 429) {
            setFeedback({ tone: 'danger', text: data?.error || t('تعذّر تسجيل الحضور.', 'Could not record attendance.') });
            return;
          }
          // 5xx / 429: keep going and queue the record locally instead.
        } catch {
          // Network failure: queue locally.
        }
      }

      const queued: QueuedAttendance = {
        clientRef,
        meetingId: meetingNumber,
        memberId: member.memberId,
        memberName: member.fullName,
        academicId: member.academicNumber || candidate.code,
        status: chosenStatus,
        method: mode === 'scan' ? 'offline_scan' : 'offline_manual',
        markedAt,
        code: candidate.code,
        attempts: 0,
        lastError: null,
      };
      try {
        await putQueued(queued);
      } catch {
        setFeedback({ tone: 'danger', text: t('تعذّر الحفظ على هذا الجهاز.', 'Could not save to this device.') });
        return;
      }
      setRecords((prev) => [
        {
          key: clientRef,
          meetingId: meetingNumber,
          memberName: member.fullName,
          academicId: queued.academicId,
          status: chosenStatus,
          source: 'offline',
          method: queued.method,
          markedAt,
          state: 'pending',
          message: t('بانتظار المزامنة', 'Waiting for sync'),
        },
        ...prev.filter((r) => !(r.meetingId === meetingNumber && r.academicId === queued.academicId)),
      ]);
      setFeedback({
        tone: 'info',
        text: t(
          `${member.fullName}: محفوظ على الجهاز وبانتظار المزامنة.`,
          `${member.fullName}: saved on this device, waiting for sync.`,
        ),
      });
      setCandidate(null);
      setManualCode('');
      setOnline(typeof navigator === 'undefined' || navigator.onLine);
      await refreshQueue();
    } finally {
      setBusy(false);
    }
  }, [candidate, chosenStatus, loadRoster, meetingNumber, mode, refreshQueue, t]);

  /** Session rows merged with the durable queue so pending items survive reloads. */
  const visibleRecords = useMemo(() => {
    const merged = [...records];
    for (const item of queue) {
      if (!merged.some((r) => r.key === item.clientRef)) {
        merged.push({
          key: item.clientRef,
          meetingId: item.meetingId,
          memberName: item.memberName,
          academicId: item.academicId,
          status: item.status,
          source: 'offline',
          method: item.method,
          markedAt: item.markedAt,
          state: 'pending',
          message: t('بانتظار المزامنة', 'Waiting for sync'),
        });
      }
    }
    const queuedKeys = new Set(queue.map((q) => q.clientRef));
    return merged
      .filter((r) => r.state !== 'pending' || queuedKeys.has(r.key))
      .map((r) => {
        const item = queue.find((q) => q.clientRef === r.key && q.lastError);
        return item ? { ...r, state: 'conflict' as const, message: item.lastError } : r;
      })
      .sort((a, b) => b.markedAt.localeCompare(a.markedAt));
  }, [records, queue, t]);

  const pendingCount = queue.filter((q) => !q.lastError).length;
  const conflictCount = queue.filter((q) => q.lastError).length;

  function exportCsv() {
    const rows = [
      ['Meeting ID', 'Member Name', 'Academic ID', 'Normalized ID', 'Status', 'Source', 'Method', 'Recorded At (ISO)', 'Verification'],
      ...visibleRecords.map((r) => [
        String(r.meetingId),
        r.memberName,
        r.academicId,
        normalizeCode(r.academicId),
        r.status,
        r.source,
        r.method,
        r.markedAt,
        r.state === 'verified' ? 'verified' : r.state === 'pending' ? 'pending (unverified)' : 'conflict',
      ]),
    ];
    const csv = `\uFEFF${rows.map((row) => row.map(toCsvCell).join(',')).join('\r\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `phantoms-attendance-${meetingId || 'meeting'}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const statusLabel = (status: AttendanceStatus) =>
    status === 'present'
      ? t('حاضر', 'Present')
      : status === 'late'
        ? t('متأخر', 'Late')
        : status === 'absent'
          ? t('غائب', 'Absent')
          : t('بعذر', 'Excused');

  if (!canRecord) {
    return (
      <div className="ph-alert" data-tone="warning" data-testid="meetings-attendance-denied">
        {t('تسجيل الحضور متاح للإدارة المصرّح لها فقط.', 'Only authorized admins can record attendance.')}
      </div>
    );
  }

  return (
    <section className="ph-attendance" data-testid="meetings-qr-attendance">
      <div className="ph-card">
        <div className="ph-card-head">
          <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <ScanLine size={18} aria-hidden="true" />
            {t('تسجيل الحضور بالرقم الأكاديمي', 'Academic-ID Attendance')}
          </h2>
          <span
            className="ph-badge"
            data-tone={online ? (pendingCount ? 'warning' : 'success') : 'danger'}
            data-testid="attendance-sync-status"
            data-online={online ? 'true' : 'false'}
            data-pending={pendingCount}
          >
            {online ? <CloudUpload size={12} aria-hidden="true" /> : <CloudOff size={12} aria-hidden="true" />}
            {online
              ? pendingCount
                ? t(`${pendingCount} بانتظار المزامنة`, `${pendingCount} waiting to sync`)
                : t('متصل ومتزامن', 'Online · synced')
              : t('دون اتصال — حفظ محلي', 'Offline · saved locally')}
          </span>
        </div>

        <div className="ph-attendance-toolbar">
          <label className="ph-label" style={{ flex: 1, minWidth: 220 }}>
            <span>{t('الاجتماع', 'Meeting')}</span>
            <select
              className="ph-select"
              data-testid="attendance-meeting"
              value={meetingId}
              onChange={(e) => {
                setMeetingId(e.target.value);
                setCandidate(null);
                setFeedback(null);
              }}
            >
              {meetingChoices.length === 0 ? (
                <option value="">{t('لا توجد اجتماعات بعد', 'No meetings yet')}</option>
              ) : (
                meetingChoices.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))
              )}
            </select>
          </label>
          {rosterSummary && (
            <span className="ph-attendance-count" data-testid="attendance-roster-count">
              {t('الحضور', 'Present')} <strong>{rosterSummary.present}</strong> / {rosterSummary.expected}
            </span>
          )}
          <button
            type="button"
            className="ph-btn-secondary"
            data-testid="attendance-sync-retry"
            disabled={syncing || !online || queue.length === 0}
            onClick={() => void syncQueue()}
          >
            {syncing ? <Loader2 size={14} className="ph-spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {t('مزامنة الآن', 'Sync now')}
          </button>
          <button
            type="button"
            className="ph-btn-secondary"
            data-testid="attendance-export-csv"
            disabled={visibleRecords.length === 0}
            onClick={exportCsv}
          >
            <Download size={14} aria-hidden="true" />
            {t('تصدير CSV', 'Export CSV')}
          </button>
        </div>

        {conflictCount > 0 && (
          <div className="ph-alert" data-tone="danger" role="alert">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>
              {t(
                `${conflictCount} سجل يحتاج مراجعة — راجع القائمة أدناه.`,
                `${conflictCount} record(s) need review — see the list below.`,
              )}
            </span>
          </div>
        )}

        <div className="ph-seg" role="tablist" aria-label={t('طريقة التسجيل', 'Entry method')}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'scan'}
            data-active={mode === 'scan' ? 'true' : 'false'}
            data-testid="attendance-mode-scan"
            onClick={() => setMode('scan')}
          >
            <Camera size={15} aria-hidden="true" /> {t('مسح QR', 'Scan QR')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'manual'}
            data-active={mode === 'manual' ? 'true' : 'false'}
            data-testid="attendance-mode-manual"
            onClick={() => setMode('manual')}
          >
            <Keyboard size={15} aria-hidden="true" /> {t('إدخال يدوي', 'Type ID')}
          </button>
        </div>

        {mode === 'scan' ? (
          <div className="ph-attendance-scanner">
            <div className="ph-attendance-video-wrap" data-active={cameraOn ? 'true' : 'false'}>
              <video ref={videoRef} playsInline muted autoPlay data-testid="attendance-camera" />
              {!cameraOn && (
                <div className="ph-attendance-video-idle">
                  <QrCode size={34} aria-hidden="true" />
                  <span>{t('وجّه الكاميرا إلى كود العضو', 'Point the camera at the member code')}</span>
                </div>
              )}
            </div>
            <div className="ph-attendance-scan-actions">
              {cameraOn ? (
                <button type="button" className="ph-btn-secondary" data-testid="attendance-camera-stop" onClick={stopCamera}>
                  <CameraOff size={15} aria-hidden="true" /> {t('إيقاف الكاميرا', 'Stop camera')}
                </button>
              ) : (
                <button type="button" className="ph-btn-primary" data-testid="attendance-camera-start" onClick={() => void startCamera()}>
                  <Camera size={15} aria-hidden="true" /> {t('تشغيل الكاميرا', 'Start camera')}
                </button>
              )}
              <span className="ph-attendance-hint">
                {t('أو استخدم الإدخال اليدوي لكتابة الرقم الأكاديمي.', 'Or use Type ID to enter the academic ID.')}
              </span>
            </div>
            {cameraError && (
              <div className="ph-alert" data-tone="warning" data-testid="attendance-camera-error">
                {cameraError}
              </div>
            )}
          </div>
        ) : (
          <form
            className="ph-attendance-manual"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCode(manualCode);
            }}
          >
            <label className="ph-label" style={{ flex: 1 }}>
              <span>{t('الرقم الأكاديمي', 'Academic ID')}</span>
              <input
                className="ph-input"
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                data-testid="attendance-manual-input"
                placeholder="20260001"
                value={manualCode}
                onChange={(e) => setManualCode(normalizeCode(e.target.value))}
              />
            </label>
            <button type="submit" className="ph-btn-primary" data-testid="attendance-manual-submit" disabled={busy || !manualCode}>
              {busy ? <Loader2 size={15} className="ph-spin" aria-hidden="true" /> : <UserRound size={15} aria-hidden="true" />}
              {t('بحث', 'Look up')}
            </button>
          </form>
        )}

        {feedback && (
          <div className="ph-alert" data-tone={feedback.tone} role="status" data-testid="attendance-feedback">
            {feedback.tone === 'success' && <CheckCircle2 size={15} aria-hidden="true" />}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>

      {candidate && (
        <div className="ph-card ph-attendance-confirm" data-testid="attendance-confirm" data-verification={candidate.verification}>
          <div className="ph-card-head">
            <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={18} aria-hidden="true" />
              {t('تأكيد الحضور', 'Confirm attendance')}
            </h2>
            <span className="ph-badge" data-tone={candidate.verification === 'online' ? 'success' : 'warning'}>
              {candidate.verification === 'online'
                ? t('موثّق من الخادم', 'Verified online')
                : t('دون اتصال — معلّق', 'Offline · pending')}
            </span>
          </div>

          <div className="ph-attendance-member">
            <span className="ph-qr-avatar" aria-hidden="true">{avatarInitials(candidate.member.fullName)}</span>
            <div style={{ minWidth: 0 }}>
              <strong data-testid="attendance-confirm-name">{candidate.member.fullName}</strong>
              <span className="ph-qr-sub">
                {t('الرقم الأكاديمي', 'Academic ID')}: <code dir="ltr">{candidate.member.academicNumber || candidate.code}</code>
                {candidate.member.teams.length > 0 && <> · {candidate.member.teams.join(' · ')}</>}
              </span>
              {candidate.member.attendance && (
                <span className="ph-qr-sub" data-testid="attendance-confirm-existing">
                  {t('الحالة الحالية', 'Current')}: {statusLabel(candidate.member.attendance.status)}
                  {candidate.member.attendance.markedAt
                    ? ` · ${date(candidate.member.attendance.markedAt, { dateStyle: 'medium', timeStyle: 'short' })}`
                    : ''}
                </span>
              )}
              {candidate.meetingCancelled && (
                <span className="ph-qr-sub" style={{ color: 'var(--danger)' }}>
                  {t('الاجتماع ملغي — لا يمكن تسجيل الحضور.', 'Meeting is cancelled — cannot record.')}
                </span>
              )}
            </div>
          </div>

          <div className="ph-status-grid" role="radiogroup" aria-label={t('حالة الحضور', 'Attendance status')}>
            {STATUSES.map((status) => (
              <button
                key={status}
                type="button"
                role="radio"
                aria-checked={chosenStatus === status}
                data-active={chosenStatus === status ? 'true' : 'false'}
                data-tone={STATUS_TONE[status]}
                data-testid={`attendance-status-${status}`}
                onClick={() => setChosenStatus(status)}
              >
                {statusLabel(status)}
              </button>
            ))}
          </div>

          <div className="ph-attendance-confirm-actions">
            <button
              type="button"
              className="ph-btn-primary"
              data-testid="attendance-confirm-submit"
              disabled={busy || candidate.meetingCancelled}
              onClick={() => void confirmCandidate()}
            >
              {busy ? <Loader2 size={15} className="ph-spin" aria-hidden="true" /> : <CheckCircle2 size={15} aria-hidden="true" />}
              {t('تأكيد', 'Confirm')}
            </button>
            <button type="button" className="ph-btn-secondary" data-testid="attendance-cancel" onClick={cancelCandidate} disabled={busy}>
              <X size={15} aria-hidden="true" /> {t('إلغاء', 'Cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="ph-card">
        <div className="ph-card-head">
          <h2 className="ph-card-title">{t('سجلات هذه الجلسة', 'This session')}</h2>
          <span className="ph-ws-badge">{visibleRecords.length}</span>
        </div>
        {visibleRecords.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            {t('لا توجد سجلات بعد.', 'No records yet.')}
          </p>
        ) : (
          <ul className="ph-list" data-testid="attendance-records">
            {visibleRecords.map((r) => (
              <li key={r.key} className="ph-list-row" data-testid="attendance-record" data-state={r.state} data-status={r.status}>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ display: 'block', fontSize: 13.5 }}>{r.memberName}</strong>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }} dir="ltr">
                    {r.academicId} · {r.method}
                  </span>
                  {r.message && (
                    <span
                      style={{
                        display: 'block',
                        fontSize: 12,
                        color: r.state === 'conflict' ? 'var(--danger)' : 'var(--text-muted)',
                      }}
                    >
                      {r.message}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
                  <span
                    className="ph-badge"
                    data-tone={r.state === 'verified' ? 'success' : r.state === 'pending' ? 'warning' : 'danger'}
                  >
                    {r.state === 'verified' ? t('موثّق', 'Verified') : r.state === 'pending' ? t('معلّق', 'Pending') : t('تعارض', 'Conflict')}
                  </span>
                  <span className="ph-badge" data-tone={STATUS_TONE[r.status]}>
                    {statusLabel(r.status)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
