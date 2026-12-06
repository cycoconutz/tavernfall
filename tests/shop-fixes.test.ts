import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import { findTemplate, toUnitState } from "../src/game/units";
import { resolveCurrentFight, canFight, canAdvance, reachableNodes, currentEncounter } from "../src/game/run";
import type { MapNode } from "../src/game/map";
import type { GameState } from "../src/game/state";
import heroes from "../data/heroes.json";

function fresh(heroId = "ranger"): GameState {
  return reduce(null, { type: "START", heroId, seed: 4242 }) as GameState;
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
  for (let i = 0; i < path.length; i++) {
    s = enter(s, path[i].id);
    if (i < path.length - 1) {
      s.nodeResult = "win";
      s.pendingRelics = null;
    }
  }
  return s;
}

function mk(templateId: string, instanceId: string, golden = false) {
  return toUnitState(findTemplate(templateId)!, instanceId, golden);
}

const ids = (units: { templateId: string }[]) => units.map((u) => u.templateId).join(",");

describe("reroll", () => {
  it("gives a different shop on consecutive rerolls", () => {
    let s = fresh();
    s.gold = 50;
    let prev = ids(s.shop);
    let changed = 0;
    for (let i = 0; i < 5; i++) {
      s = reduce(s, { type: "REROLL" }) as GameState;
      if (ids(s.shop) !== prev) changed++;
      prev = ids(s.shop);
    }
    // Small tier 1 pools can repeat by chance, but most rerolls must change the shop.
    expect(changed).toBeGreaterThanOrEqual(4);
  });

  it("stays deterministic for the same seed and actions", () => {
    const run = () => {
      let s = fresh();
      s.gold = 50;
      for (let i = 0; i < 3; i++) s = reduce(s, { type: "REROLL" }) as GameState;
      return ids(s.shop);
    };
    expect(run()).toBe(run());
  });
});

describe("triples", () => {
  it("does not consume a golden copy", () => {
    const s = fresh();
    s.board = [mk("shambler", "g1", true), mk("shambler", "n1"), mk("pixie", "w1")];
    s.shop = [mk("shambler", "n2")];
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    const copies = next.board.filter((u) => u.templateId === "shambler");
    expect(copies.length).toBe(3);
    expect(copies.filter((u) => u.golden).length).toBe(1);
  });

  it("places the golden unit in the slot of the first merged copy", () => {
    const s = fresh();
    s.board = [mk("pixie", "w1"), mk("shambler", "n1"), mk("moonfae_dancer", "d1"), mk("shambler", "n2")];
    s.shop = [mk("shambler", "n3")];
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.board.map((u) => u.templateId)).toEqual(["pixie", "shambler", "moonfae_dancer"]);
    expect(next.board[1].golden).toBe(true);
  });

  it("allows a buy on a full board when it completes a triple", () => {
    const s = fresh();
    s.board = [
      mk("shambler", "n1"),
      mk("shambler", "n2"),
      mk("pixie", "w1"),
      mk("pixie", "w2"),
      mk("moonfae_dancer", "d1"),
      mk("moonfae_dancer", "d2"),
      mk("militia_recruit", "m1")
    ];
    s.shop = [mk("shambler", "n3")];
    s.gold = 10;
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    // 7 on board + 1 bought, 3 copies merge into 1 golden.
    expect(next.board.length).toBe(6);
    expect(next.board[0].golden).toBe(true);
  });

  it("still blocks a non-triple buy on a full board", () => {
    const s = fresh();
    s.board = Array.from({ length: 7 }, (_, i) => mk("pixie", `w${i}`)).map((u, i) =>
      i < 2 ? u : mk("moonfae_dancer", `d${i}`)
    );
    s.shop = [mk("shambler", "n3")];
    s.gold = 10;
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.board.length).toBe(7);
  });
});

describe("freeze", () => {
  it("keeps the shop for one advance, then expires", () => {
    let s = fresh();
    const frozenShop = ids(s.shop);
    s = reduce(s, { type: "FREEZE" }) as GameState;
    s = enter(s, reachableNodes(s)[0].id);
    expect(s.encounterIndex).toBe(0);
    expect(ids(s.shop)).toBe(frozenShop);
    expect(s.frozen).toBe(false);
    s.nodeResult = "win";
    s = enter(s, reachableNodes(s)[0].id);
    expect(ids(s.shop)).not.toBe(frozenShop);
  });
});

