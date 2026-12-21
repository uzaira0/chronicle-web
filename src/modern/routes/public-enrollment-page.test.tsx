import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { LanguageProvider } from '@/i18n';
import { getHttpsEnrollmentLink } from '@/lib/participant-links';
import { TRIAL_CA_PARAMETER } from '@/test/trial-ca';

import { PublicEnrollmentPage } from './public-enrollment-page';

const STUDY_ID = '28d661b8-a45a-41b6-aec4-ed9988fa28dc';
const ACCESS_CODE = 'Abc_123-'.repeat(8);
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.bcm.chronicle';
const originalFetch = globalThis.fetch;

function previewResponse(platform: 'android' | 'ios' = 'android') {
  return {
    manifest: {
      collectionSettings: { platform, version: 3, settingsVersion: 7, sources: {} },
      expiresAt: '2099-09-01T12:00:00Z',
      issuedAt: '2026-08-17T12:00:00Z',
      participantId: 'participant-7',
      participantPolicy: {
        consentDocumentUrl: 'https://public-study.example.org/consent',
        dataUseAndSharing: 'Only the approved research team may use the study records.',
        effectiveAt: '2026-08-01T00:00:00Z',
        expectedBenefits: 'This study may improve future research methods.',
        expectedDuration: 'Four weeks',
        foreseeableRisks: 'Privacy risks are described in the consent form.',
        privacyPolicyUrl: 'https://public-study.example.org/privacy',
        procedures: 'Keep Chronicle installed and answer the study prompts.',
        purpose: 'Understand daily technology use.',
        researchContact: 'Research Team, research@example.org',
        responsibleInstitution: 'Example Research Institute',
        retentionAndDeletion: 'Records follow the study retention schedule.',
        serverOperator: 'Example Research Institute IT',
        version: 'consent-7',
        withdrawalUrl: 'https://public-study.example.org/withdrawal',
      },
      withdrawalMode: 'ERASE',
      schemaVersion: 2,
      serverOrigin: 'https://public-study.example.org',
      settingsVersion: 7,
      studyDescription: 'A study of daily technology use.',
      studyId: STUDY_ID,
      studyTitle: 'Daily Technology Study',
    },
    manifestDigest: 'a'.repeat(64),
  };
}

const INVALID_ANDROID_PREVIEW_MUTATIONS: Array<[string, (preview: ReturnType<typeof previewResponse>) => void]> = [
  ['expiry before issuance', (preview) => (preview.manifest.issuedAt = '2100-01-01T00:00:00Z')],
  [
    'nonpositive collection revision',
    (preview) => {
      preview.manifest.settingsVersion = 0;
      preview.manifest.collectionSettings.settingsVersion = 0;
    },
  ],
  ['mismatched collection revisions', (preview) => (preview.manifest.collectionSettings.settingsVersion = 8)],
  ['an old manifest schema', (preview) => (preview.manifest.schemaVersion = 1)],
  ['an old collection settings version', (preview) => (preview.manifest.collectionSettings.version = 2)],
  ['the other platform projection', (preview) => (preview.manifest.collectionSettings.platform = 'ios')],
  [
    'an iOS source in the Android projection',
    (preview) => {
      preview.manifest.collectionSettings.sources = { ios_battery: { enabled: true } };
    },
  ],
  ['invalid policy effective date', (preview) => (preview.manifest.participantPolicy.effectiveAt = 'not-a-date')],
  [
    'policy effective date without offset',
    (preview) => (preview.manifest.participantPolicy.effectiveAt = '2026-08-01'),
  ],
  ['manifest issue time without offset', (preview) => (preview.manifest.issuedAt = '2026-08-17T12:00:00')],
  ['oversized policy version', (preview) => (preview.manifest.participantPolicy.version = 'v'.repeat(129))],
  ['oversized policy text', (preview) => (preview.manifest.participantPolicy.purpose = 'p'.repeat(8_001))],
];

