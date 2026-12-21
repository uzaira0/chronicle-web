import { afterAll, afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { diaryProgress } from '@/components/tud/tud-progress';
import { DEFAULT_SUPPORT_URL, supportUrl } from '@/lib/support-link';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

let counts: Record<string, number> | undefined;
const countRequests: (readonly string[])[] = [];

// mock.module is process-wide: spread the real module and fake only the compliance counts query.
const realApi = await import('@/state/study-operations-api');
const { useGetComplianceCountsQuery: realCountsQuery } = realApi;
let faking = true;
afterAll(() => {
  faking = false;
});
await mock.module('@/state/study-operations-api', () => ({
  ...realApi,
  useGetComplianceCountsQuery: (...args: Parameters<typeof realCountsQuery>) => {
    if (!faking) return realCountsQuery(...args);
    countRequests.push(args[0] as readonly string[]);
    return { currentData: counts, data: counts, isFetching: false };
  },
}));

const {
  ComplianceCountLink,
  ComplianceRiseBanner,
  StudyComplianceCountLink,
  complianceCountText,
  useComplianceCounts,
} = await import('./compliance-count');
const { RETENTION_WARNING_DAYS, StudyNotices, retentionNotice } = await import('./study-notices');

const DAY = 86_400_000;

beforeEach(() => {
  localStorage.clear();
  counts = undefined;
  countRequests.length = 0;
});
afterEach(cleanup);

/** A study list's counts, read at once and shown per study. */
function CountList({ ids }: { ids: string[] }) {
  const value = useComplianceCounts(ids);
  return (
    <MemoryRouter>
      {['s1', 's2', 's3'].map((id) => (
        <ComplianceCountLink count={value?.[id] ?? null} key={id} studyId={id} />
      ))}
    </MemoryRouter>
  );
}

describe('the compliance count', () => {
  it('queries the study list with sorted, unique IDs', () => {
    counts = { s1: 2, s2: 0 };
    render(<CountList ids={['s2', 's1', 's2']} />);
    expect(new Set(countRequests.map((ids) => ids.join(',')))).toEqual(new Set(['s1,s2']));
    expect(screen.getByRole('link', { name: /2 need attention/ }).getAttribute('href')).toBe('/studies/s1/compliance');
    expect(screen.getByRole('link', { name: /All Clear/ }).getAttribute('href')).toBe('/studies/s2/compliance');
    // A study missing from the answer (a legacy server answers {}) has no count.
    expect(screen.getByRole('link', { name: /Not Available/ }).getAttribute('href')).toBe('/studies/s3/compliance');
  });

  it('the study page asks for its own study only', () => {
    counts = { s1: 1 };
    render(
      <MemoryRouter>
        <StudyComplianceCountLink studyId="s1" />
      </MemoryRouter>,
    );
    expect(countRequests.at(-1)).toEqual(['s1']);
    expect(screen.getByRole('link', { name: /1 needs attention/ })).toBeTruthy();
  });

  it('words the count', () => {
    const t = ((key: string, values?: { count?: number }) => `${key}:${values?.count ?? ''}`) as Parameters<
      typeof complianceCountText
    >[0];
    expect(complianceCountText(t, null)).toBe('compliance_count.unknown:');
    expect(complianceCountText(t, 0)).toBe('compliance_count.none:');
    expect(complianceCountText(t, 4)).toBe('compliance_count.count:4');
  });

  it('shows a banner only when the count rises past what the researcher saw, and Dismiss clears it', () => {
    counts = { s1: 1 };
    const view = render(
      <MemoryRouter>
        <ComplianceRiseBanner studyId="s1" />
      </MemoryRouter>,
    );
    // The first count a browser sees is its baseline.
    expect(screen.queryByRole('status')).toBeNull();
    counts = { s1: 3 };
    view.rerender(
      <MemoryRouter>
        <ComplianceRiseBanner studyId="s1" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('status').textContent).toMatch(/3/);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
    expect(localStorage.getItem('chronicle.compliance-seen.s1')).toBe('3');
  });

  it('marks the count seen on the Compliance page without a banner', () => {
    localStorage.setItem('chronicle.compliance-seen.s1', '0');
    counts = { s1: 1 };
    render(
      <MemoryRouter>
        <ComplianceRiseBanner onCompliancePage studyId="s1" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('status')).toBeNull();
    expect(localStorage.getItem('chronicle.compliance-seen.s1')).toBe('1');
  });
});

describe('GET /compliance/counts', () => {
  it('keeps UUID queries below 5 KiB, merges batches of 100 and refuses a malformed answer', async () => {
    const seen: string[][] = [];
    const urlBytes: number[] = [];
    const savedFetch = globalThis.fetch;
    const restoreRequest = installRelativeRequest();
    let answer: unknown = null;
    globalThis.fetch = routeFetch({
      'GET /chronicle/api/web/compliance/counts': (request) => {
        const ids = new URL(request.url).searchParams.getAll('studyId');
        seen.push(ids);
        urlBytes.push(new TextEncoder().encode(request.url).length);
        return Response.json(answer ?? Object.fromEntries(ids.map((id) => [id, 1])));
      },
    });
    try {
      const store = createApiStore();
      for (const length of [101, 501]) {
        seen.length = 0;
        const ids = Array.from({ length }, (_, i) => `f9a37cdc-d2e0-4c8b-8f72-${String(i).padStart(12, '0')}`);
        const result = await store.dispatch(realApi.studyOperationsApi.endpoints.getComplianceCounts.initiate(ids));
        expect(seen.map((batch) => batch.length)).toEqual(length === 101 ? [100, 1] : [100, 100, 100, 100, 100, 1]);
        expect(seen.flat()).toEqual(ids);
        expect(result.data).toEqual(Object.fromEntries(ids.map((id) => [id, 1])));
      }
      expect(Math.max(...urlBytes)).toBeLessThan(5 * 1024);
      expect(realApi.complianceCountsUrl(['a b', 'c'])).toBe('/compliance/counts?studyId=a%20b&studyId=c');
      answer = { s1: -1 };
      const bad = await store.dispatch(realApi.studyOperationsApi.endpoints.getComplianceCounts.initiate(['s1']));
      expect(bad.error).toBeDefined();
    } finally {
      globalThis.fetch = savedFetch;
      restoreRequest();
    }
  });
});

describe('the retention notice', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');

  it('shows the date far off, warns from 30 days before, and is due after the date', () => {
    expect(retentionNotice(undefined, now)).toEqual({ kind: 'none' });
    expect(retentionNotice('not a date', now)).toEqual({ kind: 'none' });
    const far = new Date(now + (RETENTION_WARNING_DAYS + 1) * DAY).toISOString();
    expect(retentionNotice(far, now)).toEqual({ kind: 'scheduled', date: far });
    const soon = new Date(now + RETENTION_WARNING_DAYS * DAY).toISOString();
    expect(retentionNotice(soon, now)).toEqual({ kind: 'soon', date: soon, days: RETENTION_WARNING_DAYS });
    const past = new Date(now - DAY).toISOString();
    expect(retentionNotice(past, now)).toEqual({ kind: 'due', date: past });
  });

  it('after the date offers Download and Delete Study Data, and Delete only to whoever may delete', () => {
    const onDownload = mock(() => undefined);
    const onDelete = mock(() => undefined);
    const props = {
      isLifecycleFetching: false,
      status: undefined,
      studyDataExpires: '2020-01-01T00:00:00Z',
      actionError: null,
      createFailedSteps: [],
    };
    const view = render(<StudyNotices {...props} onDelete={onDelete} onDownload={onDownload} />);
    expect(screen.getByRole('alert').textContent).toMatch(/retention period ended/);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Study Data' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
    view.rerender(<StudyNotices {...props} onDownload={onDownload} />);
    expect(screen.queryByRole('button', { name: 'Delete Study Data' })).toBeNull();
  });
});

