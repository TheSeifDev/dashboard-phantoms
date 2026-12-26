'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Code2,
  Command,
  Download,
  FolderKanban,
  Globe,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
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

function NavIcon({ name, size = 17 }: { name: NavigationIcon; size?: number }) {
  const props = { size, 'aria-hidden': true as const };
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

function initialsFromEmail(email: string | null): string {
  if (!email) return 'PH';
  const local = email.split('@')[0] || 'PH';
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return local.slice(0, 2).toUpperCase();
}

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
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  const activeWorkspace = workspaceFromLocation(pathname, workspaces) ?? workspaces[0];
  const items = activeWorkspace ? navigationItems(activeWorkspace) : [];
  const base = activeWorkspace ? workspaceBase(activeWorkspace) : '/';

  const isActiveItem = (item: NavigationItem) => {
    if (item.href === base) return pathname === base;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  const activeItem = items.find(isActiveItem);

  const searchableItems = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<NavigationItem & { workspaceLabel: string; workspaceLabelAr: string }> = [];
    for (const ws of workspaces) {
      for (const item of navigationItems(ws)) {
        if (seen.has(item.href)) continue;
        seen.add(item.href);
        list.push({
          ...item,
          workspaceLabel: ws.label,
          workspaceLabelAr: ws.labelAr,
        });
      }
    }
    list.push({
      key: 'account-settings',
      href: '/account/settings',
      label: 'Profile & Settings',
      labelAr: 'الملف الشخصي والإعدادات',
      icon: 'settings',
      group: 'system',
      workspaceLabel: 'Account',
      workspaceLabelAr: 'الحساب',
    });
    return list;
  }, [workspaces]);

  const filteredSearchItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return searchableItems.slice(0, 10);
    return searchableItems
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.labelAr.toLowerCase().includes(q) ||
          item.workspaceLabel.toLowerCase().includes(q) ||
          item.workspaceLabelAr.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [searchableItems, searchQuery]);

  // Global Cmd+K / Ctrl+K shortcut and Escape close
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (event.key === 'Escape') {
        setSearchOpen(false);
        setDrawerOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 20);
    } else {
      setSearchQuery('');
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!profileOpen) return;
    const onClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, [profileOpen]);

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

  const notificationsHref = workspaces.some((w) => w.kind === 'member')
    ? '/member/notifications'
    : activeWorkspace?.kind === 'admin'
      ? '/admin/notifications'
      : '/account/settings';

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
            <div style={{ minWidth: 0 }}>
              <span className="font-brand" style={{ fontSize: 15.5, display: 'block', lineHeight: 1.1 }}>
                PHANTOMS
              </span>
              <span style={{ fontSize: 10.5, color: 'var(--text-muted)', fontWeight: 600 }}>
                {activeWorkspace
                  ? locale === 'ar'
                    ? activeWorkspace.roleLabelAr
                    : activeWorkspace.roleLabel
                  : 'Workspace'}
              </span>
            </div>
          )}
        </Link>
        {isDrawer ? (
          <button
            type="button"
            className="ph-icon-btn"
            aria-label={t('إغلاق القائمة', 'Close navigation')}
            onClick={() => setDrawerOpen(false)}
            style={{ minWidth: 34, height: 34, padding: 0 }}
          >
            <X size={17} />
          </button>
        ) : (
          <button
            type="button"
            className="ph-icon-btn"
            aria-label={
              collapsed ? t('توسيع القائمة', 'Expand sidebar') : t('طي القائمة', 'Collapse sidebar')
            }
            onClick={() => setCollapsed((c) => !c)}
            style={{ minWidth: 32, height: 32, padding: 0 }}
          >
            {collapsed ? <ChevronsRight size={15} /> : <ChevronsLeft size={15} />}
          </button>
        )}
      </div>

      {(!collapsed || isDrawer) ? (
        <button
          type="button"
          className="ph-sidebar-search"
          onClick={() => {
            if (isDrawer) setDrawerOpen(false);
            setSearchOpen(true);
          }}
          aria-label={t('بحث سريع في الصفحات', 'Quick search navigation')}
        >
          <Search size={14} aria-hidden="true" />
          <span style={{ flex: 1, textAlign: 'start' }}>{t('بحث سريع…', 'Search…')}</span>
          <kbd className="ph-kbd">⌘K</kbd>
        </button>
      ) : (
        <button
          type="button"
          className="ph-icon-btn"
          style={{ width: '100%', height: 38, padding: 0 }}
          onClick={() => setSearchOpen(true)}
          aria-label={t('بحث سريع في الصفحات', 'Quick search navigation')}
          title={t('بحث سريع (⌘K)', 'Quick search (⌘K)')}
        >
          <Search size={16} aria-hidden="true" />
        </button>
      )}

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
              <div className={(!collapsed || isDrawer) ? 'ph-nav-tree' : undefined}>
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
                      {(!collapsed || isDrawer) && <span className="ph-nav-link-text">{text}</span>}
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="ph-sidebar-footer">
        <Link
          href="/account/settings"
          className="ph-nav-link"
          data-active={pathname === '/account/settings' ? 'true' : 'false'}
          title={collapsed && !isDrawer ? t('الملف الشخصي والإعدادات', 'Profile & Settings') : undefined}
          onClick={() => isDrawer && setDrawerOpen(false)}
        >
          <Settings size={17} aria-hidden="true" />
          {(!collapsed || isDrawer) && (
            <span className="ph-nav-link-text">{t('الملف والإعدادات', 'Profile & Settings')}</span>
          )}
        </Link>
        <Link
          href="/download"
          className="ph-nav-link"
          data-active={pathname === '/download' ? 'true' : 'false'}
          title={collapsed && !isDrawer ? t('تطبيق الهاتف', 'Mobile & PWA') : undefined}
          onClick={() => isDrawer && setDrawerOpen(false)}
        >
          <Download size={17} aria-hidden="true" />
          {(!collapsed || isDrawer) && <span className="ph-nav-link-text">{t('تطبيق الهاتف', 'Mobile & PWA')}</span>}
        </Link>
        <button
          type="button"
          className="ph-nav-link"
          onClick={handleSignOut}
          disabled={signingOut}
          title={collapsed && !isDrawer ? t('تسجيل الخروج', 'Sign out') : undefined}
          style={{ width: '100%', cursor: 'pointer', background: 'transparent', textAlign: 'start' }}
        >
          <LogOut size={17} aria-hidden="true" />
          {(!collapsed || isDrawer) && (
            <span className="ph-nav-link-text">
              {signingOut ? t('جارٍ الخروج…', 'Signing out…') : t('تسجيل الخروج', 'Sign out')}
            </span>
          )}
        </button>
      </div>
    </>
  );

  const mobileQuickItems = items.slice(0, 3);
  const avatarInitials = initialsFromEmail(email);

  return (
    <div className="ph-app-frame">
      <aside className="ph-sidebar" data-collapsed={collapsed ? 'true' : 'false'}>
        {sidebarBody(false)}
      </aside>

      {drawerOpen && (
        <div
          className="ph-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('القائمة الجانبية', 'Navigation menu')}
          onClick={() => setDrawerOpen(false)}
        >
          <aside className="ph-drawer-panel" onClick={(e) => e.stopPropagation()}>
            {sidebarBody(true)}
          </aside>
        </div>
      )}

      {searchOpen && (
        <div
          className="ph-cmd-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('البحث السريع في PHANTOMS', 'PHANTOMS Quick Search')}
          onClick={() => setSearchOpen(false)}
        >
          <div className="ph-cmd-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ph-cmd-input-row">
              <Search size={17} aria-hidden="true" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              <input
                ref={searchInputRef}
                type="search"
                className="ph-cmd-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('ابحث عن صفحة أو مساحة عمل…', 'Jump to a page or workspace…')}
              />
              <button
                type="button"
                className="ph-icon-btn"
                style={{ minWidth: 30, height: 30, padding: 0 }}
                aria-label={t('إغلاق البحث', 'Close search')}
                onClick={() => setSearchOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
            <ul className="ph-cmd-list">
              {filteredSearchItems.length === 0 ? (
                <li style={{ padding: '18px 14px', textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
                  {t('لا توجد نتائج مطابقة.', 'No matching pages found.')}
                </li>
              ) : (
                filteredSearchItems.map((item) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="ph-cmd-item"
                      onClick={() => setSearchOpen(false)}
                    >
                      <NavIcon name={item.icon} size={16} />
                      <span style={{ flex: 1, fontWeight: 600 }}>
                        {locale === 'ar' ? item.labelAr : item.label}
                      </span>
                      <span className="ph-ws-badge">
                        {locale === 'ar' ? item.workspaceLabelAr : item.workspaceLabel}
                      </span>
                    </Link>
                  </li>
                ))
              )}
            </ul>
          </div>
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
            <nav aria-label={t('مسار التنقل', 'Breadcrumb')} className="ph-breadcrumb">
              <span className="ph-breadcrumb-ws">
                {activeWorkspace
                  ? locale === 'ar'
                    ? activeWorkspace.labelAr
                    : activeWorkspace.label
                  : 'PHANTOMS'}
              </span>
              {activeItem && (
                <>
                  <ChevronRight size={14} aria-hidden="true" className="ph-breadcrumb-sep" />
                  <strong className="ph-breadcrumb-page">
                    {locale === 'ar' ? activeItem.labelAr : activeItem.label}
                  </strong>
                </>
              )}
            </nav>
          </div>

          <div className="ph-topbar-pill">
            <button
              type="button"
              className="ph-pill-btn"
              onClick={() => setSearchOpen(true)}
              aria-label={t('بحث سريع', 'Quick search')}
              title={t('بحث سريع (⌘K)', 'Quick search (⌘K)')}
            >
              <Search size={15} aria-hidden="true" />
              <span className="hidden sm:inline" style={{ fontSize: 12.5 }}>
                {t('بحث', 'Search')}
              </span>
              <kbd className="ph-kbd hidden md:inline-flex">
                <Command size={10} aria-hidden="true" />K
              </kbd>
            </button>

            <div
              className="ph-theme-segment"
              role="group"
              aria-label={t('تبديل المظهر', 'Theme switch')}
            >
              <button
                type="button"
                className="ph-theme-seg-btn"
                data-active={theme === 'dark' ? 'true' : 'false'}
                onClick={() => {
                  if (theme !== 'dark') toggleTheme();
                }}
                aria-label={t('الوضع الداكن', 'Dark mode')}
                aria-pressed={theme === 'dark'}
              >
                <Moon size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ph-theme-seg-btn"
                data-active={theme === 'light' ? 'true' : 'false'}
                onClick={() => {
                  if (theme !== 'light') toggleTheme();
                }}
                aria-label={t('الوضع الفاتح', 'Light mode')}
                aria-pressed={theme === 'light'}
              >
                <Sun size={14} aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              className="ph-pill-btn"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              aria-label={t('تغيير اللغة إلى الإنجليزية', 'Switch language to Arabic')}
            >
              <Globe size={15} aria-hidden="true" />
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>{locale === 'ar' ? 'EN' : 'عربي'}</span>
            </button>

            <Link
              href={notificationsHref}
              className="ph-pill-icon"
              aria-label={t('الإشعارات', 'Notifications')}
            >
              <Bell size={15} aria-hidden="true" />
            </Link>

            <Link
              href="/account/settings"
              className="ph-pill-icon hidden sm:inline-flex"
              aria-label={t('الإعدادات', 'Settings')}
            >
              <Settings size={15} aria-hidden="true" />
            </Link>

            <div className="ph-profile-wrap" ref={profileMenuRef}>
              <button
                type="button"
                className="ph-avatar-btn"
                onClick={() => setProfileOpen((open) => !open)}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                aria-label={t('قائمة الحساب', 'Account menu')}
              >
                <span>{avatarInitials}</span>
              </button>
              {profileOpen && (
                <div className="ph-profile-menu" role="menu">
                  <div className="ph-profile-menu-head">
                    <strong>{email ?? 'PHANTOMS'}</strong>
                    <span>
                      {activeWorkspace
                        ? locale === 'ar'
                          ? activeWorkspace.roleLabelAr
                          : activeWorkspace.roleLabel
                        : t('حساب موثق', 'Verified Account')}
                    </span>
                  </div>
                  <Link
                    href="/account/settings"
                    role="menuitem"
                    className="ph-profile-menu-item"
                    onClick={() => setProfileOpen(false)}
                  >
                    <User size={15} aria-hidden="true" />
                    <span>{t('الملف الشخصي والإعدادات', 'Profile & Settings')}</span>
                  </Link>
                  <Link
                    href="/download"
                    role="menuitem"
                    className="ph-profile-menu-item"
                    onClick={() => setProfileOpen(false)}
                  >
                    <Download size={15} aria-hidden="true" />
                    <span>{t('تطبيق الهاتف (PWA)', 'Mobile & PWA App')}</span>
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className="ph-profile-menu-item"
                    data-tone="danger"
                    onClick={handleSignOut}
                    disabled={signingOut}
                  >
                    <LogOut size={15} aria-hidden="true" />
                    <span>{signingOut ? t('جارٍ الخروج…', 'Signing out…') : t('تسجيل الخروج', 'Sign out')}</span>
                  </button>
                </div>
              )}
            </div>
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
