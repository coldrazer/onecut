import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { detectLocale, savedLocale, saveLocale, translator, type Locale } from './i18n';
import { I18nContext, type I18n } from './i18nContext';

export const I18nProvider = ({ children, initial }: { children: ReactNode; initial?: Locale }) => {
  const [choice, setChoice] = useState<Locale | null>(() => initial ?? savedLocale());
  const [locale, setLocaleState] = useState<Locale>(() => initial ?? detectLocale());
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const value = useMemo<I18n>(
    () => ({
      ...translator(locale),
      choice,
      setLocale: (l) => {
        saveLocale(l);
        setChoice(l);
        setLocaleState(l ?? detectLocale());
      },
    }),
    [choice, locale]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};
