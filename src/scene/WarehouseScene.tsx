import { loadWarehouseModels } from "./warehouseModels";
import type { WarehouseModels } from "./warehouseModels";
import { formatFeet } from "../domain/units";
import { useEffect, useMemo, useRef, useState } from "react";
import { createWarehouseScene } from "./createWarehouseScene";
import type { ShellView, ViewMode } from "./createWarehouseScene";
import { FloorPlan } from "../app/FloorPlan";
import { generateLayout } from "../domain/warehouse";
import type { ItemMasterEntry } from "../domain/itemMaster";
import type { WarehouseConfig, OperationalRecord } from "../domain/warehouse";
import type { AutomationState } from "../domain/automation";
export type { ViewMode } from "./createWarehouseScene";
declare global {
  interface Window {
    warehouseDesktop?: {
      renderView: (model: ArrayBuffer) => Promise<"saved" | "canceled">;
      saveWarehouse: (filename: string, bytes: ArrayBuffer) => Promise<"saved" | "canceled">;
    };
  }
}
const emptyRecords: OperationalRecord[] = [];
type Graphics = "auto" | "studio" | "efficient";
let desktopGraphics: Graphics | undefined;
type Props = {
  automation?: AutomationState;
  config: WarehouseConfig;
  records?: OperationalRecord[];
  itemMaster?: ItemMasterEntry[];
  selected?: string;
  focus?: string;
  initialFloorId?: string;
  initialQuality?: Graphics;
  mode?: ViewMode;
  onSelect?: (id: string) => void;
  compact?: boolean;
  designPreview?: boolean;
  onModelReady?: (exporter: (() => Promise<Blob>) | null) => void;
  onModeChange?: (mode: ViewMode) => void;
};
export default function WarehouseScene({
  automation,
  config,
  records = emptyRecords,
  itemMaster,
  selected,
  focus,
  initialFloorId,
  initialQuality = "auto",
  mode = "orbit",
  onSelect,
  compact = false,
  designPreview = false,
  onModelReady,
  onModeChange,
}: Props) {
  const host = useRef<HTMLDivElement>(null),
    controller = useRef<ReturnType<typeof createWarehouseScene> | null>(null);
  const callbacks = useRef({ onSelect, onModelReady, onModeChange });
  const [failed, setFailed] = useState(false),
    [hover, setHover] = useState("");
  const [rendering, setRendering] = useState(false);
  const [renderMessage, setRenderMessage] = useState("");
  const [models, setModels] = useState<WarehouseModels | null | undefined>(compact ? null : undefined);
  useEffect(() => {
    if (compact) return;
    let mounted = true;
    void loadWarehouseModels().then((value) => { if (mounted) setModels(value); });
    return () => { mounted = false; };
  }, [compact]);
  const [attempt, setAttempt] = useState(0);
  const [quality, setQuality] = useState<Graphics>(() => desktopGraphics ?? initialQuality);
  function selectGraphics(value: Graphics) {
    setQuality(value);
    if (window.warehouseDesktop) desktopGraphics = value;
  }
  const [exterior, setExterior] = useState<ShellView>("cutaway");
  const [floorId, setFloorId] = useState(initialFloorId || "");
  const [aisleNumber, setAisleNumber] = useState("");
  const aisleOptions = useMemo(() => config.design
    ? [...new Set(config.design.floors.filter((floor) => !floorId || floor.id === floorId)
      .flatMap((floor) => floor.modules.filter((module) => module.kind === "aisle").map((module) => module.number)))].sort((a,b) => a-b)
    : Array.from({ length: config.aisles }, (_, index) => index + 1), [config, floorId]);
  const target = selected || (focus === "aisle-view" && aisleNumber ? focus + ":" + aisleNumber : focus);
  useEffect(() => {
    queueMicrotask(() => setFloorId(initialFloorId || ""));
  }, [initialFloorId]);
  const selectedFloor = useMemo(
    () => selected && config.design ? generateLayout(config).locations.find((l) => l.id === selected)?.floorId : undefined,
    [config, selected],
  );
  const [inspectedId, setInspectedId] = useState("");
  const inspected = config.design?.floors
    .flatMap((f) => f.modules.map((m) => ({ ...m, floorName: f.name })))
    .find((m) => m.id === inspectedId);
  useEffect(() => {
    callbacks.current = { onSelect, onModelReady, onModeChange };
  }, [onSelect, onModelReady, onModeChange]);
  useEffect(() => {
    if (!host.current || models === undefined) return;
    try {
      const instance = createWarehouseScene(host.current, {
        config,
        records,
        itemMaster,
        models: models || undefined,
        compact,
        designPreview,
        quality,
        onSelect: (id) => {
          if (id.startsWith("module:")) setInspectedId(id.slice(7));
          else {
            setInspectedId("");
            callbacks.current.onSelect?.(id);
          }
        },
        onHover: setHover,
        onError: () => setFailed(true),
        onExitWalk: () => callbacks.current.onModeChange?.("orbit"),
      });
      controller.current = instance;
      queueMicrotask(() => setFailed(false));
      callbacks.current.onModelReady?.(instance.exportModel);
      return () => {
        instance.dispose();
        controller.current = null;
        callbacks.current.onModelReady?.(null);
      };
    } catch (error) {
      console.error("Warehouse renderer unavailable", error);
      queueMicrotask(() => setFailed(true));
    }
  }, [config, records, itemMaster, models, compact, designPreview, attempt, quality]);
  useEffect(() => {
    controller.current?.setAutomation(automation);
  }, [automation, config, records, itemMaster, models, compact, designPreview, attempt, quality]);
  useEffect(() => {
    controller.current?.focus(target, mode, floorId || undefined);
  }, [target, mode, config, records, itemMaster, models, attempt, floorId, quality]);
  useEffect(() => {
    controller.current?.setExterior(exterior);
  }, [exterior, config, records, itemMaster, models, attempt, quality]);
  async function renderCurrentView() {
    const scene = controller.current;
    const desktop = window.warehouseDesktop;
    if (!scene || !desktop || rendering) return;
    setRendering(true);
    setRenderMessage("");
    try {
      const model = await scene.exportModel("viewport");
      const result = await desktop.renderView(await model.arrayBuffer());
      if (result === "saved") setRenderMessage("Ray-traced PNG saved.");
    } catch (error) {
      setRenderMessage(error instanceof Error ? error.message : "Could not render this view.");
    } finally {
      setRendering(false);
    }
  }
  return (
    <div className="scene-wrapper">
      <div
        className="scene-canvas"
        ref={host}
        aria-label="Interactive warehouse. In Walk mode use WASD to move, the arrow keys or drag to look, and Space to jump. Click a location to inspect it."
      />
      {models === undefined && <div className="loading-scene">Loading 3D assets…</div>}
      {failed && (
        <div className="scene-fallback">
          <strong>Warehouse plan</strong>
          <p>
            3D is unavailable on this device. Use the location directory to
            inspect and edit records.
          </p>
          <button
            className="button small"
            onClick={() => setAttempt((v) => v + 1)}
          >
            Retry 3D
          </button>
          <FloorPlan config={config} records={records} onSelect={onSelect} />
        </div>
      )}
      {!compact && !failed && (
        <>
          <div className="scene-quality-control">
            <label>
              Graphics
              <select value={quality} onChange={(e) => selectGraphics(e.target.value as Graphics)}>
                <option value="auto">Automatic</option>
                <option value="studio">Studio detail</option>
                <option value="efficient">Performance</option>
              </select>
            </label>
            <button type="button" disabled={models === undefined} onClick={() => controller.current?.fitView()}>
              Fit view
            </button>
            {window.warehouseDesktop && !designPreview && (
              <>
                <button type="button" disabled={rendering || models === undefined}
                  title="Save this camera view as a ray-traced PNG with Blender Cycles"
                  onClick={() => void renderCurrentView()}>
                  {rendering ? "Preparing render…" : "Ray-trace this view"}
                </button>
                {renderMessage && <span role="status">{renderMessage}</span>}
              </>
            )}
          </div>
          {inspected && (
            <div className="scene-equipment-card">
              <button
                aria-label="Close equipment details"
                onClick={() => setInspectedId("")}
              >
                ×
              </button>
              <strong>{inspected.label}</strong>
              <p>
                {inspected.floorName} · {inspected.kind}
              </p>
              <dl>
                <dt>Position</dt>
                <dd>
                  {formatFeet(inspected.x)}, {formatFeet(inspected.z)} ft
                </dd>
                <dt>Task</dt>
                <dd>{inspected.task}</dd>
                <dt>Route</dt>
                <dd>{inspected.route.length} waypoints</dd>
                <dt>Connections</dt>
                <dd>
                  {inspected.sourceId ? "Source assigned" : "No source"} ·{" "}
                  {inspected.targetId
                    ? "Destination assigned"
                    : "No destination"}
                </dd>
              </dl>
              <small>Planning configuration · edit in the 2D studio</small>
            </div>
          )}
          {config.design && (
            <label className="scene-floor-control">
              View floor
              <select
                aria-label="View warehouse floor"
                value={selectedFloor || floorId}
                onChange={(e) => {
                  setFloorId(e.target.value);
                  callbacks.current.onSelect?.("");
                }}
              >
                <option value="">All floors</option>
                {config.design.floors.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="scene-hover">
            {hover ? (
              <>
                <span className="dot" />
                <code>{hover}</code>
                <span>Click to inspect</span>
              </>
            ) : mode === "walk" ? (
              <span>Click the floor to walk there</span>
            ) : null}
          </div>
          <div className="shell-toggle" role="group" aria-label="Building visibility">
            {([
              ["cutaway", "Cutaway"], ["building", "Complete building"],
              ["roofless", "Roof off"], ["open", "No walls"],
            ] as const).map(([value, label]) => (
              <button key={value} className={exterior === value ? "active" : ""}
                aria-pressed={exterior === value} onClick={() => setExterior(value)}>{label}</button>
            ))}
            {mode === "orbit" && (
              <button className={exterior === "yard" ? "active" : ""} aria-pressed={exterior === "yard"}
                onClick={() => { callbacks.current.onSelect?.(""); setExterior("yard"); }}>
                Loading yard
              </button>
            )}
            {focus === "aisle-view" && !selected && aisleOptions.length > 1 && (
              <select aria-label="Aisle to view" value={aisleOptions.includes(Number(aisleNumber)) ? aisleNumber : ""}
                onChange={(event) => {
                  setAisleNumber(event.target.value);
                  if (exterior === "yard") setExterior("cutaway");
                }}>
                <option value="">First aisle</option>
                {aisleOptions.map((number) => <option value={number} key={number}>Aisle {number}</option>)}
              </select>
            )}
          </div>
          <div className="scene-compass">
            <span>N</span>
            <i />
            <span>TRUE SCALE / FEET</span>
          </div>
          {mode === "walk" && (
            <div className="walk-pad" aria-label="Walking controls">
              {[
                ["w", "W", "Move forward"],
                ["a", "A", "Move left"],
                ["s", "S", "Move backward"],
                ["d", "D", "Move right"],
                ["Space", "Jump", "Jump"],
              ].map(([key, label, name]) => (
                <button
                  key={key}
                  aria-label={name}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    controller.current?.setKey(key, true);
                  }}
                  onPointerUp={() => controller.current?.setKey(key, false)}
                  onPointerCancel={() => controller.current?.setKey(key, false)}
                  onLostPointerCapture={() => controller.current?.setKey(key, false)}
                  onBlur={() => controller.current?.setKey(key, false)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      if (!e.repeat) controller.current?.setKey(key, true);
                    }
                  }}
                  onKeyUp={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      controller.current?.setKey(key, false);
                    }
                  }}
                >
                  {label}
                </button>
              ))}
              <small>Arrows or drag to look</small>
            </div>
          )}
        </>
      )}
    </div>
  );
}
