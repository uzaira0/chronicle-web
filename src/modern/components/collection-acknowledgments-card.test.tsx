import { expect, test } from 'bun:test';
import { render, screen } from '@testing-library/react';
import { LanguageProvider } from '@/i18n';
import { AcknowledgmentsCard } from './collection-acknowledgments-card';

test('collection acknowledgments show the producer version and protect participant identifiers', () => {
  render(
    <AcknowledgmentsCard
      entries={[
        {
          id: 'ack',
          studyId: 'study',
          acknowledgedAt: '2026-10-31T12:00:00Z',
          recordedAt: '2026-10-31T12:00:00Z',
          participantId: 'word-like-id',
          platform: 'android',
          build: 'open',
          acknowledgedSources: [],
          sourceRandomDeviceId: 'device',
          appVersion: '81.2',
        },
      ]}
    />,
  );
  expect(screen.getByText('81.2')).toBeTruthy();
  expect(screen.getByText('word-like-id').closest('td')?.getAttribute('translate')).toBe('no');
});

test('each decision names its phone and app, and its accepted, declined and unavailable sources by name', () => {
  render(
    <AcknowledgmentsCard
      entries={[
        {
          id: 'ios-ack',
          studyId: 'study',
          acknowledgedAt: '2026-10-31T12:00:00Z',
          recordedAt: '2026-10-31T12:00:00Z',
          participantId: 'p1',
          platform: 'ios',
          build: 'app_store',
          acknowledgedSources: ['ios_screen_time'],
          declinedSources: [],
          unavailableSources: ['ios_pedometer', 'ios_battery'],
          sourceRandomDeviceId: 'device',
        },
      ]}
    />,
  );
  expect(screen.getByRole('cell', { name: 'iOS App Store app' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Screen Time' })).toBeTruthy();
  expect(screen.getByRole('cell', { name: 'Pedometer, Battery' })).toBeTruthy();
  expect(screen.getByRole('columnheader', { name: 'Unavailable' })).toBeTruthy();
});

test('accepted and declined sources read as their names in the language on screen, not their ids', () => {
  render(
    <LanguageProvider initialSearch="?lang=es">
      <AcknowledgmentsCard
        entries={[
          {
            id: 'ack',
            studyId: 'study',
            acknowledgedAt: '2026-10-31T12:00:00Z',
            recordedAt: '2026-10-31T12:00:00Z',
            participantId: 'p1',
            platform: 'android',
            build: 'research',
            acknowledgedSources: ['android_usage_events', 'android_sleep_segments'],
            declinedSources: ['android_battery'],
            sourceRandomDeviceId: 'device',
          },
        ]}
      />
    </LanguageProvider>,
  );
  expect(screen.getByText('Eventos de uso de aplicaciones, Sueño')).toBeTruthy();
  expect(screen.getByText('Batería')).toBeTruthy();
  expect(screen.getByText('versión de investigación para Android')).toBeTruthy();
  render(<LanguageProvider initialSearch="?lang=en" />);
});
