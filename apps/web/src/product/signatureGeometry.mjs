// Canonical coordinates: integer thousandths of an unrotated PDF user unit.
// PDF.js viewport conversions account for CropBox, rotation and UserUnit.
const LIMIT = 100_000_000;

export function validRect(rect) {
  return Array.isArray(rect) && rect.length === 4 &&
    rect.every(n => Number.isSafeInteger(n) && Math.abs(n) <= LIMIT) &&
    rect[0] < rect[2] && rect[1] < rect[3];
}

export function containsRect(outer, inner) {
  return validRect(outer) && validRect(inner) &&
    outer[0] <= inner[0] && outer[1] <= inner[1] &&
    outer[2] >= inner[2] && outer[3] >= inner[3];
}

export function overlapsRect(a, b) {
  return validRect(a) && validRect(b) &&
    a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

function displayRect(a, b) {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}

export function toPdfRect(viewport, rect, crop) {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite) ||
      rect[0] < 0 || rect[1] < 0 || rect[2] > viewport.width ||
      rect[3] > viewport.height || rect[0] >= rect[2] || rect[1] >= rect[3]) return null;
  const a = viewport.convertToPdfPoint(rect[0], rect[1]);
  const b = viewport.convertToPdfPoint(rect[2], rect[3]);
  const result = displayRect(a, b).map(n => Math.round(n * 1000));
  return containsRect(crop, result) ? result : null;
}

export function toDisplayRect(viewport, rect) {
  if (!validRect(rect)) return null;
  const a = viewport.convertToViewportPoint(rect[0] / 1000, rect[1] / 1000);
  const b = viewport.convertToViewportPoint(rect[2] / 1000, rect[3] / 1000);
  const result = displayRect(a, b);
  if (!result.every(Number.isFinite) || result[0] >= result[2] || result[1] >= result[3]) return null;
  return result;
}

export function clampDrag(start, end, width, height) {
  if (![...start, ...end, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const clamp = (p) => [Math.max(0, Math.min(width, p[0])), Math.max(0, Math.min(height, p[1]))];
  const rect = displayRect(clamp(start), clamp(end));
  return rect[2] - rect[0] >= 8 && rect[3] - rect[1] >= 8 ? rect : null;
}

export function moveRect(rect, dx, dy, width, height) {
  if (!rect.every(Number.isFinite) || ![dx, dy, width, height].every(Number.isFinite) ||
      rect[0] < 0 || rect[1] < 0 || rect[2] > width || rect[3] > height ||
      rect[0] >= rect[2] || rect[1] >= rect[3]) return null;
  dx = Math.max(-rect[0], Math.min(width - rect[2], dx));
  dy = Math.max(-rect[1], Math.min(height - rect[3], dy));
  return [rect[0] + dx, rect[1] + dy, rect[2] + dx, rect[3] + dy];
}
