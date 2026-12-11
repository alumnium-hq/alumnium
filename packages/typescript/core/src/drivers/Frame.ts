/** A rectangle on the screen, in the coordinates the driver taps and swipes with. */
export class Frame {
  /** Candidate points tried across a frame whose centre is covered. */
  static readonly #GRID = { columns: 5, rows: 3 };

  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;

  constructor(x: number, y: number, width: number, height: number) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
  }

  get area(): number {
    return this.empty ? 0 : this.width * this.height;
  }

  /** Whether the frame has no visible area, as the intersection of two apart frames has. */
  get empty(): boolean {
    return this.width <= 0 || this.height <= 0;
  }

  get center(): Frame.Point {
    return { x: this.x + this.width / 2, y: this.y + this.height / 2 };
  }

  contains(point: Frame.Point): boolean {
    return (
      point.x >= this.x &&
      point.x <= this.x + this.width &&
      point.y >= this.y &&
      point.y <= this.y + this.height
    );
  }

  overlaps(other: Frame): boolean {
    return !this.intersection(other).empty;
  }

  /** The part both frames share, which is empty when they are apart. */
  intersection(other: Frame): Frame {
    const x = Math.max(this.x, other.x);
    const y = Math.max(this.y, other.y);
    return new Frame(
      x,
      y,
      Math.min(this.x + this.width, other.x + other.width) - x,
      Math.min(this.y + this.height, other.y + other.height) - y,
    );
  }

  /**
   * The point of the frame closest to its centre that none of `overlapping` covers: the centre
   * itself when it is free, or null when no point is.
   *
   * A tap goes to whatever is drawn on top, so the centre of an element under another one
   * belongs to that one. Points are taken from a grid across the frame, not searched exactly.
   */
  closestCenter(overlapping: Frame[]): Frame.Point | null {
    if (this.empty) return null;

    const center = this.center;
    const { columns, rows } = Frame.#GRID;
    const candidates = [center];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        candidates.push({
          x: this.x + (this.width * (column + 0.5)) / columns,
          y: this.y + (this.height * (row + 0.5)) / rows,
        });
      }
    }

    let closest: Frame.Point | null = null;
    let distance = Infinity;
    for (const candidate of candidates) {
      if (overlapping.some((frame) => frame.contains(candidate))) continue;
      const candidateDistance = Math.hypot(
        candidate.x - center.x,
        candidate.y - center.y,
      );
      if (candidateDistance < distance) {
        closest = candidate;
        distance = candidateDistance;
      }
    }
    return closest;
  }
}

export namespace Frame {
  export interface Point {
    x: number;
    y: number;
  }
}
