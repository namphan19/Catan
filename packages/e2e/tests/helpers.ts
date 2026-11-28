// Shared helpers for the UI smoke suite: console-error capture, pass-device cover
// handling, and the setup-phase click loop.
import type { Page, ConsoleMessage, Locator } from '@playwright/test';
import { expect } from '@playwright/test';
import * as path from 'path';

/** Repo-root docs/qa/screenshots (tablet and mobile shots go in a subfolder of that name). */
export function shotPath(name: string, project: string): string {
  const rel = project === 'tablet' || project === 'mobile' ? path.join(project, name) : name;
  return path.resolve(__dirname, '..', '..', '..', 'docs', 'qa', 'screenshots', rel);
}


/**
 * Console/page-error capture. Returns a getter for the collected errors; the spec asserts
 * on it at the end of each test.
 * The app ships a favicon (inline SVG data URI in index.html), so the historical
 * /favicon.ico 404 noise is gone; the filter stays as harmless insurance.
 */
export function captureErrors(page: Page): () => string[] {
  const errors: string[] = [];
  const onConsole = (msg: ConsoleMessage) => {
    if (msg.type() === 'error' && !/favicon/i.test(msg.text())) errors.push(msg.text());
  };
  const onPageError = (err: Error) => errors.push(`pageerror: ${err.message}`);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  return () => errors;
}

/**
 * Action-bar button by VISIBLE text, not accessible name.
 * BUG-QA-03: the client's Button sets aria-label to the (English, untranslated) disable-reason
 * tip whenever a button is disabled, e.g. aria-label="WRONG_PHASE: roll is not allowed in phase
 * setup." — so getByRole('button', { name: /Gieo xúc xắc/ }) cannot match a disabled button even
 * though its visible label is "Gieo xúc xắc". hasText matches the text content regardless.
 */
export function actionButton(page: Page, label: string): Locator {
  return page.locator('.actionbar button', { hasText: label });
}

// ---------- i18n texts (from packages/client/src/i18n/vi.ts) ----------

export const VI = {
  subtitle: 'Trò chơi hex — dựng làng, thương lượng, mở rộng',
  subtitleEn: 'A hex game — settle, trade, expand',
  langToEn: /English/,
  langToVi: /Tiếng Việt/,
  seed: 'Hạt giống',
  players: 'Số người chơi',
  start: /Bắt đầu ván mới/,
  rollText: 'Gieo xúc xắc',
  endTurnText: 'Kết thúc lượt',
  /** The one trade button (bank and player trades are tabs of its dialog). */
  tradePlayersText: 'Đổi bài',
  coverTitle: 'Chuyền máy cho',
  coverReady: /Tôi đã sẵn sàng/,
  roll: /Gieo xúc xắc/,
  endTurn: /Kết thúc lượt/,
  tradePlayers: /Đổi bài với người chơi/,
  tradeDialogTitle: 'Đổi bài',
  board2d: 'Bàn cờ 2D',
  loadReplay: 'Nạp và replay',
} as const;

/** Click "I am ready" on the pass-device cover. */
export async function confirmCover(page: Page): Promise<void> {
  const cover = page.locator('.cover');
  await cover.waitFor({ state: 'visible' });
  await page.getByRole('button', { name: VI.coverReady }).click();
  await cover.waitFor({ state: 'hidden' });
}

/**
 * Park the pointer and drop focus before a screenshot. Tooltips open on hover/focus only,
 * so the last clicked button (e.g. a Roll button that just became disabled) would otherwise
 * keep its translated tooltip painted into every QA screenshot.
 */
export async function clearHover(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.mouse.move(4, 4);
  await page.waitForTimeout(150);
}

/**
 * Click a board hit target (vertex / edge / hex) through the real input pipeline.
 *
 * BUG-QA-02 (fixed): the board used to setPointerCapture on the <svg> for every pointerdown,
 * which retargeted the browser's `click` to the SVG so the hit element's onClick never fired.
 * The board now only starts panning (and captures) after the pointer moved more than 5 px,
 * so a press-and-release without movement delivers a real, trusted click to the hit target —
 * these tests prove that with real Playwright clicks (regression guard for the old bug).
 */
export async function clickHit(page: Page, selector: string): Promise<void> {
  await page.locator(selector).first().click();
}

/**
 * Play the whole setup phase by clicking highlighted spots until the Roll button
 * becomes enabled. Confirms every pass-device cover on the way; returns how many
 * covers appeared between players after the initial reveal.
 */
