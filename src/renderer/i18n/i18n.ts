import { en, type MessageKey } from './en.ts';
import { ar } from './ar.ts';
import type { Language } from '../../shared/types.ts';
import { localizeDigits, type Digits } from '../../shared/money.ts';

export type { MessageKey };

const DICTS: Record<Language, Record<MessageKey, string>> = { en, ar };

export function translate(
  language: Language,
  key: MessageKey,
  vars: Record<string, string | number> = {},
  digits: Digits = 'western',
): string {
  const template = DICTS[language][key] ?? en[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in vars ? localizeDigits(String(vars[name]), digits) : `{${name}}`,
  );
}

export function hasKey(key: string): key is MessageKey {
  return key in en;
}

export function applyDocumentLanguage(language: Language): void {
  document.documentElement.lang = language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
}
