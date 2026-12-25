import type { UserId } from './identity.ts';
import { selectWorkspace } from './workspaces.ts';
import type { Principal, WorkspaceRef } from './workspaces.ts';

export interface VerifiedSession {
  userId: UserId;
  sessionId: string;
  expiresAt: number;
  epoch: number;
}

export interface WorkspaceSession {
  verified: VerifiedSession;
  activeWorkspace: WorkspaceRef | null;
}

export type SessionCheck = 'active' | 'expired' | 'stale' | 'identity_mismatch' | 'missing';

/** One owner for the target session. The legacy Vite clients are not changed here. */
export class SessionOwner {
  private current: WorkspaceSession | null = null;

  accept(verified: VerifiedSession, now: number): SessionCheck {
    if (verified.expiresAt <= now) return 'expired';
    if (!verified.userId || !verified.sessionId) return 'missing';
    if (this.current && verified.epoch < this.current.verified.epoch) return 'stale';
    if (this.current && verified.epoch === this.current.verified.epoch && verified.userId !== this.current.verified.userId) {
      return 'identity_mismatch';
    }
    const retainWorkspace = this.current?.verified.userId === verified.userId
      && this.current.verified.sessionId === verified.sessionId;
    this.current = { verified, activeWorkspace: retainWorkspace ? this.current?.activeWorkspace ?? null : null };
    return 'active';
  }

  inspect(now: number): SessionCheck {
    if (!this.current) return 'missing';
    if (this.current.verified.expiresAt <= now) return 'expired';
    return 'active';
  }

  snapshot(now: number): WorkspaceSession | null {
    return this.inspect(now) === 'active' ? this.current : null;
  }

  setWorkspace(principal: Principal, workspace: WorkspaceRef, now: number): boolean {
    if (!this.current || this.inspect(now) !== 'active' || principal.userId !== this.current.verified.userId) return false;
    const selected = selectWorkspace(principal, workspace);
    if (!selected) return false;
    this.current = { ...this.current, activeWorkspace: { kind: selected.kind, teamId: selected.teamId } };
    return true;
  }

  revoke(): void { this.current = null; }

  /** Recovery establishes a fresh verified session and clears the previous workspace. */
  recover(verified: VerifiedSession, now: number): SessionCheck {
    this.revoke();
    return this.accept(verified, now);
  }
}

