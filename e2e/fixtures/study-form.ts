import type { Locator, Page } from '@playwright/test';

import { ANDROID_COLLECTION_SOURCE } from '../../src/modern/generated/chronicle-contracts';
import { OFFERED_ANDROID_SOURCES } from '../../src/modern/lib/study-constants';
import { EMPTY_PARTICIPANT_POLICY_FORM, type ParticipantPolicyForm } from '../../src/modern/lib/participant-policy';

/** The Android sources the pilot study collects; it collects no iOS source. */
export const PILOT_ANDROID_SOURCES: ReadonlySet<string> = new Set(
  OFFERED_ANDROID_SOURCES.filter((source) => source.presets.includes('EIGHT_TYPES')).map((source) => source.value),
);

export const REQUIRED_ANDROID_SOURCES: ReadonlySet<string> = new Set([
  ANDROID_COLLECTION_SOURCE.USAGE_EVENTS,
  ANDROID_COLLECTION_SOURCE.DEVICE_LIFECYCLE,
]);

/** Reach the editable form through the same recommended setup a researcher sees. */
export async function finishStudyWizard(page: Page): Promise<void> {
  const wizard = page.locator('[data-creation-wizard]');
  const next = wizard.getByRole('button', { name: 'Next', exact: true });
  await next.click();
  await wizard.locator('[data-wizard-step="questionnaires"]').waitFor();
  await next.click();
  await wizard.locator('[data-preset="EIGHT_TYPES"] input').check();
  await wizard.getByRole('button', { name: 'Use This Setup', exact: true }).click();
}

export async function openStudyForm(page: Page): Promise<void> {
  await headerCreateStudyButton(page).click();
  await finishStudyWizard(page);
}

function policyFields(
  suffix: string,
): Record<Exclude<keyof ParticipantPolicyForm, 'consentDocumentUrl'>, { label: string; value: string }> {
  return {
    responsibleInstitution: { label: 'Responsible Institution', value: 'Chronicle synthetic E2E institution' },
    serverOperator: { label: 'Server Operator', value: 'Chronicle synthetic E2E operator' },
    researchContact: { label: 'Research Contact', value: 'e2e@chronicle.test' },
    purpose: { label: 'Study Purpose', value: 'Verify the Chronicle researcher and participant workflow.' },
    expectedDuration: { label: 'Expected Participation Duration', value: 'One synthetic browser session.' },
    procedures: { label: 'Procedures', value: 'Exercise the configured study workflow with synthetic data.' },
    foreseeableRisks: { label: 'Foreseeable Risks', value: 'No human participation or real personal data is used.' },
    expectedBenefits: { label: 'Expected Benefits', value: 'Deployment and workflow verification only.' },
    dataUseAndSharing: {
      label: 'Data Use and Sharing',
      value: 'Synthetic results remain inside the isolated test deployment.',
    },
    retentionAndDeletion: {
      label: 'Retention and Deletion',
      value: 'Delete the synthetic study after automated verification.',
    },
    privacyPolicyUrl: { label: 'Study Privacy Policy URL', value: 'https://research.example.org/privacy/e2e' },
    withdrawalUrl: { label: 'Withdrawal URL', value: 'https://research.example.org/withdraw/e2e' },
    version: { label: 'Policy Version', value: `e2e-${suffix}` },
    effectiveAt: { label: 'Policy Effective At', value: '2026-08-19T12:00:00Z' },
  };
}

export function participantPolicyFixture(suffix: string): ParticipantPolicyForm {
  return {
    ...EMPTY_PARTICIPANT_POLICY_FORM,
    ...Object.fromEntries(Object.entries(policyFields(suffix)).map(([field, { value }]) => [field, value])),
  };
}

/** Fill the same policy used by the API fixture before issuing enrollment invitations. */
export async function fillRequiredParticipantPolicy(dialog: Locator, suffix: string): Promise<void> {
  for (const { label, value } of Object.values(policyFields(suffix))) {
    await dialog.getByLabel(label, { exact: false }).fill(value);
  }
}

/** Set a feature to a desired state without accidentally toggling an enabled default off. */
export async function setStudyFeature(dialog: Locator, label: string, selected: boolean): Promise<void> {
  const feature = dialog.getByRole('button', { exact: true, name: label });
  const currentlySelected = (await feature.getAttribute('aria-pressed')) === 'true';
  if (currentlySelected !== selected) await feature.click();
}

/** The studies page header's create action; an empty catalog repeats it inside its status panel. */
export function headerCreateStudyButton(page: Page): Locator {
  return page.getByRole('button', { name: 'Create New Study', exact: true }).first();
}
