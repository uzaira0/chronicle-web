import { describe, expect, it } from 'bun:test';
import {
  ACTIVE_ANDROID_COLLECTION_SOURCES,
  ACTIVE_IOS_COLLECTION_SOURCES,
  STUDY_FEATURES,
} from '@/generated/chronicle-contracts';
import { OFFERED_ANDROID_SOURCES, OFFERED_IOS_SOURCES } from '@/lib/study-constants';
import type { StudyFormData } from '@/lib/study-form-model';
import { sourceDraftsWith } from '@/test/source-drafts';

import {
  buildDataCollectionSetting,
  buildStudyLimits,
  buildStudyPayload,
  daysToStudyDuration,
  healthConnectScopeMissing,
  invalidStudyLimitFields,
  sourceDraftsFromSetting,
  studyDurationToDays,
  toggleHealthConnectRecordType,
} from './study-form-helpers';

// Minimal form factory for testing
function makeForm(overrides: Partial<StudyFormData> = {}): StudyFormData {
  return {
    contact: ' admin@example.com ',
    dataRetentionDays: '',
    description: ' A study description ',
    features: [] as string[],
    group: ' neuro ',
    sources: sourceDraftsWith(),
    studyDurationDays: '',
    title: ' My Study ',
    version: ' 1.0 ',
    ...overrides,
  };
}

describe('studyDurationToDays()', () => {
  it('converts years, months, and days to total days', () => {
    expect(studyDurationToDays({ years: 1, months: 2, days: 15 })).toBe(365 + 60 + 15);
  });

  it('returns 0 for all-zero duration', () => {
    expect(studyDurationToDays({ years: 0, months: 0, days: 0 })).toBe(0);
  });

  it('handles only years', () => {
    expect(studyDurationToDays({ years: 2, months: 0, days: 0 })).toBe(730);
  });

  it('handles only months', () => {
    expect(studyDurationToDays({ years: 0, months: 6, days: 0 })).toBe(180);
  });

  it('handles only days', () => {
    expect(studyDurationToDays({ years: 0, months: 0, days: 10 })).toBe(10);
  });
});

describe('daysToStudyDuration()', () => {
  it.each([0, 1, 29, 30, 360, 364, 365, 366, 440, 3650])('preserves %d exact days', (days) => {
    expect(daysToStudyDuration(days)).toEqual({ years: 0, months: 0, days });
  });
});

describe('buildStudyPayload()', () => {
  it.each(['', '0', '-1', '1.5', '15junk', 'NaN'])('rejects invalid enabled collection numbers: %s', (invalid) => {
    for (const sources of [
      sourceDraftsWith({ android: { android_device_settings: { mode: 'optional', intervalSeconds: invalid } } }),
      sourceDraftsWith({
        android: {
          android_sensor_accelerometer: {
            mode: 'optional',
            sensorPolicy: { rateHz: invalid, dutyActive: '30', dutyPeriod: '300' },
          },
        },
      }),
      sourceDraftsWith({
        android: {
          android_accessibility_interaction: {
            mode: 'optional',
            interaction: {
              gridRows: invalid,
              gridCols: '3',
              captureClicks: true,
              captureScrolls: true,
              captureElementPosition: true,
            },
          },
        },
      }),
      sourceDraftsWith({ ios: { ios_pedometer: { mode: 'optional', pedometerBinSeconds: invalid } } }),
      sourceDraftsWith({
        ios: { ios_user_identification: { mode: 'optional', userIdentificationThresholdMinutes: invalid } },
      }),
    ])
      expect(() =>
        buildDataCollectionSetting(makeForm({ features: ['CHRONICLE_DATA_COLLECTION'], sources })),
      ).toThrow();
  });

  it('trims all string fields', () => {
    const payload = buildStudyPayload(makeForm());
    expect(payload.title).toBe('My Study');
    expect(payload.contact).toBe('admin@example.com');
    expect(payload.description).toBe('A study description');
    expect(payload.group).toBe('neuro');
    expect(payload.version).toBe('1.0');
  });

  it('creates modules map from features array', () => {
    const payload = buildStudyPayload(makeForm({ features: ['CHRONICLE_SURVEYS', 'TIME_USE_DIARY'] }));
    expect(payload.modules).toEqual({ CHRONICLE_SURVEYS: {}, TIME_USE_DIARY: {} });
  });

  it('creates empty modules map when no features', () => {
    const payload = buildStudyPayload(makeForm());
    expect(payload.modules).toEqual({});
  });
});

