// Playing straight on the board (PO 2026-11-29): hint marks on every spot you can build on, a
// spot's actions open around it, a click NEAR a lit edge picks it, builds drag out of their button
// onto the board, hovering a number inspects its tiles, hovering a seat lights up their pieces,
// and keyboard shortcuts. strongholds-warden.json: p2 to act after the roll, holding a road and a
// warden recruit's worth of cards, with one warden of their own on the board.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { VI, captureErrors, clearHover, confirmCover, openLogBox, shotPath } from './helpers';

async function load(page: Page, name: string): Promise<void> {
  const log = fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', name), 'utf8');
  await page.goto('/');
  await openLogBox(page);
  await page.locator('.export-box').first().fill(log);
  await page.getByRole('button', { name: VI.loadReplay }).click();
  await confirmCover(page);
}

const roads = (page: Page, owner: string) => page.locator(`[data-piece-owner="${owner}"] .piece-road`).count();

test('hint marks open a spot menu; H toggles them; hovering a number inspects it', async ({ page }, testInfo) => {
  const errors = captureErrors(page);
  await load(page, 'strongholds-warden.json');

  // Hints are on by default: marks on the empty spots, a ring on the viewer's warden.
  const empty = page.locator('.ba-layer.hints .ba-empty');
  expect(await empty.count()).toBeGreaterThan(0);
  await expect(page.locator('.ba-piece.sh-warden-hit')).toHaveCount(1);
  await clearHover(page);
  await page.screenshot({ path: shotPath('board-hints.png', testInfo.project.name) });

  // A click on an edge mark: its actions open there (a road), inside the board area.
  await page.locator('.ba-spot[data-spot^="e:"]').first().click({ force: true });
  const btn = page.locator('.ba-menu-btn[data-spot-action="placeRoad"]');
  await expect(btn).toBeVisible();
  await page.waitForTimeout(250); // 160 ms pop-in
  const area = (await page.locator('.board-area').boundingBox())!;
  const b = (await page.locator('.ba-menu-btn').first().boundingBox())!;
  expect(b.width).toBeGreaterThanOrEqual(44);
  expect(b.x).toBeGreaterThanOrEqual(area.x);
  expect(b.x + b.width).toBeLessThanOrEqual(area.x + area.width);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ba-menu')).toHaveCount(0);

  // H hides the empty-spot marks (own pieces keep their ring) and brings them back.
  await page.keyboard.press('h');
  await expect(empty).toHaveCount(0);
  await expect(page.locator('.board-hints')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.ba-piece.sh-warden-hit')).toHaveCount(1);
  await page.waitForTimeout(700); // two letters in quick succession read as typing, not shortcuts
  await page.keyboard.press('h');
  expect(await empty.count()).toBeGreaterThan(0);

  // Hovering a number token: a card about that number, every tile with it lit.
  const token = page.locator('.token').first();
  await token.hover({ force: true });
  await expect(page.locator('.board-inspect')).toBeVisible();
  expect(await page.locator('.hex-same').count()).toBeGreaterThanOrEqual(1);
  await page.screenshot({ path: shotPath('board-inspect.png', testInfo.project.name) });
  await page.mouse.move(4, 4);
  await expect(page.locator('.board-inspect')).toHaveCount(0);

  // Hovering a seat fades the other players' pieces.
  await page.locator('.seat-strip .seat').first().hover();
  await expect(page.locator('.board-svg.focusing')).toHaveCount(1);
  await page.mouse.move(4, 4);
  await expect(page.locator('.board-svg.focusing')).toHaveCount(0);
  expect(errors()).toEqual([]);
});

test('a click near (not on) a lit edge builds the road there; R arms the road', async ({ page }) => {
  const errors = captureErrors(page);
  // The point beside the edge is found with getScreenCTM, which ignores the 3D board's tilt: flat board.
  await page.addInitScript(() => localStorage.setItem('boschtan.pieces3d', '0'));
  await load(page, 'strongholds-warden.json');
  const before = await roads(page, 'p2');
  await page.keyboard.press('r');
  await expect(page.locator('button[data-build="road"]')).toHaveAttribute('aria-pressed', 'true');
  // A point 16 px beside the first lit edge: off its hit band, but within the snap reach.
  const pt = await page.evaluate(() => {
    const el = document.querySelector('.hit-edge') as SVGPolygonElement;
    const m = el.getScreenCTM()!;
    const p = [0, 1, 2, 3].map((i) => el.points.getItem(i).matrixTransform(m));
    const mid = { x: (p[0].x + p[2].x) / 2, y: (p[0].y + p[2].y) / 2 };
    const nx = p[0].x - p[3].x;
    const ny = p[0].y - p[3].y;
    const len = Math.hypot(nx, ny) || 1;
    for (const k of [1, -1]) {
      const x = mid.x + (nx / len) * 16 * k;
      const y = mid.y + (ny / len) * 16 * k;
      const hit = document.elementFromPoint(x, y);
      if (!hit?.closest('.hit, .ba-hit, button')) return { x, y };
    }
    return null;
  });
  expect(pt).not.toBeNull();
  await page.mouse.click(pt!.x, pt!.y);
  await expect.poll(() => roads(page, 'p2')).toBe(before + 1);
  expect(errors()).toEqual([]);
});

test('a build button dragged onto the board places it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'phones fold the build buttons: no drag there');
  const errors = captureErrors(page);
  await load(page, 'strongholds-warden.json');
  const before = await roads(page, 'p2');
  // Narrow screens (tablet) fold the build buttons behind "Build": open it first.
  const fold = page.locator('.act-build-toggle');
  if (await fold.isVisible()) await fold.click();
  const from = (await page.locator('button[data-build="road"]').boundingBox())!;
  const to = (await page.locator('.ba-spot[data-spot^="e:"]').first().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    await page.mouse.move(
      from.x + from.width / 2 + (to.x + to.width / 2 - from.x - from.width / 2) * k,
      from.y + from.height / 2 + (to.y + to.height / 2 - from.y - from.height / 2) * k,
    );
  }
  // While dragging, the road's spots light up and the piece follows the pointer.
  await expect(page.locator('.board-drag-ghost')).toHaveCount(1);
  expect(await page.locator('.hl-edge').count()).toBeGreaterThan(0);
  // The folded build menu got out of the way as soon as the drag began.
  await expect(page.locator('.act-build[data-open="true"]')).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(() => roads(page, 'p2')).toBe(before + 1);
  await expect(page.locator('.board-drag')).toHaveCount(0);
  expect(errors()).toEqual([]);
});
