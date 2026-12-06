import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import { reachableNodes, currentEncounter, canAdvance } from "../src/game/run";
import { startRun } from "../src/game/run";
import { offerMaxTier } from "../src/game/draft";
import { findTemplate, toUnitState } from "../src/game/units";
import type { MapNode } from "../src/game/map";
import type { GameState } from "../src/game/state";
import type { UnitState } from "../src/sim/types";
import heroes from "../data/heroes.json";

function fresh(heroId = "warrior", seed = 777): GameState {
  return reduce(null, { type: "START", heroId, seed }) as GameState;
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

function unit(templateId: string, instanceId: string, attack: number, health: number): UnitState {
  return { ...toUnitState(findTemplate(templateId)!, instanceId), attack, health, keywords: [] };
}

const strong = (id: string) => unit("rotcrown", id, 99, 99);
const fragile = (id: string) => unit("pixie", id, 0, 1);

/** Resolve the current fight with the given player board and enemy board. */
function fightWith(s: GameState, player: UnitState[], enemy: UnitState[], gold = 0): GameState {
  s.board = player;
  currentEncounter(s)!.enemy = enemy;
  s.gold = gold;
  return reduce(s, { type: "FIGHT" }) as GameState;
}

describe("starting boards", () => {
  it("each hero starts with its starting board and 5 gold", () => {
    for (const hero of heroes as { id: string; startingBoard: string[] }[]) {
      const s = startRun(hero.id, 4242);
      expect(s.board.map((u) => u.templateId)).toEqual(hero.startingBoard);
      expect(s.gold).toBe(5);
      expect(s.shop).toHaveLength(0);
      const ids = s.board.map((u) => u.instanceId);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe("gold per fight result", () => {
  it("a common win pays 3", () => {
    const s = fightWith(enter(fresh(), reachableNodes(fresh())[0].id), [strong("p")], [fragile("e")]);
    expect(s.nodeResult).toBe("win");
    expect(s.gold).toBe(3);
  });

  it("an elite win pays 5 and offers a relic", () => {
    const s = fightWith(walkTo(fresh(), "elite"), [strong("p")], [fragile("e")]);
    expect(s.nodeResult).toBe("win");
    expect(s.gold).toBe(5);
    expect(s.pendingRelics!.length).toBeGreaterThan(0);
  });

  it("a loss pays 1 and still offers a draft", () => {
    const s = fightWith(enter(fresh(), reachableNodes(fresh())[0].id), [fragile("p")], [strong("e")]);
    expect(s.nodeResult).toBe("loss");
    expect(s.gold).toBe(1);
    expect(s.pendingDraft).not.toBeNull();
  });

  it("a draw pays nothing", () => {
    const wall = (id: string) => unit("iron_guard", id, 0, 5);
    const s = fightWith(enter(fresh(), reachableNodes(fresh())[0].id), [wall("p")], [wall("e")]);
    expect(s.nodeResult).toBe("draw");
    expect(s.gold).toBe(0);
    expect(s.pendingDraft).toBeNull();
  });
});

describe("Bounty Ledger", () => {
  it("adds 2 gold to every won fight", () => {
    const s = enter(fresh(), reachableNodes(fresh())[0].id);
    s.relicIds = ["bounty_ledger"];
    const next = fightWith(s, [strong("p")], [fragile("e")]);
    expect(next.gold).toBe(5); // 3 for the win + 2
  });

  it("pays nothing extra on a loss", () => {
    const s = enter(fresh(), reachableNodes(fresh())[0].id);
    s.relicIds = ["bounty_ledger"];
    const next = fightWith(s, [fragile("p")], [strong("e")]);
    expect(next.gold).toBe(1);
  });
});

describe("drafts after fights", () => {
  it("a won fight offers bundles that block travel until resolved", () => {
    let s = fightWith(enter(fresh(), reachableNodes(fresh())[0].id), [strong("p")], [fragile("e")]);
    if (s.pendingDraft) {
      expect(canAdvance(s)).toBe(false);
      expect(reachableNodes(s)).toEqual([]);
      const gold = s.gold;
      s = reduce(s, { type: "SKIP_DRAFT" }) as GameState;
      expect(s.pendingDraft).toBeNull();
      expect(s.gold).toBe(gold + 2);
      expect(reachableNodes(s).length).toBeGreaterThan(0);
    }
  });

  it("a relic offer comes before the draft", () => {
    let s = fightWith(walkTo(fresh(), "elite"), [strong("p")], [fragile("e")]);
    expect(s.pendingRelics).not.toBeNull();
    expect(s.pendingDraft).not.toBeNull();
    // The draft cannot be taken or skipped while the relic is pending.
    expect(reduce(s, { type: "SKIP_DRAFT" })).toBe(s);
    expect(reduce(s, { type: "TAKE_BUNDLE", index: 0, replace: [] })).toBe(s);
    s = reduce(s, { type: "CHOOSE_RELIC", relicId: s.pendingRelics![0] }) as GameState;
    expect(s.pendingRelics).toBeNull();
    expect(canAdvance(s)).toBe(false); // the draft still blocks
    s = reduce(s, { type: "SKIP_DRAFT" }) as GameState;
    expect(reachableNodes(s).length).toBeGreaterThan(0);
  });

  it("skipping with no draft pending does nothing", () => {
    const s = fresh();
    const next = reduce(s, { type: "SKIP_DRAFT" }) as GameState;
    expect(next).toBe(s);
  });
});

describe("shop node economy", () => {
  it("offers units up to the row's offer tier", () => {
    const s = walkTo(fresh(), "shop");
    const row = currentEncounter(s)!.row;
    for (const u of s.shop) {
      expect(findTemplate(u.templateId)!.tier).toBeLessThanOrEqual(offerMaxTier(row));
    }
  });

  it("buys the shop relic once per shop for 7 gold", () => {
    const s = walkTo(fresh(), "shop");
    s.gold = 20;
    s.shopRelic = "war_drum";
    const bought = reduce(s, { type: "BUY_RELIC" }) as GameState;
    expect(bought.relicIds).toContain("war_drum");
    expect(bought.gold).toBe(13);
    expect(bought.shopRelic).toBeNull();

    const again = reduce(bought, { type: "BUY_RELIC" }) as GameState;
    expect(again.gold).toBe(13);
    expect(again.relicIds.filter((r) => r === "war_drum")).toHaveLength(1);
  });

  it("a reroll never restocks the relic offer", () => {
    const s = walkTo(fresh(), "shop");
    s.gold = 20;
    s.shopRelic = "war_drum";
    const bought = reduce(s, { type: "BUY_RELIC" }) as GameState;
    const rerolled = reduce(bought, { type: "REROLL" }) as GameState;
    expect(rerolled).not.toBe(bought);
    expect(rerolled.shopRelic).toBeNull();
    const before = walkTo(fresh(), "shop");
    before.gold = 20;
    const relic = before.shopRelic;
    expect((reduce(before, { type: "REROLL" }) as GameState).shopRelic).toBe(relic);
  });

  it("never sells a relic already owned", () => {
    const s = walkTo(fresh(), "shop");
    s.gold = 20;
    s.shopRelic = "war_drum";
    s.relicIds = ["war_drum"];
    const after = reduce(s, { type: "BUY_RELIC" }) as GameState;
    expect(after.relicIds).toEqual(["war_drum"]);
    expect(after.gold).toBe(20);
  });

  it("cannot buy a relic without the gold or away from a shop", () => {
    const poor = walkTo(fresh(), "shop");
    poor.gold = 6;
    poor.shopRelic = "war_drum";
    expect((reduce(poor, { type: "BUY_RELIC" }) as GameState).relicIds).not.toContain("war_drum");

    const away = fresh();
    away.gold = 20;
    away.shopRelic = "war_drum";
    expect((reduce(away, { type: "BUY_RELIC" }) as GameState).relicIds).not.toContain("war_drum");
  });
});
