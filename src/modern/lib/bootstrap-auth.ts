import { SESSION_IDLE_WINDOW_MS_FIELD } from '@/generated/chronicle-contracts';
import { getCurrentLanguageTag } from '@/i18n/language-context';
import { AUTH_DASHBOARD_LOGIN_ENDPOINT, AUTH_SESSION_ENDPOINT } from '@/lib/auth-endpoints';
import { getErrorMessage } from '@/lib/errors';
import { timeoutSignal } from '@/lib/request-timeout';
import { fetch } from '@/lib/retry-after';

const CSRF_COOKIE = 'ol_csrf_token';
const INSTITUTIONAL_SSO_LABEL = 'Institutional SSO';
const DASHBOARD_PROVIDER_LABEL = 'Chronicle dashboard';

// User-facing copy for every way the dashboard password exchange can fail. These are read
// verbatim by the login page, so they must stay free of internal detail.
export const DASHBOARD_LOGIN_REJECTED_MESSAGE = 'The server rejected that password. Check it and try again.';
export const DASHBOARD_LOGIN_RATE_LIMITED_MESSAGE = 'Too many sign-in attempts. Please try again later.';
export const DASHBOARD_LOGIN_UNAVAILABLE_MESSAGE = 'Sign-in is temporarily unavailable. Try again in a moment.';
export const AUTH_SESSION_NETWORK_FAILED_MESSAGE =
  'Unable to reach the Chronicle session service. Check your connection and try again.';

// The two transport failures below carry the HTTP status, so they cannot be compared whole.
// `SessionBootstrap` matches on these prefixes to render the translated equivalent.
export const AUTH_SESSION_FAILED_PREFIX = 'Auth session request failed with status ';
export const TESTING_LOGIN_FAILED_PREFIX = 'Testing login request failed with status ';

type JwtPayload = {
  email?: string;
  exp?: number;
  family_name?: string;
  given_name?: string;
  name?: string;
  sub?: string;
};

export type SessionUser = {
  email: string | null;
  id: string | null;
  name: string | null;
  roles: string[];
};

export type BootstrapSession = {
  authMode: 'cookie-bootstrap' | 'institutional-sso';
  csrfToken: string | null;
  expiresAt: number | null;
  idleExpiresAt?: number | null;
  [SESSION_IDLE_WINDOW_MS_FIELD]?: number | null;
  loginUrl: string | null;
  /** Reported by a signed-out session: false when the server has no dashboard password to check. */
  passwordLoginEnabled?: boolean;
  providerLabel: string;
  status: 'authenticated' | 'awaiting-sso';
  tokenSource: 'sso-session' | 'testing-login' | 'dashboard-login';
  testingLoginEnabled: boolean;
  user: SessionUser | null;
};

function getCookie(name: string): string | null {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = document.cookie.match(new RegExp(`(?:^|; )${escapedName}=([^;]*)`));
  const cookieValue = match?.[1];
  return cookieValue ? decodeURIComponent(cookieValue) : null;
}

export function getResearcherCsrfToken(): string | null {
  return getCookie(CSRF_COOKIE);
}

function toSessionUser(payload: JwtPayload | SessionUser | null): SessionUser | null {
  if (!payload) {
    return null;
  }

  if ('roles' in payload && 'id' in payload && 'email' in payload && 'name' in payload) {
    return payload;
  }

  const displayName = payload.name ?? [payload.given_name, payload.family_name].filter(Boolean).join(' ');

  return {
    email: payload.email ?? null,
    id: payload.sub ?? null,
    name: displayName || null,
    // Authorization roles are accepted only from the server-normalized SessionUser shape.
    // Raw JWT claim namespaces are deployment-specific and must not be interpreted in-browser.
    roles: [],
  };
}

type ServerSessionResponse = {
  authenticated?: boolean;
  authMode?: BootstrapSession['authMode'];
  csrfToken?: string | null;
  expiresAt?: number | null;
  idleExpiresAt?: number | null;
  [SESSION_IDLE_WINDOW_MS_FIELD]?: number | null;
  loginUrl?: string | null;
  passwordLoginEnabled?: boolean;
  providerLabel?: string;
  status?: BootstrapSession['status'];
  testingLoginEnabled?: boolean;
  tokenSource?: BootstrapSession['tokenSource'];
  user?: SessionUser | JwtPayload | null;
};

async function fetchServerSession(): Promise<ServerSessionResponse> {
  let response: Response;
  try {
    response = await fetch(AUTH_SESSION_ENDPOINT, {
      operation: 'authSession',
      credentials: 'same-origin',
      headers: { 'Accept-Language': getCurrentLanguageTag() },
      signal: timeoutSignal(),
    });
  } catch {
    throw new Error(AUTH_SESSION_NETWORK_FAILED_MESSAGE);
  }

  // An expired or invalid cookie requires sign-in again.
  if (response.status === 401) {
    return { authenticated: false, testingLoginEnabled: false };
  }

  if (!response.ok) {
    throw new Error(`${AUTH_SESSION_FAILED_PREFIX}${response.status}.`);
  }

  return readJsonObject(response, AUTH_SESSION_NETWORK_FAILED_MESSAGE);
}

