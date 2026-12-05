import {
  type ANDROID_COLLECTION_SOURCE_CONTRACTS,
  type IOS_COLLECTION_SOURCE_CONTRACTS,
  PARTICIPANT_DATA_TYPES,
  type ParticipantDataType,
} from '@/generated/chronicle-contracts';
import {
  type CollectionPlatform,
  type CollectionSourceId,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
} from '@/lib/study-constants';

// Every collection source has its own export type (the ontology's exportType), so a source's export is named after
// the source. The export types that belong to no source are labelled here; the type below proves at compile time
// that this table covers exactly those.
type SourceExportType = NonNullable<
  | (typeof ANDROID_COLLECTION_SOURCE_CONTRACTS)[number]['exportType']
  | (typeof IOS_COLLECTION_SOURCE_CONTRACTS)[number]['exportType']
>;
const NON_SOURCE_DATA_TYPE_LABELS: Readonly<Record<Exclude<ParticipantDataType, SourceExportType>, string>> = {
  AppUsageSurvey: 'App usage survey',
};

export type ParticipantDataTypeOption = {
  label: string;
  value: ParticipantDataType;
  /** The platform and source whose rows the export holds; null for an export that belongs to no source. */
  platform: CollectionPlatform | null;
  source: CollectionSourceId | null;
};

const SOURCE_BY_EXPORT_TYPE = new Map<
  string,
  (typeof OFFERED_ANDROID_SOURCES)[number] | (typeof OFFERED_IOS_SOURCES)[number]
>(
  [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES].flatMap((source) =>
    source.exportType ? [[source.exportType, source] as const] : [],
  ),
);

function dataTypeOption(value: ParticipantDataType): ParticipantDataTypeOption {
  const source = SOURCE_BY_EXPORT_TYPE.get(value);
  if (source) return { label: source.label, value, platform: source.platform, source: source.value };
  if (Object.hasOwn(NON_SOURCE_DATA_TYPE_LABELS, value)) {
    return {
      label: NON_SOURCE_DATA_TYPE_LABELS[value as keyof typeof NON_SOURCE_DATA_TYPE_LABELS],
      value,
      platform: null,
      source: null,
    };
  }
  // A reserved source's export type: no build collects it, so the server reports no rows for it. Should it ever
  // report some, the export is still offered, under its wire name.
  return { label: value, value, platform: null, source: null };
}

/** Every export type in the generated order, with the source it belongs to. */
export const PARTICIPANT_DATA_TYPE_OPTIONS: ReadonlyArray<ParticipantDataTypeOption> =
  PARTICIPANT_DATA_TYPES.map(dataTypeOption);

/** The export types the study has rows for, in the generated order. */
export function participantDataTypesForAvailability(types: readonly ParticipantDataType[]) {
  const available = new Set(types);
  return PARTICIPANT_DATA_TYPE_OPTIONS.filter(({ value }) => available.has(value));
}
