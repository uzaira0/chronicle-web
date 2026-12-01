import { CheckCircle2, FileQuestion } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import { ParticipantInstrumentState } from '@/components/participant-instrument-state';
import { ParticipantSessionBanner } from '@/components/participant-session-banner';
import { focusAnswer, ResponseRequired } from '@/components/response-required';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { type Translator, useTranslator } from '@/i18n';
import { getParticipantSubmissionErrorMessage } from '@/lib/errors';
import {
  ParticipantAccessError,
  type ParticipantSessionContext,
  readParticipantSessionContext,
  recoverParticipantSessionContext,
} from '@/lib/participant-access';
import { useUnsavedParticipantAnswers } from '@/lib/participant-access-guard';
import { getMutationRequestState, REQUEST_STATES } from '@/lib/request-state';
import { forgetSubmissionKey, pendingSubmissionDays, useSubmissionKey } from '@/lib/use-submission-key';
import {
  participantToday,
  type QuestionnaireQuestion,
  useGetParticipantQuestionnaireQuery,
  useSubmitQuestionnaireResponsesMutation,
} from '@/state/study-operations-api';

type ParticipantQuestionnaireFormProps = {
  participantId: string;
  questionnaireId: string;
  studyId: string;
};

/** Keyed by question title (its identity in the submitted response), so a reordered refresh keeps each answer. */
type AnswerMap = Map<string, string[]>;

type QuestionnaireDates = { today: string; pending: string[]; previous: string | null; selected: string };

function questionnaireDay(session: ParticipantSessionContext | null): string | null {
  return session?.logicalDate || participantToday(session);
}

function questionnaireDates(scope: string[]): QuestionnaireDates | null {
  try {
    const session = readParticipantSessionContext();
    const today = questionnaireDay(session);
    if (!today) return null;
    const pending = session?.logicalDate ? [] : pendingSubmissionDays(scope).filter((day) => day !== today);
    return { today, pending, previous: null, selected: pending.length ? '' : today };
  } catch {
    return null;
  }
}

async function currentQuestionnaireDay(): Promise<string> {
  const session = readParticipantSessionContext();
  if (session?.logicalDate) return session.logicalDate;
  const renewed = session && (await recoverParticipantSessionContext(session.csrfToken));
  if (!renewed || readParticipantSessionContext()?.csrfToken !== renewed.csrfToken) {
    throw new ParticipantAccessError('participant_session.expired_description');
  }
  const today = questionnaireDay(renewed);
  if (!today) throw new ParticipantAccessError('participant_access.clock_update_required');
  return today;
}

function submissionMessage(
  dateError: string | null,
  storageFailed: boolean,
  error: unknown,
  day: string,
  t: Translator['t'],
): string | null {
  if (dateError) return t(dateError);
  if (storageFailed) return t('participant_access.storage_failed');
  if (error && typeof error === 'object' && 'status' in error && error.status === 409)
    return t('questionnaire_day_conflict', { day });
  return error ? getParticipantSubmissionErrorMessage(error, t) : null;
}

function QuestionnaireDateChoice({
  dates,
  onDismiss,
  onSelect,
  submitting,
}: {
  dates: QuestionnaireDates;
  onDismiss: (day: string) => void;
  onSelect: (day: string) => void;
  submitting: boolean;
}) {
  const { t } = useTranslator();
  if (!dates.previous && !dates.pending.length) return null;
  const otherDays = new Set(dates.previous ? [dates.previous, ...dates.pending] : dates.pending);
  otherDays.delete(dates.today);
  return (
    <fieldset className="space-y-2" disabled={submitting}>
      <legend>{t(dates.previous ? 'questionnaire_date_changed' : 'questionnaire_pending_day')}</legend>
      {[...otherDays].map((day) => (
        <div className="flex flex-wrap gap-2" key={day}>
          <Button aria-pressed={dates.selected === day} onClick={() => onSelect(day)} type="button" variant="outline">
            {t('questionnaire_retry_day', { day })}
          </Button>
          {dates.pending.includes(day) && (
            <Button onClick={() => onDismiss(day)} type="button" variant="ghost">
              {t('questionnaire_dismiss_day', { day })}
            </Button>
          )}
        </div>
      ))}
      <Button aria-pressed={dates.selected === dates.today} onClick={() => onSelect(dates.today)} type="button">
        {t('questionnaire_new_day', { day: dates.today })}
      </Button>
    </fieldset>
  );
}

