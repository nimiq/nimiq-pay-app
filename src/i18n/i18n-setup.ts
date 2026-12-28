import type { PluralizationRule } from 'vue-i18n'
import { storeToRefs } from 'pinia'
import { createI18n } from 'vue-i18n'
import { useApp } from '@/stores/app'

const DEFAULT_LANGUAGE = 'en'
export const SUPPORTED_LANGUAGES = [DEFAULT_LANGUAGE, 'de', 'es', 'fr', 'pt'] as const
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number]
export const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  en: 'English',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  pt: 'Português',
}

const loadedLanguages: SupportedLanguage[] = []

// Custom default pluralization rule that supports fractional numbers.
// Apply the same rule to all locales for now. If necessary, in the future we could use a rule based on
// https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules.
// Also see https://www.unicode.org/cldr/charts/43/supplemental/language_plural_rules.html for more elaborate rules for
// different languages.
const defaultPluralizationRule: PluralizationRule = (count: number, choicesLength: number) => {
  count = Math.abs(count)
  switch (choicesLength) {
    case 1:
      return 0
    case 2:
      return count === 1 ? 0 : 1
    case 3:
      return [0, 1].includes(count) ? count : 2
    default:
      return Math.min(choicesLength, Math.round(count))
  }
}
const pluralizationRules = new Proxy({}, {
  get(_target, _locale) {
    return defaultPluralizationRule
  },
})

export const i18nRegistration = createI18n({
  locale: DEFAULT_LANGUAGE,
  fallbackLocale: DEFAULT_LANGUAGE,
  silentTranslationWarn: true,
  pluralizationRules,
})
export const i18n = i18nRegistration.global

// webpack-i18n-tools has no msgctxt, so labels that need their own translation carry a " (context)" tag in the msgid.
export function withoutContext(text: string) {
  return text.replace(/ \([^)]*\)$/, '')
}

if (import.meta.env.PROD)
  // trick to not show numbers instead of string before language is loaded
  i18n.missing = (locale: string, key: string) => /^\d+$/.test(key) ? '' : key

export async function setLanguage(lang: string): Promise<SupportedLanguage> {
  const supportedLang = isSupportedLanguage(lang) ? lang : DEFAULT_LANGUAGE

  if (!loadedLanguages.includes(supportedLang)) {
    // For dynamic filename `${supportedLang}.po` specify our folder to please @rollup/plugin-dynamic-import-vars.
    const messages = await import(`../i18n/${supportedLang}.po`).then(module => module.default)
    i18n.setLocaleMessage(supportedLang, messages)
    loadedLanguages.push(supportedLang)
  }

  const { language: storedLanguage } = storeToRefs(useApp())
  storedLanguage.value = supportedLang
  i18n.locale = supportedLang
  document.documentElement.setAttribute('lang', supportedLang)
  return supportedLang
}

export function guessUserLanguage(): SupportedLanguage {
  const userLang = window.navigator.language.split('-')[0]
  return isSupportedLanguage(userLang) ? userLang : DEFAULT_LANGUAGE
}

function isSupportedLanguage(lang: string): lang is SupportedLanguage {
  return SUPPORTED_LANGUAGES.includes(lang as any)
}

function onTabFocus() {
  const { language: storedLanguage } = storeToRefs(useApp())
  if (i18n.locale !== storedLanguage.value)
    setLanguage(storedLanguage.value)
}

window.addEventListener('focus', onTabFocus)
