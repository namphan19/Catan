// PO 2026-11-29: the Strongholds / Tidelands panel can be pinned as a column beside the board, to
// follow it all game. Pinned, the board and the right-hand HUD move left (nothing is covered), Esc
// and actions do not close it, dialogs still open above it, and the pin is remembered.
// Desktop and tablet here; phones in mobile.spec.ts.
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

/** Selectors whose box reaches into the pinned panel (expected: none). */
async function intoPanel(page: Page, sels: string[]): Promise<string[]> {
  return page.evaluate((list) => {
    const panel = document.querySelector('.sidecol')!.getBoundingClientRect();
    return list.filter((s) =>
      [...document.querySelectorAll(s)].some((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > panel.left + 0.5;
      }),
    );
  }, sels);
}

test('pin the expansion panel beside the board', async ({ page }, testInfo) => {
  const errors = captureErrors(page);
  await loadFixture(page, 'tidelands-scatteredIsles-both.json');
  const table = page.locator('.table.hud');
  const panel = page.locator('.sidecol');

  await page.locator('.sheet-toggle').click();
  await expect(panel).toBeVisible();
  const pin = panel.locator('.sheet-pin');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(table).toHaveAttribute('data-sheet', 'pinned');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.sheet-backdrop')).toBeHidden();
  await expect(page.locator('.sheet-toggle')).toHaveCount(0);
  await expect(panel.locator('.sheet-close')).toHaveCount(0);

  // a column: the board area ends where the panel starts; board and HUD stay left of it
  const p = (await panel.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(Math.round(p.x + p.width)).toBe(vp.width);
  expect(p.y).toBe(0);
  expect(Math.round(p.height)).toBe(vp.height);
  expect(await intoPanel(page, ['.board-area', '.board-wrap', '.hud-tr', '.topbar-right', '.act-primary', '.hand', '.board-zoom'])).toEqual([]);
  await expect(page.locator('.sh-rail')).toBeHidden();
  // the foot (build buttons, hand, advance cards, primary button) does not pile up
  const piled = await page.evaluate(() => {
    const parts = ['.act-strip', '.hand', '.sh-hand-tab', '.act-primary', '.board-zoom', '.hud-tr', '.topbar-center']
      .map((s) => [s, document.querySelector(s)?.getBoundingClientRect()] as const)
      .filter(([, r]) => r && r.width > 0);
    const out: string[] = [];
    for (let i = 0; i < parts.length; i++)
      for (let j = i + 1; j < parts.length; j++) {
        const a = parts[i][1]!;
        const b = parts[j][1]!;
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${parts[i][0]} / ${parts[j][0]}`);
      }
    return out;
  });
  expect(piled, 'overlapping parts of the foot').toEqual([]);

  // Esc does not close it; both tabs work
  await page.keyboard.press('Escape');
  await expect(table).toHaveAttribute('data-sheet', 'pinned');
  await panel.getByRole('tab', { name: 'Thành trì' }).click();
  await expect(panel.locator('.sh-panel')).toBeVisible();
  await clearHover(page);
  await page.screenshot({ path: shotPath('panel-pinned.png', testInfo.project.name) });
  await panel.getByRole('tab').first().click();
  await expect(panel.locator('.sh-panel')).toHaveCount(0);

  // a dialog opens above the pinned panel
  await page.locator('.act-trade .btn').first().click();
  const dialog = page.locator('.dialog-overlay');
  await expect(dialog).toBeVisible();
  const covered = await page.evaluate(() => {
    const r = document.querySelector('.sidecol')!.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height - 20);
    return !!el?.closest('.dialog-overlay');
  });
  expect(covered, 'the dialog overlay is above the panel').toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(table).toHaveAttribute('data-sheet', 'pinned');

  // a tablet turned to portrait (820 wide): no room for a column, the drawer comes back without a pin
  if (testInfo.project.name === 'tablet') {
    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(table).not.toHaveAttribute('data-sheet', /.+/);
    await page.locator('.sheet-toggle').click();
    await expect(panel.locator('.sheet-pin')).toHaveCount(0);
    await panel.locator('.sheet-close').click();
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(table).toHaveAttribute('data-sheet', 'pinned');
  }

  // remembered for the next game
  await loadFixture(page, 'strongholds-game.json');
  await expect(table).toHaveAttribute('data-sheet', 'pinned');
  await expect(panel.locator('.sh-panel')).toBeVisible();

  // unpin: back to the full board and the drawer button
  await panel.locator('.sheet-pin').click();
  await expect(table).not.toHaveAttribute('data-sheet', /.+/);
  await expect(panel).toBeHidden();
  await expect(page.locator('.sheet-toggle')).toBeVisible();
  expect(errors()).toEqual([]);
});
