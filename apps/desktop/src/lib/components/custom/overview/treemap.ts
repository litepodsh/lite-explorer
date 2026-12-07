export type TreemapItem = { id: string; value: number };

export type TreemapTile<T extends TreemapItem> = {
  item: T;
  x: number;
  y: number;
  width: number;
  height: number;
};

type Rect = { x: number; y: number; width: number; height: number };

/**
 * Squarified treemap (Bruls, Huizing, van Wijk): lays the items out in `width` x `height` so
 * each tile's area matches its share of the total while keeping tiles as close to square as
 * possible. Items with no size are dropped; the rest come back biggest first.
 */
export function squarify<T extends TreemapItem>(
  items: T[],
  width: number,
  height: number,
): TreemapTile<T>[] {
  const sorted = items.filter((item) => item.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) return [];

  const scale = (width * height) / total;
  const areas = sorted.map((item) => item.value * scale);
  const tiles: TreemapTile<T>[] = [];
  let rect: Rect = { x: 0, y: 0, width, height };
  let start = 0;

  while (start < sorted.length) {
    const side = Math.min(rect.width, rect.height);
    let end = start + 1;
    let rowArea = areas[start];
    let best = worstRatio(areas, start, end, rowArea, side);
    // Grow the row while adding the next tile keeps its worst aspect ratio from getting worse.
    while (end < sorted.length) {
      const nextArea = rowArea + areas[end];
      const ratio = worstRatio(areas, start, end + 1, nextArea, side);
      if (ratio > best) break;
      best = ratio;
      rowArea = nextArea;
      end += 1;
    }
    rect = placeRow(sorted, areas, start, end, rowArea, rect, tiles);
    start = end;
  }
  return tiles;
}

function worstRatio(
  areas: number[],
  start: number,
  end: number,
  rowArea: number,
  side: number,
): number {
  let max = 0;
  let min = Infinity;
  for (let index = start; index < end; index += 1) {
    max = Math.max(max, areas[index]);
    min = Math.min(min, areas[index]);
  }
  const sideSquared = side * side;
  const rowSquared = rowArea * rowArea;
  return Math.max((sideSquared * max) / rowSquared, rowSquared / (sideSquared * min));
}

/** Lays one row along the shorter side of `rect` and returns the space left over. */
function placeRow<T extends TreemapItem>(
  items: T[],
  areas: number[],
  start: number,
  end: number,
  rowArea: number,
  rect: Rect,
  tiles: TreemapTile<T>[],
): Rect {
  const last = end === items.length;
  if (rect.width >= rect.height) {
    // Column on the left, tiles stacked top to bottom.
    const thickness = last ? rect.width : rowArea / rect.height;
    let y = rect.y;
    for (let index = start; index < end; index += 1) {
      const height = index === end - 1 ? rect.y + rect.height - y : areas[index] / thickness;
      tiles.push({ item: items[index], x: rect.x, y, width: thickness, height });
      y += height;
    }
    return {
      x: rect.x + thickness,
      y: rect.y,
      width: Math.max(0, rect.width - thickness),
      height: rect.height,
    };
  }
  // Row on top, tiles side by side.
  const thickness = last ? rect.height : rowArea / rect.width;
  let x = rect.x;
  for (let index = start; index < end; index += 1) {
    const width = index === end - 1 ? rect.x + rect.width - x : areas[index] / thickness;
    tiles.push({ item: items[index], x, y: rect.y, width, height: thickness });
    x += width;
  }
  return {
    x: rect.x,
    y: rect.y + thickness,
    width: rect.width,
    height: Math.max(0, rect.height - thickness),
  };
}

/**
 * Heat for a tile, 0 to 1: how big it is next to the biggest one, on a square-root curve so
 * mid-sized folders still read warmer than the small ones instead of all fading out.
 */
export function tileHeat(value: number, largest: number): number {
  if (largest <= 0 || value <= 0) return 0;
  return Math.sqrt(Math.min(1, value / largest));
}
