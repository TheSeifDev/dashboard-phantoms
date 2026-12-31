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
import type { AccountIdentitySnapshot } from '../server/profile-data';
import { AccountAvatar } from './AccountAvatar';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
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
type AccountMenuOrigin = 'navbar' | 'sidebar' | 'drawer';
type WorkspaceMenuOrigin = 'sidebar' | 'drawer';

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
 * - Sidebar owns section navigation and a workspace/profile footer. It renders
 *   only from the server-resolved,
 *   permission-filtered navigation model (no client fetching).
 * - Navbar owns context (workspace + page title), search, notifications,
 *   one contextual "Create" action and the single profile menu trigger.
 * - Profile dropdown owns account controls; workspace switching is a separate
 *   footer popover. Navbar and sidebar menus never share accordion state.
 * - Mobile: the sidebar becomes a slide-over drawer that closes after
 *   navigation, on Escape and on outside click.
 */
export function PhantomsShell({
  workspaces,
  identity,
  children,
}: {
  workspaces: ShellWorkspace[];
  identity: AccountIdentitySnapshot;
  children: ReactNode;
}) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();
  const { theme, setTheme } = useThemeStore();
  const groupIdBase = useId();
  const menuIdBase = useId();
  const accountMenuId = `${menuIdBase}-account-menu`;
  const workspaceMenuId = `${menuIdBase}-workspace-menu`;
  const createMenuId = `${menuIdBase}-create-menu`;
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [accountMenuOrigin, setAccountMenuOrigin] = useState<AccountMenuOrigin | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [workspaceMenuOrigin, setWorkspaceMenuOrigin] = useState<WorkspaceMenuOrigin | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [confirmingGlobalSignOut, setConfirmingGlobalSignOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [isTablet, setIsTablet] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const createMenuRef = useRef<HTMLDivElement>(null);
  const accountRootRefs = useRef<Record<AccountMenuOrigin, HTMLDivElement | null>>({ navbar: null, sidebar: null, drawer: null });
  const accountTriggerRefs = useRef<Record<AccountMenuOrigin, HTMLButtonElement | null>>({ navbar: null, sidebar: null, drawer: null });
  const workspaceRootRefs = useRef<Record<WorkspaceMenuOrigin, HTMLDivElement | null>>({ sidebar: null, drawer: null });
  const workspaceTriggerRefs = useRef<Record<WorkspaceMenuOrigin, HTMLButtonElement | null>>({ sidebar: null, drawer: null });
  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMenuRef = useRef<HTMLButtonElement>(null);

  const activeWorkspace = workspaceFromLocation(pathname, workspaces) ?? workspaces[0];
  const base = activeWorkspace ? workspaceBase(activeWorkspace) : '/';
  const authorizedGroups = useMemo(
    () => (activeWorkspace ? navigationGroups(activeWorkspace) : []),
    [activeWorkspace],
  );
  const groups = useMemo(
    () =>
      authorizedGroups
        .map((group) => ({
          ...group,
          // Profile owns account settings; the navbar bell owns notifications.
          // Their routes remain authorized and routable, but appear in one place.
          items: group.items.filter(
            (item) => item.href !== '/account/settings' && item.key !== 'settings' && item.key !== 'notifications',
          ),
        }))
        .filter((group) => group.home || group.items.length > 0),
    [authorizedGroups],
  );
  const authorizedItems = useMemo(() => authorizedGroups.flatMap((g) => g.items), [authorizedGroups]);
  const createActions = useMemo(() => (activeWorkspace ? navigationActions(activeWorkspace) : []), [activeWorkspace]);
  const requestedBellHref = activeWorkspace ? notificationsHrefFor(activeWorkspace) : null;
  const bellHref = requestedBellHref && requestedBellHref !== '/account/settings' ? requestedBellHref : null;

  const isActiveItem = useCallback(
    (item: NavigationItem) => (item.href === base ? pathname === base : pathname === item.href || pathname.startsWith(`${item.href}/`)),
    [base, pathname],
  );
  const activeItem = authorizedItems.find(isActiveItem);
  const activeGroupKey = activeGroupFor(groups, pathname, base);
  const [openNavGroup, setOpenNavGroup] = useState<NavigationGroupKey | null>(activeGroupKey);

  const closeAccountMenu = (restoreFocus = false) => {
    const origin = accountMenuOrigin;
    setAccountMenuOrigin(null);
    if (restoreFocus && origin) accountTriggerRefs.current[origin]?.focus();
  };
  const closeWorkspaceMenu = (restoreFocus = false) => {
    const origin = workspaceMenuOrigin;
    setWorkspaceMenuOrigin(null);
    if (restoreFocus && origin) workspaceTriggerRefs.current[origin]?.focus();
  };
  const closeCreateMenu = (restoreFocus = false) => {
    setCreateOpen(false);
    if (restoreFocus) createTriggerRef.current?.focus();
  };
  const openAccountMenu = (origin: AccountMenuOrigin) => {
    if (accountMenuOrigin === origin) {
      setAccountMenuOrigin(null);
      return;
    }
    setWorkspaceMenuOrigin(null);
    setCreateOpen(false);
    setAccountMenuOrigin(origin);
    window.setTimeout(() => accountMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(), 0);
  };
  const openWorkspaceMenu = (origin: WorkspaceMenuOrigin) => {
    if (workspaceMenuOrigin === origin) {
      setWorkspaceMenuOrigin(null);
      return;
    }
    setAccountMenuOrigin(null);
    setCreateOpen(false);
    setWorkspaceMenuOrigin(origin);
    window.setTimeout(
      () => workspaceRootRefs.current[origin]?.querySelector<HTMLElement>('[role="menuitemradio"]')?.focus(),
      0,
    );
  };
  const toggleCreateMenu = () => {
    if (createOpen) {
      setCreateOpen(false);
      return;
    }
    setAccountMenuOrigin(null);
    setWorkspaceMenuOrigin(null);
    setCreateOpen(true);
    window.setTimeout(() => createMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(), 0);
  };

  // Rail preference is read after mount so SSR and the first client render
  // markup stay identical.
  useEffect(() => {
    try {
      localStorage.removeItem(NAV_COLLAPSED_KEY);
      setCollapsed(localStorage.getItem(COLLAPSE_KEY) === 'true');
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

  // Follow the active route with exactly one expanded section; never restore
  // stale multi-open state from localStorage.
  useEffect(() => {
    setOpenNavGroup(activeGroupKey);
  }, [pathname, activeGroupKey]);

  const toggleGroup = useCallback((key: NavigationGroupKey) => {
    setOpenNavGroup((current) => (current === key ? null : key));
  }, []);

  const toggleCollapsed = useCallback(() => {
    if (window.matchMedia('(min-width: 768px) and (max-width: 1023.98px)').matches) {
      setAccountMenuOrigin(null);
      setWorkspaceMenuOrigin(null);
      setCreateOpen(false);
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
    setAccountMenuOrigin(null);
    setCreateOpen(false);
    setWorkspaceMenuOrigin(null);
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
        setAccountMenuOrigin(null);
        setWorkspaceMenuOrigin(null);
        setCreateOpen(false);
        setSearchOpen((open) => !open);
      } else if (event.key === 'Escape') {
        if (searchOpen) closeSearch();
        else if (accountMenuOrigin) closeAccountMenu(true);
        else if (workspaceMenuOrigin) closeWorkspaceMenu(true);
        else if (createOpen) closeCreateMenu(true);
        else if (drawerOpen) closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, closeSearch, drawerOpen, closeDrawer, accountMenuOrigin, workspaceMenuOrigin, createOpen]);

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
    if (!accountMenuOrigin && !createOpen && !workspaceMenuOrigin) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      const insideAccount = Object.values(accountRootRefs.current).some((root) => root?.contains(target));
      const insideWorkspace = Object.values(workspaceRootRefs.current).some((root) => root?.contains(target));
      if (accountMenuOrigin && !insideAccount) setAccountMenuOrigin(null);
      if (createOpen && !createMenuRef.current?.contains(target)) setCreateOpen(false);
      if (workspaceMenuOrigin && !insideWorkspace) setWorkspaceMenuOrigin(null);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [accountMenuOrigin, createOpen, workspaceMenuOrigin]);

  const searchable = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<NavigationItem & { wsLabel: string; wsLabelAr: string }> = [];
    for (const ws of workspaces) {
      // Search is an intentional shortcut to authorized workspace pages. Account
      // controls and notifications stay exclusively with their owning triggers.
      for (const item of navigationGroups(ws).flatMap((g) => g.items)) {
        if (item.key === 'settings' || item.key === 'notifications' || item.href === '/account/settings') continue;
        if (seen.has(item.href)) continue;
        seen.add(item.href);
        list.push({ ...item, wsLabel: ws.label, wsLabelAr: ws.labelAr });
      }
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

  async function handleSignOut(scope: 'local' | 'global' = 'local') {
    setSigningOut(true);
    setSignOutError(null);
    setAccountMenuOrigin(null);
    setWorkspaceMenuOrigin(null);
    setCreateOpen(false);
    try {
      const response = await fetch(
        scope === 'global' ? '/api/work/session?scope=global' : '/api/work/session',
        { method: 'DELETE' },
      );
      const result = (await response.json().catch(() => ({}))) as {
        localCleared?: boolean;
        remoteRevoked?: boolean;
      };
      if (result.localCleared) {
        router.replace(`/login?reason=${result.remoteRevoked ? 'signed_out' : 'logout_unconfirmed'}`);
        router.refresh();
        return;
      }
      setSignOutError(
        t('تعذر إتمام تسجيل الخروج. الجلسة ما زالت مفتوحة؛ حاول مرة أخرى.', 'Sign out could not be completed. Your session may still be active; please retry.'),
      );
    } catch {
      setSignOutError(
        t('تعذر الاتصال لإتمام تسجيل الخروج. لم نغيّر الصفحة؛ حاول مرة أخرى.', 'Could not reach the server to sign out. This page was not changed; please retry.'),
      );
    } finally {
      setSigningOut(false);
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

  const closeAccountSelection = (origin: AccountMenuOrigin) => {
    closeAccountMenu();
    if (origin === 'drawer') setDrawerOpen(false);
  };

  // One menu implementation and ID; only the active trigger's placement renders.
  const profileMenu = (origin: AccountMenuOrigin) => (
    <div
      id={accountMenuId}
      ref={accountMenuRef}
      className="ph-profile-menu"
      role="menu"
      data-testid="account-menu"
      data-menu-origin={origin}
      aria-label={t('قائمة الحساب', 'Account menu')}
      onKeyDown={menuKeyNav(
        () => Array.from(accountMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
        () => closeAccountMenu(true),
      )}
    >
      <div className="ph-profile-menu-head">
        <strong title={identity.fullName}>{identity.fullName}</strong>
        <span>{roleLabel || t('حساب', 'Account')}</span>
      </div>
      <Link href="/account/settings" role="menuitem" tabIndex={-1} className="ph-profile-menu-item" onClick={() => closeAccountSelection(origin)}>
        <Settings size={16} aria-hidden="true" />
        <span>{t('الإعدادات', 'Settings')}</span>
      </Link>
      <Link href="/help" role="menuitem" tabIndex={-1} className="ph-profile-menu-item" onClick={() => closeAccountSelection(origin)}>
        <CircleHelp size={16} aria-hidden="true" />
        <span>{t('مركز المساعدة', 'Help center')}</span>
      </Link>
      <div className="ph-profile-menu-sep" role="separator" />
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="ph-profile-menu-item"
        data-testid="account-theme"
        aria-pressed={theme === 'dark'}
        onClick={() => {
          setTheme(theme === 'dark' ? 'light' : 'dark');
          closeAccountMenu();
        }}
      >
        {theme === 'dark' ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
        <span>{theme === 'dark' ? t('الوضع الفاتح', 'Light mode') : t('الوضع الداكن', 'Dark mode')}</span>
      </button>
      <button
        type="button"
        role="menuitem"
        tabIndex={-1}
        className="ph-profile-menu-item"
        data-testid="account-language"
        onClick={() => {
          setLocale(locale === 'ar' ? 'en' : 'ar');
          closeAccountMenu();
        }}
        aria-label={t('تغيير اللغة إلى الإنجليزية', 'Switch language to Arabic')}
      >
        <Languages size={16} aria-hidden="true" />
        <span>{locale === 'ar' ? 'English' : 'العربية'}</span>
      </button>
      <div className="ph-profile-menu-sep" role="separator" />
      {signOutError && <p className="ph-profile-menu-item" role="alert">{signOutError}</p>}
      <button type="button" role="menuitem" tabIndex={-1} className="ph-profile-menu-item" data-tone="danger" data-testid="logout-this-device" onClick={() => void handleSignOut('local')} disabled={signingOut}>
        <LogOut size={16} aria-hidden="true" />
        <span>{signingOut ? t('جارٍ الخروج…', 'Signing out…') : t('الخروج من هذا الجهاز', 'Log out from this device')}</span>
      </button>
      <button type="button" role="menuitem" tabIndex={-1} className="ph-profile-menu-item" data-tone="danger" data-testid="logout-all-devices" onClick={() => {
        closeAccountMenu();
        setConfirmingGlobalSignOut(true);
      }} disabled={signingOut}>
        <LogOut size={16} aria-hidden="true" />
        <span>{t('الخروج من كل الأجهزة', 'Log out from all devices')}</span>
      </button>
    </div>
  );

  const workspaceSwitcher = (origin: WorkspaceMenuOrigin) => {
    if (!activeWorkspace) return null;
    const isDrawer = origin === 'drawer';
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
    const menuOpen = workspaceMenuOrigin === origin;
    return (
      <div className="ph-ws-select" ref={(node) => { workspaceRootRefs.current[origin] = node; }}>
        <button
          ref={(node) => { workspaceTriggerRefs.current[origin] = node; }}
          type="button"
          className="ph-ws-trigger"
          data-testid={`ws-switcher-${origin}`}
          aria-haspopup="menu"
          aria-controls={workspaceMenuId}
          aria-expanded={menuOpen}
          aria-label={t(`مساحة العمل: ${wsLabel}. تغيير`, `Workspace: ${wsLabel}. Change`)}
          title={text ? undefined : wsLabel}
          onClick={() => openWorkspaceMenu(origin)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              openWorkspaceMenu(origin);
            }
          }}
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
        {menuOpen && (
          <div
            id={workspaceMenuId}
            className="ph-menu ph-ws-menu"
            role="menu"
            data-testid="workspace-menu"
            aria-label={t('مساحات العمل', 'Workspaces')}
            onKeyDown={menuKeyNav(
              () => Array.from(workspaceRootRefs.current[origin]?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []),
              () => closeWorkspaceMenu(true),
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
                  onClick={() => {
                    setWorkspaceMenuOrigin(null);
                    if (isDrawer) setDrawerOpen(false);
                  }}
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

  const sidebarBody = (origin: WorkspaceMenuOrigin) => {
    const isDrawer = origin === 'drawer';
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
            const expanded = openNavGroup === group.key;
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
                <div id={sectionId} className="ph-nav-panel" aria-hidden={!expanded} inert={!expanded}>
                  <div className="ph-nav-panel-inner">
                    <ul className="ph-nav-list">
                      {group.items.map((item) => navLink(item, isDrawer))}
                    </ul>
                  </div>
                </div>
              </section>
            );
          })}
        </nav>

        <div className="ph-sb-footer">
          {workspaceSwitcher(origin)}
          <div className="ph-sb-user" ref={(node) => { accountRootRefs.current[origin] = node; }}>
            <button
              ref={(node) => { accountTriggerRefs.current[origin] = node; }}
              type="button"
              className="ph-user-card"
              data-testid={isDrawer ? 'drawer-profile-trigger' : 'sidebar-profile-trigger'}
              title={text ? undefined : identity.fullName}
              aria-label={t(`قائمة الحساب: ${identity.fullName}`, `Account menu: ${identity.fullName}`)}
              aria-haspopup="menu"
              aria-controls={accountMenuId}
              aria-expanded={accountMenuOrigin === origin}
              onClick={() => openAccountMenu(origin)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  if (accountMenuOrigin !== origin) openAccountMenu(origin);
                  else accountMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
                }
              }}
            >
              <AccountAvatar
                fullName={identity.fullName}
                profileAvatarUrl={identity.profileAvatarUrl}
                githubAvatarUrl={identity.githubAvatarUrl}
              />
              {text && (
                <span className="ph-user-card-text">
                  <strong>{identity.fullName}</strong>
                  <small>{roleLabel || t('حساب', 'Account')}</small>
                </span>
              )}
            </button>
            {accountMenuOrigin === origin && profileMenu(origin)}
          </div>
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
  // Deliberate navbar shortcut: these authorized Create actions open the same pages as sidebar links.
  const createMenu = (
    <div className="ph-create-wrap" ref={createMenuRef}>
      <button
        ref={createTriggerRef}
        type="button"
        className="ph-primary-btn"
        data-testid="navbar-create"
        aria-haspopup="menu"
        aria-controls={createMenuId}
        aria-expanded={createOpen}
        aria-label={createLabel}
        onClick={toggleCreateMenu}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!createOpen) toggleCreateMenu();
            else createMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
          }
        }}
      >
        <Plus size={16} aria-hidden="true" />
        <span className="ph-hide-sm">{createLabel}</span>
        <ChevronDown size={14} aria-hidden="true" className="ph-create-caret" />
      </button>
      {createOpen && (
        <div
          id={createMenuId}
          className="ph-menu ph-create-menu"
          role="menu"
          data-testid="create-menu"
          aria-label={t('إجراءات الإنشاء', 'Create')}
          onKeyDown={menuKeyNav(
            () => Array.from(createMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
            () => closeCreateMenu(true),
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
    <>
    <div className="ph-app-frame" data-nav={collapsed ? 'rail' : 'full'}>
      <aside
        className="ph-sidebar"
        data-collapsed={collapsed ? 'true' : 'false'}
        data-tablet={isTablet ? 'true' : 'false'}
        data-testid="ph-sidebar"
      >
        {sidebarBody('sidebar')}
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
            {sidebarBody('drawer')}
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
              onClick={() => {
                setAccountMenuOrigin(null);
                setWorkspaceMenuOrigin(null);
                setCreateOpen(false);
                setDrawerOpen(true);
              }}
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

          <div className="ph-topbar-search">
            <button
              type="button"
              className="ph-search-btn"
              onClick={() => {
                setAccountMenuOrigin(null);
                setWorkspaceMenuOrigin(null);
                setCreateOpen(false);
                setSearchOpen(true);
              }}
              aria-label={t('بحث', 'Search')}
            >
              <Search size={16} aria-hidden="true" />
              <span className="ph-search-btn-text">{t('بحث…', 'Search…')}</span>
              <kbd className="ph-kbd ph-hide-md">⌘K</kbd>
            </button>
          </div>

          <div className="ph-topbar-right">
            {createActions.length > 0 && createMenu}

            {bellHref && (
              <Link href={bellHref} className="ph-icon-btn ph-icon-btn-ghost" aria-label={t('الإشعارات', 'Notifications')} title={t('الإشعارات', 'Notifications')} data-testid="navbar-notifications">
                <Bell size={18} aria-hidden="true" />
              </Link>
            )}

            <div className="ph-profile-wrap" ref={(node) => { accountRootRefs.current.navbar = node; }}>
              <button
                ref={(node) => { accountTriggerRefs.current.navbar = node; }}
                type="button"
                className="ph-profile-trigger"
                data-testid="navbar-profile"
                onClick={() => openAccountMenu('navbar')}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    if (accountMenuOrigin !== 'navbar') openAccountMenu('navbar');
                    else accountMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
                  }
                }}
                aria-controls={accountMenuId}
                aria-expanded={accountMenuOrigin === 'navbar'}
                aria-haspopup="menu"
                aria-label={t('قائمة الحساب', 'Account menu')}
              >
                <AccountAvatar
                  fullName={identity.fullName}
                  profileAvatarUrl={identity.profileAvatarUrl}
                  githubAvatarUrl={identity.githubAvatarUrl}
                />
                <span className="ph-profile-trigger-text">
                  <strong>{identity.fullName}</strong>
                  <small>{roleLabel || t('حساب', 'Account')}</small>
                </span>
              </button>
              {accountMenuOrigin === 'navbar' && profileMenu('navbar')}
            </div>
          </div>
        </header>

        <main className="ph-content">{children}</main>
      </div>
    </div>
    <ConfirmDialog
      isOpen={confirmingGlobalSignOut}
      onClose={() => setConfirmingGlobalSignOut(false)}
      onConfirm={() => {
        setConfirmingGlobalSignOut(false);
        void handleSignOut('global');
      }}
      title={t('تأكيد تسجيل الخروج من كل الأجهزة', 'Confirm sign out on all devices')}
      description={t(
        'سيتم تسجيل الخروج من كل أجهزتك وإبطال الجلسات النشطة. هل تريد المتابعة؟',
        'This will sign you out on every device and revoke active sessions. Continue?',
      )}
      confirmLabel={t('الخروج من كل الأجهزة', 'Log out from all devices')}
      isPending={signingOut}
      pendingLabel={t('جارٍ إبطال الجلسات…', 'Revoking sessions…')}
    />
    </>
  );
}