describe('buildDataCollectionSetting()', () => {
  const on = (sources = sourceDraftsWith()) => makeForm({ features: ['CHRONICLE_DATA_COLLECTION'], sources });

  it('writes CollectionSettings version 3 with an android and an ios section', () => {
    const result = buildDataCollectionSetting(on());
    expect(result['@class']).toBe('com.openlattice.chronicle.collection.CollectionSettings');
    expect(result.version).toBe(3);
    expect(Object.keys(result).sort()).toEqual(['@class', 'android', 'ios', 'version']);
  });

  it('writes every active source of each platform in its own section, with explicit enabled and required', () => {
    const result = buildDataCollectionSetting(on());
    expect(Object.keys(result.android.sources).sort()).toEqual([...ACTIVE_ANDROID_COLLECTION_SOURCES].sort());
    expect(Object.keys(result.ios.sources).sort()).toEqual([...ACTIVE_IOS_COLLECTION_SOURCES].sort());
    for (const entry of [...Object.values(result.android.sources), ...Object.values(result.ios.sources)]) {
      expect(typeof entry.enabled).toBe('boolean');
      expect(typeof entry.required).toBe('boolean');
    }
  });

  it('writes each source only the options its contract names', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: {
            android_sensor_light: { mode: 'optional' },
            android_accessibility_interaction: { mode: 'optional' },
            android_health_connect: { mode: 'optional', healthConnectRecordTypes: ['steps'] },
          },
          ios: { ios_pedometer: { mode: 'optional' }, ios_sound_classification: { mode: 'optional' } },
        }),
      ),
    );
    const sections = { android: OFFERED_ANDROID_SOURCES, ios: OFFERED_IOS_SOURCES } as const;
    for (const platform of ['android', 'ios'] as const) {
      for (const source of sections[platform]) {
        const entry = result[platform].sources[source.value] ?? {};
        const extra = Object.keys(entry).filter((key) => key !== 'enabled' && key !== 'required');
        const allowed = new Set<string>(source.options);
        for (const key of extra) expect(allowed.has(key)).toBe(true);
      }
    }
  });

  it.each(['disabled', 'optional', 'required'] as const)(
    'writes %s diagnostics without making the questionnaire reminders required',
    (mode) => {
      const sources = sourceDraftsWith({
        android: { android_upload_diagnostics: { mode }, android_questionnaire: { mode: 'required' } },
      });
      const result = buildDataCollectionSetting(on(sources));
      expect(result.android.sources.android_upload_diagnostics).toMatchObject({
        enabled: mode !== 'disabled',
        required: mode === 'required',
      });
      expect(result.android.sources.android_questionnaire).toMatchObject({ enabled: true, required: false });
    },
  );

  it('honors Required on a consent-gated source of either platform', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: { android_usage_events: { mode: 'required' } },
          ios: { ios_screen_time: { mode: 'required' } },
        }),
      ),
    );
    expect(result.android.sources.android_usage_events).toMatchObject({ enabled: true, required: true });
    expect(result.ios.sources.ios_screen_time).toMatchObject({ enabled: true, required: true });
  });

  it('applies the contract defaults with the default drafts', () => {
    const result = buildDataCollectionSetting(on());
    expect(result.android.sources.android_battery?.enabled).toBe(true);
    expect(result.android.sources.android_usage_events?.enabled).toBe(true);
    expect(result.android.sources.android_sensor_accelerometer?.enabled).toBe(false);
    expect(result.android.sources.android_user_identification?.enabled).toBe(false);
    expect(result.ios.sources.ios_screen_time?.enabled).toBe(true);
    expect(result.ios.sources.ios_sound_classification?.enabled).toBe(false);
    for (const entry of Object.values(result.ios.sources)) expect(entry.required).toBe(false);
  });

  it('preserves source choices when CHRONICLE_DATA_COLLECTION is not a feature', () => {
    const form = makeForm({
      features: [],
      sources: sourceDraftsWith({
        android: { android_battery: { mode: 'required' } },
        ios: { ios_pedometer: { mode: 'optional' } },
      }),
    });
    const off = buildDataCollectionSetting(form);
    expect(off).toEqual(buildDataCollectionSetting({ ...form, features: ['CHRONICLE_DATA_COLLECTION'] }));
    expect(off.android.sources.android_battery).toMatchObject({ enabled: true, required: true });
    expect(off.ios.sources.ios_pedometer).toMatchObject({ enabled: true });
  });

  it('writes no disable disposition: disabling a source flushes what the phone already holds', () => {
    const result = buildDataCollectionSetting(
      on(sourceDraftsWith({ android: { android_battery: { mode: 'disabled' } } })),
    );
    expect(result.android.sources.android_battery).not.toHaveProperty('disableDisposition');
  });

  it('keeps a zero active duty cycle and ignores incomplete disabled source fields', () => {
    const result = buildDataCollectionSetting(
      makeForm({
        sources: sourceDraftsWith({
          android: {
            android_sensor_accelerometer: {
              mode: 'optional',
              sensorPolicy: { rateHz: '5', dutyActive: '0', dutyPeriod: '300' },
            },
            android_device_settings: { mode: 'disabled', intervalSeconds: '' },
            android_accessibility_interaction: { mode: 'disabled', interaction: { gridRows: '', gridCols: '' } },
          },
        }),
      }),
    );
    expect(result.android.sources.android_sensor_accelerometer?.sensorPolicy).toMatchObject({
      dutyCycleActiveSeconds: 0,
    });
    expect(result.android.sources.android_device_settings).not.toHaveProperty('collectionCadence');
    expect(result.android.sources.android_accessibility_interaction).not.toHaveProperty('interactionPolicy');
  });

  it('rejects an active duty cycle longer than its period', () => {
    expect(() =>
      buildDataCollectionSetting(
        makeForm({
          sources: sourceDraftsWith({
            android: {
              android_sensor_accelerometer: {
                mode: 'optional',
                sensorPolicy: { dutyActive: '301', dutyPeriod: '300' },
              },
            },
          }),
        }),
      ),
    ).toThrow(/cannot exceed/);
  });

  it('attaches a plain sensorPolicy naming its one sensor to an enabled sensor source', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: {
            android_sensor_accelerometer: {
              sensorPolicy: { rateHz: '10', dutyActive: '20', dutyPeriod: '200' },
              mode: 'optional',
            },
          },
        }),
      ),
    );
    expect(result.android.sources.android_sensor_accelerometer).toEqual({
      enabled: true,
      required: false,
      sensorPolicy: {
        sensors: ['accelerometer'],
        samplingRateHz: 10,
        dutyCycleActiveSeconds: 20,
        dutyCyclePeriodSeconds: 200,
      },
    });
  });

  it('defaults a sensor source sensorPolicy to 5 Hz / 30 s / 300 s and omits it when the source is off', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: { android_sensor_light: { mode: 'optional' }, android_sensor_gyroscope: { mode: 'disabled' } },
        }),
      ),
    );
    expect(result.android.sources.android_sensor_light?.sensorPolicy).toMatchObject({
      samplingRateHz: 5,
      dutyCycleActiveSeconds: 30,
      dutyCyclePeriodSeconds: 300,
    });
    expect(result.android.sources.android_sensor_gyroscope?.sensorPolicy).toBeUndefined();
  });

  it('writes a plain collectionCadence for an interval-gated source, kept while it is off', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: {
            android_connectivity: { intervalSeconds: '1800', mode: 'optional' },
            android_device_settings: { mode: 'optional' },
            android_app_network_usage: { mode: 'disabled' },
          },
        }),
      ),
    );
    expect(result.android.sources.android_connectivity?.collectionCadence).toEqual({ intervalSeconds: 1800 });
    expect(result.android.sources.android_device_settings?.collectionCadence).toEqual({ intervalSeconds: 900 });
    expect(result.android.sources.android_app_network_usage?.collectionCadence).toEqual({ intervalSeconds: 900 });
    expect(result.android.sources.android_usage_events).not.toHaveProperty('collectionCadence');
  });

  it('writes the interaction policy capturing element bounds by default, and its switches', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: {
            android_accessibility_interaction: { mode: 'optional', interaction: { captureElementPosition: false } },
          },
        }),
      ),
    );
    expect(result.android.sources.android_accessibility_interaction?.interactionPolicy).toEqual({
      gridRows: 4,
      gridCols: 3,
      captureClicks: true,
      captureScrolls: true,
      captureElementPosition: false,
    });
  });

  it('persists only the exact selected Health Connect record types, and an empty list when off', () => {
    const selected = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: {
            android_health_connect: {
              healthConnectRecordTypes: ['steps', 'heart_rate', 'future_metric'],
              mode: 'optional',
            },
          },
        }),
      ),
    );
    expect(selected.android.sources.android_health_connect?.healthConnectRecordTypes).toEqual([
      'steps',
      'heart_rate',
      'future_metric',
    ]);
    const off = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          android: { android_health_connect: { healthConnectRecordTypes: ['steps'], mode: 'disabled' } },
        }),
      ),
    );
    expect(off.android.sources.android_health_connect?.healthConnectRecordTypes).toEqual([]);
  });

  it('rejects an enabled Health Connect source with an empty record scope', () => {
    expect(() =>
      buildDataCollectionSetting(
        on(
          sourceDraftsWith({ android: { android_health_connect: { healthConnectRecordTypes: [], mode: 'optional' } } }),
        ),
      ),
    ).toThrow('Select at least one Health Connect record type');
  });

  it('writes the iOS options: pedometer bins, sound windows, the identification threshold and keep running', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          ios: {
            ios_pedometer: { mode: 'optional', pedometerBinSeconds: '600' },
            ios_sound_classification: {
              mode: 'optional',
              soundClassification: { windowSeconds: '5', periodSeconds: '120' },
            },
            ios_user_identification: { mode: 'optional', userIdentificationThresholdMinutes: '30' },
            ios_screen_state: { mode: 'optional', keepRunningWithLocation: false },
          },
        }),
      ),
    );
    expect(result.ios.sources.ios_pedometer).toEqual({
      enabled: true,
      required: false,
      pedometerPolicy: { binSeconds: 600 },
    });
    expect(result.ios.sources.ios_sound_classification?.soundClassificationPolicy).toEqual({
      windowSeconds: 5,
      periodSeconds: 120,
    });
    expect(result.ios.sources.ios_user_identification?.userIdentificationPolicy).toEqual({ thresholdMinutes: 30 });
    expect(result.ios.sources.ios_screen_state).toEqual({
      enabled: true,
      required: false,
      keepRunningWithLocation: false,
    });
  });

  it('accepts a sound window as long as its period, the longest window its bounds allow', () => {
    const result = buildDataCollectionSetting(
      on(
        sourceDraftsWith({
          ios: {
            ios_sound_classification: {
              mode: 'optional',
              soundClassification: { windowSeconds: '60', periodSeconds: '60' },
            },
          },
        }),
      ),
    );
    expect(result.ios.sources.ios_sound_classification?.soundClassificationPolicy).toEqual({
      windowSeconds: 60,
      periodSeconds: 60,
    });
  });
});

