import { afterAll, afterEach, describe, expect, mock, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import tailwindcss from '@tailwindcss/postcss';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import postcss from 'postcss';
import { WITHDRAWAL_MODE } from '@/generated/chronicle-contracts';
import { buildTimeUseDiarySetting, buildWithdrawalSetting } from '@/lib/study-form-helpers';
import { sourceDraftsWith } from '@/test/source-drafts';

let dataCollectionQuery: Record<string, unknown> = {};
let limitsQuery: Record<string, unknown> = {};
let studySettingsQuery: Record<string, unknown> = {};
let settingLocks: string[] = [];

// mock.module is process-wide: spread the real module, and fake the hooks only while this file runs.
const realStudyOperationsApi = await import('@/state/study-operations-api');
const {
  useGetStudySettingLocksQuery: realSettingLocksQuery,
  useGetStudySummaryQuery: realDataCollectionQuery,
  useGetStudyLimitsQuery: realLimitsQuery,
  useGetStudySettingsQuery: realStudySettingsQuery,
} = realStudyOperationsApi;
let faking = true;
afterAll(() => {
  faking = false;
});
const idle = { data: undefined, isError: false, isFetching: false };

await mock.module('@/state/study-operations-api', () => ({
  ...realStudyOperationsApi,
  useGetStudySettingLocksQuery: (...args: Parameters<typeof realSettingLocksQuery>) =>
    faking ? { ...idle, data: settingLocks } : realSettingLocksQuery(...args),
  useGetStudySummaryQuery: (...args: Parameters<typeof realDataCollectionQuery>) =>
    faking
      ? { ...idle, ...dataCollectionQuery, data: { settings: { DataCollection: dataCollectionQuery.data } } }
      : realDataCollectionQuery(...args),
  useGetStudyLimitsQuery: (...args: Parameters<typeof realLimitsQuery>) =>
    faking ? { ...idle, ...limitsQuery } : realLimitsQuery(...args),
  useGetStudySettingsQuery: (...args: Parameters<typeof realStudySettingsQuery>) =>
    faking ? { ...idle, data: {}, ...studySettingsQuery } : realStudySettingsQuery(...args),
}));

import { leaveIsBlocked, simulateUnsupportedTimeZone } from '@/test/browser-env';
import { clickAndSettle, passCreationWizard } from '@/test/creation-wizard';
import { type StudyFormData, StudyFormDialog } from './study-form-dialog';

const POLICY = {
  '@class': 'com.openlattice.chronicle.study.StudyParticipantPolicy',
  responsibleInstitution: 'Example Research Institute',
  serverOperator: 'Example Hosting Cooperative',
  researchContact: 'study-team@example.org',
  purpose: 'Understand how daily routines relate to health.',
  expectedDuration: 'Twelve weeks',
  procedures: 'The app collects only the sources the participant approves.',
  foreseeableRisks: 'Collected data may reveal sensitive daily patterns.',
  expectedBenefits: 'There may be no direct benefit to participants.',
  dataUseAndSharing: 'Approved researchers receive coded study data.',
  retentionAndDeletion: 'Data is retained for seven years, then deleted.',
  privacyPolicyUrl: 'https://research.example.org/privacy/study-a',
  withdrawalUrl: 'https://research.example.org/withdraw/study-a',
  consentDocumentUrl: 'https://research.example.org/consent/study-a.pdf',
  version: 'consent-2026-08-17',
  effectiveAt: '2026-08-17T09:30:00-05:00',
};

const EDIT_STUDY = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Existing study',
  contact: 'study-team@example.org',
  modules: { CHRONICLE_DATA_COLLECTION: {} },
  settings: {},
};

function fillParticipantPolicy() {
  const values: Record<string, string> = {
    'Responsible Institution': POLICY.responsibleInstitution,
    'Server Operator': POLICY.serverOperator,
    'Research Contact': POLICY.researchContact,
    'Study Purpose': POLICY.purpose,
    'Expected Participation Duration': POLICY.expectedDuration,
    Procedures: POLICY.procedures,
    'Foreseeable Risks': POLICY.foreseeableRisks,
    'Expected Benefits': POLICY.expectedBenefits,
    'Data Use and Sharing': POLICY.dataUseAndSharing,
    'Retention and Deletion': POLICY.retentionAndDeletion,
    'Study Privacy Policy URL': POLICY.privacyPolicyUrl,
    'Withdrawal URL': POLICY.withdrawalUrl,
    'Consent Document URL (Optional)': POLICY.consentDocumentUrl,
    'Policy Version': POLICY.version,
    'Policy Effective At': POLICY.effectiveAt,
  };
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(label.includes('(Optional)') ? label : new RegExp(`^${label}`)), {
      target: { value },
    });
  }
}

/** Sets the Android User Identification source (shared devices), the source the App Usage Survey depends on. */
function setSharedDevices(root: ParentNode, mode: 'disabled' | 'optional' | 'required') {
  const radio = root.querySelector<HTMLInputElement>(
    `input[name="source-mode-android_user_identification"][value="${mode}"]`,
  );
  if (!radio) throw new Error(`[test] no ${mode} mode for android_user_identification`);
  fireEvent.click(radio);
}

function restoreOwn(target: object, key: string, original: PropertyDescriptor | undefined) {
  if (original) Object.defineProperty(target, key, original);
  else Reflect.deleteProperty(target, key);
}

afterEach(() => {
  cleanup();
  dataCollectionQuery = {};
  limitsQuery = {};
  studySettingsQuery = {};
  settingLocks = [];
});

test('asks before a reload once the open form holds edits', () => {
  render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
  fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
  expect(leaveIsBlocked()).toBe(false);
  // The setup chosen in the wizard is the researcher's first edit.
  passCreationWizard();
  expect(leaveIsBlocked()).toBe(true);
});

test('code fields keep literal spelling and example placeholders follow the input convention', () => {
  render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
  fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
  passCreationWizard();
  for (const label of [/^Study Time Zone/, /^Version/, /^Policy Version/]) {
    expect(screen.getByLabelText(label).getAttribute('spellcheck')).toBe('false');
  }
  for (const example of [
    '365',
    '730',
    '1.0',
    'researcher@university.edu',
    'https://research.example.org/consent/study.pdf',
    'consent-2026-08-17',
    '2026-08-17T09:30:00-05:00',
  ]) {
    expect(screen.getByPlaceholderText(`${example}…`)).toBeTruthy();
  }
});

