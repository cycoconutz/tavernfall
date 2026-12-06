import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import type { GameState } from "../src/game/state";
import { reachableNodes } from "../src/game/run";
import {
  CURRENT_SAVE_VERSION,
  migrations,
  parseRunSave,
  serializeRun
} from "../src/game/save";

function fresh(seed = 4242): GameState {
  return reduce(null, { type: "START", heroId: "ranger", seed }) as GameState;
}

/** Clear a pending relic offer and draft so travel is possible again. */
function settle(s: GameState): GameState {
  if (s.pendingRelics && s.pendingRelics.length > 0) {
    s = reduce(s, { type: "CHOOSE_RELIC", relicId: s.pendingRelics[0] }) as GameState;
  }
  if (s.pendingDraft) s = reduce(s, { type: "SKIP_DRAFT" }) as GameState;
  return s;
}

/** Walk real map links to a shop node, resolving nodes on the way. */
function walkToShop(s: GameState): GameState {
  const queue = reachableNodes(s).map((n) => [n]);
  while (queue.length) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    if (last.kind === "shop") {
      for (let i = 0; i < path.length; i++) {
        s = reduce(s, { type: "CHOOSE_NODE", nodeId: path[i].id }) as GameState;
        if (i < path.length - 1) {
          s.nodeResult = "win";
          s.pendingRelics = null;
          s.pendingDraft = null;
        }
      }
      return s;
    }
    for (const id of last.next) {
      const next = s.map.nodes.find((n) => n.id === id);
      if (next) queue.push([...path, next]);
    }
  }
  throw new Error("no shop on the map");
}

/** Simulate a JSON round trip for comparison, since JSON drops undefined keys. */
function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("versioned saves", () => {
  it("round trips a played run through save and load", () => {
    let s = fresh(1234);
    const shop = walkToShop(s);
    shop.gold = 20;
    const buyable = shop.shop[0];
    s = reduce(shop, { type: "BUY", index: 0 }) as GameState;
    expect(s.board.length).toBe(shop.board.length + 1);
    expect(s.shop.some((u) => u.instanceId === buyable.instanceId)).toBe(false);
    // Guarantee the first fight is a win so the run can continue deterministically.
    s.board = [{ instanceId: "x1", templateId: "rotcrown", attack: 99, health: 99, keywords: [], golden: false }];
    s = reduce(s, { type: "CHOOSE_NODE", nodeId: reachableNodes(s)[0].id }) as GameState;
    s = reduce(s, { type: "FIGHT" }) as GameState;
    s = settle(s);
    expect(reachableNodes(s).length).toBeGreaterThan(0);
    s = reduce(s, { type: "CHOOSE_NODE", nodeId: reachableNodes(s)[0].id }) as GameState;
    expect(s.encounterIndex).toBeGreaterThan(0);

    const loaded = parseRunSave(serializeRun(s));
    expect(loaded).not.toBeNull();
    expect(loaded).toEqual(jsonClone(s));
  });

  it("writes an envelope with the current version", () => {
    const raw = JSON.parse(serializeRun(fresh())) as { version: number; state: GameState };
    expect(raw.version).toBe(CURRENT_SAVE_VERSION);
    expect(raw.state.heroId).toBe("ranger");
  });

  it("loads a legacy bare run object at the current key", () => {
    const s = fresh(99);
    const loaded = parseRunSave(JSON.stringify(s));
    expect(loaded).toEqual(jsonClone(s));
  });

  it("fills defaults for missing optional fields", () => {
    const s = jsonClone(fresh()) as Partial<GameState>;
    delete s.lastFight;
    delete s.lastFightLog;
    delete s.bossBeaten;
    delete s.nodeResult;
    delete s.pendingDraft;
    delete s.shopRelic;
    const loaded = parseRunSave(JSON.stringify(s));
    expect(loaded?.lastFight).toEqual([]);
    expect(loaded?.lastFightLog).toEqual([]);
    expect(loaded?.bossBeaten).toBe(false);
    expect(loaded?.nodeResult).toBeNull();
    expect(loaded?.pendingDraft).toBeNull();
    expect(loaded?.shopRelic).toBeNull();
  });

  it("returns null for corrupted JSON", () => {
    expect(parseRunSave("{not json")).toBeNull();
    expect(parseRunSave("")).toBeNull();
    expect(parseRunSave("null")).toBeNull();
    expect(parseRunSave("42")).toBeNull();
  });

  it("returns null for wrong shapes", () => {
    expect(parseRunSave(JSON.stringify({ version: CURRENT_SAVE_VERSION, state: {} }))).toBeNull();
    expect(
      parseRunSave(JSON.stringify({ version: CURRENT_SAVE_VERSION, state: { ...fresh(), health: "30" } }))
    ).toBeNull();
    expect(
      parseRunSave(JSON.stringify({ version: CURRENT_SAVE_VERSION, state: { ...fresh(), board: "nope" } }))
    ).toBeNull();
    expect(parseRunSave(JSON.stringify({ version: CURRENT_SAVE_VERSION }))).toBeNull();
  });

  it("returns null for an unknown unit template id on board, shop or enemy", () => {
    const onBoard = fresh();
    onBoard.board[0].templateId = "not_a_unit";
    expect(parseRunSave(serializeRun(onBoard))).toBeNull();

    const inShop = walkToShop(fresh());
    inShop.shop[0].templateId = "not_a_unit";
    expect(parseRunSave(serializeRun(inShop))).toBeNull();

    const enemy = reduce(fresh(), { type: "CHOOSE_NODE", nodeId: reachableNodes(fresh())[0].id }) as GameState;
    enemy.encounters[0].enemy[0].templateId = "not_a_unit";
    expect(parseRunSave(serializeRun(enemy))).toBeNull();
  });

  it("returns null for an unknown relic id", () => {
    const owned = fresh();
    owned.relicIds = ["not_a_relic"];
    expect(parseRunSave(serializeRun(owned))).toBeNull();

    const offered = fresh();
    offered.pendingRelics = ["not_a_relic"];
    expect(parseRunSave(serializeRun(offered))).toBeNull();

    const inShop = walkToShop(fresh());
    inShop.shopRelic = "not_a_relic";
    expect(parseRunSave(serializeRun(inShop))).toBeNull();
  });

  it("returns null for a draft bundle with an unknown unit", () => {
    const s = fresh();
    s.pendingDraft = [
      {
        theme: "strong",
        label: "Champion",
        units: [{ instanceId: "d1", templateId: "not_a_unit", attack: 1, health: 1, keywords: [], golden: false }]
      }
    ];
    expect(parseRunSave(serializeRun(s))).toBeNull();
  });

  it("rejects versions newer than the current one", () => {
    const s = fresh();
    expect(
      parseRunSave(JSON.stringify({ version: CURRENT_SAVE_VERSION + 1, state: s }))
    ).toBeNull();
  });

  it("discards version 1, which has no migration", () => {
    const s = fresh();
    expect(parseRunSave(JSON.stringify({ version: 1, state: s }))).toBeNull();
    expect(migrations[1]).toBeUndefined();
  });

  it("discards a version 2 linear save, which has no migration", () => {
    const s = jsonClone(fresh()) as unknown as Record<string, unknown>;
    delete s.map;
    expect(parseRunSave(JSON.stringify({ version: 2, state: s }))).toBeNull();
    expect(migrations[2]).toBeUndefined();
  });

  it("discards a version 3 save, which predates drafts and shop nodes", () => {
    const s = jsonClone(fresh());
    expect(parseRunSave(JSON.stringify({ version: 3, state: s }))).toBeNull();
    expect(migrations[3]).toBeUndefined();
  });

  it("runs a migration from the previous version to the current one", () => {
    const from = CURRENT_SAVE_VERSION - 1;
    const s = jsonClone(fresh()) as GameState & { obsolete?: boolean };
    s.heroId = "legacy_hero";
    s.obsolete = true;
    let calls = 0;

    const loaded = parseRunSave(JSON.stringify({ version: from, state: s }), {
      [from]: (raw) => {
        calls++;
        const next = { ...(raw as Record<string, unknown>) };
        delete next.obsolete;
        next.heroId = "ranger";
        return next;
      }
    });

    expect(calls).toBe(1);
    expect(loaded?.heroId).toBe("ranger");
    expect("obsolete" in (loaded as object)).toBe(false);
  });
});

