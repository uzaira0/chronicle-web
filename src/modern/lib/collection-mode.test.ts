import { describe, expect, it } from 'bun:test';
import { ANDROID_COLLECTION_SOURCE, IOS_COLLECTION_SOURCE } from '@/generated/chronicle-contracts';
import { OFFERED_ANDROID_SOURCES, OFFERED_IOS_SOURCES, STUDY_SETTING_CLASSES } from '@/lib/study-constants';
import type { StudyFormData } from '@/lib/study-form-model';
import { settingWrites } from '@/lib/study-save';
import { sourceDraftsWith } from '@/test/source-drafts';

import {
  applyCollectionPreset,
  buildCollectionModeSetting,
  buildSilenceFormSetting,
  buildStudyLimits,
  invalidStudyLimitFields,
  lowersSourceMode,
  setOriginalChronicle,
  silenceFormInvalid,
  sourcesLostToOriginalChronicle,
} from './study-form-helpers';

function makeForm(overrides: Partial<StudyFormData> = {}): StudyFormData {
  return {
    contact: 'lead@example.org',
    dataRetentionDays: '',
    description: '',
    features: [],
    group: '',
    sources: sourceDraftsWith(),
    studyDurationDays: '',
    title: 'Study',
    version: '',
    ...overrides,
  };
}

const modes = (form: StudyFormData) => ({
  ...Object.fromEntries(OFFERED_ANDROID_SOURCES.map((s) => [s.value, form.sources.android[s.value].mode])),
  ...Object.fromEntries(OFFERED_IOS_SOURCES.map((s) => [s.value, form.sources.ios[s.value].mode])),
});

const EIGHT_ANDROID = [
  ANDROID_COLLECTION_SOURCE.USAGE_EVENTS,
  ANDROID_COLLECTION_SOURCE.USAGE_EVENTS_ACTIVITY_CLASS,
  ANDROID_COLLECTION_SOURCE.DEVICE_LIFECYCLE,
  ANDROID_COLLECTION_SOURCE.USER_IDENTIFICATION,
  ANDROID_COLLECTION_SOURCE.UPLOAD_DIAGNOSTICS,
  ANDROID_COLLECTION_SOURCE.BATTERY,
  ANDROID_COLLECTION_SOURCE.CONNECTIVITY,
  ANDROID_COLLECTION_SOURCE.DEVICE_SETTINGS,
];

