import { Rng } from "../sim/rng";
import { UNIT_TEMPLATES, BOSS_TEMPLATES, toUnitState } from "./units";
import type { GameState, Encounter } from "./state";
import type { MapNode, NodeKind } from "./map";
import { generateMap, findNode, nodesInRow } from "./map";
import { pushLog } from "./state";
import { generateShop } from "./shop";
import { combat, cloneBoard } from "../sim/combat";
import { boardForCombat, applyMagePostWin, combatFlagsForRelics } from "./modifiers";
import type { Tribe, UnitState } from "../sim/types";
import relicsJson from "../../data/relics.json";

const TRIBES: Tribe[] = ["plants", "zombies", "fairies", "humans", "dwarves"];

const TRIBE_TEXT: Record<Tribe, { adj: string; noun: string }> = {
  plants: { adj: "Verdant", noun: "Grove" },
  zombies: { adj: "Shambling", noun: "Crypt" },
  fairies: { adj: "Fairy", noun: "Court" },
  humans: { adj: "Human", noun: "Outpost" },
  dwarves: { adj: "Dwarven", noun: "Outpost" }
};

const FIGHT_KINDS = new Set<NodeKind>(["common", "elite", "boss"]);

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * The node's own Rng with its theme tribe already drawn. The label and the
 * enemy board both come from here so they can never disagree.
 */
function nodeRng(seed: number, row: number, col: number): { rng: Rng; theme: Tribe } {
  const rng = new Rng(seed + row * 1009 + col * 31);
  return { rng, theme: rng.pick(TRIBES) };
}

function themeForNode(seed: number, row: number, col: number): Tribe {
  return nodeRng(seed, row, col).theme;
}

/**
 * Units fighting alongside the boss. Interim values: the player economy only
 * reaches about tier 2 to 3 by the boss until Phase 2 reworks it, so retune
 * this with `npm run simulate` after that.
 */
export const REST_HEAL = 8;
/** Log prefixes the map screen reads to explain a node that had no fight. */
export const REST_LOG = "Rested";
export const TREASURE_EMPTY_LOG = "The cache is empty";

const BOSS_ESCORT = { count: 4, minTier: 2, maxTier: 4 };

/**
 * Enemy board for a map node, scaled by row and kind and built from the node's
 * own seed. Pure and exported so balance tooling can ask "what does row 7 look
 * like" without walking a run.
 */
export function enemyBoard(seed: number, row: number, col: number, kind: NodeKind): UnitState[] {
  if (!FIGHT_KINDS.has(kind)) return [];
  const { rng, theme } = nodeRng(seed, row, col);
  const commonCount = Math.min(6, 2 + Math.floor(row / 2));
  const commonMaxTier = clamp(1 + Math.floor((row * 5) / 7), 1, 6);

  if (kind === "boss") {
    const boss = BOSS_TEMPLATES.find((t) => t.id === "marrowmaw")!;
    const pool = UNIT_TEMPLATES.filter((t) => t.tier >= BOSS_ESCORT.minTier && t.tier <= BOSS_ESCORT.maxTier);
    const themePool = pool.filter((t) => t.tribe === theme);
    const out: UnitState[] = [toUnitState(boss, "e0")];
    for (let i = 0; i < BOSS_ESCORT.count; i++) {
      const fromTheme = themePool.length > 0 && i % 3 !== 2;
      out.push(toUnitState(rng.pick(fromTheme ? themePool : pool), `e${i + 1}`));
    }
    return out;
  }

  // Elite: one more unit than a common fight, one tier higher, and its first
  // unit is golden.
  const count = kind === "elite" ? Math.min(7, commonCount + 1) : commonCount;
  const maxTier = kind === "elite" ? clamp(commonMaxTier + 1, 1, 6) : commonMaxTier;
  const pool = UNIT_TEMPLATES.filter((t) => t.tier <= maxTier);
  const themePool = pool.filter((t) => t.tribe === theme);
  const out: UnitState[] = [];
  for (let i = 0; i < count; i++) {
    // About two thirds of the board comes from the node's theme tribe.
    const fromTheme = themePool.length > 0 && i % 3 !== 2;
    const template = rng.pick(fromTheme ? themePool : pool);
    out.push(toUnitState(template, `e${i}`, kind === "elite" && i === 0));
  }
  return out;
}

function nodeLabel(node: MapNode, theme: Tribe): string {
  if (node.kind === "boss") return "Marrowmaw";
  if (node.kind === "rest") return "Campfire";
  if (node.kind === "treasure") return "Treasure Cache";
  const text = TRIBE_TEXT[theme];
  return node.kind === "elite" ? `Elite ${text.adj} ${text.noun}` : `${text.adj} ${text.noun}`;
}

function buildEncounter(state: GameState, node: MapNode): Encounter {
  const theme = themeForNode(state.seed, node.row, node.col);
  return {
    id: `enc_${node.id}`,
    label: nodeLabel(node, theme),
    kind: node.kind,
    nodeId: node.id,
    row: node.row,
    enemy: enemyBoard(state.seed, node.row, node.col, node.kind)
  };
}

export function startRun(heroId: string, seed: number): GameState {
  const state: GameState = {
    heroId,
    health: 30,
    maxHealth: 30,
    gold: 10,
    tier: 1,
    shop: [],
    board: [],
    frozen: false,
    purchaseCount: 0,
    freeBuysLeft: 0,
    instanceCounter: 0,
    seed,
    map: generateMap(seed),
    encounters: [],
    encounterIndex: -1,
    relicIds: [],
    bossBeaten: false,
    pendingRelics: null,
    log: [],
    lastFight: [],
    lastFightLog: [],
    stats: { wins: 0, losses: 0 },
    nodeResult: null,
    status: "playing"
  };
  state.log.push(`Run started as ${heroId} (seed ${seed})`);

  generateShop(state, new Rng(seed + 13));
  return state;
}

