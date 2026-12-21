import { EqualIcon } from '@eqds/icons';
import { LifeBuoy, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { NavLink } from 'react-router';
import { RouteOutlet } from '@/components/error-boundary';
import { ThemeToggle } from '@/components/theme-toggle';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { LanguageSwitcher, statusLabel, useTranslator } from '@/i18n';
import { supportUrl } from '@/lib/support-link';
import { cn } from '@/lib/utils';
import { logoutSession } from '@/state/session-slice';
import { useAppDispatch, useAppSelector } from '@/state/store';

const navigation = [
  { icon: 'settings', labelKey: 'shell.nav.operations', to: '/dashboard' },
  { icon: 'file_text', labelKey: 'shell.nav.studies', to: '/studies' },
];

function makeNavLinkClassName(padding: string) {
  return ({ isActive }: { isActive: boolean }) =>
    cn(
      `flex items-center gap-2.5 rounded-lg ${padding} text-sm font-medium transition-colors`,
      isActive
        ? 'bg-primary text-primary-foreground'
        : 'text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground',
    );
}

const navLinkClassName = makeNavLinkClassName('px-2.5 py-2');
const SIDEBAR_COLLAPSED_KEY = 'chronicle.sidebar-collapsed';

function storedSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
  } catch {
    return false;
  }
}
const mobileNavLinkClassName = makeNavLinkClassName('px-3 py-2.5');

