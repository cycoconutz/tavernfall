import type { GameState } from "./state";
import { parseRunSave, serializeRun } from "./save";

// Versioned saves: the envelope and its schema live in save.ts. This module
// only owns storage keys and localStorage access.
export const RUN_SAVE_KEY = "tavernfall.run.v2";

// Phase 5 meta progression (XP, unlocks, run history) will live under this key.
// Reserved, not built yet.
export const PROFILE_SAVE_KEY = "tavernfall.profile.v1";

export function saveRun(state: GameState): void {
  try {
    localStorage.setItem(RUN_SAVE_KEY, serializeRun(state));
  } catch {
    // storage unavailable, ignore
  }
}

export function loadRun(): GameState | null {
  try {
    const raw = localStorage.getItem(RUN_SAVE_KEY);
    if (!raw) return null;
    return parseRunSave(raw);
  } catch {
    return null;
  }
}

export function clearRun(): void {
  try {
    localStorage.removeItem(RUN_SAVE_KEY);
  } catch {
    // ignore
  }
}

export function encodeSeed(seed: number): string {
  return seed.toString(36).toUpperCase();
}

export function decodeSeed(code: string): number {
  const n = parseInt(code, 36);
  return Number.isFinite(n) ? n : Math.floor(Math.random() * 1e9);
}
