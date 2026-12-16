import { ChevronLeft, ChevronRight, CircleAlert, LoaderCircle, Minus, Plus } from 'lucide-react';
import { TextLayer, type PDFPageProxy, type PageViewport } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { PdfShelf } from './pdf';
import { PageCache } from './page-cache';
import { resolvePosition, type Book, type Chapter, type Position } from './storage';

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

function PageView({ chapter, page, cache, width, height, interactive, darkPaper, onSettled, onAspect }: {
  chapter: Chapter; page: number; cache: PageCache; width: number; height: number; interactive: boolean; darkPaper: boolean;
  onSettled: () => void; onAspect?: (key: string, aspect: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width, height, scale: 1 });
  const [result, setResult] = useState<{ key: string; identity: string; error?: string; text?: { page: PDFPageProxy; viewport: PageViewport } }>();
  const identity = `${chapter.id}:${page}`;
  const key = `${identity}:${width}:${height}:${darkPaper}`;
  const current = result?.key === key ? result : undefined;
  const published = result?.identity === identity ? result : undefined;

  useEffect(() => {
    const output = canvas.current;
    if (!output) return;
    let active = true;
    const request = cache.acquire(chapter, page, width, height, darkPaper);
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
    });
    return () => {
      active = false;
      request.release();
    };
  }, [chapter, page, cache, width, height, key, identity, darkPaper, onAspect]);

  const textSource = published?.text;
  useEffect(() => {
    const layer = text.current;
    if (!interactive || !layer || !textSource) return;
    layer.replaceChildren();
    const textLayer = new TextLayer({ textContentSource: textSource.page.streamTextContent(), container: layer, viewport: textSource.viewport });
    void textLayer.render().catch(() => undefined);
    return () => textLayer.cancel();
  }, [interactive, textSource]);

  useLayoutEffect(() => { if (current) onSettled(); }, [current, onSettled]);

  return (
    <div className="paper pdf-page" data-finished={Boolean(current)} data-rendered={Boolean(published && !published.error)} role="group" aria-label={`${chapter.title}, PDF-Seite ${page}`}>
      <div className="document-frame" style={{ width: size.width, height: size.height, '--total-scale-factor': size.scale } as CSSProperties}
        data-visible={Boolean(published && !published.error)}
      >
        <canvas ref={canvas} aria-hidden="true" />
        <div className="textLayer" ref={text} />
      </div>
      {!published && <div className="paper-status" role="status"><LoaderCircle className="spin" size={18} /> PDF wird geladen …</div>}
      {published?.error && <div className="paper-status paper-error" role="alert"><CircleAlert size={20} />{published.error}</div>}
    </div>
  );
}

function displayAt(book: Book, position: Position | undefined, double: boolean) {
  const info = resolvePosition(book, position);
  const first = double ? info.page - ((info.page - 1) % 2) : info.page;
  const last = double ? Math.min(first + 1, info.chapter.pages) : first;
  return { ...info, first, last, key: `${info.chapter.id}:${first}:${double}` };
}
type Display = ReturnType<typeof displayAt>;
type Turn = { target: string; darkPaper: boolean; direction: 'next' | 'prev'; status: 'loading' | 'playing' };

function adjacent(book: Book, display: Display, double: boolean, direction: Turn['direction']): Position | undefined {
  if (direction === 'next') {
    if (display.last < display.chapter.pages) return { chapterId: display.chapter.id, page: display.last + 1 };
    const next = book.chapters[display.index + 1];
    return next && { chapterId: next.id, page: 1 };
  }
  const chapter = display.first > 1 ? display.chapter : book.chapters[display.index - 1];
  if (!chapter) return;
  const page = display.first > 1 ? display.first - 1 : chapter.pages;
  return { chapterId: chapter.id, page: double && page % 2 === 0 ? page - 1 : page };
}

function Spread({ display, role, exposed, double, cache, width, height, darkPaper, onSettled, onAspect }: {
  display: Display; role: 'current' | 'outgoing' | 'incoming'; exposed: boolean; double: boolean; cache: PageCache; width: number; height: number; darkPaper: boolean;
  onSettled: () => void; onAspect: (key: string, aspect: number) => void;
}) {
  const props = { cache, width, height, darkPaper, onSettled, chapter: display.chapter, interactive: role === 'current' };
  return (
    <div className="spread-layer" data-layer={role} aria-hidden={exposed ? undefined : true} inert={!exposed}>
      <div className="page-slot" data-side="left"><PageView {...props} page={display.first} onAspect={onAspect} /></div>
      {double && (
        <div className="page-slot" data-side="right">
          {display.last > display.first ? <PageView {...props} page={display.last} /> : <div className="paper paper-blank" aria-hidden="true" />}
        </div>
      )}
    </div>
  );
}

