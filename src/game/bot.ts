import { reduce } from "./reducer";
import type { Action } from "./actions";
import type { GameState, Encounter } from "./state";
import type { Tribe, UnitState } from "../sim/types";
import { findTemplate } from "./units";
import { canFight, currentEncounter, reachableNodes } from "./run";
import type { MapNode } from "./map";
import { SHOP, Tiers } from "./shop";
import { relicUpgradeCost } from "./relics";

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

const BOARD_SIZE = 7;

export interface BotNodeTrace {
  encounterIndex: number;
  /** Map row of the node. */
  row: number;
  label: string;
  kind: Encounter["kind"];
  tierAtEntry: number;
  goldAtEntry: number;
  healthAtEntry: number;
  tierAtExit: number;
  goldAtExit: number;
  healthAtExit: number;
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
  "deep_forge",
  "golden_anvil",
  "triple_crown",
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
  upgradeDone: boolean;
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

function copiesOnBoard(state: GameState, templateId: string): number {
  return state.board.filter((u) => u.templateId === templateId && !u.golden).length;
}

function completesTriple(state: GameState, templateId: string): boolean {
  return copiesOnBoard(state, templateId) >= 2;
}

/** Flat-cost shop, so raw stats are the fair comparison; keywords add a little. */
function statValue(u: UnitState, tribe: Tribe | null, copies: number, triple: boolean): number {
  const template = findTemplate(u.templateId);
  let value = u.attack + u.health;
  for (const k of u.keywords) value += KEYWORD_VALUE[k] ?? 0;
  if (template?.startEffect?.type === "buff_behind") value += 2;
  if (tribe && template?.tribe === tribe) value += 3;
  if (triple) value += 100;
  else value += Math.min(copies, 2) * 2;
  return value;
}

function weakestBoardIndex(state: GameState, tribe: Tribe | null): number {
  let worst = -1;
  let worstScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < state.board.length; i++) {
    const u = state.board[i];
    const copies = copiesOnBoard(state, u.templateId);
    const score = statValue(u, tribe, copies, false);
    if (score < worstScore) {
      worstScore = score;
      worst = i;
    }
  }
  return worst;
}

function buyCost(state: GameState): number {
  return state.freeBuysLeft > 0 ? 0 : SHOP.BUY_COST;
}

