import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const demoFile = (name: string) => fileURLToPath(new URL(`../public/beispiel/${name}.pdf`, import.meta.url));
const next = (page: Page) => page.getByRole('button', { name: 'Nächste Seite', exact: true });
const current = (page: Page) => page.locator('[data-layer="current"]');
const count = (page: Page, label: string) => page.getByRole('button', { name: `Zu Seite springen (${label})` });
const preference = (page: Page, name: string) => page.getByRole('switch', { name: new RegExp(name) });
const stage = (page: Page) => page.locator('.single-book');
const neighbor = (page: Page) => stage(page).locator('[data-single-revealed]');
const spreadBook = (page: Page) => page.locator('.spread-book');
const movingFace = (page: Page) => spreadBook(page).locator('[data-spread-face="front"]');

function touch(cdp: CDPSession, x: number, y: number) {
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', dx?: number, dy = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: dx === undefined ? [] : [{ x: Math.round(x + dx), y: Math.round(y + dy) }] });
  return { start: () => send('touchStart', 0), move: (dx: number, dy?: number) => send('touchMove', dx, dy),
    end: () => send('touchEnd'), cancel: () => send('touchCancel') };
}

async function displacement(page: Page) {
  return current(page).locator('.page-slot').evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41);
}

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

  if (!single) {
    // Observe the actual animation at launch; the short turn can finish
    // before successive Playwright round trips under a parallel browser run.
    await spreadBook(page).evaluate((book: HTMLElement) => {
      const observer = new MutationObserver(() => {
        const face = book.querySelector('[data-spread-face="front"]');
        const frames = face?.getAnimations().flatMap(({ effect }) =>
          effect instanceof KeyframeEffect ? effect.getKeyframes() : []);
        if (face?.querySelector('[data-pdf-page="2"][data-rendered="true"]')
          && frames?.some(({ transform }) => /^(rotatey|matrix3d)\(/i.test(String(transform)))) {
          book.dataset.testTurned = 'true';
          observer.disconnect();
        }
      });
      observer.observe(book, { attributes: true, subtree: true });
    });
  }
  await next(page).click();
  if (single) {
    await expect(stage(page)).toHaveAttribute('data-single-phase', 'settling');
    await expect(movingFace(page)).toHaveCount(0);
  } else {
    await expect(spreadBook(page)).toHaveAttribute('data-test-turned', 'true');
  }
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
  await expect(movingFace(page)).toHaveCount(0);
  await expect(page.locator('[data-single-phase], [data-single-revealed]')).toHaveCount(0);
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
  await expect(movingFace(page)).toHaveCount(0);
  await expect(page.locator('[data-single-phase], [data-single-revealed]')).toHaveCount(0);
});

