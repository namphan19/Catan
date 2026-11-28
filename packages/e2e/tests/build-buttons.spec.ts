// Build buttons: the card of a build that is not possible gives the real reason, and on tablets the
// folded "Build" menu works (gold ring when something can be built, the menu over the toasts).
// Loaded position (fixtures/build-reasons.json from tools/gen-build-log.mts): p1's main phase, with
// two settlements and cards for a road only. The engine checks the spot before the cost, and the
// client used to probe with a placeholder spot, so it said "no settlement to upgrade" / "no free
// edge" when the player simply lacked cards. Desktop and tablet.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { VI, captureErrors, confirmCover, openBuildMenu, openLogBox } from './helpers';

async function load(page: Page): Promise<void> {
  const log = fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', 'build-reasons.json'), 'utf8');
  await page.goto('/');
  await openLogBox(page);
  await page.locator('.export-box').first().fill(log);
  await page.getByRole('button', { name: VI.loadReplay }).click();
  await confirmCover(page);
}

const tip = (page: Page, build: string) => page.locator(`.build-slot:has(button[data-build="${build}"]) .build-tip`);

test('a build that is not possible says what is missing, not "no spot"', async ({ page }) => {
  const errors = captureErrors(page);
  await load(page);
  const folded = await page.locator('.act-build-toggle').isVisible();
  if (folded) await expect(page.locator('.act-build-toggle')).toHaveClass(/\bready\b/);
  await openBuildMenu(page);

  await expect(page.locator('.act-build button[data-build="road"]')).toBeEnabled();
  await expect(page.locator('.act-build button[data-build="city"]')).toBeDisabled();
  await expect(tip(page, 'city')).toContainText('Thiếu 2 Lúa mì, 3 Quặng');
  await expect(tip(page, 'city')).not.toContainText('chưa có ngôi làng');
  await expect(tip(page, 'settlement')).toContainText('Thiếu 1 Lông cừu, 1 Lúa mì');
  await expect(tip(page, 'card')).toContainText('Thiếu');

  // Build the road: the menu closes, the board asks for an edge.
  await page.locator('.act-build button[data-build="road"]').click();
  if (folded) await expect(page.locator('.act-build')).toBeHidden();
  await page.locator('.hit-edge').first().click();
  await expect(page.locator('.hit-edge')).toHaveCount(0);

  // No clay left: the road card says so (it used to say "no free edge next to your roads").
  await openBuildMenu(page);
  await expect(tip(page, 'road')).toContainText('Thiếu 1 Gạch');
  await expect(tip(page, 'road')).not.toContainText('Không còn cạnh trống');
  if (folded) {
    // The "built a road" toast sits bottom-left: the open menu must be drawn over it.
    await expect(page.locator('.toast').first()).toBeVisible();
    const z = await page.locator('.table-bottom').evaluate((el) => Number(getComputedStyle(el).zIndex));
    const toastZ = await page.locator('.toast-stack').evaluate((el) => Number(getComputedStyle(el).zIndex));
    expect(z).toBeGreaterThan(toastZ);
    await expect(page.locator('.act-build-toggle')).not.toHaveClass(/\bready\b/);
  }
  expect(errors()).toEqual([]);
});
