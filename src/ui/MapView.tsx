import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { findNode, MAP_LANES } from "../game/map";
import type { MapNode, NodeKind, RunMap } from "../game/map";

const KIND_GLYPH: Record<NodeKind, string> = {
  common: "C",
  elite: "E",
  rest: "R",
  treasure: "T",
  shop: "S",
  boss: "B"
};

const KIND_LABEL: Record<NodeKind, string> = {
  common: "Common fight",
  elite: "Elite fight",
  rest: "Rest",
  treasure: "Treasure",
  shop: "Shop",
  boss: "Boss fight"
};

const LEGEND: { kind: NodeKind; label: string }[] = [
  { kind: "common", label: "Common" },
  { kind: "elite", label: "Elite" },
  { kind: "rest", label: "Rest" },
  { kind: "treasure", label: "Treasure" },
  { kind: "shop", label: "Shop" },
  { kind: "boss", label: "Boss: Marrowmaw" }
];

interface MapViewProps {
  map: RunMap;
  /** Node ids entered so far, in order. */
  visitedIds?: string[];
  /** The node the player currently stands on, if any. */
  currentId?: string | null;
  /** Node ids the player may enter next. */
  reachableIds?: string[];
  onChoose?: (nodeId: string) => void;
  /** Render the map as a preview: no buttons, no pulse. */
  readOnly?: boolean;
}

const LANE_NAMES = ["far left", "left", "right", "far right"];

/** Row is 1-based for people; the lane tells two nodes in one row apart. */
function ariaLabel(node: MapNode, state?: string): string {
  const label = KIND_LABEL[node.kind];
  const base =
    node.kind === "boss"
      ? `${label}, Marrowmaw, row ${node.row + 1}`
      : `${label}, row ${node.row + 1}, ${LANE_NAMES[node.col] ?? `lane ${node.col + 1}`}`;
  return state ? `${base}, ${state}` : base;
}

/**
 * The act map, drawn inline as SVG. Row 0 sits at the bottom and the boss at
 * the top. The viewBox follows the measured box so lanes spread across the
 * card at any width while the height stays fixed.
 */
export function MapView({
  map,
  visitedIds = [],
  currentId = null,
  reachableIds = [],
  onChoose,
  readOnly = false
}: MapViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 720, h: 420 });

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      if (w <= 0 || h <= 0) return;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const width = Math.max(size.w, 260);
  const height = Math.max(size.h, 280);
  const compact = width < 480;
  const padX = compact ? 24 : 40;
  const padTop = compact ? 40 : 44;
  const padBottom = compact ? 24 : 26;
  const nodeR = compact ? 13 : 15;
  const bossR = compact ? 20 : 24;
  const spanY = height - padTop - padBottom;

  const xFor = (col: number) => padX + (col / (MAP_LANES - 1)) * (width - padX * 2);
  const yFor = (row: number) => height - padBottom - (row / (map.rows - 1)) * spanY;

  const visited = new Set(visitedIds);
  const reachable = new Set(readOnly ? [] : reachableIds);

  // Highlight only edges really walked: consecutive visited nodes joined by a link.
  const walked = new Set<string>();
  for (let i = 1; i < visitedIds.length; i++) {
    const from = findNode(map, visitedIds[i - 1]!);
    const to = visitedIds[i];
    if (from && to && from.next.includes(to)) walked.add(`${from.id}->${to}`);
  }

  const choose = (node: MapNode) => {
    if (readOnly || !reachable.has(node.id)) return;
    onChoose?.(node.id);
  };

  const onKeyDown = (node: MapNode) => (event: ReactKeyboardEvent<SVGGElement>) => {
    if (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar") return;
    event.preventDefault();
    choose(node);
  };

  return (
    <div className="map-view">
      <div className="map-figure" ref={wrapRef}>
        <svg
          className={`map-svg${readOnly ? " map-readonly" : ""}`}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label="Act map"
        >
          <g className="map-edges">
            {map.nodes.flatMap((node) =>
              node.next.map((nextId) => {
                const target = findNode(map, nextId);
                if (!target) return null;
                const isWalked = walked.has(`${node.id}->${nextId}`);
                return (
                  <line
                    key={`${node.id}-${nextId}`}
                    className={`map-edge${isWalked ? " is-walked" : ""}`}
                    x1={xFor(node.col)}
                    y1={yFor(node.row)}
                    x2={xFor(target.col)}
                    y2={yFor(target.row)}
                  />
                );
              })
            )}
          </g>

          <g className="map-nodes">
            {map.nodes.map((node) => {
              const isVisited = visited.has(node.id);
              const isCurrent = node.id === currentId;
              const isReachable = reachable.has(node.id);
              const isFuture = !isVisited && !isCurrent && !isReachable;
              const r = node.kind === "boss" ? bossR : nodeR;
              const x = xFor(node.col);
              const y = yFor(node.row);
              const classes = [
                "map-node",
                `is-${node.kind}`,
                isVisited ? "is-visited" : "",
                isCurrent ? "is-current" : "",
                isReachable ? "is-reachable" : "",
                isFuture ? "is-future" : ""
              ]
                .filter(Boolean)
                .join(" ");

              return (
                <g
                  key={node.id}
                  className={classes}
                  transform={`translate(${x} ${y})`}
                  tabIndex={isReachable ? 0 : undefined}
                  role={isReachable ? "button" : "img"}
                  aria-label={ariaLabel(
                    node,
                    isReachable ? undefined : isCurrent ? "you are here" : isVisited ? "visited" : "not reachable yet"
                  )}
                  onClick={isReachable ? () => choose(node) : undefined}
                  onKeyDown={isReachable ? onKeyDown(node) : undefined}
                >
                  {isReachable && <circle className="map-node-halo" r={r + 8} />}
                  {isCurrent && <circle className="map-node-current" r={r + 6} />}
                  <circle className="map-node-body" r={r} />
                  <text
                    className="map-node-glyph"
                    textAnchor="middle"
                    dominantBaseline="central"
                    style={{ fontSize: node.kind === "boss" ? (compact ? 16 : 18) : compact ? 11 : 12 }}
                  >
                    {KIND_GLYPH[node.kind]}
                  </text>
                  {node.kind === "boss" && (
                    <text className="map-boss-label" y={-(r + 9)} textAnchor="middle">
                      Marrowmaw
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      <div className="map-legend">
        {LEGEND.map((item) => (
          <span className="map-legend-item" key={item.kind}>
            <span className={`map-key map-key-${item.kind}`} aria-hidden="true" />
            {item.label}
          </span>
        ))}
      </div>
    </div>
  );
}
