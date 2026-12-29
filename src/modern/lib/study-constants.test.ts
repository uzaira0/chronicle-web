import { describe, expect, it } from 'bun:test';

import {
  ACTIVE_ANDROID_COLLECTION_SOURCES,
  ACTIVE_IOS_COLLECTION_SOURCES,
  ANDROID_COLLECTION_SOURCE,
  ANDROID_COLLECTION_SOURCE_CONTRACTS,
  ANDROID_FLAVOURS_SOURCES,
  ANDROID_SENSOR_MAPPINGS,
  CONSENT_GATED_ANDROID_COLLECTION_SOURCES,
  CONSENT_GATED_IOS_COLLECTION_SOURCES,
  STUDY_FEATURES as CONTRACT_STUDY_FEATURES,
  DEFAULT_ENABLED_ANDROID_COLLECTION_SOURCES,
  DEFAULT_ENABLED_IOS_COLLECTION_SOURCES,
  INTERVAL_GATED_ANDROID_COLLECTION_SOURCES,
  IOS_BUILDS_SOURCES,
  IOS_COLLECTION_SOURCE_CONTRACTS,
  PARTICIPANT_DATA_TYPES,
} from '../generated/chronicle-contracts';
import {
  ANDROID_SENSOR_TYPES,
  COLLECTION_SOURCE_GROUP_ORDER,
  type CollectionSourceDescriptor,
  collectionSource,
  collectionSourceEnabled,
  collectionSourcePlatform,
  collectionSourceRequired,
  DEFAULT_COLLECTION_INTERVAL_SECONDS,
  INTERVAL_CONFIGURABLE_SOURCES,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
  OFFERED_SOURCES,
  STUDY_FEATURES,
  type StudyModule,
} from './study-constants';

const CONTRACTS = new Map<string, { permission: string; options: readonly string[]; table: string | null }>(
  [...ANDROID_COLLECTION_SOURCE_CONTRACTS, ...IOS_COLLECTION_SOURCE_CONTRACTS].map((contract) => [
    contract.id,
    contract,
  ]),
);
const ALL_OFFERED: readonly CollectionSourceDescriptor[] = [...OFFERED_ANDROID_SOURCES, ...OFFERED_IOS_SOURCES];
const ids = (sources: readonly { value: string }[]) => sources.map((source) => source.value).sort();

