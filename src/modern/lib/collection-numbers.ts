import type { Translator } from '@/i18n';
import { sourceDisplayName } from '@/i18n/catalog';
import {
  type CollectionSourceDescriptor,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
  type OfferedAndroidOption,
  type OfferedIosOption,
} from '@/lib/study-constants';
import {
  type AndroidSourceDraft,
  type IosSourceDraft,
  type SourceDraft,
  type StudyFormData,
  studyFieldName,
} from '@/lib/study-form-model';

/**
 * The bounds the collection controls offer, also checked before serialization. They match the server's own checks
 * (chronicle-models AndroidSourceSetting, InteractionPolicy, IosPedometerPolicy, IosSoundClassificationPolicy and
 * IosUserIdentificationPolicy), so a value the form accepts is one the server accepts.
 */
export const COLLECTION_NUMBER_BOUNDS = {
  rateHz: { min: 1, max: 200, label: 'sampling_rate' },
  dutyActive: { min: 0, label: 'duty_active' },
  dutyPeriod: { min: 1, label: 'duty_period' },
  intervalSeconds: { min: 60, label: 'collection_interval' },
  gridRows: { min: 1, max: 20, label: 'grid_rows' },
  gridCols: { min: 1, max: 20, label: 'grid_cols' },
  binSeconds: { min: 60, max: 86_400, label: 'pedometer_bin' },
  windowSeconds: { min: 1, max: 60, label: 'sound_window' },
  periodSeconds: { min: 60, max: 86_400, label: 'sound_period' },
  thresholdMinutes: { min: 1, max: 1_440, label: 'identification_threshold' },
} as const;
type NumberField = keyof typeof COLLECTION_NUMBER_BOUNDS;
type NumberValues = Partial<Record<NumberField, string | undefined>>;

export function isCollectionNumber(field: NumberField, value: string | undefined): boolean {
  const rule: { min: number; max?: number } = COLLECTION_NUMBER_BOUNDS[field];
  const number = Number(value);
  return (
    Boolean(value?.trim()) &&
    Number.isSafeInteger(number) &&
    number >= rule.min &&
    (rule.max === undefined || number <= rule.max)
  );
}

// The number fields each ontology option puts on a draft. Keyed by option, so an option added to an active source
// in the ontology fails the build here until its numbers are listed.
const ANDROID_OPTION_NUMBERS: Record<OfferedAndroidOption, (draft: AndroidSourceDraft) => NumberValues> = {
  collectionCadence: (draft) => ({ intervalSeconds: draft.intervalSeconds }),
  sensorPolicy: (draft) => ({
    rateHz: draft.sensorPolicy?.rateHz,
    dutyActive: draft.sensorPolicy?.dutyActive,
    dutyPeriod: draft.sensorPolicy?.dutyPeriod,
  }),
  interactionPolicy: (draft) => ({ gridRows: draft.interaction?.gridRows, gridCols: draft.interaction?.gridCols }),
  healthConnectRecordTypes: () => ({}),
};

const IOS_OPTION_NUMBERS: Record<OfferedIosOption, (draft: IosSourceDraft) => NumberValues> = {
  pedometerPolicy: (draft) => ({ binSeconds: draft.pedometerBinSeconds }),
  soundClassificationPolicy: (draft) => ({
    windowSeconds: draft.soundClassification?.windowSeconds,
    periodSeconds: draft.soundClassification?.periodSeconds,
  }),
  userIdentificationPolicy: (draft) => ({ thresholdMinutes: draft.userIdentificationThresholdMinutes }),
  keepRunningWithLocation: () => ({}),
};

/**
 * Each number one window must not exceed, with its message: a duty cycle's active time. The microphone window needs
 * no such rule: its bounds (1–60 s) never exceed its period's (60 s and up).
 */
const WINDOW_RULES = [
  { active: 'dutyActive', period: 'dutyPeriod', message: 'study_form.duty_active_exceeds_period' },
] as const satisfies ReadonlyArray<{ active: NumberField; period: NumberField; message: string }>;

function sourceProblems(
  source: CollectionSourceDescriptor,
  draft: SourceDraft,
  values: NumberValues,
  t: Translator['t'],
) {
  if (!source.alwaysOn && draft.mode === 'disabled') return [];
  const problems = (Object.entries(values) as [NumberField, string | undefined][]).flatMap(([field, value]) => {
    const rule: { min: number; max?: number; label: (typeof COLLECTION_NUMBER_BOUNDS)[NumberField]['label'] } =
      COLLECTION_NUMBER_BOUNDS[field];
    if (isCollectionNumber(field, value)) return [];
    return [
      {
        fieldId: studyFieldName.collectionNumber(source.value, field),
        message: t(rule.max === undefined ? 'study_form.collection_number_min' : 'study_form.collection_number_range', {
          source: sourceDisplayName(t, source.value),
          field: t(`study_form.${rule.label}`),
          min: rule.min,
          max: rule.max ?? '',
        }),
      },
    ];
  });
  for (const { active, period, message } of WINDOW_RULES) {
    if (values[active] !== undefined && Number(values[active]) > Number(values[period]))
      problems.push({ fieldId: studyFieldName.collectionNumber(source.value, active), message: t(message) });
  }
  return problems;
}

export function collectionNumberValidationProblems(form: Pick<StudyFormData, 'sources'>, t: Translator['t']) {
  return [
    ...OFFERED_ANDROID_SOURCES.flatMap((source) => {
      const draft = form.sources.android[source.value];
      const values = source.options.reduce<NumberValues>(
        (all, option) => Object.assign(all, ANDROID_OPTION_NUMBERS[option](draft)),
        {},
      );
      return sourceProblems(source, draft, values, t);
    }),
    ...OFFERED_IOS_SOURCES.flatMap((source) => {
      const draft = form.sources.ios[source.value];
      const values = source.options.reduce<NumberValues>(
        (all, option) => Object.assign(all, IOS_OPTION_NUMBERS[option](draft)),
        {},
      );
      return sourceProblems(source, draft, values, t);
    }),
  ];
}
