// Canonical domain value sets (collection source ids, their platform, API, permission, options, builds,
// defaults, export types, feature ids, sensor types) come from the generated LinkML contract module. This file
// owns ONLY web presentation: labels, plain-words descriptions, grouping, and which values the UI offers.
import {
  type ActiveAndroidCollectionSource,
  type ActiveIosCollectionSource,
  ANDROID_COLLECTION_SOURCE,
  ANDROID_COLLECTION_SOURCE_CONTRACTS,
  ANDROID_SENSOR_MAPPINGS,
  type ANDROID_UPLOAD_ISSUE_CATEGORIES,
  type AndroidCollectionSource,
  type AndroidFlavour,
  type AndroidSensorType,
  COLLECTION_DEFAULT_INTERVAL_SECONDS,
  COLLECTION_DEFAULT_IOS_KEEP_RUNNING_WITH_LOCATION,
  COLLECTION_DEFAULT_IOS_PEDOMETER_BIN_SECONDS,
  COLLECTION_DEFAULT_IOS_SOUND_PERIOD_SECONDS,
  COLLECTION_DEFAULT_IOS_SOUND_WINDOW_SECONDS,
  COLLECTION_DEFAULT_IOS_USER_IDENTIFICATION_THRESHOLD_MINUTES,
  COLLECTION_DEFAULT_SENSOR_DUTY_ACTIVE_SECONDS,
  COLLECTION_DEFAULT_SENSOR_DUTY_PERIOD_SECONDS,
  COLLECTION_DEFAULT_SENSOR_RATE_HZ,
  type CollectionPlatform,
  type CollectionPrivacyClass,
  HEALTH_CONNECT_RECORD_TYPES as HEALTH_CONNECT_RECORD_TYPE_IDS,
  type HealthConnectRecordType,
  INTERVAL_GATED_ANDROID_COLLECTION_SOURCES,
  IOS_COLLECTION_SOURCE,
  IOS_COLLECTION_SOURCE_CONTRACTS,
  type IosBuild,
  type IosCollectionSource,
  type ParticipantDataType,
  STUDY_DEFAULT_WITHDRAWAL_MODE,
  type StudyFeature,
  type WithdrawalMode,
} from '@/generated/chronicle-contracts';

// The study features the web UI offers as toggles. Web-owned selection (presentation),
// but every literal must be a generated StudyFeature — `satisfies` breaks the build if
// the contract renames or drops one.
// Each collection source under CHRONICLE_DATA_COLLECTION carries its own policy and
// participant consent.
const OFFERED_STUDY_FEATURES = [
  'CHRONICLE_DATA_COLLECTION',
  'CHRONICLE_SURVEYS',
  'TIME_USE_DIARY',
] as const satisfies readonly StudyFeature[];

export type StudyModule = (typeof OFFERED_STUDY_FEATURES)[number];

// Web-owned labels for the offered study features (exhaustive by construction).
// "Data collection", not "Android data collection": the DataCollection setting has an
// android section and an ios section.
const STUDY_FEATURE_LABELS: Record<StudyModule, string> = {
  CHRONICLE_DATA_COLLECTION: 'Data collection',
  CHRONICLE_SURVEYS: 'Custom surveys',
  TIME_USE_DIARY: 'Time use diary',
};

export const STUDY_FEATURES: ReadonlyArray<{ label: string; value: StudyModule }> = OFFERED_STUDY_FEATURES.map(
  (value) => ({ label: STUDY_FEATURE_LABELS[value], value }),
);

// Labels for the generated HealthConnectRecordType wire ids (exhaustive over the ontology's list).
// The values sent to the server stay the generated lowercase snake_case ids, in ontology order.
const HEALTH_CONNECT_RECORD_TYPE_LABELS: Record<HealthConnectRecordType, string> = {
  steps: 'Steps',
  distance: 'Distance',
  heart_rate: 'Heart rate',
  total_calories_burned: 'Total calories burned',
  active_calories_burned: 'Active calories burned',
  floors_climbed: 'Floors climbed',
  resting_heart_rate: 'Resting heart rate',
  oxygen_saturation: 'Oxygen saturation',
  respiratory_rate: 'Respiratory rate',
  sleep: 'Sleep sessions and stages',
  exercise: 'Exercise sessions',
  heart_rate_variability: 'Heart-rate variability',
  body_temperature: 'Body temperature',
  skin_temperature: 'Skin temperature',
};

