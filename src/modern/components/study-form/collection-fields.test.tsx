import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { AppUsageFrequency } from '@/generated/chronicle-contracts';
import {
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
} from '@/lib/study-constants';
import { buildDataCollectionSetting, sourceDraftsFromSetting } from '@/lib/study-form-helpers';
import type { SourceDrafts, StudyFormData } from '@/lib/study-form-model';
import { clickAndSettle } from '@/test/creation-wizard';
import { sourceDraftsWith } from '@/test/source-drafts';
import { StudyCollectionFields } from './collection-fields';

afterEach(cleanup);

const SECTIONS = { android: OFFERED_ANDROID_SOURCES, ios: OFFERED_IOS_SOURCES } as const;

/** The form as the dialog holds it: the change callback writes the draft into its own platform section. */
function Harness({ initial, onState }: { initial: SourceDrafts; onState?: (sources: SourceDrafts) => void }) {
  const [sources, setSources] = useState(initial);
  const [appUsageFrequency, setAppUsageFrequency] = useState<AppUsageFrequency>('DAILY');
  const [iosAppUsageSurvey, setIosAppUsageSurvey] = useState(false);
  return (
    <StudyCollectionFields
      appUsageFrequency={appUsageFrequency}
      iosAppUsageSurvey={iosAppUsageSurvey}
      onIosAppUsageSurveyChange={setIosAppUsageSurvey}
      onAppUsageFrequencyChange={setAppUsageFrequency}
      originalChronicle={false}
      collectionPreset="EIGHT_TYPES"
      modeLocked={false}
      onOriginalChronicleChange={() => undefined}
      lostToOriginalChronicle={[]}
      sources={sources}
      onChange={(change) =>
        setSources((current) => {
          const next =
            change.platform === 'android'
              ? { ...current, android: { ...current.android, [change.source]: change.draft } }
              : { ...current, ios: { ...current.ios, [change.source]: change.draft } };
          onState?.(next);
          return next;
        })
      }
    />
  );
}

function section(container: HTMLElement, platform: CollectionPlatform): HTMLElement {
  const element = container.querySelector<HTMLElement>(`section[data-collection-platform="${platform}"]`);
  if (!element) throw new Error(`no ${platform} section`);
  return element;
}

function row(container: HTMLElement, source: CollectionSourceDescriptor): HTMLElement {
  const element = section(container, source.platform).querySelector<HTMLElement>(
    `[data-collection-source="${source.value}"]`,
  );
  if (!element) throw new Error(`no row for ${source.value}`);
  return element;
}

