import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import {
  reachableNodes,
  currentEncounter,
  canAdvance,
  canFight,
  enemyBoard
} from "../src/game/run";
import { nodesInRow } from "../src/game/map";
import type { MapNode } from "../src/game/map";
import type { GameState } from "../src/game/state";
import { findTemplate, toUnitState } from "../src/game/units";
import { parseRunSave, serializeRun } from "../src/game/save";
import type { UnitState } from "../src/sim/types";
import relicsJson from "../data/relics.json";

function fresh(seed = 777): GameState {
  return reduce(null, { type: "START", heroId: "warrior", seed }) as GameState;
}

function enter(s: GameState, nodeId: string): GameState {
  return reduce(s, { type: "CHOOSE_NODE", nodeId }) as GameState;
}

function pathTo(s: GameState, kind: MapNode["kind"]): MapNode[] | null {
  const queue: MapNode[][] = reachableNodes(s).map((n) => [n]);
  while (queue.length) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    if (last.kind === kind) return path;
    for (const id of last.next) {
      const next = s.map.nodes.find((n) => n.id === id);
      if (next) queue.push([...path, next]);
    }
  }
  return null;
}

/** Enter nodes along a real path, resolving each intermediate node. */
function walkTo(s: GameState, kind: MapNode["kind"]): GameState {
  const path = pathTo(s, kind);
  if (!path) throw new Error(`no path to ${kind}`);
  for (let i = 0; i < path.length - 1; i++) {
    s = enter(s, path[i].id);
    s.nodeResult = "win";
    s.pendingRelics = null;
    s.pendingDraft = null;
  }
  return enter(s, path[path.length - 1].id);
}

function wall(id: string): UnitState {
  return { ...toUnitState(findTemplate("iron_guard")!, id), attack: 0, health: 5, keywords: [] };
}

const ids = (units: { templateId: string }[]) => units.map((u) => u.templateId).join(",");

describe("map reachability", () => {
  it("offers row 0 before the first choice", () => {
    const s = fresh();
    expect(s.encounterIndex).toBe(-1);
    expect(s.encounters).toHaveLength(0);
    const reachable = reachableNodes(s);
    expect(reachable.map((n) => n.id).sort()).toEqual(nodesInRow(s.map, 0).map((n) => n.id).sort());
    expect(reachable.every((n) => n.kind === "common")).toBe(true);
  });

  it("offers nothing while the current fight is unresolved", () => {
    const s = fresh();
    const inside = enter(s, reachableNodes(s)[0].id);
    expect(inside.encounterIndex).toBe(0);
    expect(inside.nodeResult).toBeNull();
    expect(reachableNodes(inside)).toEqual([]);
  });

  it("offers the current node's next only once it is resolved", () => {
    const s = fresh();
    const node = reachableNodes(s)[0];
    const inside = enter(s, node.id);
    inside.nodeResult = "win";
    const expected = node.next.map((id) => s.map.nodes.find((n) => n.id === id)!.id).sort();
    expect(reachableNodes(inside).map((n) => n.id).sort()).toEqual(expected);
  });

  it("a rest is resolved as soon as it is entered", () => {
    const s = walkTo(fresh(), "rest");
    expect(currentEncounter(s)!.kind).toBe("rest");
    expect(canAdvance(s)).toBe(true);
    expect(reachableNodes(s).length).toBeGreaterThan(0);
  });

  it("a treasure blocks travel until a relic is chosen", () => {
    let s = walkTo(fresh(), "treasure");
    expect(s.pendingRelics?.length ?? 0).toBeGreaterThan(0);
    expect(canAdvance(s)).toBe(false);
    expect(reachableNodes(s)).toEqual([]);

    const node = currentEncounter(s)!.nodeId;
    s = reduce(s, { type: "CHOOSE_RELIC", relicId: s.pendingRelics![0] }) as GameState;
    expect(s.pendingRelics).toBeNull();
    expect(reachableNodes(s).length).toBe(s.map.nodes.find((n) => n.id === node)!.next.length);
  });

  it("rejects an unreachable node id", () => {
    const s = fresh();
    const elsewhere = s.map.nodes.find((n) => n.row >= 2)!;
    expect(reduce(s, { type: "CHOOSE_NODE", nodeId: elsewhere.id })).toBe(s);

    const inside = enter(s, reachableNodes(s)[0].id);
    const node = s.map.nodes.find((n) => n.id === inside.encounters[0].nodeId)!;
    expect(reduce(inside, { type: "CHOOSE_NODE", nodeId: node.next[0] })).toBe(inside);
  });
});