export type { HealthConnectRecordType };

export const HEALTH_CONNECT_RECORD_TYPES: ReadonlyArray<{ label: string; value: HealthConnectRecordType }> =
  HEALTH_CONNECT_RECORD_TYPE_IDS.map((value) => ({ label: HEALTH_CONNECT_RECORD_TYPE_LABELS[value], value }));

export function isKnownHealthConnectRecordType(value: string): value is HealthConnectRecordType {
  return Object.hasOwn(HEALTH_CONNECT_RECORD_TYPE_LABELS, value);
}

export function healthConnectRecordTypeLabel(value: string): string {
  return isKnownHealthConnectRecordType(value)
    ? HEALTH_CONNECT_RECORD_TYPE_LABELS[value]
    : value
        .replace(/_/g, ' ')
        .toLowerCase()
        .replace(/\b\w/g, (character) => character.toUpperCase());
}

// ---------------------------------------------------------------------------------------------------------------
// Collection sources: one platform API each (docs/design/per-platform-collection-sources.md). A study's
// DataCollection setting has an android section and an ios section, and each accepts only its own platform's ids.
// ---------------------------------------------------------------------------------------------------------------

export type { AndroidCollectionSource, AndroidFlavour, CollectionPlatform, IosBuild, IosCollectionSource };

/** A source the dashboard offers: an active source of either platform. The id prefix names the platform. */
export type CollectionSourceId = ActiveAndroidCollectionSource | ActiveIosCollectionSource;
export type { ActiveAndroidCollectionSource, ActiveIosCollectionSource };

type ActiveAndroidContract = Extract<(typeof ANDROID_COLLECTION_SOURCE_CONTRACTS)[number], { readonly active: true }>;
type ActiveIosContract = Extract<(typeof IOS_COLLECTION_SOURCE_CONTRACTS)[number], { readonly active: true }>;

/** The ontology options an active Android source accepts. Each one has a form control (collection-fields.tsx). */
export type OfferedAndroidOption = ActiveAndroidContract['options'][number];
/** The ontology options an active iOS source accepts. Each one has a form control (collection-fields.tsx). */
export type OfferedIosOption = ActiveIosContract['options'][number];

/** The build of each platform that ships publicly: Google Play ships the open flavour; the App Store build. */
export const PUBLIC_BUILDS = { android: 'open', ios: 'app_store' } as const satisfies {
  android: AndroidFlavour;
  ios: IosBuild;
};

// The collapsible group labels, in render order, inside each platform section of the study form.
export const COLLECTION_SOURCE_GROUP_ORDER = [
  'Usage & Behavior',
  'Audio',
  'Device State',
  'Health',
  'Diagnostics & Capability',
  'Hardware Sensors',
] as const;
export type CollectionSourceGroup = (typeof COLLECTION_SOURCE_GROUP_ORDER)[number];

type SourcePresentation = {
  readonly value: CollectionSourceId;
  /** The source's name. */
  readonly label: string;
  /** What one row records, in plain words. */
  readonly records: string;
  /** The platform feature it reads, in plain words (the exact API is the contract's `api`). */
  readonly feature: string;
  /** What the participant grants, in plain words; null when the contract's permission is None. */
  readonly permission: string | null;
  readonly group: CollectionSourceGroup;
  /**
   * An operational source the study cannot switch off: the Google Play and Amazon apps refuse to enroll a study
   * that does not disclose it, and the server rejects the write too. Rendered as "Always on" in the form.
   */
  readonly alwaysOn?: true;
};

const USAGE_ACCESS = 'Usage access, turned on in Android settings';
const NOTIFICATION_ACCESS = 'Notification access for Chronicle, turned on in Android settings';
const ANDROID_USAGE_HISTORY = 'Android app usage history';
const ANDROID_HARDWARE_SENSOR = 'Android hardware sensor';
const PHYSICAL_ACTIVITY = 'Physical activity';
const MOTION_AND_FITNESS = 'Motion & Fitness';

