import { getDeviceToken, useAuthStore } from '../store/auth.ts';

export interface LegacyViteAuthSnapshot {
  adminUserId: string | null;
  memberId: number | null;
  memberEmail: string | null;
  deviceTokenPresent: boolean;
}

/** Read-only adapter for the existing Vite auth state; it performs no session changes. */
export function readLegacyAuthSnapshot(): LegacyViteAuthSnapshot {
  const state = useAuthStore.getState();
  return {
    adminUserId: state.user?.id ?? null,
    memberId: state.currentMember?.id ?? null,
    memberEmail: state.currentMember?.email ?? null,
    deviceTokenPresent: getDeviceToken() !== null,
  };
}

