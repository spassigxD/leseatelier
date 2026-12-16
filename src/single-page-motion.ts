import type { Book, Position } from './storage';

type Direction = 'next' | 'prev';
type Target = { key: string; position: Position };
type Options = {
  enabled: boolean;
  scope: string;
  book: Book;
  position?: Position;
  requestedKey: string;
  visibleKey: string;
  stage: HTMLDivElement | null;
  targets: Record<Direction, Target | undefined>;
  canDrag: () => boolean;
  commit: (position: Position) => void;
};
type Sample = { x: number; time: number };
type Drag = {
  id: number; start: Sample; y: number; offset: number; locked: boolean; samples: Sample[];
};
type Turn = {
  stage: HTMLDivElement;
  sheet: HTMLElement;
  distance: number;
  scrollTop: number;
  x: number;
  revealed?: HTMLElement;
  animation?: Animation;
  waiting?: { direction: Direction; velocity: number };
  committed?: string;
};

const transform = (x: number) => `translate3d(${x}px, 0, 0)`;
const directionOf = (x: number): Direction => x < 0 ? 'next' : 'prev';
const signOf = (direction: Direction) => direction === 'next' ? -1 : 1;
const limit = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

/** One turn owns the existing page nodes until it settles. Only the final
 * commit changes React's position; drag frames never render React or a PDF. */
export class SinglePageMotion {
  private options?: Options;
  private drag?: Drag;
  private turn?: Turn;
  private queued?: Direction;
  private wantedX = 0;
  private frame = 0;

  sync(options: Options) {
    const previous = this.options;
    this.options = options;
    if (!previous) return;
    const seek = previous.position !== options.position || previous.requestedKey !== options.requestedKey;
    if (!options.enabled || previous.book !== options.book || previous.scope !== options.scope || previous.stage !== options.stage
      || (seek && this.turn?.committed !== options.requestedKey)) {
      this.reset();
      return;
    }
    if (previous.visibleKey !== options.visibleKey) this.reset(false);
    if (options.requestedKey !== options.visibleKey) return;
    const waiting = this.turn?.waiting;
    if (waiting) this.finish(waiting.direction, waiting.velocity);
    else if (this.drag?.locked) this.schedule();
    else if (!this.turn && this.queued) {
      const direction = this.queued;
      this.queued = undefined;
      this.step(direction);
    }
  }

  reset(clearQueue = true) {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.drag = undefined;
    if (clearQueue) this.queued = undefined;
    const turn = this.turn;
    this.turn = undefined;
    if (!turn) return;
    turn.animation?.cancel();
    turn.sheet.style.removeProperty('transform');
    this.reveal(turn, undefined);
    delete turn.stage.dataset.singlePhase;
    delete turn.stage.dataset.singleDirection;
  }

  step(direction: Direction) {
    if (this.drag) return;
    if (this.turn) {
      this.queued = direction; // Coalesce repeated keys/taps into one following turn.
      return;
    }
    if (this.options?.targets[direction]) this.finish(direction, 0);
  }

  down(event: PointerEvent) {
    if (event.pointerType !== 'touch') return;
    if (!event.isPrimary) {
      if (this.drag) this.cancel(this.drag.id);
      return;
    }
    const options = this.options;
    if (!options?.enabled || options.requestedKey !== options.visibleKey || !options.canDrag()) return;
    let offset = 0;
    if (this.turn) {
      // A returning sheet can be picked up again at its current position.
      if (this.turn.stage.dataset.singlePhase !== 'returning' || !this.turn.animation) return;
      offset = new DOMMatrixReadOnly(getComputedStyle(this.turn.sheet).transform).m41;
      const animation = this.turn.animation;
      this.turn.animation = undefined;
      this.apply(this.turn, offset);
      animation.cancel();
      this.turn.stage.dataset.singlePhase = 'dragging';
      this.wantedX = offset;
    }
    const start = { x: event.clientX, time: event.timeStamp };
    this.drag = { id: event.pointerId, start, y: event.clientY, offset, locked: false, samples: [start] };
  }

  move(event: PointerEvent) {
    const drag = this.drag;
    if (event.pointerId !== drag?.id) return false;
    const dx = event.clientX - drag.start.x;
    if (!drag.locked) {
      const dy = Math.abs(event.clientY - drag.y);
      if (Math.hypot(dx, dy) < 9) return false;
      if (Math.abs(dx) < dy * 1.25 || event.timeStamp - drag.start.time > 340 || !this.options?.canDrag()) {
        this.cancel(drag.id);
        return false;
      }
      drag.locked = true;
    }
    this.sample(drag, event);
    this.wantedX = dx + drag.offset;
    this.schedule();
    return true;
  }

