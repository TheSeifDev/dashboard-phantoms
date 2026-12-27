'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Download,
  Eye,
  EyeOff,
  Flame,
  GitMerge,
  Globe,
  History,
  KeyRound,
  LockKeyhole,
  Mail,
  Moon,
  Smartphone,
  Sparkles,
  Sun,
  UserPlus,
} from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import { useThemeStore } from '../../store/theme';
import { LanguageToggle } from '../../i18n/LanguageToggle';
import { AuthHive } from '../../components/motion/AuthHive';
import { PhantomsLogo } from '../../components/brand/PhantomsLogo';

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
  const searchParams = useSearchParams();
  const { locale, dir, t } = useLocale();
  const { theme, toggle } = useThemeStore();
  const reason = searchParams.get('reason');
  const sessionNotice = reason === 'session_expired'
    ? t('انتهت الجلسة أو تم إبطالها. سجّل الدخول مرة أخرى للمتابعة.', 'Your session expired or was revoked. Sign in again to continue.')
    : reason === 'logout_unconfirmed'
      ? t('تم إنهاء الجلسة على هذا الجهاز، لكن تعذر تأكيد إبطالها لدى خدمة المصادقة.', 'This device was signed out, but the identity provider could not confirm revocation.')
      : reason === 'signed_out'
        ? t('تم تسجيل الخروج بنجاح.', 'You have been signed out successfully.')
        : null;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetch('/api/work/session', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return;
        const session = (await response.json()) as { authenticated?: boolean; defaultHref?: string };
        if (active && session.authenticated && typeof session.defaultHref === 'string') {
          router.replace(session.defaultHref);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError(
        t(
          'أدخل البريد الإلكتروني وكلمة المرور للمتابعة.',
          'Please enter both your email address and password.',
        ),
      );
      return;
    }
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
    } catch {
      setError(
        t(
          'تعذر الاتصال بالخادم حالياً. حاول مرة أخرى بعد لحظات.',
          'Unable to reach the server right now. Please try again shortly.',
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell" dir={dir} lang={locale}>
      <header className="auth-topbar">
        <Link className="auth-brand" href="/login" aria-label={t('PHANTOMS — الرئيسية', 'PHANTOMS — Home')}>
          <PhantomsLogo size="md" />
          <span className="sr-only">
            <strong>PHANTOMS</strong>
          </span>
        </Link>
        <span className="auth-topbar-caption">
          {t('نظام إدارة العمليات والتكليفات', 'Operations and task management')}
        </span>
        <div className="auth-controls">
          <LanguageToggle />
          <button
            type="button"
            onClick={toggle}
            className="auth-theme-toggle"
            aria-label={
              theme === 'dark'
                ? t('شغّل الوضع الفاتح', 'Switch to light mode')
                : t('شغّل الوضع الداكن', 'Switch to dark mode')
            }
          >
            {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
        </div>
      </header>

      <main className="auth-layout">
        <section className="auth-story" aria-label={t('عن PHANTOMS', 'About PHANTOMS')}>
          <div className="auth-story-copy-block">
            <p className="auth-eyebrow">
              DESIGN FROM THE SHADOW <span>•</span> IDEAS INTO IMPACT.
            </p>
            <h1>{t('فريق واحد. تأثير أبعد.', 'One team. Greater impact.')}</h1>
            <p className="auth-story-copy">
              {t(
                'وصّل الناس بالأفكار. نظّم المهام، وتابع الإنجاز مع PHANTOMS.',
                'Connect people and ideas. Organise tasks and track progress with PHANTOMS.',
              )}
            </p>
          </div>
          <AuthHive />
          <ul className="auth-features">
            <li>
              <i>
                <GitMerge size={15} aria-hidden="true" />
              </i>
              <span>{t('تسليمات المهام وGitHub في خلية واحدة', 'Task deliveries and GitHub in one hive')}</span>
            </li>
            <li>
              <i>
                <Flame size={15} aria-hidden="true" />
              </i>
              <span>{t('اللون يسخن كل ما زاد عدد المشاركين', 'Cells heat up as more people pitch in')}</span>
            </li>
            <li>
              <i>
                <History size={15} aria-hidden="true" />
              </i>
              <span>{t('سجل كامل لكل يوم بضغطة', 'Full history of any day in one click')}</span>
            </li>
          </ul>
        </section>

        <section className="auth-panel" aria-labelledby="auth-title">
          <div className="auth-heading">
            <span className="auth-badge">
              <Sparkles size={16} aria-hidden="true" />
              {t('مساحة العمل والتكليفات', 'Workspace and tasks')}
            </span>
            <h2 id="auth-title">{t('دخول أعضاء PHANTOMS', 'PHANTOMS sign-in')}</h2>
            <p>
              {t(
                'حساب واحد للأعضاء وقادة الفرق والإدارة — سيتم توجيهك تلقائياً لمساحاتك المصرح بها.',
                'One account for Members, Team Heads, Monitors, Admins, and Owners.',
              )}
            </p>
          </div>

          {sessionNotice && (
            <div className="auth-error" role="status" data-testid="session-reason">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{sessionNotice}</span>
            </div>
          )}

          {error && (
            <div className="auth-error" role="alert" data-testid="login-error">
              <AlertCircle size={18} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={onSubmit} method="post" className="auth-form" noValidate aria-busy={busy || undefined}>
            <label className="auth-field" htmlFor="member-email">
              {t('البريد الإلكتروني', 'Email address')}
              <span className="auth-input-wrap">
                <Mail size={17} aria-hidden="true" />
                <input
                  id="member-email"
                  name="email"
                  type="email"
                  dir="ltr"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoComplete="email"
                  required
                  maxLength={254}
                  placeholder="name@phantoms.com"
                  value={email}
                  disabled={busy}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                />
              </span>
            </label>

            <label className="auth-field" htmlFor="member-password">
              {t('كلمة المرور', 'Password')}
              <span className="auth-input-wrap">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  id="member-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  dir="ltr"
                  autoComplete="current-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  placeholder="••••••••"
                  value={password}
                  disabled={busy}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  data-testid="login-password-toggle"
                  disabled={busy}
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={
                    showPassword
                      ? t('إخفاء كلمة المرور', 'Hide password')
                      : t('إظهار كلمة المرور', 'Show password')
                  }
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </span>
            </label>

            <button type="submit" className="auth-submit" disabled={busy} aria-busy={busy || undefined}>
              <span>{busy ? t('بنتحقق بأمان…', 'Verifying securely…') : t('تسجيل الدخول', 'Sign in')}</span>
              {!busy && <ArrowLeft size={18} aria-hidden="true" />}
            </button>

            {busy && (
              <p
                className="-mt-2 text-center text-xs leading-5 text-[var(--text-muted)]"
                role="status"
                aria-live="polite"
              >
                {t(
                  'جارٍ التحقق من بيانات الدخول والصلاحيات. سيستغرق ذلك لحظات.',
                  'Checking your credentials and workspace access. This will take a moment.',
                )}
              </p>
            )}
          </form>

          <div className="auth-footer">
            <div className="grid gap-2 text-center text-sm text-[var(--text-2)]">
              <Link className="auth-inline-link justify-center" href="/forgot-password">
                {t('نسيت كلمة المرور؟', 'Forgot your password?')}
              </Link>
              <Link className="auth-inline-link justify-center" href="/join">
                {t('لديك دعوة؟ إنشاء كلمة مرور', 'Have an invitation? Set a password')}
              </Link>
              <Link className="auth-inline-link justify-center" href="/download">
                {t('تطبيق PHANTOMS للموبايل (أندرويد و iOS)', 'Get the PHANTOMS app (Android & iOS)')}
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="auth-page-footer" dir="ltr" lang="en">
        DESIGN FROM THE SHADOW <span>•</span> IDEAS INTO IMPACT. <strong>© 2026 PHANTOMS</strong>
      </footer>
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
