'use client';

import Link from 'next/link';
import { useState } from 'react';
import {
  Bell,
  Clock,
  GitBranch,
  Globe,
  Moon,
  Save,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import { useThemeStore } from '../../store/theme';
import type { AccountProfileSnapshot } from '../server/profile-data';
import { ChangePasswordCard } from './AuthViews';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'PH';
}

export function AccountProfileView({
  profile,
  roleLabel,
}: {
  profile: AccountProfileSnapshot;
  roleLabel: string;
}) {
  const { locale, setLocale, t } = useLocale();
  const { theme, toggle: toggleTheme } = useThemeStore();
  const [avatarBroken, setAvatarBroken] = useState(false);

  const [phone, setPhone] = useState(profile.phone);
  const [specialization, setSpecialization] = useState(profile.specialization);
  const [githubHandle, setGithubHandle] = useState(profile.githubHandle);
  const [linkedinUrl, setLinkedinUrl] = useState(profile.linkedinUrl);
  const [portfolioUrl, setPortfolioUrl] = useState(profile.portfolioUrl);
  const [bio, setBio] = useState(profile.bio);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  const [inAppAlerts, setInAppAlerts] = useState(true);
  const [telegramAlerts, setTelegramAlerts] = useState(true);
  const [showEmailInTeam, setShowEmailInTeam] = useState(true);

  async function onSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await fetch('/api/account/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          specialization,
          githubHandle,
          linkedinUrl,
          portfolioUrl,
          bio,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setStatusMsg({
          tone: 'danger',
          text: data.error || t('تعذر حفظ التعديلات.', 'Could not save profile changes.'),
        });
        return;
      }
      setStatusMsg({
        tone: 'success',
        text: t('تم حفظ بيانات الملف الشخصي بنجاح.', 'Profile details saved successfully.'),
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ph-page" data-testid="account-settings-page">
      <section className="ph-page-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div className="ph-dir-avatar-wrap" style={{ width: 64, height: 64 }}>
            {profile.githubAvatarUrl && !avatarBroken ? (
              <img
                src={profile.githubAvatarUrl}
                alt={profile.fullName}
                width={64}
                height={64}
                referrerPolicy="no-referrer"
                className="ph-dir-avatar-img"
                style={{ width: 64, height: 64 }}
                onError={() => setAvatarBroken(true)}
              />
            ) : (
              <span className="ph-dir-avatar-fallback" style={{ width: 64, height: 64, fontSize: 22 }}>
                {initials(profile.fullName)}
              </span>
            )}
          </div>
          <div>
            <span className="ph-page-kicker">
              <User size={14} aria-hidden="true" />
              {t('الملف الشخصي والإعدادات', 'Profile & Settings')}
            </span>
            <h1 className="ph-page-title">{profile.fullName}</h1>
            <p className="ph-page-desc" style={{ marginTop: 4 }}>
              <span dir="ltr">{profile.email}</span> • {roleLabel}
              {profile.joinedCairo ? ` • ${t('انضم في', 'Joined')} ${profile.joinedCairo}` : ''}
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="ph-badge" data-tone="primary">
            <Clock size={12} aria-hidden="true" /> Africa/Cairo
          </span>
          {profile.academicNumber && (
            <span className="ph-badge">ID: {profile.academicNumber}</span>
          )}
          {profile.teams.map((team) => (
            <span key={team} className="ph-badge">{team}</span>
          ))}
        </div>
      </section>

      <div className="ph-grid-main-aside">
        <section className="ph-card">
          <div className="ph-card-head">
            <h2 className="ph-card-title">{t('البيانات الشخصية', 'Profile Details')}</h2>
            <span className="ph-badge" data-tone={profile.canEditMemberProfile ? 'success' : 'warning'}>
              {profile.canEditMemberProfile
                ? t('حقول مصرح بتعديلها', 'Editable Member Profile')
                : t('حساب إداري بدون سجل عضو', 'Admin Account')}
            </span>
          </div>

          {statusMsg && (
            <div className="ph-alert" data-tone={statusMsg.tone} role="status">
              {statusMsg.text}
            </div>
          )}

          <form onSubmit={onSaveProfile} style={{ display: 'grid', gap: 14 }}>
            <div className="ph-grid-2">
              <label className="ph-label">
                <span>{t('الاسم الكامل (مدار بواسطة الإدارة)', 'Full Name (managed by admin)')}</span>
                <input className="ph-input" value={profile.fullName} disabled />
              </label>
              <label className="ph-label">
                <span>{t('البريد الإلكتروني', 'Email')}</span>
                <input className="ph-input" dir="ltr" value={profile.email} disabled />
              </label>
            </div>

            <div className="ph-grid-2">
              <label className="ph-label">
                <span>{t('اسم مستخدم GitHub', 'GitHub Username')}</span>
                <input
                  className="ph-input"
                  dir="ltr"
                  value={githubHandle}
                  onChange={(e) => setGithubHandle(e.target.value)}
                  placeholder="TheSeifDev"
                  disabled={!profile.canEditMemberProfile || saving}
                />
              </label>
              <label className="ph-label">
                <span>{t('رقم الهاتف', 'Phone Number')}</span>
                <input
                  className="ph-input"
                  dir="ltr"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+20…"
                  disabled={!profile.canEditMemberProfile || saving}
                />
              </label>
            </div>

            <div className="ph-grid-2">
              <label className="ph-label">
                <span>{t('التخصص / المسار', 'Track / Specialization')}</span>
                <input
                  className="ph-input"
                  value={specialization}
                  onChange={(e) => setSpecialization(e.target.value)}
                  placeholder="Frontend / AI / Hardware"
                  disabled={!profile.canEditMemberProfile || saving}
                />
              </label>
              <label className="ph-label">
                <span>{t('الرقم الأكاديمي', 'Academic ID')}</span>
                <input className="ph-input" dir="ltr" value={profile.academicNumber ?? '—'} disabled />
              </label>
            </div>

            <div className="ph-grid-2">
              <label className="ph-label">
                <span>LinkedIn (https://)</span>
                <input
                  className="ph-input"
                  dir="ltr"
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/..."
                  disabled={!profile.canEditMemberProfile || saving}
                />
              </label>
              <label className="ph-label">
                <span>Portfolio (https://)</span>
                <input
                  className="ph-input"
                  dir="ltr"
                  value={portfolioUrl}
                  onChange={(e) => setPortfolioUrl(e.target.value)}
                  placeholder="https://..."
                  disabled={!profile.canEditMemberProfile || saving}
                />
              </label>
            </div>

            <label className="ph-label">
              <span>{t('نبذة مختصرة', 'Short Bio')}</span>
              <textarea
                className="ph-textarea"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                disabled={!profile.canEditMemberProfile || saving}
                placeholder={t('اكتب نبذة مختصرة عن مهاراتك ودورك في الفريق…', 'Write a short bio about your focus and skills…')}
              />
            </label>

            {profile.canEditMemberProfile && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button type="submit" className="ph-btn-primary" disabled={saving}>
                  <Save size={15} aria-hidden="true" />
                  <span>{saving ? t('جارٍ الحفظ…', 'Saving…') : t('حفظ التعديلات', 'Save Profile')}</span>
                </button>
              </div>
            )}
          </form>
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <section className="ph-card">
            <h2 className="ph-card-title">{t('التفضيلات والخصوصية', 'Preferences & Privacy')}</h2>

            <div className="ph-list-row">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                <Globe size={15} aria-hidden="true" /> {t('لغة الواجهة', 'Interface Language')}
              </span>
              <button
                type="button"
                className="ph-btn-secondary"
                style={{ padding: '6px 12px', fontSize: 12.5 }}
                onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              >
                {locale === 'ar' ? 'Switch to English' : 'التبديل للعربية'}
              </button>
            </div>

            <div className="ph-list-row">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                {theme === 'dark' ? <Moon size={15} /> : <Sun size={15} />}
                {t('المظهر', 'Appearance')}
              </span>
              <button
                type="button"
                className="ph-btn-secondary"
                style={{ padding: '6px 12px', fontSize: 12.5 }}
                onClick={toggleTheme}
              >
                {theme === 'dark' ? t('الوضع الداكن', 'Dark') : t('الوضع الفاتح', 'Light')}
              </button>
            </div>

            <label className="ph-list-row" style={{ cursor: 'pointer' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                <Bell size={15} aria-hidden="true" /> {t('إشعارات داخل المنصة', 'In-app notifications')}
              </span>
              <input
                type="checkbox"
                checked={inAppAlerts}
                onChange={(e) => setInAppAlerts(e.target.checked)}
              />
            </label>

            <label className="ph-list-row" style={{ cursor: 'pointer' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                <GitBranch size={15} aria-hidden="true" /> {t('تنبيهات Telegram بتوقيت القاهرة', 'Telegram Cairo alerts')}
              </span>
              <input
                type="checkbox"
                checked={telegramAlerts}
                onChange={(e) => setTelegramAlerts(e.target.checked)}
              />
            </label>

            <label className="ph-list-row" style={{ cursor: 'pointer' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13.5, fontWeight: 600 }}>
                <ShieldCheck size={15} aria-hidden="true" /> {t('إظهار البريد لقادة الفريق', 'Show email to team leads')}
              </span>
              <input
                type="checkbox"
                checked={showEmailInTeam}
                onChange={(e) => setShowEmailInTeam(e.target.checked)}
              />
            </label>
          </section>

          <section className="ph-card">
            <h2 className="ph-card-title">{t('الجلسات واستعادة الحساب', 'Sessions & Recovery')}</h2>
            <div className="ph-list-row">
              <div>
                <strong style={{ display: 'block', fontSize: 13.5 }}>{t('الجلسة الحالية', 'Current Session')}</strong>
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  HttpOnly • SameSite=Lax • Africa/Cairo
                </span>
              </div>
              <span className="ph-badge" data-tone="success">{t('نشط', 'Active')}</span>
            </div>
            <Link href="/forgot-password" className="ph-btn-secondary" style={{ width: '100%' }}>
              {t('استعادة الحساب عبر البريد', 'Account Recovery')}
            </Link>
          </section>
        </div>
      </div>

      <ChangePasswordCard />
    </div>
  );
}
