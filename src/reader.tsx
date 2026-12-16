import { BookOpen, ChevronLeft, ChevronRight, CircleAlert, Highlighter, LoaderCircle, Minus, Plus, Square, StickyNote } from 'lucide-react';
import { TextLayer, type PDFPageProxy, type PageViewport } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { AnnotationDialog } from './annotation-dialog';
import { PdfShelf } from './pdf';
import { PageCache } from './page-cache';
import { PageMotion, type Direction } from './page-motion';
import { bookPagination, ReadingProgress } from './reading-progress';
import { changeAnnotations, chapterPageCount, noAnnotations, pageKey, readAnnotations, resolvePosition, type Book, type Chapter, type HighlightRect, type PageAnnotations, type Position } from './storage';
import { joinWords, makeHighlight, pdfSelection, wordAtPoint, type HighlightDraft } from './text-highlight';

export function useMedia(query: string) {
  const [matches, setMatches] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const matcher = matchMedia(query);
    const update = () => setMatches(matcher.matches);
    update();
    matcher.addEventListener('change', update);
    return () => matcher.removeEventListener('change', update);
  }, [query]);
  return matches;
}

// Keep stored geometry normalized, with a large enough SVG user space to
// avoid browser subpixel rounding magnified to several pixels on paper.
const HIGHLIGHT_VIEWBOX = 1000;
const highlightRect = ({ x, y, width, height }: HighlightRect, index: number) => (
  <rect key={index} x={x * HIGHLIGHT_VIEWBOX} y={y * HIGHLIGHT_VIEWBOX} width={width * HIGHLIGHT_VIEWBOX} height={height * HIGHLIGHT_VIEWBOX} />
);

