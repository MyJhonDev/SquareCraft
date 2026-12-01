export const CREATIVE_PALETTE_COLUMNS = 9;
export const CREATIVE_PALETTE_MIN_ROWS = 5;

/** Keep every visible icon aligned with the fixed slot grid while the catalog scrolls. */
export function creativePaletteRows<T>(items: readonly T[]): (T | null)[][] {
  const rowCount = Math.max(
    CREATIVE_PALETTE_MIN_ROWS,
    Math.ceil(items.length / CREATIVE_PALETTE_COLUMNS),
  );
  return Array.from({ length: rowCount }, (_, row) =>
    Array.from({ length: CREATIVE_PALETTE_COLUMNS }, (_, column) =>
      items[row * CREATIVE_PALETTE_COLUMNS + column] ?? null,
    ),
  );
}

export interface CreativeScrollbarMetrics {
  thumbHeight: number;
  thumbTop: number;
  maxThumbTop: number;
  maxScrollTop: number;
  progress: number;
}

export function creativeScrollbarMetrics(
  scrollTop: number,
  viewportHeight: number,
  contentHeight: number,
  trackHeight: number,
  minThumbHeight = 20,
): CreativeScrollbarMetrics {
  const safeTrack = Math.max(0, trackHeight);
  const maxScrollTop = Math.max(0, contentHeight - viewportHeight);
  if (!safeTrack || !maxScrollTop || !viewportHeight || !contentHeight) {
    return { thumbHeight: safeTrack, thumbTop: 0, maxThumbTop: 0, maxScrollTop, progress: 0 };
  }
  const thumbHeight = Math.min(
    safeTrack,
    Math.max(Math.min(minThumbHeight, safeTrack), safeTrack * viewportHeight / contentHeight),
  );
  const maxThumbTop = safeTrack - thumbHeight;
  const progress = Math.max(0, Math.min(1, scrollTop / maxScrollTop));
  return {
    thumbHeight,
    thumbTop: maxThumbTop * progress,
    maxThumbTop,
    maxScrollTop,
    progress,
  };
}

export function creativeScrollTopFromPointer(
  pointerY: number,
  trackTop: number,
  metrics: CreativeScrollbarMetrics,
): number {
  if (!metrics.maxScrollTop || !metrics.maxThumbTop) return 0;
  const thumbTop = Math.max(
    0,
    Math.min(metrics.maxThumbTop, pointerY - trackTop - metrics.thumbHeight / 2),
  );
  return thumbTop / metrics.maxThumbTop * metrics.maxScrollTop;
}

/** Convert a captured thumb drag into a clamped content offset. */
export function creativeScrollTopFromDrag(
  deltaY: number,
  startScrollTop: number,
  metrics: CreativeScrollbarMetrics,
): number {
  if (!metrics.maxScrollTop || !metrics.maxThumbTop) return 0;
  return Math.max(0, Math.min(
    metrics.maxScrollTop,
    startScrollTop + deltaY * metrics.maxScrollTop / metrics.maxThumbTop,
  ));
}
