import { createContext, type ReactNode, useContext, useId, useMemo, useState } from 'react';
import { AsyncConfirmDialog } from '@/components/async-confirm-dialog';
import { SourceSamplingSummary } from '@/components/source-sampling-summary';
import { FieldHint } from '@/components/ui/field-hint';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  ANDROID_COLLECTION_SOURCE,
  APP_USAGE_FREQUENCIES,
  type AppUsageFrequency,
  type CollectionPreset,
  IOS_COLLECTION_SOURCE,
} from '@/generated/chronicle-contracts';
import { joinList, platformName, sourceBuilds, sourceDisplayName, translateCatalog, useTranslator } from '@/i18n';
import { COLLECTION_NUMBER_BOUNDS } from '@/lib/collection-numbers';
import {
  type AndroidSourceDescriptor,
  COLLECTION_SOURCE_GROUP_ORDER,
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  type CollectionSourceGroup,
  HEALTH_CONNECT_RECORD_TYPES,
  type IosSourceDescriptor,
  isKnownHealthConnectRecordType,
  OFFERED_ANDROID_SOURCES,
  OFFERED_IOS_SOURCES,
  type OfferedAndroidOption,
  type OfferedIosOption,
  privacyClassLabel,
} from '@/lib/study-constants';
import {
  availableUnderOriginalChronicle,
  healthConnectScopeMissing,
  lowersSourceMode,
  sourceEnabledInForm,
  toggleHealthConnectRecordType,
} from '@/lib/study-form-helpers';
import type {
  AndroidSourceDraft,
  InteractionConfig,
  IosSourceDraft,
  SourceDraft,
  SourceDrafts,
  SourceMode,
} from '@/lib/study-form-model';
import { studyFieldName } from '@/lib/study-form-model';
import { cn } from '@/lib/utils';
import type { SourceDraftChange } from './types';

const SOURCE_MODES: ReadonlyArray<{ hintKey: string; labelKey: string; selectedClass: string; value: SourceMode }> = [
  {
    value: 'required',
    labelKey: 'study_form.mode_required',
    hintKey: 'study_form.mode_required_hint',
    selectedClass: 'bg-primary/10 text-foreground',
  },
  {
    value: 'optional',
    labelKey: 'study_form.mode_optional',
    hintKey: 'study_form.mode_optional_hint',
    selectedClass: 'bg-info-bg text-info',
  },
  {
    value: 'disabled',
    labelKey: 'study_form.mode_disabled',
    hintKey: 'study_form.mode_disabled_hint',
    selectedClass: 'bg-muted text-foreground',
  },
];

/** Three-way segmented selector for a source's required/optional/disabled state; Required only where allowed. */
function SourceModeControl({
  source,
  mode,
  onChange,
  locked = false,
}: {
  source: CollectionSourceDescriptor;
  mode: SourceMode;
  onChange: (mode: SourceMode) => void;
  /** Held off by the Original Chronicle switch. */
  locked?: boolean;
}) {
  // Real radio inputs (visually hidden, styled labels) rather than buttons: the group gets
  // native arrow-key navigation and screen-reader semantics.
  const groupName = `source-mode-${source.value}`;
  const { t } = useTranslator();
  return (
    <fieldset
      className="flex w-full min-w-0 shrink-0 flex-wrap overflow-hidden rounded-md border border-border disabled:opacity-60 sm:w-auto"
      data-source-mode={source.value}
      disabled={locked}
    >
      <legend className="sr-only">{t('study_form.mode_legend', { label: sourceDisplayName(t, source.value) })}</legend>
      {SOURCE_MODES.filter(({ value }) => value !== 'required' || source.requiredAllowed).map(
        ({ hintKey, labelKey, selectedClass, value }) => {
          const selected = mode === value;
          const enablement = !source.consentGated && value === 'optional';
          return (
            <label
              className={cn(
                'flex-auto cursor-pointer px-2 py-2 text-center text-xs font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-ring sm:flex-none sm:px-3.5 sm:text-sm',
                selected ? selectedClass : 'bg-transparent text-muted-foreground hover:bg-muted',
              )}
              key={value}
              title={t(enablement ? 'study_form.mode_enabled_hint' : hintKey)}
            >
              <input
                checked={selected}
                className="sr-only"
                name={groupName}
                onChange={() => onChange(value)}
                type="radio"
                value={value}
              />
              {t(enablement ? 'common.enabled' : labelKey)}
            </label>
          );
        },
      )}
    </fieldset>
  );
}

