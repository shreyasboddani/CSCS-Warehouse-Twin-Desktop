import { createModule, outlineTemplate } from "./design.js";
import { createParcelDemoRun } from "./automation.js";
import { demoShipment } from "./demoShipment.js";
import { defaultConfig, generateLayout, recordSchema, validateRecordSet } from "./warehouse.js";
import type { DesignModule } from "./design.js";
import type { ItemMasterEntry } from "./itemMaster.js";
import type { OperationalRecord, WarehouseConfig } from "./warehouse.js";

export const operationsDemoName = "CSCS Fulfillment Campus · Demo";

export const demoItems: ItemMasterEntry[] = [
  { sku: "DEMO-BTL-20", name: "Insulated bottle · ocean blue", unit: "cases", width: .29, depth: .41, height: .29 },
  { sku: "DEMO-SEN-08", name: "Photoelectric sensor kit", unit: "each", width: .078, depth: .113, height: .067 },
  { sku: "DEMO-KIT-24", name: "Electrical service kit", unit: "cases", width: .35, depth: .43, height: .30 },
  { sku: "DEMO-ROL-06", name: "Conveyor idler assembly", unit: "each", width: .61, depth: .27, height: .23,
    packaging: { style: "white", unitsPerCarton: 1 } },
  { sku: "DEMO-MTR-22", name: "Drive motor assembly", unit: "each", width: .76, depth: .62, height: .53,
    packaging: { style: "crate", unitsPerCarton: 1 } },
  { sku: "DEMO-TXT-12", name: "Protective textile wrap", unit: "each", width: .125, depth: .155, height: .089 },
  { sku: "DEMO-TOT-18", name: "Stackable transport totes", unit: "cases", width: .39, depth: .49, height: .29,
    packaging: { style: "white", unitsPerCarton: 1 } },
  { sku: "DEMO-VAL-16", name: "Pneumatic valve assembly", unit: "each", width: .085, depth: .104, height: .072,
    packaging: { style: "kraft", unitsPerCarton: 6 } },
];

