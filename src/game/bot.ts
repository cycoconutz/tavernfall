import { reduce } from "./reducer";
import type { Action } from "./actions";
import type { GameState, Encounter } from "./state";
import { BOARD_SIZE } from "./state";
import type { Tribe, UnitState } from "../sim/types";
import { findTemplate } from "./units";
import { canFight, currentEncounter, reachableNodes } from "./run";
import type { MapNode } from "./map";
import { SHOP, unitPrice } from "./shop";
import { RELIC_PRICE } from "./relics";
import type { Bundle } from "./draft";
import { takeBundle } from "./draft";

/**
 * Headless run policy. A bot only ever mutates the game through
 * `reduce(state, action)`, so it follows exactly the same code path as the UI.
 *
 * - "tribal": commits to the tribe of its first purchase and prefers that tribe.
 * - "greedy": ignores tribes and buys the best raw stats.
 *
 * Every decision is a pure function of the current state plus a small context
 * that tracks the current node (shop done, rerolls used). Given the same hero,
 * seed and policy the run is fully deterministic.
 */
export const POLICIES = ["tribal", "greedy"] as const;
export type Policy = (typeof POLICIES)[number];

/** Hard safety caps. A normal run needs far fewer; they only break loops. */
export const MAX_ACTIONS_PER_NODE = 120;
export const MAX_ACTIONS_PER_RUN = 1500;

export interface BotNodeTrace {
  encounterIndex: number;
  /** Map row of the node. */
  row: number;
  label: string;
  kind: Encounter["kind"];
  goldAtEntry: number;
  healthAtEntry: number;
  goldAtExit: number;
  healthAtExit: number;
  /** Average tier of the board units at entry and exit. */
  avgTierAtEntry: number;
  avgTierAtExit: number;
  /** Sum of attack + health of the board at entry and exit. */
  boardStrengthAtEntry: number;
  boardStrengthAtExit: number;
  /** Gold spent inside this node (shop purchases, rerolls, relic). */
  goldSpent: number;
  fightResult: "win" | "loss" | "draw" | null;
  damageTaken: number;
  fights: number;
  boardAtEntry: string[];
  boardAtExit: string[];
}

export interface BotRun {
  heroId: string;
  seed: number;
  policy: Policy;
  state: GameState;
  actions: number;
  /** True when a node hit MAX_ACTIONS_PER_NODE and the bot fell back to forcing progress. */
  forced: boolean;
  /** Tribe committed to by the tribal policy; null if it never bought a unit. */
  tribe: Tribe | null;
  trace: BotNodeTrace[];
  /** Successful purchases by template id. */
  bought: Record<string, number>;
  relicPicks: string[];
  /** Completed triples, counted from newly created golden instance ids. */
  triples: number;
  shopsVisited: number;
  draftsTaken: number;
  draftsSkipped: number;
  /** Total gold spent at shop nodes (purchases, rerolls, relic). */
  goldSpentAtShops: number;
  /** Sum of attack + health on the board when the boss row was entered; null if unreached. */
  bossBoardStrength: number | null;
}

const TRIBE_RELIC: Record<Tribe, string | null> = {
  plants: "rootbound_oath",
  zombies: "grave_venom",
  fairies: "glimmer_surge",
  humans: null,
  dwarves: "forgeheart"
};

// Fixed relic preference. A relic for the run's tribe is promoted to the front.
const RELIC_PRIORITY = [
  "war_drum",
  "phoenix_ash",
  "grand_bazaar",
  "crystal_lens",
  "void_relic",
  "barkeeps_tip",
  "triple_crown",
  "hagglers_charm",
  "bounty_ledger",
  "grave_venom",
  "forgeheart",
  "glimmer_surge",
  "rootbound_oath"
];

const KEYWORD_VALUE: Record<string, number> = {
  poison: 4,
  divineShield: 2,
  reborn: 2,
  taunt: 1
};

const TRIBE_ORDER: Tribe[] = ["plants", "zombies", "fairies", "humans", "dwarves"];

