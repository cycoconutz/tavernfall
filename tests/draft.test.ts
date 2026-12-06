import { describe, it, expect } from "vitest";
import { reduce } from "../src/game/reducer";
import { findTemplate, toUnitState, UNIT_TEMPLATES, BOSS_TEMPLATES } from "../src/game/units";
import type { GameState } from "../src/game/state";
import type { NodeKind } from "../src/game/map";
import type { UnitState } from "../src/sim/types";
import {
  DRAFT_SKIP_GOLD,
  draftMaxTier,
  makeDraft,
  offerMaxTier,
  skipDraft,
  takeBundle,
  type Bundle,
  type DraftContext
} from "../src/game/draft";

/** GameState before the pendingDraft field lands in state.ts. */
type DraftState = GameState & { pendingDraft: Bundle[] | null };

function fresh(heroId = "warrior", seed = 4242): DraftState {
  const state = reduce(null, { type: "START", heroId, seed }) as DraftState;
  state.pendingDraft = null;
  state.board = [];
  return state;
}

const ctx = (row: number, kind: NodeKind = "common", outcome: "win" | "loss" = "win", col = 0): DraftContext => ({
  row,
  col,
  kind,
  outcome
});

const tierOf = (unit: UnitState) => findTemplate(unit.templateId)!.tier;

/** The spec's cap, spelled out instead of imported, so the test checks the formula. */
const expectedTier = (context: DraftContext) => {
  const base = [2, 2, 3, 3, 4, 4, 5, 6, 6][context.row]!;
  const adjusted = base + (context.kind === "elite" ? 1 : 0) - (context.outcome === "loss" ? 1 : 0);
  return Math.max(1, Math.min(6, adjusted));
};

const mk = (templateId: string, instanceId: string, golden = false) =>
  toUnitState(findTemplate(templateId)!, instanceId, golden);

describe("offerMaxTier / draftMaxTier", () => {
  it("follows the row table", () => {
    expect(Array.from({ length: 9 }, (_, row) => offerMaxTier(row))).toEqual([2, 2, 3, 3, 4, 4, 5, 6, 6]);
  });

  it("clamps out-of-range rows to the table ends", () => {
    expect(offerMaxTier(-3)).toBe(2);
    expect(offerMaxTier(99)).toBe(6);
  });

  it("adds one for elites, subtracts one on a loss, and clamps to 1 to 6", () => {
    for (let row = 0; row < 9; row++) {
      for (const kind of ["common", "elite"] as NodeKind[]) {
        for (const outcome of ["win", "loss"] as const) {
          const context = ctx(row, kind, outcome);
          expect(draftMaxTier(context)).toBe(expectedTier(context));
          expect(draftMaxTier(context)).toBeGreaterThanOrEqual(1);
          expect(draftMaxTier(context)).toBeLessThanOrEqual(6);
        }
      }
    }
    // Elite at row 8 stays capped at 6; a loss at row 0 cannot drop below 1.
    expect(draftMaxTier(ctx(8, "elite"))).toBe(6);
    expect(draftMaxTier(ctx(0, "common", "loss"))).toBe(1);
    expect(draftMaxTier(ctx(1, "elite", "loss"))).toBe(2);
  });
});

