export type Rect = [number, number, number, number];
export type Point = [number, number];
export type Viewport = {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
  convertToViewportPoint(x: number, y: number): number[];
};
export function validRect(rect: unknown): rect is Rect;
export function containsRect(outer: Rect, inner: Rect): boolean;
export function overlapsRect(a: Rect, b: Rect): boolean;
export function toPdfRect(viewport: Viewport, rect: Rect, crop: Rect): Rect | null;
export function toDisplayRect(viewport: Viewport, rect: Rect): Rect | null;
export function clampDrag(start: Point, end: Point, width: number, height: number): Rect | null;
export function moveRect(rect: Rect, dx: number, dy: number, width: number, height: number): Rect | null;
