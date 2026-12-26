'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  Code2,
  Download,
  FolderKanban,
  Globe,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useLocale } from '../../i18n/useLocale';
import { useThemeStore } from '../../store/theme';
import {
  navigationItems,
  workspaceBase,
  workspaceFromLocation,
  workspaceLandingHref,
  type NavigationIcon,
  type NavigationItem,
  type ShellWorkspace,
} from '../server/navigation';

function NavIcon({ name }: { name: NavigationIcon }) {
  const props = { size: 17, 'aria-hidden': true as const };
  switch (name) {
    case 'grid':
      return <LayoutDashboard {...props} />;
    case 'tasks':
      return <CheckSquare {...props} />;
    case 'chart':
      return <BarChart3 {...props} />;
    case 'users':
      return <Users {...props} />;
    case 'folder':
      return <FolderKanban {...props} />;
    case 'code':
      return <Code2 {...props} />;
    case 'wallet':
      return <Wallet {...props} />;
    case 'calendar':
      return <CalendarDays {...props} />;
    case 'book':
      return <BookOpen {...props} />;
    case 'bell':
      return <Bell {...props} />;
    case 'megaphone':
      return <Megaphone {...props} />;
    case 'message':
      return <MessageSquare {...props} />;
    case 'sparkles':
      return <Sparkles {...props} />;
    case 'shield':
      return <ShieldCheck {...props} />;
    default:
      return <Settings {...props} />;
  }
}

const GROUP_LABELS: Record<NavigationItem['group'], [string, string]> = {
  core: ['الأساسي', 'Core'],
  work: ['العمل والمشاريع', 'Work & Teams'],
  operations: ['العمليات', 'Operations'],
  system: ['النظام والحساب', 'System'],
};