describe('buildStudyLimits()', () => {
  it('sends an empty body (an open-ended study) when all limits are empty', () => {
    expect(buildStudyLimits(makeForm())).toEqual({});
  });

  it('refuses partial or exponent numbers instead of reading a prefix of them', () => {
    const form = makeForm({ studyDurationDays: '12abc', dataRetentionDays: '1e3' });
    expect(invalidStudyLimitFields(form)).toEqual(['studyDurationDays', 'dataRetentionDays']);
    expect(buildStudyLimits(form)).toEqual({});
  });

  it('omits limits that are not whole days (the form refuses them before saving)', () => {
    expect(
      buildStudyLimits(
        makeForm({
          studyDurationDays: 'abc',
          dataRetentionDays: '0',
        }),
      ),
    ).toEqual({});
  });

  it('includes studyDuration as a duration object', () => {
    const result = buildStudyLimits(makeForm({ studyDurationDays: '400' }));
    expect(result).toEqual({ studyDuration: { years: 0, months: 0, days: 400 } });
  });

  it('includes dataRetentionDuration as a duration object', () => {
    const result = buildStudyLimits(makeForm({ dataRetentionDays: '90' }));
    expect(result).toEqual({ dataRetentionDuration: { years: 0, months: 0, days: 90 } });
  });

  it('includes all limits when all are set', () => {
    const result = buildStudyLimits(
      makeForm({
        studyDurationDays: '365',
        dataRetentionDays: '30',
      }),
    );
    expect(result).toEqual({
      studyDuration: { years: 0, months: 0, days: 365 },
      dataRetentionDuration: { years: 0, months: 0, days: 30 },
    });
  });
});

