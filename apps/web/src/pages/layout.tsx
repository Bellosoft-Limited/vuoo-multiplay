import { Button, cn } from '@vuoo/ui';
import type { ReactNode } from 'react';
import { Link, NavLink, Outlet } from 'react-router';

import { useAuth, useSessionUser } from '../auth.js';
import { LocaleSwitch, useT } from '../i18n.js';

/**
 * Shell of the signed-in screens: the experience menu and its pages. Hidden in print: only the QR Code and
 * the URL go on paper. Renders children when given (the menu at /), else the nested route.
 */
export function Layout({ children }: { children?: ReactNode }) {
  const user = useSessionUser();
  const { logout } = useAuth();
  const t = useT();
  const width = 'max-w-5xl';
  return (
    <div className="min-h-dvh bg-background font-sans text-foreground">
      <header className="border-b border-border print:hidden">
        <div className={cn('mx-auto flex items-center justify-between gap-4 px-4 py-3', width)}>
          <div className="flex items-center gap-4">
            <Link to="/" className="text-lg font-semibold">
              {t('admin.app.title')}
            </Link>
            <nav className="flex items-center gap-3 text-sm" aria-label={t('admin.layout.nav')}>
              <NavLink
                to="/"
                end
                className={({ isActive }) =>
                  cn('hover:underline', isActive ? 'font-medium' : 'text-muted-foreground')
                }
              >
                {t('admin.layout.experiences')}
              </NavLink>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-muted-foreground sm:inline">{user.displayName}</span>
            <LocaleSwitch />
            <Button variant="outline" size="sm" onClick={() => void logout()}>
              {t('admin.layout.signOut')}
            </Button>
          </div>
        </div>
      </header>
      <main className={cn('mx-auto px-4 py-6 print:max-w-none print:p-0', width)}>
        {children ?? <Outlet />}
      </main>
    </div>
  );
}
