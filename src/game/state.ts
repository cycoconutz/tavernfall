import type { UnitState } from "../sim/types";
import type { CombatEvent } from "../sim/types";
import type { NodeKind, RunMap } from "./map";
import type { Bundle } from "./draft";

/** Board slots. A unit may exceed this only by completing a triple. */
export const BOARD_SIZE = 7;

export interface Encounter {
  id: string;
  label: string;
  kind: NodeKind;
  /** Map node this encounter belongs to. */
  nodeId: string;
  row: number;
  enemy: UnitState[];
}

export interface GameState {
  heroId: string;
  health: number;
  maxHealth: number;
  gold: number;
  shop: UnitState[];
  board: UnitState[];
  frozen: boolean;
  instanceCounter: number;
  seed: number;
  /** The act map generated at run start. */
  map: RunMap;
  /** The path walked so far, one Encounter per entered node. */
  encounters: Encounter[];
  /** Index of the current entered node; -1 before the first choice. */
  encounterIndex: number;
  relicIds: string[];
  pendingRelics: string[] | null;
  /** Bundles offered after a fight, until one is taken or the draft is skipped. */
  pendingDraft: Bundle[] | null;
  /** The one relic this shop node offers, or null if none (or already bought). */
  shopRelic: string | null;
  log: string[];
  bossBeaten: boolean;
  lastFight: string[];
  lastFightLog: CombatEvent[];
  stats: { wins: number; losses: number };
  /** Result of the fight at the current node; null until fought. Reset on entering a node. */
  nodeResult: "win" | "loss" | "draw" | null;
  status: "playing" | "won" | "lost";
}

export function pushLog(state: GameState, line: string): void {
  state.log.push(line);
  if (state.log.length > 200) state.log.shift();
}
