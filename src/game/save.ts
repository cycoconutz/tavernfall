import { z } from "zod";
import type { GameState } from "./state";
import { UNIT_TEMPLATES, BOSS_TEMPLATES } from "./units";
import relicsJson from "../../data/relics.json";

// Phase 0 step 3: versioned saves.
//
// A save is an envelope `{ version, state }`. Legacy saves written before the
// envelope existed (a bare GameState at the run key) are read as the current
// version, since that is where the key already pointed when versioning landed.

export const CURRENT_SAVE_VERSION = 4;

// --- schemas -------------------------------------------------------------

const keywordSchema = z.enum(["taunt", "divineShield", "poison", "reborn"]);
const deathrattleSchema = z.enum(["summon", "damage_adjacent", "buff_ally"]);
const sideSchema = z.enum(["player", "enemy"]);

export const unitStateSchema = z.object({
  instanceId: z.string(),
  templateId: z.string(),
  attack: z.number(),
  health: z.number(),
  keywords: z.array(keywordSchema),
  golden: z.boolean(),
  deathrattle: deathrattleSchema.optional()
});

export const combatEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("attack"),
    seq: z.number(),
    attackerSide: sideSchema,
    attackerSlot: z.number(),
    defenderSide: sideSchema,
    defenderSlot: z.number(),
    damage: z.number()
  }),
  z.object({
    kind: z.literal("shieldBreak"),
    seq: z.number(),
    defenderSide: sideSchema,
    defenderSlot: z.number()
  }),
  z.object({
    kind: z.literal("poison"),
    seq: z.number(),
    attackerSide: sideSchema,
    attackerSlot: z.number(),
    defenderSide: sideSchema,
    defenderSlot: z.number(),
    throughShield: z.boolean()
  }),
  z.object({
    kind: z.literal("death"),
    seq: z.number(),
    side: sideSchema,
    slot: z.number(),
    templateId: z.string()
  }),
  z.object({
    kind: z.literal("deathrattle"),
    seq: z.number(),
    effect: deathrattleSchema,
    side: sideSchema,
    sourceSlot: z.number(),
    affectedSlots: z.array(z.number())
  }),
  z.object({
    kind: z.literal("reborn"),
    seq: z.number(),
    side: sideSchema,
    slot: z.number(),
    templateId: z.string()
  }),
  z.object({
    kind: z.literal("resurrect"),
    seq: z.number(),
    side: sideSchema,
    slot: z.number(),
    templateId: z.string()
  })
]);

export const nodeKindSchema = z.enum(["common", "elite", "rest", "treasure", "shop", "boss"]);

export const mapNodeSchema = z.object({
  id: z.string(),
  row: z.number(),
  col: z.number(),
  kind: nodeKindSchema,
  next: z.array(z.string())
});

export const runMapSchema = z.object({
  rows: z.number(),
  nodes: z.array(mapNodeSchema)
});

export const encounterSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: nodeKindSchema,
  nodeId: z.string(),
  row: z.number(),
  enemy: z.array(unitStateSchema)
});

export const bundleSchema = z.object({
  theme: z.enum(["tribe", "keyword", "strong"]),
  label: z.string(),
  units: z.array(unitStateSchema)
});

export const gameStateSchema = z.object({
  heroId: z.string(),
  health: z.number(),
  maxHealth: z.number(),
  gold: z.number(),
  shop: z.array(unitStateSchema),
  board: z.array(unitStateSchema),
  frozen: z.boolean(),
  instanceCounter: z.number(),
  seed: z.number(),
  map: runMapSchema,
  encounterIndex: z.number(),
  encounters: z.array(encounterSchema),
  relicIds: z.array(z.string()),
  pendingRelics: z.array(z.string()).nullable(),
  pendingDraft: z.array(bundleSchema).nullable().default(null),
  shopRelic: z.string().nullable().default(null),
  log: z.array(z.string()),
  bossBeaten: z.boolean().default(false),
  lastFight: z.array(z.string()).default([]),
  lastFightLog: z.array(combatEventSchema).default([]),
  stats: z.object({ wins: z.number(), losses: z.number() }),
  nodeResult: z.enum(["win", "loss", "draw"]).nullable().default(null),
  status: z.enum(["playing", "won", "lost"])
});

export const runSaveSchema = z.object({
  version: z.number(),
  state: gameStateSchema
});

export type RunSave = z.infer<typeof runSaveSchema>;

// --- migrations ----------------------------------------------------------

/** Step version N to N+1 by transforming that version's state payload. */
export type Migrations = Record<number, (raw: unknown) => unknown>;