// === EXPANDED EXHAUSTIVE TESTS ===

describe('studyDurationToDays() — exhaustive parameterized', () => {
  const cases: [string, { days: number; months: number; years: number }, number][] = [
    ['1y 0m 0d', { years: 1, months: 0, days: 0 }, 365],
    ['0y 1m 0d', { years: 0, months: 1, days: 0 }, 30],
    ['0y 0m 1d', { years: 0, months: 0, days: 1 }, 1],
    ['2y 6m 15d', { years: 2, months: 6, days: 15 }, 925],
    ['0y 12m 0d', { years: 0, months: 12, days: 0 }, 360],
    ['10y 0m 0d', { years: 10, months: 0, days: 0 }, 3650],
    ['0y 0m 29d', { years: 0, months: 0, days: 29 }, 29],
    ['0y 0m 30d', { years: 0, months: 0, days: 30 }, 30],
    ['0y 0m 31d', { years: 0, months: 0, days: 31 }, 31],
    ['1y 1m 1d', { years: 1, months: 1, days: 1 }, 396],
    ['3y 0m 0d', { years: 3, months: 0, days: 0 }, 1095],
    ['0y 6m 0d', { years: 0, months: 6, days: 0 }, 180],
    ['0y 3m 0d', { years: 0, months: 3, days: 0 }, 90],
    ['5y 11m 29d', { years: 5, months: 11, days: 29 }, 2184],
    ['0y 0m 0d', { years: 0, months: 0, days: 0 }, 0],
    ['1y 11m 29d', { years: 1, months: 11, days: 29 }, 724],
    ['0y 2m 0d', { years: 0, months: 2, days: 0 }, 60],
    ['0y 0m 15d', { years: 0, months: 0, days: 15 }, 15],
    ['100y 0m 0d', { years: 100, months: 0, days: 0 }, 36500],
    ['0y 24m 0d', { years: 0, months: 24, days: 0 }, 720],
  ];

  it.each(cases)('%s => %d days', (_label, input, expected) => {
    expect(studyDurationToDays(input)).toBe(expected);
  });
});

