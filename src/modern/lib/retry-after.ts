import { timeoutSignal } from './request-timeout';

const MAX_DELAY_MS = 3_600_000;
type Wait = { status: 429 | 503; until: number };
const memory = new Map<string, Wait>();

// Date.parse also accepts numbers, signed seconds and fragments of dates.
function httpDate(value: string | null): number {
  return value &&
    /^(?:[A-Za-z]+, \d\d[ -][A-Za-z]{3}[ -]\d{2,4} \d\d:\d\d:\d\d GMT|[A-Za-z]{3} [A-Za-z]{3} [ \d]\d \d\d:\d\d:\d\d \d{4})$/.test(
      value,
    )
    ? Date.parse(value.endsWith('GMT') ? value : `${value} GMT`)
    : Number.NaN;
}

function retryDelay(headers: Headers): number {
  const value = headers.get('Retry-After');
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Math.min(MAX_DELAY_MS, Number(value) * 1000);
  const retry = httpDate(value);
  if (!Number.isFinite(retry)) return 0;
  const server = httpDate(headers.get('Date'));
  return Number.isFinite(server) ? Math.min(MAX_DELAY_MS, retry - server) : 60_000;
}

// Keep the original response readable by the caller, even for a proxy error page.
async function serverUnavailable(response: Response): Promise<boolean> {
  try {
    const problem: unknown = await response.clone().json();
    if (!problem || typeof problem !== 'object' || !('type' in problem)) return false;
    if ('status' in problem && problem.status !== response.status) return false;
    return problem.type === 'SERVICE_UNAVAILABLE' || problem.type === 'tag:chronicle.internal,2026:SERVICE_UNAVAILABLE';
  } catch {
    return false;
  }
}

function now(): number {
  return performance.timeOrigin + performance.now();
}

function activeWait(key: string): Wait | undefined {
  const time = now();
  let wait = memory.get(key);
  if (wait && wait.until <= time) {
    memory.delete(key);
    wait = undefined;
  }
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw) as { status?: unknown; until?: unknown } | null;
      if (
        saved &&
        (saved.status === 429 || saved.status === 503) &&
        typeof saved.until === 'number' &&
        saved.until > time &&
        saved.until <= time + MAX_DELAY_MS
      ) {
        if (!wait || saved.until > wait.until) wait = { status: saved.status, until: saved.until };
      } else localStorage.removeItem(key);
    }
  } catch {
    // Storage can be blocked or contain malformed data.
  }
  return wait;
}

function serverKey(origin: string): string {
  return `chronicle.retry-after:${origin}`;
}

export function serverIsWaiting(origin: string): boolean {
  return !!activeWait(serverKey(origin));
}

/** Only fixed operation names reach storage. Never queue a password, form or write for later replay. */
export async function fetch(
  input: RequestInfo,
  { operation, ...init }: RequestInit & { operation: string },
): Promise<Response> {
  const url = typeof input === 'string' ? input : input.url;
  const origin = url.startsWith('/') ? window.location.origin : new URL(url).origin;
  const server = serverKey(origin);
  const route = `${server}:${operation}`;
  const pending = activeWait(server) ?? activeWait(route);
  if (pending) return new Response(null, { status: pending.status });

  // RTK Query puts its deadline on the Request itself.
  const signal = init.signal ?? (typeof input === 'string' ? timeoutSignal() : input.signal);
  const response = await globalThis.fetch(input, { ...init, signal });
  const { status } = response;
  if (status !== 429 && status !== 503) return response;
  const delay = retryDelay(response.headers);
  if (delay <= 0) return response;
  const until = now() + delay;
  const key = status === 503 && (await serverUnavailable(response)) ? server : route;
  // A shorter wait from another in-flight response must not shorten the first one.
  if (until > (activeWait(key)?.until ?? 0)) {
    try {
      localStorage.setItem(key, JSON.stringify({ status, until }));
    } catch {
      memory.set(key, { status, until });
    }
  }
  return response;
}