describe('applyCollectionPreset()', () => {
  it('8 Data Types turns on the eight Android types, every one Required, and nothing else', () => {
    const form = applyCollectionPreset(makeForm(), 'EIGHT_TYPES');
    const android = modes(form);
    for (const source of OFFERED_ANDROID_SOURCES)
      expect([source.value, android[source.value]]).toEqual([
        source.value,
        (EIGHT_ANDROID as string[]).includes(source.value) ? 'required' : 'disabled',
      ]);
    expect(form.collectionPreset).toBe('EIGHT_TYPES');
    expect(form.originalChronicle).toBe(false);
    expect(form.features).toContain('CHRONICLE_DATA_COLLECTION');
  });

  it('Original Chronicle turns on App Usage and Shared Device Use only, and sets the switch', () => {
    const form = applyCollectionPreset(makeForm(), 'ORIGINAL_CHRONICLE');
    const on: string[][] = Object.entries(modes(form)).filter(([, mode]) => mode !== 'disabled');
    expect(on.sort()).toEqual(
      [
        [ANDROID_COLLECTION_SOURCE.USAGE_EVENTS, 'required'],
        [ANDROID_COLLECTION_SOURCE.USER_IDENTIFICATION, 'required'],
        [IOS_COLLECTION_SOURCE.SCREEN_TIME, 'required'],
        [IOS_COLLECTION_SOURCE.USER_IDENTIFICATION, 'optional'],
      ].sort(),
    );
    expect(form.originalChronicle).toBe(true);
  });

  it('starts an iPhone type only the research build collects as Optional, so App Store iPhones can enroll', () => {
    const form = applyCollectionPreset(makeForm(), 'EIGHT_TYPES');
    for (const source of OFFERED_IOS_SOURCES) {
      const expected = !source.presets.includes('EIGHT_TYPES')
        ? 'disabled'
        : source.publicBuild
          ? 'required'
          : 'optional';
      expect([source.value, form.sources.ios[source.value].mode]).toEqual([source.value, expected]);
    }
    expect(form.sources.ios[IOS_COLLECTION_SOURCE.SCREEN_TIME].mode).toBe('required');
    expect(form.sources.ios[IOS_COLLECTION_SOURCE.CHRONICLE_DIAGNOSTICS].mode).toBe('required');
    expect(form.sources.ios[IOS_COLLECTION_SOURCE.SCREEN_STATE].mode).toBe('optional');
  });

  it('turns questionnaire reminders on as Optional only for a study with questionnaires', () => {
    const plain = applyCollectionPreset(makeForm(), 'EIGHT_TYPES');
    expect(plain.sources.android[ANDROID_COLLECTION_SOURCE.QUESTIONNAIRE].mode).toBe('disabled');
    const diary = applyCollectionPreset(makeForm({ features: ['TIME_USE_DIARY'] }), 'EIGHT_TYPES');
    expect(diary.sources.android[ANDROID_COLLECTION_SOURCE.QUESTIONNAIRE].mode).toBe('optional');
    expect(diary.features).toEqual(['CHRONICLE_DATA_COLLECTION', 'TIME_USE_DIARY']);
  });

  it('keeps each source option while it changes the mode', () => {
    const form = makeForm({
      sources: sourceDraftsWith({ android: { android_battery: { intervalSeconds: '900' } } }),
    });
    expect(applyCollectionPreset(form, 'EIGHT_TYPES').sources.android.android_battery).toMatchObject({
      mode: 'required',
      intervalSeconds: '900',
    });
  });
});

describe('the Original Chronicle switch', () => {
  it('turning it on turns off every type Chronicle added, and keeps In-App Sections and reminders', () => {
    const eight = applyCollectionPreset(makeForm({ features: ['CHRONICLE_SURVEYS'] }), 'EIGHT_TYPES');
    const lost = sourcesLostToOriginalChronicle(eight).map((source) => source.value);
    expect(lost).not.toContain(ANDROID_COLLECTION_SOURCE.USAGE_EVENTS);
    expect(lost).not.toContain(ANDROID_COLLECTION_SOURCE.USAGE_EVENTS_ACTIVITY_CLASS);
    expect(lost).not.toContain(ANDROID_COLLECTION_SOURCE.QUESTIONNAIRE);
    expect(lost).toContain(ANDROID_COLLECTION_SOURCE.BATTERY);
    expect(lost).toContain(IOS_COLLECTION_SOURCE.CHRONICLE_DIAGNOSTICS);

    const switched = setOriginalChronicle(eight, true);
    expect(switched.originalChronicle).toBe(true);
    const after = modes(switched);
    for (const id of lost) expect([id, after[id]]).toEqual([id, 'disabled']);
    expect(after[ANDROID_COLLECTION_SOURCE.USAGE_EVENTS_ACTIVITY_CLASS]).toBe('required');
    expect(after[ANDROID_COLLECTION_SOURCE.QUESTIONNAIRE]).toBe('optional');
    expect(sourcesLostToOriginalChronicle(switched)).toEqual([]);
  });

  it('turning it off changes no source', () => {
    const original = applyCollectionPreset(makeForm(), 'ORIGINAL_CHRONICLE');
    const off = setOriginalChronicle(original, false);
    expect(off.originalChronicle).toBe(false);
    expect(off.sources).toBe(original.sources);
  });
});

describe('lowersSourceMode()', () => {
  it('asks only when a change lowers a type', () => {
    expect(lowersSourceMode('required', 'optional')).toBe(true);
    expect(lowersSourceMode('required', 'disabled')).toBe(true);
    expect(lowersSourceMode('optional', 'disabled')).toBe(true);
    expect(lowersSourceMode('disabled', 'required')).toBe(false);
    expect(lowersSourceMode('optional', 'required')).toBe(false);
    expect(lowersSourceMode('optional', 'optional')).toBe(false);
  });
});

