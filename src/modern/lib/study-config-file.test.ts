import { describe, expect, it } from 'bun:test';
import { ENROLLMENT_LOCKED_SETTING_FIELDS } from '@/generated/chronicle-contracts';
import type { SourceMode, StudyFormData } from '@/lib/study-form-model';
import { sourceDraftsWith } from '@/test/source-drafts';

import { EMPTY_PARTICIPANT_POLICY_FORM } from './participant-policy';
import {
  applyStudyConfig,
  ignoredStudyConfigEntries,
  keepsCurrentParticipantPolicy,
  parseStudyConfig,
  STUDY_CONFIG_FORMAT,
  STUDY_CONFIG_VERSION,
  serializeStudyConfig,
  studyConfigFileName,
  toPortableStudyConfig,
} from './study-config-file';
import {
  DEFAULT_COLLECTION_INTERVAL_SECONDS,
  DEFAULT_IOS_PEDOMETER_BIN_SECONDS,
  DEFAULT_SENSOR_RATE_HZ,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
} from './study-constants';

// Every field the study form dialog edits, all set to non-default values so a dropped or
// defaulted field cannot pass as a round trip. Typed `Required` on purpose: a new
// StudyFormData field breaks this fixture until it is either carried by the file format or
// listed as deliberately excluded.
function fullForm(): Required<StudyFormData> {
  const sources = sourceDraftsWith({
    android: {
      android_health_connect: { healthConnectRecordTypes: ['steps', 'heart_rate', 'sleep'] },
      android_accessibility_interaction: {
        interaction: {
          gridRows: '6',
          gridCols: '5',
          captureClicks: false,
          captureScrolls: true,
          captureElementPosition: false,
        },
      },
    },
    ios: {
      ios_pedometer: { pedometerBinSeconds: '1800' },
      ios_sound_classification: { soundClassification: { windowSeconds: '9', periodSeconds: '600' } },
      ios_user_identification: { userIdentificationThresholdMinutes: '25' },
      ios_screen_state: { keepRunningWithLocation: false },
    },
  });
  const mode = (requiredAllowed: boolean, i: number) =>
    i % 2 === 0 ? (requiredAllowed && i % 3 === 0 ? 'required' : 'optional') : 'disabled';
  OFFERED_ANDROID_SOURCES.forEach((source, i) => {
    const draft = sources.android[source.value];
    draft.mode = mode(source.requiredAllowed, i);
    if (draft.intervalSeconds !== undefined) draft.intervalSeconds = String(1000 + i);
    if (draft.sensorPolicy)
      draft.sensorPolicy = { rateHz: String(1 + i), dutyActive: String(10 + i), dutyPeriod: String(100 + i) };
  });
  OFFERED_IOS_SOURCES.forEach((source, i) => {
    sources.ios[source.value].mode = mode(source.requiredAllowed, i + 1);
  });
  return {
    appUsageFrequency: 'HOURLY',
    loadedAppUsageFrequency: 'DAILY',
    iosAppUsageSurvey: true,
    loadedIosAppUsageSurvey: false,
    collectionPreset: 'ORIGINAL_CHRONICLE',
    originalChronicle: true,
    loadedCollectionMode: { preset: 'EIGHT_TYPES', originalChronicle: false },
    silentAfterHours: '48',
    loadedSilentAfterHours: '24',
    participantLimit: '250',
    contact: 'lead@example.org',
    dataRetentionDays: '400',
    description: 'Portable config fixture',
    features: ['CHRONICLE_DATA_COLLECTION', 'CHRONICLE_SURVEYS', 'TIME_USE_DIARY'],
    group: 'cohort-b',
    loadedLimits: { dataRetentionDays: '90', studyDurationDays: '365', participantLimit: '100' },
    loadedSources: { android: { android_some_future_source: { enabled: true } } },
    loadedParticipantPolicy: { version: 'server-copy' },
    loadedSettingLocks: [],
    loadedWithdrawalMode: 'ERASE',
    loadedTimeZone: 'UTC',
    loadedTimeUseDiary: { timeZone: 'UTC', maxEntries: 12 },
    sources,
    withdrawalMode: 'KEEP_PRIOR_DATA',
    timeZone: 'America/Santiago',
    participantPolicy: {
      ...EMPTY_PARTICIPANT_POLICY_FORM,
      responsibleInstitution: 'Example Institute',
      serverOperator: 'Example Operator',
      researchContact: 'team@example.org',
      purpose: 'Purpose',
      expectedDuration: 'Twelve weeks',
      procedures: 'Procedures',
      foreseeableRisks: 'Risks',
      expectedBenefits: 'Benefits',
      dataUseAndSharing: 'Sharing',
      retentionAndDeletion: 'Retention',
      privacyPolicyUrl: 'https://research.example.org/privacy',
      withdrawalUrl: 'https://research.example.org/withdraw',
      consentDocumentUrl: 'https://research.example.org/consent.pdf',
      version: 'consent-2',
      effectiveAt: '2026-08-17T09:30:00-05:00',
    },
    studyDurationDays: '180',
    title: 'Portable study',
    version: '3.1',
  };
}

