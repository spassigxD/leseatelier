import type { Book, Position } from './storage';

export type Direction = 'next' | 'prev';
type Mode = 'single' | 'spread';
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
  current: HTMLElement;
  sheet?: HTMLElement;
  faces?: { front: HTMLElement; back: HTMLElement };
  distance: number;
  scrollTop: number;
  x: number;
  revealed?: HTMLElement;
  direction?: Direction;
  animations?: Animation[];
  waiting?: { direction: Direction; velocity: number };
  committed?: string;
};

const directionOf = (x: number): Direction => x < 0 ? 'next' : 'prev';
const signOf = (direction: Direction) => direction === 'next' ? -1 : 1;
const limit = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

/** One turn owns the existing page nodes until it settles. Only the final
 * commit changes React's position; drag frames never render React or a PDF. */
export class PageMotion {
  private options?: Options;
  private drag?: Drag;
  private turn?: Turn;
  private queued?: Direction;
  private wantedX = 0;
  private frame = 0;

  constructor(private readonly mode: Mode) {}

  private get phaseKey() { return this.mode === 'single' ? 'singlePhase' : 'turn'; }
  private get directionKey() { return this.mode === 'single' ? 'singleDirection' : 'direction'; }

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
    turn.animations?.forEach((animation) => animation.cancel());
    turn.sheet?.style.removeProperty('transform');
    this.reveal(turn, undefined);
    delete turn.stage.dataset[this.phaseKey];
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
      if (this.turn.stage.dataset[this.phaseKey] !== 'returning' || !this.turn.animations) return;
      const { sheet, faces, direction, distance, animations } = this.turn;
      const surface = sheet ?? faces?.front;
      if (!surface) return;
      const matrix = new DOMMatrixReadOnly(getComputedStyle(surface).transform);
      offset = sheet ? matrix.m41 : distance * (1 - matrix.m11) / 2 * signOf(direction!);
      this.turn.animations = undefined;
      this.apply(this.turn, offset);
      animations.forEach((animation) => animation.cancel());
      this.turn.stage.dataset[this.phaseKey] = 'dragging';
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
    const threshold = this.mode === 'spread' ? limit(turn.distance * .19, 52, 126) : limit(turn.distance * .22, 56, 120);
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
    const current = stage?.querySelector<HTMLElement>('[data-layer="current"]');
    if (!stage || !current || this.readiness(current) !== 'painted') return;
    const leaf = current.querySelector<HTMLElement>('.page-slot');
    if (!leaf) return;
    this.turn = {
      stage, current,
      sheet: this.mode === 'single' ? leaf : undefined,
      distance: this.mode === 'spread' ? leaf.offsetWidth * 2 : Math.ceil((stage.clientWidth + leaf.offsetWidth) / 2) + 32,
      scrollTop: stage.closest('.reader-viewport')?.scrollTop ?? 0, x: 0,
    };
    return this.turn;
  }

  private layer(direction: Direction) {
    const target = this.options?.targets[direction];
    if (!target) return;
    return Array.from(this.options?.stage?.children ?? []).find((node): node is HTMLElement =>
      node instanceof HTMLElement && node.dataset.displayKey === target.key);
  }

  private readiness(layer?: HTMLElement) {
    const pages = Array.from(layer?.querySelectorAll<HTMLElement>('.pdf-page') ?? []);
    if (!pages.length || pages.some((page) => page.dataset.finished !== 'true')) return 'waiting';
    return pages.every((page) => page.dataset.rendered === 'true') ? 'painted' : 'error';
  }

  private reveal(turn: Turn, layer: HTMLElement | undefined, direction?: Direction) {
    const attribute = this.mode === 'single' ? 'data-single-revealed' : 'data-spread-revealed';
    if (turn.revealed !== layer) {
      turn.revealed?.removeAttribute(attribute);
      turn.revealed?.style.removeProperty('top');
      if (layer && this.mode === 'single' && turn.scrollTop) layer.style.top = `${turn.scrollTop}px`;
      if (turn.faces) {
        for (const face of Object.values(turn.faces)) {
          face.removeAttribute('data-spread-face');
          face.style.removeProperty('transform');
        }
        turn.faces = undefined;
      }
    }
    turn.revealed = layer;
    turn.direction = layer ? direction : undefined;
    if (layer && direction) {
      layer.setAttribute(attribute, '');
      turn.stage.dataset[this.directionKey] = direction;
      if (this.mode === 'spread' && !turn.faces) {
        const side = direction === 'next' ? 'right' : 'left';
        const other = side === 'right' ? 'left' : 'right';
        const front = turn.current.querySelector<HTMLElement>(`[data-side="${side}"]`)!;
        const back = layer.querySelector<HTMLElement>(`[data-side="${other}"]`)!;
        front.dataset.spreadFace = 'front';
        back.dataset.spreadFace = 'back';
        turn.faces = { front, back };
        turn.stage.dataset.spreadActive = '';
      }
    } else {
      delete turn.stage.dataset[this.directionKey];
      delete turn.stage.dataset.spreadActive;
    }
  }

  private transforms(turn: Turn, x: number) {
    if (turn.sheet) return [`translate3d(${x}px, 0, 0)`];
    if (!turn.faces || !turn.direction) return [];
    // Orthographic projection: outer edge = leafWidth * cos(angle). Invert
    // that relationship so the edge, not the rotation speed, follows touch.
    const angle = Math.acos(limit(1 - 2 * Math.abs(x) / turn.distance, -1, 1)) * 180 / Math.PI;
    const sign = signOf(turn.direction);
    return [`rotateY(${sign * angle}deg)`, `rotateY(${sign * (angle - 180)}deg)`];
  }

  private surfaces(turn: Turn) {
    return turn.sheet ? [turn.sheet] : turn.faces ? [turn.faces.front, turn.faces.back] : [];
  }

  private apply(turn: Turn, x: number) {
    turn.x = x;
    const transforms = this.transforms(turn, x);
    this.surfaces(turn).forEach((node, index) => { node.style.transform = transforms[index]; });
  }

  private schedule() {
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  private draw() {
    const turn = this.start();
    if (!turn) return;
    const direction = directionOf(this.wantedX);
    const layer = this.layer(direction);
    const ready = this.readiness(layer) === 'painted';
    // Keep cold/corrupt neighbors covered, even if the pointer has already
    // travelled far enough to request the turn.
    this.reveal(turn, ready ? layer : undefined, direction);
    turn.stage.dataset[this.phaseKey] = ready ? 'dragging' : 'tracking';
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
      const readiness = this.readiness(layer);
      if (readiness === 'waiting') {
        turn.waiting = { direction, velocity };
        turn.stage.dataset[this.phaseKey] = 'waiting';
        return;
      }
      if (readiness === 'error') {
        this.commit(turn, target);
        return;
      }
      this.reveal(turn, layer, direction);
      this.apply(turn, turn.x);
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
    turn.stage.dataset[this.phaseKey] = target ? (this.mode === 'spread' ? 'playing' : 'settling') : 'returning';
    const releaseSpeed = Math.max(0, velocity * Math.sign(end - turn.x));
    const max = this.mode === 'spread' ? 350 : 270;
    const duration = target
      ? limit(125 + (remaining / turn.distance) * (max - 125) - releaseSpeed * 34, 120, max)
      : limit(125 + remaining * .3, 125, 225);
    const startTransforms = this.transforms(turn, turn.x);
    const endTransforms = this.transforms(turn, end);
    const animations = this.surfaces(turn).map((surface, index) =>
      surface.animate([{ transform: startTransforms[index] }, { transform: endTransforms[index] }], {
        duration, easing: 'cubic-bezier(.18,.67,.27,1)', fill: 'forwards',
      }));
    turn.animations = animations;
    void Promise.all(animations.map((animation) => animation.finished)).then(() => {
      if (this.turn === turn && turn.animations === animations) complete();
    }).catch(() => undefined);
  }

  private commit(turn: Turn, target: Target) {
    turn.committed = target.key;
    this.options?.commit(target.position);
  }
}