describe("makeDraft", () => {
  it("offers 3 bundles, or 4 for the Ranger", () => {
    expect(makeDraft(fresh("warrior"), ctx(3))).toHaveLength(3);
    expect(makeDraft(fresh("mage"), ctx(3))).toHaveLength(3);
    expect(makeDraft(fresh("ranger"), ctx(3))).toHaveLength(4);
  });

  it("uses three distinct themes in the first three bundles", () => {
    for (const heroId of ["warrior", "ranger", "mage"]) {
      for (let row = 0; row < 9; row++) {
        for (const seed of [1, 77, 4242, 9001]) {
          const themes = makeDraft(fresh(heroId, seed), ctx(row)).slice(0, 3).map((b) => b.theme);
          expect(new Set(themes).size).toBe(3);
        }
      }
    }
  });

  it("gives every bundle the right shape and a label", () => {
    for (const seed of [1, 77, 4242, 9001]) {
      for (let row = 0; row < 9; row++) {
        const bundles = makeDraft(fresh("warrior", seed), ctx(row));
        for (const bundle of bundles) {
          expect(bundle.label.length).toBeGreaterThan(0);
          expect(bundle.units.length).toBe(bundle.theme === "tribe" ? 3 : bundle.theme === "keyword" ? 2 : 1);
          if (bundle.theme === "strong") expect(bundle.label).toBe("Champion");
        }
      }
    }
  });

  it("honours the tier caps for theme, row, elite and loss", () => {
    for (let row = 0; row < 9; row++) {
      for (const kind of ["common", "elite"] as NodeKind[]) {
        for (const outcome of ["win", "loss"] as const) {
          const context = ctx(row, kind, outcome);
          const max = expectedTier(context);
          for (const bundle of makeDraft(fresh("warrior"), context)) {
            for (const unit of bundle.units) {
              if (bundle.theme === "tribe") expect(tierOf(unit)).toBeLessThanOrEqual(Math.max(1, max - 1));
              else if (bundle.theme === "keyword") expect(tierOf(unit)).toBeLessThanOrEqual(max);
              else expect(tierOf(unit)).toBe(max);
            }
          }
        }
      }
    }
  });

  it("shares one tribe in a tribe bundle and one keyword in a keyword bundle", () => {
    for (const seed of [3, 19, 4242]) {
      for (let row = 0; row < 9; row++) {
        for (const bundle of makeDraft(fresh("warrior", seed), ctx(row))) {
          if (bundle.theme === "tribe") {
            const tribes = new Set(bundle.units.map((u) => findTemplate(u.templateId)!.tribe));
            expect(tribes.size).toBe(1);
          }
          if (bundle.theme === "keyword") {
            const [a, b] = bundle.units as [UnitState, UnitState];
            const keyword = findTemplate(a.templateId)!.keywords[0]!;
            expect(findTemplate(b.templateId)!.keywords).toContain(keyword);
          }
        }
      }
    }
  });

  it("never offers a boss and only known templates", () => {
    const bossIds = new Set(BOSS_TEMPLATES.map((t) => t.id));
    const known = new Set(UNIT_TEMPLATES.map((t) => t.id));
    for (const seed of [1, 2, 3, 4242]) {
      for (let row = 0; row < 9; row++) {
        for (const bundle of makeDraft(fresh("ranger", seed), ctx(row))) {
          for (const unit of bundle.units) {
            expect(bossIds.has(unit.templateId)).toBe(false);
            expect(known.has(unit.templateId)).toBe(true);
          }
        }
      }
    }
  });

  it("never returns an empty bundle, even at a tier 1 offer", () => {
    // A loss on row 0 offers tier 1 only: no keyword has two units that low,
    // so the keyword bundle must still fill its pair.
    for (const seed of [1, 2, 77, 4242]) {
      const bundles = makeDraft(fresh("ranger", seed), ctx(0, "common", "loss"));
      expect(bundles).toHaveLength(4);
      for (const bundle of bundles) expect(bundle.units.length).toBeGreaterThan(0);
    }
  });

  it("is deterministic for a state seed and context", () => {
    for (const row of [0, 3, 7]) {
      const a = makeDraft(fresh("ranger", 5150), ctx(row, "elite"));
      const b = makeDraft(fresh("ranger", 5150), ctx(row, "elite"));
      expect(a).toEqual(b);
    }
  });

  it("varies with the seed and the node", () => {
    const signatures = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      signatures.add(JSON.stringify(makeDraft(fresh("warrior", seed), ctx(4)).map((b) => b.label + b.units.map((u) => u.templateId).join(","))));
    }
    expect(signatures.size).toBeGreaterThan(3);

    const byNode = new Set<string>();
    for (let col = 0; col < 4; col++) {
      byNode.add(JSON.stringify(makeDraft(fresh("warrior", 42), ctx(4, "common", "win", col)).map((b) => b.units.map((u) => u.templateId).join(","))));
    }
    expect(byNode.size).toBeGreaterThan(1);
  });

  it("takes fresh instance ids from the counter", () => {
    const state = fresh("warrior", 808);
    const before = state.instanceCounter;
    const bundles = makeDraft(state, ctx(5));
    const units = bundles.flatMap((b) => b.units);
    expect(state.instanceCounter).toBe(before + units.length);
    expect(new Set(units.map((u) => u.instanceId)).size).toBe(units.length);
  });

  it("gives the Ranger's fourth bundle a different tribe or keyword", () => {
    for (const seed of [1, 7, 77, 4242, 9001]) {
      for (let row = 0; row < 9; row++) {
        const bundles = makeDraft(fresh("ranger", seed), ctx(row));
        const fourth = bundles[3]!;
        const first = bundles[0]!;
        expect(fourth.units.length).toBeGreaterThan(0);
        if (fourth.theme === "tribe" && first.theme === "tribe") {
          expect(findTemplate(fourth.units[0]!.templateId)!.tribe).not.toBe(findTemplate(first.units[0]!.templateId)!.tribe);
        }
        if (fourth.theme === "keyword" && first.theme === "keyword") {
          expect(findTemplate(fourth.units[0]!.templateId)!.keywords[0]).not.toBe(findTemplate(first.units[0]!.templateId)!.keywords[0]);
        }
      }
    }
  });
});

