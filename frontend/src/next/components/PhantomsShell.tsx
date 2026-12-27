'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  BookOpen,
  CalendarDays,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronsUpDown,
  CircleHelp,
  Code2,
  FolderKanban,
  Globe,
  Languages,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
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
  navigationActions,
  navigationGroups,
  notificationsHref as notificationsHrefFor,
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
const NAV_COLLAPSED_KEY = 'phantoms_nav_collapsed';

function NavIcon({ name, size = 18 }: { name: NavigationIcon; size?: number }) {
  const props = { size, 'aria-hidden': true as const, strokeWidth: 1.8 };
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
    case 'help':
      return <CircleHelp {...props} />;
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

function displayName(email: string | null): string {
  if (!email) return 'PHANTOMS';
  const local = email.split('@')[0] || email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ');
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

function isSameWorkspace(a?: ShellWorkspace, b?: ShellWorkspace): boolean {
  return Boolean(a && b && a.kind === b.kind && a.teamId === b.teamId);
}

/**
 * Unified PHANTOMS application shell (Admin / Team / Member).
 *
 * - Sidebar owns section navigation: brand + workspace selector, shallow
 *   labelled sections of flat links, Help Center / Settings utility links and a
 *   profile card fixed at the bottom. Renders only from the server-resolved,
 *   permission-filtered navigation model (no client fetching).
 * - Navbar owns context (workspace + page title), search, notifications,
 *   theme, the profile menu and one contextual "Create" action.
 * - Mobile: the sidebar becomes a slide-over drawer that closes after
 *   navigation, on Escape and on outside click.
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
  const { theme, setTheme } = useThemeStore();
  const groupIdBase = useId();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [profileOpen, setProfileOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [wsOpen, setWsOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState<Set<NavigationGroupKey>>(() => new Set());
  const [isTablet, setIsTablet] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const wsMenuRef = useRef<HTMLDivElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);

  const activeWorkspace = workspaceFromLocation(pathname, workspaces) ?? workspaces[0];
  const base = activeWorkspace ? workspaceBase(activeWorkspace) : '/';
  // The Settings utility link below the sections already owns /account/settings.
  const groups = useMemo(
    () =>
      (activeWorkspace ? navigationGroups(activeWorkspace) : []).map((group) => ({
        ...group,
        items: group.items.filter(
          (item) => item.href !== '/account/settings' && !(activeWorkspace?.kind === 'member' && item.key === 'settings'),
        ),
      })),
    [activeWorkspace],
  );
  const flatItems = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const createActions = useMemo(() => (activeWorkspace ? navigationActions(activeWorkspace) : []), [activeWorkspace]);
  const bellHref = activeWorkspace ? notificationsHrefFor(activeWorkspace) : '/account/settings';

  const isActiveItem = useCallback(
    (item: NavigationItem) => (item.href === base ? pathname === base : pathname === item.href || pathname.startsWith(`${item.href}/`)),
    [base, pathname],
  );
  const activeItem = flatItems.find(isActiveItem);
  const activeGroupKey = activeGroupFor(groups, pathname, base);

  // Preferences (rail + collapsed sections) are read after mount so the SSR
  // markup and the first client render stay identical.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === 'true');
      const raw = localStorage.getItem(NAV_COLLAPSED_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(parsed)) setNavCollapsed(new Set(parsed.filter((k): k is NavigationGroupKey => typeof k === 'string')));
    } catch {
      /* blocked storage keeps the defaults */
    }
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px) and (max-width: 1023.98px)');
    const update = () => setIsTablet(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // The section that owns the current route is always expanded.
  useEffect(() => {
    if (!activeGroupKey) return;
    setNavCollapsed((current) => {
      if (!current.has(activeGroupKey)) return current;
      const next = new Set(current);
      next.delete(activeGroupKey);
      return next;
    });
  }, [activeGroupKey]);

  const toggleGroup = useCallback((key: NavigationGroupKey) => {
    setNavCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        localStorage.setItem(NAV_COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        /* preference stays in memory */
      }
      return next;
    });
  }, []);

  const toggleCollapsed = useCallback(() => {
    if (window.matchMedia('(min-width: 768px) and (max-width: 1023.98px)').matches) {
      setDrawerOpen(true);
      return;
    }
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

  // Close transient menus after navigation.
  useEffect(() => {
    setDrawerOpen(false);
    setProfileOpen(false);
    setCreateOpen(false);
    setWsOpen(false);
  }, [pathname]);

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    mobileMenuRef.current?.focus();
  }, []);

  const closeSearch = useCallback(() => {
    setSearchOpen(false);
    setSearchQuery('');
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (event.key === 'Escape') {
        if (searchOpen) closeSearch();
        else if (drawerOpen) closeDrawer();
        setDrawerOpen(false);
        setProfileOpen(false);
        setCreateOpen(false);
        setWsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, closeSearch, drawerOpen, closeDrawer]);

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
    if (!profileOpen && !createOpen && !wsOpen) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (profileOpen && !profileMenuRef.current?.contains(target)) setProfileOpen(false);
      if (createOpen && !createMenuRef.current?.contains(target)) setCreateOpen(false);
      if (wsOpen && !wsMenuRef.current?.contains(target)) setWsOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [profileOpen, createOpen, wsOpen]);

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
    list.push({
      key: 'help',
      href: '/help',
      label: 'Help center',
      labelAr: 'مركز المساعدة',
      icon: 'help',
      group: 'account',
      wsLabel: 'Help',
      wsLabelAr: 'مساعدة',
    });
    if (!seen.has('/account/settings')) {
      list.push({
        key: 'account-settings',
        href: '/account/settings',
        label: 'Settings',
        labelAr: 'الإعدادات',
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

  const showText = (isDrawer: boolean) => isDrawer || !collapsed;
  const roleLabel = activeWorkspace ? (locale === 'ar' ? activeWorkspace.roleLabelAr : activeWorkspace.roleLabel) : '';
  const wsLabel = activeWorkspace ? (locale === 'ar' ? activeWorkspace.labelAr : activeWorkspace.label) : 'PHANTOMS';

  const menuKeyNav = (items: () => Array<HTMLElement | null>, close: () => void) => (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const nodes = items().filter((n): n is HTMLElement => Boolean(n));
    if (!nodes.length) return;
    const index = nodes.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % nodes.length;
    else if (event.key === 'ArrowUp') next = index < 0 ? nodes.length - 1 : (index - 1 + nodes.length) % nodes.length;
    else if (event.key === 'End') next = nodes.length - 1;
    nodes[next].focus();
  };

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
          <NavIcon name={item.icon} size={17} />
          {showText(isDrawer) && <span className="ph-nav-link-text">{text}</span>}
        </Link>
      </li>
    );
  };

  const utilityLink = (href: string, icon: NavigationIcon, label: string, isDrawer: boolean) => {
    const active = pathname === href;
    return (
      <Link
        href={href}
        className="ph-nav-link ph-utility-link"
        data-active={active ? 'true' : 'false'}
        aria-current={active ? 'page' : undefined}
        title={showText(isDrawer) ? undefined : label}
        aria-label={showText(isDrawer) ? undefined : label}
        onClick={() => setDrawerOpen(false)}
      >
        <NavIcon name={icon} size={17} />
        {showText(isDrawer) && <span className="ph-nav-link-text">{label}</span>}
      </Link>
    );
  };

  const profileMenu = (placement: 'sidebar' | 'topbar') => (
    <div className="ph-profile-menu" role="menu" aria-label={t('قائمة الحساب', 'Account menu')} onKeyDown={menuKeyNav(
      () => Array.from(profileMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
      () => setProfileOpen(false),
    )}>
      <div className="ph-profile-menu-head">
        <strong title={email ?? undefined}>{displayName(email)}</strong>
        <span>{roleLabel || t('حساب', 'Account')}</span>
      </div>
      <Link href="/account/settings" role="menuitem" tabIndex={-1} className="ph-profile-menu-item">
        <Settings size={16} aria-hidden="true" />
        <span>{t('الإعدادات', 'Settings')}</span>
      </Link>
      <Link href="/help" role="menuitem" tabIndex={-1} className="ph-profile-menu-item">
        <CircleHelp size={16} aria-hidden="true" />
        <span>{t('مركز المساعدة', 'Help center')}</span>
      </Link>
      <div className="ph-profile-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="ph-profile-menu-item"
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      >
        {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
        <span>{theme === 'dark' ? t('الوضع الفاتح', 'Light mode') : t('الوضع الداكن', 'Dark mode')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="ph-profile-menu-item"
        onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
        aria-label={t('تغيير اللغة إلى الإنجليزية', 'Switch language to Arabic')}
      >
        <Languages size={16} aria-hidden="true" />
        <span>{locale === 'ar' ? 'English' : 'العربية'}</span>
      </button>
      <div className="ph-profile-menu-sep" role="separator" />
      <button type="button" role="menuitem" tabIndex={-1} className="ph-profile-menu-item" data-tone="danger" onClick={handleSignOut} disabled={signingOut}>
        <LogOut size={16} aria-hidden="true" />
        <span>{signingOut ? t('جارٍ الخروج…', 'Signing out…') : t('تسجيل الخروج', 'Sign out')}</span>
      </button>
      {placement === 'topbar' ? null : null}
    </div>
  );

  const workspaceSwitcher = (isDrawer: boolean) => {
    if (!activeWorkspace) return null;
    const text = showText(isDrawer);
    if (workspaces.length <= 1) {
      return (
        <div className="ph-ws-static" title={text ? undefined : wsLabel}>
          {text && (
            <>
              <span className="ph-ws-static-label">{wsLabel}</span>
              <span className="ph-ws-static-role">{roleLabel}</span>
            </>
          )}
          {!text && <span className="ph-ws-dot" aria-hidden="true">{wsLabel.slice(0, 1).toUpperCase()}</span>}
        </div>
      );
    }
    const activeIndex = workspaces.findIndex((ws) => isSameWorkspace(ws, activeWorkspace));
    return (
      <div className="ph-ws-select" ref={wsMenuRef}>
        <button
          type="button"
          className="ph-ws-trigger"
          data-testid="ws-switcher"
          aria-haspopup="menu"
          aria-expanded={wsOpen}
          aria-label={t(`مساحة العمل: ${wsLabel}. تغيير`, `Workspace: ${wsLabel}. Change`)}
          title={text ? undefined : wsLabel}
          onClick={() => setWsOpen((open) => !open)}
        >
          <span className="ph-ws-monogram" aria-hidden="true">{wsLabel.slice(0, 1).toUpperCase()}</span>
          {text && (
            <span className="ph-ws-trigger-text">
              <strong>{wsLabel}</strong>
              <small>{roleLabel}</small>
            </span>
          )}
          {text && <ChevronsUpDown size={15} aria-hidden="true" className="ph-ws-chevrons" />}
        </button>
        {wsOpen && (
          <div
            className="ph-menu ph-ws-menu"
            role="menu"
            aria-label={t('مساحات العمل', 'Workspaces')}
            onKeyDown={menuKeyNav(
              () => Array.from(wsMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []),
              () => {
                setWsOpen(false);
              },
            )}
          >
            <div className="ph-menu-label">{t('مساحة العمل', 'Workspace')}</div>
            {workspaces.map((ws, index) => {
              const active = isSameWorkspace(ws, activeWorkspace);
              const label = locale === 'ar' ? ws.labelAr : ws.label;
              const role = locale === 'ar' ? ws.roleLabelAr : ws.roleLabel;
              return (
                <Link
                  key={workspaceKey(ws)}
                  href={workspaceLandingHref(ws)}
                  role="menuitemradio"
                  tabIndex={index === activeIndex ? 0 : -1}
                  aria-checked={active}
                  className="ph-menu-item"
                  onClick={() => setWsOpen(false)}
                >
                  <span className="ph-menu-item-main">
                    <strong>{label}</strong>
                    <small>{role}</small>
                  </span>
                  {active && <Check size={16} aria-hidden="true" className="ph-menu-check" />}
                </Link>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const sidebarBody = (isDrawer: boolean) => {
    const text = showText(isDrawer);
    return (
      <>
        <div className="ph-sb-top">
          <Link
            href={activeWorkspace ? workspaceLandingHref(activeWorkspace) : '/'}
            className="ph-brand-link"
            aria-label={t('PHANTOMS — الرئيسية', 'PHANTOMS — Home')}
          >
            <img src="/branding/phantoms-mark.png" alt="" />
            {text && <span className="font-brand ph-brand-word">PHANTOMS</span>}
          </Link>
          {isDrawer ? (
            <button
              ref={drawerCloseRef}
              type="button"
              className="ph-icon-btn ph-icon-btn-ghost"
              aria-label={t('إغلاق القائمة', 'Close menu')}
              onClick={closeDrawer}
            >
              <X size={18} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="ph-icon-btn ph-icon-btn-ghost"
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

        {workspaceSwitcher(isDrawer)}

        <nav aria-label={t('التنقل الرئيسي', 'Primary navigation')} className="ph-nav">
          {groups.map((group, index) => {
            const sectionId = `${groupIdBase}-section-${index}`;
            const title = locale === 'ar' ? group.labelAr : group.label;
            if (group.home) {
              return (
                <section key={group.key} className="ph-nav-section" data-home="true">
                  <ul id={sectionId} className="ph-nav-list">
                    {group.items.map((item) => navLink(item, isDrawer))}
                  </ul>
                </section>
              );
            }
            const expanded = isDrawer ? !navCollapsed.has(group.key) : !navCollapsed.has(group.key) && !collapsed;
            return (
              <section key={group.key} className="ph-nav-section" data-group={group.key}>
                {text ? (
                  <button
                    type="button"
                    className="ph-nav-section-toggle"
                    aria-expanded={expanded}
                    aria-controls={sectionId}
                    data-testid={`nav-section-${group.key}`}
                    onClick={() => toggleGroup(group.key)}
                  >
                    <span className="ph-nav-group-title">{title}</span>
                    <ChevronDown size={14} aria-hidden="true" className="ph-nav-chevron" />
                  </button>
                ) : (
                  <span className="ph-nav-group-rule" aria-hidden="true" />
                )}
                <ul id={sectionId} className="ph-nav-list" hidden={!expanded}>
                  {group.items.map((item) => navLink(item, isDrawer))}
                </ul>
              </section>
            );
          })}
        </nav>

        <div className="ph-sb-utility">
          {utilityLink('/help', 'help', t('مركز المساعدة', 'Help center'), isDrawer)}
          {utilityLink('/account/settings', 'settings', t('الإعدادات', 'Settings'), isDrawer)}
        </div>

        <div className="ph-sb-user" ref={isDrawer ? undefined : profileMenuRef}>
          <Link
            href="/account/settings"
            className="ph-user-card"
            title={text ? undefined : (email ?? 'PHANTOMS')}
            aria-label={t(`الحساب: ${displayName(email)}`, `Account: ${displayName(email)}`)}
          >
            <span className="ph-avatar-btn" aria-hidden="true">{initialsFromEmail(email)}</span>
            {text && (
              <span className="ph-user-card-text">
                <strong>{displayName(email)}</strong>
                <small>{roleLabel || t('حساب', 'Account')}</small>
              </span>
            )}
          </Link>
          <button
            type="button"
            className="ph-icon-btn ph-icon-btn-ghost ph-user-menu-btn"
            data-testid={isDrawer ? 'drawer-profile-menu' : 'sidebar-profile-menu'}
            aria-label={t('قائمة الحساب', 'Account menu')}
            aria-haspopup="menu"
            aria-expanded={profileOpen}
            title={t('قائمة الحساب', 'Account menu')}
            onClick={() => setProfileOpen((open) => !open)}
          >
            <ChevronsUpDown size={16} aria-hidden="true" />
          </button>
          {profileOpen && profileMenu('sidebar')}
        </div>
      </>
    );
  };

  const pageTitle = activeItem
    ? locale === 'ar'
      ? activeItem.labelAr
      : activeItem.label
    : pathname === '/help'
      ? t('مركز المساعدة', 'Help center')
      : pathname === '/account/settings'
        ? t('الإعدادات', 'Settings')
        : wsLabel;

  const createLabel = t('إنشاء', 'Create');
  const createMenu = (
    <div className="ph-create-wrap" ref={createMenuRef}>
      <button
        type="button"
        className="ph-primary-btn"
        data-testid="navbar-create"
        aria-haspopup="menu"
        aria-expanded={createOpen}
        aria-label={createLabel}
        onClick={() => setCreateOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setCreateOpen(true);
            window.setTimeout(() => createMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(), 0);
          }
        }}
      >
        <Plus size={16} aria-hidden="true" />
        <span className="ph-hide-sm">{createLabel}</span>
        <ChevronDown size={14} aria-hidden="true" className="ph-create-caret" />
      </button>
      {createOpen && (
        <div
          className="ph-menu ph-create-menu"
          role="menu"
          aria-label={t('إجراءات الإنشاء', 'Create')}
          onKeyDown={menuKeyNav(
            () => Array.from(createMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
            () => {
              setCreateOpen(false);
            },
          )}
        >
          {createActions.map((action, index) => (
            <Link
              key={action.key}
              href={action.href}
              role="menuitem"
              tabIndex={index === 0 ? 0 : -1}
              className="ph-menu-item"
              onClick={() => setCreateOpen(false)}
            >
              <NavIcon name={action.icon} size={16} />
              <span>{locale === 'ar' ? action.labelAr : action.label}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="ph-app-frame" data-nav={collapsed ? 'rail' : 'full'}>
      <aside
        className="ph-sidebar"
        data-collapsed={collapsed ? 'true' : 'false'}
        data-tablet={isTablet ? 'true' : 'false'}
        data-testid="ph-sidebar"
      >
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
              <button type="button" className="ph-icon-btn ph-icon-btn-ghost" aria-label={t('إغلاق البحث', 'Close search')} onClick={closeSearch}>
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
              className="ph-icon-btn ph-icon-btn-ghost ph-menu-btn"
              data-testid="ph-menu-open"
              aria-label={t('فتح القائمة', 'Open menu')}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={19} aria-hidden="true" />
            </button>
            <div className="ph-title-block">
              <span className="ph-title-ws ph-hide-sm" data-testid="navbar-workspace">
                {wsLabel}
              </span>
              <h1 className="ph-title-page" data-testid="ph-breadcrumb-page">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="ph-topbar-right">
            <button
              type="button"
              className="ph-search-btn"
              onClick={() => setSearchOpen(true)}
              aria-label={t('بحث', 'Search')}
            >
              <Search size={16} aria-hidden="true" />
              <span className="ph-search-btn-text">{t('بحث…', 'Search…')}</span>
              <kbd className="ph-kbd ph-hide-md">⌘K</kbd>
            </button>

            {createActions.length > 0 && createMenu}

            <Link href={bellHref} className="ph-icon-btn ph-icon-btn-ghost" aria-label={t('الإشعارات', 'Notifications')} title={t('الإشعارات', 'Notifications')} data-testid="navbar-notifications">
              <Bell size={18} aria-hidden="true" />
            </Link>

            <button
              type="button"
              className="ph-icon-btn ph-icon-btn-ghost"
              data-testid="navbar-theme"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label={theme === 'dark' ? t('الوضع الفاتح', 'Light mode') : t('الوضع الداكن', 'Dark mode')}
              title={theme === 'dark' ? t('الوضع الفاتح', 'Light mode') : t('الوضع الداكن', 'Dark mode')}
            >
              {theme === 'dark' ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
            </button>

            <button
              type="button"
              className="ph-icon-btn ph-icon-btn-ghost ph-lang-btn"
              data-testid="navbar-lang"
              onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
              aria-label={t('تغيير اللغة إلى الإنجليزية', 'Switch language to Arabic')}
              title={t('تغيير اللغة', 'Change language')}
            >
              <Globe size={18} aria-hidden="true" />
            </button>

            <div className="ph-profile-wrap" ref={profileMenuRef}>
              <button
                type="button"
                className="ph-profile-trigger"
                data-testid="navbar-profile"
                onClick={() => setProfileOpen((open) => !open)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setProfileOpen(true);
                    window.setTimeout(() => profileMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(), 0);
                  }
                }}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                aria-label={t('قائمة الحساب', 'Account menu')}
              >
                <span className="ph-avatar-btn" aria-hidden="true">{initialsFromEmail(email)}</span>
                <span className="ph-profile-trigger-text">
                  <strong>{displayName(email)}</strong>
                  <small>{roleLabel || t('حساب', 'Account')}</small>
                </span>
              </button>
              {profileOpen && profileMenu('topbar')}
            </div>
          </div>
        </header>

        <main className="ph-content">{children}</main>
      </div>
    </div>
  );
}