describe('buildCollectionModeSetting()', () => {
  it('writes the preset and the switch, and nothing when the loaded copy matches', () => {
    const form = applyCollectionPreset(makeForm(), 'ORIGINAL_CHRONICLE');
    expect(buildCollectionModeSetting(form)).toEqual({
      '@class': STUDY_SETTING_CLASSES.CollectionMode,
      preset: 'ORIGINAL_CHRONICLE',
      originalChronicle: true,
    });
    expect(
      buildCollectionModeSetting({
        ...form,
        loadedCollectionMode: { preset: 'ORIGINAL_CHRONICLE', originalChronicle: true },
      }),
    ).toBeNull();
    expect(
      buildCollectionModeSetting({
        ...setOriginalChronicle(form, false),
        loadedCollectionMode: { preset: 'ORIGINAL_CHRONICLE', originalChronicle: true },
      }),
    ).toMatchObject({ preset: 'ORIGINAL_CHRONICLE', originalChronicle: false });
  });

  it('writes CollectionMode before DataCollection when the switch goes off', () => {
    const settings = { DataCollection: { a: 1 }, CollectionMode: { b: 2 }, Withdrawal: { c: 3 } };
    expect(settingWrites(settings).map((write) => write.settingType)).toEqual([
      'Withdrawal',
      'DataCollection',
      'CollectionMode',
    ]);
    expect(settingWrites(settings, { collectionModeFirst: true }).map((write) => write.settingType)).toEqual([
      'CollectionMode',
      'Withdrawal',
      'DataCollection',
    ]);
  });
});

describe('the silence form setting', () => {
  it('writes the hours, null to turn it off, and nothing when unchanged', () => {
    expect(buildSilenceFormSetting(makeForm())).toBeNull();
    expect(buildSilenceFormSetting(makeForm({ silentAfterHours: '24' }))).toEqual({
      '@class': STUDY_SETTING_CLASSES.SilenceForm,
      silentAfterHours: 24,
    });
    expect(buildSilenceFormSetting(makeForm({ silentAfterHours: '24', loadedSilentAfterHours: '24' }))).toBeNull();
    expect(buildSilenceFormSetting(makeForm({ silentAfterHours: '', loadedSilentAfterHours: '24' }))).toEqual({
      '@class': STUDY_SETTING_CLASSES.SilenceForm,
      silentAfterHours: null,
    });
  });

  it('refuses anything but whole hours', () => {
    expect(silenceFormInvalid(makeForm({ silentAfterHours: '1.5' }))).toBe(true);
    expect(silenceFormInvalid(makeForm({ silentAfterHours: '0' }))).toBe(true);
    expect(silenceFormInvalid(makeForm({ silentAfterHours: ' 12 ' }))).toBe(false);
    expect(silenceFormInvalid(makeForm())).toBe(false);
  });
});

describe('the participant limit', () => {
  it('is left out (null on the server, unlimited) unless set', () => {
    expect(buildStudyLimits(makeForm())).toEqual({});
    expect(
      buildStudyLimits(
        makeForm({
          participantLimit: '',
          loadedLimits: { dataRetentionDays: '', studyDurationDays: '', participantLimit: '40' },
        }),
      ),
    ).toEqual({});
    expect(buildStudyLimits(makeForm({ participantLimit: '40' }))).toEqual({ participantLimit: 40 });
  });

  it('refuses a fraction, zero and more than 100,000', () => {
    expect(invalidStudyLimitFields(makeForm({ participantLimit: '2.5' }))).toEqual(['participantLimit']);
    expect(invalidStudyLimitFields(makeForm({ participantLimit: '0' }))).toEqual(['participantLimit']);
    expect(invalidStudyLimitFields(makeForm({ participantLimit: '100001' }))).toEqual(['participantLimit']);
    expect(invalidStudyLimitFields(makeForm({ participantLimit: '100000' }))).toEqual([]);
  });
});
