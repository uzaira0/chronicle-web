import { CheckCircle2, ClipboardList } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ParticipantSessionBanner } from '@/components/participant-session-banner';
import { focusAnswer } from '@/components/response-required';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isRtlLanguage, resolveLanguageCode } from '@/i18n/language-codes';
import { LanguageSwitcher } from '@/i18n/language-switcher';
import { createTranslator, type Translator } from '@/i18n/translator';
import { getParticipantSubmissionErrorMessage, isParticipantSubmissionConflict } from '@/lib/errors';
import { studyFormatter } from '@/lib/format';
import { useUnsavedParticipantAnswers } from '@/lib/participant-access-guard';
import { getMutationRequestState, REQUEST_STATES, type RequestState } from '@/lib/request-state';
import { useSubmissionKey } from '@/lib/use-submission-key';
import { useSubmitTimeUseDiaryMutation } from '@/state/study-operations-api';
import { activityInstant, activityOffsets, diaryClockDate } from './tud-clock';
import { advancePage, setAnswer, timeErrors } from './tud-engine';
import {
  type ActivityDay,
  carriedActivity,
  DAY_SPAN_PAGE,
  FIELD,
  getFirstActivityPage,
  type PageAnswers,
  pageKind,
  type TudAnswers,
  type TudSettings,
  timeToMinutes,
} from './tud-flow';
import { activityLabel, type OptionContext } from './tud-options';
import { DiaryProgressBar, diaryProgress } from './tud-progress';
import { buildLiveSubmission, livePrunedAnswers } from './tud-prune';
import { buildPage, type FieldDef, type PageParams } from './tud-schema';
import { localOffsetDateTime } from './tud-submit';
import { ClockFormatSelect, FieldControl, type FieldValue, tudFieldId } from './tud-widgets';

export interface TimeUseDiaryFormProps {
  studyId: string;
  participantId: string;
  activityDate: string; // ISO date
  activityDay: ActivityDay;
  effectiveCode: string; // resolved language table code
  settings: TudSettings;
  familyId?: string | undefined;
  waveId?: string | undefined;
}

