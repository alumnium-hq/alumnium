// @ts-check

/// <reference lib="dom" />

// oxlint-disable-next-line no-unused-vars -- evaluated as a function by the drivers
function clippedSide(/** @type {Element} */ element) {
  // Returns the side on which a container that hides its overflow cuts off the
  // center of the element, as a map does with pins it has panned away from.
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  let { position } = getComputedStyle(element);
  // The page itself is not a container: hidden overflow on the body applies to
  // the viewport, which scrolls, so content past the body's box is still shown.
  const { body } = element.ownerDocument;
  for (
    let container = element.parentElement;
    container && container !== body;
    container = container.parentElement
  ) {
    const style = getComputedStyle(container);
    // A fixed or absolute element is only cut off by containers that hold it.
    const holdsFixed = style.transform !== "none" || style.filter !== "none";
    if (position === "fixed" && !holdsFixed) continue;
    if (position === "absolute" && style.position === "static" && !holdsFixed)
      continue;
    position = style.position;
    const { overflowX, overflowY } = style;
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