describe('round-trip studyDurationToDays <=> daysToStudyDuration', () => {
  const canonicalDays = [
    0, 1, 15, 29, 30, 60, 90, 180, 365, 395, 400, 440, 500, 730, 1000, 1095, 1460, 1825, 2190, 3650,
  ];

  it.each(canonicalDays)('round-trip for %d days', (totalDays) => {
    const duration = daysToStudyDuration(totalDays);
    const backToDays = studyDurationToDays(duration);
    expect(backToDays).toBe(totalDays);
  });
});

describe('buildStudyPayload() — additional variations', () => {
  it('trims whitespace-only title to empty string', () => {
    const payload = buildStudyPayload(makeForm({ title: '   ' }));
    expect(payload.title).toBe('');
  });

  it('handles empty strings for all fields', () => {
    const payload = buildStudyPayload(
      makeForm({
        title: '',
        contact: '',
        description: '',
        group: '',
        version: '',
      }),
    );
    expect(payload.title).toBe('');
    expect(payload.contact).toBe('');
  });

  it('handles single feature', () => {
    const payload = buildStudyPayload(makeForm({ features: ['CHRONICLE_SURVEYS'] }));
    expect(payload.modules).toEqual({ CHRONICLE_SURVEYS: {} });
  });

  it('handles every current feature', () => {
    const features = [...STUDY_FEATURES];
    const payload = buildStudyPayload(makeForm({ features }));
    expect(Object.keys(payload.modules)).toHaveLength(features.length);
    for (const f of features) {
      expect(payload.modules[f]).toEqual({});
    }
  });

  it('preserves special characters in description', () => {
    const payload = buildStudyPayload(makeForm({ description: ' <b>HTML</b> & "quotes" ' }));
    expect(payload.description).toBe('<b>HTML</b> & "quotes"');
  });

  it('preserves unicode in title', () => {
    const payload = buildStudyPayload(makeForm({ title: ' Estudio Clinico ' }));
    expect(payload.title).toBe('Estudio Clinico');
  });

  it('trims tabs and newlines', () => {
    const payload = buildStudyPayload(makeForm({ title: '\tMy Study\n' }));
    expect(payload.title).toBe('My Study');
  });

  it('creates modules from duplicate features (last wins in object)', () => {
    const payload = buildStudyPayload(makeForm({ features: ['CHRONICLE_SURVEYS', 'CHRONICLE_SURVEYS'] }));
    expect(Object.keys(payload.modules)).toHaveLength(1);
    expect(payload.modules.CHRONICLE_SURVEYS).toEqual({});
  });

  it('contact with multiple spaces collapses correctly via trim', () => {
    const payload = buildStudyPayload(makeForm({ contact: '  user@example.com  ' }));
    expect(payload.contact).toBe('user@example.com');
  });

  it('version with leading/trailing whitespace is trimmed', () => {
    const payload = buildStudyPayload(makeForm({ version: '  2.0.0-beta  ' }));
    expect(payload.version).toBe('2.0.0-beta');
  });
});