test('collection source radios show an inset focus ring on their labels during keyboard navigation', async () => {
  const started = process.hrtime.bigint();
  const stages: unknown[] = [];
  const trace = (stage: string, detail: unknown = null) => {
    stages.push({ stage, elapsedMs: Number(process.hrtime.bigint() - started) / 1e6, detail });
    const directory = resolve('build/operator-test-runs/L08-focus');
    mkdirSync(directory, { recursive: true });
    writeFileSync(resolve(directory, 'trace.json'), JSON.stringify(stages, null, 2));
  };
  render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
  fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
  passCreationWizard();
  const group = screen.getByRole('group', { name: 'App Usage (Android) Collection Mode' });
  if (!group) throw new Error('Collection source radio group was not rendered.');
  trace('rendered', group.outerHTML);
  const stylesheet = resolve('src/modern/styles/index.css');
  // Tailwind carries a second PostCSS version whose declaration types differ from the app's.
  const { css } = await postcss([tailwindcss() as unknown as postcss.AcceptedPlugin]).process(
    readFileSync(stylesheet, 'utf8'),
    { from: stylesheet },
  );
  trace('css compiled');
  const browser = await chromium.launch({ headless: true });
  trace('browser launched');
  try {
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.abort());
    await page.setContent(`<style>${css}</style><button>Before sources</button>${group.outerHTML}`);
    trace('page ready');
    await page.getByRole('button', { name: 'Before sources' }).focus();
    await page.keyboard.press('Tab');
    trace(
      'keyboard navigation complete',
      await page.evaluate(() => ({
        active: document.activeElement?.outerHTML,
        hasFocus: document.hasFocus(),
        radios: Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]'), (input) => ({
          disabled: input.disabled,
          checked: input.checked,
          tabIndex: input.tabIndex,
          html: input.outerHTML,
        })),
      })),
    );
    const focusedRadio = page.locator('input[type="radio"]:focus');
    expect(await focusedRadio.count()).toBe(1);
    const name = await focusedRadio.getAttribute('name');
    expect(name).toBeTruthy();
    const radios = page.locator(`input[type="radio"][name="${name}"]`);
    expect(await radios.count()).toBeGreaterThan(1);
    const indicators: string[] = [];
    for (let index = 0; index < (await radios.count()); index += 1) {
      // Native radios keep one tab stop per group and move with arrow keys.
      const indicator = await page.locator('input:focus').evaluate((input) => {
        const label = input.closest('label');
        if (!label) throw new Error('Focused radio has no visible label.');
        return { value: (input as HTMLInputElement).value, shadow: getComputedStyle(label).boxShadow };
      });
      expect(await page.locator('input:focus').getAttribute('type')).toBe('radio');
      expect(indicator.shadow).not.toBe('none');
      expect(indicator.shadow).toContain('inset');
      indicators.push(indicator.value);
      await page.keyboard.press('ArrowRight');
    }
    expect(new Set(indicators).size).toBe(await radios.count());
    await page.screenshot({ path: resolve('build/operator-test-runs/L08-focus/radio-label-focus.png') });
  } finally {
    await browser.close();
  }
}, 20_000);

const PUBLIC_BUILD_TITLE = 'Keep requirements that prevent enrollment with store apps?';
const PUBLIC_BUILD_CONFIRM = 'Keep Required and Save';

