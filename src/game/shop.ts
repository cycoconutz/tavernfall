import { Rng } from "../sim/rng";
import { randomTemplate, toUnitState, findTemplate } from "./units";
import { BOARD_SIZE, pushLog } from "./state";
import type { GameState } from "./state";
import type { UnitState } from "../sim/types";
import { onTriple, relicShopWidth, relicUnitPrice, RELIC_PRICE, rollShopRelic } from "./relics";

const REROLL_COST = 1;
const SHOP_SIZE = 4;
const SELL_GOLD = 1;

export const SHOP = { REROLL_COST, SHOP_SIZE, SELL_GOLD, RELIC_PRICE };

export { BOARD_SIZE };

function nextId(state: GameState): string {
  state.instanceCounter++;
  return `u${state.instanceCounter}`;
}

/** The tavern (buy, sell, reroll, freeze, buy relic) exists only at shop nodes. */
export function atShop(state: GameState): boolean {
  const enc = state.encounters[state.encounterIndex];
  return state.status === "playing" && enc?.kind === "shop";
}

/** Shop unit price: tier + 1 gold, after Haggler's Charm. Minimum 1. */
export function unitPrice(state: GameState, unit: UnitState): number {
  const tier = findTemplate(unit.templateId)?.tier ?? 1;
  return relicUnitPrice(state, tier + 1);
}

/**
 * Refresh the shop for a shop node. A frozen shop survives the visit: the
 * freeze clears here and the held units stay, so the next shop node shows them.
 * The relic offer is rolled only on entering a shop (`rollRelic`), never on a
 * reroll, so it stays one relic per shop.
 */
export function generateShop(state: GameState, rng: Rng, maxTier: number, rollRelic = false): void {
  if (state.frozen) {
    state.frozen = false;
    // A held relic may have been won elsewhere since; never sell a duplicate.
    if (state.shopRelic && state.relicIds.includes(state.shopRelic)) state.shopRelic = null;
    return;
  }
  const size = relicShopWidth(state, SHOP_SIZE);
  const out: UnitState[] = [];
  for (let i = 0; i < size; i++) {
    const template = randomTemplate(rng, maxTier);
    out.push(toUnitState(template, nextId(state)));
  }
  state.shop = out;
  if (rollRelic) state.shopRelic = rollShopRelic(state, rng);
}

/** Non-golden copies of a template on the board; only these merge into a triple. */
function tripleCopies(state: GameState, templateId: string): UnitState[] {
  return state.board.filter((u) => u.templateId === templateId && !u.golden);
}

export function buy(state: GameState, shopIndex: number): boolean {
  if (!atShop(state)) return false;
  const unit = state.shop[shopIndex];
  if (!unit) return false;
  // A full board still accepts a unit that completes a triple, since the merge frees slots.
  if (!canGainUnit(state, unit)) return false;
  const cost = unitPrice(state, unit);
  if (state.gold < cost) return false;
  state.gold -= cost;
  state.shop.splice(shopIndex, 1);
  gainUnit(state, unit);
  return true;
}

/**
 * Put a unit the player gained (bought or drafted) on the board, merge a
 * triple if it completes one, and fire the hero's gain power. The caller has
 * already checked room with canGainUnit.
 */
export function gainUnit(state: GameState, unit: UnitState): void {
  const template = findTemplate(unit.templateId)!;
  state.board.push({ ...unit, keywords: [...unit.keywords] });
  tripleUpgrade(state, unit.templateId);
  applyHeroBuy(state, template);
}

/** True when the board has a free slot, or the unit completes a triple (the merge frees slots). */
export function canGainUnit(state: GameState, unit: UnitState): boolean {
  const completesTriple = !unit.golden && tripleCopies(state, unit.templateId).length >= 2;
  return state.board.length < BOARD_SIZE || completesTriple;
}

function applyHeroBuy(state: GameState, template: ReturnType<typeof findTemplate>): void {
  if (!template) return;
  if (state.heroId === "warrior" && (template.tribe === "humans" || template.tribe === "dwarves")) {
    for (const u of state.board) {
      if (findTemplate(u.templateId)?.tribe === template.tribe) {
        u.attack += 1;
      }
    }
  }
}

function tripleUpgrade(state: GameState, templateId: string): void {
  const merging = tripleCopies(state, templateId).slice(0, 3);
  if (merging.length < 3) return;
  // The golden unit takes the slot of the leftmost merged copy, so positions hold.
  const t = findTemplate(templateId)!;
  const golden = toUnitState(t, `g${state.instanceCounter++}`, true);
  state.board = state.board.flatMap((u) => (u === merging[0] ? [golden] : merging.includes(u) ? [] : [u]));
  onTriple(state, t);
}

export function sell(state: GameState, boardIndex: number): boolean {
  if (!atShop(state)) return false;
  if (boardIndex < 0 || boardIndex >= state.board.length) return false;
  state.board.splice(boardIndex, 1);
  state.gold += SELL_GOLD;
  return true;
}

/** Buy the one relic this shop offers. Once per shop, since the offer clears. */
export function buyRelic(state: GameState): boolean {
  if (!atShop(state) || !state.shopRelic) return false;
  if (state.relicIds.includes(state.shopRelic)) return false;
  if (state.gold < RELIC_PRICE) return false;
  state.gold -= RELIC_PRICE;
  state.relicIds.push(state.shopRelic);
  pushLog(state, `Relic acquired: ${state.shopRelic}`);
  state.shopRelic = null;
  return true;
}

export function reroll(state: GameState, rng: Rng, maxTier: number): boolean {
  if (!atShop(state)) return false;
  if (state.frozen) return false;
  if (state.gold < REROLL_COST) return false;
  state.gold -= REROLL_COST;
  generateShop(state, rng, maxTier);
  return true;
}

export function toggleFreeze(state: GameState): boolean {
  if (!atShop(state)) return false;
  state.frozen = !state.frozen;
  return true;
}