describe("entering nodes", () => {
  it("builds the enemy on entry, not at run start", () => {
    const s = fresh();
    expect(s.encounters).toHaveLength(0);
    const node = reachableNodes(s)[0];
    const inside = enter(s, node.id);
    expect(inside.encounters).toHaveLength(1);
    expect(inside.encounters[0].nodeId).toBe(node.id);
    expect(inside.encounters[0].row).toBe(node.row);
    expect(inside.encounters[0].enemy.length).toBeGreaterThan(0);
    expect(inside.encounters[0].enemy).toEqual(enemyBoard(s.seed, node.row, node.col, node.kind));
  });

  it("heals 8 on entering a rest, capped at max health", () => {
    const reachRest = (startHealth: number): GameState => {
      let s = fresh();
      const path = pathTo(s, "rest")!;
      for (let i = 0; i < path.length - 1; i++) {
        s = enter(s, path[i].id);
        s.nodeResult = "win";
        s.pendingRelics = null;
        s.pendingDraft = null;
      }
      s.health = startHealth;
      return enter(s, path[path.length - 1].id);
    };

    expect(reachRest(20).health).toBe(28);
    expect(reachRest(30).health).toBe(30);
  });

  it("offers relics on entering a treasure", () => {
    const s = walkTo(fresh(), "treasure");
    expect(currentEncounter(s)!.kind).toBe("treasure");
    expect(currentEncounter(s)!.enemy).toEqual([]);
    expect(canFight(s)).toBe(false);
    expect(s.pendingRelics!.length).toBeGreaterThan(0);
  });

  it("a fight node never generates a shop", () => {
    const s = enter(fresh(), reachableNodes(fresh())[0].id);
    expect(currentEncounter(s)!.kind).toBe("common");
    expect(s.shop).toHaveLength(0);
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.gold).toBe(s.gold); // no shop, so there is nothing to buy
    expect(next.board).toEqual(s.board);
  });
});

describe("enemy scaling", () => {
  it("draws stronger enemy tiers deeper in the act", () => {
    let lowTier = 0;
    let lowCount = 0;
    let highTier = 0;
    let highCount = 0;
    for (let seed = 1; seed <= 40; seed++) {
      for (const unit of enemyBoard(seed, 1, 0, "common")) {
        lowTier += findTemplate(unit.templateId)!.tier;
        lowCount++;
      }
      for (const unit of enemyBoard(seed, 7, 0, "common")) {
        highTier += findTemplate(unit.templateId)!.tier;
        highCount++;
      }
    }
    expect(highCount).toBeGreaterThan(0);
    expect(lowCount).toBeGreaterThan(0);
    expect(highTier / highCount).toBeGreaterThan(lowTier / lowCount);
  });

  it("gives elites one more unit and a higher tier cap than a common fight", () => {
    const common = enemyBoard(5, 4, 0, "common");
    const elite = enemyBoard(5, 4, 0, "elite");
    expect(elite.length).toBe(common.length + 1);
    expect(elite[0].golden).toBe(true);
    expect(Math.max(...elite.map((u) => findTemplate(u.templateId)!.tier))).toBeGreaterThanOrEqual(
      Math.max(...common.map((u) => findTemplate(u.templateId)!.tier))
    );
  });
});

