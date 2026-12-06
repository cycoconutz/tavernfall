export type Action =
  | { type: "START"; heroId: string; seed: number }
  | { type: "BUY"; index: number }
  | { type: "SELL"; index: number }
  | { type: "MOVE_BOARD"; from: number; to: number }
  | { type: "REROLL" }
  | { type: "FREEZE" }
  | { type: "FIGHT" }
  | { type: "CHOOSE_NODE"; nodeId: string }
  | { type: "CHOOSE_RELIC"; relicId: string }
  | { type: "BUY_RELIC" }
  | { type: "TAKE_BUNDLE"; index: number; replace: number[] }
  | { type: "SKIP_DRAFT" }
  | { type: "LOAD"; state: string }; // JSON string of GameState
