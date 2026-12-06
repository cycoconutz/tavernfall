import { useState } from "react";
import type { Bundle } from "../game/draft";
import { DRAFT_SKIP_GOLD } from "../game/draft";
import { BOARD_SIZE } from "../game/state";
import type { UnitState } from "../sim/types";
import { UnitCard, UnitFace } from "./UnitCard";

interface DraftViewProps {
  bundles: Bundle[];
  board: UnitState[];
  /** Returns false when the take was rejected (a unit still has no room). */
  onTake: (index: number, replace: number[]) => boolean;
  onSkip: () => void;
}

/** Replacements a bundle needs before taking it, ignoring triple merges. */
function replaceNeed(board: UnitState[], bundle: Bundle): number {
  return Math.max(0, board.length + bundle.units.length - BOARD_SIZE);
}

/** The post-fight draft: pick a bundle, or replace board units to make room, or skip. */
export function DraftView({ bundles, board, onTake, onSkip }: DraftViewProps) {
  const [replaceFor, setReplaceFor] = useState<number | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [note, setNote] = useState<string | null>(null);

  const toggle = (index: number) => {
    setNote(null);
    setPicked((cur) => (cur.includes(index) ? cur.filter((i) => i !== index) : [...cur, index]));
  };

  const enterReplace = (index: number) => {
    setReplaceFor(index);
    setPicked([]);
    setNote(null);
  };

  const bundle = replaceFor === null ? null : bundles[replaceFor];
  const need = bundle ? replaceNeed(board, bundle) : 0;

  const confirm = () => {
    if (replaceFor === null) return;
    if (!onTake(replaceFor, picked)) setNote("Select one more unit to replace.");
  };

  return (
    <>
      <div className="map-heading">
        <h2>Choose a bundle</h2>
        <button onClick={onSkip}>Skip (+{DRAFT_SKIP_GOLD} gold)</button>
      </div>
      {note && <p className="map-note">{note}</p>}

      {bundle ? (
        <div className="card">
          <h3>
            {bundle.label}: replace {need} unit{need === 1 ? "" : "s"}
          </h3>
          <p className="muted">
            Pick units to remove and make room. Completing a triple may free a slot, so fewer can be enough.
          </p>
          <div className="row">
            {board.map((u, i) => (
              <button
                key={u.instanceId}
                className={`unit unit-pick${picked.includes(i) ? " selected" : ""}`}
                aria-pressed={picked.includes(i)}
                onClick={() => toggle(i)}
              >
                <UnitFace unit={u} />
              </button>
            ))}
            {board.length === 0 && <span className="muted">your board is empty</span>}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="primary" onClick={confirm}>
              Confirm
            </button>
            <button onClick={() => setReplaceFor(null)}>Cancel</button>
            <span className="muted">{picked.length} selected</span>
          </div>
        </div>
      ) : (
        <div className="grid">
          {bundles.map((b, i) => {
            const n = replaceNeed(board, b);
            return (
              <div key={i} className="card">
                <div className="row">
                  <strong>{b.label}</strong>
                  <span className="muted">{b.theme}</span>
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  {b.units.map((u) => (
                    <UnitCard key={u.instanceId} unit={u} />
                  ))}
                </div>
                <div className="row" style={{ marginTop: 8 }}>
                  <button
                    className="primary"
                    onClick={() => {
                      if (n > 0) enterReplace(i);
                      else if (!onTake(i, [])) setNote("This bundle does not fit. Select units to replace.");
                    }}
                  >
                    {n > 0 ? `Replace ${n}` : "Take"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
