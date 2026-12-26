import { Suspense } from 'react';
import { RecoveryView } from '../../src/next/components/AuthViews';

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <RecoveryView />
    </Suspense>
  );
}
