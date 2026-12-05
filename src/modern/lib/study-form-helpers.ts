import { getCurrentLanguage } from '@/i18n/language-context';
import { createTranslator } from '@/i18n/translator';
import { collectionNumberValidationProblems, isCollectionNumber } from '@/lib/collection-numbers';
import {
  type AndroidSourceDescriptor,
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  collectionSource,
  collectionSourcePlatform,
  DEFAULT_COLLECTION_INTERVAL_SECONDS,
  DEFAULT_IOS_KEEP_RUNNING_WITH_LOCATION,
  DEFAULT_IOS_PEDOMETER_BIN_SECONDS,
  DEFAULT_IOS_SOUND_PERIOD_SECONDS,
  DEFAULT_IOS_SOUND_WINDOW_SECONDS,
  DEFAULT_IOS_USER_IDENTIFICATION_THRESHOLD_MINUTES,
  DEFAULT_SENSOR_DUTY_ACTIVE,
  DEFAULT_SENSOR_DUTY_PERIOD,
  DEFAULT_SENSOR_RATE_HZ,
  DEFAULT_STUDY_TIME_ZONE,
  DEFAULT_WITHDRAWAL_MODE,
  HEALTH_CONNECT_RECORD_TYPES,
  type IosSourceDescriptor,
  isKnownHealthConnectRecordType,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
  type OfferedAndroidOption,
  type OfferedIosOption,
  STUDY_SETTING_CLASSES,
  type StoredSourceSetting,
} from '@/lib/study-constants';
import {
  type AndroidSourceDraft,
  DEFAULT_INTERACTION_CONFIG,
  type IosSourceDraft,
  type SourceDraft,
  type SourceDrafts,
  type SourceMode,
  type StudyFormData,
} from '@/lib/study-form-model';
import type { DataCollectionSettingSummary } from '@/state/study-operations-api';

export function studyDurationToDays(duration: { days: number; months: number; years: number }) {
  return (duration.years || 0) * 365 + (duration.months || 0) * 30 + (duration.days || 0);
}

export function daysToStudyDuration(totalDays: number) {
  return { years: 0, months: 0, days: totalDays };
}

export function buildStudyPayload(form: StudyFormData) {
  return {
    ...buildStudyUpdatePayload(form),
    settings: { DataCollection: buildDataCollectionSetting(form) },
  };
}

export function buildStudyUpdatePayload(form: StudyFormData) {
  const modules: Record<string, Record<string, unknown>> = {};
  for (const feature of form.features) {
    modules[feature] = {};
  }

  return {
    title: form.title.trim(),
    contact: form.contact.trim(),
    description: form.description.trim(),
    group: form.group.trim(),
    version: form.version.trim(),
    modules,
  };
}

export function buildAppUsageSurveySetting(form: StudyFormData) {
  const appUsageFrequency = form.appUsageFrequency ?? 'DAILY';
  if (form.loadedAppUsageFrequency === appUsageFrequency) return null;
  return { '@class': STUDY_SETTING_CLASSES.AppUsageSurvey, appUsageFrequency };
}

export function buildWithdrawalSetting(form: StudyFormData) {
  const mode = form.withdrawalMode ?? DEFAULT_WITHDRAWAL_MODE;
  if (form.loadedWithdrawalMode === mode) return null;
  return {
    '@class': STUDY_SETTING_CLASSES.Withdrawal,
    mode,
  };
}

