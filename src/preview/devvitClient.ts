/**
 * Stand-in for `@devvit/web/client` in the local preview build: the effects
 * Reddit would show (toasts, share sheet, login prompt, navigation) are
 * shown by the preview page instead.
 */
import { world } from './world';

export const context = world.context;

const toast = (text: string): void => {
  const el = document.createElement('div');
  el.className = 'preview-toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2600);
};

export const showToast = (t: string | { text: string; appearance?: string }): void => {
  toast(typeof t === 'string' ? t : t.text);
};

export const requestExpandedMode = (_event: MouseEvent, entry: string): void => {
  if (entry === 'game') world.setView('game');
};

export const exitExpandedMode = (): void => {
  world.setView('post');
};

export const getWebViewMode = (): 'inline' | 'expanded' => (world.view === 'game' ? 'expanded' : 'inline');

export const navigateTo = (url: string | { url: string }): void => {
  toast(`Would open ${typeof url === 'string' ? url : url.url}`);
};

export const showLoginPrompt = (): void => {
  toast('Reddit would ask you to log in here');
};

export const canRunAsUser = async (_event?: Event): Promise<boolean> => true;

export const showShareSheet = async (opts: { text?: string; title?: string; data?: string }): Promise<void> => {
  world.log('share-sheet', `${opts.text ?? ''}${opts.data ? `\n(link data: ${opts.data})` : ''}`);
  toast('Reddit would open the share sheet');
};

export const getShareData = (): string | undefined => world.shareData;

export const connectRealtime = <Msg>(opts: { channel: string; onMessage: (msg: Msg) => void }): { disconnect: () => Promise<void> } => {
  const set = world.channels.get(opts.channel) ?? new Set();
  const listener = (msg: unknown): void => opts.onMessage(msg as Msg);
  set.add(listener);
  world.channels.set(opts.channel, set);
  return {
    disconnect: async () => {
      set.delete(listener);
    },
  };
};

export const disconnectRealtime = (channel: string): void => {
  world.channels.delete(channel);
};
