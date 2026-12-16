import { expect, test, type Locator, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { readFile } from 'node:fs/promises';

const reader = (page: Page) => page.getByRole('region', { name: 'PDF-Leseansicht' });
const leaf = (page: Page, number: number) => page.locator(`[data-layer="current"] [data-pdf-page="${number}"]`);
const progress = (page: Page, label: string) => page.getByRole('button', { name: `Zu Seite springen (${label})` });
const layout = (page: Page, name: string) => page.getByRole('group', { name: 'Seitenansicht' }).getByRole('button', { name, exact: true });

async function open(page: Page) {
  await page.goto('/');
  await expect(leaf(page, 1).locator('.textLayer')).toHaveAttribute('data-text', 'available');
}

async function chapter(page: Page, title: string) {
  const library = page.getByRole('button', { name: 'Bibliothek', exact: true });
  if (await library.getAttribute('aria-expanded') === 'false') await library.click();
  await page.getByRole('navigation', { name: 'Kapitel' }).getByRole('button', { name: new RegExp(title) }).click();
}

async function notes(page: Page) {
  await page.getByRole('button', { name: 'Seitennotizen und Markierungen' }).click();
  const dialog = page.getByRole('dialog', { name: 'Notizen & Markierungen' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function saveNote(dialog: Locator, text: string) {
  await dialog.getByRole('textbox', { name: 'Seitennotiz' }).fill(text);
  await dialog.getByRole('button', { name: 'Notiz speichern' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Notiz gespeichert.');
}

async function close(dialog: Locator) {
  await dialog.getByRole('button', { name: 'Schließen', exact: true }).click();
}

async function wordBox(span: Locator, start: number, end: number) {
  await span.scrollIntoViewIfNeeded();
  return span.evaluate((element, [first, last]) => {
    const range = new Range();
    range.setStart(element.firstChild!, first);
    range.setEnd(element.firstChild!, last);
    return range.getBoundingClientRect().toJSON() as { x: number; y: number; width: number; height: number };
  }, [start, end]);
}

async function verifyHighlightAligned(mark: Locator, span: Locator) {
  const expected = await wordBox(span, 0, 'Der Aufbruch'.length);
  const saved = (await mark.boundingBox())!;
  expect(saved.x).toBeCloseTo(expected.x, 0);
  expect(Math.abs(saved.y - expected.y)).toBeLessThan(3);
  expect(Math.abs(saved.width - expected.width)).toBeLessThan(3);
  expect(Math.abs(saved.height - expected.height)).toBeLessThan(3);
}

test('creates, edits and deletes local notes without leaking across PDF pages or chapters', async ({ page }) => {
  await open(page);
  let dialog = await notes(page);
  const double = await dialog.getByRole('button', { name: 'Seite 2', exact: true }).isVisible();
  await saveNote(dialog, 'Das ist die erste PDF-Seite.');
  if (double) await dialog.getByRole('button', { name: 'Seite 2', exact: true }).click();
  else {
    await close(dialog);
    await page.getByRole('button', { name: 'Nächste Seite', exact: true }).click();
    await expect(leaf(page, 2)).toBeVisible();
    dialog = await notes(page);
  }
  await expect(dialog).toContainText('Der Aufbruch · PDF-Seite 2');
  await expect(dialog.getByRole('textbox')).toHaveValue('');
  await saveNote(dialog, 'Notiz für die zweite PDF-Seite.');
  await close(dialog);
  await chapter(page, 'Über dem Tal');
  await expect(leaf(page, 1)).toHaveAttribute('data-chapter-id', 'tal');
  dialog = await notes(page);
  await expect(dialog.getByRole('textbox')).toHaveValue('');
  await saveNote(dialog, 'Eigene Notiz im zweiten Kapitel.');
  await close(dialog);
  await page.reload();
  await expect(leaf(page, 1)).toHaveAttribute('data-chapter-id', 'tal');
  dialog = await notes(page);
  await expect(dialog.getByRole('textbox')).toHaveValue('Eigene Notiz im zweiten Kapitel.');
  await close(dialog);
  await chapter(page, 'Der Aufbruch');
  await expect(leaf(page, 1)).toHaveAttribute('data-chapter-id', 'aufbruch');
  dialog = await notes(page);
  await expect(dialog.getByRole('textbox')).toHaveValue('Das ist die erste PDF-Seite.');
  await saveNote(dialog, 'Überarbeitete Notiz.');
  await close(dialog);
  await page.reload();
  dialog = await notes(page);
  await expect(dialog.getByRole('textbox')).toHaveValue('Überarbeitete Notiz.');
  await dialog.getByRole('button', { name: 'Notiz löschen' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Notiz gelöscht.');
  await close(dialog);
  await page.reload();
  dialog = await notes(page);
  await expect(dialog.getByRole('textbox')).toHaveValue('');
  if (double) await dialog.getByRole('button', { name: 'Seite 2', exact: true }).click();
  else {
    await close(dialog);
    await page.getByRole('button', { name: 'Nächste Seite', exact: true }).click();
    await expect(leaf(page, 2)).toBeVisible();
    dialog = await notes(page);
  }
  await expect(dialog.getByRole('textbox')).toHaveValue('Notiz für die zweite PDF-Seite.');
});

test('marks actual text by mouse and keeps geometry through layout, dark mode and reload', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop'), 'Desktop mouse selection and an even-numbered page in a spread.');
  await open(page);
  await progress(page, 'Seite 1–2 von 8').click();
  await page.getByRole('spinbutton', { name: 'Seite eingeben' }).fill('2');
  await page.getByRole('button', { name: 'Los', exact: true }).click();
  const title = leaf(page, 2).getByText('Der Aufbruch', { exact: true });
  const mark = leaf(page, 2).locator('[data-highlight] rect');
  const firstGlyph = await wordBox(title, 0, 1);
  const lastGlyph = await wordBox(title, 'Der Aufbruc'.length, 'Der Aufbruch'.length);
  const y = firstGlyph.y + firstGlyph.height / 2;
  await page.mouse.move(firstGlyph.x + firstGlyph.width * .25, y);
  await page.mouse.down();
  await page.mouse.move(lastGlyph.x + lastGlyph.width * .75, y, { steps: 9 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('Der Aufbruch');
  await expect(progress(page, 'Seite 1–2 von 8')).toBeVisible();
  await page.getByRole('button', { name: 'Markierung speichern' }).click();
  await expect(mark).toHaveCount(1);
  await expect(leaf(page, 1).locator('[data-highlight]')).toHaveCount(0);
  await verifyHighlightAligned(mark, title);

  const spreadWidth = (await leaf(page, 2).locator('canvas').boundingBox())!.width;
  await layout(page, 'Einzelseite').click();
  await expect(progress(page, 'Seite 2 von 8')).toBeVisible();
  await expect(reader(page)).toHaveAttribute('data-double', 'false');
  const canvas = leaf(page, 2).locator('canvas');
  await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0).toBeGreaterThan(spreadWidth * 1.15);
  await verifyHighlightAligned(mark, title);
  const lightFill = await mark.evaluate((element) => getComputedStyle(element).fill);
  await page.getByRole('button', { name: 'Dunkelmodus', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark');
  await expect.poll(() => mark.evaluate((element) => getComputedStyle(element).fill)).not.toBe(lightFill);
  await verifyHighlightAligned(mark, title);
  await page.reload();
  await expect(progress(page, 'Seite 2 von 8')).toBeVisible();
  await expect(layout(page, 'Einzelseite')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark');
  await verifyHighlightAligned(mark, title);
  await layout(page, 'Doppelseite').click();
  await expect(progress(page, 'Seite 1–2 von 8')).toBeVisible();
  await verifyHighlightAligned(mark, title);
  const dialog = await notes(page);
  await expect(dialog).toContainText('PDF-Seite 2');
  await expect(dialog.getByRole('button', { name: 'Markierung löschen: Der Aufbruch' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Markierung löschen: Der Aufbruch' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Markierung gelöscht.');
  await close(dialog);
  await page.reload();
  await expect(layout(page, 'Doppelseite')).toHaveAttribute('aria-pressed', 'true');
  await expect(title).toBeVisible();
  await expect(mark).toHaveCount(0);
});

test('marks a word range with touch and restores normal reading controls', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('phone'), 'Covers Chromium and WebKit touch word selection.');
  await open(page);
  await page.getByRole('button', { name: 'Nächste Seite', exact: true }).tap();
  const title = leaf(page, 2).getByText('Der Aufbruch', { exact: true });
  await expect(title).toBeVisible();
  await page.getByRole('button', { name: 'Text markieren', exact: true }).tap();
  await expect(reader(page)).toHaveAttribute('data-marking', 'true');
  for (const [start, end] of [[0, 3], [4, 12]]) {
    const rect = await wordBox(title, start, end);
    await page.touchscreen.tap(rect.x + rect.width * .55, rect.y + rect.height / 2);
  }
  await expect(leaf(page, 2).locator('[data-highlight-draft] rect')).toHaveCount(1);
  await expect(progress(page, 'Seite 2 von 8')).toBeVisible();
  await page.getByRole('button', { name: 'Markierung speichern' }).tap();
  await expect(reader(page)).toHaveAttribute('data-marking', 'false');
  await page.reload();
  await verifyHighlightAligned(leaf(page, 2).locator('[data-highlight] rect'), title);
  const dialog = await notes(page);
  await expect(dialog.getByRole('button', { name: 'Markierung löschen: Der Aufbruch' })).toBeVisible();
  await close(dialog);
  await page.getByRole('button', { name: 'Nächste Seite', exact: true }).tap();
  await expect(progress(page, 'Seite 3 von 8')).toBeVisible();
});

test('keeps the preferred tablet layout and an exact page through orientation changes', async ({ page }, info) => {
  test.skip(info.project.name !== 'tablet-chromium', 'Covers tablet portrait fallback and landscape manual switching.');
  await open(page);
  await page.getByRole('button', { name: 'Nächste Seite', exact: true }).click();
  await expect(progress(page, 'Seite 2 von 8')).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(progress(page, 'Seite 1–2 von 8')).toBeVisible();
  await layout(page, 'Einzelseite').click();
  await expect(progress(page, 'Seite 2 von 8')).toBeVisible();
  await page.setViewportSize({ width: 820, height: 1180 });
  await expect(layout(page, 'Doppelseite')).toHaveCount(0);
  await expect(leaf(page, 2).locator('.textLayer')).toHaveAttribute('data-text', 'available');
  await page.reload();
  await page.setViewportSize({ width: 1180, height: 820 });
  await expect(layout(page, 'Einzelseite')).toHaveAttribute('aria-pressed', 'true');
  await expect(progress(page, 'Seite 2 von 8')).toBeVisible();
  await layout(page, 'Doppelseite').click();
  await expect(progress(page, 'Seite 1–2 von 8')).toBeVisible();
  await chapter(page, 'Über dem Tal');
  await expect(progress(page, 'Seite 5–6 von 8')).toBeVisible();
  await layout(page, 'Einzelseite').click();
  await expect(progress(page, 'Seite 5 von 8')).toBeVisible();
});

test('explains image-only PDFs, keeps their notes offline and removes data with deleted chapters', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Local import, image-only PDF, offline storage and chapter removal.');
  await open(page);
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Ein neues Buch' });
  const pdf = await PDFDocument.create();
  const png = await pdf.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=', 'base64'));
  pdf.addPage([600, 800]).drawImage(png, { x: 40, y: 40, width: 520, height: 720 });
  await editor.locator('input[type=file]').setInputFiles([
    { name: 'Scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) },
    { name: 'der-aufbruch.pdf', mimeType: 'application/pdf', buffer: await readFile(new URL('../public/beispiel/der-aufbruch.pdf', import.meta.url)) },
  ]);
  await editor.getByRole('button', { name: 'Buch erstellen' }).click();
  await expect(leaf(page, 1).locator('.textLayer')).toHaveAttribute('data-text', 'empty');
  await page.getByRole('button', { name: 'Text markieren', exact: true }).click();
  await expect(page.getByText('Diese Seite enthält keinen auswählbaren Text.', { exact: false })).toBeVisible();
  await expect(reader(page)).toHaveAttribute('data-marking', 'false');

  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await context.setOffline(true);
  const dialog = await notes(page);
  await saveNote(dialog, 'Eine Notiz trotz fehlender Textschicht.');
  await close(dialog);
  await page.reload();
  const reloaded = await notes(page);
  await expect(reloaded.getByRole('textbox')).toHaveValue('Eine Notiz trotz fehlender Textschicht.');
  await close(reloaded);
  await page.getByRole('button', { name: 'Buch bearbeiten' }).click();
  await page.getByRole('button', { name: 'Kapitel 1 entfernen' }).click();
  await page.getByRole('button', { name: 'Änderungen speichern' }).click();
  await expect(leaf(page, 1).locator('.textLayer')).toHaveAttribute('data-text', 'available');
  const remaining = await notes(page);
  await expect(remaining.getByRole('textbox')).toHaveValue('');
  await expect.poll(() => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const request = indexedDB.open('leseatelier');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const count = db.transaction('annotations').objectStore('annotations').count();
      count.onerror = () => { db.close(); reject(count.error); };
      count.onsuccess = () => { db.close(); resolve(count.result); };
    };
  }))).toBe(0);
});

test('upgrades the old local database without losing files, settings or reading position', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'Covers upgrading the exact prior IndexedDB schema.');
  const legacy = await context.newPage();
  await legacy.route('**/legacy-seed', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Legacy storage fixture</title>' }));
  await legacy.goto('/legacy-seed');
  await legacy.evaluate(async () => {
    const bytes = await (await fetch('/beispiel/ueber-dem-tal.pdf')).arrayBuffer();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('leseatelier', 1);
      request.onerror = () => reject(request.error);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore('books', { keyPath: 'id' }).put({
          id: 'existing', title: 'Vorhandenes Buch', created: 1,
          chapters: [{ id: 'local', title: 'Vorhandenes Kapitel', filename: 'ueber-dem-tal.pdf', pages: 4 }],
        });
        db.createObjectStore('files').put(bytes, 'local');
        db.createObjectStore('positions').put({ chapterId: 'local', page: 2 }, 'existing');
        const state = db.createObjectStore('state');
        state.put('existing', 'selected');
        state.put({ dark: true, darkPaper: false, animation: false, singlePage: true }, 'settings');
      };
      request.onsuccess = () => {
        // Keep the connection alive like a tab running the previous reader.
        Object.defineProperty(window, 'legacyConnection', { value: request.result });
        resolve();
      };
    });
  });
  await page.goto('/');
  await expect(page.getByText('Schließe ältere Leseatelier-Tabs oder App-Fenster', { exact: false })).toBeVisible();
  await legacy.close();
  await expect(page.getByRole('heading', { name: 'Vorhandenes Buch' })).toBeVisible();
  await expect(progress(page, 'Seite 2 von 4')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(leaf(page, 2).locator('.textLayer')).toContainText('Ein anderer Blick');
  const dialog = await notes(page);
  await saveNote(dialog, 'Notiz zu einem vorhandenen Buch.');
});
