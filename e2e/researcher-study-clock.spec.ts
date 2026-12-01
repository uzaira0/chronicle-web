import { SESSION_PATH, STABLE_AUTHENTICATED_SESSION } from './dsl/constants';
import { expect, test } from './fixtures/browser-test';
import { SEEDED_STUDY, seedStudyRoutes } from './fixtures/study-api';

test('returning to a study refreshes its server day for export defaults and newly issued diary links', async ({
  page,
}, testInfo) => {
  const studyId = SEEDED_STUDY.id;
  const participantId = 'clock-participant';
  const prefix = `/chronicle/api/web/study/${studyId}`;
  let serverTime = new Date('2027-04-05T21:00:00Z');
  const issuedDates: string[] = [];
  await page.clock.setFixedTime(new Date('2029-01-01T00:00:00Z'));
  await page.route(`**${SESSION_PATH}`, (route) => route.fulfill({ json: STABLE_AUTHENTICATED_SESSION }));
  await seedStudyRoutes(page);
  await page.route(`**${prefix}`, (route) =>
    route.fulfill({
      headers: { Date: serverTime.toUTCString() },
      json: {
        ...SEEDED_STUDY,
        modules: { TIME_USE_DIARY: {} },
        settings: { TimeUseDiary: { timeZone: 'America/Santiago' } },
      },
    }),
  );
  await page.route(`**${prefix}/export/availability`, (route) =>
    route.fulfill({ json: { dataTypes: [], timeUseDiary: true } }),
  );
  await page.route(`**/limits/study/${studyId}`, (route) =>
    route.fulfill({ json: { studyDataExpires: '2027-04-05T22:00:00Z' } }),
  );
  await page.route(`**/time-use-diary/${studyId}/settings`, (route) => route.fulfill({ json: { language: 'en' } }));
  await page.route(
    (url) => url.pathname === `${prefix}/participants`,
    (route) => route.fulfill({ json: [{ participantId, participationStatus: 'ENROLLED' }] }),
  );
  await page.route(
    (url) =>
      ['participants/stats', 'participants/ios/upload-status', 'devices'].some(
        (suffix) => url.pathname === `${prefix}/${suffix}`,
      ),
    (route) => route.fulfill({ json: {} }),
  );
  await page.route(
    (url) =>
      ['pending-enrollments', 'deletions', 'settings/acknowledgments', 'android/sensors/availability'].some(
        (suffix) => url.pathname === `${prefix}/${suffix}`,
      ),
    (route) => route.fulfill({ json: [] }),
  );
  await page.route(
    (url) => url.pathname === `${prefix}/participants/android/diagnostics`,
    (route) => {
      const params = new URL(route.request().url()).searchParams;
      const items =
        params.get('to') === '2027-04-06' && params.get('from') === '2027-03-08'
          ? [
              {
                participantId,
                day: '2027-04-06',
                codes: [
                  {
                    eventId: 'fixture-crash',
                    moduleFamily: 'APP_RUNTIME',
                    issueCode: 'APP_CRASH',
                    occurrenceCount: 1,
                    firstOccurredAt: '2027-04-06T11:00:00Z',
                    lastOccurredAt: '2027-04-06T11:00:00Z',
                  },
                ],
              },
            ]
          : [];
      return route.fulfill({ json: { items } });
    },
  );
  await page.route(`**${prefix}/participant/${participantId}/form-access-codes`, (route) => {
    const body = route.request().postDataJSON() as { logicalDate: string };
    issuedDates.push(body.logicalDate);
    return route.fulfill({ json: { accessCode: 'd'.repeat(44) } });
  });

  await page.goto(`/studies/${studyId}/downloads`);
  const end = page.locator('#tud-end');
  await expect(end).toHaveValue('2027-04-05');
  const retention = page.getByText('Retention period ended — delete the study.');
  await expect(retention).toHaveCount(0);
  // Simulate an overnight suspension where no monotonic time elapsed and network stayed associated.
  serverTime = new Date('2027-04-06T13:00:00Z');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(end).toHaveValue('2027-04-06');
  await expect(page.locator('#tud-start')).toHaveValue('2027-03-23');
  await expect(retention).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('server-day-export-defaults.png') });

  await page.getByRole('link', { name: 'Participants', exact: true }).click();
  await page.getByRole('button', { name: /expand.*clock-participant/i }).click();
  const diagnosis = page
    .getByRole('region', { name: 'Android diagnostics history' })
    .getByText('2027-04-06', { exact: true });
  await expect(diagnosis).toBeVisible();
  await diagnosis.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('server-day-diagnostics.png') });
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Participant info' }).click();
  serverTime = new Date('2027-04-07T13:00:00Z');
  await page.getByRole('button', { name: 'Issue participant form links' }).click();
  await expect.poll(() => [...issuedDates].sort()).toEqual(['2027-04-06', '2027-04-07']);
});
