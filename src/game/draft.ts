// Phase 2: drafts after fights. Spec: docs/phase2.md.
// Pure offer generation plus the two draft actions. The run layer (run.ts)
// decides when a draft is offered; this module decides what is in it.

import { Rng } from "../sim/rng";
import type { Keyword, Tribe, UnitState } from "../sim/types";
import type { GameState } from "./state";
import { pushLog } from "./state";
import type { NodeKind } from "./map";
import { UNIT_TEMPLATES, toUnitState } from "./units";
import { canGainUnit, gainUnit } from "./shop";

export type BundleTheme = "tribe" | "keyword" | "strong";

export interface Bundle {
  theme: BundleTheme;
  /** Shown on the bundle card, e.g. "Dwarven warband", "Shieldbearers", "Champion". */
  label: string;
  units: UnitState[];
}

export const DRAFT_SKIP_GOLD = 2;

const ROW_MAX_TIER = [2, 2, 3, 3, 4, 4, 5, 6, 6];

/** Highest unit tier drafts and shops offer at a row, before elite/loss adjustments. */
export function offerMaxTier(row: number): number {
  return ROW_MAX_TIER[Math.max(0, Math.min(ROW_MAX_TIER.length - 1, row))]!;
}

export interface DraftContext {
  row: number;
  col: number;
  kind: NodeKind;
  outcome: "win" | "loss";
}

/**
 * The offer cap for a draft: the row's cap, +1 for an elite, -1 on a loss,
 * clamped to the legal unit tiers (1 to 6).
 */
export function draftMaxTier(ctx: DraftContext): number {
  let tier = offerMaxTier(ctx.row);
  if (ctx.kind === "elite") tier += 1;
  if (ctx.outcome === "loss") tier -= 1;
  return Math.max(1, Math.min(6, tier));
}

const THEMES: BundleTheme[] = ["tribe", "keyword", "strong"];
const TRIBES: Tribe[] = ["plants", "zombies", "fairies", "humans", "dwarves"];
const KEYWORDS: Keyword[] = ["taunt", "divineShield", "poison", "reborn"];

const TRIBE_LABEL: Record<Tribe, string> = {
  plants: "Verdant warband",
  zombies: "Shambling warband",
  fairies: "Fairy warband",
  humans: "Human warband",
  dwarves: "Dwarven warband"
};

const KEYWORD_LABEL: Record<Keyword, string> = {
  taunt: "Shieldbearers",
  divineShield: "Radiant host",
  poison: "Venomous brood",
  reborn: "Deathless crew"
};

function nextId(state: GameState): string {
  state.instanceCounter++;
  return `u${state.instanceCounter}`;
}

/** Draw `count` templates from a pool, without repeats while the pool allows it. */
function drawTemplates(rng: Rng, pool: typeof UNIT_TEMPLATES, count: number) {
  const out = rng.shuffle(pool).slice(0, Math.min(count, pool.length));
  while (out.length < count) out.push(rng.pick(pool));
  return out;
}

function unitsFrom(state: GameState, rng: Rng, pool: typeof UNIT_TEMPLATES, count: number): UnitState[] {
  // An empty pool only happens if content changes; fall back to tier 1 so the
  // fallback can never offer more than the cap allowed.
  const safePool = pool.length > 0 ? pool : UNIT_TEMPLATES.filter((t) => t.tier === 1);
  return drawTemplates(rng, safePool, count).map((t) => toUnitState(t, nextId(state)));
}

interface Exclusion {
  tribe?: Tribe;
  keyword?: Keyword;
  templateId?: string;
}

function tribeBundle(state: GameState, rng: Rng, maxTier: number, exclude: Exclusion): Bundle {
  // The tribe bundle caps one tier below the offer, never below tier 1.
  const cap = Math.max(1, maxTier - 1);
  const tribes = TRIBES.filter((t) => t !== exclude.tribe);
  const tribe = rng.pick(tribes.length > 0 ? tribes : TRIBES);
  const pool = UNIT_TEMPLATES.filter((t) => t.tribe === tribe && t.tier <= cap);
  return {
    theme: "tribe",
    label: TRIBE_LABEL[tribe],
    units: unitsFrom(state, rng, pool, 3)
  };
}

