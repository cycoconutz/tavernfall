import { describe, it, expect } from "vitest";
import { POLICIES, playRun, MAX_ACTIONS_PER_RUN } from "../src/game/bot";
import heroes from "../data/heroes.json";

const HEROES: string[] = (heroes as { id: string }[]).map((h) => h.id);
const SEEDS = [1, 7, 42];

describe("run bot", () => {
  it("finishes a run (won or lost) for each hero and policy within the action cap", () => {
    for (const heroId of HEROES) {
      for (const policy of POLICIES) {
        for (const seed of SEEDS) {
          const run = playRun(heroId, seed, policy);
          expect(["won", "lost"]).toContain(run.state.status);
          expect(run.actions).toBeLessThanOrEqual(MAX_ACTIONS_PER_RUN);
        }
      }
    }
  });

  it("produces the same result for the same seed", () => {
    for (const heroId of HEROES) {
      for (const policy of POLICIES) {
        const a = playRun(heroId, 123, policy);
        const b = playRun(heroId, 123, policy);

        expect(b.state.status).toBe(a.state.status);
        expect(b.state.health).toBe(a.state.health);
        expect(b.state.gold).toBe(a.state.gold);
        expect(b.state.tier).toBe(a.state.tier);
        expect(b.state.encounterIndex).toBe(a.state.encounterIndex);
        expect(b.state.board.map((u) => u.templateId)).toEqual(a.state.board.map((u) => u.templateId));
        expect(b.actions).toBe(a.actions);
        expect(b.triples).toBe(a.triples);
        expect(b.tribe).toBe(a.tribe);
        expect(b.relicPicks).toEqual(a.relicPicks);
        expect(b.bought).toEqual(a.bought);
      }
    }
  });
});