function PageView({ chapter, page, cache, width, height, interactive, darkPaper, onSettled, onAspect, annotations, draft, roomy, singleZoom }: {
  chapter: Chapter; page: number; cache: PageCache; width: number; height: number; interactive: boolean; darkPaper: boolean;
  onSettled: () => void; onAspect?: (key: string, aspect: number) => void;
  annotations?: PageAnnotations; draft?: HighlightDraft['highlight'];
  roomy?: boolean; singleZoom?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const textViewer = useRef<{ layer: TextLayer; ready: boolean } | null>(null);
  const latestViewport = useRef<PageViewport | undefined>(undefined);
  const [size, setSize] = useState({ width, height, scale: 1 });
  const [result, setResult] = useState<{ key: string; identity: string; error?: string; text?: { page: PDFPageProxy; viewport: PageViewport } }>();
  const identity = `${chapter.id}:${page}`;
  const key = `${identity}:${width}:${height}:${darkPaper}:${roomy}:${singleZoom}`;
  const current = result?.key === key ? result : undefined;
  const published = result?.identity === identity ? result : undefined;

  useEffect(() => {
    const output = canvas.current;
    if (!output) return;
    let active = true;
    const request = cache.acquire(chapter, page, width, height, darkPaper,
      singleZoom === undefined ? undefined : { roomy: Boolean(roomy), zoom: singleZoom });
    let leased = true;
    const release = () => {
      if (leased) request.release();
      leased = false;
    };
    void request.ready.then(({ canvas, page: pdfPage, viewport, aspect }) => {
      if (!active) return;
      const context = output.getContext('2d');
      if (!context) throw new Error('Canvas nicht verfügbar.');
      output.width = canvas.width;
      output.height = canvas.height;
      context.drawImage(canvas, 0, 0);
      setSize({ width: viewport.width, height: viewport.height, scale: viewport.scale });
      onAspect?.(identity, aspect);
      setResult({ key, identity, text: { page: pdfPage, viewport } });
    }).catch(() => {
      if (active) setResult({ key, identity, error: 'Diese PDF-Seite konnte nicht angezeigt werden. Die Datei fehlt möglicherweise oder ist beschädigt.' });
    }).finally(() => {
      // The DOM leaf already owns the pixels; don't pin a second copy for
      // every prepainted neighbor on a high-density tablet.
      release();
    });
    return () => {
      active = false;
      release();
    };
  }, [chapter, page, cache, width, height, key, identity, darkPaper, onAspect, roomy, singleZoom]);

  const pdfPage = published?.text?.page;
  const textViewport = published?.text?.viewport;
  useLayoutEffect(() => {
    latestViewport.current = textViewport;
    if (textViewport && textViewer.current?.ready) textViewer.current.layer.update({ viewport: textViewport });
  }, [textViewport]);
  useEffect(() => {
    const layer = text.current;
    const viewport = latestViewport.current;
    if (!interactive || !layer || !pdfPage || !viewport) return;
    layer.replaceChildren();
    layer.dataset.text = 'loading';
    const viewer = { layer: new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: layer, viewport }), ready: false };
    textViewer.current = viewer;
    void viewer.layer.render().then(() => {
      if (textViewer.current !== viewer) return;
      viewer.ready = true;
      if (latestViewport.current !== viewport && latestViewport.current) viewer.layer.update({ viewport: latestViewport.current });
      layer.dataset.text = viewer.layer.textContentItemsStr.some((item) => item.trim()) ? 'available' : 'empty';
    }).catch(() => { if (textViewer.current === viewer) layer.dataset.text = 'unavailable'; });
    return () => {
      textViewer.current = null;
      delete layer.dataset.text;
      viewer.layer.cancel();
      layer.replaceChildren();
    };
  }, [interactive, pdfPage]);

  useLayoutEffect(() => { if (current) onSettled(); }, [current, onSettled]);

  return (
    <div className="paper pdf-page" data-chapter-id={chapter.id} data-pdf-page={page} data-finished={Boolean(current)}
      data-rendered={Boolean(published && !published.error)} role="group" aria-label={`${chapter.title}, PDF-Seite ${page}`}>
      <div className="document-frame" style={{
        width: singleZoom !== undefined && !published?.text ? 'var(--leaf-w)' : size.width,
        height: singleZoom !== undefined && !published?.text ? 'var(--leaf-h)' : size.height,
        '--total-scale-factor': size.scale,
      } as CSSProperties}
        data-visible={Boolean(published && !published.error)}
      >
        <canvas ref={canvas} aria-hidden="true" />
        {(annotations?.highlights.length || draft) ? <svg className="pdf-highlights" viewBox={`0 0 ${HIGHLIGHT_VIEWBOX} ${HIGHLIGHT_VIEWBOX}`} preserveAspectRatio="none" aria-hidden="true">
          {annotations?.highlights.map(({ id, rects }) => <g key={id} data-highlight={id}>
            {rects.map(highlightRect)}
          </g>)}
          {draft && <g data-highlight-draft>{draft.rects.map(highlightRect)}</g>}
        </svg> : null}
        <div className="textLayer" ref={text} />
      </div>
      {!published && <div className="paper-status" role="status"><LoaderCircle className="spin" size={18} /> PDF wird geladen …</div>}
      {published?.error && <div className="paper-status paper-error" role="alert"><CircleAlert size={20} />{published.error}</div>}
    </div>
  );
}

function displayAt(book: Book, position: Position | undefined, double: boolean) {
  const info = resolvePosition(book, position);
  const count = chapterPageCount(info.chapter);
  const first = double && count ? info.page - ((info.page - 1) % 2) : info.page;
  const last = double && count ? Math.min(first + 1, count) : first;
  return { ...info, first, last, key: `${info.chapter.id}:${first}:${double}` };
}
type Display = ReturnType<typeof displayAt>;

function adjacent(book: Book, display: Display, double: boolean, direction: Direction): Position | undefined {
  if (direction === 'next') {
    if (display.last < chapterPageCount(display.chapter)) return { chapterId: display.chapter.id, page: display.last + 1 };
    const next = book.chapters[display.index + 1];
    return next && { chapterId: next.id, page: 1 };
  }
  const chapter = display.first > 1 ? display.chapter : book.chapters[display.index - 1];
  if (!chapter) return;
  const page = display.first > 1 ? display.first - 1 : chapterPageCount(chapter) || 1;
  return { chapterId: chapter.id, page: double && chapterPageCount(chapter) && page % 2 === 0 ? page - 1 : page };
}

