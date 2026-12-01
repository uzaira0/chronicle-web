import { SESSION_PATH, STABLE_AUTHENTICATED_SESSION } from './dsl/constants';
import { expect, test } from './fixtures/browser-test';
import { SEEDED_STUDY, seedStudyRoutes } from './fixtures/study-api';

const studyId = 'clock-study';
const participantId = 'clock-participant';
const formQuery = `studyId=${studyId}&participantId=${participantId}`;
const logicalDate = '2027-09-05';
const baseSession = { csrfToken: 'fixture-csrf', expiresAt: '2099-01-01T00:00:00Z', participantId, studyId };

for (const [formKind, path, resource] of [
  ['PORTAL', `/participant?${formQuery}`, {}],
  ['QUESTIONNAIRE', `/questionnaire?${formQuery}&questionnaireId=clock-form`, { resourceId: 'clock-form' }],
] as const) {
  test(`${formKind} explains legacy server compatibility after exchange and recovery`, async ({ page }, testInfo) => {
    const session = { ...baseSession, ...resource, formKind };
    let exchanges = 0;
    let recoveries = 0;
    await page.route('**/participant-access/exchange', (route) => {
      exchanges += 1;
      return route.fulfill({ json: session });
    });
    await page.route('**/participant-access/session', (route) => {
      recoveries += 1;
      return route.fulfill({ json: session });
    });

    const compatibility = page.getByText(/Contact your study team.+server update/);
    await page.goto(`${path}#accessCode=synthetic-legacy-code`);
    await expect(compatibility).toBeVisible();
    await expect(page).not.toHaveURL(/accessCode/);
    await page.reload();
    await expect(compatibility).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    expect(exchanges).toBe(1);
    expect(recoveries).toBe(1);
    await page.screenshot({ path: testInfo.outputPath(`${formKind.toLowerCase()}-compatibility.png`) });
  });
}

test('diary retains answers after storage failure and reuses the durable submission key', async ({
  page,
}, testInfo) => {
  await page.route('**/participant-access/session', (route) =>
    route.fulfill({ json: { ...baseSession, formKind: 'TIME_USE_DIARY', logicalDate } }),
  );
  await page.route(`**/time-use-diary/${studyId}/settings`, (route) =>
    route.fulfill({
      json: {
        language: 'en',
        clockFormat: 24,
        clockFormatLocked: true,
        enableChangesForOhioStateUniversity: true,
        enableChangesForSherbrookeUniversity: true,
      },
    }),
  );
  const posts: Array<{ body: unknown; key: string | undefined; day: string | undefined }> = [];
  await page.route(`**/time-use-diary/${studyId}/participant/${participantId}`, (route) => {
    const request = route.request();
    const headers = request.headers();
    posts.push({
      body: request.postDataJSON() as unknown,
      key: headers['idempotency-key'],
      day: headers['x-chronicle-form-date'],
    });
    return route.fulfill({ status: posts.length === 1 ? 503 : 200, json: {} });
  });

  await page.goto(`/time-use-diary?${formQuery}&date=${logicalDate}&day=yesterday`);
  await page.getByLabel(/Time zone for diary answers/).fill('UTC');
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  await page.getByRole('radio', { name: 'Monday' }).check();
  await page.getByRole('radio', { name: /^Yes,/ }).check();
  await next.click();
  const clocks = page.locator('input[type=time]');
  await clocks.nth(0).fill('07:00');
  await clocks.nth(1).fill('19:00');
  await next.click();
  await page.getByRole('radio', { name: 'Attending school/childcare' }).check();
  await clocks.fill('19:00');
  await next.click();
  await next.click();
  await page.getByRole('radio', { name: 'Yes', exact: true }).check();
  await page.getByRole('radio', { name: "Didn't wake up" }).check();
  await next.click();
  await clocks.fill('07:00');
  await next.click();

  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  await expect(submit).toBeVisible();
  const summary = page.getByText(/Attending school\/childcare/);
  await expect(summary).toBeVisible();
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
    if (!descriptor) throw new Error('The fixture could not replace Storage.setItem');
    const setItem = descriptor.value as Storage['setItem'];
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('chronicle.participant.submission.'))
        throw new DOMException('Fixture storage failure', 'QuotaExceededError');
      return setItem.call(this, key, value);
    };
    document.addEventListener(
      'restore-fixture-storage',
      () => {
        Object.defineProperty(Storage.prototype, 'setItem', descriptor);
      },
      { once: true },
    );
  });
  await submit.click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Enable session storage in this browser, then select Submit again.');
  await expect(summary).toBeVisible();
  expect(posts).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath('diary-storage-failure.png'), fullPage: true });

  await page.evaluate(() => document.dispatchEvent(new Event('restore-fixture-storage')));
  await submit.click();
  await expect(alert).toContainText(/server is temporarily busy or unavailable/);
  await expect(summary).toBeVisible();
  expect(posts).toHaveLength(1);
  await submit.click();
  await expect(page.getByText('Submission successful!')).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[0]?.key).toBeTruthy();
  expect(posts[0]?.day).toBe(logicalDate);
  expect(posts[1]).toEqual(posts[0]);
});

test('researcher activity uses server receipt age and shows unknown local days', async ({ page }, testInfo) => {
  const studyId = SEEDED_STUDY.id;
  const prefix = `/chronicle/api/web/study/${studyId}`;
  await page.clock.setFixedTime(new Date('2026-11-20T12:00:00Z'));
  await page.route(`**${SESSION_PATH}`, (route) => route.fulfill({ json: STABLE_AUTHENTICATED_SESSION }));
  await seedStudyRoutes(page);
  await page.route(`**${prefix}`, (route) =>
    route.fulfill({ headers: { Date: 'Mon, 30 Nov 2026 12:00:00 GMT' }, json: SEEDED_STUDY }),
  );
  await page.route(
    (url) => url.pathname === `${prefix}/participants`,
    (route) => route.fulfill({ json: [{ participantId, participationStatus: 'ENROLLED' }] }),
  );
  await page.route(
    (url) => url.pathname === `${prefix}/participants/stats`,
    (route) =>
      route.fulfill({
        json: {
          [participantId]: {
            participantId,
            studyId,
            androidUniqueDates: [],
            androidFirstDate: '2026-11-18T12:00:00Z',
            androidLastDate: '2026-11-20T12:00:00Z',
            androidLastPing: '2026-11-21T12:00:00Z',
            iosUniqueDates: [],
            tudUniqueDates: [],
          },
        },
      }),
  );
  await page.route(
    (url) => [`${prefix}/pending-enrollments`, `${prefix}/deletions`].includes(url.pathname),
    (route) => route.fulfill({ json: [] }),
  );

  await page.goto(`/studies/${studyId}/participants`);
  const row = page.getByRole('row').filter({ hasText: participantId });
  await expect(row).toContainText('idle 9d');
  await expect(row).toContainText('Local days unknown');
  await expect(row).not.toContainText('0 days');
  const activity = row.getByRole('cell').filter({ hasText: 'Local days unknown' });
  await activity.scrollIntoViewIfNeeded();
  await expect(activity.getByText('Local days unknown')).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('researcher-receipt-age.png') });
});