function keywordBundle(state: GameState, rng: Rng, maxTier: number, exclude: Exclusion): Bundle {
  const candidates = rng.shuffle(KEYWORDS.filter((k) => k !== exclude.keyword));
  const order = candidates.length > 0 ? candidates : rng.shuffle([...KEYWORDS]);
  const poolFor = (keyword: Keyword) =>
    UNIT_TEMPLATES.filter((t) => t.keywords.includes(keyword) && t.tier <= maxTier);

  // Prefer the first keyword in the seeded order that can fill the bundle.
  let keyword = order.find((k) => poolFor(k).length >= 2);
  // No keyword has two units at these tiers (possible on a tier 1 offer): still
  // offer a pair from one keyword rather than an empty bundle.
  if (!keyword) keyword = order[0]!;
  return {
    theme: "keyword",
    label: KEYWORD_LABEL[keyword],
    units: unitsFrom(state, rng, poolFor(keyword), 2)
  };
}

function strongBundle(state: GameState, rng: Rng, maxTier: number, exclude: Exclusion): Bundle {
  const exact = UNIT_TEMPLATES.filter((t) => t.tier === maxTier);
  const pool = exclude.templateId && exact.length > 1 ? exact.filter((t) => t.id !== exclude.templateId) : exact;
  return {
    theme: "strong",
    label: "Champion",
    units: unitsFrom(state, rng, pool.length > 0 ? pool : exact, 1)
  };
}

function buildBundle(state: GameState, rng: Rng, theme: BundleTheme, maxTier: number, exclude: Exclusion): Bundle {
  if (theme === "tribe") return tribeBundle(state, rng, maxTier, exclude);
  if (theme === "keyword") return keywordBundle(state, rng, maxTier, exclude);
  return strongBundle(state, rng, maxTier, exclude);
}

function contentOf(bundle: Bundle): Exclusion {
  const first = bundle.units[0]!;
  const template = UNIT_TEMPLATES.find((t) => t.id === first.templateId);
  return {
    tribe: bundle.theme === "tribe" ? template?.tribe : undefined,
    // The bundle's keyword is the one every unit shares, not just the first unit's first.
    keyword:
      bundle.theme === "keyword"
        ? first.keywords.find((k) => bundle.units.every((u) => u.keywords.includes(k)))
        : undefined,
    templateId: bundle.theme === "strong" ? first.templateId : undefined
  };
}

/**
 * The bundles offered after a fight (3, or 4 for the Ranger). Deterministic
 * for a state seed and context. Unit instance ids come from
 * state.instanceCounter, which this increments.
 *
 * The first three bundles use three different themes (tribe, keyword, strong).
 * The Ranger's fourth repeats a theme, seeded, with a different tribe or
 * keyword so it never duplicates an earlier bundle.
 */
export function makeDraft(state: GameState, ctx: DraftContext): Bundle[] {
  const rng = new Rng((state.seed + 7001 + ctx.row * 1009 + ctx.col * 31) >>> 0);
  const maxTier = draftMaxTier(ctx);
  const bundles: Bundle[] = [];

  for (const theme of rng.shuffle([...THEMES])) {
    bundles.push(buildBundle(state, rng, theme, maxTier, {}));
  }

  if (state.heroId === "ranger") {
    const used = bundles.map(contentOf);
    const theme = rng.pick(THEMES);
    const exclude: Exclusion =
      theme === "tribe"
        ? { tribe: used.find((u) => u.tribe)?.tribe }
        : theme === "keyword"
          ? { keyword: used.find((u) => u.keyword)?.keyword }
          : { templateId: used.find((u) => u.templateId)?.templateId };
    bundles.push(buildBundle(state, rng, theme, maxTier, exclude));
  }

  return bundles;
}

/** TAKE_BUNDLE. Returns false and leaves state unchanged when invalid. */
export function takeBundle(state: GameState, index: number, replace: number[]): boolean {
  const draft = state.pendingDraft;
  if (!draft) return false;
  const bundle = draft[index];
  if (!bundle) return false;

  const seen = new Set<number>();
  for (const slot of replace) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= state.board.length || seen.has(slot)) return false;
    seen.add(slot);
  }

  // Build the whole result first: a unit that cannot fit rejects the take and
  // leaves the caller's state untouched.
  const next = structuredClone(state) as GameState;
  next.pendingDraft = null;
  for (const slot of [...replace].sort((a, b) => b - a)) next.board.splice(slot, 1);

  for (const unit of bundle.units) {
    if (!canGainUnit(next, unit)) return false;
    gainUnit(next, unit);
  }

  pushLog(next, `Drafted ${bundle.label}`);
  Object.assign(state, next);
  return true;
}

/** SKIP_DRAFT. Returns false when no draft is pending. */
export function skipDraft(state: GameState): boolean {
  if (!state.pendingDraft) return false;
  state.pendingDraft = null;
  state.gold += DRAFT_SKIP_GOLD;
  return true;
}