function Spread({ display, role, exposed, double, cache, width, height, darkPaper, onSettled, onAspect, annotations, draft, roomy, singleZoom }: {
  display: Display; role: 'current' | 'incoming' | 'neighbor'; exposed: boolean; double: boolean; cache: PageCache; width: number; height: number; darkPaper: boolean;
  onSettled: () => void; onAspect?: (key: string, aspect: number) => void;
  annotations: Record<string, PageAnnotations>; draft?: HighlightDraft; roomy?: boolean; singleZoom?: number;
}) {
  const props = { cache, width, height, darkPaper, onSettled, chapter: display.chapter, interactive: role === 'current', roomy, singleZoom };
  const pageProps = (page: number) => {
    const key = pageKey({ chapterId: display.chapter.id, page });
    return { page, annotations: annotations[key], draft: role === 'current' && draft && pageKey(draft.position) === key ? draft.highlight : undefined };
  };
  return (
    <div className="spread-layer" data-layer={role} data-display-key={display.key} aria-hidden={exposed ? undefined : true} inert={!exposed}>
      <div className="page-slot" data-side="left"><PageView {...props} {...pageProps(display.first)} onAspect={onAspect} /></div>
      {double && (
        <div className="page-slot" data-side="right">
          {display.last > display.first ? <PageView {...props} {...pageProps(display.last)} /> : <div className="paper paper-blank" aria-hidden="true" />}
        </div>
      )}
    </div>
  );
}

const ZOOM_LEVELS = [1, 1.25, 1.55, 2, 2.5];

