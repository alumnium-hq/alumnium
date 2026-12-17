// @ts-check

/// <reference lib="dom" />

// oxlint-disable-next-line no-unused-vars -- evaluated as a function by the drivers
function clippedSide(/** @type {Element} */ element) {
  const rect = element.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  let { position } = getComputedStyle(element);
  const { body } = element.ownerDocument;
  for (
    let container = element.parentElement;
    container && container !== body;
    container = container.parentElement
  ) {
    const style = getComputedStyle(container);
    const holdsFixed = style.transform !== "none" || style.filter !== "none";
    if (position === "fixed" && !holdsFixed) continue;
    if (position === "absolute" && style.position === "static" && !holdsFixed)
      continue;
    position = style.position;
    const { overflowX, overflowY } = style;
    if (overflowX === "visible" && overflowY === "visible") continue;
    const box = container.getBoundingClientRect();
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