describe("takeBundle", () => {
  it("puts the bundle's units on the board", () => {
    const state = fresh();
    const bundles = makeDraft(state, ctx(0));
    state.pendingDraft = bundles;
    const bundle = bundles[0]!;

    expect(takeBundle(state, 0, [])).toBe(true);
    expect(state.pendingDraft).toBeNull();
    expect(state.board.map((u) => u.templateId)).toEqual(bundle.units.map((u) => u.templateId));
  });

  it("merges a triple completed by a drafted unit", () => {
    const state = fresh("mage");
    state.board = [mk("militia_recruit", "b1"), mk("militia_recruit", "b2")];
    state.pendingDraft = [{ theme: "strong", label: "Champion", units: [mk("militia_recruit", "b3")] }];

    expect(takeBundle(state, 0, [])).toBe(true);
    expect(state.board).toHaveLength(1);
    expect(state.board[0]!.golden).toBe(true);
    expect(state.board[0]!.attack).toBe(findTemplate("militia_recruit")!.attack * 2);
  });

  it("fires the Warrior power for a drafted human", () => {
    const state = fresh("warrior");
    state.board = [mk("squire", "b1")];
    state.pendingDraft = [{ theme: "strong", label: "Champion", units: [mk("militia_recruit", "b2")] }];
    const before = state.board[0]!.attack;

    expect(takeBundle(state, 0, [])).toBe(true);
    expect(state.board[0]!.attack).toBe(before + 1);
  });

  it("replaces a chosen board unit on a full board", () => {
    const state = fresh();
    state.board = [
      mk("rootling", "b1"),
      mk("shambler", "b2"),
      mk("pixie", "b3"),
      mk("squire", "b4"),
      mk("pickhand_miner", "b5"),
      mk("bramble_guard", "b6"),
      mk("glimmer_wisp", "b7")
    ];
    const removed = state.board[2]!.templateId;
    state.pendingDraft = [{ theme: "strong", label: "Champion", units: [mk("iron_guard", "b8")] }];

    expect(takeBundle(state, 0, [2])).toBe(true);
    expect(state.board).toHaveLength(7);
    expect(state.board.map((u) => u.templateId)).not.toContain(removed);
    expect(state.board.map((u) => u.templateId)).toContain("iron_guard");
  });

  it("rejects without a draft, a bad index, or a bad replace list", () => {
    const state = fresh();
    const before = structuredClone(state);
    expect(takeBundle(state, 0, [])).toBe(false);
    expect(state).toEqual(before);

    state.pendingDraft = makeDraft(state, ctx(0));
    const withDraft = structuredClone(state);
    const bad: Array<[number, number[]]> = [
      [-1, []],
      [3, []],
      [0, [7]],
      [0, [-1]],
      [0, [0, 0]],
      [0, [1.5]]
    ];
    for (const [index, replace] of bad) {
      expect(takeBundle(state, index, replace)).toBe(false);
      expect(state).toEqual(withDraft);
    }
  });

  it("rejects a bundle that does not fit and leaves state unchanged", () => {
    const state = fresh();
    state.board = [
      mk("rootling", "b1"),
      mk("shambler", "b2"),
      mk("pixie", "b3"),
      mk("squire", "b4"),
      mk("pickhand_miner", "b5"),
      mk("bramble_guard", "b6"),
      mk("glimmer_wisp", "b7")
    ];
    state.pendingDraft = [
      { theme: "tribe", label: "Verdant warband", units: [mk("sunfleck_sprout", "d1"), mk("pollen_drifter", "d2"), mk("elderbark", "d3")] }
    ];
    const before = structuredClone(state);

    // No room for three units.
    expect(takeBundle(state, 0, [])).toBe(false);
    expect(state).toEqual(before);

    // One slot freed is still not enough for three: the whole take is rejected,
    // not half-applied.
    expect(takeBundle(state, 0, [0])).toBe(false);
    expect(state).toEqual(before);
  });
});

describe("skipDraft", () => {
  it("adds DRAFT_SKIP_GOLD and clears the draft", () => {
    const state = fresh();
    state.pendingDraft = makeDraft(state, ctx(2));
    const gold = state.gold;

    expect(skipDraft(state)).toBe(true);
    expect(state.pendingDraft).toBeNull();
    expect(state.gold).toBe(gold + DRAFT_SKIP_GOLD);
    expect(DRAFT_SKIP_GOLD).toBe(2);
  });

  it("does nothing without a pending draft", () => {
    const state = fresh();
    const gold = state.gold;
    expect(skipDraft(state)).toBe(false);
    expect(state.gold).toBe(gold);
  });
});
