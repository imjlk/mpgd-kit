import assert from 'node:assert/strict';

import {
  androidResourceLocale,
  hasAndroidLanguageFilter,
  readLocalizedDisplayNames,
} from '../src/android-localized-name.js';

// A folder counts only when language alone selects it.
for (const [folder, locale] of [
  ['values-ja', 'ja'],
  ['values-pt-rBR', 'pt-BR'],
  ['values-b+pt+BR', 'pt-BR'],
  ['values-b+es+419', 'es-419'],
  ['values-b+zh+Hant+TW', 'zh-Hant-TW'],
  // The codes Android kept from old Java name the same languages.
  ['values-in', 'id'],
  ['values-iw', 'he'],
  ['values', undefined],
  ['values-night', undefined],
  ['values-car', undefined],
  ['values-ja-night', undefined],
  ['values-mcc440-ja', undefined],
  ['values-v31', undefined],
  ['values-b+', undefined],
] as const) {
  assert.equal(androidResourceLocale(folder), locale, folder);
}

assert.equal(readLocalizedDisplayNames(undefined).size, 0);
assert.equal(readLocalizedDisplayNames({ displayName: 'Puzzle Game' }).size, 0);
assert.deepEqual(
  [...readLocalizedDisplayNames({ localizedDisplayNames: { ja: 'パズル', 'pt-br': 'Jogo' } })],
  [
    ['ja', 'パズル'],
    ['pt-BR', 'Jogo'],
  ],
);
for (const [names, message] of [
  [['ja'], /must map locales to app names/u],
  [{ 'ja-x-private': 'パズル' }, /unsupported locale: "ja-x-private"/u],
  [{ japanese_name: 'パズル' }, /unsupported locale/u],
  [{ iw: 'A', he: 'B' }, /names he more than once/u],
  [{ ja: 1 }, /localizedDisplayNames\.ja must be a string/u],
  [{ ja: '' }, /localizedDisplayNames\.ja must be 1-80 characters/u],
  [{ ja: '@string/other' }, /cannot start with "@" or "\?"/u],
  [{ ja: '?attr/other' }, /cannot start with/u],
  [{ ja: ' パズル' }, /without outer whitespace/u],
  [{ ja: 'パ\u0000ズル' }, /invalid in native XML/u],
] as const) {
  assert.throws(() => readLocalizedDisplayNames({ localizedDisplayNames: names }), message);
}

for (const filter of [
  "resConfigs 'en', 'ko'",
  'resourceConfigurations += ["en"]',
  'androidResources { localeFilters += listOf("en") }',
]) {
  assert.equal(hasAndroidLanguageFilter(`android { ${filter} }`), true, filter);
}
assert.equal(hasAndroidLanguageFilter('// resConfigs "en"\nprintln("localeFilters")'), false);

console.info('Android localized app name tests passed.');
