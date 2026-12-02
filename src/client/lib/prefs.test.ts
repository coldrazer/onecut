import { afterEach, describe, expect, it, vi } from 'vitest';

const makeStorage = () => {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
};

describe('display prefs & tutorial state', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('validates palettes and persists precision HUD & tutorial flag', async () => {
    vi.stubGlobal('localStorage', makeStorage());
    vi.resetModules();
    const { getDisplayPrefs, setDisplayPrefs, isTutorialDone, markTutorialDone } = await import('./prefs');

    expect(getDisplayPrefs()).toEqual({ palette: 'classic', precisionHud: false });
    expect(setDisplayPrefs({ palette: 'colorblind', precisionHud: true })).toEqual({
      palette: 'colorblind',
      precisionHud: true,
    });
    expect(setDisplayPrefs({ palette: 'bad-value' as never })).toEqual({
      palette: 'colorblind',
      precisionHud: true,
    });

    expect(isTutorialDone()).toBe(false);
    markTutorialDone();
    expect(isTutorialDone()).toBe(true);
  });

  it('falls back safely when localStorage throws', async () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    vi.stubGlobal('localStorage', brokenStorage);
    vi.resetModules();
    const { getDisplayPrefs, setDisplayPrefs, isTutorialDone, markTutorialDone } = await import('./prefs');

    expect(getDisplayPrefs()).toEqual({ palette: 'classic', precisionHud: false });
    expect(setDisplayPrefs({ palette: 'high-contrast', precisionHud: true })).toEqual({
      palette: 'high-contrast',
      precisionHud: true,
    });
    expect(getDisplayPrefs().palette).toBe('high-contrast');

    expect(isTutorialDone()).toBe(false);
    markTutorialDone();
    expect(isTutorialDone()).toBe(true);
  });
});
