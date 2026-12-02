import { reportError } from './api';

/** Reports errors that never reach React (async handlers, promises). */
export const installGlobalErrorReporting = (): void => {
  let sent = 0;
  const send = (kind: string, err: unknown): void => {
    if (sent++ >= 5) return; // never flood
    reportError(kind, location.pathname, err);
  };
  window.addEventListener('error', (e) => send('window', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => send('promise', e.reason));
};
