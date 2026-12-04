// @ts-check

/// <reference lib="dom" />

// oxlint-disable-next-line no-unused-vars -- evaluated as a function by the drivers
function clippedSide(/** @type {Element} */ element) {
  // Returns the side on which the element is cut off by a container that hides
  // what is outside it, as a map does with the pins it has panned away from.
  // Null when the center of the element is inside all of its containers.
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  for (
    let container = element.parentElement;
    container;
    container = container.parentElement
  ) {
    const { overflowX, overflowY } = getComputedStyle(container);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const box = container.getBoundingClientRect();
    // Containers with no size hide content that is shown in other ways.
    if (box.width <= 1 || box.height <= 1) continue;
    const sides = [
      ...(overflowX !== "visible" && x < box.left ? ["left"] : []),
      ...(overflowX !== "visible" && x > box.right ? ["right"] : []),
      ...(overflowY !== "visible" && y < box.top ? ["up"] : []),
      ...(overflowY !== "visible" && y > box.bottom ? ["down"] : []),
    ];
    if (sides.length) return sides.join(" and ");
  }
  return null;
}
