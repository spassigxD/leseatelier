import { chromium, devices } from 'playwright';

const browser = await chromium.launch({ headless: !process.argv.includes('--headed') });
const url = process.env.READER_URL || 'http://127.0.0.1:4173/';
const percentile = (samples, ratio) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * ratio) - 1].toFixed(1)) : null;
};

async function measureSingle(input) {
  const phone = input === 'touch';
  const page = await browser.newPage(phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(url);
    if (!phone) await page.getByRole('group', { name: 'Seitenansicht' }).getByRole('button', { name: 'Einzelseite' }).click();
    const cdp = phone ? await page.context().newCDPSession(page) : undefined;
    const turns = [];
    for (const [index, direction] of ['next', 'next', 'next', 'prev', 'prev', 'prev'].entries()) {
      const current = [1, 2, 3, 4, 3, 2][index];
      const target = direction === 'next' ? current + 1 : current - 1;
      await page.locator(`[data-layer="neighbor"] [data-pdf-page="${target}"][data-finished="true"]`).waitFor({ state: 'attached' });
      await page.locator(`[data-layer="current"] [data-pdf-page="${current}"][data-finished="true"]`).waitFor();
      await page.evaluate(({ input, target }) => {
        const stage = document.querySelector('.single-book');
        const leaf = stage.querySelector('[data-layer="current"] .page-slot');
        const measure = { frames: [], inputAt: 0, releaseAt: 0, movedAt: 0, settledAt: 0 };
        window.turnMeasurement = measure;
        const markInput = (event) => {
          if (input === 'touch' && event.pointerType !== 'touch') return;
          measure.inputAt = event.timeStamp;
          if (input !== 'touch') measure.releaseAt = event.timeStamp;
          window.removeEventListener(trigger, markInput, true);
        };
        const trigger = input === 'touch' ? 'pointermove' : input === 'keys' ? 'keydown' : 'click';
        window.addEventListener(trigger, markInput, true);
        if (input === 'touch') window.addEventListener('pointerup', (event) => { measure.releaseAt = event.timeStamp; }, { once: true, capture: true });
        const frame = (timestamp) => {
          if (measure.inputAt) {
            const x = new DOMMatrixReadOnly(getComputedStyle(leaf).transform).m41;
            if (Math.abs(x) > 1 && !measure.movedAt) measure.movedAt = performance.now();
            if (measure.movedAt) measure.frames.push(timestamp);
            if (measure.movedAt && stage.querySelector(`[data-layer="current"] [data-pdf-page="${target}"]`) && !stage.dataset.singlePhase) {
              measure.settledAt = performance.now();
              return;
            }
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }, { input, target });

      const box = await page.locator('[data-layer="current"] canvas').boundingBox();
      const sign = direction === 'next' ? -1 : 1;
      const x = Math.round(box.x + box.width * (sign === -1 ? .75 : .25));
      const y = Math.round(box.y + box.height * .5);
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (const distance of [25, 50, 75, 100, 125, 150]) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + sign * distance, y }] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else if (input === 'keys') await page.keyboard.press(sign === -1 ? 'ArrowRight' : 'ArrowLeft');
      else await page.mouse.click(x, Math.round(box.y + 32));
      await page.waitForFunction(() => window.turnMeasurement?.settledAt > 0);
      turns.push(await page.evaluate(() => window.turnMeasurement));
    }

    console.log(JSON.stringify({
      mode: phone ? 'Pixel 7 touch emulation (CDP)' : `desktop single (${input})`,
      browser: browser.version(),
      turns: turns.length,
      inputToMotionMedianMs: percentile(turns.map((t) => t.movedAt - t.inputAt), .5),
      inputToMotionP95Ms: percentile(turns.map((t) => t.movedAt - t.inputAt), .95),
      releaseToSettledMedianMs: percentile(turns.map((t) => t.settledAt - t.releaseAt), .5),
      releaseToSettledP95Ms: percentile(turns.map((t) => t.settledAt - t.releaseAt), .95),
      cadenceSource: 'main-thread requestAnimationFrame, not compositor presentation or recording FPS',
      ...(phone && { drag: cadence(turns, (turn, timestamp) => timestamp < turn.releaseAt) }),
      settle: cadence(turns, (turn, timestamp) => timestamp >= turn.releaseAt),
    }));
  } finally { await page.close(); }
}

