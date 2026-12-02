import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Camera, CameraOff, CheckCircle2, QrCode, ScanLine, TriangleAlert, UserX } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { useLocale } from '../../i18n/useLocale';
import type { MarkAttendanceResult } from './types';

interface Props {
  meetingTitle: string;
  disabled?: boolean;
  onMark: (code: string) => Promise<MarkAttendanceResult>;
  onMarked?: () => void;
}

type Feedback =
  | { tone: 'ok' | 'warn' | 'bad'; message: string }
  | null;

function canAutoFocusScannerInput(): boolean {
  return typeof window !== 'undefined'
    && window.innerWidth >= 768
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(pointer: fine)').matches;
}

function errorName(cause: unknown): string {
  return typeof cause === 'object' && cause !== null && 'name' in cause
    ? String((cause as { name?: unknown }).name ?? '')
    : '';
}

export function MeetingScanPanel({ meetingTitle, disabled, onMark, onMarked }: Props) {
  const { t } = useLocale();
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const cameraRequestRef = useRef(0);
  const busyRef = useRef(false);
  const lastCodeRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const releaseCamera = () => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    const video = videoRef.current;
    const stream = video?.srcObject as MediaStream | null;
    stream?.getTracks().forEach((track) => track.stop());
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  };

  const stopCamera = () => {
    cameraRequestRef.current += 1;
    releaseCamera();
    setCameraOn(false);
    setCameraStarting(false);
  };

  useEffect(() => () => {
    cameraRequestRef.current += 1;
    releaseCamera();
  }, []);

  useEffect(() => {
    if (!disabled && canAutoFocusScannerInput()) inputRef.current?.focus();
  }, [disabled, meetingTitle]);

  const describe = (result: MarkAttendanceResult) => {
    if (result.status === 'marked') {
      const name = result.member?.full_name ?? '—';
      const outside = result.expected === false ? t(' — مش من جمهور الاجتماع', ' — not in this meeting’s audience') : '';
      return { tone: 'ok' as const, message: t(`تم تسجيل حضور ${name}${outside}`, `${name} checked in${outside}`) };
    }
    if (result.status === 'duplicate') {
      return { tone: 'warn' as const, message: t(`${result.member?.full_name ?? 'العضو'} مسجل حضور قبل كده.`, `${result.member?.full_name ?? 'This member'} is already checked in.`) };
    }
    if (result.status === 'not_found') {
      return { tone: 'bad' as const, message: t(`مفيش عضو بالكود ${result.code ?? ''}. جرّب الرقم الأكاديمي يدوي.`, `No member matches ${result.code ?? 'that code'}. Try the academic number manually.`) };
    }
    if (result.status === 'cancelled') {
      return { tone: 'bad' as const, message: t('الاجتماع ملغي — مش بنسجل حضور.', 'This meeting is cancelled — check-in is closed.') };
    }
    return { tone: 'warn' as const, message: t('اكتب أو امسح كود الـQR الأول.', 'Enter or scan a QR code first.') };
  };

  const submitCode = async (raw: string) => {
    const value = raw.trim();
    if (!value || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await onMark(value);
      setFeedback(describe(result));
      setCode('');
      if (result.status === 'marked') onMarked?.();
    } catch (cause) {
      setFeedback({ tone: 'bad', message: cause instanceof Error ? cause.message : t('معرفناش نسجل الحضور.', 'Could not record attendance.') });
    } finally {
      busyRef.current = false;
      setBusy(false);
      if (canAutoFocusScannerInput()) window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitCode(code);
  };

  const startCamera = async () => {
    setCameraError('');
    if (window.isSecureContext === false && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
      setCameraError(t('الكاميرا محتاجة فتح المنصة من رابط HTTPS آمن.', 'Camera access requires opening the app over a secure HTTPS connection.'));
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setCameraError(t('المتصفح لا يتيح الكاميرا هنا. حدّث المتصفح أو استخدم الإدخال اليدوي.', 'This browser does not expose camera access here. Update the browser or use manual entry.'));
      return;
    }

    const requestId = cameraRequestRef.current + 1;
    cameraRequestRef.current = requestId;
    setCameraStarting(true);
    try {
      const video = videoRef.current;
      if (!video) throw new Error('Scanner preview is unavailable.');
      const { BrowserQRCodeReader } = await import('@zxing/browser');
      const reader = new BrowserQRCodeReader(undefined, {
        delayBetweenScanAttempts: 150,
        delayBetweenScanSuccess: 700,
      });
      const controls = await reader.decodeFromVideoDevice(undefined, video, (result) => {
        const raw = result?.getText().trim() ?? '';
        if (!raw || busyRef.current) return;
        const now = Date.now();
        if (raw === lastCodeRef.current.code && now - lastCodeRef.current.at <= 4000) return;
        lastCodeRef.current = { code: raw, at: now };
        void submitCode(raw);
      });
      if (requestId !== cameraRequestRef.current) {
        controls.stop();
        return;
      }
      controlsRef.current = controls;
      setCameraOn(true);
    } catch (cause) {
      if (requestId !== cameraRequestRef.current) return;
      releaseCamera();
      setCameraOn(false);
      const name = errorName(cause);
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(t('صلاحية الكاميرا مرفوضة. اسمح للمتصفح باستخدامها من إعدادات الموقع ثم جرّب تاني.', 'Camera permission was denied. Allow camera access in the site settings and try again.'));
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(t('ملقيناش كاميرا متاحة على الجهاز. استخدم الإدخال اليدوي.', 'No camera was found on this device. Use manual entry.'));
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        setCameraError(t('الكاميرا مستخدمة في تطبيق تاني. اقفله وجرّب تاني.', 'The camera is in use by another app. Close it and try again.'));
      } else {
        setCameraError(t('مقدرناش نفتح الكاميرا. راجع صلاحيات الكاميرا أو استخدم الإدخال اليدوي.', 'Could not open the camera. Check camera permissions or use manual entry.'));
      }
    } finally {
      if (requestId === cameraRequestRef.current) setCameraStarting(false);
    }
  };

  const toneIcon = (() => {
    if (!feedback) return <ScanLine size={15} aria-hidden="true" />;
    if (feedback.tone === 'ok') return <CheckCircle2 size={15} aria-hidden="true" />;
    if (feedback.tone === 'bad') return <UserX size={15} aria-hidden="true" />;
    return <TriangleAlert size={15} aria-hidden="true" />;
  })();

  return (
    <section className="mtg-scan" aria-label={t('تسجيل الحضور بالـQR', 'QR check-in')}>
      <div className="mtg-scan-title">
        <span><QrCode size={16} aria-hidden="true" /> {t('سكان الحضور', 'Attendance scanner')}</span>
        <small>{t('امسح QR العضو أو اكتب رقمه الأكاديمي.', 'Scan the member QR or type the academic number.')}</small>
      </div>
      <form className="mtg-scan-form" onSubmit={submit}>
        <input
          ref={inputRef}
          className="mtg-scan-input"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder={t('الرقم الأكاديمي', 'Academic number')}
          inputMode="text"
          autoComplete="off"
          dir="ltr"
          aria-label={t('الرقم الأكاديمي أو كود الـQR', 'Academic number or QR code')}
          disabled={disabled || busy}
        />
        <Button type="submit" icon={<ScanLine size={16} aria-hidden="true" />} isLoading={busy} disabled={disabled || code.trim().length === 0}>
          {t('تسجيل', 'Check in')}
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon={cameraOn ? <CameraOff size={16} aria-hidden="true" /> : <Camera size={16} aria-hidden="true" />}
          onClick={() => { if (cameraOn) stopCamera(); else void startCamera(); }}
          disabled={disabled || busy || cameraStarting}
          isLoading={cameraStarting}
          loadingText={t('بيفتح...', 'Opening…')}
        >
          {cameraOn ? t('قفل الكاميرا', 'Stop camera') : t('كاميرا', 'Camera')}
        </Button>
      </form>
      <div className={`mtg-scan-feedback${feedback ? ` mtg-scan-feedback--${feedback.tone}` : ''}`} role="status" aria-live="polite">
        {toneIcon}
        <span>{feedback?.message ?? t('جاهز للتسجيل — كل عملية بتتسجل باسم الوقت والطريقة.', 'Ready — every check-in stores its time and method.')}</span>
      </div>
      {cameraError && <p className="mtg-scan-feedback mtg-scan-feedback--warn" role="alert">{cameraError}</p>}
      <div className="mtg-scan-camera" hidden={!cameraOn} aria-hidden={!cameraOn}>
        <video ref={videoRef} autoPlay muted playsInline aria-label={t('كاميرا السكان', 'Scanner camera')} />
        <p className="mtg-help">{t('وجّه الكاميرا ناحية كود الـQR — التسجيل تلقائي.', 'Point the camera at the QR code — check-in is automatic.')}</p>
      </div>
    </section>
  );
}
