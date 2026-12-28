'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import {
  ArrowUpLeft,
  ArrowUpRight,
  AlertTriangle,
  Bot,
  CalendarClock,
  ClipboardList,
  Clock3,
  UserRoundPlus,
} from 'lucide-react';
import { PhantomsSymbol } from '../../components/brand/PhantomsLogo';
import { useReveal } from '../../components/motion/AnimatedNumber';
import { ErrorState } from '../../components/ui/ErrorState';
import { DashboardMetricsGrid, type MetricSeries } from '../../features/dashboard/DashboardMetrics';
import { DayHistoryDrawer } from '../../features/dashboard/DayHistoryDrawer';

const DashboardWidgetsInner = dynamic(
  () => import('../../features/dashboard/DashboardWidgets').then((mod) => mod.DashboardWidgetsInner),
  { ssr: false },
);
import { readGithubSyncPreference, writeGithubSyncPreference } from '../../features/dashboard/github';
import { GithubMark } from '../../features/dashboard/GithubMark';
import { HeroHexCluster } from '../../features/dashboard/HeroHexCluster';
import { getDashboardMetrics, withCanonicalTaskStats } from '../../features/dashboard/metrics';
import type { CanonicalTaskGroup, DashboardTaskStats } from '../server/tasks-types';
import {
  CONTRIBUTION_TIMEZONE,
  contributionCoverageDate,
  type TaskContributions,
} from '../../features/dashboard/taskContributions';
import { TaskStreakHeatmap, type PersonInfo } from '../../features/dashboard/TaskStreakHeatmap';
import {
  bucketSeries,
  buildTeamActivity,
  cairoDayOf,
  cumulativeSeries,
  recordsOnDay,
} from '../../features/dashboard/teamActivity';
import { useGithubLinks, useGithubTeamCalendars } from '../../features/dashboard/useGithubTeam';
import { useCompactViewport } from '../../hooks/useMediaQuery';
import { useLocale } from '../../i18n/useLocale';
import type { Member, Note } from '../../types/db';

function QuickAction({
  label,
  icon,
  onClick,
  tone = 'neutral',
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  tone?: 'primary' | 'neutral';
}) {
  const { dir } = useLocale();
  const Arrow = dir === 'rtl' ? ArrowUpLeft : ArrowUpRight;
  return (
    <button
      type="button"
      className={`dashboard-quick-action dashboard-quick-action-${tone} ${tone === 'primary' ? 'btn-shine' : ''}`}
      onClick={onClick}
      data-magnetic="0.22"
    >
      <span className="dashboard-quick-action-icon" aria-hidden="true">
        {icon}
      </span>
      <span>{label}</span>
      <Arrow size={14} aria-hidden="true" />
    </button>
  );
}

function greeting(t: (arabic: string, english: string) => string, hour: number): string {
  if (hour < 5) return t('سهرانين؟ أهلًا بيك', 'Burning the midnight oil');
  if (hour < 12) return t('صباح الخير', 'Good morning');
  if (hour < 18) return t('يومك سعيد', 'Good afternoon');
  return t('مساء الخير', 'Good evening');
}

function fallbackContributions(year: number, today: string): TaskContributions {
  return {
    timezone: CONTRIBUTION_TIMEZONE,
    tracking_started_at: null,
    today,
    year,
    history_complete_since: null,
    days: [],
    total_approvals: 0,
  };
}