describe('buildStudyLimits() — additional variations', () => {
  it.each(['', '60'])('recomputes data expiry when study duration changes to %s', (duration) => {
    const form = makeForm({
      studyDurationDays: duration,
      dataRetentionDays: '24',
      loadedLimits: {
        studyDurationDays: '12',
        dataRetentionDays: '24',
        studyEnds: '2026-11-03T00:00:00Z',
        studyDataExpires: '2026-11-27T00:00:00Z',
      },
    });
    expect(buildStudyLimits(form).studyDataExpires).toBeUndefined();
  });
  it('handles studyDurationDays: "1"', () => {
    const result = buildStudyLimits(makeForm({ studyDurationDays: '1' }));
    expect(result).toEqual({ studyDuration: { years: 0, months: 0, days: 1 } });
  });

  it('handles dataRetentionDays: "1"', () => {
    const result = buildStudyLimits(makeForm({ dataRetentionDays: '1' }));
    expect(result).toEqual({ dataRetentionDuration: { years: 0, months: 0, days: 1 } });
  });

  it('handles studyDurationDays: "3650" (10 years)', () => {
    const result = buildStudyLimits(makeForm({ studyDurationDays: '3650' }));
    expect(result).toEqual({ studyDuration: { years: 0, months: 0, days: 3650 } });
  });

  it('omits a negative studyDurationDays', () => {
    const result = buildStudyLimits(makeForm({ studyDurationDays: '-30' }));
    expect(result).toEqual({});
  });

  it('omits a negative dataRetentionDays', () => {
    const result = buildStudyLimits(makeForm({ dataRetentionDays: '-90' }));
    expect(result).toEqual({});
  });

  it('handles mixed: only studyDurationDays valid', () => {
    const result = buildStudyLimits(
      makeForm({
        studyDurationDays: '60',
        dataRetentionDays: 'abc',
      }),
    );
    expect(result).toEqual({ studyDuration: { years: 0, months: 0, days: 60 } });
  });

  it('handles mixed: only dataRetentionDays valid', () => {
    const result = buildStudyLimits(
      makeForm({
        studyDurationDays: '0',
        dataRetentionDays: '365',
      }),
    );
    expect(result).toEqual({ dataRetentionDuration: { years: 0, months: 0, days: 365 } });
  });

  it('handles studyDurationDays: "366" (1 year + 1 day)', () => {
    const result = buildStudyLimits(makeForm({ studyDurationDays: '366' }));
    expect(result).toEqual({ studyDuration: { years: 0, months: 0, days: 366 } });
  });

  it('handles studyDurationDays: "730" (2 years)', () => {
    const result = buildStudyLimits(makeForm({ studyDurationDays: '730' }));
    expect(result).toEqual({ studyDuration: { years: 0, months: 0, days: 730 } });
  });
});