function cadence(turns, keep) {
  const intervals = turns.flatMap((turn) => {
    const frames = turn.frames.filter((timestamp) => keep(turn, timestamp));
    return frames.slice(1).map((value, i) => value - frames[i]);
  });
  return {
    intervals: intervals.length,
    averageHz: intervals.length ? Number((1000 * intervals.length / intervals.reduce((sum, duration) => sum + duration, 0)).toFixed(1)) : null,
    p95Ms: percentile(intervals, .95),
    longestMs: percentile(intervals, 1),
    above25Ms: intervals.filter((value) => value > 25).length,
  };
}

async function measureSpread(input) {
  const touch = input === 'touch';
  const page = await browser.newPage(touch
    ? { ...devices['Pixel Tablet'], viewport: { width: 1180, height: 820 } }
    : { viewport: { width: 1440, height: 900 } });
  const cdp = touch ? await page.context().newCDPSession(page) : undefined;
  await page.goto(url);

  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await page.getByRole('button', { name: 'Dunkelmodus', exact: true }).click();
    const turns = [];
    for (const [index, target] of ['aufbruch:3:true', 'tal:1:true', 'tal:3:true', 'tal:1:true', 'aufbruch:3:true', 'aufbruch:1:true'].entries()) {
      const direction = index < 3 ? 'next' : 'prev';
      await page.waitForFunction((key) => document.querySelectorAll(`[data-layer="neighbor"][data-display-key="${key}"] [data-finished="true"]`).length === 2, target);
      await page.evaluate(({ target, touch }) => {
        const stage = document.querySelector('.spread-book');
        const measure = { frames: [], inputAt: 0, releaseAt: 0, movedAt: 0, settledAt: 0 };
        window.turnMeasurement = measure;
        window.addEventListener(touch ? 'pointermove' : 'click', (event) => {
          measure.inputAt = event.timeStamp;
          if (!touch) measure.releaseAt = event.timeStamp;
        }, { capture: true, once: true });
        if (touch) window.addEventListener('pointerup', (event) => { measure.releaseAt = event.timeStamp; }, { once: true, capture: true });
        const frame = (timestamp) => {
          if (measure.inputAt) {
            const face = stage.querySelector('[data-spread-face="front"]');
            if (!measure.movedAt && face && Math.abs(new DOMMatrixReadOnly(getComputedStyle(face).transform).m11 - 1) > .003) {
              measure.movedAt = performance.now();
            }
            if (measure.movedAt) measure.frames.push(timestamp);
            if (measure.movedAt && stage.querySelector(`[data-layer="current"][data-display-key="${target}"]`) && !stage.dataset.turn) {
              measure.settledAt = performance.now();
              return;
            }
          }
          requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }, { target, touch });
      const box = await page.locator(`[data-layer="current"] [data-side="${direction === 'next' ? 'right' : 'left'}"]`).boundingBox();
      const sign = direction === 'next' ? -1 : 1;
      const x = Math.round(box.x + box.width * (sign === -1 ? .85 : .15));
      const y = Math.round(box.y + box.height * .45);
      if (cdp) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (const distance of [25, 50, 75, 100, 125, 150]) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + sign * distance, y }] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else await page.mouse.click(x, Math.round(box.y + 32));
      await page.waitForFunction(() => window.turnMeasurement.settledAt > 0);
      turns.push(await page.evaluate(() => window.turnMeasurement));
    }

    console.log(JSON.stringify({
      mode: touch ? 'landscape Pixel Tablet touch emulation (CDP)' : 'desktop spread (click)',
      browser: browser.version(), theme, turns: turns.length,
      inputToMotionMedianMs: percentile(turns.map((t) => t.movedAt - t.inputAt), .5),
      releaseToSettledMedianMs: percentile(turns.map((t) => t.settledAt - t.releaseAt), .5),
      cadenceSource: 'main-thread requestAnimationFrame, not compositor presentation',
      ...(touch && { drag: cadence(turns, (turn, timestamp) => timestamp < turn.releaseAt) }),
      settle: cadence(turns, (turn, timestamp) => timestamp >= turn.releaseAt),
    }));
  }
  await page.close();
}

try {
  if (process.argv.includes('--single')) {
    for (const input of ['touch', 'click', 'keys']) await measureSingle(input);
  } else {
    for (const input of ['touch', 'click']) await measureSpread(input);
  }
} finally {
  await browser.close();
}