describe('StudyFormDialog submission fence', () => {
  test('defaults new studies to keeping prior data', () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    expect(screen.getByLabelText<HTMLSelectElement>('Participant Withdrawal').value).toBe(
      WITHDRAWAL_MODE.KEEP_PRIOR_DATA,
    );
  });

  test("defaults a new study's time zone to the researcher's browser zone, shown and editable", () => {
    // The browser's zone, as Intl reports it; set here so the test does not depend on the machine's zone.
    const prototype = Intl.DateTimeFormat.prototype;
    const resolvedOptions = Reflect.get(prototype, 'resolvedOptions');
    Reflect.set(prototype, 'resolvedOptions', function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone: 'Asia/Tokyo' };
    });
    try {
      render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
      fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
      passCreationWizard();
      const field = screen.getByLabelText<HTMLInputElement>('Study Time Zone (IANA)');
      expect(field.value).toBe('Asia/Tokyo');
      fireEvent.change(field, { target: { value: 'America/Santiago' } });
      expect(field.value).toBe('America/Santiago');
    } finally {
      Reflect.set(prototype, 'resolvedOptions', resolvedOptions);
    }
  });

  test('defaults existing studies without a withdrawal setting to keeping prior data', () => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    render(<StudyFormDialog mode="edit" study={EDIT_STUDY} onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    expect(screen.getByLabelText<HTMLSelectElement>('Participant Withdrawal').value).toBe(
      WITHDRAWAL_MODE.KEEP_PRIOR_DATA,
    );
  });

  test('rejects an invalid study time zone before saving', async () => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="edit" study={EDIT_STUDY} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    const timeZone = screen.getByLabelText('Study Time Zone (IANA)');
    fireEvent.change(timeZone, { target: { value: 'Invalid/Zone' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(timeZone);
    expect(screen.getByText('Enter a valid IANA time zone, such as America/Santiago.')).toBeTruthy();
  });

  // The server stores study limits as whole days; a fraction or zero typed into the number box is refused at the
  // field instead of being rounded or sent.
  test.each([
    ['Study Duration (Days)', '1.5'],
    ['Data Retention (Days)', '0'],
  ])('rejects %s of %s before saving and focuses it', async (label, value) => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="edit" study={EDIT_STUDY} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    const field = screen.getByLabelText(label);
    fireEvent.change(field, { target: { value } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
    expect(screen.getByText('Enter a whole number of days, or leave it empty.')).toBeTruthy();
  });

  test('rejects an empty enabled sampling rate and focuses its field before any save', async () => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    dataCollectionQuery = {
      data: {
        android: {
          sources: {
            android_sensor_accelerometer: {
              enabled: true,
              sensorPolicy: { samplingRateHz: 5, dutyCycleActiveSeconds: 30, dutyCyclePeriodSeconds: 300 },
            },
          },
        },
      },
    };
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="edit" study={EDIT_STUDY} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    const rate = screen.getByLabelText(/sampling rate/i);
    fireEvent.change(rate, { target: { value: '' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(rate);
    expect(screen.getByText(/sampling rate.*whole number/i)).toBeTruthy();
  });

  test.each([
    [WITHDRAWAL_MODE.KEEP_PRIOR_DATA, 'America/Santiago'],
    [WITHDRAWAL_MODE.ERASE, 'America/Coyhaique'],
  ] as const)('loads and saves withdrawal mode %s with study zone %s on an older browser', async (mode, timeZone) => {
    const priorMode = mode === WITHDRAWAL_MODE.ERASE ? WITHDRAWAL_MODE.KEEP_PRIOR_DATA : WITHDRAWAL_MODE.ERASE;
    const diary = { timeZone: 'UTC', clockFormat: 24, enableChangesForOhioStateUniversity: true };
    studySettingsQuery = {
      data: { ParticipantPolicy: POLICY, Withdrawal: { mode: priorMode }, TimeUseDiary: diary },
    };
    const submissions: StudyFormData[] = [];
    render(
      <StudyFormDialog
        mode="edit"
        study={EDIT_STUDY}
        onSubmit={(form) => {
          submissions.push(form);
          return Promise.resolve();
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    const setting = screen.getByLabelText<HTMLSelectElement>('Participant Withdrawal');
    expect(setting.value).toBe(priorMode);
    fireEvent.change(setting, { target: { value: mode } });
    const restoreTimeZone = simulateUnsupportedTimeZone('America/Coyhaique');
    try {
      fireEvent.change(screen.getByLabelText('Study Time Zone (IANA)'), { target: { value: timeZone } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
        await Promise.resolve();
      });
    } finally {
      restoreTimeZone();
    }
    expect(submissions).toHaveLength(1);
    const form = submissions[0];
    if (!form) throw new Error('Study settings were not submitted.');
    expect(buildWithdrawalSetting(form)?.mode).toBe(mode);
    expect(buildTimeUseDiarySetting(form)).toMatchObject({ ...diary, timeZone });
  });

  test('coalesces two synchronous submit clicks into one request', async () => {
    let resolveSubmission: (() => void) | undefined;
    const onSubmit = mock(
      () =>
        new Promise<void>((resolve) => {
          resolveSubmission = resolve;
        }),
    );

    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Single creation' } });
    fireEvent.change(screen.getByLabelText(/^Contact Email/), { target: { value: 'researcher@example.org' } });
    fireEvent.click(screen.getByRole('button', { name: 'Custom Surveys' }));
    fillParticipantPolicy();

    const submit = screen.getByRole('button', { name: 'Create Study' });
    act(() => {
      submit.click();
      submit.click();
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    // Every control of the submitted snapshot is fenced, not only the first field.
    const form = screen.getByLabelText(/^Study Name/).closest('form');
    if (!form) throw new Error('Study form was not rendered.');
    // A control is disabled by its own attribute or by a disabled fieldset outside that fieldset's legend
    // (the DOM test environment does not apply fieldset inheritance to :disabled).
    const disabledFieldsets = [...form.querySelectorAll('fieldset[disabled]')];
    const fenced = (control: Element) =>
      (control as HTMLInputElement).disabled ||
      disabledFieldsets.some(
        (fieldset) =>
          fieldset !== control &&
          fieldset.contains(control) &&
          !fieldset.querySelector(':scope > legend')?.contains(control),
      );
    const controls = [...form.elements];
    expect(controls.length).toBeGreaterThan(20);
    expect(controls.filter((control) => !fenced(control)).map((control) => control.outerHTML)).toEqual([]);
    expect(screen.getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    expect(screen.queryByRole('heading', { name: 'Discard unsaved study changes?' })).toBeNull();
    // A reload while the save is pending would lose the draft if that save then fails.
    expect(leaveIsBlocked()).toBe(true);

    await act(async () => {
      resolveSubmission?.();
      await Promise.resolve();
    });
  });
});

describe('StudyFormDialog unsaved changes', () => {
  test('Escape keeps a dirty draft open until the researcher confirms discard', () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    const title = screen.getByLabelText<HTMLInputElement>(/^Study Name/);
    fireEvent.change(title, { target: { value: 'Unsaved draft' } });

    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });

    expect(screen.getByRole('heading', { name: 'Discard unsaved study changes?' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Unsaved draft');
    fireEvent.click(screen.getByRole('button', { name: 'Continue Editing' }));
    expect(screen.queryByRole('heading', { name: 'Discard unsaved study changes?' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Unsaved draft');

    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }));
    expect(screen.queryByLabelText(/^Study Name/)).toBeNull();
  });

  test('outside dismissal also asks before discarding a dirty draft', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Outside-click draft' } });

    const overlay = Array.from(document.querySelectorAll('[data-state="open"]')).find((element) =>
      element.classList.contains('bg-overlay/55'),
    );
    expect(overlay).toBeTruthy();
    if (!overlay) throw new Error('Study dialog overlay was not rendered.');
    // Radix installs its document-level outside-pointer listener on the next task.
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Primary outside dismissal follows the completed click, not the initial press.
    fireEvent.pointerDown(overlay, { button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true });
    fireEvent.mouseDown(overlay, { button: 0, buttons: 1 });
    fireEvent.pointerUp(overlay, { button: 0, buttons: 0, pointerType: 'mouse', isPrimary: true });
    fireEvent.mouseUp(overlay, { button: 0, buttons: 0 });
    fireEvent.click(overlay, { button: 0 });

    expect(screen.getByRole('heading', { name: 'Discard unsaved study changes?' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Outside-click draft');
  });

  test('a clean study form still closes on Escape', () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    expect(document.querySelector('[data-creation-wizard]')).not.toBeNull();

    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });

    expect(document.querySelector('[data-creation-wizard]')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('StudyFormDialog participant policy', () => {
  test('announces a failed save once while retaining entered study details', async () => {
    const onSubmit = mock(() => Promise.reject(new Error('The study could not be saved.')));
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Retained draft' } });
    fireEvent.change(screen.getByLabelText(/^Contact Email/), { target: { value: 'researcher@example.org' } });
    fillParticipantPolicy();
    fireEvent.click(screen.getByRole('button', { name: 'Create Study' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('The study could not be saved.');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Retained draft');
  });

  test('explains invalid email and missing policy fields, focuses the first error, then saves corrected values', async () => {
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Clear requirements' } });
    fireEvent.change(screen.getByLabelText(/^Contact Email/), { target: { value: 'not-an-email' } });

    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Create Study' });
    expect(save.disabled).toBe(false);
    await act(() => fireEvent.click(save));

    expect(document.activeElement).toBe(screen.getByLabelText(/^Contact Email/));
    expect(
      screen.getByText('Enter a valid contact email address.', { selector: 'p#study-contact-error' }),
    ).toBeTruthy();
    const institution = screen.getByLabelText(/^Responsible Institution/);
    expect(document.getElementById(institution.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Responsible institution is required.',
    );
    expect(screen.getByText('Fix the highlighted fields before saving.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Responsible institution is required.' }));
    expect(document.activeElement).toBe(institution);

    fireEvent.change(screen.getByLabelText(/^Contact Email/), { target: { value: 'researcher@example.org' } });
    fillParticipantPolicy();
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Create Study' })));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  // The App Usage Survey exists only for shared Android devices (the server asks it only when Android User
  // Identification is on), so its Daily/Hourly choice sits in that source and shows only while the source is on.
  test('researcher chooses app usage survey frequency once the survey is on', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    // The dialog renders in a portal, outside the render container.
    const container = document.body;
    // Both presets turn Shared Device Use on, so the survey choice shows at once.
    const frequency = screen.getByLabelText<HTMLSelectElement>('App Usage Survey Frequency');
    expect(frequency.closest('[data-collection-source]')?.getAttribute('data-collection-source')).toBe(
      'android_user_identification',
    );
    expect(frequency.value).toBe('DAILY');
    expect([...frequency.options].map((option) => option.textContent)).toEqual(['Daily', 'Hourly']);
    fireEvent.change(frequency, { target: { value: 'HOURLY' } });
    expect(frequency.value).toBe('HOURLY');

    setSharedDevices(container, 'disabled');
    // Turning a Required type off asks first and says what is lost.
    const confirmation = within(screen.getByRole('dialog', { name: 'Change Shared Device Use?' }));
    await clickAndSettle(confirmation.getByRole('button', { name: 'Change' }));
    expect(screen.queryByLabelText('App Usage Survey Frequency')).toBeNull();
    setSharedDevices(container, 'required');
    expect(screen.getByLabelText<HTMLSelectElement>('App Usage Survey Frequency').value).toBe('HOURLY');
  });

  test('exposes every policy field and identifies the study operator as responsible', () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    for (const label of [
      'Responsible Institution',
      'Server Operator',
      'Research Contact',
      'Study Purpose',
      'Expected Participation Duration',
      'Procedures',
      'Foreseeable Risks',
      'Expected Benefits',
      'Data Use and Sharing',
      'Retention and Deletion',
      'Study Privacy Policy URL',
      'Withdrawal URL',
      'Consent Document URL (Optional)',
      'Policy Version',
      'Policy Effective At',
    ]) {
      expect(screen.getByLabelText(label.includes('(Optional)') ? label : new RegExp(`^${label}`))).toBeTruthy();
    }
    expect(
      screen.getByText(/responsible institution and server operator—not the Chronicle app publisher/),
    ).toBeTruthy();
    expect(screen.getByText(/server locks this policy after the first enrollment or device activity/)).toBeTruthy();
    const dataUseHint = screen.getByLabelText(/^Data Use and Sharing/).getAttribute('aria-describedby');
    expect(document.getElementById(dataUseHint ?? '')?.textContent).toContain(
      'Also disclose what the platform retains',
    );
    const disclosure = screen.getByText(/Also disclose what the platform retains/).textContent;
    expect(disclosure).toContain('Participant IP addresses are withheld');
    expect(disclosure).toContain('User-Agent');
    expect(disclosure).toContain(
      'staff requests retain keyed IP fingerprints by default unless the operator disables them',
    );
    expect(disclosure).toContain('rotated backups');
  });

  test('loads every saved field without changing the policy effectiveAt offset', () => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    render(<StudyFormDialog mode="edit" onSubmit={mock(() => Promise.resolve())} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));

    expect(screen.getByLabelText<HTMLInputElement>(/^Responsible Institution/).value).toBe(
      POLICY.responsibleInstitution,
    );
    expect(screen.getByLabelText<HTMLInputElement>('Consent Document URL (Optional)').value).toBe(
      POLICY.consentDocumentUrl,
    );
    expect(screen.getByLabelText<HTMLInputElement>(/^Policy Effective At/).value).toBe(POLICY.effectiveAt);
  });

  test('does not overwrite a local edit when a settings query refreshes in the background', () => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const onSubmit = mock(() => Promise.resolve());
    const view = render(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    fireEvent.change(screen.getByLabelText(/^Study Purpose/), { target: { value: 'Unsaved local purpose' } });

    studySettingsQuery = {
      data: { ParticipantPolicy: { ...POLICY, purpose: 'Background refresh purpose' } },
    };
    view.rerender(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);

    expect(screen.getByLabelText<HTMLTextAreaElement>(/^Study Purpose/).value).toBe('Unsaved local purpose');
  });

  // Each change keeps every earlier edit, and Save submits all of them.
  test('typing into every settings field keeps the earlier edits and saves them all', async () => {
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const submissions: StudyFormData[] = [];
    render(
      <StudyFormDialog
        mode="edit"
        study={EDIT_STUDY}
        onSubmit={(form) => {
          submissions.push(form);
          return Promise.resolve();
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    const edits: [RegExp | string, string][] = [
      [/^Study Name/, 'Edited title'],
      [/^Description/, 'Edited description'],
      [/^Study Group/, 'Edited group'],
      [/^Version/, '2'],
      [/^Contact Email/, 'edited@example.org'],
      [/^Responsible Institution/, 'Edited institution'],
      [/^Server Operator/, 'Edited operator'],
      [/^Research Contact/, 'edited-contact@example.org'],
      [/^Study Purpose/, 'Edited purpose'],
      [/^Expected Participation Duration/, 'Edited duration'],
      [/^Procedures/, 'Edited procedures'],
      [/^Foreseeable Risks/, 'Edited risks'],
      [/^Expected Benefits/, 'Edited benefits'],
      [/^Data Use and Sharing/, 'Edited sharing'],
      [/^Retention and Deletion/, 'Edited retention'],
      [/^Study Privacy Policy URL/, 'https://research.example.org/privacy/edited'],
      [/^Withdrawal URL/, 'https://research.example.org/withdraw/edited'],
      ['Consent Document URL (Optional)', 'https://research.example.org/consent/edited.pdf'],
      [/^Policy Version/, 'consent-edited'],
      [/^Policy Effective At/, '2026-09-01T08:00:00-03:00'],
      ['Study Duration (Days)', '45'],
      ['Data Retention (Days)', '90'],
      ['Study Time Zone (IANA)', 'America/Santiago'],
    ];
    const field = (label: RegExp | string) => screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
    for (const [label, value] of edits) fireEvent.change(field(label), { target: { value } });
    setSharedDevices(document.body, 'optional');
    fireEvent.change(screen.getByLabelText('App Usage Survey Frequency'), { target: { value: 'HOURLY' } });
    expect(edits.map(([label]) => field(label).value)).toEqual(edits.map(([, value]) => value));

    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({
      title: 'Edited title',
      description: 'Edited description',
      group: 'Edited group',
      version: '2',
      contact: 'edited@example.org',
      studyDurationDays: '45',
      dataRetentionDays: '90',
      timeZone: 'America/Santiago',
      appUsageFrequency: 'HOURLY',
      participantPolicy: {
        responsibleInstitution: 'Edited institution',
        serverOperator: 'Edited operator',
        researchContact: 'edited-contact@example.org',
        purpose: 'Edited purpose',
        expectedDuration: 'Edited duration',
        procedures: 'Edited procedures',
        foreseeableRisks: 'Edited risks',
        expectedBenefits: 'Edited benefits',
        dataUseAndSharing: 'Edited sharing',
        retentionAndDeletion: 'Edited retention',
        privacyPolicyUrl: 'https://research.example.org/privacy/edited',
        withdrawalUrl: 'https://research.example.org/withdraw/edited',
        consentDocumentUrl: 'https://research.example.org/consent/edited.pdf',
        version: 'consent-edited',
        effectiveAt: '2026-09-01T08:00:00-03:00',
      },
    });
  });
});

describe('StudyFormDialog legacy iOS sensors', () => {});

describe('StudyFormDialog Health Connect scope', () => {
  test('loads the exact subset, lets the researcher change it, and submits the selected wire ids', async () => {
    dataCollectionQuery = {
      data: {
        android: {
          sources: {
            android_health_connect: { enabled: true, required: false, healthConnectRecordTypes: ['steps', 'sleep'] },
          },
        },
      },
    };
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const submissions: StudyFormData[] = [];
    const onSubmit = mock((form: StudyFormData) => {
      submissions.push(form);
      return Promise.resolve();
    });
    render(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));

    expect(screen.getByLabelText<HTMLInputElement>('Steps').checked).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Sleep Sessions and Stages').checked).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Heart Rate').checked).toBe(false);
    fireEvent.click(screen.getByLabelText('Heart Rate'));
    // Optional, so no confirmation: a device on a build without Health Connect reports it unavailable.
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));
    expect(screen.queryByRole('dialog', { name: PUBLIC_BUILD_TITLE })).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submissions[0]?.sources.android.android_health_connect.healthConnectRecordTypes).toEqual([
      'steps',
      'heart_rate',
      'sleep',
    ]);
  });

  test('asks before saving a Required source the public apps do not collect, naming it and its builds', async () => {
    dataCollectionQuery = {
      data: {
        android: {
          sources: { android_health_connect: { enabled: true, required: true, healthConnectRecordTypes: ['steps'] } },
        },
        ios: { sources: { ios_pedometer: { enabled: true, required: true } } },
      },
    };
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));

    expect(onSubmit).not.toHaveBeenCalled();
    const confirmation = within(screen.getByRole('dialog', { name: PUBLIC_BUILD_TITLE }));
    expect(
      confirmation.getByText(
        'Participants who install Chronicle from Google Play or the App Store cannot enroll while a source their app does not collect is required. Participants already enrolled keep collecting without those sources. Make those sources optional to let participants using store apps enroll without them. Each source below lists the builds that collect it.',
      ),
    ).toBeTruthy();
    expect(confirmation.getByText('Health Connect (Android)')).toBeTruthy();
    expect(confirmation.getByText('Android research build only')).toBeTruthy();
    expect(confirmation.getByText('Pedometer (iOS)')).toBeTruthy();
    expect(confirmation.getByText('iPhone research build (TestFlight) only')).toBeTruthy();
    expect(confirmation.queryByText(/App Usage/)).toBeNull();
    fireEvent.click(confirmation.getByRole('button', { name: PUBLIC_BUILD_CONFIRM }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('canceling the public-build warning keeps the draft open without saving', async () => {
    dataCollectionQuery = {
      data: {
        android: {
          sources: { android_health_connect: { enabled: true, required: true, healthConnectRecordTypes: ['steps'] } },
        },
      },
    };
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Retained draft' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));

    const confirmation = screen.getByRole('dialog', { name: PUBLIC_BUILD_TITLE });
    fireEvent.click(within(confirmation).getByRole('button', { name: 'Cancel' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: PUBLIC_BUILD_TITLE })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Retained draft');
    expect(screen.getByLabelText<HTMLInputElement>('Steps').checked).toBe(true);
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));
    expect(screen.getByRole('dialog', { name: PUBLIC_BUILD_TITLE })).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('turning off data collection saves without a public-build warning', async () => {
    dataCollectionQuery = {
      data: {
        android: {
          sources: { android_health_connect: { enabled: true, required: true, healthConnectRecordTypes: ['steps'] } },
        },
      },
    };
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
    fireEvent.click(screen.getByRole('button', { name: 'Data Collection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Custom Surveys' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog', { name: PUBLIC_BUILD_TITLE })).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  test('blocks saving and explains that an enabled source with empty scope collects nothing', async () => {
    dataCollectionQuery = {
      data: {
        android: {
          sources: { android_health_connect: { enabled: true, required: false, healthConnectRecordTypes: [] } },
        },
      },
    };
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    render(<StudyFormDialog mode="edit" onSubmit={mock(() => Promise.resolve())} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));

    expect(screen.getByText(/Select at least one record type or disable Health Connect/)).toBeTruthy();
    expect(screen.getByText(/With no record types selected, the app requests no Health Connect data/)).toBeTruthy();
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save Changes' });
    expect(save.disabled).toBe(false);
    await act(() => fireEvent.click(save));
    expect(screen.getByText('Fix the highlighted fields before saving.')).toBeTruthy();
  });

  test('shows and preserves a future record type that this web build cannot edit', async () => {
    dataCollectionQuery = {
      data: {
        android: {
          sources: {
            android_health_connect: {
              enabled: true,
              required: false,
              healthConnectRecordTypes: ['steps', 'future_metric'],
            },
          },
        },
      },
    };
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    const submissions: StudyFormData[] = [];
    const onSubmit = mock((form: StudyFormData) => {
      submissions.push(form);
      return Promise.resolve();
    });
    render(<StudyFormDialog mode="edit" onSubmit={onSubmit} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));

    expect(screen.getByText(/future_metric/)).toBeTruthy();
    expect(screen.getByText(/preserved when you save/)).toBeTruthy();
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' })));
    expect(submissions[0]?.sources.android.android_health_connect.healthConnectRecordTypes).toEqual([
      'steps',
      'future_metric',
    ]);
  });
});

const CONFIG = {
  format: 'chronicle-study-config',
  version: 2,
  exportedAt: '2026-09-17T00:00:00Z',
  study: {
    contact: 'imported@example.org',
    dataRetentionDays: '400',
    description: 'Imported description',
    features: ['CHRONICLE_DATA_COLLECTION', 'TIME_USE_DIARY'],
    group: 'imported-group',
    sources: sourceDraftsWith({
      android: {
        android_health_connect: { mode: 'required', healthConnectRecordTypes: ['steps'] },
        android_device_settings: { mode: 'optional', intervalSeconds: '3600' },
      },
      ios: { ios_pedometer: { mode: 'optional', pedometerBinSeconds: '600' } },
    }),
    participantPolicy: POLICY,
    studyDurationDays: '180',
    title: 'Imported study',
    version: '2.0',
  },
};

async function importFile(text: string, name = 'config.json') {
  const input = screen.getByTestId<HTMLInputElement>('study-config-file');
  const file = new File([text], name, { type: 'application/json' });
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
    // file.text() resolves on a later microtask than the change handler's first await.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
describe('StudyFormDialog configuration export and import', () => {
  test('imports a configuration file into every field of the create form and submits it', async () => {
    const submissions: StudyFormData[] = [];
    const onSubmit = mock((form: StudyFormData) => {
      submissions.push(form);
      return Promise.resolve();
    });
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    await importFile(JSON.stringify(CONFIG));

    expect(screen.getByRole('status').textContent).toContain('config.json');
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Imported study');
    expect(screen.getByLabelText<HTMLInputElement>(/^Contact Email/).value).toBe('imported@example.org');
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Group/).value).toBe('imported-group');
    expect(screen.getByLabelText<HTMLInputElement>(/^Version/).value).toBe('2.0');
    expect(screen.getByLabelText<HTMLInputElement>('Study Duration (Days)').value).toBe('180');
    expect(screen.getByLabelText<HTMLInputElement>('Data Retention (Days)').value).toBe('400');
    expect(screen.getByRole('button', { name: 'Time Use Diary' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByLabelText<HTMLInputElement>(/^Responsible Institution/).value).toBe(
      POLICY.responsibleInstitution,
    );
    expect(screen.getByLabelText<HTMLInputElement>('Steps').checked).toBe(true);
    expect(
      document.querySelector<HTMLInputElement>('input[name="collection-android_device_settings-intervalSeconds"]')
        ?.value,
    ).toBe('3600');
    expect(document.querySelector<HTMLInputElement>('input[name="collection-ios_pedometer-binSeconds"]')?.value).toBe(
      '600',
    );

    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Create Study' })));
    fireEvent.click(screen.getByRole('button', { name: PUBLIC_BUILD_CONFIRM }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submissions[0]?.title).toBe('Imported study');
    expect(submissions[0]?.sources.android.android_health_connect.mode).toBe('required');
    expect(submissions[0]?.sources.android.android_health_connect.healthConnectRecordTypes).toEqual(['steps']);
    expect(submissions[0]?.sources.ios.ios_pedometer).toEqual({ mode: 'optional', pedometerBinSeconds: '600' });
    expect(submissions[0]?.participantPolicy?.version).toBe(POLICY.version);
  });

  test('shows every source in the state the save path will write, not Disabled by omission', async () => {
    const submissions: StudyFormData[] = [];
    const onSubmit = mock((form: StudyFormData) => {
      submissions.push(form);
      return Promise.resolve();
    });
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    // CONFIG names three sources; android_usage_events is not one of them, and its contract default
    // is enabled — the form must not claim it is off while the save path turns it on.
    await importFile(JSON.stringify(CONFIG));

    const usageEvents = screen.getByRole('group', { name: 'App Usage (Android) Collection Mode' });
    expect(usageEvents.querySelector<HTMLInputElement>('input[value="disabled"]')?.checked).toBe(false);
    expect(usageEvents.querySelector<HTMLInputElement>('input[value="optional"]')?.checked).toBe(true);

    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Create Study' })));
    fireEvent.click(screen.getByRole('button', { name: PUBLIC_BUILD_CONFIRM }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(submissions[0]?.sources.android.android_usage_events.mode).toBe('optional');
  });

  test('does not import a feature the form cannot show', async () => {
    const submissions: StudyFormData[] = [];
    const onSubmit = mock((form: StudyFormData) => {
      submissions.push(form);
      return Promise.resolve();
    });
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    await importFile(
      JSON.stringify({
        ...CONFIG,
        study: {
          ...CONFIG.study,
          features: ['CHRONICLE_DATA_COLLECTION', 'CHRONICLE'],
        },
      }),
    );

    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Create Study' })));
    fireEvent.click(screen.getByRole('button', { name: PUBLIC_BUILD_CONFIRM }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submissions[0]?.features).toEqual(['CHRONICLE_DATA_COLLECTION']);
  });

  test("keeps the edited study's participant policy and says so", async () => {
    settingLocks = ['ParticipantPolicy'];
    studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
    render(<StudyFormDialog mode="edit" onSubmit={mock(() => Promise.resolve())} study={EDIT_STUDY} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));

    await importFile(
      JSON.stringify({
        ...CONFIG,
        study: { ...CONFIG.study, participantPolicy: { ...POLICY, version: 'imported-policy' } },
      }),
    );

    expect(screen.getByLabelText<HTMLInputElement>(/^Policy Version/).value).toBe(POLICY.version);
    expect(screen.getByRole('status').textContent).toContain('participant policy');
  });

  test('refuses an oversized file without reading it into memory', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    const file = new File(['{}'], 'huge.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: 2_000_000 });
    let read = false;
    file.text = () => {
      read = true;
      return Promise.resolve('{}');
    };
    await act(async () => {
      fireEvent.change(screen.getByTestId('study-config-file'), { target: { files: [file] } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(read).toBe(false);
    expect(screen.getByRole('alert').textContent).toContain('too large');
  });

  test('reports an unreadable file in the dashboard language, not in browser engine English', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    const file = new File(['{}'], 'gone.json', { type: 'application/json' });
    file.text = () => Promise.reject(new Error('The requested file could not be read, typically due to permissions.'));
    await act(async () => {
      fireEvent.change(screen.getByTestId('study-config-file'), { target: { files: [file] } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByRole('alert').textContent).toBe('The file could not be loaded.');
  });

  test('offers exactly one keyboard-reachable import control and announces into a live region', () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();

    const input = screen.getByTestId<HTMLInputElement>('study-config-file');
    expect(input.hidden).toBe(true);
    // The live region exists before the import so a screen reader announces the change.
    expect(screen.getByRole('status').textContent).toBe('');
  });

  test('rejects a file that is not a study configuration and leaves the form untouched', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Typed title' } });

    await importFile(JSON.stringify({ hello: 'world' }), 'notes.json');

    expect(screen.getByRole('alert').textContent).toContain('not a Chronicle study configuration');
    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/).value).toBe('Typed title');
  });

  test('exports the current form state, unsaved edits included, as a study configuration file', async () => {
    const blobs: Blob[] = [];
    const names: string[] = [];
    const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    const originalClick = Object.getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'click');
    URL.createObjectURL = (blob: Blob) => {
      blobs.push(blob);
      return 'blob:study-config';
    };
    URL.revokeObjectURL = () => undefined;
    HTMLAnchorElement.prototype.click = function () {
      names.push(this.download);
    };
    try {
      studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
      limitsQuery = { data: { studyDuration: { days: 40, months: 0, years: 0 } } };
      render(<StudyFormDialog mode="edit" onSubmit={mock(() => Promise.resolve())} study={EDIT_STUDY} />);
      fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
      fireEvent.change(screen.getByLabelText(/^Study Group/), { target: { value: 'unsaved-group' } });

      fireEvent.click(screen.getByRole('button', { name: 'Export Configuration' }));

      expect(blobs).toHaveLength(1);
      expect(names[0]).toMatch(/^existing-study-config-\d{4}-\d{2}-\d{2}\.json$/);
      const [blob] = blobs;
      if (!blob) throw new Error('export produced no blob');
      const exported = JSON.parse(await blob.text()) as { study: StudyFormData; format: string };
      expect(exported.format).toBe('chronicle-study-config');
      expect(exported.study.title).toBe('Existing study');
      expect(exported.study.group).toBe('unsaved-group');
      expect(exported.study.studyDurationDays).toBe('40');
      expect(exported.study.participantPolicy?.responsibleInstitution).toBe(POLICY.responsibleInstitution);
      expect(exported.study).not.toHaveProperty('loadedParticipantPolicy');
    } finally {
      // A stub over an inherited member (anchor click lives on HTMLElement) is deleted, not left behind.
      restoreOwn(URL, 'createObjectURL', originalCreateObjectURL);
      restoreOwn(URL, 'revokeObjectURL', originalRevokeObjectURL);
      restoreOwn(HTMLAnchorElement.prototype, 'click', originalClick);
    }
  });
});

test('enrollment locks disable the generated policy controls', async () => {
  const { ENROLLMENT_LOCKED_SETTING_FIELDS } = await import('@/generated/chronicle-contracts');
  settingLocks = Object.keys(ENROLLMENT_LOCKED_SETTING_FIELDS);
  studySettingsQuery = { data: { ParticipantPolicy: POLICY } };
  render(<StudyFormDialog mode="edit" onSubmit={mock(() => Promise.resolve())} study={EDIT_STUDY} />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Study' }));
  const controls = {
    ParticipantPolicy: screen.getByLabelText(/^Policy Version/),
    Withdrawal: screen.getByRole('combobox', { name: 'Participant Withdrawal' }),
    TimeUseDiary: screen.getByLabelText(/^Study Time Zone/),
    CollectionMode: screen.getByRole('checkbox', { name: /^Original Chronicle/ }),
  };
  setSharedDevices(document.body, 'optional');
  Object.assign(controls, { AppUsageSurvey: screen.getByLabelText('App Usage Survey Frequency') });
  for (const setting of Object.keys(ENROLLMENT_LOCKED_SETTING_FIELDS)) {
    const control = controls[setting as keyof typeof controls] as HTMLInputElement;
    expect(control.disabled || control.closest('fieldset[disabled]') !== null).toBe(true);
  }
});

test.each(['Policy Version', 'Policy Effective At'])(
  'validation focuses %s by its stable field name',
  async (label) => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Pilot' } });
    fireEvent.change(screen.getByLabelText(/^Contact Email/), { target: { value: 'study@example.org' } });
    fillParticipantPolicy();
    const field = screen.getByLabelText<HTMLInputElement>(new RegExp(`^${label}`));
    fireEvent.change(field, { target: { value: '' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Create Study' })));
    expect(document.activeElement).toBe(field);
    // The validation summary link for this field also moves focus to it.
    field.blur();
    const summary = screen.getByText('Fix the highlighted fields before saving.').closest('[role="alert"]');
    const links = within(summary as HTMLElement).getAllByRole('button');
    expect(links).toHaveLength(1);
    fireEvent.click(links[0] as HTMLElement);
    expect(document.activeElement).toBe(field);
  },
);

test('non-consent-gated sources advertise enablement without a participant decline promise', () => {
  render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
  fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
  passCreationWizard();
  const control = within(screen.getByRole('group', { name: 'Questionnaire Reminders (Android) Collection Mode' }));
  expect(control.queryByRole('radio', { name: 'Optional' })).toBeNull();
  expect(control.getByRole('radio', { name: 'Enabled' })).toBeTruthy();
});

describe('StudyFormDialog creation wizard', () => {
  const sourceMode = (id: string) =>
    document.querySelector<HTMLInputElement>(`input[name="source-mode-${id}"]:checked`)?.value ?? null;

  test('walks recommendations, questionnaires and setup, then opens the full form with the chosen preset', () => {
    const onSubmit = mock<(data: StudyFormData) => Promise<void>>(() => Promise.resolve());
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    expect(screen.getByRole('heading', { name: 'What Chronicle Recommends' })).toBeTruthy();
    expect(screen.queryByLabelText(/^Study Name/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByRole('heading', { name: 'Questionnaires' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Participants Need Your Instructions' })).toBeTruthy();
    expect(screen.queryByText(/could phones be shared/i)).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Time Use Diary/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Hourly' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByRole('heading', { name: 'Choose a Starting Setup' })).toBeTruthy();
    // Two starting setups only: no 7 preset and no Fully Custom.
    expect(screen.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).value)).toEqual([
      'EIGHT_TYPES',
      'ORIGINAL_CHRONICLE',
    ]);
    fireEvent.click(screen.getByRole('radio', { name: /^Original Chronicle/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Use This Setup' }));

    expect(screen.getByLabelText<HTMLInputElement>(/^Study Name/)).toBeTruthy();
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^Original Chronicle/ }).checked).toBe(true);
    expect(sourceMode('android_usage_events')).toBe('required');
    expect(sourceMode('android_user_identification')).toBe('required');
    expect(sourceMode('android_battery')).toBe('disabled');
    // Off and locked while the switch is on.
    expect(document.querySelector<HTMLFieldSetElement>('fieldset[data-source-mode="android_battery"]')?.disabled).toBe(
      true,
    );
    // The diary chosen in the wizard turns on its reminders.
    expect(sourceMode('android_questionnaire')).toBe('optional');
    expect(screen.getByLabelText<HTMLSelectElement>('App Usage Survey Frequency').value).toBe('HOURLY');
  });

  test('each step opens at its top with its heading focused, and so does the full form', () => {
    render(<StudyFormDialog mode="create" onSubmit={() => Promise.resolve()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    const dialog = screen.getByRole('dialog');
    dialog.scrollTop = 240;
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(dialog.scrollTop).toBe(0);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Questionnaires' }));

    dialog.scrollTop = 240;
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(dialog.scrollTop).toBe(0);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Choose a Starting Setup' }));

    dialog.scrollTop = 240;
    fireEvent.click(screen.getByRole('button', { name: 'Use This Setup' }));
    expect(dialog.scrollTop).toBe(0);
  });

  test('Cancel on the first step closes without a study', () => {
    const onSubmit = mock(() => Promise.resolve());
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  test('turning Original Chronicle on afterwards names the types it turns off, and Cancel keeps them', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard('EIGHT_TYPES');
    expect(sourceMode('android_battery')).toBe('required');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Original Chronicle/ }));
    const confirmation = within(screen.getByRole('dialog', { name: 'Turn On Original Chronicle?' }));
    expect(confirmation.getByText(/Battery \(Android\)/)).toBeTruthy();
    expect(confirmation.queryByText(/In-App Sections/)).toBeNull();
    fireEvent.click(confirmation.getByRole('button', { name: 'Cancel' }));
    expect(sourceMode('android_battery')).toBe('required');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^Original Chronicle/ }).checked).toBe(false);

    fireEvent.click(screen.getByRole('checkbox', { name: /^Original Chronicle/ }));
    await clickAndSettle(
      within(screen.getByRole('dialog', { name: 'Turn On Original Chronicle?' })).getByRole('button', {
        name: 'Turn On',
      }),
    );
    expect(sourceMode('android_battery')).toBe('disabled');
    expect(sourceMode('android_usage_events_activity_class')).toBe('required');
  });

  test('lowering a Required type asks first; Cancel keeps it Required, Change lowers it', async () => {
    render(<StudyFormDialog mode="create" onSubmit={mock(() => Promise.resolve())} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard('EIGHT_TYPES');
    const optional = () =>
      document.querySelector<HTMLInputElement>(
        'input[name="source-mode-android_upload_diagnostics"][value="optional"]',
      ) as HTMLInputElement;
    fireEvent.click(optional());
    const confirmation = within(screen.getByRole('dialog', { name: 'Change Chronicle Diagnostics?' }));
    expect(confirmation.getByText(/Participants will be able to turn off Chronicle Diagnostics/)).toBeTruthy();
    fireEvent.click(confirmation.getByRole('button', { name: 'Cancel' }));
    expect(sourceMode('android_upload_diagnostics')).toBe('required');

    fireEvent.click(optional());
    await clickAndSettle(
      within(screen.getByRole('dialog', { name: 'Change Chronicle Diagnostics?' })).getByRole('button', {
        name: 'Change',
      }),
    );
    expect(sourceMode('android_upload_diagnostics')).toBe('optional');
    // Raising a type never asks.
    fireEvent.click(
      document.querySelector<HTMLInputElement>(
        'input[name="source-mode-android_upload_diagnostics"][value="required"]',
      ) as HTMLInputElement,
    );
    expect(screen.queryByRole('dialog', { name: 'Change Chronicle Diagnostics?' })).toBeNull();
    expect(sourceMode('android_upload_diagnostics')).toBe('required');
  });

  test('the participant limit and the silence form are saved with the study', async () => {
    const onSubmit = mock<(data: StudyFormData) => Promise<void>>(() => Promise.resolve());
    render(<StudyFormDialog mode="create" onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Create New Study' }));
    passCreationWizard();
    fireEvent.change(screen.getByLabelText(/^Study Name/), { target: { value: 'Pilot' } });
    fireEvent.change(screen.getByLabelText(/^Contact Email/), { target: { value: 'study@example.org' } });
    fillParticipantPolicy();
    fireEvent.change(screen.getByLabelText(/^Participant Limit/), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText(/^Silence Form After/), { target: { value: '48' } });
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Create Study' })));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      participantLimit: '25',
      silentAfterHours: '48',
      collectionPreset: 'EIGHT_TYPES',
      originalChronicle: false,
    });
  });
});
