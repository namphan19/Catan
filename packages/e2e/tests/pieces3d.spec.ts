// The 3D board (PO 2026-12-03): the 2D board art tilted and turned in perspective (CSS 3D transform
// on the SVG layers), every piece standing on it a 3D model (made with Forma, tools/forma) drawn by
// three.js in one canvas between the SVG tiles and the SVG highlights, with a matching camera.
// Each 2D piece registers its 3D stand-in and stays in the DOM, invisible (.in-3d). The turn
// buttons spin the board; the "3D" button switches to the flat 2D board.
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

test('3D board: setup played on a turned board; the 3D button switches to the flat 2D board', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors = captureErrors(page);
  const project = testInfo.project.name;
  await page.goto('/');
  await setPlayers(page, '4');
  await setSeed(page, 'e2e-sh');
  await pickMode(page, 'sh');
  await page.getByRole('button', { name: VI.start }).click();
  await confirmCover(page);
  const toggle = page.locator('.board-3d-toggle');
  const canvas = page.locator('canvas.board-3d');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  // Tilted by default; turn it a third of the way round (the turn buttons step by the hex grid's
  // 60 degrees) and play the whole setup on it (clicks go through the perspective to the right spots).
  const svgTransform = () => page.locator('.board-svg').evaluate((e) => (e as SVGElement).style.transform);
  expect(await svgTransform()).toContain('rotateX(40deg)');
  await page.locator('.board-spin[data-dir="right"]').click();
  await page.locator('.board-spin[data-dir="right"]').click();
  await expect.poll(svgTransform).toContain('rotateZ(120deg)');
  // Number tokens are turned back, so they stay upright on the turned board.
  expect(await page.locator('.hex-marks').first().getAttribute('transform')).toContain('rotate(-120.000)');
  await playSetupUntilRoll(page);

  // 4 settlements + 4 cities + 8 roads, all drawn in 3D.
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
  expect(await svgTransform()).toBe('');
  expect(await page.evaluate(() => localStorage.getItem('boschtan.pieces3d'))).toBe('0');
  await toggle.click();
  await expectAllIn3D(page, 16);
  expect(errors()).toEqual([]);
});

// The expansion pieces too: wardens (rank badges stay 2D on top, their rings move under the
// models), the caravan, the blocker, capitals and ramparts (Strongholds); cogs, the corsair, corsair forts
// and landing flags (Tidelands, Corsair Coves).
for (const [file, shot, minimum, kinds] of [
  ['strongholds-warden.json', 'pieces3d-strongholds.png', 30, ['.sh-warden', '.sh-caravan', '.blocker']],
  // Capitals (council, learning): a gate in the track's colour set down over their cities.
  ['strongholds-capitals.json', 'pieces3d-capitals.png', 30, ['.sh-capital', '.sh-rampart']],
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

// The terrain board (docs/research/3D_MAP_SURVEY.md, phases 2-4): the island drawn by three.js
// under the SVG layers (thick tiles, sand bed, water, props), the SVG keeping only its tokens and
// click targets. The table's menu switches to the light board (the 2D tile art tilted) and back.
test('terrain board: tiles, water and props in 3D; the menu switches to the light board', async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const errors = captureErrors(page);
  await load(page, 'city-game.json');
  const wrap = page.locator('.board-wrap');
  const terrain = page.locator('canvas.board-terrain');
  await expect(wrap).toHaveAttribute('data-detail', 'full');
  await expect(terrain).toHaveCount(1);
  // Props stand on the land tiles (some step aside for the pieces).
  await expect.poll(async () => Number(await terrain.getAttribute('data-props'))).toBeGreaterThan(30);
  // The SVG drops its own tile art and sea, keeps the number tokens.
  const art = await page.locator('.board-svg-base .hex-art').evaluateAll((els) => els.map((e) => getComputedStyle(e).visibility));
  expect(art.length).toBeGreaterThan(0);
  expect(new Set(art)).toEqual(new Set(['hidden']));
  await expect(page.locator('.board-svg-base .token-disc').first()).toBeVisible();
  await clearHover(page);
  await page.waitForTimeout(500);
  await page.screenshot({ path: shotPath('board3d-terrain.png', testInfo.project.name) });

  // Light board: no terrain layer, the tile art is back; remembered.
  const detail = page.locator('.btn-detail3d');
  await page.locator('.topbar-menu-btn').click();
  await expect(detail).toHaveAttribute('data-detail', 'full');
  await detail.click();
  await expect(wrap).toHaveAttribute('data-detail', 'lite');
  await expect(terrain).toHaveCount(0);
  await expect(page.locator('.board-svg-base .hex-art').first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('boschtan.board3d'))).toBe('lite');
  await page.locator('.topbar-menu-btn').click();
  await detail.click();
  await expect(wrap).toHaveAttribute('data-detail', 'full');
  expect(errors()).toEqual([]);
});
