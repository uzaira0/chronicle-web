import en from '../src/modern/i18n/en/translation.json';
import es from '../src/modern/i18n/es/translation.json';
import { SESSION_PATH, STABLE_AUTHENTICATED_SESSION, STABLE_UNAUTHENTICATED_SESSION } from './dsl/constants';
import { expect, test } from './fixtures/browser-test';
import { finishStudyWizard } from './fixtures/study-form';
import { SEEDED_STUDY, seedStudyRoutes } from './fixtures/study-api';

const STUDY_UNAVAILABLE_HEADING = /Study not found|Unable to open study details|Loading study/;

// These assertions track the current eqds-restyled shell. The shell renders an
// "Operations Overview" dashboard at / and /dashboard, a "Studies" catalog that
// gates behind SSO, and a 404 "Page Not Found" fallback for unmapped routes. Deep links
// (including /modern- and /chronicle-prefixed variants) all resolve to the
// same shell routes.

test.describe('modern shell', () => {
  test.beforeEach(async ({ page }) => {
    await seedStudyRoutes(page);
    await page.route(`**${SESSION_PATH}`, async (route) => {
      await route.fulfill({
        body: JSON.stringify(STABLE_AUTHENTICATED_SESSION),
        contentType: 'application/json',
        status: 200,
      });
    });
    // No participant cookie session: the participant routes need an access code.
    await page.route('**/participant-access/session', (route) => route.fulfill({ status: 401 }));
  });

  test('loads the overview for an authenticated session', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Operations Overview' })).toBeVisible();
    await expect(page).toHaveTitle('Operations Overview | Chronicle');
  });

  test('replaces the shell with the sign-in page when unauthenticated', async ({ page }) => {
    await page.route(`**${SESSION_PATH}`, async (route) => {
      await route.fulfill({
        body: JSON.stringify(STABLE_UNAUTHENTICATED_SESSION),
        contentType: 'application/json',
        status: 200,
      });
    });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Sign In to the Dashboard' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Operations Overview' })).toBeHidden();
  });

  test('switches to dark mode from the theme menu', async ({ page }) => {
    await page.goto('/');

    await page.getByLabel('Toggle Theme').filter({ visible: true }).first().click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();

    await expect.poll(async () => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
  });

  test('keeps the selected theme after a reload', async ({ page }) => {
    await page.goto('/');

    await page.getByLabel('Toggle Theme').filter({ visible: true }).first().click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await page.reload();

    await expect.poll(async () => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
  });

  test('browser chrome follows the application theme when it differs from the OS', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');
    await page.getByLabel('Toggle Theme').filter({ visible: true }).first().click();
    await page.getByRole('menuitem', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
          return (
            !meta?.media &&
            meta?.content === getComputedStyle(document.documentElement).getPropertyValue('--eq-bg').trim()
          );
        }),
      )
      .toBe(true);
    await page.getByLabel('Toggle Theme').filter({ visible: true }).first().click();
    await page.getByRole('menuitem', { name: 'Light' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content ===
            getComputedStyle(document.documentElement).getPropertyValue('--eq-bg').trim(),
        ),
      )
      .toBe(true);
  });

  test('reduced motion stops repeating loading animations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // The study list is read page by page (/study?limit=...&offset=...). A glob ending in /study does not
    // match that URL, the seeded empty list answered instead and no skeleton was ever shown.
    await page.route(
      (url) => url.pathname.endsWith('/chronicle/api/web/study'),
      () => new Promise(() => undefined),
    );
    await page.goto('/studies');
    await expect(page.locator('.animate-pulse').first()).toBeVisible();
    const animations = await page.locator('.animate-pulse').evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node);
        return style.animationName === 'none' || style.animationIterationCount !== 'infinite';
      }),
    );
    expect(animations.length).toBeGreaterThan(0);
    expect(animations.every(Boolean)).toBe(true);
  });

  test('navigates to studies from the mobile menu', async ({ page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto('/');

    await page.getByLabel('Open Navigation').click();
    await page.getByRole('link', { name: 'Studies', exact: true }).click();

    await expect(page).toHaveURL(/\/studies$/);
    await expect(page.locator('main').getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();
  });

  // WCAG 1.4.10 reflow: the header's right cluster (session badge, sign out, theme, language)
  // once pushed the page 33px wider than a 390px phone.
  test('the shell header fits a 390px viewport with no horizontal page scroll', async ({ page }) => {
    await page.setViewportSize({ height: 844, width: 390 });
    await page.goto('/studies');
    await expect(page.locator('main').getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await page.getByRole('button', { name: 'Open Navigation', exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Language', exact: true })).toBeInViewport({
      ratio: 1,
    });
  });

  test('a long researcher name stays inside the header with its full accessible value', async ({ page }) => {
    const name = 'Researcher'.repeat(100);
    await page.setViewportSize({ height: 800, width: 1024 });
    await page.route(`**${SESSION_PATH}`, (route) =>
      route.fulfill({
        json: {
          ...STABLE_AUTHENTICATED_SESSION,
          user: { ...STABLE_AUTHENTICATED_SESSION.user, name },
        },
      }),
    );
    await page.goto('/studies');
    await expect(page.getByText(name, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
      0,
    );
  });

  test('loads the studies route directly and keeps it after reload', async ({ page }) => {
    await page.goto('/studies');

    await expect(page.locator('main').getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();
    await expect(page).toHaveTitle('Studies | Chronicle');
    await page.reload();

    await expect(page).toHaveURL(/\/studies$/);
    await expect(page.locator('main').getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();
  });

  test('loads the dashboard route directly in the modern shell', async ({ page }) => {
    await page.goto('/dashboard');

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Operations Overview' })).toBeVisible();
  });

  test('loads a /chronicle-prefixed studies deep link directly', async ({ page }) => {
    await page.goto('/chronicle/studies');

    await expect(page).toHaveURL(/\/chronicle\/studies$/);
    await expect(page.locator('main').getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();
  });

  test('loads the participant dashboard deep link in the modern shell', async ({ page }) => {
    await page.goto('/participant');

    await expect(page).toHaveURL(/\/participant$/);
    await expect(page.getByRole('heading', { name: 'Participant Access Unavailable' })).toBeVisible();
    await expect(page.getByText('This participant link is missing a valid one-time access code.')).toBeVisible();
  });

  test('loads the study questionnaire route directly in the modern shell', async ({ page }) => {
    await page.goto('/studies/test-study/questionnaires');

    await expect(page).toHaveURL(/\/studies\/test-study\/questionnaires$/);
    await expect(page.getByRole('heading', { name: `Questionnaires for ${SEEDED_STUDY.title}` })).toBeVisible();
    await expect(page.getByRole('heading', { name: STUDY_UNAVAILABLE_HEADING })).toBeHidden();
  });

  test('loads the direct study detail route in the modern shell', async ({ page }) => {
    await page.goto('/studies/test-study');

    await expect(page).toHaveURL(/\/studies\/test-study$/);
    await expect(page.getByRole('heading', { name: SEEDED_STUDY.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: STUDY_UNAVAILABLE_HEADING })).toBeHidden();
  });

  for (const [language, copy] of Object.entries({ en, es })) {
    test(`shows study modules only in Capabilities and their navigation tabs (${language})`, async ({ page }) => {
      await page.addInitScript((code) => localStorage.setItem('chronicle.language', code), language);
      await page.route(`**/study/${SEEDED_STUDY.id}`, (route) =>
        route.fulfill({ json: { ...SEEDED_STUDY, modules: { ...SEEDED_STUDY.modules, TIME_USE_DIARY: {} } } }),
      );

      const main = page.getByRole('main');
      await page.goto(`/studies/${SEEDED_STUDY.id}`);
      await expect(main.getByText(copy.study_details.capabilities, { exact: true })).toBeVisible();
      const diaryTab = main.getByRole('link', { name: copy.study_layout.tab_tud, exact: true });
      await expect(diaryTab).toBeVisible();
      for (const label of Object.values(copy.catalog.feature)) {
        await expect(main.getByText(label, { exact: true }).and(main.locator(':not(nav *)'))).toHaveCount(1);
      }

      await main.locator('section[data-collection-platform="ios"] summary').click();
      const pedometer = main.getByText(copy.catalog.source.ios_pedometer, { exact: true });
      await expect(pedometer).toHaveCount(1);
      await expect(pedometer).toBeVisible();

      await main.getByRole('link', { name: copy.study_layout.tab_participants, exact: true }).click();
      await expect(page).toHaveURL(/\/participants$/);
      await expect(diaryTab).toBeVisible();
      for (const label of Object.values(copy.catalog.feature)) {
        await expect(main.getByText(label, { exact: true }).and(main.locator(':not(nav *)'))).toHaveCount(0);
      }
    });
  }

  test('fits study navigation and expanded participant rows at phone width', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const prefix = `/chronicle/api/web/study/${SEEDED_STUDY.id}`;
    await page.route(`**/limits/study/${SEEDED_STUDY.id}`, (route) => route.fulfill({ json: {} }));
    await page.route((url) => url.pathname.startsWith(`${prefix}/`), (route) => {
      const path = new URL(route.request().url()).pathname.slice(prefix.length);
      const rows: Record<string, unknown> = {
        '/settings/locks': [],
        '/pending-enrollments': [],
        '/participants/stats': {},
        '/devices': {},
        '/participants/ios/upload-status': {},
        '/android/sensors/availability': [],
        '/participants/android/diagnostics': { items: [] },
        '/participants': [{ participantId: 'pilot-01', participationStatus: 'ENROLLED', participantNotes: 'Uses Android and iOS.' }],
        '/settings/acknowledgments': [{
          id: 'pilot-ack', studyId: SEEDED_STUDY.id, participantId: 'pilot-01',
          platform: 'ios', build: 'research', acknowledgedSources: ['ios_screen_time'],
          sourceRandomDeviceId: 'pilot-device', recordedAt: '2026-12-02T14:00:00Z',
        }],
      };
      return path in rows ? route.fulfill({ json: rows[path] }) : route.fallback();
    });
    await page.goto(`/studies/${SEEDED_STUDY.id}/participants`);
    const main = page.getByRole('main');
    await main.getByRole('button', { name: /expand.*pilot-01/i }).click();
    await expect(main.getByRole('region', { name: en.settings_audit.consent_title })).toBeVisible();
    const check = await main.evaluate((element) => ({
      nav: element.querySelector('nav')?.scrollWidth,
      navWidth: element.querySelector('nav')?.clientWidth,
      overflowingTables: [...element.querySelectorAll('.eq-table-wrap')].filter(
        (table) => table.scrollWidth > table.clientWidth,
      ).length,
      overflowingSortHeaders: [...element.querySelectorAll('th[aria-sort]')].filter(
        (header) => header.scrollWidth > header.clientWidth,
      ).length,
    }));
    expect(check.nav).toBe(check.navWidth);
    expect(check.overflowingTables).toBe(0);
    expect(check.overflowingSortHeaders).toBe(0);

    await page.addStyleTag({ content: 'html { font-size: 125%; }' });
    await main.getByRole('button', { name: 'Edit Study', exact: true }).click();
    const modes = page.getByRole('dialog').locator('[data-source-mode="android_usage_events"]');
    await expect(modes).toBeVisible();
    expect(await modes.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  });

  test('loads the /chronicle direct study detail route in the modern shell', async ({ page }) => {
    await page.goto('/chronicle/studies/test-study');

    await expect(page).toHaveURL(/\/chronicle\/studies\/test-study$/);
    await expect(page.getByRole('heading', { name: SEEDED_STUDY.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: STUDY_UNAVAILABLE_HEADING })).toBeHidden();
  });

  test('loads the direct questionnaire route in the modern shell', async ({ page }) => {
    await page.goto('/questionnaire');

    await expect(page).toHaveURL(/\/questionnaire$/);
    await expect(page.getByRole('heading', { name: 'Participant Access Unavailable' })).toBeVisible();
    await expect(page.getByText('This participant link is missing a valid one-time access code.')).toBeVisible();
  });

  test('loads the /chronicle/questionnaire route in the modern shell', async ({ page }) => {
    await page.goto('/chronicle/questionnaire');

    await expect(page).toHaveURL(/\/chronicle\/questionnaire$/);
    await expect(page.getByRole('heading', { name: 'Participant Access Unavailable' })).toBeVisible();
  });

  test('loads the study TUD route directly in the modern shell', async ({ page }) => {
    await page.goto('/studies/test-study/time-use-diary');

    await expect(page).toHaveURL(/\/studies\/test-study\/time-use-diary$/);
    await expect(
      page.getByRole('heading', {
        name: `Time Use Diary exports for ${SEEDED_STUDY.title}`,
      }),
    ).toBeVisible();
  });

  test('shows the not-found route for unknown paths', async ({ page }) => {
    await page.goto('/missing-route');

    await expect(page.getByRole('heading', { name: 'Page Not Found' })).toBeVisible();
    await expect(
      page.getByText('No page matches this address. Check the link, or go back to the overview.'),
    ).toBeVisible();
  });

  test.describe
    .serial('modern shell first-study flow', () => {
      test('opens the novice create action from the authenticated empty catalog', async ({ page }) => {
        const studyListRequests: URL[] = [];
        await page.route(
          (url) => url.pathname === '/chronicle/api/web/study',
          async (route) => {
            expect(route.request().method()).toBe('GET');
            studyListRequests.push(new URL(route.request().url()));
            await route.fulfill({ json: [] });
          },
        );

        await page.goto('/studies');

        const user = page.getByText('E2E User', { exact: true });
        await expect(user).toBeAttached();
        await expect(user).toBeVisible({ visible: await page.evaluate(() => matchMedia('(min-width: 40rem)').matches) });
        await expect(page.getByRole('button', { name: 'Sign Out' })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Sign In to the Dashboard' })).toHaveCount(0);
        await expect(page.locator('main').getByRole('heading', { name: 'Studies', exact: true })).toBeVisible();
        await expect.poll(() => studyListRequests.length).toBe(1);
        expect(studyListRequests[0]?.searchParams.get('limit')).toBe('500');
        expect(studyListRequests[0]?.searchParams.get('offset')).toBe('0');

        const emptyCatalog = page.getByRole('status');
        await expect(emptyCatalog).toContainText('No Studies Found');
        await expect(page.getByRole('button', { name: 'Create New Study', exact: true })).toHaveCount(2);
        const emptyCatalogCreate = emptyCatalog.getByRole('button', { name: 'Create New Study', exact: true });
        await emptyCatalogCreate.click();

        await expect(page.getByRole('dialog', { name: 'Create Study' })).toBeVisible();
        await expect(page.locator('[data-wizard-step="recommendations"]')).toBeVisible();
        await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(page.getByRole('dialog', { name: 'Create Study' })).toHaveCount(0);
        await expect(emptyCatalog).toContainText('No Studies Found');
        await emptyCatalogCreate.click();
        await expect(page.getByRole('dialog', { name: 'Create Study' })).toBeVisible();
        await finishStudyWizard(page);
        await expect(page.getByLabel('Study Name')).toBeVisible();
        await page.getByRole('button', { name: 'Create Study', exact: true }).click();
        await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Fix the highlighted fields before saving.');
        expect(studyListRequests).toHaveLength(1);
      });
    });
});
