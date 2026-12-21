import { buildStudyParticipantPolicy } from '../../../src/modern/lib/participant-policy';
import { OFFERED_ANDROID_SOURCES, OFFERED_IOS_SOURCES, STUDY_SETTING_CLASSES } from '../../../src/modern/lib/study-constants';
import { participantPolicyFixture, REQUIRED_ANDROID_SOURCES } from '../../fixtures/study-form.js';
import { e2eTitle } from '../util/scenario-ids.js';

export interface StudySpec {
  title: string;
  contact?: string;
  settings?: Record<string, unknown>;
  modules?: Record<string, Record<string, unknown>>;
}

export interface ParticipantSpec {
  participantId: string;
}

export interface DeviceSpec {
  model: string;
  manufacturer: string;
  osVersion: string;
  randomDeviceId: string;
}

export interface UsageEventSpec {
  appPackageName: string;
  clientEventId: string;
  interactionType: string;
  eventType: number;
  timestamp: string;
  timezone: string;
  applicationLabel: string;
}

export interface TestDataProvider {
  study(tag?: string): StudySpec;
  participant(): ParticipantSpec;
  androidDevice(): DeviceSpec;
  usageEvents(count?: number): UsageEventSpec[];
}

export class DefaultTestDataProvider implements TestDataProvider {
  study(tag = 'Test'): StudySpec {
    return {
      title: e2eTitle(tag),
      contact: 'e2e@openlattice.com',
      modules: { CHRONICLE_DATA_COLLECTION: {} },
      settings: {
        DataCollection: {
          '@class': STUDY_SETTING_CLASSES.DataCollection,
          version: 3,
          android: {
            sources: Object.fromEntries(
              OFFERED_ANDROID_SOURCES.map(({ value, defaultEnabled }) => [
                value,
                { enabled: defaultEnabled, required: REQUIRED_ANDROID_SOURCES.has(value) },
              ]),
            ),
          },
          ios: {
            sources: Object.fromEntries(
              OFFERED_IOS_SOURCES.map(({ value, defaultEnabled }) => [value, { enabled: defaultEnabled }]),
            ),
          },
        },
        ParticipantPolicy: buildStudyParticipantPolicy(participantPolicyFixture(tag)),
      },
    };
  }

  participant(): ParticipantSpec {
    return { participantId: `p-${crypto.randomUUID().slice(0, 8)}` };
  }

  androidDevice(): DeviceSpec {
    return {
      model: `TestPhone-${crypto.randomUUID().slice(0, 4)}`,
      manufacturer: 'TestMfg',
      osVersion: '13',
      randomDeviceId: crypto.randomUUID(),
    };
  }

  usageEvents(count = 25): UsageEventSpec[] {
    return Array.from({ length: count }, (_, i) => ({
      appPackageName: `com.test.app${i % 5}`,
      clientEventId: crypto.randomUUID(),
      interactionType: 'Move to Foreground',
      eventType: 1,
      timestamp: new Date(Date.now() - i * 60_000).toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      applicationLabel: `TestApp${i % 5}`,
    }));
  }
}