// Web-owned presentation for each active source of each platform: name, what one row records, the platform
// feature in plain words, the permission in plain words and the form group. Canonical facts (platform, API,
// builds, options, defaults, privacy class, export type) are joined in from the generated contract below and
// never hand-written here. Order does not matter: sources render in the generated contract order.
const COLLECTION_SOURCE_PRESENTATION = [
  {
    value: ANDROID_COLLECTION_SOURCE.USAGE_EVENTS,
    label: 'App usage events',
    records:
      'Each app moving to or from the foreground, and each screen on, screen off, lock and unlock, with its time.',
    feature: ANDROID_USAGE_HISTORY,
    permission: USAGE_ACCESS,
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.USAGE_EVENTS_ACTIVITY_CLASS,
    label: 'In-app screen names',
    records: 'The name of the screen open inside the app, added to each app usage event. Never the text on the screen.',
    feature: ANDROID_USAGE_HISTORY,
    permission: USAGE_ACCESS,
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.DEVICE_LIFECYCLE,
    label: 'Device lifecycle',
    records:
      'Charger connected or disconnected, battery low or okay, low memory, battery saver on or off, and network connected or disconnected, plus a snapshot of these at startup, app open and each sync.',
    feature: 'Android system events for power, battery, memory and network',
    permission: null,
    group: 'Device State',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.USER_IDENTIFICATION,
    label: 'User identification',
    records:
      'Who is using the phone, answered by the participant on a prompt after each unlock. The answer labels the app usage that follows.',
    feature: 'A Chronicle notification after each unlock',
    permission: 'Notifications',
    group: 'Diagnostics & Capability',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.UPLOAD_DIAGNOSTICS,
    label: 'Upload diagnostics',
    records: 'Daily counts of upload, queue and capture problems, and why the app last stopped. No participant data.',
    feature: 'Android app exit history and Chronicle’s own upload counts',
    permission: null,
    group: 'Diagnostics & Capability',
    alwaysOn: true,
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_AVAILABILITY,
    label: 'Sensor availability',
    records: 'Which sensors the phone has, plus its screen size, pixel density and rotation.',
    feature: 'Android sensor and display information',
    permission: null,
    group: 'Diagnostics & Capability',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.QUESTIONNAIRE,
    label: 'Questionnaire reminders',
    records:
      'No data rows. Reminders that open the study’s questionnaire; the answers are saved by the questionnaire form.',
    feature: 'Android alarms and notifications',
    permission: 'Notifications',
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.BATTERY,
    label: 'Battery',
    records:
      'Battery level, charging status, charger type, health, temperature and voltage, once per collection interval.',
    feature: 'Android battery status',
    permission: null,
    group: 'Device State',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_ACCELEROMETER,
    label: 'Accelerometer',
    records: 'Device motion and acceleration along 3 axes.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_GYROSCOPE,
    label: 'Gyroscope',
    records: 'Rotation and angular velocity.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_MAGNETOMETER,
    label: 'Magnetometer',
    records: 'Magnetic field and compass heading.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_GRAVITY,
    label: 'Gravity sensor',
    records: 'The direction and magnitude of gravity.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_LINEAR_ACCELERATION,
    label: 'Linear acceleration',
    records: 'Acceleration with gravity removed.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_ROTATION_VECTOR,
    label: 'Rotation vector',
    records: 'The device’s orientation in space.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_STEP_COUNTER,
    label: 'Step counter',
    records: 'The number of steps taken.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: PHYSICAL_ACTIVITY,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_LIGHT,
    label: 'Light sensor',
    records: 'The ambient light level around the device.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_PROXIMITY,
    label: 'Proximity sensor',
    records: 'Whether something is near the screen.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_SIGNIFICANT_MOTION,
    label: 'Significant motion',
    records: 'When the device undergoes significant motion.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_TILT_DETECTOR,
    label: 'Tilt detector',
    records: 'When the device is tilted.',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SENSOR_SCREEN_ORIENTATION,
    label: 'Screen orientation',
    records: 'The screen orientation (portrait or landscape).',
    feature: ANDROID_HARDWARE_SENSOR,
    permission: null,
    group: 'Hardware Sensors',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.ACCESSIBILITY_INTERACTION,
    label: 'Interaction events',
    records:
      'Taps, long presses, scrolls, focus and selection: the element’s role, its position on the screen and the app. Never any text.',
    feature: 'Chronicle’s accessibility service',
    permission: 'Accessibility access for Chronicle, turned on in Android settings',
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.AUDIO_ACTIVITY,
    label: 'Audio status',
    records:
      'Which app plays audio, the playback state, the output (such as headphones), the volume and calls. Never the microphone.',
    feature: 'Android audio and media session status',
    permission: NOTIFICATION_ACCESS,
    group: 'Audio',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.AUDIO_CONTENT,
    label: 'Audio metadata',
    records: 'Title, artist, album and length of the media the participant plays. Never the audio itself.',
    feature: 'Android active media sessions',
    permission: NOTIFICATION_ACCESS,
    group: 'Audio',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.NOTIFICATION_ACTIVITY,
    label: 'Notification activity',
    records:
      'Each notification posted or removed: the app, its category, its importance and whether it is ongoing. Never its text or title.',
    feature: 'Chronicle’s notification listener',
    permission: NOTIFICATION_ACCESS,
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.SLEEP_SEGMENTS,
    label: 'Sleep',
    records: 'Sleep periods, and how confident the phone is about each sleep reading.',
    feature: 'Google Play services sleep detection',
    permission: PHYSICAL_ACTIVITY,
    group: 'Health',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.ACTIVITY_RECOGNITION,
    label: 'Activity recognition',
    records: 'The start and end of being still, walking, running, on foot, cycling or in a vehicle.',
    feature: 'Google Play services activity detection',
    permission: PHYSICAL_ACTIVITY,
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.HEALTH_CONNECT,
    label: 'Health Connect',
    records:
      'Health Connect records of the types selected below, written there by the participant’s own apps and devices. Nothing is written back.',
    feature: 'Android Health Connect',
    permission: 'Health Connect read access for each selected record type, and reading in the background',
    group: 'Health',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.CONNECTIVITY,
    label: 'Connectivity',
    records:
      'The network type (Wi-Fi or mobile) and whether it is metered and working, once per collection interval. No network names or addresses.',
    feature: 'Android network status',
    permission: null,
    group: 'Device State',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.APP_NETWORK_USAGE,
    label: 'App network usage',
    records:
      'Bytes each app sent and received over Wi-Fi and mobile data, per collection interval. Never contents or destinations.',
    feature: 'Android network usage statistics',
    permission: USAGE_ACCESS,
    group: 'Usage & Behavior',
  },
  {
    value: ANDROID_COLLECTION_SOURCE.DEVICE_SETTINGS,
    label: 'Device settings',
    records:
      'Display, sound, Do Not Disturb, power, temperature, accessibility, location switch and storage settings, once per collection interval.',
    feature: 'Android system settings',
    permission: null,
    group: 'Device State',
  },
  {
    value: IOS_COLLECTION_SOURCE.SCREEN_TIME,
    label: 'Screen Time',
    records: 'Hourly Screen Time for each app, website, category and the whole phone.',
    feature: 'Apple Screen Time',
    permission: 'Screen Time access',
    group: 'Usage & Behavior',
  },
  {
    value: IOS_COLLECTION_SOURCE.SCREEN_STATE,
    label: 'Screen and lock state',
    records:
      'Each time the display turns on or off and the phone locks or unlocks, plus rows marking when monitoring started and stopped.',
    feature: 'iOS lock and display notifications',
    permission: 'Location: Always, asked only while “Keep running with location” is on',
    group: 'Device State',
  },
  {
    value: IOS_COLLECTION_SOURCE.MOTION_ACTIVITY,
    label: 'Motion activity',
    records:
      'Periods of being stationary, walking, running, in a vehicle or cycling, with confidence, from the phone’s last 7 days.',
    feature: 'Apple Core Motion activity history',
    permission: MOTION_AND_FITNESS,
    group: 'Usage & Behavior',
  },
  {
    value: IOS_COLLECTION_SOURCE.PEDOMETER,
    label: 'Pedometer',
    records: 'Steps, distance, floors climbed and pace for each time bin.',
    feature: 'Apple Core Motion pedometer',
    permission: MOTION_AND_FITNESS,
    group: 'Hardware Sensors',
  },
  {
    value: IOS_COLLECTION_SOURCE.BATTERY,
    label: 'Battery',
    records: 'Battery level, charging state and Low Power Mode, each time one of them changes.',
    feature: 'iOS battery status',
    permission: null,
    group: 'Device State',
  },
  {
    value: IOS_COLLECTION_SOURCE.NETWORK_PATH,
    label: 'Network path',
    records:
      'Whether the phone is online, which connections it uses (Wi-Fi, cellular, wired) and whether the connection is expensive or constrained, each time this changes.',
    feature: 'Apple network path monitor',
    permission: null,
    group: 'Device State',
  },
  {
    value: IOS_COLLECTION_SOURCE.SOUND_CLASSIFICATION,
    label: 'Sound classification',
    records:
      'Labels for the kinds of sound heard (such as speech, music or traffic), with confidence, for short microphone windows. No audio is kept.',
    feature: 'Apple Sound Analysis, on the phone',
    permission: 'Microphone; the sound is classified on the phone and never kept',
    group: 'Audio',
  },
  {
    value: IOS_COLLECTION_SOURCE.USER_IDENTIFICATION,
    label: 'User identification',
    records:
      'Who is using the phone, answered by the participant on an in-app prompt after a set amount of use, from a Shortcuts action, or when they choose.',
    feature: 'A Chronicle prompt',
    permission: 'Notifications, and Screen Time access for the usage trigger',
    group: 'Diagnostics & Capability',
  },
] as const satisfies ReadonlyArray<SourcePresentation>;

