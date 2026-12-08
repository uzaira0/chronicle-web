import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AsyncConfirmDialog } from '@/components/async-confirm-dialog';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslator } from '@/i18n';
import { getErrorMessage, isAlreadyRegisteredError } from '@/lib/errors';
import {
  getDefaultEnrollmentServerUrl,
  getHttpsEnrollmentLink,
  isValidParticipantAccessCode,
  loadInvitationServerCa,
  PARTICIPANT_ID_RULE,
} from '@/lib/participant-links';
import {
  useGetStudyApiKeyScopesQuery,
  useIssueParticipantAccessCodeMutation,
  useListEnrolledDeviceKeysQuery,
  useLookupLiveEnrollmentCodeMutation,
  useRegisterParticipantMutation,
  useRevokeStudyApiKeyMutation,
} from '@/state/study-operations-api';

// Version 40 at L correction holds at most 2,953 bytes. Invitation URLs are ASCII-escaped.
export const MAX_QR_BYTE_LENGTH = 2_953;

type QrEnrollmentModalProps = {
  onClose: () => void;
  participantId?: string | undefined;
  /** Typed-id mode: the ids already registered. Any other valid id is registered before a link names it. */
  registeredParticipantIds?: ReadonlySet<string>;
  studyId: string;
};

const NO_PARTICIPANT_IDS: ReadonlySet<string> = new Set();

function readPublicServerConfiguration(fallback: string): { error: string | null; serverUrl: string | null } {
  try {
    return { error: null, serverUrl: getDefaultEnrollmentServerUrl() };
  } catch (error: unknown) {
    return {
      error: error instanceof Error ? error.message : fallback,
      serverUrl: null,
    };
  }
}

type IssuedCode = { accessCode: string; participantId: string };

// The server binds an enrollment code to the participant it was issued for; pairing it with any
// other id yields a QR that enrollment rejects.
// `serverCa` is undefined until the deployment's CA root (local HTTPS trial only) has been read.
function buildQrLink(
  issued: IssuedCode | null,
  participantId: string,
  publicServerUrl: string | null,
  studyId: string,
  serverCa: string | null | undefined,
): string {
  if (!issued || issued.participantId !== participantId.trim() || !publicServerUrl || serverCa === undefined) return '';
  return getHttpsEnrollmentLink(studyId, issued.participantId, { accessCode: issued.accessCode, serverCa });
}

function EnrollmentQr({ label, link, hasServerCa }: { label: string; link: string; hasServerCa: boolean }) {
  if (link.length > MAX_QR_BYTE_LENGTH) return null;
  return (
    <div className="flex justify-center rounded-lg border border-border bg-white p-4">
      {/* qrcode.react emits a bare <svg>, which has no accessible name — axe
        flags it serious/svg-img-alt. The URL itself is below in a copyable
        field, so the name only has to identify what the graphic is. */}
      <QRCodeSVG
        aria-label={label}
        role="img"
        boostLevel={!hasServerCa}
        className="h-auto max-w-full"
        level="L"
        marginSize={4}
        size={hasServerCa ? 384 : 200}
        value={link}
      />
    </div>
  );
}

function EnrollmentQrPlaceholder({ pending, error }: { pending: boolean; error: string | null }) {
  const { t } = useTranslator();
  return (
    <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
      {error ? t('participant_access.server_ca_unavailable') : pending ? t('common.loading') : t('qr_modal.enter_pid')}
    </div>
  );
}

function typedIdKind(id: string, registered: boolean): 'empty' | 'invalid' | 'new' | 'registered' {
  if (!id) return 'empty';
  if (!PARTICIPANT_ID_RULE.test(id)) return 'invalid';
  return registered ? 'registered' : 'new';
}

function actionLabelKey(issuing: boolean, issued: boolean, needsRegistration: boolean): string {
  if (issuing) return 'qr_modal.issuing';
  if (issued) return 'qr_modal.replace';
  return needsRegistration ? 'qr_modal.register_and_issue' : 'qr_modal.issue';
}

