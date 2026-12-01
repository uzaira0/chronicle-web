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

