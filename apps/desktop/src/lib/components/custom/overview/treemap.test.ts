import { describe, expect, test } from "bun:test";
import { squarify, tileHeat } from "./treemap.js";

const item = (id: string, value: number) => ({ id, value });

describe("squarify", () => {
  test("returns nothing without space or sizes", () => {
    expect(squarify([], 100, 100)).toEqual([]);
    expect(squarify([item("a", 0)], 100, 100)).toEqual([]);
    expect(squarify([item("a", 5)], 0, 100)).toEqual([]);
  });

  test("a single item fills the whole area", () => {
    const [tile] = squarify([item("a", 42)], 300, 200);
    expect(tile).toMatchObject({ x: 0, y: 0, width: 300, height: 200 });
  });

  test("tile areas match each item's share and cover the area exactly", () => {
    const items = [
      item("a", 6),
      item("b", 6),
      item("c", 4),
      item("d", 3),
      item("e", 2),
      item("f", 2),
      item("g", 1),
    ];
    const tiles = squarify(items, 600, 400);
    const total = 24;
    expect(tiles).toHaveLength(items.length);
    for (const tile of tiles) {
      expect(tile.width * tile.height).toBeCloseTo((tile.item.value / total) * 600 * 400, 6);
      expect(tile.x).toBeGreaterThanOrEqual(-1e-9);
      expect(tile.y).toBeGreaterThanOrEqual(-1e-9);
      expect(tile.x + tile.width).toBeLessThanOrEqual(600 + 1e-9);
      expect(tile.y + tile.height).toBeLessThanOrEqual(400 + 1e-9);
    }
    const covered = tiles.reduce((sum, tile) => sum + tile.width * tile.height, 0);
    expect(covered).toBeCloseTo(600 * 400, 6);
  });

  test("tiles never overlap", () => {
    const tiles = squarify(
      [item("a", 50), item("b", 20), item("c", 15), item("d", 10), item("e", 5)],
      500,
      300,
    );
    for (let i = 0; i < tiles.length; i += 1) {
      for (let j = i + 1; j < tiles.length; j += 1) {
        const a = tiles[i];
        const b = tiles[j];
        const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        expect(overlapX <= 1e-6 || overlapY <= 1e-6).toBe(true);
      }
    }
  });

  test("puts the biggest item first and drops empty ones", () => {
    const tiles = squarify([item("small", 1), item("empty", 0), item("big", 9)], 100, 100);
    expect(tiles.map((tile) => tile.item.id)).toEqual(["big", "small"]);
  });

  test("keeps equal items close to square", () => {
    const tiles = squarify([item("a", 1), item("b", 1), item("c", 1), item("d", 1)], 200, 200);
    for (const tile of tiles) {
      expect(tile.width).toBeCloseTo(100, 6);
      expect(tile.height).toBeCloseTo(100, 6);
    }
  });
});

describe("tileHeat", () => {
  test("is 1 for the largest and 0 for nothing", () => {
    expect(tileHeat(10, 10)).toBe(1);
    expect(tileHeat(0, 10)).toBe(0);
    expect(tileHeat(5, 0)).toBe(0);
  });

  test("keeps mid-sized tiles warm", () => {
    expect(tileHeat(25, 100)).toBe(0.5);
  });
});
