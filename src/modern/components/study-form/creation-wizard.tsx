import { ClipboardList, Info, Sparkles } from 'lucide-react';
import { type Dispatch, type SetStateAction, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FieldHint } from '@/components/ui/field-hint';
import { APP_USAGE_FREQUENCIES, type AppUsageFrequency, type CollectionPreset } from '@/generated/chronicle-contracts';
import { joinList, translateCatalog, useTranslator } from '@/i18n';
import {
  type CollectionSourceDescriptor,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
  STUDY_FEATURES,
} from '@/lib/study-constants';
import { applyCollectionPreset } from '@/lib/study-form-helpers';
import type { StudyFormData } from '@/lib/study-form-model';
import { cn } from '@/lib/utils';
import { IosSurveyField } from './collection-fields';

/** The questionnaires the wizard asks about besides the App Usage Survey, which is part of Shared Device Use. */
const QUESTIONNAIRE_FEATURES = [
  { value: 'TIME_USE_DIARY', hintKey: 'wizard.tud_hint' },
  { value: 'CHRONICLE_SURVEYS', hintKey: 'wizard.surveys_hint' },
] as const;

const PRESETS: ReadonlyArray<{ value: CollectionPreset; titleKey: string; bodyKey: string }> = [
  { value: 'EIGHT_TYPES', titleKey: 'wizard.preset_eight', bodyKey: 'wizard.preset_eight_body' },
  { value: 'ORIGINAL_CHRONICLE', titleKey: 'wizard.preset_original', bodyKey: 'wizard.preset_original_body' },
];

const STEP_COUNT = 3;

/** Scrolls the dialog holding `node` back to its top (the dialog content is the scroller). */
export function scrollDialogToTop(node: HTMLElement | null) {
  const dialog = node?.closest<HTMLElement>('[role="dialog"]');
  if (dialog) dialog.scrollTop = 0;
}

/** The Android sources a preset turns on, in contract order: their names are the data type names. */
export function presetSources(preset: CollectionPreset): CollectionSourceDescriptor[] {
  return OFFERED_ANDROID_SOURCES.filter((source) => source.presets.includes(preset));
}

/** The iPhone data types the App Store build collects in the 8 preset. */
function appStoreEightTypes(): CollectionSourceDescriptor[] {
  return OFFERED_IOS_SOURCES.filter(
    (source) => source.presets.includes('EIGHT_TYPES') && (source.builds as readonly string[]).includes('app_store'),
  );
}

function useNames() {
  const { t } = useTranslator();
  return (sources: readonly CollectionSourceDescriptor[]) =>
    joinList(sources.map((source) => translateCatalog(t, 'source', source.value, source.label)));
}

function RecommendationStep() {
  const { t } = useTranslator();
  const names = useNames();
  return (
    <div className="space-y-4" data-wizard-step="recommendations">
      <h3 className="flex items-center gap-2 text-lg font-semibold text-balance outline-none" tabIndex={-1}>
        <Sparkles className="h-5 w-5 shrink-0 text-primary" />
        {t('wizard.recommend_title')}
      </h3>
      <p className="text-sm leading-6">{t('wizard.recommend_intro')}</p>
      <div className="space-y-2 rounded-md border border-border/60 bg-card px-3 py-3 sm:px-4">
        <p className="text-sm font-semibold">{t('wizard.recommend_types_heading')}</p>
        <ul className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
          {presetSources('EIGHT_TYPES').map((source) => (
            <li key={source.value}>{translateCatalog(t, 'source', source.value, source.label)}</li>
          ))}
        </ul>
      </div>
      <p className="text-sm leading-6 text-muted-foreground">
        {t('wizard.recommend_platforms', { appStore: names(appStoreEightTypes()) })}
      </p>
      <p className="text-sm leading-6 text-muted-foreground">{t('wizard.recommend_original')}</p>
    </div>
  );
}