interface BotContext {
  policy: Policy;
  tribe: Tribe | null;
  nodeIndex: number;
  shopDone: boolean;
  rerolls: number;
  nodeActions: number;
  forced: boolean;
  /** A boss draw must change the board before the deterministic rematch. */
  needBoardChange: boolean;
}

/** Most common tribe on the current board (deterministic tie order). */
export function dominantTribe(state: GameState): Tribe | null {
  const counts = new Map<Tribe, number>();
  for (const u of state.board) {
    const t = findTemplate(u.templateId);
    if (t) counts.set(t.tribe, (counts.get(t.tribe) ?? 0) + 1);
  }
  let best: Tribe | null = null;
  let bestCount = 0;
  for (const tribe of TRIBE_ORDER) {
    const n = counts.get(tribe) ?? 0;
    if (n > bestCount) {
      best = tribe;
      bestCount = n;
    }
  }
  return best;
}

function pickRelic(offered: string[], tribe: Tribe | null): string {
  const preferred = tribe ? TRIBE_RELIC[tribe] : null;
  let best = offered[0];
  let bestRank = Number.POSITIVE_INFINITY;
  for (const id of offered) {
    let rank = RELIC_PRIORITY.indexOf(id);
    if (rank < 0) rank = RELIC_PRIORITY.length + 1;
    if (preferred && id === preferred) rank = -1;
    if (rank < bestRank) {
      bestRank = rank;
      best = id;
    }
  }
  return best;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Board measurement
// ---------------------------------------------------------------------------

function boardPower(board: UnitState[]): number {
  return board.reduce((sum, u) => sum + u.attack + u.health, 0);
}

function boardAvgTier(board: UnitState[]): number {
  if (board.length === 0) return 0;
  const total = board.reduce((sum, u) => sum + (findTemplate(u.templateId)?.tier ?? 1), 0);
  return total / board.length;
}

/** Non-golden copies per template, the only copies that can merge into a triple. */
function tripleCounts(board: UnitState[], skip?: Set<number>): Map<string, number> {
  const counts = new Map<string, number>();
  board.forEach((u, index) => {
    if (skip?.has(index) || u.golden) return;
    counts.set(u.templateId, (counts.get(u.templateId) ?? 0) + 1);
  });
  return counts;
}

function copiesOnBoard(state: GameState, templateId: string): number {
  return tripleCounts(state.board).get(templateId) ?? 0;
}

/** Value of gaining one unit, given the non-golden copies already held. */
function unitValue(
  unit: UnitState,
  policy: Policy,
  tribe: Tribe | null,
  counts: Map<string, number>
): number {
  let value = unit.attack + unit.health;
  for (const k of unit.keywords) value += KEYWORD_VALUE[k] ?? 0;
  const template = findTemplate(unit.templateId);
  if (template?.startEffect?.type === "buff_behind") value += 2;
  if (unit.golden) value += 12;
  if (policy === "tribal" && tribe && template?.tribe === tribe) value += 4;
  const copies = counts.get(unit.templateId) ?? 0;
  if (copies >= 2) value += 100;
  else value += copies * 3;
  return value;
}

/** Value of one unit already on the board, counting its own copies (pairs are sticky). */
function boardUnitValue(state: GameState, index: number, policy: Policy, tribe: Tribe | null): number {
  const counts = tripleCounts(state.board);
  return unitValue(state.board[index], policy, tribe, counts);
}

/** Weakest board indices, weakest first, ties by index. */
function weakestBoardIndices(state: GameState, policy: Policy, tribe: Tribe | null, count: number): number[] {
  return state.board
    .map((_, index) => ({ index, value: boardUnitValue(state, index, policy, tribe) }))
    .sort((a, b) => a.value - b.value || a.index - b.index)
    .slice(0, count)
    .map((x) => x.index);
}

function weakestBoardIndex(state: GameState, policy: Policy, tribe: Tribe | null): number {
  const [index] = weakestBoardIndices(state, policy, tribe, 1);
  return index ?? -1;
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

/**
 * Can bundle `index` be taken after removing `replace`? Asks the real
 * takeBundle on a copy, so the bot never predicts differently from the rules
 * (triple merges, Triple Crown adding a unit mid-bundle, and so on).
 */
function fits(state: GameState, index: number, replace: number[]): boolean {
  return takeBundle(structuredClone(state), index, replace);
}

/** Value of a bundle gained after removing `replace`. */
function bundleValue(
  state: GameState,
  bundle: Bundle,
  replace: number[],
  policy: Policy,
  tribe: Tribe | null
): number {
  const removed = new Set(replace);
  const counts = tripleCounts(state.board, removed);
  let value = 0;
  for (const unit of bundle.units) {
    value += unitValue(unit, policy, tribe, counts);
    if (!unit.golden) {
      const next = (counts.get(unit.templateId) ?? 0) + 1;
      if (next >= 3) counts.set(unit.templateId, 0);
      else counts.set(unit.templateId, next);
    }
  }
  return value;
}

/**
 * Take the best bundle that fits, or skip. On an overflowing board a bundle is
 * only taken when its units are worth more than the weakest units it displaces;
 * when every bundle is worse, skipping is worth its gold.
 */
function chooseDraftAction(state: GameState, ctx: BotContext): Action {
  const draft = state.pendingDraft;
  if (!draft) return { type: "SKIP_DRAFT" };
  const tribe = ctx.tribe ?? dominantTribe(state);

  let bestIndex = -1;
  let bestReplace: number[] = [];
  let bestGain = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < draft.length; i++) {
    let replace: number[] | null = null;
    for (let r = 0; r <= state.board.length; r++) {
      const candidate = weakestBoardIndices(state, ctx.policy, tribe, r);
      if (fits(state, i, candidate)) {
        replace = candidate;
        break;
      }
    }
    if (!replace) continue;

    const gained = bundleValue(state, draft[i], replace, ctx.policy, tribe);
    const lost = replace.reduce(
      (sum, index) => sum + boardUnitValue(state, index, ctx.policy, tribe),
      0
    );
    // Overflowing board: only swap in a bundle that makes the board stronger.
    if (replace.length > 0 && gained <= lost) continue;

    const gain = gained - lost;
    if (gain > bestGain) {
      bestGain = gain;
      bestIndex = i;
      bestReplace = replace;
    }
  }

  if (bestIndex < 0) return { type: "SKIP_DRAFT" };
  return { type: "TAKE_BUNDLE", index: bestIndex, replace: bestReplace };
}

// ---------------------------------------------------------------------------
// Shop nodes
// ---------------------------------------------------------------------------

/** Shop offers cost tier + 1 gold, after relic discounts. */
function shopUnitScore(state: GameState, unit: UnitState, ctx: BotContext): number {
  const tribe = ctx.tribe ?? dominantTribe(state);
  return unitValue(unit, ctx.policy, tribe, tripleCounts(state.board));
}

function chooseShopAction(state: GameState, ctx: BotContext): Action | null {
  const affordable = state.shop
    .map((unit, index) => ({ unit, index, price: unitPrice(state, unit) }))
    .filter((entry) => entry.price <= state.gold);

  // 1. Buy the best affordable unit that fits without selling.
  let buyIndex = -1;
  let buyScore = Number.NEGATIVE_INFINITY;
  for (const entry of affordable) {
    const completes = !entry.unit.golden && copiesOnBoard(state, entry.unit.templateId) >= 2;
    if (state.board.length >= BOARD_SIZE && !completes) continue;
    const score = shopUnitScore(state, entry.unit, ctx);
    if (score > buyScore) {
      buyScore = score;
      buyIndex = entry.index;
    }
  }
  if (buyIndex >= 0) return { type: "BUY", index: buyIndex };

  // 2. Full board: sell the weakest for a clearly better affordable offer.
  if (state.board.length >= BOARD_SIZE) {
    const weakest = weakestBoardIndex(state, ctx.policy, ctx.tribe ?? dominantTribe(state));
    if (weakest >= 0) {
      const weakestScore = boardUnitValue(
        state,
        weakest,
        ctx.policy,
        ctx.tribe ?? dominantTribe(state)
      );
      let replaceIndex = -1;
      let replaceScore = Number.NEGATIVE_INFINITY;
      for (const entry of affordable) {
        // Selling adds 1 gold, so the offer may become affordable.
        if (state.gold + SHOP.SELL_GOLD < entry.price) continue;
        const score = shopUnitScore(state, entry.unit, ctx);
        if (score > replaceScore) {
          replaceScore = score;
          replaceIndex = entry.index;
        }
      }
      if (replaceIndex >= 0 && replaceScore > weakestScore + 3) {
        return { type: "SELL", index: weakest };
      }
    }
  }

  // 3. Buy the shop's relic once unit shopping is done and gold allows.
  if (state.shopRelic && state.gold >= RELIC_PRICE) {
    return { type: "BUY_RELIC" };
  }

  // 4. At most two rerolls per shop, and only with gold to buy afterwards.
  if (!state.frozen && ctx.rerolls < 2 && state.gold >= SHOP.REROLL_COST + 2) {
    ctx.rerolls++;
    return { type: "REROLL" };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Board order and path choice
// ---------------------------------------------------------------------------

/** Taunts first, then buff_behind bearers, then everything else (stable order). */
function boardGroup(u: UnitState): number {
  if (u.keywords.includes("taunt")) return 0;
  if (findTemplate(u.templateId)?.startEffect?.type === "buff_behind") return 1;
  return 2;
}

function nextOrderAction(state: GameState): Action | null {
  const desired = state.board
    .map((unit, index) => ({ unit, index }))
    .sort((a, b) => boardGroup(a.unit) - boardGroup(b.unit) || a.index - b.index)
    .map(({ unit }) => unit.instanceId);

  for (let i = 0; i < desired.length; i++) {
    if (state.board[i].instanceId === desired[i]) continue;
    const j = state.board.findIndex((unit, index) => index > i && unit.instanceId === desired[i]);
    if (j > i) return { type: "MOVE_BOARD", from: j, to: i };
  }
  return null;
}

/** A boss draw needs a fresh board order before the deterministic rematch. */
function rotateBoard(state: GameState): Action | null {
  if (state.board.length < 2) return null;
  return { type: "MOVE_BOARD", from: 0, to: state.board.length - 1 };
}

/** "Decent" is deliberately simple: a developed board, not just a hero power. */
function boardIsDecent(state: GameState): boolean {
  return state.board.length >= 3 && boardPower(state.board) >= 15;
}

/**
 * Node policy, in priority order: treasure always, rest when hurt, shop with
 * gold to spend, elite when healthy with a developed board, otherwise common.
 * Ties go to the lowest col.
 */
function chooseNextNode(state: GameState, nodes: MapNode[]): Action {
  const byCol = [...nodes].sort((a, b) => a.col - b.col || compare(a.id, b.id));
  const ofKind = (kind: MapNode["kind"]) => byCol.find((n) => n.kind === kind);

  const treasure = ofKind("treasure");
  if (treasure) return { type: "CHOOSE_NODE", nodeId: treasure.id };

  const hpShare = state.maxHealth > 0 ? state.health / state.maxHealth : 0;
  if (hpShare < 0.5) {
    const rest = ofKind("rest");
    if (rest) return { type: "CHOOSE_NODE", nodeId: rest.id };
  }

  if (state.gold >= 6) {
    const shop = ofKind("shop");
    if (shop) return { type: "CHOOSE_NODE", nodeId: shop.id };
  }

  if (hpShare >= 0.6 && boardIsDecent(state)) {
    const elite = ofKind("elite");
    if (elite) return { type: "CHOOSE_NODE", nodeId: elite.id };
  }

  const common = ofKind("common");
  if (common) return { type: "CHOOSE_NODE", nodeId: common.id };

  return { type: "CHOOSE_NODE", nodeId: byCol[0].id };
}

// ---------------------------------------------------------------------------
// Action selection
// ---------------------------------------------------------------------------

function forcedAction(state: GameState): Action | null {
  if (state.pendingRelics) {
    return { type: "CHOOSE_RELIC", relicId: pickRelic(state.pendingRelics, dominantTribe(state)) };
  }
  if (state.pendingDraft) return { type: "SKIP_DRAFT" };

  const nodes = reachableNodes(state);
  if (nodes.length > 0) return chooseNextNode(state, nodes);

  const enc = currentEncounter(state);
  if (!enc) return null;

  // A boss draw never repeats identically only if the board order changes.
  if (state.nodeResult === "draw" && enc.kind === "boss") {
    const rotation = rotateBoard(state);
    if (rotation) return rotation;
  }

  if (canFight(state)) return { type: "FIGHT" };
  return null;
}

function chooseAction(state: GameState, ctx: BotContext): Action | null {
  if (ctx.forced) return forcedAction(state);

  if (state.pendingRelics) {
    return { type: "CHOOSE_RELIC", relicId: pickRelic(state.pendingRelics, ctx.tribe ?? dominantTribe(state)) };
  }
  if (state.pendingDraft) return chooseDraftAction(state, ctx);

  const enc = currentEncounter(state);

  // The tavern exists only at shop nodes and is optional: shop first, then walk on.
  if (enc && enc.kind === "shop" && !ctx.shopDone) {
    const shop = chooseShopAction(state, ctx);
    if (shop) return shop;
    ctx.shopDone = true;
  }

  const nodes = reachableNodes(state);
  if (nodes.length > 0) return chooseNextNode(state, nodes);

  if (!enc) return null;

  if (state.nodeResult === null) {
    if (enc.kind === "shop" || enc.kind === "rest" || enc.kind === "treasure") return null;
    const order = nextOrderAction(state);
    if (order) return order;
    if (canFight(state)) return { type: "FIGHT" };
    return null;
  }

  if (state.nodeResult === "draw") {
    if (enc.kind !== "boss") return null;
    if (ctx.needBoardChange) {
      ctx.needBoardChange = false;
      const rotation = rotateBoard(state);
      if (rotation) return rotation;
    }
    if (canFight(state)) return { type: "FIGHT" };
    return null;
  }

  return null;
}

function ensureTrace(trace: BotNodeTrace[], state: GameState, enc: Encounter): BotNodeTrace {
  const last = trace[trace.length - 1];
  if (last && last.encounterIndex === state.encounterIndex) return last;
  const entry: BotNodeTrace = {
    encounterIndex: state.encounterIndex,
    row: enc.row,
    label: enc.label,
    kind: enc.kind,
    goldAtEntry: state.gold,
    healthAtEntry: state.health,
    goldAtExit: state.gold,
    healthAtExit: state.health,
    avgTierAtEntry: boardAvgTier(state.board),
    avgTierAtExit: boardAvgTier(state.board),
    boardStrengthAtEntry: boardPower(state.board),
    boardStrengthAtExit: boardPower(state.board),
    goldSpent: 0,
    fightResult: null,
    damageTaken: 0,
    fights: 0,
    boardAtEntry: state.board.map((u) => u.templateId),
    boardAtExit: state.board.map((u) => u.templateId)
  };
  trace.push(entry);
  return entry;
}

export function playRun(
  heroId: string,
  seed: number,
  policy: Policy,
  onStep?: (state: GameState) => void
): BotRun {
  let state = reduce(null, { type: "START", heroId, seed }) as GameState;
  onStep?.(state);

  const ctx: BotContext = {
    policy,
    tribe: null,
    nodeIndex: -1,
    shopDone: false,
    rerolls: 0,
    nodeActions: 0,
    forced: false,
    needBoardChange: false
  };

  const trace: BotNodeTrace[] = [];
  const bought: Record<string, number> = {};
  const relicPicks: string[] = [];
  const goldenSeen = new Set<string>();
  let actions = 0;
  let everForced = false;
  let draftsTaken = 0;
  let draftsSkipped = 0;

  while (state.status === "playing" && actions < MAX_ACTIONS_PER_RUN) {
    if (state.encounterIndex !== ctx.nodeIndex) {
      ctx.nodeIndex = state.encounterIndex;
      ctx.shopDone = false;
      ctx.rerolls = 0;
      ctx.nodeActions = 0;
      ctx.forced = false;
      ctx.needBoardChange = false;
    }

    const enc = currentEncounter(state);
    const nodeTrace = enc ? ensureTrace(trace, state, enc) : null;

    for (const unit of state.board) if (unit.golden) goldenSeen.add(unit.instanceId);

    ctx.nodeActions++;
    if (ctx.nodeActions > MAX_ACTIONS_PER_NODE) {
      ctx.forced = true;
      everForced = true;
    }

    const action = chooseAction(state, ctx);
    if (!action) break;

    const goldBefore = state.gold;
    const healthBefore = state.health;
    const shopBefore = state.shop.length;
    const buyTemplate = action.type === "BUY" ? state.shop[action.index]?.templateId : undefined;

    const next = reduce(state, action) as GameState | null;
    if (!next || next === state) {
      break;
    }
    state = next;
    actions++;
    onStep?.(state);

    if (nodeTrace && state.encounterIndex === nodeTrace.encounterIndex) {
      nodeTrace.goldAtExit = state.gold;
      nodeTrace.healthAtExit = state.health;
      nodeTrace.avgTierAtExit = boardAvgTier(state.board);
      nodeTrace.boardStrengthAtExit = boardPower(state.board);
      nodeTrace.boardAtExit = state.board.map((u) => u.templateId);
      if (action.type === "BUY" || action.type === "REROLL" || action.type === "BUY_RELIC") {
        nodeTrace.goldSpent += Math.max(0, goldBefore - state.gold);
      }
    }

    if (action.type === "FIGHT" && nodeTrace) {
      nodeTrace.fights++;
      nodeTrace.damageTaken += Math.max(0, healthBefore - state.health);
      nodeTrace.fightResult = state.nodeResult ?? nodeTrace.fightResult;
      if (state.nodeResult === "draw") ctx.needBoardChange = true;
    }

    if (action.type === "BUY" && buyTemplate && state.shop.length < shopBefore) {
      bought[buyTemplate] = (bought[buyTemplate] ?? 0) + 1;
      if (policy === "tribal" && ctx.tribe === null) {
        const template = findTemplate(buyTemplate);
        if (template) ctx.tribe = template.tribe;
      }
    }

    if (action.type === "TAKE_BUNDLE" && state.pendingDraft === null) {
      draftsTaken++;
      if (policy === "tribal" && ctx.tribe === null) ctx.tribe = dominantTribe(state);
    }
    if (action.type === "SKIP_DRAFT") draftsSkipped++;

    if (action.type === "CHOOSE_RELIC") relicPicks.push(action.relicId);

    for (const unit of state.board) if (unit.golden) goldenSeen.add(unit.instanceId);
  }

  const shopsVisited = trace.filter((node) => node.kind === "shop").length;
  const goldSpentAtShops = trace.reduce((sum, node) => sum + node.goldSpent, 0);
  const bossTrace = trace.find((node) => node.kind === "boss");

  return {
    heroId,
    seed,
    policy,
    state,
    actions,
    forced: everForced,
    tribe: ctx.tribe,
    trace,
    bought,
    relicPicks,
    triples: goldenSeen.size,
    shopsVisited,
    draftsTaken,
    draftsSkipped,
    goldSpentAtShops,
    bossBoardStrength: bossTrace ? bossTrace.boardStrengthAtEntry : null
  };
}
