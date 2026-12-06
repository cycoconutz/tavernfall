import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import { findTemplate, toUnitState } from "../src/game/units";
import { resolveCurrentFight, canFight, canAdvance } from "../src/game/run";
import type { GameState } from "../src/game/state";
import heroes from "../data/heroes.json";

function fresh(heroId = "ranger"): GameState {
  return reduce(null, { type: "START", heroId, seed: 4242 }) as GameState;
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
    s.board = [mk("goblin_scamp", "g1", true), mk("goblin_scamp", "n1"), mk("whelp", "w1")];
    s.shop = [mk("goblin_scamp", "n2")];
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    const scamps = next.board.filter((u) => u.templateId === "goblin_scamp");
    expect(scamps.length).toBe(3);
    expect(scamps.filter((u) => u.golden).length).toBe(1);
  });

  it("places the golden unit in the slot of the first merged copy", () => {
    const s = fresh();
    s.board = [mk("whelp", "w1"), mk("goblin_scamp", "n1"), mk("drake", "d1"), mk("goblin_scamp", "n2")];
    s.shop = [mk("goblin_scamp", "n3")];
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    expect(next.board.map((u) => u.templateId)).toEqual(["whelp", "goblin_scamp", "drake"]);
    expect(next.board[1].golden).toBe(true);
  });

  it("allows a buy on a full board when it completes a triple", () => {
    const s = fresh();
    s.board = [
      mk("goblin_scamp", "n1"),
      mk("goblin_scamp", "n2"),
      mk("whelp", "w1"),
      mk("whelp", "w2"),
      mk("drake", "d1"),
      mk("drake", "d2"),
      mk("murkfin", "m1")
    ];
    s.shop = [mk("goblin_scamp", "n3")];
    s.gold = 10;
    const next = reduce(s, { type: "BUY", index: 0 }) as GameState;
    // 7 on board + 1 bought, 3 copies merge into 1 golden.
    expect(next.board.length).toBe(6);
    expect(next.board[0].golden).toBe(true);
  });

  it("still blocks a non-triple buy on a full board", () => {
    const s = fresh();
    s.board = Array.from({ length: 7 }, (_, i) => mk("whelp", `w${i}`)).map((u, i) =>
      i < 2 ? u : mk("drake", `d${i}`)
    );
    s.shop = [mk("goblin_scamp", "n3")];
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
    s.nodeResult = "win";
    s = reduce(s, { type: "ADVANCE" }) as GameState;
    expect(s.encounterIndex).toBe(1);
    expect(ids(s.shop)).toBe(frozenShop);
    expect(s.frozen).toBe(false);
    s.nodeResult = "win";
    s = reduce(s, { type: "ADVANCE" }) as GameState;
    expect(ids(s.shop)).not.toBe(frozenShop);
  });
});

describe("draws", () => {
  it("do nothing: no damage, no gold, no relic offer, no win or loss", () => {
    const s = fresh();
    // Two identical taunt walls with no attack cannot kill each other: a draw.
    const wall = (id: string) => ({ ...mk("goblin_chief", id), attack: 0, health: 5, keywords: [] });
    s.board = [wall("p1")];
    s.encounterIndex = 3; // an elite, which would offer relics on a win
    s.encounters[3].enemy = [wall("e1")];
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

function drawSetup(encounterIndex: number): GameState {
  const s = fresh();
  // Zero-attack walls cannot kill each other, so the fight ends in a draw.
  const wall = (id: string) => ({ ...mk("goblin_chief", id), attack: 0, health: 5, keywords: [] });
  s.board = [wall("p1")];
  s.encounterIndex = encounterIndex;
  s.encounters[encounterIndex].enemy = [wall("e1")];
  return s;
}

describe("node gating", () => {
  it("a won node cannot be fought again for more gold", () => {
    let s = fresh();
    s = reduce(s, { type: "FIGHT" }) as GameState;
    const after = JSON.stringify(s);
    const again = reduce(s, { type: "FIGHT" }) as GameState;
    expect(JSON.stringify(again)).toBe(after);
  });

  it("cannot advance past an unfought fight node", () => {
    const s = fresh();
    expect(canAdvance(s)).toBe(false);
    const next = reduce(s, { type: "ADVANCE" }) as GameState;
    expect(next.encounterIndex).toBe(0);
  });

  it("a normal draw allows moving on or a rematch", () => {
    let s = drawSetup(0);
    s = reduce(s, { type: "FIGHT" }) as GameState;
    expect(s.nodeResult).toBe("draw");
    expect(canFight(s)).toBe(true);
    expect(canAdvance(s)).toBe(true);
  });

  it("a boss draw forces a rematch instead of ending the run", () => {
    const bossIndex = fresh().encounters.findIndex((e) => e.kind === "boss");
    let s = drawSetup(bossIndex);
    s = reduce(s, { type: "FIGHT" }) as GameState;
    expect(s.nodeResult).toBe("draw");
    expect(canAdvance(s)).toBe(false);
    expect(canFight(s)).toBe(true);
    s = reduce(s, { type: "ADVANCE" }) as GameState;
    expect(s.status).toBe("playing");
    expect(s.encounterIndex).toBe(bossIndex);
  });

  it("rest nodes advance without a fight", () => {
    const s = fresh();
    s.encounterIndex = s.encounters.findIndex((e) => e.kind === "rest");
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
    t.board = [mk("goblin_scamp", "a1"), mk("goblin_scamp", "a2")];
    t.shop = [mk("goblin_scamp", "a3"), ...t.shop];
    const after = reduce(t, { type: "BUY", index: 0 }) as GameState;
    const all = [...after.shop, ...after.board].map((u) => u.instanceId);
    expect(new Set(all).size).toBe(all.length);
  });
});