  up(event: PointerEvent) {
    const drag = this.drag;
    if (event.pointerId !== drag?.id) return;
    this.drag = undefined;
    if (!drag.locked) {
      if (this.turn) this.finish(undefined, 0);
      return;
    }
    this.sample(drag, event);
    this.wantedX = event.clientX - drag.start.x + drag.offset;
    const turn = this.draw();
    if (!turn) return;
    const raw = this.wantedX;
    const first = drag.samples[0];
    const velocity = (event.clientX - first.x) / Math.max(12, event.timeStamp - first.time);
    const projected = Math.abs(raw) + limit(velocity * Math.sign(raw) * 100, -90, 105);
    const threshold = limit(turn.distance * .22, 56, 120);
    const commit = Math.abs(raw) >= 24 && projected >= threshold && this.options?.targets[directionOf(raw)];
    this.finish(commit ? directionOf(raw) : undefined, velocity);
  }

  cancel(pointerId: number) {
    if (this.drag?.id !== pointerId) return;
    this.drag = undefined;
    if (this.turn) this.finish(undefined, 0);
    else {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  private sample(drag: Drag, event: PointerEvent) {
    drag.samples.push({ x: event.clientX, time: event.timeStamp });
    while (drag.samples.length > 1 && event.timeStamp - drag.samples[0].time > 100) drag.samples.shift();
  }

  private start() {
    if (this.turn) return this.turn;
    const stage = this.options?.stage;
    const sheet = stage?.querySelector<HTMLElement>('[data-layer="current"] .page-slot:has([data-finished="true"][data-rendered="true"])');
    if (!stage || !sheet) return;
    this.turn = {
      stage, sheet, distance: Math.ceil((stage.clientWidth + sheet.offsetWidth) / 2) + 32,
      scrollTop: stage.closest('.reader-viewport')?.scrollTop ?? 0, x: 0,
    };
    return this.turn;
  }

  private layer(direction: Direction) {
    const target = this.options?.targets[direction];
    if (!target) return;
    return Array.from(this.options?.stage?.children ?? []).find((node): node is HTMLElement =>
      node instanceof HTMLElement && node.dataset.singleKey === target.key);
  }

  private reveal(turn: Turn, layer: HTMLElement | undefined, direction?: Direction) {
    if (turn.revealed !== layer) {
      turn.revealed?.removeAttribute('data-single-revealed');
      turn.revealed?.style.removeProperty('top');
      if (layer && turn.scrollTop) layer.style.top = `${turn.scrollTop}px`;
    }
    turn.revealed = layer;
    if (layer) {
      layer.setAttribute('data-single-revealed', '');
      turn.stage.dataset.singleDirection = direction;
    }
  }

  private apply(turn: Turn, x: number) {
    turn.x = x;
    turn.sheet.style.transform = transform(x);
  }

  private schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private draw() {
    const turn = this.start();
    if (!turn) return;
    const direction = directionOf(this.wantedX);
    const layer = this.layer(direction);
    const ready = Boolean(layer?.querySelector('[data-finished="true"][data-rendered="true"]'));
    // Keep cold/corrupt neighbors covered, even if the pointer has already
    // travelled far enough to request the turn.
    this.reveal(turn, ready ? layer : undefined, direction);
    turn.stage.dataset.singlePhase = ready ? 'dragging' : 'tracking';
    this.apply(turn, ready ? limit(this.wantedX, -turn.distance, turn.distance) : 0);
    return turn;
  }

  private finish(direction: Direction | undefined, velocity: number) {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const turn = this.start();
    const target = direction && this.options?.targets[direction];
    if (!turn) {
      if (target) this.options?.commit(target.position);
      return;
    }
    turn.waiting = undefined;
    if (direction && target) {
      const layer = this.layer(direction);
      const painted = layer?.querySelector<HTMLElement>('[data-finished="true"]');
      if (!painted) {
        turn.waiting = { direction, velocity };
        turn.stage.dataset.singlePhase = 'waiting';
        return;
      }
      if (painted.dataset.rendered !== 'true') {
        this.commit(turn, target);
        return;
      }
      this.reveal(turn, layer, direction);
    }
    const end = direction && target ? turn.distance * signOf(direction) : 0;
    const remaining = Math.abs(end - turn.x);
    const complete = () => {
      if (target) this.commit(turn, target);
      else {
        this.reset(false);
        const queued = this.queued;
        this.queued = undefined;
        if (queued) this.step(queued);
      }
    };
    if (remaining < .5) { complete(); return; }
    turn.stage.dataset.singlePhase = target ? 'settling' : 'returning';
    const releaseSpeed = Math.max(0, velocity * Math.sign(end - turn.x));
    const duration = target
      ? limit(125 + (remaining / turn.distance) * 145 - releaseSpeed * 34, 120, 270)
      : limit(125 + remaining * .3, 125, 225);
    const animation = turn.sheet.animate([{ transform: transform(turn.x) }, { transform: transform(end) }], {
      duration, easing: 'cubic-bezier(.18,.67,.27,1)', fill: 'forwards',
    });
    turn.animation = animation;
    void animation.finished.then(() => {
      if (this.turn === turn && turn.animation === animation) complete();
    }).catch(() => undefined);
  }

  private commit(turn: Turn, target: Target) {
    turn.committed = target.key;
    this.options?.commit(target.position);
  }
}
