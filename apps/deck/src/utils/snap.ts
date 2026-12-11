import type { SlideElement } from "../types/presentation.ts";

export interface SnapGuide {
  orientation: "vertical" | "horizontal";
  position: number;
  start: number;
  end: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

const SNAP_THRESHOLD = 6;

interface AnchorLine {
  pos: number;
  spanStart: number;
  spanEnd: number;
}

/**
 * Computes magnetic alignment snapping for a dragged element against
 * slide canvas centers/edges and sibling element edges/centers.
 */
export function computeSnapPosition(
  rawX: number,
  rawY: number,
  width: number,
  height: number,
  activeId: string | string[],
  elements: SlideElement[],
  slideWidth: number,
  slideHeight: number
): SnapResult {
  const excludedIds = Array.isArray(activeId) ? new Set(activeId) : null;
  const xAnchors: AnchorLine[] = [
    { pos: 0, spanStart: 0, spanEnd: slideHeight },
    { pos: slideWidth / 2, spanStart: 0, spanEnd: slideHeight },
    { pos: slideWidth, spanStart: 0, spanEnd: slideHeight },
  ];

  const yAnchors: AnchorLine[] = [
    { pos: 0, spanStart: 0, spanEnd: slideWidth },
    { pos: slideHeight / 2, spanStart: 0, spanEnd: slideWidth },
    { pos: slideHeight, spanStart: 0, spanEnd: slideWidth },
  ];

  for (const el of elements) {
    if (excludedIds ? excludedIds.has(el.id) : el.id === activeId) continue;
    const minY = Math.min(rawY, el.y);
    const maxY = Math.max(rawY + height, el.y + el.height);
    const minX = Math.min(rawX, el.x);
    const maxX = Math.max(rawX + width, el.x + el.width);

    xAnchors.push(
      { pos: el.x, spanStart: minY, spanEnd: maxY },
      { pos: el.x + el.width / 2, spanStart: minY, spanEnd: maxY },
      { pos: el.x + el.width, spanStart: minY, spanEnd: maxY }
    );
    yAnchors.push(
      { pos: el.y, spanStart: minX, spanEnd: maxX },
      { pos: el.y + el.height / 2, spanStart: minX, spanEnd: maxX },
      { pos: el.y + el.height, spanStart: minX, spanEnd: maxX }
    );
  }

  let bestDx: number | null = null;
  let bestXAnchor: AnchorLine | null = null;
  const candidateXPoints = [rawX, rawX + width / 2, rawX + width];

  for (const pt of candidateXPoints) {
    for (const anchor of xAnchors) {
      const diff = anchor.pos - pt;
      if (Math.abs(diff) <= SNAP_THRESHOLD) {
        if (bestDx === null || Math.abs(diff) < Math.abs(bestDx)) {
          bestDx = diff;
          bestXAnchor = anchor;
        }
      }
    }
  }

  let bestDy: number | null = null;
  let bestYAnchor: AnchorLine | null = null;
  const candidateYPoints = [rawY, rawY + height / 2, rawY + height];

  for (const pt of candidateYPoints) {
    for (const anchor of yAnchors) {
      const diff = anchor.pos - pt;
      if (Math.abs(diff) <= SNAP_THRESHOLD) {
        if (bestDy === null || Math.abs(diff) < Math.abs(bestDy)) {
          bestDy = diff;
          bestYAnchor = anchor;
        }
      }
    }
  }

  const snappedX = Math.round(rawX + (bestDx ?? 0));
  const snappedY = Math.round(rawY + (bestDy ?? 0));
  const guides: SnapGuide[] = [];

  if (bestXAnchor !== null) {
    guides.push({
      orientation: "vertical",
      position: bestXAnchor.pos,
      start: Math.max(0, Math.min(bestXAnchor.spanStart, snappedY)),
      end: Math.min(slideHeight, Math.max(bestXAnchor.spanEnd, snappedY + height)),
    });
  }

  if (bestYAnchor !== null) {
    guides.push({
      orientation: "horizontal",
      position: bestYAnchor.pos,
      start: Math.max(0, Math.min(bestYAnchor.spanStart, snappedX)),
      end: Math.min(slideWidth, Math.max(bestYAnchor.spanEnd, snappedX + width)),
    });
  }

  return { x: snappedX, y: snappedY, guides };
}