// Compile-time exhaustiveness: every active source id of either platform in the generated contract must have a
// presentation entry above (and, being typed CollectionSourceId, no reserved or unknown id can appear).
type PresentedSourceId = (typeof COLLECTION_SOURCE_PRESENTATION)[number]['value'];
type AssertNever<T extends never> = T;
/** @public Compile-time proof that every active Android and iOS source has presentation. */
export type _EveryActiveSourceHasPresentation = AssertNever<Exclude<CollectionSourceId, PresentedSourceId>>;

// Web-owned labels for every generated privacy class (exhaustive over the contract's union).
const PRIVACY_CLASS_LABELS: Record<CollectionPrivacyClass, string> = {
  BEHAVIORAL_METADATA: 'Behavioral metadata',
  DEVICE_STATE_METADATA: 'Device-state metadata',
  PHYSICAL_TELEMETRY: 'Physical telemetry',
  LOCAL_PARTICIPANT_LABEL: 'Local participant label',
  OPERATIONAL_DIAGNOSTICS: 'Operational diagnostics',
  DEVICE_CAPABILITY: 'Device capability',
  MEDIA_CONTENT: 'Media content',
  INTERACTION_METADATA: 'Interaction metadata',
  GAZE_TELEMETRY: 'Gaze telemetry',
  SCREEN_CONTENT: 'Screen content',
  PRECISE_LOCATION: 'Precise location',
  HEALTH_METRICS: 'Health metrics',
  COMMUNICATION_METADATA: 'Communication metadata',
};

