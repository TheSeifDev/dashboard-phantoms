'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CalendarCheck,
  CheckCircle2,
  ExternalLink,
  GitBranch,
  LayoutGrid,
  List,
  Search,
  Users,
} from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import type { DirectoryMemberCard, TeamDirectorySnapshot } from '../server/team-directory-data';
import { compareDirectoryScore } from './team-directory-sort';

function taskStateLabel(state: string, t: (ar: string, en: string) => string): string {
  const labels: Record<string, [string, string]> = {
    assigned: ['مُكلَّفة', 'Assigned'],
    started: ['بدأت', 'Started'],
    in_progress: ['قيد التنفيذ', 'In progress'],
    submitted: ['تم التسليم', 'Submitted'],
    under_review: ['تحت المراجعة', 'Under review'],
    reviewed: ['تمت المراجعة', 'Reviewed'],
    revision_requested: ['مطلوب تعديل', 'Revision requested'],
    changes_requested: ['مطلوب تعديل', 'Changes requested'],
    approved: ['معتمدة', 'Approved'],
    rejected: ['مرفوضة', 'Rejected'],
    cancelled: ['ملغاة', 'Cancelled'],
    unknown: ['غير معروفة', 'Unknown'],
  };
  const [ar, en] = labels[state] ?? labels.unknown;
  return t(ar, en);
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || 'PH';
}

function MemberAvatar({ member }: { member: DirectoryMemberCard }) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const showImage = Boolean(member.githubAvatarUrl && !broken);

  return (
    <div className="ph-dir-avatar-wrap">
      {showImage ? (
        <img
          src={member.githubAvatarUrl!}
          alt={member.fullName}
          width={46}
          height={46}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="ph-dir-avatar-img"
          style={{ opacity: loaded ? 1 : 0.25, transition: 'opacity 180ms ease' }}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="ph-dir-avatar-fallback" aria-hidden="true">
          {initials(member.fullName)}
        </span>
      )}
      <span
        className="ph-dir-status-dot"
        data-status={member.status}
        title={member.status}
      />
    </div>
  );
}

