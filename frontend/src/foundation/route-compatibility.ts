export type TargetWorkspaceRoute =
  | '/member'
  | '/team/:teamId/overview'
  | '/admin/overview';

/** Documentation-level route map used by migration adapters; existing routes remain unchanged. */
export const LEGACY_TO_TARGET_ROUTES: Readonly<Record<string, TargetWorkspaceRoute>> = {
  '/portal': '/member',
  '/portal/projects': '/member',
  '/team/:teamId': '/team/:teamId/overview',
  '/admin': '/admin/overview',
  '/admin/dashboard': '/admin/overview',
};

