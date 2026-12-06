import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import heroesJson from "../data/heroes.json";
import { POLICIES, playRun, dominantTribe, MAX_ACTIONS_PER_NODE, MAX_ACTIONS_PER_RUN } from "../src/game/bot";
import type { BotRun, Policy } from "../src/game/bot";
import { findTemplate } from "../src/game/units";
import { findRelic } from "../src/game/relics";
import type { Tribe } from "../src/sim/types";

// ---------------------------------------------------------------------------
// CLI
//
//   tsx scripts/simulate-run.ts --single [--hero warrior] [--seed 12345] [--policy tribal]
//   tsx scripts/simulate-run.ts --batch [--seeds 300] [--seed-start 1]
//
// Bare invocation is a single verbose run so the old sample-run command keeps
// working; the batch report is requested explicitly with --batch or --seeds.
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);

function flag(name: string): boolean {
  return argv.includes(`--${name}`);
}

function option(name: string, fallback: string): string {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  return argv[i + 1] ?? fallback;
}

const HEROES: string[] = (heroesJson as { id: string }[]).map((h) => h.id);
const TRIBE_ORDER: Tribe[] = ["plants", "zombies", "fairies", "humans", "dwarves"];
const TRIBE_LABELS = [...TRIBE_ORDER, "none"] as const;
type TribeLabel = (typeof TRIBE_LABELS)[number];

const singleMode = flag("single") || (!flag("batch") && !flag("seeds"));

if (singleMode) {
  runSingle();
} else {
  runBatch();
}

// ---------------------------------------------------------------------------
// Single verbose run
// ---------------------------------------------------------------------------

function runSingle(): void {
  const heroId = option("hero", "warrior");
  const seed = Number(option("seed", "12345"));
  const policy = option("policy", "tribal") as Policy;
  if (!POLICIES.includes(policy)) {
    throw new Error(`Unknown policy "${policy}" (use ${POLICIES.join(" or ")})`);
  }

  const run = playRun(heroId, seed, policy);
  console.log(`== Tavernfall run: ${heroId}, seed ${seed}, ${policy} ==`);
  for (const node of run.trace) {
    const result = node.fightResult ? node.fightResult.toUpperCase() : node.kind === "rest" ? "REST" : "-";
    console.log(
      `\nEncounter ${node.encounterIndex + 1}: ${node.label} (${node.kind})`
    );
    console.log(
      `  entry HP ${node.healthAtEntry}/${run.state.maxHealth} gold ${node.goldAtEntry} tier ${node.tierAtEntry} board ${node.boardAtEntry.join(", ") || "-"}`
    );
    console.log(
      `  ${node.kind === "rest" ? "rested" : `fight ${result}`}  damage ${node.damageTaken}  exit HP ${node.healthAtExit} gold ${node.goldAtExit} tier ${node.tierAtExit} board ${node.boardAtExit.join(", ") || "-"}`
    );
  }
  console.log(
    `\nRun status: ${run.state.status}. Final HP ${run.state.health}/${run.state.maxHealth}, gold ${run.state.gold}, tier ${run.state.tier}.`
  );
  console.log(`Actions ${run.actions}, triples ${run.triples}, tribe ${run.tribe ?? "none"}, forced ${run.forced}.`);
  console.log(`Relics: ${run.relicPicks.length ? run.relicPicks.join(", ") : "-"}`);
  const bought = Object.entries(run.bought)
    .sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))
    .map(([id, n]) => `${findTemplate(id)?.name ?? id} x${n}`);
  console.log(`Bought: ${bought.length ? bought.join(", ") : "-"}`);
}

// ---------------------------------------------------------------------------
// Batch report
// ---------------------------------------------------------------------------

interface EncounterMeta {
  index: number;
  label: string;
  kind: string;
}

interface RunRecord {
  heroId: string;
  policy: Policy;
  seed: number;
  won: boolean;
  unfinished: boolean;
  finalHp: number;
  finalGold: number;
  finalTier: number;
  triples: number;
  actions: number;
  forced: boolean;
  tribe: TribeLabel;
  deathLabel: string | null;
  tierByEncounter: (number | null)[];
  damageByEncounter: (number | null)[];
  bought: Record<string, number>;
  relics: string[];
}

