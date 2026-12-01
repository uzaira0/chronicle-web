import { Eye, Plus } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { AsyncConfirmDialog } from '@/components/async-confirm-dialog';
import { QuestionEditor } from '@/components/questionnaires/QuestionEditor';
import { QuestionnairePreviewModal } from '@/components/questionnaires/QuestionnairePreviewModal';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useTranslator } from '@/i18n';
import { REQUEST_STATES, type RequestState } from '@/lib/request-state';
import { useConfirmLeave, useEditorDismissal } from '@/lib/use-confirm-leave';
import { moveItem, useDragReorder } from '@/lib/use-drag-reorder';
import { cn } from '@/lib/utils';
import type { QuestionnaireDraft, QuestionnaireQuestion } from '@/state/study-operations-api';

type IdentifiedQuestion = QuestionnaireQuestion & { _id: number };

/**
 * One save at a time, pending while the page's request is or until the save settles. The ref refuses a second click
 * before the next render; the state holds the draft until the save settles, including the page's work around its
 * request: on success the page closes this builder, so an edit made meanwhile would be lost without a word.
 */
function useSaveInFlight(requestPending: boolean) {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const run = async (save: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    try {
      await save();
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };
  return [saving || requestPending, run] as const;
}

type QuestionnaireBuilderProps = {
  initialQuestionnaire?: Partial<QuestionnaireDraft> & {
    questions?: Array<QuestionnaireQuestion>;
  };
  onCancel: () => void;
  onSave: (questionnaire: QuestionnaireDraft) => Promise<void>;
  requestState?: RequestState;
};

export function QuestionnaireBuilder({
  initialQuestionnaire,
  onCancel,
  onSave,
  requestState = REQUEST_STATES.STANDBY,
}: QuestionnaireBuilderProps) {
  const { t } = useTranslator();
  const nextIdRef = useRef(0);
  const nextId = () => nextIdRef.current++;
  const makeQuestion = (q?: QuestionnaireQuestion): IdentifiedQuestion => ({
    choices: q?.choices ?? [],
    title: q?.title ?? '',
    _id: nextId(),
  });

  const [title, setTitle] = useState(initialQuestionnaire?.title ?? '');
  const [description, setDescription] = useState(initialQuestionnaire?.description ?? '');
  const [active, setActive] = useState(initialQuestionnaire?.active ?? true);
  const [recurrenceRule, setRecurrenceRule] = useState(initialQuestionnaire?.recurrenceRule ?? '');

  const seededQuestions = Array.isArray(initialQuestionnaire?.questions)
    ? initialQuestionnaire.questions.map((q) => makeQuestion(q))
    : null;

  const [questions, setQuestions] = useState<IdentifiedQuestion[]>(seededQuestions ?? [makeQuestion()]);
  const [showPreview, setShowPreview] = useState(false);
  const [questionToRemove, setQuestionToRemove] = useState<number | null>(null);
  const [isPending, runSave] = useSaveInFlight(requestState === REQUEST_STATES.PENDING);
  const cancel = useEditorDismissal(isPending, onCancel);

  // A question with choices but no text is refused, never dropped: saving it away would delete it silently.
  const untitledQuestionNumbers = questions.flatMap((question, index) =>
    !question.title.trim() && question.choices.some((choice) => choice.trim()) ? [index + 1] : [],
  );
  const preparedQuestionnaire = useMemo(
    () =>
      questions
        .filter((q) => q.title.trim())
        .map((q) => ({
          title: q.title.trim(),
          choices: q.choices.filter((c) => c.trim()),
        })),
    [questions],
  );

  const handleQuestionChange = useCallback((index: number, question: QuestionnaireQuestion) => {
    setQuestions((prev) => {
      const updated = [...prev];
      const existing = updated[index];
      if (existing) {
        updated[index] = { ...question, _id: existing._id };
      }
      return updated;
    });
  }, []);

  const removeQuestion = useCallback((id: number) => {
    setQuestions((prev) => prev.filter((question) => question._id !== id));
  }, []);
  const handleRemoveQuestion = (index: number) => {
    const question = questions[index];
    if (!question) return;
    if (question.title.trim() || question.choices.some((choice) => choice.trim())) setQuestionToRemove(question._id);
    else removeQuestion(question._id);
  };

  const handleAddQuestion = () => {
    setQuestions((prev) => [...prev, makeQuestion()]);
  };

  const moveQuestionTo = useCallback((source: number, target: number) => {
    setQuestions((prev) => moveItem(prev, source, target));
  }, []);
  const { handleDragStart, handleDragOver, handleDragEnd, isDragging } = useDragReorder(moveQuestionTo);
  const draft = JSON.stringify([
    title,
    description,
    active,
    recurrenceRule,
    questions.map((q) => [q.title, q.choices]),
  ]);
  const [initialDraft] = useState(draft);
  useConfirmLeave(draft !== initialDraft);
  const canSave =
    !isPending && !!title.trim() && preparedQuestionnaire.length > 0 && untitledQuestionNumbers.length === 0;

  const handleSave = async () => {
    if (!canSave) return;
    await runSave(() =>
      onSave({
        title: title.trim(),
        description: description.trim(),
        active,
        questions: preparedQuestionnaire,
        recurrenceRule: recurrenceRule.trim() || null,
      }),
    );
  };

  return (
    // A disabled fieldset disables every control in it; pointer-events stops the question cards' drag reorder.
    <fieldset className="min-w-0 disabled:pointer-events-none" disabled={isPending}>
      <Card>
        <CardHeader>
          <CardTitle>
            {initialQuestionnaire ? t('questionnaire_builder.edit_title') : t('questionnaire_builder.create_title')}
          </CardTitle>
          <p className="text-sm leading-6 text-muted-foreground">{t('questionnaire_builder.description')}</p>
        </CardHeader>
        <CardContent spacing={5}>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-eyebrow text-muted-foreground">
              {t('questionnaire_builder.title')}
            </p>
            <Input
              aria-label={t('questionnaire_builder.title_aria')}
              id="questionnaire-title"
              name="questionnaire-title"
              onChange={(event) => setTitle(event.currentTarget.value)}
              value={title}
            />
          </div>
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-eyebrow text-muted-foreground">
              {t('questionnaire_builder.description_label')}
            </p>
            <Textarea
              aria-label={t('questionnaire_builder.description_aria')}
              id="questionnaire-description"
              name="questionnaire-description"
              onChange={(event) => setDescription(event.currentTarget.value)}
              value={description}
            />
          </div>
          <div className="space-y-2">
            <label
              className="text-xs font-semibold uppercase tracking-eyebrow text-muted-foreground"
              htmlFor="questionnaire-recurrence"
            >
              {t('questionnaire_builder.recurrence_rule')}
            </label>
            <Input
              aria-describedby="questionnaire-recurrence-hint"
              id="questionnaire-recurrence"
              name="questionnaire-recurrence"
              onChange={(event) => setRecurrenceRule(event.currentTarget.value)}
              value={recurrenceRule}
            />
            <p className="text-sm text-muted-foreground" id="questionnaire-recurrence-hint">
              {t('questionnaire_builder.recurrence_hint')}
            </p>
          </div>
          <label
            className={
              'flex items-center gap-3 rounded-xl border border-border/70 ' +
              'bg-muted/30 px-4 py-3 text-sm text-foreground'
            }
          >
            <input
              checked={active}
              className="h-4 w-4 rounded border-border text-primary"
              onChange={(event) => setActive(event.currentTarget.checked)}
              type="checkbox"
            />
            <span>{t('questionnaire_builder.active_label')}</span>
          </label>
        </CardContent>
      </Card>

      <div className="mt-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold text-foreground">{t('questionnaire_builder.questions')}</h3>
          <Button onClick={handleAddQuestion} variant="outline">
            <Plus className="h-4 w-4" />
            {t('questionnaire_builder.add_question')}
          </Button>
        </div>
        <div className={cn('flex flex-col gap-3', isDragging && 'select-none')}>
          {questions.map((question, index) => (
            <QuestionEditor
              key={question._id}
              index={index}
              question={question}
              onChange={handleQuestionChange}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onRemove={handleRemoveQuestion}
              onMove={moveQuestionTo}
              questionCount={questions.length}
            />
          ))}
        </div>
        {questions.length === 0 && (
          <div className="rounded-xl border border-dashed border-border/70 bg-muted/40 px-6 py-10 text-center">
            <p className="text-sm text-muted-foreground">{t('questionnaire_builder.no_questions')}</p>
          </div>
        )}
      </div>

      {untitledQuestionNumbers.length > 0 && (
        <p className="mt-4 text-sm text-destructive" role="alert">
          {t('questionnaire_builder.question_text_required', { numbers: untitledQuestionNumbers.join(', ') })}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button onClick={() => setShowPreview(true)} type="button">
          <Eye className="h-4 w-4" />
          {t('common.preview')}
        </Button>
        <Button onClick={cancel} type="button" variant="outline">
          {t('common.cancel')}
        </Button>
        <Button
          aria-busy={isPending}
          disabled={!canSave}
          onClick={() => {
            void handleSave();
          }}
          type="button"
        >
          {isPending
            ? t('study_form.saving')
            : initialQuestionnaire
              ? t('questionnaire_builder.save_changes')
              : t('questionnaire_builder.create_title')}
        </Button>
      </div>

      <AsyncConfirmDialog
        allowed={questionToRemove !== null}
        confirmLabel={t('questionnaire_builder.remove_question_confirm')}
        description={t('questionnaire_builder.delete_note')}
        failureMessage={t('questionnaire_builder.remove_question_failed')}
        onClose={() => setQuestionToRemove(null)}
        onConfirm={() => {
          if (questionToRemove !== null) removeQuestion(questionToRemove);
          return Promise.resolve();
        }}
        open={questionToRemove !== null}
        pendingLabel={t('common.deleting')}
        title={t('questionnaire_builder.remove_question_confirm')}
        destructive
      />
      {showPreview && (
        <QuestionnairePreviewModal
          description={description}
          onClose={() => setShowPreview(false)}
          questions={preparedQuestionnaire}
          title={title}
        />
      )}
    </fieldset>
  );
}
