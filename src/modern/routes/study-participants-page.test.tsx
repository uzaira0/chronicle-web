import { describe, expect, mock, test } from 'bun:test';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { Table, TableBody } from '@/components/ui/table';
import { LanguageProvider } from '@/i18n';
import { formatDisplayDateTime } from '@/lib/format';
import {
  type ParticipantConsentState,
  type StudyDeviceInstance,
  studyOperationsApi,
} from '@/state/study-operations-api';
import iosDevices from '@/test/golden/backend-ios-study-devices.json';
import { installRelativeRequest, routeFetch } from '@/test/http-fixtures';
import { createApiStore } from '@/test/study-operations-store';

// Every ParticipantRow body renders exactly one activity cell, so counting the cell's renders
// counts row re-renders. The wrapper delegates to the real cell, so other tests are unaffected.
let activityCellRenders = 0;
// Bind the real function first: mock.module rewrites the live module namespace in place.
const { ParticipantActivityCell: RealActivityCell } = await import('@/components/participant-activity-cell');
const ParticipantActivityCell = (props: Parameters<typeof RealActivityCell>[0]) => {
  activityCellRenders += 1;
  return RealActivityCell(props);
};
await mock.module('@/components/participant-activity-cell', () => ({
  ParticipantActivityCell,
}));
const AndroidDiagnosticsPanel = () => null;
await mock.module('@/components/android-diagnostics-panel', () => ({ AndroidDiagnosticsPanel }));
const { ParticipantRow } = await import('./study-participants-page');

const mockParticipant = {
  candidate: { id: 'test-c-1' },
  participantId: 'test-p-1',
  participationStatus: 'ENROLLED' as const,
  participantTags: ['tag1'],
  enrollmentDate: '2023-01-01',
};

describe('StudyParticipantsPage - collection state', () => {
  const renderRow = (consentState: ParticipantConsentState, canDelete = true) =>
    render(
      <Table>
        <TableBody>
          <ParticipantRow
            colCount={11}
            canDelete={canDelete}
            handleSingleDelete={() => {}}
            hardwareSensorsEnabled={false}
            hasTud={false}
            isExpanded={false}
            isSelected={false}
            participant={{ ...mockParticipant, consentState }}
            studyId="study-test"
            participantAcknowledgments={[]}
            participantDevices={[]}
            participantSensors={[]}
            selectedAndroidSensors={[]}
            setModal={() => {}}
            toggleExpanded={() => {}}
            toggleSelected={() => {}}
          />
        </TableBody>
      </Table>,
    );

  // Deleting a participant needs OWNER on the study; a researcher without it is never offered Delete.
  test.each([
    [true, 1],
    [false, 0],
  ])('the row menu offers Delete only to an owner (owner: %s)', (canDelete, count) => {
    renderRow({ declinedRequiredSources: [], sourcesAwaitingDecision: [] }, canDelete);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More Actions' }), { button: 0, ctrlKey: false });
    expect(screen.queryAllByRole('menuitem', { name: 'Delete' })).toHaveLength(count);
  });

  // The server reads the decisions; the row shows its reading instead of a quiet "Enrolled".
  test('an enrolled participant who declined a required data type shows collection stopped and the next step', () => {
    renderRow({ declinedRequiredSources: ['android_battery', 'ios_screen_time'], sourcesAwaitingDecision: [] });
    expect(screen.queryByText('Enrolled')).toBeNull();
    expect(screen.getByText('Collection Stopped')).toBeTruthy();
    expect(screen.getByText(/declined a required data type: Android: Battery; iOS: Screen Time\./)).toBeTruthy();
    expect(screen.getByText(/Data Sharing in the Chronicle app/)).toBeTruthy();
  });

  // The pilot study's required source declined, read by a Spanish-speaking researcher.
  test('a declined required usage source reads as stopped collection with the next step in Spanish', () => {
    const view = render(
      <LanguageProvider initialSearch="?lang=es">
        <Table>
          <TableBody>
            <ParticipantRow
              colCount={11}
              canDelete
              handleSingleDelete={() => {}}
              hardwareSensorsEnabled={false}
              hasTud={false}
              isExpanded={false}
              isSelected={false}
              participant={{
                ...mockParticipant,
                consentState: { declinedRequiredSources: ['android_usage_events'], sourcesAwaitingDecision: [] },
              }}
              studyId="study-test"
              participantAcknowledgments={[]}
              participantDevices={[]}
              participantSensors={[]}
              selectedAndroidSensors={[]}
              setModal={() => {}}
              toggleExpanded={() => {}}
              toggleSelected={() => {}}
            />
          </TableBody>
        </Table>
      </LanguageProvider>,
    );
    try {
      expect(screen.getByText('Recopilación detenida')).toBeTruthy();
      expect(
        screen.getByText(
          /rechazó un tipo de datos obligatorio: Android: Uso de aplicaciones\. Pídale que lo active en Datos compartidos/,
        ),
      ).toBeTruthy();
      expect(screen.queryByText('Collection Stopped')).toBeNull();
    } finally {
      view.unmount();
      render(<LanguageProvider initialSearch="?lang=en">{null}</LanguageProvider>).unmount();
    }
  });

  test('an enrolled participant with data types awaiting review says which ones and what to do', () => {
    renderRow({ declinedRequiredSources: [], sourcesAwaitingDecision: ['ios_pedometer'] });
    expect(screen.getByText('Enrolled')).toBeTruthy();
    expect(screen.getByText(/Waiting for the participant to review: iOS: Pedometer\./)).toBeTruthy();
  });

  test('a participant with nothing outstanding stays quietly enrolled', () => {
    renderRow({ declinedRequiredSources: [], sourcesAwaitingDecision: [] });
    expect(screen.getByText('Enrolled')).toBeTruthy();
    expect(screen.queryByText(/Waiting for the participant/)).toBeNull();
  });
});

