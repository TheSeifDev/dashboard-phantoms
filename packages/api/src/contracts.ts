import type { IdentityContext, WorkspaceKind } from '../../domain/src/index.ts';
import type { DomainError } from './errors.ts';

export interface CommandContext {
  identity: IdentityContext;
  workspace: WorkspaceKind;
  teamId?: string;
  requestId: string;
}

export type ApiResult<T> =
  | { ok: true; data: T; requestId: string }
  | { ok: false; error: DomainError; requestId: string };

export interface CompatibilityBoundary<LegacySnapshot, LegacyClient> {
  readSnapshot(): LegacySnapshot;
  client: LegacyClient;
}

