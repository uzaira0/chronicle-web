import { PARTICIPANT_DATA_TYPES, type ParticipantDataType } from '@/generated/chronicle-contracts';
import {
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  type CollectionSourceId,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
} from '@/lib/study-constants';

// Files the server puts together, shared tables and the survey use download labels. A single-source download uses the
// source label.
const DOWNLOAD_LABELS: Partial<Record<ParticipantDataType, string>> = {
  AndroidCombinedUsage: 'Combined Usage File',
  AndroidOriginalChronicleUsage: 'Original Chronicle File',
  AndroidSensorAvailability: 'Hardware Sensor List',
  AndroidSensor: 'Hardware Sensors',
  IosScreenTime15Min: '15-Minute Screen Time',
  AppUsageSurvey: 'App Usage Survey',
  StudyDates: 'Study Dates',
  EnrolledDevices: 'Enrolled Phones',
  DeviceSharing: 'Device Sharing Status',
  ParticipantHistory: 'Participant History',
  StudyTeamNotes: 'Study Team Notes',
  ServerAvailability: 'Server Availability',
};

/** The platform of a download no single source owns, from its name: Android and Ios files belong to that platform. */
function platformOfName(value: ParticipantDataType): CollectionPlatform | null {
  if (value.startsWith('Android')) return 'android';
  if (value.startsWith('Ios')) return 'ios';
  return null;
}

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
    platform: group?.[0]?.platform ?? platformOfName(value),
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