export function ApprovedMainDashboard({
  members,
  taskGroups,
  notes,
  initialYear,
  serverCairoDate,
  serverCairoHour,
  initialContributions,
  permissions,
  taskStats = null,
  taskStatsError = null,
}: {
  members: Member[];
  taskGroups: CanonicalTaskGroup[];
  notes: Note[];
  initialYear: number;
  serverCairoDate: string;
  serverCairoHour: number;
  initialContributions: TaskContributions | null;
  permissions: {
    tasks: boolean;
    members: boolean;
    ranking: boolean;
    assistant: boolean;
  };
  /** Canonical task statistics (same dataset as /admin/tasks). */
  taskStats?: DashboardTaskStats | null;
  /** Set when the canonical task load failed — widgets must not show zeros. */
  taskStatsError?: string | null;
}) {
  const router = useRouter();
  const { t, date, locale, number } = useLocale();
  const root = useRef<HTMLDivElement>(null);
  const compact = useCompactViewport();

  const currentYear = initialYear || Number(serverCairoDate.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [githubEnabled, setGithubEnabled] = useState(true);

  useEffect(() => {
    setGithubEnabled(readGithubSyncPreference());
  }, []);

  const [contributions, setContributions] = useState<TaskContributions>(
    initialContributions ?? fallbackContributions(currentYear, serverCairoDate),
  );
  const [isRefreshingContributions, setIsRefreshingContributions] = useState(false);
  const [contribError, setContribError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const retryTasks = useCallback(() => {
    router.refresh();
  }, [router]);

  const selectedMember = members.find((member) => member.id === selectedMemberId) ?? null;
  const effectiveMemberId = selectedMember?.id ?? null;

  useEffect(() => {
    if (year === initialYear && effectiveMemberId === null && initialContributions && retryTick === 0) {
      setContributions(initialContributions);
      setContribError(null);
      setIsRefreshingContributions(false);
      return;
    }
    const controller = new AbortController();
    setIsRefreshingContributions(true);
    const qs = new URLSearchParams({ year: String(year) });
    if (effectiveMemberId !== null) qs.set('member', String(effectiveMemberId));

    fetch(`/api/dashboard/contributions?${qs}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed');
        return (await res.json()) as TaskContributions;
      })
      .then((data) => {
        setContributions(data);
        setContribError(null);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setContribError(
          t(
            'تعذر تحميل سجل اعتماد المهام. أعد المحاولة.',
            'Could not load task approval history. Please retry.',
          ),
        );
      })
      .finally(() => setIsRefreshingContributions(false));

    return () => controller.abort();
  }, [year, effectiveMemberId, initialYear, initialContributions, retryTick, t]);

  const years = useMemo(
    () => Array.from({ length: Math.min(currentYear, 5) }, (_, index) => currentYear - index).reverse(),
    [currentYear],
  );

  const githubLinks = useGithubLinks(members);
  const dataYear = contributions.year ?? year;
  const github = useGithubTeamCalendars(
    githubLinks,
    dataYear,
    currentYear,
    githubEnabled && githubLinks.length > 0,
  );

  const metrics = useMemo(() => {
    const base = getDashboardMetrics(members, [], notes);
    return taskStats ? withCanonicalTaskStats(base, members, taskStats, taskGroups) : base;
  }, [members, notes, taskStats, taskGroups]);

  const people = useMemo(() => {
    const map = new Map<number, PersonInfo>();
    const handles = new Map(githubLinks.map((link) => [link.memberId, link.handle]));
    for (const member of members) {
      map.set(member.id, { name: member.full_name, handle: handles.get(member.id) ?? null });
    }
    return map;
  }, [members, githubLinks]);

  const activity = useMemo(
    () =>
      buildTeamActivity({
        year: contributions.year,
        contributions,
        members,
        taskGroups,
        githubLinks: githubEnabled ? githubLinks : [],
        githubCalendars: github.calendars,
        memberId: effectiveMemberId,
      }),
    [contributions, members, taskGroups, githubEnabled, githubLinks, github.calendars, effectiveMemberId],
  );

  const series = useMemo<MetricSeries>(() => {
    const today = contributions.today;
    const dates = (values: Array<string | null>) =>
      values.filter((value): value is string => Boolean(value));
    const approvals: string[] = [];
    for (const day of contributions.days) {
      for (let index = 0; index < day.count; index += 1) approvals.push(day.date);
    }
    const submissions: string[] = [];
    for (const task of taskGroups) {
      for (const assignment of task.assignments) {
        if (assignment.state === 'under_review') {
          const day = cairoDayOf(assignment.updatedAt);
          if (day) submissions.push(day);
        }
      }
    }
    return {
      members: cumulativeSeries(dates(members.map((member) => cairoDayOf(member.created_at))), today),
      tasks: bucketSeries(dates(taskGroups.map((task) => cairoDayOf(task.createdAt))), today),
      approvals: bucketSeries(approvals, today),
      submissions: bucketSeries(submissions, today),
    };
  }, [members, taskGroups, contributions]);

  useReveal(root, [Boolean(activity)], !compact);

  const toggleGithub = useCallback(() => {
    setGithubEnabled((value) => {
      writeGithubSyncPreference(!value);
      return !value;
    });
  }, []);
  const closeDay = useCallback(() => setOpenDate(null), []);

  if (contribError) {
    return (
      <div data-testid="dashboard-error">
        <ErrorState message={contribError} onRetry={() => setRetryTick((n) => n + 1)} />
      </div>
    );
  }

  const contributionDate = new Date(`${contributions.today}T12:00:00.000Z`);
  const todayActivity = activity.byDate.get(contributions.today);
  const openDay = openDate ? activity.byDate.get(openDate) : undefined;
  const coverageSince = contributionCoverageDate(contributions.history_complete_since);
  const openRecords = openDate
    ? recordsOnDay(openDate, notes, taskGroups, members, effectiveMemberId)
    : { notes: [], tasksCreated: [], membersJoined: [] };

  return (
    <div data-testid="dashboard-ready" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <div ref={root} className="dashboard-root">
        <header className="dashboard-hero glass-card" data-reveal>
          <div className="dashboard-hero-copy">
            <div className="dashboard-hero-brand">
              <span className="dashboard-brand-mark" aria-hidden="true">
                <PhantomsSymbol size="sm" />
              </span>
              <p className="dashboard-eyebrow">
                <span className="live-dot" aria-hidden="true" />
                {greeting(t, serverCairoHour)} · {t('مركز متابعة الفريق', 'TEAM COMMAND CENTER')}
              </p>
            </div>
            <h1 className="dashboard-hero-title">{t('لوحة الفريق', 'Team dashboard')}</h1>
            <p className="dashboard-hero-subtitle">
              {t(
                'صورة واضحة للأعضاء والتكليفات واعتمادات الفريق ومساهمات GitHub في مكان واحد.',
                'A clear view of members, assignments, team approvals and GitHub contributions in one place.',
              )}
            </p>
            <ul className="dashboard-hero-chips" aria-label={t('حالة اليوم', 'Today at a glance')}>
              {!taskStatsError && (
                <li data-tone="amber" data-testid="dashboard-hero-under-review">
                  {permissions.tasks ? (
                    <button
                      type="button"
                      onClick={() => router.push('/admin/tasks?filter=review')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 7, background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}
                    >
                      <Clock3 size={14} aria-hidden="true" />
                      <strong>{number(metrics.underReview)}</strong>
                      <span>{t('تحت المراجعة', 'under review')}</span>
                    </button>
                  ) : (
                    <>
                      <Clock3 size={14} aria-hidden="true" />
                      <strong>{number(metrics.underReview)}</strong>
                      <span>{t('تحت المراجعة', 'under review')}</span>
                    </>
                  )}
                </li>
              )}
              {!taskStatsError && (
                <li data-tone="red" data-testid="dashboard-hero-overdue">
                  {permissions.tasks ? (
                    <button
                      type="button"
                      onClick={() => router.push('/admin/tasks?filter=overdue')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 7, background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}
                    >
                      <CalendarClock size={14} aria-hidden="true" />
                      <strong>{number(metrics.overdue)}</strong>
                      <span>{t('متأخرة', 'overdue')}</span>
                    </button>
                  ) : (
                    <>
                      <CalendarClock size={14} aria-hidden="true" />
                      <strong>{number(metrics.overdue)}</strong>
                      <span>{t('متأخرة', 'overdue')}</span>
                    </>
                  )}
                </li>
              )}
              {!taskStatsError && taskStats && (
                <li data-tone="red" data-testid="dashboard-hero-urgent">
                  {permissions.tasks ? (
                    <button
                      type="button"
                      onClick={() => router.push('/admin/tasks?filter=urgent')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 7, background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}
                    >
                      <AlertTriangle size={14} aria-hidden="true" />
                      <strong>{number(taskStats.urgentCount)}</strong>
                      <span>{t('عاجلة', 'urgent')}</span>
                    </button>
                  ) : (
                    <>
                      <AlertTriangle size={14} aria-hidden="true" />
                      <strong>{number(taskStats.urgentCount)}</strong>
                      <span>{t('عاجلة', 'urgent')}</span>
                    </>
                  )}
                </li>
              )}
              <li data-tone="violet">
                <GithubMark size={14} />
                {t(`${number(githubLinks.length)} حساب GitHub مربوط`, `${number(githubLinks.length)} linked GitHub accounts`)}
              </li>
            </ul>
            <div className="dashboard-page-tools">
              <time className="dashboard-today" dateTime={contributions.today}>
                {date(contributionDate, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                })}
              </time>
              <nav className="dashboard-quick-actions" aria-label={t('إجراءات سريعة', 'Quick actions')}>
                {permissions.tasks && (
                  <QuickAction
                    label={t('تكليف مهمة', 'Assign a task')}
                    icon={<ClipboardList size={16} />}
                    onClick={() => router.push('/admin/tasks')}
                    tone="primary"
                  />
                )}
                {permissions.members && (
                  <QuickAction
                    label={t('إضافة عضو', 'Add a member')}
                    icon={<UserRoundPlus size={16} />}
                    onClick={() => router.push('/admin/members')}
                  />
                )}
                {permissions.assistant && (
                  <QuickAction
                    label={t('المساعد الذكي', 'AI assistant')}
                    icon={<Bot size={16} />}
                    onClick={() => router.push('/admin/assistant')}
                  />
                )}
              </nav>
            </div>
          </div>
          <button
            type="button"
            className="dashboard-hero-visual"
            onClick={() => setOpenDate(contributions.today)}
            aria-label={t('افتح سجل النهارده', 'Open today’s history')}
          >
            <HeroHexCluster
              heat={todayActivity?.crew ?? 0}
              value={number(todayActivity?.total ?? 0)}
              caption={t('النهارده', 'today')}
            />
          </button>
        </header>

        {taskStatsError ? (
          <div data-testid="dashboard-tasks-error">
            <ErrorState
              message={t(
                'تعذر تحميل بيانات المهام. لم يتم عرض أرقام المهام حتى لا تظهر أصفار خاطئة.',
                'Task data could not be loaded, so task numbers are hidden rather than shown as zero.',
              )}
              onRetry={retryTasks}
            />
          </div>
        ) : (
          <>
            <DashboardMetricsGrid
              metrics={metrics}
              taskCount={taskStats ? taskStats.total : taskGroups.length}
              series={series}
            />

        <TaskStreakHeatmap
          contributions={contributions}
          activity={activity}
          year={year}
          memberName={selectedMember?.full_name ?? null}
          years={years}
          memberOptions={members.map((member) => ({ id: member.id, name: member.full_name }))}
          selectedMemberId={effectiveMemberId}
          onYearChange={setYear}
          onMemberChange={(memberId) => {
            if (memberId === null || members.some((member) => member.id === memberId)) {
              setSelectedMemberId(memberId);
            }
          }}
          people={people}
          github={{
            linked: githubLinks.length,
            connected: github.connected,
            failed: github.failed,
            loading: github.loading,
            enabled: githubEnabled,
            onToggle: toggleGithub,
          }}
          onOpenDay={setOpenDate}
          isRefreshing={isRefreshingContributions || github.isFetching}
          compact={compact}
        />

            <DashboardWidgetsInner
          metrics={metrics}
          tasks={[]}
          taskAssignmentCount={taskStats?.total}
          contributions={contributions}
          activity={activity}
          people={people}
          permissions={{
            tasks: permissions.tasks,
            members: permissions.members,
            ranking: permissions.ranking,
          }}
          onOpenDay={setOpenDate}
              compact={compact}
              onNavigate={(path) => router.push(path)}
            />
          </>
        )}
      </div>

      <DayHistoryDrawer
        date={openDate}
        onClose={closeDay}
        day={openDay}
        records={openRecords}
        people={people}
        githubEnabled={githubEnabled}
        isUntracked={Boolean(openDate && (!coverageSince || openDate < coverageSince))}
        today={contributions.today}
      />
    </div>
  );
}