const ENVELOPE = { format: STUDY_CONFIG_FORMAT, version: STUDY_CONFIG_VERSION, exportedAt: '2026-09-17T00:00:00Z' };

const MINIMAL_STUDY = {
  sources: {},
  contact: 'a@b.org',
  dataRetentionDays: '',
  description: '',
  features: ['CHRONICLE_DATA_COLLECTION'],
  group: '',
  studyDurationDays: '',
  title: 'Minimal',
  version: '',
};

describe('study configuration file', () => {
  it('round-trips every form field the modal edits, minus the loaded* carry-through', () => {
    const form = fullForm();
    const text = serializeStudyConfig(form, new Date('2026-09-17T12:00:00Z'));
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.format).toBe(STUDY_CONFIG_FORMAT);
    expect(parsed.version).toBe(STUDY_CONFIG_VERSION);
    expect(parsed.exportedAt).toBe('2026-09-17T12:00:00.000Z');
    expect(parsed.study).not.toHaveProperty('loadedLimits');
    expect(parsed.study).not.toHaveProperty('loadedIosAppUsageSurvey');
    expect(parsed.study).not.toHaveProperty('loadedSources');
    expect(parsed.study).not.toHaveProperty('loadedParticipantPolicy');
    expect(parsed.study).not.toHaveProperty('loadedWithdrawalMode');
    expect(parsed.study).not.toHaveProperty('loadedTimeZone');
    expect(parsed.study).not.toHaveProperty('loadedTimeUseDiary');
    expect(parsed.study).not.toHaveProperty('loadedCollectionMode');
    expect(parsed.study).not.toHaveProperty('loadedSilentAfterHours');
    expect(parsed.study).toMatchObject({
      collectionPreset: 'ORIGINAL_CHRONICLE',
      originalChronicle: true,
      silentAfterHours: '48',
      participantLimit: '250',
    });
    expect((parsed.study as Record<string, unknown>).sources).toEqual(toPortableStudyConfig(form).sources);

    expect(parseStudyConfig(text)).toEqual(toPortableStudyConfig(form));
  });

  it('rejects a text value for the iPhone survey opt-in and preserves the choice on a legacy import', () => {
    const legacy = parseStudyConfig(JSON.stringify({ ...ENVELOPE, study: MINIMAL_STUDY }));
    expect(applyStudyConfig(fullForm(), legacy).iosAppUsageSurvey).toBe(true);
    const invalid = { ...ENVELOPE, study: { ...MINIMAL_STUDY, iosAppUsageSurvey: 'false' } };
    expect(() => parseStudyConfig(JSON.stringify(invalid))).toThrow(/iosAppUsageSurvey/);
  });

  it('requires the per-platform sources map', () => {
    const { sources: _sources, ...study } = MINIMAL_STUDY;
    expect(() => parseStudyConfig(JSON.stringify({ ...ENVELOPE, study }))).toThrow(/sources/);
  });

  it('refuses a version 1 file, whose one modules map has no platform', () => {
    const legacy = {
      ...ENVELOPE,
      version: 1,
      study: { ...MINIMAL_STUDY, modules: { usage_events: { mode: 'optional' } } },
    };
    expect(() => parseStudyConfig(JSON.stringify(legacy))).toThrow(/version 1 is not supported/);
  });

  it('parses back exactly the field set it exports, so no form field is silently dropped', () => {
    const form = fullForm();
    const exported = Object.keys(toPortableStudyConfig(form)).sort();
    const imported = Object.keys(parseStudyConfig(serializeStudyConfig(form))).sort();
    expect(imported).toEqual(exported);
  });

  it("applying an import keeps the edited study's loaded* fields and replaces everything else", () => {
    const imported = parseStudyConfig(serializeStudyConfig(fullForm()));
    const current: StudyFormData = {
      ...fullForm(),
      title: 'Current title',
      loadedLimits: { dataRetentionDays: '', studyDurationDays: '' },
      loadedSources: { ios: { ios_current_source: {} } },
      loadedParticipantPolicy: undefined,
    };
    const applied = applyStudyConfig(current, imported);
    expect(applied.loadedLimits).toEqual({ dataRetentionDays: '', studyDurationDays: '' });
    expect(applied.title).toBe('Portable study');
    expect(applied.loadedSources).toEqual({ ios: { ios_current_source: {} } });
    expect(applied.loadedParticipantPolicy).toBeUndefined();
    expect(applied.loadedWithdrawalMode).toBe(current.loadedWithdrawalMode);
    expect(applied.loadedTimeZone).toBe(current.loadedTimeZone);
    expect(applied.loadedTimeUseDiary).toEqual(current.loadedTimeUseDiary);
    expect(toPortableStudyConfig(applied)).toEqual(toPortableStudyConfig(fullForm()));
  });

  it('fills each platform map from the contract defaults, so the form shows what will be saved', () => {
    const partial = {
      ...ENVELOPE,
      study: {
        ...MINIMAL_STUDY,
        sources: {
          android: {
            android_health_connect: { mode: 'required', healthConnectRecordTypes: ['steps'] },
            android_device_settings: { mode: 'optional', intervalSeconds: '3600' },
            android_sensor_accelerometer: {
              mode: 'optional',
              sensorPolicy: { rateHz: '50', dutyActive: '60', dutyPeriod: '3600' },
            },
          },
          ios: { ios_pedometer: { mode: 'required', pedometerBinSeconds: '120' } },
        },
      },
    };
    const parsed = parseStudyConfig(JSON.stringify(partial));
    // The file's own sources keep its modes and numbers; every other source reads as on or off by its default.
    const named: Record<string, SourceMode> = {
      android_health_connect: 'required',
      android_device_settings: 'optional',
      android_sensor_accelerometer: 'optional',
    };
    const intervals: Record<string, string> = { android_device_settings: '3600' };
    const rates: Record<string, string> = { android_sensor_accelerometer: '50' };
    const cadenced = (source: (typeof OFFERED_ANDROID_SOURCES)[number]) =>
      (source.options as readonly string[]).includes('collectionCadence');
    const observed = OFFERED_ANDROID_SOURCES.map((source) => {
      const draft = parsed.sources.android[source.value];
      return {
        id: source.value,
        mode: Object.hasOwn(named, source.value) ? draft.mode : draft.mode !== 'disabled',
        interval: cadenced(source) ? draft.intervalSeconds : undefined,
        rate: source.sensorType ? draft.sensorPolicy?.rateHz : undefined,
      };
    });
    const expected = OFFERED_ANDROID_SOURCES.map((source) => ({
      id: source.value,
      mode: named[source.value] ?? source.defaultEnabled,
      interval: cadenced(source) ? (intervals[source.value] ?? DEFAULT_COLLECTION_INTERVAL_SECONDS) : undefined,
      rate: source.sensorType ? (rates[source.value] ?? DEFAULT_SENSOR_RATE_HZ) : undefined,
    }));
    expect(observed).toEqual(expected);
    expect(parsed.sources.ios.ios_pedometer).toEqual({ mode: 'required', pedometerBinSeconds: '120' });
    expect(parsed.sources.ios.ios_screen_time.mode).toBe('optional');
    expect(sourceDraftsWith().ios.ios_pedometer.pedometerBinSeconds).toBe(DEFAULT_IOS_PEDOMETER_BIN_SECONDS);
  });

  it('never loads an id into the other platform section, and names it as ignored', () => {
    const crossed = {
      ...ENVELOPE,
      study: {
        ...MINIMAL_STUDY,
        sources: {
          android: { ios_screen_time: { mode: 'required' }, android_future_source: { mode: 'optional' } },
          ios: { android_usage_events: { mode: 'required' }, ios_healthkit: { mode: 'optional' } },
          watch: {},
        },
      },
    };
    const parsed = parseStudyConfig(JSON.stringify(crossed));
    expect(Object.keys(parsed.sources.android).every((id) => id.startsWith('android_'))).toBe(true);
    expect(Object.keys(parsed.sources.ios).every((id) => id.startsWith('ios_'))).toBe(true);
    expect(parsed.sources.ios.ios_screen_time.mode).toBe('optional');
    expect(ignoredStudyConfigEntries(JSON.stringify(crossed)).sort()).toEqual(
      [
        'sources.watch',
        'sources.android.ios_screen_time',
        'sources.android.android_future_source',
        'sources.ios.android_usage_events',
        'sources.ios.ios_healthkit',
      ].sort(),
    );
  });

  it.each([
    [
      'Required on a source that cannot be required',
      { android: { android_questionnaire: { mode: 'required' } } },
      'sources.android.android_questionnaire',
    ],

    [
      'an option the source does not take',
      { ios: { ios_screen_time: { mode: 'optional', pedometerBinSeconds: '60' } } },
      'sources.ios.ios_screen_time',
    ],
    [
      'an Android option on an iOS source',
      { ios: { ios_pedometer: { mode: 'optional', intervalSeconds: '900' } } },
      'sources.ios.ios_pedometer',
    ],
    [
      'a Health Connect record type outside the ontology',
      { android: { android_health_connect: { mode: 'optional', healthConnectRecordTypes: ['future_metric'] } } },
      'sources.android.android_health_connect',
    ],
  ])('rejects %s', (_label, sources, field) => {
    const text = JSON.stringify({ ...ENVELOPE, study: { ...MINIMAL_STUDY, sources } });
    expect(() => parseStudyConfig(text)).toThrow(`“${field}” has the wrong type`);
  });

  it('drops features the dialog does not offer and names ignored fields', () => {
    const unsupported = {
      ...ENVELOPE,
      study: {
        ...MINIMAL_STUDY,
        features: ['CHRONICLE_DATA_COLLECTION', 'CHRONICLE', 'BOGUS'],
        moduleDispositions: { sensor_accelerometer: 'discard_and_stop' },
      },
    };
    const parsed = parseStudyConfig(JSON.stringify(unsupported));
    expect(parsed.features).toEqual(['CHRONICLE_DATA_COLLECTION']);
    expect(ignoredStudyConfigEntries(JSON.stringify(unsupported)).sort()).toEqual(
      ['CHRONICLE', 'BOGUS', 'moduleDispositions'].sort(),
    );
    expect(ignoredStudyConfigEntries(JSON.stringify({ ...ENVELOPE, study: MINIMAL_STUDY }))).toEqual([]);
  });

  it('keeps target features the dialog does not offer', () => {
    const imported = parseStudyConfig(JSON.stringify({ ...ENVELOPE, study: MINIMAL_STUDY }));
    const current: StudyFormData = {
      ...fullForm(),
      features: ['CHRONICLE_DATA_COLLECTION', 'CHRONICLE'],
      loadedParticipantPolicy: undefined,
    };
    const applied = applyStudyConfig(current, imported);
    expect(applied.features).toEqual(['CHRONICLE_DATA_COLLECTION', 'CHRONICLE']);
  });

  it("keeps the edited study's participant policy, which enrollment may have locked", () => {
    const imported = parseStudyConfig(serializeStudyConfig(fullForm()));
    const editing: StudyFormData = {
      ...fullForm(),
      participantPolicy: { ...EMPTY_PARTICIPANT_POLICY_FORM, version: 'target-policy' },
      loadedParticipantPolicy: { version: 'target-policy' },
      loadedSettingLocks: ['ParticipantPolicy'],
    };
    expect(keepsCurrentParticipantPolicy(editing)).toBe(true);
    expect(applyStudyConfig(editing, imported).participantPolicy?.version).toBe('target-policy');

    const creating: StudyFormData = { ...fullForm(), loadedParticipantPolicy: undefined };
    expect(keepsCurrentParticipantPolicy(creating)).toBe(false);
    expect(applyStudyConfig(creating, imported).participantPolicy?.version).toBe('consent-2');
  });

  it('accepts a minimal file and fills the optional fields with an empty policy', () => {
    const parsed = parseStudyConfig(JSON.stringify({ ...ENVELOPE, study: MINIMAL_STUDY }));
    expect(parsed.title).toBe('Minimal');
    expect(parsed.participantPolicy).toEqual(EMPTY_PARTICIPANT_POLICY_FORM);
    expect(parsed.sources.android.android_usage_events.mode).toBe('optional');
    expect(parsed.sources.ios.ios_screen_time.mode).toBe('optional');
  });

  it.each([
    ['not JSON', '{nope', /not valid JSON/],
    ['wrong format', JSON.stringify({ ...ENVELOPE, format: 'something-else', study: {} }), /not a Chronicle study/],
    ['newer version', JSON.stringify({ ...ENVELOPE, version: 99, study: {} }), /version 99 is not supported/],
    ['missing version', JSON.stringify({ format: STUDY_CONFIG_FORMAT, study: {} }), /“version” has the wrong type/],
    [
      'non-scalar version',
      JSON.stringify({ ...ENVELOPE, version: { major: 1 }, study: {} }),
      /“version” has the wrong type/,
    ],
    ['missing study', JSON.stringify({ ...ENVELOPE }), /“study” has the wrong type/],
    [
      'wrong field type',
      JSON.stringify({ ...ENVELOPE, study: { ...fullForm(), title: 7 } }),
      /“title” has the wrong type/,
    ],
    [
      'wrong source draft type',
      JSON.stringify({
        ...ENVELOPE,
        study: { ...fullForm(), sources: { android: { android_usage_events: { mode: 'yes' } } } },
      }),
      /“sources.android.android_usage_events” has the wrong type/,
    ],
    [
      'a platform section that is not a map',
      JSON.stringify({ ...ENVELOPE, study: { ...fullForm(), sources: { ios: [] } } }),
      /“sources.ios” has the wrong type/,
    ],
    [
      'array element type',
      JSON.stringify({ ...ENVELOPE, study: { ...fullForm(), features: ['A', 1] } }),
      /“features” has the wrong type/,
    ],
    [
      'policy not an object',
      JSON.stringify({ ...ENVELOPE, study: { ...fullForm(), participantPolicy: 'x' } }),
      /“participantPolicy” has the wrong type/,
    ],
  ])('rejects %s', (_label, text, message) => {
    expect(() => parseStudyConfig(text)).toThrow(message);
  });

  it('rejects a file over the size cap before parsing it', () => {
    expect(() => parseStudyConfig('x'.repeat(1_000_001))).toThrow(/too large/);
  });

  it('names the download after the title and export day, in any script', () => {
    const day = new Date('2026-09-17T23:59:00Z');
    expect(studyConfigFileName('  Sleep / Quality: Study!  ', day)).toBe('sleep-quality-study-config-2026-09-17.json');
    expect(studyConfigFileName('', day)).toBe('study-config-2026-09-17.json');
    expect(studyConfigFileName('Estudio de sueño — niños', day)).toBe('estudio-de-sueno-ninos-config-2026-09-17.json');
    expect(studyConfigFileName('睡眠研究', day)).toBe('睡眠研究-config-2026-09-17.json');
  });
});

