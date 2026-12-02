/**
 * Stand-in for `@devvit/web/server` in the local preview build (see
 * vite.preview.config.ts). The real server routes run unchanged in the
 * browser against this.
 */
import { world } from './world';

export const context = world.context;
export const redis = world.redis;

export const settings = {
  get: async <T>(_name: string): Promise<T | undefined> => undefined,
};

let nextId = 1;

export const reddit = {
  getCurrentUsername: async (): Promise<string | undefined> => world.context.username,
  getCurrentUser: async () =>
    world.context.username
      ? { username: world.context.username, getModPermissionsForSubreddit: async (_sub: string) => (world.isMod ? ['all'] : []) }
      : undefined,
  getUserById: async (_id: string) => ({ createdAt: new Date(Date.now() - 400 * 86_400_000), linkKarma: 500, commentKarma: 500 }),
  getPostById: async (id: string) => ({
    id,
    setPostData: async (data: Record<string, unknown>) => {
      world.log('post-data', `${id} → ${JSON.stringify(data)}`);
    },
  }),
  submitCustomPost: async (
    opts: { title: string; postData?: Record<string, unknown> } & Record<string, unknown>
  ): Promise<{ id: string }> => {
    const day = typeof opts.postData?.day === 'number' ? opts.postData.day : nextId;
    world.postsCreated++;
    world.log('post', `New post: “${opts.title}”`);
    return { id: `t3_preview${day}` };
  },
  submitPost: async (opts: { title: string; text?: string } & Record<string, unknown>): Promise<{ id: string }> => {
    world.log('text-post', `${opts.title}\n\n${opts.text ?? ''}`);
    return { id: `t3_text${nextId++}` };
  },
  submitComment: async (opts: { id: string; text: string; runAs?: string }): Promise<{ id: string }> => {
    world.log(opts.runAs === 'USER' ? 'comment' : 'app-comment', opts.text);
    return { id: `t1_preview${nextId++}` };
  },
  setUserFlair: async (opts: { username: string; text?: string } & Record<string, unknown>): Promise<void> => {
    world.log('flair', `Flair for ${opts.username}: ${opts.text ?? ''}`);
  },
  removeUserFlair: async (_sub: string, username: string): Promise<void> => {
    world.log('flair', `Flair removed for ${username}`);
  },
  modMail: {
    createModNotification: async (opts: { subject: string; bodyMarkdown: string } & Record<string, unknown>): Promise<string> => {
      world.log('modmail', `${opts.subject}\n${opts.bodyMarkdown}`);
      return 'conv_preview';
    },
  },
};

export const notifications = {
  optInCurrentUser: async () => {
    world.log('notify', 'Opted in to reminders');
    return { success: true };
  },
  optOutCurrentUser: async () => {
    world.log('notify', 'Opted out of reminders');
    return { success: true };
  },
  enqueue: async (opts: { title: string; recipients: readonly unknown[] } & Record<string, unknown>) => {
    world.log('notify', `Reminder “${opts.title}” to ${opts.recipients.length}`);
    return { successCount: opts.recipients.length, failureCount: 0, errors: [] };
  },
};

export const realtime = {
  send: async (channel: string, msg: unknown): Promise<void> => {
    // Deliver asynchronously, like the real socket.
    setTimeout(() => world.channels.get(channel)?.forEach((l) => l(msg)), 300);
  },
};

export const createServer = (): never => {
  throw new Error('Not available in the preview');
};
export const getServerPort = (): number => 0;