export async function playSetupUntilRoll(page: Page): Promise<{ coversAfterFirst: number }> {
  const roll = actionButton(page, 'Gieo xúc xắc');
  const cover = page.locator('.cover');
  let coversAfterFirst = 0;
  const deadline = Date.now() + 60_000;

  while (!(await roll.isEnabled())) {
    if (Date.now() > deadline) throw new Error('setup loop timed out; roll never became possible');
    if (await cover.isVisible().catch(() => false)) {
      await confirmCover(page);
      coversAfterFirst += 1;
      continue;
    }
    const vertex = page.locator('.hit-vertex').first();
    const edge = page.locator('.hit-edge').first();
    const hex = page.locator('.hit-hex').first();
    if ((await vertex.count()) > 0) {
      await clickHit(page, '.hit-vertex');
    } else if ((await edge.count()) > 0) {
      await clickHit(page, '.hit-edge');
    } else if ((await hex.count()) > 0) {
      await clickHit(page, '.hit-hex');
    } else {
      // Nothing highlighted: wait for React to settle before re-checking.
      await page.waitForTimeout(250);
      continue;
    }
    await page.waitForTimeout(120);
  }
  return { coversAfterFirst };
}

/**
 * Terrain asset URLs of every rendered hex tile, each verified to load with
 * naturalWidth > 0 (HTML Image probe; SVG <image> has no naturalWidth of its own).
 */
export async function terrainImagesLoaded(page: Page): Promise<{ tiles: number; images: number; broken: string[] }> {
  return page.evaluate(async () => {
    const tiles = document.querySelectorAll('.hex-tile').length;
    const hrefs = [
      ...new Set(
        Array.from(document.querySelectorAll('.hex-tile image')).map((i) => i.getAttribute('href') ?? ''),
      ),
    ].filter(Boolean);
    const broken: string[] = [];
    await Promise.all(
      hrefs.map(
        (h) =>
          new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              if (img.naturalWidth <= 0) broken.push(h);
              resolve();
            };
            img.onerror = () => {
              broken.push(h);
              resolve();
            };
            img.src = h;
          }),
      ),
    );
    return { tiles, images: hrefs.length, broken };
  });
}

/** Open the expansion drawer (the panel button) and wait for the slide-in. */
export async function openDrawer(page: Page): Promise<void> {
  await page.locator('.sheet-toggle').click();
  await page.locator('.sidecol').waitFor({ state: 'visible' });
  await page.waitForTimeout(260);
}

/** Close the expansion drawer with Esc. */
export async function closeDrawer(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.locator('.sidecol').waitFor({ state: 'hidden' });
}

/** Tablets and phones fold the build buttons behind "Xây": open that menu (no-op on desktop). */
export async function openBuildMenu(page: Page): Promise<void> {
  const toggle = page.locator('.act-build-toggle');
  if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}

// ---------- home screen (hub, PO 2026-11-27) ----------

/** Pick the player / seat count (round buttons). */
export async function setPlayers(page: Page, n: string | number): Promise<void> {
  await page.locator('.hub-count', { hasText: new RegExp(`^${n}$`) }).click();
}

/** The map seed lives under "advanced options". */
export async function setSeed(page: Page, seed: string): Promise<void> {
  const toggle = page.locator('.hub-adv-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await page.getByLabel(VI.seed).fill(seed);
}

/** Open the logbook dialog (load a saved log). */
export async function openLogBox(page: Page): Promise<void> {
  await page.locator('.hub-log-open').click();
  await page.locator('.export-box').waitFor({ state: 'visible' });
}

/** Toggle a mode card: base, sh (Strongholds), tl (Tidelands), hl (Highlands). */
export async function pickMode(page: Page, mode: 'base' | 'sh' | 'tl' | 'hl'): Promise<void> {
  await page.locator(`.hub-mode[data-mode="${mode}"]`).click();
}

// Trade dialog: the bank tab must lay its cards on the same grid as the player tab (PO 2026-11-28).
/** Card centres of the first row of cards in a dialog section, rounded. */
async function cardCentres(page: Page, sel: string) {
  return page.locator(sel).evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top) };
    }));
}

const cardRows = (cells: { y: number }[]) => new Set(cells.map((c) => Math.round(c.y / 10))).size;

/** Opens the trade dialog and checks the bank tab against the player tab; `oneRow` when all 8 must fit. */
export async function checkBankGrid(page: Page, oneRow: boolean, shot: string): Promise<void> {
  await page.locator('.act-trade .btn').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('tab', { name: 'Người chơi' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.tcard-give .tcard')).toHaveCount(8);
  const players = await cardCentres(page, '.tcard-give .tcard');

  await dialog.getByRole('tab', { name: 'Ngân hàng' }).click();
  const bankCards = page.locator('.trade-bank .bank-row').first().locator('.bank-card');
  await expect(bankCards).toHaveCount(8);
  const bank = await cardCentres(page, '.trade-bank .bank-row >> nth=0 >> .bank-card');

  // Same number of rows, and each card in the same column as its player-tab twin.
  expect(cardRows(bank)).toBe(cardRows(players));
  bank.forEach((c, i) => expect(Math.abs(c.x - players[i].x)).toBeLessThanOrEqual(2));
  if (oneRow) expect(cardRows(bank)).toBe(1);
  expect(await page.locator('.dialog-body').evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(false);

  await clearHover(page);
  await page.screenshot({ path: shot });
  await dialog.locator('.dialog-head .btn-icon').click();
  await expect(dialog).toBeHidden();
}
