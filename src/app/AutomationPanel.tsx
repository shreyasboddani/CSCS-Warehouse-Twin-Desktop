import { formatFeet } from "../domain/units";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./service";
import { mobileRobots } from "../domain/design";
import { hasParcelDemo, runsParcelFlow } from "../domain/automation";
import type { AutomationCommand } from "../domain/automation";
import type { Warehouse } from "../domain/warehouse";

export type SimulationUpdate = Pick<Warehouse, "id" | "version" | "updatedAt" | "automation"> &
  Partial<Pick<Warehouse, "events">>;

export function AutomationPanel({
  warehouse,
  onChange,
  onSimulation,
  rehearsal,
  suspended,
}: {
  warehouse: Warehouse;
  onChange: (warehouse: Warehouse) => void;
  onSimulation: (simulation: SimulationUpdate) => void;
  rehearsal?: number;
  suspended?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [priority, setPriority] = useState(3);
  const { modules, conveyors, fixturesById } = useMemo(() => {
    const fixtures = warehouse.config.design?.floors.flatMap((f) =>
      f.modules.map((m) => ({ ...m, floorName: f.name }))) ?? [];
    return {
      modules: fixtures.filter((m) => mobileRobots.includes(m.kind as (typeof mobileRobots)[number])),
      conveyors: fixtures.filter(runsParcelFlow),
      fixturesById: new Map(fixtures.map(fixture => [fixture.id, fixture])),
    };
  }, [warehouse.config.design]);
  const state = warehouse.automation;
  const [toteLabel, setToteLabel] = useState("Test tote");
  const [parcelType, setParcelType] = useState<"standard" | "no-read" | "irregular">("standard");
  const [correctedCode, setCorrectedCode] = useState("");
  const [playing, setPlaying] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<AutomationCommand | null>(null);
  const revision = useRef(warehouse.version);
  async function command(command: AutomationCommand, automatic = false) {
    if (inFlight.current) {
      if (!automatic) pending.current = command;
      return;
    }
    inFlight.current = true;
    if (!automatic) {
      setBusy(true);
      setError("");
    }
    try {
      const result = await api<{ simulation: SimulationUpdate }>(
        `/warehouses/${warehouse.id}/automation?response=simulation`,
        "POST",
        { version: Math.max(warehouse.version, revision.current), command },
      );
      revision.current = result.simulation.version;
      onSimulation(result.simulation);
      if (command.type === "demo-run") setPlaying(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Simulation command failed.");
      setPlaying(false);
    } finally {
      inFlight.current = false;
      if (!automatic) setBusy(false);
      const next = pending.current;
      pending.current = null;
      if (next) void nextStep.current(next);
    }
  }
  const nextStep = useRef(command);
  useEffect(() => { nextStep.current = command; });
  const canPlay = !!state && !state.paused;
  const hasWork = !!state && (state.totes.some((tote) => tote.status !== "Delivered") ||
    state.missions.some((mission) => mission.status === "Queued" || mission.status === "Running") ||
    state.robots.some((robot) => robot.charging));
  useEffect(() => {
    if (suspended || !playing || !canPlay || !hasWork) return;
    const timer = window.setInterval(() => void nextStep.current({ type: "step", seconds: 1 }, true), 1000);
    return () => window.clearInterval(timer);
  }, [playing, canPlay, hasWork, suspended]);
  const requested = useRef(0);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!rehearsal || rehearsal === requested.current) return;
    requested.current = rehearsal;
    if (panel.current) panel.current.open = true;
    nextStep.current({ type: "demo-run" });
  }, [rehearsal]);
  if (!modules.length && !conveyors.length) return null;
  return (
    <details className="automation-panel" id="automation-lab" ref={panel}>
      <summary>
        <span>Automation lab</span>
        <span className="pill">
          LOCAL SIMULATION · {modules.length} ROBOTS · {conveyors.length}{" "}
          CONVEYORS
        </span>
      </summary>
      <div className="automation-content">
        <div className="automation-intro">
          <div>
            <h2>Rehearse your saved routes</h2>
            <p>
              Queue route circuits, inspect traffic holds and test charging.
              Each open route returns along the same waypoints. This simulation
              does not move inventory or control real equipment.
            </p>
          </div>
          <strong>
            {(state?.elapsed || 0).toFixed(1)}s <small>simulation clock</small>
          </strong>
        </div>
        <fieldset disabled={busy} className="automation-controls">
          {hasParcelDemo(warehouse.config) && (
            <button className="button small" onClick={() => void command({ type: "demo-run" })}>Run demo scenario</button>
          )}
          <button
            className="button secondary small"
            onClick={() => void command({ type: "reset" })}
          >
            {state ? "Reset simulation" : "Initialize simulation"}
          </button>
          {state && (
            <>
              <button
                className="button small"
                onClick={() =>
                  void command({ type: "pause", paused: !state.paused })
                }
              >
                {state.paused ? "Resume simulation" : "Pause simulation"}
              </button>
              {[1, 10, 30].map((seconds) => (
                <button
                  key={seconds}
                  className="button secondary small"
                  disabled={state.paused}
                  onClick={() => void command({ type: "step", seconds })}
                >
                  Advance {seconds}s
                </button>
              ))}
              <button className="button secondary small" disabled={state.paused || !hasWork} aria-pressed={playing && hasWork}
                onClick={() => setPlaying((value) => !value)}>
                {playing && hasWork ? "Stop autoplay" : "Play simulation"}
              </button>
            </>
          )}
          <label>
            Queue priority{" "}
            <select
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
            >
              {[1, 2, 3, 4, 5].map((p) => (
                <option key={p} value={p}>
                  {p}
                  {p === 5 ? " · highest" : p === 1 ? " · lowest" : ""}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
        {error && (
          <div className="error-box" role="alert">
            {error}{" "}
            <button
              className="button small secondary"
              onClick={() =>
                void api<{ warehouse: Warehouse }>(
                  `/warehouses/${warehouse.id}`,
                )
                  .then((r) => {
                    onChange(r.warehouse);
                    setError("");
                  })
                  .catch((e: Error) => setError(e.message))
              }
            >
              Reload warehouse
            </button>
          </div>
        )}
        <div className="automation-robots">
          {modules.map((m) => {
            const robot = state?.robots.find((r) => r.id === m.id);
            return (
              <article key={m.id} className="automation-robot">
                <div>
                  <strong>{m.label}</strong>
                  <small>
                    {m.floorName} · {m.kind} · {m.route.length} waypoints
                  </small>
                </div>
                <span className="pill">
                  {robot?.status || "Not initialized"}
                </span>
                {robot && (
                  <>
                    <p>
                      {formatFeet(robot.x)}, {formatFeet(robot.z)} ft ·{" "}
                      <strong>{robot.battery.toFixed(1)}% battery</strong>
                    </p>
                    <progress
                      max={100}
                      value={robot.battery}
                      aria-label={`${m.label} simulated battery`}
                    />
                    <p className="automation-reason">
                      {robot.reason ||
                        (state?.paused
                          ? "Simulation paused."
                          : robot.status === "Running"
                            ? "Executing a saved route circuit."
                            : "Ready for a queued route circuit.")}
                    </p>
                  </>
                )}
                <div className="automation-controls">
                  <button
                    disabled={busy || !state || m.route.length < 2}
                    onClick={() =>
                      void command({ type: "enqueue", robotId: m.id, priority })
                    }
                  >
                    Queue circuit
                  </button>
                  <button
                    disabled={busy || !robot}
                    onClick={() =>
                      robot &&
                      void command({
                        type: "enable",
                        robotId: m.id,
                        enabled: !robot.enabled,
                      })
                    }
                  >
                    {robot?.enabled ? "Pause robot" : "Enable robot"}
                  </button>
                  <button
                    disabled={busy || !robot || robot.charging}
                    onClick={() =>
                      void command({ type: "charge", robotId: m.id })
                    }
                  >
                    Charge at station
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        {state && (
          <div className="automation-queue">
            <h3>Mission queue</h3>
            {!state.missions.length && (
              <p>
                No circuits queued. Draw routes in the editor, then queue a
                circuit above.
              </p>
            )}
            {[...state.missions].reverse().map((m) => (
              <div key={m.id}>
                <code>{m.id.slice(0, 8)}</code>
                <span>{modules.find((r) => r.id === m.robotId)?.label}</span>
                <span>Priority {m.priority}</span>
                <strong>{m.status}</strong>
                {m.load && (
                  <small>{m.load.droppedAt !== undefined ? "Load delivered" :
                    m.load.pickedAt !== undefined ? "Carrying load" : "Awaiting pickup"} ·{" "}
                    {fixturesById.get(m.load.targetId)?.label}</small>
                )}
                {["Running", "Queued"].includes(m.status) && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void command({ type: "cancel", missionId: m.id })
                    }
                  >
                    Cancel
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {!!conveyors.length && (
          <section className="automation-conveyors">
            <h3>Parcel stations & handoffs</h3>
            <p className="automation-note">
              Parcels wait for a clear receiving zone, pass through sensors and scanners, then follow the configured divert.
            </p>
            <label>
              Virtual tote label{" "}
              <input
                maxLength={80}
                value={toteLabel}
                onChange={(e) => setToteLabel(e.target.value)}
              />
            </label>
            <label>Parcel type
              <select value={parcelType} onChange={(event) => setParcelType(event.target.value as typeof parcelType)}>
                <option value="standard">Standard barcode</option>
                <option value="no-read">Unreadable label</option>
                <option value="irregular">Oversized parcel</option>
              </select>
            </label>
            <div className="automation-robots">
              {conveyors.map((m) => {
                const equipment = state?.equipment.find((e) => e.id === m.id);
                return (
                  <article key={m.id} className="automation-robot">
                    <strong>{m.label}</strong>
                    <small>
                      {m.floorName} · {m.kind} →{" "}
                      {(m.targetId && fixturesById.get(m.targetId)?.label) ||
                        "Destination not set"}
                    </small>
                    <p>
                      {state?.totes.filter(
                        (t) =>
                          t.equipmentId === m.id && t.status !== "Delivered",
                      ).length || 0}{" "}
                      / 4 buffer slots ·{" "}
                      {equipment
                        ? equipment.enabled
                          ? "Ready"
                          : "Paused"
                        : "Not initialized"}
                    </p>
                    <div className="automation-controls">
                      <button
                        disabled={busy || !state || !toteLabel.trim()}
                        onClick={() =>
                          void command({
                            type: "tote",
                            equipmentId: m.id,
                            label: toteLabel,
                            barcode: parcelType === "no-read" ? undefined : toteLabel,
                            length: parcelType === "irregular" ? .83 : .28,
                          })
                        }
                      >
                        Inject virtual tote
                      </button>
                      <button
                        disabled={busy || !equipment}
                        onClick={() =>
                          equipment &&
                          void command({
                            type: "equipment",
                            equipmentId: m.id,
                            enabled: !equipment.enabled,
                          })
                        }
                      >
                        {equipment?.enabled
                          ? "Pause conveyor"
                          : "Resume conveyor"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
            {state && (
              <>
              <div className="connection-metrics" aria-label="Simulated throughput">
                <span>{state.totes.filter(tote => tote.parcel?.read === "Read").length} barcode reads</span>
                <span>{state.totes.filter(tote => tote.parcel?.route === "Exception" && tote.status === "Delivered").length} held for review</span>
                <span>{state.totes.filter(tote => tote.parcel?.route === "Irregular" && tote.status === "Delivered").length} oversized delivered</span>
              </div>
              {state.totes.some(tote => tote.parcel?.route === "Exception" && tote.status === "Delivered") && (
                <label>Replacement barcode<input maxLength={60} value={correctedCode} onChange={(event) => setCorrectedCode(event.target.value)} /></label>
              )}
              <div className="automation-queue" aria-label="Parcel tracking">
                {[...state.totes].reverse().map((t) => (
                  <div key={t.id}>
                    <code>{t.id.slice(0, 8)}</code>
                    <span>
                      {t.label} ·{" "}
                      {fixturesById.get(t.equipmentId)?.label}
                      {t.parcel && ` · ${t.parcel.read}`}
                      {t.parcel?.route && ` · ${t.parcel.route}`}
                    </span>
                    <strong>{t.status}</strong>
                    <span>{t.reason}</span>
                    {t.parcel?.route === "Exception" && t.status === "Delivered" && (
                      <button className="button secondary small" disabled={busy || !correctedCode.trim()} onClick={() => {
                        void command({ type: "relabel", toteId: t.id, barcode: correctedCode });
                      }}>Relabel and re-induct</button>
                    )}
                  </div>
                ))}
              </div>
              </>
            )}
          </section>
        )}
        <p className="automation-note">
          Fixed time steps, conservative robot footprints and priority ordering.
          Traffic holds can require route edits; no automatic deadlock recovery.
          Battery consumption and charge rates are illustrative. Vendor
          telemetry, physical equipment handshakes and SCOTI adapters require a
          supported connection.
        </p>
      </div>
    </details>
  );
}