function TurnSheet({ book, double, direction, onFinished }: {
  book: React.RefObject<HTMLDivElement | null>; double: boolean; direction: Turn['direction']; onFinished: () => void;
}) {
  const front = useRef<HTMLCanvasElement>(null);
  const back = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    const moving = double && direction === 'next' ? 'right' : 'left';
    const other = moving === 'left' ? 'right' : 'left';
    const paint = (output: HTMLCanvasElement | null, kind: string, side: string) => {
      const source = book.current?.querySelector<HTMLCanvasElement>(`[data-layer="${kind}"] [data-side="${side}"] [data-rendered="true"] canvas`);
      if (!output || !source) return;
      const box = source.parentElement!;
      // The moving sheet needs less texture resolution; the settled PDF stays sharp.
      output.width = Math.min(source.width, Math.ceil(parseFloat(box.style.width) * 1.5));
      output.height = Math.min(source.height, Math.ceil(parseFloat(box.style.height) * 1.5));
      output.style.width = box.style.width;
      output.style.height = box.style.height;
      output.getContext('2d')?.drawImage(source, 0, 0, output.width, output.height);
    };
    paint(front.current, 'outgoing', moving);
    if (double) paint(back.current, 'incoming', other);
    setReady(true);
  }, [book, direction, double]);
  return (
    <div className="turn-sheet" data-ready={ready} aria-hidden="true" onAnimationEnd={(event) => {
      if (event.target === event.currentTarget) onFinished();
    }}>
      <div className="turn-face turn-front"><canvas ref={front} /></div>
      <div className="turn-face turn-back"><canvas ref={back} /></div>
    </div>
  );
}

const TURN_MS = 540;
const ZOOM_LEVELS = [1, 1.25, 1.55, 2, 2.5];

