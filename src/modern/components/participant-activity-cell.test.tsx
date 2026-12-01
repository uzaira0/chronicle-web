import { afterEach, expect, test } from 'bun:test';
import { cleanup, render, screen } from '@testing-library/react';
import { ParticipantActivityCell } from './participant-activity-cell';

afterEach(cleanup);

test('calls out mobile upload silence by the default one-day report window', () => {
  render(
    <ParticipantActivityCell
      clockOriginMs={Date.parse('2026-11-30T12:01:00Z') - performance.now()}
      hasTud={false}
      ps={{
        participantId: 'synthetic-participant',
        studyId: 'synthetic-study',
        androidUniqueDates: [],
        androidLastPing: '2026-11-29T12:00:00Z',
        iosUniqueDates: [],
        iosLastPing: '2026-11-29T12:00:00Z',
        tudUniqueDates: [],
      }}
    />,
  );
  expect(screen.getAllByText(/idle 1d/)).toHaveLength(2);
});

test('keeps a recent Screen Time receipt separate from the phone readout', () => {
  const old = '2026-11-26T12:00:00Z';
  const fresh = '2026-11-30T12:00:00Z';
  render(
    <ParticipantActivityCell
      clockOriginMs={Date.parse(fresh) - performance.now()}
      hasTud={false}
      ps={{
        participantId: 'synthetic-participant',
        studyId: 'synthetic-study',
        androidUniqueDates: [],
        iosUniqueDates: ['2026-11-26'],
        iosFirstDate: old,
        iosLastDate: old,
        iosLastPing: fresh,
        tudUniqueDates: [],
      }}
    />,
  );
  expect(screen.getByTitle(/Last upload Nov 30/)).toBeTruthy();
  expect(screen.getByText(/Latest Screen Time readout Nov 26/)).toBeTruthy();
  expect(screen.queryByText(/idle/)).toBeNull();
});

test('counts only reported local days when Android observations span additional dates', () => {
  render(
    <ParticipantActivityCell
      clockOriginMs={Date.parse('2026-11-30T12:00:00Z') - performance.now()}
      hasTud={false}
      ps={{
        participantId: 'synthetic-participant',
        studyId: 'synthetic-study',
        androidUniqueDates: ['2026-11-26'],
        androidFirstDate: '2026-11-25T12:00:00Z',
        androidLastDate: '2026-11-27T12:00:00Z',
        androidLastPing: '2026-11-30T12:00:00Z',
        iosUniqueDates: [],
        tudUniqueDates: [],
      }}
    />,
  );
  expect(screen.getByText('1 reported local day')).toBeTruthy();
  expect(screen.getByText(/Latest recorded activity Nov 27/)).toBeTruthy();
});

test('compares and displays diary dates on the local calendar', () => {
  const hour = new Date(2024, 5, 23).getTimezoneOffset() < 0 ? 1 : 23;
  render(
    <ParticipantActivityCell
      clockOriginMs={new Date(2024, 5, 23, hour).getTime() - performance.now()}
      hasTud
      ps={{
        participantId: 'diary-participant',
        studyId: 'study',
        androidUniqueDates: [],
        iosUniqueDates: [],
        tudUniqueDates: ['2024-06-15'],
        tudFirstDate: '2024-06-15',
        tudLastDate: '2024-06-15',
      }}
    />,
  );
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(2024, 5, 15));
  expect(screen.getByText(`${date} → ${date} · idle 8d`)).toBeTruthy();
});
