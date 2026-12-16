import { expect, test, type Locator } from '@playwright/test';
import { makeColorProof } from './fixtures/color-paper';

type Point = [number, number];
const sample = (canvas: Locator, points: Point[]) => canvas.evaluate((node: HTMLCanvasElement, marks) => {
  const context = node.getContext('2d')!;
  return marks.map(([x, y]) => Array.from(context.getImageData(
    Math.floor(x * node.width / 528), Math.floor((672 - y) * node.height / 672), 1, 1,
  ).data));
}, points);

const textRange = (canvas: Locator) => canvas.evaluate((node: HTMLCanvasElement) => {
  const width = node.width / 528;
  const height = node.height / 672;
  const values = node.getContext('2d')!.getImageData(46 * width, 54 * height, 302 * width, 42 * height).data;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i += 4) {
    const luminance = (values[i] + values[i + 1] + values[i + 2]) / 3;
    min = Math.min(min, luminance);
    max = Math.max(max, luminance);
  }
  return [min, max];
});

test('darkens paper and lightens text without recoloring photos, vector fills or scanned pages', async ({ page }, info) => {
  test.skip(!info.project.name.startsWith('desktop'), 'Samples a two-page proof PDF and its desktop turn.');
  await page.goto('/');
  await page.getByRole('button', { name: 'PDF hinzufügen', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Ein neues Buch' });
  await editor.locator('input[type=file]').setInputFiles({
    name: 'Farbtafeln.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await makeColorProof()),
  });
  await editor.getByRole('button', { name: 'Buch erstellen' }).click();
  const book = page.locator('.spread-book');
  const canvas = (number: number, layer = 'current') => book.locator(`[data-layer="${layer}"] [data-pdf-page="${number}"][data-finished="true"] canvas`);
  const left = canvas(1);
  const right = canvas(2);
  const scan = canvas(3, 'neighbor');
  const paper: Point = [40, 630];
  const raster: Point[] = [[100, 446], [376, 428], [330, 373]];
  const vector: Point[] = [[100, 294], [240, 329], [385, 375], [70, 173], [94, 173]];
  const scanPoints: Point[] = [[45, 654], [401, 502], [184, 159], [275, 288]];
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  await expect(scan).toBeAttached();
  const rasterOriginal = await sample(left, raster);
  const vectorOriginal = await sample(right, vector);
  const scannedOriginal = await sample(scan, scanPoints);
  expect(new Set(rasterOriginal.map((pixel) => pixel.join(','))).size).toBe(3);
  expect(new Set(vectorOriginal.map((pixel) => pixel.join(','))).size).toBe(5);
  for (const [r, g, b] of vectorOriginal.slice(0, 3)) {
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeGreaterThan(50);
  }
  expect((await textRange(left))[0]).toBeLessThan(80);

  await page.getByRole('button', { name: 'Dunkelmodus', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark');
  await expect.poll(() => sample(left, [paper])).toEqual([[36, 35, 33, 255]]);
  await expect.poll(() => sample(right, [paper])).toEqual([[36, 35, 33, 255]]);
  expect((await textRange(left))[1]).toBeGreaterThan(185);
  expect(await sample(left, raster)).toEqual(rasterOriginal);
  expect(await sample(right, vector)).toEqual(vectorOriginal);
  expect(await sample(scan, scanPoints)).toEqual(scannedOriginal);

  // Hold a late frame of the real turn so both its painted back and final
  // handoff can be sampled even when browser test workers are contending.
  await book.evaluate((node) => {
    const observer = new MutationObserver(() => {
      if (node.getAttribute('data-turn') !== 'playing') return;
      const animations = Array.from(node.querySelectorAll('[data-spread-face]')).flatMap((face) => face.getAnimations());
      if (animations.length !== 2) return;
      observer.disconnect();
      for (const animation of animations) {
        animation.pause();
        animation.currentTime = Number(animation.effect?.getComputedTiming().duration) * .8;
      }
    });
    observer.observe(node, { attributes: true, subtree: true });
  });
  await page.getByRole('button', { name: 'Nächste Seite', exact: true }).click();
  await expect(book).toHaveAttribute('data-turn', 'playing');
  await expect(book.locator('[data-spread-face="back"] [data-pdf-page="3"]')).toBeVisible();
  expect(await sample(book.locator('[data-spread-face="back"] canvas'), scanPoints)).toEqual(scannedOriginal);
  await book.evaluate((node) => node.querySelectorAll('[data-spread-face]')
    .forEach((face) => face.getAnimations().forEach((animation) => animation.play())));
  await expect(page.getByRole('button', { name: 'Zu Seite springen (Seite 3–4 von 4)' })).toBeVisible();
  expect(await sample(canvas(3), scanPoints)).toEqual(scannedOriginal);
  expect(await sample(canvas(4), [paper])).toEqual([[36, 35, 33, 255]]);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-paper', 'dark');
  expect(await sample(canvas(3), scanPoints)).toEqual(scannedOriginal);

  await page.getByRole('button', { name: 'Leseeinstellungen', exact: true }).click();
  await page.getByRole('switch', { name: /Dunkles Papier/ }).uncheck();
  await page.getByRole('button', { name: 'Fertig', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => sample(canvas(4), [paper])).toEqual([[255, 255, 255, 255]]);
});
