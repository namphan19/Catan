// Strongholds bazaar card in the hot-seat client: playing it opens the offer chooser at once and the
// action bar keeps a button for it (it used to sit only at the bottom of the expansion drawer, so
// the card looked like it did nothing). Fixture: tools/gen-bazaar-log.mts (p1 holds 1 clay; p4 is
// the only other player with a commodity, 1 linen).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test, expect } from '@playwright/test';
import { VI, captureErrors, confirmCover, openLogBox } from './helpers';

test('playing a bazaar card leads straight to the offer', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = captureErrors(page);
  await page.goto('/');
  await openLogBox(page);
  const log = fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', 'strongholds-bazaar.json'), 'utf8');
  await page.locator('.export-box').first().fill(log);
  await page.getByRole('button', { name: VI.loadReplay }).click();
  await confirmCover(page);

  await expect(page.locator('.actionbar [data-sh="bazaarOffer"]')).toHaveCount(0);
  await page.locator('.sh-hand .sh-hand-tab', { hasText: 'Chợ phiên' }).first().click();
  await page.locator('.sh-hand-face').getByRole('button', { name: 'Chơi', exact: true }).click();

  // The chooser opens by itself; the action bar offers the bazaar too (to reopen it).
  const dialog = page.locator('[role="dialog"]', { hasText: 'Mời đổi (Chợ phiên)' });
  await expect(dialog).toBeVisible();
  await expect(page.locator('.actionbar [data-sh="bazaarOffer"]')).toBeVisible();
  await dialog.getByRole('button', { name: 'Hủy' }).click();
  await expect(dialog).toHaveCount(0);
  await page.locator('.actionbar [data-sh="bazaarOffer"]').click();
  await expect(dialog).toBeVisible();

  // Offer the clay: p4 answers with their only commodity, the linen.
  await dialog.getByRole('button', { name: 'Gạch', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.hand-res [data-res="linen"]')).toHaveAttribute('data-count', '1');
  await expect(page.locator('.hand-res [data-res="clay"]')).toHaveAttribute('data-count', '0');
  // Every other player with a commodity got an offer: the button is gone.
  await expect(page.locator('.actionbar [data-sh="bazaarOffer"]')).toHaveCount(0);
  expect(errors()).toEqual([]);
});