function SourceHeader({
  source,
  mode,
  onChange,
  locked,
}: {
  source: CollectionSourceDescriptor;
  mode: SourceMode;
  onChange: (mode: SourceMode) => void;
  locked: boolean;
}) {
  const { t } = useTranslator();
  const label = translateCatalog(t, 'source', source.value, source.label);
  const privacyClass = translateCatalog(
    t,
    'privacy_class',
    source.privacyClass,
    privacyClassLabel(source.privacyClass),
  );
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-sm font-medium">{label}</h4>
          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{privacyClass}</span>
        </div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {translateCatalog(t, 'source_records', source.value, source.records)}
        </p>
        {locked && (
          <p className="mt-1 text-xs font-medium text-muted-foreground" data-original-chronicle-off>
            {t('study_form.off_under_original')}
          </p>
        )}
      </div>
      <SourceModeControl source={source} mode={mode} onChange={onChange} locked={locked} />
    </div>
  );
}

/** What the source reads, what the participant grants and which builds collect it, then the exact API. */
function SourceFacts({ source }: { source: CollectionSourceDescriptor }) {
  const { t } = useTranslator();
  const facts = [
    {
      key: 'feature',
      term: t('collection_sources.reads'),
      detail: translateCatalog(t, 'source_feature', source.value, source.feature),
    },
    {
      key: 'permission',
      term: t('collection_sources.permission'),
      detail: source.permission
        ? translateCatalog(t, 'source_permission', source.value, source.permission)
        : t('collection_sources.permission_none'),
    },
    { key: 'builds', term: t('collection_sources.collected_by'), detail: sourceBuilds(t, source) },
  ];
  return (
    <div className="space-y-2">
      <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-3">
        {facts.map(({ key, term, detail }) => (
          <div className="min-w-0" data-source-fact={key} key={key}>
            <dt className="font-medium text-muted-foreground">{term}</dt>
            <dd className="text-foreground">{detail}</dd>
          </div>
        ))}
      </dl>
      {source.deviceDependent && (
        <p className="text-xs text-muted-foreground">{t('collection_sources.device_dependent')}</p>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer select-none text-muted-foreground">
          {t('collection_sources.technical_details')}
        </summary>
        <dl className="mt-2 space-y-1.5">
          <div>
            <dt className="font-medium text-muted-foreground">{t('collection_sources.api')}</dt>
            <dd className="break-words font-mono" lang="en" translate="no">
              {source.api}
            </dd>
          </div>
          <div>
            <dt className="font-medium text-muted-foreground">{t('collection_sources.export_type')}</dt>
            <dd className="break-words font-mono" translate="no">
              {source.exportType ?? t('collection_sources.no_export')}
            </dd>
          </div>
        </dl>
      </details>
    </div>
  );
}

function HealthConnectScopeControl({
  draft,
  onToggle,
}: {
  onToggle: (recordType: string) => void;
  draft: AndroidSourceDraft;
}) {
  const selected = draft.healthConnectRecordTypes ?? [];
  const scopeMissing = healthConnectScopeMissing(draft);
  const selectedSet = new Set(selected);
  const unknownRecordTypes = selected.filter((recordType) => !isKnownHealthConnectRecordType(recordType));
  const { t } = useTranslator();
  const idPrefix = useId();
  return (
    <>
      <fieldset aria-invalid={scopeMissing} className="min-w-0 space-y-3 border-t border-border/40 pt-3">
        <legend className="text-sm font-medium">{t('study_form.hc_legend')}</legend>
        <p className="text-xs text-muted-foreground">{t('study_form.hc_description')}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {HEALTH_CONNECT_RECORD_TYPES.map(({ label, value }) => (
            <label
              className="flex items-center gap-2 text-sm"
              htmlFor={`${idPrefix}-health-connect-${value}`}
              key={value}
            >
              <input
                checked={selectedSet.has(value)}
                className="h-4 w-4 rounded border-border text-primary"
                id={`${idPrefix}-health-connect-${value}`}
                name={studyFieldName.healthConnect(value)}
                onChange={() => onToggle(value)}
                type="checkbox"
              />
              {translateCatalog(t, 'health_connect', value, label)}
            </label>
          ))}
        </div>
        {unknownRecordTypes.length > 0 && (
          <div className="rounded-md border border-warning/50 bg-warning-bg px-3 py-2 text-xs text-warning">
            {t('study_form.hc_unknown_types', { types: unknownRecordTypes.join(', ') })}
          </div>
        )}
        {scopeMissing && (
          <div className="space-y-1 text-xs text-destructive">
            <p>{t('study_form.hc_select_one')}</p>
            <p>{t('study_form.hc_none_selected')}</p>
          </div>
        )}
      </fieldset>
      <div className="rounded-md border border-warning/50 bg-warning-bg px-3 py-2.5 text-xs text-warning">
        {t('study_form.hc_warning')}
      </div>
    </>
  );
}

type NumberFieldName = keyof typeof COLLECTION_NUMBER_BOUNDS;

/** Labelled number inputs for one option, named so a validation problem can focus them. */
function NumberFields({
  source,
  fields,
  hint,
}: {
  source: CollectionSourceDescriptor;
  fields: ReadonlyArray<{ field: NumberFieldName; value: string | undefined; onChange: (value: string) => void }>;
  hint?: string;
}) {
  const { t } = useTranslator();
  const idPrefix = useId();
  return (
    <div className="border-t border-border/40 pt-3">
      <div className={cn('grid gap-4', fields.length > 1 && 'sm:grid-cols-2', fields.length > 2 && 'sm:grid-cols-3')}>
        {fields.map(({ field, value, onChange }) => {
          const bounds: { min: number; max?: number; label: string } = COLLECTION_NUMBER_BOUNDS[field];
          const id = `${idPrefix}-${field}`;
          return (
            <div className="space-y-1.5" key={field}>
              <Label variant="muted" htmlFor={id}>
                {t(`study_form.${bounds.label}`)}
              </Label>
              <Input
                id={id}
                name={studyFieldName.collectionNumber(source.value, field)}
                min={bounds.min}
                max={bounds.max}
                onChange={(event) => onChange(event.target.value)}
                type="number"
                value={value ?? ''}
              />
            </div>
          );
        })}
      </div>
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function InteractionControls({
  source,
  interactionConfig,
  onChange,
}: {
  source: AndroidSourceDescriptor;
  interactionConfig: InteractionConfig;
  onChange: (interaction: InteractionConfig) => void;
}) {
  const { t } = useTranslator();
  const idPrefix = useId();
  return (
    <div className="space-y-3 border-t border-border/40 pt-3">
      <p className="text-xs font-medium text-muted-foreground">{t('study_form.legacy_grid')}</p>
      <NumberFields
        source={source}
        fields={(['gridRows', 'gridCols'] as const).map((field) => ({
          field,
          value: interactionConfig[field],
          onChange: (value: string) => onChange({ ...interactionConfig, [field]: value }),
        }))}
      />
      <div className="flex flex-wrap gap-5">
        {INTERACTION_TOGGLES.map(({ field, labelKey }) => {
          const id = `${idPrefix}-${field}`;
          return (
            <label className="flex items-center gap-2 text-sm text-muted-foreground" htmlFor={id} key={field}>
              <input
                checked={interactionConfig[field]}
                className="h-4 w-4"
                id={id}
                name={studyFieldName.collectionToggle(source.value, field)}
                type="checkbox"
                onChange={(e) => onChange({ ...interactionConfig, [field]: e.target.checked })}
              />
              {t(labelKey)}
            </label>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{t('study_form.interaction_note')}</p>
    </div>
  );
}

const INTERACTION_TOGGLES = [
  { field: 'captureClicks', labelKey: 'study_form.capture_clicks' },
  { field: 'captureScrolls', labelKey: 'study_form.capture_scrolls' },
  { field: 'captureElementPosition', labelKey: 'study_form.capture_bounds' },
] as const;

function KeepRunningWithLocationControl({
  source,
  checked,
  onChange,
}: {
  source: IosSourceDescriptor;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslator();
  const id = useId();
  return (
    <div className="space-y-1.5 border-t border-border/40 pt-3">
      <label className="flex items-center gap-2 text-sm" htmlFor={id}>
        <input
          checked={checked}
          className="h-4 w-4"
          id={id}
          name={studyFieldName.collectionToggle(source.value, 'keepRunningWithLocation')}
          onChange={(event) => onChange(event.target.checked)}
          type="checkbox"
        />
        {t('study_form.keep_running_with_location')}
      </label>
      <p className="text-xs leading-5 text-muted-foreground">{t('study_form.keep_running_with_location_hint')}</p>
    </div>
  );
}

type OptionControl<Draft, Descriptor> = (props: {
  source: Descriptor;
  draft: Draft;
  onChange: (draft: Draft) => void;
}) => ReactNode;

// One control per ontology option. Keyed by option, so an option added to an active source in the ontology fails
// the build here until the form can set it; a source shows exactly the options its contract `options` list.
const ANDROID_OPTION_CONTROLS: Record<
  OfferedAndroidOption,
  OptionControl<AndroidSourceDraft, AndroidSourceDescriptor>
> = {
  collectionCadence: ({ source, draft, onChange }) => (
    <IntervalControl source={source} draft={draft} onChange={onChange} />
  ),
  sensorPolicy: ({ source, draft, onChange }) => {
    if (source.sensorSampling === 'onChange') return <SourceSamplingSummary source={source} stored={undefined} />;
    const policy = draft.sensorPolicy ?? { rateHz: '', dutyActive: '', dutyPeriod: '' };
    return (
      <NumberFields
        source={source}
        fields={[
          {
            field: 'rateHz',
            value: policy.rateHz,
            onChange: (rateHz) => onChange({ ...draft, sensorPolicy: { ...policy, rateHz } }),
          },
          {
            field: 'dutyActive',
            value: policy.dutyActive,
            onChange: (dutyActive) => onChange({ ...draft, sensorPolicy: { ...policy, dutyActive } }),
          },
          {
            field: 'dutyPeriod',
            value: policy.dutyPeriod,
            onChange: (dutyPeriod) => onChange({ ...draft, sensorPolicy: { ...policy, dutyPeriod } }),
          },
        ]}
      />
    );
  },
  interactionPolicy: ({ source, draft, onChange }) =>
    draft.interaction && (
      <InteractionControls
        source={source}
        interactionConfig={draft.interaction}
        onChange={(interaction) => onChange({ ...draft, interaction })}
      />
    ),
  healthConnectRecordTypes: ({ draft, onChange }) => (
    <HealthConnectScopeControl
      draft={draft}
      onToggle={(recordType) =>
        onChange({
          ...draft,
          healthConnectRecordTypes: toggleHealthConnectRecordType(draft.healthConnectRecordTypes ?? [], recordType),
        })
      }
    />
  ),
};

function IntervalControl({
  source,
  draft,
  onChange,
}: {
  source: AndroidSourceDescriptor;
  draft: AndroidSourceDraft;
  onChange: (draft: AndroidSourceDraft) => void;
}) {
  const { t } = useTranslator();
  return (
    <NumberFields
      source={source}
      fields={[
        {
          field: 'intervalSeconds',
          value: draft.intervalSeconds,
          onChange: (intervalSeconds) => onChange({ ...draft, intervalSeconds }),
        },
      ]}
      hint={t('study_form.interval_hint')}
    />
  );
}

const IOS_OPTION_CONTROLS: Record<OfferedIosOption, OptionControl<IosSourceDraft, IosSourceDescriptor>> = {
  pedometerPolicy: ({ source, draft, onChange }) => (
    <NumberFields
      source={source}
      fields={[
        {
          field: 'binSeconds',
          value: draft.pedometerBinSeconds,
          onChange: (pedometerBinSeconds) => onChange({ ...draft, pedometerBinSeconds }),
        },
      ]}
    />
  ),
  soundClassificationPolicy: ({ source, draft, onChange }) => {
    const policy = draft.soundClassification ?? { windowSeconds: '', periodSeconds: '' };
    return (
      <NumberFields
        source={source}
        fields={[
          {
            field: 'windowSeconds',
            value: policy.windowSeconds,
            onChange: (windowSeconds) => onChange({ ...draft, soundClassification: { ...policy, windowSeconds } }),
          },
          {
            field: 'periodSeconds',
            value: policy.periodSeconds,
            onChange: (periodSeconds) => onChange({ ...draft, soundClassification: { ...policy, periodSeconds } }),
          },
        ]}
      />
    );
  },
  userIdentificationPolicy: ({ source, draft, onChange }) => (
    <NumberFields
      source={source}
      fields={[
        {
          field: 'thresholdMinutes',
          value: draft.userIdentificationThresholdMinutes,
          onChange: (userIdentificationThresholdMinutes) => onChange({ ...draft, userIdentificationThresholdMinutes }),
        },
      ]}
    />
  ),
  keepRunningWithLocation: ({ source, draft, onChange }) => (
    <KeepRunningWithLocationControl
      source={source}
      checked={draft.keepRunningWithLocation ?? true}
      onChange={(keepRunningWithLocation) => onChange({ ...draft, keepRunningWithLocation })}
    />
  ),
};

function SourceRow({
  source,
  draft,
  onChange,
  children,
}: {
  source: CollectionSourceDescriptor;
  draft: SourceDraft;
  onChange: (draft: SourceDraft) => void;
  children: ReactNode;
}) {
  const modes = useModeChanges();
  const locked = modes.originalChronicle && !availableUnderOriginalChronicle(source);
  return (
    <div
      className="space-y-3 rounded-md border border-border/60 bg-card px-3 py-3 sm:px-4"
      data-collection-source={source.value}
      data-platform={source.platform}
    >
      <SourceHeader
        source={source}
        mode={draft.mode}
        locked={locked}
        onChange={(mode) => modes.request(source, draft.mode, mode, () => onChange({ ...draft, mode }))}
      />
      <SourceFacts source={source} />
      {sourceEnabledInForm(draft) && children}
    </div>
  );
}

type ModeChanges = {
  originalChronicle: boolean;
  /** Applies a mode change; one that lowers the source asks first, naming what is lost. */
  request: (source: CollectionSourceDescriptor, from: SourceMode, to: SourceMode, apply: () => void) => void;
};
const ModeChangeContext = createContext<ModeChanges>({
  originalChronicle: false,
  request: (_source, _from, _to, apply) => apply(),
});
const useModeChanges = () => useContext(ModeChangeContext);

type PendingLowering = { source: CollectionSourceDescriptor; to: SourceMode; apply: () => void };

/** The confirmation before a source is lowered: what Optional lets participants turn off, or what Off loses. */
function LowerSourceConfirmation({ pending, onClose }: { pending: PendingLowering | null; onClose: () => void }) {
  const { t } = useTranslator();
  if (!pending) return null;
  const { source, to } = pending;
  const name = translateCatalog(t, 'source', source.value, source.label);
  const records = translateCatalog(t, 'source_records', source.value, source.records);
  return (
    <AsyncConfirmDialog
      allowed
      open
      onClose={onClose}
      onConfirm={() => {
        pending.apply();
        return Promise.resolve();
      }}
      title={t('study_form.lower_title', { source: name })}
      description={
        to === 'optional'
          ? t('study_form.lower_optional_body', { source: name, records })
          : t('study_form.lower_off_body', { source: name, records, platform: platformName(t, source.platform) })
      }
      confirmLabel={t('study_form.lower_confirm')}
      pendingLabel={t('common.loading')}
      failureMessage={t('common.operation_failed')}
      destructive={to === 'disabled'}
    />
  );
}

/** The Original Chronicle switch, the preset the study started from, and the lock after the first enrollment. */
function CollectionModeField({
  mode,
}: {
  mode: Pick<
    StudyCollectionFieldsProps,
    'originalChronicle' | 'collectionPreset' | 'modeLocked' | 'onOriginalChronicleChange' | 'lostToOriginalChronicle'
  >;
}) {
  const { t } = useTranslator();
  const id = useId();
  const [confirming, setConfirming] = useState(false);
  const lost = mode.lostToOriginalChronicle;
  const change = (on: boolean) => {
    if (on && lost.length > 0) setConfirming(true);
    else mode.onOriginalChronicleChange(on);
  };
  return (
    <div className="space-y-2 rounded-md border border-border/60 bg-card px-3 py-3 sm:px-4" data-collection-mode>
      <p className="text-sm font-semibold">{t('study_form.collection_mode_legend')}</p>
      <label className="flex items-center gap-2 text-sm" htmlFor={id}>
        <input
          checked={mode.originalChronicle}
          className="h-4 w-4"
          disabled={mode.modeLocked}
          id={id}
          name="original-chronicle"
          onChange={(event) => change(event.target.checked)}
          type="checkbox"
        />
        {t('study_form.original_chronicle')}
      </label>
      <p className="text-xs leading-5 text-muted-foreground">{t('study_form.original_chronicle_hint')}</p>
      <p className="text-xs text-muted-foreground">
        {t('study_form.preset_started', {
          preset: t(mode.collectionPreset === 'ORIGINAL_CHRONICLE' ? 'wizard.preset_original' : 'wizard.preset_eight'),
        })}
      </p>
      {mode.modeLocked && (
        <p className="text-xs font-medium text-muted-foreground">{t('study_form.locked_at_enrollment')}</p>
      )}
      <AsyncConfirmDialog
        allowed
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          mode.onOriginalChronicleChange(true);
          return Promise.resolve();
        }}
        title={t('study_form.original_confirm_title')}
        description={t('study_form.original_confirm_body', {
          types: joinList(lost.map((source) => sourceDisplayName(t, source.value))),
        })}
        confirmLabel={t('study_form.original_confirm')}
        pendingLabel={t('common.loading')}
        failureMessage={t('common.operation_failed')}
        destructive
      />
    </div>
  );
}

/** The study's App Usage Survey version: Daily (who used each app) or Hourly (step by step, by hour). */
type AppUsageSurveyChoice = {
  appUsageFrequency: AppUsageFrequency;
  onAppUsageFrequencyChange: (frequency: AppUsageFrequency) => void;
  /** Survey frequency is fixed at the first enrollment. */
  appUsageFrequencyLocked?: boolean;
};

/** Shared by the wizard and the Screen Time row. This choice never changes the Android source. */
export function IosSurveyField({
  checked,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useTranslator();
  const id = useId();
  return (
    <div className="space-y-1.5 border-t border-border/40 pt-3">
      <label className="flex items-center gap-2 text-sm" htmlFor={id}>
        <input
          aria-describedby={`${id}-hint`}
          checked={checked}
          className="h-4 w-4 shrink-0"
          disabled={disabled}
          id={id}
          name="ios-app-usage-survey"
          onChange={(event) => onChange(event.target.checked)}
          type="checkbox"
        />
        {t('study_form.ios_app_usage_survey')}
      </label>
      <p className="text-xs leading-5 text-muted-foreground" id={`${id}-hint`}>
        {t('study_form.ios_app_usage_survey_hint')}
      </p>
      {disabled && <p className="text-xs font-medium text-muted-foreground">{t('study_form.locked_at_enrollment')}</p>}
    </div>
  );
}

/** One frequency for the entire study, even when both platforms offer the survey. */
function AppUsageFrequencyField({
  appUsageFrequency,
  onAppUsageFrequencyChange,
  appUsageFrequencyLocked = false,
}: AppUsageSurveyChoice) {
  const { t } = useTranslator();
  const id = useId();
  return (
    <div className="space-y-1.5 border-t border-border/40 pt-3">
      <Label variant="muted" htmlFor={id}>
        {t('study_form.app_usage_frequency')}
      </Label>
      <select
        aria-describedby={`${id}-hint`}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        disabled={appUsageFrequencyLocked}
        id={id}
        name="app-usage-frequency"
        onChange={(event) => onAppUsageFrequencyChange(event.target.value as AppUsageFrequency)}
        value={appUsageFrequency}
      >
        {APP_USAGE_FREQUENCIES.map((frequency) => (
          <option key={frequency} value={frequency}>
            {t(`study_form.app_usage_frequency_${frequency}`)}
          </option>
        ))}
      </select>
      <p className="text-xs leading-5 text-muted-foreground" id={`${id}-hint`}>
        {t('study_form.app_usage_frequency_hint')}
      </p>
      {appUsageFrequencyLocked && (
        <p className="text-xs font-medium text-muted-foreground">{t('study_form.locked_at_enrollment')}</p>
      )}
    </div>
  );
}

function AndroidSourceRow({
  source,
  draft,
  onChange,
  survey,
}: {
  source: AndroidSourceDescriptor;
  draft: AndroidSourceDraft;
  onChange: (draft: AndroidSourceDraft) => void;
  survey: AppUsageSurveyChoice;
}) {
  return (
    <SourceRow source={source} draft={draft} onChange={(next) => onChange(next)}>
      {source.options.map((option) => {
        const Control = ANDROID_OPTION_CONTROLS[option];
        return <Control key={option} source={source} draft={draft} onChange={onChange} />;
      })}
      {source.value === ANDROID_COLLECTION_SOURCE.USER_IDENTIFICATION && <AppUsageFrequencyField {...survey} />}
    </SourceRow>
  );
}

function IosSourceRow({
  source,
  draft,
  onChange,
  children,
}: {
  source: IosSourceDescriptor;
  draft: IosSourceDraft;
  onChange: (draft: IosSourceDraft) => void;
  children?: ReactNode;
}) {
  return (
    <SourceRow source={source} draft={draft} onChange={(next) => onChange(next)}>
      {source.options.map((option) => {
        const Control = IOS_OPTION_CONTROLS[option];
        return <Control key={option} source={source} draft={draft} onChange={onChange} />;
      })}
      {children}
    </SourceRow>
  );
}

function SourceGroup({
  group,
  enabledCount,
  children,
}: {
  group: CollectionSourceGroup;
  enabledCount: number;
  children: ReactNode;
}) {
  const { t } = useTranslator();
  return (
    <details className="rounded-md border border-border/60 bg-muted/20" open={enabledCount > 0}>
      <summary className="cursor-pointer select-none px-3 py-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground sm:px-4">
        {t('study_form.group_summary', {
          count: String(enabledCount),
          group: translateCatalog(t, 'group', group, group),
        })}
      </summary>
      <div className="space-y-3 px-2 pb-2 sm:px-4 sm:pb-4">{children}</div>
    </details>
  );
}

/** One platform's section: its own heading, count and groups of that platform's sources only. */
function PlatformSection<D extends CollectionSourceDescriptor>({
  platform,
  sources,
  enabled,
  renderRow,
}: {
  platform: CollectionPlatform;
  sources: readonly D[];
  enabled: (source: D) => boolean;
  renderRow: (source: D) => ReactNode;
}) {
  const { t } = useTranslator();
  const headingId = useId();
  const onCount = sources.filter(enabled).length;
  return (
    <section
      aria-labelledby={headingId}
      className="min-w-0 space-y-3 rounded-lg border border-border p-3 sm:p-4"
      data-collection-platform={platform}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-3">
        <h3 className="text-base font-semibold" id={headingId}>
          {t('collection_sources.section_title', { platform: platformName(t, platform) })}
        </h3>
        <span className="text-xs text-muted-foreground">
          {t('collection_sources.section_count', { on: String(onCount), total: String(sources.length) })}
        </span>
      </div>
      {COLLECTION_SOURCE_GROUP_ORDER.map((group) => {
        const members = sources.filter((source) => source.group === group);
        if (members.length === 0) return null;
        return (
          <SourceGroup group={group} key={group} enabledCount={members.filter(enabled).length}>
            {members.map(renderRow)}
          </SourceGroup>
        );
      })}
    </section>
  );
}

type StudyCollectionFieldsProps = AppUsageSurveyChoice & {
  iosAppUsageSurvey: boolean;
  onIosAppUsageSurveyChange: (enabled: boolean) => void;
  sources: SourceDrafts;
  onChange: SourceDraftChange;
  originalChronicle: boolean;
  collectionPreset: CollectionPreset;
  /** The Collection Mode is fixed at the first enrollment. */
  modeLocked: boolean;
  onOriginalChronicleChange: (on: boolean) => void;
  /** The sources turning the switch on would turn off now (named in its confirmation). */
  lostToOriginalChronicle: readonly CollectionSourceDescriptor[];
};

export function StudyCollectionFields({
  sources,
  onChange,
  appUsageFrequency,
  onAppUsageFrequencyChange,
  appUsageFrequencyLocked,
  iosAppUsageSurvey,
  onIosAppUsageSurveyChange,
  ...mode
}: StudyCollectionFieldsProps) {
  const survey = {
    appUsageFrequency,
    onAppUsageFrequencyChange,
    appUsageFrequencyLocked: appUsageFrequencyLocked === true,
  };
  const androidSurvey = sourceEnabledInForm(sources.android[ANDROID_COLLECTION_SOURCE.USER_IDENTIFICATION]);
  const { t } = useTranslator();
  const [pending, setPending] = useState<PendingLowering | null>(null);
  const modeChanges = useMemo<ModeChanges>(
    () => ({
      originalChronicle: mode.originalChronicle,
      request: (source, from, to, apply) => {
        if (lowersSourceMode(from, to)) setPending({ source, to, apply });
        else apply();
      },
    }),
    [mode.originalChronicle],
  );
  return (
    <fieldset className="min-w-0 space-y-4 rounded-lg sm:border sm:border-border sm:p-5">
      <legend className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
        {t('study_form.sources_legend')}
      </legend>
      {/* The per-mode meanings are on each control's own tooltip. */}
      <FieldHint>{t('study_form.sources_hint')}</FieldHint>
      <CollectionModeField mode={mode} />
      <LowerSourceConfirmation pending={pending} onClose={() => setPending(null)} />
      <ModeChangeContext.Provider value={modeChanges}>
        <PlatformSection
          platform="android"
          sources={OFFERED_ANDROID_SOURCES}
          enabled={(source) => sourceEnabledInForm(sources.android[source.value])}
          renderRow={(source) => (
            <AndroidSourceRow
              key={source.value}
              source={source}
              draft={sources.android[source.value]}
              onChange={(draft) => onChange({ platform: 'android', source: source.value, draft })}
              survey={survey}
            />
          )}
        />
        <PlatformSection
          platform="ios"
          sources={OFFERED_IOS_SOURCES}
          enabled={(source) => sourceEnabledInForm(sources.ios[source.value])}
          renderRow={(source) => (
            <IosSourceRow
              key={source.value}
              source={source}
              draft={sources.ios[source.value]}
              onChange={(draft) => onChange({ platform: 'ios', source: source.value, draft })}
            >
              {source.value === IOS_COLLECTION_SOURCE.SCREEN_TIME && (
                <>
                  <IosSurveyField
                    checked={iosAppUsageSurvey}
                    disabled={survey.appUsageFrequencyLocked}
                    onChange={onIosAppUsageSurveyChange}
                  />
                  {iosAppUsageSurvey && !androidSurvey && <AppUsageFrequencyField {...survey} />}
                </>
              )}
            </IosSourceRow>
          )}
        />
      </ModeChangeContext.Provider>
    </fieldset>
  );
}