// Each section's `sources` is written whole, so a dashboard rebuilding it from its own source list would reset any
// source a newer server introduced.
describe('buildDataCollectionSetting() — sources this build does not offer', () => {
  it('carries an unknown source of a platform through untouched in that platform section', () => {
    const result = buildDataCollectionSetting(
      makeForm({
        features: ['CHRONICLE_DATA_COLLECTION'],
        loadedSources: {
          android: { android_future_source: { enabled: true, required: true } },
          ios: { ios_future_source: { enabled: false } },
        },
      }),
    );
    expect(result.android.sources.android_future_source).toEqual({ enabled: true, required: true });
    expect(result.ios.sources.ios_future_source).toEqual({ enabled: false });
  });

  it('never writes a foreign-platform id into a section', () => {
    const result = buildDataCollectionSetting(
      makeForm({
        features: ['CHRONICLE_DATA_COLLECTION'],
        loadedSources: {
          android: { ios_screen_time: { enabled: true }, ios_future_source: { enabled: true }, usage_events: {} },
          ios: { android_usage_events: { enabled: true }, android_future_source: { enabled: true } },
        },
      }),
    );
    expect(Object.keys(result.android.sources).every((id) => id.startsWith('android_'))).toBe(true);
    expect(Object.keys(result.ios.sources).every((id) => id.startsWith('ios_'))).toBe(true);
  });

  it('lets the form win for a source it does offer', () => {
    const result = buildDataCollectionSetting(
      makeForm({
        features: ['CHRONICLE_DATA_COLLECTION'],
        loadedSources: { android: { android_usage_events: { enabled: false, stale: true } } },
        sources: sourceDraftsWith({ android: { android_usage_events: { mode: 'optional' } } }),
      }),
    );
    expect(result.android.sources.android_usage_events).toEqual({ enabled: true, required: false });
  });

  it('ignores non-object loaded entries', () => {
    const result = buildDataCollectionSetting(
      makeForm({ features: ['CHRONICLE_DATA_COLLECTION'], loadedSources: { android: { android_junk: 'nope' } } }),
    );
    expect(result.android.sources.android_junk).toBeUndefined();
  });
});

