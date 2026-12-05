import { expect, it, setSystemTime } from 'bun:test';

import { getIosEnrollmentHandoffUrl, isIphoneOrIpad, validateEnrollmentPreview } from './enrollment-preview';

const studyId = '11111111-1111-4111-8111-111111111111';
const invitation = { accessCode: 'a'.repeat(40), participantId: 'p1', studyId };
const origin = 'https://chronicle.example.org';

function payload(issuedAt: string, expiresAt: string) {
  return {
    manifest: {
      collectionSettings: { platform: 'android', version: 3, settingsVersion: 1, sources: {} },
      expiresAt,
      issuedAt,
      participantId: 'p1',
      participantPolicy: {
        consentDocumentUrl: null,
        dataUseAndSharing: 'Shared with the study team.',
        effectiveAt: '2026-10-01T00:00:00Z',
        expectedBenefits: 'None.',
        expectedDuration: 'Two weeks.',
        foreseeableRisks: 'Minimal.',
        privacyPolicyUrl: 'https://chronicle.example.org/privacy',
        procedures: 'Install the app.',
        purpose: 'Study phone use.',
        researchContact: 'team@example.org',
        responsibleInstitution: 'Example University',
        retentionAndDeletion: 'Kept for the study.',
        serverOperator: 'Example University',
        version: '1',
        withdrawalUrl: 'https://chronicle.example.org/withdraw',
      },
      schemaVersion: 2,
      serverOrigin: origin,
      settingsVersion: 1,
      studyDescription: 'A study.',
      studyId,
      studyTitle: 'Study',
      withdrawalMode: 'ERASE',
    },
    manifestDigest: 'a'.repeat(64),
  };
}

// Server time 12:00, invitation expiry 12:02, browser clock 12:05. The server decides, so the preview opens.
it('opens a live invitation whose expiry the browser clock has already passed', () => {
  setSystemTime(new Date('2026-10-28T12:05:00Z'));
  try {
    const preview = validateEnrollmentPreview(
      payload('2026-10-28T11:00:00Z', '2026-10-28T12:02:00Z'),
      invitation,
      origin,
      'android',
    );
    expect(preview.expiresAt).toBe('2026-10-28T12:02:00Z');
  } finally {
    setSystemTime();
  }
});

it('still rejects a manifest that expires before it was issued', () => {
  expect(() =>
    validateEnrollmentPreview(payload('2026-10-28T12:02:00Z', '2026-10-28T12:00:00Z'), invitation, origin, 'android'),
  ).toThrow();
});

// The app shows these links to the participant before consent: a plain-HTTP link or one carrying a login could send
// the participant somewhere the study did not intend, so the preview refuses the manifest.
it.each([
  ['a plain-HTTP privacy policy', { privacyPolicyUrl: 'http://chronicle.example.org/privacy' }],
  ['a withdrawal link with a login', { withdrawalUrl: 'https://user:secret@chronicle.example.org/withdraw' }],
  ['a consent document behind a password', { consentDocumentUrl: 'https://:secret@chronicle.example.org/c.pdf' }],
])('rejects %s', (_name, override) => {
  const preview = payload('2026-10-28T11:00:00Z', '2099-10-28T12:00:00Z');
  Object.assign(preview.manifest.participantPolicy, override);
  expect(() => validateEnrollmentPreview(preview, invitation, origin, 'android')).toThrow('Invalid study policy URL');
});

// The iOS app registers the `chronicle` scheme and reads the same query and credential fragment as the Android intent.
it.each([
  ['a public server', undefined],
  ['a local trial server with its CA root', 'MIIBtrialCA_-'],
])('builds the iOS hand-off link for %s', (_name, serverCa) => {
  const code = 'Z9_-'.repeat(16);
  const link = getIosEnrollmentHandoffUrl(
    { ...invitation, accessCode: code, ...(serverCa ? { serverCa } : {}) },
    origin,
  );
  const [address, fragment, extra] = link.split('#');
  expect(extra).toBeUndefined();
  expect(address).toBe(
    `chronicle-test://enroll?studyId=${studyId}&participantId=p1&serverUrl=https%3A%2F%2Fchronicle.example.org` +
      (serverCa ? `&serverCa=${serverCa}` : ''),
  );
  expect(fragment).toBe(`accessCode=${code}`);
  expect(address).not.toContain(code);
});

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

it.each([
  ['an iPhone', IPHONE_UA, 'iPhone', 5, true],
  ['an iPad with a desktop-class browser', MAC_UA, 'MacIntel', 5, true],
  ['an older iPad', IPHONE_UA.replaceAll('iPhone', 'iPad'), 'iPad', 5, true],
  ['an iPod touch', IPHONE_UA.replaceAll('iPhone', 'iPod touch'), 'iPod', 5, true],
  ['an Android device', ANDROID_UA, 'Linux armv8l', 5, false],
  ['a Mac without touch', MAC_UA, 'MacIntel', 0, false],
  ['a Windows computer', WINDOWS_UA, 'Win32', 10, false],
])('recognizes %s', (_name, userAgent, platform, maxTouchPoints, expected) => {
  expect(isIphoneOrIpad(userAgent, platform, maxTouchPoints)).toBe(expected);
});
