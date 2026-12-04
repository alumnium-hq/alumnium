// @ts-check

/// <reference lib="dom" />

// oxlint-disable-next-line no-unused-vars -- evaluated as a function by the drivers
function mapState(/** @type {Element | null} */ target) {
  // Returns what a map shows: its visible box, its pins with their positions
  // (all in viewport coordinates), and its center and zoom level when the map
  // publishes them. Without a target it describes the first map on screen.
  // Null if there is no map.
  const MAPS =
    '[aria-roledescription="map"], .gm-style, .leaflet-container, .maplibregl-map, .mapboxgl-map';
  const LIBRARIES =
    ".gm-style, .leaflet-container, .maplibregl-map, .mapboxgl-map";
  const CONTROLS =
    ".gmnoprint, .gm-style-cc, .gm-control-active, .leaflet-control-container, .maplibregl-control-container, .mapboxgl-control-container, a[href]";
  const PINS =
    '[role="button"], button, [role="img"], img[alt], [title], [aria-label]';
  const MAX_PINS = 40;

  const onScreen = (/** @type {Element} */ element) => {
    const rect = element.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > 0 &&
      rect.bottom > 0 &&
      rect.left < innerWidth &&
      rect.top < innerHeight
    );
  };
  const map = target ?? [...document.querySelectorAll(MAPS)].find(onScreen);
  if (!map) return null;

  const rect = map.getBoundingClientRect();
  const x = Math.max(rect.left, 0);
  const y = Math.max(rect.top, 0);
  const box = {
    x,
    y,
    width: Math.min(rect.right, innerWidth) - x,
    height: Math.min(rect.bottom, innerHeight) - y,
  };
  if (box.width <= 0 || box.height <= 0) return null;

  // Pins are often siblings of the element that takes the gestures, inside
  // wrappers drawn over the same box.
  let frame = map;
  while (frame.parentElement) {
    const outer = frame.parentElement.getBoundingClientRect();
    const same =
      Math.abs(outer.left - rect.left) < 2 &&
      Math.abs(outer.top - rect.top) < 2 &&
      Math.abs(outer.width - rect.width) < 2 &&
      Math.abs(outer.height - rect.height) < 2;
    if (!same) break;
    frame = frame.parentElement;
  }
  const root =
    map.closest(LIBRARIES) ?? frame.querySelector(LIBRARIES) ?? frame;

  /** @type {{ name: string, x: number, y: number }[]} */
  const pins = [];
  for (const element of root.querySelectorAll(PINS)) {
    if (pins.length >= MAX_PINS) break;
    if (element === map || element.closest(CONTROLS)) continue;
    const name = (
      element.getAttribute("aria-label") ||
      element.getAttribute("title") ||
      element.getAttribute("alt") ||
      element.querySelector("[aria-label]")?.getAttribute("aria-label") ||
      element.textContent ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();
    if (!name) continue;
    // A pin can have no size of its own: its position is still where it is.
    const pin = element.getBoundingClientRect();
    if (!pin.width && !pin.height && !pin.left && !pin.top) continue;
    const point = { x: pin.left + pin.width / 2, y: pin.top + pin.height / 2 };
    // A pin is often several elements at one position: keep the first name.
    if (
      pins.some((other) => Math.hypot(other.x - point.x, other.y - point.y) < 6)
    )
      continue;
    pins.push({ name: name.slice(0, 80), ...point });
  }

  // Google Maps publishes its center and zoom level in its "Open in Maps" link.
  const link = /** @type {HTMLAnchorElement | null} */ (
    frame.querySelector('a[href*="maps.google.com/maps?"]')
  );
  const position = link && new URL(link.href).searchParams;
  const [latitude, longitude] = (position?.get("ll") ?? "")
    .split(",")
    .map(Number);
  const zoom = Number(position?.get("z") ?? NaN);
  const known =
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Number.isFinite(zoom);

  return {
    box,
    pins,
    center: known ? { latitude, longitude } : null,
    zoom: known ? zoom : null,
  };
}
