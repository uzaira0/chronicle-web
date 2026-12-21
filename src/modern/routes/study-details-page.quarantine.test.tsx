import { afterEach, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import tailwindPlugin from 'bun-plugin-tailwind';
import { Provider } from 'react-redux';
import { MemoryRouter, Route, Routes } from 'react-router';
import { formatDisplayDateTime } from '@/lib/format';
import { routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';
import { StudyDetailsPage } from './study-details-page';

const originalFetch = globalThis.fetch;
const STUDY_ID = 'quarantine-study';
const STUDY_PATH = `/chronicle/api/web/study/${STUDY_ID}`;
const FLAT_PHONE = '0d6c1f0e-5d2b-4c8e-9a51-1d7f3a2b4c6d';
const HELD_PHONE = '51e2a7b4-8c3d-4f1e-b2a6-9e0d1c2b3a4f';
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

const entry = (overrides: Record<string, unknown> = {}) => ({
  participantId: 'participant-flat',
  randomDeviceId: FLAT_PHONE,
  issueCode: 'SAMPLE_QUARANTINED',
  occurrenceCount: 12,
  lastOccurredAt: '2026-12-02T15:04:00Z',
  ...overrides,
});

/** Renders the study dashboard and resolves once the set-aside rows have been read. */
async function renderDashboard(summary: unknown) {
  let answered: () => void = () => undefined;
  const read = new Promise<void>((resolveRead) => {
    answered = resolveRead;
  });
  window.location.href = 'http://localhost/';
  globalThis.fetch = routeFetch({
    [`GET ${STUDY_PATH}`]: () => json({ id: STUDY_ID, title: 'Pilot', modules: {} }),
    [`GET ${STUDY_PATH}/participants`]: () => json([]),
    [`GET ${STUDY_PATH}/settings/type/DataCollection`]: () => json({ modules: {} }),
    [`GET /chronicle/api/web/limits/study/${STUDY_ID}`]: () => json({ studyDuration: null, studyEnds: null }),
    [`GET /chronicle/api/web/compliance/study/${STUDY_ID}/upload-refusals`]: () =>
      json({ serverUpdateDevices: 0, refusedDevices: 0, refusedUploads: '0', entries: [] }),
    [`GET ${STUDY_PATH}/participants/android/diagnostics/quarantined`]: () => {
      answered();
      return json(summary);
    },
  });
  const view = render(
    <Provider store={createApiStore()}>
      <MemoryRouter initialEntries={[`/studies/${STUDY_ID}`]}>
        <Routes>
          <Route element={<StudyDetailsPage />} path="/studies/:studyId" />
        </Routes>
      </MemoryRouter>
    </Provider>,
  );
  await act(() => read);
  return view;
}

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

test('a study whose devices set no rows aside shows no alert', async () => {
  await renderDashboard({ entries: [], deviceCount: 0 });
  await screen.findByText('Total Participants');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('each device that set rows aside is listed with its count, reason and latest report', async () => {
  await renderDashboard({
    entries: [
      entry(),
      entry({
        participantId: 'participant-held',
        randomDeviceId: HELD_PHONE,
        captureHoldReason: 'CAPTURE_CLOCK_DISPUTED',
        occurrenceCount: 1,
        lastOccurredAt: '2026-11-30T08:15:00Z',
      }),
    ],
    deviceCount: 2,
  });
  const alert = await screen.findByRole('alert', { name: '2 devices set rows aside instead of uploading them' });
  const entries = within(alert).getAllByRole('listitem');
  expect(entries.map((item) => item.textContent)).toEqual([
    `Sample Quarantined · 12 rows` +
      `Participant participant-flat · device ${FLAT_PHONE} · latest ${formatDisplayDateTime('2026-12-02T15:04:00Z')}`,
    `Capture Time Uncertain · 1 row` +
      `Participant participant-held · device ${HELD_PHONE} · latest ${formatDisplayDateTime('2026-11-30T08:15:00Z')}`,
  ]);
  expect(within(alert).getByRole('link', { name: 'Open Participants' }).getAttribute('href')).toBe(
    `/studies/${STUDY_ID}/participants`,
  );
  expect(alert.textContent).not.toContain('More devices or reasons');
});

test('the alert lists five entries and says where the rest are', async () => {
  const devices = Array.from({ length: 7 }, (_, index) => `00000000-0000-4000-8000-00000000000${index}`);
  await renderDashboard({
    entries: devices.map((randomDeviceId, index) => entry({ randomDeviceId, participantId: `participant-${index}` })),
    deviceCount: 9,
  });
  const alert = await screen.findByRole('alert', { name: '9 devices set rows aside instead of uploading them' });
  expect(within(alert).getAllByRole('listitem')).toHaveLength(5);
  expect(alert.textContent).toContain("More devices or reasons are in each participant's Android diagnostics.");
});

test('the dashboard alert renders inside the page at desktop and phone width', async () => {
  const view = await renderDashboard({
    entries: [
      entry(),
      entry({
        participantId: 'participant-held',
        randomDeviceId: HELD_PHONE,
        captureHoldReason: 'CAPTURE_CLOCK_DISPUTED',
      }),
    ],
    deviceCount: 2,
  });
  await screen.findByRole('alert');
  const scratch = resolve('build/operator-test-runs/quarantine-alert');
  mkdirSync(scratch, { recursive: true });
  const built = await Bun.build({
    entrypoints: ['src/modern/styles/index.css'],
    outdir: scratch,
    plugins: [tailwindPlugin],
  });
  expect(built.success).toBe(true);
  const css = await built.outputs.find((output) => output.path.endsWith('.css'))?.text();
  expect(css).toBeDefined();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.route('**/*', (route) => route.abort());
    await page.setContent(
      `<!doctype html><html lang="en"><head><title>Study overview</title><style>${css ?? ''}</style></head><body class="bg-background p-6 text-foreground">${view.container.innerHTML}</body></html>`,
    );
    await page.screenshot({ path: `${scratch}/desktop.png`, fullPage: true });
    await page.setViewportSize({ width: 390, height: 900 });
    await page.screenshot({ path: `${scratch}/mobile.png`, fullPage: true });
    const alert = page.getByRole('alert');
    expect(await alert.isVisible()).toBe(true);
    // Nothing in the alert, the device IDs included, is wider than a phone screen.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const box = await alert.boundingBox();
    expect(box !== null && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  } finally {
    await browser.close();
  }
});