/**
 * Keyed by the version being stepped *from*. Version 1 predates the five-tribe
 * roster and holds template ids that no longer exist, so it has no migration.
 * Version 2 holds the old linear encounter list with no map, which cannot be
 * repaired without inventing a path, so it has no migration either. Version 3
 * has a tavern tier and no drafts or shop nodes, which Phase 2 replaced
 * outright, so it has no migration. Saves from all three are discarded and the
 * player starts fresh.
 */
export const migrations: Migrations = {};

// --- referential integrity ----------------------------------------------

const KNOWN_TEMPLATE_IDS = new Set(
  [...UNIT_TEMPLATES, ...BOSS_TEMPLATES].map((t) => t.id)
);
const KNOWN_RELIC_IDS = new Set((relicsJson as { id: string }[]).map((r) => r.id));

/** Cheap structural sanity beyond the schema; an impossible state starts fresh. */
function stateIsConsistent(state: GameState): boolean {
  if (state.encounterIndex < -1 || state.encounterIndex > state.encounters.length - 1) return false;
  // A draft only follows a fight, so it needs an entered node.
  if (state.pendingDraft && state.encounterIndex < 0) return false;
  if (state.status === "playing" && state.health <= 0) return false;
  return mapIsConsistent(state);
}

/**
 * The map must be one the generator could have made, and the walked path must
 * follow its links. A dangling link would leave the player with no way on.
 */
function mapIsConsistent(state: GameState): boolean {
  const { map } = state;
  if (map.rows < 2) return false;
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  if (byId.size !== map.nodes.length) return false;
  if (map.nodes.filter((n) => n.kind === "boss").length !== 1) return false;
  for (const node of map.nodes) {
    if (node.row < 0 || node.row >= map.rows) return false;
    if (node.kind === "boss" ? node.row !== map.rows - 1 || node.next.length > 0 : node.next.length === 0) return false;
    for (const id of node.next) {
      const to = byId.get(id);
      if (!to || to.row !== node.row + 1) return false;
    }
  }
  for (let i = 0; i < state.encounters.length; i++) {
    const node = byId.get(state.encounters[i]!.nodeId);
    if (!node) return false;
    if (i === 0 ? node.row !== 0 : !byId.get(state.encounters[i - 1]!.nodeId)!.next.includes(node.id)) return false;
  }
  return true;
}

function referencesAreKnown(state: GameState): boolean {
  const units = [
    ...state.board,
    ...state.shop,
    ...state.encounters.flatMap((e) => e.enemy),
    ...(state.pendingDraft ?? []).flatMap((bundle) => bundle.units)
  ];
  if (units.some((u) => !KNOWN_TEMPLATE_IDS.has(u.templateId))) return false;
  const relics = [...state.relicIds, ...(state.pendingRelics ?? [])];
  if (state.shopRelic) relics.push(state.shopRelic);
  return relics.every((id) => KNOWN_RELIC_IDS.has(id));
}

// --- encode / decode -----------------------------------------------------

export function serializeRun(state: GameState): string {
  const save: RunSave = { version: CURRENT_SAVE_VERSION, state };
  return JSON.stringify(save);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalise an envelope or a legacy bare run object into `{ version, state }`. */
function unwrapSave(parsed: unknown): { version: number; state: unknown } | null {
  if (!isRecord(parsed)) return null;
  if (typeof parsed.version === "number") {
    if (!("state" in parsed)) return null;
    return { version: parsed.version, state: parsed.state };
  }
  // Legacy: a bare GameState at the run key, implicitly the current version.
  return { version: CURRENT_SAVE_VERSION, state: parsed };
}

/**
 * Decode a save without touching storage. Returns null (fresh start) for
 * anything malformed, unmigratable, structurally wrong or referring to units
 * or relics that no longer exist. Never throws.
 */
export function parseRunSave(
  raw: string,
  table: Migrations = migrations
): GameState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  const envelope = unwrapSave(parsed);
  if (!envelope) return null;

  let version = envelope.version;
  let state = envelope.state;
  if (!Number.isInteger(version) || version < 1 || version > CURRENT_SAVE_VERSION) {
    return null;
  }

  while (version < CURRENT_SAVE_VERSION) {
    const step = table[version];
    if (!step) return null;
    try {
      state = step(state);
    } catch {
      return null;
    }
    version++;
  }

  const result = gameStateSchema.safeParse(state);
  if (!result.success) return null;
  if (!referencesAreKnown(result.data) || !stateIsConsistent(result.data)) return null;
  return result.data;
}