export function PhantomsShell({
  workspaces,
  email,
  children,
}: {
  workspaces: ShellWorkspace[];
  email: string | null;
  children: ReactNode;
}) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();
  const { theme, toggle: toggleTheme } = useThemeStore();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const activeWorkspace = workspaceFromLocation(pathname, workspaces) ?? workspaces[0];
  const items = activeWorkspace ? navigationItems(activeWorkspace) : [];
  const base = activeWorkspace ? workspaceBase(activeWorkspace) : '/';

  const isActiveItem = (item: NavigationItem) => {
    if (item.href === base) return pathname === base;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const groups: Array<NavigationItem['group']> = ['core', 'work', 'operations', 'system'];

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch('/api/work/session', { method: 'DELETE' });
    } finally {
      router.push('/login');
      router.refresh();
    }
  }

  const sidebarBody = (isDrawer: boolean) => (
    <>
      <div className="ph-brand-row">
        <Link
          href={activeWorkspace ? workspaceLandingHref(activeWorkspace) : '/'}
          className="ph-brand-link"
          aria-label={t('PHANTOMS — الرئيسية', 'PHANTOMS — Home')}
          onClick={() => isDrawer && setDrawerOpen(false)}
        >
          <img src="/branding/phantoms-mark.png" alt="PHANTOMS" />
          {(!collapsed || isDrawer) && (
            <span className="font-brand" style={{ fontSize: 16 }}>
              PHANTOMS
            </span>
          )}
        </Link>
        {isDrawer ? (
          <button
            type="button"
            className="ph-icon-btn"
            aria-label={t('إغلاق القائمة', 'Close navigation')}
            onClick={() => setDrawerOpen(false)}
          >
            <X size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="ph-icon-btn"
            aria-label={
              collapsed ? t('توسيع القائمة', 'Expand sidebar') : t('طي القائمة', 'Collapse sidebar')
            }
            onClick={() => setCollapsed((c) => !c)}
            style={{ minWidth: 34, height: 34, padding: 0 }}
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>
        )}
      </div>

      {(!collapsed || isDrawer) && workspaces.length > 0 && (
        <div className="ph-ws-switcher" aria-label={t('مساحات العمل', 'Workspaces')}>
          <span className="ph-ws-label">
            {workspaces.length > 1
              ? t('التبديل بين المساحات', 'Switch workspace')
              : t('مساحة العمل', 'Workspace')}
          </span>
          {workspaces.map((ws) => {
            const active =
              ws.kind === activeWorkspace?.kind && ws.teamId === activeWorkspace?.teamId;
            return (
              <Link
                key={`${ws.kind}:${ws.teamId ?? 'root'}`}
                href={workspaceLandingHref(ws)}
                className="ph-ws-pill"
                data-active={active ? 'true' : 'false'}
                onClick={() => isDrawer && setDrawerOpen(false)}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {locale === 'ar' ? ws.labelAr : ws.label}
                </span>
                <span className="ph-ws-badge">
                  {locale === 'ar' ? ws.roleLabelAr : ws.roleLabel}
                </span>
              </Link>
            );
          })}
        </div>
      )}

      <nav aria-label={t('التنقل الرئيسي', 'Primary navigation')} style={{ flex: 1 }}>
        {groups.map((group) => {
          const groupItems = items.filter((item) => item.group === group);
          if (!groupItems.length) return null;
          return (
            <div key={group} className="ph-nav-group">
              {(!collapsed || isDrawer) && (
                <span className="ph-nav-group-title">
                  {t(GROUP_LABELS[group][0], GROUP_LABELS[group][1])}
                </span>
              )}
              {groupItems.map((item) => {
                const active = isActiveItem(item);
                const text = locale === 'ar' ? item.labelAr : item.label;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="ph-nav-link"
                    data-active={active ? 'true' : 'false'}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed && !isDrawer ? text : undefined}
                    onClick={() => isDrawer && setDrawerOpen(false)}
                  >
                    <NavIcon name={item.icon} />
                    {(!collapsed || isDrawer) && <span>{text}</span>}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div
        style={{
          borderTop: '1px solid var(--glass-hairline)',
          paddingTop: 12,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <Link
          href="/account/settings"
          className="ph-nav-link"
          data-active={pathname === '/account/settings' ? 'true' : 'false'}
          onClick={() => isDrawer && setDrawerOpen(false)}
        >
          <Settings size={17} aria-hidden="true" />
          {(!collapsed || isDrawer) && <span>{t('أمان الحساب', 'Account Security')}</span>}
        </Link>
        <Link
          href="/download"
          className="ph-nav-link"
          data-active={pathname === '/download' ? 'true' : 'false'}
          onClick={() => isDrawer && setDrawerOpen(false)}
        >
          <Download size={17} aria-hidden="true" />
          {(!collapsed || isDrawer) && <span>{t('تطبيق الهاتف', 'Mobile & PWA')}</span>}
        </Link>
        <button
          type="button"
          className="ph-nav-link"
          onClick={handleSignOut}
          disabled={signingOut}
          style={{ width: '100%', cursor: 'pointer', background: 'transparent', textAlign: 'start' }}
        >
          <LogOut size={17} aria-hidden="true" />
          {(!collapsed || isDrawer) && (
            <span>{signingOut ? t('جارٍ الخروج…', 'Signing out…') : t('تسجيل الخروج', 'Sign out')}</span>
          )}
        </button>
      </div>
    </>
  );

  const mobileQuickItems = items.slice(0, 3);

  return (
    <div className="ph-app-frame">
      <aside className="ph-sidebar" data-collapsed={collapsed ? 'true' : 'false'}>
        {sidebarBody(false)}
      </aside>

      {drawerOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 50,
            background: 'rgba(10, 10, 14, 0.56)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
          }}
          onClick={() => setDrawerOpen(false)}
        >
          <aside
            style={{
              width: 'min(300px, 86vw)',
              height: '100%',
              background: 'var(--glass-bg-strong)',
              borderInlineEnd: '1px solid var(--glass-border)',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
              overflowY: 'auto',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {sidebarBody(true)}
          </aside>
        </div>
      )}

      <div className="ph-main-column">
        <header className="ph-topbar">
          <div className="ph-topbar-left">
            <button
              type="button"
              className="ph-icon-btn lg:hidden"
              aria-label={t('فتح القائمة', 'Open menu')}
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <strong style={{ fontSize: 14, display: 'block', lineHeight: 1.2 }}>
                {activeWorkspace
                  ? locale === 'ar'
                    ? activeWorkspace.labelAr
                    : activeWorkspace.label
                  : 'PHANTOMS'}
              </strong>
              {email && (
                <span
                  style={{
                    fontSize: 12,
                    color: 'var(--text-muted)',
                    display: 'block',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {email}
                </span>
              )}
            </div>
          </div>

          <div className="ph-topbar-right">
            <button
              type="button"
              className="ph-icon-btn"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              aria-label={t('تغيير اللغة إلى الإنجليزية', 'Switch language to Arabic')}
            >
              <Globe size={16} aria-hidden="true" />
              <span>{locale === 'ar' ? 'EN' : 'عربي'}</span>
            </button>
            <button
              type="button"
              className="ph-icon-btn"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark' ? t('تفعيل الوضع الفاتح', 'Light theme') : t('تفعيل الوضع الداكن', 'Dark theme')
              }
            >
              {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
            </button>
            {workspaces.some((w) => w.kind === 'member') && (
              <Link
                href="/member/notifications"
                className="ph-icon-btn"
                aria-label={t('الإشعارات', 'Notifications')}
              >
                <Bell size={16} aria-hidden="true" />
              </Link>
            )}
          </div>
        </header>

        <main className="ph-content">{children}</main>
      </div>

      <nav className="ph-mobile-bar" aria-label={t('تنقل سريع', 'Quick navigation')}>
        {mobileQuickItems.map((item) => {
          const active = isActiveItem(item);
          return (
            <Link key={item.href} href={item.href} data-active={active ? 'true' : 'false'}>
              <NavIcon name={item.icon} />
              <span>{locale === 'ar' ? item.labelAr : item.label}</span>
            </Link>
          );
        })}
        <button type="button" onClick={() => setDrawerOpen(true)}>
          <Menu size={17} aria-hidden="true" />
          <span>{t('المزيد', 'More')}</span>
        </button>
      </nav>
    </div>
  );
}
