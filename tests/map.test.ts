import { describe, it, expect } from "vitest";
import {
  MAP_LANES,
  MAP_ROWS,
  generateMap,
  renderMapAscii,
  type MapNode,
  type RunMap
} from "../src/game/map";

const SEEDS = Array.from({ length: 200 }, (_, i) => i * 37 + 1);
const MAPS: RunMap[] = SEEDS.map((seed) => generateMap(seed));

const rowsOf = (map: RunMap, row: number) =>
  map.nodes.filter((node) => node.row === row).sort((a, b) => a.col - b.col);
const idMap = (map: RunMap) => new Map(map.nodes.map((node) => [node.id, node]));
const playableRows = () => Array.from({ length: MAP_ROWS - 1 }, (_, row) => row);

describe("generateMap", () => {
  it("is deterministic per seed", () => {
    for (const seed of SEEDS.slice(0, 40)) {
      expect(generateMap(seed)).toEqual(generateMap(seed));
    }
  });

  it("gives different maps for different seeds", () => {
    const shapes = new Set(MAPS.map((map) => JSON.stringify(map.nodes)));
    expect(shapes.size).toBeGreaterThan(150);
    expect(generateMap(1)).not.toEqual(generateMap(2));
  });

  it("has MAP_ROWS rows and valid, unique node ids", () => {
    for (const map of MAPS) {
      expect(map.rows).toBe(MAP_ROWS);
      const ids = new Set<string>();
      for (const node of map.nodes) {
        expect(node.id).toBe(`r${node.row}c${node.col}`);
        expect(ids.has(node.id)).toBe(false);
        ids.add(node.id);
        expect(node.row).toBeGreaterThanOrEqual(0);
        expect(node.row).toBeLessThan(MAP_ROWS);
        expect(node.col).toBeGreaterThanOrEqual(0);
        expect(node.col).toBeLessThan(MAP_LANES);
      }
    }
  });

  it("ends in exactly one boss on the last row", () => {
    for (const map of MAPS) {
      const last = rowsOf(map, MAP_ROWS - 1);
      expect(last).toHaveLength(1);
      expect(last[0]!.kind).toBe("boss");
      expect(last[0]!.next).toEqual([]);
    }
  });

  it("puts an all-rest row directly before the boss", () => {
    for (const map of MAPS) {
      const restRow = rowsOf(map, MAP_ROWS - 2);
      expect(restRow.length).toBeGreaterThanOrEqual(2);
      for (const node of restRow) expect(node.kind).toBe("rest");
    }
  });

  it("has 2 to MAP_LANES nodes with distinct cols in every row before the boss", () => {
    for (const map of MAPS) {
      for (const row of playableRows()) {
        const nodes = rowsOf(map, row);
        expect(nodes.length).toBeGreaterThanOrEqual(2);
        expect(nodes.length).toBeLessThanOrEqual(MAP_LANES);
        expect(new Set(nodes.map((node) => node.col)).size).toBe(nodes.length);
      }
    }
  });

  it("starts all-common and keeps elites out of the first two rows", () => {
    for (const map of MAPS) {
      for (const node of rowsOf(map, 0)) expect(node.kind).toBe("common");
      for (const row of [0, 1]) {
        for (const node of rowsOf(map, row)) expect(node.kind).not.toBe("elite");
      }
    }
  });

  it("guarantees at least two elites and one treasure", () => {
    for (const map of MAPS) {
      const kinds = map.nodes.map((node) => node.kind);
      expect(kinds.filter((kind) => kind === "elite").length).toBeGreaterThanOrEqual(2);
      expect(kinds.filter((kind) => kind === "treasure").length).toBeGreaterThanOrEqual(1);
    }
  });

  it("places 2 to 3 shops, at least one in rows 3 to 5", () => {
    for (const map of MAPS) {
      const shops = map.nodes.filter((node) => node.kind === "shop");
      expect(shops.length).toBeGreaterThanOrEqual(2);
      expect(shops.length).toBeLessThanOrEqual(3);
      expect(shops.some((node) => node.row >= 3 && node.row <= 5)).toBe(true);
    }
  });

  it("keeps shops out of row 0, the all-rest row and the boss row", () => {
    for (const map of MAPS) {
      for (const shop of map.nodes.filter((node) => node.kind === "shop")) {
        expect(shop.row).not.toBe(0);
        expect(shop.row).not.toBe(MAP_ROWS - 2);
        expect(shop.row).not.toBe(MAP_ROWS - 1);
      }
    }
  });

  it("gives every non-boss node 1 or 2 forward links", () => {
    for (const map of MAPS) {
      const byId = idMap(map);
      for (const node of map.nodes) {
        if (node.kind === "boss") continue;
        expect(node.next.length).toBeGreaterThanOrEqual(1);
        expect(node.next.length).toBeLessThanOrEqual(2);
        for (const id of node.next) {
          const target = byId.get(id);
          expect(target).toBeDefined();
          expect(target!.row).toBe(node.row + 1);
        }
      }
    }
  });

  it("leaves no orphans outside row 0", () => {
    for (const map of MAPS) {
      const incoming = new Map<string, number>();
      for (const node of map.nodes) {
        for (const id of node.next) incoming.set(id, (incoming.get(id) ?? 0) + 1);
      }
      for (const node of map.nodes) {
        if (node.row === 0) continue;
        expect(incoming.get(node.id) ?? 0).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("never crosses links", () => {
    for (const map of MAPS) {
      const byId = idMap(map);
      for (const row of playableRows()) {
        const nodes = rowsOf(map, row);
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const left = nodes[i]!;
            const right = nodes[j]!;
            expect(left.col).toBeLessThan(right.col);
            for (const leftId of left.next) {
              for (const rightId of right.next) {
                const leftTarget = byId.get(leftId) as MapNode;
                const rightTarget = byId.get(rightId) as MapNode;
                expect(leftTarget.col).toBeLessThanOrEqual(rightTarget.col);
              }
            }
          }
        }
      }
    }
  });

  it("lets every row 0 node reach the boss", () => {
    for (const map of MAPS) {
      const byId = idMap(map);
      const boss = rowsOf(map, MAP_ROWS - 1)[0]!;
      for (const start of rowsOf(map, 0)) {
        const seen = new Set<string>();
        const stack = [start.id];
        let reached = false;
        while (stack.length > 0) {
          const id = stack.pop()!;
          if (id === boss.id) {
            reached = true;
            break;
          }
          if (seen.has(id)) continue;
          seen.add(id);
          for (const nextId of byId.get(id)!.next) stack.push(nextId);
        }
        expect(reached).toBe(true);
      }
    }
  });

  it("prints a sample map for eyeballing", () => {
    console.log(`\n${renderMapAscii(MAPS[0]!)}\n`);
    expect(renderMapAscii(MAPS[0]!)).toContain("B");
    expect(renderMapAscii(MAPS[0]!)).toContain("S");
  });
});
