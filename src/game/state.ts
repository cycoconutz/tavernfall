import type { UnitState } from "../sim/types";
import type { CombatEvent } from "../sim/types";
import type { NodeKind, RunMap } from "./map";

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
  tier: number;
  shop: UnitState[];
  board: UnitState[];
  frozen: boolean;
  purchaseCount: number; // for ranger free every 3
  freeBuysLeft: number;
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
