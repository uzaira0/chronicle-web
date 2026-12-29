import { z } from 'zod';
import type { AppUsageFrequency, CollectionPreset, StudySettingType } from '@/generated/chronicle-contracts';
import type { ParticipantPolicyForm } from '@/lib/participant-policy';
import type {
  ActiveAndroidCollectionSource,
  ActiveIosCollectionSource,
  CollectionSourceId,
  OfferedAndroidOption,
  OfferedIosOption,
  WithdrawalMode,
} from '@/lib/study-constants';
import type { StudyLimits } from '@/state/study-operations-api';

export const studyFieldName = {
  policy: (field: string) => `participant-policy-${field}`,
  feature: (feature: string) => `study-feature-${feature}`,
  healthConnect: (recordType: string) => `health-connect-${recordType}`,
  collectionNumber: (source: CollectionSourceId, field: string) => `collection-${source}-${field}`,
  collectionToggle: (source: CollectionSourceId, field: string) => `collection-${source}-${field}`,
};

/** The per-platform source drafts: the android section holds only Android ids, the ios section only iOS ids. */
export type SourceDrafts = {
  android: Record<ActiveAndroidCollectionSource, AndroidSourceDraft>;
  ios: Record<ActiveIosCollectionSource, IosSourceDraft>;
};

/** The CollectionMode study setting as the form edits it: the preset the study started from and the switch. */
export type CollectionModeForm = { preset: CollectionPreset; originalChronicle: boolean };

export type StudyFormData = {
  appUsageFrequency?: AppUsageFrequency;
  iosAppUsageSurvey?: boolean;
  loadedIosAppUsageSurvey?: boolean | undefined;
  /** The preset the study started from (the creation wizard's choice); fixed at first enrollment with the switch. */
  collectionPreset?: CollectionPreset;
  /** Original Chronicle: collect exactly as previous Chronicle, every data type Chronicle added since then off. */
  originalChronicle?: boolean;
  loadedCollectionMode?: CollectionModeForm | undefined;
  /** Hours a phone may send nothing before the app asks the participant why (SilenceForm); empty is off. */
  silentAfterHours?: string;
  loadedSilentAfterHours?: string | undefined;
  loadedAppUsageFrequency?: AppUsageFrequency | undefined;
  contact: string;
  dataRetentionDays: string;
  description: string;
  features: string[];
  group: string;
  sources: SourceDrafts;
  // Each section's `sources` map exactly as loaded, so the write path can carry through entries of that
  // platform this build does not know about instead of resetting them to their defaults.
  loadedSources?:
    | { android?: Record<string, unknown> | undefined; ios?: Record<string, unknown> | undefined }
    | undefined;
  // The study's ParticipantPolicy setting exactly as loaded, so the write path can tell an
  // untouched policy (skip the PATCH — it may be locked by enrollment) from an edited one.
  loadedParticipantPolicy?: unknown;
  loadedSettingLocks?: readonly StudySettingType[] | undefined;
  // The limit inputs as loaded, so an edit that leaves them alone skips the admin-only
  // limits PUT. Stored durations and deadlines survive edits to unrelated limits.
  loadedLimits?:
    | (Pick<StudyFormData, 'dataRetentionDays' | 'studyDurationDays' | 'participantLimit'> &
        Pick<StudyLimits, 'dataRetentionDuration' | 'studyDuration' | 'studyEnds' | 'studyDataExpires'>)
    | undefined;
  withdrawalMode?: WithdrawalMode;
  loadedWithdrawalMode?: WithdrawalMode | undefined;
  timeZone?: string;
  loadedTimeZone?: string | undefined;
  loadedTimeUseDiary?: Record<string, unknown> | undefined;
  participantPolicy?: ParticipantPolicyForm;
  /** The most participants the study enrolls; empty is unlimited (the default). */
  participantLimit?: string;
  studyDurationDays: string;
  title: string;
  version: string;
};

const SOURCE_MODE_VALUES = ['disabled', 'optional', 'required'] as const;
export type SourceMode = (typeof SOURCE_MODE_VALUES)[number];
const interactionSchema = z.object({
  gridRows: z.string(),
  gridCols: z.string(),
  captureClicks: z.boolean(),
  captureScrolls: z.boolean(),
  captureElementPosition: z.boolean(),
});
export type InteractionConfig = z.infer<typeof interactionSchema>;

// One field per ontology option (CollectionSourceOption); a draft carries a field only when its source accepts
// that option, so the write path sends exactly the options the contract allows.
export const portableAndroidSourceDraftSchema = z.strictObject({
  mode: z.enum(SOURCE_MODE_VALUES),
  intervalSeconds: z.string().optional(),
  sensorPolicy: z.strictObject({ rateHz: z.string(), dutyActive: z.string(), dutyPeriod: z.string() }).optional(),
  interaction: interactionSchema.optional(),
  healthConnectRecordTypes: z.array(z.string()).optional(),
});
export type AndroidSourceDraft = z.infer<typeof portableAndroidSourceDraftSchema>;

export const portableIosSourceDraftSchema = z.strictObject({
  mode: z.enum(SOURCE_MODE_VALUES),
  pedometerBinSeconds: z.string().optional(),
  soundClassification: z.strictObject({ windowSeconds: z.string(), periodSeconds: z.string() }).optional(),
  userIdentificationThresholdMinutes: z.string().optional(),
  keepRunningWithLocation: z.boolean().optional(),
});
export type IosSourceDraft = z.infer<typeof portableIosSourceDraftSchema>;

export type SourceDraft = AndroidSourceDraft | IosSourceDraft;

/** The draft field each ontology option fills; a source's draft carries `mode` plus the fields of its options. */
export const DRAFT_FIELD_BY_OPTION = {
  collectionCadence: 'intervalSeconds',
  sensorPolicy: 'sensorPolicy',
  interactionPolicy: 'interaction',
  healthConnectRecordTypes: 'healthConnectRecordTypes',
  pedometerPolicy: 'pedometerBinSeconds',
  soundClassificationPolicy: 'soundClassification',
  userIdentificationPolicy: 'userIdentificationThresholdMinutes',
  keepRunningWithLocation: 'keepRunningWithLocation',
} as const satisfies { [O in OfferedAndroidOption]: keyof AndroidSourceDraft } & {
  [O in OfferedIosOption]: keyof IosSourceDraft;
};

export const DEFAULT_INTERACTION_CONFIG = {
  gridRows: '4',
  gridCols: '3',
  captureClicks: true,
  captureScrolls: true,
  captureElementPosition: true,
} satisfies InteractionConfig;