test('imports, reorders, edits and deletes real local chapters, and reads them offline', async ({ page, context, browserName }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'The complete offline storage and edit scenario is run in Chromium.');
  await openDemo(page);
  const network: string[] = [];
  const origin = new URL(page.url()).origin;
  page.on('request', (request) => { if (!request.url().startsWith(`${origin}/`)) network.push(request.url()); });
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

test('follows a held touch both ways, reveals the prefetched page, and cancels without changing position', async ({ page, context }, info) => {
  test.skip(!['phone-chromium', 'tablet-chromium'].includes(info.project.name), 'Uses the Chromium touch input protocol.');
  await openDemo(page);
  const cdp = await context.newCDPSession(page);
  const bounds = (await current(page).locator('canvas').boundingBox())!;
  const forward = touch(cdp, bounds.x + bounds.width * .75, bounds.y + bounds.height * .5);
  await expect(stage(page).locator('[data-layer="neighbor"] [data-pdf-page="2"]')).toHaveAttribute('data-finished', 'true');
  await forward.start();
  await forward.move(-55, 2);
  await expect.poll(() => displacement(page)).toBe(-55);
  await expect(neighbor(page).locator('[data-pdf-page="2"] canvas')).toBeVisible();
  await expect(neighbor(page).locator('.textLayer')).toBeEmpty();
  await expect(neighbor(page)).toHaveAttribute('inert', '');
  await expect(count(page, 'Seite 1 von 8')).toBeVisible();
  await forward.move(-165, 4);
  await expect.poll(() => displacement(page)).toBe(-165);
  await forward.end();
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();
  await expect(current(page).locator('.textLayer')).toContainText('Der Aufbruch');

  const backward = touch(cdp, bounds.x + bounds.width * .25, bounds.y + bounds.height * .45);
  await backward.start();
  await backward.move(72);
  await expect.poll(() => displacement(page)).toBe(72);
  await expect(neighbor(page).locator('[data-pdf-page="1"] canvas')).toBeVisible();
  await backward.move(-35);
  await expect.poll(() => displacement(page)).toBe(-35);
  await expect(neighbor(page).locator('[data-pdf-page="3"] canvas')).toBeVisible();
  await backward.move(8);
  await expect.poll(() => displacement(page)).toBe(8);
  await backward.end();
  await expect(stage(page)).not.toHaveAttribute('data-single-phase', /.+/);
  await expect.poll(() => displacement(page)).toBe(0);
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();

  await backward.start();
  await backward.move(165);
  await expect.poll(() => displacement(page)).toBe(165);
  await backward.cancel();
  await expect(stage(page)).not.toHaveAttribute('data-single-phase', /.+/);
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();

  await backward.start();
  await backward.move(165);
  await expect(neighbor(page).locator('[data-pdf-page="1"] canvas')).toBeVisible();
  await backward.end();
  await expect(count(page, 'Seite 1 von 8')).toBeVisible();
  await page.reload();
  await expect(current(page).locator('.textLayer')).toContainText('Wanderungen');
});

for (const dark of [false, true]) {
  test(`follows landscape tablet touch and hands off unchanged ${dark ? 'dark' : 'light'} spread pixels`, async ({ page, context }, info) => {
    test.skip(info.project.name !== 'tablet-chromium', 'Uses landscape tablet emulation with Chromium touch and pixel sampling.');
    await page.setViewportSize({ width: 1180, height: 820 });
    await openDemo(page);
    if (dark) {
      await page.getByRole('button', { name: 'Dunkelmodus', exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark');
    }

    const book = spreadBook(page);
    const revealed = book.locator('[data-spread-revealed]');
    const bounds = (await book.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const pointY = bounds.y + bounds.height * .45;
    const forward = touch(cdp, bounds.x + bounds.width * .9, pointY);
    const nextLeaf = book.locator('[data-layer="neighbor"][data-display-key="aufbruch:3:true"] [data-finished="true"]');
    await expect(nextLeaf).toHaveCount(2);
    await watchForBlankSpread(page);

    await forward.start();
    await forward.move(-55);
    await expect(book).toHaveAttribute('data-turn', 'dragging');
    await expect(book).toHaveAttribute('data-direction', 'next');
    await expect.poll(async () => Math.round((await movingFace(page).boundingBox())!.width)).toBeCloseTo(bounds.width / 2 - 55, 0);
    await expect(revealed.locator('[data-pdf-page="4"] canvas')).toBeVisible();
    await expect(revealed.locator('.textLayer').first()).toBeEmpty();
    await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
    await forward.move(-172);
    await expect.poll(async () => Math.round((await movingFace(page).boundingBox())!.width)).toBeCloseTo(bounds.width / 2 - 172, 0);

    // Sample the browser's actual final animated frame, not just the raster.
    // Pause just before commit and compare both sides with the promoted DOM.
    await book.evaluate((node) => {
      const observer = new MutationObserver(() => {
        if ((node as HTMLElement).dataset.turn !== 'playing') return;
        const animations = Array.from(node.querySelectorAll('[data-spread-face]')).flatMap((face) => face.getAnimations());
        if (animations.length !== 2) return;
        for (const animation of animations) {
          animation.pause();
          animation.currentTime = Number(animation.effect!.getTiming().duration) - 1;
        }
        node.setAttribute('data-test-end-frame', 'true');
        observer.disconnect();
      });
      observer.observe(node, { attributes: true, attributeFilter: ['data-turn'] });
    });
    await forward.end();
    await expect(book).toHaveAttribute('data-test-end-frame', 'true');
    await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
    const future = await revealed.locator('[data-pdf-page="3"] canvas').elementHandle();
    const paper = async (position: number) => {
      const image = await page.screenshot({ scale: 'css', clip: {
        x: Math.round(bounds.x + bounds.width * position), y: Math.round(bounds.y + 42), width: 22, height: 8,
      } });
      return page.evaluate(async (data) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
        const pixels = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
        pixels.drawImage(bitmap, 0, 0);
        const rgba = pixels.getImageData(0, 0, bitmap.width, bitmap.height).data;
        return rgba.reduce((sum, channel, index) => sum + (index % 4 === 3 ? 0 : channel), 0) / (rgba.length * .75);
      }, [...image]);
    };
    const before = [await paper(.18), await paper(.64)];
    await book.evaluate((node) => node.querySelectorAll('[data-spread-face]').forEach((face) =>
      face.getAnimations().forEach((animation) => animation.finish())));
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();
    expect(await current(page).locator('[data-pdf-page="3"] canvas').evaluate((node, source) => node === source, future)).toBe(true);
    const after = [await paper(.18), await paper(.64)];
    expect(after[0]).toBeCloseTo(before[0], 0);
    expect(after[1]).toBeCloseTo(before[1], 0);
    expect(dark ? after[0] < 80 : after[0] > 200).toBe(true);
    await expect(book).not.toHaveAttribute('data-test-flashed', 'true');

    const backward = touch(cdp, bounds.x + bounds.width * .1, pointY);
    await backward.start();
    await backward.move(72);
    await expect(book).toHaveAttribute('data-direction', 'prev');
    await expect.poll(async () => Math.round((await movingFace(page).boundingBox())!.width)).toBeCloseTo(bounds.width / 2 - 72, 0);
    await expect(revealed.locator('[data-pdf-page="1"] canvas')).toBeVisible();
    await backward.move(8);
    await expect.poll(async () => Math.round((await movingFace(page).boundingBox())!.width)).toBeCloseTo(bounds.width / 2 - 8, 0);
    await backward.end();
    await expect(book).not.toHaveAttribute('data-turn', /.+/);
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();
    await page.reload();
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();

    await expect(book.locator('[data-layer="neighbor"][data-display-key="aufbruch:1:true"] [data-finished="true"]')).toHaveCount(2);
    await backward.start();
    await backward.move(160);
    await expect(book).toHaveAttribute('data-turn', 'dragging');
    await backward.cancel();
    await expect(book).not.toHaveAttribute('data-turn', /.+/);
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();

    const vertical = touch(cdp, bounds.x + bounds.width * .36, pointY);
    await vertical.start();
    await vertical.move(8, -150);
    await vertical.end();
    await expect(book).not.toHaveAttribute('data-turn', /.+/);
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();

    const first = { x: Math.round(bounds.x + bounds.width * .1), y: Math.round(pointY), id: 1 };
    const second = { x: first.x + 250, y: first.y + 42, id: 2 };
    const moved = { ...first, x: first.x + 97 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [moved] });
    await expect(book).toHaveAttribute('data-turn', 'dragging');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [moved, second] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(book).not.toHaveAttribute('data-turn', /.+/);
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();

    await backward.start();
    await backward.move(168);
    await expect(book).toHaveAttribute('data-direction', 'prev');
    await backward.end();
    await expect(count(page, 'Seite 1–2 von 8')).toBeVisible();
    await expect(current(page).locator('.textLayer').first()).toContainText('Wanderungen');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(book.locator('[data-layer="neighbor"]')).toHaveCount(0);
    await forward.start();
    await forward.move(-150);
    await expect(movingFace(page)).toHaveCount(0);
    await forward.end();
    await expect(count(page, 'Seite 3–4 von 8')).toBeVisible();
  });
}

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

test('shows correctly fitted mixed-aspect PDF pixels during a held turn and preserves the exact fit at commit', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'phone-chromium', 'Uses Chromium touch input and CSS-pixel screenshot sampling.');
  await openDemo(page);
  const document = await PDFDocument.create();
  document.addPage([580, 820]).drawRectangle({ x: 0, y: 0, width: 580, height: 820, color: rgb(.2, .4, .7) });
  document.addPage([820, 370]).drawRectangle({ x: 0, y: 0, width: 820, height: 370, color: rgb(.78, .31, .22) });
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Ein neues Buch' });
  await editor.locator('input[type=file]').setInputFiles({
    name: 'Hoch- und Querformat.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()),
  });
  await editor.getByRole('button', { name: 'Buch erstellen' }).click();
  const canvas = current(page).locator('canvas');
  await expect(current(page).locator('[data-rendered="true"]')).toBeVisible();
  const original = (await canvas.boundingBox())!;
  expect(original.width / original.height).toBeCloseTo(580 / 820, 2);
  await expect(stage(page).locator('[data-layer="neighbor"] [data-pdf-page="2"]')).toHaveAttribute('data-finished', 'true');
  const cdp = await context.newCDPSession(page);
  const drag = touch(cdp, original.x + original.width * .75, original.y + original.height * .5);
  await drag.start();
  await drag.move(-170);
  await expect.poll(() => displacement(page)).toBe(-170);
  const preview = (await neighbor(page).locator('canvas').boundingBox())!;
  expect(preview.width / preview.height).toBeCloseTo(820 / 370, 2);
  expect(preview.y).toBeGreaterThan(original.y);
  const sample = await page.screenshot({ scale: 'css', clip: {
    x: Math.floor(preview.x + preview.width * .8), y: Math.floor(preview.y + preview.height * .5), width: 1, height: 1,
  } });
  const pixel = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
    const context = new OffscreenCanvas(1, 1).getContext('2d')!;
    context.drawImage(bitmap, 0, 0);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  }, [...sample]);
  expect(pixel).toEqual([199, 79, 56, 255]);
  await drag.end();
  await expect(count(page, 'Seite 2 von 2')).toBeVisible();
  expect(await canvas.boundingBox()).toEqual(preview);

  // A two-finger gesture must not finish the horizontal turn owned by
  // the first finger. Chromium is free to handle it as a native pinch.
  await expect(stage(page).locator('[data-layer="neighbor"] [data-pdf-page="1"]')).toHaveAttribute('data-finished', 'true');
  const firstFinger = { x: 100, y: 380, id: 1 };
  const secondFinger = { x: 230, y: 420, id: 2 };
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [firstFinger] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...firstFinger, x: 157 }] });
  await expect.poll(() => displacement(page)).toBe(57);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...firstFinger, x: 157 }, secondFinger] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(stage(page)).not.toHaveAttribute('data-single-phase', /.+/);
  await expect(count(page, 'Seite 2 von 2')).toBeVisible();

  await page.getByRole('button', { name: 'Vorherige Seite', exact: true }).tap();
  await expect(count(page, 'Seite 1 von 2')).toBeVisible();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Vergrößern', exact: true }).tap();
  await expect.poll(() => canvas.evaluate((node) => node.clientHeight)).toBeGreaterThan(original.height * 1.9);
  const vertical = touch(cdp, 190, 580);
  await vertical.start();
  await vertical.move(4, -85);
  await vertical.move(4, -200);
  await vertical.end();
  await expect.poll(() => page.locator('.reader-viewport').evaluate((node) => node.scrollTop)).toBeGreaterThan(80);
  await expect(count(page, 'Seite 1 von 2')).toBeVisible();
});