function chooseShopAction(state: GameState, ctx: BotContext): Action | null {
  // Upgrade the tavern once the board is developed and gold covers it.
  if (!ctx.upgradeDone && state.tier < 6 && state.board.length >= 4) {
    const cost = relicUpgradeCost(state, Tiers()[state.tier + 1]);
    if (state.gold >= cost) {
      ctx.upgradeDone = true;
      return { type: "UPGRADE" };
    }
  }

  // Buy the best affordable unit; only complete a triple on a full board.
  const cost = buyCost(state);
  let bestIndex = -1;
  let bestScore = Number.NEGATIVE_INFINITY;
  if (state.gold >= cost) {
    for (let i = 0; i < state.shop.length; i++) {
      const unit = state.shop[i];
      const triple = completesTriple(state, unit.templateId);
      if (state.board.length >= BOARD_SIZE && !triple) continue;
      const copies = copiesOnBoard(state, unit.templateId);
      const score = statValue(unit, ctx.tribe, copies, triple);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
  }

  if (bestIndex >= 0) {
    const candidate = state.shop[bestIndex];
    const triple = completesTriple(state, candidate.templateId);
    if (state.board.length < BOARD_SIZE || triple) {
      return { type: "BUY", index: bestIndex };
    }
    // Full board: sell the weakest only for a clearly better offer.
    const weakest = weakestBoardIndex(state, ctx.tribe);
    if (weakest >= 0) {
      const weakestScore = statValue(
        state.board[weakest],
        ctx.tribe,
        copiesOnBoard(state, state.board[weakest].templateId),
        false
      );
      if (bestScore > weakestScore + 2) return { type: "SELL", index: weakest };
    }
  }

  // At most two rerolls per shop, and only with gold to buy afterwards.
  if (!state.frozen && ctx.rerolls < 2 && state.gold >= SHOP.REROLL_COST + SHOP.BUY_COST) {
    ctx.rerolls++;
    return { type: "REROLL" };
  }

  return null;
}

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

function boardPower(state: GameState): number {
  return state.board.reduce((sum, u) => sum + u.attack + u.health, 0);
}

/** "Decent" is deliberately simple: a developed board, not just a hero power. */
function boardIsDecent(state: GameState): boolean {
  return state.board.length >= 3 && boardPower(state) >= 15;
}

/**
 * Node policy, in priority order: treasure always, rest when hurt, elite when
 * healthy with a developed board, otherwise common. Ties go to the lowest col.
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

  if (hpShare >= 0.6 && boardIsDecent(state)) {
    const elite = ofKind("elite");
    if (elite) return { type: "CHOOSE_NODE", nodeId: elite.id };
  }

  const common = ofKind("common");
  if (common) return { type: "CHOOSE_NODE", nodeId: common.id };

  return { type: "CHOOSE_NODE", nodeId: byCol[0].id };
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function forcedAction(state: GameState, enc: Encounter): Action | null {
  // Leave a resolved node first (wins, losses and non-boss draws).
  const nodes = reachableNodes(state);
  if (nodes.length > 0) return chooseNextNode(state, nodes);
  // A boss draw never repeats identically only if the board changes.
  if (enc.kind === "boss" && state.board.length > 0) return { type: "SELL", index: 0 };
  if (canFight(state)) return { type: "FIGHT" };
  if (state.board.length > 0) return { type: "SELL", index: 0 };
  return null;
}

function chooseAction(state: GameState, ctx: BotContext): Action | null {
  if (state.pendingRelics) {
    return { type: "CHOOSE_RELIC", relicId: pickRelic(state.pendingRelics, ctx.tribe ?? dominantTribe(state)) };
  }

  const nodes = reachableNodes(state);
  if (nodes.length > 0) return chooseNextNode(state, nodes);

  const enc = currentEncounter(state);
  if (!enc) return null;

  if (ctx.forced) return forcedAction(state, enc);

  if (state.nodeResult === null) {
    if (enc.kind === "rest" || enc.kind === "treasure") return null;
    if (!ctx.shopDone) {
      const shop = chooseShopAction(state, ctx);
      if (shop) return shop;
      ctx.shopDone = true;
      return chooseAction(state, ctx);
    }
    const order = nextOrderAction(state);
    if (order) return order;
    if (canFight(state)) return { type: "FIGHT" };
    return null;
  }

  if (state.nodeResult === "draw") {
    if (enc.kind !== "boss") return null;
    // A deterministic rematch needs a different board to have a different result.
    if (ctx.needBoardChange) {
      ctx.needBoardChange = false;
      if (state.board.length > 0) {
        return { type: "SELL", index: weakestBoardIndex(state, ctx.tribe) };
      }
    }
    const order = nextOrderAction(state);
    if (order) return order;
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
    tierAtEntry: state.tier,
    goldAtEntry: state.gold,
    healthAtEntry: state.health,
    tierAtExit: state.tier,
    goldAtExit: state.gold,
    healthAtExit: state.health,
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
    upgradeDone: false,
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

  while (state.status === "playing" && actions < MAX_ACTIONS_PER_RUN) {
    if (state.encounterIndex !== ctx.nodeIndex) {
      ctx.nodeIndex = state.encounterIndex;
      ctx.shopDone = false;
      ctx.upgradeDone = false;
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

    const healthBefore = state.health;
    const purchasesBefore = state.purchaseCount;
    const buyTemplate = action.type === "BUY" ? state.shop[action.index]?.templateId : undefined;

    const next = reduce(state, action) as GameState | null;
    if (!next || next === state) break;
    state = next;
    actions++;
    onStep?.(state);

    if (nodeTrace && state.encounterIndex === nodeTrace.encounterIndex) {
      nodeTrace.tierAtExit = state.tier;
      nodeTrace.goldAtExit = state.gold;
      nodeTrace.healthAtExit = state.health;
      nodeTrace.boardAtExit = state.board.map((u) => u.templateId);
    }

    if (action.type === "FIGHT" && nodeTrace) {
      nodeTrace.fights++;
      nodeTrace.damageTaken += Math.max(0, healthBefore - state.health);
      if (state.nodeResult) nodeTrace.fightResult = state.nodeResult;
      if (state.nodeResult === "draw") ctx.needBoardChange = true;
    }

    if (action.type === "BUY" && buyTemplate && state.purchaseCount > purchasesBefore) {
      bought[buyTemplate] = (bought[buyTemplate] ?? 0) + 1;
      if (policy === "tribal" && ctx.tribe === null) {
        const template = findTemplate(buyTemplate);
        if (template) ctx.tribe = template.tribe;
      }
    }

    if (action.type === "CHOOSE_RELIC") relicPicks.push(action.relicId);

    for (const unit of state.board) if (unit.golden) goldenSeen.add(unit.instanceId);
  }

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
    triples: goldenSeen.size
  };
}
