import { afterEach, describe, expect, mock, test } from 'bun:test';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PARTICIPANT_DATA_TYPES, type ParticipantDataType } from '@/generated/chronicle-contracts';
import { LanguageProvider } from '@/i18n';
import english from '@/i18n/en/translation.json';
import { PARTICIPANT_DATA_TYPE_OPTIONS } from '@/lib/participant-data-types';

const downloadCalls: unknown[] = [];
let downloadFailure: unknown;
let availabilityLoading = false;
let dataTypes: readonly ParticipantDataType[] = PARTICIPANT_DATA_TYPES;
const LOADED_STUDY = { currentData: { id: 's1', settings: { TimeUseDiary: { timeZone: 'America/Santiago' } } } };
let studySummary: { currentData?: unknown; isError?: boolean; error?: unknown } = LOADED_STUDY;
let studyRefetches = 0;
const studyOperationsApiModule = await import('@/state/study-operations-api');

await mock.module('@/state/study-operations-api', () => ({
  ...studyOperationsApiModule,
  useGetStudySummaryQuery: () => ({ ...studySummary, refetch: () => void studyRefetches++ }),
  useGetStudyExportAvailabilityQuery: () => ({
    currentData: availabilityLoading ? undefined : { dataTypes, timeUseDiary: true },
    isFetching: availabilityLoading,
  }),
  useDownloadParticipantDataMutation: () => [
    (args: unknown) => {
      downloadCalls.push(args);
      return {
        unwrap: () =>
          Promise.resolve().then(() => {
            if (downloadFailure) throw downloadFailure as unknown;
          }),
      };
    },
    { isLoading: false },
  ],
  useDownloadParticipantTudDataMutation: () => [() => ({ unwrap: () => Promise.resolve() }), { isLoading: false }],
}));

const { DownloadParticipantDataModal } = await import('./download-participant-data-modal');

/** A download button inside its platform's group, so labels like Battery can repeat across platforms. */
function exportButton(group: 'android' | 'ios' | 'other', name: string) {
  const element = document.querySelector<HTMLElement>(`[data-export-platform="${group}"]`);
  if (!element) throw new Error(`no ${group} export group`);
  return within(element).getByRole<HTMLButtonElement>('button', { name });
}

function pickRange() {
  fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-09-01' } });
  fireEvent.change(screen.getByLabelText(/^End Date/), { target: { value: '2026-09-07' } });
}

afterEach(() => {
  render(<LanguageProvider initialSearch="?lang=en" />);
  cleanup();
  downloadCalls.length = 0;
  downloadFailure = undefined;
  availabilityLoading = false;
  dataTypes = PARTICIPANT_DATA_TYPES;
  studySummary = LOADED_STUDY;
  studyRefetches = 0;
});

