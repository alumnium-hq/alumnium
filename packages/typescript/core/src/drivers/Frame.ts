/** A rectangle on the screen, in the coordinates the driver taps and swipes with. */
export class Frame {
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
   * belongs to that one. The edges of the overlapping frames cut this frame into cells that are
   * each covered or free as a whole, and the point is the middle of the nearest free cell.
   */
  closestCenter(overlapping: Frame[]): Frame.Point | null {
    if (this.empty) return null;

    const center = this.center;
    if (!overlapping.some((frame) => frame.contains(center))) return center;

    const xs = cuts(
      this.x,
      this.x + this.width,
      overlapping.flatMap((frame) => [frame.x, frame.x + frame.width]),
    );
    const ys = cuts(
      this.y,
      this.y + this.height,
      overlapping.flatMap((frame) => [frame.y, frame.y + frame.height]),
    );

    let closest: Frame.Point | null = null;
    let distance = Infinity;
    for (let row = 1; row < ys.length; row++) {
      for (let column = 1; column < xs.length; column++) {
        const cell = {
          x: (xs[column - 1]! + xs[column]!) / 2,
          y: (ys[row - 1]! + ys[row]!) / 2,
        };
        if (overlapping.some((frame) => frame.contains(cell))) continue;
        const cellDistance = Math.hypot(cell.x - center.x, cell.y - center.y);
        if (cellDistance < distance) {
          closest = cell;
          distance = cellDistance;
        }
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

/** The ends of the range from `start` to `end` and the `edges` inside it, in order. */
function cuts(start: number, end: number, edges: number[]): number[] {
  const inside = edges.filter((edge) => edge > start && edge < end);
  return [...new Set([start, ...inside, end])].sort((a, b) => a - b);
}
