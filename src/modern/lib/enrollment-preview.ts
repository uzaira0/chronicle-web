import {
  ANDROID_COLLECTION_SOURCE,
  type CollectionPlatform,
  IOS_COLLECTION_SOURCE,
  WITHDRAWAL_MODE,
  type WithdrawalMode,
} from '@/generated/chronicle-contracts';
import { createTranslator, getCurrentLanguage } from '@/i18n';
import { isRetryableHttpStatus } from '@/lib/errors';
import {
  isValidParticipantAccessCode,
  isValidServerCaParameter,
  normalizePublicServerUrl,
  SERVER_CA_PARAMETER_NAME,
} from '@/lib/participant-links';
import { isRfc3339OffsetDateTime } from '@/lib/participant-policy';

const ANDROID_PACKAGE = 'com.bcm.chronicle';
export const ANDROID_PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EnrollmentInvitation = {
  accessCode: string;
  participantId: string;
  /** The local HTTPS trial's CA root from the dashboard link, handed to the app unchanged. */
  serverCa?: string;
  studyId: string;
};

type ParticipantPolicy = {
  consentDocumentUrl: string | null;
  dataUseAndSharing: string;
  expectedBenefits: string;
  expectedDuration: string;
  foreseeableRisks: string;
  privacyPolicyUrl: string;
  procedures: string;
  purpose: string;
  researchContact: string;
  responsibleInstitution: string;
  retentionAndDeletion: string;
  serverOperator: string;
  version: string;
  withdrawalUrl: string;
};

export type EnrollmentPreview = {
  withdrawalMode: WithdrawalMode;
  expiresAt: string;
  participantPolicy: ParticipantPolicy;
  serverOrigin: string;
  studyDescription: string;
  studyTitle: string;
  /** The study collects Shared Device Use on this platform, so the app asks whether anyone else uses the phone. */
  sharedDeviceUse: boolean;
};

// Error messages are produced outside React; the page renders them in the active language
// through the translator at display time when they are keys, and verbatim otherwise.
// Errors are raised outside render (URL parsing, manifest validation) and shown verbatim on the
// page, so they resolve against the participant's current language rather than a fixed table.
export const enrollmentTranslator = () => createTranslator(getCurrentLanguage());
const fail = (key: string) => new Error(enrollmentTranslator().t(key));

export function enrollmentRequestErrorKey(status: number, reviewer = false): string {
  if (isRetryableHttpStatus(status)) return reviewer ? 'reviewer.error_server' : 'enrollment.error_server';
  if (reviewer) return status === 401 ? 'reviewer.error_unverified' : 'reviewer.error_scope';
  if (status === 401 || status === 410) return 'enrollment.error_unverified';
  return status === 403 ? 'participant_access.inactive' : 'enrollment.error_disclosure';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(record: Record<string, unknown>, key: string, maximumLength = 8_000): string {
  const value = record[key];
  if (typeof value !== 'string' || !value.trim() || value.length > maximumLength) throw new Error(`Invalid ${key}`);
  return value.trim();
}

function optionalText(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') throw new Error(`Invalid ${key}`);
  return value.trim();
}

function httpsDocumentUrl(value: unknown, optional = false): string | null {
  if (optional && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string' || value.length > 2_048) throw fail('enrollment.invalid_policy_url');
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw fail('enrollment.invalid_policy_url');
  }
  return parsed.href;
}

// The tab keeps the invitation so a reload, or a return after installing the app, still has its access code once the
// first load removed it from the address. Session storage ends with the tab; unusable storage keeps today's behaviour.
const INVITATION_STORAGE_KEY = 'chronicle.enrollment.invitation';

type InvitationFields = { accessCode: unknown; participantId: unknown; serverCa: unknown; studyId: unknown };

/** The address rules, applied alike to the address and to the invitation the tab kept. */
function validInvitation({
  accessCode,
  participantId,
  serverCa,
  studyId,
}: InvitationFields): EnrollmentInvitation | null {
  if (typeof studyId !== 'string' || typeof participantId !== 'string') return null;
  const study = studyId.trim();
  const participant = participantId.trim();
  if (
    !UUID_PATTERN.test(study) ||
    !participant ||
    participant.length > 256 ||
    !isValidParticipantAccessCode(accessCode) ||
    (serverCa != null && !isValidServerCaParameter(serverCa))
  ) {
    return null;
  }
  const invitation = { accessCode, participantId: participant, studyId: study.toLowerCase() };
  return serverCa == null ? invitation : { ...invitation, serverCa };
}

function keepEnrollmentInvitation(invitation: EnrollmentInvitation): void {
  try {
    window.sessionStorage.setItem(INVITATION_STORAGE_KEY, JSON.stringify(invitation));
  } catch {
    // Unusable storage only loses the reload; this load already has the invitation.
  }
}

/** Called when the server refuses the invitation for good, so a dead code is not offered again. */
export function forgetEnrollmentInvitation(): void {
  try {
    window.sessionStorage.removeItem(INVITATION_STORAGE_KEY);
  } catch {
    // Nothing was kept when storage is unusable.
  }
}

function readKeptEnrollmentInvitation(): EnrollmentInvitation | null {
  let kept: EnrollmentInvitation | null = null;
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(INVITATION_STORAGE_KEY) ?? 'null');
    if (parsed === null) return null;
    if (isRecord(parsed)) {
      const { accessCode, participantId, serverCa, studyId } = parsed;
      kept = validInvitation({ accessCode, participantId, serverCa, studyId });
    }
  } catch {
    // Unreadable is the same as invalid.
  }
  if (!kept) forgetEnrollmentInvitation();
  return kept;
}