export function AppShell() {
  const [isMobileNavOpen, setMobileNavOpen] = useState(false);
  const [isSidebarCollapsed, setSidebarCollapsed] = useState(storedSidebarCollapsed);
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(isSidebarCollapsed));
    } catch {
      /* Storage may be disabled; the choice lasts for this page only. */
    }
  }, [isSidebarCollapsed]);
  const toggleSidebar = () => setSidebarCollapsed((collapsed) => !collapsed);
  const closeMobileNav = () => setMobileNavOpen(false);
  const dispatch = useAppDispatch();
  const session = useAppSelector((state) => state.session);
  const { t } = useTranslator();

  return (
    <div className="eq-root eq-app-shell min-h-screen bg-background text-foreground">
      <a className="eq-skip-link" href="#main-content">
        {t('shell.skip_to_main')}
      </a>

      <div className="flex min-h-screen w-full">
        {/* Desktop sidebar */}
        <aside
          className={cn(
            'sticky top-0 hidden h-screen shrink-0 self-start overflow-y-auto border-r border-border bg-sidebar px-3 py-5 md:flex md:flex-col',
            isSidebarCollapsed ? 'w-18' : 'w-64',
          )}
        >
          <div className="mb-6 flex items-center justify-between gap-2 px-2">
            <div className={cn('overflow-hidden', isSidebarCollapsed && 'sr-only')}>
              <p className="text-2xs font-bold uppercase tracking-eyebrow text-primary" translate="no">
                Chronicle
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('shell.research_operations')}</p>
            </div>
            <Button aria-label={t('shell.toggle_sidebar')} onClick={toggleSidebar} size="icon" variant="ghost">
              {isSidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </Button>
          </div>

          <nav aria-label={t('shell.primary_nav')} className="flex-1 space-y-1">
            {navigation.map(({ icon, labelKey, to }) => (
              <NavLink
                aria-label={isSidebarCollapsed ? t(labelKey) : undefined}
                className={navLinkClassName}
                key={to}
                to={to}
              >
                <EqualIcon className="h-4 w-4 shrink-0" name={icon} />
                {!isSidebarCollapsed && <span>{t(labelKey)}</span>}
              </NavLink>
            ))}
          </nav>

          <div className="mt-auto space-y-2 border-t border-border pt-3">
            <a
              aria-label={isSidebarCollapsed ? t('shell.contact_support') : undefined}
              className={cn(
                'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent hover:text-foreground',
                isSidebarCollapsed && 'justify-center',
              )}
              href={supportUrl()}
              rel="noreferrer"
              target="_blank"
            >
              <LifeBuoy className="h-4 w-4 shrink-0" />
              {!isSidebarCollapsed && <span>{t('shell.contact_support')}</span>}
            </a>
            <div className={cn('flex items-center gap-2 px-2', isSidebarCollapsed && 'justify-center')}>
              <ThemeToggle />
              {!isSidebarCollapsed && <LanguageSwitcher />}
            </div>
          </div>
        </aside>

        {/* Main content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 border-b border-border bg-background/95 px-4 py-3 backdrop-blur-sm sm:px-6">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Dialog onOpenChange={setMobileNavOpen} open={isMobileNavOpen}>
                  <DialogTrigger asChild>
                    <Button aria-label={t('shell.open_navigation')} className="md:hidden" size="icon" variant="ghost">
                      <EqualIcon className="h-5 w-5" name="menu" />
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="md:hidden" variant="navigation">
                    <DialogTitle className="sr-only">{t('shell.mobile_nav_title')}</DialogTitle>
                    <DialogDescription className="sr-only">{t('shell.mobile_nav_description')}</DialogDescription>
                    <div className="mb-6 flex items-center gap-2">
                      <div>
                        <p className="text-sm font-bold tracking-tight text-foreground" translate="no">
                          Chronicle
                        </p>
                        <p className="text-xs text-muted-foreground">{t('shell.research_operations')}</p>
                      </div>
                    </div>
                    <nav aria-label={t('shell.primary_nav')} className="space-y-1">
                      {navigation.map(({ icon, labelKey, to }) => (
                        <NavLink className={mobileNavLinkClassName} key={to} onClick={closeMobileNav} to={to}>
                          <EqualIcon className="h-4 w-4 shrink-0" name={icon} />
                          <span>{t(labelKey)}</span>
                        </NavLink>
                      ))}
                    </nav>
                    <div className="mt-6 space-y-3 border-t border-border pt-4">
                      <a
                        className={mobileNavLinkClassName({ isActive: false })}
                        href={supportUrl()}
                        rel="noreferrer"
                        target="_blank"
                      >
                        <LifeBuoy className="h-4 w-4 shrink-0" />
                        <span>{t('shell.contact_support')}</span>
                      </a>
                      <LanguageSwitcher />
                    </div>
                  </DialogContent>
                </Dialog>
                <div>
                  <h1 className="text-base font-semibold tracking-tight text-foreground" translate="no">
                    Chronicle
                  </h1>
                  <p className="hidden text-xs text-muted-foreground sm:block">{t('shell.console_subtitle')}</p>
                </div>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                {session.user?.name && (
                  <span
                    className="hidden min-w-0 max-w-48 truncate text-sm text-muted-foreground sm:inline"
                    title={session.user.name}
                  >
                    {session.user.name}
                  </span>
                )}
                {/* Hidden on phones: the header cluster would otherwise overflow a 390px viewport. */}
                <Badge
                  className="hidden sm:inline-flex"
                  variant={session.status === 'authenticated' ? 'success' : 'warning'}
                >
                  {session.status === 'authenticated'
                    ? t('shell.signed_in')
                    : statusLabel(t, 'session', session.status)}
                </Badge>
                {/* Without this there was no way off a signed-in session at all, which on a
                    shared lab machine leaves the next person holding the last one's dashboard. */}
                <Button
                  aria-label={t('shell.sign_out')}
                  onClick={() => {
                    void dispatch(logoutSession());
                  }}
                  size="sm"
                  variant="outline"
                >
                  <LogOut className="h-4 w-4 sm:mr-1.5" />
                  <span className="hidden sm:inline">{t('shell.sign_out')}</span>
                </Button>
                <div className="flex items-center gap-2 md:hidden">
                  <ThemeToggle />
                </div>
              </div>
            </div>
          </header>

          <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:px-8" id="main-content" tabIndex={-1}>
            <RouteOutlet />
          </main>
        </div>
      </div>
    </div>
  );
}