describe("LOAD action", () => {
  it("loads a valid save through the validated path", () => {
    const s = fresh(777);
    const loaded = reduce(null, { type: "LOAD", state: serializeRun(s) });
    expect(loaded).toEqual(jsonClone(s));
  });

  it("keeps the current state on garbage input", () => {
    const s = fresh();
    expect(reduce(s, { type: "LOAD", state: "garbage" })).toBe(s);
    expect(
      reduce(s, { type: "LOAD", state: JSON.stringify({ version: 2, state: {} }) })
    ).toBe(s);
  });
});

describe("save schema against real play", () => {
  it("every state the bot reaches round trips exactly", async () => {
    const { playRun, POLICIES } = await import("../src/game/bot");
    const heroes = ["warrior", "ranger", "mage"];
    let checked = 0;
    let sawGolden = false;
    let sawRelics = false;
    let sawFightLog = false;
    for (const heroId of heroes) {
      for (const policy of POLICIES) {
        for (const seed of [3, 17]) {
          playRun(heroId, seed, policy, (state) => {
            const loaded = parseRunSave(serializeRun(state));
            if (loaded === null) throw new Error(`save rejected: ${heroId} ${policy} ${seed} at node ${state.encounterIndex}`);
            expect(loaded).toEqual(jsonClone(state));
            checked++;
            sawGolden ||= state.board.some((u) => u.golden);
            sawRelics ||= state.relicIds.length > 0 || (state.pendingRelics?.length ?? 0) > 0;
            sawFightLog ||= state.lastFightLog.length > 0;
          });
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    // The parts of the schema most likely to drift must actually be exercised.
    expect(sawGolden).toBe(true);
    expect(sawRelics).toBe(true);
    expect(sawFightLog).toBe(true);
  });

  it("rejects an encounter index out of range", () => {
    const freshRun = fresh();
    expect(parseRunSave(serializeRun(freshRun))).not.toBeNull(); // -1 is the valid start

    const tooHigh = fresh();
    tooHigh.encounterIndex = tooHigh.encounters.length;
    expect(parseRunSave(serializeRun(tooHigh))).toBeNull();

    const tooLow = fresh();
    tooLow.encounterIndex = -2;
    expect(parseRunSave(serializeRun(tooLow))).toBeNull();
  });

  it("rejects an encounter whose node is not on the map", () => {
    const s = reduce(fresh(), { type: "CHOOSE_NODE", nodeId: reachableNodes(fresh())[0].id }) as GameState;
    s.encounters[0].nodeId = "r99c99";
    expect(parseRunSave(serializeRun(s))).toBeNull();
  });

  it("rejects a playing run with no health left", () => {
    const s = fresh();
    s.health = 0;
    expect(parseRunSave(serializeRun(s))).toBeNull();
  });
});