function TypedParticipantIdField({
  disabled,
  invalid,
  onChange,
  registeredParticipantIds,
  value,
}: {
  disabled: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
  registeredParticipantIds: ReadonlySet<string>;
  value: string;
}) {
  const { t } = useTranslator();
  return (
    <div className="space-y-1.5">
      <Label htmlFor="qr-pid">{t('common.participant_id')}</Label>
      <Input
        aria-describedby={invalid ? 'qr-pid-error' : undefined}
        aria-invalid={invalid}
        disabled={disabled}
        id="qr-pid"
        list="qr-pid-registered"
        name="participant-id"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('qr_modal.pid_placeholder')}
        value={value}
      />
      <datalist id="qr-pid-registered">
        {[...registeredParticipantIds].map((id) => (
          <option key={id} value={id} />
        ))}
      </datalist>
      {invalid && (
        <p className="text-xs text-destructive" id="qr-pid-error" role="alert">
          {t('participants.new_id_invalid')}
        </p>
      )}
    </div>
  );
}

function EnrolledDevices({ studyId, participantId }: { studyId: string; participantId: string }) {
  const { t } = useTranslator();
  const { currentData: keys } = useListEnrolledDeviceKeysQuery(
    { studyId, participantId },
    { pollingInterval: 30_000, refetchOnFocus: true },
  );
  const devices = Array.isArray(keys) ? keys : [];
  const { currentData: scopes } = useGetStudyApiKeyScopesQuery(studyId, { skip: devices.length === 0 });
  const [endEnrollment] = useRevokeStudyApiKeyMutation();
  const [target, setTarget] = useState<string | null>(null);
  if (!devices.length) return null;
  const canEnd = scopes?.includes('WRITE') === true;
  return (
    <div className="space-y-2 rounded-md border border-warning bg-warning-bg p-3">
      <h3 className="text-sm font-semibold">{t('qr_modal.device_already_enrolled')}</h3>
      <ul className="space-y-2">
        {devices.map((device) => (
          <li className="flex flex-wrap items-center gap-2" key={device.keyId}>
            <code className="min-w-0 break-all text-xs" translate="no">
              {device.randomDeviceId}
            </code>
            {canEnd && (
              <Button onClick={() => setTarget(device.keyId)} size="sm" type="button" variant="outline">
                {t('qr_modal.end_device_enrollment')}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <AsyncConfirmDialog
        allowed={canEnd}
        destructive
        open={target !== null}
        onClose={() => setTarget(null)}
        title={t('qr_modal.end_device_title')}
        description={t('qr_modal.end_device_description')}
        confirmLabel={t('qr_modal.confirm_end_enrollment')}
        pendingLabel={t('qr_modal.ending_enrollment')}
        failureMessage={t('qr_modal.end_enrollment_failed')}
        onConfirm={async () => {
          if (target !== null) await endEnrollment({ studyId, keyId: target }).unwrap();
        }}
      >
        <code className="block break-all text-xs" translate="no">
          {devices.find((device) => device.keyId === target)?.randomDeviceId}
        </code>
      </AsyncConfirmDialog>
    </div>
  );
}

export function QrEnrollmentModal({
  onClose,
  participantId: initialPid,
  registeredParticipantIds = NO_PARTICIPANT_IDS,
  studyId,
}: QrEnrollmentModalProps) {
  const [issueAccessCode, { isLoading: issuingCode }] = useIssueParticipantAccessCodeMutation();
  const [lookupLiveCode, { isLoading: lookingUp }] = useLookupLiveEnrollmentCodeMutation();
  const [registerParticipant, { isLoading: registering }] = useRegisterParticipantMutation();
  const issuing = issuingCode || lookingUp || registering;
  const [participantId, setParticipantId] = useState(initialPid ?? '');
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  // The page's list refetches after a registration; until then this remembers the id registered here.
  const [registeredHere, setRegisteredHere] = useState<ReadonlySet<string>>(() => new Set());
  const currentParticipantId = useRef(participantId);
  const [linkError, setLinkError] = useState<string | null>(null);
  const autoIssued = useRef(false);
  const inFlight = useRef(false);
  const { t } = useTranslator();

  const { error: configurationError, serverUrl: publicServerUrl } = readPublicServerConfiguration(
    t('qr_modal.server_not_configured'),
  );
  const [serverCa, setServerCa] = useState<string | null | undefined>(undefined);
  const [serverCaError, setServerCaError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    loadInvitationServerCa().then(
      (value) => current && setServerCa(value),
      (error: unknown) =>
        current && setServerCaError(getErrorMessage(error, t('participant_access.server_ca_unavailable'))),
    );
    return () => {
      current = false;
    };
  }, [t]);
  const serverReady = publicServerUrl !== null && serverCa !== undefined;
  const link = buildQrLink(issued, participantId, publicServerUrl, studyId, serverCa);
  const typedId = participantId.trim();
  const idKind =
    initialPid && typedId
      ? 'registered'
      : typedIdKind(typedId, registeredParticipantIds.has(typedId) || registeredHere.has(typedId));
  const needsRegistration = idKind === 'new';

  // A response for an id that has since changed is stale.
  const isCurrent = useCallback(
    (normalizedParticipantId: string) => currentParticipantId.current.trim() === normalizedParticipantId,
    [],
  );

  // Issuing revokes the link already sent, so only the explicit replace action (or a participant with none) calls it.
  const issueEnrollmentLink = useCallback(async () => {
    const normalizedParticipantId = participantId.trim();
    if (!normalizedParticipantId || inFlight.current) return;
    inFlight.current = true;
    setLinkError(null);
    setIssued(null);
    try {
      const payload = await issueAccessCode({
        studyId,
        participantId: normalizedParticipantId,
        formKind: 'ENROLLMENT',
      }).unwrap();
      if (!isValidParticipantAccessCode(payload.accessCode)) throw new Error(t('qr_modal.malformed'));
      if (!isCurrent(normalizedParticipantId)) return;
      setIssued({ accessCode: payload.accessCode, participantId: normalizedParticipantId });
    } catch (error: unknown) {
      setLinkError(getErrorMessage(error, t('qr_modal.issue_failed_generic')));
    } finally {
      inFlight.current = false;
    }
  }, [participantId, issueAccessCode, studyId, t, isCurrent]);

  // The link already sent, or null when the participant has none; throws when the lookup fails or answers garbage.
  const lookupSentLink = useCallback(
    async (normalizedParticipantId: string): Promise<string | null> => {
      const live = await lookupLiveCode({ studyId, participantId: normalizedParticipantId }).unwrap();
      if (!live) return null;
      if (!isValidParticipantAccessCode(live.accessCode)) throw new Error(t('qr_modal.malformed'));
      return live.accessCode;
    },
    [lookupLiveCode, studyId, t],
  );

  // Shows the link already sent; issues one only when the participant has none.
  const showEnrollmentLink = useCallback(async () => {
    const normalizedParticipantId = participantId.trim();
    if (!normalizedParticipantId || inFlight.current) return;
    inFlight.current = true;
    setLinkError(null);
    setIssued(null);
    let sent: string | null;
    try {
      sent = await lookupSentLink(normalizedParticipantId);
    } catch (error: unknown) {
      setLinkError(getErrorMessage(error, t('qr_modal.lookup_failed')));
      return;
    } finally {
      inFlight.current = false;
    }
    if (!isCurrent(normalizedParticipantId)) return;
    if (sent) setIssued({ accessCode: sent, participantId: normalizedParticipantId });
    else await issueEnrollmentLink();
  }, [participantId, lookupSentLink, t, isCurrent, issueEnrollmentLink]);
  // The server answers 404 to a link request for an id it does not know, so a new id is registered first. The
  // already-registered answer means someone registered the id after the page's list loaded. Either way the id is
  // registered now and another dashboard may already have sent its link, so the registered flow follows: a live link
  // is kept, never replaced.
  const registerAndIssue = useCallback(async () => {
    const normalizedParticipantId = participantId.trim();
    if (!normalizedParticipantId || inFlight.current) return;
    inFlight.current = true;
    setLinkError(null);
    try {
      await registerParticipant({ participantId: normalizedParticipantId, studyId }).unwrap();
    } catch (error: unknown) {
      if (!isAlreadyRegisteredError(error)) {
        setLinkError(getErrorMessage(error, t('participants.register_failed')));
        return;
      }
    } finally {
      // The link step below takes the guard again for itself.
      inFlight.current = false;
    }
    setRegisteredHere((ids) => new Set(ids).add(normalizedParticipantId));
    await showEnrollmentLink();
  }, [participantId, registerParticipant, studyId, t, showEnrollmentLink]);

  useEffect(() => {
    if (!initialPid || !serverReady || autoIssued.current) return;
    autoIssued.current = true;
    void showEnrollmentLink();
  }, [initialPid, serverReady, showEnrollmentLink]);

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
    >
      <DialogContent className="w-11/12 max-w-md">
        <DialogTitle>{t('qr_modal.title')}</DialogTitle>
        <DialogDescription>{t('qr_modal.description')}</DialogDescription>

        <div className="mt-4 space-y-4">
          {!initialPid && (
            <TypedParticipantIdField
              disabled={issuing}
              invalid={idKind === 'invalid'}
              onChange={(value) => {
                currentParticipantId.current = value;
                setParticipantId(value);
                setIssued(null);
              }}
              registeredParticipantIds={registeredParticipantIds}
              value={participantId}
            />
          )}

          {idKind === 'registered' && link && (
            <EnrolledDevices key={typedId} participantId={typedId} studyId={studyId} />
          )}

          <div className="space-y-1.5">
            <Label>{t('qr_modal.public_server')}</Label>
            <code translate="no" className="block overflow-x-auto rounded bg-muted px-3 py-2 text-xs">
              {publicServerUrl ?? t('common.not_configured')}
            </code>
            <p className="text-xs text-muted-foreground">{t('qr_modal.server_note')}</p>
            {configurationError && (
              <p className="text-sm font-medium text-destructive" role="alert">
                {configurationError}
              </p>
            )}
            {serverCaError && (
              <p className="text-sm font-medium text-destructive" role="alert">
                {serverCaError}
              </p>
            )}
          </div>

          <Button
            disabled={idKind === 'empty' || idKind === 'invalid' || !serverReady || issuing}
            onClick={() => {
              void (issued ? issueEnrollmentLink() : needsRegistration ? registerAndIssue() : showEnrollmentLink());
            }}
          >
            {t(actionLabelKey(issuing, Boolean(issued), needsRegistration))}
          </Button>
          {issued && !issuing && <p className="text-xs text-muted-foreground">{t('qr_modal.replace_note')}</p>}
          {linkError && (
            <p className="text-sm font-medium text-destructive" role="alert">
              {linkError}
            </p>
          )}

          {link ? (
            <>
              <EnrollmentQr
                label={t('qr_modal.qr_aria', { id: participantId.trim() })}
                link={link}
                hasServerCa={Boolean(serverCa)}
              />

              <div className="space-y-1.5">
                <Label>{t('common.url')}</Label>
                <div className="flex gap-2">
                  <code translate="no" className="flex-1 overflow-x-auto rounded bg-muted px-3 py-2 text-xs">
                    {link}
                  </code>
                  <CopyButton aria-label={t('qr_modal.copy_link')} value={link} />
                </div>
              </div>
            </>
          ) : (
            <EnrollmentQrPlaceholder pending={serverCa === undefined} error={serverCaError} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
