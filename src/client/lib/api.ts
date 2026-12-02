import type {
  ApiError,
  ArchiveResponse,
  BoardsResponse,
  ChallengeCreated,
  ChallengeInfo,
  CutResponse,
  DayResponse,
  DeleteResponse,
  ErrorCode,
  ModOverviewResponse,
  ModPreviewResponse,
  ModRecoverResponse,
  OkResponse,
  PendingShapesResponse,
  PracticeResponse,
  PrefsResponse,
  ShapeSubmitResponse,
  ShapeVoteResponse,
  ShareResponse,
  StateResponse,
  StatsResponse,
} from '../../shared/api';
import type { AchievementId } from '../../shared/achievements';
import type { GameConfig } from '../../shared/config';
import type { CutLine, Point } from '../../shared/geometry';

export type FailureCode = ErrorCode | 'NETWORK';

export class ApiFailure extends Error {
  readonly code: FailureCode;
  readonly status: number;
  constructor(code: FailureCode, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

const isApiError = (v: unknown): v is ApiError =>
  isObject(v) && v.type === 'error' && typeof v.code === 'string' && typeof v.message === 'string';

/** Responses are tagged with `type`; checking the tag is enough to trust the shape from our own server. */
const tagged =
  <T>(type: string) =>
  (v: unknown): v is T =>
    isObject(v) && v.type === type;

const isState = (v: unknown): v is StateResponse => isObject(v) && v.type === 'state' && typeof v.day === 'number';
const isCut = (v: unknown): v is CutResponse => isObject(v) && v.type === 'cut' && isState(v.state);

const request = async <T>(path: string, guard: (v: unknown) => v is T, init?: RequestInit): Promise<T> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  let res: Response;
  try {
    res = await fetch(path, { ...init, signal: controller.signal });
  } catch {
    throw new ApiFailure('NETWORK', 'Couldn’t reach Reddit. Check your connection and try again.', 0);
  } finally {
    clearTimeout(timer);
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    if (isApiError(body)) throw new ApiFailure(body.code, body.message, res.status);
    throw new ApiFailure('SERVER', 'Something went wrong. Try again in a moment.', res.status);
  }
  if (!guard(body)) throw new ApiFailure('SERVER', 'Got an unexpected reply from the server.', res.status);
  return body;
};

const postJson = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const round = (lines: readonly CutLine[]): number[][] => lines.map((l) => l.map((v) => Math.round(v * 1e5) / 1e5));

export const api = {
  state: (): Promise<StateResponse> => request('/api/state', isState),
  cut: (lines: readonly CutLine[]): Promise<CutResponse> => request('/api/cut', isCut, postJson({ lines: round(lines) })),
  share: (): Promise<ShareResponse> => request('/api/share', tagged<ShareResponse>('share'), postJson({})),
  createChallenge: (): Promise<ChallengeCreated> =>
    request('/api/challenge', tagged<ChallengeCreated>('challenge'), postJson({})),
  challenge: (id: string): Promise<ChallengeInfo> =>
    request(`/api/challenge/${encodeURIComponent(id)}`, tagged<ChallengeInfo>('challenge-info')),
  stats: (): Promise<StatsResponse> => request('/api/stats', tagged<StatsResponse>('stats')),
  prefs: (p: { hidden?: boolean; badge?: AchievementId | null }): Promise<PrefsResponse> =>
    request('/api/prefs', tagged<PrefsResponse>('prefs'), postJson(p)),
  reminders: (on: boolean): Promise<PrefsResponse> =>
    request('/api/reminders', tagged<PrefsResponse>('prefs'), postJson({ on })),
  deleteMe: (): Promise<DeleteResponse> => request('/api/delete-me', tagged<DeleteResponse>('deleted'), postJson({})),
  boards: (): Promise<BoardsResponse> => request('/api/boards', tagged<BoardsResponse>('boards')),
  archive: (): Promise<ArchiveResponse> => request('/api/archive', tagged<ArchiveResponse>('archive')),
  day: (day: number): Promise<DayResponse> => request(`/api/day/${day}`, tagged<DayResponse>('day')),
  practice: (day: number, lines: readonly CutLine[]): Promise<PracticeResponse> =>
    request('/api/practice', tagged<PracticeResponse>('practice'), postJson({ day, lines: round(lines) })),
  submitShape: (points: readonly Point[], name: string): Promise<ShapeSubmitResponse> =>
    request('/api/shapes', tagged<ShapeSubmitResponse>('shape'), postJson({ points, name })),
  pendingShapes: (): Promise<PendingShapesResponse> => request('/api/shapes/pending', tagged<PendingShapesResponse>('pending-shapes')),
  voteShape: (id: string): Promise<ShapeVoteResponse> =>
    request(`/api/shapes/${encodeURIComponent(id)}/vote`, tagged<ShapeVoteResponse>('shape-vote'), postJson({})),
  mod: {
    overview: (fresh = false): Promise<ModOverviewResponse> =>
      request(`/api/mod/overview${fresh ? '?fresh=1' : ''}`, tagged<ModOverviewResponse>('mod-overview')),
    saveConfig: (config: GameConfig): Promise<{ type: 'config'; config: GameConfig }> =>
      request('/api/mod/config', tagged<{ type: 'config'; config: GameConfig }>('config'), postJson({ config })),
    review: (id: string, action: 'approve' | 'reject'): Promise<OkResponse> =>
      request('/api/mod/shapes', tagged<OkResponse>('ok'), postJson({ id, action })),
    swap: (day: number, choice: 'next' | 'reset'): Promise<ModPreviewResponse> =>
      request('/api/mod/swap', tagged<ModPreviewResponse>('mod-preview'), postJson({ day, choice })),
    preview: (day: number): Promise<ModPreviewResponse> =>
      request(`/api/mod/preview/${day}`, tagged<ModPreviewResponse>('mod-preview')),
    flag: (userId: string, action: 'clear' | 'confirm'): Promise<OkResponse> =>
      request('/api/mod/flags', tagged<OkResponse>('ok'), postJson({ userId, action })),
    recover: (action: 'post-today' | 'finalize-yesterday' | 'sweep-flair'): Promise<ModRecoverResponse> =>
      request('/api/mod/recover', tagged<ModRecoverResponse>('mod-recover'), postJson({ action })),
  },
};

export const toFailure = (err: unknown): ApiFailure =>
  err instanceof ApiFailure ? err : new ApiFailure('SERVER', 'Something went wrong. Try again in a moment.', 0);

/** Sends a client error to the moderators' dashboard. Never throws. */
export const reportError = (kind: string, where: string, err: unknown): void => {
  const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  try {
    void fetch('/api/telemetry', postJson({ kind: kind.slice(0, 40), where: where.slice(0, 120), message: message.slice(0, 1000) })).catch(
      () => undefined
    );
  } catch {
    // Reporting must never break the game.
  }
};
