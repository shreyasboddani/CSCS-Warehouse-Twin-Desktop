import type { Operation } from "./operations.js";
import type { OperationalRecord, Warehouse } from "./warehouse.js";

export const demoShipment = {
  inbound: "DEMO-SHIFT-IN",
  outbound: "DEMO-SHIFT-OUT",
  asn: "ASN-DEMO-4407",
  order: "ORDER-DEMO-4407",
  lot: "LOT-DEMO-4407",
  receiveAt: "STG-02",
  pickBin: "mezz-A10-L-B01-L01-01",
  packAt: "PACK-03",
  dock: "OUT-02",
  quantity: 12,
};

const stages = [
  { label: "Check in inbound", action: "Dock inbound trailer", detail: "Confirm the appointment and assign the trailer to its receiving door." },
  { label: "Receive ASN", action: "Receive manifest", detail: "Receive the listed SKUs into a staging handling unit." },
  { label: "Replenish upstairs", action: "Put away to mezzanine", detail: "Move received units to a dedicated small-parts forward-pick bin upstairs." },
  { label: "Pick the order", action: "Pick order quantity", detail: "Pick 12 units from the mezzanine. The order travels downstairs for packing." },
  { label: "Seal and label", action: "Complete packing", detail: "Finish the packing task and release the carton to outbound." },
  { label: "Check in outbound", action: "Dock outbound trailer", detail: "Place the carrier trailer at its assigned shipping door." },
  { label: "Load trailer", action: "Load and update manifest", detail: "Load the ready carton and verify the manifest against the handling unit." },
  { label: "Dispatch", action: "Dispatch carrier", detail: "Close the shipping manifest and record the trailer departure." },
] as const;

export const shipmentStages = stages.map(stage => stage.label);

export function getShipmentStage(warehouse: Pick<Warehouse, "records">) {
  const { inbound, outbound, asn, order, lot, receiveAt, pickBin, packAt, dock, quantity } = demoShipment;
  const inboundTruck = warehouse.records.find(record => record.id === inbound);
  const outboundTruck = warehouse.records.find(record => record.id === outbound);
  if (!inboundTruck || !outboundTruck) return null;
  const item = (predicate: (record: OperationalRecord) => boolean) =>
    warehouse.records.find(record => record.batch === lot && predicate(record));
  const loaded = item(record => record.loadedOnTruckId === outbound && record.reference === order);
  const task = item(record => record.kind === "Packing task" && record.reference === order);
  const stock = item(record => record.kind === "Inventory" && record.locationId === pickBin && record.reference === asn);
  const received = item(record => record.kind === "Handling unit" && record.status === "Received" && record.reference === asn);
  const step = (index: number, location: string, operation?: Operation) => ({
    index, location, operation, stage: stages[index],
  });
  if (loaded && outboundTruck.status === "Dispatched") return step(stages.length, dock);
  if (loaded) return step(7, dock, { type: "dispatch", recordId: outbound });
  if (task?.status === "Ready") return outboundTruck.status === "Expected"
    ? step(5, dock, { type: "arrive", recordId: outbound })
    : step(6, dock, { type: "load", recordId: task.id, locationId: dock, reference: order });
  if (task?.status === "Packing") return step(4, packAt, { type: "pack", recordId: task.id });
  if (stock?.status === "In storage") return step(3, stock.locationId,
    { type: "pick", recordId: stock.id, locationId: packAt, reference: order, quantity });
  if (received) return step(2, pickBin, { type: "putaway", recordId: received.id, locationId: pickBin });
  if (inboundTruck.status === "At dock") return step(1, receiveAt, { type: "receive", recordId: inbound, locationId: receiveAt });
  if (inboundTruck.status === "Expected") return step(0, inboundTruck.locationId, { type: "arrive", recordId: inbound });
  return step(0, inboundTruck.locationId);
}
