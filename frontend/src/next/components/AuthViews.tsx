'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Download, Globe, KeyRound, Lock, Mail, Moon, ShieldCheck, Smartphone, Sun, UserPlus } from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import { useThemeStore } from '../../store/theme';

function AuthTopControls() {
  const { locale, setLocale, t } = useLocale();
  const { theme, toggle } = useThemeStore();
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <Link href="/" className="ph-brand-link" aria-label={t('PHANTOMS — الرئيسية', 'PHANTOMS — Home')}>
        <img src="/branding/phantoms-mark.png" alt="PHANTOMS" />
        <span className="font-brand" style={{ fontSize: 17 }}>
          PHANTOMS
        </span>
      </Link>
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          type="button"
          className="ph-icon-btn"
          style={{ height: 34, padding: '0 10px' }}
          onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
        >
          <Globe size={14} aria-hidden="true" />
          <span>{locale === 'ar' ? 'EN' : 'عربي'}</span>
        </button>
        <button
          type="button"
          className="ph-icon-btn"
          style={{ height: 34, minWidth: 34, padding: 0 }}
          onClick={toggle}
          aria-label={t('تبديل المظهر', 'Toggle theme')}
        >
          {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </button>
      </div>
    </div>
  );
}

export function UnifiedLoginView() {
  const router = useRouter();
  const { t } = useLocale();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/work/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        redirectTo?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(
          data.error ||
            t('بيانات الدخول غير صحيحة. تأكد من البريد وكلمة المرور.', 'Invalid email or password.'),
        );
        return;
      }
      router.push(data.redirectTo || '/member');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ph-auth-stage">
      <main className="ph-auth-card">
        <AuthTopControls />

        <div>
          <span className="ph-page-kicker">
            <ShieldCheck size={14} aria-hidden="true" />
            {t('دخول موحد وآمن', 'Unified Server-Verified Sign-In')}
          </span>
          <h1 className="ph-page-title" style={{ fontSize: '1.5rem' }}>
            {t('تسجيل الدخول إلى PHANTOMS', 'Sign in to PHANTOMS')}
          </h1>
          <p className="ph-page-desc" style={{ marginTop: 4 }}>
            {t(
              'حساب واحد للأعضاء وقادة الفرق والإدارة — سيتم توجيهك تلقائياً لمساحاتك المصرح بها.',
              'One account for Members, Team Heads, Monitors, Admins, and Owners.',
            )}
          </p>
        </div>

        {error && (
          <div className="ph-alert" data-tone="danger" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label className="ph-label">
            <span>{t('البريد الإلكتروني', 'Email address')}</span>
            <input
              type="email"
              className="ph-input"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@phantoms.com"
              required
            />
          </label>

          <label className="ph-label">
            <span>{t('كلمة المرور', 'Password')}</span>
            <input
              type="password"
              className="ph-input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </label>

          <button type="submit" className="ph-btn-primary" disabled={busy}>
            <Lock size={15} aria-hidden="true" />
            <span>{busy ? t('جارٍ الدخول…', 'Signing in…') : t('تسجيل الدخول', 'Sign in')}</span>
          </button>
        </form>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            gap: 8,
            paddingTop: 10,
            borderTop: '1px solid var(--glass-hairline)',
            fontSize: 13,
          }}
        >
          <Link href="/forgot-password" style={{ color: 'var(--primary)', fontWeight: 600 }}>
            {t('نسيت كلمة المرور؟', 'Forgot password?')}
          </Link>
          <Link href="/join" style={{ color: 'var(--primary)', fontWeight: 600 }}>
            {t('لدي رمز دعوة', 'Have an invite token?')}
          </Link>
          <Link href="/download" style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
            {t('تحميل التطبيق', 'Mobile & PWA')}
          </Link>
        </div>
      </main>
    </div>
  );
}

