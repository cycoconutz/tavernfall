import { useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { UnitState } from "../sim/types";
import { UnitFace } from "./UnitCard";

interface BoardProps {
  units: UnitState[];
  /** Instance id of the unit to pop in after a gain. */
  popUnit?: string | null;
  onMove: (from: number, to: number) => void;
  /** Sell is only offered at shop nodes. */
  onSell?: (index: number, e: ReactMouseEvent) => void;
  emptyHint?: string;
}

/** The player's board: drag to reorder, arrow buttons for touch, sell when allowed. */
export function Board({ units, popUnit = null, onMove, onSell, emptyHint = "empty" }: BoardProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  return (
    <div className="row">
      {units.map((u, i) => (
        <div
          key={u.instanceId}
          className={`unit${dragIndex === i ? " dragging" : ""}${
            dragIndex !== null && dragIndex !== i ? " drop-target" : ""
          }${popUnit === u.instanceId ? " anim-pop" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", String(i));
            setDragIndex(i);
          }}
          onDragEnd={() => setDragIndex(null)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const from = dragIndex ?? Number(e.dataTransfer.getData("text/plain"));
            if (!Number.isNaN(from) && from !== i) onMove(from, i);
            setDragIndex(null);
          }}
        >
          <UnitFace unit={u} />
          <div className="row">
            <button onClick={() => onMove(i, Math.max(0, i - 1))} disabled={i === 0}>
              Up
            </button>
            <button onClick={() => onMove(i, Math.min(units.length - 1, i + 1))} disabled={i === units.length - 1}>
              Down
            </button>
            {onSell && <button onClick={(e) => onSell(i, e)}>Sell</button>}
          </div>
        </div>
      ))}
      {units.length === 0 && <span className="muted">{emptyHint}</span>}
    </div>
  );
}
