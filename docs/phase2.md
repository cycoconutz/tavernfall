# Phase 2 spec: drafts, shop nodes, economy

Decided with the user on 2026-12-05. Numbers are first guesses; the simulator
(`npm run simulate`) tunes them at the end of the phase.

## Decisions

- **No tavern tier.** `GameState.tier`, the `UPGRADE` action and upgrade costs
  go away. What drafts and shops offer scales with the map row
  (`offerMaxTier(row)` in `src/game/draft.ts`).
- **A draft after every fight, win or lose.** A win or a loss sets
  `pendingDraft`. A draw gives no draft (draws do nothing yet). Elites draft one
  tier higher; a loss drafts one tier lower. No draft after the boss (the run is
  over either way).
- **Shop nodes on the map.** New `NodeKind` `"shop"`: 2 to 3 per map, one
  guaranteed in rows 3 to 5, never in row 0 or the all-rest row. The tavern
  (buy, sell, reroll, freeze) exists only at shop nodes. Fight nodes show the
  board (reorder) and Fight.
- **Hero starting boards** (`data/heroes.json` `startingBoard`):
  warrior `militia_recruit`, `shield_dwarf`; ranger `pixie`, `dewdrop_sprite`;
  mage `shambler`, `grave_crawler`.
- **Board full on a draft:** pick board units to replace (they are removed), or
  skip the draft for gold.

## Drafts

```
interface Bundle { theme: "tribe" | "keyword" | "strong"; label: string; units: UnitState[] }
GameState.pendingDraft: Bundle[] | null
```

- 3 bundles (4 for Ranger, see heroes). Themes:
  - `tribe`: 3 units of one tribe, tiers up to `max - 1` (min 1). Label like "Dwarven warband".
  - `keyword`: 2 units sharing a keyword (taunt, divineShield, poison, reborn), tiers up to `max`. Label like "Shieldbearers".
  - `strong`: 1 unit at exactly `max` tier. Label "Champion".
  - The three bundles use three different themes; tribe and keyword picks are seeded.
- `offerMaxTier(row)`: `[2, 2, 3, 3, 4, 4, 5, 6, 6][row]`, +1 for elites, -1 on a loss, clamped 1 to 6.
- Seed: `state.seed + 7001 + row * 1009 + col * 31` (the node's own seed, offset), so a replay drafts the same.
- `TAKE_BUNDLE { index, replace: number[] }`: removes the board units at `replace`
  (distinct, valid indices), then adds the bundle's units one at a time, merging
  triples after each. Rejected (returns false, state unchanged) if a unit would not
  fit. Warrior's power fires per drafted human or dwarf.
- `SKIP_DRAFT`: +`DRAFT_SKIP_GOLD` (2) gold.
- A pending draft blocks travel, like a pending relic. Relic first, then draft.

## Shop nodes

- On entering: shop of `SHOP_SIZE` (4, relics widen it) units with tier up to
  `offerMaxTier(row)`, plus `shopRelic`: one relic the player does not own, or null.
- Unit price: `tier + 1` gold (tier 1 costs 2, tier 6 costs 7). Reroll 1. Sell 1.
- `BUY_RELIC`: `RELIC_PRICE` (7) gold, once per shop.
- Freeze holds the shop to the next shop node.
- A shop node is resolved on entry: the player can leave whenever.

## Gold

- Start: 5 gold.
- Fight result: win common 3, win elite 5, loss 1, draw 0.
- Draft skip: 2. Sell: 1.

## Relics

Remove `golden_anvil` and `deep_forge` (upgrade discounts). Add:
- `hagglers_charm`, "Haggler's Charm": shop units cost 1 less (minimum 1).
- `bounty_ledger`, "Bounty Ledger": +2 gold after every won fight.

`triple_crown` changes to: completing a triple adds a unit one tier higher to the
board if there is room, otherwise 3 gold. `freeBuysLeft` and `purchaseCount`
go away if nothing else needs them.

## Heroes

- Warrior: unchanged power ("whenever you gain a human or dwarf", buy or draft).
- Ranger: new power "Drafts offer a fourth bundle." Description "Scout".
- Mage: unchanged.

## Saves

Save version 4; no migration from 3 (fresh start). Schema gains `pendingDraft`,
`shopRelic`, the `shop` node kind and hero changes; loses `tier`.
