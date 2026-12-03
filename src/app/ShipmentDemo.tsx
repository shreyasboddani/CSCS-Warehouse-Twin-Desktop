import { useState } from "react";
import { getShipmentStage, shipmentStages } from "../domain/demoShipment";
import type { Warehouse } from "../domain/warehouse";
import { api, ApiError } from "./service";

const floorStops = [
  ["Receiving", "IN-02"], ["Pallet reserve", "A07-L-B01-L01-01"],
  ["Mezzanine", "mezz-STG-01"], ["Returns", "RET-02"], ["Shipping", "OUT-02"],
] as const;

export function ShipmentDemo({ warehouse, onSaved, onLocate }: {
  warehouse: Warehouse;
  onSaved: (warehouse: Warehouse) => void;
  onLocate: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shipment = getShipmentStage(warehouse);
  if (!shipment) return null;
  const { index, location, stage, operation } = shipment;
  const endpoint = "/warehouses/" + warehouse.id;
  async function advance() {
    if (!operation || busy) return;
    setBusy(true);
    setError("");
    try {
      let result;
      try {
        result = await api<{ warehouse: Warehouse }>(endpoint + "/operations", "POST", { version: warehouse.version, operation });
      } catch (failure) {
        if (!(failure instanceof ApiError) || failure.status !== 409) throw failure;
        const fresh = await api<{ warehouse: Warehouse }>(endpoint);
        const next = getShipmentStage(fresh.warehouse);
        if (next?.index !== index || !next.operation) {
          onSaved(fresh.warehouse);
          return;
        }
        result = await api<{ warehouse: Warehouse }>(endpoint + "/operations", "POST",
          { version: fresh.warehouse.version, operation: next.operation });
      }
      onSaved(result.warehouse);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The shipment step could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="shipment-demo" aria-labelledby="shipment-demo-title">
      <div className="shipment-demo-heading">
        <div className="shipment-demo-description">
          <p className="eyebrow">TRAINING ORDER · 4407</p>
          <h2 id="shipment-demo-title">Follow a shipment</h2>
          <p>Move sample inventory through two floors, from receiving appointment to carrier dispatch.</p>
        </div>
        <nav className="shipment-demo-stops" aria-label="Demo warehouse areas">
          {floorStops.map(([name, id]) => <button key={id} type="button" onClick={() => onLocate(id)}>{name}</button>)}
        </nav>
      </div>
      <ol className="shipment-demo-progress" aria-label="Shipment progress">
        {shipmentStages.map((label, i) => (
          <li key={label} aria-current={i === index ? "step" : undefined} className={i < index ? "complete" : ""}>
            <span aria-hidden="true">{i < index ? "✓" : i + 1}</span>{label}
          </li>
        ))}
      </ol>
      <div className="shipment-demo-action" aria-live="polite">
        <div>
          <strong>{stage?.label ?? "Shipment dispatched"}</strong>
          <p>{stage?.detail ?? "The outbound trailer and its linked cargo are recorded as dispatched."}</p>
          {error && <p role="alert" className="error">{error}</p>}
          {stage && !operation && <p role="status">The training records changed. Inspect order 4407 in the inventory directory.</p>}
        </div>
        <div className="actions">
          <button className="button secondary small" onClick={() => onLocate(location)}>Locate in 3D</button>
          {stage && operation && (
            <button className="button small" disabled={busy} onClick={() => void advance()}>
              {busy ? "Saving…" : stage.action}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
