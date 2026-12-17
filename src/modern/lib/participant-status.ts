import { PARTICIPATION_STATUS, RESEARCHER_ENROLLMENT_TRANSITIONS } from '@/generated/chronicle-contracts';
import type { Participant, WritableParticipationStatus } from '@/state/study-operations-api';

type EnrollmentTransition = {
  target: WritableParticipationStatus;
  actionKey:
    | 'change_enrollment.pause'
    | 'change_enrollment.resume'
    | 'change_enrollment.enroll'
    | 'change_enrollment.mark_not_enrolled';
  consequenceKey:
    | 'change_enrollment.pause_confirmation'
    | 'change_enrollment.resume_confirmation'
    | 'change_enrollment.not_enrolled_consequence';
};

const PAUSE = {
  target: PARTICIPATION_STATUS.PAUSED,
  actionKey: 'change_enrollment.pause',
  consequenceKey: 'change_enrollment.pause_confirmation',
} as const satisfies EnrollmentTransition;
const RESUME = {
  target: PARTICIPATION_STATUS.ENROLLED,
  actionKey: 'change_enrollment.resume',
  consequenceKey: 'change_enrollment.resume_confirmation',
} as const satisfies EnrollmentTransition;
const ENROLL = { ...RESUME, actionKey: 'change_enrollment.enroll' } as const satisfies EnrollmentTransition;
/** A hard stop on the phone: collection ends and rows not yet uploaded are cleared. */
const MARK_NOT_ENROLLED = {
  target: PARTICIPATION_STATUS.NOT_ENROLLED,
  actionKey: 'change_enrollment.mark_not_enrolled',
  consequenceKey: 'change_enrollment.not_enrolled_consequence',
} as const satisfies EnrollmentTransition;

type EnrollmentState = Pick<Participant, 'participationStatus' | 'withdrawnAt'>;

export function canChangeProcessing(participant: EnrollmentState): boolean {
  return !participant.withdrawnAt && participant.participationStatus !== PARTICIPATION_STATUS.ERASED;
}

function enrollmentTargets({ participationStatus, withdrawnAt }: EnrollmentState) {
  return withdrawnAt ? [] : RESEARCHER_ENROLLMENT_TRANSITIONS[participationStatus];
}

export function canChangeEnrollment(participant: EnrollmentState): boolean {
  return enrollmentTargets(participant).length > 0;
}

/** The generated target order selects the primary action. Only the label depends on the current status. */
export function enrollmentTransitions(participant: EnrollmentState): EnrollmentTransition[] {
  const actions = {
    PAUSED: PAUSE,
    NOT_ENROLLED: MARK_NOT_ENROLLED,
    ENROLLED: participant.participationStatus === PARTICIPATION_STATUS.NOT_ENROLLED ? ENROLL : RESUME,
  };
  return enrollmentTargets(participant).map((target) => actions[target]);
}

export function getStatusVariant(status: unknown) {
  switch (status) {
    case PARTICIPATION_STATUS.ENROLLED:
      return 'success' as const;
    case PARTICIPATION_STATUS.PAUSED:
      return 'warning' as const;
    case PARTICIPATION_STATUS.COLLECTION_COMPLETED:
      return 'default' as const;
    case PARTICIPATION_STATUS.NOT_ENROLLED:
      return 'outline' as const;
    default:
      return 'muted' as const;
  }
}
