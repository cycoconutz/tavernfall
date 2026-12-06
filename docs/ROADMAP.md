# Tavernfall roadmap

Direction (decided 2026-12-05): a single-act dungeon run, 10 to 15 minutes, in the spirit of a
deckbuilder dungeon run but built on Tavernfall's auto battler combat.

- Units come from drafts after fights; the tavern shop becomes a map node.
- One act on a branching path map, ending in a boss drawn from a pool.
- Meta progression unlocks variety (heroes, units, relics, bosses), never raw power.
- Five generic fantasy tribes to start: plants, zombies, fairies, humans, dwarves.

## Target run loop

1. Pick a hero (starting board of 2 to 3 units plus a passive power). The boss for this run is
   shown up front, so the player can plan toward it.
2. Walk a seeded map: about 9 rows, 3 to 4 lanes, roughly 9 nodes visited per run.
3. Node types:
   - Fight: win to draft 1 of 3 unit bundles, plus gold.
   - Elite: harder fight, relic choice of 3.
   - Shop (the tavern): buy units, buy a relic, sell, reroll; gold is spent here only.
   - Event: short text choice with a trade off (lose HP for a unit, upgrade a unit, and so on).
   - Rest: heal, or upgrade one unit.
   - Treasure: free relic.
4. Boss: one of 3, each with a signature mechanic, not just bigger stats.
5. Run ends: XP toward unlocks, entry in run history.

Rules carried over: positional combat, 7 board slots, triples into golden units, relics,
deterministic seeds. Rules that change: no tavern tier currency; offer tiers rise with map depth.
Draws do nothing for now: no damage, no rewards, the player moves on. Revisit during balancing.

## Phase 0: foundations

Small, do first. Everything here is needed whatever the later shape is.

- Fix confirmed bugs, test first:
  - Reroll gives the identical shop (`reducer.ts` seeds it from `seed + encounterIndex*7 + board.length`).
  - Triples consume golden copies, and the golden unit lands in the last slot.
  - Freeze never expires.
  - Board full check blocks a buy that would complete a triple.
  - Mage power text says "tribe of choice"; code buffs the most common tribe.
- Versioned saves: a zod schema for run state, a `version` field and migrations. Separate keys
  for the current run and the meta profile.
- Run simulator bot: extend `scripts/simulate-run.ts` to play full runs over a few hundred seeds
  and report win rate by hero, HP lost per node, and units and relics picked. This is the tuning
  tool for every later phase.
- Tribe swap: replace goblins, dragons, naga and murlocs with five generic fantasy tribes:
  plants, zombies, fairies, humans, dwarves. About 8 to 9 units each (tiers 1 to 6), keyword
  only for now; abilities come in Phase 3. Replace the Leviathan boss with an original one.
  Update `data/*.json`, relics that name tribes, the warrior power, tests, the balance report
  and UI copy.
- Housekeeping: README status, commit `AGENTS.md` and `docs/`, start `GLOSSARY.md`
  (node, bundle, relic, golden, offer tier).

## Phase 1: map and nodes

- Seeded map generator in `src/game/map.ts` (pure, tested): rows, lanes, edges, node type
  weights, guarantees (a shop and a rest before the boss, no elite in the first two rows).
- Replace `ENCOUNTER_PLAN` with map traversal; enemy boards generated on entering a node,
  scaled by row and node type, not built at run start.
- Map screen UI with reachable nodes highlighted, plus the boss preview.
- E2E: walk a full map on desktop and mobile.

## Phase 2: drafts, shop node, economy

- Bundle drafts after fights: 3 bundles, each 1 to 3 units with a theme (tribe, keyword,
  or "one strong unit"). Offer tier scales with row.
- Board full on a draft: choose a unit to replace, or skip for gold.
- Shop node replaces the per-encounter tavern: units, one relic, reroll, sell.
- Gold sources and sinks rebalanced with the simulator bot.
- Heroes get starting boards.

At the end of Phase 2 the new loop is fully playable with existing units.

## Phase 3: unit abilities and tribe identity

- One trigger bus for units and relics: `onCombatStart`, `onAttack`, `onDamaged`, `onDeath`,
  `onCombatEnd`, `onDraft`, `onSell`. Move existing relics onto it first to prove the design.
- New combat log event types for every trigger, animated in `Playback.tsx`.
- Each tribe gets an identity. Starting proposal:
  - Plants: grow, gaining stats each combat or when allies die.
  - Zombies: rebirth and death triggers, swarm.
  - Fairies: divine shield and buffs to allies, fragile.
  - Humans: positional formation buffs (`buff_behind` lives here), economy.
  - Dwarves: taunt and high health, armor style durability. Rework the 42 units toward 30 to 40 distinct
  abilities. Golden units get stronger effects, not only doubled stats.
- Card text on units, generated from ability data so it never drifts from the code.

## Phase 4: content

- 3 bosses with signature mechanics, 4 to 6 elites, 8 to 12 events.
- Heroes: 3 at launch of this phase, 5 to 6 by the end (most of them unlockable).
- Relic rarities (common, rare, boss) and 20 or more relics.

## Phase 5: meta progression

- Profile: XP per run (nodes cleared, boss beaten), levels that unlock heroes, units in the
  draft pool, relics, events and bosses.
- Unlock screen and "new" markers on first sight.
- Run history and per hero stats.
- Daily seed with a shareable result line (seed codes already exist).

## Phase 6: art and polish

- Card art through the existing generation scripts, a card frame, boss portraits, map art.
- Unit specific SFX, transition polish, browser pass after deploy.

## Checks per phase

Build, vitest and the e2e suite stay green; simulator report recorded before and after any
balance change; one `reviewer` pass on each phase's diff.