async function readJsonObject(
  response: Response,
  failureMessage?: string,
): Promise<ServerSessionResponse & { error?: string }> {
  try {
    const payload = (await response.json()) as unknown;
    if (!payload || typeof payload !== 'object') return {};
    const session = payload as ServerSessionResponse & { error?: string };
    return {
      ...session,
      expiresAt: browserSessionDeadline(session.expiresAt, response.headers),
      idleExpiresAt: browserSessionDeadline(session.idleExpiresAt, response.headers),
    };
  } catch {
    if (failureMessage) throw new Error(failureMessage);
    return {};
  }
}

/** Keep server deadlines in the same clock as the dashboard's expiry timer. */
function browserSessionDeadline(value: number | null | undefined, headers: Headers): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const serverNow = Date.parse(headers.get('Date') ?? '');
  return Number.isFinite(serverNow) ? Date.now() + (value - serverNow) : value;
}

/** The account name password managers file the dashboard password under. A stable identifier, never translated. */
export const DASHBOARD_CREDENTIAL_ACCOUNT = 'chronicle-dashboard';

// Chromium only, secure contexts only; TypeScript's DOM library does not declare it.
type PasswordCredentialConstructor = new (data: { id: string; password: string }) => Credential;

/** Asks the browser to save the dashboard password after a sign-in made with fetch, where it has the API. */
export function rememberDashboardCredential(password: string): void {
  const PasswordCredential = (globalThis as { PasswordCredential?: PasswordCredentialConstructor }).PasswordCredential;
  // A browser that lacks the API, or a user who declines, only loses the offer to save: the sign-in already succeeded
  // and must not fail or wait on it, so every refusal and error is ignored.
  if (!PasswordCredential || !('credentials' in navigator)) return;
  try {
    navigator.credentials
      .store(new PasswordCredential({ id: DASHBOARD_CREDENTIAL_ACCOUNT, password }))
      .catch(() => undefined);
  } catch {
    // A synchronous refusal is the same declined offer.
  }
}

/**
 * Exchanges the dashboard password for a session cookie. The backend sets `chronicle_auth`
 * and `ol_csrf_token` on the response. Read the CSRF token from the response body or cookie.
 */
export async function requestDashboardLogin(password: string): Promise<BootstrapSession> {
  let response: Response;
  try {
    response = await fetch(AUTH_DASHBOARD_LOGIN_ENDPOINT, {
      operation: 'dashboardLogin',
      body: JSON.stringify({ password }),
      credentials: 'same-origin',
      headers: { 'Accept-Language': getCurrentLanguageTag(), 'Content-Type': 'application/json' },
      method: 'POST',
      signal: timeoutSignal(),
    });
  } catch {
    throw new Error(DASHBOARD_LOGIN_UNAVAILABLE_MESSAGE);
  }

  if (response.status === 429) {
    throw new Error(DASHBOARD_LOGIN_RATE_LIMITED_MESSAGE);
  }

  // Always the fixed sentence: the login page translates it, while server text arrives untranslated.
  if (response.status === 401) {
    throw new Error(DASHBOARD_LOGIN_REJECTED_MESSAGE);
  }

  if (!response.ok) {
    throw new Error(DASHBOARD_LOGIN_UNAVAILABLE_MESSAGE);
  }

  const payload = await readJsonObject(response);
  if (!payload.authenticated) {
    throw new Error(getErrorMessage(payload, DASHBOARD_LOGIN_REJECTED_MESSAGE));
  }

  return toAuthenticatedBootstrapSession(
    payload,
    DASHBOARD_PROVIDER_LABEL,
    'dashboard-login',
    payload.testingLoginEnabled ?? false,
  );
}

function toAuthenticatedBootstrapSession(
  session: ServerSessionResponse,
  providerLabel: string,
  tokenSource: BootstrapSession['tokenSource'],
  testingLoginEnabled: boolean,
): BootstrapSession {
  return {
    authMode: session.authMode ?? 'cookie-bootstrap',
    csrfToken: session.csrfToken ?? getCookie(CSRF_COOKIE),
    expiresAt: session.expiresAt ?? null,
    idleExpiresAt: session.idleExpiresAt ?? null,
    [SESSION_IDLE_WINDOW_MS_FIELD]: session[SESSION_IDLE_WINDOW_MS_FIELD] ?? null,
    loginUrl: null,
    providerLabel: session.providerLabel ?? providerLabel,
    status: session.status ?? 'authenticated',
    testingLoginEnabled,
    tokenSource: session.tokenSource ?? tokenSource,
    user: toSessionUser(session.user ?? null),
  };
}

function toAwaitingSsoSession(session: ServerSessionResponse): BootstrapSession {
  return {
    authMode: 'institutional-sso',
    csrfToken: session.csrfToken ?? getCookie(CSRF_COOKIE),
    expiresAt: null,
    loginUrl: session.loginUrl ?? null,
    // A session the server did not describe (a 401) keeps the password form: only the server can rule it out.
    passwordLoginEnabled: session.passwordLoginEnabled ?? true,
    providerLabel: session.providerLabel ?? INSTITUTIONAL_SSO_LABEL,
    status: 'awaiting-sso',
    testingLoginEnabled: session.testingLoginEnabled ?? false,
    tokenSource: 'sso-session',
    user: null,
  };
}

export async function initializeBootstrapSession(): Promise<BootstrapSession> {
  const session = await fetchServerSession();
  const testingLoginEnabled = session.testingLoginEnabled ?? false;

  if (session.authenticated) {
    return toAuthenticatedBootstrapSession(session, INSTITUTIONAL_SSO_LABEL, 'sso-session', testingLoginEnabled);
  }

  return toAwaitingSsoSession(session);
}