test('keeps the existing PDF visible while a cold chapter loads, and invalidates a held turn on resize', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'phone-chromium', 'Uses an intercepted network PDF and Chromium touch input.');
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let requested = false;
  await page.route('**/beispiel/ueber-dem-tal.pdf', async (route) => {
    requested = true;
    await held;
    await route.continue();
  });
  await openDemo(page);
  await count(page, 'Seite 1 von 8').click();
  await page.getByRole('spinbutton').fill('4');
  await page.getByRole('button', { name: 'Los', exact: true }).click();
  await expect(current(page).locator('[data-pdf-page="4"][data-rendered="true"]')).toBeVisible();
  await expect.poll(() => requested).toBe(true);
  const cdp = await context.newCDPSession(page);
  const drag = touch(cdp, 300, 410);
  try {
    await drag.start();
    await drag.move(-170);
    await expect(stage(page)).toHaveAttribute('data-single-phase', 'tracking');
    await expect(neighbor(page)).toHaveCount(0);
    await expect.poll(() => displacement(page)).toBe(0);
    await drag.end();
    await expect(stage(page)).toHaveAttribute('data-single-phase', 'waiting');
    await expect(count(page, 'Seite 4 von 8')).toBeVisible();
    await watchForBlankSpread(page);
  } finally { release(); }
  await expect(count(page, 'Seite 5 von 8')).toBeVisible();
  await expect(current(page).locator('.textLayer')).toContainText('Über dem Tal');
  await expect(stage(page)).not.toHaveAttribute('data-test-flashed', 'true');

  await expect(stage(page).locator('[data-layer="neighbor"] [data-chapter-id="tal"][data-pdf-page="2"]')).toHaveAttribute('data-finished', 'true');
  await drag.start();
  await drag.move(-170);
  await expect(neighbor(page).locator('canvas')).toBeVisible();
  await page.setViewportSize({ width: 430, height: 910 });
  await expect(stage(page)).not.toHaveAttribute('data-single-phase', /.+/);
  await drag.end();
  await expect(count(page, 'Seite 5 von 8')).toBeVisible();
  await expect.poll(() => displacement(page)).toBe(0);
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