describe("boss fights", () => {
  it("enforces a rematch after a boss draw", () => {
    let s = walkTo(fresh(), "boss");
    s.board = [wall("p1")];
    currentEncounter(s)!.enemy = [wall("e1")];
    s = reduce(s, { type: "FIGHT" }) as GameState;
    expect(s.nodeResult).toBe("draw");
    expect(s.status).toBe("playing");
    expect(canAdvance(s)).toBe(false);
    expect(reachableNodes(s)).toEqual([]);
    expect(canFight(s)).toBe(true);
  });
});

describe("save versions", () => {
  it("returns null for a v2 linear save", () => {
    const s = fresh() as unknown as Record<string, unknown>;
    delete s.map;
    expect(parseRunSave(JSON.stringify({ version: 2, state: s }))).toBeNull();
  });
});

describe("review fixes", () => {
  it("a fight node does not refresh or spend a frozen shop", () => {
    let s = walkTo(fresh(), "shop");
    const shopBefore = ids(s.shop);
    s = reduce(s, { type: "FREEZE" }) as GameState;
    expect(s.frozen).toBe(true);

    const target = reachableNodes(s).find((n) => n.kind !== "shop")!;
    s = enter(s, target.id);
    if (s.encounterIndex >= 0 && s.encounters[s.encounterIndex].kind !== "shop") {
      expect(ids(s.shop)).toBe(shopBefore);
      expect(s.frozen).toBe(true);
    }
  });

  it("logs the real amount healed at a rest", () => {
    let s = fresh();
    const path = pathTo(s, "rest")!;
    for (let i = 0; i < path.length - 1; i++) {
      s = enter(s, path[i].id);
      s.nodeResult = "win";
      s.pendingRelics = null;
      s.pendingDraft = null;
    }
    s.health = s.maxHealth - 3;
    s = enter(s, path[path.length - 1].id);
    expect(s.log[s.log.length - 1]).toBe("Rested: healed 3");
  });

  it("an empty treasure says so and lets the player move on", () => {
    let s = fresh();
    const path = pathTo(s, "treasure")!;
    for (let i = 0; i < path.length - 1; i++) {
      s = enter(s, path[i].id);
      s.nodeResult = "win";
      s.pendingRelics = null;
      s.pendingDraft = null;
    }
    s.relicIds = (relicsJson as { id: string }[]).map((r) => r.id);
    s = enter(s, path[path.length - 1].id);
    expect(s.pendingRelics).toBeNull();
    expect(s.log[s.log.length - 1]).toMatch(/^The cache is empty/);
    expect(reachableNodes(s).length).toBeGreaterThan(0);
  });
});

describe("save map consistency", () => {
  const roundTrip = (s: GameState) => parseRunSave(serializeRun(s));

  it("accepts a real walked state", () => {
    let s = fresh();
    s = enter(s, reachableNodes(s)[0].id);
    expect(roundTrip(s)).not.toBeNull();
  });

  it("rejects a dangling link", () => {
    const s = fresh();
    s.map.nodes[0].next = ["r99c9"];
    expect(roundTrip(s)).toBeNull();
  });

  it("rejects duplicate node ids", () => {
    const s = fresh();
    s.map.nodes[1].id = s.map.nodes[0].id;
    expect(roundTrip(s)).toBeNull();
  });

  it("rejects a map without exactly one boss, or with too few rows", () => {
    const a = fresh();
    a.map.nodes.find((n) => n.kind === "boss")!.kind = "common";
    expect(roundTrip(a)).toBeNull();
    const b = fresh();
    b.map.rows = 1;
    expect(roundTrip(b)).toBeNull();
  });

  it("rejects a walked path that does not follow links", () => {
    let s = fresh();
    s = enter(s, reachableNodes(s)[0].id);
    const notLinked = s.map.nodes.find((n) => n.row === 2)!;
    s.encounters.push({ ...s.encounters[0], nodeId: notLinked.id, row: 2 });
    s.encounterIndex = 1;
    expect(roundTrip(s)).toBeNull();
  });
});
