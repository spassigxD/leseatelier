import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const slider = (page: Page) => page.getByRole('slider', { name: 'Lesefortschritt' });
const preview = (page: Page) => page.locator('.reading-progress-preview');
const current = (page: Page) => page.locator('[data-layer="current"]');
const counter = (page: Page, label: string) => page.getByRole('button', { name: `Zu Seite springen (${label})` });
const demoFile = (name: string) => fileURLToPath(new URL(`../public/beispiel/${name}.pdf`, import.meta.url));

async function openDemo(page: Page) {
  await page.goto('./');
  await expect(current(page).locator('canvas').first()).toBeVisible();
}

async function railPoint(page: Page, fraction: number) {
  const rail = await page.locator('.reading-progress-rail').boundingBox();
  if (!rail) throw new Error('Lesefortschritt hat keinen Balken.');
  return { x: Math.round(rail.x + rail.width * fraction), y: Math.round(rail.y + rail.height / 2) };
}

test('previews mouse drags without changing the PDF and remembers the exact right-hand page', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop'), 'Desktop mouse interaction.');
  await openDemo(page);
  await expect(slider(page)).toHaveValue('1');
  await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Seite 1 von 8 · Kapitel: Der Aufbruch · PDF-Seite 1');
  const currentCanvas = await current(page).locator('canvas').first().elementHandle();
  const start = await railPoint(page, .28);
  const destination = await railPoint(page, .71);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await expect(preview(page)).toContainText('Seite 3 von 8');
  await page.mouse.move(destination.x, destination.y, { steps: 8 });
  await expect(preview(page)).toContainText('Über dem Tal · PDF-Seite 2');
  await expect(counter(page, 'Seite 1–2 von 8')).toBeVisible();
  await expect(page.locator('[data-layer="incoming"]')).toHaveCount(0);
  expect(await currentCanvas!.evaluate((canvas) => canvas === document.querySelector('[data-layer="current"] canvas'))).toBe(true);
  if (process.env.PROGRESS_SCREENSHOT) {
    await page.screenshot({ path: process.env.PROGRESS_SCREENSHOT });
  }
  await page.mouse.up();
  await expect(counter(page, 'Seite 5–6 von 8')).toBeVisible();
  await expect(slider(page)).toHaveValue('6');
  await expect(preview(page)).toHaveCount(0);
  await page.reload();
  await expect(slider(page)).toHaveValue('6');
  await expect(counter(page, 'Seite 5–6 von 8')).toBeVisible();
  await page.getByRole('button', { name: 'Einzelseite', exact: true }).click();
  await expect(counter(page, 'Seite 6 von 8')).toBeVisible();
  await expect(current(page).locator('[data-pdf-page="2"]')).toBeVisible();

  const first = await railPoint(page, .01);
  await page.mouse.click(first.x, first.y);
  await expect(counter(page, 'Seite 1 von 8')).toBeVisible();
  const end = await railPoint(page, .99);
  await page.mouse.click(end.x, end.y);
  await expect(counter(page, 'Seite 8 von 8')).toBeVisible();
  await expect(page.locator('.reading-progress-percent')).toHaveText('100 %');
});

