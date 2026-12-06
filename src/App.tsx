import { useEffect, useReducer, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { reduce } from "./game/reducer";
import type { GameState } from "./game/state";
import type { Action } from "./game/actions";
import { currentEncounter, canFight, reachableNodes, REST_LOG, TREASURE_EMPTY_LOG } from "./game/run";
import { saveRun, loadRun, clearRun, encodeSeed, decodeSeed } from "./game/persist";
import { relicLabel, RELIC_PRICE } from "./game/relics";
import { heroPower, heroList } from "./game/heroes";
import { atShop, unitPrice, canGainUnit } from "./game/shop";
import { combat, cloneBoard } from "./sim/combat";
import { boardForCombat, combatFlagsForRelics } from "./game/modifiers";
import { Rng } from "./sim/rng";
import type { CombatEvent, UnitState } from "./sim/types";
import { Playback } from "./ui/Playback";
import { MapView } from "./ui/MapView";
import { Board } from "./ui/Board";
import { UnitCard } from "./ui/UnitCard";
import { DraftView } from "./ui/DraftView";
import { FxCanvas } from "./fx/FxCanvas";
import type { FxCanvasHandle } from "./fx/FxCanvas";
import { isMuted, sfx, toggleMute, warmUp } from "./game/audio";

function init(): GameState | null {
  return loadRun();
}

function reducer(state: GameState | null, action: Action): GameState | null {
  return reduce(state, action);
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, null, init);
  const [seedCode, setSeedCode] = useState<string | null>(null);
  const [popUnit, setPopUnit] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(!isMuted());
  const [showMap, setShowMap] = useState(false);
  // A shop node is resolved on entry, so it stays on screen until Leave is clicked.
  const [leftShop, setLeftShop] = useState<number | null>(null);
  const [playback, setPlayback] = useState<{
    log: CombatEvent[];
    player: UnitState[];
    enemy: UnitState[];
    outcome: "player" | "enemy" | "draw";
  } | null>(null);
  const appRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<FxCanvasHandle>(null);

  const encounterIndex = state?.encounterIndex ?? -1;

  // A fresh node closes any map peek opened during the previous one.
  useEffect(() => {
    setShowMap(false);
  }, [encounterIndex]);

  useEffect(() => {
    const warm = () => {
      warmUp();
      window.removeEventListener("pointerdown", warm);
    };
    window.addEventListener("pointerdown", warm);
    return () => window.removeEventListener("pointerdown", warm);
  }, []);

  /** Center of a DOM element in canvas-overlay coordinates. */
  function fxCenter(el: Element | null): { x: number; y: number } {
    const app = appRef.current;
    if (!el || !app) return { x: 0, y: 0 };
    const r = el.getBoundingClientRect();
    const a = app.getBoundingClientRect();
    return { x: r.left - a.left + r.width / 2, y: r.top - a.top + r.height / 2 };
  }

  function buyUnit(index: number, e: ReactMouseEvent) {
    if (!state) return;
    const unit = state.shop[index];
    const pos = fxCenter((e.currentTarget as HTMLElement).closest(".unit"));
    dispatch({ type: "BUY", index });
    sfx.buy();
    fxRef.current?.burst("puff", pos.x, pos.y, { count: 8, ttl: 0.5 });
    if (unit) {
      setPopUnit(unit.instanceId);
      window.setTimeout(
        () => setPopUnit((cur) => (cur === unit.instanceId ? null : cur)),
        600
      );
    }
  }

  function sellUnit(index: number, e: ReactMouseEvent) {
    if (!state) return;
    const pos = fxCenter((e.currentTarget as HTMLElement).closest(".unit"));
    dispatch({ type: "SELL", index });
    sfx.sell();
    sfx.coin();
    fxRef.current?.burst("coin", pos.x, pos.y, { count: 12, ttl: 0.8 });
    fxRef.current?.burst("spark", pos.x, pos.y, { count: 6, ttl: 0.4 });
  }

  /**
   * Try a bundle take. The reducer rejects it by returning the same state, so
   * the draft can say one more replacement is needed without cloning anything.
   */
  function takeBundle(index: number, replace: number[]): boolean {
    if (!state) return false;
    const next = reduce(state, { type: "TAKE_BUNDLE", index, replace });
    if (next === state) return false;
    dispatch({ type: "TAKE_BUNDLE", index, replace });
    return true;
  }

  function toggleSound() {
    const nowMuted = toggleMute();
    setSoundOn(!nowMuted);
    if (!nowMuted) {
      warmUp();
      sfx.tick();
    }
  }

  function fight() {
    const encNow = state && currentEncounter(state);
    if (!state || !encNow || !canFight(state)) return;
    warmUp();
    // The reducer resolves the fight itself; this pure recomputation with the
    // same inputs yields the identical log for the playback overlay.
    const playerCombat = boardForCombat(state);
    const enemyCombat = cloneBoard(encNow.enemy);
    const rng = new Rng(state.seed + state.encounterIndex * 101);
    const result = combat({
      player: playerCombat,
      enemy: enemyCombat,
      seed: Math.floor(rng.next() * 1e9),
      ...combatFlagsForRelics(state.relicIds)
    });
    setPlayback({
      log: result.log,
      player: playerCombat,
      enemy: enemyCombat,
      outcome: result.winner
    });
    dispatch({ type: "FIGHT" });
  }

  useEffect(() => {
    if (state) saveRun(state);
  }, [state]);

  function start(heroId: string) {
    const seed = seedCode ? decodeSeed(seedCode) : Math.floor(Math.random() * 1e9);
    dispatch({ type: "START", heroId, seed });
    setSeedCode(null);
  }

  function restart() {
    clearRun();
    window.location.reload();
  }

  if (!state) {
    return (
      <div className="app">
        <h1>Tavernfall</h1>
        <p className="muted">A single-player roguelite auto battler. Pick a hero to start a 15 minute run.</p>
        <div className="grid">
          {heroList().map((h) => (
            <div key={h.id} className="card">
              <img
                src={`${import.meta.env.BASE_URL}assets/hero_${h.id}.png`}
                alt={h.id}
                style={{ width: 96, height: 96, borderRadius: 8 }}
                onError={(e) => (e.currentTarget.style.display = "none")}
              />
              <h3>{h.name}</h3>
              <p className="muted">{heroPower(h.id)}</p>
              <button className="primary" onClick={() => start(h.id)}>
                Start run
              </button>
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <label className="muted">
            Seed code (optional):
            <input
              value={seedCode ?? ""}
              onChange={(e) => setSeedCode(e.target.value.toUpperCase())}
              placeholder="e.g. 5F3K9"
              style={{ marginLeft: 8 }}
            />
          </label>
        </div>
      </div>
    );
  }

  const enc = currentEncounter(state);
  const reachable = reachableNodes(state);
  const visitedIds = state.encounters.map((e) => e.nodeId);
  const currentId = enc?.nodeId ?? null;
  const playing = state.status === "playing";
  // Screen priority: end, relic, draft, map, shop, fight.
  const endScreen = !playing;
  const relicScreen = playing && !!state.pendingRelics;
  const draftScreen = playing && !relicScreen && !!state.pendingDraft;
  const shopOpen = playing && atShop(state) && leftShop !== state.encounterIndex;
  const mapScreen = playing && !relicScreen && !draftScreen && !shopOpen && reachable.length > 0;
  const fightScreen = playing && !relicScreen && !draftScreen && !!enc && canFight(state);
  // Rest and empty treasure nodes have no fight; their last log line says what happened.
  const lastLine = state.log[state.log.length - 1] ?? "";
  const nodeNote =
    playing && (lastLine.startsWith(REST_LOG) || lastLine.startsWith(TREASURE_EMPTY_LOG)) ? lastLine : null;

  return (
    <div className="app" ref={appRef}>
      <h1>Tavernfall</h1>
      <div className="row">
        <span className="stat">HP {state.health}/{state.maxHealth}</span>
        <span className="stat">Gold {state.gold}</span>
        <span className="stat">W{state.stats.wins}/L{state.stats.losses}</span>
        <span className="muted">seed {encodeSeed(state.seed)}</span>
        <button onClick={restart}>New run</button>
        <button onClick={toggleSound}>{soundOn ? "Sound: on" : "Sound: off"}</button>
      </div>

      {endScreen && (
        <div className="card">
          <h2>{state.status.toUpperCase()}</h2>
          <p>
            Final HP {state.health}, gold {state.gold}, W{state.stats.wins}/L{state.stats.losses}.
          </p>
        </div>
      )}

      {relicScreen && state.pendingRelics && (
        <div className="card">
          <h3>Choose a relic</h3>
          <p className="muted">Pick one to carry forward.</p>
          <div className="row">
            {state.pendingRelics.map((r) => (
              <button key={r} className="primary" onClick={() => dispatch({ type: "CHOOSE_RELIC", relicId: r })}>
                {relicLabel(r)}
              </button>
            ))}
          </div>
        </div>
      )}

      {draftScreen && state.pendingDraft && (
        <DraftView
          bundles={state.pendingDraft}
          board={state.board}
          onTake={takeBundle}
          onSkip={() => dispatch({ type: "SKIP_DRAFT" })}
        />
      )}

      {mapScreen && (
        <div className="card map-card">
          <div className="map-heading">
            <h2>Choose your path</h2>
            <span className="muted">
              {enc ? `Row ${enc.row + 1} of ${state.map.rows}` : `${state.map.rows} rows`} · boss: Marrowmaw
            </span>
          </div>
          {nodeNote && <p className="map-note">{nodeNote}</p>}
          <MapView
            map={state.map}
            visitedIds={visitedIds}
            currentId={currentId}
            reachableIds={reachable.map((n) => n.id)}
            onChoose={(nodeId) => dispatch({ type: "CHOOSE_NODE", nodeId })}
          />
        </div>
      )}

      {shopOpen && enc && (
        <>
          <div className="map-heading">
            <h2>{enc.label}</h2>
            <span className="muted">
              Row {enc.row + 1} of {state.map.rows} · shop
            </span>
            <button onClick={() => setLeftShop(state.encounterIndex)}>Leave shop</button>
          </div>

          <div className="card">
            <strong>Your board ({state.board.length}/7)</strong>
            <Board
              units={state.board}
              popUnit={popUnit}
              onMove={(from, to) => dispatch({ type: "MOVE_BOARD", from, to })}
              onSell={sellUnit}
              emptyHint="empty, buy units below"
            />
          </div>

          <div className="card">
            <div className="row">
              <strong>Shop</strong>
              <button onClick={() => dispatch({ type: "REROLL" })}>Reroll (-1)</button>
              <button onClick={() => dispatch({ type: "FREEZE" })}>{state.frozen ? "Unfreeze" : "Freeze"}</button>
            </div>
            <div className="row" style={{ marginTop: 8 }}>
              {state.shop.map((u, i) => {
                const price = unitPrice(state, u);
                return (
                  <UnitCard key={u.instanceId} unit={u}>
                    <button
                      onClick={(e) => buyUnit(i, e)}
                      disabled={state.gold < price || !canGainUnit(state, u)}
                    >
                      Buy ({price})
                    </button>
                  </UnitCard>
                );
              })}
              {state.shop.length === 0 && <span className="muted">shop empty, reroll</span>}
            </div>
          </div>

          <div className="card">
            <strong>Relic for sale</strong>
            {state.shopRelic ? (
              <div className="row" style={{ marginTop: 8 }}>
                <span>{relicLabel(state.shopRelic)}</span>
                <button
                  className="primary"
                  onClick={() => dispatch({ type: "BUY_RELIC" })}
                  disabled={state.gold < RELIC_PRICE}
                >
                  Buy relic ({RELIC_PRICE})
                </button>
              </div>
            ) : (
              <p className="muted">Nothing left to sell.</p>
            )}
          </div>
        </>
      )}

      {fightScreen && enc && (
        <>
          <div className="map-heading">
            <h2>{enc.label}</h2>
            <span className="muted">
              Row {enc.row + 1} of {state.map.rows} · {enc.kind} fight
            </span>
            <button aria-pressed={showMap} onClick={() => setShowMap((open) => !open)}>
              {showMap ? "Hide map" : "Map"}
            </button>
          </div>

          {showMap && (
            <div className="card map-card map-peek">
              <MapView
                map={state.map}
                visitedIds={visitedIds}
                currentId={currentId}
                reachableIds={[]}
                readOnly
              />
            </div>
          )}

          <div className="card">
            <strong>Enemy board</strong>
            <div className="row">
              {enc.enemy.map((u, i) => (
                <UnitCard key={`${u.instanceId}-${i}`} unit={u} />
              ))}
              {enc.enemy.length === 0 && <span className="muted">none</span>}
            </div>
          </div>

          <div className="card">
            <strong>Your board ({state.board.length}/7)</strong>
            <Board
              units={state.board}
              popUnit={popUnit}
              onMove={(from, to) => dispatch({ type: "MOVE_BOARD", from, to })}
              emptyHint="empty"
            />
          </div>

          <div className="row">
            <button className="primary" onClick={fight} disabled={!canFight(state)}>
              {state.nodeResult === "draw" ? "Rematch" : "Fight"}
            </button>
          </div>
        </>
      )}

      {playing && (
        <div className="card">
          <strong>Log</strong>
          <div className="log">
            {state.log.map((l, i) => (
              <div key={i}>{l}</div>
            ))}
          </div>
          {state.lastFight.length > 0 && (
            <div className="log" style={{ marginTop: 8 }}>
              <strong>Last fight:</strong>
              {state.lastFight.map((l, i) => (
                <div key={i}>{l}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {playing && !relicScreen && !draftScreen && !mapScreen && !shopOpen && !fightScreen && (
        <div className="card">
          <p className="muted">This node is resolved. No next node was found.</p>
        </div>
      )}

      {playback && (
        <Playback
          log={playback.log}
          player={playback.player}
          enemy={playback.enemy}
          outcome={playback.outcome}
          onDone={() => setPlayback(null)}
        />
      )}

      <FxCanvas ref={fxRef} />
    </div>
  );
}