export function buildTimeUseDiarySetting(form: StudyFormData) {
  if (form.loadedTimeZone === (form.timeZone ?? DEFAULT_STUDY_TIME_ZONE)) return null;
  return {
    ...form.loadedTimeUseDiary,
    '@class': STUDY_SETTING_CLASSES.TimeUseDiary,
    timeZone: form.timeZone ?? DEFAULT_STUDY_TIME_ZONE,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Collection sources: one read adapter and one write adapter per ontology option (CollectionSourceOption). A source
// gets exactly the options its contract `options` list, so a draft and a written entry carry only fields the
// server accepts for that source, and an id is only ever read from and written to its own platform's section.
// ---------------------------------------------------------------------------------------------------------------

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function numberString(value: unknown, fallback: string): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback;
}

type OptionAdapter<Draft, Descriptor> = {
  /** The draft fields this option fills from a stored entry (its default when the entry has none). */
  read: (stored: StoredSourceSetting | undefined, source: Descriptor) => Partial<Draft>;
  /** The entry fields this option writes from the draft. */
  write: (draft: Draft, enabled: boolean, source: Descriptor) => Record<string, unknown>;
};

const ANDROID_OPTION_ADAPTERS: Record<
  OfferedAndroidOption,
  OptionAdapter<AndroidSourceDraft, AndroidSourceDescriptor>
> = {
  // Disabling collection retains the configured cadence for re-enablement.
  collectionCadence: {
    read: (stored) => ({
      intervalSeconds: numberString(
        record(stored?.collectionCadence)?.intervalSeconds,
        DEFAULT_COLLECTION_INTERVAL_SECONDS,
      ),
    }),
    write: (draft) =>
      isCollectionNumber('intervalSeconds', draft.intervalSeconds)
        ? { collectionCadence: { intervalSeconds: Number(draft.intervalSeconds) } }
        : {},
  },
  // A per-sensor source carries the sampling policy of its one sensor, set only while enabled. Plain nested object,
  // no @class (AndroidSensorSetting is not a study setting of its own).
  sensorPolicy: {
    read: (stored) => {
      const policy = record(stored?.sensorPolicy);
      return {
        sensorPolicy: {
          rateHz: numberString(policy?.samplingRateHz, DEFAULT_SENSOR_RATE_HZ),
          dutyActive: numberString(policy?.dutyCycleActiveSeconds, DEFAULT_SENSOR_DUTY_ACTIVE),
          dutyPeriod: numberString(policy?.dutyCyclePeriodSeconds, DEFAULT_SENSOR_DUTY_PERIOD),
        },
      };
    },
    write: (draft, enabled, source) =>
      enabled && source.sensorType
        ? {
            sensorPolicy: {
              sensors: [source.sensorType],
              samplingRateHz: Number(draft.sensorPolicy?.rateHz),
              dutyCycleActiveSeconds: Number(draft.sensorPolicy?.dutyActive),
              dutyCyclePeriodSeconds: Number(draft.sensorPolicy?.dutyPeriod),
            },
          }
        : {},
  },
  // android_accessibility_interaction carries its InteractionPolicy, set only while enabled.
  interactionPolicy: {
    read: (stored) => {
      const policy = record(stored?.interactionPolicy);
      const flag = (field: keyof typeof DEFAULT_INTERACTION_CONFIG & `capture${string}`) =>
        typeof policy?.[field] === 'boolean' ? policy[field] : DEFAULT_INTERACTION_CONFIG[field];
      return {
        interaction: {
          gridRows: numberString(policy?.gridRows, DEFAULT_INTERACTION_CONFIG.gridRows),
          gridCols: numberString(policy?.gridCols, DEFAULT_INTERACTION_CONFIG.gridCols),
          captureClicks: flag('captureClicks'),
          captureScrolls: flag('captureScrolls'),
          captureElementPosition: flag('captureElementPosition'),
        },
      };
    },
    write: (draft, enabled) =>
      enabled && draft.interaction
        ? {
            interactionPolicy: {
              gridRows: Number(draft.interaction.gridRows),
              gridCols: Number(draft.interaction.gridCols),
              captureClicks: draft.interaction.captureClicks,
              captureScrolls: draft.interaction.captureScrolls,
              captureElementPosition: draft.interaction.captureElementPosition,
            },
          }
        : {},
  },
  healthConnectRecordTypes: {
    read: (stored) => ({
      healthConnectRecordTypes: Array.isArray(stored?.healthConnectRecordTypes)
        ? [...new Set(stored.healthConnectRecordTypes.filter((value): value is string => typeof value === 'string'))]
        : [],
    }),
    write: (draft, enabled) => {
      const selected = [...new Set((draft.healthConnectRecordTypes ?? []).filter((recordType) => recordType))];
      if (
        healthConnectScopeMissing({
          ...draft,
          mode: enabled ? 'optional' : 'disabled',
          healthConnectRecordTypes: selected,
        })
      ) {
        throw new Error(createTranslator(getCurrentLanguage()).t('study_form.hc_scope_error'));
      }
      // Disabled means no approved scope. Sending an explicit empty list prevents a previously selected scope
      // from surviving a disable/re-enable cycle unnoticed.
      return { healthConnectRecordTypes: enabled ? selected : [] };
    },
  },
};

const IOS_OPTION_ADAPTERS: Record<OfferedIosOption, OptionAdapter<IosSourceDraft, IosSourceDescriptor>> = {
  pedometerPolicy: {
    read: (stored) => ({
      pedometerBinSeconds: numberString(record(stored?.pedometerPolicy)?.binSeconds, DEFAULT_IOS_PEDOMETER_BIN_SECONDS),
    }),
    write: (draft) =>
      isCollectionNumber('binSeconds', draft.pedometerBinSeconds)
        ? { pedometerPolicy: { binSeconds: Number(draft.pedometerBinSeconds) } }
        : {},
  },
  soundClassificationPolicy: {
    read: (stored) => {
      const policy = record(stored?.soundClassificationPolicy);
      return {
        soundClassification: {
          windowSeconds: numberString(policy?.windowSeconds, DEFAULT_IOS_SOUND_WINDOW_SECONDS),
          periodSeconds: numberString(policy?.periodSeconds, DEFAULT_IOS_SOUND_PERIOD_SECONDS),
        },
      };
    },
    write: (draft) => {
      const policy = draft.soundClassification;
      return policy &&
        isCollectionNumber('windowSeconds', policy.windowSeconds) &&
        isCollectionNumber('periodSeconds', policy.periodSeconds) &&
        Number(policy.windowSeconds) <= Number(policy.periodSeconds)
        ? {
            soundClassificationPolicy: {
              windowSeconds: Number(policy.windowSeconds),
              periodSeconds: Number(policy.periodSeconds),
            },
          }
        : {};
    },
  },
  userIdentificationPolicy: {
    read: (stored) => ({
      userIdentificationThresholdMinutes: numberString(
        record(stored?.userIdentificationPolicy)?.thresholdMinutes,
        DEFAULT_IOS_USER_IDENTIFICATION_THRESHOLD_MINUTES,
      ),
    }),
    write: (draft) =>
      isCollectionNumber('thresholdMinutes', draft.userIdentificationThresholdMinutes)
        ? { userIdentificationPolicy: { thresholdMinutes: Number(draft.userIdentificationThresholdMinutes) } }
        : {},
  },
  // Keep the app running with background location so screen and lock changes are seen while it is not in use.
  // Every position is discarded on the phone; the option only decides whether the app asks for Always location.
  keepRunningWithLocation: {
    read: (stored) => ({
      keepRunningWithLocation:
        typeof stored?.keepRunningWithLocation === 'boolean'
          ? stored.keepRunningWithLocation
          : DEFAULT_IOS_KEEP_RUNNING_WITH_LOCATION,
    }),
    write: (draft) => ({
      keepRunningWithLocation: draft.keepRunningWithLocation ?? DEFAULT_IOS_KEEP_RUNNING_WITH_LOCATION,
    }),
  },
};

function draftMode(source: CollectionSourceDescriptor, stored: StoredSourceSetting | undefined): SourceMode {
  const enabled = source.alwaysOn || (stored?.enabled ?? source.defaultEnabled);
  if (!enabled) return 'disabled';
  return source.requiredAllowed && stored?.required === true ? 'required' : 'optional';
}

function sectionSources(setting: DataCollectionSettingSummary | undefined, platform: CollectionPlatform) {
  return setting?.[platform]?.sources;
}

/** One read adapter for sparse server settings, including defaults for every active source of both platforms. */
export function sourceDraftsFromSetting(setting?: DataCollectionSettingSummary): SourceDrafts {
  const android = sectionSources(setting, 'android');
  const ios = sectionSources(setting, 'ios');
  return {
    android: Object.fromEntries(
      OFFERED_ANDROID_SOURCES.map((source) => {
        const stored = android?.[source.value];
        const draft: AndroidSourceDraft = { mode: draftMode(source, stored) };
        for (const option of source.options) Object.assign(draft, ANDROID_OPTION_ADAPTERS[option].read(stored, source));
        return [source.value, draft];
      }),
    ) as SourceDrafts['android'],
    ios: Object.fromEntries(
      OFFERED_IOS_SOURCES.map((source) => {
        const stored = ios?.[source.value];
        const draft: IosSourceDraft = { mode: draftMode(source, stored) };
        for (const option of source.options) Object.assign(draft, IOS_OPTION_ADAPTERS[option].read(stored, source));
        return [source.value, draft];
      }),
    ) as SourceDrafts['ios'],
  };
}

export function toggleHealthConnectRecordType(current: string[], recordType: string): string[] {
  const selected = new Set(current);
  if (selected.has(recordType)) selected.delete(recordType);
  else selected.add(recordType);
  return [
    ...HEALTH_CONNECT_RECORD_TYPES.map(({ value }) => value).filter((value) => selected.has(value)),
    ...current.filter((value) => !isKnownHealthConnectRecordType(value) && selected.has(value)),
  ];
}

export function healthConnectScopeMissing(draft: AndroidSourceDraft): boolean {
  return draft.mode !== 'disabled' && (draft.healthConnectRecordTypes?.length ?? 0) === 0;
}

/** The source's enablement as the form will write it: an always-on source is enabled whatever its draft says. */
export function sourceEnabledInForm(source: CollectionSourceDescriptor, draft: SourceDraft): boolean {
  return source.alwaysOn || draft.mode !== 'disabled';
}

/** The draft of an offered source, from the section of its own platform. */
export function sourceDraft(form: Pick<StudyFormData, 'sources'>, source: AndroidSourceDescriptor): AndroidSourceDraft;
export function sourceDraft(form: Pick<StudyFormData, 'sources'>, source: IosSourceDescriptor): IosSourceDraft;
export function sourceDraft(form: Pick<StudyFormData, 'sources'>, source: CollectionSourceDescriptor): SourceDraft;
export function sourceDraft(form: Pick<StudyFormData, 'sources'>, source: CollectionSourceDescriptor): SourceDraft {
  return source.platform === 'android' ? form.sources.android[source.value] : form.sources.ios[source.value];
}

/**
 * Enabled, required sources the public build of their platform (the Google Play app, the App Store app) does not
 * collect. These requirements prevent enrollment on that build; participants already enrolled collect without them.
 */
export function requiredSourcesMissingFromPublicBuilds(form: StudyFormData): CollectionSourceDescriptor[] {
  if (!form.features.includes('CHRONICLE_DATA_COLLECTION')) return [];
  return [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES].filter((source) => {
    const draft = sourceDraft(form, source);
    return (
      !source.publicBuild && source.requiredAllowed && sourceEnabledInForm(source, draft) && draft.mode === 'required'
    );
  });
}

function baseEntry(source: CollectionSourceDescriptor, draft: SourceDraft) {
  // `enabled` is always sent explicitly. `required` is meaningful only while enabled, but is always sent (keeps the
  // write idempotent); a disabled source is never required, and only a consent-gated source can be. An always-on
  // source is written enabled whatever the form state says (stale state from before the lock).
  const enabled = sourceEnabledInForm(source, draft);
  return { enabled, entry: { enabled, required: enabled && source.requiredAllowed && draft.mode === 'required' } };
}

function androidEntry(source: AndroidSourceDescriptor, draft: AndroidSourceDraft): Record<string, unknown> {
  const { enabled, entry } = baseEntry(source, draft);
  return source.options.reduce<Record<string, unknown>>(
    (all, option) => Object.assign(all, ANDROID_OPTION_ADAPTERS[option].write(draft, enabled, source)),
    entry,
  );
}

function iosEntry(source: IosSourceDescriptor, draft: IosSourceDraft): Record<string, unknown> {
  const { enabled, entry } = baseEntry(source, draft);
  return source.options.reduce<Record<string, unknown>>(
    (all, option) => Object.assign(all, IOS_OPTION_ADAPTERS[option].write(draft, enabled, source)),
    entry,
  );
}

/**
 * Entries of this platform's section the form does not offer (a source a newer server added), carried through
 * untouched: each section is written whole, so dropping them would reset them to their defaults on an unrelated
 * edit. An id of the other platform is never carried: the section does not accept it.
 */
function carriedEntries(loaded: Record<string, unknown> | undefined, platform: CollectionPlatform) {
  const carried: Record<string, Record<string, unknown>> = {};
  for (const [id, entry] of Object.entries(loaded ?? {})) {
    const value = record(entry);
    if (value && !collectionSource(id) && collectionSourcePlatform(id) === platform) carried[id] = { ...value };
  }
  return carried;
}

export function buildDataCollectionSetting(form: StudyFormData) {
  const problems = collectionNumberValidationProblems(form, createTranslator(getCurrentLanguage()).t);
  if (problems.length) throw new RangeError(problems[0]?.message);
  const android = carriedEntries(form.loadedSources?.android, 'android');
  for (const source of OFFERED_ANDROID_SOURCES)
    android[source.value] = androidEntry(source, form.sources.android[source.value]);
  const ios = carriedEntries(form.loadedSources?.ios, 'ios');
  for (const source of OFFERED_IOS_SOURCES) ios[source.value] = iosEntry(source, form.sources.ios[source.value]);
  return {
    '@class': STUDY_SETTING_CLASSES.DataCollection,
    // CollectionSettings version 3: an android section and an ios section of per-platform sources.
    version: 3 as const,
    android: { sources: android },
    ios: { sources: ios },
  };
}

const LIMIT_FIELDS = ['studyDurationDays', 'dataRetentionDays'] as const;
type StudyLimitField = (typeof LIMIT_FIELDS)[number];
const WHOLE_DAYS = /^[1-9]\d*$/;

/** True when the limit inputs still hold what the form loaded (empty on create). */
export function studyLimitsUnchanged(form: StudyFormData): boolean {
  return LIMIT_FIELDS.every((field) => form[field].trim() === (form.loadedLimits?.[field] ?? ''));
}

/** Limit inputs that are neither empty nor a whole number of days; they are refused, never coerced. */
export function invalidStudyLimitFields(form: StudyFormData): StudyLimitField[] {
  return LIMIT_FIELDS.filter((field) => {
    const value = form[field].trim();
    return value !== '' && !WHOLE_DAYS.test(value);
  });
}

function limitDays(form: StudyFormData, field: StudyLimitField): number | undefined {
  const value = form[field].trim();
  return WHOLE_DAYS.test(value) ? Number(value) : undefined;
}

/** Loaded limits when a duration is untouched, preserving its calendar period and absolute deadline. */
function unchangedDuration(form: StudyFormData, field: StudyLimitField) {
  return form[field].trim() === form.loadedLimits?.[field] ? form.loadedLimits : undefined;
}

/**
 * The limits body. An omitted duration means the study has no end (the researcher sets one or
 * nobody does); an omitted retention takes the server default. Empty inputs give an empty body.
 */
export function buildStudyLimits(form: StudyFormData): Record<string, unknown> {
  const studyDurationDays = limitDays(form, 'studyDurationDays');
  const dataRetentionDays = limitDays(form, 'dataRetentionDays');
  const limits: Record<string, unknown> = {};
  if (studyDurationDays !== undefined) {
    const loaded = unchangedDuration(form, 'studyDurationDays');
    limits.studyDuration = loaded?.studyDuration ?? daysToStudyDuration(studyDurationDays);
    if (loaded?.studyEnds) limits.studyEnds = loaded.studyEnds;
  }
  if (dataRetentionDays !== undefined) {
    const loaded = unchangedDuration(form, 'dataRetentionDays');
    limits.dataRetentionDuration = loaded?.dataRetentionDuration ?? daysToStudyDuration(dataRetentionDays);
    if (loaded?.studyDataExpires && unchangedDuration(form, 'studyDurationDays'))
      limits.studyDataExpires = loaded.studyDataExpires;
  }
  return limits;
}