describe('offered collection sources, per platform', () => {
  it('each platform offers exactly its active generated sources, and only its own ids', () => {
    expect(ids(OFFERED_ANDROID_SOURCES)).toEqual([...ACTIVE_ANDROID_COLLECTION_SOURCES].sort());
    expect(ids(OFFERED_IOS_SOURCES)).toEqual([...ACTIVE_IOS_COLLECTION_SOURCES].sort());
    for (const source of OFFERED_ANDROID_SOURCES) {
      expect(source.platform).toBe('android');
      expect(source.value.startsWith('android_')).toBe(true);
    }
    for (const source of OFFERED_IOS_SOURCES) {
      expect(source.platform).toBe('ios');
      expect(source.value.startsWith('ios_')).toBe(true);
    }
    expect(OFFERED_SOURCES).toEqual({ android: OFFERED_ANDROID_SOURCES, ios: OFFERED_IOS_SOURCES });
  });

  it('never offers a reserved source', () => {
    const reserved = [...ANDROID_COLLECTION_SOURCE_CONTRACTS, ...IOS_COLLECTION_SOURCE_CONTRACTS]
      .filter((contract) => !contract.active)
      .map((contract) => contract.id);
    expect(reserved.length).toBeGreaterThan(0);
    for (const id of reserved) expect(collectionSource(id)).toBeUndefined();
  });

  it('every source has a name, what one row records and the platform feature, in plain words', () => {
    for (const source of ALL_OFFERED) {
      for (const text of [source.label, source.records, source.feature]) {
        expect(text.trim()).toBe(text);
        expect(text.length).toBeGreaterThan(0);
      }
    }
  });

  it('a permission is described exactly where the contract names one', () => {
    for (const source of ALL_OFFERED) {
      const contract = CONTRACTS.get(source.value);
      expect(source.permission === null).toBe(Boolean(contract?.permission.startsWith('None')));
    }
  });

  it('joins defaults, consent gating, builds and options from the generated contract', () => {
    const enabled = ids(ALL_OFFERED.filter((source) => source.defaultEnabled));
    expect(enabled).toEqual(
      [...DEFAULT_ENABLED_ANDROID_COLLECTION_SOURCES, ...DEFAULT_ENABLED_IOS_COLLECTION_SOURCES].sort(),
    );
    const gated = ids(ALL_OFFERED.filter((source) => source.consentGated));
    expect(gated).toEqual(
      [...CONSENT_GATED_ANDROID_COLLECTION_SOURCES, ...CONSENT_GATED_IOS_COLLECTION_SOURCES]
        .filter((id) => collectionSource(id))
        .sort(),
    );
    for (const source of ALL_OFFERED) {
      expect(source.requiredAllowed).toBe(source.consentGated);
      expect([...source.options] as string[]).toEqual([...(CONTRACTS.get(source.value)?.options ?? [])]);
    }
    for (const source of OFFERED_ANDROID_SOURCES) {
      for (const [flavour, sources] of Object.entries(ANDROID_FLAVOURS_SOURCES)) {
        expect((source.builds as readonly string[]).includes(flavour)).toBe(
          (sources as readonly string[]).includes(source.value),
        );
      }
      expect(source.publicBuild).toBe((source.builds as readonly string[]).includes('open'));
    }
    for (const source of OFFERED_IOS_SOURCES) {
      for (const [build, sources] of Object.entries(IOS_BUILDS_SOURCES)) {
        expect((source.builds as readonly string[]).includes(build)).toBe(
          (sources as readonly string[]).includes(source.value),
        );
      }
      expect(source.publicBuild).toBe((source.builds as readonly string[]).includes('app_store'));
    }
  });

  it('maps sources to the downloads of their tables and keeps platform downloads separate', () => {
    const exportTypes = new Set(ALL_OFFERED.flatMap((source) => (source.exportType ? [source.exportType] : [])));
    // Besides the per-type downloads: the survey, the files the server puts together and the server's own records.
    const serverMade = [
      'AppUsageSurvey',
      'AndroidCombinedUsage',
      'AndroidOriginalChronicleUsage',
      'AndroidSensorAvailability',
      'StudyDates',
      'EnrolledDevices',
      'DeviceSharing',
      'ParticipantHistory',
      'StudyTeamNotes',
      'ServerAvailability',
      'IosScreenTime15Min',
    ];
    expect([...exportTypes, ...serverMade].sort()).toEqual([...PARTICIPANT_DATA_TYPES].sort());
    const androidTypes = new Set(OFFERED_ANDROID_SOURCES.map((source) => source.exportType));
    expect(OFFERED_IOS_SOURCES.some((source) => androidTypes.has(source.exportType))).toBe(false);
    for (const [table, type, count] of [
      ['chronicle_usage_events', 'AndroidAppUsage', 1],
      ['android_sensor_data', 'AndroidSensor', 12],
    ] as const) {
      const sources = OFFERED_ANDROID_SOURCES.filter((source) => CONTRACTS.get(source.value)?.table === table);
      expect(sources).toHaveLength(count);
      expect(new Set(sources.map((source) => source.exportType))).toEqual(new Set([type]));
    }
    // Only the questionnaire reminders upload no rows of their own.
    expect(ALL_OFFERED.filter((source) => !source.exportType).map((source) => source.value)).toEqual([
      ANDROID_COLLECTION_SOURCE.QUESTIONNAIRE,
    ]);
  });

  it('takes every name and description from the generated contract, in English and Spanish', () => {
    for (const source of ALL_OFFERED) {
      const contract = CONTRACTS.get(source.value) as
        | { label: string; labelEs: string; description: string; descriptionEs: string }
        | undefined;
      expect(contract).toBeTruthy();
      expect([source.value, String(source.label), String(source.labelEs)]).toEqual([
        source.value,
        String(contract?.label),
        String(contract?.labelEs),
      ]);
      expect(String(source.records)).toBe(String(contract?.description));
      expect(String(source.recordsEs)).toBe(String(contract?.descriptionEs));
    }
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.USAGE_EVENTS)?.label).toBe('App Usage');
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.USAGE_EVENTS)?.labelEs).toBe('Uso de aplicaciones');
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.DEVICE_SETTINGS)?.label).toBe('Settings History');
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.DEVICE_SETTINGS)?.labelEs).toBe('Historial de configuración');
    expect(collectionSource('ios_chronicle_diagnostics')?.label).toBe('Chronicle Diagnostics');
  });

  it('keeps memory, charging, connectivity and Battery Saver in their own types', () => {
    const lifecycle = collectionSource(ANDROID_COLLECTION_SOURCE.DEVICE_LIFECYCLE);
    expect(lifecycle?.label).toBe('System Events');
    expect(lifecycle?.records).toContain('low on memory');
    expect(lifecycle?.records).not.toMatch(/battery|charg|network/i);
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.BATTERY)?.records).toContain('battery low');
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.CONNECTIVITY)?.records).toContain('disconnecting');
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.DEVICE_SETTINGS)?.records).toContain('Battery Saver');
    // Settings History only records; Chronicle never changes a setting.
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.DEVICE_SETTINGS)?.records).toContain('never changes them');
  });

  it('gives notification views and interruptions their own type, and In-App Sections only section names', () => {
    const notifications = collectionSource(ANDROID_COLLECTION_SOURCE.NOTIFICATIONS);
    expect(notifications?.label).toBe('Notifications');
    expect(notifications?.records).toContain('sees an app');
    expect(notifications?.records).toContain('Never the title or text');
    const sections = collectionSource(ANDROID_COLLECTION_SOURCE.USAGE_EVENTS_ACTIVITY_CLASS);
    expect(sections?.label).toBe('In-App Sections');
    expect(sections?.records).toContain("Only the section's name");
    expect(collectionSource(ANDROID_COLLECTION_SOURCE.USAGE_EVENTS)?.records).not.toMatch(/notification views/i);
  });

  it('renders the per-sensor sources in the generated displayOrder', () => {
    const expected = ANDROID_SENSOR_MAPPINGS.filter((mapping) => mapping.active)
      .slice()
      .sort((left, right) => left.displayOrder - right.displayOrder)
      .map((mapping) => mapping.collectionSource);
    expect(OFFERED_ANDROID_SOURCES.filter((source) => source.sensorType).map((source) => source.value)).toEqual(
      expected,
    );
  });

  it('collectionSourcePlatform reads the platform from the id', () => {
    expect(collectionSourcePlatform('android_battery')).toBe('android');
    expect(collectionSourcePlatform('ios_battery')).toBe('ios');
    expect(collectionSourcePlatform('usage_events')).toBeNull();
  });

  it('an omitted source reads as its default; Required counts only where the source can be required', () => {
    const screenTime = collectionSource('ios_screen_time');
    const diagnostics = collectionSource(ANDROID_COLLECTION_SOURCE.UPLOAD_DIAGNOSTICS);
    if (!screenTime || !diagnostics) throw new Error('missing sources');
    expect(collectionSourceEnabled(screenTime, undefined)).toBe(true);
    expect(collectionSourceEnabled(screenTime, { enabled: false })).toBe(false);
    expect(collectionSourceRequired(screenTime, { enabled: true, required: true })).toBe(true);
    expect(collectionSourceRequired(screenTime, { enabled: false, required: true })).toBe(false);
    expect(diagnostics.requiredAllowed).toBe(true);
    expect(collectionSourceRequired(diagnostics, { enabled: true, required: true })).toBe(true);
  });
});