describe('sourceDraftsFromSetting()', () => {
  it('reads each section into its own platform, ignoring ids of the other platform', () => {
    const drafts = sourceDraftsFromSetting({
      android: { sources: { android_battery: { enabled: false }, ios_battery: { enabled: true } } },
      ios: { sources: { ios_battery: { enabled: true, required: true }, android_battery: { enabled: true } } },
    });
    expect(Object.keys(drafts.android).sort()).toEqual(OFFERED_ANDROID_SOURCES.map((source) => source.value).sort());
    expect(Object.keys(drafts.ios).sort()).toEqual(OFFERED_IOS_SOURCES.map((source) => source.value).sort());
    expect(drafts.android.android_battery.mode).toBe('disabled');
    expect(drafts.ios.ios_battery.mode).toBe('required');
  });

  it('reads Required only where the source can be required', () => {
    const drafts = sourceDraftsFromSetting({
      android: { sources: { android_questionnaire: { enabled: true, required: true } } },
    });
    expect(drafts.android.android_questionnaire.mode).toBe('optional');
  });

  it('round-trips both sections through the write path', () => {
    const sources = sourceDraftsWith({
      android: {
        android_usage_events: { mode: 'required' },
        android_sensor_light: { mode: 'optional', sensorPolicy: { rateHz: '12', dutyActive: '15', dutyPeriod: '120' } },
        android_connectivity: { mode: 'optional', intervalSeconds: '1200' },
        android_health_connect: { mode: 'optional', healthConnectRecordTypes: ['steps', 'sleep'] },
      },
      ios: {
        ios_screen_time: { mode: 'required' },
        ios_pedometer: { mode: 'optional', pedometerBinSeconds: '300' },
        ios_sound_classification: {
          mode: 'optional',
          soundClassification: { windowSeconds: '3', periodSeconds: '600' },
        },
        ios_user_identification: { mode: 'optional', userIdentificationThresholdMinutes: '45' },
        ios_screen_state: { mode: 'optional', keepRunningWithLocation: false },
      },
    });
    const written = buildDataCollectionSetting(makeForm({ features: ['CHRONICLE_DATA_COLLECTION'], sources }));
    expect(sourceDraftsFromSetting(written)).toEqual(sources);
  });
});

it.each([
  [['sleep', 'steps', 'future_metric'], 'heart_rate', ['steps', 'heart_rate', 'sleep', 'future_metric']],
  [['sleep', 'steps', 'future_metric'], 'steps', ['sleep', 'future_metric']],
  [['steps', 'future_metric'], 'future_metric', ['steps']],
  [['steps', 'steps'], 'heart_rate', ['steps', 'heart_rate']],
] as [string[], string, string[]][])('toggles Health Connect scope %j with %s', (current, recordType, expected) => {
  const original = [...current];
  expect(toggleHealthConnectRecordType(current, recordType)).toEqual(expected);
  expect(current).toEqual(original);
});

it.each([
  ['optional', [], true],
  ['required', undefined, true],
  ['disabled', [], false],
  ['optional', ['future_metric'], false],
] as const)('checks Health Connect scope for %s with %j', (mode, selected, expected) => {
  const draft = sourceDraftsWith({
    android: { android_health_connect: { mode, ...(selected ? { healthConnectRecordTypes: [...selected] } : {}) } },
  }).android.android_health_connect;
  if (!selected) delete draft.healthConnectRecordTypes;
  expect(healthConnectScopeMissing(draft)).toBe(expected);
});
