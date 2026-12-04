import {
  clippedSideScriptSource,
  mapStateScriptSource,
} from "./scripts/bundledScripts.ts";

interface Point {
  x: number;
  y: number;
}

/** What a map shows, as measured by scripts/mapState.js in viewport coordinates. */
export interface MapState {
  box: { x: number; y: number; width: number; height: number };
  pins: ({ name: string } & Point)[];
  center: MapState.Location | null;
  zoom: number | null;
}

/** What a map shows, in the terms a caller can act on. */
export interface MapView {
  center?: MapState.Location;
  zoom?: number;
  /** Names of the pins that can be seen and clicked. */
  pins_in_view: string[];
  /** Pins that the page has but the map doesn't show, with the pans that center them. */
  pins_out_of_view: { name: string; pan: string }[];
}

/** How a driver reads and drags a map. Maps only follow real pointer events. */
export interface MapActions {
  state(): Promise<MapState | null>;
  drag(from: Point, to: Point): Promise<void>;
}

export namespace MapState {
  export interface Location {
    latitude: number;
    longitude: number;
  }
}

/** Side of a map tile at zoom level 0, the same in all web maps. */
const TILE = 256;
/** A location this close to the center counts as centered. */
const TOLERANCE = 4;
/** Part of the map's size that one drag covers at most. */
const DRAG = 0.4;
const MAX_DRAGS = 40;

function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

/** Reads what a map shows, and works out where its places are on screen. */
export class Maps {
  /** `scripts/mapState.js` as a function expression and as a WebDriver script. */
  static readonly STATE_EXPRESSION = `(${mapStateScriptSource})`;
  static readonly STATE_SCRIPT = `return (${mapStateScriptSource})(arguments[0]);`;
  /** `scripts/clippedSide.js` as a function expression. */
  static readonly CLIPPED_SIDE_EXPRESSION = `(${clippedSideScriptSource})`;
  /**
   * Function expression that names the button or link drawn over a point,
   * unless it is the target itself. Maps don't zoom while the pointer is over
   * their controls.
   */
  static readonly CONTROL_AT_EXPRESSION = `((target, x, y) => {
    const hit = document.elementFromPoint(x, y);
    const control = hit && hit.closest("button, a[href], input, select, textarea");
    if (!control) return null;
    if (target && (control.contains(target) || target.contains(control))) return null;
    return (control.getAttribute("aria-label") || control.textContent || "").trim().slice(0, 40) || "control";
  })`;

  static centerOf(state: MapState): Point {
    return {
      x: state.box.x + state.box.width / 2,
      y: state.box.y + state.box.height / 2,
    };
  }

  static inView(state: MapState, point: Point): boolean {
    const { x, y, width, height } = state.box;
    return (
      point.x >= x &&
      point.x <= x + width &&
      point.y >= y &&
      point.y <= y + height
    );
  }

  /**
   * Where a location is on screen, by the Web Mercator projection that web
   * maps share. Null when the map doesn't publish its center and zoom level.
   */
  static pointOf(state: MapState, location: MapState.Location): Point | null {
    if (!state.center || state.zoom === null) return null;
    const world = TILE * 2 ** state.zoom;
    const vertical = (latitude: number) => {
      const sin = Math.sin((clamp(latitude, 85.05) * Math.PI) / 180);
      return (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
    };
    // The shorter way around the world.
    const turn =
      ((((location.longitude - state.center.longitude + 180) % 360) + 360) %
        360) -
      180;
    const center = Maps.centerOf(state);
    return {
      x: center.x + (turn / 360) * world,
      y:
        center.y +
        vertical(location.latitude) -
        vertical(state.center.latitude),
    };
  }

  /**
   * The pans that bring a point to the center of the map, as PanInDirectionTool
   * counts them: each pan moves the view by half of its size.
   */
  static pansTo(state: MapState, point: Point): string {
    const center = Maps.centerOf(state);
    const across = (point.x - center.x) / (state.box.width / 2);
    const down = (point.y - center.y) / (state.box.height / 2);
    const part = (pans: number, forth: string, back: string) =>
      Math.abs(pans) < 0.05
        ? []
        : [`${Math.abs(pans).toFixed(1)} ${pans > 0 ? forth : back}`];
    return (
      [...part(across, "right", "left"), ...part(down, "down", "up")].join(
        ", ",
      ) || "none"
    );
  }

  static view(state: MapState): MapView {
    return {
      ...(state.center && { center: state.center }),
      ...(state.zoom !== null && { zoom: state.zoom }),
      pins_in_view: state.pins
        .filter((pin) => Maps.inView(state, pin))
        .map((pin) => pin.name),
      pins_out_of_view: state.pins
        .filter((pin) => !Maps.inView(state, pin))
        .map((pin) => ({ name: pin.name, pan: Maps.pansTo(state, pin) })),
    };
  }

  /**
   * Drags the map until the location is at its center. Each drag is planned
   * from where the map is by then, so drags the map cuts short don't add up.
   */
  static async panTo(
    actions: MapActions,
    location: MapState.Location,
  ): Promise<void> {
    let last: MapState.Location | null = null;
    for (let drags = 0; drags < MAX_DRAGS; drags++) {
      const state = await actions.state();
      const point = state && Maps.pointOf(state, location);
      if (!state || !point) {
        throw new Error(
          "This map doesn't tell where its center is, so it can't be panned to a location. Pan it in a direction instead.",
        );
      }
      const center = Maps.centerOf(state);
      const x = point.x - center.x;
      const y = point.y - center.y;
      if (Math.hypot(x, y) <= TOLERANCE) return;
      // A map that stopped moving has reached its edge.
      const stuck =
        last?.latitude === state.center?.latitude &&
        last?.longitude === state.center?.longitude;
      if (stuck) return;
      last = state.center;

      // Dragging the content one way moves the view the other way.
      const moveX = clamp(x, state.box.width * DRAG);
      const moveY = clamp(y, state.box.height * DRAG);
      await actions.drag(
        { x: center.x + moveX / 2, y: center.y + moveY / 2 },
        { x: center.x - moveX / 2, y: center.y - moveY / 2 },
      );
    }
  }
}
