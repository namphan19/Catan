// 3D pieces on the 2D board (PO 2026-12-03): the board stays the 2D SVG; roads, settlements and
// cities are 3D models (made with Forma, tools/forma) drawn by three.js in one canvas between the
// SVG tiles and the SVG highlights. The 2D twins stay in the DOM, invisible. The board's "3D"
// button turns them off (back to the 2D art). Strongholds setup gives everyone a settlement AND a
// city, so all three models show.
import { test, expect } from '@playwright/test';
import { VI, captureErrors, clearHover, confirmCover, playSetupUntilRoll, shotPath, setPlayers, setSeed, pickMode } from './helpers';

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
  await expect(canvas).toHaveAttribute('data-pieces', '16');
  // The 2D twins are still there (owners, tooltips) but invisible; clicks go through the canvas.
  await expect(page.locator('.pieces.pieces-3d')).toHaveCount(1);
  await expect(page.locator('.piece-city')).toHaveCount(4);
  const hidden = await page.locator('.pieces-3d > .in-3d').evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity));
  expect(hidden.length).toBe(16);
  expect(new Set(hidden)).toEqual(new Set(['0']));
  expect(await canvas.evaluate((c) => getComputedStyle(c).pointerEvents)).toBe('none');

  await clearHover(page);
  await page.waitForTimeout(500); // drop-in animation
  await page.screenshot({ path: shotPath('pieces3d.png', project) });

  // Off: back to the 2D art, and the choice is remembered.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(canvas).toHaveCount(0);
  await expect(page.locator('.pieces.pieces-3d')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('boschtan.pieces3d'))).toBe('0');
  await toggle.click();
  await expect(canvas).toHaveAttribute('data-pieces', '16');
  expect(errors()).toEqual([]);
});
