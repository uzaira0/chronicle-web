import type { ActiveAndroidCollectionSource, ActiveIosCollectionSource } from '@/lib/study-constants';
import { sourceDraftsFromSetting } from '@/lib/study-form-helpers';
import type { AndroidSourceDraft, IosSourceDraft, SourceDrafts } from '@/lib/study-form-model';

type AndroidOverride = Omit<Partial<AndroidSourceDraft>, 'sensorPolicy' | 'interaction'> & {
  sensorPolicy?: Partial<NonNullable<AndroidSourceDraft['sensorPolicy']>>;
  interaction?: Partial<NonNullable<AndroidSourceDraft['interaction']>>;
};
type IosOverride = Omit<Partial<IosSourceDraft>, 'soundClassification'> & {
  soundClassification?: Partial<NonNullable<IosSourceDraft['soundClassification']>>;
};

/** Per-platform source drafts at their contract defaults, with the named fields of the named sources replaced. */
export function sourceDraftsWith(
  overrides: {
    android?: Partial<Record<ActiveAndroidCollectionSource, AndroidOverride>>;
    ios?: Partial<Record<ActiveIosCollectionSource, IosOverride>>;
  } = {},
): SourceDrafts {
  const drafts = sourceDraftsFromSetting();
  for (const id of Object.keys(overrides.android ?? {}) as ActiveAndroidCollectionSource[]) {
    const draft = drafts.android[id];
    const update = overrides.android?.[id];
    drafts.android[id] = {
      ...draft,
      ...update,
      ...(draft.sensorPolicy ? { sensorPolicy: { ...draft.sensorPolicy, ...update?.sensorPolicy } } : {}),
      ...(draft.interaction ? { interaction: { ...draft.interaction, ...update?.interaction } } : {}),
    } as AndroidSourceDraft;
  }
  for (const id of Object.keys(overrides.ios ?? {}) as ActiveIosCollectionSource[]) {
    const draft = drafts.ios[id];
    const update = overrides.ios?.[id];
    drafts.ios[id] = {
      ...draft,
      ...update,
      ...(draft.soundClassification
        ? { soundClassification: { ...draft.soundClassification, ...update?.soundClassification } }
        : {}),
    } as IosSourceDraft;
  }
  return drafts;
}