export function createOperationsDemo(photoLink: (index: number) => string, nextId: () => string) {
  const module = (kind: DesignModule["kind"], id: string, label: string, number: number, x: number, z: number,
    changes: Partial<DesignModule> = {}) => ({ ...createModule(kind, id, number, x, z), label, ...changes });
  const equipment: DesignModule[] = [];
  const add = (...parameters: Parameters<typeof module>) => equipment.push(module(...parameters));
  for (let i = 1; i <= 6; i++)
    add("aisle", "rack-" + i, "Storage aisle " + i, i, -28 + (i - 1) * 7, -11.75,
      { bays: 8, levels: 4, bins: 2 });
  for (let i = 1; i <= 3; i++) {
    add("inbound", "in-" + i, "Receiving dock " + i, i, -27 + (i - 1) * 6, -28.25);
    add("outbound", "out-" + i, "Dispatch dock " + i, i, 21 + (i - 1) * 6, 28.25, { rotation: 180 });
    add("staging", "stg-" + i, "Inbound staging " + i, i, -27 + (i - 1) * 6, -24.15, { rotation: 180 });
    if (i === 3) add("packing", "pack-3", "Manual packing and carrier labelling", 3, 23, 15.5, { rotation: 180 });
  }
  add("returns", "returns", "Returns cage", 1, -35.5, -24);
  add("quality", "exception", "Exception and relabel", 1, -7.5, 15.15,
    { parcelStage: "exception", sourceId: "exception-lane", rotation: 0, height: .9 });
  add("quality", "irregular", "Irregulars · measure and weigh", 2, -7.5, -.68,
    { parcelStage: "irregular", sourceId: "irregular-lane", rotation: 180, height: .9 });
  add("staging", "ready", "Pallet buffer · Release to dispatch", 4, 13, 20,
    { sourceId: "palletize", rotation: 0 });
  const line: Array<[DesignModule["kind"], string, string, number, number, DesignModule["rotation"], number, DesignModule["parcelStage"]?]> = [
    ["robot-arm", "induct", "Robotic induction", -35.5, -15.85, 0, 3.25, "induct"],
    ["belt", "singulate", "Singulator", -35.5, -12, 0, 4, "singulate"],
    ["belt", "gap", "Gapper", -35.5, -7.8, 0, 4, "gap"],
    ["roller", "align", "Side aligner", -35.5, -4.05, 0, 3, "align"],
    ["belt", "scan", "Barcode scan tunnel", -35.5, .05, 0, 4.8, "scan"],
    ["roller", "west-turn", "West transfer table", -35.5, 4.5, 270, 3.6, "turn"],
    ["belt", "trunk-belt", "Cross-aisle trunk conveyor", -26.35, 4.5, 270, 14.4],
    ["belt", "eye", "Photo-eye zone", -17.95, 4.5, 270, 2, "photo-eye"],
    ["roller", "accumulation", "Accumulation rollers", -13.7, 4.5, 270, 6],
    ["sorter", "sorter", "Three-way divert", -7.5, 4.5, 270, 5.5, "divert"],
    ["belt", "sort-feed", "Sorted parcel takeaway", 1.95, 4.5, 270, 12.9],
    ["machine", "bag", "Smalls bagging station", 10.15, 4.5, 270, 3, "bag"],
    ["roller", "south-turn", "Packing transfer table", 13, 4.5, 0, 2.5, "turn"],
    ["asrs", "carousel", "Tote carousel and order buffer", 13, 8.25, 0, 4.5, "carousel"],
    ["packing", "pack-1", "Pack and verify", 13, 12.35, 0, 3.3, "pack"],
    ["robot-arm", "palletize", "Palletizing cell", 13, 16.3, 0, 4.2, "palletize"],
  ];
  line.forEach(([kind, id, name, x, z, rotation, depth, parcelStage], i) => {
    add(kind, id, name, id === "pack-1" ? 1 : 20 + i, x, z, {
      rotation,
      width: parcelStage === "turn" ? depth : kind === "belt" || kind === "roller" ? 1.05 :
        kind === "sorter" ? 1.65 : 2.36,
      depth, height: kind === "asrs" ? 2.75 : kind === "robot-arm" ? 2.25 : .9,
      speed: kind === "belt" || kind === "sorter" || kind === "roller" ? 1.65 : 1,
      task: parcelStage === "divert" ? "sort" : "transport",
      parcelStage, sourceId: line[i - 1]?.[1], targetId: line[i + 1]?.[1] ?? "ready",
      ...(id === "sorter" ? { exceptionTargetId: "exception-lane", irregularTargetId: "irregular-lane" } : {}),
    });
  });
  add("area", "receiving-zone", "Receiving and induction", 1, -25, -24.25, { width: 24, depth: 5.7, zone: "inbound" });
  add("area", "sort-zone", "Scan and sort", 2, -23.75, 4.5, { width: 27, depth: 3.1, zone: "staging" });
  add("area", "pack-zone", "Pack and palletize", 3, 18.6, 13.2, { width: 15, depth: 13, zone: "packing" });
  add("area", "dispatch-zone", "Dispatch consolidation", 4, 27, 23.4, { width: 17, depth: 5.3, zone: "outbound" });
  add("roller", "exception-lane", "Reject takeaway", 41, -7.5, 9.55,
    { depth: 7.9, height: .9, speed: 1.45, sourceId: "sorter", targetId: "exception" });
  add("roller", "irregular-lane", "Oversize bypass", 42, -7.5, 1.95,
    { rotation: 180, depth: 2.9, width: 1.3, height: .9, speed: 1.45, sourceId: "sorter", targetId: "irregular" });
  add("forklift", "fork", "Receiving electric forklift", 1, -32.65, -23.5, { rotation: 0 });
  add("pallet-buffer", "pallet-buffer", "Replenishment drop point", 1, 11.35, -11.5);
  add("pallet-buffer", "replenishment-pickup", "Replenishment pickup", 6, 27.15, -19);
  add("charger", "charger-amr", "Replenishment charging dock", 1, 29, -16, { rotation: 270 });
  add("amr", "amr", "AMR 01 · replenishment", 1, 27.15, -16, { speed: 1.2, task: "replenish", rotation: 90,
    route: [{ x: 27.15, z: -16 }, { x: 21, z: -16 }, { x: 21, z: -11.5 }, { x: 13.65, z: -11.5 }],
    sourceId: "replenishment-pickup", targetId: "pallet-buffer" });
  add("pallet-buffer", "crossdock-pickup", "Inbound cross-dock pickup", 2, 32.5, -21.5);
  add("pallet-buffer", "crossdock-drop", "Packing supply drop", 3, 31.5, 12);
  add("charger", "charger-agv", "Cross-dock charging dock", 2, 37.5, -15, { rotation: 90 });
  add("agv", "agv", "AGV 02 · cross-dock", 2, 34.7, -15, { speed: 1.35, task: "transport", rotation: 180,
    route: [{ x: 34.7, z: -15 }, { x: 34.7, z: -18.6 }, { x: 32.5, z: -18.6 },
      { x: 35.3, z: -18.6 }, { x: 35.3, z: 12 }, { x: 34.1, z: 12 }],
    sourceId: "crossdock-pickup", targetId: "crossdock-drop" });
  add("pallet-buffer", "outbound-buffer", "Dispatch load consolidation", 4, 27, 24.5);
  add("tugger", "tugger", "Tugger 03 · dispatch", 3, 16.8, 20, { speed: 1.3, task: "transport", rotation: 270,
    route: [{ x: 16.8, z: 20 }, { x: 27, z: 20 }, { x: 27, z: 21.45 }],
    sourceId: "ready", targetId: "outbound-buffer" });
  add("pallet-buffer", "pick-drop", "Picked orders · consolidation", 5, 2.5, -24);
  add("pallet-buffer", "pick-face", "Pick-face tote handoff", 7, 11.7, -16, { width: 1.2, depth: 1.45 });
  add("humanoid", "humanoid", "Material handler · pick assist", 4, 11.7, -19, { speed: .65, task: "pick-assist", rotation: 180,
    route: [{ x: 11.7, z: -19 }, { x: 11.7, z: -24 }, { x: 4.4, z: -24 }],
    sourceId: "pick-face", targetId: "pick-drop" });
  add("inbound", "in-4", "Cross-dock receiving door", 4, 32.5, -28.25);
  add("staging", "in-4-buffer", "Cross-dock receipt staging", 5, 32.5, -25.35, { width: 3, depth: 2.2 });
  add("staging", "carrier-sav", "Savannah outbound marshalling", 6, 21, 24.85, { width: 3.4, depth: 2.8 });
  add("staging", "carrier-clt", "Charlotte outbound marshalling", 7, 33, 24.85, { width: 3.4, depth: 2.8 });
  add("packing", "pack-2", "Mezzanine orders · pack and weigh", 2, 29, 15.5,
    { width: 2.5, depth: 2.8, height: .9, parcelStage: "pack", sourceId: "pack-downfeed", targetId: "carrier-parcel" });
  add("staging", "carrier-parcel", "Parcel elevator takeaway buffer", 8, 29, 17.8,
    { width: 2.5, depth: 1.1, sourceId: "pack-2" });
  add("returns", "quarantine", "Returns quarantine cage", 2, -37.7, 16.8, { rotation: 90 });
  add("quality", "rma-grading", "Returns grading and inspection", 3, -36.7, 21.4);
  add("staging", "restock", "Inspected returns awaiting restock", 9, -37, 24.6);
  add("office", "maintenance", "Equipment maintenance and charging", 1, -30.5, 26.25,
    { width: 7, depth: 3.8, height: 3.05 });
  add("office", "dispatch-office", "Dispatch and carrier check-in", 2, 3, 26.35,
    { width: 7.2, depth: 4.3, height: 2.95 });
  for (const [i, x] of [-29.3, -21.9, -14.5].entries())
    add("aisle", "reserve-" + (i + 7), "Pallet reserve aisle " + (i + 7), i + 7, x, 17.5,
      { bays: 5, levels: 4, bins: 1, aisleWidth: 3.7 });
  add("forklift", "reserve-forklift", "Reserve reach truck", 2, -26, 8.8, { rotation: 90 });
  add("forklift", "shipping-forklift", "Shipping forklift", 3, 17.6, 24.6, { rotation: 270 });
  add("staging", "reserve-release", "Bulk release and transfer", 10, -21, 26.4, { width: 5.3, depth: 2.5 });
  add("column", "apron-post-a", "Mezzanine column A", 1, 15.45, -13.4, { height: 6.15 });
  add("column", "apron-post-b", "Mezzanine column B", 2, 15.45, 11.75, { height: 6.15 });
  add("column", "apron-post-c", "Mezzanine column C", 3, 39.4, 11.75, { height: 6.15 });
  add("stairs", "mezz-stair-ground", "East personnel stair · up", 1, 38.3, -5.6,
    { width: 2.3, depth: 7, height: 6.15 });
  add("lift", "parcel-lift-ground", "Vertical tote lift · ground landing", 1, 18.6, 8.8,
    { width: 2.2, depth: 2.8, height: 5.9, rotation: 270, parcelStage: "lift",
      sourceId: "parcel-lift-mezz", targetId: "lift-takeaway", speed: .95 });
  add("roller", "lift-takeaway", "Lift exit accumulation", 43, 24.05, 8.8,
    { width: .98, depth: 7.45, height: .9, rotation: 270, sourceId: "parcel-lift-ground", targetId: "pack-turn", speed: 1.55 });
  add("roller", "pack-turn", "Lift takeaway turn", 44, 29, 8.8,
    { width: 2.3, depth: 2.3, height: .9, parcelStage: "turn", sourceId: "lift-takeaway", targetId: "pack-downfeed", speed: 1.45 });
  add("roller", "pack-downfeed", "Mezzanine order feed", 45, 29, 12,
    { width: .98, depth: 3.75, height: .9, sourceId: "pack-turn", targetId: "pack-2", speed: 1.4 });
  add("area", "reserve-zone", "Pallet reserve and bulk release", 5, -21.8, 17.5,
    { width: 24, depth: 14.4, zone: "storage" });
  add("area", "rma-zone", "Returns · inspect and quarantine", 6, -36.45, 19.4,
    { width: 7, depth: 11.2, zone: "staging" });
  add("area", "crossdock-lane", "Cross-dock transfer lane", 7, 35.35, -3.7,
    { width: 2.75, depth: 28.8, zone: "outbound", floorMarking: "vehicle" });
  add("area", "walk-west", "Protected west pedestrian route", 8, -39.3, -.25,
    { width: 1.25, depth: 25, zone: "packing", floorMarking: "pedestrian" });
  add("area", "cross-south", "Shipping pedestrian crossing", 9, 33.8, 20.4,
    { width: 5.2, depth: 1.4, zone: "packing", floorMarking: "crossing" });
  add("area", "reserve-lane", "Reserve lift-truck cross aisle", 10, -21.8, 9.3,
    { width: 23.4, depth: 2.7, zone: "storage", floorMarking: "vehicle" });

  const mezzanine: DesignModule[] = [
    module("aisle", "mezz-rack-10", "Small-parts forward pick 10", 10, 21.3, -1.85,
      { bays: 4, levels: 2, bins: 3, aisleWidth: 2.1 }),
    module("aisle", "mezz-rack-11", "Small-parts forward pick 11", 11, 28, -1.85,
      { bays: 4, levels: 2, bins: 3, aisleWidth: 2.1 }),
    module("packing", "mezz-pick-1", "Batch pick verification", 1, 19.1, -10.15, { height: .96, rotation: 180 }),
    module("packing", "mezz-pick-2", "Value-added labelling", 2, 24.2, -10.15, { height: .96, rotation: 180 }),
    module("quality", "mezz-audit", "Order audit and rework", 1, 30.5, -10.15),
    module("staging", "mezz-cart-drop", "Replenishment tote buffer", 1, 34.7, -10.25, { width: 2.4, depth: 2.05 }),
    module("office", "mezz-control", "Operations control room", 1, 34.3, .8, { width: 4.3, depth: 5.2, height: 2.8 }),
    module("area", "mezz-zone", "Small-parts forward pick", 1, 24.8, -1.25, { width: 14.4, depth: 11.85, zone: "storage" }),
    module("area", "mezz-pedestrian", "Mezzanine pedestrian route", 2, 37.2, 1.65,
      { width: 1.4, depth: 11.55, zone: "packing", floorMarking: "pedestrian" }),
    module("area", "mezz-transfer", "Order tote consolidation", 3, 26.25, 8.8,
      { width: 18.8, depth: 4.1, zone: "packing" }),
    module("stairs", "mezz-stair-landing", "East stair · personnel landing", 1, 38.3, -5.6, { width: 2.0, depth: 3.4, height: 1.1 }),
    module("robot-arm", "mezz-induct", "Small-parts order induction", 1, 35.15, 8.8,
      { width: 2.15, depth: 2.8, rotation: 90, height: 2.05, parcelStage: "induct", targetId: "mezz-belt" }),
    module("belt", "mezz-belt", "Order tote scan and queue", 1, 27.95, 8.8,
      { width: 1.05, depth: 11.3, rotation: 90, height: .9, parcelStage: "scan",
        sourceId: "mezz-induct", targetId: "parcel-lift-mezz", speed: 1.65 }),
    module("lift", "parcel-lift-mezz", "Vertical tote lift · mezzanine loading", 1, 18.6, 8.8,
      { width: 2.2, depth: 2.8, height: 3.25, rotation: 90, parcelStage: "lift",
        sourceId: "mezz-belt", targetId: "parcel-lift-ground", speed: .95 }),
  ];
  const config: WarehouseConfig = {
    ...defaultConfig, name: operationsDemoName, site: "Atlanta area · two-level distribution center", width: 82, depth: 58, aisles: 9,
    bays: 8, levels: 4, bins: 2, packStations: 3, inboundDoors: 4, outboundDoors: 3, stagingLanes: 10,
    qualityStations: 3, returnsLanes: 2, yardDepth: 33, ceilingHeight: 6.4,
    design: { version: 1, grid: .25, floors: [
      { id: "ground", name: "Ground · Docks, reserve and dispatch", height: 6.4,
        outline: outlineTemplate("rectangle", 82, 58), modules: equipment },
      { id: "mezz", name: "Mezzanine · Small-parts fulfillment", height: 4.5, mezzanine: true,
        outline: [{ x: 15, z: -13.5 }, { x: 40, z: -13.5 }, { x: 40, z: 13 },
          { x: 15, z: 13 }], modules: mezzanine },
    ] },
  };
  const layout = generateLayout(config);
  if (layout.errors.length) throw new Error(layout.errors.join("\n"));
  const base = { source: "Example" as const, reference: "", destination: "", scheduledAt: "", notes: "", sku: "" };
  const records: OperationalRecord[] = [];
  const addStock = (locationId: string, selection: number, quantity: number, opts: Partial<OperationalRecord> = {}) => {
    const product = demoItems[selection];
    records.push(recordSchema.parse({
      ...base, id: `DEMO-REC-${records.length + 1}`, kind: "Inventory", status: "In storage",
      label: product.name, sku: product.sku, unit: product.unit, quantity, locationId, imageUrl: photoLink(selection),
      batch: "DEMO-LOT-" + String(27 + selection).padStart(3, "0"), ...opts,
    }));
  };
  const storage = layout.locations.filter((item) => item.zone === "storage");
  storage.forEach((loc, i) => {
    if (loc.id === "mezz-A10-L-B01-L01-01") return;
    if ((i * 27 + Math.floor(i / 19)) % 11 > 7) return;
    const selection = loc.floorId === "mezz" ? [1, 5, 7][i % 3] :
      loc.aisle && loc.aisle >= 7 ? [0, 2, 3, 4, 6][i % 5] :
        (Math.floor(i / 3) + (loc.aisle ?? 0)) % demoItems.length;
    const quantity = [5 + i % 8, 16 + i % 41, 7 + i % 6, 3 + i % 3, 1 + i % 2, 18 + i % 42, 4 + i % 6, 15 + i % 30][selection];
    addStock(loc.id, selection, quantity, i % 119 === 0 ? { status: "On hold" } : {});
  });
  addStock("STG-01", 0, 10, { kind: "Handling unit", status: "Received", reference: "ASN-DEMO-013", destination: storage[0].id });
  addStock("STG-02", 2, 6, { kind: "Handling unit", status: "Received", reference: "ASN-DEMO-014" });
  addStock("QC-01", 1, 5, { kind: "Handling unit", status: "On hold", heldFrom: "Received", reference: "QC-DEMO-003" });
  addStock("RET-01", 6, 3, { kind: "Handling unit", status: "Received", reference: "RMA-DEMO-054" });
  addStock("STG-05", 4, 2, { kind: "Handling unit", status: "Received", reference: "XDOCK-DEMO-32", destination: "Charlotte" });
  addStock("STG-06", 2, 9, { kind: "Handling unit", status: "Ready", reference: "WAVE-DEMO-08", destination: "Savannah" });
  addStock("STG-07", 0, 6, { kind: "Handling unit", status: "Ready", reference: "WAVE-DEMO-09", destination: "Charlotte" });
  addStock("STG-09", 6, 3, { kind: "Handling unit", status: "Received", reference: "RMA-DEMO-060", notes: "Grade A · inspected and cleared for restock" });
  addStock("RET-02", 4, 1, { kind: "Handling unit", status: "On hold", heldFrom: "Received",
    reference: "RMA-DEMO-061", notes: "Quarantined pending damage inspection" });
  addStock("mezz-STG-01", 7, 24, { kind: "Handling unit", status: "Received", reference: "REPL-DEMO-027" });
  addStock("mezz-PACK-02", 5, 32, { kind: "Packing task", status: "Packing", reference: "VAS-DEMO-406" });
  addStock("PACK-01", 5, 12, { kind: "Packing task", status: "Packing", reference: "ORDER-DEMO-2101", destination: "Savannah" });
  addStock("PACK-02", 7, 12, { kind: "Packing task", status: "Packing", reference: "ORDER-DEMO-2102", destination: "Charlotte" });
  for (const [id, label, locationId, reference, destination] of [
    ["DEMO-IN-TRUCK", "Receiving trailer 407", "IN-01", "ASN-DEMO-013", "Receiving"],
    ["DEMO-OUT-TRUCK", "Outbound trailer 218", "OUT-01", "SHIP-DEMO-102", "Savannah"],
  ]) records.push(recordSchema.parse({ ...base, id, kind: "Truck", status: "At dock", quantity: 4,
    label, locationId, reference, destination,
    ...(id === "DEMO-IN-TRUCK" ? { cargo: [{ id: "DEMO-ASN-013-01", sku: demoItems[0].sku, quantity: 4 }],
      unit: demoItems[0].unit } : {}),
  }));
  const orderItem = demoItems[7];
  records.push(recordSchema.parse({ ...base, id: demoShipment.inbound, kind: "Truck", status: "Expected",
    label: "Inbound appointment 4407 · " + orderItem.name, locationId: "IN-02", reference: demoShipment.asn,
    destination: "Small-parts replenishment", quantity: 36, unit: orderItem.unit, batch: demoShipment.lot,
    imageUrl: photoLink(7), cargo: [{ id: "DEMO-ASN-4407-01", sku: orderItem.sku, quantity: 36 }] }));
  records.push(recordSchema.parse({ ...base, id: demoShipment.outbound, kind: "Truck", status: "Expected",
    label: "Outbound carrier 4407 · Charlotte", locationId: demoShipment.dock, reference: demoShipment.order,
    destination: "Charlotte", quantity: 0 }));
  const issue = validateRecordSet(records, config);
  if (issue) throw new Error(issue);
  const automation = createParcelDemoRun(config, nextId, false);
  return { config, records, itemMaster: demoItems, automation };
}
