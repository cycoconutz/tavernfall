// Phase 1: the act map. A pure, seeded description of one act: rows of nodes
// joined by edges from row r to row r + 1. The run walks it one row at a time,
// picking any node linked from the current one. Nothing here touches GameState.

import { Rng } from "../sim/rng";

/**
 * Node kinds. Event nodes arrive in Phase 4.
 * - common, elite, boss: fights (enemy board built on entering the node)
 * - rest: heal on entering, no fight
 * - treasure: relic choice on entering, no fight
 * - shop: the tavern (buy, sell, reroll, freeze); no fight
 */
export type NodeKind = "common" | "elite" | "rest" | "treasure" | "shop" | "boss";

export interface MapNode {
  /** Stable id, `r<row>c<col>`. */
  id: string;
  row: number;
  /** Lane, 0 to MAP_LANES - 1. Used for layout and for keeping edges uncrossed. */
  col: number;
  kind: NodeKind;
  /** Ids of linked nodes in row + 1. Empty only for the boss. */
  next: string[];
}

export interface RunMap {
  /** Total rows including the boss row (the last row). */
  rows: number;
  nodes: MapNode[];
}

export const MAP_ROWS = 9;
export const MAP_LANES = 4;

/**
 * Generates the act map for a run seed. Contract (tests/map.test.ts):
 * - Deterministic: same seed, same map.
 * - MAP_ROWS rows; the last row is exactly one boss node; the row before it is all rest.
 * - Rows 0 to MAP_ROWS - 2 have 2 to MAP_LANES nodes each, with distinct cols.
 * - Row 0 is all common. No elite in rows 0 and 1. At least 2 elites and 1 treasure on the map.
 * - 2 to 3 shop nodes, all converted from commons in rows 2 to 6, at least one in rows 3 to 5.
 *   Never in row 0, the all-rest row or the boss row.
 * - Every node outside the boss row has 1 or 2 `next` links, all into the following row.
 * - Every node outside row 0 has at least one incoming link (no orphans).
 * - Links never cross: for nodes a, b in one row with a.col < b.col, no link a -> x and
 *   b -> y with x.col > y.col.
 * - Every row 0 node can reach the boss.
 */
