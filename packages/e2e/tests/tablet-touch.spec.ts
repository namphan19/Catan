// Regression (PO 2026-11-29): a touch tablet wide enough for the desktop layout (> 1180 px, build
// buttons in a row with hover cards) needed two taps to build: the first tap only showed the hover
// card. Hover cards are now mouse-only; a tap builds at once, and a tap on a disabled build button
// shows its card (why it is not possible) instead.
import { test, expect } from '@playwright/test';
import { DICE_CHEAT_CODE } from '../../engine/src/cheats';
import { VI, actionButton, playSetupUntilRoll, setPlayers, setSeed } from './helpers';

test.use({ viewport: { width: 1366, height: 1024 }, hasTouch: true, isMobile: true });

test('touch tablet with the desktop layout: one tap builds, a tap on a disabled build shows why', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'own viewport: run once');
  test.setTimeout(180_000);
  await page.goto('/');
  await setPlayers(page, '2');
  await setSeed(page, 'duo-1');
  await page.getByLabel('Ai điều khiển ghế 2').selectOption('easy');
  await page.getByRole('button', { name: VI.start }).click();
  await playSetupUntilRoll(page);

  expect(await page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)).toBe(false);
  // Desktop layout: the build buttons are in the bar, not folded behind "Build".
  await expect(page.locator('.act-build-toggle')).toBeHidden();

  // Before the roll every build is disabled: a tap shows its card for a moment.
  const roadSlot = page.locator('.build-slot:has(button[data-build="road"])');
  const roadTip = roadSlot.locator('.build-tip');
  await expect(roadSlot.locator('button')).toBeDisabled();
  await expect(roadTip).toHaveCSS('opacity', '0');
  await roadSlot.tap();
  await expect(roadSlot).toHaveClass(/tip-open/);
  await expect(roadTip).toHaveCSS('opacity', '1');
  await expect(roadSlot).not.toHaveClass(/tip-open/, { timeout: 5_000 });

  // Roll (dice cheat: never a 7, so no robber step) and end turns until some build is possible,
  // then ONE tap must start it.
  await page.keyboard.type(DICE_CHEAT_CODE);
  const dice = page.locator('.die-pick');
  const enabled = page.locator('.act-build .build-btn:not(:disabled)[data-build]');
  const sums = [6, 8, 5, 9, 4, 10, 3, 11];
  for (let turn = 0; turn < 20; turn++) {
    await expect(actionButton(page, VI.rollText)).toBeEnabled({ timeout: 60_000 });
    const sum = sums[turn % sums.length];
    const d1 = Math.min(5, sum - 1);
    for (let i = 0; i < d1; i++) await dice.nth(0).click();
    for (let i = 0; i < sum - d1; i++) await dice.nth(1).click();
    await actionButton(page, VI.rollText).tap();
    const end = actionButton(page, VI.endTurnText);
    await expect(end).toBeVisible({ timeout: 30_000 });
    if ((await enabled.count()) > 0) break;
    await expect(end).toBeEnabled();
    await end.tap();
  }
  // Prefer a placing build (road / settlement / city): one tap turns its mode on.
  const placing = page.locator('.act-build .build-btn:not(:disabled)[data-build]:not([data-build="card"])');
  if ((await placing.count()) > 0) {
    const btn = placing.first();
    await btn.tap();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn.locator('xpath=..').locator('.build-tip')).toHaveCSS('opacity', '0');
  } else {
    // Only the card is affordable: one tap buys it.
    const cards = page.locator('.dev-card');
    const before = await cards.count();
    await page.locator('.build-btn[data-build="card"]').tap();
    await expect(cards).toHaveCount(before + 1);
  }
});
