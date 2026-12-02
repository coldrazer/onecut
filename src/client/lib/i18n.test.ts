import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS } from '../../shared/achievements';
import { RULES, RULE_IDS } from '../../shared/rules';
import { DICTS, LOCALES, format, matchLocale, translator } from './i18n';

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

describe('translations', () => {
  const en = DICTS.en;
  it.each(LOCALES)('%s has every key, with the same placeholders', (locale) => {
    const dict = DICTS[locale];
    expect(Object.keys(dict).sort()).toEqual(Object.keys(en).sort());
    for (const [key, text] of Object.entries(en)) {
      const other = Reflect.get(dict, key);
      expect(typeof other, key).toBe('string');
      expect(placeholders(String(other)), `${locale} ${key}`).toEqual(placeholders(text));
      expect(String(other).trim().length, `${locale} ${key}`).toBeGreaterThan(0);
    }
  });

  it.each(LOCALES)('%s names every rule, grade and badge', (locale) => {
    const t = translator(locale);
    for (const id of RULE_IDS) {
      expect(t.ruleTitle(id, RULES[id].title).length).toBeGreaterThan(1);
      expect(t.ruleInstruction(id, RULES[id].instruction).length).toBeGreaterThan(10);
    }
    for (const a of ACHIEVEMENTS) {
      const [name, desc] = t.badge(a.id, [a.title, a.description]);
      expect(name.length).toBeGreaterThan(1);
      expect(desc.length).toBeGreaterThan(5);
    }
    expect(t.grade('flawless').length).toBeGreaterThan(1);
  });

  it('formats numbers, plurals and dates per language', () => {
    expect(translator('de').error(1.5)).toBe('1,50');
    expect(translator('en').error(0.001)).toBe('0.00');
    expect(translator('en').plural('crowd.cuts', 1)).toBe('1 cut');
    expect(translator('fr').plural('crowd.cuts', 1234)).toMatch(/^1\s234 coupes$/);
    expect(translator('en').date(9)).toBe('Tue, Dec 1');
    expect(translator('es').weekday(4)).toBe('jueves');
  });

  it('matches browser languages', () => {
    expect(matchLocale('es-MX')).toBe('es');
    expect(matchLocale('pt-PT')).toBe('pt-BR');
    expect(matchLocale('ja')).toBe('en');
    expect(matchLocale(undefined)).toBe('en');
  });

  it('fills placeholders and leaves unknown ones', () => {
    expect(format('{a} and {b}', { a: 1 })).toBe('1 and {b}');
  });
});