/**
 * The invitation in the address, kept for the tab. An address without an access code gets the kept invitation only
 * when it names the same study and participant; an address with one always wins.
 */
export function invitationFromAddress(): EnrollmentInvitation {
  const query = new URLSearchParams(window.location.search);
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  if (query.has('accessCode')) throw new Error(enrollmentTranslator().t('enrollment.error_credential_in_query'));

  const studyId = query.get('studyId')?.trim().toLowerCase() ?? '';
  const participantId = query.get('participantId')?.trim() ?? '';
  const accessCode = fragment.get('accessCode');
  if (accessCode === null) {
    const kept = readKeptEnrollmentInvitation();
    if (kept?.studyId === studyId && kept.participantId === participantId) return kept;
  }
  const invitation = validInvitation({
    accessCode,
    participantId,
    serverCa: query.get(SERVER_CA_PARAMETER_NAME),
    studyId,
  });
  if (!invitation) throw new Error(enrollmentTranslator().t('enrollment.error_incomplete'));
  keepEnrollmentInvitation(invitation);
  return invitation;
}

/** Structure only: the server decides whether the invitation expired; the browser clock is not compared with it. */
function validateManifestTimes(manifest: Record<string, unknown>): string {
  const expiresAt = requiredString(manifest, 'expiresAt');
  const issuedAt = requiredString(manifest, 'issuedAt');
  const issuedAtMillis = Date.parse(issuedAt);
  const expiresAtMillis = Date.parse(expiresAt);
  if (
    !isRfc3339OffsetDateTime(issuedAt) ||
    !isRfc3339OffsetDateTime(expiresAt) ||
    !Number.isFinite(issuedAtMillis) ||
    !Number.isFinite(expiresAtMillis) ||
    expiresAtMillis <= issuedAtMillis
  ) {
    throw fail('enrollment.preview_expired');
  }
  return expiresAt;
}

const SHARED_DEVICE_USE_SOURCE = {
  android: ANDROID_COLLECTION_SOURCE.USER_IDENTIFICATION,
  ios: IOS_COLLECTION_SOURCE.USER_IDENTIFICATION,
} as const satisfies Record<CollectionPlatform, string>;

/** Whether the signed collection settings turn Shared Device Use on (read after validateCollectionSettings). */
function collectsSharedDeviceUse(manifest: Record<string, unknown>, platform: CollectionPlatform): boolean {
  const settings = manifest.collectionSettings as { sources: Record<string, unknown> };
  const source = settings.sources[SHARED_DEVICE_USE_SOURCE[platform]];
  return isRecord(source) && source.enabled === true;
}

function validateCollectionSettings(manifest: Record<string, unknown>, platform: CollectionPlatform): void {
  const settings = manifest.collectionSettings;
  if (
    !isRecord(settings) ||
    settings.platform !== platform ||
    settings.version !== 3 ||
    !isRecord(settings.sources) ||
    Object.keys(settings.sources).some((id) => !id.startsWith(`${platform}_`))
  )
    throw fail('enrollment.invalid_collection_settings');
  const manifestSettingsVersion = manifest.settingsVersion;
  const collectionSettingsVersion = settings.settingsVersion;
  if (
    !Number.isInteger(manifestSettingsVersion) ||
    !Number.isInteger(collectionSettingsVersion) ||
    (manifestSettingsVersion as number) <= 0 ||
    manifestSettingsVersion !== collectionSettingsVersion
  ) {
    throw fail('enrollment.invalid_collection_settings_version');
  }
}

function validateManifestIdentity(
  manifest: Record<string, unknown>,
  invitation: EnrollmentInvitation,
  expectedServerOrigin: string,
): void {
  // `expectedServerOrigin` already came from the deployment's validated runtime config.
  // Allow a LAN address while normalizing the signed manifest only so the supported local
  // HTTPS trial can compare equal; an unexpected private origin still fails the exact match.
  const serverOrigin = normalizePublicServerUrl(manifest.serverOrigin, { allowPrivateHost: true });
  if (
    requiredString(manifest, 'studyId').toLowerCase() !== invitation.studyId ||
    requiredString(manifest, 'participantId') !== invitation.participantId ||
    serverOrigin !== expectedServerOrigin
  ) {
    throw fail('enrollment.preview_mismatch');
  }
}

