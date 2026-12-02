import { createMemoryRedis } from '../server/core/memoryRedis';

/**
 * The fake "Reddit" the local preview runs against: one subreddit, one
 * logged-in player, in-memory Redis, and a log of what the app asked Reddit
 * to do (posts, comments, flair, toasts). Nothing here ships to Reddit.
 */

export type PreviewEvent = { readonly at: number; readonly kind: string; readonly text: string };

type Listener = () => void;

const listeners = new Set<Listener>();
const emit = (): void => {
  for (const l of listeners) l();
};

export const world = {
  redis: createMemoryRedis(() => Date.now()),
  context: {
    subredditName: 'OneCutPreview',
    subredditId: 't5_preview',
    userId: 't2_you' as string | undefined,
    username: 'you' as string | undefined,
    snoovatar: undefined as string | undefined,
    postId: 't3_preview' as string | undefined,
    postData: { day: 1, rule: 'halve' } as { day: number; rule?: string } | undefined,
    appName: 'onecut-daily',
    appSlug: 'onecut-daily',
    appVersion: 'preview',
    loid: undefined,
    commentId: undefined,
  },
  view: 'post' as 'post' | 'game',
  /** The viewer moderates the preview subreddit. */
  isMod: true,
  /** What `getShareData()` returns: set by "Open as a challenge link". */
  shareData: undefined as string | undefined,
  /** Realtime: channel → listeners, so server `realtime.send` reaches the client shim. */
  channels: new Map<string, Set<(msg: unknown) => void>>(),
  events: [] as PreviewEvent[],
  postsCreated: 0,
  log(kind: string, text: string): void {
    this.events = [{ at: Date.now(), kind, text }, ...this.events].slice(0, 30);
    emit();
  },
  setView(view: 'post' | 'game'): void {
    this.view = view;
    emit();
  },
  setDay(day: number, rule?: string): void {
    this.context.postData = rule ? { day, rule } : { day };
    this.context.postId = `t3_preview${day}`;
    emit();
  },
  setLoggedIn(on: boolean): void {
    this.context.userId = on ? 't2_you' : undefined;
    this.context.username = on ? 'you' : undefined;
    emit();
  },
  subscribe(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