describe('StudyParticipantsPage - Accessibility', () => {
  test('shows a withdrawn participant and the withdrawal date', () => {
    const withdrawnAt = '2026-10-07T14:00:00Z';
    render(
      <Table>
        <TableBody>
          <ParticipantRow
            colCount={11}
            canDelete
            handleSingleDelete={() => {}}
            hardwareSensorsEnabled={false}
            hasTud={false}
            isExpanded={false}
            isSelected={false}
            participant={{ ...mockParticipant, participationStatus: 'NOT_ENROLLED', withdrawnAt }}
            studyId="study-test"
            participantAcknowledgments={[]}
            participantDevices={[]}
            participantSensors={[]}
            selectedAndroidSensors={[]}
            setModal={() => {}}
            toggleExpanded={() => {}}
            toggleSelected={() => {}}
          />
        </TableBody>
      </Table>,
    );
    expect(screen.getByText('Withdrawn')).toBeTruthy();
    expect(screen.getByText(formatDisplayDateTime(withdrawnAt))).toBeTruthy();
  });

  test('ParticipantRow has correct ARIA labels', () => {
    render(
      <Table>
        <TableBody>
          <ParticipantRow
            colCount={11}
            canDelete
            handleSingleDelete={() => {}}
            hardwareSensorsEnabled={false}
            hasTud={false}
            isExpanded={false}
            isSelected={false}
            participant={mockParticipant}
            studyId="study-test"
            participantAcknowledgments={[]}
            participantDevices={[]}
            participantSensors={[]}
            selectedAndroidSensors={[]}
            setModal={() => {}}
            toggleExpanded={() => {}}
            toggleSelected={() => {}}
          />
        </TableBody>
      </Table>,
    );

    const checkbox = screen.getByLabelText(/select participant test-p-1/i);
    expect(checkbox).toBeTruthy();
    expect(checkbox.getAttribute('type')).toBe('checkbox');

    const expandBtn = screen.getByLabelText(/expand row/i);
    expect(expandBtn).toBeTruthy();
  });

  // WCAG 2.5.5 AAA: the 16px checkbox and the chevron get a 44px hit area.
  test('ParticipantRow controls have 44px targets', () => {
    render(
      <Table>
        <TableBody>
          <ParticipantRow
            colCount={11}
            canDelete
            handleSingleDelete={() => {}}
            hardwareSensorsEnabled={false}
            hasTud={false}
            isExpanded={false}
            isSelected={false}
            participant={mockParticipant}
            studyId="study-test"
            participantAcknowledgments={[]}
            participantDevices={[]}
            participantSensors={[]}
            selectedAndroidSensors={[]}
            setModal={() => {}}
            toggleExpanded={() => {}}
            toggleSelected={() => {}}
          />
        </TableBody>
      </Table>,
    );
    const target = (element: Element | null) => (element?.className ?? '').split(/\s+/);
    const checkboxHitArea = screen.getByLabelText(/select participant test-p-1/i).closest('label');
    for (const element of [checkboxHitArea, screen.getByLabelText(/expand row/i)]) {
      expect(target(element)).toContain('min-h-11');
      expect(target(element)).toContain('min-w-11');
    }
  });

  function renderExpandedDevices(
    participantDevices: StudyDeviceInstance[],
    participantId = mockParticipant.participantId,
  ) {
    render(
      <Table>
        <TableBody>
          <ParticipantRow
            colCount={11}
            canDelete
            handleSingleDelete={() => {}}
            hardwareSensorsEnabled={false}
            hasTud={false}
            isExpanded={true}
            isSelected={false}
            participant={{ ...mockParticipant, participantId }}
            studyId="study-test"
            participantAcknowledgments={[]}
            participantDevices={participantDevices}
            participantSensors={[]}
            selectedAndroidSensors={[]}
            setModal={() => {}}
            toggleExpanded={() => {}}
            toggleSelected={() => {}}
          />
        </TableBody>
      </Table>,
    );
  }

  test('ParticipantRow has collapse label when expanded', () => {
    renderExpandedDevices([]);
    expect(screen.getByLabelText(/collapse row/i)).toBeTruthy();
  });

  test('the device list renders an iOS enrollment without a device name or installation ID', async () => {
    const restoreRequest = installRelativeRequest();
    const originalFetch = globalThis.fetch;
    const store = createApiStore();
    try {
      globalThis.fetch = routeFetch({
        'GET /chronicle/api/web/study/study-test/devices': () => Response.json(iosDevices),
      });
      const byParticipant = await store
        .dispatch(studyOperationsApi.endpoints.getStudyDevices.initiate('study-test', { subscribe: false }))
        .unwrap();
      const devices = byParticipant['device-participant'] ?? [];
      expect(devices).toHaveLength(1);
      expect(devices[0]?.sourceDevice).toMatchObject({ systemName: 'iOS', model: 'iPhone' });
      expect(devices[0]?.sourceDevice).not.toHaveProperty('name');
      expect(devices[0]?.sourceDevice).not.toHaveProperty('randomDeviceId');
      renderExpandedDevices(devices, 'device-participant');
      expect(screen.getByText('Device Instances (1)')).toBeTruthy();
      expect(screen.getByText('iOS Instance(s)')).toBeTruthy();
      expect(screen.getByText('No Committed iOS Rows')).toBeTruthy();
    } finally {
      globalThis.fetch = originalFetch;
      restoreRequest();
      store.dispatch(studyOperationsApi.util.resetApiState());
    }
  });

  test('only the exact Ios device type shows the iOS panel without upload data', () => {
    renderExpandedDevices([{ deviceType: 'Ios' }]);
    expect(screen.getByText('iOS Upload Status')).toBeTruthy();
  });

  test('other devices and unrecognized values do not imply iOS enrollment', () => {
    renderExpandedDevices([
      { deviceType: 'Android' },
      { deviceType: 'None' },
      {},
      // @ts-expect-error The generated API excludes near matches, but a malformed response can still reach the UI.
      { deviceType: 'NotIos' },
      // @ts-expect-error Display casing is not a wire value.
      { deviceType: 'iOS' },
    ]);
    expect(screen.queryByText('iOS Upload Status')).toBeNull();
    expect(screen.getByText('Android Instance(s)')).toBeTruthy();
    expect(screen.getByText('Device Instance(s)')).toBeTruthy();
  });

  test('ParticipantRow shows iOS upload status when expanded', () => {
    render(
      <Table>
        <TableBody>
          <ParticipantRow
            colCount={11}
            canDelete
            handleSingleDelete={() => {}}
            hardwareSensorsEnabled={false}
            hasTud={false}
            iosUploadStatus={{
              committedRows: 166,
              lastCommittedAt: '2026-06-25T03:44:00Z',
              lastObservationEndAt: '2026-06-25T03:40:00Z',
              participantId: 'test-p-1',
            }}
            isExpanded={true}
            isSelected={false}
            participant={mockParticipant}
            studyId="study-test"
            participantAcknowledgments={[]}
            participantDevices={[{ deviceType: 'Ios' }]}
            participantSensors={[]}
            selectedAndroidSensors={[]}
            setModal={() => {}}
            toggleExpanded={() => {}}
            toggleSelected={() => {}}
          />
        </TableBody>
      </Table>,
    );

    expect(screen.getByText('iOS Upload Status')).toBeTruthy();
    expect(screen.getByText('166')).toBeTruthy();
    // iOS keeps its case: a CSS uppercase on these labels prints IOS.
    for (const text of ['iOS Upload Status', 'iOS Instance(s)'])
      expect(screen.getByText(text).className).not.toMatch(/(^|\s)(uppercase|capitalize)(\s|$)/);
  });
});

