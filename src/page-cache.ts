import type { PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PdfShelf } from './pdf';
import type { Chapter } from './storage';

type Raster = { canvas: HTMLCanvasElement; negative?: HTMLCanvasElement; page: PDFPageProxy; viewport: PageViewport; aspect: number };
type Entry = {
  chapterId: string;
  ready: Promise<Raster>;
  users: number;
  raster?: Raster;
  task?: RenderTask;
  cancelled?: boolean;
  orphanTimer?: number;
};

const PIXEL_BUDGET = 14_000_000;

// Single pages are fitted with their own PDF geometry before rasterization.
// The same viewport is used behind the moving page and after promotion.
type SingleFit = { roomy: boolean; zoom: number };

function singleScale(width: number, height: number, base: PageViewport, { roomy, zoom }: SingleFit) {
  const available = Math.max(80, width - (width >= 675 ? 56 : 26));
  const fitHeight = Math.max(80, height - 38) * base.width / base.height;
  const spreadLeaf = Math.min(available / 2, fitHeight, 560);
  const fitWidth = Math.min(available, Math.max(fitHeight, roomy ? spreadLeaf * 1.2 : 0), 680);
  return fitWidth * zoom / base.width;
}

function darken(source: HTMLCanvasElement) {
  const canvas = window.document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d')!;
  if ('filter' in context) {
    context.filter = 'grayscale(1) invert(1) contrast(.86) sepia(.17)';
    context.drawImage(source, 0, 0);
    return canvas;
  }
  // Older WebKit versions cannot apply Canvas 2D filters.
  const fallback: CanvasRenderingContext2D = context;
  fallback.drawImage(source, 0, 0);
  const image = fallback.getImageData(0, 0, canvas.width, canvas.height);
  const values = image.data;
  for (let i = 0; i < values.length; i += 4) {
    const luminance = (54 * values[i] + 183 * values[i + 1] + 19 * values[i + 2]) / 256;
    const tone = 1 - luminance / 255;
    values[i] = 28 + 211 * tone;
    values[i + 1] = 27 + 206 * tone;
    values[i + 2] = 25 + 199 * tone;
  }
  fallback.putImageData(image, 0, 0);
  return canvas;
}

function rasterPixels(raster?: Raster) {
  return raster ? raster.canvas.width * raster.canvas.height * (raster.negative ? 2 : 1) : 0;
}

/** Reuse the same raster for prefetch, navigation and revisiting recent pages. */
export class PageCache {
  private entries = new Map<string, Entry>();

  constructor(private shelf: PdfShelf) {}

  acquire(chapter: Chapter, number: number, width: number, height: number, darkPaper: boolean, singleFit?: SingleFit) {
    const density = Math.min(2.5, window.devicePixelRatio || 1);
    const key = `${chapter.id}:${number}:${width}:${height}:${density}:${singleFit?.roomy}:${singleFit?.zoom}`;
    let entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.entries.set(key, entry);
    } else {
      const created: Entry = {
        chapterId: chapter.id,
        users: 0,
        ready: Promise.resolve().then(async () => {
          const document = await this.shelf.get(chapter);
          const page = await document.getPage(number);
          if (created.cancelled) throw new Error('Render abgebrochen.');
          const base = page.getViewport({ scale: 1 });
          const scale = singleFit ? singleScale(width, height, base, singleFit) : Math.min(width / base.width, height / base.height);
          const viewport = page.getViewport({ scale });
          const pixels = Math.min(density, Math.sqrt(7_500_000 / (viewport.width * viewport.height)));
          const canvas = window.document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width * pixels));
          canvas.height = Math.max(1, Math.floor(viewport.height * pixels));
          try {
            created.task = page.render({ canvas, viewport, transform: [pixels, 0, 0, pixels, 0, 0] });
            await created.task.promise;
            if (created.cancelled) throw new Error('Render abgebrochen.');
          } catch (error) {
            canvas.width = canvas.height = 0;
            throw error;
          } finally {
            created.task = undefined;
          }
          const raster = { canvas, page, viewport, aspect: Math.max(.43, Math.min(2.15, base.width / base.height)) };
          created.raster = raster;
          this.trim();
          return raster;
        }).catch((error: unknown) => {
          if (this.entries.get(key) === created) this.entries.delete(key);
          throw error;
        }),
      };
      entry = created;
      this.entries.set(key, entry);
    }

    entry.users++;
    window.clearTimeout(entry.orphanTimer);
    const acquired = entry;
    return {
      ready: acquired.ready.then((raster) => {
        if (acquired.cancelled) throw new Error('Render abgebrochen.');
        if (!darkPaper) return raster;
        if (!raster.negative) {
          raster.negative = darken(raster.canvas);
          this.trim();
        }
        return { ...raster, canvas: raster.negative };
      }),
      release: () => {
        acquired.users--;
        if (acquired.users) return;
        if (acquired.raster) this.trim();
        else if (this.entries.get(key) === acquired) {
          // A prefetch consumer can hand off this task to the newly mounted page.
          acquired.orphanTimer = window.setTimeout(() => {
            if (!acquired.users && this.entries.get(key) === acquired && !acquired.raster) this.drop(key, acquired);
          }, 48);
        }
      },
    };
  }

  private drop(key: string, entry: Entry) {
    this.entries.delete(key);
    window.clearTimeout(entry.orphanTimer);
    entry.cancelled = true;
    entry.task?.cancel();
    if (entry.raster) {
      entry.raster.canvas.width = entry.raster.canvas.height = 0;
      if (entry.raster.negative) entry.raster.negative.width = entry.raster.negative.height = 0;
    }
  }

  private trim() {
    let pixels = 0;
    for (const { raster } of this.entries.values()) pixels += rasterPixels(raster);
    for (const [key, entry] of this.entries) {
      if (pixels <= PIXEL_BUDGET && this.entries.size <= 12) break;
      if (entry.users || !entry.raster) continue;
      pixels -= rasterPixels(entry.raster);
      this.drop(key, entry);
    }
  }

  clear() {
    for (const [key, entry] of this.entries) this.drop(key, entry);
  }

  retain(ids: string[]) {
    for (const [key, entry] of this.entries) if (!entry.users && !ids.includes(entry.chapterId)) this.drop(key, entry);
  }
}
