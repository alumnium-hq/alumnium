// @ts-check

/// <reference lib="dom" />

// oxlint-disable-next-line no-unused-vars -- evaluated as a function by the drivers
function controlAt(
  /** @type {Element | null} */ target,
  /** @type {number} */ x,
  /** @type {number} */ y,
) {
  // Names the control drawn over a point of the viewport: maps don't zoom under
  // one. The target and the map's own pins are not controls. Null if none.
  const LIBRARIES =
    ".gm-style, .leaflet-container, .maplibregl-map, .mapboxgl-map";
  const CONTROLS =
    ".gmnoprint, .gm-style-cc, .gm-control-active, .leaflet-control-container, .maplibregl-control-container, .mapboxgl-control-container";
  const hit = document.elementFromPoint(x, y);
  const control = hit?.closest("button, a[href], input, select, textarea");
  if (!control) return null;
  if (target && (control.contains(target) || target.contains(control)))
    return null;
  const pin =
    control.matches("button") &&
    control.closest(LIBRARIES) &&
    !control.closest(CONTROLS);
  if (pin) return null;
  return (
    (control.getAttribute("aria-label") || control.textContent || "")
      .trim()
      .slice(0, 40) || "control"
  );
}
