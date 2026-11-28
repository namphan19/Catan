// Regression (report from a 5-player Strongholds + Tidelands game): "End turn" takes the place of
// "Roll" as soon as the dice are in, so the second click of a double click on Roll ended the turn
// right after rolling. End turn now ignores clicks for a moment after it appears.
import { test, expect } from '@playwright/test';
import { VI, actionButton, playSetupUntilRoll, setPlayers, setSeed } from './helpers';

test('a double click on Roll does not end the turn', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await setPlayers(page, '2');
  await setSeed(page, 'duo-1');
  await page.getByLabel('Ai điều khiển ghế 2').selectOption('hard');
  await page.getByRole('button', { name: VI.start }).click();
  await playSetupUntilRoll(page);

  const turn = () => page.locator('.actionbar').evaluate(() => document.body.innerText.match(/LƯỢT\s+(\d+)/i)?.[1]);
  const before = await turn();
  const box = (await actionButton(page, VI.rollText).boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);

  // The seed rolls no 7 here, so the turn stays in its build phase and End turn shows.
  const end = actionButton(page, VI.endTurnText);
  await expect(end).toBeVisible();
  await page.waitForTimeout(1_000);
  await expect(end).toBeVisible();
  expect(await turn()).toBe(before);

  // A deliberate click still ends the turn.
  await end.click();
  await expect(end).toHaveCount(0);
});
