'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Code2,
  Command,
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
  navigationGroups,
  workspaceBase,
  workspaceFromLocation,
  workspaceLandingHref,
  type NavigationGroup,
  type NavigationGroupKey,
  type NavigationIcon,
  type NavigationItem,
  type ShellWorkspace,
} from '../server/navigation';

const COLLAPSE_KEY = 'phantoms_sidebar_collapsed';

function NavIcon({ name, size = 18 }: { name: NavigationIcon; size?: number }) {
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

function initialsFromEmail(email: string | null): string {
  if (!email) return 'PH';
  const local = email.split('@')[0] || 'PH';
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return local.slice(0, 2).toUpperCase();
}

function workspaceKey(ws: ShellWorkspace): string {
  return `${ws.kind}:${ws.teamId ?? 'root'}`;
}

function activeGroupFor(groups: NavigationGroup[], pathname: string, base: string): NavigationGroupKey | null {
  for (const group of groups) {
    if (group.home) continue;
    const hit = group.items.some((item) =>
      item.href === base ? pathname === base : pathname === item.href || pathname.startsWith(`${item.href}/`),
    );
    if (hit) return group.key;
  }
  return null;
}

/**
 * Unified PHANTOMS shell (Admin / Team / Member).
 *
 * Mirrors the older PHANTOMS sidebar: a fixed home item, flat collapsible
 * sections (one open at a time, the active section opens automatically), a
 * compact rail that can collapse, a mobile drawer that closes after every
 * navigation, and a footer account card. Permissions come from the server —
 * the shell only renders routes the server already authorized.
 */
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
  const groupIdBase = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);

  const activeWorkspace = workspaceFromLocation(pathname, workspaces) ?? workspaces[0];
  const base = activeWorkspace ? workspaceBase(activeWorkspace) : '/';
  const groups = useMemo(() => (activeWorkspace ? navigationGroups(activeWorkspace) : []), [activeWorkspace]);
  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const isActiveItem = useCallback(
    (item: NavigationItem) => (item.href === base ? pathname === base : pathname === item.href || pathname.startsWith(`${item.href}/`)),
    [base, pathname],
  );
  const activeItem = flatItems.find(isActiveItem);
  const activeGroupKey = activeGroupFor(groups, pathname, base);

  // One section open at a time; follows the active route. Deterministic on the
  // server (first non-home section) so hydration matches.
  const [openGroup, setOpenGroup] = useState<NavigationGroupKey | null>(
    () => activeGroupKey ?? groups.find((g) => !g.home)?.key ?? null,
  );
  const lastActiveGroup = useRef(activeGroupKey);
  useEffect(() => {
    // Re-open the active section when the route moves into it; a manual collapse stays collapsed.
    if (activeGroupKey && activeGroupKey !== lastActiveGroup.current) setOpenGroup(activeGroupKey);
    lastActiveGroup.current = activeGroupKey;
  }, [activeGroupKey]);

  // Rail preference is read after mount (localStorage is not available during SSR).
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === 'true');
    } catch {
      /* blocked storage keeps the expanded default */
    }
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      try {
        localStorage.setItem(COLLAPSE_KEY, String(next));
      } catch {
        /* preference stays in memory */
      }
      return next;
    });
  }, []);

  // The drawer closes after any navigation (legacy behavior).
  useEffect(() => {
    setDrawerOpen(false);
    setProfileOpen(false);
  }, [pathname]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    mobileMenuRef.current?.focus();
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
  }, []);

  // Global ⌘K / Ctrl+K opens search; Escape closes overlays.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (event.key === 'Escape') {
        if (searchOpen) closeSearch();
        setDrawerOpen(false);
        setProfileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, closeSearch]);

  useEffect(() => {
    if (searchOpen) {
      const timer = window.setTimeout(() => searchInputRef.current?.focus(), 20);
      return () => window.clearTimeout(timer);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (drawerOpen) drawerCloseRef.current?.focus();
  }, [drawerOpen]);

  useEffect(() => {
    if (!profileOpen) return;
    const onPointer = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [profileOpen]);

  const searchable = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<NavigationItem & { wsLabel: string; wsLabelAr: string }> = [];
    for (const ws of workspaces) {
      for (const item of navigationGroups(ws).flatMap((g) => g.items)) {
        if (seen.has(item.href)) continue;
        seen.add(item.href);
        list.push({ ...item, wsLabel: ws.label, wsLabelAr: ws.labelAr });
      }
    }
    if (!seen.has('/account/settings')) {
      list.push({
        key: 'account-settings',
        href: '/account/settings',
        label: 'Profile & Settings',
        labelAr: 'الحساب والإعدادات',
        icon: 'settings',
        group: 'account',
        wsLabel: 'Account',
        wsLabelAr: 'الحساب',
      });
    }
    return list;
  }, [workspaces]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return searchable.slice(0, 8);
    return searchable
      .filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.labelAr.includes(searchQuery.trim()) ||
          item.wsLabel.toLowerCase().includes(q) ||
          item.href.toLowerCase().includes(q),
      )
      .slice(0, 10);
  }, [searchable, searchQuery]);

  useEffect(() => setHighlight(0), [searchQuery, searchOpen]);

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

  const showText = (isDrawer: boolean) => isDrawer || !collapsed;

  const navLink = (item: NavigationItem, isDrawer: boolean) => {
    const active = isActiveItem(item);
    const text = locale === 'ar' ? item.labelAr : item.label;
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          className="ph-nav-link"
          data-active={active ? 'true' : 'false'}
          aria-current={active ? 'page' : undefined}
          title={showText(isDrawer) ? undefined : text}
          aria-label={showText(isDrawer) ? undefined : text}
          onClick={() => setDrawerOpen(false)}
        >
          <NavIcon name={item.icon} />
          {showText(isDrawer) && <span className="ph-nav-link-text">{text}</span>}
        </Link>
      </li>
    );
  };

  const sidebarBody = (isDrawer: boolean) => (
    <>
      <div className="ph-brand-row">
        <Link
          href={activeWorkspace ? workspaceLandingHref(activeWorkspace) : '/'}
          className="ph-brand-link"
          aria-label={t('PHANTOMS — الرئيسية', 'PHANTOMS — Home')}
        >
          <img src="/branding/phantoms-mark.png" alt="" />
          {showText(isDrawer) && (
            <span style={{ minWidth: 0 }}>
              <span className="font-brand" style={{ fontSize: 15.5, display: 'block', lineHeight: 1.1 }}>
                PHANTOMS
              </span>
              <span className="ph-brand-role">
                {activeWorkspace ? (locale === 'ar' ? activeWorkspace.roleLabelAr : activeWorkspace.roleLabel) : ''}
              </span>
            </span>
          )}
        </Link>
        {isDrawer ? (
          <button
            ref={drawerCloseRef}
            type="button"
            className="ph-icon-btn"
            aria-label={t('إغلاق القائمة', 'Close menu')}
            onClick={closeDrawer}
          >
            <X size={18} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="ph-icon-btn"
            data-testid="sidebar-collapse"
            aria-label={collapsed ? t('توسيع القائمة', 'Expand sidebar') : t('طي القائمة', 'Collapse sidebar')}
            aria-expanded={!collapsed}
            onClick={toggleCollapsed}
            title={collapsed ? t('توسيع القائمة', 'Expand sidebar') : t('طي القائمة', 'Collapse sidebar')}
          >
            {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
          </button>
        )}
      </div>

      {workspaces.length > 1 && showText(isDrawer) && (
        <div className="ph-ws-switcher" aria-label={t('مساحات العمل', 'Workspaces')}>
          <span className="ph-ws-label">{t('مساحة العمل', 'Workspace')}</span>
          {workspaces.map((ws) => {
            const active = ws.kind === activeWorkspace?.kind && ws.teamId === activeWorkspace?.teamId;
            return (
              <Link
                key={workspaceKey(ws)}
                href={workspaceLandingHref(ws)}
                className="ph-ws-pill"
                data-active={active ? 'true' : 'false'}
                aria-label={active ? t('مساحة العمل الحالية', 'Current workspace') : undefined}
                onClick={() => setDrawerOpen(false)}
              >
                <span className="ph-ws-pill-text">{locale === 'ar' ? ws.labelAr : ws.label}</span>
                <span className="ph-ws-badge">{locale === 'ar' ? ws.roleLabelAr : ws.roleLabel}</span>
              </Link>
            );
          })}
        </div>
      )}

      <nav aria-label={t('التنقل الرئيسي', 'Primary navigation')} className="ph-nav">
        {groups.map((group, index) => {
          const expanded = group.home || isDrawer || collapsed ? true : openGroup === group.key;
          const sectionId = `${groupIdBase}-section-${index}`;
          const title = locale === 'ar' ? group.labelAr : group.label;
          return (
            <section key={group.key} className="ph-nav-section" data-home={group.home ? 'true' : 'false'}>
              {!group.home &&
                (showText(isDrawer) ? (
                  <button
                    type="button"
                    className="ph-nav-section-toggle"
                    aria-expanded={expanded}
                    aria-controls={sectionId}
                    data-testid={`nav-section-${group.key}`}
                    onClick={() => setOpenGroup((current) => (current === group.key ? null : group.key))}
                  >
                    <span className="ph-nav-group-title">{title}</span>
                    <ChevronDown size={15} aria-hidden="true" className="ph-nav-chevron" />
                  </button>
                ) : (
                  <span className="ph-nav-group-rule" aria-hidden="true" />
                ))}
              <ul id={sectionId} className="ph-nav-list" hidden={!expanded}>
                {group.items.map((item) => navLink(item, isDrawer))}
              </ul>
            </section>
          );
        })}
      </nav>

      <div className="ph-sidebar-footer">
        <Link
          href="/account/settings"
          className="ph-sidebar-user"
          data-active={pathname === '/account/settings' ? 'true' : 'false'}
          aria-current={pathname === '/account/settings' ? 'page' : undefined}
          title={showText(isDrawer) ? undefined : t('الحساب والإعدادات', 'Profile & settings')}
        >
          <span className="ph-avatar-btn" aria-hidden="true">{initialsFromEmail(email)}</span>
          {showText(isDrawer) && (
            <span className="ph-sidebar-user-text">
              <strong>{email ?? 'PHANTOMS'}</strong>
              <span>{activeWorkspace ? (locale === 'ar' ? activeWorkspace.labelAr : activeWorkspace.label) : ''}</span>
            </span>
          )}
        </Link>
        <button
          type="button"
          className="ph-nav-link ph-signout"
          onClick={handleSignOut}
          disabled={signingOut}
          title={showText(isDrawer) ? undefined : t('تسجيل الخروج', 'Sign out')}
          aria-label={t('تسجيل الخروج', 'Sign out')}
        >
          <LogOut size={18} aria-hidden="true" />
          {showText(isDrawer) && <span className="ph-nav-link-text">{signingOut ? t('جارٍ الخروج…', 'Signing out…') : t('تسجيل الخروج', 'Sign out')}</span>}
        </button>
      </div>
    </>
  );

  return (
    <div className="ph-app-frame">
      <aside className="ph-sidebar" data-collapsed={collapsed ? 'true' : 'false'} data-testid="ph-sidebar">
        {sidebarBody(false)}
      </aside>

      {drawerOpen && (
        <div
          className="ph-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t('القائمة', 'Menu')}
          data-testid="ph-drawer"
          onClick={closeDrawer}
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
          aria-label={t('البحث السريع', 'Quick search')}
          onClick={closeSearch}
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
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setHighlight((h) => Math.min(h + 1, filtered.length - 1));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setHighlight((h) => Math.max(h - 1, 0));
                  } else if (e.key === 'Enter' && filtered[highlight]) {
                    e.preventDefault();
                    const target = filtered[highlight].href;
                    closeSearch();
                    router.push(target);
                  }
                }}
                placeholder={t('انتقل إلى صفحة…', 'Go to a page…')}
              />
              <button type="button" className="ph-icon-btn" aria-label={t('إغلاق البحث', 'Close search')} onClick={closeSearch}>
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            <ul className="ph-cmd-list">
              {filtered.length === 0 ? (
                <li className="ph-cmd-empty">{t('لا توجد نتائج.', 'No results.')}</li>
              ) : (
                filtered.map((item, index) => (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="ph-cmd-item"
                      data-highlight={index === highlight ? 'true' : 'false'}
                      onMouseEnter={() => setHighlight(index)}
                      onClick={closeSearch}
                    >
                      <NavIcon name={item.icon} size={16} />
                      <span style={{ flex: 1, fontWeight: 600 }}>{locale === 'ar' ? item.labelAr : item.label}</span>
                      <span className="ph-ws-badge">{locale === 'ar' ? item.wsLabelAr : item.wsLabel}</span>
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
              ref={mobileMenuRef}
              type="button"
              className="ph-icon-btn ph-menu-btn"
              data-testid="ph-menu-open"
              aria-label={t('فتح القائمة', 'Open menu')}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={19} aria-hidden="true" />
            </button>
            <nav aria-label={t('مسار التنقل', 'Breadcrumb')} className="ph-breadcrumb">
              <span className="ph-breadcrumb-ws">
                {activeWorkspace ? (locale === 'ar' ? activeWorkspace.labelAr : activeWorkspace.label) : 'PHANTOMS'}
              </span>
              {activeItem && activeItem.key !== 'overview' && activeItem.key !== 'dashboard' && (
                <>
                  <ChevronRight size={14} aria-hidden="true" className="ph-breadcrumb-sep" />
                  <strong className="ph-breadcrumb-page" data-testid="ph-breadcrumb-page">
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
            >
              <Search size={15} aria-hidden="true" />
              <span className="ph-hide-sm" style={{ fontSize: 12.5 }}>{t('بحث', 'Search')}</span>
              <kbd className="ph-kbd ph-hide-sm">
                <Command size={10} aria-hidden="true" />K
              </kbd>
            </button>

            <button
              type="button"
              className="ph-pill-icon"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? t('الوضع الفاتح', 'Light mode') : t('الوضع الداكن', 'Dark mode')}
              title={theme === 'dark' ? t('الوضع الفاتح', 'Light mode') : t('الوضع الداكن', 'Dark mode')}
            >
              {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
            </button>

            <button
              type="button"
              className="ph-pill-btn"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              aria-label={t('تغيير اللغة إلى الإنجليزية', 'Switch language to Arabic')}
            >
              <Globe size={15} aria-hidden="true" />
              <span style={{ fontSize: 12.5, fontWeight: 700 }}>{locale === 'ar' ? 'EN' : 'عربي'}</span>
            </button>

            <Link href={notificationsHref} className="ph-pill-icon" aria-label={t('الإشعارات', 'Notifications')}>
              <Bell size={15} aria-hidden="true" />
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
                <span>{initialsFromEmail(email)}</span>
              </button>
              {profileOpen && (
                <div className="ph-profile-menu" role="menu">
                  <div className="ph-profile-menu-head">
                    <strong>{email ?? 'PHANTOMS'}</strong>
                    <span>
                      {activeWorkspace ? (locale === 'ar' ? activeWorkspace.roleLabelAr : activeWorkspace.roleLabel) : t('حساب', 'Account')}
                    </span>
                  </div>
                  <Link href="/account/settings" role="menuitem" className="ph-profile-menu-item">
                    <User size={15} aria-hidden="true" />
                    <span>{t('الحساب والإعدادات', 'Profile & settings')}</span>
                  </Link>
                  <button type="button" role="menuitem" className="ph-profile-menu-item" data-tone="danger" onClick={handleSignOut} disabled={signingOut}>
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
    </div>
  );
}
