/**
 * End-to-end smoke test against the local preview build (the real client and
 * server code, with Reddit simulated). Plays today's puzzle with the keyboard,
 * opens every tab, and fails on any page error.
 *
 *   npm run preview:build && npm run e2e
 *
 * Uses the Chrome already on the machine (CHROME_PATH, default
 * /usr/bin/google-chrome), so nothing is downloaded.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';

const page = resolve('dist/preview/index.html');
if (!existsSync(page)) {
  console.error('Build the preview first: npm run preview:build');
  process.exit(1);
}

const chrome = [
  process.env['CHROME_PATH'],
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].find((p): p is string => Boolean(p && existsSync(p)));

if (!chrome) {
  console.error('Chrome/Chromium executable not found. Set CHROME_PATH to run E2E tests.');
  process.exit(1);
}

const steps: string[] = [];
const step = (s: string): void => {
  steps.push(s);
  console.log(`✓ ${s}`);
};

const run = async (p: Page, width: number): Promise<void> => {
  await p.setViewportSize({ width, height: 860 });
  await p.goto(pathToFileURL(page).href);
  await p.getByRole('button', { name: 'Add 25 sample cuts' }).click();
  await p.getByText(/Added 25 sample cuts/).waitFor({ state: 'attached' });
  await p.getByRole('button', { name: 'Full game' }).click();
  await p.locator('.board-canvas.is-live').waitFor();
  step(`${width}px: game opened`);

  // Keyboard play: Enter places a starter cut (two on double-cut days), arrows nudge, Enter asks to lock in.
  const board = p.locator('.board[role="application"]');
  await board.focus();
  await p.keyboard.press('Enter');
  await p.keyboard.press('ArrowRight');
  for (let i = 0; i < 3 && !(await p.getByRole('dialog').isVisible()); i++) {
    await board.focus();
    await p.keyboard.press('Enter');
    await p
      .getByRole('dialog')
      .waitFor({ state: 'visible', timeout: 500 })
      .catch(() => undefined);
  }
  await p.getByRole('dialog').waitFor();
  await p.getByRole('button', { name: 'Cut it' }).click();
  await p.getByText('Your cut', { exact: true }).waitFor({ timeout: 10_000 });
  step(`${width}px: cut locked in and revealed`);

  for (const tab of ['Me', 'Boards', 'Practice', 'Draw', 'Mod']) {
    await p.locator('.tab', { hasText: tab }).click();
    await p.locator('.view .card').first().waitFor({ timeout: 10_000 });
    step(`${width}px: ${tab} tab loads`);
  }
};

const main = async (): Promise<void> => {
  const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] });
  const errors: string[] = [];
  try {
    for (const width of [390, 1280]) {
      const p = await browser.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await run(p, width);
      await p.close();
    }
  } finally {
    await browser.close();
  }
  if (errors.length) {
    console.error(`\n✗ ${errors.length} page error(s):\n${errors.join('\n')}`);
    process.exit(1);
  }
  console.log(`\nAll ${steps.length} steps passed.`);
};

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