describe("draws", () => {
  it("do nothing: no damage, no gold, no relic offer, no win or loss", () => {
    // Two identical taunt walls with no attack cannot kill each other: a draw.
    const wall = (id: string) => ({ ...mk("iron_guard", id), attack: 0, health: 5, keywords: [] });
    const s = walkTo(fresh(), "elite"); // an elite, which would offer relics on a win
    s.board = [wall("p1")];
    currentEncounter(s)!.enemy = [wall("e1")];
    const before = { gold: s.gold, health: s.health };
    const r = resolveCurrentFight(s);
    expect(r.won).toBe(false);
    expect(r.damageTaken).toBe(0);
    expect(s.gold).toBe(before.gold);
    expect(s.health).toBe(before.health);
    expect(s.pendingRelics).toBeNull();
    expect(s.stats.wins + s.stats.losses).toBe(0);
  });
});

describe("hero text", () => {
  it("mage power text matches the most-common-tribe behaviour", () => {
    const mage = (heroes as { id: string; power: string }[]).find((h) => h.id === "mage")!;
    expect(mage.power).toMatch(/most common tribe/i);
  });
});

function drawSetup(kind: MapNode["kind"]): GameState {
  const s = walkTo(fresh(), kind);
  // Zero-attack walls cannot kill each other, so the fight ends in a draw.
  const wall = (id: string) => ({ ...mk("iron_guard", id), attack: 0, health: 5, keywords: [] });
  s.board = [wall("p1")];
  currentEncounter(s)!.enemy = [wall("e1")];
  return s;
}

describe("node gating", () => {
  it("a won node cannot be fought again for more gold", () => {
    let s = enter(fresh(), reachableNodes(fresh())[0].id);
    s = reduce(s, { type: "FIGHT" }) as GameState;
    const after = JSON.stringify(s);
    const again = reduce(s, { type: "FIGHT" }) as GameState;
    expect(JSON.stringify(again)).toBe(after);
  });

  it("cannot enter a next node past an unfought fight node", () => {
    const s = fresh();
    expect(canAdvance(s)).toBe(false);
    const inside = enter(s, reachableNodes(s)[0].id);
    const current = currentEncounter(inside)!;
    const node = inside.map.nodes.find((n) => n.id === current.nodeId)!;
    const target = node.next[0];
    const blocked = reduce(inside, { type: "CHOOSE_NODE", nodeId: target }) as GameState;
    expect(blocked.encounterIndex).toBe(inside.encounterIndex);
    expect(inside.encounters).toHaveLength(1);
  });

  it("a normal draw allows moving on or a rematch", () => {
    let s = drawSetup("common");
    s = reduce(s, { type: "FIGHT" }) as GameState;
    expect(s.nodeResult).toBe("draw");
    expect(canFight(s)).toBe(true);
    expect(canAdvance(s)).toBe(true);
    expect(reachableNodes(s).length).toBeGreaterThan(0);
  });

  it("a boss draw forces a rematch instead of ending the run", () => {
    let s = drawSetup("boss");
    const bossIndex = s.encounterIndex;
    s = reduce(s, { type: "FIGHT" }) as GameState;
    expect(s.nodeResult).toBe("draw");
    expect(canAdvance(s)).toBe(false);
    expect(canFight(s)).toBe(true);
    s = reduce(s, { type: "CHOOSE_NODE", nodeId: "r0c0" }) as GameState;
    expect(s.status).toBe("playing");
    expect(s.encounterIndex).toBe(bossIndex);
  });

  it("rest nodes advance without a fight", () => {
    const s = walkTo(fresh(), "rest");
    expect(canFight(s)).toBe(false);
    expect(canAdvance(s)).toBe(true);
  });
});

describe("triple crown", () => {
  it("gives the discovered unit a unique instance id", () => {
    // Regression guard: every unit in shop and board keeps a unique instance id
    // after Triple Crown adds its discovered offer.
    const t = fresh();
    t.relicIds = ["triple_crown"];
    t.board = [mk("shambler", "a1"), mk("shambler", "a2")];
    t.shop = [mk("shambler", "a3"), ...t.shop];
    const after = reduce(t, { type: "BUY", index: 0 }) as GameState;
    const all = [...after.shop, ...after.board].map((u) => u.instanceId);
    expect(new Set(all).size).toBe(all.length);
  });
});