/** A privacy class's English label: the catalog source a language table overrides. */
export function privacyClassLabel(privacyClass: CollectionPrivacyClass): string {
  return PRIVACY_CLASS_LABELS[privacyClass];
}

type SourceDescriptorBase = Omit<SourcePresentation, 'value' | 'alwaysOn'> & {
  readonly alwaysOn: boolean;
  /** The exact platform API, from the ontology. */
  readonly api: string;
  readonly consentGated: boolean;
  readonly defaultEnabled: boolean;
  /** Hardware or an OS service some phones lack: a build that collects it may still report it unavailable. */
  readonly deviceDependent: boolean;
  /** The download for the source's table; null for a source that uploads no rows. */
  readonly exportType: ParticipantDataType | null;
  readonly privacyClass: CollectionPrivacyClass;
  /**
   * Whether the source can be Required. Only consent-gated sources can: the server counts a required decline
   * only for them (CollectionSettings effectiveRequiredSources), so Required is not offered for the others.
   */
  readonly requiredAllowed: boolean;
  /** Whether the platform's public build (PUBLIC_BUILDS) collects it. */
  readonly publicBuild: boolean;
};

export type AndroidSourceDescriptor = SourceDescriptorBase & {
  readonly platform: 'android';
  readonly value: ActiveAndroidCollectionSource;
  /** The Android flavours that collect it (the ontology's `flavours`). */
  readonly builds: readonly AndroidFlavour[];
  readonly options: readonly OfferedAndroidOption[];
  /** The one hardware sensor an android_sensor_* source samples; null for every other source. */
  readonly sensorType: AndroidSensorType | null;
  readonly sensorSampling: ActiveAndroidContract['sensorSampling'];
};

export type IosSourceDescriptor = SourceDescriptorBase & {
  readonly platform: 'ios';
  readonly value: ActiveIosCollectionSource;
  /** The iOS builds that collect it (the ontology's `builds`). */
  readonly builds: readonly IosBuild[];
  readonly options: readonly OfferedIosOption[];
};

export type CollectionSourceDescriptor = AndroidSourceDescriptor | IosSourceDescriptor;

