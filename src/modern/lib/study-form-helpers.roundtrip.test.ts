import { expect, test } from 'bun:test';
import type { StudyFormData } from '@/lib/study-form-model';
import { INTERVAL_CONFIGURABLE_SOURCES, OFFERED_ANDROID_SOURCES, OFFERED_IOS_SOURCES } from './study-constants';
import { buildDataCollectionSetting, sourceDraftsFromSetting } from './study-form-helpers';

const on = (sources: StudyFormData['sources']) =>
  ({ features: ['CHRONICLE_DATA_COLLECTION'], sources }) as unknown as StudyFormData;

test.each(OFFERED_ANDROID_SOURCES.map((source) => [source.value, source] as const))(
  'android form -> payload -> form retains %s',
  (_id, source) => {
    const sources = sourceDraftsFromSetting();
    const draft = sources.android[source.value];
    sources.android[source.value] = {
      ...draft,
      mode: source.requiredAllowed ? 'required' : 'optional',
      ...(draft.intervalSeconds !== undefined ? { intervalSeconds: '1800' } : {}),
      ...(draft.sensorPolicy ? { sensorPolicy: { rateHz: '17', dutyActive: '0', dutyPeriod: '123' } } : {}),
      ...(draft.interaction
        ? {
            interaction: {
              gridRows: '7',
              gridCols: '5',
              captureClicks: false,
              captureScrolls: false,
              captureElementPosition: false,
            },
          }
        : {}),
      ...(draft.healthConnectRecordTypes ? { healthConnectRecordTypes: ['steps', 'future_metric'] } : {}),
    };
    const payload = buildDataCollectionSetting(on(sources));
    expect(payload.android.sources[source.value]).toMatchObject({ enabled: true, required: source.requiredAllowed });
    expect(payload.ios.sources[source.value]).toBeUndefined();
    expect(sourceDraftsFromSetting(payload)).toEqual(sources);
  },
);

test.each(OFFERED_IOS_SOURCES.map((source) => [source.value, source] as const))(
  'ios form -> payload -> form retains %s',
  (_id, source) => {
    const sources = sourceDraftsFromSetting();
    const draft = sources.ios[source.value];
    sources.ios[source.value] = {
      ...draft,
      mode: source.requiredAllowed ? 'required' : 'optional',
      ...(draft.pedometerBinSeconds !== undefined ? { pedometerBinSeconds: '1200' } : {}),
      ...(draft.soundClassification ? { soundClassification: { windowSeconds: '7', periodSeconds: '900' } } : {}),
      ...(draft.userIdentificationThresholdMinutes !== undefined ? { userIdentificationThresholdMinutes: '20' } : {}),
      ...(draft.keepRunningWithLocation !== undefined
        ? { keepRunningWithLocation: !draft.keepRunningWithLocation }
        : {}),
    };
    const payload = buildDataCollectionSetting(on(sources));
    expect(payload.ios.sources[source.value]).toMatchObject({ enabled: true, required: source.requiredAllowed });
    expect(payload.android.sources[source.value]).toBeUndefined();
    expect(sourceDraftsFromSetting(payload)).toEqual(sources);
  },
);

test.each([...INTERVAL_CONFIGURABLE_SOURCES])(
  'disabled %s retains its configured cadence through save and re-enable',
  (sourceId) => {
    const sources = sourceDraftsFromSetting();
    const id = sourceId as keyof typeof sources.android;
    sources.android[id] = { ...sources.android[id], mode: 'disabled', intervalSeconds: '1800' };
    const reloaded = sourceDraftsFromSetting(buildDataCollectionSetting(on(sources)));
    expect(reloaded.android[id].intervalSeconds).toBe('1800');
    reloaded.android[id].mode = 'optional';
    if (id === 'android_health_connect') reloaded.android[id].healthConnectRecordTypes = ['steps'];
    expect(buildDataCollectionSetting(on(reloaded)).android.sources[id]?.collectionCadence).toEqual({
      intervalSeconds: 1800,
    });
  },
);
