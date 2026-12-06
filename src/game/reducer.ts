import type { GameState } from "./state";
import { pushLog } from "./state";
import type { Action } from "./actions";
import { startRun, resolveCurrentFight, chooseNode, chooseRelic, canFight, currentEncounter } from "./run";
import { buy, sell, reroll, buyRelic, toggleFreeze } from "./shop";
import { takeBundle, skipDraft, offerMaxTier, DRAFT_SKIP_GOLD } from "./draft";
import { parseRunSave } from "./save";
import { Rng } from "../sim/rng";

export function reduce(state: GameState | null, action: Action): GameState | null {
  switch (action.type) {
    case "START":
      return startRun(action.heroId, action.seed);
    case "LOAD":
      // Seed or imported save: same validated path as loadRun. Garbage leaves
      // the current state untouched.
      return parseRunSave(action.state) ?? state;
    case "CHOOSE_RELIC": {
      if (!state) return state;
      const next = structuredClone(state);
      chooseRelic(next, action.relicId);
      return next;
    }
  }

  if (!state) return state;
  const next = structuredClone(state) as GameState;

  switch (action.type) {
    case "BUY": {
      const unit = next.shop[action.index];
      const ok = buy(next, action.index);
      if (ok) pushLog(next, `Bought ${unit?.templateId ?? "?"}`);
      else pushLog(next, "Buy failed");
      return next;
    }
    case "SELL": {
      const unit = next.board[action.index];
      const ok = sell(next, action.index);
      if (ok) pushLog(next, `Sold ${unit?.templateId ?? "?"}`);
      else pushLog(next, "Sell failed");
      return next;
    }
    case "MOVE_BOARD": {
      if (action.from < 0 || action.to < 0 || action.from >= next.board.length || action.to >= next.board.length) return next;
      const [item] = next.board.splice(action.from, 1);
      next.board.splice(action.to, 0, item);
      pushLog(next, `Reordered ${item.templateId}`);
      return next;
    }
    case "REROLL": {
      // instanceCounter grows with every generated unit, so each reroll gets a fresh
      // stream while the same seed and action sequence still replays identically.
      const enc = currentEncounter(next);
      const maxTier = offerMaxTier(enc?.row ?? 0);
      const ok = reroll(next, new Rng(next.seed + next.encounterIndex * 7 + next.instanceCounter * 131), maxTier);
      pushLog(next, ok ? "Rerolled shop" : "Reroll failed");
      return next;
    }
    case "FREEZE": {
      const ok = toggleFreeze(next);
      pushLog(next, ok ? (next.frozen ? "Froze the shop" : "Unfroze the shop") : "Freeze failed");
      return next;
    }
    case "BUY_RELIC": {
      const relicId = next.shopRelic;
      const ok = buyRelic(next);
      if (!ok) pushLog(next, "Relic buy failed");
      else if (relicId) pushLog(next, `Bought relic ${relicId}`);
      return next;
    }
    case "TAKE_BUNDLE": {
      // Relic first, then draft: the rules enforce the order, not just the UI.
      if (next.pendingRelics) return state;
      if (!takeBundle(next, action.index, action.replace)) return state;
      return next;
    }
    case "SKIP_DRAFT": {
      if (next.pendingRelics) return state;
      if (!skipDraft(next)) return state;
      pushLog(next, `Skipped the draft (+${DRAFT_SKIP_GOLD} gold)`);
      return next;
    }
    case "FIGHT":
      if (!canFight(next)) return state;
      resolveCurrentFight(next);
      return next;
    case "CHOOSE_NODE":
      return chooseNode(next, action.nodeId) ? next : state;
    default:
      return next;
  }
}