export function InvitationFormView({
  initialToken = '',
  mode,
}: {
  initialToken?: string;
  mode: 'join' | 'reset';
}) {
  const { t } = useLocale();
  const [token, setToken] = useState(initialToken);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [academicNumber, setAcademicNumber] = useState('');
  const [academicGroup, setAcademicGroup] = useState('');
  const [specialization, setSpecialization] = useState<'software' | 'hardware' | 'ai'>('software');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const payload: Record<string, unknown> = {
        email: email.trim().toLowerCase(),
        token: token.trim(),
        password,
        confirmPassword,
      };
      if (mode === 'join' && fullName.trim()) {
        payload.profile = {
          fullName: fullName.trim(),
          phone: phone.trim(),
          academicNumber: academicNumber.trim(),
          academicGroup: academicGroup.trim(),
          specialization,
        };
      }
      const res = await fetch('/api/account/invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as { membership?: string; error?: string };
      if (!res.ok) {
        setResult({
          tone: 'danger',
          text: data.error || t('تعذر إتمام الدعوة. تحقق من الرمز والبيانات.', 'Could not complete invitation.'),
        });
        return;
      }
      setResult({
        tone: 'success',
        text:
          data.membership === 'pending_review'
            ? t(
                'تم إرسال طلب الانضمام بنجاح وهو بانتظار موافقة الإدارة.',
                'Join request submitted and awaiting administrator approval.',
              )
            : t(
                'تم تعيين كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.',
                'Password set successfully. You can now sign in.',
              ),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ph-auth-stage">
      <main className="ph-auth-card" style={{ maxWidth: 520 }}>
        <AuthTopControls />
        <div>
          <span className="ph-page-kicker">
            {mode === 'join' ? <UserPlus size={14} /> : <KeyRound size={14} />}
            {mode === 'join' ? t('دعوة انضمام', 'Member Invitation') : t('إعادة تعيين كلمة المرور', 'Password Reset')}
          </span>
          <h1 className="ph-page-title" style={{ fontSize: '1.45rem' }}>
            {mode === 'join'
              ? t('تفعيل حسابك في PHANTOMS', 'Activate your PHANTOMS account')
              : t('تعيين كلمة مرور جديدة', 'Set a new password')}
          </h1>
        </div>

        {result && (
          <div className="ph-alert" data-tone={result.tone}>
            {result.text}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label className="ph-label">
            <span>{t('رمز الدعوة', 'Invitation token')}</span>
            <input
              type="text"
              className="ph-input"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="phpw_..."
              required
            />
          </label>
          <label className="ph-label">
            <span>{t('البريد الإلكتروني', 'Email address')}</span>
            <input
              type="email"
              className="ph-input"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          {mode === 'join' && (
            <>
              <label className="ph-label">
                <span>{t('الاسم الكامل (للأعضاء الجدد)', 'Full name (new joiners)')}</span>
                <input
                  type="text"
                  className="ph-input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                />
              </label>
              <div className="ph-grid-2">
                <label className="ph-label">
                  <span>{t('رقم الهاتف', 'Phone')}</span>
                  <input type="text" className="ph-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </label>
                <label className="ph-label">
                  <span>{t('التخصص', 'Specialization')}</span>
                  <select
                    className="ph-select"
                    value={specialization}
                    onChange={(e) => setSpecialization(e.target.value as 'software' | 'hardware' | 'ai')}
                  >
                    <option value="software">Software</option>
                    <option value="hardware">Hardware</option>
                    <option value="ai">AI</option>
                  </select>
                </label>
                <label className="ph-label">
                  <span>{t('الرقم الأكاديمي', 'Academic number')}</span>
                  <input
                    type="text"
                    className="ph-input"
                    value={academicNumber}
                    onChange={(e) => setAcademicNumber(e.target.value)}
                  />
                </label>
                <label className="ph-label">
                  <span>{t('المجموعة', 'Academic group')}</span>
                  <input
                    type="text"
                    className="ph-input"
                    value={academicGroup}
                    onChange={(e) => setAcademicGroup(e.target.value)}
                  />
                </label>
              </div>
            </>
          )}
          <label className="ph-label">
            <span>{t('كلمة المرور الجديدة (10 أحرف على الأقل)', 'New password (min 10 chars)')}</span>
            <input
              type="password"
              className="ph-input"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={10}
            />
          </label>
          <label className="ph-label">
            <span>{t('تأكيد كلمة المرور', 'Confirm password')}</span>
            <input
              type="password"
              className="ph-input"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={10}
            />
          </label>
          <button type="submit" className="ph-btn-primary" disabled={busy}>
            {busy ? t('جارٍ التنفيذ…', 'Submitting…') : t('تأكيد وتفعيل الحساب', 'Complete setup')}
          </button>
        </form>

        <Link href="/login" style={{ color: 'var(--primary)', fontSize: 13, fontWeight: 600 }}>
          {t('العودة إلى تسجيل الدخول', 'Back to sign in')}
        </Link>
      </main>
    </div>
  );
}

export function RecoveryView() {
  const { t } = useLocale();
  const params = useSearchParams();
  const code = params.get('code');
  const [step, setStep] = useState<'request' | 'verifying' | 'complete' | 'done'>(
    code ? 'verifying' : 'request',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  useEffect(() => {
    if (!code || step !== 'verifying') return;
    fetch('/api/account/recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify', code }),
    })
      .then((res) => {
        if (!res.ok) throw new Error('Invalid code');
        setStep('complete');
      })
      .catch(() => {
        setStep('request');
        setMessage({
          tone: 'danger',
          text: t('رابط الاستعادة غير صالح أو منتهي الصلاحية.', 'Recovery link is invalid or expired.'),
        });
      });
  }, [code, step, t]);

  async function requestRecovery(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/account/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'request', email: email.trim().toLowerCase() }),
      });
      if (!res.ok) {
        setMessage({ tone: 'danger', text: t('تعذر إرسال رابط الاستعادة.', 'Could not send recovery email.') });
        return;
      }
      setMessage({
        tone: 'success',
        text: t(
          'إذا كان البريد مسجلاً، فقد تم إرسال رابط استعادة كلمة المرور.',
          'If this email is registered, a recovery link has been sent.',
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  async function completeRecovery(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch('/api/account/recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'complete', password, confirmPassword }),
      });
      if (!res.ok) {
        setMessage({ tone: 'danger', text: t('تعذر تحديث كلمة المرور.', 'Could not update password.') });
        return;
      }
      setStep('done');
      setMessage({
        tone: 'success',
        text: t('تم تحديث كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.', 'Password updated. You may sign in now.'),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ph-auth-stage">
      <main className="ph-auth-card">
        <AuthTopControls />
        <div>
          <span className="ph-page-kicker">
            <Mail size={14} aria-hidden="true" />
            {t('استعادة الحساب الآمنة', 'PKCE Account Recovery')}
          </span>
          <h1 className="ph-page-title" style={{ fontSize: '1.45rem' }}>
            {t('استعادة كلمة المرور', 'Reset your password')}
          </h1>
        </div>

        {message && (
          <div className="ph-alert" data-tone={message.tone}>
            {message.text}
          </div>
        )}

        {step === 'verifying' && (
          <p style={{ color: 'var(--text-muted)' }}>
            {t('جارٍ التحقق من رابط الاستعادة…', 'Verifying recovery link…')}
          </p>
        )}

        {step === 'request' && (
          <form onSubmit={requestRecovery} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="ph-label">
              <span>{t('البريد الإلكتروني المسجل', 'Registered email')}</span>
              <input
                type="email"
                className="ph-input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <button type="submit" className="ph-btn-primary" disabled={busy}>
              {busy ? t('جارٍ الإرسال…', 'Sending…') : t('إرسال رابط الاستعادة', 'Send recovery link')}
            </button>
          </form>
        )}

        {step === 'complete' && (
          <form onSubmit={completeRecovery} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label className="ph-label">
              <span>{t('كلمة المرور الجديدة', 'New password')}</span>
              <input
                type="password"
                className="ph-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
              />
            </label>
            <label className="ph-label">
              <span>{t('تأكيد كلمة المرور', 'Confirm password')}</span>
              <input
                type="password"
                className="ph-input"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={10}
              />
            </label>
            <button type="submit" className="ph-btn-primary" disabled={busy}>
              {busy ? t('جارٍ التحديث…', 'Updating…') : t('حفظ كلمة المرور الجديدة', 'Save new password')}
            </button>
          </form>
        )}

        <Link href="/login" style={{ color: 'var(--primary)', fontSize: 13, fontWeight: 600 }}>
          {t('العودة إلى تسجيل الدخول', 'Back to sign in')}
        </Link>
      </main>
    </div>
  );
}

export function ChangePasswordCard() {
  const router = useRouter();
  const { t } = useLocale();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMsg({ tone: 'danger', text: data.error || t('تعذر تغيير كلمة المرور.', 'Could not change password.') });
        return;
      }
      setMsg({
        tone: 'success',
        text: t('تم تغيير كلمة المرور بنجاح. يُرجى تسجيل الدخول مجدداً.', 'Password updated. Please sign in again.'),
      });
      setTimeout(() => {
        router.push('/login');
        router.refresh();
      }, 1200);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="ph-card" style={{ maxWidth: 520 }}>
      <h2 className="ph-card-title">{t('تغيير كلمة المرور', 'Change Password')}</h2>
      {msg && (
        <div className="ph-alert" data-tone={msg.tone}>
          {msg.text}
        </div>
      )}
      <label className="ph-label">
        <span>{t('كلمة المرور الحالية', 'Current password')}</span>
        <input
          type="password"
          className="ph-input"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
        />
      </label>
      <label className="ph-label">
        <span>{t('كلمة المرور الجديدة (10 أحرف على الأقل)', 'New password (min 10 chars)')}</span>
        <input
          type="password"
          className="ph-input"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          required
          minLength={10}
        />
      </label>
      <label className="ph-label">
        <span>{t('تأكيد كلمة المرور الجديدة', 'Confirm new password')}</span>
        <input
          type="password"
          className="ph-input"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          minLength={10}
        />
      </label>
      <div>
        <button type="submit" className="ph-btn-primary" disabled={busy}>
          {busy ? t('جارٍ التحديث…', 'Updating…') : t('تحديث كلمة المرور', 'Update password')}
        </button>
      </div>
    </form>
  );
}

export function DownloadAppView() {
  const { t } = useLocale();
  return (
    <div className="ph-auth-stage">
      <main className="ph-auth-card" style={{ maxWidth: 620 }}>
        <AuthTopControls />
        <div>
          <span className="ph-page-kicker">
            <Smartphone size={14} aria-hidden="true" />
            {t('تطبيق PHANTOMS للهاتف والويب', 'PHANTOMS Mobile & PWA')}
          </span>
          <h1 className="ph-page-title">{t('ثبّت PHANTOMS على جهازك', 'Install PHANTOMS on your device')}</h1>
          <p className="ph-page-desc">
            {t(
              'يعمل PHANTOMS كتطبيق ويب متقدم (PWA) مع إشعارات فورية على Android و iOS والكمبيوتر، بالإضافة لتطبيق Android APK.',
              'PHANTOMS runs as an installable PWA with Web Push notifications on Android, iOS, and Desktop, plus a Capacitor Android APK.',
            )}
          </p>
        </div>

        <div className="ph-grid-2">
          <div className="ph-card" style={{ padding: 16 }}>
            <h2 className="ph-card-title">{t('تطبيق أندرويد (APK)', 'Android APK')}</h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              {t(
                'حمّل أحدث نسخة APK رسمية من إصدارات PHANTOMS.',
                'Download the latest signed PHANTOMS Android release.',
              )}
            </p>
            <a
              href="https://github.com/TheSeifDev/dashboard-phantoms/releases/latest"
              target="_blank"
              rel="noopener noreferrer"
              className="ph-btn-primary"
            >
              <Download size={15} aria-hidden="true" />
              <span>{t('تحميل APK', 'Download APK')}</span>
            </a>
          </div>

          <div className="ph-card" style={{ padding: 16 }}>
            <h2 className="ph-card-title">{t('التثبيت المباشر (PWA)', 'Install as PWA')}</h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)' }}>
              {t(
                'افتح قائمة المتصفح (Chrome أو Safari) واختر "إضافة إلى الشاشة الرئيسية".',
                'Open your browser menu (Chrome / Safari) and choose "Add to Home Screen".',
              )}
            </p>
            <Link href="/login" className="ph-btn-secondary">
              {t('فتح المنصة الآن', 'Open Web App')}
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
