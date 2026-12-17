import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';

import english from '@/i18n/en/translation.json';

import { EnrollmentHandoff } from './enrollment-details';

const ANDROID_LINK = 'intent://enroll?studyId=s#accessCode=c#Intent;scheme=chronicle;end';
const IOS_LINK = 'chronicle://enroll?studyId=s#accessCode=c';
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.bcm.chronicle';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile';

function onDevice(userAgent: string, platform: string, maxTouchPoints: number) {
  for (const [key, value] of Object.entries({ maxTouchPoints, platform, userAgent }))
    Object.defineProperty(navigator, key, { configurable: true, value });
}

afterEach(() => {
  cleanup();
  for (const key of ['maxTouchPoints', 'platform', 'userAgent']) Reflect.deleteProperty(navigator, key);
});

function renderHandoff(iosHandoffUrl?: string, afterInstallNote?: string) {
  render(
    <EnrollmentHandoff
      continueBody="Continue body"
      handoffUrl={ANDROID_LINK}
      playFallbackNote="Play note"
      {...(iosHandoffUrl ? { iosHandoffUrl } : {})}
      {...(afterInstallNote ? { afterInstallNote } : {})}
    />,
  );
}

function shownLinks() {
  return screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]);
}

describe('EnrollmentHandoff', () => {
  test('an iPhone sees only the iOS button and its install note', () => {
    onDevice(IPHONE_UA, 'iPhone', 5);
    renderHandoff(IOS_LINK);
    expect(shownLinks()).toEqual([[english.enrollment.open_ios, IOS_LINK]]);
    expect(screen.getByText(english.enrollment.ios_install_note)).toBeDefined();
    expect(screen.queryByText('Play note')).toBeNull();
  });

  test.each([
    ['an Android device with an iOS link', ANDROID_UA, 'Linux armv8l', 5, IOS_LINK],
    ['an iPhone without an iOS link', IPHONE_UA, 'iPhone', 5, undefined],
  ])('%s sees exactly the Android set', (_name, userAgent, platform, touch, iosLink) => {
    onDevice(userAgent, platform, touch);
    renderHandoff(iosLink);
    expect(shownLinks()).toEqual([
      ['Open Chronicle for Android', ANDROID_LINK],
      ['Google Play (enrolled testers only)', PLAY_URL],
    ]);
    expect(screen.getByText('Play note')).toBeDefined();
    expect(screen.queryByText(english.enrollment.ios_install_note)).toBeNull();
  });

  // A participant who installs from Google Play lands in the store, not in the app: the page says how to continue.
  test('under the Google Play link, the Android set says what to do after installing', () => {
    onDevice(ANDROID_UA, 'Linux armv8l', 5);
    renderHandoff(IOS_LINK, 'After note');
    const note = screen.getByText('After note');
    const play = screen.getByRole('link', { name: 'Google Play (enrolled testers only)' });
    expect(play.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  test('an iPhone does not see the Android after-install note', () => {
    onDevice(IPHONE_UA, 'iPhone', 5);
    renderHandoff(IOS_LINK, 'After note');
    expect(screen.queryByText('After note')).toBeNull();
  });
});