export function currentEncounter(state: GameState): Encounter | undefined {
  return state.encounters[state.encounterIndex];
}

/** A node can be fought once, or again after a draw (a rematch). */
export function canFight(state: GameState): boolean {
  const enc = currentEncounter(state);
  if (state.status !== "playing" || !enc || !FIGHT_KINDS.has(enc.kind)) return false;
  return state.nodeResult === null || state.nodeResult === "draw";
}

/** Rest and treasure nodes resolve on entry; fights need a result, and a boss draw needs a rematch. */
export function canAdvance(state: GameState): boolean {
  const enc = currentEncounter(state);
  if (state.status !== "playing" || !enc || state.pendingRelics) return false;
  if (enc.kind === "rest" || enc.kind === "treasure") return true;
  if (state.nodeResult === "draw") return enc.kind !== "boss";
  return state.nodeResult !== null;
}

/** Nodes the player may enter next. Empty until the current node is resolved. */
export function reachableNodes(state: GameState): MapNode[] {
  if (state.status !== "playing") return [];
  if (state.encounterIndex === -1) return nodesInRow(state.map, 0);
  if (!canAdvance(state)) return [];
  const enc = currentEncounter(state);
  if (!enc) return [];
  const node = findNode(state.map, enc.nodeId);
  if (!node) return [];
  return node.next.map((id) => findNode(state.map, id)).filter((n): n is MapNode => n !== undefined);
}

/** Enter a reachable node: build its enemy now, refresh the shop and reset the result. */
export function chooseNode(state: GameState, nodeId: string): boolean {
  const node = reachableNodes(state).find((n) => n.id === nodeId);
  if (!node) return false;

  const enc = buildEncounter(state, node);
  state.encounters.push(enc);
  state.encounterIndex = state.encounters.length - 1;
  state.nodeResult = null;
  pushLog(state, `Entered ${enc.label} (${node.kind})`);

  if (node.kind === "treasure") {
    const offered = offerRelics(state);
    state.pendingRelics = offered.length > 0 ? offered : null;
    if (offered.length === 0) pushLog(state, `${TREASURE_EMPTY_LOG}: you already hold every relic`);
  } else {
    state.pendingRelics = null;
  }

  if (node.kind === "rest") {
    const before = state.health;
    state.health = Math.min(state.maxHealth, state.health + REST_HEAL);
    pushLog(state, `${REST_LOG}: healed ${state.health - before}`);
  }

  // Only fight nodes show the tavern. Rolling a shop elsewhere would spend a
  // freeze on a shop the player never sees.
  if (FIGHT_KINDS.has(node.kind)) generateShop(state, new Rng(state.seed + state.encounterIndex * 17));
  return true;
}

export function resolveCurrentFight(state: GameState): { won: boolean; damageTaken: number; survivors: number } {
  const enc = currentEncounter(state);
  if (!enc || !FIGHT_KINDS.has(enc.kind)) return { won: true, damageTaken: 0, survivors: 0 };
  const rng = new Rng(state.seed + state.encounterIndex * 101);
  const playerBoard = boardForCombat(state);
  const result = combat({ player: playerBoard, enemy: cloneBoard(enc.enemy), seed: Math.floor(rng.next() * 1e9), ...combatFlagsForRelics(state.relicIds) });
  const won = result.winner === "player";
  const outcome = won ? "win" : result.winner === "draw" ? "draw" : "loss";
  pushLog(state, `${enc.label}: ${outcome} in ${result.rounds} attacks`);
  state.lastFight = result.events.slice(-70);
  state.lastFightLog = result.log;

  state.nodeResult = outcome;

  // Draws do nothing for now: no damage, no rewards, no stats. Revisit in balancing.
  if (result.winner === "draw") return { won: false, damageTaken: 0, survivors: result.enemySurvivors.length };

  if (won) {
    state.stats.wins++;
    state.gold += enc.kind === "elite" ? 5 : enc.kind === "boss" ? 8 : 4;
    applyMagePostWin(state);
    if (enc.kind === "elite") {
      const offered = offerRelics(state);
      state.pendingRelics = offered.length > 0 ? offered : null;
    }
    if (enc.kind === "boss") {
      state.bossBeaten = true;
      state.status = "won";
    }
    return { won, damageTaken: 0, survivors: 0 };
  }

  state.stats.losses++;
  const damage = Math.min(10, result.enemySurvivors.reduce((s, u) => s + u.attack, 0) || 3);
  state.health = Math.max(0, state.health - damage);
  pushLog(state, `Took ${damage} damage (${result.enemySurvivors.length} enemies survived)`);
  // A boss loss ends the run even if the player has health left.
  if (enc.kind === "boss") state.status = "lost";
  else if (state.health <= 0) state.status = "lost";
  return { won, damageTaken: damage, survivors: result.enemySurvivors.length };
}

const ALL_RELICS: string[] = (relicsJson as { id: string }[]).map((r) => r.id);

export function offerRelics(state: GameState, count = 3): string[] {
  const rng = new Rng(state.seed + state.encounterIndex * 331 + state.relicIds.length * 17);
  const pool = ALL_RELICS.filter((r) => !state.relicIds.includes(r));
  return rng.shuffle(pool).slice(0, count);
}

export function chooseRelic(state: GameState, relicId: string): boolean {
  if (!state.pendingRelics || !state.pendingRelics.includes(relicId)) return false;
  state.relicIds.push(relicId);
  state.pendingRelics = null;
  pushLog(state, `Relic acquired: ${relicId}`);
  return true;
}
