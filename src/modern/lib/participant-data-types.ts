import { PARTICIPANT_DATA_TYPES, type ParticipantDataType } from '@/generated/chronicle-contracts';
import {
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  type CollectionSourceId,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
} from '@/lib/study-constants';

// Shared tables and the survey use download labels. A single-source download uses the source label.
const DOWNLOAD_LABELS: Partial<Record<ParticipantDataType, string>> = {
  AndroidUsageEvents: 'Android usage events',
  AndroidSensor: 'Android sensors',
  AppUsageSurvey: 'App usage survey',
};

export type ParticipantDataTypeOption = {
  label: string;
  value: ParticipantDataType;
  platform: CollectionPlatform | null;
  /** Set when the download uses a single source's label. */
  source: CollectionSourceId | null;
};

const SOURCES_BY_EXPORT_TYPE = new Map<ParticipantDataType, CollectionSourceDescriptor[]>();
for (const source of [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES]) {
  if (source.exportType) {
    const group = SOURCES_BY_EXPORT_TYPE.get(source.exportType);
    if (group) group.push(source);
    else SOURCES_BY_EXPORT_TYPE.set(source.exportType, [source]);
  }
}

function dataTypeOption(value: ParticipantDataType): ParticipantDataTypeOption {
  const group = SOURCES_BY_EXPORT_TYPE.get(value);
  const source = group?.length === 1 ? group[0] : undefined;
  return {
    label: source?.label ?? DOWNLOAD_LABELS[value] ?? value,
    value,
    platform: group?.[0]?.platform ?? null,
    source: source?.value ?? null,
  };
}

/** Every export type once, in the generated order. */
export const PARTICIPANT_DATA_TYPE_OPTIONS: ReadonlyArray<ParticipantDataTypeOption> =
  PARTICIPANT_DATA_TYPES.map(dataTypeOption);

/** The export types the study has rows for, in the generated order. */
export function participantDataTypesForAvailability(types: readonly ParticipantDataType[]) {
  const available = new Set(types);
  return PARTICIPANT_DATA_TYPE_OPTIONS.filter(({ value }) => available.has(value));
}
