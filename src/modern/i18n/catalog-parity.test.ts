import { expect, test } from 'bun:test';

import { buildCatalog } from '../../../scripts/i18n-sync-catalog';
import english from './en/translation.json';
import spanish from './es/translation.json';

// The committed English catalog must be exactly what the generator writes.
const expected = buildCatalog();
const actual: Record<string, Record<string, string>> = english.catalog;
const allGroups = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];

function groupDifferences(group: string): string[] {
  if (!Object.hasOwn(expected, group)) return [`extra catalog.${group}: ${JSON.stringify(actual[group])}`];
  if (!Object.hasOwn(actual, group)) return [`missing catalog.${group}: ${JSON.stringify(expected[group])}`];
  const wanted = expected[group] ?? {};
  const found = actual[group] ?? {};
  const differences: string[] = [];
  for (const key of new Set([...Object.keys(wanted), ...Object.keys(found)])) {
    const path = `catalog.${group}.${key}`;
    if (!Object.hasOwn(found, key)) {
      differences.push(`missing ${path}: expected ${JSON.stringify(wanted[key])}`);
    } else if (!Object.hasOwn(wanted, key)) {
      differences.push(`extra ${path}: actual ${JSON.stringify(found[key])}`);
    } else if (found[key] !== wanted[key]) {
      differences.push(
        `changed ${path}: expected ${JSON.stringify(wanted[key])}; actual ${JSON.stringify(found[key])}`,
      );
    }
  }
  return differences;
}

const SOURCE_DESCRIPTION_GROUPS = ['source_records', 'source_feature', 'source_permission'];
for (const [name, groups] of [
  ['source names', ['source']],
  ['source descriptions', SOURCE_DESCRIPTION_GROUPS],
  [
    'remaining catalog fields',
    allGroups.filter((group) => group !== 'source' && !SOURCE_DESCRIPTION_GROUPS.includes(group)),
  ],
] as const) {
  test(`English catalog matches constants: ${name}`, () => {
    expect(groups.flatMap(groupDifferences)).toEqual([]);
  });
}

// Pilot participants read Spanish. Translators are volunteers, so a key missing from the Spanish
// table falls back to English and is allowed; a Spanish string that exists must keep the English placeholders
// and references, so the participant never sees a raw {{token}} or loses a value.
// The namespace list is written out here, not derived from the pages under test.
const PILOT_SPANISH_NAMESPACES: string[] = [
  'enrollment',
  'participant_access',
  'participant_session',
  'participant_shell',
  'participant_submission',
  'participant_landing',
  'app_usage_survey',
  'participants',
  'change_enrollment',
  'download_modal',
  'qr_modal',
  'participant_info',
  'policy_fields',
  'policy_validation',
  'sources_panel',
  'collection_sources',
  'status',
  'login',
  'common',
];

type Tree = { [key: string]: unknown };
function spanishLeaves(tree: Tree, prefix: string): [string, unknown][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? spanishLeaves(value as Tree, `${prefix}.${key}`)
      : [[`${prefix}.${key}`, value] as [string, unknown]],
  );
}
function at(tree: Tree, path: string): unknown {
  return path.split('.').reduce<unknown>((node, key) => (node as Tree | undefined)?.[key], tree);
}
const PLACEHOLDER = /\{\{\s*[^}]+?\s*\}\}|\$t\([^)]+\)/g;
const placeholders = (value: unknown) =>
  (typeof value === 'string' ? (value.match(PLACEHOLDER) ?? []) : []).map((p) => p.replace(/\s+/g, '')).sort();

function spanishProblems(path: string, englishValue: unknown): string[] {
  const value = at(spanish, path);
  if (value === undefined) return [];
  if (Array.isArray(englishValue))
    return Array.isArray(value) && value.length === englishValue.length ? [] : [`array ${path}`];
  if (typeof value !== typeof englishValue) return [`type ${path}`];
  return placeholders(value).join() === placeholders(englishValue).join() ? [] : [`placeholders ${path}`];
}

test.each(PILOT_SPANISH_NAMESPACES)('Spanish strings of %s keep the English placeholders', (namespace) => {
  const englishTree = (english as Tree)[namespace] as Tree;
  expect(englishTree).toBeDefined();
  expect(
    spanishLeaves(englishTree, namespace).flatMap(([path, englishValue]) => spanishProblems(path, englishValue)),
  ).toEqual([]);
});

test('English data source names use title case', () => {
  for (const label of Object.values(english.catalog.source)) {
    for (const word of label.split(/[ -]/)) {
      if (!['a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with'].includes(word)) {
        expect(word).toMatch(/^[A-Z]/);
      }
    }
  }
});

test('Shared Device Use prompt instructions give only the two immediate answers in both languages', () => {
  for (const { app_usage_survey, catalog, wizard } of [english, spanish]) {
    const answers = app_usage_survey.user_options;
    for (const description of [
      catalog.source_records.android_user_identification,
      catalog.source_records.ios_user_identification,
      wizard.instructions_body,
    ]) {
      expect(description).toContain(answers.study_participant);
      expect(description).toContain(answers.someone_else);
      expect(description).not.toContain(answers.study_participant_with_someone_else);
      expect(description).not.toContain(answers.dont_know);
    }
  }
});