const PRESENTATION_BY_SOURCE = new Map<string, SourcePresentation>(
  COLLECTION_SOURCE_PRESENTATION.map((presentation) => [presentation.value, presentation]),
);

function presentationOf(id: CollectionSourceId) {
  const presentation = PRESENTATION_BY_SOURCE.get(id);
  if (!presentation) throw new Error(`[study-constants] no presentation for collection source '${id}'`);
  const { alwaysOn, value: _value, ...rest } = presentation;
  return { ...rest, alwaysOn: alwaysOn ?? false };
}

function descriptorBase(contract: ActiveAndroidContract | ActiveIosContract, publicBuild: boolean) {
  return {
    ...presentationOf(contract.id),
    api: contract.api,
    consentGated: contract.consentGated,
    defaultEnabled: contract.defaultEnabled,
    deviceDependent: contract.deviceDependent,
    exportType: contract.exportType,
    privacyClass: contract.privacyClass,
    requiredAllowed: contract.consentGated,
    publicBuild,
  };
}

const isActiveAndroid = (
  contract: (typeof ANDROID_COLLECTION_SOURCE_CONTRACTS)[number],
): contract is ActiveAndroidContract => contract.active;
const isActiveIos = (contract: (typeof IOS_COLLECTION_SOURCE_CONTRACTS)[number]): contract is ActiveIosContract =>
  contract.active;

const SENSOR_DISPLAY_ORDER = new Map<string, number>(
  ANDROID_SENSOR_MAPPINGS.map((mapping) => [mapping.collectionSource, mapping.displayOrder]),
);

// Android sources in the generated contract order, the per-sensor sources by the generated displayOrder (the
// contract owns sensor relevance order). Array.prototype.sort is stable, so non-sensors keep contract order.
export const OFFERED_ANDROID_SOURCES: ReadonlyArray<AndroidSourceDescriptor> =
  ANDROID_COLLECTION_SOURCE_CONTRACTS.filter(isActiveAndroid)
    .map(
      (contract): AndroidSourceDescriptor => ({
        ...descriptorBase(contract, (contract.flavours as readonly AndroidFlavour[]).includes(PUBLIC_BUILDS.android)),
        platform: 'android',
        value: contract.id,
        builds: contract.flavours,
        options: contract.options,
        sensorType: contract.androidSensorType,
        sensorSampling: contract.sensorSampling,
      }),
    )
    .sort(
      (left, right) => (SENSOR_DISPLAY_ORDER.get(left.value) ?? -1) - (SENSOR_DISPLAY_ORDER.get(right.value) ?? -1),
    );

// iOS sources in the generated contract order.
export const OFFERED_IOS_SOURCES: ReadonlyArray<IosSourceDescriptor> = IOS_COLLECTION_SOURCE_CONTRACTS.filter(
  isActiveIos,
).map(
  (contract): IosSourceDescriptor => ({
    ...descriptorBase(contract, (contract.builds as readonly IosBuild[]).includes(PUBLIC_BUILDS.ios)),
    platform: 'ios',
    value: contract.id,
    builds: contract.builds,
    options: contract.options,
  }),
);

/** The offered sources of each platform: a section accepts only its own platform's ids. */
export const OFFERED_SOURCES: {
  readonly android: typeof OFFERED_ANDROID_SOURCES;
  readonly ios: typeof OFFERED_IOS_SOURCES;
} = { android: OFFERED_ANDROID_SOURCES, ios: OFFERED_IOS_SOURCES };

export const COLLECTION_PLATFORM_ORDER = ['android', 'ios'] as const satisfies readonly CollectionPlatform[];

const SOURCE_BY_ID = new Map<string, CollectionSourceDescriptor>(
  [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES].map((source) => [source.value, source]),
);

/** The offered source with this id, or undefined for a reserved or unknown id. */
export function collectionSource(id: string): CollectionSourceDescriptor | undefined {
  return SOURCE_BY_ID.get(id);
}

/** The platform an id belongs to: every source id starts with its platform. Null for an id of neither. */
export function collectionSourcePlatform(id: string): CollectionPlatform | null {
  if (id.startsWith('android_')) return 'android';
  if (id.startsWith('ios_')) return 'ios';
  return null;
}

/** A source's stored entry in its platform section, as read; only the fields the read views need are typed. */
export type StoredSourceSetting = { enabled?: boolean; required?: boolean } & Record<string, unknown>;

