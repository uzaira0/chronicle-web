import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';

import { CollectionSourcesPanel } from './collection-sources-panel';

// Bun's test runner has no auto-cleanup, so each render would otherwise stack another
// copy of the card in the same document.
afterEach(cleanup);

function renderCard(androidSettings: Record<string, unknown> | undefined) {
  return render(
    <CollectionSourcesPanel
      setting={{
        android: { sources: { android_sensor_accelerometer: { enabled: true, sensorPolicy: androidSettings ?? {} } } },
      }}
    />,
  );
}

describe('SourceSamplingSummary cadence', () => {
  test.each(['step_counter', 'light', 'proximity', 'significant_motion', 'tilt_detector', 'screen_orientation'])(
    'shows %s as recorded on change even if a sampling policy is stored',
    (sensor) => {
      const source = `android_sensor_${sensor}`;
      const { container } = render(
        <CollectionSourcesPanel
          setting={{
            android: {
              sources: {
                [source]: {
                  enabled: true,
                  sensorPolicy: { samplingRateHz: 17, dutyCycleActiveSeconds: 13, dutyCyclePeriodSeconds: 47 },
                },
              },
            },
          }}
        />,
      );
      const row = container.querySelector(`[data-collection-source="${source}"]`);
      expect(row?.textContent).toContain('Recorded when it changes');
      expect(row?.textContent).not.toMatch(/17 Hz|13s|47s/);
    },
  );

  test('says the cadence is unconfigured rather than inventing one', () => {
    const { container } = renderCard({});
    expect(screen.getByText('Sampling cadence not configured')).toBeTruthy();
    // An invented default (5 Hz, 30s active / 270s idle) would read as real config.
    expect(container.textContent).not.toContain('Hz');
  });

  test('reports a zero sampling rate as zero instead of falling through to a default', () => {
    const { container } = renderCard({ samplingRateHz: 0 });
    expect(screen.getByText('0 Hz')).toBeTruthy();
    expect(container.textContent).not.toContain('5 Hz');
  });

  test('never renders a negative idle window when the active window exceeds the period', () => {
    const { container } = renderCard({
      dutyCycleActiveSeconds: 600,
      dutyCyclePeriodSeconds: 300,
      samplingRateHz: 10,
    });
    expect(container.textContent).not.toContain('-300');
    expect(screen.getByText('600s')).toBeTruthy();
    expect(screen.getByText('300s')).toBeTruthy();
  });

  test('renders the rate alone when only the rate is configured', () => {
    renderCard({ samplingRateHz: 40 });
    const rate = screen.getByText('40 Hz');
    expect(rate).toBeTruthy();
    expect(rate.closest('p')?.textContent).toBe('40 Hz');
  });
});

describe('SourceSamplingSummary per platform', () => {
  test('shows the Android sensors and the iOS pedometer and microphone under their own platform', () => {
    const { container } = render(
      <CollectionSourcesPanel
        setting={{
          android: { sources: { android_sensor_light: { enabled: true, sensorPolicy: { samplingRateHz: 2 } } } },
          ios: {
            sources: {
              ios_pedometer: { enabled: true, pedometerPolicy: { binSeconds: 900 } },
              ios_sound_classification: {
                enabled: true,
                soundClassificationPolicy: { windowSeconds: 5, periodSeconds: 300 },
              },
            },
          },
        }}
      />,
    );
    const android = container.querySelector('[data-collection-platform="android"]');
    const ios = container.querySelector('[data-collection-platform="ios"]');
    expect(android?.querySelector('[data-collection-source="android_sensor_light"]')?.textContent).toContain(
      'Recorded when it changes',
    );
    expect(android?.querySelector('[data-collection-source^="ios_"]')).toBeNull();
    expect(ios?.querySelector('[data-collection-source="ios_pedometer"]')?.textContent).toContain(
      'Steps in 900 s bins',
    );
    expect(ios?.querySelector('[data-collection-source="ios_sound_classification"]')?.textContent).toContain(
      'Listens 5 s every 300 s',
    );
    expect(ios?.querySelector('[data-collection-source^="android_"]')).toBeNull();
  });

  test('an iOS source left unset is shown off, with no invented settings', () => {
    const { container } = render(<CollectionSourcesPanel setting={{ ios: { sources: {} } }} />);
    const pedometer = container.querySelector('[data-collection-source="ios_pedometer"]');
    expect(pedometer?.textContent).not.toContain('bins');
  });
});

// CSS text-transform would print the platform as "IOS"; the heading carries the name as written.
test('names each platform as written, never through a CSS case transform', () => {
  renderCard(undefined);
  for (const name of ['Android', 'iOS']) {
    const heading = screen.getByRole('heading', { name });
    expect(heading.className).not.toMatch(/(^|\s)(uppercase|capitalize|first-letter:)/);
  }
});
