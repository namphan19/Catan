// 3D pieces on the 2D board (PO 2026-12-03): the board stays the 2D SVG; every piece standing on
// it is a 3D model (made with Forma, tools/forma) drawn by three.js in one canvas between the SVG
// tiles and the SVG highlights. Each 2D piece registers its 3D stand-in and stays in the DOM,
// invisible (.in-3d). The board's "3D" button turns them off (back to the 2D art).
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { VI, captureErrors, clearHover, confirmCover, openLogBox, playSetupUntilRoll, shotPath, setPlayers, setSeed, pickMode } from './helpers';

async function load(page: Page, name: string): Promise<void> {
  const log = fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', name), 'utf8');
  await page.goto('/');
  await openLogBox(page);
  await page.locator('.export-box').first().fill(log);
  await page.getByRole('button', { name: VI.loadReplay }).click();
  await confirmCover(page);
}

/** Every 2D piece the 3D layer draws is in the DOM but invisible, one per 3D model. */
async function expectAllIn3D(page: Page, count: number): Promise<void> {
  await expect(page.locator('canvas.board-3d')).toHaveAttribute('data-pieces', String(count));
  const hidden = await page.locator('.board-svg .in-3d').evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
  expect(hidden.length).toBe(count);
  expect(new Set(hidden)).toEqual(new Set(['0']));
}

test('3D pieces stand on the 2D board; the 3D button switches back to the 2D art', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = captureErrors(page);
  const project = testInfo.project.name;
  await page.goto('/');
  await setPlayers(page, '4');
  await setSeed(page, 'e2e-sh');
  await pickMode(page, 'sh');
  await page.getByRole('button', { name: VI.start }).click();
  await confirmCover(page);
  await playSetupUntilRoll(page);

  // On by default: 4 settlements + 4 cities + 8 roads, all drawn in 3D.
  const toggle = page.locator('.board-3d-toggle');
  const canvas = page.locator('canvas.board-3d');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expectAllIn3D(page, 16);
  // The 2D twins are still there (owners, tooltips); clicks go through the canvas.
  await expect(page.locator('.piece-city')).toHaveCount(4);
  expect(await canvas.evaluate((c) => getComputedStyle(c).pointerEvents)).toBe('none');

  await clearHover(page);
  await page.waitForTimeout(500); // drop-in animation
  await page.screenshot({ path: shotPath('pieces3d.png', project) });

  // Off: back to the 2D art, and the choice is remembered.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).toHaveCount(0);
  await expect(page.locator('.board-svg .in-3d')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('boschtan.pieces3d'))).toBe('0');
  await toggle.click();
  await expectAllIn3D(page, 16);
  expect(errors()).toEqual([]);
});

// The expansion pieces too: wardens (rank badges stay 2D on top, their rings move under the
// models), the caravan and the blocker (Strongholds); cogs, the corsair, corsair forts
// and landing flags (Tidelands, Corsair Coves).
for (const [file, shot, minimum, kinds] of [
  ['strongholds-warden.json', 'pieces3d-strongholds.png', 30, ['.sh-warden', '.sh-caravan', '.blocker']],
  ['tidelands-corsairCoves.json', 'pieces3d-tidelands.png', 45, ['.tl-cog', '.tl-corsair']],
] as const) {
  test(`expansion pieces are 3D too: ${file}`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const errors = captureErrors(page);
    await load(page, file);
    const canvas = page.locator('canvas.board-3d');
    await expect(canvas).toHaveAttribute('data-pieces', /\d+/);
    await expect.poll(async () => Number(await canvas.getAttribute('data-pieces'))).toBeGreaterThanOrEqual(minimum);
    await expectAllIn3D(page, Number(await canvas.getAttribute('data-pieces')));
    for (const k of kinds) expect(await page.locator(`${k} .in-3d, ${k}.in-3d`).count(), k).toBeGreaterThan(0);
    if (file.startsWith('strongholds')) {
      // Ground marks under the models: the warden rings and the blocker's spot are in the base SVG.
      expect(await page.locator('.board-svg-base .board-ground .sh-warden-ring').count()).toBeGreaterThan(0);
      await expect(page.locator('.board-svg-base .board-ground ellipse:not(.sh-warden-ring)')).toHaveCount(1);
    }
    await clearHover(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: shotPath(shot, testInfo.project.name) });
    expect(errors()).toEqual([]);
  });
}
