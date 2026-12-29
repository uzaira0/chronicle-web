import { Clock } from 'lucide-react';
import { type Dispatch, useMemo, useReducer } from 'react';
import { ParticipantSessionBanner } from '@/components/participant-session-banner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { isRtlLanguage, LanguageSwitcher, type Translator, useTranslator } from '@/i18n';
import { useUnsavedParticipantAnswers } from '@/lib/participant-access-guard';
import { REQUEST_STATES } from '@/lib/request-state';
import type { AppUsageAnswer } from '@/state/study-operations-api';
import { appUsageAnswerLabel } from './app-usage-answers';
import {
  AnsweredApps,
  AppUsageAnswerFields,
  AppUsageDayDone,
  AppUsageSubmissionAlert,
  AppUsageSurveyDate,
  AppUsageSurveyFeedback,
  type AppUsageSurveyProps,
  useAppUsageSurvey,
} from './app-usage-survey';
import {
  allRangesChosen,
  buildHourlySubmission,
  groupByHourly,
  type HourlyApp,
  type HourlyGrouped,
  type HourlyProgress,
  type HourlyStep,
  hourlyNextStep,
  hourlyPrevStep,
  hourRangeLabel,
  isHourlyFinalStep,
  mergeSelections,
  remainingRanges,
  sortedBucketRanges,
} from './hourly-survey-core';

// Step instructions are upstream's, worded for any participant instead of a parent and child.
const INSTRUCTION_KEYS: Record<HourlyStep, string> = {
  intro: 'app_usage_survey.instructions_intro',
  selectChildApps: 'app_usage_survey.instructions.select_child_apps',
  selectSharedApps: 'app_usage_survey.instructions.select_shared_apps',
  resolveSharedApps: 'app_usage_survey.instructions.resolve_shared_apps',
  resolveOtherApps: 'app_usage_survey.instructions.resolve_other_apps',
};

type State = {
  childOnlyApps: Set<string>;
  initialSelections: Record<string, Set<string>>;
  otherSelections: Record<string, Set<string>>;
  sharedApps: Set<string>;
  step: HourlyStep;
};

/** Upstream's step numbers (the intro is step 0), shown as "Step N". */
const STEP_NUMBERS: Record<HourlyStep, number> = {
  intro: 0,
  selectChildApps: 1,
  selectSharedApps: 2,
  resolveSharedApps: 3,
  resolveOtherApps: 4,
};

type Action =
  | { progress: HourlyProgress; type: 'next' }
  | { type: 'back' }
  | { pkg: string; type: 'toggleChildApp' }
  | { pkg: string; type: 'toggleSharedApp' }
  | { pass: 'initial' | 'other'; pkg: string; range: string; type: 'toggleBucket' };

const INITIAL_STATE: State = {
  childOnlyApps: new Set(),
  initialSelections: {},
  otherSelections: {},
  sharedApps: new Set(),
  step: 'intro',
};

function toggle<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'next': {
      const next = hourlyNextStep(state.step, action.progress);
      return next ? { ...state, step: next } : state;
    }
    case 'back': {
      const prev = hourlyPrevStep(state.step);
      return prev ? { ...state, step: prev } : state;
    }
    case 'toggleChildApp': {
      const childOnlyApps = toggle(state.childOnlyApps, action.pkg);
      // An app is either child-only or shared, never both: if it just became child-only, drop it
      // from sharedApps (covers marking an app child-only after it was marked shared).
      const sharedApps =
        childOnlyApps.has(action.pkg) && state.sharedApps.has(action.pkg)
          ? toggle(state.sharedApps, action.pkg)
          : state.sharedApps;
      return { ...state, childOnlyApps, sharedApps };
    }
    case 'toggleSharedApp':
      return { ...state, sharedApps: toggle(state.sharedApps, action.pkg) };
    case 'toggleBucket': {
      const field = action.pass === 'initial' ? 'initialSelections' : 'otherSelections';
      const map = { ...state[field] };
      map[action.pkg] = toggle(map[action.pkg] ?? new Set<string>(), action.range);
      return { ...state, [field]: map };
    }
  }
}

/** What the answers so far decide about the next step, as upstream's `isFinalStep`. */
function progressOf(state: State, allApps: readonly string[], grouped: HourlyGrouped): HourlyProgress {
  return {
    allChildOnly: allApps.length > 0 && allApps.every((pkg) => state.childOnlyApps.has(pkg)),
    hasSharedApps: state.sharedApps.size > 0,
    allSharedHoursChosen: allRangesChosen(grouped, state.sharedApps, state.initialSelections),
  };
}