export function generateMap(seed: number): RunMap {
  const rng = new Rng((seed + 7919) >>> 0);
  const nodeId = (row: number, col: number) => `r${row}c${col}`;
  const clampCol = (col: number) => Math.max(0, Math.min(MAP_LANES - 1, col));

  // 1. Walk 3 to 4 paths upward, preserving their left-to-right order so links
  //    can never cross. Paths may merge, but a row keeps at least two lanes.
  const pathCount = rng.int(3, MAP_LANES);
  const startCols = rng
    .shuffle(Array.from({ length: MAP_LANES }, (_, i) => i))
    .slice(0, pathCount)
    .sort((a, b) => a - b);
  const paths: number[][] = startCols.map((col) => [col]);

  for (let row = 0; row < MAP_ROWS - 2; row++) {
    const current = paths.map((path) => path[row]!);
    const options = current.map((col) => {
      const set = new Set<number>();
      for (const delta of [-1, 0, 1]) set.add(clampCol(col + delta));
      return [...set].sort((a, b) => a - b);
    });

    const candidates: number[][] = [];
    const walk = (index: number, acc: number[]) => {
      if (index === current.length) {
        candidates.push([...acc]);
        return;
      }
      for (const value of options[index]!) {
        acc.push(value);
        walk(index + 1, acc);
        acc.pop();
      }
    };
    walk(0, []);

    const valid = candidates.filter((next) => {
      // Order preserved => no crossed links between the two rows.
      for (let i = 1; i < next.length; i++) {
        if (next[i]! < next[i - 1]!) return false;
      }
      // Rows 0..MAP_ROWS - 2 must keep at least two distinct lanes.
      if (new Set(next).size < 2) return false;
      // A merged node may fan out to at most two lanes.
      for (let i = 0; i < current.length; ) {
        let j = i + 1;
        while (j < current.length && current[j] === current[i]) j++;
        if (new Set(next.slice(i, j)).size > 2) return false;
        i = j;
      }
      return true;
    });

    const next = valid.length > 0 ? rng.pick(valid) : current;
    paths.forEach((path, index) => path.push(next[index]!));
  }

  // 2. Materialize nodes row by row (distinct lanes only).
  const byRow: MapNode[][] = [];
  for (let row = 0; row < MAP_ROWS - 1; row++) {
    const cols = [...new Set(paths.map((path) => path[row]!))].sort((a, b) => a - b);
    byRow.push(cols.map((col) => ({ id: nodeId(row, col), row, col, kind: "common", next: [] })));
  }
  const restRowCols = [...new Set(paths.map((path) => path[MAP_ROWS - 2]!))];
  const bossCol = clampCol(
    Math.round(restRowCols.reduce((sum, col) => sum + col, 0) / restRowCols.length)
  );
  byRow.push([{ id: nodeId(MAP_ROWS - 1, bossCol), row: MAP_ROWS - 1, col: bossCol, kind: "boss", next: [] }]);

  const nodes = byRow.flat();
  const byId = new Map(nodes.map((node) => [node.id, node]));

  // 3. Link every path, then drain the final playable row into the boss.
  const addEdge = (from: MapNode, to: MapNode) => {
    if (!from.next.includes(to.id)) from.next.push(to.id);
  };
  for (let row = 0; row < MAP_ROWS - 2; row++) {
    for (const path of paths) {
      addEdge(byId.get(nodeId(row, path[row]!))!, byId.get(nodeId(row + 1, path[row + 1]!))!);
    }
  }
  const boss = byRow[MAP_ROWS - 1]![0]!;
  for (const node of byRow[MAP_ROWS - 2]!) addEdge(node, boss);

  // 4. Assign kinds. Row 0 and 1 are common, the last playable row is rest.
  const mid = byRow.slice(2, MAP_ROWS - 2).flat();
  for (let row = 0; row < MAP_ROWS - 1; row++) {
    for (const node of byRow[row]!) {
      if (row === MAP_ROWS - 2) node.kind = "rest";
      else if (row >= 2) node.kind = "common";
    }
  }

  // Reserve one common in rows 3 to 5 as a shop anchor, so treasure, the extra
  // rest and elites can never consume the whole band the shop guarantee needs.
  const anchorPool = mid.filter((node) => node.row >= 3 && node.row <= 5);
  const shopAnchor = rng.pick(anchorPool);
  const commonTotal = () => mid.filter((node) => node.kind === "common").length;

  // Treasure: 1 to 2 nodes in rows 3 to 5.
  const treasurePool = anchorPool.filter((node) => node !== shopAnchor);
  const treasureIds = new Set(rng.shuffle(treasurePool.map((node) => node.id)).slice(0, rng.int(1, 2)));
  for (const node of mid) if (treasureIds.has(node.id)) node.kind = "treasure";

  // At most one extra rest, in rows 4 to 6.
  const restPool = mid.filter(
    (node) => node.row >= 4 && node.row <= 6 && node.kind === "common" && node !== shopAnchor
  );
  if (restPool.length > 0 && rng.next() < 0.5) rng.pick(restPool).kind = "rest";

  // Elites: rows 2 to 6, common-heavy, roughly a fifth of the mid map. Leave the
  // anchor and one other common so there are always two shops.
  for (const node of mid) {
    if (node.kind !== "common" || node === shopAnchor || commonTotal() <= 2) continue;
    if (rng.next() < 0.22) node.kind = "elite";
  }
  const elites = () => mid.filter((node) => node.kind === "elite").length;
  if (elites() < 2) {
    const commons = rng.shuffle(mid.filter((node) => node.kind === "common" && node !== shopAnchor));
    for (const node of commons) {
      if (elites() >= 2 || commonTotal() <= 2) break;
      node.kind = "elite";
    }
  }

  // Shops: 2 to 3, converting commons only, at least one in rows 3 to 5 (the
  // anchor). mid is rows 2 to MAP_ROWS - 3, so row 0, the all-rest row and the
  // boss row can never receive one.
  const shopPool = mid.filter((node) => node.kind === "common");
  const wanted = Math.min(rng.int(2, 3), shopPool.length);
  const chosen: MapNode[] = [shopAnchor];
  for (const node of rng.shuffle(shopPool)) {
    if (chosen.length >= wanted) break;
    if (!chosen.includes(node)) chosen.push(node);
  }
  for (const node of chosen) node.kind = "shop";

  return { rows: MAP_ROWS, nodes };
}

/** Compact lane grid, top row (boss) first. Useful for tests and debugging. */
export function renderMapAscii(map: RunMap): string {
  const glyph: Record<NodeKind, string> = {
    common: "C",
    elite: "E",
    rest: "R",
    treasure: "T",
    shop: "S",
    boss: "B"
  };
  const lines: string[] = [];
  for (let row = map.rows - 1; row >= 0; row--) {
    const lane: string[] = [];
    for (let col = 0; col < MAP_LANES; col++) {
      const node = map.nodes.find((candidate) => candidate.row === row && candidate.col === col);
      lane.push(node ? glyph[node.kind] : ".");
    }
    lines.push(`r${row} | ${lane.join(" ")} |`);
  }
  return lines.join("\n");
}

export function findNode(map: RunMap, id: string): MapNode | undefined {
  return map.nodes.find((n) => n.id === id);
}

export function nodesInRow(map: RunMap, row: number): MapNode[] {
  return map.nodes.filter((n) => n.row === row).sort((a, b) => a.col - b.col);
}
