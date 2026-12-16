import { OPS, type PDFPageProxy, type PageViewport, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

type OperatorList = Awaited<ReturnType<PDFPageProxy['getOperatorList']>>;
type RGB = [number, number, number];
const white: RGB = [255, 255, 255];
const paper: RGB = [36, 35, 33];
const ink: RGB = [236, 230, 217];
const weight = Array.from({ length: 256 }, (_, value) => (value / 255) ** .82);
const nearly = (a: number, b: number) => Math.abs(a - b) < .02;

const textPaint = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);

// Only recognize an opaque, pale, rectangular first fill whose actual vertices
// match the page. A bounding box alone could belong to an illustration.
function backing(list: OperatorList, view: number[]) {
  let color: RGB | undefined;
  for (let i = 0; i < Math.min(list.fnArray.length, 32); i++) {
    const op = list.fnArray[i];
    const args = list.argsArray[i];
    if (op === OPS.setFillRGBColor) {
      const hex = args?.[0];
      if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return;
      color = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)) as RGB;
    } else if (op === OPS.transform) {
      if (!args || ![1, 0, 0, 1, 0, 0].every((value, index) => nearly(args[index], value))) return;
    } else if (op === OPS.constructPath) {
      if (!color || Math.min(...color) < 225 || Math.max(...color) - Math.min(...color) > 28
        || args?.[0] !== OPS.fill) return;
      const path = args[1]?.[0];
      if (path?.length !== 13 || path[12] !== 4) return;
      const [x0, y0, x1, y1] = view;
      const corners = new Set<number>();
      for (let j = 0; j < 4; j++) {
        const [command, x, y] = Array.from(path.slice(j * 3, j * 3 + 3));
        if (command !== (j === 0 ? 0 : 1)) return;
        const horizontal = nearly(Number(x), x0) ? 0 : nearly(Number(x), x1) ? 1 : -1;
        const vertical = nearly(Number(y), y0) ? 0 : nearly(Number(y), y1) ? 1 : -1;
        if (horizontal < 0 || vertical < 0) return;
        const corner = horizontal + vertical * 2;
        if (j) {
          const previous = [...corners].at(-1)!;
          if ((previous ^ corner) === 3) return;
        }
        corners.add(corner);
      }
      if (corners.size === 4) return { index: i, color };
      return;
    } else if (op !== OPS.save && op !== OPS.setLineWidth && op !== OPS.setDash) return;
  }
}

function isOrdinaryTextPage(page: PDFPageProxy, list: OperatorList) {
  let mode = 0;
  let visibleText = false;
  const saved: number[] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i];
    const args = list.argsArray[i];
    if (op === OPS.setTextRenderingMode) {
      mode = Number(args?.[0]);
      if (mode >= 4) return false; // Text used as a graphics clipping path.
    } else if (op === OPS.setFont) {
      const name = args?.[0];
      if (typeof name !== 'string' || !page.commonObjs.has(name) || page.commonObjs.get(name)?.isType3Font) return false;
    } else if (op === OPS.setFillColorN || op === OPS.setStrokeColorN) {
      // Pattern-painted text can itself contain illustrations.
      return false;
    } else if (op === OPS.save || op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) saved.push(mode);
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd || op === OPS.endGroup) mode = saved.pop() ?? mode;
    else if (textPaint.has(op) && mode !== 3) visibleText = true;
  }
  return visibleText;
}

/** Render the non-text artwork onto a transparent mask using the same PDF
 * operators. Keep original composited pixels wherever artwork paints, even
 * its white/black or partly transparent pixels. Recolor only uncovered paper
 * and ordinary text. No classification by saturation or image dimensions. */
export async function makeDarkPaper(
  page: PDFPageProxy, source: HTMLCanvasElement, viewport: PageViewport, transform: number[],
  register: (task: RenderTask | undefined) => void, cancelled: () => boolean,
) {
  const layer = document.createElement('canvas');
  layer.width = source.width;
  layer.height = source.height;
  const context = layer.getContext('2d', { willReadFrequently: true });
  if (!context) return source;
  let reusable = false;
  try {
    let plan: { safe: boolean; omit?: ReturnType<typeof backing> } | undefined;
    // An explicit alpha context also prevents PDF.js from moving this pass to
    // a renderer worker, where the JS predicate is unavailable.
    const task = page.render({
      canvas: null, canvasContext: context, viewport, transform, background: 'transparent',
      operationsFilter: (index, list) => {
        if (!plan) plan = { safe: isOrdinaryTextPage(page, list), omit: backing(list, page.view) };
        return plan.safe && index !== plan.omit?.index && !textPaint.has(list.fnArray[index]);
      },
    });
    register(task);
    await task.promise;
    if (!plan?.safe || cancelled()) return source;
    const { width, height } = source;
    const mask = context.getImageData(0, 0, width, height).data;
    context.globalCompositeOperation = 'copy';
    context.drawImage(source, 0, 0);
    context.globalCompositeOperation = 'source-over';
    const image = context.getImageData(0, 0, width, height);
    const colors = image.data;
    const base = plan.omit?.color ?? white;
    let changed = false;
    for (let i = 0; i < colors.length; i += 4) {
      if (mask[i + 3]) continue;
      changed = true;
      const r = Math.max(0, 1 - colors[i] / base[0]);
      const g = Math.max(0, 1 - colors[i + 1] / base[1]);
      const b = Math.max(0, 1 - colors[i + 2] / base[2]);
      const coverage = Math.max(r, g, b);
      const alpha = weight[Math.round(coverage * 255)];
      const hue = coverage ? 56 / coverage : 0;
      const lightest = Math.min(r, g, b);
      colors[i] = paper[0] + alpha * (ink[0] - paper[0] - (r - lightest) * hue);
      colors[i + 1] = paper[1] + alpha * (ink[1] - paper[1] - (g - lightest) * hue);
      colors[i + 2] = paper[2] + alpha * (ink[2] - paper[2] - (b - lightest) * hue);
    }
    if (!changed) return source;
    context.putImageData(image, 0, 0);
    reusable = true;
    return layer;
  } finally {
    register(undefined);
    if (!reusable) layer.width = layer.height = 0;
  }
}