/** Child-only apps (all buckets) + each shared app's merged (primary ∪ remaining) selected buckets. */
function buildPayload(state: State, grouped: HourlyGrouped): AppUsageAnswer[] {
  const merged = mergeSelections(state.initialSelections, state.otherSelections);
  const sharedSelections: Record<string, Set<string>> = {};
  for (const pkg of state.sharedApps) {
    const ranges = merged[pkg];
    if (ranges) {
      sharedSelections[pkg] = ranges;
    }
  }
  return buildHourlySubmission(grouped, state.childOnlyApps, sharedSelections);
}

export function ParticipantHourlySurveyForm(props: AppUsageSurveyProps) {
  const t = useTranslator();
  const dir = isRtlLanguage(t.effectiveCode) ? 'rtl' : 'ltr';
  const {
    data: day,
    isLoading,
    isError,
    error,
    refetch,
    submit,
    submitError,
    submitState,
    hasSubmitted,
  } = useAppUsageSurvey(props);
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  // Bucket answers exist only for shared apps, so these two sets cover every answer.
  const keepAlive = useUnsavedParticipantAnswers(
    submitState !== REQUEST_STATES.SUCCESS && (state.childOnlyApps.size > 0 || state.sharedApps.size > 0),
  );

  const grouped: HourlyGrouped = useMemo(() => groupByHourly(day?.apps ?? [], day?.timeZone ?? 'UTC'), [day]);
  const allApps = useMemo(() => Object.keys(grouped).sort(), [grouped]);
  const sharedCandidates = useMemo(
    () => allApps.filter((pkg) => !state.childOnlyApps.has(pkg)),
    [allApps, state.childOnlyApps],
  );
  const sharedAppEntries = useMemo<SharedApp[]>(
    () =>
      Object.entries(grouped)
        .filter(([pkg]) => state.sharedApps.has(pkg))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([pkg, app]) => ({ app, pkg })),
    [grouped, state.sharedApps],
  );

  const progress = progressOf(state, allApps, grouped);
  const isFinal = isHourlyFinalStep(state.step, progress);
  const stepNumber = STEP_NUMBERS[state.step];
  const label = (user: string) => appUsageAnswerLabel(t.t, user);
  const isPending = submitState === REQUEST_STATES.PENDING;
  const handleSubmit = () => {
    const data = buildPayload(state, grouped);
    submit(data);
  };

  if (!day || isError || submitState === REQUEST_STATES.SUCCESS) {
    return (
      <AppUsageSurveyFeedback
        coverage={day?.screenTimeCoverage}
        dir={dir}
        isError={isError}
        isLoading={isLoading || !day}
        error={error}
        onRetry={refetch}
      />
    );
  }

  const failure = submitState === REQUEST_STATES.FAILURE && <AppUsageSubmissionAlert error={submitError} />;

  if (allApps.length === 0) {
    return (
      <AppUsageDayDone
        day={day}
        dir={dir}
        failure={failure}
        label={label}
        onConfirm={() => submit([])}
        pending={isPending}
      />
    );
  }

  return (
    <Card className="max-w-2xl" dir={dir}>
      <CardHeader>
        <div className="flex items-center justify-between gap-3">
          <CardTitle as="h2" layout="icon">
            <Clock className="h-5 w-5 text-primary" />
            {t.t('app_usage_survey.title')}
          </CardTitle>
          <LanguageSwitcher />
        </div>
        <AppUsageSurveyDate date={props.date} coverage={day.screenTimeCoverage} />
        {stepNumber > 0 && (
          <p className="text-sm font-semibold text-muted-foreground">
            {t.t('app_usage_survey.step_title', { step: String(stepNumber) })}
          </p>
        )}
        <CardDescription>{t.t(INSTRUCTION_KEYS[state.step])}</CardDescription>
      </CardHeader>
      <CardContent spacing={6}>
        <ParticipantSessionBanner onRetry={keepAlive.retry} status={keepAlive.status} translate={t.t} />
        <AnsweredApps apps={day.apps} label={label} />
        <AppUsageAnswerFields submitted={hasSubmitted}>
          <HourlyStepBody
            allApps={allApps}
            dispatch={dispatch}
            grouped={grouped}
            hourLabel={(range, blockStart) => hourRangeLabel(range, blockStart, day.timeZone, t.effectiveCode)}
            sharedAppEntries={sharedAppEntries}
            sharedCandidates={sharedCandidates}
            state={state}
            translator={t}
          />
        </AppUsageAnswerFields>

        {failure}

        <div className="flex justify-between">
          <Button
            disabled={state.step === 'intro' || hasSubmitted}
            onClick={() => dispatch({ type: 'back' })}
            type="button"
            variant="outline"
          >
            {t.t('button_back')}
          </Button>
          {isFinal ? (
            <Button disabled={isPending} onClick={handleSubmit} type="button">
              {isPending ? t.t('app_usage_survey.submitting') : t.t('app_usage_survey.submit_survey')}
            </Button>
          ) : (
            <Button onClick={() => dispatch({ progress, type: 'next' })} type="button">
              {state.step === 'intro' ? t.t('app_usage_survey.begin_survey') : t.t('button_next')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

type StepBodyProps = {
  allApps: string[];
  /** The page-language text for an hour bucket of an app. */
  hourLabel: (range: string, blockStart: string) => string;
  dispatch: Dispatch<Action>;
  grouped: HourlyGrouped;
  sharedAppEntries: SharedApp[];
  sharedCandidates: string[];
  state: State;
  translator: Translator;
};

function HourlyStepBody(props: StepBodyProps) {
  const { allApps, dispatch, grouped, hourLabel, sharedAppEntries, sharedCandidates, state, translator } = props;
  switch (state.step) {
    case 'selectChildApps':
      return (
        <AppChecklist
          apps={allApps}
          grouped={grouped}
          onToggle={(pkg) => dispatch({ pkg, type: 'toggleChildApp' })}
          selected={state.childOnlyApps}
          translator={translator}
        />
      );
    case 'selectSharedApps':
      return (
        <AppChecklist
          apps={sharedCandidates}
          grouped={grouped}
          onToggle={(pkg) => dispatch({ pkg, type: 'toggleSharedApp' })}
          selected={state.sharedApps}
          translator={translator}
        />
      );
    case 'resolveSharedApps':
      return (
        <BucketChecklists
          hourLabel={hourLabel}
          entries={sharedAppEntries}
          onToggle={(pkg, range) => dispatch({ pass: 'initial', pkg, range, type: 'toggleBucket' })}
          rangesFor={(_pkg, app) => sortedBucketRanges(app)}
          selections={state.initialSelections}
          translator={translator}
        />
      );
    case 'resolveOtherApps':
      return (
        <BucketChecklists
          hourLabel={hourLabel}
          // As upstream, an app whose every hour was chosen in the first pass is not listed again.
          entries={sharedAppEntries.filter(
            ({ app, pkg }) => remainingRanges(app, state.initialSelections[pkg] ?? new Set()).length > 0,
          )}
          onToggle={(pkg, range) => dispatch({ pass: 'other', pkg, range, type: 'toggleBucket' })}
          rangesFor={(pkg, app) => remainingRanges(app, state.initialSelections[pkg] ?? new Set())}
          selections={state.otherSelections}
          translator={translator}
        />
      );
    default:
      return null;
  }
}

type AppChecklistProps = {
  apps: string[];
  grouped: HourlyGrouped;
  onToggle: (pkg: string) => void;
  selected: Set<string>;
  translator: Translator;
};

function AppChecklist({ apps, grouped, onToggle, selected, translator }: AppChecklistProps) {
  if (apps.length === 0) {
    return <p className="text-sm text-muted-foreground">{translator.t('app_usage_survey.no_apps_to_choose')}</p>;
  }
  return (
    <div className="space-y-2">
      {apps.map((pkg) => (
        <label
          className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/30 px-4 py-3 text-sm text-foreground"
          key={pkg}
        >
          <input
            checked={selected.has(pkg)}
            className="h-4 w-4 rounded border-border text-primary"
            onChange={() => onToggle(pkg)}
            type="checkbox"
          />
          <span className="min-w-0 break-all">{grouped[pkg]?.appLabel || pkg}</span>
        </label>
      ))}
    </div>
  );
}

/** An app the Study Participant shared with someone else, keyed by its package name. */
type SharedApp = { app: HourlyApp; pkg: string };

type BucketChecklistsProps = {
  entries: SharedApp[];
  hourLabel: (range: string, blockStart: string) => string;
  onToggle: (pkg: string, range: string) => void;
  rangesFor: (pkg: string, app: HourlyApp) => string[];
  selections: Record<string, Set<string>>;
  translator: Translator;
};

function BucketChecklists({ entries, hourLabel, onToggle, rangesFor, selections, translator }: BucketChecklistsProps) {
  if (entries.length === 0) {
    return <p className="text-sm text-muted-foreground">{translator.t('app_usage_survey.no_shared_apps')}</p>;
  }
  return (
    <div className="space-y-5">
      {entries.map(({ app, pkg }) => {
        const ranges = rangesFor(pkg, app);
        return (
          <fieldset className="min-w-0 space-y-2" key={pkg}>
            <legend className="flex min-w-0 items-baseline gap-2">
              <Badge className="max-w-full break-all whitespace-normal" variant="outline">
                {app.appLabel || pkg}
              </Badge>
            </legend>
            <div className="space-y-2">
              {ranges.map((range) => (
                <label
                  className="flex items-center gap-3 rounded-xl border border-border/70 bg-muted/30 px-4 py-2 text-sm text-foreground"
                  key={range}
                >
                  <input
                    checked={selections[pkg]?.has(range) ?? false}
                    className="h-4 w-4 rounded border-border text-primary"
                    onChange={() => onToggle(pkg, range)}
                    type="checkbox"
                  />
                  <span>{hourLabel(range, app.buckets[range] ?? '')}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