describe('Contact Support', () => {
  it('uses the deployment address when it is https or mailto, else the issue tracker', () => {
    expect(supportUrl(undefined)).toBe(DEFAULT_SUPPORT_URL);
    expect(supportUrl({ supportUrl: 'https://help.example.org/chronicle' })).toBe('https://help.example.org/chronicle');
    expect(supportUrl({ supportUrl: 'mailto:help@example.org' })).toBe('mailto:help@example.org');
    expect(supportUrl({ supportUrl: 'javascript:alert(1)' })).toBe(DEFAULT_SUPPORT_URL);
    expect(supportUrl({ supportUrl: 'http://help.example.org' })).toBe(DEFAULT_SUPPORT_URL);
    expect(supportUrl({ supportUrl: 'not a url' })).toBe(DEFAULT_SUPPORT_URL);
  });
});

describe('the Time Use Diary progress bar', () => {
  it('measures how far the activities reach between the day start and end', () => {
    expect(diaryProgress('07:00', '23:00', '07:00')).toBe(0);
    expect(diaryProgress('07:00', '23:00', '15:00')).toBe(0.5);
    expect(diaryProgress('07:00', '23:00', '23:00')).toBe(1);
    expect(diaryProgress('07:00', '23:00', undefined)).toBeNull();
  });

  it('counts a day that ends after midnight into the next day', () => {
    expect(diaryProgress('20:00', '02:00', '23:00')).toBe(0.5);
    expect(diaryProgress('20:00', '02:00', '01:00')).toBeCloseTo(5 / 6);
  });
});
