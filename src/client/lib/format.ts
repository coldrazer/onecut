import { useEffect, useState } from 'react';
import { msUntilNextDay } from '../../shared/day';

const NUMBER = new Intl.NumberFormat('en-US');

export const count = (n: number): string => NUMBER.format(n);

export const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`;

/** "7h 12m", "12m", "45s" */
export const duration = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${total % 60}s`;
};

/** Re-renders every `intervalMs` and returns the current time. */
export const useNow = (intervalMs: number): number => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
};

export const useCountdown = (): string => {
  const now = useNow(15_000);
  return duration(msUntilNextDay(now));
};

export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Counts up to `target` over `ms` (instantly when motion is reduced). */
export const useCountUp = (target: number, ms: number, run: boolean): number => {
  const instant = !run || prefersReducedMotion();
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (instant) return;
    let frame = 0;
    const start = performance.now();
    const tick = (t: number): void => {
      const p = Math.min(1, (t - start) / ms);
      setValue(target * (1 - (1 - p) ** 3));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms, instant]);
  return instant ? target : value;
};