function QuestionnaireStep({
  form,
  setForm,
}: {
  form: StudyFormData;
  setForm: Dispatch<SetStateAction<StudyFormData>>;
}) {
  const { t } = useTranslator();
  const idPrefix = useId();
  const toggle = (feature: string) =>
    setForm((previous) => ({
      ...previous,
      features: previous.features.includes(feature)
        ? previous.features.filter((value) => value !== feature)
        : [...previous.features, feature],
    }));
  const frequency = form.appUsageFrequency ?? 'DAILY';
  return (
    <div className="space-y-4" data-wizard-step="questionnaires">
      <h3 className="flex items-center gap-2 text-lg font-semibold text-balance outline-none" tabIndex={-1}>
        <ClipboardList className="h-5 w-5 shrink-0 text-primary" />
        {t('wizard.questionnaires_title')}
      </h3>
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('wizard.questionnaires_question')}</legend>
        {QUESTIONNAIRE_FEATURES.map(({ value, hintKey }) => {
          const label = STUDY_FEATURES.find((feature) => feature.value === value)?.label ?? value;
          return (
            <label className="flex items-start gap-3 text-sm" htmlFor={`${idPrefix}-${value}`} key={value}>
              <input
                checked={form.features.includes(value)}
                className="mt-0.5 h-4 w-4 shrink-0"
                id={`${idPrefix}-${value}`}
                name={`wizard-${value}`}
                onChange={() => toggle(value)}
                type="checkbox"
              />
              <span className="min-w-0">
                <span className="font-medium">{translateCatalog(t, 'feature', value, label)}</span>
                <span className="block text-xs leading-5 text-muted-foreground">{t(hintKey)}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('wizard.app_usage_survey')}</legend>
        <FieldHint>{t('wizard.app_usage_survey_hint')}</FieldHint>
        <div className="flex flex-wrap gap-2">
          {APP_USAGE_FREQUENCIES.map((value: AppUsageFrequency) => (
            <Button
              aria-pressed={frequency === value}
              key={value}
              onClick={() => setForm((previous) => ({ ...previous, appUsageFrequency: value }))}
              size="sm"
              type="button"
              variant={frequency === value ? 'selected' : 'outline'}
            >
              {t(`study_form.app_usage_frequency_${value}`)}
            </Button>
          ))}
        </div>
        <IosSurveyField
          checked={form.iosAppUsageSurvey === true}
          onChange={(iosAppUsageSurvey) => setForm((previous) => ({ ...previous, iosAppUsageSurvey }))}
        />
      </fieldset>
      <FieldHint>{t('wizard.reminders_note')}</FieldHint>
      <section
        className="space-y-1 rounded-md border border-info/40 bg-info-bg px-3 py-3 text-sm text-info sm:px-4"
        data-wizard-instructions
      >
        <h4 className="flex items-center gap-2 font-semibold text-balance">
          <Info className="h-4 w-4 shrink-0" />
          {t('wizard.instructions_title')}
        </h4>
        <p className="leading-6">{t('wizard.instructions_body')}</p>
      </section>
    </div>
  );
}

function SetupStep({ preset, onSelect }: { preset: CollectionPreset; onSelect: (preset: CollectionPreset) => void }) {
  const { t } = useTranslator();
  const names = useNames();
  const groupName = useId();
  return (
    <div className="space-y-4" data-wizard-step="setup">
      <h3 className="text-lg font-semibold text-balance outline-none" tabIndex={-1}>
        {t('wizard.setup_title')}
      </h3>
      <FieldHint>{t('wizard.setup_hint')}</FieldHint>
      <fieldset className="grid gap-3">
        <legend className="sr-only">{t('wizard.setup_title')}</legend>
        {PRESETS.map(({ value, titleKey, bodyKey }) => (
          <label
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-md border px-3 py-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring sm:px-4',
              preset === value ? 'border-primary bg-primary/5' : 'border-border/60 bg-card',
            )}
            data-preset={value}
            key={value}
          >
            <input
              checked={preset === value}
              className="mt-1 h-4 w-4 shrink-0"
              name={groupName}
              onChange={() => onSelect(value)}
              type="radio"
              value={value}
            />
            <span className="min-w-0 space-y-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{t(titleKey)}</span>
                {value === 'EIGHT_TYPES' && (
                  <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">
                    {t('wizard.recommended')}
                  </span>
                )}
              </span>
              <span className="block leading-6 text-muted-foreground">
                {t(bodyKey, { types: names(presetSources(value)) })}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/**
 * Study creation starts here: recommendations, the questionnaires question with the note
 * that participants need the team's instructions, then the 8 preset or Original Chronicle. The full form follows,
 * where every toggle stays editable.
 */
export function StudyCreationWizard({
  form,
  setForm,
  onCancel,
  onFinish,
}: {
  form: StudyFormData;
  setForm: Dispatch<SetStateAction<StudyFormData>>;
  onCancel: () => void;
  onFinish: () => void;
}) {
  const { t } = useTranslator();
  const [step, setStep] = useState(0);
  const [preset, setPreset] = useState<CollectionPreset>('EIGHT_TYPES');
  const last = step === STEP_COUNT - 1;
  const root = useRef<HTMLDivElement>(null);
  const shownStep = useRef(step);
  // Each step opens at its top, its heading focused: Next sits at the bottom, so the dialog would otherwise keep the
  // previous step's scroll and hide the new step's title (phone width).
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    scrollDialogToTop(root.current);
    root.current?.querySelector<HTMLElement>('[data-wizard-step] h3')?.focus({ preventScroll: true });
  }, [step]);
  return (
    <div className="mt-4 space-y-6" data-creation-wizard ref={root}>
      <p className="text-xs font-medium text-muted-foreground">
        {t('wizard.step_of', { step: String(step + 1), total: String(STEP_COUNT) })}
      </p>
      {step === 0 && <RecommendationStep />}
      {step === 1 && <QuestionnaireStep form={form} setForm={setForm} />}
      {step === 2 && <SetupStep preset={preset} onSelect={setPreset} />}
      {/* The same footer as the form's save footer: sticky, with the dialog's bottom inset. */}
      <div className="sticky bottom-0 z-10 -mx-6 flex flex-wrap justify-between gap-3 border-t border-border bg-card px-6 pb-6 pt-4">
        <Button onClick={step === 0 ? onCancel : () => setStep(step - 1)} type="button" variant="ghost">
          {step === 0 ? t('common.cancel') : t('wizard.back')}
        </Button>
        <Button
          onClick={() => {
            if (!last) {
              setStep(step + 1);
              return;
            }
            setForm((previous) => applyCollectionPreset(previous, preset));
            // The form opens at its top, not at the wizard's last scroll position.
            scrollDialogToTop(root.current);
            onFinish();
          }}
          type="button"
        >
          {last ? t('wizard.use_preset') : t('wizard.next')}
        </Button>
      </div>
    </div>
  );
}
