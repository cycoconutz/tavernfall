import type { ReactNode } from "react";
import type { Keyword, UnitState } from "../sim/types";
import { BOSS_TEMPLATES, findTemplate } from "../game/units";

const KEYWORD_LABEL: Record<Keyword, string> = {
  taunt: "Taunt",
  divineShield: "Shield",
  poison: "Poison",
  reborn: "Reborn"
};

/** Spawn tokens have no template; they fall back to their id. */
function templateFor(id: string) {
  return findTemplate(id) ?? BOSS_TEMPLATES.find((t) => t.id === id);
}

/** Art, name and stats of one unit. Shared by the board, shop, draft and enemy preview. */
export function UnitFace({ unit }: { unit: UnitState }) {
  const template = templateFor(unit.templateId);
  const name = template?.name ?? unit.templateId;
  return (
    <>
      <img
        src={`${import.meta.env.BASE_URL}assets/${unit.templateId}.png`}
        alt={name}
        onError={(e) => (e.currentTarget.style.display = "none")}
      />
      <div className="unit-name">
        {unit.golden ? "★ " : ""}
        {name}
      </div>
      <div className="muted">
        {template ? `T${template.tier} · ` : ""}
        {unit.attack}/{unit.health}
      </div>
      {unit.keywords.length > 0 && (
        <div className="unit-keywords">{unit.keywords.map((k) => KEYWORD_LABEL[k]).join(", ")}</div>
      )}
    </>
  );
}

interface UnitCardProps {
  unit: UnitState;
  className?: string;
  /** Action buttons shown under the stats. */
  children?: ReactNode;
}

/** A unit card with no behaviour of its own; callers wrap it in buttons or drag handles. */
export function UnitCard({ unit, className = "", children }: UnitCardProps) {
  return (
    <div className={`unit ${className}`.trim()}>
      <UnitFace unit={unit} />
      {children ? <div className="row">{children}</div> : null}
    </div>
  );
}
