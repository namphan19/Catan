// Trade dialog: the bank tab lays its cards out on the same grid as the player tab, so on every screen
// (desktop, iPad, phone) both tabs show the same columns and rows (PO 2026-11-28: on iPad the bank cards
// used to drop two kinds to a ragged second row while the player tab stayed one straight row).
import * as fs from 'fs';
import * as path from 'path';
import { test, expect, type Page } from '@playwright/test';
import { VI, captureErrors, checkBankGrid, confirmCover, shotPath, openLogBox } from './helpers';

const fixture = (name: string) => fs.readFileSync(path.resolve(__dirname, '..', 'fixtures', name), 'utf8');

async function loadFixture(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await openLogBox(page);
  await page.locator('.export-box').first().fill(fixture(name));
  await page.getByRole('button', { name: VI.loadReplay }).click();
  await confirmCover(page);
}

test('bank tab cards sit on the same grid as the player tab (8 kinds, one row)', async ({ page }, testInfo) => {
  const errors = captureErrors(page);
  await loadFixture(page, 'strongholds-active.json');
  await checkBankGrid(page, true, shotPath('trade-bank.png', testInfo.project.name));
  if (testInfo.project.name === 'tablet') {
    // iPad portrait too (the PO's report came from an iPad).
    await page.setViewportSize({ width: 820, height: 1180 });
    await checkBankGrid(page, true, shotPath('trade-bank-portrait.png', 'tablet'));
  }
  expect(errors()).toEqual([]);
});
