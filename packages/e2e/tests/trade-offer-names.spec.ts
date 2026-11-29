// PO 2026-11-29 (player feedback): a trade offer prints the resource names next to the cards.
import * as fs from 'fs';
import * as path from 'path';
import { test, expect, type Page } from '@playwright/test';
import { VI, captureErrors, clearHover, confirmCover, shotPath, openLogBox } from './helpers';

const fixture = (name: string) => fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', name), 'utf8');

async function loadFixture(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await openLogBox(page);
  await page.locator('.export-box').first().fill(fixture(name));
  await page.getByRole('button', { name: VI.loadReplay }).click();
  await confirmCover(page);
}

test('a trade offer names its resources next to the cards', async ({ page }, testInfo) => {
  const errors = captureErrors(page);
  await loadFixture(page, 'strongholds-active.json');
  await page.locator('.act-trade .btn').first().click();
  const dialog = page.getByRole('dialog');
  const give = page.locator('.tcard-give .tcard:not(.none)').first();
  const giveRes = await give.getAttribute('data-res');
  await give.locator('.tcard-face').click();
  await page.locator(`.tcard-get .tcard:not([data-res="${giveRes}"])`).first().locator('.tcard-face').click();
  await dialog.getByRole('button', { name: 'Gửi đề nghị' }).click();

  const names = dialog.locator('.trade-terms-box .bag-chip-name');
  await expect(names).toHaveCount(2);
  for (const n of await names.all()) {
    await expect(n).toBeVisible();
    expect((await n.textContent())!.trim().length).toBeGreaterThan(1);
  }
  await clearHover(page);
  await page.screenshot({ path: shotPath('trade-offer-names.png', testInfo.project.name) });
  expect(errors()).toEqual([]);
});