export function validateEnrollmentPreview(
  payload: unknown,
  invitation: EnrollmentInvitation,
  expectedServerOrigin: string,
  platform: CollectionPlatform,
): EnrollmentPreview {
  if (!isRecord(payload) || !isRecord(payload.manifest)) throw fail('enrollment.unsupported_preview');
  const manifest = payload.manifest;
  const digest = payload.manifestDigest;
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) throw fail('enrollment.invalid_manifest_digest');
  if (manifest.schemaVersion !== 2) throw fail('enrollment.unsupported_preview');

  validateManifestIdentity(manifest, invitation, expectedServerOrigin);
  const expiresAt = validateManifestTimes(manifest);
  validateCollectionSettings(manifest, platform);

  if (!isRecord(manifest.participantPolicy)) throw fail('enrollment.invalid_participant_policy');
  const policy = manifest.participantPolicy;
  const withdrawalMode = manifest.withdrawalMode;
  if (withdrawalMode !== WITHDRAWAL_MODE.ERASE && withdrawalMode !== WITHDRAWAL_MODE.KEEP_PRIOR_DATA)
    throw fail('enrollment.unsupported_preview');
  const effectiveAt = requiredString(policy, 'effectiveAt');
  if (!isRfc3339OffsetDateTime(effectiveAt)) throw fail('enrollment.invalid_policy_effective_date');
  return {
    expiresAt,
    withdrawalMode,
    participantPolicy: {
      consentDocumentUrl: httpsDocumentUrl(policy.consentDocumentUrl, true),
      dataUseAndSharing: requiredString(policy, 'dataUseAndSharing'),
      expectedBenefits: requiredString(policy, 'expectedBenefits'),
      expectedDuration: requiredString(policy, 'expectedDuration'),
      foreseeableRisks: requiredString(policy, 'foreseeableRisks'),
      privacyPolicyUrl: httpsDocumentUrl(policy.privacyPolicyUrl) ?? '',
      procedures: requiredString(policy, 'procedures'),
      purpose: requiredString(policy, 'purpose'),
      researchContact: requiredString(policy, 'researchContact'),
      responsibleInstitution: requiredString(policy, 'responsibleInstitution'),
      retentionAndDeletion: requiredString(policy, 'retentionAndDeletion'),
      serverOperator: requiredString(policy, 'serverOperator'),
      version: requiredString(policy, 'version', 128),
      withdrawalUrl: httpsDocumentUrl(policy.withdrawalUrl) ?? '',
    },
    serverOrigin: expectedServerOrigin,
    studyDescription:
      optionalText(manifest, 'studyDescription') || enrollmentTranslator().t('enrollment.no_short_description'),
    studyTitle: requiredString(manifest, 'studyTitle'),
    sharedDeviceUse: collectsSharedDeviceUse(manifest, platform),
  };
}

// Both apps read `enroll?<query>#accessCode=…`; the code stays in the fragment so no request or log carries it.
function enrollmentHandoffTarget(invitation: EnrollmentInvitation, serverUrl: string): string {
  const query = new URLSearchParams({
    studyId: invitation.studyId,
    participantId: invitation.participantId,
    serverUrl,
  });
  if (invitation.serverCa) query.set(SERVER_CA_PARAMETER_NAME, invitation.serverCa);
  const credentialFragment = new URLSearchParams({ accessCode: invitation.accessCode });
  return `enroll?${query.toString()}#${credentialFragment.toString()}`;
}

export function getAndroidEnrollmentHandoffUrl(
  invitation: EnrollmentInvitation,
  serverUrl: string,
  fallbackUrl = ANDROID_PLAY_STORE_URL,
): string {
  const fallback = encodeURIComponent(fallbackUrl);
  return (
    `intent://${enrollmentHandoffTarget(invitation, serverUrl)}` +
    `#Intent;scheme=chronicle;package=${ANDROID_PACKAGE};S.browser_fallback_url=${fallback};end`
  );
}

// The scheme the iPhone app registers (chronicle-ios/chronicle/Info.plist CFBundleURLSchemes); iOS opens nothing for
// a scheme no installed app registers. The app's parser accepts both chronicle and chronicle-test.
const IOS_ENROLLMENT_SCHEME = 'chronicle-test';

export function getIosEnrollmentHandoffUrl(invitation: EnrollmentInvitation, serverUrl: string): string {
  return `${IOS_ENROLLMENT_SCHEME}://${enrollmentHandoffTarget(invitation, serverUrl)}`;
}

// iPadOS Safari reports a Mac user agent and platform; touch points tell it apart from a Mac.
export function isIphoneOrIpad(userAgent: string, platform: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}

export function enrollmentInvitationFromPreview(payload: unknown, accessCode: unknown): EnrollmentInvitation {
  if (!isValidParticipantAccessCode(accessCode) || !isRecord(payload) || !isRecord(payload.manifest)) {
    throw fail('enrollment.invalid_reviewer_response');
  }
  const studyId = requiredString(payload.manifest, 'studyId').toLowerCase();
  const participantId = requiredString(payload.manifest, 'participantId', 256);
  if (!UUID_PATTERN.test(studyId)) throw fail('enrollment.invalid_reviewer_study');
  return { accessCode, participantId, studyId };
}

export function formatEnrollmentExpiry(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}