/** Enabled as the device reads it: an entry's own `enabled`, else the ontology default for an omitted source. */
export function collectionSourceEnabled(
  source: Pick<CollectionSourceDescriptor, 'defaultEnabled'>,
  stored: StoredSourceSetting | undefined,
): boolean {
  return stored?.enabled ?? source.defaultEnabled;
}

/** Required as the server counts it: enabled, consent-gated and marked required. */
export function collectionSourceRequired(
  source: Pick<CollectionSourceDescriptor, 'defaultEnabled' | 'requiredAllowed'>,
  stored: StoredSourceSetting | undefined,
): boolean {
  return source.requiredAllowed && collectionSourceEnabled(source, stored) && stored?.required === true;
}

// Default option values, as form strings (generated from the LinkML contract's COLLECTION_DEFAULT_* constants).
export const DEFAULT_SENSOR_RATE_HZ = String(COLLECTION_DEFAULT_SENSOR_RATE_HZ);
export const DEFAULT_SENSOR_DUTY_ACTIVE = String(COLLECTION_DEFAULT_SENSOR_DUTY_ACTIVE_SECONDS);
export const DEFAULT_SENSOR_DUTY_PERIOD = String(COLLECTION_DEFAULT_SENSOR_DUTY_PERIOD_SECONDS);
export const DEFAULT_COLLECTION_INTERVAL_SECONDS = String(COLLECTION_DEFAULT_INTERVAL_SECONDS);
export const DEFAULT_IOS_PEDOMETER_BIN_SECONDS = String(COLLECTION_DEFAULT_IOS_PEDOMETER_BIN_SECONDS);
export const DEFAULT_IOS_SOUND_WINDOW_SECONDS = String(COLLECTION_DEFAULT_IOS_SOUND_WINDOW_SECONDS);
export const DEFAULT_IOS_SOUND_PERIOD_SECONDS = String(COLLECTION_DEFAULT_IOS_SOUND_PERIOD_SECONDS);
export const DEFAULT_IOS_USER_IDENTIFICATION_THRESHOLD_MINUTES = String(
  COLLECTION_DEFAULT_IOS_USER_IDENTIFICATION_THRESHOLD_MINUTES,
);
export const DEFAULT_IOS_KEEP_RUNNING_WITH_LOCATION: boolean = COLLECTION_DEFAULT_IOS_KEEP_RUNNING_WITH_LOCATION;

// The Android sources whose collection interval (collectionCadence.intervalSeconds) the phone honors. Only these get
// the "Collection interval" control. Read from the ontology's intervalGated annotation, as Android's
// ExpansionPullSchedule.INTERVAL_GATED_SOURCES is.
export const INTERVAL_CONFIGURABLE_SOURCES: ReadonlySet<AndroidCollectionSource> = new Set<AndroidCollectionSource>(
  INTERVAL_GATED_ANDROID_COLLECTION_SOURCES,
);

// Web-owned display labels for Android sensor types (exhaustive over the generated
// AndroidSensorType union, including retired vendor sensors that are never offered).
const ANDROID_SENSOR_LABELS: Record<AndroidSensorType, string> = {
  accelerometer: 'Accelerometer',
  gyroscope: 'Gyroscope',
  magnetometer: 'Magnetometer',
  gravity: 'Gravity',
  linearAcceleration: 'Linear Acceleration',
  rotationVector: 'Rotation Vector',
  stepCounter: 'Step Counter',
  light: 'Light',
  proximity: 'Proximity',
  significantMotion: 'Significant Motion',
  tiltDetector: 'Tilt Detector',
  screenOrientation: 'Screen Orientation',
};

// Active sensors in generated relevance order (ANDROID_SENSOR_MAPPINGS.displayOrder).
export const ANDROID_SENSOR_TYPES: ReadonlyArray<{ label: string; value: AndroidSensorType }> =
  ANDROID_SENSOR_MAPPINGS.slice()
    .sort((left, right) => left.displayOrder - right.displayOrder)
    .map((mapping) => ({
      label: ANDROID_SENSOR_LABELS[mapping.androidSensorType],
      value: mapping.androidSensorType,
    }));

export type { WithdrawalMode };
export const DEFAULT_WITHDRAWAL_MODE: WithdrawalMode = STUDY_DEFAULT_WITHDRAWAL_MODE;
export const DEFAULT_STUDY_TIME_ZONE = 'UTC';