describe('DownloadParticipantDataModal export coverage', () => {
  test('offers one labeled download for each Android table', () => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    expect(exportButton('android', 'App Usage')).toBeTruthy();
    expect(exportButton('android', 'Hardware Sensors')).toBeTruthy();
    expect(exportButton('android', 'System Events')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Accelerometer' })).toBeNull();
  });

  test('says what the combined and Original Chronicle files hold when one is selected', () => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    fireEvent.click(exportButton('android', 'Combined Usage File'));
    expect(screen.getByText(english.download_modal.contents.AndroidCombinedUsage)).toBeTruthy();
    fireEvent.click(exportButton('android', 'Original Chronicle File'));
    expect(screen.getByText(english.download_modal.contents.AndroidOriginalChronicleUsage)).toBeTruthy();
    fireEvent.click(exportButton('other', 'Study Dates'));
    expect(screen.getByText(english.download_modal.contents.StudyDates)).toBeTruthy();
  });

  test('hourly availability alone does not offer the 15-minute download', () => {
    dataTypes = ['IosScreenTime'];
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    expect(exportButton('ios', 'Screen Time')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '15-Minute Screen Time' })).toBeNull();
  });

  test.each([
    ['en', 'Screen Time', '15-Minute Screen Time', /observed change/i, /unknown/i, /hourly totals/i],
    [
      'es',
      'Tiempo en pantalla',
      'Tiempo en pantalla (15 min)',
      /cambio observado/i,
      /se desconoce/i,
      /totales por hora/i,
    ],
  ] as const)(
    'distinguishes observed changes from hourly Screen Time in %s',
    (lang, hourly, slots, change, gap, totals) => {
      render(
        <LanguageProvider initialSearch={`?lang=${lang}`}>
          <DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />
        </LanguageProvider>,
      );
      fireEvent.click(exportButton('ios', slots));
      const explanation = screen.getByText(change).textContent;
      expect(explanation).toMatch(gap);
      expect(explanation).toMatch(
        lang === 'en' ? /hourly Screen Time.*Do not sum/i : /descarga por hora de «Tiempo en pantalla».*No sume/i,
      );
      expect(explanation).toMatch(/(?:blank|en blanco).*first_seen.*missing.*stale.*correction/);
      expect(explanation).toMatch(
        lang === 'en' ? /blank.*Apple.*missing.*too old/ : /en blanco.*Apple.*falta.*antigua/,
      );
      expect(explanation).toMatch(lang === 'en' ? /overlap.*one row_kind/ : /mismo uso.*un solo valor de row_kind/);
      fireEvent.click(exportButton('ios', hourly));
      expect(screen.queryByText(change)).toBeNull();
      expect(screen.getByText(totals)).toBeTruthy();
    },
  );

  test('describes what a file holds only while that file is selected', () => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    fireEvent.click(exportButton('android', 'App Usage'));
    expect(screen.getByText(english.download_modal.contents.AndroidAppUsage)).toBeTruthy();
    fireEvent.click(exportButton('android', 'Hardware Sensors'));
    expect(screen.queryByText(english.download_modal.contents.AndroidAppUsage)).toBeNull();
  });

  // The server refuses an export it has no disk space for: the researcher sees the refusal in the open dialog with
  // their choices intact, and the retry after space is freed downloads and closes it. Escape closes it too.
  test('a refused export stays open with the failure, and a retry downloads and closes', async () => {
    const onClose = mock(() => undefined);
    downloadFailure = { status: 507, data: '' };
    render(<DownloadParticipantDataModal onClose={onClose} participantIds={['p1']} studyId="s1" />);
    fireEvent.click(exportButton('android', 'App Usage'));
    pickRange();
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Download' })));
    expect(screen.getByText(`${english.common.download_failed} (status 507)`)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLInputElement>(/^Start Date/).value).toBe('2026-09-01');

    downloadFailure = undefined;
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Download' })));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(downloadCalls).toEqual([
      expect.objectContaining({ dataType: 'AndroidAppUsage', startDate: '2026-09-01', endDate: '2026-09-07' }),
      expect.objectContaining({ dataType: 'AndroidAppUsage', startDate: '2026-09-01', endDate: '2026-09-07' }),
    ]);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['', ''],
    ['2026-09-06', ''],
    ['', '2026-09-06'],
  ])('downloads independently optional bounds (%s, %s)', async (startDate, endDate) => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    const start = screen.getByLabelText<HTMLInputElement>(/^Start Date/);
    const end = screen.getByLabelText<HTMLInputElement>(/^End Date/);
    expect(start.value).toBe('');
    expect(end.value).toBe('');
    expect(start.required).toBe(false);
    expect(end.required).toBe(false);
    fireEvent.click(exportButton('android', 'App Usage'));
    fireEvent.change(start, { target: { value: startDate } });
    fireEvent.change(end, { target: { value: endDate } });
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Download' });
    expect(button.disabled).toBe(false);
    await act(() => fireEvent.click(button));
    expect(downloadCalls).toEqual([expect.objectContaining({ startDate, endDate, dataType: 'AndroidAppUsage' })]);
  });

  // The server names an unnamed export; an English example name would show in every language.
  test('the optional filename field shows no untranslated placeholder', () => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    expect(screen.getByLabelText<HTMLInputElement>('Filename (Optional)').placeholder).toBe('');
  });

  test('rejects reversed explicit dates', () => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    fireEvent.click(exportButton('android', 'App Usage'));
    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-09-07' } });
    fireEvent.change(screen.getByLabelText(/^End Date/), { target: { value: '2026-09-06' } });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download' }).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('end date');
    expect(downloadCalls).toHaveLength(0);
  });

  test('announces the pending availability request before offering export categories', () => {
    availabilityLoading = true;
    render(<DownloadParticipantDataModal onClose={() => undefined} participantIds={['p1']} studyId="s1" />);
    expect(screen.getByRole('status').textContent).toContain('Loading');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download' }).disabled).toBe(true);
    expect(downloadCalls).toHaveLength(0);
  });
  // Every data type is exported in days of the study zone, and the dialog names it.
  test.each(['Chronicle Diagnostics', 'App Usage'])('exports %s in the study time zone it names', async (label) => {
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    expect(screen.getByText(/study time zone, America\/Santiago/)).toBeTruthy();
    fireEvent.click(exportButton('android', label));
    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2026-04-05' } });
    fireEvent.change(screen.getByLabelText(/^End Date/), { target: { value: '2026-09-06' } });
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(downloadCalls.at(-1)).toMatchObject({ timeZone: 'America/Santiago' });
  });
  test('cannot export before the study zone is known, and names no zone meanwhile', () => {
    studySummary = {};
    render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
    expect(screen.getByRole('status').textContent).toContain('Loading');
    expect(screen.queryByText(/study time zone/)).toBeNull();
    fireEvent.click(exportButton('android', 'App Usage'));
    pickRange();
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Download' });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(downloadCalls).toHaveLength(0);
  });
  test.each([undefined, LOADED_STUDY.currentData])(
    'a failed study load blocks exports even with cached data %p',
    (currentData) => {
      studySummary = { currentData, isError: true, error: { status: 500, data: { message: 'study down' } } };
      render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByText(/study time zone/)).toBeNull();
      fireEvent.click(exportButton('android', 'App Usage'));
      pickRange();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download' }).disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
      expect(studyRefetches).toBe(1);
      expect(downloadCalls).toHaveLength(0);
    },
  );
  test('downloads a 400 day range', async () => {
    render(
      <DownloadParticipantDataModal onClose={() => undefined} participantIds={['participant-1']} studyId="study-1" />,
    );
    act(() => exportButton('android', 'Chronicle Diagnostics').click());
    fireEvent.change(screen.getByLabelText(/^Start Date/), { target: { value: '2025-01-01' } });
    fireEvent.change(screen.getByLabelText(/^End Date/), { target: { value: '2026-02-05' } });
    act(() => screen.getByRole('button', { name: 'Download' }).click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(downloadCalls).toHaveLength(1);
    expect(downloadCalls[0]).toMatchObject({ startDate: '2025-01-01', endDate: '2026-02-05' });
  });
  test('offers each download once under its platform, with exact wire values', async () => {
    render(
      <DownloadParticipantDataModal onClose={() => undefined} participantIds={['participant-1']} studyId="study-1" />,
    );

    for (const group of ['android', 'ios'] as const) {
      const names = PARTICIPANT_DATA_TYPE_OPTIONS.filter((option) => option.platform === group).map(
        (option) => option.label,
      );
      const element = document.querySelector<HTMLElement>(`[data-export-platform="${group}"]`);
      if (!element) throw new Error(`no ${group} export group`);
      expect(
        within(element)
          .getAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(names);
    }
    expect(
      within(document.querySelector<HTMLElement>('[data-export-platform="other"]') as HTMLElement)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      ...PARTICIPANT_DATA_TYPE_OPTIONS.filter((option) => option.platform === null).map((option) => option.label),
      english.download_modal.tud_label,
    ]);
    // The survey and the files from the server's own records belong to no platform.
    expect(PARTICIPANT_DATA_TYPE_OPTIONS.filter((option) => option.platform === null).map((o) => o.value)).toEqual([
      'AppUsageSurvey',
      'StudyDates',
      'EnrolledDevices',
      'DeviceSharing',
      'ParticipantHistory',
      'StudyTeamNotes',
      'ServerAvailability',
    ]);
    // Each group is headed by its platform's name as written: a CSS case transform would print "IOS".
    for (const [group, name] of [
      ['android', 'Android'],
      ['ios', 'iOS'],
    ] as const) {
      const label = document.querySelector(`[data-export-platform="${group}"] > p`);
      expect(label?.textContent).toBe(name);
      expect(label?.className).not.toMatch(/(^|\s)(uppercase|capitalize|first-letter:)/);
    }

    for (const [group, name, dataType] of [
      ['android', 'Settings History', 'AndroidSettingsHistory'],
      ['android', 'Combined Usage File', 'AndroidCombinedUsage'],
      ['other', 'Device Sharing Status', 'DeviceSharing'],
      ['android', 'Battery', 'AndroidBattery'],
      ['ios', 'Battery', 'IosBattery'],
      ['ios', 'Pedometer', 'IosPedometer'],
      ['ios', 'Screen Time', 'IosScreenTime'],
      ['ios', '15-Minute Screen Time', 'IosScreenTime15Min'],
      ['other', 'App Usage Survey', 'AppUsageSurvey'],
    ] as const) {
      act(() => exportButton(group, name).click());
      expect(exportButton(group, name).getAttribute('aria-pressed')).toBe('true');
      pickRange();
      act(() => screen.getByRole('button', { name: 'Download' }).click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(downloadCalls.at(-1)).toMatchObject({
        dataType,
        endDate: '2026-09-07',
        startDate: '2026-09-01',
        studyId: 'study-1',
      });
    }
  });

  test('offers retained diagnostics regardless of enabled collection modules', async () => {
    render(
      <DownloadParticipantDataModal onClose={() => undefined} participantIds={['participant-1']} studyId="study-1" />,
    );

    act(() => exportButton('android', 'Chronicle Diagnostics').click());
    pickRange();
    act(() => screen.getByRole('button', { name: 'Download' }).click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(downloadCalls.at(-1)).toMatchObject({ dataType: 'AndroidChronicleDiagnostics', studyId: 'study-1' });
  });
});

test('retained export categories remain offered when collection is off', () => {
  render(<DownloadParticipantDataModal onClose={() => {}} participantIds={['p1']} studyId="s1" />);
  for (const { label, platform } of PARTICIPANT_DATA_TYPE_OPTIONS)
    expect(exportButton(platform ?? 'other', label)).toBeTruthy();
});

test('any number of selected participants can download (results stream, nothing is capped)', async () => {
  const ids = Array.from({ length: 500 }, (_, index) => `p${index}`);
  render(<DownloadParticipantDataModal onClose={() => {}} participantIds={ids} studyId="s1" />);
  fireEvent.click(exportButton('android', 'Chronicle Diagnostics'));
  pickRange();
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Download' });
  expect(button.disabled).toBe(false);
  await act(() => fireEvent.click(button));
  expect(downloadCalls.at(-1)).toMatchObject({ participantIds: ids });
});
