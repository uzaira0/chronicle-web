import { Building2, LoaderCircle, LockKeyhole, ShieldCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslator } from '@/i18n';
import {
  DASHBOARD_CREDENTIAL_ACCOUNT,
  DASHBOARD_LOGIN_RATE_LIMITED_MESSAGE,
  DASHBOARD_LOGIN_REJECTED_MESSAGE,
  DASHBOARD_LOGIN_UNAVAILABLE_MESSAGE,
  rememberDashboardCredential,
} from '@/lib/bootstrap-auth';
import { DASHBOARD_SIGN_IN_FAILED_MESSAGE, loginWithPassword } from '@/state/session-slice';
import { useAppDispatch } from '@/state/store';

type LoginPageProps = {
  /** SSO entry point, when the backend advertises one. Rendered as a secondary affordance. */
  loginUrl?: string | null;
  /** False when the server has no dashboard password: the page then offers only the SSO link. */
  passwordLoginEnabled?: boolean;
  providerLabel?: string;
  /** Where to go once the password is accepted. Omitted when the page is rendered in place
   *  of the dashboard by `SessionBootstrap` — there the session status change is the
   *  transition, and navigating would throw the user off the route they asked for. */
  redirectTo?: string;
};

// bootstrap-auth raises fixed English sentences (its tests read them verbatim); translate the
// known ones here and pass anything else through.
const LOGIN_FAILURE_KEYS: Record<string, string> = {
  [DASHBOARD_LOGIN_REJECTED_MESSAGE]: 'login.password_rejected',
  [DASHBOARD_LOGIN_RATE_LIMITED_MESSAGE]: 'login.rate_limited',
  [DASHBOARD_LOGIN_UNAVAILABLE_MESSAGE]: 'login.unavailable',
  [DASHBOARD_SIGN_IN_FAILED_MESSAGE]: 'login.unknown_failure',
};

function loginFailureMessage(cause: string, t: (key: string) => string): string {
  const key = LOGIN_FAILURE_KEYS[cause];
  return key ? t(key) : cause;
}

export function LoginPage({ loginUrl = null, passwordLoginEnabled = true, providerLabel, redirectTo }: LoginPageProps) {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { t } = useTranslator();
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    // The submit button is disabled while a request is open, but a second Enter keypress can
    // still land between the click and the re-render, and every attempt counts against the
    // backend rate limit.
    if (isSubmitting) return;

    if (password.length === 0) {
      setErrorMessage(t('login.empty_password'));
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      await dispatch(loginWithPassword(password)).unwrap();
      rememberDashboardCredential(password);
      setPassword('');
      setIsSubmitting(false);
      // Chromium's guidance for a sign-in sent with fetch pairs removing the form with a History change. In place, the
      // address and state stay as they are, so the requested route and any draft kept behind this screen are untouched.
      if (redirectTo) void navigate(redirectTo, { replace: true });
      else window.history.replaceState(window.history.state, '');
    } catch (cause) {
      setIsSubmitting(false);
      setErrorMessage(
        typeof cause === 'string' && cause.length > 0 ? loginFailureMessage(cause, t) : t('login.unknown_failure'),
      );
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-center gap-3 text-primary">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-eyebrow-wide" translate="no">
              Chronicle
            </span>
          </div>
          <CardTitle as="h1">{t('login.title')}</CardTitle>
          <CardDescription>{t(passwordLoginEnabled ? 'login.description' : 'login.description_sso')}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
          >
            {passwordLoginEnabled ? (
              <>
                {/* Password managers file the password under this account name; the dashboard has no user field. */}
                <input
                  autoComplete="username"
                  hidden
                  name="username"
                  readOnly
                  type="text"
                  value={DASHBOARD_CREDENTIAL_ACCOUNT}
                />
                <div className="flex flex-col gap-2">
                  <Label htmlFor="dashboard-password" required>
                    {t('login.password_label')}
                  </Label>
                  <Input
                    aria-required
                    autoComplete="current-password"
                    id="dashboard-password"
                    name="password"
                    onChange={(event) => {
                      setPassword(event.target.value);
                    }}
                    placeholder="••••••••"
                    type="password"
                    value={password}
                  />
                </div>

                {errorMessage && (
                  <p className="text-sm text-destructive" role="alert">
                    {errorMessage}
                  </p>
                )}

                <Button disabled={isSubmitting} type="submit">
                  {isSubmitting ? (
                    <>
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                      {t('login.signing_in')}
                    </>
                  ) : (
                    <>
                      <LockKeyhole className="mr-2 h-4 w-4" />
                      {t('login.sign_in')}
                    </>
                  )}
                </Button>
              </>
            ) : (
              !loginUrl && (
                <p className="text-sm text-destructive" role="alert">
                  {t('login.no_method')}
                </p>
              )
            )}

            {loginUrl && (
              <Button asChild variant="outline">
                <a href={loginUrl}>
                  <Building2 className="mr-2 h-4 w-4" />
                  {t('login.continue_with', {
                    provider:
                      providerLabel && providerLabel !== 'Institutional SSO'
                        ? providerLabel
                        : t('login.default_provider'),
                  })}
                </a>
              </Button>
            )}
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
