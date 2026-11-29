import {
  CIATEC_PASSWORD_MIN_LENGTH,
  meetsCiatecPasswordPolicy,
  signInRequestSchema,
  signUpRequestSchema,
} from '@vuoo/contracts';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@vuoo/ui';
import { useState, type SyntheticEvent } from 'react';
import { Navigate, useLocation } from 'react-router';

import { ApiError, describeApiError } from '../api.js';
import { useAuth, type SignInProvider } from '../auth.js';
import { LocaleSwitch, useT } from '../i18n.js';

// The door of the web app (ADR-0005): sign in with a CIATEC account, create one, or use a `local` account
// (development, E2E and the fallback when api.ciatec.org is down, ADR-0005).

/** Returns only to paths within the app itself. */
function redirectTarget(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/';
}

type Mode = { kind: 'sign-in'; provider: SignInProvider } | { kind: 'sign-up' };

export function LoginPage() {
  const { session, signIn, signUp } = useAuth();
  const t = useT();
  const location = useLocation();
  const [mode, setMode] = useState<Mode>({ kind: 'sign-in', provider: 'ciatec' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (session.status === 'authenticated') {
    return <Navigate to={redirectTarget(location.state)} replace />;
  }

  function switchTo(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = { email: data.get('email'), password: data.get('password') };
    setError(null);

    if (mode.kind === 'sign-up') {
      const input = signUpRequestSchema.safeParse({ ...fields, displayName: data.get('name') });
      if (!input.success) {
        setError(t('admin.signUp.error.invalidInput'));
        return;
      }
      if (!meetsCiatecPasswordPolicy(input.data.password)) {
        setError(t('admin.error.weakPassword'));
        return;
      }
      await run(() => signUp(input.data));
      return;
    }

    const input = signInRequestSchema.safeParse(fields);
    if (!input.success) {
      setError(t('admin.login.error.invalidInput'));
      return;
    }
    await run(() => signIn(mode.provider, input.data));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      // The `local` sign-in answers a wrong password with 401 UNAUTHENTICATED (ADR-0005).
      setError(
        caught instanceof ApiError && caught.code === 'UNAUTHENTICATED'
          ? t('admin.login.error.wrongCredentials')
          : describeApiError(caught, t),
      );
      setBusy(false);
    }
  }

  const signingUp = mode.kind === 'sign-up';
  const local = mode.kind === 'sign-in' && mode.provider === 'local';
  const description = signingUp
    ? t('admin.signUp.description')
    : local
      ? t('admin.login.localDescription')
      : t('admin.login.description');

  return (
    <main className="relative flex min-h-dvh items-center justify-center bg-background p-4 font-sans text-foreground">
      <div className="absolute top-4 right-4">
        <LocaleSwitch />
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>{signingUp ? t('admin.signUp.title') : t('admin.app.title')}</CardTitle>
          <CardDescription>{description}</CardDescription>
          {/* Development only: login hint read from apps/web/.env.local (ignored by Git). */}
          {import.meta.env.DEV && import.meta.env.VITE_DEV_LOGIN_HINT && (
            <p className="rounded-md border border-dashed p-2 text-sm text-muted-foreground">
              {t('admin.login.devHint', { hint: String(import.meta.env.VITE_DEV_LOGIN_HINT) })}
            </p>
          )}
        </CardHeader>
        <CardContent className="grid gap-4">
          <form
            key={signingUp ? 'sign-up' : 'sign-in'}
            className="grid gap-4"
            onSubmit={(event) => void submit(event)}
            noValidate
          >
            {signingUp && (
              <div className="grid gap-2">
                <Label htmlFor="name">{t('admin.signUp.name')}</Label>
                <Input id="name" name="name" autoComplete="name" maxLength={100} required />
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="email">{t('admin.login.email')}</Label>
              <Input id="email" name="email" type="email" autoComplete="username" required />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="password">{t('admin.login.password')}</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={signingUp ? 'new-password' : 'current-password'}
                required
              />
              {signingUp && (
                <p className="text-sm text-muted-foreground">
                  {t('admin.signUp.passwordHint', { min: CIATEC_PASSWORD_MIN_LENGTH })}
                </p>
              )}
            </div>
            {error && (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Button type="submit" disabled={busy}>
              {signingUp
                ? busy
                  ? t('admin.signUp.submitting')
                  : t('admin.signUp.submit')
                : busy
                  ? t('admin.login.submitting')
                  : t('admin.login.submit')}
            </Button>
          </form>

          <div className="grid gap-1 text-center text-sm">
            {signingUp ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  switchTo({ kind: 'sign-in', provider: 'ciatec' });
                }}
              >
                {t('admin.signUp.toSignIn')}
              </Button>
            ) : (
              <>
                {!local && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      switchTo({ kind: 'sign-up' });
                    }}
                  >
                    {t('admin.login.toSignUp')}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  onClick={() => {
                    switchTo({ kind: 'sign-in', provider: local ? 'ciatec' : 'local' });
                  }}
                >
                  {local ? t('admin.login.useCiatec') : t('admin.login.useLocal')}
                </Button>
              </>
            )}
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
