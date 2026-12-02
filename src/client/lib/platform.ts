import { context, navigateTo } from '@devvit/web/client';

/** Puzzle number stored on the post when it was created, if any. */
export const postDay = (): number | null => {
  const day = context?.postData?.['day'];
  return typeof day === 'number' && Number.isInteger(day) && day >= 1 ? day : null;
};

/** Rule id stored on the post (it can differ from the default schedule). */
export const postRule = (): string | null => {
  const rule = context?.postData?.['rule'];
  return typeof rule === 'string' ? rule : null;
};

export const openPost = (subredditName: string, postId: string): void => {
  const sub = encodeURIComponent(subredditName);
  const id = encodeURIComponent(postId.replace(/^t3_/, ''));
  navigateTo(`https://www.reddit.com/r/${sub}/comments/${id}/`);
};