/**
 * Renders a researcher-authored questionnaire for an enrolled participant and
 * submits their answers. A question with `choices` is multiple-choice (rendered
 * as a checkbox group, faithful to the backend `value: Set<String>` and a strict
 * superset of single-select); a question with no choices is open-ended (textarea).
 * Responses are keyed by question *title* to match `QuestionnaireResponse`.
 */
export function ParticipantQuestionnaireForm({
  participantId,
  questionnaireId,
  studyId,
}: ParticipantQuestionnaireFormProps) {
  const {
    data: questionnaire,
    isLoading,
    isError,
    error,
    refetch,
  } = useGetParticipantQuestionnaireQuery({ questionnaireId, studyId });
  const { t } = useTranslator();

  const [submit, submitResult] = useSubmitQuestionnaireResponsesMutation();
  const scope = [studyId, participantId, 'QUESTIONNAIRE', questionnaireId];
  const [dates, setDates] = useState(() => questionnaireDates(scope));
  const [storageFailed, setStorageFailed] = useState(false);
  const [checkingDate, setCheckingDate] = useState(false);
  const [dateError, setDateError] = useState<string | null>(null);
  const logicalDate = dates?.selected ?? '';
  const { currentKey, rotateKey } = useSubmissionKey([...scope, logicalDate]);
  const submitState = getMutationRequestState(submitResult);
  const submitting = checkingDate || submitState === REQUEST_STATES.PENDING;
  const message = submissionMessage(dateError, storageFailed, submitResult.error, logicalDate, t);

  const [answers, setAnswers] = useState<AnswerMap>(() => new Map());
  const [showMissing, setShowMissing] = useState(false);
  const questionId = useId();
  const keepAlive = useUnsavedParticipantAnswers(
    submitState !== REQUEST_STATES.SUCCESS && [...answers.values()].some((answer) => answer.length > 0),
  );

  const setOpenEndedAnswer = useCallback((title: string, text: string) => {
    setAnswers((prev) => new Map(prev).set(title, text.trim() ? [text] : []));
  }, []);

  const toggleChoice = useCallback((title: string, choice: string, checked: boolean) => {
    setAnswers((prev) => {
      const current = prev.get(title) ?? [];
      const next = checked ? [...new Set([...current, choice])] : current.filter((value) => value !== choice);
      return new Map(prev).set(title, next);
    });
  }, []);

  const questions = questionnaire?.questions ?? [];

  const firstUnanswered = questions.findIndex((question) => (answers.get(question.title)?.length ?? 0) === 0);

  async function refreshSubmissionDay(): Promise<boolean> {
    if (!dates) return false;
    setCheckingDate(true);
    try {
      const today = await currentQuestionnaireDay();
      if (today !== dates.today) {
        const pending = pendingSubmissionDays(scope).filter((day) => day !== today);
        setDates({ pending, today, previous: dates.today, selected: '' });
        return false;
      }
      return true;
    } catch (error) {
      setDateError(error instanceof ParticipantAccessError ? error.messageKey : 'participant_access.recovery_failed');
      return false;
    } finally {
      setCheckingDate(false);
    }
  }

  async function handleSubmit() {
    if (!logicalDate || submitting) return;
    if (firstUnanswered >= 0) {
      setShowMissing(true);
      focusAnswer(`${questionId}-${firstUnanswered}`);
      return;
    }
    setDateError(null);
    submitResult.reset();
    if (!(await refreshSubmissionDay())) return;
    let idempotencyKey: string;
    try {
      idempotencyKey = currentKey();
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
      return;
    }
    const responses = questions.map((question) => ({
      questionTitle: question.title,
      value: answers.get(question.title) ?? [],
    }));
    await submit({ idempotencyKey, logicalDate, participantId, questionnaireId, responses, studyId })
      .unwrap()
      .then(rotateKey)
      .catch(() => {
        // RTK Query owns the failure state rendered by this form.
      });
  }

  function selectDay(day: string) {
    if (!dates) return;
    submitResult.reset();
    setDateError(null);
    setDates({ ...dates, selected: day });
  }

  function dismissPendingDay(day: string) {
    if (!dates) return;
    try {
      forgetSubmissionKey([...scope, day]);
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
      return;
    }
    submitResult.reset();
    setDates({
      ...dates,
      pending: dates.pending.filter((pending) => pending !== day),
      previous: dates.previous === day ? null : dates.previous,
      selected: !dates.selected || dates.selected === day ? dates.today : dates.selected,
    });
  }

  if (isLoading || isError || !questionnaire)
    return (
      <ParticipantInstrumentState
        isError={!isLoading}
        error={error}
        loadingLabel={t('questionnaire.loading_description')}
        onRetry={refetch}
      />
    );

  if (submitState === REQUEST_STATES.SUCCESS) {
    return (
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle as="h2" layout="icon">
            <CheckCircle2 className="h-5 w-5 text-primary" />
            {t('common.thank_you')}
          </CardTitle>
          <CardDescription>{t('questionnaire.submitted', { title: questionnaire.title })}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle as="h2" layout="icon">
          <FileQuestion className="h-5 w-5 text-primary" />
          {questionnaire.title || t('questionnaire.title')}
        </CardTitle>
        {questionnaire.description && <CardDescription>{questionnaire.description}</CardDescription>}
      </CardHeader>
      <CardContent spacing={6}>
        <ParticipantSessionBanner onRetry={keepAlive.retry} status={keepAlive.status} translate={t} />
        {!dates && (
          <div role="alert">
            <p>{t('participant_access.storage_failed')}</p>
            <Button onClick={() => setDates(questionnaireDates(scope))} type="button">
              {t('common.try_again')}
            </Button>
          </div>
        )}
        {questions.map((question, index) => (
          <QuestionField
            answer={answers.get(question.title) ?? []}
            id={`${questionId}-${index}`}
            index={index}
            invalid={showMissing && (answers.get(question.title)?.length ?? 0) === 0}
            key={question.title}
            onOpenEndedChange={setOpenEndedAnswer}
            onToggleChoice={toggleChoice}
            question={question}
          />
        ))}

        {dates && (
          <QuestionnaireDateChoice
            dates={dates}
            onDismiss={dismissPendingDay}
            onSelect={selectDay}
            submitting={submitting}
          />
        )}
        {logicalDate && (
          <p className="text-sm text-muted-foreground">{t('questionnaire_filing_day', { day: logicalDate })}</p>
        )}
        {message && (
          <p className="text-sm text-destructive" role="alert">
            {message}
          </p>
        )}

        <div className="flex justify-end">
          <Button disabled={!logicalDate || submitting} onClick={() => void handleSubmit()} type="button">
            {submitting ? t('common.submitting') : t('questionnaire.submit')}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

type QuestionFieldProps = {
  answer: string[];
  id?: string;
  index: number;
  invalid?: boolean;
  onOpenEndedChange: (title: string, text: string) => void;
  onToggleChoice: (title: string, choice: string, checked: boolean) => void;
  question: QuestionnaireQuestion;
};

export function QuestionField({
  answer,
  id,
  index,
  invalid,
  onOpenEndedChange,
  onToggleChoice,
  question,
}: QuestionFieldProps) {
  const isMultipleChoice = question.choices.length > 0;
  const { t } = useTranslator();
  const errorId = `${id}-error`;
  const describedBy = invalid ? errorId : undefined;
  return (
    <div className="space-y-3">
      <div className="flex items-baseline gap-2">
        <Badge variant="outline">{index + 1}</Badge>
        <p className="text-base font-semibold text-foreground">{question.title}</p>
      </div>
      {isMultipleChoice ? (
        <fieldset aria-describedby={describedBy} aria-invalid={invalid} className="space-y-2" id={id}>
          <legend className="sr-only">{question.title}</legend>
          {question.choices.map((choice) => (
            <label
              className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm text-foreground"
              key={choice}
            >
              <input
                checked={answer.includes(choice)}
                className="h-4 w-4 rounded border-border text-primary"
                onChange={(event) => onToggleChoice(question.title, choice, event.currentTarget.checked)}
                type="checkbox"
              />
              <span>{choice}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <Textarea
          aria-describedby={describedBy}
          aria-invalid={invalid}
          aria-label={t('questionnaire.answer_aria', { number: String(index + 1) })}
          id={id}
          name={id}
          onChange={(event) => onOpenEndedChange(question.title, event.currentTarget.value)}
          value={answer[0] ?? ''}
        />
      )}
      {invalid && <ResponseRequired id={errorId} />}
    </div>
  );
}
