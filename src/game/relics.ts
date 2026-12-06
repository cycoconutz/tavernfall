import relicsJson from "../../data/relics.json";
import { Rng } from "../sim/rng";
import { UNIT_TEMPLATES, templatesForTier, toUnitState } from "./units";
import { BOARD_SIZE, pushLog } from "./state";
import type { GameState } from "./state";
import type { UnitTemplate } from "../sim/types";

export interface RelicDescription {
  id: string;
  name: string;
  effect: string;
}

const BY_ID = new Map<string, RelicDescription>();
for (const r of relicsJson as RelicDescription[]) BY_ID.set(r.id, r);

export function findRelic(id: string): RelicDescription | undefined {
  return BY_ID.get(id);
}

export function allRelics(): RelicDescription[] {
  return relicsJson as RelicDescription[];
}

export function relicLabel(id: string): string {
  const r = BY_ID.get(id);
  return r ? `${r.name}: ${r.effect}` : id;
}

// ---------------------------------------------------------------------------
// Relic hooks. The game layer (shop and run flow) calls these; relic ids stay
// here so the raw engine never names a relic. All randomness follows the seeded
// Rng pattern: run seed plus a per-action offset, so a seed replays identically.
// ---------------------------------------------------------------------------

const MAX_TIER = 6;

/** Gold cost of the one relic a shop node offers. */
export const RELIC_PRICE = 7;

/** Gold added to each won fight by Bounty Ledger. */
export function relicWinGoldBonus(state: GameState): number {
  return state.relicIds.includes("bounty_ledger") ? 2 : 0;
}

/** Shop unit price after relic effects: Haggler's Charm takes 1 off, minimum 1. */
export function relicUnitPrice(state: GameState, base: number): number {
  const discounted = state.relicIds.includes("hagglers_charm") ? base - 1 : base;
  return Math.max(1, discounted);
}

/** One relic the player does not own, or null when every relic is already held. */
export function rollShopRelic(state: GameState, rng: Rng): string | null {
  const pool = allRelics().filter((r) => !state.relicIds.includes(r.id));
  return pool.length > 0 ? rng.pick(pool).id : null;
}

/** Number of units the shop offers after relic effects; the widest relic wins. */
export function relicShopWidth(state: GameState, base: number): number {
  let width = base;
  if (state.relicIds.includes("crystal_lens")) width = Math.max(width, 5);
  if (state.relicIds.includes("grand_bazaar")) width = Math.max(width, 6);
  return width;
}

/**
 * Fires once whenever a triple completes and merges into a golden unit.
 * Triple Crown: adds a unit one tier higher (capped at tier 6) to the board,
 * or pays 3 gold when the board has no room.
 * Barkeep's Tip: pays 5 gold per completed triple.
 */
export function onTriple(state: GameState, mergedTemplate: UnitTemplate): void {
  const relics = new Set(state.relicIds);
  if (relics.has("triple_crown")) {
    const tier = Math.min(mergedTemplate.tier + 1, MAX_TIER);
    const rng = new Rng((state.seed + 4099 + state.instanceCounter * 131) >>> 0);
    const pool = UNIT_TEMPLATES.filter((t) => t.tier === tier);
    const template = pool.length > 0 ? rng.pick(pool) : rng.pick(templatesForTier(tier));
    if (state.board.length < BOARD_SIZE) {
      state.board.push(toUnitState(template, `u${++state.instanceCounter}`));
      pushLog(state, `Triple Crown: added ${template.name} (tier ${tier})`);
    } else {
      state.gold += 3;
      pushLog(state, "Triple Crown: board full, +3 gold");
    }
  }
  if (relics.has("barkeeps_tip")) {
    state.gold += 5;
    pushLog(state, "Barkeep's Tip: +5 gold for a completed triple");
  }
}
