import { createContext, useContext } from 'react';
import { translator, type Locale, type Translator } from './i18n';

export type I18n = Translator & {
  readonly choice: Locale | null;
  readonly setLocale: (l: Locale | null) => void;
};

export const I18nContext = createContext<I18n | null>(null);

const fallback: I18n = { ...translator('en'), choice: null, setLocale: () => undefined };

export const useI18n = (): I18n => useContext(I18nContext) ?? fallback;
