/**
 * The answers the App Usage Survey stores in each block's `users`. Both survey versions write these canonical English
 * strings whatever language the page shows; only their labels are translated. The preprocessing app reads them back,
 * so a value here is part of the research export.
 */
export const APP_USAGE_ANSWER = {
  STUDY_PARTICIPANT: 'Study Participant',
  SOMEONE_ELSE: 'Someone Else',
  STUDY_PARTICIPANT_WITH_SOMEONE_ELSE: 'Study Participant With Someone Else',
  DONT_KNOW: "I Don't Know",
} as const;

export type AppUsageAnswerValue = (typeof APP_USAGE_ANSWER)[keyof typeof APP_USAGE_ANSWER];

const ANSWER_LABEL_KEYS: Record<AppUsageAnswerValue, string> = {
  [APP_USAGE_ANSWER.STUDY_PARTICIPANT]: 'app_usage_survey.user_options.study_participant',
  [APP_USAGE_ANSWER.SOMEONE_ELSE]: 'app_usage_survey.user_options.someone_else',
  [APP_USAGE_ANSWER.STUDY_PARTICIPANT_WITH_SOMEONE_ELSE]:
    'app_usage_survey.user_options.study_participant_with_someone_else',
  [APP_USAGE_ANSWER.DONT_KNOW]: 'app_usage_survey.user_options.dont_know',
};

function isAnswerValue(user: string): user is AppUsageAnswerValue {
  return Object.hasOwn(ANSWER_LABEL_KEYS, user);
}

/** The label for a stored answer in the page language; a value this build does not know is shown as stored. */
export function appUsageAnswerLabel(translate: (key: string) => string, user: string): string {
  return isAnswerValue(user) ? translate(ANSWER_LABEL_KEYS[user]) : user;
}
