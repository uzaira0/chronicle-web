import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// English titles, headings, tabs, labels, tags and buttons are in Title Case; sentences and every other language
// stay sentence case. A label here is a short string with no sentence punctuation in a namespace that is not
// instrument wording (the diary and survey questions) or a description.

const MINOR = new Set([
  'a',
  'an',
  'the',
  'and',
  'or',
  'nor',
  'but',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'by',
  'with',
  'from',
  'per',
  'vs',
  'via',
  'as',
  'into',
  'than',
]);
const PARTICLE_VERBS = new Set([
  'sign',
  'log',
  'turn',
  'turned',
  'opt',
  'check',
  'plug',
  'set',
  'back',
  'look',
  'follow',
]);
const UNITS = new Set(['sec', 'min', 'ms', 's', 'h', 'hz']);
const MAX_WORDS = 7;
const PLACEHOLDER = /\{\{[^}]+\}\}/g;
const SENTENCE_END = /[.!?:;…]\s*$|\.\.\.$/;

const SKIP_NAMESPACES = new Set([
  'intro_text_ctx',
  'day_of_week_ctx',
  'day_start_time_ctx',
  'day_end_time_ctx',
  'primary_activities',
  'app_usage_survey',
  'language_names',
  'policy_validation',
]);
const SKIP_KEY_SUFFIXES = [
  '_description',
  '_hint',
  '_body',
  '_message',
  '_text',
  '_help',
  '_note',
  '_placeholder',
  'placeholder',
  '_detail',
  '_details',
  '_explanation',
  '_summary_sentence',
];
const COUNT_PHRASE = /(\{\{(?!platform\}\}|label\}\})[^}]+\}\}|(^|[\s(])\d+)[)+]?\s+[a-z]/;
// Values shown in a table cell or a source row, not names.
const VALUE_KEYS = new Set([
  'sources_panel.keep_running_on',
  'sources_panel.keep_running_off',
  'sensors_card.on_change',
  'sensors_card.not_configured',
  'collection_sources.no_export',
  'collection_sources.permission_none',
]);
const MESSAGE_KEYS = /invalid|preview_|_required$|^response_required$|mismatch|unsupported/;

function isLabel(text: string): boolean {
  const stripped = text.replace(PLACEHOLDER, 'X').trim();
  if (!stripped || !/[a-z]/.test(stripped)) return false;
  if (SENTENCE_END.test(stripped) || /[.!?;]\s+\S/.test(stripped)) return false;
  return stripped.split(/\s+/).length <= MAX_WORDS;
}

function capWord(word: string): string {
  if (/[A-Z]/.test(word.slice(1)) || /^[^A-Za-z]*\d/.test(word)) return word;
  if (word.includes('://') || word.includes('@') || word.startsWith('/')) return word;
  return word.replace(/^([^A-Za-z]*)([a-z])/, (_m, lead: string, letter: string) => lead + letter.toUpperCase());
}

function titleCase(text: string): string {
  const parts = text.split(/(\s+)/);
  const words = parts.flatMap((part, index) => (part && !/^\s+$/.test(part) ? [index] : []));
  return parts
    .map((part, index) => {
      const n = words.indexOf(index);
      if (n < 0 || part.includes('{{')) return part;
      const first = n === 0;
      const last = n === words.length - 1;
      const before = parts[words[n - 1] ?? -1] ?? '';
      const previous = before.toLowerCase().replace(/[^a-z]/g, '');
      const segments = part.split('-');
      return segments
        .map((segment, k) => {
          const bare = segment.toLowerCase().replace(/[^a-z]/g, '');
          if (UNITS.has(bare) && (segment.startsWith('(') || before.includes('{{'))) return segment;
          const particle = ['in', 'on', 'out'].includes(bare) && PARTICLE_VERBS.has(previous);
          if (
            MINOR.has(bare) &&
            !first &&
            !last &&
            !segment.startsWith('(') &&
            k === 0 &&
            segments.length === 1 &&
            !particle
          ) {
            return segment;
          }
          return capWord(segment);
        })
        .join('-');
    })
    .join('');
}

function skippedPath(path: string[]): boolean {
  // Root strings and list items are the diary and survey instruments' own wording.
  if (path.length === 1 || SKIP_NAMESPACES.has(path[0] ?? '') || path.some((key) => /^\d+$/.test(key))) return true;
  if (path[0] === 'catalog' && (path[1] === 'source_feature' || path[1] === 'source_permission')) return true;
  // Build names are joined into a phrase that starts a line (catalog.ts sourceBuilds).
  return path[0] === 'collection_sources' && (path.at(-1) ?? '').startsWith('build_');
}

function skipped(path: string[], text: string): boolean {
  if (skippedPath(path)) return true;
  // A value followed by its noun reads as a phrase ("3 uploads", "(1 enrollment)", "2 bursts · threshold 5").
  if (COUNT_PHRASE.test(text) || text.startsWith('{{message}}') || VALUE_KEYS.has(path.join('.'))) return true;
  const key = path.at(-1) ?? '';
  if (MESSAGE_KEYS.test(key) || SKIP_KEY_SUFFIXES.some((suffix) => key.endsWith(suffix))) return true;
  if (text.includes('$t(')) return true;
  // A fragment of a longer line starts with a lowercase word (iOS and iPhone are names, not fragments).
  const word = /[A-Za-z][A-Za-z'’-]*/.exec(text.replace(PLACEHOLDER, ''))?.[0];
  return word !== undefined && word === word.toLowerCase() && !text.startsWith('{{');
}

function sentenceCaseLabels(node: unknown, path: string[] = []): string[] {
  if (typeof node === 'string') {
    return isLabel(node) && !skipped(path, node) && titleCase(node) !== node ? [`${path.join('.')}: ${node}`] : [];
  }
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([key, value]) => sentenceCaseLabels(value, [...path, key]));
  }
  return [];
}

describe('English Title Case', () => {
  test('the rule flags sentence-case labels and leaves sentences alone', () => {
    expect(titleCase('Create study')).toBe('Create Study');
    expect(titleCase('Download data ({{count}})')).toBe('Download Data ({{count}})');
    expect(titleCase('Sign in to the dashboard')).toBe('Sign In to the Dashboard');
    expect(titleCase('Collapse row for {{id}}')).toBe('Collapse Row for {{id}}');
    expect(titleCase('Every {{seconds}} s')).toBe('Every {{seconds}} s');
    expect(sentenceCaseLabels({ study_details: { ios_sources_on: 'iOS sources on' } })).toEqual([
      'study_details.ios_sources_on: iOS sources on',
    ]);
    expect(isLabel('Your study has been saved.')).toBe(false);
    expect(sentenceCaseLabels({ study_form: { create: 'Create study' } })).toEqual(['study_form.create: Create study']);
  });

  test('every English label in the translation table is Title Case', () => {
    const table = JSON.parse(readFileSync(new URL('./en/translation.json', import.meta.url), 'utf8')) as unknown;
    expect(sentenceCaseLabels(table)).toEqual([]);
  });
});
