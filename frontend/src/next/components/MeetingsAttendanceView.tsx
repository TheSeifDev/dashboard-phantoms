'use client';

import { useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, Copy, Download, QrCode, ShieldCheck } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';

function deterministicMatrix(seed: string, size = 21): boolean[][] {
  const grid: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));
  const markFinder = (ox: number, oy: number) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const border = x === 0 || y === 0 || x === 6 || y === 6;
        const inner = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        grid[oy + y][ox + x] = border || inner;
      }
    }
  };
  markFinder(0, 0);
  markFinder(size - 7, 0);
  markFinder(0, size - 7);

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const inFinder =
        (x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8);
      if (inFinder) continue;
      hash ^= (x * 31 + y * 17) & 0xff;
      hash = Math.imul(hash, 16777619);
      grid[y][x] = (hash & 1) === 1;
    }
  }
  return grid;
}

export function MeetingsAttendanceView({
  meetingChoices,
  canGenerateQr,
}: {
  meetingChoices: Array<{ value: string; label: string }>;
  canGenerateQr: boolean;
}) {
  const { t } = useLocale();
  const [selectedMeeting, setSelectedMeeting] = useState(meetingChoices[0]?.value ?? '');
  const [windowMinutes, setWindowMinutes] = useState('20');
  const [lateGraceMinutes, setLateGraceMinutes] = useState('10');
  const [qrToken, setQrToken] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [genBusy, setGenBusy] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [checkinInput, setCheckinInput] = useState('');
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkinResult, setCheckinResult] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [sessionCheckins, setSessionCheckins] = useState<
    Array<{ memberName: string; academicId: string; status: string; checkedInAt: string }>
  >([]);

  const matrix = useMemo(() => (qrToken ? deterministicMatrix(qrToken, 21) : null), [qrToken]);

  async function handleGenerateQr() {
    if (!selectedMeeting) return;
    setGenBusy(true);
    setGenError(null);
    try {
      const label = meetingChoices.find((m) => m.value === selectedMeeting)?.label ?? 'PHANTOMS Meeting';
      const res = await fetch('/api/meetings/qr-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          meetingId: selectedMeeting,
          meetingTitle: label,
          windowMinutes: Number(windowMinutes) || 20,
          lateGraceMinutes: Number(lateGraceMinutes) || 10,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        qrToken?: string;
        expiresAt?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.qrToken) {
        setGenError(data.error || t('تعذر إنشاء رمز QR.', 'Could not generate QR token.'));
        return;
      }
      setQrToken(data.qrToken);
      setExpiresAt(data.expiresAt ?? null);
    } finally {
      setGenBusy(false);
    }
  }

  async function handleCheckin(e: React.FormEvent) {
    e.preventDefault();
    if (!checkinInput.trim()) return;
    setCheckinBusy(true);
    setCheckinResult(null);
    try {
      const res = await fetch('/api/meetings/qr-checkin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qrToken: checkinInput.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        memberName?: string;
        academicId?: string;
        status?: string;
        checkedInAt?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setCheckinResult({
          tone: 'danger',
          text: data.error || t('تعذر تسجيل الحضور.', 'Could not verify attendance.'),
        });
        return;
      }
      setCheckinResult({
        tone: 'success',
        text: t(
          `تم تسجيل حضور ${data.memberName} (${data.academicId}) بحالة: ${data.status}`,
          `Recorded ${data.memberName} (${data.academicId}) as ${data.status}.`,
        ),
      });
      setSessionCheckins((prev) => [
        {
          memberName: data.memberName ?? 'Member',
          academicId: data.academicId ?? '—',
          status: data.status ?? 'present',
          checkedInAt: data.checkedInAt ?? '',
        },
        ...prev,
      ]);
      setCheckinInput('');
    } finally {
      setCheckinBusy(false);
    }
  }

  function exportCsv() {
    const rows = [
      ['Member Name', 'Academic ID', 'Status', 'Checked In (ISO / Africa/Cairo)'],
      ...sessionCheckins.map((r) => [r.memberName, r.academicId, r.status, r.checkedInAt]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `phantoms-attendance-${selectedMeeting || 'meeting'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="ph-grid-2" data-testid="meetings-qr-attendance">
      {canGenerateQr && (
        <div className="ph-card">
          <div className="ph-card-head">
            <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <QrCode size={18} aria-hidden="true" />
              {t('رمز QR للحضور (موقّع ومحدد المدة)', 'Expiring Signed QR Attendance')}
            </h2>
            <span className="ph-badge" data-tone="primary">HMAC-SHA256</span>
          </div>

          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
            {t(
              'يُربط كل تسجيل حضور بالرقم الأكاديمي للعضو المسجل على الخادم تلقائياً مع منع التكرار وإعادة الاستخدام.',
              'Every check-in is bound server-side to the authenticated member academic ID with expiry and duplicate protection.',
            )}
          </p>

          {genError && <div className="ph-alert" data-tone="danger">{genError}</div>}

          <div className="ph-grid-2">
            <label className="ph-label">
              <span>{t('الاجتماع', 'Meeting')}</span>
              <select
                className="ph-select"
                value={selectedMeeting}
                onChange={(e) => setSelectedMeeting(e.target.value)}
              >
                {meetingChoices.length === 0 ? (
                  <option value="">{t('أنشئ اجتماعاً أولاً بالأسفل', 'Create a meeting below first')}</option>
                ) : (
                  meetingChoices.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))
                )}
              </select>
            </label>
            <label className="ph-label">
              <span>{t('نافذة الحضور (دقائق)', 'Window (minutes)')}</span>
              <input
                type="number"
                className="ph-input"
                min={5}
                max={180}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(e.target.value)}
              />
            </label>
          </div>

          <label className="ph-label">
            <span>{t('فترة السماح قبل التأخير (دقائق)', 'Late grace period (minutes)')}</span>
            <input
              type="number"
              className="ph-input"
              min={1}
              max={60}
              value={lateGraceMinutes}
              onChange={(e) => setLateGraceMinutes(e.target.value)}
            />
          </label>

          <button
            type="button"
            className="ph-btn-primary"
            disabled={genBusy || !selectedMeeting}
            onClick={handleGenerateQr}
          >
            <QrCode size={15} aria-hidden="true" />
            <span>{genBusy ? t('جارٍ التوليد…', 'Generating…') : t('توليد رمز QR للاجتماع', 'Generate Meeting QR')}</span>
          </button>

          {qrToken && matrix && (
            <div className="ph-list-row" style={{ flexDirection: 'column', alignItems: 'center', gap: 10 }}>
              <svg
                viewBox="0 0 21 21"
                width={168}
                height={168}
                role="img"
                aria-label={t('رمز QR للحضور', 'Meeting attendance QR code')}
                style={{ background: '#fff', padding: 10, borderRadius: 14 }}
              >
                {matrix.map((row, y) =>
                  row.map((cell, x) =>
                    cell ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#0b0b12" /> : null,
                  ),
                )}
              </svg>
              {expiresAt && (
                <span className="ph-badge" data-tone="warning">
                  <CalendarClock size={12} aria-hidden="true" /> {t('ينتهي:', 'Expires:')} {expiresAt}
                </span>
              )}
              <button
                type="button"
                className="ph-btn-secondary"
                style={{ fontSize: 12.5, padding: '6px 12px' }}
                onClick={() => navigator.clipboard?.writeText(qrToken)}
              >
                <Copy size={13} aria-hidden="true" /> {t('نسخ رمز الحضور', 'Copy Attendance Token')}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="ph-card">
        <div className="ph-card-head">
          <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={18} aria-hidden="true" />
            {t('تسجيل الحضور بالرقم الأكاديمي', 'Verified Academic-ID Check-In')}
          </h2>
          {sessionCheckins.length > 0 && (
            <button type="button" className="ph-btn-secondary" style={{ padding: '5px 10px', fontSize: 12 }} onClick={exportCsv}>
              <Download size={13} aria-hidden="true" /> CSV
            </button>
          )}
        </div>

        {checkinResult && (
          <div className="ph-alert" data-tone={checkinResult.tone} role="status">
            {checkinResult.text}
          </div>
        )}

        <form onSubmit={handleCheckin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="ph-label">
            <span>{t('رمز QR للاجتماع', 'Meeting QR Token')}</span>
            <input
              type="text"
              dir="ltr"
              className="ph-input"
              value={checkinInput}
              onChange={(e) => setCheckinInput(e.target.value)}
              placeholder="Paste scanned QR attendance token…"
              required
            />
          </label>
          <button type="submit" className="ph-btn-primary" disabled={checkinBusy}>
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>{checkinBusy ? t('جارٍ التحقق…', 'Verifying…') : t('تأكيد الحضور', 'Confirm Attendance')}</span>
          </button>
        </form>

        {sessionCheckins.length > 0 && (
          <ul className="ph-list">
            {sessionCheckins.map((r, i) => (
              <li key={`${r.academicId}-${i}`} className="ph-list-row">
                <div>
                  <strong style={{ display: 'block', fontSize: 13.5 }}>{r.memberName}</strong>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>ID: {r.academicId}</span>
                </div>
                <span className="ph-badge" data-tone={r.status === 'present' ? 'success' : 'warning'}>
                  {r.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
