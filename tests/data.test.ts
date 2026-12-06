import { describe, it, expect } from "vitest";
import units from "../data/units.json";
import bosses from "../data/bosses.json";
import heroes from "../data/heroes.json";
import relics from "../data/relics.json";
import { startRun, reachableNodes, currentEncounter } from "../src/game/run";
import { reduce } from "../src/game/reducer";
import type { GameState } from "../src/game/state";

const TRIBES = ["plants", "zombies", "fairies", "humans", "dwarves"];

describe("game data", () => {
  it("has 45 balanced units", () => {
    expect(units).toHaveLength(45);
    expect(new Set(units.map((u: any) => u.id)).size).toBe(45);
    for (const u of units as any[]) {
      expect(TRIBES).toContain(u.tribe);
      expect(u.tier).toBeGreaterThanOrEqual(1);
      expect(u.tier).toBeLessThanOrEqual(6);
      expect(u.attack).toBeGreaterThan(0);
      expect(u.health).toBeGreaterThan(0);
      expect(Array.isArray(u.keywords)).toBe(true);
      if (u.startEffect) {
        expect(u.startEffect.type).toBe("buff_behind");
        expect(u.startEffect.attack).toBeGreaterThan(0);
        expect(u.startEffect.health).toBeGreaterThan(0);
      }
    }
  });

  it("keeps buff_behind to humans: up to four bearers, none elsewhere", () => {
    for (const tribe of TRIBES) {
      const bearers = (units as any[]).filter(
        (u) => u.tribe === tribe && u.startEffect && u.startEffect.type === "buff_behind"
      );
      expect(bearers.length).toBe(tribe === "humans" ? 4 : 0);
    }
  });

  it("covers every tribe with a full roster", () => {
    for (const tribe of TRIBES) {
      const n = (units as any[]).filter((u) => u.tribe === tribe).length;
      expect(n).toBeGreaterThanOrEqual(8);
    }
  });

  it("plants are the poison tribe and never taunt", () => {
    const plants = (units as any[]).filter((u) => u.tribe === "plants");
    expect(plants.some((u) => u.keywords.includes("taunt"))).toBe(false);
    const poison = plants.filter((u) => u.keywords.includes("poison"));
    expect(poison.length).toBeGreaterThanOrEqual(6);
    expect(plants.filter((u) => u.tier === 6).every((u) => u.keywords.includes("poison"))).toBe(true);
  });

  it("zombies are reborn only and never poison", () => {
    const zombies = (units as any[]).filter((u) => u.tribe === "zombies");
    for (const z of zombies) {
      expect(z.keywords).not.toContain("poison");
      expect(z.keywords.every((k: string) => k === "reborn")).toBe(true);
    }
  });

  it("has the three hero classes", () => {
    expect((heroes as any[]).map((h: any) => h.id).sort()).toEqual(["mage", "ranger", "warrior"]);
  });

  it("warrior buffs humans and dwarves", () => {
    const warrior = (heroes as any[]).find((h: any) => h.id === "warrior");
    expect(warrior.power).toMatch(/humans and dwarves/);
  });

  it("has thirteen relic templates", () => {
    expect(relics).toHaveLength(13);
    expect(new Set((relics as any[]).map((r: any) => r.id)).size).toBe(13);
    for (const r of relics as any[]) {
      expect(typeof r.name).toBe("string");
      expect(r.effect.length).toBeGreaterThan(0);
    }
  });

  it("defines every hook-driven relic", () => {
    const ids = (relics as any[]).map((r: any) => r.id);
    for (const id of [
      "hagglers_charm", // unit price hook
      "crystal_lens", // shop width hook
      "triple_crown", // on-triple hook
      "bounty_ledger", // win gold hook
      "grand_bazaar",
      "barkeeps_tip"
    ]) {
      expect(ids).toContain(id);
    }
  });

  it("no longer ships the upgrade-discount relics", () => {
    const ids = (relics as any[]).map((r: any) => r.id);
    expect(ids).not.toContain("golden_anvil");
    expect(ids).not.toContain("deep_forge");
  });

  it("gives every hero a starting board of known units", () => {
    const unitIds = new Set((units as any[]).map((u) => u.id));
    for (const hero of heroes as any[]) {
      expect(Array.isArray(hero.startingBoard)).toBe(true);
      expect(hero.startingBoard.length).toBeGreaterThanOrEqual(2);
      for (const id of hero.startingBoard) expect(unitIds.has(id)).toBe(true);
    }
    const byId = new Map((heroes as any[]).map((h) => [h.id, h]));
    expect(byId.get("warrior").startingBoard).toEqual(["militia_recruit", "shield_dwarf"]);
    expect(byId.get("ranger").startingBoard).toEqual(["pixie", "dewdrop_sprite"]);
    expect(byId.get("mage").startingBoard).toEqual(["shambler", "grave_crawler"]);
  });

  it("names the four tribe relics for their new tribes", () => {
    const byId = new Map((relics as any[]).map((r: any) => [r.id, r]));
    expect(byId.get("forgeheart")?.effect).toMatch(/dwarves/);
    expect(byId.get("grave_venom")?.effect).toMatch(/zombies/);
    expect(byId.get("glimmer_surge")?.effect).toMatch(/fairies/);
    expect(byId.get("rootbound_oath")?.effect).toMatch(/plants/);
  });
});

describe("bosses", () => {
  it("keeps bosses out of the unit roster", () => {
    const unitIds = new Set((units as any[]).map((u) => u.id));
    for (const b of bosses as any[]) {
      expect(unitIds.has(b.id)).toBe(false);
      expect(TRIBES).toContain(b.tribe);
    }
  });

  it("runs the boss encounter against Marrowmaw", () => {
    let state = startRun("warrior", 1);
    // Walk real map edges to the boss, resolving each node on the way.
    while (currentEncounter(state)?.kind !== "boss") {
      const reachable = reachableNodes(state);
      const target = reachable.find((n) => n.kind === "boss") ?? reachable[0];
      state = reduce(state, { type: "CHOOSE_NODE", nodeId: target.id }) as GameState;
      if (currentEncounter(state)?.kind !== "boss") {
        state.nodeResult = "win";
        state.pendingRelics = null;
        state.pendingDraft = null;
      }
    }
    const bossEncounter = currentEncounter(state)!;
    expect(bossEncounter.label).toBe("Marrowmaw");
    expect(bossEncounter.enemy[0].templateId).toBe("marrowmaw");
    expect((bosses as any[]).find((b) => b.id === "marrowmaw")).toMatchObject({
      attack: 12,
      health: 12,
      keywords: ["taunt", "reborn"]
    });
  });
});