export function Reader({ book, position, animate, canSpread, singlePage, dark, darkPaper, onPosition, onSinglePage }: {
  book: Book; position?: Position; animate: boolean; canSpread: boolean; singlePage: boolean; dark: boolean; darkPaper: boolean;
  onPosition: (position: Position) => void; onSinglePage: (single: boolean) => void;
}) {
  const double = canSpread && !singlePage;
  const [shelf] = useState(() => new PdfShelf());
  const [cache] = useState(() => new PageCache(shelf));
  const [singleMotion] = useState(() => new PageMotion('single'));
  const [spreadMotion] = useState(() => new PageMotion('spread'));
  const motion = double ? spreadMotion : singleMotion;
  const [zoom, setZoom] = useState(0);
  const [renders, setRenders] = useState(0);
  const [spreadAspect, setSpreadAspect] = useState<number>();
  const [spreadWarm, setSpreadWarm] = useState(false);
  const [space, setSpace] = useState({ width: 650, height: 520 });
  const viewport = useRef<HTMLDivElement>(null);
  const spread = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number; time: number } | null>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const touchWord = useRef<Range | null>(null);
  const buttonSelection = useRef<ReturnType<typeof pdfSelection>>(undefined);
  const [annotations, setAnnotations] = useState<Record<string, PageAnnotations>>({});
  const [annotationStatus, setAnnotationStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [notesOpen, setNotesOpen] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markSaving, setMarkSaving] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [draft, setDraft] = useState<HighlightDraft>();
  const [hint, setHint] = useState('');
  const coarsePointer = useMedia('(pointer: coarse)');
  const [presented, setPresented] = useState<Position>(() => {
    const { chapter, page } = resolvePosition(book, position);
    return { chapterId: chapter.id, page };
  });
  const settled = displayAt(book, position, double);
  const from = displayAt(book, presented, double);
  const previous = from.key === settled.key ? undefined : from;
  const status = previous ? 'loading' : undefined;
  const visible = previous ?? settled;
  const animated = animate && zoom === 0;
  const next = adjacent(book, visible, double, 'next');
  const prev = adjacent(book, visible, double, 'prev');
  const targets = { next: animated ? next : undefined, prev: animated ? prev : undefined };
  const neighbors = {
    next: targets.next && displayAt(book, targets.next, double),
    prev: targets.prev && displayAt(book, targets.prev, double),
  };
  const pagination = useMemo(() => bookPagination(book.chapters), [book.chapters]);
  const shownOffset = pagination ? visible.offset : 0;
  const shownFirst = shownOffset + visible.first;
  const shownLast = shownOffset + visible.last;
  // Keep the open book the same size between leaves; mixed-size PDFs fit
  // inside it. The next spread doesn't resize when it becomes current.
  const aspect = spreadAspect ?? 528 / 672;
  const fit = Math.max(80, fitWidth(space.width, space.height, double, canSpread, aspect));
  const width = Math.round(fit * ZOOM_LEVELS[zoom]);
  const height = Math.round(width / aspect);
  const onSettled = useCallback(() => setRenders((value) => value + 1), []);
  const onAspect = useCallback((_key: string, value: number) => {
    setSpreadAspect((stored) => stored ?? value);
  }, []);
  const targetId = settled.chapter.id;
  const targetPage = settled.page;
  const settledKey = settled.key;
  const presentTarget = useCallback(() => {
    setPresented({ chapterId: targetId, page: targetPage });
  }, [targetId, targetPage]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      setSpace((size) => size.width === width && size.height === height ? size : { width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => { cache.clear(); shelf.retain([]); }, [cache, shelf]);

  useEffect(() => {
    let active = true;
    setAnnotationStatus('loading');
    void readAnnotations(book.id).then((entries) => {
      if (!active) return;
      setAnnotations(Object.fromEntries(entries.map((entry) => [pageKey(entry), entry])));
      setAnnotationStatus('ready');
    }).catch(() => { if (active) setAnnotationStatus('error'); });
    return () => { active = false; };
  }, [book]);

  useEffect(() => {
    const update = () => setHasSelection(Boolean(pdfSelection(spread.current)?.samePage));
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);

  const clearMarking = useCallback(() => {
    if (pdfSelection(spread.current)) window.getSelection()?.removeAllRanges();
    setHasSelection(false);
    setMarking(false);
    setDraft(undefined);
    buttonSelection.current = undefined;
    touchWord.current = null;
  }, []);

  useLayoutEffect(() => {
    clearMarking();
    setHint('');
  }, [settledKey, clearMarking]);

  useEffect(() => {
    if (hint !== 'Markierung gespeichert.') return;
    const timer = window.setTimeout(() => setHint(''), 3500);
    return () => window.clearTimeout(timer);
  }, [hint]);

  const writeAnnotations = useCallback(async (page: Position, change: (previous: typeof noAnnotations) => typeof noAnnotations) => {
    const result = await changeAnnotations(book.id, page, change);
    setAnnotations((entries) => ({ ...entries, [pageKey(page)]: result }));
  }, [book.id]);
  useEffect(() => {
    const active = [settled.chapter.id, ...(previous ? [previous.chapter.id] : [])];
    for (const index of [settled.index - 1, settled.index + 1]) {
      const neighbor = book.chapters[index];
      if (neighbor) active.push(neighbor.id);
    }
    cache.retain(active);
    shelf.retain(active);
  }, [book, settled.chapter.id, settled.index, previous?.chapter.id, cache, shelf]);

  // Give the initial spread priority. After that, keep the adjoining
  // spreads painted but inactive so touch can reveal real PDF leaves.
  useLayoutEffect(() => {
    if (!double || spreadWarm || !animated) return;
    const pages = Array.from(spread.current?.querySelectorAll<HTMLElement>('[data-layer="current"] .pdf-page') ?? []);
    if (pages.length && pages.every((page) => page.dataset.finished === 'true')) setSpreadWarm(true);
  }, [animated, double, renders, spreadWarm, width, height]);

  useLayoutEffect(() => {
    if (!status) {
      if (presented.chapterId !== targetId || presented.page !== targetPage) presentTarget();
      return;
    }
    const incoming = Array.from(spread.current?.querySelectorAll<HTMLElement>('[data-layer="incoming"] .pdf-page') ?? []);
    if (incoming.length && incoming.every((node) => node.dataset.finished === 'true')) presentTarget();
  }, [status, renders, width, height, presented, targetId, targetPage, presentTarget]);
  const scrollKey = visible.key;
  useLayoutEffect(() => {
    viewport.current?.scrollTo(0, 0);
  }, [scrollKey]);

  useLayoutEffect(() => {
    for (const engine of [singleMotion, spreadMotion]) engine.sync({
      enabled: engine === motion && animated && !marking && !notesOpen,
      scope: `${book.id}:${space.width}:${space.height}:${canSpread}:${dark}:${darkPaper}:${double ? `${width}:${height}` : ''}`,
      book, position,
      requestedKey: settled.key, visibleKey: visible.key, stage: spread.current,
      targets: {
        next: targets.next && neighbors.next ? { position: targets.next, key: neighbors.next.key } : undefined,
        prev: targets.prev && neighbors.prev ? { position: targets.prev, key: neighbors.prev.key } : undefined,
      },
      canDrag: () => !document.querySelector('dialog[open]') && !pdfSelection(spread.current),
      commit: onPosition,
    });
  });
  useLayoutEffect(() => () => { singleMotion.reset(); spreadMotion.reset(); }, [singleMotion, spreadMotion]);

  const jump = useCallback((number: number) => {
    const target = pagination?.at(number);
    if (!target || (target.chapter.id === targetId && target.page === targetPage)) return;
    motion.reset();
    onPosition({ chapterId: target.chapter.id, page: target.page });
  }, [motion, onPosition, pagination, targetId, targetPage]);

  const step = useCallback((direction: Direction) => {
    if (status) return;
    const target = adjacent(book, settled, double, direction);
    if (!target) return;
    if (animated && !marking && !notesOpen) {
      motion.step(direction);
      return;
    }
    onPosition(target);
  }, [animated, book, double, marking, motion, notesOpen, onPosition, settled, status]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || document.querySelector('dialog[open]') || (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select')))) return;
      if (event.key === 'Escape' && (marking || hasSelection)) {
        clearMarking();
        setHint('');
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        if (marking || pdfSelection(spread.current)) return;
        event.preventDefault();
        step(event.key === 'ArrowRight' ? 'next' : 'prev');
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, marking, hasSelection, clearMarking]);

  const [editingPage, setEditingPage] = useState(false);
  const [requestedPage, setRequestedPage] = useState('');
  const shownTotal = pagination?.total || chapterPageCount(visible.chapter);
  const label = `${pagination ? 'Seite' : 'PDF-Seite'} ${shownFirst}${shownLast !== shownFirst ? `–${shownLast}` : ''}${shownTotal ? ` von ${shownTotal}` : ''}`;
  const spreadLayerProps = { double, cache, width, height, darkPaper, onSettled, annotations, draft };
  const layerProps = double ? spreadLayerProps : { ...spreadLayerProps, ...space, roomy: canSpread, singleZoom: ZOOM_LEVELS[zoom] };
  const prefetched = !double || spreadWarm ? [neighbors.next, neighbors.prev] : [];
  const layers = [visible, ...(previous ? [settled] : []), ...prefetched]
    .filter((layer, index, layers): layer is Display => Boolean(layer && layers.findIndex((other) => other?.key === layer.key) === index));
  const changeZoom = (value: number) => { motion.reset(); setZoom(value); };
  const pages = visible.first === visible.last ? [visible.first] : [visible.first, visible.last];
  const annotationCount = pages.reduce((sum, page) => {
    const entry = annotations[pageKey({ chapterId: visible.chapter.id, page })];
    return sum + (entry?.note ? 1 : 0) + (entry?.highlights.length ?? 0);
  }, 0);
  const markHelp = coarsePointer
    ? 'Tippe auf das erste und optional auf das letzte Wort. Tippe dann auf „Markierung speichern“.'
    : 'Wähle Text auf einer PDF-Seite aus und klicke dann auf „Markierung speichern“.';

  async function markText() {
    const selection = pdfSelection(spread.current) ?? buttonSelection.current;
    buttonSelection.current = undefined;
    if (selection && !selection.samePage) {
      setHint('Bitte wähle Text auf nur einer PDF-Seite aus.');
      return;
    }
    const candidate = selection ? makeHighlight(selection.range) : draft;
    if (!candidate) {
      const layers = Array.from(spread.current?.querySelectorAll('[data-layer="current"] .textLayer') ?? []);
      if (!layers.length || layers.some((layer) => !layer.getAttribute('data-text') || layer.getAttribute('data-text') === 'loading')) {
        setHint('Die PDF-Seite wird noch geladen.');
      } else if (layers.every((layer) => layer.getAttribute('data-text') === 'empty')) {
        setHint('Diese Seite enthält keinen auswählbaren Text. Bei Scans ohne Textschicht sind nur Seitennotizen möglich.');
      } else if (layers.every((layer) => layer.getAttribute('data-text') !== 'available')) {
        setHint('Der PDF-Text ist nicht verfügbar. Seitennotizen sind weiterhin möglich.');
      } else {
        setMarking(true);
        setHint(`${markHelp} Scans ohne Textschicht lassen sich nicht markieren.`);
      }
      return;
    }
    setMarkSaving(true);
    try {
      const item = { ...candidate.highlight, id: crypto.randomUUID() };
      await writeAnnotations(candidate.position, (previous) => ({ ...previous, highlights: [...previous.highlights, item] }));
      clearMarking();
      setHint('Markierung gespeichert.');
    } catch {
      setHint('Die Markierung konnte nicht gespeichert werden. Bitte versuche es erneut.');
    } finally { setMarkSaving(false); }
  }

  return (
    <section className="reader" aria-label="PDF-Leseansicht" data-double={double} data-zoomed={zoom > 0} data-marking={marking}>
      <div className="reader-viewport" ref={viewport}
        onPointerDown={(event) => motion.down(event.nativeEvent)}
        onPointerMove={(event) => {
          if (motion.move(event.nativeEvent) && !event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        }}
        onPointerUp={(event) => motion.up(event.nativeEvent)}
        onPointerCancel={(event) => motion.cancel(event.pointerId)}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) motion.cancel(event.pointerId);
        }}
        onContextMenu={() => motion.reset()}
        onTouchStart={(event) => {
          const point = event.touches[0];
          touch.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY, time: performance.now() } : null;
        }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={(event) => {
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const point = event.changedTouches[0];
          const x = point.clientX - start.x;
          const y = point.clientY - start.y;
          if (status || pdfSelection(spread.current)) return;
          if (marking && !markSaving && Math.hypot(x, y) < 10 && performance.now() - start.time < 450) {
            const word = wordAtPoint(point.clientX, point.clientY, spread.current);
            if (!word) return;
            const first = touchWord.current;
            const next = makeHighlight(first ? joinWords(first, word) : word);
            if (!next) return;
            touchWord.current = first ? null : word;
            setDraft(next);
            setHint(first ? 'Tippe auf „Markierung speichern“.' : 'Tippe auf das letzte Wort oder speichere dieses Wort als Markierung.');
          } else if (!animated && !marking && zoom === 0 && Math.abs(x) > 58 && Math.abs(x) > Math.abs(y) * 1.5) {
            step(x < 0 ? 'next' : 'prev');
          }
        }}
      >
        <div className="reader-sizing" data-single={!double}>
          <div className={`book${double ? ' spread-book' : ' single-book'}`} ref={spread}
            data-can-prev={!status && Boolean(prev)} data-can-next={!status && Boolean(next)}
            style={{ '--leaf-w': `${width}px`, '--leaf-h': `${height}px`, '--stage-h': `${space.height}px` } as CSSProperties}
            onPointerDown={(event) => {
              mouse.current = event.pointerType === 'mouse' && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
            }}
            onPointerMove={(event) => {
              const start = mouse.current;
              if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) mouse.current = null;
            }}
            onPointerCancel={() => { mouse.current = null; }}
            onClick={(event) => {
              const start = mouse.current;
              mouse.current = null;
              if (!start || event.detail === 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
                || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
              // Text clicks must support word selection and its double-click
              // sequence. The paper around the text still works as before.
              if (marking || (event.target instanceof Element && event.target.closest('.textLayer span:not(.markedContent, [role="img"])'))) return;
              if (pdfSelection(event.currentTarget)) window.getSelection()?.removeAllRanges();
              const paper = double ? event.currentTarget : (event.target as Element).closest('[data-layer="current"] .page-slot');
              if (!paper) return;
              const bounds = paper.getBoundingClientRect();
              step(event.clientX >= bounds.left + bounds.width / 2 ? 'next' : 'prev');
            }}
          >
            {layers.map((layer) => <Spread key={layer.key} {...layerProps} display={layer}
              onAspect={double ? onAspect : undefined}
              role={layer.key === visible.key ? 'current' : layer.key === settled.key ? 'incoming' : 'neighbor'} exposed={layer.key === visible.key} />)}
          </div>
        </div>
      </div>
      <div className="reader-footer">
        <ReadingProgress pagination={pagination} current={visible.offset + visible.page} requested={settled.offset + settled.page}
          scope={`${space.width}:${double}:${targetId}:${targetPage}`} onJump={jump} />
        <div className="annotation-controls" role="group" aria-label="Anmerkungen">
          <button className="reader-tool" aria-label="Seitennotizen und Markierungen" title="Seitennotizen und Markierungen öffnen"
            disabled={Boolean(status) || annotationStatus !== 'ready'} onClick={() => { clearMarking(); setHint(''); setNotesOpen(true); }}>
            <StickyNote size={17} /> <span>Notizen</span>{annotationCount > 0 && <span className="annotation-badge">{annotationCount}</span>}
          </button>
          <button className="reader-tool" aria-pressed={marking} disabled={Boolean(status) || markSaving || annotationStatus !== 'ready'}
            onPointerDown={() => { buttonSelection.current = pdfSelection(spread.current); }}
            onMouseDown={(event) => { if (buttonSelection.current) event.preventDefault(); }}
            onClick={() => void markText()}>
            <Highlighter size={17} /> <span>{hasSelection || draft ? 'Markierung speichern' : 'Text markieren'}</span>
          </button>
          {marking && <button className="reader-tool cancel-mark" aria-label="Markieren beenden" title="Markieren beenden"
            onClick={() => { clearMarking(); setHint(''); }}>×</button>}
        </div>
        <div className="page-controls" role="group" aria-label="Seitennavigation">
          <button className="icon-button page-arrow" aria-label="Vorherige Seite" title="Vorherige Seite (←)" disabled={!prev || Boolean(status)} onClick={() => step('prev')}><ChevronLeft size={21} /></button>
          <div className="page-count">
            {!pagination || pagination.total === 1 ? <span className="page-count-static">{label}</span> : editingPage ? (
              <form onSubmit={(event) => { event.preventDefault(); if (requestedPage) jump(Number(requestedPage)); setEditingPage(false); }}>
                <input aria-label="Seite eingeben" autoFocus type="number" min={1} max={pagination.total} value={requestedPage} onChange={(event) => setRequestedPage(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Escape') setEditingPage(false); }} />
                <button type="submit" className="text-button">Los</button>
              </form>
            ) : <button className="text-button" aria-label={`Zu Seite springen (${label})`} onClick={() => { setRequestedPage(String(visible.offset + visible.page)); setEditingPage(true); }}>{label}</button>}
          </div>
          <button className="icon-button page-arrow" aria-label="Nächste Seite" title="Nächste Seite (→)" disabled={!next || Boolean(status)} onClick={() => step('next')}><ChevronRight size={21} /></button>
        </div>
        <div className="reader-view-controls">
          {canSpread ? <div className="layout-controls" role="group" aria-label="Seitenansicht">
            <button className="reader-tool" aria-pressed={double} title="Doppelseite anzeigen" onClick={() => onSinglePage(false)}>
              <BookOpen size={17} /> <span>Doppelseite</span>
            </button>
            <button className="reader-tool" aria-pressed={!double} title="Einzelseite größer anzeigen" onClick={() => onSinglePage(true)}>
              <Square size={16} /> <span>Einzelseite</span>
            </button>
          </div> : null}
          <div className="zoom-controls" role="group" aria-label="Vergrößerung">
            <button className="icon-button" aria-label="Verkleinern" disabled={zoom === 0} onClick={() => changeZoom(zoom - 1)}><Minus size={16} /></button>
            <button className="text-button zoom-value" aria-label="Vergrößerung zurücksetzen" onClick={() => changeZoom(0)}>{Math.round(ZOOM_LEVELS[zoom] * 100)} %</button>
            <button className="icon-button" aria-label="Vergrößern" disabled={zoom === ZOOM_LEVELS.length - 1} onClick={() => changeZoom(zoom + 1)}><Plus size={16} /></button>
          </div>
        </div>
        {(hint || annotationStatus === 'error') && <p className="reader-hint" role="status">
          {annotationStatus === 'error' ? 'Notizen und Markierungen konnten nicht aus dem lokalen Speicher geladen werden.' : hint}
        </p>}
      </div>
      {notesOpen && <AnnotationDialog chapter={visible.chapter} pages={pages} initial={visible.page} entries={annotations}
        onChange={writeAnnotations} onClose={() => setNotesOpen(false)} />}
      <span className="sr-only" aria-live="polite">{label}</span>
    </section>
  );
}

function fitWidth(width: number, height: number, double: boolean, canSpread: boolean, aspect: number) {
  const reserves = width >= 675 ? 56 : 26;
  const available = width - reserves;
  const fullHeight = Math.max(80, height - 38) * aspect;
  const spreadLeaf = Math.min(available / 2, fullHeight, 560);
  // When fit-to-height makes both layouts the same size, allow a little
  // vertical scrolling in the explicit single-page view to show more detail.
  return double ? spreadLeaf : Math.min(available, Math.max(fullHeight, canSpread ? spreadLeaf * 1.2 : 0), 680);
}
