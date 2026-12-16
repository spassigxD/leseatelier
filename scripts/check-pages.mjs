import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const target = new URL(process.argv[2] ?? 'http://127.0.0.1:4179/leseatelier/');
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const mainPage = await page.goto(target.href);
  assert(mainPage?.ok(), `Could not open ${target.href}`);
  const spread = page.locator('[data-layer="current"]');
  await expect(page.getByRole('heading', { name: 'Wanderungen im Morgenlicht' })).toBeVisible();
  await expect(spread.locator('.textLayer').first()).toContainText('Wanderungen');

  const manifestUrl = new URL(await page.locator('link[rel="manifest"]').getAttribute('href'), target);
  assert.equal(manifestUrl.pathname, `${target.pathname}manifest.webmanifest`);
  const manifestResponse = await context.request.get(manifestUrl.href);
  assert(manifestResponse.ok(), 'Could not load the Pages PWA manifest');
  const manifest = await manifestResponse.json();
  assert.equal(manifest.display, 'standalone');
  for (const key of ['id', 'start_url', 'scope']) {
    assert.equal(new URL(manifest[key], manifestUrl).href, target.href);
  }
  assert.equal(manifest.icons.length, 3);
  for (const icon of manifest.icons) {
    const url = new URL(icon.src, manifestUrl);
    assert(url.href.startsWith(target.href), `Icon outside Pages base: ${url.href}`);
    const response = await context.request.get(url.href);
    assert(response.ok() && response.headers()['content-type']?.startsWith('image/png'), `Missing icon ${url.href}`);
  }

  const resources = ['beispiel/ueber-dem-tal.pdf', 'pdfjs/cmaps/UniJIS-UCS2-H.bcmap'];
  // A fresh worker downloads the full PDF.js precache before claiming the page.
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.scriptURL), {
    timeout: 60_000,
  }).toBe(new URL('sw.js', target).href);
  for (const resource of resources) {
    const url = new URL(resource, target).href;
    await expect.poll(() => page.evaluate(async (key) => (await caches.match(key, { ignoreSearch: true }))?.ok, url)).toBe(true);
  }
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Wanderungen im Morgenlicht' })).toBeVisible();
  const drawer = page.getByRole('button', { name: 'Bibliothek', exact: true });
  if (await drawer.getAttribute('aria-expanded') === 'false') await drawer.click();
  await page.getByRole('navigation', { name: 'Kapitel' }).getByRole('button', { name: /Über dem Tal/ }).click();
  await expect(spread.locator('.textLayer').first()).toContainText('Über dem Tal');
  const progress = page.getByRole('slider', { name: 'Lesefortschritt' });
  await expect(progress).toHaveValue('5');
  await progress.press('Home');
  await expect(progress).toHaveValue('1');
  await expect(spread.locator('.textLayer').first()).toContainText('Wanderungen');
  console.log(`Verified ${target.href}: real PDFs, PWA scope, offline chapter navigation and progress seeking.`);
} finally {
  await browser.close();
}