test('keyboard and accessible value follow unequal chapters, direct navigation, and the last page', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop'), 'Comparable desktop keyboard and accessibility tree.');
  await openDemo(page);
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Ein neues Buch' });
  const short = await PDFDocument.create();
  short.addPage();
  await dialog.locator('input[type=file]').setInputFiles([
    { name: 'Der Aufbruch.pdf', mimeType: 'application/pdf', buffer: await readFile(demoFile('der-aufbruch')) },
    { name: 'Epilog.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await short.save()) },
  ]);
  await dialog.getByRole('textbox', { name: 'Buchtitel' }).fill('Vier Seiten und ein Epilog');
  await dialog.getByRole('button', { name: 'Buch erstellen' }).click();
  const range = slider(page);
  await expect(range).toHaveAttribute('max', '5');
  await range.focus();
  await expect(range).toBeFocused();
  await page.keyboard.press('End');
  await expect(range).toHaveAttribute('aria-valuetext', 'Seite 5 von 5 · Kapitel: Epilog · PDF-Seite 1');
  await expect(counter(page, 'Seite 5 von 5')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nächste Seite', exact: true })).toBeDisabled();
  await expect(current(page).locator('.pdf-page')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(range).toHaveValue('4');
  await expect(counter(page, 'Seite 3–4 von 5')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(range).toHaveValue('1');
  await expect(page.getByRole('button', { name: 'Vorherige Seite', exact: true })).toBeDisabled();
  await page.keyboard.press('PageUp');
  await expect(range).toHaveValue('2');
  await expect(counter(page, 'Seite 1–2 von 5')).toBeVisible();
  await page.getByRole('navigation', { name: 'Kapitel' }).getByRole('button', { name: /Epilog/ }).click();
  await expect(range).toHaveValue('5');
  await counter(page, 'Seite 5 von 5').click();
  const field = page.getByRole('spinbutton', { name: 'Seite eingeben' });
  await field.fill('3');
  await field.press('Enter');
  await expect(range).toHaveValue('3');
  await expect(counter(page, 'Seite 3–4 von 5')).toBeVisible();
});

test('touch tap, drag, and cancellation work at phone and landscape-tablet widths', async ({ page, context }, info) => {
  test.skip(!['phone-chromium', 'tablet-chromium', 'phone-webkit'].includes(info.project.name), 'Touch devices only.');
  const double = info.project.name === 'tablet-chromium';
  if (double) await page.setViewportSize({ width: 1180, height: 820 });
  const cdp = info.project.name === 'phone-webkit' ? undefined : await context.newCDPSession(page);
  if (double) await cdp!.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await openDemo(page);
  const start = await railPoint(page, .28);
  const end = await railPoint(page, .70);
  if (!cdp) {
    // Playwright's WebKit API emits taps but doesn't expose a touch-move stream.
    await page.touchscreen.tap(end.x, end.y);
    await expect(counter(page, 'Seite 6 von 8')).toBeVisible();
    await expect(slider(page)).toHaveValue('6');
    return;
  }
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', point?: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  await send('touchStart', start);
  await send('touchMove', end);
  await expect(preview(page)).toContainText('Über dem Tal · PDF-Seite 2');
  await expect(counter(page, double ? 'Seite 1–2 von 8' : 'Seite 1 von 8')).toBeVisible();
  await send('touchCancel');
  await expect(preview(page)).toHaveCount(0);
  await expect(slider(page)).toHaveValue('1');
  await send('touchStart', start);
  await send('touchMove', end);
  await expect(preview(page)).toContainText('Seite 6 von 8');
  await send('touchEnd');
  await expect(counter(page, double ? 'Seite 5–6 von 8' : 'Seite 6 von 8')).toBeVisible();
  await expect(slider(page)).toHaveValue('6');
  await send('touchStart', start);
  await send('touchEnd');
  await expect(slider(page)).toHaveValue('3');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('one-page books show completion and unavailable counts do not fake a total', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Persistent legacy metadata check.');
  await openDemo(page);
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Ein neues Buch' });
  const pdf = await PDFDocument.create();
  pdf.addPage();
  await dialog.locator('input[type=file]').setInputFiles({ name: 'Ein Blatt.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
  await dialog.getByRole('button', { name: 'Buch erstellen' }).click();
  await expect(page.locator('.page-count')).toHaveText('Seite 1 von 1');
  await expect(page.locator('.reading-progress-percent')).toHaveText('100 %');
  await expect(slider(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nächste Seite', exact: true })).toBeDisabled();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('leseatelier');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('books', 'readwrite');
      const store = tx.objectStore('books');
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const book = cursor.value;
        delete book.chapters[0].pages;
        cursor.update(book);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await expect(page.getByText('Gesamtseitenzahl nicht verfügbar')).toBeVisible();
  await expect(page.locator('.page-count')).toHaveText('PDF-Seite 1');
  await expect(slider(page)).toHaveCount(0);
  await expect(current(page).locator('[data-rendered="true"]')).toBeVisible();
});

test.describe('cold chapter seeking', () => {
  test.use({ serviceWorkers: 'block' });
  test('keeps the released destination visible until its PDF is ready', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'Deterministic delayed PDF request.');
    let unblock!: () => void;
    const gate = new Promise<void>((resolve) => { unblock = resolve; });
    await page.route('**/beispiel/ueber-dem-tal.pdf', async (route) => {
      await gate;
      await route.continue();
    });
    try {
      await openDemo(page);
      const end = await railPoint(page, .99);
      await page.mouse.click(end.x, end.y);
      await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Lade Seite 8 von 8 · Kapitel: Über dem Tal · PDF-Seite 4');
      await expect(counter(page, 'Seite 1–2 von 8')).toBeVisible();
    } finally { unblock(); }
    await expect(counter(page, 'Seite 7–8 von 8')).toBeVisible();
    await expect(slider(page)).toHaveAttribute('aria-valuetext', 'Seite 8 von 8 · Kapitel: Über dem Tal · PDF-Seite 4');
  });
});
