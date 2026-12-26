import { Suspense } from 'react';
import { RecoveryView } from '../../../src/next/components/AuthViews';

export default function MemberRecoveryPage() {
  return (
    <Suspense>
      <RecoveryView />
    </Suspense>
  );
}
