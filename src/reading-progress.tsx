import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { chapterPageCount, type Chapter } from './storage';

export function bookPagination(chapters: Chapter[]) {
  let total = 0;
  const sections: { chapter: Chapter; offset: number; end: number }[] = [];
  for (const chapter of chapters) {
    const count = chapterPageCount(chapter);
    if (!count) return;
    const offset = total;
    total += count;
    if (!Number.isSafeInteger(total)) return;
    sections.push({ chapter, offset, end: total });
  }
  if (!total) return;
  return {
    total,
    at(number: number) {
      if (!Number.isFinite(number)) return;
      const page = Math.max(1, Math.min(total, Math.round(number)));
      const section = sections.find(({ end }) => page <= end)!;
      return { chapter: section.chapter, page: page - section.offset };
    },
  };
}

type Pagination = NonNullable<ReturnType<typeof bookPagination>>;

export function ReadingProgress({ pagination, current, requested, scope, onJump }: {
  pagination?: Pagination; current: number; requested: number; scope: string; onJump: (page: number) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; left: number; width: number } | null>(null);
  const [preview, setPreview] = useState<number>();
  const help = useId();
  const total = pagination?.total;

  function clearPreview() {
    const active = drag.current;
    drag.current = null;
    setPreview(undefined);
    if (active && input.current?.hasPointerCapture(active.id)) input.current.releasePointerCapture(active.id);
  }

  useLayoutEffect(() => {
    clearPreview();
    window.addEventListener('blur', clearPreview);
    return () => window.removeEventListener('blur', clearPreview);
  }, [scope, total]);

  if (!pagination || !total) {
    return <p className="reading-progress reading-progress-unavailable">Gesamtseitenzahl nicht verfügbar</p>;
  }

  // Keep the thumb at the destination after release even when the previous
  // spread is still on screen while the requested PDF loads.
  const pending = preview === undefined && requested !== current;
  const value = preview ?? requested;
  const destination = pagination.at(value)!;
  const context = `Kapitel: ${destination.chapter.title} · PDF-Seite ${destination.page}`;
  const percent = Math.round(100 * value / total);
  const exactPercent = value === total ? 100 : Math.min(percent, 99);
  const valueText = `${pending ? 'Lade Seite' : 'Seite'} ${value} von ${total} · ${context}`;
  const pageAtX = (clientX: number, track: NonNullable<typeof drag.current>) =>
    Math.max(1, Math.min(total, Math.ceil((clientX - track.left) / track.width * total)));

  return (
    <div className="reading-progress" style={{ '--reading-progress': `${100 * value / total}%` } as CSSProperties}>
      <div className="reading-progress-rail" ref={rail} aria-hidden="true">
        <div className="reading-progress-fill" />
        {total > 1 && <div className="reading-progress-thumb" />}
        {preview !== undefined && <div className="reading-progress-preview">
          <strong>Seite {preview} von {total}</strong>
          <span>{destination.chapter.title} · PDF-Seite {destination.page}</span>
        </div>}
      </div>
      {total > 1 ? <>
        <span className="sr-only" id={help}>Mit den Pfeiltasten zur nächsten oder vorherigen Seite springen, mit Pos1 und Ende zum Anfang oder Ende des Buches.</span>
        <input ref={input} className="reading-progress-input" type="range" min={1} max={total} value={value}
          aria-label="Lesefortschritt" aria-valuetext={valueText} aria-describedby={help}
          onChange={(event) => {
            // Native value changes from assistive technology still navigate.
            if (!drag.current) onJump(event.currentTarget.valueAsNumber);
          }}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || drag.current) return;
            const bounds = rail.current?.getBoundingClientRect();
            if (!bounds?.width) return;
            // Own pointer gestures so native range changes never load a PDF
            // mid-drag. Keyboard and assistive actions keep the range semantics.
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            const next = { id: event.pointerId, left: bounds.left, width: bounds.width };
            drag.current = next;
            setPreview(pageAtX(event.clientX, next));
          }}
          onPointerMove={(event) => {
            if (drag.current?.id === event.pointerId) setPreview(pageAtX(event.clientX, drag.current));
          }}
          onPointerUp={(event) => {
            if (drag.current?.id !== event.pointerId) return;
            const target = pageAtX(event.clientX, drag.current);
            clearPreview();
            onJump(target);
          }}
          onPointerCancel={(event) => { if (drag.current?.id === event.pointerId) clearPreview(); }}
          onLostPointerCapture={(event) => { if (drag.current?.id === event.pointerId) clearPreview(); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && drag.current) {
              event.preventDefault();
              clearPreview();
              return;
            }
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const step = Math.max(1, Math.round(total / 10));
            const jumps: Record<string, number> = {
              ArrowLeft: requested - 1, ArrowDown: requested - 1,
              ArrowRight: requested + 1, ArrowUp: requested + 1,
              Home: 1, End: total, PageUp: requested + step, PageDown: requested - step,
            };
            const target = jumps[event.key];
            if (typeof target !== 'number') return;
            event.preventDefault();
            if (!drag.current) onJump(Math.max(1, Math.min(total, target)));
          }} />
      </> : <span className="sr-only">Lesefortschritt: {valueText}</span>}
      <span className="reading-progress-percent" aria-hidden="true">{exactPercent} %</span>
    </div>
  );
}
