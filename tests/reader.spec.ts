import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const demoFile = (name: string) => fileURLToPath(new URL(`../public/beispiel/${name}.pdf`, import.meta.url));
const next = (page: Page) => page.getByRole('button', { name: 'Nächste Seite', exact: true });
const current = (page: Page) => page.locator('[data-layer="current"]');
const count = (page: Page, label: string) => page.getByRole('button', { name: `Zu Seite springen (${label})` });
const preference = (page: Page, name: string) => page.getByRole('switch', { name: new RegExp(name) });

async function openDemo(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Wanderungen im Morgenlicht' })).toBeVisible();
  await expect(current(page).locator('[data-rendered="true"]').first()).toBeVisible();
}

async function settings(page: Page) {
  await page.getByRole('button', { name: 'Leseeinstellungen', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

async function openDrawerIfNeeded(page: Page) {
  const drawer = page.getByRole('button', { name: 'Bibliothek', exact: true });
  if (await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
}

async function watchForBlankSpread(page: Page) {
  await page.evaluate(() => {
    const book = document.querySelector('.book')!;
    const observer = new MutationObserver(() => {
      if (!Array.from(book.querySelectorAll('[data-rendered="true"]')).some((page) => getComputedStyle(page).visibility === 'visible')) {
        book.setAttribute('data-test-flashed', 'true');
        observer.disconnect();
      }
    });
    observer.observe(book, { attributes: true, childList: true, subtree: true });
  });
}

test('renders real PDF pages, turns them and opens the selected chapter', async ({ page }, info) => {
  const single = !info.project.name.startsWith('desktop');
  const last = single ? 1 : 2;
  await openDemo(page);
  await expect(current(page).locator('.pdf-page')).toHaveCount(last);
  await expect(current(page).locator('.textLayer').first()).toContainText('Wanderungen');
  const ink = await current(page).locator('canvas').first().evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let pixels = 0;
    for (let index = 0; index < data.length; index += 40) if (data[index] < 122 && data[index + 3] > 0) pixels++;
    return pixels;
  });
  expect(ink).toBeGreaterThan(30);
  await expect(count(page, single ? 'Seite 1 von 8' : 'Seite 1–2 von 8')).toBeVisible();

  await next(page).click();
  await expect(page.locator('.book')).toHaveAttribute('data-turn', 'playing');
  const outgoingWidth = await page.locator('[data-layer="outgoing"] [data-rendered="true"] canvas').last().evaluate((canvas: HTMLCanvasElement) => canvas.style.width || canvas.getBoundingClientRect().width);
  const turnCanvas = page.locator('.turn-front canvas');
  expect(await turnCanvas.evaluate((canvas: HTMLCanvasElement) => parseFloat(canvas.style.width))).toBeCloseTo(Number(outgoingWidth), 0);
  expect(await turnCanvas.evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(100);
  await expect.poll(() => page.locator('.turn-sheet').evaluate((element) => getComputedStyle(element).transform)).toMatch(/^matrix3d/);
  await expect(current(page).locator('[data-rendered="true"]').first()).toBeVisible();
  await expect(count(page, single ? 'Seite 2 von 8' : 'Seite 3–4 von 8')).toBeVisible();

  await watchForBlankSpread(page);
  await openDrawerIfNeeded(page);
  await page.getByRole('navigation', { name: 'Kapitel' }).getByRole('button', { name: /Über dem Tal/ }).click();
  await expect(count(page, single ? 'Seite 5 von 8' : 'Seite 5–6 von 8')).toBeVisible();
  await expect(current(page).locator('.textLayer').first()).toContainText('Über dem Tal');
  await expect(page.locator('.book')).not.toHaveAttribute('data-test-flashed', 'true');
  await page.getByRole('button', { name: 'Vergrößern', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Vergrößerung zurücksetzen' })).toHaveText('125 %');
  await page.getByRole('button', { name: 'Vergrößerung zurücksetzen' }).click();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});

test('remembers dark mode and disabled animation, and honors reduced motion', async ({ page }, info) => {
  const single = !info.project.name.startsWith('desktop');
  await openDemo(page);
  await settings(page);
  await preference(page, 'Dunkelmodus').check();
  await preference(page, 'Umblätteranimation').uncheck();
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await watchForBlankSpread(page);
  await next(page).click();
  await expect(count(page, single ? 'Seite 2 von 8' : 'Seite 3–4 von 8')).toBeVisible();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
  await expect(page.locator('.book')).not.toHaveAttribute('data-test-flashed', 'true');
  await page.reload();
  await expect(count(page, single ? 'Seite 2 von 8' : 'Seite 3–4 von 8')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settings(page);
  await expect(preference(page, 'Umblätteranimation')).not.toBeChecked();
  await preference(page, 'Umblätteranimation').check();
  await expect(page.getByText('Dein System wünscht weniger Bewegung. Das hat Vorrang.')).toBeVisible();
  await page.getByRole('button', { name: 'Schließen', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await expect(count(page, single ? 'Seite 3 von 8' : 'Seite 5–6 von 8')).toBeVisible();
  await expect(page.locator('.turn-sheet')).toHaveCount(0);
});

test('imports, reorders, edits and deletes real local chapters, and reads them offline', async ({ page, context, browserName }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'The complete offline storage and edit scenario is run in Chromium.');
  await openDemo(page);
  const network: string[] = [];
  page.on('request', (request) => { if (!request.url().startsWith('http://127.0.0.1:4173/')) network.push(request.url()); });
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Ein neues Buch' });
  const landscape = await PDFDocument.create();
  const font = await landscape.embedFont(StandardFonts.Helvetica);
  landscape.addPage([680, 380]).drawText('Querformat - lokal geladen', { x: 65, y: 180, size: 31, font });
  await editor.locator('input[type=file]').setInputFiles([
    { name: 'der-aufbruch.pdf', mimeType: 'application/pdf', buffer: await readFile(demoFile('der-aufbruch')) },
    { name: 'querformat.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await landscape.save()) },
    { name: 'kein-pdf.txt', mimeType: 'text/plain', buffer: Buffer.from('not a PDF') },
    { name: 'defekt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nbroken file') },
  ]);
  await expect(editor.getByRole('alert')).toContainText('Das ist keine PDF-Datei');
  await expect(editor.getByRole('alert')).toContainText('möglicherweise beschädigt');
  await editor.getByRole('textbox', { name: 'Buchtitel' }).fill('Meine Testlektüre');
  await editor.getByRole('button', { name: 'Kapitel 2 nach oben' }).click();
  await editor.getByRole('textbox', { name: 'Titel für Kapitel 1' }).fill('Erster Teil');
  await editor.getByRole('button', { name: 'Buch erstellen' }).click();
  await expect(page.getByRole('heading', { name: 'Meine Testlektüre' })).toBeVisible();
  await expect(current(page).locator('.textLayer').first()).toContainText('Querformat - lokal geladen');
  await expect(count(page, 'Seite 1 von 5')).toBeVisible();

  if (browserName === 'chromium') {
    const cdp = await context.newCDPSession(page);
    const manifest = await cdp.send('Page.getAppManifest');
    expect(manifest.errors).toEqual([]);
    expect(JSON.parse(manifest.data!).display).toBe('standalone');
    expect(JSON.parse(manifest.data!).icons).toHaveLength(3);
  }
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await expect.poll(() => page.evaluate(async () => (await caches.match('/pdfjs/cmaps/UniJIS-UCS2-H.bcmap', { ignoreSearch: true }))?.ok)).toBe(true);
  if (browserName === 'chromium') {
    const cdp = await context.newCDPSession(page);
    expect((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors).toEqual([]);
  }
  await context.setOffline(true);
  await next(page).click();
  await expect(count(page, 'Seite 2–3 von 5')).toBeVisible();
  await expect(current(page).locator('.textLayer').first()).toContainText('Wanderungen');
  await page.reload();
  await expect(count(page, 'Seite 2–3 von 5')).toBeVisible();
  await expect(current(page).locator('.textLayer').first()).toContainText('Wanderungen');
  await count(page, 'Seite 2–3 von 5').click();
  await page.getByRole('spinbutton', { name: 'Seite eingeben' }).fill('5');
  await page.getByRole('button', { name: 'Los', exact: true }).click();
  await expect(count(page, 'Seite 4–5 von 5')).toBeVisible();

  await page.getByRole('button', { name: 'Buch bearbeiten' }).click();
  await page.getByRole('button', { name: 'Kapitel 1 entfernen' }).click();
  await page.getByRole('button', { name: 'Änderungen speichern' }).click();
  await expect(count(page, 'Seite 3–4 von 4')).toBeVisible();
  await page.getByRole('button', { name: 'Buch bearbeiten' }).click();
  await page.getByRole('button', { name: 'Buch löschen' }).click();
  await page.getByRole('button', { name: 'Endgültig löschen' }).click();
  await expect(page.getByRole('heading', { name: 'Wanderungen im Morgenlicht' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Bücher' }).getByText('Meine Testlektüre')).toHaveCount(0);
  expect(network).toEqual([]);
});

test('swipes through one-page layouts on touch screens', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'phone-chromium', 'Uses the Chromium touch input protocol.');
  await openDemo(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 310, y: 410 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 245, y: 415 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 133, y: 420 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();
  await expect(current(page).locator('.pdf-page')).toHaveCount(1);
});

test('imports a PDF from the mobile toolbar and reopens it after reload', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('phone'), 'Covers the phone toolbar and file input.');
  await openDemo(page);
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Ein neues Buch' });
  await editor.locator('input[type=file]').setInputFiles(demoFile('ueber-dem-tal'));
  await editor.getByRole('textbox', { name: 'Buchtitel' }).fill('Meine mobile Lektüre');
  await editor.getByRole('button', { name: 'Buch erstellen' }).click();
  await expect(page.getByRole('heading', { name: 'Meine mobile Lektüre' })).toBeVisible();
  await expect(current(page).locator('.textLayer')).toContainText('Über dem Tal');
  await next(page).click();
  await expect(count(page, 'Seite 2 von 4')).toBeVisible();
  await page.reload();
  await expect(count(page, 'Seite 2 von 4')).toBeVisible();
  await expect(current(page).locator('.textLayer')).toContainText('Ein anderer Blick');
});

test('keeps the document and page controls reachable when the library toggles', async ({ page }, info) => {
  const drawer = !info.project.name.startsWith('desktop');
  await openDemo(page);
  const library = page.getByRole('complementary', { name: 'Bibliothek' });
  const toggle = page.getByRole('button', { name: 'Bibliothek', exact: true });
  const spreadBefore = await current(page).locator('canvas').first().boundingBox();
  const controls = page.getByRole('group', { name: 'Seitennavigation' });
  await expect(controls.getByRole('button', { name: 'Nächste Seite' })).toBeVisible();
  if (drawer) {
    await expect(library).toHaveCount(0);
    await page.getByRole('button', { name: /Kapitel wählen/ }).click();
    await expect(library).toBeVisible();
    await expect(page.getByRole('main')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /Kapitel wählen/ })).toBeFocused();
  } else {
    await expect(library).toBeVisible();
    await toggle.click();
    await expect(library).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('button', { name: 'PDF hinzufügen', exact: true })).toBeVisible();
    const spreadAfter = await current(page).locator('canvas').first().boundingBox();
    expect(spreadAfter!.width).toBeGreaterThanOrEqual(spreadBefore!.width);
    await toggle.click();
    await expect(library).toBeVisible();
  }
  await expect(controls.getByRole('button', { name: 'Nächste Seite' })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('offers browser installation help when no native prompt is available', async ({ page }) => {
  // A local HTTP test on a nonstandard port can still be installable in Chromium;
  // suppress the event before the app hears it to exercise the other browser path.
  await page.addInitScript(() => window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true));
  await openDemo(page);
  await openDrawerIfNeeded(page);
  await page.getByRole('button', { name: 'App installieren' }).click();
  const dialog = page.getByRole('dialog', { name: 'Leseatelier installieren' });
  await expect(dialog).toContainText('Zum Home-Bildschirm');
  await expect(dialog).toContainText('vollständige Leseatelier-Website');
  await dialog.getByRole('button', { name: 'Fertig' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'App installieren' })).toBeFocused();
});

test('keeps the reading position on a tablet when rotating the display', async ({ page }, info) => {
  test.skip(info.project.name !== 'tablet-chromium', 'Covers tablet portrait and landscape layouts.');
  await openDemo(page);
  await next(page).click();
  await expect(current(page).locator('[data-rendered="true"]')).toHaveCount(1);
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(current(page).locator('[data-rendered="true"]')).toHaveCount(2);
  await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();
  await expect(current(page).locator('.textLayer')).toContainText('Der Aufbruch');
});

test('turns the book from either side on desktop and ignores drags or modified clicks', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop'), 'Desktop mouse navigation.');
  await openDemo(page);
  const left = () => current(page).locator('[data-side="left"]');
  const right = () => current(page).locator('[data-side="right"]');
  await left().click();
  await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
  await right().click({ modifiers: ['Shift'] });
  await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
  const box = (await right().boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + 35);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 35, { steps: 4 });
  await page.mouse.up();
  await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
  await right().click();
  await expect(current(page).locator('.textLayer').first()).toContainText('Am Waldrand');
  await left().click();
  await expect(current(page).locator('.textLayer').first()).toContainText('Wanderungen');

  await settings(page);
  await preference(page, 'Einzelseiten').check();
  await page.getByRole('button', { name: 'Fertig', exact: true }).click();
  const leaf = (await left().boundingBox())!;
  await left().click({ position: { x: leaf.width * .8, y: leaf.height * .5 } });
  await expect(current(page).locator('.textLayer')).toContainText('Der Aufbruch');
  await left().click({ position: { x: leaf.width * .2, y: leaf.height * .5 } });
  await expect(current(page).locator('.textLayer')).toContainText('Wanderungen');
});

test('keeps the dark interface while showing original PDF colors', async ({ page }) => {
  await openDemo(page);
  const pdf = current(page).locator('canvas').first();
  const paperColor = () => pdf.evaluate((canvas: HTMLCanvasElement) => {
    const [r, g, b, alpha] = canvas.getContext('2d')!.getImageData(8, 8, 1, 1).data;
    return alpha === 255 ? (r + g + b) / 3 : Number.NaN;
  });
  await expect.poll(paperColor).toBeGreaterThan(200);
  const original = await paperColor();
  await page.getByRole('button', { name: 'Dunkelmodus', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark');
  await expect.poll(paperColor).toBeLessThan(80);
  await settings(page);
  await preference(page, 'Dunkles Papier').uncheck();
  await page.getByRole('button', { name: 'Fertig', exact: true }).click();
  await expect.poll(paperColor).toBe(original);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'original');
  await expect(current(page).locator('[data-rendered="true"]').first()).toBeVisible();
  await expect.poll(paperColor).toBe(original);
});