function formatTime(value: unknown, is12h: boolean): string {
  const minutes = timeToMinutes(value);
  if (minutes === null) return '';
  const h24 = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const mm = String(m).padStart(2, '0');
  const offset = typeof value === 'string' && value.length > 5 ? ` UTC${value.slice(5)}` : '';
  if (!is12h) return `${String(h24).padStart(2, '0')}:${mm}${offset}`;
  const period = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${mm} ${period}${offset}`;
}

function isFieldInvalid(field: FieldDef, value: unknown): boolean {
  if (field.widget === 'checkbox') return !Array.isArray(value) || value.length < (field.minItems ?? 1);
  if (field.widget === 'time') return timeToMinutes(value) === null;
  return typeof value !== 'string' || value.trim() === '';
}

function validatePage(fields: FieldDef[], answers: PageAnswers, activityDate: string, timeZone: string): Set<string> {
  const invalid = new Set<string>();
  for (const field of fields) {
    const value = answers[field.code];
    const date = diaryClockDate(activityDate, field.code, answers);
    if ((field.required && isFieldInvalid(field, value)) || (date && !activityInstant(date, value, timeZone)))
      invalid.add(field.code);
  }
  return invalid;
}

function diarySubmissionError(state: RequestState, error: unknown, storageFailed: boolean, t: Translator['t']) {
  if (storageFailed) return t('tud_route.submission_storage_failed');
  if (state !== REQUEST_STATES.FAILURE) return null;
  return isParticipantSubmissionConflict(error)
    ? t('tud_route.day_conflict')
    : getParticipantSubmissionErrorMessage(error, t);
}

export function TimeUseDiaryForm(props: TimeUseDiaryFormProps) {
  const { activityDate, activityDay, participantId, settings, studyId } = props;
  // Language is local state so the participant can switch mid-form. Because answers are
  // stored as english canonical values (labels are display-only), switching is lossless —
  // a superset improvement over upstream, which discarded answers on language change.
  const [effectiveCode, setEffectiveCode] = useState(props.effectiveCode);
  const gender = props.effectiveCode === 'he-female' ? 'female' : 'male';
  const ctx: OptionContext = useMemo(
    () => ({ effectiveCode, enTranslator: createTranslator('en'), translator: createTranslator(effectiveCode) }),
    [effectiveCode],
  );

  const initialClock = settings.clockFormat;
  const [answers, setAnswers] = useState<TudAnswers>({ 0: { clockFormat: initialClock } });
  const [page, setPage] = useState(0);
  const [timeZone, setTimeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const [storageFailed, setStorageFailed] = useState(false);

  const [submit, submitResult] = useSubmitTimeUseDiaryMutation();
  const { currentKey, rotateKey } = useSubmissionKey([studyId, participantId, 'TIME_USE_DIARY', activityDate]);
  const submitState = getMutationRequestState(submitResult);
  const submissionError = diarySubmissionError(submitState, submitResult.error, storageFailed, ctx.translator.t);

  // Answers live only in memory (no PHI in browser storage): once the diary has started, confirm
  // a reload (a mobile pull-to-refresh otherwise wipes it) and keep the session from idling out.
  // Answers past the intro are kept on Back to page 0, so they count as started too.
  const started = page > 0 || Object.keys(answers).some((key) => key !== '0');
  const keepAlive = useUnsavedParticipantAnswers(started && submitState !== REQUEST_STATES.SUCCESS);

  // Each page starts at its first question; otherwise Next keeps the previous page's scroll offset.
  useEffect(() => {
    if (page > 0) window.scrollTo(0, 0);
  }, [page]);

  const answerClockFormat = answers[0]?.[FIELD.CLOCK_FORMAT];
  const clockFormat = answerClockFormat === 12 || answerClockFormat === 24 ? answerClockFormat : settings.clockFormat;
  const is12h = clockFormat === 12;
  const kind = pageKind(answers, page, activityDay, settings);

  const paramsFor = useCallback(
    (pageIndex: number, pageAnswers: PageAnswers): PageParams => {
      const firstActivity = getFirstActivityPage(activityDay);
      const prevActivity = carriedActivity(answers, pageIndex);
      const own = pageAnswers[FIELD.PRIMARY_ACTIVITY];
      return {
        activityDay,
        carriedActivity: (typeof own === 'string' ? own : prevActivity) ?? '',
        ctx,
        isFirstActivity: pageIndex === firstActivity,
        pageAnswers,
        prevActivityLabel: activityLabel(ctx, prevActivity),
        settings,
        startTimeLabel: formatTime(pageAnswers[FIELD.ACTIVITY_START_TIME], is12h),
      };
    },
    [activityDay, answers, ctx, is12h, settings],
  );

  const currentAnswers = answers[page] ?? {};
  const view = useMemo(() => buildPage(kind, paramsFor(page, currentAnswers)), [kind, paramsFor, page, currentAnswers]);

  const onChange = useCallback(
    (code: string, value: FieldValue) => {
      setAnswers((prev) => setAnswer(prev, page, code, value));
      setErrors((current) => {
        if (!current.has(code)) return current;
        const next = new Set(current);
        next.delete(code);
        return next;
      });
    },
    [page],
  );

  const setClock = useCallback((format: 12 | 24) => {
    setAnswers((prev) => setAnswer(prev, 0, FIELD.CLOCK_FORMAT, format));
  }, []);

  const changeTimeZone = (zone: string) => {
    setTimeZone(zone);
    // Keep the entered civil times. Occurrences were chosen for the previous zone.
    setAnswers((previous) =>
      Object.fromEntries(
        Object.entries(previous).map(([index, section]) => [
          index,
          Object.fromEntries(
            Object.entries(section).map(([field, value]) => [
              field,
              typeof value === 'string' && value.length > 5 && diaryClockDate(activityDate, field, section)
                ? value.slice(0, 5)
                : value,
            ]),
          ),
        ]),
      ),
    );
  };

  const instantMinutes = (value: unknown) => {
    const instant = activityInstant(activityDate, value, timeZone);
    return instant ? Date.parse(instant) / 60_000 : null;
  };
  const goNext = () => {
    if (kind === 'intro') {
      try {
        studyFormatter('en', { timeZone }, Date.parse(activityDate));
      } catch {
        setErrors(new Set(['timeZone']));
        focusAnswer('diary-time-zone');
        return;
      }
    }
    if (kind !== 'intro') {
      const invalid = new Set([
        ...validatePage(view.fields, currentAnswers, activityDate, timeZone),
        ...timeErrors(
          kind,
          currentAnswers,
          instantMinutes(answers[DAY_SPAN_PAGE]?.[FIELD.DAY_END_TIME]),
          instantMinutes,
        ),
      ]);
      if (invalid.size > 0) {
        setErrors(invalid);
        const first = view.fields.find((field) => invalid.has(field.code));
        if (first) focusAnswer(tudFieldId(first.code));
        return;
      }
    }
    setErrors(new Set());
    const advanced = advancePage(answers, page, activityDay, settings);
    setAnswers(advanced.answers);
    setPage(advanced.page);
  };

  const goBack = useCallback(() => {
    setErrors(new Set());
    setPage((p) => Math.max(0, p - 1));
  }, []);

  const handleSubmit = useCallback(() => {
    let idempotencyKey: string;
    try {
      idempotencyKey = currentKey();
      setStorageFailed(false);
    } catch {
      setStorageFailed(true);
      return;
    }
    const data = buildLiveSubmission({
      activityDate,
      activityDay,
      answers,
      ctx,
      familyId: props.familyId ?? null,
      settings,
      waveId: props.waveId ?? null,
      formatDateTime: (date, time) => localOffsetDateTime(date, time, timeZone),
    });
    submit({ data, logicalDate: activityDate, idempotencyKey, participantId, studyId })
      .unwrap()
      .then(rotateKey)
      .catch(() => {
        // RTK Query owns the failure state rendered by this form.
      });
  }, [
    submit,
    answers,
    activityDay,
    settings,
    ctx,
    activityDate,
    props.familyId,
    props.waveId,
    timeZone,
    participantId,
    studyId,
    currentKey,
    rotateKey,
  ]);

  if (submitState === REQUEST_STATES.SUCCESS) {
    return (
      <DiaryCard
        icon={<CheckCircle2 className="h-5 w-5 text-primary" />}
        title={ctx.translator.t('submission_success_title')}
        description={ctx.translator.t('submission_success')}
      />
    );
  }

  return (
    <Card className="max-w-2xl" dir={isRtlLanguage(effectiveCode) ? 'rtl' : 'ltr'}>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle as="h2" layout="icon">
            <ClipboardList className="h-5 w-5 text-primary" />
            {ctx.translator.t('tud_route.title')}
          </CardTitle>
          <LanguageSwitcher
            effectiveCode={effectiveCode}
            onSelect={(base) => setEffectiveCode(resolveLanguageCode(base, gender))}
          />
        </div>
        <CardDescription>
          {ctx.translator.t('tud_clock_date', { context: activityDay, date: activityDate })}
        </CardDescription>
        {view.title && <CardDescription>{view.title}</CardDescription>}
      </CardHeader>
      <CardContent spacing={6}>
        <ParticipantSessionBanner onRetry={keepAlive.retry} status={keepAlive.status} translate={ctx.translator.t} />
        {kind === 'intro' && (
          <>
            <IntroStep
              clockFormat={clockFormat}
              ctx={ctx}
              locked={settings.clockFormatLocked}
              onClockFormat={setClock}
              activityDay={activityDay}
            />
            <DiaryTimeZoneField
              ctx={ctx}
              timeZone={timeZone}
              setTimeZone={changeTimeZone}
              invalid={errors.has('timeZone')}
            />
          </>
        )}
        {kind === 'summary' && (
          <SummaryStep
            answers={livePrunedAnswers(answers, activityDay, settings, ctx)}
            ctx={ctx}
            is12h={is12h}
            onEdit={setPage}
          />
        )}
        <DiaryProgress
          answers={answers}
          kind={kind}
          page={page}
          is12h={is12h}
          label={ctx.translator.t('tud_progress_label')}
        />
        {kind !== 'intro' && kind !== 'summary' && (
          <div className="space-y-6">
            {view.fields.map((field) => {
              const value = answers[page]?.[field.code] as FieldValue;
              const date = diaryClockDate(activityDate, field.code, currentAnswers);
              const offsets =
                date && typeof value === 'string' && timeToMinutes(value) !== null
                  ? activityOffsets(date, value, timeZone)
                  : undefined;
              return (
                <FieldControl
                  field={field}
                  invalid={errors.has(field.code)}
                  key={field.code}
                  onChange={onChange}
                  offsets={offsets}
                  value={value}
                />
              );
            })}
          </div>
        )}

        {submissionError && (
          <p className="text-sm text-destructive" role="alert">
            {submissionError}
          </p>
        )}

        <div className="flex justify-between">
          <Button disabled={page === 0} onClick={goBack} type="button" variant="outline">
            {ctx.translator.t('button_back')}
          </Button>
          {kind === 'summary' ? (
            <Button disabled={submitState === REQUEST_STATES.PENDING} onClick={handleSubmit} type="button">
              {ctx.translator.t('button_submit')}
            </Button>
          ) : (
            <Button onClick={goNext} type="button">
              {ctx.translator.t('button_next')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

/** Upstream's progress bar on activity pages: the day's start, the latest activity time entered, and the day's end. */
function DiaryProgress({
  answers,
  kind,
  page,
  is12h,
  label,
}: {
  answers: TudAnswers;
  kind: string;
  page: number;
  is12h: boolean;
  label: string;
}) {
  if (kind !== 'primary' && kind !== 'contextual') return null;
  const span = answers[DAY_SPAN_PAGE] ?? {};
  const own = answers[page] ?? {};
  const current = own[FIELD.ACTIVITY_END_TIME] ?? own[FIELD.ACTIVITY_START_TIME];
  const progress = diaryProgress(span[FIELD.DAY_START_TIME], span[FIELD.DAY_END_TIME], current);
  if (progress === null) return null;
  return (
    <DiaryProgressBar
      label={label}
      progress={progress}
      startLabel={formatTime(span[FIELD.DAY_START_TIME], is12h)}
      currentLabel={formatTime(current, is12h)}
      endLabel={formatTime(span[FIELD.DAY_END_TIME], is12h)}
    />
  );
}

function DiaryTimeZoneField({
  ctx,
  timeZone,
  setTimeZone,
  invalid,
}: {
  ctx: OptionContext;
  timeZone: string;
  setTimeZone: (zone: string) => void;
  invalid: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor="diary-time-zone">{ctx.translator.t('tud_clock_zone')}</Label>
      <Input
        id="diary-time-zone"
        list="diary-time-zones"
        value={timeZone}
        aria-invalid={invalid}
        aria-describedby={invalid ? 'diary-time-zone-error' : undefined}
        onChange={(event) => setTimeZone(event.currentTarget.value)}
      />
      <datalist id="diary-time-zones">
        {[
          ...new Set([
            'UTC',
            'America/Coyhaique',
            ...(Reflect.has(Intl, 'supportedValuesOf') ? Intl.supportedValuesOf('timeZone') : []),
          ]),
        ].map((zone) => (
          <option key={zone} value={zone} />
        ))}
      </datalist>
      {invalid && (
        <p id="diary-time-zone-error" className="text-xs text-destructive">
          {ctx.translator.t('study_form.time_zone_invalid')}
        </p>
      )}
    </div>
  );
}

export function IntroStep({
  activityDay,
  clockFormat,
  ctx,
  locked,
  onClockFormat,
}: {
  activityDay: ActivityDay;
  clockFormat: 12 | 24;
  ctx: OptionContext;
  locked: boolean;
  onClockFormat: (format: 12 | 24) => void;
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-foreground">{ctx.translator.t('intro_text', { context: activityDay })}</p>
      {!locked && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">{ctx.translator.t('choose_format')}</p>
          <ClockFormatSelect
            label={ctx.translator.t('choose_format')}
            labels={ctx.translator.tArray('clock_formats')}
            onChange={onClockFormat}
            value={clockFormat}
          />
        </div>
      )}
    </div>
  );
}

export function SummaryStep({
  answers,
  ctx,
  is12h,
  onEdit,
}: {
  answers: TudAnswers;
  ctx: OptionContext;
  is12h: boolean;
  onEdit: (page: number) => void;
}) {
  const rows = Object.keys(answers)
    .map(Number)
    .filter((p) => {
      const pageAnswers = answers[p];
      return (
        typeof pageAnswers?.[FIELD.PRIMARY_ACTIVITY] === 'string' && Boolean(pageAnswers[FIELD.FOLLOWUP_COMPLETED])
      );
    })
    .map((p) => {
      const pa = answers[p] ?? {};
      return {
        activity: activityLabel(ctx, pa[FIELD.PRIMARY_ACTIVITY] as string),
        end: formatTime(pa[FIELD.ACTIVITY_END_TIME], is12h),
        page: p,
        start: formatTime(pa[FIELD.ACTIVITY_START_TIME], is12h),
      };
    });
  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground">{ctx.translator.t('summary_title')}</p>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li
            className="flex items-center justify-between rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm"
            key={row.page}
          >
            <span>
              <span className="font-medium">
                {row.start || '—'}–{row.end || '—'}
              </span>{' '}
              · {row.activity}
            </span>
            <Button onClick={() => onEdit(row.page)} size="sm" type="button" variant="ghost">
              {ctx.translator.t('button_edit')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DiaryCard({ description, icon, title }: { description: string; icon: ReactNode; title: string }) {
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle as="h2" layout="icon">
          {icon}
          {title}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
    </Card>
  );
}
