import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render, screen, within } from '@testing-library/react';
import { OFFERED_ANDROID_SOURCES, OFFERED_IOS_SOURCES } from '@/lib/study-constants';
import type { DataCollectionSettingSummary } from '@/state/study-operations-api';

import { CollectionSourcesPanel } from './collection-sources-panel';

afterEach(cleanup);

const ANDROID_TOTAL = OFFERED_ANDROID_SOURCES.length;
const IOS_TOTAL = OFFERED_IOS_SOURCES.length;
const ANDROID_DEFAULT_ON = OFFERED_ANDROID_SOURCES.filter((source) => source.alwaysOn || source.defaultEnabled).length;
const IOS_DEFAULT_ON = OFFERED_IOS_SOURCES.filter((source) => source.defaultEnabled).length;

function section(platform: 'android' | 'ios') {
  const element = document.querySelector(`[data-collection-platform="${platform}"]`);
  if (!(element instanceof HTMLElement)) throw new Error(`no ${platform} section`);
  return within(element);
}

function setting(
  android: Record<string, unknown> = {},
  ios: Record<string, unknown> = {},
): DataCollectionSettingSummary {
  return { version: 3, android: { sources: android }, ios: { sources: ios } } as DataCollectionSettingSummary;
}

describe('CollectionSourcesPanel unknown states', () => {
  test('does not claim zero active sources while the settings request is open', () => {
    const { container } = render(<CollectionSourcesPanel isLoading setting={undefined} />);
    expect(container.textContent).not.toMatch(/\d+ of \d+ active/);
    expect(container.textContent).not.toContain('Not collected');
    expect(screen.getByText(/Loading the per-source collection settings/)).toBeTruthy();
  });

  test('does not claim zero active sources after the settings request fails', () => {
    const { container } = render(<CollectionSourcesPanel isError setting={undefined} />);
    expect(container.textContent).not.toMatch(/\d+ of \d+ active/);
    expect(screen.getByText(/which sources are on is unknown/)).toBeTruthy();
  });
});

describe('CollectionSourcesPanel per platform', () => {
  test('shows one summary per platform, each counting only its own sources at their defaults', () => {
    render(<CollectionSourcesPanel setting={setting()} />);
    expect(section('android').getByRole('heading', { name: 'Android' })).toBeTruthy();
    expect(section('ios').getByRole('heading', { name: 'iOS' })).toBeTruthy();
    expect(section('android').getByText(`${ANDROID_DEFAULT_ON} of ${ANDROID_TOTAL} active`)).toBeTruthy();
    expect(section('ios').getByText(`${IOS_DEFAULT_ON} of ${IOS_TOTAL} active`)).toBeTruthy();
  });

  test('lists each source only under its own platform', () => {
    const { container } = render(<CollectionSourcesPanel setting={setting()} />);
    const android = container.querySelector('[data-collection-platform="android"]');
    const ios = container.querySelector('[data-collection-platform="ios"]');
    const listed = (root: Element | null) =>
      [...(root?.querySelectorAll('[data-collection-source]') ?? [])].map((row) =>
        row.getAttribute('data-collection-source'),
      );
    expect(listed(android).sort()).toEqual(OFFERED_ANDROID_SOURCES.map((source) => source.value).sort());
    expect(listed(ios).sort()).toEqual(OFFERED_IOS_SOURCES.map((source) => source.value).sort());
    expect(section('ios').getAllByText('Pedometer')).toHaveLength(1);
  });

  test('reads an explicit opt-out and Required from the right section, without changing the setting', () => {
    const value = setting(
      { android_usage_events: { enabled: false } },
      { ios_screen_time: { enabled: true, required: true } },
    );
    render(<CollectionSourcesPanel setting={value} />);
    expect(section('android').getByText(`${ANDROID_DEFAULT_ON - 1} of ${ANDROID_TOTAL} active`)).toBeTruthy();
    expect(section('ios').getByText('1 required')).toBeTruthy();
    expect(section('android').queryByText(/required/)).toBeNull();
    expect(value.android?.sources).not.toHaveProperty('android_device_lifecycle');
  });

  test('an iOS entry in the Android section does not count for either platform', () => {
    render(<CollectionSourcesPanel setting={setting({ ios_sound_classification: { enabled: true } })} />);
    expect(section('ios').getByText(`${IOS_DEFAULT_ON} of ${IOS_TOTAL} active`)).toBeTruthy();
  });

  test('names the builds that collect a source and its iOS settings', () => {
    render(
      <CollectionSourcesPanel
        setting={setting(
          {},
          {
            ios_screen_state: { enabled: true, keepRunningWithLocation: true },
            ios_user_identification: { enabled: true, userIdentificationPolicy: { thresholdMinutes: 45 } },
          },
        )}
      />,
    );
    const screenState = document.querySelector('[data-collection-source="ios_screen_state"]');
    expect(screenState?.textContent).toContain('iPhone research build (TestFlight) only');
    expect(screenState?.textContent).toContain('positions discarded');
    expect(document.querySelector('[data-collection-source="ios_user_identification"]')?.textContent).toContain(
      'after 45 min of use',
    );
  });

  test('summarizes the exact enabled Health Connect scope in participant-facing labels', () => {
    render(
      <CollectionSourcesPanel
        setting={setting({
          android_health_connect: { enabled: true, healthConnectRecordTypes: ['steps', 'heart_rate', 'future_metric'] },
        })}
      />,
    );
    expect(section('android').getByText('Health Connect scope (3)')).toBeTruthy();
    expect(section('android').getByText('Steps')).toBeTruthy();
    expect(section('android').getByText('Heart rate')).toBeTruthy();
    expect(section('android').getByText('Future Metric')).toBeTruthy();
    expect(section('ios').queryByText(/Health Connect/)).toBeNull();
  });

  test('flags an enabled Health Connect source with an empty scope instead of implying health data is collected', () => {
    render(
      <CollectionSourcesPanel
        setting={setting({ android_health_connect: { enabled: true, healthConnectRecordTypes: [] } })}
      />,
    );
    expect(screen.getByText(/No Health Connect record types are selected/)).toBeTruthy();
  });
});
