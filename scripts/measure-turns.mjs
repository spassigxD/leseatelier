import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: !process.argv.includes('--headed') });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(process.env.READER_URL || 'http://127.0.0.1:4173/');
  await page.waitForFunction(() => document.querySelectorAll('[data-layer="current"] [data-finished="true"]').length === 2);

  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Dunkelmodus', exact: true }).click();
    const measurements = [];
    for (const direction of ['next', 'next', 'next', 'prev', 'prev', 'prev']) {
      // Give the real reader a reading pause in which it can warm its neighbors.
      await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 375)));
      await page.evaluate(() => {
        const book = document.querySelector('.book');
        const measure = { timestamps: [], started: 0, ended: 0, clicked: 0 };
        window.turnMeasurement = measure;
        book.addEventListener('click', () => { measure.clicked = performance.now(); }, { capture: true, once: true });
        const captureFrame = (now) => {
          if (measure.ended) return;
          measure.timestamps.push(now);
          requestAnimationFrame(captureFrame);
        };
        const start = (event) => {
          if (!event.target.classList.contains('turn-sheet')) return;
          book.removeEventListener('animationstart', start);
          measure.started = performance.now();
          requestAnimationFrame(captureFrame);
        };
        const end = (event) => {
          if (!event.target.classList.contains('turn-sheet')) return;
          book.removeEventListener('animationend', end);
          measure.ended = performance.now();
        };
        book.addEventListener('animationstart', start);
        book.addEventListener('animationend', end);
      });
      await page.locator(`[data-layer="current"] [data-side="${direction === 'next' ? 'right' : 'left'}"]`).click();
      await page.waitForFunction(() => window.turnMeasurement.ended > 0);
      measurements.push(await page.evaluate(() => window.turnMeasurement));
    }

    const intervals = measurements.flatMap(({ timestamps }) => timestamps.slice(1).map((value, i) => value - timestamps[i])).sort((a, b) => a - b);
    const percentile = (array, ratio) => array[Math.ceil(array.length * ratio) - 1].toFixed(1);
    const delays = measurements.map(({ started, clicked }) => started - clicked).sort((a, b) => a - b);
    console.log(JSON.stringify({
      theme,
      turns: measurements.length,
      frameIntervals: intervals.length,
      averageFps: (1000 * intervals.length / intervals.reduce((sum, duration) => sum + duration, 0)).toFixed(1),
      frameP95Ms: percentile(intervals, .95),
      longestFrameMs: percentile(intervals, 1),
      intervalsAbove25Ms: intervals.filter((value) => value > 25).length,
      clickToAnimationMedianMs: percentile(delays, .5),
      clickToAnimationMaxMs: percentile(delays, 1),
    }));
  }
} finally {
  await browser.close();
}