// Toggling one row of a long table must re-render only that row.
const EMPTY: never[] = [];
const participants = Array.from({ length: 500 }, (_, index) => ({
  candidate: { id: `c-${index}` },
  participantId: `p-${index}`,
  participationStatus: 'ENROLLED' as const,
  participantTags: EMPTY,
}));
const noop = () => {};

function Harness() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // Same shape as the page: a stable functional-update callback.
  const toggleSelected = useCallback((id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  return (
    <Table>
      <TableBody>
        {participants.map((participant) => (
          <ParticipantRow
            colCount={11}
            canDelete
            handleSingleDelete={noop}
            hardwareSensorsEnabled={false}
            hasTud={false}
            isExpanded={false}
            isSelected={selected.has(participant.participantId)}
            key={participant.participantId}
            participant={participant}
            studyId="study-test"
            participantAcknowledgments={EMPTY}
            participantDevices={EMPTY}
            participantSensors={EMPTY}
            selectedAndroidSensors={EMPTY}
            setModal={noop}
            toggleExpanded={noop}
            toggleSelected={toggleSelected}
          />
        ))}
      </TableBody>
    </Table>
  );
}

describe('StudyParticipantsPage - row re-renders', () => {
  test('selecting one of 500 rows re-renders that row alone', () => {
    render(<Harness />);
    expect(activityCellRenders).toBeGreaterThanOrEqual(500);
    activityCellRenders = 0;
    act(() => {
      fireEvent.click(screen.getByLabelText('Select Participant p-250'));
    });
    expect(screen.getByLabelText<HTMLInputElement>('Select Participant p-250').checked).toBe(true);
    expect(activityCellRenders).toBe(1);
    // The claim is the render count; mounting 500 rows under happy-dom on a loaded host can
    // pass the 5 s default without anything being wrong.
  }, 60_000);
});
