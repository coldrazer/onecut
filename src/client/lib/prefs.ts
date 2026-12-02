import { useSyncExternalStore } from 'react';

export type BoardPalette = 'classic' | 'high-contrast' | 'colorblind';

export type DisplayPrefs = {
  readonly palette: BoardPalette;
  readonly precisionHud: boolean;
};

const STORAGE_KEY = 'onecut.prefs.v1';
const TUTORIAL_KEY = 'onecut.tutorial.v1';

const DEFAULT_PREFS: DisplayPrefs = {
  palette: 'classic',
  precisionHud: false,
};

const isPalette = (v: unknown): v is BoardPalette =>
  v === 'classic' || v === 'high-contrast' || v === 'colorblind';

const readStored = (): DisplayPrefs => {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_PREFS;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_PREFS;
    const palette = Reflect.get(parsed, 'palette');
    const precisionHud = Reflect.get(parsed, 'precisionHud');
    return {
      palette: isPalette(palette) ? palette : DEFAULT_PREFS.palette,
      precisionHud: typeof precisionHud === 'boolean' ? precisionHud : DEFAULT_PREFS.precisionHud,
    };
  } catch {
    return DEFAULT_PREFS;
  }
};

const readTutorialStored = (): boolean => {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TUTORIAL_KEY) === '1';
  } catch {
    return false;
  }
};

export const syncDomPalette = (palette: BoardPalette): void => {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.palette = palette;
};

let current: DisplayPrefs = readStored();
let tutorialDone = readTutorialStored();
syncDomPalette(current.palette);

const prefListeners = new Set<() => void>();
const tutorialListeners = new Set<() => void>();

let storageRefs = 0;
const onStorage = (e: StorageEvent): void => {
  if (e.key === STORAGE_KEY || e.key === null) {
    current = readStored();
    syncDomPalette(current.palette);
    prefListeners.forEach((fn) => fn());
  }
  if (e.key === TUTORIAL_KEY || e.key === null) {
    tutorialDone = readTutorialStored();
    tutorialListeners.forEach((fn) => fn());
  }
};

const acquireStorage = (): (() => void) => {
  if (typeof window !== 'undefined' && storageRefs === 0) {
    window.addEventListener('storage', onStorage);
  }
  storageRefs += 1;
  return () => {
    storageRefs = Math.max(0, storageRefs - 1);
    if (typeof window !== 'undefined' && storageRefs === 0) {
      window.removeEventListener('storage', onStorage);
    }
  };
};

export const getDisplayPrefs = (): DisplayPrefs => current;

export const setDisplayPrefs = (patch: Partial<DisplayPrefs>): DisplayPrefs => {
  current = {
    palette: patch.palette !== undefined && isPalette(patch.palette) ? patch.palette : current.palette,
    precisionHud: typeof patch.precisionHud === 'boolean' ? patch.precisionHud : current.precisionHud,
  };
  syncDomPalette(current.palette);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable (private mode / sandbox): keep in memory for this visit.
  }
  prefListeners.forEach((fn) => fn());
  return current;
};

const getServerPrefs = (): DisplayPrefs => DEFAULT_PREFS;

const subscribePrefs = (fn: () => void): (() => void) => {
  prefListeners.add(fn);
  const release = acquireStorage();
  return () => {
    prefListeners.delete(fn);
    release();
  };
};

export const useDisplayPrefs = (): readonly [DisplayPrefs, (patch: Partial<DisplayPrefs>) => DisplayPrefs] => [
  useSyncExternalStore(subscribePrefs, getDisplayPrefs, getServerPrefs),
  setDisplayPrefs,
];

export const isTutorialDone = (): boolean => tutorialDone;

export const markTutorialDone = (): void => {
  tutorialDone = true;
  try {
    localStorage.setItem(TUTORIAL_KEY, '1');
  } catch {
    // Storage unavailable: keep in memory for this visit.
  }
  tutorialListeners.forEach((fn) => fn());
};

const getServerTutorial = (): boolean => false;

const subscribeTutorial = (fn: () => void): (() => void) => {
  tutorialListeners.add(fn);
  const release = acquireStorage();
  return () => {
    tutorialListeners.delete(fn);
    release();
  };
};

export const useTutorialDone = (): boolean => useSyncExternalStore(subscribeTutorial, isTutorialDone, getServerTutorial);