test('shares the single-page slide between desktop clicks and keys, and handles rapid input without losing selection', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop'), 'Desktop mouse and keyboard sequences.');
  await openDemo(page);
  await page.getByRole('button', { name: 'Einzelseite', exact: true }).click();
  await expect(stage(page).locator('[data-layer="neighbor"] [data-pdf-page="2"]')).toHaveAttribute('data-finished', 'true');
  const canvas = (await current(page).locator('canvas').boundingBox())!;
  await page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('.single-book')!;
    const chapter = document.querySelector<HTMLButtonElement>('.chapters-nav button')!;
    const observer = new MutationObserver(() => {
      if (stage.dataset.singlePhase !== 'settling') return;
      observer.disconnect();
      // Re-select the active chapter while a turn is in flight: the
      // explicit seek to the same page still has to discard that turn.
      chapter.click();
      stage.dataset.testSought = 'true';
    });
    observer.observe(stage, { attributes: true, attributeFilter: ['data-single-phase'] });
  });
  await page.mouse.click(canvas.x + canvas.width * .86, canvas.y + 32);
  await expect(stage(page)).toHaveAttribute('data-test-sought', 'true');
  await expect(stage(page)).not.toHaveAttribute('data-single-phase', /.+/);
  await expect(count(page, 'Seite 1 von 8')).toBeVisible();

  await page.mouse.click(canvas.x + canvas.width * .86, canvas.y + 32);
  await expect(stage(page)).toHaveAttribute('data-single-phase', 'settling');
  await expect(stage(page)).toHaveAttribute('data-single-direction', 'next');
  await page.keyboard.press('ArrowRight');
  await expect(count(page, 'Seite 3 von 8')).toBeVisible();
  await expect(current(page).locator('.textLayer')).toContainText('Am Waldrand');

  await page.keyboard.press('ArrowLeft');
  await expect(stage(page)).toHaveAttribute('data-single-direction', 'prev');
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();
  const title = current(page).getByText('Der Aufbruch', { exact: true });
  await title.dblclick({ position: { x: 6, y: 6 } });
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Der');
  await page.keyboard.press('ArrowRight');
  await expect(count(page, 'Seite 2 von 8')).toBeVisible();
  await expect(stage(page)).not.toHaveAttribute('data-single-phase', /.+/);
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