describe('StudyCollectionFields', () => {
  test('iPhone opt-in needs Screen Time and has no effect on the Android source', () => {
    const initial = sourceDraftsWith({ ios: { ios_screen_time: { mode: 'disabled' } } });
    const { container } = render(<Harness initial={initial} />);
    const android = section(container, 'android');
    const selected = android.querySelector('input[name="source-mode-android_user_identification"]:checked');
    expect(screen.queryByLabelText('App Usage Survey on iPhone')).toBeNull();
    const screenTime = container.querySelector<HTMLInputElement>(
      'input[name="source-mode-ios_screen_time"][value="optional"]',
    );
    if (!screenTime) throw new Error('no optional Screen Time mode');
    fireEvent.click(screenTime);
    const optIn = within(section(container, 'ios')).getByLabelText<HTMLInputElement>('App Usage Survey on iPhone');
    expect(optIn.checked).toBe(false);
    fireEvent.click(optIn);
    expect(optIn.checked).toBe(true);
    expect(android.querySelector('input[name="source-mode-android_user_identification"]:checked')).toBe(selected);
    expect(screen.getAllByLabelText('App Usage Survey Frequency')).toHaveLength(1);
  });
  test('renders one separately headed section per platform', () => {
    const { container } = render(<Harness initial={sourceDraftsFromSetting()} />);
    const sections = [...container.querySelectorAll('section[data-collection-platform]')];
    expect(sections.map((element) => element.getAttribute('data-collection-platform'))).toEqual(['android', 'ios']);
    expect(within(section(container, 'android')).getByRole('heading', { level: 3 }).textContent).toBe(
      'Android Sources',
    );
    expect(within(section(container, 'ios')).getByRole('heading', { level: 3 }).textContent).toBe('iOS Sources');
  });

  test('offers each source only in the section of its own platform', () => {
    const { container } = render(<Harness initial={sourceDraftsFromSetting()} />);
    for (const platform of ['android', 'ios'] as const) {
      const rows = [...section(container, platform).querySelectorAll('[data-collection-source]')];
      expect(rows.map((element) => element.getAttribute('data-collection-source')).sort()).toEqual(
        SECTIONS[platform].map((source) => source.value).sort(),
      );
      for (const element of rows) expect(element.getAttribute('data-platform')).toBe(platform);
    }
  });

  test('offers Required only where the source can be required', () => {
    const { container } = render(<Harness initial={sourceDraftsFromSetting()} />);
    for (const source of [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES]) {
      const radios = [...row(container, source).querySelectorAll<HTMLInputElement>('input[type="radio"]')].map(
        (radio) => radio.value,
      );
      expect(radios).toEqual(source.requiredAllowed ? ['required', 'optional', 'disabled'] : ['optional', 'disabled']);
    }
  });

  test('every row says what it records, what it reads, the permission and the builds that collect it', () => {
    const { container } = render(<Harness initial={sourceDraftsFromSetting()} />);
    const pedometer = row(
      container,
      OFFERED_IOS_SOURCES.find((source) => source.value === 'ios_pedometer') as CollectionSourceDescriptor,
    );
    expect(pedometer.textContent).toContain('Steps, distance, floors climbed and pace');
    expect(pedometer.textContent).toContain(
      'Some devices lack the hardware or service this needs. If required, it prevents enrollment on those devices; if optional, collection continues without it.',
    );
    expect(pedometer.querySelector('[data-source-fact="feature"]')?.textContent).toContain(
      'Apple Core Motion pedometer',
    );
    expect(pedometer.querySelector('[data-source-fact="permission"]')?.textContent).toContain('Motion & Fitness');
    expect(pedometer.querySelector('[data-source-fact="builds"]')?.textContent).toContain(
      'iPhone research build (TestFlight) only',
    );
    const usage = row(container, OFFERED_ANDROID_SOURCES[0] as CollectionSourceDescriptor);
    expect(usage.querySelector('[data-source-fact="builds"]')?.textContent).toContain(
      'Google Play app, Amazon app, and Android research build',
    );
  });

  test('renders the options of each enabled source, and saying positions are never stored for keep running', () => {
    const initial = sourceDraftsWith({
      android: {
        android_sensor_light: { mode: 'optional' },
        android_sensor_accelerometer: { mode: 'optional' },
        android_battery: { mode: 'optional' },
        android_health_connect: { mode: 'optional', healthConnectRecordTypes: ['steps'] },
        android_accessibility_interaction: { mode: 'optional' },
      },
      ios: {
        ios_pedometer: { mode: 'optional' },
        ios_sound_classification: { mode: 'optional' },
        ios_user_identification: { mode: 'optional' },
        ios_screen_state: { mode: 'optional' },
      },
    });
    const { container } = render(<Harness initial={initial} />);
    const input = (name: string) => container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    expect(input('collection-android_sensor_accelerometer-rateHz')?.value).toBe('5');
    const light = row(
      container,
      OFFERED_ANDROID_SOURCES.find((source) => source.value === 'android_sensor_light') as CollectionSourceDescriptor,
    );
    expect(light.textContent).toContain('Recorded when it changes');
    expect(
      light.querySelector('input[name$="-rateHz"], input[name$="-dutyActive"], input[name$="-dutyPeriod"]'),
    ).toBeNull();
    expect(input('collection-android_battery-intervalSeconds')?.value).toBe('900');
    expect(input('collection-ios_pedometer-binSeconds')).toBeTruthy();
    expect(input('collection-ios_sound_classification-windowSeconds')).toBeTruthy();
    expect(input('collection-ios_sound_classification-periodSeconds')).toBeTruthy();
    expect(input('collection-ios_user_identification-thresholdMinutes')).toBeTruthy();
    const screenState = row(
      container,
      OFFERED_IOS_SOURCES.find((source) => source.value === 'ios_screen_state') as CollectionSourceDescriptor,
    );
    const keepRunning = within(screenState).getByRole('checkbox', { name: 'Keep Running with Location' });
    expect((keepRunning as HTMLInputElement).checked).toBe(true);
    expect(screenState.textContent).toContain('none is stored or uploaded');
    // An option never appears on a source of the other platform.
    expect(section(container, 'ios').querySelector('input[name$="-intervalSeconds"]')).toBeNull();
    expect(section(container, 'android').querySelector('input[name$="-binSeconds"]')).toBeNull();
  });

  test('a choice in either section round-trips through the write path into that section only', async () => {
    let latest: SourceDrafts = sourceDraftsFromSetting();
    const { container } = render(<Harness initial={latest} onState={(sources) => (latest = sources)} />);
    const choose = (id: string, mode: string) => {
      const radio = container.querySelector<HTMLInputElement>(`input[name="source-mode-${id}"][value="${mode}"]`);
      if (!radio) throw new Error(`no ${mode} for ${id}`);
      fireEvent.click(radio);
    };
    choose('android_usage_events', 'required');
    choose('ios_screen_time', 'required');
    choose('ios_sound_classification', 'optional');
    choose('android_battery', 'disabled');
    // Turning a type off asks first.
    expect(latest.android.android_battery.mode).toBe('optional');
    await clickAndSettle(
      within(screen.getByRole('dialog', { name: 'Change Battery?' })).getByRole('button', { name: 'Change' }),
    );
    expect(latest.android.android_battery.mode).toBe('disabled');
    expect(latest.android.android_usage_events.mode).toBe('required');
    expect(latest.ios.ios_screen_time.mode).toBe('required');
    expect(latest.ios.ios_sound_classification.mode).toBe('optional');
    const written = buildDataCollectionSetting({
      features: ['CHRONICLE_DATA_COLLECTION'],
      sources: latest,
    } as unknown as StudyFormData);
    expect(written.android.sources.android_usage_events).toMatchObject({ enabled: true, required: true });
    expect(written.android.sources.android_battery).toMatchObject({ enabled: false });
    expect(written.ios.sources.ios_screen_time).toMatchObject({ enabled: true, required: true });
    expect(written.ios.sources.ios_sound_classification).toMatchObject({ enabled: true, required: false });
    expect(Object.keys(written.android.sources).some((id) => id.startsWith('ios_'))).toBe(false);
    expect(Object.keys(written.ios.sources).some((id) => id.startsWith('android_'))).toBe(false);
    expect(sourceDraftsFromSetting(written)).toEqual(latest);
  });
});
