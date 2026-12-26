import { notFound } from 'next/navigation';
import { GatewayError } from './task-gateway';
import { productPage } from './product-data';
import { ProductView } from './product-view';
import { DashboardView } from './product-dashboard';
import { githubSnapshot } from './github-server';
import { PasswordForm } from './password-form';
import { JoinReview } from './join-review';
import { Invitations } from './invitations';

const tabs = ['overview','training','problems','contests','team','calendar','knowledge','analytics'];
export async function ProductRoute({ kind, section, teamId, tab, year, member }: { kind: string; section: string; teamId?: string; tab?: string; year?: string; member?: string }) {
  try {
    const result = await productPage(kind, section, teamId, tab);
    if (!section || section === 'dashboard') {
      if (member && (kind !== 'admin' || !/^[1-9]\d{0,15}$/.test(member) || !Number.isSafeInteger(Number(member)))) throw new GatewayError(404);
      // The existing insight RPC is global. Team workspaces must never render
      // that projection until a team-scoped contribution RPC exists.
      const github = kind === 'team' ? null : await githubSnapshot(year, member ? Number(member) : null).catch(error => {
        if (error instanceof GatewayError && [401,403,404].includes(error.status)) throw error;
        return null;
      });
      return <DashboardView workspace={result.workspace} panels={result.panels} github={github} />;
    }
    const icpcActions: Record<string,string[]> = kind === 'admin'
      ? result.icpcCanManage ? {problems:['icpc-problem','icpc-assign'],contests:['icpc-contest','icpc-admin-result'],
        calendar:['icpc-session'],knowledge:['icpc-note'],training:['icpc-topic']} : {}
      : {problems:['icpc-progress'],contests:['icpc-join','icpc-result'],team:['icpc-link','icpc-rating'],
        knowledge:['icpc-note'],training:['icpc-topic']};
    const title = section ? section.replaceAll('-', ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Overview';
    return <>{section === 'performance' && <div className="performance-intro">
      <strong>Performance records</strong>
      <p>Evaluations record grades and feedback. Notes provide context for decisions. Ranking shows the recorded contribution and bonus totals.</p>
      {kind === 'team' && result.workspace.permissions.includes('notes') &&
        <a href={`/team/${teamId}/notes`}>Open team notes</a>}
    </div>}<ProductView title={title} subtitle={result.workspace.label} panels={result.panels}
      editor={{ kind, teamId, section, initial: result.initial, choices: result.choices, initialByChoice:result.initialByChoice,
        ...(section === 'teams' && !result.workspace.permissions.includes('owner') ? {commandIds:[]} : {}),
        commandIds: section === 'icpc' ? icpcActions[tab ?? 'overview'] ?? [] : undefined }}
      recordBase={section === 'projects' ? '/member/projects' : section === 'web-projects' ? '/admin/web-projects/projects'
        : kind === 'admin' && section === 'teams' ? '/admin/teams' : undefined}
      tabs={section === 'icpc' ? tabs : undefined} activeTab={tabs.includes(tab ?? '') ? tab : 'overview'} />
      {kind === 'admin' && section === 'members' && result.workspace.permissions.includes('members') &&
        <div className="product-page"><p><a href="/admin/members/experience">Member experience preview</a></p>
          <Invitations members={result.choices.member ?? []} /><JoinReview /></div>}
      {kind === 'member' && section === 'settings' && <div className="product-page"><PasswordForm /></div>}</>;
  } catch (error) {
    if (error instanceof GatewayError && error.status === 404) notFound();
    if (error instanceof GatewayError && error.status === 401) return <main className="work-page"><h1>Session expired</h1><p>Your session ended. Sign in again to continue.</p><a href="/login">Sign in again</a></main>;
    if (error instanceof GatewayError && error.status === 403) return <main className="work-page"><h1>Access denied</h1><p>You do not have access to this workspace.</p><a href="/">Back to workspaces</a></main>;
    throw error;
  }
}
