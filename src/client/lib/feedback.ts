/**
 * Small sounds and haptics, made with WebAudio so there are no audio files.
 * Off when the player mutes them (remembered on this device) and quiet until
 * the first tap, since browsers block audio before a user gesture.
 */
const STORAGE_KEY = 'onecut.muted';

let muted = ((): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
})();

let audio: AudioContext | null = null;

const context = (): AudioContext | null => {
  if (muted || typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audio ??= new Ctor();
    if (audio.state === 'suspended') {
      void audio.resume().catch(() => undefined);
      return null;
    }
    return audio.state === 'running' ? audio : null;
  } catch {
    return null;
  }
};

export const isMuted = (): boolean => muted;

export const setMuted = (value: boolean): void => {
  muted = value;
  if (value && audio && audio.state === 'running') {
    void audio.suspend().catch(() => undefined);
  }
  try {
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
  } catch {
    // Storage blocked: lasts for this visit.
  }
};

const vibrate = (pattern: number | number[]): void => {
  if (muted) return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Not supported.
  }
};

/** A short noise burst through a band-pass filter: paper being snipped. */
const snipNoise = (ctx: AudioContext, at: number, gain: number): void => {
  const length = Math.floor(ctx.sampleRate * 0.05);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 3800;
  filter.Q.value = 0.9;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ctx.destination);
  src.start(at);
};

const tone = (ctx: AudioContext, freq: number, at: number, dur: number, gain = 0.08): void => {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
};

export const feedback = {
  /** A handle grabbed or a nudge: a tiny tick. */
  tick: (): void => {
    vibrate(4);
    const ctx = context();
    if (ctx) tone(ctx, 1400, ctx.currentTime, 0.03, 0.025);
  },
  /** The scissors: a few snips over the animation. */
  snip: (): void => {
    vibrate([12, 60, 12, 60, 12]);
    const ctx = context();
    if (!ctx) return;
    for (let i = 0; i < 4; i++) snipNoise(ctx, ctx.currentTime + i * 0.16, 0.35);
  },
  /** The result: a rising chime for good cuts, one soft note otherwise. */
  result: (stars: number): void => {
    vibrate(stars >= 4 ? [20, 40, 30] : 15);
    const ctx = context();
    if (!ctx) return;
    const notes = stars >= 4 ? [659, 784, 988, 1319] : stars >= 2 ? [523, 659] : [392];
    notes.forEach((f, i) => tone(ctx, f, ctx.currentTime + i * 0.09, 0.35));
  },
  badge: (): void => {
    vibrate([10, 30, 10]);
    const ctx = context();
    if (!ctx) return;
    [880, 1175].forEach((f, i) => tone(ctx, f, ctx.currentTime + i * 0.08, 0.25, 0.06));
  },
};
