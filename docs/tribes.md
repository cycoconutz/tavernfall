# Tribes

Final starting roster (Phase 0, step 2). Data lives in `data/units.json` (45 draftable units) and `data/bosses.json` (bosses, never offered in shops or random enemy boards). Abilities beyond keywords arrive in Phase 3; see `ROADMAP.md` for each tribe's planned identity.

## Plants

Poison. No taunt; thorns, toxins and spores.

| Tier | Unit | A/H | Keywords | Start effect |
| --- | --- | --- | --- | --- |
| 1 | Rootling | 1/3 | poison |  |
| 1 | Sunfleck Sprout | 2/1 | none |  |
| 2 | Bramble Guard | 1/5 | poison |  |
| 2 | Thornvine Creeper | 2/3 | poison |  |
| 3 | Barkhide Warden | 1/5 | poison |  |
| 3 | Pollen Drifter | 4/2 | none |  |
| 4 | Elderbark | 3/6 | poison |  |
| 5 | Bloomshade Colossus | 5/7 | poison |  |
| 6 | Worldroot Ancient | 5/9 | poison |  |

## Zombies

Reborn only. Grave Venom relic adds poison as a combo.

| Tier | Unit | A/H | Keywords | Start effect |
| --- | --- | --- | --- | --- |
| 1 | Shambler | 1/2 | reborn |  |
| 1 | Grave Crawler | 2/2 | none |  |
| 2 | Bone Picker | 2/3 | reborn |  |
| 2 | Fetid Ghoul | 3/2 | reborn |  |
| 3 | Crypt Stalker | 4/2 | reborn |  |
| 3 | Plague Bearer | 2/4 | reborn |  |
| 4 | Grave Titan | 6/6 | none |  |
| 5 | Bone Sovereign | 5/6 | reborn |  |
| 6 | Rotcrown | 6/8 | reborn |  |

## Fairies

Divine shield, fragile cheap units.

| Tier | Unit | A/H | Keywords | Start effect |
| --- | --- | --- | --- | --- |
| 1 | Pixie | 1/2 | divineShield |  |
| 1 | Dewdrop Sprite | 2/2 | none |  |
| 2 | Glimmer Wisp | 2/3 | divineShield |  |
| 2 | Thornfae Trickster | 4/1 | none |  |
| 3 | Moonfae Dancer | 3/3 | divineShield |  |
| 3 | Shimmer Archer | 5/1 | none |  |
| 4 | Fae Duchess | 4/5 | divineShield |  |
| 5 | Starlight Oracle | 4/6 | divineShield |  |
| 6 | Gossamer Sovereign | 6/7 | divineShield |  |

## Humans

Formation: the four buff_behind bearers stack front to back.

| Tier | Unit | A/H | Keywords | Start effect |
| --- | --- | --- | --- | --- |
| 1 | Militia Recruit | 2/1 | none |  |
| 1 | Squire | 1/2 | none |  |
| 2 | Standard Bearer | 2/4 | none | +1/+1 behind |
| 2 | Spear Sergeant | 3/2 | none |  |
| 3 | Banner Captain | 2/4 | none | +2/+1 behind |
| 3 | Shieldwall Veteran | 4/2 | none |  |
| 4 | Field Marshal | 3/6 | none | +2/+2 behind |
| 5 | Vanguard Warlord | 4/7 | none | +3/+2 behind |
| 6 | High Commander | 8/8 | none |  |

## Dwarves

Taunt and high health, with enough attack to trade.

| Tier | Unit | A/H | Keywords | Start effect |
| --- | --- | --- | --- | --- |
| 1 | Shield Dwarf | 1/3 | taunt |  |
| 1 | Pickhand Miner | 2/1 | none |  |
| 2 | Iron Guard | 1/4 | taunt |  |
| 2 | Forgehand | 3/2 | none |  |
| 3 | Stonebreaker | 2/5 | taunt |  |
| 3 | Runesmith | 4/2 | none |  |
| 4 | Bulwark Thane | 5/5 | taunt |  |
| 5 | Deepstone Jarl | 6/7 | taunt |  |
| 6 | Mountainheart King | 9/8 | taunt |  |

## Bosses

| Boss | Tribe | A/H | Keywords |
| --- | --- | --- | --- |
| Marrowmaw | zombies | 12/12 | taunt, reborn |

Marrowmaw is deliberately above the tier 6 curve. Phase 4 gives bosses a signature mechanic (proposal: at combat start it devours the ally in front of it and gains its stats).

## Tribe relics

| Relic | Effect |
| --- | --- |
| Grave Venom | zombies gain poison |
| Forgeheart | +2 attack to all dwarves |
| Glimmer Surge | fairies gain divineShield on spawn |
| Rootbound Oath | plants get reborn |

Warrior hero power buffs humans and dwarves.

## Balance notes

`npm run balance:report` fights a 3-unit showcase per tribe (`scripts/balance-report.ts`) with the same start-of-fight pass the game uses (`applyStartEffects`). At the swap: plants 0.50, zombies 0.63, fairies 0.75, humans 0.38, dwarves 0.25. Poison and reborn counter big taunt bodies, so dwarves sit at the floor; revisit with the run simulator.