describe('PublicEnrollmentPage', () => {
  beforeEach(() => {
    window.location.href =
      `https://public-study.example.org/chronicle/enroll?studyId=${STUDY_ID}` +
      `&participantId=participant-7#accessCode=${ACCESS_CODE}`;
    Reflect.set(window, '__CHRONICLE_RUNTIME_CONFIG__', { serverUrl: 'https://public-study.example.org' });
  });

  afterEach(() => {
    mock.restore();
    globalThis.fetch = originalFetch;
    Reflect.deleteProperty(window, '__CHRONICLE_RUNTIME_CONFIG__');
    window.location.href = 'https://public-study.example.org/';
    window.sessionStorage.clear();
  });

  test.each([
    [
      'ERASE',
      'Withdrawing stops collection at once. Data already collected is kept or erased by the study team, according to this study’s withdrawal policy.',
    ],
    ['KEEP_PRIOR_DATA', 'Withdrawing stops collection; this study keeps data collected before withdrawal.'],
  ])('discloses %s before the participant continues enrollment', async (mode, disclosure) => {
    const preview = previewResponse();
    preview.manifest.withdrawalMode = mode;
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(preview), { status: 200 })),
    ) as unknown as typeof fetch;
    render(<PublicEnrollmentPage />);
    expect(await screen.findByText(disclosure)).toBeTruthy();
    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent)
        .slice(1, 3),
    ).toEqual(['Expected Duration', 'What Happens']);
    expect(screen.getByRole('heading', { name: 'Use and Sharing' })).toBeTruthy();
  });

  // A pilot participant reads the disclosure in Spanish: the withdrawal mode, what Chronicle keeps
  // (consent evidence without automatic purge, IP addresses withheld), the operator, and the saved policy links.
  test.each([
    [
      'ERASE',
      'El equipo del estudio conserva o elimina los datos ya recopilados según la política de retiro de este estudio.',
    ],
    ['KEEP_PRIOR_DATA', 'este estudio conserva los datos recopilados antes del retiro.'],
  ])('discloses %s, retention and policy links in Spanish', async (mode, withdrawal) => {
    const preview = previewResponse();
    preview.manifest.withdrawalMode = mode;
    globalThis.fetch = mock(() => Promise.resolve(Response.json(preview))) as unknown as typeof fetch;
    try {
      render(
        <LanguageProvider initialSearch="?lang=es">
          <PublicEnrollmentPage />
        </LanguageProvider>,
      );
      expect(await screen.findByText(new RegExp(withdrawal))).toBeTruthy();
      const text = document.body.textContent ?? '';
      expect(text).toContain('Operador del servidor');
      expect(text).toContain('Example Research Institute IT');
      expect(text).toContain('Retención y eliminación');
      expect(
        screen
          .getAllByRole('heading', { level: 3 })
          .map((h) => h.textContent)
          .slice(1, 3),
      ).toEqual(['Duración prevista', 'Qué ocurrirá']);
      expect(screen.getByRole('heading', { name: 'Uso y compartición' })).toBeTruthy();
      expect(text).toContain('La evidencia de consentimiento conserva el ID del participante');
      expect(text).toContain('sin eliminación automática');
      expect(text).toContain('Las direcciones IP de los participantes no se incluyen en los registros de auditoría');
      expect(text).toContain('copias de seguridad rotativas');
      expect(text).toContain(
        'Después de instalar Chronicle, vuelva a esta página y toque “Abrir Chronicle para Android”.',
      );
      for (const english of ['Withdrawing', 'without automatic purge', 'Server Operator', 'Retention and Deletion'])
        expect(text).not.toContain(english);
      expect(screen.getByRole('link', { name: /Política de privacidad del estudio/ }).getAttribute('href')).toBe(
        'https://public-study.example.org/privacy',
      );
      expect(screen.getByRole('link', { name: /Información sobre el retiro del estudio/ }).getAttribute('href')).toBe(
        'https://public-study.example.org/withdrawal',
      );
    } finally {
      render(<LanguageProvider initialSearch="?lang=en">{null}</LanguageProvider>);
    }
  });

  test('loads and displays the authoritative server preview without putting the code in the URL', async () => {
    const fetchMock = mock(() => Promise.resolve(new Response(JSON.stringify(previewResponse()), { status: 200 })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    expect(await screen.findByRole('heading', { name: 'Daily Technology Study' })).toBeTruthy();
    expect(screen.getByText('Example Research Institute')).toBeTruthy();
    expect(screen.getByText('Example Research Institute IT')).toBeTruthy();
    expect(screen.getByText('https://public-study.example.org')).toBeTruthy();
    const records = screen.getByText(/Participant IP addresses are withheld/).closest('ul');
    expect(records?.querySelectorAll('li')).toHaveLength(6);
    const disclosure = records?.textContent;
    expect(disclosure).toContain('User-Agent');
    expect(disclosure).toContain('Staff requests may retain keyed IP fingerprints when configured');
    expect(disclosure).toContain('rotated backups');
    expect(disclosure).toContain('Consent evidence retains participant and random device IDs');
    expect(disclosure).toContain('versions, decisions and timestamps after participant or study erasure');
    expect(disclosure).toContain('without automatic purge');
    expect(disclosure).not.toContain('always records your IP address');

    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(requestUrl).toBe(
      `https://public-study.example.org/chronicle/v4/study/${STUDY_ID}/participant/participant-7/enrollment-preview?platform=android`,
    );
    expect(requestUrl).not.toContain(ACCESS_CODE);
    expect(new Headers(requestInit.headers).get('X-Chronicle-Enrollment-Code')).toBe(ACCESS_CODE);
    expect(requestInit.credentials).toBe('omit');
    expect(requestInit.redirect).toBe('error');
  });

  test('targets com.bcm.chronicle and keeps the study server download fallback credential-free', async () => {
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(previewResponse()), { status: 200 })),
    ) as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    const openApp = await screen.findByRole('link', { name: 'Open Chronicle for Android' });
    const handoff = openApp.getAttribute('href') ?? '';
    expect(handoff).toContain('intent://enroll?');
    expect(handoff).toContain(`#accessCode=${ACCESS_CODE}#Intent;`);
    expect(handoff).toContain('scheme=chronicle;');
    expect(handoff).toContain('package=com.bcm.chronicle;');
    expect(handoff).not.toContain('serverCa=');

    const fallback = /S\.browser_fallback_url=([^;]+);/.exec(handoff)?.[1];
    expect(fallback).toBeTruthy();
    expect(decodeURIComponent(fallback ?? '')).toBe('https://public-study.example.org/download-app');
    expect(decodeURIComponent(fallback ?? '')).not.toContain(ACCESS_CODE);

    const playLink = screen.getByRole('link', { name: 'Google Play (Enrolled Testers Only)' });
    expect(playLink.getAttribute('href')).toBe(PLAY_URL);
    expect(playLink.getAttribute('href')).not.toContain(ACCESS_CODE);
    const download = screen.getByRole('link', { name: 'Download from This Server' });
    expect(download.getAttribute('href')).toBe('/download-app');
    expect(download.getAttribute('rel')).toContain('noreferrer');
  });

  // The invitation the dashboard's QR/copy field carries (the production producer),
  // opened in the browser, hands Android exactly the study, participant, server, CA root and code, at both ends
  // of the code length and participant-id rules, on a public server and on a LAN trial server with its own CA.
  // With CHRONICLE_ENROLLMENT_HANDOFF_FIXTURE set, the produced links are written there for the Android consumer
  // test (Intent.parseUri) to read.
  test('the dashboard invitation reaches the Android handoff unchanged', async () => {
    const cases = [
      {
        accessCode: `${'Ab0_-'.repeat(6)}zz`,
        participantId: 'CL-001.a_b',
        serverCa: null,
        serverUrl: 'https://pilot-study.example.org',
        privateHost: false,
      },
      {
        accessCode: 'Z9_-'.repeat(64),
        participantId: `P${'x'.repeat(253)}.`,
        serverCa: TRIAL_CA_PARAMETER,
        serverUrl: 'https://192.168.10.20:8443',
        privateHost: true,
      },
    ];
    const produced: { invitation: string; handoff: string; expected: Record<string, string | null> }[] = [];
    for (const entry of cases) {
      Reflect.set(window, '__CHRONICLE_RUNTIME_CONFIG__', {
        allowPrivateServerUrl: entry.privateHost,
        serverUrl: entry.serverUrl,
      });
      const invitation = getHttpsEnrollmentLink(STUDY_ID, entry.participantId, {
        accessCode: entry.accessCode,
        serverCa: entry.serverCa,
      });
      const preview = previewResponse();
      preview.manifest.participantId = entry.participantId;
      preview.manifest.serverOrigin = entry.serverUrl;
      globalThis.fetch = mock(() => Promise.resolve(Response.json(preview))) as unknown as typeof fetch;
      window.location.href = invitation;
      const view = render(<PublicEnrollmentPage />);
      const handoff =
        (await screen.findByRole('link', { name: 'Open Chronicle for Android' })).getAttribute('href') ?? '';
      view.unmount();
      expect(window.location.hash).toBe('');

      const [address, fragment, intent] = handoff.split('#');
      expect(address?.startsWith('intent://enroll?')).toBe(true);
      const query = new URLSearchParams(address?.slice('intent://enroll?'.length));
      expect(Object.fromEntries(query)).toEqual({
        participantId: entry.participantId,
        serverUrl: entry.serverUrl,
        studyId: STUDY_ID,
        ...(entry.serverCa ? { serverCa: entry.serverCa } : {}),
      });
      expect(Object.fromEntries(new URLSearchParams(fragment))).toEqual({ accessCode: entry.accessCode });
      expect(intent?.startsWith('Intent;scheme=chronicle;package=com.bcm.chronicle;')).toBe(true);
      expect(intent?.endsWith(';end')).toBe(true);
      // The direct-link entry: the invitation itself names the same study, participant, CA and code.
      const direct = new URL(invitation);
      expect(direct.origin).toBe(entry.serverUrl);
      expect(direct.pathname).toBe('/chronicle/enroll');
      expect(direct.searchParams.get('participantId')).toBe(entry.participantId);
      expect(direct.searchParams.get('serverCa')).toBe(entry.serverCa);
      expect(new URLSearchParams(direct.hash.slice(1)).get('accessCode')).toBe(entry.accessCode);
      produced.push({
        invitation,
        handoff,
        expected: {
          accessCode: entry.accessCode,
          participantId: entry.participantId,
          serverCa: entry.serverCa,
          serverUrl: entry.serverUrl,
          studyId: STUDY_ID,
        },
      });
    }
    const out = process.env.CHRONICLE_ENROLLMENT_HANDOFF_FIXTURE;
    if (out) writeFileSync(out, `${JSON.stringify(produced, null, 2)}\n`);
  });

  // The same invitation opened on an iPhone continues in the iOS app with the same study, server and credential.
  test('an iPhone is offered the iOS app with the invitation unchanged', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
    });
    const fetchMock = mock(() => Promise.resolve(Response.json(previewResponse('ios'))));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    try {
      render(<PublicEnrollmentPage />);
      const openApp = await screen.findByRole('link', { name: 'Open Chronicle for iPhone or iPad' });
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/enrollment-preview?platform=ios'),
        expect.anything(),
      );
      expect(openApp.getAttribute('href')).toBe(
        `chronicle-test://enroll?studyId=${STUDY_ID}&participantId=participant-7` +
          `&serverUrl=https%3A%2F%2Fpublic-study.example.org#accessCode=${ACCESS_CODE}`,
      );
      expect(screen.queryByRole('link', { name: 'Open Chronicle for Android' })).toBeNull();
      expect(screen.queryByRole('link', { name: 'Google Play (Enrolled Testers Only)' })).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'userAgent');
    }
  });

  test('hands the local trial CA root from the invitation to the app unchanged', async () => {
    window.location.href =
      `https://public-study.example.org/chronicle/enroll?studyId=${STUDY_ID}` +
      `&participantId=participant-7&serverCa=${TRIAL_CA_PARAMETER}#accessCode=${ACCESS_CODE}`;
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(previewResponse()), { status: 200 })),
    ) as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    const openApp = await screen.findByRole('link', { name: 'Open Chronicle for Android' });
    const handoff = openApp.getAttribute('href') ?? '';
    const query = new URLSearchParams(handoff.slice(handoff.indexOf('?') + 1, handoff.indexOf('#')));
    expect(query.get('serverCa')).toBe(TRIAL_CA_PARAMETER);
    expect(query.get('serverUrl')).toBe('https://public-study.example.org');
  });

  test.each([
    ['too short', 'AAAA'],
    ['not base64url', `${TRIAL_CA_PARAMETER.slice(0, 200)}+/=`],
    ['empty', ''],
    ['not DER', 'A'.repeat(120)],
    ['truncated certificate', TRIAL_CA_PARAMETER.slice(0, -8)],
  ])('rejects an invitation whose CA root parameter is %s', async (_label, serverCa) => {
    window.location.href =
      `https://public-study.example.org/chronicle/enroll?studyId=${STUDY_ID}` +
      `&participantId=participant-7&serverCa=${encodeURIComponent(serverCa)}#accessCode=${ACCESS_CODE}`;
    const fetchMock = mock(() => Promise.resolve(new Response(JSON.stringify(previewResponse()), { status: 200 })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    expect(await screen.findByText(/incomplete or invalid/i)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open Chronicle for Android' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('does not offer an app handoff when the preview identity does not match the invitation', async () => {
    const mismatched = previewResponse();
    mismatched.manifest.participantId = 'someone-else';
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(mismatched), { status: 200 })),
    ) as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    await waitFor(() => {
      expect(screen.getByText(/study disclosure could not be verified/i)).toBeTruthy();
    });
    expect(screen.queryByRole('link', { name: 'Open Chronicle for Android' })).toBeNull();
  });

  // The participant answers in the app whether anyone else uses the phone; the page says so only when the study
  // collects Shared Device Use.
  test.each([
    [{ android_user_identification: { enabled: true, required: true } }, true],
    [{ android_user_identification: { enabled: false } }, false],
    [{}, false],
  ])(
    'tells the participant about the shared-phone question only when the study asks it (%o)',
    async (sources, shown) => {
      const preview = previewResponse();
      (preview.manifest.collectionSettings as { sources: Record<string, unknown> }).sources = sources;
      globalThis.fetch = mock(() =>
        Promise.resolve(new Response(JSON.stringify(preview), { status: 200 })),
      ) as unknown as typeof fetch;

      render(<PublicEnrollmentPage />);

      expect(await screen.findByRole('heading', { name: 'Daily Technology Study' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Does Anyone Else Use This Phone?' }) !== null).toBe(shown);
    },
  );

  test('asks the shared-phone question in Spanish for a Spanish-speaking participant', async () => {
    const preview = previewResponse();
    (preview.manifest.collectionSettings as { sources: Record<string, unknown> }).sources = {
      android_user_identification: { enabled: true, required: true },
    };
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(preview), { status: 200 })),
    ) as unknown as typeof fetch;

    try {
      const view = render(
        <LanguageProvider initialSearch="?lang=es">
          <PublicEnrollmentPage />
        </LanguageProvider>,
      );
      expect(await screen.findByRole('heading', { name: '¿Alguien más usa este teléfono?' })).toBeTruthy();
      view.unmount();
    } finally {
      // The language choice persists; later tests read English.
      localStorage.removeItem('chronicle.language');
      render(<LanguageProvider initialSearch="?lang=en">{null}</LanguageProvider>).unmount();
    }
  });

  test('accepts a valid authoritative preview whose optional short description is blank', async () => {
    const preview = previewResponse();
    preview.manifest.studyDescription = '';
    globalThis.fetch = mock(() =>
      Promise.resolve(new Response(JSON.stringify(preview), { status: 200 })),
    ) as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    expect(await screen.findByRole('heading', { name: 'Daily Technology Study' })).toBeTruthy();
    expect(screen.getByText(/did not provide a short description/i)).toBeTruthy();
  });

  test('rejects a credential in the query string without contacting the study server', () => {
    window.location.href =
      `https://public-study.example.org/chronicle/enroll?studyId=${STUDY_ID}` +
      '&participantId=participant-7&accessCode=query-secret';
    const fetchMock = mock(() => Promise.resolve(new Response('{}', { status: 200 })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    expect(screen.getByText(/credential must be in the URL fragment/i)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Open Chronicle for Android' })).toBeNull();
  });

  // An operator who left the public server URL unset (or set it to a private address) gets a page that says so,
  // never a preview fetched from wherever the page happens to be served.
  test('a deployment without a valid public server says so without contacting any server', () => {
    Reflect.set(window, '__CHRONICLE_RUNTIME_CONFIG__', { serverUrl: 'https://10.0.0.5' });
    const fetchMock = mock(() => Promise.resolve(new Response('{}', { status: 200 })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    expect(screen.getByText('This enrollment page does not have a valid public study server.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: 'Open Chronicle for Android' })).toBeNull();
    expect(window.location.hash).toBe('');
  });

  test('rejects a fragment credential that the Android app cannot consume', () => {
    window.location.href =
      `https://public-study.example.org/chronicle/enroll?studyId=${STUDY_ID}` +
      '&participantId=participant-7#accessCode=short';
    const fetchMock = mock(() => Promise.resolve(new Response('{}', { status: 200 })));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(<PublicEnrollmentPage />);

    expect(screen.getByText(/incomplete or invalid/i)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(INVALID_ANDROID_PREVIEW_MUTATIONS)(
    'does not offer a handoff for a preview Android rejects: %s',
    async (_name, mutatePreview) => {
      const preview = previewResponse();
      mutatePreview(preview);
      globalThis.fetch = mock(() =>
        Promise.resolve(new Response(JSON.stringify(preview), { status: 200 })),
      ) as unknown as typeof fetch;

      render(<PublicEnrollmentPage />);

      await waitFor(() => {
        expect(screen.getByText(/study disclosure could not be verified/i)).toBeTruthy();
      });
      expect(screen.queryByRole('link', { name: 'Open Chronicle for Android' })).toBeNull();
    },
  );

  test.each([408, 429, 503])(
    'retries HTTP %s with the original invitation after clearing the address',
    async (status) => {
      const fetchMock = mock()
        .mockImplementationOnce(() => Promise.resolve(new Response('', { status })))
        .mockImplementationOnce(() => Promise.resolve(new Response(JSON.stringify(previewResponse()))));
      globalThis.fetch = fetchMock as unknown as typeof fetch;
      render(<PublicEnrollmentPage />);
      expect(
        await screen.findByText('The study server is temporarily busy or unavailable. Try again shortly.'),
      ).toBeTruthy();
      expect(window.location.hash).toBe('');
      expect(screen.queryByText(/ask.*new link/i)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
      expect(await screen.findByRole('heading', { name: 'Daily Technology Study' })).toBeTruthy();
      expect(
        new Headers((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers).get(
          'X-Chronicle-Enrollment-Code',
        ),
      ).toBe(ACCESS_CODE);
    },
  );

  test.each([
    [new TypeError('Failed to fetch'), 'Could not contact the study server. Check your connection and try again.'],
    [new DOMException('Request timed out', 'TimeoutError'), 'The study server did not respond in time. Try again.'],
  ])('keeps the invitation available after a transport failure (%s)', async (failure, message) => {
    const fetchMock = mock()
      .mockImplementationOnce(() => Promise.reject(failure))
      .mockImplementationOnce(() => Promise.resolve(new Response(JSON.stringify(previewResponse()))));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    render(<PublicEnrollmentPage />);
    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    expect(await screen.findByRole('heading', { name: 'Daily Technology Study' })).toBeTruthy();
  });

  test.each([401, 410])('asks for a new link only for credential rejection (%s)', async (status) => {
    globalThis.fetch = mock(() => Promise.resolve(new Response('', { status }))) as unknown as typeof fetch;
    render(<PublicEnrollmentPage />);
    expect(await screen.findByText(/invitation is invalid, expired, or already used/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try Again' })).toBeNull();
  });

  test.each([
    [200, 'not-json', 'The study server returned an unreadable response. Contact your study team.'],
    [409, '', 'The study disclosure could not be verified. Ask your study team to check the study configuration.'],
    [403, '', 'Study access is unavailable. Ask your study team to check your participation.'],
  ])('separates response and configuration failures (%s)', async (status, body, message) => {
    globalThis.fetch = mock(() => Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch;
    render(<PublicEnrollmentPage />);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText(/ask.*new link/i)).toBeNull();
  });

  test('tells the participant to return here after installing from Google Play', async () => {
    globalThis.fetch = mock(() => Promise.resolve(Response.json(previewResponse()))) as unknown as typeof fetch;
    render(<PublicEnrollmentPage />);
    expect(
      await screen.findByText('After installing Chronicle, return to this page and tap “Open Chronicle for Android”.'),
    ).toBeTruthy();
  });

  // A reload, a tab Android discarded while the participant was in Google Play, or a return through history arrives
  // without the access code the first load removed from the address. The tab keeps the invitation for that.
  describe('returning to the invitation in the same tab', () => {
    const PREVIEW_PATH = `/chronicle/v4/study/${STUDY_ID}/participant/participant-7/enrollment-preview?platform=android`;
    const STRIPPED = `https://public-study.example.org/chronicle/enroll?studyId=${STUDY_ID}&participantId=participant-7`;

    function server(...statuses: number[]) {
      const codes: (string | null)[] = [];
      globalThis.fetch = mock((input: RequestInfo | URL, init?: RequestInit) => {
        expect(input instanceof Request ? input.url : input.toString()).toEndWith(PREVIEW_PATH);
        codes.push(new Headers(init?.headers).get('X-Chronicle-Enrollment-Code'));
        const status = statuses[codes.length - 1] ?? 200;
        return Promise.resolve(status === 200 ? Response.json(previewResponse()) : new Response('', { status }));
      }) as unknown as typeof fetch;
      return codes;
    }

    async function load(expected: string | RegExp) {
      const view = render(<PublicEnrollmentPage />);
      expect(await screen.findByText(expected)).toBeTruthy();
      view.unmount();
    }

    test('a reload of the stripped address restores the invitation and sends the same code', async () => {
      const codes = server();
      await load('Daily Technology Study');
      expect(window.location.href).toBe(STRIPPED);
      await load('Daily Technology Study');
      expect(codes).toEqual([ACCESS_CODE, ACCESS_CODE]);
      expect(window.location.hash).toBe('');
    });

    test('the kept code is offered only to the study and participant it was issued for', async () => {
      const codes = server();
      await load('Daily Technology Study');
      window.location.href = STRIPPED.replace('participant-7', 'participant-8');
      await load(/incomplete or invalid/i);
      window.location.href = STRIPPED.replace(STUDY_ID, '11111111-1111-4111-8111-111111111111');
      await load(/incomplete or invalid/i);
      window.location.href = STRIPPED;
      await load('Daily Technology Study');
      expect(codes).toEqual([ACCESS_CODE, ACCESS_CODE]);
    });

    test('an address that carries a code replaces the kept invitation', async () => {
      const codes = server();
      await load('Daily Technology Study');
      const newer = 'Newer_12'.repeat(8);
      window.location.href = `${STRIPPED}#accessCode=${newer}`;
      await load('Daily Technology Study');
      window.location.href = STRIPPED;
      await load('Daily Technology Study');
      expect(codes).toEqual([ACCESS_CODE, newer, newer]);
    });

    test('a kept invitation that fails the address rules is forgotten', async () => {
      const codes = server();
      await load('Daily Technology Study');
      const key = window.sessionStorage.key(0) ?? '';
      const kept = JSON.parse(window.sessionStorage.getItem(key) ?? '{}') as Record<string, unknown>;
      window.sessionStorage.setItem(key, JSON.stringify({ ...kept, accessCode: 'short' }));
      window.location.href = STRIPPED;
      await load(/incomplete or invalid/i);
      expect(window.sessionStorage.getItem(key)).toBeNull();
      expect(codes).toEqual([ACCESS_CODE]);
    });

    test.each([401, 410])('a %s answer forgets the invitation', async (status) => {
      const codes = server(200, status);
      await load('Daily Technology Study');
      await load(/invitation is invalid, expired, or already used/);
      await load(/incomplete or invalid/i);
      expect(codes).toEqual([ACCESS_CODE, ACCESS_CODE]);
    });

    test('a retryable answer keeps the invitation for the next load', async () => {
      const codes = server(503);
      await load('The study server is temporarily busy or unavailable. Try again shortly.');
      window.location.href = STRIPPED;
      await load('Daily Technology Study');
      expect(codes).toEqual([ACCESS_CODE, ACCESS_CODE]);
    });

    test('storage that throws leaves the first load working', async () => {
      const codes = server();
      const descriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        get() {
          throw new DOMException('Storage is disabled', 'SecurityError');
        },
      });
      try {
        await load('Daily Technology Study');
        expect(codes).toEqual([ACCESS_CODE]);
        expect(window.location.hash).toBe('');
      } finally {
        if (descriptor) Object.defineProperty(window, 'sessionStorage', descriptor);
        else Reflect.deleteProperty(window, 'sessionStorage');
      }
    });
  });
});