export function Reader({ book, position, animate, double, darkPaper, onPosition }: {
  book: Book; position?: Position; animate: boolean; double: boolean; darkPaper: boolean; onPosition: (position: Position) => void;
}) {
  const [shelf] = useState(() => new PdfShelf());
  const [cache] = useState(() => new PageCache(shelf));
  const [zoom, setZoom] = useState(0);
  const [turn, setTurn] = useState<Turn>();
  const [renders, setRenders] = useState(0);
  const [aspects, setAspects] = useState<Record<string, number>>({});
  const [space, setSpace] = useState({ width: 650, height: 520 });
  const viewport = useRef<HTMLDivElement>(null);
  const spread = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const [presented, setPresented] = useState<Position>(() => {
    const { chapter, page } = resolvePosition(book, position);
    return { chapterId: chapter.id, page };
  });
  const settled = displayAt(book, position, double);
  const from = displayAt(book, presented, double);
  const previous = from.key === settled.key ? undefined : from;
  const pending = previous && animate && zoom === 0 && turn?.target === settled.key && turn.darkPaper === darkPaper ? turn : undefined;
  const isPlaying = pending?.status === 'playing';
  const status = previous ? (pending?.status ?? 'loading') : undefined;
  const visible = previous && !isPlaying ? previous : settled;
  const total = book.chapters.reduce((sum, chapter) => sum + chapter.pages, 0);
  const globalFirst = visible.offset + visible.first;
  const globalLast = visible.offset + visible.last;
  const dimensions = previous ?? settled;
  const aspect = aspects[`${dimensions.chapter.id}:${dimensions.first}`] ?? 528 / 672;
  const fit = Math.max(80, fitWidth(space.width, space.height, double, aspect));
  const width = Math.round(fit * ZOOM_LEVELS[zoom]);
  const height = Math.round(width / aspect);
  const onSettled = useCallback(() => setRenders((value) => value + 1), []);
  const onAspect = useCallback((key: string, value: number) => {
    setAspects((stored) => stored[key] === value ? stored : { ...stored, [key]: value });
  }, []);
  const targetId = settled.chapter.id;
  const targetPage = settled.page;
  const presentTarget = useCallback(() => {
    setPresented({ chapterId: targetId, page: targetPage });
    setTurn(undefined);
  }, [targetId, targetPage]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setSpace({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => { cache.clear(); shelf.retain([]); }, [cache, shelf]);
  useEffect(() => {
    const active = [settled.chapter.id, ...(previous ? [previous.chapter.id] : [])];
    for (const index of [settled.index - 1, settled.index + 1]) {
      const neighbor = book.chapters[index];
      if (neighbor) active.push(neighbor.id);
    }
    cache.retain(active);
    shelf.retain(active);
  }, [book, settled.chapter.id, settled.index, previous?.chapter.id, cache, shelf]);

  // Warm the next and previous spreads one page at a time between interactions.
  // The actual reader shares their render tasks if the user gets there first.
  const settledKey = settled.key;
  useEffect(() => {
    if (status || zoom !== 0 || !animate) return;
    const pages = Array.from(spread.current?.querySelectorAll('[data-layer="current"] .pdf-page') ?? []);
    if (!pages.length || !pages.every((page) => page.getAttribute('data-finished') === 'true')) return;
    const current = displayAt(book, { chapterId: targetId, page: targetPage }, double);
    const neighbors = (['next', 'prev'] as const).flatMap((direction) => {
      const target = adjacent(book, current, double, direction);
      if (!target) return [];
      const candidate = displayAt(book, target, double);
      return Array.from({ length: candidate.last - candidate.first + 1 }, (_, idx) => ({
        chapter: candidate.chapter, number: candidate.first + idx,
      }));
    });
    let active = true;
    let scheduled = 0;
    let release: (() => void) | undefined;
    const supportsIdle = typeof window.requestIdleCallback === 'function';
    const schedule = () => {
      if (!active || !neighbors.length) return;
      scheduled = supportsIdle ? window.requestIdleCallback(warm, { timeout: 350 }) : window.setTimeout(warm, 24);
    };
    const warm = () => {
      const { chapter, number } = neighbors.shift()!;
      const request = cache.acquire(chapter, number, width, height, darkPaper);
      release = request.release;
      void request.ready.catch(() => undefined).finally(() => {
        if (!active) return;
        release?.();
        release = undefined;
        schedule();
      });
    };
    schedule();
    return () => {
      active = false;
      if (supportsIdle) window.cancelIdleCallback(scheduled);
      else window.clearTimeout(scheduled);
      release?.();
    };
  }, [animate, book, cache, darkPaper, double, height, renders, settledKey, status, targetId, targetPage, width, zoom]);

  useLayoutEffect(() => {
    if (!status) {
      if (turn || presented.chapterId !== targetId || presented.page !== targetPage) presentTarget();
      return;
    }
    if (status !== 'loading') return;
    if (turn && !pending) setTurn(undefined);
    const container = spread.current;
    const incoming = Array.from(container?.querySelectorAll('[data-layer="incoming"] .pdf-page') ?? []);
    if (!incoming.length || !incoming.every((node) => node.getAttribute('data-finished') === 'true')) return;
    const outgoing = Array.from(container?.querySelectorAll('[data-layer="outgoing"] .pdf-page') ?? []);
    const canTurn = pending && outgoing.length > 0
      && [...outgoing, ...incoming].every((node) => node.getAttribute('data-rendered') === 'true');
    if (canTurn) setTurn({ ...pending, status: 'playing' });
    else presentTarget();
  }, [status, pending, renders, width, height, turn, presented, targetId, targetPage, presentTarget]);

  useEffect(() => {
    if (!isPlaying) return;
    // Normally the compositor's animationend signal completes the turn.
    const timer = window.setTimeout(presentTarget, TURN_MS + 250);
    return () => window.clearTimeout(timer);
  }, [isPlaying, presentTarget]);
  useEffect(() => {
    viewport.current?.scrollTo(0, 0);
  }, [settled.key]);

  const jump = useCallback((number: number) => {
    const requested = Math.max(1, Math.min(number, total));
    let remaining = requested;
    for (const chapter of book.chapters) {
      if (remaining <= chapter.pages) {
        setTurn(undefined);
        onPosition({ chapterId: chapter.id, page: remaining });
        return;
      }
      remaining -= chapter.pages;
    }
  }, [book, onPosition, total]);

  const step = useCallback((direction: Turn['direction']) => {
    if (status) return;
    const target = adjacent(book, settled, double, direction);
    if (!target) return;
    if (animate && zoom === 0) setTurn({ target: displayAt(book, target, double).key, darkPaper, direction, status: 'loading' });
    onPosition(target);
  }, [animate, book, darkPaper, double, onPosition, settled, status, zoom]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || document.querySelector('dialog[open]') || (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select')))) return;
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        step(event.key === 'ArrowRight' ? 'next' : 'prev');
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  const [editingPage, setEditingPage] = useState(false);
  const [requestedPage, setRequestedPage] = useState('');
  const label = `Seite ${globalFirst}${globalLast !== globalFirst ? `–${globalLast}` : ''} von ${total}`;
  const role = previous ? 'incoming' : 'current';
  const layerProps = { double, cache, width, height, darkPaper, onSettled, onAspect };
  const changeZoom = (value: number) => { setTurn(undefined); setZoom(value); };

  return (
    <section className="reader" aria-label="PDF-Leseansicht" data-double={double} data-zoomed={zoom > 0}>
      <div className="reader-viewport" ref={viewport}
        onTouchStart={(event) => {
          const point = event.touches[0];
          touch.current = event.touches.length === 1 && zoom === 0 ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={(event) => {
          const start = touch.current;
          touch.current = null;
          if (!start) return;
          const point = event.changedTouches[0];
          const x = point.clientX - start.x;
          const y = point.clientY - start.y;
          if (Math.abs(x) > 58 && Math.abs(x) > Math.abs(y) * 1.5 && !window.getSelection()?.toString()) step(x < 0 ? 'next' : 'prev');
        }}
      >
        <div className="reader-sizing">
          <div className="book" ref={spread} data-direction={pending?.direction} data-turn={status}
            data-can-prev={!status && globalFirst > 1} data-can-next={!status && globalLast < total}
            style={{ '--leaf-w': `${width}px`, '--leaf-h': `${height}px`, '--turn-ms': `${TURN_MS}ms` } as CSSProperties}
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
              // A previous selection may persist through pointerup in Chromium.
              // Only a new drag should suppress navigation; an ordinary click clears it.
              const selection = window.getSelection();
              if (selection?.anchorNode && event.currentTarget.contains(selection.anchorNode)) selection.removeAllRanges();
              const bounds = event.currentTarget.getBoundingClientRect();
              step(event.clientX >= bounds.left + bounds.width / 2 ? 'next' : 'prev');
            }}
          >
            <Spread key={settled.key} {...layerProps} display={settled} role={role} exposed={!previous || isPlaying} />
            {previous && previous.key !== settled.key && <Spread key={previous.key} {...layerProps} display={previous} role="outgoing" exposed={!isPlaying} />}
            {isPlaying && <TurnSheet book={spread} direction={pending.direction} double={double} onFinished={presentTarget} />}
          </div>
        </div>
      </div>
      <div className="reader-footer">
        <div className="page-controls" role="group" aria-label="Seitennavigation">
          <button className="icon-button page-arrow" aria-label="Vorherige Seite" title="Vorherige Seite (←)" disabled={globalFirst === 1 || Boolean(status)} onClick={() => step('prev')}><ChevronLeft size={21} /></button>
          <div className="book-progress">
            <div className="page-count">
            {editingPage ? (
              <form onSubmit={(event) => { event.preventDefault(); if (requestedPage) jump(Number(requestedPage)); setEditingPage(false); }}>
                <input aria-label="Seite eingeben" autoFocus type="number" min={1} max={total} value={requestedPage} onChange={(event) => setRequestedPage(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Escape') setEditingPage(false); }} />
                <button type="submit" className="text-button">Los</button>
              </form>
            ) : <button className="text-button" aria-label={`Zu Seite springen (${label})`} onClick={() => { setRequestedPage(String(globalFirst)); setEditingPage(true); }}>{label}</button>}
            </div>
            <progress aria-label="Lesefortschritt" value={globalLast} max={total} />
          </div>
          <button className="icon-button page-arrow" aria-label="Nächste Seite" title="Nächste Seite (→)" disabled={globalLast === total || Boolean(status)} onClick={() => step('next')}><ChevronRight size={21} /></button>
        </div>
        <div className="zoom-controls" role="group" aria-label="Vergrößerung">
          <button className="icon-button" aria-label="Verkleinern" disabled={zoom === 0} onClick={() => changeZoom(zoom - 1)}><Minus size={16} /></button>
          <button className="text-button zoom-value" aria-label="Vergrößerung zurücksetzen" onClick={() => changeZoom(0)}>{Math.round(ZOOM_LEVELS[zoom] * 100)} %</button>
          <button className="icon-button" aria-label="Vergrößern" disabled={zoom === ZOOM_LEVELS.length - 1} onClick={() => changeZoom(zoom + 1)}><Plus size={16} /></button>
        </div>
      </div>
      <span className="sr-only" aria-live="polite">{label}</span>
    </section>
  );
}

function fitWidth(width: number, height: number, double: boolean, aspect: number) {
  const reserves = width >= 675 ? 56 : 26;
  return Math.min((width - reserves) / (double ? 2 : 1), Math.max(80, height - 38) * aspect, double ? 560 : 680);
}
