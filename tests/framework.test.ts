import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import { findTemplate, toUnitState } from "../src/game/units";
import { reachableNodes } from "../src/game/run";
import { unitPrice } from "../src/game/shop";
import { onTriple } from "../src/game/relics";
import type { MapNode } from "../src/game/map";
import type { GameState } from "../src/game/state";

function fresh(): GameState {
  const s = reduce(null, { type: "START", heroId: "warrior", seed: 777 });
  return s as GameState;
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

/** Stand at a shop node with plenty of gold to spend. */
function atShop(gold = 20): GameState {
  const s = walkTo(fresh(), "shop");
  s.gold = gold;
  return s;
}

function mk(templateId: string, instanceId: string) {
  return toUnitState(findTemplate(templateId)!, instanceId);
}

function withTripleSetup(relicIds: string[], templateId: string): GameState {
  const s = atShop();
  s.relicIds = relicIds;
  s.board = [mk(templateId, "a1"), mk(templateId, "a2")];
  s.shop = [mk(templateId, "a3")];
  return s;
}

describe("framework", () => {
  it("starts a run with a map, the hero's starting board and no shop", () => {
    const s = fresh();
    expect(s.status).toBe("playing");
    expect(s.map.nodes.length).toBeGreaterThan(0);
    expect(s.encounters).toHaveLength(0);
    expect(s.encounterIndex).toBe(-1);
    expect(reachableNodes(s).length).toBeGreaterThan(0);
    expect(s.gold).toBe(5);
    expect(s.shop).toHaveLength(0);
    expect(s.board.map((u) => u.templateId)).toEqual(["militia_recruit", "shield_dwarf"]);
    expect(s.health).toBe(30);
  });

  it("buying at a shop spends gold and adds to the board", () => {
    const s = atShop();
    const gold = s.gold;
    const unit = s.shop[0];
    const cost = unitPrice(s, unit);
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.board.length).toBe(s.board.length + 1);
    expect(next.gold).toBe(gold - cost);
  });

  it("does not sell the tavern away from a shop node", () => {
    const s = fresh();
    const buy = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(buy.gold).toBe(s.gold);
    expect(buy.board).toEqual(s.board);
  });

  it("is immutable: original state is unchanged", () => {
    const s = atShop();
    const before = JSON.stringify(s);
    reduce(s, { type: "BUY", index: 0 });
    expect(JSON.stringify(s)).toBe(before);
  });

  it("serialises cleanly (no Set)", () => {
    const s = atShop();
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.board.length).toBe(s.board.length + 1);
    const round = JSON.parse(JSON.stringify(next)) as GameState;
    expect(round.board[0].keywords).toBeInstanceOf(Array);
  });

  it("fights and logs the result", () => {
    const s = enter(fresh(), reachableNodes(fresh())[0].id);
    const next = reduce(s, { type: "FIGHT" }) as GameState;
    expect(next.log.length).toBeGreaterThan(s.log.length);
    expect(next.stats.wins + next.stats.losses).toBe(1);
  });

  it("offers and accepts relics after an elite win", () => {
    let s = walkTo(fresh(), "elite");
    // an overwhelming board so the win is guaranteed
    s.board = [{ instanceId: "x1", templateId: "rotcrown", attack: 99, health: 99, keywords: [], golden: false }];
    s = reduce(s, { type: "FIGHT" }) as GameState;
    expect(s.pendingRelics?.length ?? 0).toBeGreaterThan(0);
    if (s.pendingRelics && s.pendingRelics.length) {
      const picked = s.pendingRelics[0];
      const after = reduce(s, { type: "CHOOSE_RELIC", relicId: picked }) as GameState;
      expect(after.relicIds).toContain(picked);
      expect(after.pendingRelics).toBeNull();
    }
  });
});