describe('generated contract coverage', () => {
  it('every offered STUDY_FEATURES value is a generated StudyFeature with a non-empty label', () => {
    const contractFeatures = new Set<string>(CONTRACT_STUDY_FEATURES);
    for (const feature of STUDY_FEATURES) {
      expect(contractFeatures.has(feature.value)).toBe(true);
      expect(feature.label.trim().length).toBeGreaterThan(0);
    }
    // The generated features NOT offered are the legacy/server-side ones, on purpose.
    const offered = new Set<string>(STUDY_FEATURES.map((f) => f.value));
    const notOffered = CONTRACT_STUDY_FEATURES.filter((value) => !offered.has(value)).sort();
    expect(notOffered).toEqual(['APP_USAGE', 'APP_USAGE_SURVEY', 'ARCHIVE', 'CHRONICLE']);
  });

  it('ANDROID_SENSOR_TYPES covers every active generated sensor mapping in displayOrder with non-empty labels', () => {
    const expected = ANDROID_SENSOR_MAPPINGS.filter((mapping) => mapping.active)
      .slice()
      .sort((left, right) => left.displayOrder - right.displayOrder)
      .map((mapping) => mapping.androidSensorType);
    expect(ANDROID_SENSOR_TYPES.map((sensor) => sensor.value)).toEqual(expected);
    for (const sensor of ANDROID_SENSOR_TYPES) {
      expect(sensor.label.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('STUDY_FEATURES', () => {
  it('has exactly 3 entries', () => {
    expect(STUDY_FEATURES).toHaveLength(3);
  });

  it('is a ReadonlyArray (typed as readonly)', () => {
    // ReadonlyArray is a TypeScript compile-time constraint, not a runtime freeze
    // Verify the array exists and has the expected structure
    expect(Array.isArray(STUDY_FEATURES)).toBe(true);
  });

  const expectedFeatures: { label: string; value: StudyModule }[] = [
    { label: 'Data Collection', value: 'CHRONICLE_DATA_COLLECTION' },
    { label: 'Custom Surveys', value: 'CHRONICLE_SURVEYS' },
    { label: 'Time Use Diary', value: 'TIME_USE_DIARY' },
  ];

  describe('each entry has non-empty label and value', () => {
    it.each(expectedFeatures)('$value has label "$label"', ({ label, value }) => {
      const entry = STUDY_FEATURES.find((f) => f.value === value);
      expect(entry).toBeDefined();
      expect(entry?.label).toBe(label);
      expect(entry?.label.length).toBeGreaterThan(0);
      expect(entry?.value.length).toBeGreaterThan(0);
    });
  });

  describe('each entry value matches StudyModule type', () => {
    const validModules: StudyModule[] = ['CHRONICLE_DATA_COLLECTION', 'CHRONICLE_SURVEYS', 'TIME_USE_DIARY'];

    it.each(validModules)('"%s" is present in STUDY_FEATURES', (moduleValue) => {
      const found = STUDY_FEATURES.some((f) => f.value === moduleValue);
      expect(found).toBe(true);
    });
  });

  it('has no duplicate values', () => {
    const values = STUDY_FEATURES.map((f) => f.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it('has no duplicate labels', () => {
    const labels = STUDY_FEATURES.map((f) => f.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('values are all UPPER_SNAKE_CASE', () => {
    for (const feature of STUDY_FEATURES) {
      expect(feature.value).toMatch(/^[A-Z][A-Z_]+$/);
    }
  });

  it('labels are all non-empty trimmed strings', () => {
    for (const feature of STUDY_FEATURES) {
      expect(feature.label.trim()).toBe(feature.label);
      expect(feature.label.length).toBeGreaterThan(0);
    }
  });
});

describe('ANDROID_SENSOR_TYPES', () => {
  it('has exactly 12 entries (2 Samsung vendor sensors retired)', () => {
    expect(ANDROID_SENSOR_TYPES).toHaveLength(12);
  });

  it('is a ReadonlyArray (typed as readonly)', () => {
    // ReadonlyArray is a TypeScript compile-time constraint, not a runtime freeze
    expect(Array.isArray(ANDROID_SENSOR_TYPES)).toBe(true);
  });

  const expectedSensors = [
    { label: 'Accelerometer', value: 'accelerometer' },
    { label: 'Gyroscope', value: 'gyroscope' },
    { label: 'Magnetometer', value: 'magnetometer' },
    { label: 'Gravity', value: 'gravity' },
    { label: 'Linear Acceleration', value: 'linearAcceleration' },
    { label: 'Rotation Vector', value: 'rotationVector' },
    { label: 'Step Counter', value: 'stepCounter' },
    { label: 'Light', value: 'light' },
    { label: 'Proximity', value: 'proximity' },
    { label: 'Significant Motion', value: 'significantMotion' },
    { label: 'Tilt Detector', value: 'tiltDetector' },
    { label: 'Screen Orientation', value: 'screenOrientation' },
  ];

  describe('each entry has non-empty label and value', () => {
    it.each(expectedSensors)('$value has label "$label"', ({ label, value }) => {
      const entry = ANDROID_SENSOR_TYPES.find((s) => s.value === value);
      expect(entry).toBeDefined();
      expect(entry?.label).toBe(label);
      expect(entry?.label.length).toBeGreaterThan(0);
      expect(entry?.value.length).toBeGreaterThan(0);
    });
  });

  it('has no duplicate values', () => {
    const values = ANDROID_SENSOR_TYPES.map((s) => s.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it('has no duplicate labels', () => {
    const labels = ANDROID_SENSOR_TYPES.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  const knownSensorValues = [
    'accelerometer',
    'gyroscope',
    'magnetometer',
    'gravity',
    'linearAcceleration',
    'rotationVector',
    'stepCounter',
    'light',
    'proximity',
    'significantMotion',
    'tiltDetector',
    'screenOrientation',
  ];

  describe('known sensor values are all present', () => {
    it.each(knownSensorValues)('"%s" is present', (sensorValue) => {
      const found = ANDROID_SENSOR_TYPES.some((s) => s.value === sensorValue);
      expect(found).toBe(true);
    });
  });

  describe('each sensor value is camelCase', () => {
    it.each(ANDROID_SENSOR_TYPES.map((s) => s.value))('"%s" is camelCase', (value) => {
      // camelCase: starts with lowercase, no underscores, no spaces, no hyphens
      expect(value).toMatch(/^[a-z][a-zA-Z]*$/);
    });
  });

  it('labels are all non-empty trimmed strings', () => {
    for (const sensor of ANDROID_SENSOR_TYPES) {
      expect(sensor.label.trim()).toBe(sensor.label);
      expect(sensor.label.length).toBeGreaterThan(0);
    }
  });
});

describe('collection source grouping', () => {
  it('every source has a group in COLLECTION_SOURCE_GROUP_ORDER', () => {
    const groups = new Set<string>(COLLECTION_SOURCE_GROUP_ORDER);
    for (const source of ALL_OFFERED) expect(groups.has(source.group)).toBe(true);
  });

  it('COLLECTION_SOURCE_GROUP_ORDER has no duplicates and every group is non-empty', () => {
    expect(new Set(COLLECTION_SOURCE_GROUP_ORDER).size).toBe(COLLECTION_SOURCE_GROUP_ORDER.length);
    for (const group of COLLECTION_SOURCE_GROUP_ORDER) expect(group.length).toBeGreaterThan(0);
  });

  it('the "Hardware Sensors" group is exactly the Android per-sensor sources', () => {
    const hardware = OFFERED_ANDROID_SOURCES.filter((source) => source.group === 'Hardware Sensors');
    expect(ids(hardware)).toEqual(ids(OFFERED_ANDROID_SOURCES.filter((source) => source.sensorType)));
  });
});

describe('INTERVAL_CONFIGURABLE_SOURCES', () => {
  it('is exactly the generated interval-gated Android sources', () => {
    expect([...INTERVAL_CONFIGURABLE_SOURCES].sort()).toEqual([...INTERVAL_GATED_ANDROID_COLLECTION_SOURCES].sort());
  });

  it('DEFAULT_COLLECTION_INTERVAL_SECONDS is the 15-min floor as a string', () => {
    expect(DEFAULT_COLLECTION_INTERVAL_SECONDS).toBe('900');
  });
});
