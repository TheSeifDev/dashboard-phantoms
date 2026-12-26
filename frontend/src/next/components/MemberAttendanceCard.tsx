'use client';

import { QRCodeSVG } from 'qrcode.react';
import { BadgeCheck, QrCode, ShieldCheck } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import type { AttendanceMember } from '../server/attendance';

/**
 * Static attendance QR. Payload = the member's normalized academic ID ONLY
 * (e.g. `20260001`). It never expires and contains no token, signature, name or
 * meeting reference. Scanning it is just an identifier: the organizer's device
 * resolves it on the server, which checks the organizer's permission and the
 * meeting/member tables before anything is recorded.
 */
export function MemberAttendanceCard({ card }: { card: AttendanceMember }) {
  const { t } = useLocale();
  const payload = card.normalizedAcademicId;
  const initials = (card.fullName || 'PH')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  return (
    <section className="ph-card ph-qr-card" data-testid="member-attendance-qr" data-qr-value={payload}>
      <div className="ph-card-head">
        <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <QrCode size={18} aria-hidden="true" />
          {t('كود الحضور الخاص بي', 'My Attendance QR')}
        </h2>
        <span className="ph-badge" data-tone="success">
          <BadgeCheck size={12} aria-hidden="true" /> {t('ثابت', 'Static')}
        </span>
      </div>

      <div className="ph-qr-card-body">
        {payload ? (
          <div className="ph-qr-frame" dir="ltr">
            <QRCodeSVG
              value={payload}
              size={168}
              level="M"
              marginSize={2}
              bgColor="#ffffff"
              fgColor="#0b0b12"
              title={t('رمز الرقم الأكاديمي', 'Academic ID QR code')}
            />
          </div>
        ) : (
          <div className="ph-qr-frame ph-qr-empty">
            {t('لم يُضاف رقمك الأكاديمي بعد. تواصل مع الإدارة.', 'No academic ID on file yet. Contact the admins.')}
          </div>
        )}

        <div className="ph-qr-meta">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="ph-qr-avatar" aria-hidden="true">{initials}</span>
            <div style={{ minWidth: 0 }}>
              <strong className="ph-qr-name">{card.fullName}</strong>
              <span className="ph-qr-sub">
                {card.teams.length ? card.teams.join(' · ') : t('بدون فريق', 'No team yet')}
              </span>
            </div>
          </div>
          <div className="ph-qr-id-row">
            <span className="ph-ws-label">{t('الرقم الأكاديمي', 'Academic ID')}</span>
            <code className="ph-qr-id" dir="ltr">{card.academicNumber || payload || '—'}</code>
          </div>
          <p className="ph-qr-note">
            <ShieldCheck size={14} aria-hidden="true" />
            {t(
              'يحتوي الرمز على رقمك الأكاديمي فقط. المُنظِّم هو من يمسحه ويؤكد الحضور.',
              'The code only contains your academic ID. The organizer scans it and confirms attendance.',
            )}
          </p>
        </div>
      </div>
    </section>
  );
}