interface ComboReport {
  heroId: string;
  policy: string;
  runs: number;
  wins: number;
  losses: number;
  winRate: number;
  avgFinalHp: number;
  avgFinalTier: number;
  avgGoldLeft: number;
  avgTriples: number;
  avgActions: number;
  forcedRuns: number;
  unfinishedRuns: number;
  deaths: { label: string; count: number; shareOfLosses: number }[];
  encounters: {
    index: number;
    label: string;
    kind: string;
    reached: number;
    deaths: number;
    avgDamage: number;
    avgTierAtEntry: number;
  }[];
  topUnits: { id: string; name: string; count: number }[];
  topRelics: { id: string; name: string; count: number }[];
  tribes: { tribe: TribeLabel; runs: number; wins: number; winRate: number }[];
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function round(value: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function runBatch(): void {
  const seeds = Math.max(1, Math.floor(Number(option("seeds", "300"))) || 300);
  const seedStart = Math.floor(Number(option("seed-start", "1"))) || 1;

  const runs: RunRecord[] = [];
  let meta: EncounterMeta[] = [];

  for (const heroId of HEROES) {
    for (const policy of POLICIES) {
      for (let i = 0; i < seeds; i++) {
        const seed = seedStart + i;
        const run = playRun(heroId, seed, policy);
        if (meta.length === 0) {
          meta = run.state.encounters.map((e, index) => ({ index, label: e.label, kind: e.kind }));
        }
        runs.push(toRecord(run));
      }
    }
  }

  const combos: ComboReport[] = [];
  for (const heroId of HEROES) {
    for (const policy of POLICIES) {
      combos.push(aggregate(heroId, policy, runs.filter((r) => r.heroId === heroId && r.policy === policy), meta));
    }
  }
  const overall = aggregate("all", "all", runs, meta);
  const report = {
    meta: {
      deterministic: true,
      seeds,
      seedStart,
      seedEnd: seedStart + seeds - 1,
      heroes: HEROES,
      policies: POLICIES as readonly Policy[],
      maxActionsPerNode: MAX_ACTIONS_PER_NODE,
      maxActionsPerRun: MAX_ACTIONS_PER_RUN,
      totalRuns: runs.length
    },
    overall,
    combos,
    runs
  };

  printReport(report, meta);

  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const outPath = resolve(scriptDir, "out", "sim-report.json");
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`\nFull JSON report: ${outPath}`);

  // A run still "playing" means the bot stalled or hit the action cap; its numbers
  // would be counted as a quiet loss, so fail loudly instead.
  if (overall.unfinishedRuns > 0 || overall.forcedRuns > 0) {
    console.error(`\nWARNING: ${overall.unfinishedRuns} unfinished and ${overall.forcedRuns} forced runs; results are unreliable.`);
    if (overall.unfinishedRuns > 0) process.exitCode = 1;
  }
}

function toRecord(run: BotRun): RunRecord {
  const state = run.state;
  const won = state.status === "won";
  const last = run.trace[run.trace.length - 1];
  const tribe: TribeLabel = run.tribe ?? dominantTribe(state) ?? "none";

  const tierByEncounter: (number | null)[] = [];
  const damageByEncounter: (number | null)[] = [];
  for (const node of run.trace) {
    tierByEncounter[node.encounterIndex] = node.tierAtEntry;
    damageByEncounter[node.encounterIndex] = node.damageTaken;
  }

  return {
    heroId: run.heroId,
    policy: run.policy,
    seed: run.seed,
    won,
    unfinished: state.status === "playing",
    finalHp: state.health,
    finalGold: state.gold,
    finalTier: state.tier,
    triples: run.triples,
    actions: run.actions,
    forced: run.forced,
    tribe,
    deathLabel: won ? null : last?.label ?? null,
    tierByEncounter,
    damageByEncounter,
    bought: run.bought,
    relics: run.relicPicks
  };
}

function aggregate(
  heroId: string,
  policy: string,
  records: RunRecord[],
  meta: EncounterMeta[]
): ComboReport {
  const runs = records.length;
  let wins = 0;
  let hp = 0;
  let gold = 0;
  let tier = 0;
  let triples = 0;
  let actions = 0;
  let forced = 0;
  let unfinished = 0;

  const unitCounts = new Map<string, number>();
  const relicCounts = new Map<string, number>();
  const deathCounts = new Map<string, number>();
  const encounterAcc = meta.map(() => ({ reached: 0, damage: 0, tier: 0 }));
  const tribeAcc = new Map<TribeLabel, { runs: number; wins: number }>();

  for (const r of records) {
    if (r.won) wins++;
    hp += r.finalHp;
    gold += r.finalGold;
    tier += r.finalTier;
    triples += r.triples;
    actions += r.actions;
    if (r.forced) forced++;
    if (r.unfinished) unfinished++;

    for (const [id, n] of Object.entries(r.bought)) unitCounts.set(id, (unitCounts.get(id) ?? 0) + n);
    for (const id of r.relics) relicCounts.set(id, (relicCounts.get(id) ?? 0) + 1);
    if (r.deathLabel) deathCounts.set(r.deathLabel, (deathCounts.get(r.deathLabel) ?? 0) + 1);

    for (let i = 0; i < meta.length; i++) {
      const entryTier = r.tierByEncounter[i];
      if (entryTier === undefined || entryTier === null) continue;
      encounterAcc[i].reached++;
      encounterAcc[i].tier += entryTier;
      encounterAcc[i].damage += r.damageByEncounter[i] ?? 0;
    }

    const t = tribeAcc.get(r.tribe) ?? { runs: 0, wins: 0 };
    t.runs++;
    if (r.won) t.wins++;
    tribeAcc.set(r.tribe, t);
  }

  const losses = runs - wins;
  const deaths = [...deathCounts.entries()]
    .sort((a, b) => b[1] - a[1] || compare(a[0], b[0]))
    .map(([label, count]) => ({ label, count, shareOfLosses: losses > 0 ? round(count / losses) : 0 }));

  const encounters = meta.map((m, i) => {
    const acc = encounterAcc[i];
    return {
      index: m.index,
      label: m.label,
      kind: m.kind,
      reached: acc.reached,
      deaths: deathCounts.get(m.label) ?? 0,
      avgDamage: acc.reached > 0 ? round(acc.damage / acc.reached) : 0,
      avgTierAtEntry: acc.reached > 0 ? round(acc.tier / acc.reached) : 0
    };
  });

  const topUnits = [...unitCounts.entries()]
    .map(([id, count]) => ({ id, name: findTemplate(id)?.name ?? id, count }))
    .sort((a, b) => b.count - a.count || compare(a.id, b.id))
    .slice(0, 10);

  const topRelics = [...relicCounts.entries()]
    .map(([id, count]) => ({ id, name: findRelic(id)?.name ?? id, count }))
    .sort((a, b) => b.count - a.count || compare(a.id, b.id))
    .slice(0, 10);

  const tribes = TRIBE_LABELS.map((label) => {
    const acc = tribeAcc.get(label) ?? { runs: 0, wins: 0 };
    return { tribe: label, runs: acc.runs, wins: acc.wins, winRate: acc.runs > 0 ? round(acc.wins / acc.runs) : 0 };
  });

  return {
    heroId,
    policy,
    runs,
    wins,
    losses,
    winRate: runs > 0 ? round(wins / runs) : 0,
    avgFinalHp: runs > 0 ? round(hp / runs) : 0,
    avgFinalTier: runs > 0 ? round(tier / runs) : 0,
    avgGoldLeft: runs > 0 ? round(gold / runs) : 0,
    avgTriples: runs > 0 ? round(triples / runs) : 0,
    avgActions: runs > 0 ? round(actions / runs, 1) : 0,
    forcedRuns: forced,
    unfinishedRuns: unfinished,
    deaths,
    encounters,
    topUnits,
    topRelics,
    tribes
  };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function printReport(
  report: {
    meta: { seeds: number; seedStart: number; seedEnd: number; totalRuns: number };
    overall: ComboReport;
    combos: ComboReport[];
  },
  meta: EncounterMeta[]
): void {
  const { meta: info, overall, combos } = report;
  console.log(
    `Tavernfall run simulation: ${info.seeds} seeds (${info.seedStart}-${info.seedEnd}) x ${HEROES.length} heroes x ${POLICIES.length} policies = ${info.totalRuns} runs`
  );

  console.log("\nWin rate by hero and policy");
  const header = ["hero".padEnd(9), ...POLICIES.map((p) => p.padStart(9))].join("  ");
  console.log(header);
  for (const heroId of HEROES) {
    const cells = POLICIES.map((policy) => {
      const c = combos.find((x) => x.heroId === heroId && x.policy === policy)!;
      return pct(c.winRate).padStart(9);
    });
    console.log([heroId.padEnd(9), ...cells].join("  "));
  }
  const allCells = POLICIES.map((policy) => {
    const subset = combos.filter((x) => x.policy === policy);
    const runs = subset.reduce((s, c) => s + c.runs, 0);
    const wins = subset.reduce((s, c) => s + c.wins, 0);
    return pct(runs > 0 ? wins / runs : 0).padStart(9);
  });
  console.log(["(all)".padEnd(9), ...allCells].join("  "));

  console.log("\nAverages per hero and policy");
  console.log(
    ["hero".padEnd(9), "policy".padEnd(7), "win%".padStart(6), "avgHP".padStart(6), "tier".padStart(5), "gold".padStart(5), "triples".padStart(8), "actions".padStart(8)].join(" ")
  );
  for (const c of combos) {
    console.log(
      [
        c.heroId.padEnd(9),
        c.policy.padEnd(7),
        pct(c.winRate).padStart(6),
        c.avgFinalHp.toFixed(1).padStart(6),
        c.avgFinalTier.toFixed(2).padStart(5),
        c.avgGoldLeft.toFixed(1).padStart(5),
        c.avgTriples.toFixed(2).padStart(8),
        c.avgActions.toFixed(1).padStart(8)
      ].join(" ")
    );
  }

  console.log("\nWhere runs die (all heroes and policies)");
  console.log(["encounter".padEnd(20), "kind".padEnd(7), "deaths".padStart(7), "%loss".padStart(7), "reached".padStart(8)].join(" "));
  for (let i = 0; i < meta.length; i++) {
    const enc = overall.encounters[i];
    const share = overall.losses > 0 ? enc.deaths / overall.losses : 0;
    console.log(
      [
        enc.label.padEnd(20),
        enc.kind.padEnd(7),
        String(enc.deaths).padStart(7),
        pct(share).padStart(7),
        String(enc.reached).padStart(8)
      ].join(" ")
    );
  }
  console.log(
    `${"WON".padEnd(20)} ${"".padEnd(7)} ${String(overall.wins).padStart(7)} ${pct(overall.runs > 0 ? overall.wins / overall.runs : 0).padStart(7)}`
  );

  console.log("\nAverage HP lost and tier by encounter (all)");
  console.log(["encounter".padEnd(20), "kind".padEnd(7), "reached".padStart(8), "avgDamage".padStart(10), "avgTier".padStart(8)].join(" "));
  for (const enc of overall.encounters) {
    console.log(
      [
        enc.label.padEnd(20),
        enc.kind.padEnd(7),
        String(enc.reached).padStart(8),
        enc.avgDamage.toFixed(2).padStart(10),
        enc.avgTierAtEntry.toFixed(2).padStart(8)
      ].join(" ")
    );
  }

  console.log("\nWin rate by dominant tribe (all)");
  console.log(["tribe".padEnd(9), "runs".padStart(6), "wins".padStart(6), "win%".padStart(7)].join(" "));
  for (const t of overall.tribes) {
    if (t.runs === 0) continue;
    console.log([t.tribe.padEnd(9), String(t.runs).padStart(6), String(t.wins).padStart(6), pct(t.winRate).padStart(7)].join(" "));
  }

  console.log("\nMost picked units (all runs)");
  overall.topUnits.forEach((u, i) => {
    console.log(`${String(i + 1).padStart(2)}. ${u.name.padEnd(24)} ${String(u.count).padStart(5)}`);
  });

  console.log("\nMost picked relics (all runs)");
  overall.topRelics.forEach((r, i) => {
    console.log(`${String(i + 1).padStart(2)}. ${r.name.padEnd(24)} ${String(r.count).padStart(5)}`);
  });
}