export function TeamDirectoryView({
  snapshot,
  teamScopeId,
}: {
  snapshot: TeamDirectorySnapshot;
  teamScopeId?: string;
}) {
  const { t } = useLocale();
  const [query, setQuery] = useState('');
  const [selectedTeam, setSelectedTeam] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'busy' | 'inactive'>('all');
  const [sortBy, setSortBy] = useState<'rank' | 'score' | 'completed' | 'attendance' | 'name'>(
    snapshot.canViewRanking ? 'rank' : 'name',
  );
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('cards');
  const [grouped, setGrouped] = useState<boolean>(!teamScopeId);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matching = snapshot.members.filter((m) => {
      if (selectedTeam !== 'all' && (m.teamId ?? 'general') !== selectedTeam) return false;
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (!q) return true;
      return (
        m.fullName.toLowerCase().includes(q) ||
        m.teamName.toLowerCase().includes(q) ||
        m.track.toLowerCase().includes(q) ||
        (m.githubHandle?.toLowerCase().includes(q) ?? false) ||
        (m.academicId?.toLowerCase().includes(q) ?? false) ||
        (m.email?.toLowerCase().includes(q) ?? false)
      );
    });
    const seen = new Set<string>();
    const list = matching.filter((m) => {
      const key = JSON.stringify([m.teamId ?? 'general', m.id]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'score':
          return compareDirectoryScore(a, b);
        case 'completed':
          return b.completedCount - a.completedCount;
        case 'attendance':
          return b.attendanceCount - a.attendanceCount;
        case 'name':
          return a.fullName.localeCompare(b.fullName);
        default:
          return (a.rank ?? 9999) - (b.rank ?? 9999) || b.performanceScore - a.performanceScore;
      }
    });
  }, [snapshot.members, query, selectedTeam, statusFilter, sortBy]);

  const groups = useMemo(() => {
    if (!grouped) {
      return [{ id: 'all', name: t('جميع الأعضاء', 'All Members'), members: filtered }];
    }
    const map = new Map<string, { id: string; name: string; members: DirectoryMemberCard[] }>();
    for (const m of filtered) {
      const key = m.teamId ?? 'general';
      let g = map.get(key);
      if (!g) {
        g = { id: key, name: m.teamName, members: [] };
        map.set(key, g);
      }
      g.members.push(m);
    }
    return Array.from(map.values());
  }, [filtered, grouped, t]);

  const activeCount = snapshot.members.filter((m) => m.status !== 'inactive').length;
  const linkedGithubCount = snapshot.members.filter((m) => Boolean(m.githubHandle)).length;
  const avgProgress =
    snapshot.members.length > 0
      ? Math.round(
          snapshot.members.reduce((sum, m) => sum + m.progressPct, 0) / snapshot.members.length,
        )
      : 0;

  const tasksBaseHref = teamScopeId ? `/team/${teamScopeId}/tasks` : '/admin/tasks';

  return (
    <div className="ph-page" data-testid="team-directory">
      <section className="ph-page-header">
        <div>
          <span className="ph-page-kicker">
            <Users size={14} aria-hidden="true" />
            {t('دليل الفريق والأعضاء', 'Team Directory')}
          </span>
          <h1 className="ph-page-title">{t('أعضاء PHANTOMS', 'PHANTOMS Team Directory')}</h1>
          <p className="ph-page-desc">
            {t(
              'عرض تفاعلي للأعضاء بصور GitHub، عبء العمل، المهام الحالية، الأداء، والترتيب مع حماية خصوصية البيانات.',
              'Real-time member directory with GitHub avatars, workload progress, active tasks, rankings, and attendance.',
            )}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="ph-tab"
            data-active={viewMode === 'cards' ? 'true' : 'false'}
            onClick={() => setViewMode('cards')}
            aria-label={t('عرض البطاقات', 'Card view')}
          >
            <LayoutGrid size={15} aria-hidden="true" />
            <span>{t('بطاقات', 'Cards')}</span>
          </button>
          <button
            type="button"
            className="ph-tab"
            data-active={viewMode === 'list' ? 'true' : 'false'}
            onClick={() => setViewMode('list')}
            aria-label={t('عرض القائمة', 'List view')}
          >
            <List size={15} aria-hidden="true" />
            <span>{t('قائمة', 'List')}</span>
          </button>
        </div>
      </section>

      <section className="ph-kpi-grid">
        <div className="ph-kpi-card" data-tone="primary">
          <span className="ph-kpi-label">{t('إجمالي الأعضاء', 'Total Members')}</span>
          <strong className="ph-kpi-value">{snapshot.members.length}</strong>
        </div>
        <div className="ph-kpi-card" data-tone="success">
          <span className="ph-kpi-label">{t('الأعضاء النشطون', 'Active Members')}</span>
          <strong className="ph-kpi-value">{activeCount}</strong>
        </div>
        <div className="ph-kpi-card">
          <span className="ph-kpi-label">{t('حسابات GitHub المربوطة', 'GitHub Linked')}</span>
          <strong className="ph-kpi-value">{linkedGithubCount}</strong>
        </div>
        {snapshot.canManageTasks && (
          <div className="ph-kpi-card" data-tone="primary">
            <span className="ph-kpi-label">{t('متوسط إنجاز المهام', 'Avg Task Progress')}</span>
            <strong className="ph-kpi-value">{avgProgress}%</strong>
          </div>
        )}
      </section>

      <section className="ph-card" style={{ gap: 12 }}>
        <div className="ph-dir-toolbar">
          <label className="ph-dir-search-box" aria-label={t('بحث عن عضو', 'Search members')}>
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('ابحث بالاسم، الفريق، المسار، أو GitHub…', 'Search by name, team, track, or GitHub…')}
            />
          </label>

          <select
            className="ph-select"
            style={{ width: 'auto', minWidth: 145 }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            aria-label={t('تصفية بالحالة', 'Filter by status')}
          >
            <option value="all">{t('كل الحالات', 'All statuses')}</option>
            <option value="active">{t('نشط', 'Active')}</option>
            {snapshot.canManageTasks && <option value="busy">{t('مشغول (3+ مهام)', 'High workload')}</option>}
            <option value="inactive">{t('غير نشط', 'Inactive')}</option>
          </select>

          <select
            className="ph-select"
            style={{ width: 'auto', minWidth: 155 }}
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label={t('ترتيب حسب', 'Sort by')}
          >
            {snapshot.canViewRanking && <option value="rank">{t('الترتيب العام', 'Sort: Rank')}</option>}
            {snapshot.canViewRanking && <option value="score">{t('نقاط الأداء', 'Sort: Performance')}</option>}
            {snapshot.canManageTasks && <option value="completed">{t('المهام المكتملة', 'Sort: Completed')}</option>}
            <option value="attendance">{t('الحضور', 'Sort: Attendance')}</option>
            <option value="name">{t('الاسم', 'Sort: Name')}</option>
          </select>

          {!teamScopeId && (
            <button
              type="button"
              className="ph-btn-secondary"
              style={{ padding: '8px 13px', fontSize: 13 }}
              onClick={() => setGrouped((g) => !g)}
            >
              {grouped ? t('عرض مجمّع حسب الفريق', 'Grouped by Team') : t('عرض موحّد', 'Flat List')}
            </button>
          )}
        </div>

        {!teamScopeId && snapshot.teams.length > 0 && (
          <div className="ph-tabs" role="tablist" aria-label={t('تصفية حسب الفريق', 'Filter by team')}>
            <button
              type="button"
              className="ph-tab"
              data-active={selectedTeam === 'all' ? 'true' : 'false'}
              onClick={() => setSelectedTeam('all')}
            >
              {t('الكل', 'All')} ({snapshot.members.length})
            </button>
            {snapshot.teams.map((team) => (
              <button
                key={team.id}
                type="button"
                className="ph-tab"
                data-active={selectedTeam === team.id ? 'true' : 'false'}
                onClick={() => setSelectedTeam(team.id)}
              >
                {team.name}
              </button>
            ))}
          </div>
        )}
      </section>

      {filtered.length === 0 ? (
        <section className="ph-card" style={{ textAlign: 'center', padding: '36px 20px' }}>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontWeight: 600 }}>
            {t('لا يوجد أعضاء مطابقون لخيارات البحث الحالية.', 'No members match your current filters.')}
          </p>
        </section>
      ) : (
        groups.map((group) => (
          <section key={group.id} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <h2 className="ph-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span>{group.name}</span>
                <span className="ph-badge" data-tone="primary">{group.members.length}</span>
              </h2>
            </div>

            {viewMode === 'cards' ? (
              <div className="ph-dir-grid">
                {group.members.map((member) => (
                  <article key={member.id} className="ph-member-card">
                    <div className="ph-member-card-head">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                        <MemberAvatar member={member} />
                        <div style={{ minWidth: 0 }}>
                          {snapshot.canManageTasks ? (
                            <Link
                              href={`${tasksBaseHref}?member=${member.id}`}
                              className="ph-member-name-link"
                              data-testid={`directory-member-link-${member.id}`}
                            >
                              <h3 className="ph-member-name">{member.fullName}</h3>
                            </Link>
                          ) : (
                            <h3 className="ph-member-name">{member.fullName}</h3>
                          )}
                          <p className="ph-member-sub">
                            {member.track} • {member.role}
                          </p>
                        </div>
                      </div>
                      {snapshot.canViewRanking && member.rank !== null && (
                        <span className="ph-badge" data-tone="primary">
                          <Award size={12} aria-hidden="true" />#{member.rank}
                        </span>
                      )}
                    </div>

                    {snapshot.canManageTasks && (
                      <div className="ph-member-progress-block">
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, fontWeight: 700 }}>
                          <span style={{ color: 'var(--text-muted)' }}>
                            {t('تقدّم المهام', 'Task Progress')}
                          </span>
                          <span style={{ color: 'var(--text)' }}>{member.progressPct}%</span>
                        </div>
                        <div className="ph-progress-track" aria-hidden="true">
                          <div className="ph-progress-fill" style={{ width: `${member.progressPct}%` }} />
                        </div>
                      </div>
                    )}

                    {snapshot.canManageTasks && (
                      <div className="ph-member-current-task ph-member-active-tasks" data-testid="team-member-active-tasks">
                        <strong>{t('المهام النشطة', 'Active tasks')} ({member.inProgressCount})</strong>
                        {member.activeTasks.length ? member.activeTasks.slice(0, 3).map((task) => {
                          const detailHref = task.source === 'work'
                            ? `${teamScopeId ? `/team/${teamScopeId}` : '/admin'}/tasks/${encodeURIComponent(task.assignmentId)}`
                            : null;
                          const title = task.overdue ? `${task.title} · ${t('متأخرة', 'Overdue')}` : task.title;
                          return (
                            <div key={task.assignmentId} className="ph-member-active-task-row">
                              {detailHref ? <Link href={detailHref} title={title}>{task.title}</Link> : <span title={title}>{task.title}</span>}
                              <span className="ph-badge" data-tone={task.overdue ? 'danger' : task.state === 'under_review' ? 'warning' : 'primary'}>
                                {taskStateLabel(task.state, t)}
                              </span>
                            </div>
                          );
                        }) : <span className="ph-task-empty-label">{t('لا توجد مهام نشطة', 'No active tasks')}</span>}
                        {member.inProgressCount > 3 && <span className="ph-task-empty-label">+{member.inProgressCount - 3} {t('مهام أخرى', 'more tasks')}</span>}
                      </div>
                    )}

                    <div className="ph-member-metrics">
                      {snapshot.canManageTasks && (
                        <>
                          <span title={t('مكتمل', 'Completed')}>
                            <CheckCircle2 size={13} aria-hidden="true" /> {member.completedCount}
                          </span>
                          <span title={t('متأخر', 'Overdue')} style={{ color: member.overdueCount > 0 ? 'var(--danger)' : undefined }}>
                            <AlertTriangle size={13} aria-hidden="true" /> {member.overdueCount}
                          </span>
                        </>
                      )}
                      <span title={t('الحضور', 'Attendance')}>
                        <CalendarCheck size={13} aria-hidden="true" /> {member.attendanceCount}
                      </span>
                      {snapshot.canViewRanking && (
                        <span title={t('نقاط المهام من السجل الموحد', 'Canonical task score')}>
                          <Award size={13} aria-hidden="true" /> {member.performanceScore > 0 ? '+' : ''}{member.performanceScore} {t('نقطة', 'pts')}
                        </span>
                      )}
                    </div>

                    {(member.academicId || member.email) && (
                      <div className="ph-member-private">
                        {member.academicId && <span>ID: {member.academicId}</span>}
                        {member.email && <span dir="ltr">{member.email}</span>}
                      </div>
                    )}

                    <div className="ph-member-card-foot">
                      {member.githubHandle ? (
                        <a
                          href={`https://github.com/${encodeURIComponent(member.githubHandle)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ph-member-gh-link"
                        >
                          <GitBranch size={13} aria-hidden="true" />
                          <span dir="ltr">@{member.githubHandle}</span>
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {t('GitHub غير مربوط', 'No GitHub linked')}
                        </span>
                      )}
                      {snapshot.canManageTasks && (
                        <Link
                          href={`${tasksBaseHref}?member=${member.id}`}
                          className="ph-member-action"
                          data-testid={`directory-member-tasks-${member.id}`}
                        >
                          {t('المهام', 'Tasks')}
                        </Link>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <ul className="ph-list">
                {group.members.map((member) => (
                  <li key={member.id} className="ph-list-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                      <MemberAvatar member={member} />
                      <div style={{ minWidth: 0 }}>
                        {snapshot.canManageTasks ? (
                          <Link
                            href={`${tasksBaseHref}?member=${member.id}`}
                            className="ph-member-name-link"
                            data-testid={`directory-member-list-link-${member.id}`}
                          >
                            <strong style={{ display: 'block', fontSize: 14 }}>{member.fullName}</strong>
                          </Link>
                        ) : (
                          <strong style={{ display: 'block', fontSize: 14 }}>{member.fullName}</strong>
                        )}
                        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {member.teamName} • {member.track}
                          {member.githubHandle ? ` • @${member.githubHandle}` : ''}
                          {member.academicId ? ` • ID ${member.academicId}` : ''}
                        </span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      {snapshot.canManageTasks && (
                        <>
                          <Link
                            href={`${tasksBaseHref}?member=${member.id}`}
                            className="ph-member-action"
                          >
                            {t('المهام', 'Tasks')}
                          </Link>
                          <span className="ph-badge" data-tone="primary">{member.progressPct}%</span>
                          <span className="ph-badge" data-tone="success">
                            {member.completedCount}/{member.totalAssigned}
                          </span>
                          {member.overdueCount > 0 && (
                            <span className="ph-badge" data-tone="danger">
                              {member.overdueCount} {t('متأخر', 'overdue')}
                            </span>
                          )}
                        </>
                      )}
                      {snapshot.canViewRanking && (
                        <>
                          <span className="ph-badge" data-tone={member.performanceScore < 0 ? 'danger' : 'primary'}>{member.performanceScore > 0 ? '+' : ''}{member.performanceScore} pts</span>
                          {member.rank !== null && <span className="ph-badge">#{member.rank}</span>}
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))
      )}
    </div>
  );
}