export const STUDY_SETTING_CLASSES = {
  AppUsageSurvey: 'com.openlattice.chronicle.study.AppUsageSurveySetting',
  Withdrawal: 'com.openlattice.chronicle.study.StudyWithdrawalSetting',
  TimeUseDiary: 'com.openlattice.chronicle.timeusediary.TimeUseDiarySettings',
  DataCollection: 'com.openlattice.chronicle.collection.CollectionSettings',
  ParticipantPolicy: 'com.openlattice.chronicle.study.StudyParticipantPolicy',
} as const;

// Android diagnostics module families, in the phone's Uploads-screen wording
// (uploads_issue_family_*), for the participants page filter.
export const ANDROID_DIAGNOSTIC_FAMILIES: ReadonlyArray<{ label: string; value: string }> = [
  { value: 'USAGE_LIFECYCLE', label: 'Usage/lifecycle' },
  { value: 'BATTERY', label: 'Battery' },
  { value: 'DEVICE_TELEMETRY', label: 'Device telemetry' },
  { value: 'SENSOR', label: 'Sensors' },
  { value: 'APP_RUNTIME', label: 'App runtime' },
  { value: 'INTERACTION', label: 'Interaction' },
  { value: 'AUDIO_ACTIVITY', label: 'Audio activity' },
  { value: 'AUDIO_CONTENT', label: 'Audio content' },
  { value: 'NOTIFICATION', label: 'Notifications' },
  { value: 'SLEEP', label: 'Sleep' },
  { value: 'ACTIVITY_RECOGNITION', label: 'Activity recognition' },
  { value: 'HEALTH', label: 'Health' },
  { value: 'CONNECTIVITY', label: 'Connectivity' },
  { value: 'APP_NETWORK', label: 'App network usage' },
  { value: 'DEVICE_SETTINGS', label: 'Device settings' },
  { value: 'LOCAL_STORE', label: 'Local storage' },
];

// Android diagnostics issue codes in the phone's Uploads-screen wording (uploads_issue_*),
// exhaustive over the generated code list.
const ANDROID_UPLOAD_ISSUE_LABELS: Record<keyof typeof ANDROID_UPLOAD_ISSUE_CATEGORIES, string> = {
  DESTINATION_MISSING: 'Destination missing',
  DESTINATION_IDENTITY_MISMATCH: 'Destination identity mismatch',
  DESTINATION_SOURCE_DEVICE_MISSING: 'Source device missing',
  DESTINATION_SETUP_INCOMPLETE: 'Enrollment setup incomplete',
  DESTINATION_DISABLED: 'Destination disabled',
  DESTINATION_NONCANONICAL: 'Destination address rejected',
  DESTINATION_CREDENTIAL_INCOMPLETE: 'Destination credential incomplete',
  HTTP_SERVER_ERROR: 'Server error',
  HTTP_CLIENT_ERROR: 'Request rejected',
  TIMEOUT: 'Connection timed out',
  DNS_FAILURE: 'Server address unavailable',
  TLS_FAILURE: 'Secure connection failed',
  CONNECTION_FAILURE: 'Connection failed',
  UPLOAD_FAILURE: 'Upload failed',
  APP_CRASH: 'App crash',
  APP_CRASH_NATIVE: 'Native app crash',
  APP_ANR: 'App not responding',
  SAMPLE_QUARANTINED: 'Sample quarantined',
  USAGE_HISTORY_EXPIRED: 'Usage coverage unknown',
  LOCAL_BUFFER_OVERFLOW: 'Local buffer full',
  LOCAL_REQUEUE_OVERFLOW: 'Local retry buffer full',
  LOCAL_WRITE_FAILED: 'Local write failed',
  LOCAL_SHUTDOWN_DROPPED: 'Sample dropped during shutdown',
  COLLECTION_GATE_DROPPED: 'Collection unavailable',
  MODULE_POLICY_ERASED: 'Data removed by module policy',
  DIRECT_BOOT_CAPACITY_DROPPED: 'Before-unlock buffer full',
  DIRECT_BOOT_CORRUPT_RECORD: 'Before-unlock record unreadable',
  COLLECTION_PAUSED_STORAGE: 'Collection paused for storage',
  COLLECTION_ACCESS_MISSING: 'Collection access missing',
  UNRECOGNIZED_ISSUE: 'Unrecognized issue',
};

export const ANDROID_UPLOAD_ISSUES: ReadonlyArray<{ label: string; value: string }> = Object.entries(
  ANDROID_UPLOAD_ISSUE_LABELS,
).map(([value, label]) => ({ label, value }));