describe("relic hooks", () => {
  it("crystal lens widens the shop to 5 and grand bazaar to 6", () => {
    expect(atShop().shop).toHaveLength(4); // base width

    const lens = atShop();
    lens.relicIds = ["crystal_lens"];
    expect((reduce(lens, { type: "REROLL" }) as GameState).shop).toHaveLength(5);

    const bazaar = atShop();
    bazaar.relicIds = ["grand_bazaar"];
    expect((reduce(bazaar, { type: "REROLL" }) as GameState).shop).toHaveLength(6);

    const both = atShop();
    both.relicIds = ["crystal_lens", "grand_bazaar"];
    expect((reduce(both, { type: "REROLL" }) as GameState).shop).toHaveLength(6); // widest wins
  });

  it("triple crown adds a unit one tier higher to the board", () => {
    const s = withTripleSetup(["triple_crown"], "shambler"); // tier 1
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;

    // the three copies merged into one golden, and the reward joined the board
    expect(findTemplate(next.board[0].templateId)!.tier).toBe(1);
    expect(next.board[0].golden).toBe(true);
    expect(next.board).toHaveLength(2);
    expect(next.board[1].golden).toBe(false);
    expect(findTemplate(next.board[1].templateId)!.tier).toBe(2); // one above the merged tier
    expect(next.shop).toHaveLength(0);
    expect(next.log.filter((l) => l.startsWith("Triple Crown:"))).toHaveLength(1);

    // a second triple fires the reward again (once per triple, not once per run)
    next.shop = [mk("pixie", "a4")];
    next.board = [mk("pixie", "a5"), mk("pixie", "a6")];
    const again = reduce(next, { type: "BUY", index: 0 }) as GameState;
    expect(again.board).toHaveLength(2);
    expect(findTemplate(again.board[1].templateId)!.tier).toBe(2); // pixie is tier 1
    expect(again.log.filter((l) => l.startsWith("Triple Crown:"))).toHaveLength(2);
  });

  it("triple crown pays 3 gold when the board is full", () => {
    const s = atShop();
    s.relicIds = ["triple_crown"];
    s.board = ["pixie", "shambler", "dewdrop_sprite", "grave_crawler", "militia_recruit", "shield_dwarf", "rootling"].map(
      (id, i) => mk(id, `b${i}`)
    );
    const gold = s.gold;
    onTriple(s, findTemplate("shambler")!);
    expect(s.gold).toBe(gold + 3);
    expect(s.board).toHaveLength(7);
  });

  it("no triple reward without the relic or without a completed triple", () => {
    // merge happens, but no reward without the relic
    const bare = reduce(withTripleSetup([], "shambler"), { type: "BUY", index: 0 }) as GameState;
    expect(bare.board.some((u) => u.golden)).toBe(true);
    expect(bare.board).toHaveLength(1);
    expect(bare.shop).toHaveLength(0);
    expect(bare.log.some((l) => l.startsWith("Triple Crown:"))).toBe(false);

    // relic held, but a buy that completes no triple fires nothing
    const s = atShop();
    s.relicIds = ["triple_crown"];
    s.board = [mk("shambler", "a1")];
    s.shop = [mk("pixie", "a2")];
    const noTriple = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(noTriple.shop).toHaveLength(0);
    expect(noTriple.board).toHaveLength(2);
    expect(noTriple.log.some((l) => l.startsWith("Triple Crown:"))).toBe(false);
  });

  it("triple crown caps the added unit at tier 6", () => {
    // rotcrown is tier 6, so the reward stays at the max tier
    const s = withTripleSetup(["triple_crown"], "rotcrown");
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.board).toHaveLength(2);
    expect(findTemplate(next.board[1].templateId)!.tier).toBe(6);
  });

  it("barkeep's tip pays 5 gold once per completed triple", () => {
    const s = withTripleSetup(["barkeeps_tip"], "shambler");
    const gold = s.gold;
    const cost = unitPrice(s, s.shop[0]);
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.gold).toBe(gold - cost + 5);
    expect(next.log.filter((l) => l.startsWith("Barkeep's Tip:"))).toHaveLength(1);

    next.shop = [mk("pixie", "a4")];
    next.board = [mk("pixie", "a5"), mk("pixie", "a6")];
    const pixieCost = unitPrice(next, next.shop[0]);
    const again = reduce(next, { type: "BUY", index: 0 }) as GameState;
    expect(again.gold).toBe(next.gold - pixieCost + 5);
    expect(again.log.filter((l) => l.startsWith("Barkeep's Tip:"))).toHaveLength(2);
  });

  it("triple rewards are deterministic for the same seed", () => {
    const run = () => {
      const s = withTripleSetup(["triple_crown", "barkeeps_tip"], "shambler");
      return reduce(s, { type: "BUY", index: 0 }) as GameState;
    };
    const a = run();
    const b = run();
    expect(a.board[1].templateId).toBe(b.board[1].templateId);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
