import type { BrowserContext } from '@playwright/test';

import { expect, test } from './fixtures/browser-test';

const sessionPath = '**/participant-access/session';
const surveyPath = '**/survey/study';
const csrfHeader = 'x-chronicle-form-csrf';
const dateHeader = 'x-chronicle-form-date';
const questionnaire = (id = 'q1') => `/questionnaire?studyId=study&participantId=participant&questionnaireId=${id}`;
const session = (id: string) => ({
  csrfToken: `token-${id}`,
  expiresAt: '2099-01-01T00:00:00Z',
  formKind: 'QUESTIONNAIRE',
  participantId: 'participant',
  resourceId: id,
  studyId: 'study',
});
const firstDay = '2027-07-06';
const secondDay = '2027-07-07';
const clocks = (studyToday = firstDay, serverTime = `${studyToday}T14:00:00Z`, studyTimeZone: string | null = 'UTC') =>
  ({ serverTime, studyTimeZone, studyToday });

async function instrument(context: BrowserContext) {
  await context.route(`${surveyPath}/questionnaire/*`, (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    return route.fulfill({
      json: { id, questions: [{ choices: ['Daily', 'Never'], title: 'How often?' }], title: `Habits ${id}` },
    });
  });
}

test('reload keeps each questionnaire tab even after another link overwrites the cookie', async ({ context, page }) => {
  await instrument(context);
  const recoveries: (string | undefined)[] = [];
  const current = clocks(secondDay);
  await context.route('**/participant-access/exchange', (route) => {
    const { accessCode } = route.request().postDataJSON() as { accessCode: string };
    return route.fulfill({
      headers: { 'set-cookie': `fixture-current=${accessCode}; Path=/; HttpOnly` },
      json: { ...session(accessCode), ...clocks() },
    });
  });
  await context.route(sessionPath, (route) => {
    const headers = route.request().headers();
    recoveries.push(headers[csrfHeader]);
    const id = headers[csrfHeader]?.replace('token-', '') ?? headers.cookie?.split('fixture-current=').at(-1);
    return route.fulfill({ json: { ...session(id ?? ''), ...current } });
  });
  await page.goto(`${questionnaire()}#accessCode=q1`);
  await expect(page.getByRole('heading', { name: 'Habits q1' })).toBeVisible();

  const second = await context.newPage();
  await second.goto(`${questionnaire('q2')}#accessCode=q2`);
  await expect(second.getByRole('heading', { name: 'Habits q2' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Habits q1' })).toBeVisible();
  await expect(page.getByText(`Responses will be filed for ${secondDay}.`)).toBeVisible();
  await second.reload();
  await expect(second.getByRole('heading', { name: 'Habits q2' })).toBeVisible();
  expect(recoveries).toEqual(['token-q1', 'token-q2']);
});

test('a conflicting earlier submission leaves answers available for the current day', async ({ context, page }, testInfo) => {
  await instrument(context);
  let clock = clocks();
  await context.route(sessionPath, (route) => route.fulfill({ json: { ...session('q1'), ...clock } }));
  const submissions: { body: string | null; day: string | undefined }[] = [];
  await context.route(`${surveyPath}/participant/participant/questionnaire/q1`, (route) => {
    const request = route.request();
    submissions.push({ body: request.postData(), day: request.headers()[dateHeader] });
    return route.fulfill({ status: submissions.length === 1 ? 504 : submissions.length === 2 ? 409 : 200, json: {} });
  });
  await page.goto(questionnaire());
  const submit = page.getByRole('button', { name: 'Submit responses' });
  await page.getByRole('checkbox', { name: 'Daily' }).check();
  await submit.click();
  await expect(page.getByText(/server is temporarily busy or unavailable/)).toBeVisible();

  clock = clocks(secondDay);
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Daily' })).not.toBeChecked();
  await page.getByRole('button', { name: new RegExp(`^(File a response|Retry the response) for ${firstDay}$`) }).click();
  const changedAnswer = page.getByRole('checkbox', { name: 'Never' });
  await changedAnswer.check();
  await submit.click();
  const currentDay = page.getByRole('button', { name: `Start a response for ${secondDay}` });
  await expect(currentDay).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(firstDay);
  await page.screenshot({ path: testInfo.outputPath('questionnaire-date-conflict.png') });
  await currentDay.click();
  await page.getByRole('button', { name: `Dismiss retry for ${firstDay}` }).click();
  await expect(changedAnswer).toBeChecked();
  await expect(page.getByText(`Responses will be filed for ${secondDay}.`)).toBeVisible();
  await submit.click();
  await expect(page.getByText('Thank you', { exact: false })).toBeVisible();
  expect(submissions.map(({ day }) => day)).toEqual([firstDay, firstDay, secondDay]);
  expect(submissions[2]?.body).toBe(submissions[1]?.body);
});

test('confirming the day after midnight keeps the same answers and sends nothing early', async ({ context, page }, testInfo) => {
  await instrument(context);
  let clock = clocks();
  await context.route(sessionPath, (route) => route.fulfill({ json: { ...session('q1'), ...clock } }));
  const postedDays: (string | undefined)[] = [];
  await context.route(`${surveyPath}/participant/participant/questionnaire/q1`, (route) => {
    postedDays.push(route.request().headers()[dateHeader]);
    return route.fulfill({ json: {} });
  });
  await page.goto(questionnaire());
  const answer = page.getByRole('checkbox', { name: 'Daily' });
  await answer.check();
  clock = clocks(secondDay);
  const submit = page.getByRole('button', { name: 'Submit responses' });
  await submit.click();
  await expect(page.getByText('The date changed while this form was open. Which day are these answers for?')).toBeVisible();
  expect(postedDays).toEqual([]);
  await expect(answer).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('questionnaire-date-changed.png') });
  await page.getByRole('button', { name: `Start a response for ${secondDay}` }).click();
  await submit.click();
  await expect(page.getByText('Thank you', { exact: false })).toBeVisible();
  expect(postedDays).toEqual([secondDay]);
});

test.describe('participants in Santiago', () => {
  test.use({ timezoneId: 'America/Santiago' });
  test('an unconfigured study uses participant dates computed from the server clock', async ({ context, page }) => {
    await instrument(context);
    let clock = clocks(secondDay, '2027-07-07T00:30:00Z', null);
    await page.clock.setFixedTime(new Date('1970-01-01T05:00:00Z'));
    await context.route(sessionPath, (route) => route.fulfill({ json: { ...session('q1'), ...clock } }));
    const postedDays: (string | undefined)[] = [];
    await context.route(`${surveyPath}/participant/participant/questionnaire/q1`, (route) => {
      const day = route.request().headers()[dateHeader];
      const status = postedDays.includes(day) ? 409 : 200;
      postedDays.push(day);
      return route.fulfill({ status, json: {} });
    });

    await page.goto(questionnaire());
    await page.getByRole('checkbox', { name: 'Daily' }).check();
    const submit = page.getByRole('button', { name: 'Submit responses' });
    await submit.click();
    await expect(page.getByText('Thank you', { exact: false })).toBeVisible();

    clock = clocks(secondDay, '2027-07-07T19:00:00Z', null);
    await page.reload();
    await page.getByRole('checkbox', { name: 'Never' }).check();
    await submit.click();
    await expect(page.getByText('Thank you', { exact: false })).toBeVisible();
    expect(postedDays).toEqual([firstDay, secondDay]);
  });
});

test('a dated questionnaire link keeps its bound date through study midnight', async ({ context, page }) => {
  await instrument(context);
  let clock = clocks();
  let sessionReads = 0;
  await context.route(sessionPath, (route) => {
    sessionReads += 1;
    return route.fulfill({ json: { ...session('q1'), ...clock, logicalDate: firstDay } });
  });
  const postedDays: (string | undefined)[] = [];
  await context.route(`${surveyPath}/participant/participant/questionnaire/q1`, (route) => {
    postedDays.push(route.request().headers()[dateHeader]);
    return route.fulfill({ json: {} });
  });
  await page.goto(`${questionnaire()}&date=${firstDay}`);
  await expect(page.getByText(`Responses will be filed for ${firstDay}.`)).toBeVisible();
  clock = clocks(secondDay);
  await page.reload();
  await expect(page.getByText(`Responses will be filed for ${firstDay}.`)).toBeVisible();
  // The reload reuses the tab's bound session instead of asking for the study's current day. Later reads are the
  // keep-alive for unsaved answers, which renews the session without replacing the stored context.
  expect(sessionReads).toBe(1);
  await page.getByRole('checkbox', { name: 'Daily' }).check();
  await page.getByRole('button', { name: 'Submit responses' }).click();
  await expect(page.getByText('Thank you', { exact: false })).toBeVisible();
  expect(postedDays).toEqual([firstDay]);
});
