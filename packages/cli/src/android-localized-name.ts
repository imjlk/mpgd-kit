/**
 * App names that differ by language on Android.
 *
 * `metadata.displayName` stays the one name of the app. A game that shows another name in some
 * languages declares each of them in `metadata.localizedDisplayNames` of its android target, and
 * the native checks then accept exactly those values in the matching `res/values-<locale>` folders.
 */

import { maskGradleStrings, stripGradleComments } from './native-shell-identity.js';
import { isRecord } from './native-shell-store-policy.js';

const localePattern = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?$/u;
const maximumNameLength = 80;

/** Throws unless the text can be written into both native projects unchanged. */
export function assertNativeDisplayNameText(name: string, label = 'Capacitor display name'): void {
  if (name.trim() !== name || name.length === 0 || name.length > maximumNameLength) {
    throw new Error(`${label} must be 1-80 characters without outer whitespace.`);
  }
  if (/\$\(|\$\{/u.test(name)) {
    throw new Error(`${label} cannot contain Xcode build-setting expansions.`);
  }
  if (/[\t\n]/u.test(name)) {
    throw new Error(`${label} cannot contain native whitespace controls.`);
  }
  for (const scalar of name) {
    const point = scalar.codePointAt(0) ?? 0;
    if (!(point >= 0x20 && point <= 0xd7ff)
      && !(point >= 0xe000 && point <= 0xfffd)
      && !(point >= 0x10000 && point <= 0x10ffff)) {
      throw new Error(`${label} contains a character invalid in native XML.`);
    }
  }
}

/** Reads `metadata.localizedDisplayNames` of the android target, keyed by canonical locale. */
export function readLocalizedDisplayNames(metadata: unknown): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const declared = isRecord(metadata) ? metadata.localizedDisplayNames : undefined;
  if (declared === undefined) {
    return names;
  }
  if (!isRecord(declared)) {
    throw new Error('android metadata.localizedDisplayNames must map locales to app names.');
  }
  for (const [key, name] of Object.entries(declared)) {
    const locale = canonicalLocale(key);
    if (locale === undefined) {
      throw new Error(
        `android metadata.localizedDisplayNames has an unsupported locale: ${JSON.stringify(key)}.`,
      );
    }
    if (names.has(locale)) {
      throw new Error(`android metadata.localizedDisplayNames names ${locale} more than once.`);
    }
    if (typeof name !== 'string') {
      throw new Error(`android metadata.localizedDisplayNames.${key} must be a string.`);
    }
    assertNativeDisplayNameText(name, `android metadata.localizedDisplayNames.${key}`);
    // Android reads such a value as a resource or theme reference, not as text.
    if (/^[@?]/u.test(name)) {
      throw new Error(
        `android metadata.localizedDisplayNames.${key} cannot start with "@" or "?".`,
      );
    }
    names.set(locale, name);
  }
  return names;
}

/**
 * The locale of a `values-<qualifiers>` resource folder, or undefined when the folder is not
 * selected by language alone (`values-night`, `values-ja-night`, `values-car`).
 */
export function androidResourceLocale(directory: string): string | undefined {
  const tagged = /^values-b\+([A-Za-z0-9+]+)$/u.exec(directory)?.[1];
  if (tagged !== undefined) {
    return canonicalLocale(tagged.replaceAll('+', '-'));
  }
  const match = /^values-([a-z]{2,3})(?:-r([A-Za-z]{2}))?$/u.exec(directory);
  const language = match?.[1];
  // `car` is Android's vehicle dock qualifier, not the Carib language.
  if (language === undefined || language === 'car') {
    return undefined;
  }
  return canonicalLocale(match?.[2] === undefined ? language : `${language}-${match[2]}`);
}

/** True when an app Gradle file limits the languages it packages, which can drop a name. */
export function hasAndroidLanguageFilter(source: string): boolean {
  return /\b(?:resConfigs?|resourceConfigurations|localeFilters)\b/u.test(
    maskGradleStrings(stripGradleComments(source)),
  );
}

function canonicalLocale(value: string): string | undefined {
  try {
    const locale = Intl.getCanonicalLocales(value)[0];
    return locale !== undefined && localePattern.test(locale) ? locale : undefined;
  } catch {
    return undefined;
  }
}
