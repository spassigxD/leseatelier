import type { Highlight, HighlightRect, Position } from './storage';

export type HighlightDraft = { position: Position; highlight: Omit<Highlight, 'id'> };

function layerFor(node: Node | null) {
  return (node?.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement)
    ?.closest<HTMLDivElement>('[data-layer="current"] .textLayer[data-text="available"]');
}

export function pdfSelection(book: HTMLElement | null) {
  const selection = window.getSelection();
  if (!book || !selection || selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  const start = layerFor(range.startContainer);
  const end = layerFor(range.endContainer);
  if ((!start || !book.contains(start)) && (!end || !book.contains(end))) return;
  return { range, samePage: selection.rangeCount === 1 && !!start && start === end };
}

export function makeHighlight(range: Range): HighlightDraft | undefined {
  const layer = layerFor(range.startContainer);
  if (!layer || layer !== layerFor(range.endContainer)) return;
  const frame = layer.parentElement!;
  const bounds = frame.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const normalize = (value: number, start: number, size: number) => Math.min(1, Math.max(0, (value - start) / size));
  const rects: HighlightRect[] = [];
  const words: string[] = [];

  // Measure only selected text nodes. Measuring the whole Range can also
  // return bounding boxes of fully contained spans (or an entire text layer).
  const root = range.commonAncestorContainer;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = root.nodeType === Node.TEXT_NODE ? root : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node) || !node.parentElement?.matches('span:not([role="img"])')) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : (node as Text).length;
    const selected = node.textContent!.slice(start, end).trim();
    if (!selected) continue;
    const part = new Range();
    part.setStart(node, start);
    part.setEnd(node, end);
    for (const rect of part.getClientRects()) {
      const x = normalize(rect.left, bounds.left, bounds.width);
      const y = normalize(rect.top, bounds.top, bounds.height);
      const width = normalize(rect.right, bounds.left, bounds.width) - x;
      const height = normalize(rect.bottom, bounds.top, bounds.height) - y;
      if (width > 0 && height > 0) rects.push({ x, y, width, height });
    }
    words.push(selected);
  }
  if (!rects.length) return;
  const page = layer.closest<HTMLElement>('[data-pdf-page]')!;
  const quote = words.join(' ').replace(/\s+/g, ' ');
  return {
    position: { chapterId: page.dataset.chapterId!, page: Number(page.dataset.pdfPage) },
    highlight: { quote: quote.length > 240 ? `${quote.slice(0, 237)}…` : quote, rects },
  };
}

export function wordAtPoint(x: number, y: number, book: HTMLElement | null): Range | undefined {
  // Safari uses the older caret API.
  const caret = document.caretPositionFromPoint?.(x, y);
  const fallback = caret ? null : document.caretRangeFromPoint?.(x, y);
  const node = caret?.offsetNode ?? fallback?.startContainer;
  const layer = layerFor(node ?? null);
  if (!node || node.nodeType !== Node.TEXT_NODE || !layer || !book?.contains(layer)) return;
  const offset = caret?.offset ?? fallback!.startOffset;
  const text = node.textContent!;
  const word = Array.from(text.matchAll(/\S+/gu)).find(({ index, 0: value }) => index <= offset && offset <= index + value.length);
  if (!word) return;
  const range = new Range();
  range.setStart(node, word.index);
  range.setEnd(node, word.index + word[0].length);
  if (Array.from(range.getClientRects()).some((rect) => rect.left - 3 <= x && x <= rect.right + 3 && rect.top - 3 <= y && y <= rect.bottom + 3)) {
    return range;
  }
}

export function joinWords(first: Range, second: Range) {
  if (layerFor(first.startContainer) !== layerFor(second.startContainer)) return second;
  const earlier = first.compareBoundaryPoints(Range.START_TO_START, second) <= 0 ? first : second;
  const later = earlier === first ? second : first;
  const joined = new Range();
  joined.setStart(earlier.startContainer, earlier.startOffset);
  joined.setEnd(later.endContainer, later.endOffset);
  return joined;
}