it('imports an unlocked withdrawal policy even when the study already has a saved participant policy', () => {
  const current = fullForm();
  const imported = toPortableStudyConfig({ ...current, withdrawalMode: 'ERASE' });
  expect(applyStudyConfig(current, imported).withdrawalMode).toBe(imported.withdrawalMode);
});

it('preserves every generated enrollment-locked setting on import', () => {
  const current = {
    ...fullForm(),
    loadedSettingLocks: Object.keys(ENROLLMENT_LOCKED_SETTING_FIELDS) as StudyFormData['loadedSettingLocks'],
  };
  const imported = toPortableStudyConfig({
    ...current,
    withdrawalMode: 'ERASE',
    iosAppUsageSurvey: false,
    participantPolicy: EMPTY_PARTICIPANT_POLICY_FORM,
  });
  const applied = applyStudyConfig(current, imported);
  expect(applied.iosAppUsageSurvey).toBe(true);
  for (const field of Object.values(ENROLLMENT_LOCKED_SETTING_FIELDS)) expect(applied[field]).toEqual(current[field]);
});

it('a source draft naming a disable disposition is refused: only the current draft fields load', () => {
  const file = JSON.parse(serializeStudyConfig(fullForm())) as {
    study: { sources: { android: { android_battery: Record<string, unknown> } } };
  };
  file.study.sources.android.android_battery.disposition = 'discard_and_stop';
  expect(() => parseStudyConfig(JSON.stringify(file))).toThrow(/sources.android.android_battery/);
});
