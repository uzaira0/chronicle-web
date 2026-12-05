import {
  type AndroidFlavour,
  COLLECTION_PLATFORM_ORDER,
  type CollectionPlatform,
  type CollectionSourceDescriptor,
  collectionSource,
  collectionSourcePlatform,
  type IosBuild,
} from '@/lib/study-constants';
import { getCurrentLanguage } from './language-context';
import type { Translator } from './translator';

/**
 * Translatable presentation for the domain catalogs (study features, collection sources, sensors, export data
 * types). The English labels stay in `lib/*` as the source of truth; a language table may override any of them under
 * `catalog.<kind>.<slug>`. `scripts/i18n-sync-catalog.ts` regenerates the English `catalog` namespace from the
 * constants so translators always see the full key list.
 */
export type CatalogKind =
  | 'android_sensor'
  | 'data_type'
  | 'diagnostic_family'
  | 'feature'
  | 'group'
  | 'health_connect'
  | 'privacy_class'
  | 'source'
  | 'source_feature'
  | 'source_permission'
  | 'source_records'
  | 'upload_issue';

export function catalogSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function catalogKey(kind: CatalogKind, value: string): string {
  return `catalog.${kind}.${catalogSlug(value)}`;
}

/** The translated catalog entry, or the English presentation when no table has it. */
export function translateCatalog(t: Translator['t'], kind: CatalogKind, value: string, fallback: string): string {
  const key = catalogKey(kind, value);
  const translated = t(key);
  return translated === key ? fallback : translated;
}

const PLATFORM_KEYS: Record<CollectionPlatform, string> = { android: 'common.android', ios: 'common.ios' };

/** The platform's name in the language on screen. */
export function platformName(t: Translator['t'], platform: CollectionPlatform): string {
  return t(PLATFORM_KEYS[platform]);
}

/** A source's name in the language on screen; an id the dashboard does not offer stays as its id. */
export function sourceName(t: Translator['t'], id: string): string {
  const source = collectionSource(id);
  return source ? translateCatalog(t, 'source', id, source.label) : id;
}

/** A source's name with its platform, for any place both platforms' sources can appear together. */
export function sourceDisplayName(t: Translator['t'], id: string): string {
  const platform = collectionSourcePlatform(id);
  const name = sourceName(t, id);
  return platform
    ? t('collection_sources.source_on_platform', { source: name, platform: platformName(t, platform) })
    : name;
}

/** Source ids as their names in the language on screen, grouped by platform: "Android: A, B; iOS: C". */
export function sourceNames(t: Translator['t'], ids: readonly string[]): string {
  const byPlatform = new Map<CollectionPlatform | null, string[]>();
  for (const id of ids) {
    const platform = collectionSourcePlatform(id);
    byPlatform.set(platform, [...(byPlatform.get(platform) ?? []), sourceName(t, id)]);
  }
  return [...COLLECTION_PLATFORM_ORDER, null]
    .flatMap((platform) => {
      const names = byPlatform.get(platform);
      if (!names?.length) return [];
      return platform === null
        ? [names.join(', ')]
        : [t('collection_sources.platform_list', { platform: platformName(t, platform), sources: names.join(', ') })];
    })
    .join('; ');
}

const BUILD_KEYS: { android: Record<AndroidFlavour, string>; ios: Record<IosBuild, string> } = {
  android: {
    open: 'collection_sources.build_android_open',
    amazon: 'collection_sources.build_android_amazon',
    research: 'collection_sources.build_android_research',
  },
  ios: {
    app_store: 'collection_sources.build_ios_app_store',
    research: 'collection_sources.build_ios_research',
  },
};

/** A build's name in the language on screen: an Android flavour or an iOS build. */
export function buildName(t: Translator['t'], platform: CollectionPlatform, build: string): string {
  const keys: Record<string, string> = BUILD_KEYS[platform];
  return Object.hasOwn(keys, build) ? t(keys[build] as string) : build;
}

/** Items joined as a list in the language on screen ("A, B and C"). */
export function joinList(items: readonly string[]): string {
  try {
    return new Intl.ListFormat(getCurrentLanguage(), { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/**
 * A phrase as the start of a line: a lowercase first letter is raised ("aplicación de …" → "Aplicación de …"), unless
 * the word is cased inside (iPhone, iOS), which CSS `first-letter:uppercase` would have turned into IPhone and IOS.
 */
export function sentenceStart(text: string): string {
  const [first = '', second = ''] = text;
  if (first === first.toLocaleUpperCase() || (second && second !== second.toLocaleLowerCase())) return text;
  return first.toLocaleUpperCase(getCurrentLanguage()) + text.slice(first.length);
}

/**
 * Which builds collect a source, as a phrase that starts a line: "Google Play app, Amazon app, and Android research
 * build", or "iPhone research build (TestFlight) only".
 */
export function sourceBuilds(
  t: Translator['t'],
  source: Pick<CollectionSourceDescriptor, 'builds' | 'platform'>,
): string {
  const ordered = Object.keys(BUILD_KEYS[source.platform]).filter((build) =>
    (source.builds as readonly string[]).includes(build),
  );
  const names = ordered.map((build) => buildName(t, source.platform, build));
  return sentenceStart(names.length === 1 ? t('collection_sources.build_only', { build: names[0] }) : joinList(names));
}
